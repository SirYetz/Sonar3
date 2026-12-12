// Living engagements from the USER'S OWN SCENARIO (pure, DOM-free): convert the app state (Scenario tab units with sides, kinds, classes, sonars,
// orders and waypoints; the ocean; the map area with its terrain and fronts/eddies; the bottom and noise; the Planner's HVU) into an engagement
// scenario accepted by engValidateScenario (sim/engageScenarios.js). Defaults follow the built-in convoy scenario: the screen listens passively,
// the SAU forms on the first POSSUB HIGH, helicopters are ready 10 and 30 min in, red submarines use the default red doctrine, time limit 4 h.
// Every load, level and timing below is a generic placeholder [placeholder], as in the built-ins. What cannot be mapped is dropped with a warning
// (shown in the Engagement briefing).
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { OCEAN_PRESETS } from '../physics/presets.js';
import { unitSonars, sonarName } from './sensors.js';
import { cleanLoadout, applyLoadout } from './loadout.js';
import { engValidateScenario, ENG_NM } from './engageScenarios.js';

// Sonar preset of a unit -> engagement sensor (ENG_SENSORS key). A warship always also has its hull sonar (as the built-in escorts do).
export const EFS_SENSOR_OF_PRESET = { hullLF: 'hull', towed: 'towed', vds: 'vds', dipping: 'dip', subBow: 'subBow', buoy: null };
// Default loads by class [placeholder] (the built-ins' escort, helicopter and submarine loads).
export const EFS_LOADS = {
  frigate: { weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12 },
  destroyer: { weapons: { lwt: 6 }, decoys: 4, radiatedDB: 138, radiatedRefKn: 12 },
  patrolVessel: { weapons: { lwt: 2 }, decoys: 2, radiatedDB: 140, radiatedRefKn: 12 },
  merchant: { weapons: {}, decoys: 1 },
  submarineDiesel: { weapons: { hwt: 6 }, decoys: 4, radiatedDB: 110, tsDB: 10 },
  submarineNuclear: { weapons: { hwt: 6 }, decoys: 4, radiatedDB: 114, tsDB: 10 },
  helicopter: { weapons: { lwt: 2 }, decoys: 0, buoys: { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600 },
  mpa: { weapons: {}, decoys: 0, buoys: { buoyP: 10 }, enduranceS: 3 * 3600 },
};
export const EFS_DURATION_S = 4 * 3600;
const EFS_HELO_READY_S = [600, 1800, 2400, 3000];
const efsKn = ms => (Number.isFinite(ms) ? ms / DYN_KN : 0);
const efsNorm = b => ((b % 360) + 360) % 360;
// Transit goal of a submarine against a barrier line {a, b, speedKn, depthM, goalNm}: the point goalNm beyond the line, across from the boat.
export function efsBarrierGoal(B, p) {
  const dx = B.b.x - B.a.x, dy = B.b.y - B.a.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = uy, ny = -ux;
  const s = Math.max(0, Math.min(L, (p.x - B.a.x) * ux + (p.y - B.a.y) * uy)), side = (p.x - B.a.x) * nx + (p.y - B.a.y) * ny >= 0 ? 1 : -1, g = (B.goalNm || 8) * ENG_NM;
  return { x: B.a.x + s * ux - side * g * nx, y: B.a.y + s * uy - side * g * ny, speedKn: Number.isFinite(B.speedKn) ? B.speedKn : 6, depthM: Number.isFinite(B.depthM) ? B.depthM : 120 };
}
// Goal of a submarine in the Planner's search area {x0, y0, x1, y1, behaviour, speedKn, depthM}: a loitering boat steers round the box corners
// inset a quarter (clockwise, from the corner nearest to it); a transiting boat heads through the box centre to 8 nm beyond the far edge.
export function efsAreaGoal(A, p) {
  const sp = Number.isFinite(A.speedKn) ? A.speedKn : 4, dz = Number.isFinite(A.depthM) ? A.depthM : 120, cx = (A.x0 + A.x1) / 2, cy = (A.y0 + A.y1) / 2;
  if (A.behaviour === 'transit') { const b = Math.atan2(cx - p.x, cy - p.y), w = Math.abs(A.x1 - A.x0) / 2 + Math.abs(A.y1 - A.y0) / 2 + 8 * ENG_NM; return { x: cx + w * Math.sin(b), y: cy + w * Math.cos(b), speedKn: sp, depthM: dz }; }
  const iu = (A.x1 - A.x0) / 4, iv = (A.y1 - A.y0) / 4, c = [[A.x0 + iu, A.y1 - iv], [A.x1 - iu, A.y1 - iv], [A.x1 - iu, A.y0 + iv], [A.x0 + iu, A.y0 + iv]].map(([x, y]) => ({ x, y }));
  let k = 0; c.forEach((q, i) => { if (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(c[k].x - p.x, c[k].y - p.y)) k = i; });
  const loop = c.slice(k).concat(c.slice(0, k));
  return { x: loop[0].x, y: loop[0].y, speedKn: sp, depthM: dz, loop };
}
// Per-threat goal of a red submarine from the Planner's custom mission (v67; state.planner.threats, written by ui/planner2.js custLink). T: { kind:
// 'attack' (no goal: the default red doctrine closes the HVU) | 'barrier' {a, b, goalNm} | 'goal' {x, y} | 'area' {box, behaviour 'loiter'|'transit'} |
// 'escape' {datum, courseDeg|null, escapeNm}, speedKn, depthM }. p: the submarine's start. Returns a transit goal or null.
export function efsThreatGoal(T, p) {
  if (!T || typeof T !== 'object') return null;
  const sp = Number.isFinite(T.speedKn) ? T.speedKn : 6, dz = Number.isFinite(T.depthM) ? T.depthM : 120, pt = q => !!(q && Number.isFinite(q.x) && Number.isFinite(q.y));
  if (T.kind === 'barrier' && pt(T.a) && pt(T.b)) return efsBarrierGoal({ a: T.a, b: T.b, speedKn: sp, depthM: dz, goalNm: T.goalNm || 8 }, p);
  if (T.kind === 'goal' && pt(T)) return { x: T.x, y: T.y, speedKn: sp, depthM: dz };
  if (T.kind === 'area' && T.box && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(T.box[k]))) return efsAreaGoal({ ...T.box, behaviour: T.behaviour === 'transit' ? 'transit' : 'loiter', speedKn: sp, depthM: dz }, p);
  if (T.kind === 'escape' && pt(T.datum)) {
    const c = Number.isFinite(T.courseDeg) ? T.courseDeg : Math.hypot(p.x - T.datum.x, p.y - T.datum.y) > 1 ? Math.atan2(p.x - T.datum.x, p.y - T.datum.y) * 180 / Math.PI : 0, R = ((T.escapeNm || 15) + 10) * ENG_NM;
    return { x: T.datum.x + R * Math.sin(c * Math.PI / 180), y: T.datum.y + R * Math.cos(c * Math.PI / 180), speedKn: sp, depthM: dz };
  }
  return null;
}
const EFS_THREAT_WORDS = { attack: 'closes a protected ship to attack (red doctrine)', barrier: "tries to cross the Planner's line", goal: 'transits to its goal', area: "the Planner's search area", escape: "tries to escape from the Planner's datum" };
const efsDefaultCls = { surface: 'frigate', submarine: 'submarineDiesel', helicopter: 'helicopter', fixedwing: 'mpa' };
/** v93: the class default load a unit plays with in Play it out { cls, weapons, decoys, buoys, enduranceS } (the unit's class, else the kind's generic one); null for buoys. */
export function efsDefaultLoad(p) {
  const cls = p.cls && PLATFORM_CLASSES[p.cls] && PLATFORM_CLASSES[p.cls].kind === p.kind ? p.cls : efsDefaultCls[p.kind];
  return cls && EFS_LOADS[cls] ? { cls, ...EFS_LOADS[cls] } : cls ? { cls, weapons: {}, decoys: 0 } : null;
}

/**
 * state: the app state (platforms, ocean, area, bathy, noise, planner). opts: { name, seedless }. Returns { scenario (raw, for engCreateWorld and
 * the Engagement 'custom' slot), warnings: [text], errors: [text] (from engValidateScenario: the scenario cannot run) }.
 */
export function efsScenarioFromState(state, opts = {}) {
  const warnings = [], P = Array.isArray(state && state.platforms) ? state.platforms : [], out = [];
  const plannerHvu = state && state.planner && typeof state.planner === 'object' ? state.planner.hvuId : null;
  // v71: the Planner's protected ships (custom mission protect objectives): red treats each as a high-value target (engagement platform hv)
  const protIds = !opts.noThreats && state && state.planner && Array.isArray(state.planner.protectedIds) ? state.planner.protectedIds : [];
  /* a prosecution applied by the Planner (sim/plannerProsecute.js pprApplyPlan): datum, search mode, release rule, escape ring */
  const PR = state && state.planner && typeof state.planner === 'object' && state.planner.prosecute && state.planner.prosecute.datum ? state.planner.prosecute : null;
  const blueShips = P.filter(p => p.side === 'blue' && p.kind === 'surface');
  const hvuSrc = blueShips.find(p => p.id === plannerHvu) || blueShips.find(p => p.cls === 'merchant') || null;
  let heloN = 0, kRed = 0;
  /* v67: per-threat goals of a custom mission (planner trials pass opts.noThreats: their threats come from the trial spec) */
  const TH = !opts.noThreats && state && state.planner && typeof state.planner === 'object' && Array.isArray(state.planner.threats) ? state.planner.threats.slice(0, 3) : null;
  for (const p of P) {
    const nm = p.name || p.id;
    /* v95: neutral ships are merchant traffic: they steer their course (or waypoints), mask both sides' sonars with their noise and must be classified */
    if (p.side === 'neutral') {
      if (p.kind !== 'surface') { warnings.push(`${nm}: only neutral ships (merchant traffic) are modelled in engagements; left out`); continue; }
      const ncls = p.cls && PLATFORM_CLASSES[p.cls] && PLATFORM_CLASSES[p.cls].kind === 'surface' ? p.cls : 'merchant', NL = EFS_LOADS[ncls] || {};
      const ncrs = Number.isFinite(p.order && p.order.course) ? p.order.course : p.course, nsp = Number.isFinite(p.order && p.order.speed) ? p.order.speed : p.speed;
      const dn = { id: p.id, name: String(nm).slice(0, 32), side: 'neutral', role: 'traffic', cls: ncls, x: p.x, y: p.y, course: efsNorm(ncrs || 0), speedKn: Math.round(efsKn(nsp) * 10) / 10, sensors: [], weapons: {}, decoys: 0 };
      if (NL.radiatedDB) { dn.radiatedDB = NL.radiatedDB; dn.radiatedRefKn = NL.radiatedRefKn; }
      if (Array.isArray(p.waypoints) && p.waypoints.length) dn.waypoints = p.waypoints.slice(0, 32).map(w => ({ x: w.x, y: w.y, ...(Number.isFinite(w.speed) ? { speedKn: efsKn(w.speed) } : {}) }));
      if (!(dn.speedKn > 0) && !dn.waypoints) warnings.push(`${nm}: neutral ship stopped (speed 0); it lies still and still makes noise`);
      out.push(dn); continue;
    }
    if (p.kind === 'buoy') continue;
    if (p.side === 'red' && p.kind !== 'submarine') { warnings.push(`${nm}: red ${p.kind === 'surface' ? 'ships' : 'aircraft'} have no red doctrine yet; left out`); continue; }
    if (p.side === 'blue' && p.kind === 'submarine') { warnings.push(`${nm}: blue submarines have no blue doctrine yet; left out`); continue; }
    let cls = p.cls && PLATFORM_CLASSES[p.cls] && PLATFORM_CLASSES[p.cls].kind === p.kind ? p.cls : efsDefaultCls[p.kind];
    if (!cls) { warnings.push(`${nm}: unit kind ${p.kind} not supported; left out`); continue; }
    if (!p.cls) warnings.push(`${nm}: no class set; treated as a generic ${PLATFORM_CLASSES[cls].label.replace(/ \(generic\)/, '').toLowerCase()}`);
    const L = applyLoadout(EFS_LOADS[cls] || { weapons: {}, decoys: 0 }, cleanLoadout(p.loadout, p.kind, cls)), course = Number.isFinite(p.order && p.order.course) ? p.order.course : p.course, speedMs = Number.isFinite(p.order && p.order.speed) ? p.order.speed : p.speed;
    const d = { id: p.id, name: String(nm).slice(0, 32), side: p.side, cls, x: p.x, y: p.y, course: efsNorm(course || 0), speedKn: Math.round(efsKn(speedMs) * 10) / 10, weapons: { ...L.weapons }, decoys: L.decoys, sensors: [] };
    /* v92: every sonar the unit carries (unitSonars), not only the one in use; a towed array or VDS keeps the depth and frequency set on the unit */
    const SN = unitSonars(p), own = {};
    if (p.kind === 'surface') {
      if (cls !== 'merchant') {
        d.sensors.push('hull');
        for (const sn of SN) {
          const k = EFS_SENSOR_OF_PRESET[sn.preset];
          if (!(sn.preset in EFS_SENSOR_OF_PRESET)) { warnings.push(`${nm}: sonar "${sonarName(sn)}" has no engagement sensor; left out`); continue; }
          if (!k || k === 'dip' || k === 'subBow') continue;
          if (!d.sensors.includes(k)) d.sensors.push(k);
          if (k === 'towed' || k === 'vds') own[k] = { depthM: Math.round(sn.depth), freqHz: Math.round(sn.f) };
        }
      }
      else if (p.sonar) warnings.push(`${nm}: a merchant carries no sonar in engagements`);
      if (L.radiatedDB) { d.radiatedDB = L.radiatedDB; d.radiatedRefKn = L.radiatedRefKn; }
      d.role = hvuSrc && p.id === hvuSrc.id ? 'hvu' : 'escort';
      if (protIds.includes(p.id) && d.role !== 'hvu') d.hv = true;
      /* v67: a screen station applied by the Planner is kept in Play it out (on the HVU, or on another of our ships when station.ref names one) */
      if (d.role === 'escort' && cls !== 'merchant' && hvuSrc && p.station && Number.isFinite(p.station.relBrgDeg) && Number.isFinite(p.station.rangeNm)) d.station = { brgRel: p.station.relBrgDeg, rangeNm: p.station.rangeNm, ...(typeof p.station.ref === 'string' && p.station.ref !== hvuSrc.id ? { ref: p.station.ref } : {}) };
      if (Array.isArray(p.waypoints) && p.waypoints.length) d.waypoints = p.waypoints.slice(0, 32).map(w => ({ x: w.x, y: w.y, ...(Number.isFinite(w.speed) ? { speedKn: efsKn(w.speed) } : {}) }));
      /* a barrier plan applied by the Planner (sim/plannerBarrier.js pbrApplyPlan): its patrol loop and sonar settings */
      if (p.barrierPlan && Array.isArray(p.barrierPlan.patrol)) d.plan = { sensors: p.barrierPlan.sensors || {}, active: !!p.barrierPlan.active, noActive: !!p.barrierPlan.noActive, patrol: p.barrierPlan.patrol };
      /* an area search plan applied by the Planner (sim/plannerArea.js parApplyPlan): its search pattern loop and sonar settings */
      if (p.areaPlan && Array.isArray(p.areaPlan.patrol)) d.plan = { sensors: p.areaPlan.sensors || {}, active: !!p.areaPlan.active, noActive: !!p.areaPlan.noActive, patrol: p.areaPlan.patrol };
      /* v67: the search and attack unit the Planner chose (a prosecution's lead/support role, or a custom plan's prosecute task) forms first */
      const sauRole = p.prosecutePlan && (p.prosecutePlan.role === 'lead' || p.prosecutePlan.role === 'support') ? p.prosecutePlan.role : p.customTask && p.customTask.kind === 'prosecute' ? (p.customTask.role === 'support' ? 'support' : 'lead') : null;
      if (sauRole && cls !== 'merchant') d.plan = { ...(d.plan || { sensors: {} }), sau: sauRole };
      if (Object.keys(own).length) d.plan = { active: false, noActive: false, ...(d.plan || {}), sensors: { ...own, ...((d.plan && d.plan.sensors) || {}) } };
    } else if (p.kind === 'submarine') {
      d.role = 'sub'; d.depthM = Math.max(20, Math.round(p.z || 100)); d.sensors = ['subBow', 'subFlank', 'intercept'];
      { const tw = SN.find(sn => sn.preset === 'towed'); if (tw) { d.sensors.splice(2, 0, 'towed'); d.plan = { active: false, noActive: false, sensors: { towed: { depthM: Math.round(tw.depth), freqHz: Math.round(tw.f) } } }; } } d.radiatedDB = L.radiatedDB; d.tsDB = L.tsDB; d.placed = true;
      if (Array.isArray(p.waypoints) && p.waypoints.length) warnings.push(`${nm}: red submarines follow the red doctrine, not waypoints`);
      const T = TH ? TH[kRed++] : null;
      if (T) { const g = efsThreatGoal(T, p); if (g) d.transit = g; warnings.push(`${nm}: plays Planner threat ${kRed}, ${T.kind === 'area' ? (T.behaviour === 'transit' ? 'transits through ' : 'loiters in ') : ''}${EFS_THREAT_WORDS[T.kind] || 'red doctrine'}`); }
      if (!T) {
      const B = state.planner && typeof state.planner === 'object' ? state.planner.barrier : null;
      if (B && B.a && B.b) { d.transit = efsBarrierGoal(B, p); warnings.push(`${nm}: tries to cross the Planner's barrier line (transit doctrine)`); }
      const AR = state.planner && typeof state.planner === 'object' ? state.planner.area : null;
      if (!(B && B.a && B.b) && AR && [AR.x0, AR.y0, AR.x1, AR.y1].every(Number.isFinite)) { d.transit = efsAreaGoal(AR, p); warnings.push(`${nm}: ${AR.behaviour === 'transit' ? 'transits through' : 'loiters in'} the Planner's search area (transit doctrine)`); }
      if (!d.transit && PR && PR.escape !== false) { const c = Number.isFinite(PR.datum.courseDeg) ? PR.datum.courseDeg : d.course, R = ((PR.escapeNm || 15) + 10) * ENG_NM; d.transit = { x: PR.datum.x + R * Math.sin(c * Math.PI / 180), y: PR.datum.y + R * Math.cos(c * Math.PI / 180), speedKn: 5, depthM: d.depthM }; warnings.push(`${nm}: tries to escape from the Planner's datum (transit doctrine)`); }
      }
    } else if (p.kind === 'helicopter') {
      d.role = 'helo'; d.sensors = ['dip']; d.buoys = { ...L.buoys }; d.enduranceS = L.enduranceS;
      const homes = blueShips.filter(q => q.cls !== 'merchant'), pool = homes.length ? homes : blueShips;
      /* v93: the ship chosen in Scenario > Units (p.home), else the nearest warship */
      const chosen = typeof p.home === 'string' ? blueShips.find(q => q.id === p.home) : null;
      if (typeof p.home === 'string' && !chosen) warnings.push(`${nm}: its ship ${p.home} is not a blue ship in the scenario; based on the nearest instead`);
      const home = chosen || pool.slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (home) { d.home = home.id; d.readyAtS = Number.isFinite(p.readyMin) ? Math.max(0, Math.min(600, p.readyMin)) * 60 : EFS_HELO_READY_S[Math.min(heloN, EFS_HELO_READY_S.length - 1)]; heloN++; const r = Math.hypot(home.x - p.x, home.y - p.y); if (r > 5 * ENG_NM) warnings.push(`${nm}: based on ${chosen ? '' : 'the nearest ship, '} ${home.name || home.id} (${(r / ENG_NM).toFixed(0)} nm away); it starts on deck there`); }
      else warnings.push(`${nm}: no blue ship to operate from; it flies from its start point`);
      if (Array.isArray(p.waypoints) && p.waypoints.length) warnings.push(`${nm}: helicopters fly the blue doctrine (dip, buoys, attack), not their planned dips`);
      if (p.heloPlan && Array.isArray(p.heloPlan.points) && p.heloPlan.points.length) d.plan = { sensors: {}, helo: { pattern: 'dip-line', intervalMin: p.heloPlan.intervalMin || 20, points: p.heloPlan.points } };
    } else if (p.kind === 'fixedwing') {
      d.role = 'mpa'; d.sensors = []; d.buoys = { ...L.buoys }; d.enduranceS = L.enduranceS; d.speedKn = Math.max(150, d.speedKn);
    }
    out.push(d);
  }
  // v67: Planner threats with no red submarine in the Scenario: one is added at the threat's representative start (T.start {x, y})
  if (TH) for (let k = kRed; k < TH.length; k++) {
    const T = TH[k]; if (!T || !T.start || !Number.isFinite(T.start.x) || !Number.isFinite(T.start.y)) continue;
    const cls = T.cls && PLATFORM_CLASSES[T.cls] && PLATFORM_CLASSES[T.cls].kind === 'submarine' ? T.cls : 'submarineDiesel', L = EFS_LOADS[cls];
    let id = `threat${k + 1}`; while (out.some(q => q.id === id) || P.some(q => q.id === id)) id += 'x';
    const p0 = { x: T.start.x, y: T.start.y }, g = efsThreatGoal(T, p0), dz = Math.round(Number.isFinite(T.depthM) ? T.depthM : 120), sp = Number.isFinite(T.speedKn) ? T.speedKn : 6;
    const crs = g ? efsNorm(Math.atan2(g.x - p0.x, g.y - p0.y) * 180 / Math.PI) : 0;
    out.push({ id, name: `Threat ${k + 1}`, side: 'red', cls, x: p0.x, y: p0.y, course: Math.round(crs), speedKn: Math.round(sp * 10) / 10, weapons: { ...L.weapons }, decoys: L.decoys, sensors: ['subBow', 'subFlank', 'intercept'], role: 'sub', depthM: Math.max(20, dz), radiatedDB: L.radiatedDB, tsDB: L.tsDB, placed: true, ...(g ? { transit: g } : {}) });
    warnings.push(`Threat ${k + 1}: no red submarine in the Scenario for it; one added at the threat's start (${EFS_THREAT_WORDS[T.kind] || 'red doctrine'})`);
  }
  // planned sonobuoys (Scenario units of kind 'buoy', e.g. a Planner field) go in the water at T+0, reporting through the nearest blue aircraft
  const buoyField = [], air = out.filter(q => q.side === 'blue' && (q.role === 'helo' || q.role === 'mpa'));
  for (const p of P.filter(q => q.kind === 'buoy' && q.side === 'blue')) {
    const act = p.sonar && (p.sonar.SL || 0) > 0, ow = (air.length ? air : out.filter(q => q.side === 'blue')).slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    if (buoyField.length < 64) buoyField.push({ type: act ? 'buoyA' : 'buoyP', x: p.x, y: p.y, owner: ow ? ow.id : null });
  }
  if (P.some(q => q.kind === 'buoy' && q.side !== 'blue')) warnings.push('non-blue sonobuoys are not modelled; left out');
  const hvu = out.find(q => q.role === 'hvu');
  let convoy = null;
  if (hvu) {
    const src = P.find(q => q.id === hvu.id), wps = src.waypoints || [], last = wps.length ? wps[wps.length - 1] : null;
    const base = last ? efsNorm(Math.atan2(last.x - src.x, last.y - src.y) * 180 / Math.PI) : hvu.course;
    convoy = { hvu: hvu.id, baseCourse: Math.round(base), speedKn: Math.max(4, Math.round(hvu.speedKn || 10)), zigzag: [] };
    delete hvu.waypoints;
    if (last) warnings.push(`${hvu.name}: steers base course ${String(Math.round(base)).padStart(3, '0')} toward its last waypoint and turns away from threats (convoy doctrine)`);
  } else warnings.push('no high-value unit (no Planner HVU and no blue merchant): red wins by sinking any ship');
  const O = state.ocean || {}, preset = O.preset && OCEAN_PRESETS[O.preset] ? O.preset : undefined;
  if (O.mode === 'points') warnings.push('ocean: profile points are not used by engagements yet; the parametric ocean values are used');
  const A = state.area || {}, T = A.terrain || {};
  if (T.type && !['flat', 'slope', 'shelf', 'seamount', 'grid'].includes(T.type)) warnings.push(`terrain type "${T.type}" is not supported by engagements yet; flat ${Math.round(T.depth || 4000)} m used`);
  const ocean = {}; for (const k of ['surfaceTemp', 'mixedLayerDepth', 'mlGradient', 'thermoclineThickness', 'deepTemp', 'deepGradient', 'surfaceSalinity', 'deepSalinity', 'pH']) if (Number.isFinite(O[k])) ocean[k] = O[k];
  if (Array.isArray(O.features)) ocean.features = O.features;
  const nB = out.filter(q => q.side === 'blue').length, nR = out.filter(q => q.side === 'red').length, nN = out.filter(q => q.side === 'neutral').length;
  const scenario = {
    id: 'mine', name: String(opts.name || 'My scenario').slice(0, 80),
    description: `The Scenario tab's own units (${nB} blue, ${nR} red${nN ? `, ${nN} neutral merchant${nN > 1 ? 's' : ''}` : ''}), ocean, terrain and map fronts/eddies, played out with the default doctrine.`,
    durationS: EFS_DURATION_S, platforms: out, convoy, buoyField,
    ocean, ...(preset ? { oceanPreset: preset } : {}),
    area: { sizeM: A.sizeM, lat0: A.lat0, lon0: A.lon0, terrain: { ...T, type: ['flat', 'slope', 'shelf', 'seamount', 'grid'].includes(T.type) ? T.type : 'flat' }, features: A.features || [], ...(A.oceanGrid && A.oceanGrid.enabled !== false ? { oceanGrid: A.oceanGrid } : {}) },
    bottom: { type: state.bathy && state.bathy.bottomType, extraLoss: state.bathy && state.bathy.bottomExtraLoss },
    env: { windMS: state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6, shipping: state.noise && Number.isFinite(state.noise.shipping) ? state.noise.shipping : 0.5 },
    victory: { red: hvu ? 'hvuSunk' : 'anyShipSunk' },
    script: [
      { at: 0, do: 'message', text: `Own scenario: ${nB} blue and ${nR} red units at their Scenario-tab positions; screen passive, SAU forms on the first POSSUB HIGH.` },
      { when: 'firstProbable', do: 'formSAU' },
    ],
    ...(PR ? { script: PR.search === 'doctrine' ? [{ at: 0, do: 'initialDatum', x: PR.datum.x, y: PR.datum.y, ageS: Math.round((PR.datum.timeLateMin || 0) * 60), radiusNm: PR.datum.errorNm || 3, text: 'Reported submarine' }, { at: 0, do: 'formSAU' }] : [{ when: 'firstProbable', do: 'formSAU' }],
      doctrine: { blue: { release: { classification: PR.attack === 'probable' ? 'probable' : 'certain' }, sau: { searchTimeS: 4 * 3600 }, classify: { datumMaxAgeS: 4 * 3600 } } } } : {}),
  };
  const v = engValidateScenario(scenario);
  return { scenario, warnings: warnings.concat(v.warnings), errors: v.errors };
}
