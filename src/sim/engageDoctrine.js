// Living engagements: blue and red doctrine as parameterised state machines (pure, DOM-free, seeded). Doctrine sees only its own side's contact
// picture (engageSense.js), never true enemy positions; it writes ORDERS (course / speed / depth / waypoints with hold and dip) that dynamics.js flies,
// launches torpedoes through torpfield.launchFrom and deploys decoys through countermeasure.deployDecoy. Every tactic and number is a GENERIC
// [placeholder], not real doctrine.
//   Blue: convoy (HVU zig-zag on waypoints, escorts on screen stations, turn-away and speed-up on a probable threat), search and attack unit (SAU:
//   closing -> search -> prosecute, disband after searchTimeS without contact), helicopters (deck -> launching -> transit -> buoys -> dipping ->
//   attack, bingo-fuel RTB, recovery and turnaround), fixed-wing buoy laying, weapon release (classification + track error + range), re-attack,
//   torpedo evasion (evasion.js rule + decoys), counter-fire datum from a torpedo alarm.
//   Red: submarine patrol -> approach (TMA legs via tma.adviseManoeuvre) -> attack (salvo at the HVU) -> evade (deep, beam, sprint then creep,
//   decoy) -> re-approach or escape; counter-fire at a prosecuting escort; torpedo evasion.
import { DYN_KN, PLATFORM_CLASSES } from './dynamics.js';
import { launchFrom } from './torpfield.js';
import { deployDecoy } from './countermeasure.js';
import { ruleOrder, cleanEvasion } from './evasion.js';
import { estimate, ellipse } from './track.js';
import { adviseManoeuvre } from './tma.js';
import { layPattern } from './buoys.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { terrainDepth } from './area.js';
import { buildEnvironment, sspMetrics, DEFAULT_BATHY } from '../physics/environment.js';
import { ENG_WEAPONS, ENG_SENSORS, ENG_DECOY, ENG_NM, ENG_DAMAGED_SPEED_FRAC } from './engageScenarios.js';
import { esTrackError, esEvent, esBearing, esBrgTxt, esKyd, esNmTxt, esRank, esRef, esDatumRadius, esNorm360, esUmpireSalvo, esUmpireShot, ES_CLASS_LABEL } from './engageSense.js';

const ED_DEG = Math.PI / 180;
const edWrap = a => ((a + 540) % 360) - 180;
const edDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const edCap = (p, v) => Math.min(v, p.speedCapMs ?? Infinity, PLATFORM_CLASSES[p.cls].maxSpeedKn * DYN_KN);
/** Give a platform a course / speed (kn) / depth order and drop its waypoints. */
export function edOrder(p, course, kn, depth) {
  p.order = { ...(p.order || {}), course: esNorm360(course), speed: edCap(p, kn * DYN_KN) };
  if (Number.isFinite(depth)) p.order.depth = depth;
  p.waypoints = [];
}
export function edAbortDip(p) { if (p.hold && (p.hold.phase === 'lower' || p.hold.phase === 'dwell' || p.hold.phase === 'stop')) { p.hold = { ...p.hold, phase: (p.dipM || 0) > 0 ? 'raise' : 'done', left: 0 }; } p.waypoints = []; }
export const edBusyDip = p => !!(p.hold && p.hold.phase !== 'done');
/** Intercept course (deg) for a pursuer at (px, py) with speed v (m/s) against a target at (tx, ty) moving (tvx, tvy); null when it cannot catch up. */
export function edIntercept(px, py, v, tx, ty, tvx, tvy) {
  const rx = tx - px, ry = ty - py, a = tvx * tvx + tvy * tvy - v * v, b = 2 * (rx * tvx + ry * tvy), c = rx * rx + ry * ry;
  let tau;
  if (Math.abs(a) < 1e-9) tau = b < 0 ? -c / b : null;
  else { const d = b * b - 4 * a * c; if (d < 0) return null; const s = Math.sqrt(d), t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a); tau = Math.min(...[t1, t2].filter(x => x > 0)); if (!Number.isFinite(tau)) tau = null; }
  if (!(tau > 0)) return null;
  return { course: esBearing(px, py, tx + tvx * tau, ty + tvy * tau), tau };
}
// Depth for weapon presets: the contact's fused active depth estimate while fresh (engageSense esFuseDepth), else null (doctrine default).
export const edDepthOf = (world, c) => (Number.isFinite(c.depthEst) && world.t - (c.depthT ?? -1e9) <= 600 ? c.depthEst : null);
export const edEst = c => { const e = estimate(c.track); return { x: e.x, y: e.y, vx: c.track.x[2], vy: c.track.x[3], speed: e.speed, course: e.course }; };
// Point of interest of a contact: track estimate while held, datum while lost.
export const edPoi = c => (c.state === 'held' ? edEst(c) : { x: c.datum.x, y: c.datum.y, vx: 0, vy: 0, speed: 0 });

// ---------------- weapons ----------------
/** Fire one torpedo of weapon key wk from platform p at an aim point; returns the torpedo or null (no stock / cap). */
export function edFire(world, p, wk, aim, extra = {}) {
  const W = ENG_WEAPONS[wk];
  if (!(p.weaponsLeft[wk] > 0)) return null;
  const d = Math.hypot(aim.x - p.x, aim.y - p.y), course = esBearing(p.x, p.y, aim.x, aim.y);
  const params = { ...W.torp, runOutDist: Math.max(wk === 'lwt' ? 60 : 800, Math.min(W.torp.runOutDist + Math.max(0, d - 2500), d - (wk === 'lwt' ? 600 : 2500))), ...(extra.params || {}) };
  const r = launchFrom(world.torps, { ...p, z: p.kind === 'submarine' ? p.z : 20 }, course + (extra.offset || 0), world.t, params);
  if (r.error) return null;
  const tp = r.torp; tp.weapon = wk; tp.launcherId = p.id; tp.contactId = extra.contactId || null; tp.side = p.side;
  world.torps.push(tp); p.weaponsLeft[wk]--; world.stats[p.side].fired++;
  if (tp.contactId) esUmpireShot(world, tp);
  return tp;
}
function edDecoy(world, p) {
  if (!(p.decoysLeft > 0)) return null;
  if (world.decoys.some(d => d.fromId === p.id && world.t - d.t0 < 120)) return null;
  const r = deployDecoy(world.decoys, p, world.t, ENG_DECOY); if (r.error) return null;
  world.decoys.push(r.decoy); p.decoysLeft--; world.stats[p.side].decoys++;
  esEvent(world, p.side, 'decoy', `${p.name} deploys decoy ${r.decoy.id}`);
  return r.decoy;
}

// ---------------- blue ----------------
export const edBlueShips = w => w.platforms.filter(p => p.side === 'blue' && p.alive && p.kind === 'surface');
/** Blue's current threat: the best held contact (probable or better), else the newest datum of a once-probable contact. */
// v73 TORPEDO-DATUM PRIORITY: for ED_TORP_PRIORITY_S after a torpedo alarm the contact anchored at the estimated firing point (c.torpDatum) is the
// threat ahead of other contacts - a held contact inside its datum radius (x1.5) stands for it; only a held PROBSUB elsewhere outranks it. Before
// v73 a contact held elsewhere, or a newer datum, drew the SAU and helicopters away from where the torpedoes came from.
const ED_TORP_PRIORITY_S = 1800, ED_SALVO_S = 180;
export function edBlueThreat(world) {
  const cs = world.pictures.blue.contacts.filter(c => c.state !== 'dropped');
  const td = cs.filter(c => c.torpDatum && world.t - c.torpDatum.t < ED_TORP_PRIORITY_S).sort((a, b) => b.torpDatum.t - a.torpDatum.t)[0];
  if (td && !cs.some(c => c.state === 'held' && c.cls === 'certain' && c !== td)) {
    if (td.state === 'held') return td;
    const R = 1.5 * esDatumRadius(td, world.t, world.scenario.doctrine.blue.classify.datumSpeedKn), near = cs.filter(c => c !== td && c.state === 'held' && c.track && esRank(c.cls) >= 1 && edDist(edPoi(c), td.datum) <= R).sort((a, b) => esRank(b.cls) - esRank(a.cls) || b.lastT - a.lastT)[0];
    return near || td;
  }
  const held = cs.filter(c => c.state === 'held' && (esRank(c.cls) >= 2 || c.everProbable)).sort((a, b) => esRank(b.cls) - esRank(a.cls) || b.lastT - a.lastT);
  if (held.length) return held[0];
  const lost = cs.filter(c => c.state === 'lost' && c.everProbable).sort((a, b) => b.datum.t - a.datum.t);
  return lost[0] || null;
}
export function edHvuWaypoints(world) {
  const cv = world.convoyState, h = world.hvu, z = world.scenario.convoy.zigzag, wps = [];
  let x = h.x, y = h.y;
  const legs = z.length ? z : [{ deg: 0, min: 20 }];
  for (let k = 0; k < 4; k++) {
    const L = legs[cv.zz % legs.length]; cv.zz++;
    const c = (cv.base + L.deg) * ED_DEG, d = cv.speedKn * DYN_KN * L.min * 60;
    x += d * Math.sin(c); y += d * Math.cos(c); wps.push({ x, y, speed: edCap(h, cv.speedKn * DYN_KN) });
  }
  h.waypoints = wps; h.order = { ...(h.order || {}), speed: edCap(h, cv.speedKn * DYN_KN) };
}
function edConvoy(world) {
  const h = world.hvu, cv = world.convoyState, D = world.scenario.doctrine.blue;
  if (!h || !h.alive || !cv) return;
  const thr = edBlueThreat(world), held = thr && thr.state === 'held';
  if (held) cv.lastThreatT = world.t;
  if (held && !cv.threat) {
    const poi = edPoi(thr), away = esBearing(poi.x, poi.y, h.x, h.y), off = edWrap(away - cv.orig), lim = D.turnAwayMaxDeg;
    cv.threat = true; cv.base = esNorm360(cv.orig + Math.max(-lim, Math.min(lim, off))); cv.speedKn = D.hvuThreatKn; cv.zz = 0;
    esEvent(world, 'blue', 'order', `Main body turns away from the threat axis (${thr.id} bearing ${esBrgTxt(esBearing(h.x, h.y, poi.x, poi.y))}): base course ${esBrgTxt(cv.base)}, ${cv.speedKn} kn`);
    edHvuWaypoints(world);
  } else if (cv.threat && world.t - cv.lastThreatT >= D.resumeAfterS) {
    cv.threat = false; cv.base = cv.orig; cv.speedKn = world.scenario.convoy.speedKn; cv.zz = 0;
    esEvent(world, 'blue', 'order', `No threat held for ${Math.round(D.resumeAfterS / 60)} min: main body resumes base course ${esBrgTxt(cv.base)}, ${cv.speedKn} kn, zig-zag plan`);
    edHvuWaypoints(world);
  }
  if (!(h.evadeUntil > world.t) && (!h.waypoints || h.waypoints.length < 2)) edHvuWaypoints(world);
  // screen stations relative to the base course; ships in the SAU or evading are excluded
  const hv = { vx: h.speed * Math.sin(h.course * ED_DEG), vy: h.speed * Math.cos(h.course * ED_DEG) };
  for (const p of edBlueShips(world)) {
    if (p === h || !p.station || p.inSau || p.evadeUntil > world.t) continue;
    // v67: station on another protected ship (station.ref) while it is afloat: relative to its own course; otherwise on the HVU and the base course
    const rf = p.station.ref && p.station.ref !== h.id ? world.byId[p.station.ref] : null, o = rf && rf.alive ? rf : h, base = o === h ? cv.base : o.course;
    const ov = o === h ? hv : { vx: o.speed * Math.sin(o.course * ED_DEG), vy: o.speed * Math.cos(o.course * ED_DEG) };
    const b = (base + p.station.brgRel) * ED_DEG, R = p.station.rangeNm * ENG_NM, sx = o.x + R * Math.sin(b), sy = o.y + R * Math.cos(b);
    const ax = sx + ov.vx * 120, ay = sy + ov.vy * 120, d = Math.hypot(sx - p.x, sy - p.y);
    if (d < 300) edOrder(p, o.course, o.speed / DYN_KN);
    else edOrder(p, esBearing(p.x, p.y, ax, ay), Math.min(22, o.speed / DYN_KN + d / ENG_NM * 5));
    p.activeOn = (p.plan ? p.plan.active : false) || D.screenActive || cv.threat;
  }
}
/** Form the search and attack unit around the current threat (doctrine size, nearest capable escorts). Returns true when formed now. */
export function edFormSau(world, why) {
  if (world.sau) return false;
  const thr = edBlueThreat(world); if (!thr) return false;
  const D = world.scenario.doctrine.blue.sau, poi = edPoi(thr);
  // v67: ships the plan names for the SAU (plan.sau 'lead' then 'support') come first; then the nearest capable escorts, as before
  const sauRank = p => (p.plan && p.plan.sau === 'lead' ? 0 : p.plan && p.plan.sau === 'support' ? 1 : 2);
  const cand = edBlueShips(world).filter(p => p.role === 'escort' && !p.etNoSau && p.sensors.some(k => ENG_SENSORS[k] && ENG_SENSORS[k].active)).sort((a, b) => sauRank(a) - sauRank(b) || edDist(a, poi) - edDist(b, poi)).slice(0, D.size);
  if (!cand.length) return false;
  world.sau = { ids: cand.map(p => p.id), formedT: world.t, state: 'closing', contactId: thr.id, lastContactT: world.t, patternAt: null, patternN: 0 };
  for (const p of cand) { p.inSau = true; p.activeOn = false; }
  if (world.stats.blue.sauFormedT === null) world.stats.blue.sauFormedT = world.t;
  world.flags.blue.sau = true;
  esEvent(world, 'blue', 'sau', `${cand.map(p => p.name).join(' and ')} ${cand.length === 1 ? 'detaches' : 'detach'} as a search and attack unit on ${thr.state === 'held' ? ES_CLASS_LABEL[thr.cls] : 'datum'} ${thr.id}, ${esRef(world, 'blue', poi.x, poi.y)}${why ? ` (${why})` : ''}`);
  return true;
}
export function edSauConfirmed(world, c, D) {
  if (c.torpDatum || c.sauOk || esRank(c.cls) >= 3) return true;
  if (c.state !== 'held' || esRank(c.cls) < 2) return false;
  const plats = new Set((c.recent || []).map(e => { const k = e.s.indexOf(':'); return k < 0 ? e.s : e.s.slice(0, k); }));
  if (plats.size >= 2 || !!c.hint || (c.recent || []).some(e => e.a) || world.t - (c.probT ?? c.classT ?? world.t) >= (D.sau.confirmS ?? 300)) c.sauOk = true;
  return !!c.sauOk;
}
function edSau(world) {
  const D = world.scenario.doctrine.blue, S = world.sau;
  // v73b: the SAU leaves the screen only for a CONFIRMED POSSUB HIGH: two reporting platforms, a classification clue, an active fix, or held at
  // POSSUB HIGH for sau.confirmS (300 s). Until then helicopters investigate (edHelos launches on a held POSSUB HIGH) and the screen stays intact.
  if (!S) { const th = D.sau.auto && world.flags.blue.probable ? edBlueThreat(world) : null; if (th && edSauConfirmed(world, th, D)) edFormSau(world, th.torpDatum ? 'torpedo attack' : 'POSSUB HIGH contact'); return; }
  const ships = S.ids.map(id => world.byId[id]).filter(p => p.alive);
  if (!ships.length) { world.sau = null; return; }
  let c = world.pictures.blue.contacts.find(q => q.id === S.contactId && q.state !== 'dropped');
  const best = edBlueThreat(world);
  if (!c || (best && best !== c && ((esRank(best.cls) > esRank(c.cls) && best.state === 'held' && edSauConfirmed(world, best, D)) || (best.torpDatum && best.torpDatum !== c.torpDatum && world.t - best.torpDatum.t < ED_TORP_PRIORITY_S)))) { const sw = c && best && best.torpDatum; c = best; if (c) { S.contactId = c.id; if (sw) { S.state = 'closing'; S.patternAt = null; esEvent(world, 'blue', 'sau', `SAU shifts to the torpedo datum ${c.id}`); } } }
  if (c && c.state === 'held') S.lastContactT = Math.max(S.lastContactT, c.lastT);
  // v73b: a datum of an UNCONFIRMED contact (single platform, no clue, never held 5 min at POSSUB HIGH) is searched for at most sau.unconfirmedSearchS
  // (20 min), then the SAU rejoins the screen; a confirmed contact or a torpedo datum keeps the full searchTimeS
  const limS = c && !(c.sauOk || c.torpDatum || esRank(c.cls) >= 3) ? Math.min(D.sau.searchTimeS, D.sau.unconfirmedSearchS ?? 1200) : D.sau.searchTimeS;
  if (!c || world.t - S.lastContactT > limS) {
    esEvent(world, 'blue', 'sau', `Search and attack unit disbands after ${Math.round((world.t - S.lastContactT) / 60)} min without contact; ${ships.map(p => p.name).join(' and ')} rejoin the screen`);
    for (const p of ships) { p.inSau = false; p.activeOn = D.screenActive; }
    world.sau = null; return;
  }
  const poi = edPoi(c), cen = { x: ships.reduce((a, p) => a + p.x, 0) / ships.length, y: ships.reduce((a, p) => a + p.y, 0) / ships.length };
  const prosecuting = c.state === 'held' && esRank(c.cls) >= 2 && world.t - c.lastT < 180;
  if (S.state === 'closing' && edDist(cen, poi) <= D.sau.searchStartNm * ENG_NM) { S.state = 'search'; esEvent(world, 'blue', 'sau', `SAU on task at ${c.id}: ${prosecuting ? 'prosecuting' : 'search pattern around the datum'}, ${D.sau.searchKn} kn for sonar conditions`); }
  if (S.state !== 'closing') {
    if (prosecuting && S.state !== 'prosecute') { S.state = 'prosecute'; esEvent(world, 'blue', 'sau', `SAU prosecutes ${ES_CLASS_LABEL[c.cls]} ${c.id}`); }
    else if (!prosecuting && S.state === 'prosecute') { S.state = 'search'; S.patternAt = null; esEvent(world, 'blue', 'sau', `SAU resumes search at the datum of ${c.id}`); }
  }
  for (const [i, p] of ships.entries()) {
    if (p.evadeUntil > world.t) continue;
    if (S.state === 'closing') {
      const side = i === 0 ? -1 : 1, b = esBearing(cen.x, cen.y, poi.x, poi.y) + 90 * side, off = ships.length > 1 ? D.sau.standoffNm * ENG_NM / 2 : 0;
      const ax = poi.x + off * Math.sin(b * ED_DEG), ay = poi.y + off * Math.cos(b * ED_DEG);
      edOrder(p, esBearing(p.x, p.y, ax, ay), D.sau.transitKn);
      p.activeOn = D.sau.searchActive !== false && edDist(p, poi) < 1.6 * D.sau.searchStartNm * ENG_NM;
    } else if (S.state === 'search') {
      /* v74: sau.searchActive false (the 'stay quiet' priority or the built-in rule's switch): the SAU listens while searching and pings only when prosecuting */
      p.activeOn = D.sau.searchActive !== false;
      const moved = !S.patternAt || Math.hypot(S.patternAt.x - poi.x, S.patternAt.y - poi.y) > 2 * ENG_NM;
      if (moved || !p.waypoints || !p.waypoints.length) {
        if (moved) { S.patternAt = { x: poi.x, y: poi.y }; S.patternN = 0; }
        S.patternN++;
        const L = D.sau.patternLegNm * ENG_NM * (1 + 0.5 * (S.patternN - 1) / ships.length), rot = i * 180 + S.patternN * 37, wps = [];
        // expanding square: legs of 1, 1, 2, 2, 3, 3 x L, ship i rotated by 180 deg
        let x = poi.x, y = poi.y;
        for (let k = 0; k < 6; k++) { const len = L * Math.ceil((k + 1) / 2), b = (rot + 90 * k) * ED_DEG; x += len * Math.sin(b); y += len * Math.cos(b); wps.push({ x, y, speed: edCap(p, D.sau.searchKn * DYN_KN) }); }
        p.waypoints = wps; p.order = { ...(p.order || {}), speed: edCap(p, D.sau.searchKn * DYN_KN) };
      }
    } else {
      p.activeOn = true;
      const attacker = ships.slice().sort((a, b) => edDist(a, poi) - edDist(b, poi))[0];
      if (p === attacker) {
        const d = edDist(p, poi);
        if (d > 1.2 * ENG_NM) edOrder(p, esBearing(p.x, p.y, poi.x, poi.y), D.sau.prosecuteKn);
        else edOrder(p, esBearing(poi.x, poi.y, p.x, p.y) + 90, 6);
      } else {
        const b = esBearing(attacker.x, attacker.y, poi.x, poi.y) + 90 * (i % 2 ? 1 : -1), R = D.sau.standoffNm * ENG_NM;
        const ax = poi.x + R * Math.sin(b * ED_DEG), ay = poi.y + R * Math.cos(b * ED_DEG), d = Math.hypot(ax - p.x, ay - p.y);
        edOrder(p, d > 400 ? esBearing(p.x, p.y, ax, ay) : p.course, d > 400 ? D.sau.prosecuteKn : 5);
      }
    }
  }
}
// Helicopters: deck, launching, transit, buoys, dipping, attack, rtb.
function edHome(world, p) {
  let h = p.home ? world.byId[p.home] : null;
  if (!h || !h.alive) { h = edBlueShips(world).sort((a, b) => edDist(a, p) - edDist(b, p))[0] || null; if (h) p.home = h.id; }
  return h;
}
function edHelos(world, dt) {
  const D = world.scenario.doctrine.blue.helo, S = world.sau, thr = edBlueThreat(world);
  for (const p of world.platforms) {
    if (p.side !== 'blue' || p.kind !== 'helicopter' || !p.alive) continue;
    const home = edHome(world, p), st = p.doc;
    if (!p.airborne) {
      if (home) { p.x = home.x; p.y = home.y; p.course = home.course; p.speed = 0; p.order = { course: home.course, speed: 0 }; }
      p.fuel = Math.min(p.enduranceS, p.fuel + dt * p.enduranceS / Math.max(60, D.turnaroundS));
      if (st.state === 'launching') {
        if (world.t >= st.until) { p.airborne = true; p.speed = 0; st.state = 'transit'; world.stats.blue.sorties++; esEvent(world, 'blue', 'helo', `${p.name} airborne from ${home ? home.name : 'deck'} (fuel ${Math.round(p.fuel / 60)} min)`); }
        continue;
      }
      const tasked = (S && thr) || (thr && thr.state === 'held' && esRank(thr.cls) >= 2);
      if (!tasked && edHeloScreens(p) && (edHeloLine(p) || (world.hvu && world.hvu.alive)) && world.t >= p.readyAtS && world.t >= (st.until || 0) && p.fuel >= 0.9 * p.enduranceS) {
        st.state = 'launching'; st.until = world.t + D.launchDelayS;
        esEvent(world, 'blue', 'helo', `${p.name} ordered to launch for the planned screen (${p.plan.helo.pattern})`);
        continue;
      }
      if (tasked && world.t >= p.readyAtS && world.t >= (st.until || 0) && p.fuel >= 0.9 * p.enduranceS && (p.weaponsLeft.lwt > 0 || Object.values(p.buoysLeft).some(n => n > 0) || p.sensors.length)) {
        st.state = 'launching'; st.until = world.t + D.launchDelayS;
        esEvent(world, 'blue', 'helo', `${p.name} ordered to launch from ${home ? home.name : 'deck'} against ${thr.id}`);
      }
      continue;
    }
    // airborne
    p.fuel -= dt * (edBusyDip(p) ? 1.1 : 1);
    world.stats.blue.heloAirS += dt;
    const back = home ? edDist(p, home) / (D.transitKn * DYN_KN) : 0;
    if (st.state !== 'rtb' && p.fuel <= back + D.reserveS) {
      st.state = 'rtb'; edAbortDip(p);
      esEvent(world, 'blue', 'helo', `${p.name} bingo fuel (${Math.round(p.fuel / 60)} min left), returning to ${home ? home.name : 'base'}`);
    }
    if (st.state === 'rtb') {
      if (edBusyDip(p)) continue;
      if (!home) { edOrder(p, p.course, D.transitKn); continue; }
      const d = edDist(p, home);
      if (d < 300) {
        p.airborne = false; st.state = 'deck'; st.until = world.t + D.recoveryS + D.turnaroundS; p.waypoints = []; p.hold = undefined; p.dipM = 0;
        esEvent(world, 'blue', 'helo', `${p.name} recovered on ${home.name} with ${Math.round(Math.max(0, p.fuel) / 60)} min fuel; turnaround ${Math.round((D.recoveryS + D.turnaroundS) / 60)} min`);
      } else edOrder(p, esBearing(p.x, p.y, home.x + home.speed * 60 * Math.sin(home.course * ED_DEG), home.y + home.speed * 60 * Math.cos(home.course * ED_DEG)), d < 1500 ? Math.max(20, d / 60) : D.transitKn);
      continue;
    }
    /* flying a user order (sim/engageOrders.js): fuel and bingo above still apply, the task machine below does not */
    if (p.orderCtl) continue;
    if (!thr && edHeloScreens(p) && (edHeloLine(p) || (world.hvu && world.hvu.alive))) { edHeloScreen(world, p, D); continue; }
    if (thr && st.state === 'screen') { if (edBusyDip(p)) continue; p.waypoints = []; st.state = 'transit'; }
    if (!thr) { if (!edBusyDip(p)) { st.state = 'rtb'; esEvent(world, 'blue', 'helo', `${p.name} no task, returning to ${home ? home.name : 'base'}`); } continue; }
    const poi = edPoi(thr), held = thr.state === 'held';
    if (st.state === 'attack') {
      if (edBusyDip(p)) continue;
      const c = world.pictures.blue.contacts.find(q => q.id === st.contactId);
      if (!c || c.state !== 'held' || !(p.weaponsLeft.lwt > 0)) { st.state = 'dipping'; continue; }
      const e = edEst(c), ix = edIntercept(p.x, p.y, D.transitKn * DYN_KN, e.x, e.y, e.vx, e.vy), aim = ix ? { x: e.x + e.vx * ix.tau, y: e.y + e.vy * ix.tau } : e;
      const d = edDist(p, aim);
      if (d <= ENG_WEAPONS.lwt.dropRangeM) {
        edHeloDrop(world, p, c, aim);
        st.state = 'dipping';
      } else edOrder(p, esBearing(p.x, p.y, aim.x, aim.y), d < 2000 ? 60 : D.transitKn);
      continue;
    }
    if (st.state === 'transit') {
      if (edDist(p, poi) <= 2 * ENG_NM) {
        const recent = world.buoyFields.some(f => Math.hypot(f.x - poi.x, f.y - poi.y) < 3 * ENG_NM && world.t - f.t < 3600);
        if (!held && !recent && Object.values(p.buoysLeft).some(n => n > 0)) edStartBuoys(world, p, thr, poi);
        else { st.state = 'dipping'; st.dipN = 0; }
      } else edOrder(p, esBearing(p.x, p.y, poi.x, poi.y), D.transitKn);
      continue;
    }
    if (st.state === 'buoys') { edFlyBuoys(world, p); continue; }
    if (st.state === 'dipping') {
      if (edBusyDip(p) || (p.waypoints && p.waypoints.length)) continue;
      if (edDist(p, poi) > 6 * ENG_NM) { st.state = 'transit'; continue; }
      st.dipN = (st.dipN || 0) + 1;
      let x, y;
      if (held) { const b = esBearing(poi.x, poi.y, p.x, p.y) * ED_DEG, r = 1500; x = poi.x + r * Math.sin(b); y = poi.y + r * Math.cos(b); }
      else {
        const R = Math.min(3 * ENG_NM, 0.5 * esDatumRadius(thr, world.t, world.scenario.doctrine.blue.classify.datumSpeedKn)), k = st.dipN % 4, a = (st.dipN * 137) * ED_DEG;
        x = poi.x + (k === 0 ? 0 : R * Math.sin(a)); y = poi.y + (k === 0 ? 0 : R * Math.cos(a));
      }
      p.waypoints = [{ x, y, dip: D.dipDepthM, hold: D.dipTimeS }]; p.order = { ...(p.order || {}), speed: D.transitKn * DYN_KN };
      esEvent(world, 'blue', 'helo', `${p.name} dips at ${esRef(world, 'blue', x, y)} (dome to ${D.dipDepthM} m)`);
    }
  }
}
// Planner overlay: a helicopter with a screening pattern (p.plan.helo) launches when ready and, while no threat is held, dips at stations
// relative to the HVU's base course (dip-ahead: 6 nm ahead, alternately 25 deg either side; dip-flank: 5 nm on alternate beams 80 deg off;
// buoy-barrier: first lays a passive line across the track 10 nm ahead, then dips ahead) [placeholder geometry]. One dip cycle lasts
// intervalMin: transit to the next dip point, then the dome stays down for the rest of it (at least dipTimeS). Fuel and bingo as usual.
const ED_SCREEN_GEOM = { aheadNm: 6, aheadDeg: 25, flankNm: 5, flankDeg: 80, barrierNm: 10, barrierN: 6, barrierSpacingNm: 2 };
const edHeloScreens = p => !!(p.plan && p.plan.helo && p.plan.helo.pattern !== 'reserve');
/* barrier planner (sim/plannerBarrier.js): 'dip-line' with absolute points, dipped in turn (no HVU needed) */
const edHeloLine = p => !!(p.plan && p.plan.helo && p.plan.helo.points && p.plan.helo.points.length);
function edHeloLineDip(world, p, D) {
  const st = p.doc, H = p.plan.helo;
  if (st.state !== 'screen') { st.state = 'screen'; st.screenN = st.screenN || 0; }
  if (edBusyDip(p) || (p.waypoints && p.waypoints.length)) return;
  const q = H.points[st.screenN % H.points.length], v = D.transitKn * DYN_KN;
  st.screenN++;
  const hold = Math.max(D.dipTimeS, H.intervalMin * 60 - Math.hypot(q.x - p.x, q.y - p.y) / v);
  p.waypoints = [{ x: q.x, y: q.y, dip: D.dipDepthM, hold }]; p.order = { ...(p.order || {}), speed: v };
  esEvent(world, 'blue', 'helo', `${p.name} barrier dip ${esRef(world, 'blue', q.x, q.y)} (${Math.round(hold / 60)} min)`);
}
// Barrier planner: ships with a patrol loop (p.plan.patrol) fly it again and again while not in the SAU or evading; screen mode from the plan.
function edPatrols(world) {
  for (const p of edBlueShips(world)) {
    const L = p.plan && p.plan.patrol; if (!L || p.evadeUntil > world.t || p.orderCtl) continue;
    if (p.inSau) { p.patrolOn = false; continue; }
    if (!p.patrolOn || !p.waypoints || !p.waypoints.length) {
      let k = 0; if (!p.patrolOn) for (let i = 1; i < L.length; i++) if (edDist(L[i], p) < edDist(L[k], p)) k = i;
      p.waypoints = L.slice(k).concat(L.slice(0, k)).map(q => ({ x: q.x, y: q.y, ...(Number.isFinite(q.speedKn) ? { speed: edCap(p, q.speedKn * DYN_KN) } : {}) }));
      if (!p.patrolOn) p.order = { ...(p.order || {}), speed: edCap(p, (L[(k + L.length - 1) % L.length].speedKn ?? 10) * DYN_KN) };
      p.patrolOn = true;
    }
    p.activeOn = !!p.plan.active;
  }
}
function edHeloScreen(world, p, D) {
  if (edHeloLine(p)) { edHeloLineDip(world, p, D); return; }
  const st = p.doc, h = world.hvu, cv = world.convoyState, G = ED_SCREEN_GEOM, pat = p.plan.helo.pattern, base = cv ? cv.base : h.course;
  if (st.state === 'buoys') { edFlyBuoys(world, p); if (st.state !== 'dipping') return; }
  if (st.state !== 'screen') { st.state = 'screen'; st.screenN = st.screenN || 0; }
  if (edBusyDip(p) || (p.waypoints && p.waypoints.length)) return;
  if (pat === 'buoy-barrier' && (p.buoysLeft.buoyP || 0) > 0) {
    const last = st.barrier, b = base * ED_DEG, ahead = last ? (last.x - h.x) * Math.sin(b) + (last.y - h.y) * Math.cos(b) : -1;
    if (ahead < 1 * ENG_NM) {
      const cx = h.x + G.barrierNm * ENG_NM * Math.sin(b), cy = h.y + G.barrierNm * ENG_NM * Math.cos(b);
      st.barrier = { x: cx, y: cy };
      edLayBuoys(world, p, { pattern: 'line', type: 'buoyP', n: Math.min(G.barrierN, p.buoysLeft.buoyP), spacing: G.barrierSpacingNm * ENG_NM, cx, cy, orient: base + 90 });
      return;
    }
  }
  st.screenN++;
  const flank = pat === 'dip-flank', H = p.plan.helo, sec = Number.isFinite(H.sectorDeg);
  /* optional sectorDeg / rangeNm: dips alternate 15 deg either side of that relative bearing (planner asset tests) */
  const rel = sec ? H.sectorDeg + (st.screenN % 2 ? 15 : -15) : flank ? (st.screenN % 2 ? G.flankDeg : -G.flankDeg) : (st.screenN % 2 ? G.aheadDeg : -G.aheadDeg), R = (sec ? H.rangeNm : flank ? G.flankNm : G.aheadNm) * ENG_NM;
  const v = D.transitKn * DYN_KN, hv = h.speed, b0 = (base + rel) * ED_DEG;
  let x = h.x + R * Math.sin(b0), y = h.y + R * Math.cos(b0);
  const tt = Math.hypot(x - p.x, y - p.y) / v;
  x += hv * tt * Math.sin(base * ED_DEG); y += hv * tt * Math.cos(base * ED_DEG);
  const travel = Math.hypot(x - p.x, y - p.y) / v, hold = Math.max(D.dipTimeS, p.plan.helo.intervalMin * 60 - travel);
  p.waypoints = [{ x, y, dip: D.dipDepthM, hold }]; p.order = { ...(p.order || {}), speed: v };
  esEvent(world, 'blue', 'helo', `${p.name} screen dip ${esRef(world, 'blue', x, y)} (${pat}, ${Math.round(hold / 60)} min)`);
}
function edStartBuoys(world, p, thr, poi) {
  const D = world.scenario.doctrine.blue.helo, R = Math.max(1.5 * ENG_NM, Math.min(5 * ENG_NM, 0.7 * esDatumRadius(thr, world.t, world.scenario.doctrine.blue.classify.datumSpeedKn)));
  const plan = [];
  const nP = Math.min(D.buoysPerPattern, p.buoysLeft.buoyP || 0), nA = Math.min(D.activeBuoysPerPattern, p.buoysLeft.buoyA || 0);
  if (nP) for (const q of layPattern('circle', { cx: poi.x, cy: poi.y, n: nP, spacing: 2 * R * Math.sin(Math.PI / Math.max(2, nP)) })) plan.push({ ...q, type: 'buoyP' });
  if (nA) for (const q of layPattern('circle', { cx: poi.x, cy: poi.y, n: nA, spacing: R * Math.sin(Math.PI / Math.max(2, nA)), orient: 60 })) plan.push({ ...q, type: 'buoyA' });
  if (!plan.length) { p.doc.state = 'dipping'; return; }
  edSortRoute(p, plan);
  edBeginPattern(world, p, plan);
  world.buoyFields.push({ x: poi.x, y: poi.y, t: world.t, by: p.id });
  esEvent(world, 'blue', 'buoy', `${p.name} begins laying a sonobuoy pattern of ${plan.length} around ${thr.id}: ${nP} passive in a ${esNmTxt(R)} ring${nA ? `, ${nA} active inside` : ''}`, { pattern: 'begin', by: p.id, planned: plan.length });
}
// Buoy patterns: begun with a plan of n drops; each drop counts (doc.planLaid); the pattern ends complete or abandoned (k of n, with the reason).
function edBeginPattern(world, p, plan) {
  edEndPattern(world, p, 'retasked');
  Object.assign(p.doc, { state: 'buoys', plan, planN: plan.length, planLaid: 0, planOpen: true });
}
export function edEndPattern(world, p, why) {
  const st = p.doc; if (!st.planOpen) return;
  st.planOpen = false;
  const k = st.planLaid || 0, n = st.planN || 0, left = Object.entries(p.buoysLeft).map(([q, m]) => `${m} ${ENG_SENSORS[q].label}`).join(', ');
  if (why === 'complete') esEvent(world, 'blue', 'buoy', `${p.name} completes sonobuoy pattern (${k === n ? `${n} buoys` : `${k} of ${n} buoys laid`}); ${left} left`, { pattern: 'end', by: p.id, laid: k, planned: n });
  else esEvent(world, 'blue', 'buoy', `${p.name} sonobuoy pattern abandoned after ${k} of ${n} (${why})`, { pattern: 'end', by: p.id, laid: k, planned: n });
  st.plan = [];
}
function edSortRoute(p, plan) {
  let cur = { x: p.x, y: p.y }; const out = [];
  while (plan.length) { let k = 0; for (let i = 1; i < plan.length; i++) if (edDist(plan[i], cur) < edDist(plan[k], cur)) k = i; cur = plan.splice(k, 1)[0]; out.push(cur); }
  plan.push(...out);
}
// Fly a drop plan (helicopter or fixed wing): drop when within 300 m of the next point. Only aircraft ever create buoys.
export function edFlyBuoys(world, p) {
  const st = p.doc, plan = st.plan || [], kn = p.kind === 'fixedwing' ? 200 : 90;
  while (plan.length && edDist(p, plan[0]) < 300) {
    const q = plan.shift();
    if ((p.buoysLeft[q.type] || 0) > 0 && (p.kind === 'helicopter' || p.kind === 'fixedwing') && p.airborne) {
      p.buoysLeft[q.type]--;
      world.buoys.push({ id: `b${++world.buoySeq}`, owner: p.id, laidBy: p.id, type: q.type, x: q.x, y: q.y, laidT: world.t, life: ENG_SENSORS[q.type].lifeS, alive: true });
      world.stats.blue.buoysLaid++; st.planLaid = (st.planLaid || 0) + 1;
    }
  }
  if (!plan.length) {
    edEndPattern(world, p, 'complete');
    st.state = p.kind === 'fixedwing' ? 'orbit' : 'dipping'; st.dipN = 0; return;
  }
  edOrder(p, esBearing(p.x, p.y, plan[0].x, plan[0].y), kn);
}
/** Script / doctrine: a fixed-wing aircraft (or helicopter) lays a buoy pattern at a point. pattern: line | circle | grid. */
export function edLayBuoys(world, p, o) {
  const pts = layPattern(o.pattern || 'line', { cx: o.cx, cy: o.cy, n: o.n || 8, spacing: o.spacing || 2 * ENG_NM, orient: o.orient ?? 90 });
  const plan = pts.map(q => ({ ...q, type: o.type || 'buoyP' }));
  edSortRoute(p, plan);
  edBeginPattern(world, p, plan); p.doc.orbit = { x: o.cx, y: o.cy };
  world.buoyFields.push({ x: o.cx, y: o.cy, t: world.t, by: p.id });
  esEvent(world, 'blue', 'buoy', `${p.name} begins laying a ${o.pattern || 'line'} of ${plan.length} ${ENG_SENSORS[o.type || 'buoyP'].label}s ${esRef(world, 'blue', o.cx, o.cy)}`, { pattern: 'begin', by: p.id, planned: plan.length });
}
// Fixed-wing aircraft: home base [placeholder] ED_MPA_BASE_NM west of the area centre unless the scenario gives base {x, y} (m); transit at
// ED_MPA_TRANSIT_KN; bingo when the fuel left equals the transit home plus ED_MPA_RESERVE_S. Fuel stops being counted once off the map.
const ED_MPA_BASE_NM = 200, ED_MPA_TRANSIT_KN = 230, ED_MPA_RESERVE_S = 1200;
export const edMpaBase = p => (p.base && Number.isFinite(p.base.x) && Number.isFinite(p.base.y) ? p.base : { x: -ED_MPA_BASE_NM * ENG_NM, y: 0 });
export const edMpaBingoS = p => edDist(p, edMpaBase(p)) / (ED_MPA_TRANSIT_KN * DYN_KN) + ED_MPA_RESERVE_S;
function edMpa(world, dt) {
  for (const p of world.platforms) {
    if (p.side !== 'blue' || p.kind !== 'fixedwing' || !p.alive || !p.airborne || !p.inPlay) continue;
    p.fuel -= dt;
    const st = p.doc, base = edMpaBase(p);
    if (st.state !== 'depart' && p.fuel <= edMpaBingoS(p)) {
      edEndPattern(world, p, 'bingo fuel');
      st.state = 'depart';
      const relay = edBlueShips(world).sort((a, b) => edDist(a, p) - edDist(b, p))[0];
      for (const b of world.buoys) if (b.owner === p.id && relay) b.owner = relay.id;
      esEvent(world, 'blue', 'helo', `${p.name} bingo fuel (${Math.round(p.fuel / 60)} min left, ${Math.round((edMpaBingoS(p) - ED_MPA_RESERVE_S) / 60)} min transit home): departs; buoy monitoring handed to ${relay ? relay.name : 'nobody'}`);
    }
    if (st.state === 'depart') {
      edOrder(p, esBearing(p.x, p.y, base.x, base.y), ED_MPA_TRANSIT_KN);
      if (edDist(p, base) < 5 * ENG_NM || edDist(p, { x: 0, y: 0 }) > 200 * ENG_NM) { p.inPlay = false; st.departFuel = p.fuel; }
      continue;
    }
    if (st.state === 'buoys') { edFlyBuoys(world, p); continue; }
    const o = st.orbit || { x: p.x, y: p.y }, r = edDist(p, o), b = esBearing(o.x, o.y, p.x, p.y);
    edOrder(p, r > 4 * ENG_NM ? esBearing(p.x, p.y, o.x, o.y) : b + 100, 200);
  }
}
// Blue weapon release: classification + track error + range, ship tube preferred when in range now, else the nearest armed airborne helicopter.
// Units under a user order (sim/engageOrders.js) that hold fire (EMCON silent) are never chosen; helicopters flying a user order are not vectored;
// a contact a unit prosecutes on the user's order is left to that unit.
/** Release rule of blue doctrine for a held contact: classification and track error (relaxed while blue is under torpedo attack). */
export function edReleaseOk(world, c) {
  const R = world.scenario.doctrine.blue.release, urgent = world.flags.blue.attackedT !== null && world.t - world.flags.blue.attackedT < 900;
  const el = { major: esTrackError(world, c) }, need = esRank(R.classification);
  return (esRank(c.cls) >= need && el.major <= R.ellipseM) || (urgent && esRank(c.cls) >= 2 && el.major <= R.urgentEllipseM);
}
/** Ship tube shot from p at held contact c (intercept aim, doctrine presets); returns the torpedo or null. */
export function edShipFire(world, p, c, why = '') {
  const R = world.scenario.doctrine.blue.release, e = edEst(c), W = ENG_WEAPONS.lwt;
  const ix = edIntercept(p.x, p.y, W.torp.speedSearch, e.x, e.y, e.vx, e.vy), aim = ix ? { x: e.x + e.vx * ix.tau, y: e.y + e.vy * ix.tau } : e;
  const tp = edFire(world, p, 'lwt', aim, { contactId: c.id, params: { searchDepth: edDepthOf(world, c) ?? R.searchDepthM, runDepth: Math.min(60, edDepthOf(world, c) ?? 60) } });
  if (tp) { world.shots.set(c.id, { torp: tp.id, t: world.t }); esEvent(world, 'blue', 'weapon', `${p.name} fires lightweight torpedo ${tp.id} at ${ES_CLASS_LABEL[c.cls]} ${c.id}, bearing ${esBrgTxt(esBearing(p.x, p.y, e.x, e.y))}, ${esKyd(edDist(p, e))}${why}`); }
  return tp;
}
/** Helicopter drop on held contact c at aim (doctrine presets); returns the torpedo or null. */
export function edHeloDrop(world, p, c, aim) {
  const D = world.scenario.doctrine.blue.helo;
  const tp = edFire(world, p, 'lwt', aim, { contactId: c.id, params: { runOutDist: 60, searchDepth: edDepthOf(world, c) ?? D.searchDepthM, runDepth: edDepthOf(world, c) ?? D.searchDepthM } });
  if (tp) { world.shots.set(c.id, { torp: tp.id, t: world.t }); esEvent(world, 'blue', 'weapon', `${p.name} drops lightweight torpedo ${tp.id} on ${ES_CLASS_LABEL[c.cls]} ${c.id} (track error ${esKyd(esTrackError(world, c))})`); }
  return tp;
}
/** Live (unresolved) blue shot on contact c, or a re-attack delay still running. */
export function edShotPending(world, c) {
  const R = world.scenario.doctrine.blue.release, shot = world.shots.get(c.id);
  if (!shot) return false;
  const tp = world.torps.find(q => q.id === shot.torp); if (tp && tp.status !== 'hit' && tp.status !== 'expired') return true;
  return world.t - (shot.end ?? shot.t) < R.reattackDelayS;
}
function edBlueFire(world) {
  const urgent = world.flags.blue.attackedT !== null && world.t - world.flags.blue.attackedT < 900;
  for (const c of world.pictures.blue.contacts) {
    if (c.state !== 'held' || world.t - c.lastT > 120) continue;
    /* a unit prosecuting this contact on the user's order is its designated attacker (sim/engageOrders.js) */
    if (world.ordTargets && world.ordTargets.has(c.id)) continue;
    if (!edReleaseOk(world, c)) continue;
    if (edShotPending(world, c)) continue;
    if (world.platforms.some(h => h.kind === 'helicopter' && h.doc && h.doc.state === 'attack' && h.doc.contactId === c.id)) continue;
    const e = edEst(c), W = ENG_WEAPONS.lwt;
    const ships = edBlueShips(world).filter(p => p.weaponsLeft.lwt > 0 && !p.holdFire && edDist(p, e) <= W.maxLaunchRangeM).sort((a, b) => edDist(a, e) - edDist(b, e));
    if (ships.length) { edShipFire(world, ships[0], c, urgent ? ' (counter-fire)' : ''); continue; }
    const helo = world.platforms.filter(h => h.kind === 'helicopter' && h.alive && h.airborne && h.weaponsLeft.lwt > 0 && !h.holdFire && !h.orderCtl && h.doc.state !== 'rtb' && edDist(h, e) < 12 * ENG_NM).sort((a, b) => edDist(a, e) - edDist(b, e))[0];
    if (helo) { helo.doc.state = 'attack'; helo.doc.contactId = c.id; edAbortDip(helo); esEvent(world, 'blue', 'weapon', `${helo.name} vectored to attack ${ES_CLASS_LABEL[c.cls]} ${c.id} (${esNmTxt(edDist(helo, e))} to run)`); }
  }
}
// Torpedo alarm: evasion of threatened ships (evasion.js rule, decoys) and a counter-fire datum at the estimated launch point.
function edBlueAlarms(world) {
  const D = world.scenario.doctrine.blue, rule = cleanEvasion(D.evasion.rule);
  for (const a of world.alarms.blue.values()) {
    if (world.t - a.lastT > 60) continue;
    world.flags.blue.attackedT = world.flags.blue.attackedT ?? world.t;
    if (world.t - world.flags.blue.attackedT > 900) world.flags.blue.attackedT = world.t;
    let tc = null;
    if (a.hist.length >= 2) { const f = a.hist[0], l = a.hist[a.hist.length - 1]; if (Math.hypot(l.x - f.x, l.y - f.y) > 400) tc = esBearing(f.x, f.y, l.x, l.y); }
    if (!a.datum && tc !== null) {
      a.datum = true;
      const bx = a.first.x - 3000 * Math.sin(tc * ED_DEG), by = a.first.y - 3000 * Math.cos(tc * ED_DEG), P = world.pictures.blue;
      // v73: a contact already within 3 nm of the firing point becomes the torpedo datum (a lost one re-anchored there); otherwise a fresh one
      const near = P.contacts.filter(c => c.state !== 'dropped' && (c.track || c.datum) && Math.hypot(edPoi(c).x - bx, edPoi(c).y - by) < 3 * ENG_NM).sort((p1, p2) => Math.hypot(edPoi(p1).x - bx, edPoi(p1).y - by) - Math.hypot(edPoi(p2).x - bx, edPoi(p2).y - by))[0];
      // one salvo, one datum: alarms within ED_SALVO_S of a torpedo datum (blue cannot tell which launcher each torpedo came from) keep the first
      const salvo = P.contacts.find(c => c.state !== 'dropped' && c.torpDatum && world.t - c.torpDatum.t < ED_SALVO_S);
      if (salvo || (near && near.torpDatum && world.t - near.torpDatum.t < 600)) { /* the same salvo: keep the first (longest-track) estimate */ }
      else if (near) {
        near.torpDatum = { t: world.t, x: bx, y: by }; near.everProbable = true;
        if (near.state === 'lost') near.datum = { x: bx, y: by, t: world.t, r0: 4000 };
        esEvent(world, 'blue', 'lost', `Torpedo datum: ${near.id} ${near.state === 'lost' ? 're-anchored' : 'confirmed'} near the reciprocal of the torpedo track, ${esRef(world, 'blue', bx, by)}`, { contact: near.id });
        if (!world.sau && D.sau.auto) edFormSau(world, 'torpedo attack');
      } else {
        const c = { id: 'C' + (++P.seq), side: 'blue', truthId: `torpdatum:${a.torpId}`, isFalse: false, cls: 'lost', state: 'lost', track: null, born: world.t, lastT: world.t, recent: [], hint: null, datum: { x: bx, y: by, t: world.t, r0: 4000 }, torpDatum: { t: world.t, x: bx, y: by }, everProbable: true, intercept: false, lastActiveT: -1e9, holders: {}, nMeas: 0 };
        P.contacts.push(c);
        esEvent(world, 'blue', 'lost', `Torpedo datum ${c.id} established on the reciprocal of the torpedo track, ${esRef(world, 'blue', bx, by)}`, { contact: c.id });
        if (!world.sau && D.sau.auto) edFormSau(world, 'torpedo attack');
      }
    }
    for (const p of edBlueShips(world)) {
      const d = Math.hypot(p.x - a.last.x, p.y - a.last.y); if (d > 7000) continue;
      const closing = tc === null || Math.abs(edWrap(esBearing(a.last.x, a.last.y, p.x, p.y) - tc)) < 70;
      if (!closing) continue;
      const rec = world.evading.get(p.id), o = ruleOrder(rule, p, a.last, rec, world.t);
      if (o && (!rec || world.t - rec.t >= 10)) {
        p.order = { ...(p.order || {}), course: o.course, speed: edCap(p, o.speed) }; p.waypoints = []; p.evadeUntil = world.t + 240;
        world.evading.set(p.id, { t: world.t, t0: rec ? rec.t0 : world.t, torp: a.torpId });
        if (world.t - (world.evadeLog.get(p.id) ?? -1e9) >= 180) world.evadeLog.set(p.id, world.t), esEvent(world, 'blue', 'evade', `${p.name} evades torpedo: ${rule.name} away, course ${esBrgTxt(o.course)}, ${Math.round(o.speed / DYN_KN)} kn`);
      }
      if (D.evasion.decoy && d < D.evasion.decoyRangeM) edDecoy(world, p);
    }
  }
}
/** One blue doctrine pass. */
export function edBlueTick(world, dt) {
  edBlueAlarms(world);
  edSau(world);
  edConvoy(world);
  edPatrols(world);
  edHelos(world, dt);
  edMpa(world, dt);
  edBlueFire(world);
  // a pattern left unfinished (bingo / no task -> rtb, vectored to attack, aircraft lost) is reported as abandoned with the count actually laid
  for (const p of world.platforms) if (p.side === 'blue' && p.doc && p.doc.planOpen && (p.doc.state !== 'buoys' || !p.alive || !p.airborne)) {
    edEndPattern(world, p, !p.alive ? 'aircraft lost' : p.doc.state === 'rtb' ? 'returning to deck' : p.doc.state === 'attack' ? 'retasked to attack' : p.doc.state === 'depart' ? 'bingo fuel' : 'retasked');
  }
  for (const p of edBlueShips(world)) if (p.evadeUntil && p.evadeUntil <= world.t) { p.evadeUntil = 0; world.evading.delete(p.id); if (p === world.hvu && world.convoyState) edHvuWaypoints(world); }
}

// ---------------- red ----------------
export function edRedTarget(world, sub) {
  const cs = world.pictures.red.contacts.filter(c => c.state === 'held' && c.track && c.hint !== 'dipping sonar' && c.hint !== 'active buoy');
  // v71: every high-value contact (merchant signature, or a protected warship marked hv) is a candidate. When a protected warship is among them, the
  // nearest estimate goes first (the one the submarine can reach; most reports break a tie); with merchants only, the best-held one as before
  // (two contacts on one merchant are common, and the v70 seeds depend on that choice).
  const hvs = cs.filter(c => c.hint === 'merchant' || c.hint === 'high-value');
  const hvu = hvs.some(c => c.hint === 'high-value') && hvs.length > 1 ? hvs.map(c => ({ c, d: edDist(sub, edEst(c)) })).sort((a, b) => a.d - b.d || b.c.nMeas - a.c.nMeas)[0].c : hvs.sort((a, b) => b.nMeas - a.nMeas)[0];
  return { hvu: hvu || null, all: cs };
}
// ---------- v94: the red submarine reads the water ----------
// The sonic layer depth (SLD) and below-layer gradient (BLG) of the engagement's ocean (the analytic provider's own layer, else sspMetrics of the
// scenario's sound-speed profile), worked out once per run. A layer counts when it is at least 25 m deep and the speed falls below it (BLG < 0:
// a shadow zone forms under it). Imported gridded water varies by place; the scenario's base profile stands for all of it [simplification].
export function edLayer(world) {
  if (world._layer) return world._layer;
  let L = { sld: 0, blg: NaN, axis: NaN, critical: NaN, from: 'none' };
  try {
    if (world.provider && world.provider.name === 'analytic') L = { sld: world.env && world.env.layerDepthM > 0 ? world.env.layerDepthM : 0, blg: -1, axis: NaN, critical: NaN, from: 'analytic' };
    else if (world.scenario.ocean) {
      const env = buildEnvironment({ ocean: world.scenario.ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 1500 }, rmax: 1000 }), { c, dz, nz } = env.profile, z = [], cc = [];
      for (let i = 0; i < nz; i += 2) { z.push(i * dz); cc.push(c[i]); }
      const m = sspMetrics(z, cc); L = { sld: m.sld || 0, blg: m.blg, axis: m.axis, critical: m.critical, from: 'profile' };
    }
  } catch { /* keep no layer */ }
  return (world._layer = L);
}
const ED_LAYER_MIN_M = 25, ED_SEABED_CLEAR_M = 30;
/**
 * Depths the red submarine uses here, from the water: { patrol, quiet, evade, deepest, sld, below, layer, why }.
 * - deepest: the class limit, kept ED_SEABED_CLEAR_M off the seabed under the boat.
 * - with a layer: the patrol depth is the doctrine's, moved clear of the layer when it is within 15 m of it (straddling the layer gives the worst
 *   of both); quiet approach and evasion at least 'below' (SLD + max(30 m, SLD/2)), under the layer and out of the hull sonars' direct path,
 *   never shallower than the doctrine's own depths.
 * - no room under the layer (shallow water): keep low, close to the seabed. No useful layer: the doctrine's fixed depths.
 * doctrine.red.useLayer === false keeps the fixed depths (the pre-v94 behaviour).
 */
export function edRedDepths(world, sub) {
  const D = world.scenario.doctrine.red, C = PLATFORM_CLASSES[sub.cls] || {}, area = world.scenario.area;
  let water = Infinity; try { if (area) water = terrainDepth(area, sub.x, sub.y); } catch { /* open water */ }
  const deepest = Math.max(20, Math.min(C.maxDepthM ?? 300, Number.isFinite(water) ? water - ED_SEABED_CLEAR_M : Infinity));
  const fixed = { patrol: Math.min(D.patrolDepthM, deepest), quiet: Math.min(D.quietDepthM, deepest), evade: Math.min(D.evadeDepthM, deepest), deepest, sld: 0, below: NaN, layer: false };
  if (D.useLayer === false) return { ...fixed, why: 'fixed depths' };
  const L = edLayer(world), sld = Math.round(L.sld || 0);
  if (!(sld >= ED_LAYER_MIN_M) || L.blg >= 0) return { ...fixed, why: 'no useful layer' };
  if (deepest < sld + 25) return { patrol: Math.min(D.patrolDepthM, deepest), quiet: deepest, evade: deepest, deepest, sld, below: NaN, layer: true, why: `no room under the ${sld} m layer: low, near the seabed` };
  const below = Math.min(deepest, Math.round(sld + Math.max(30, sld / 2)));
  const off = z => (Math.abs(z - sld) < 15 ? (z < sld ? Math.max(20, sld - 20) : below) : z);
  return { patrol: off(Math.min(D.patrolDepthM, deepest)), quiet: Math.max(below, Math.min(D.quietDepthM, deepest)), evade: Math.max(below, Math.min(D.evadeDepthM, deepest)), deepest, sld, below, layer: true, why: `layer at ${sld} m` };
}
/** Evasion depth against a threat: put the layer between the boat and the sensor. from.kind 'dip' (dipping sonar, below the layer) or 'buoy' send
 *  the boat deeper still if there is room (150 m under the dome), else up into the layer; a ship's hull sonar or a torpedo: the usual deep evasion. */
export function edRedEvadeDepth(world, sub, from) {
  const R = edRedDepths(world, sub); if (!R.layer || !Number.isFinite(R.below)) return { z: R.evade, R, why: R.why };
  const zt = from && from.kind === 'dip' ? world.scenario.doctrine.blue.helo.dipDepthM : from && from.kind === 'buoy' ? ENG_SENSORS.buoyA.depth : null;
  if (zt != null && zt > R.sld) {
    if (R.deepest >= zt + 150) return { z: Math.min(R.deepest, Math.max(R.evade, zt + 150)), R, why: `well under the ${from.kind === 'dip' ? 'dipping sonar' : 'buoy'} (~${zt} m)` };
    return { z: Math.max(20, Math.round(R.sld / 2)), R, why: `up into the layer, above the ${from.kind === 'dip' ? 'dipping sonar' : 'buoy'} (~${zt} m), layer at ${R.sld} m` };
  }
  return { z: R.evade, R, why: `under the layer at ${R.sld} m` };
}
function edRedSay(world, sub, kind, text) { esEvent(world, 'red', kind, `${sub.name} ${text}`); }
export function edRedFire(world, sub, c, n, why) {
  const D = world.scenario.doctrine.red, e = edEst(c), W = ENG_WEAPONS.hwt;
  const ix = edIntercept(sub.x, sub.y, W.torp.speedSearch, e.x, e.y, e.vx, e.vy), aim = ix ? { x: e.x + e.vx * ix.tau, y: e.y + e.vy * ix.tau } : e;
  if (Math.hypot(aim.x - sub.x, aim.y - sub.y) > W.torp.maxRange * 0.8) return 0;
  let k = 0; const tps = [];
  for (let i = 0; i < n; i++) {
    const off = n === 1 ? 0 : (i - (n - 1) / 2) * 2 * D.spreadDeg / Math.max(1, n - 1);
    const tp = edFire(world, sub, 'hwt', aim, { contactId: c.id, offset: off });
    if (!tp) break;
    k++; tps.push(tp);
  }
  if (k) {
    edRedSay(world, sub, 'weapon', `fires ${k} heavyweight torpedo${k > 1 ? 'es' : ''} at ${c.id} (${c.hint || 'unknown'}-type, est. ${esKyd(edDist(sub, e))}, solution error ${esKyd(esTrackError(world, c))})${why ? ` - ${why}` : ''}`);
    esUmpireSalvo(world, sub, c, tps);
  }
  return k;
}
export function edRedEvade(world, sub, from, sprint, why) {
  const D = world.scenario.doctrine.red, st = sub.doc, away = esBearing(from.x, from.y, sub.x, sub.y), side = edWrap(sub.course - away) >= 0 ? 1 : -1;
  st.state = 'evade'; st.t0 = world.t; st.evadeCourse = esNorm360(away + side * 60); st.sprintUntil = sprint ? world.t + D.evadeSprintS : world.t; st.until = world.t + D.evadeS;
  const ev = edRedEvadeDepth(world, sub, from); st.evadeDepth = ev.z;
  edOrder(sub, st.evadeCourse, sprint ? D.sprintKn : D.quietKn, st.evadeDepth);
  /* log only: one line per submarine and reason per 180 s (the order is still re-issued every tick); outcomes are unchanged */
  const lk = sub.id + '|' + why; if (!world.redEvadeLog) world.redEvadeLog = new Map();
  if (world.t - (world.redEvadeLog.get(lk) ?? -1e9) < 180) return;
  world.redEvadeLog.set(lk, world.t);
  edRedSay(world, sub, 'evade', `evades (${why}): course ${esBrgTxt(st.evadeCourse)}, ${sprint ? `sprint ${D.sprintKn} kn then creep` : `creep ${D.quietKn} kn`}, ${st.evadeDepth < sub.z - 5 ? 'up' : 'down'} to ${Math.round(st.evadeDepth)} m (${ev.why})`);
}
// Barrier planner: a submarine with a transit goal (sub.transit {x, y, speedKn, depthM}) heads for it at its own speed and depth, never begins an
// approach, evades torpedoes (above) and active sonar close aboard, and counter-fires at a prosecuting escort as in the approach doctrine.
function edRedTransit(world, sub, T, aw, D) {
  const st = sub.doc, G = sub.transit;
  if (st.state === 'evade' && world.t < st.until) { edOrder(sub, st.evadeCourse, world.t < st.sprintUntil ? D.sprintKn : D.quietKn, st.evadeDepth ?? edRedDepths(world, sub).evade); return; }
  st.state = 'transit';
  const counter = aw && world.t - aw.lastT < 120 && aw.kind === 'ship' && aw.estRange < 12000;
  if (counter && D.counterFire && sub.weaponsLeft.hwt > 0 && world.t - (st.counterT || -1e9) > 600) {
    const off = c => Math.abs(edWrap(esBearing(sub.x, sub.y, edEst(c).x, edEst(c).y) - aw.bearing));
    const esc = T.all.filter(c => off(c) <= 10).sort((a, b) => off(a) - off(b))[0];
    if (esc && edDist(sub, edEst(esc)) < D.counterFireRangeM && esTrackError(world, esc) < D.counterFireEllipseM) {
      st.counterT = world.t;
      if (edRedFire(world, sub, esc, 1, 'counter-fire at a prosecuting escort')) { edRedEvade(world, sub, edEst(esc), true, 'after counter-fire'); return; }
    }
  }
  if (counter && aw.estRange < 7000 && world.t - (st.counterEvadeT || -1e9) > 1500) { st.counterEvadeT = world.t; const b = aw.bearing * ED_DEG; edRedEvade(world, sub, { kind: aw.kind, x: sub.x + aw.estRange * Math.sin(b), y: sub.y + aw.estRange * Math.cos(b) }, false, 'counter-detected an active sonar close aboard'); return; }
  /* area planner: a loitering boat (transit.loop) steers round its loop points in turn, the next one when within ED_LOOP_REACH_M */
  if (G.loop && G.loop.length) {
    let q = G.loop[(st.loopK || 0) % G.loop.length];
    if (Math.hypot(q.x - sub.x, q.y - sub.y) < ED_LOOP_REACH_M) { st.loopK = (st.loopK || 0) + 1; q = G.loop[st.loopK % G.loop.length]; }
    edOrder(sub, esBearing(sub.x, sub.y, q.x, q.y), G.speedKn, G.depthM); return;
  }
  edOrder(sub, esBearing(sub.x, sub.y, G.x, G.y), G.speedKn, G.depthM);
}
// Distance at which a loitering submarine turns for its next loop point (m) [placeholder].
const ED_LOOP_REACH_M = 1000;
/** One red doctrine pass (each submarine on its own picture). */
export function edRedTick(world) {
  const D = world.scenario.doctrine.red;
  for (const sub of world.platforms) {
    if (sub.side !== 'red' || sub.kind !== 'submarine' || !sub.alive || !sub.inPlay) continue;
    const st = sub.doc, T = edRedTarget(world, sub), aw = world.aware.get(sub.id);
    // torpedo alarm overrides everything
    const alarm = [...world.alarms.red.values()].filter(a => world.t - a.lastT <= 30 && Math.hypot(a.last.x - sub.x, a.last.y - sub.y) < 7000).sort((a, b) => edDist(a.last, sub) - edDist(b.last, sub))[0];
    if (alarm) {
      if (st.alarmTorp !== alarm.torpId) { st.alarmTorp = alarm.torpId; edRedEvade(world, sub, alarm.last, true, 'torpedo in the water'); }
      else { st.sprintUntil = Math.max(st.sprintUntil, world.t + 60); edOrder(sub, st.evadeCourse, D.sprintKn, st.evadeDepth ?? edRedDepths(world, sub).evade); }
      if (D.decoy && edDist(alarm.last, sub) < D.decoyRangeM) edDecoy(world, sub);
      continue;
    }
    if (sub.transit) { edRedTransit(world, sub, T, aw, D); continue; }
    const counter = aw && world.t - aw.lastT < 120 && aw.kind === 'ship' && aw.estRange < 12000;
    if (st.state === 'patrol') {
      if (T.hvu || T.all.some(c => esRank(c.cls) >= 2)) { st.state = 'approach'; st.legT = world.t; edRedSay(world, sub, 'order', `begins approach on ${(T.hvu || T.all[0]).id} (${(T.hvu || T.all[0]).hint || 'unclassified'})`); }
      else {
        if (world.t - (st.legT || -1e9) > 900) { st.legT = world.t; st.legSign = -(st.legSign || 1); edOrder(sub, sub.patrolCourse + 30 * st.legSign, D.patrolKn, edRedDepths(world, sub).patrol); }
        continue;
      }
    }
    if (st.state === 'evade') {
      if (world.t >= st.until) {
        if (sub.damaged || !(sub.weaponsLeft.hwt > 0)) { st.state = 'escape'; edRedSay(world, sub, 'order', `breaks off and escapes${sub.damaged ? ' (damaged)' : ' (weapons expended)'}`); }
        else if (D.reattack && T.all.length) { st.state = 'approach'; st.legT = world.t; edRedSay(world, sub, 'order', 're-attacks: returns to the approach'); }
        else { st.state = 'escape'; edRedSay(world, sub, 'order', 'no contact held after evasion; escapes'); }
      } else { edOrder(sub, st.evadeCourse, world.t < st.sprintUntil ? D.sprintKn : D.quietKn, st.evadeDepth ?? edRedDepths(world, sub).evade); continue; }
    }
    if (st.state === 'escape') {
      const ref = T.all[0] ? edEst(T.all[0]) : null, c = ref ? esBearing(ref.x, ref.y, sub.x, sub.y) : sub.course;
      edOrder(sub, c, D.quietKn + 1, st.evadeDepth ?? edRedDepths(world, sub).evade);
      continue;
    }
    if (sub.damaged) { st.state = 'escape'; continue; }
    // approach / attack
    const tgt = T.hvu || T.all.slice().sort((a, b) => esRank(b.cls) - esRank(a.cls) || b.nMeas - a.nMeas)[0];
    if (!tgt) { if (world.t - Math.max(...world.pictures.red.contacts.map(c => c.lastT), 0) > 1800) { st.state = 'patrol'; } edOrder(sub, sub.course, D.quietKn, edRedDepths(world, sub).quiet); continue; }
    const e = edEst(tgt), el = { major: esTrackError(world, tgt) }, rng = edDist(sub, e);
    // counter-fire at a prosecuting escort that is pinging close aboard
    if (counter && D.counterFire && sub.weaponsLeft.hwt > (T.hvu ? D.reserveForHvu : 0)) {
      // the pinging escort in red's own picture: the held surface contact closest to the intercept bearing (within 10 deg); never its true identity
      const off = c => Math.abs(edWrap(esBearing(sub.x, sub.y, edEst(c).x, edEst(c).y) - aw.bearing));
      const esc = T.all.filter(c => c !== T.hvu && off(c) <= 10).sort((a, b) => off(a) - off(b))[0];
      if (esc && edDist(sub, edEst(esc)) < D.counterFireRangeM && esTrackError(world, esc) < D.counterFireEllipseM && world.t - (st.counterT || -1e9) > 600) {
        st.counterT = world.t;
        if (edRedFire(world, sub, esc, 1, 'counter-fire at a prosecuting escort')) { edRedEvade(world, sub, edEst(esc), true, 'after counter-fire'); continue; }
      }
    }
    if (counter && aw.estRange < 7000 && !(T.hvu && rng < D.fireRangeM && el.major < D.fireEllipseM)) {
      if (world.t - (st.counterEvadeT || -1e9) > 1500) { st.counterEvadeT = world.t; const b = aw.bearing * ED_DEG; edRedEvade(world, sub, { kind: aw.kind, x: sub.x + aw.estRange * Math.sin(b), y: sub.y + aw.estRange * Math.cos(b) }, false, 'counter-detected an active sonar close aboard'); continue; }
    }
    // fire inside idealFireM, or inside fireRangeM once the range stops closing (closest point of approach) or the boat is counter-detected
    const svx0 = sub.speed * Math.sin(sub.course * ED_DEG), svy0 = sub.speed * Math.cos(sub.course * ED_DEG), closing = (e.x - sub.x) * (e.vx - svx0) + (e.y - sub.y) * (e.vy - svy0) < -0.5 * rng;
    const shotOk = rng < D.idealFireM || (rng < D.fireRangeM && (!closing || counter));
    if (T.hvu && tgt === T.hvu && shotOk && el.major < D.fireEllipseM && sub.weaponsLeft.hwt > 0) {
      const k = edRedFire(world, sub, tgt, Math.min(D.salvo, sub.weaponsLeft.hwt), 'attack on the high-value unit');
      if (k) { edRedEvade(world, sub, e, true, 'after firing'); continue; }
    }
    // approach geometry: intercept course, TMA legs when the solution is poor
    const ix = edIntercept(sub.x, sub.y, D.approachKn * DYN_KN, e.x, e.y, e.vx, e.vy);
    let course = ix ? ix.course : esBearing(sub.x, sub.y, e.x + e.vx * 1200, e.y + e.vy * 1200);
    if (el.major > D.fireEllipseM && world.t - (st.legT || -1e9) >= D.tmaLegS) {
      st.legT = world.t;
      const adv = adviseManoeuvre(tgt.track, { x: sub.x, y: sub.y, course: sub.course, speed: D.approachKn * DYN_KN }, { nCourses: 8, horizon: 600, step: 60 });
      const ok = adv.candidates.filter(q => Math.abs(edWrap(q.course - course)) <= 70);
      st.legSign = -(st.legSign || 1);
      st.legCourse = ok.length ? ok[0].course : course + st.legSign * D.tmaLegDeg;
    }
    if (el.major > D.fireEllipseM && Number.isFinite(st.legCourse)) course = st.legCourse;
    // sprint and drift: when the target is far and opening, or cannot be caught at approach speed, alternate sprintDriftS of sprint (noisy, deaf) with
    // the same time at approach speed (listening); never while recently counter-detected
    const svx = sub.speed * Math.sin(sub.course * ED_DEG), svy = sub.speed * Math.cos(sub.course * ED_DEG), opening = (e.x - sub.x) * (e.vx - svx) + (e.y - sub.y) * (e.vy - svy) > 0;
    const nearestWarship = Math.min(Infinity, ...T.all.filter(c => c !== T.hvu).map(c => edDist(sub, edEst(c))));
    const far = (rng > 1.5 * D.fireRangeM && opening) || !ix, quietOk = (!aw || world.t - aw.lastT > 900) && nearestWarship > D.sprintSafeM;
    const sprint = far && quietOk && Math.floor((world.t - (st.legT0 ?? (st.legT0 = world.t))) / D.sprintDriftS) % 2 === 0;
    if (sprint && !st.sprinting && world.t - (st.sprintLogT ?? -1e9) >= 900 && (st.sprintLogT = world.t)) edRedSay(world, sub, 'order', `sprints at ${D.sprintKn - 2} kn to regain attack position (target est. ${esKyd(rng)})`);
    st.sprinting = sprint;
    if (sprint) { const ix2 = edIntercept(sub.x, sub.y, (D.sprintKn - 2) * DYN_KN, e.x, e.y, e.vx, e.vy); if (ix2) course = ix2.course; }
    { const RD = edRedDepths(world, sub); edOrder(sub, course, sprint ? D.sprintKn - 2 : D.approachKn, sprint ? RD.patrol : RD.quiet); if (!sprint && RD.layer && !st.layerSaid) { st.layerSaid = true; edRedSay(world, sub, 'order', `goes quiet at ${RD.quiet} m for the approach (${RD.why}${Number.isFinite(RD.below) ? ', under it' : ''})`); } }
  }
}
/** Seeded rng helper for doctrine choices that need one (keyed by seed, label and time). */
export const edRng = (world, label) => makeRng(hashSeed(`${world.seed}|doc|${label}|${Math.round(world.t)}`));
/** Damage on a torpedo hit: kill with the weapon's pk for the target size, else damaged (speed capped); a damaged platform dies on the next hit. */
export function edApplyHit(world, tp, target) {
  const W = ENG_WEAPONS[tp.weapon] || ENG_WEAPONS.hwt, C = PLATFORM_CLASSES[target.cls], size = target.kind === 'submarine' ? 'submarine' : (C.lengthM >= 200 ? 'large' : 'surface');
  const u = makeRng(hashSeed(`${world.seed}|dmg|${tp.id}`)).next(), launcher = world.byId[tp.launcherId];
  world.stats[tp.side].hits++;
  if (target.damaged || u < W.pk[size]) {
    target.alive = false; target.speed = 0; target.order = { course: target.course, speed: 0 }; target.waypoints = []; world.stats[tp.side].kills++;
    target.killedBy = { torp: tp.id, weapon: W.label, by: launcher ? launcher.name : '?', t: world.t };
    esEvent(world, 'umpire', 'kill', `${target.name} ${target.kind === 'submarine' ? 'KILLED' : 'SUNK'} by ${W.label} ${tp.id} from ${launcher ? launcher.name : 'unknown'}`);
  } else {
    target.damaged = true; target.speedCapMs = ENG_DAMAGED_SPEED_FRAC * C.maxSpeedKn * DYN_KN;
    esEvent(world, 'umpire', 'hit', `${target.name} HIT and damaged by ${W.label} ${tp.id} from ${launcher ? launcher.name : 'unknown'} (speed limited to ${Math.round(target.speedCapMs / DYN_KN)} kn)`);
  }
}
