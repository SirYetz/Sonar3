// Living engagements: world model, deterministic step, script triggers, outcome, replay snapshots, runner and batch Monte Carlo (pure, DOM-free).
// world = { scenario, seed, t, platforms (both sides: class, sensors, weapons, decoys, buoys, fuel, damage, doctrine state), buoys (laid by aircraft,
// with life), torps (torpedo.js states), decoys, pictures { blue, red } (engageSense.js), events (plain English), stats, outcome }.
// engStep(world, dt) advances the world IN PLACE (the caller owns it) in ticks of dtBase s (10 s), or dtWeapon s (2 s) while a torpedo is in the water
// near a target (5 s while one runs further out); every tick ends on a multiple of its own size and leftover time is carried (world.owed), so the
// caller's slicing never changes the story. Platform motion inside a tick is integrated by dynamics.stepDynamics in 1 s sub-steps, torpedoes by torpfield in 1 s sub-steps.
// Same scenario + seed + options => identical events and outcome (every random draw is keyed by seed and entity through common/rng.js).
import { makeRng, hashSeed } from '../common/rng.js';
import { stepDynamics, DYN_KN, PLATFORM_CLASSES } from './dynamics.js';
import { stepTorpedoes, SEEKER_CURVE_RMAX, SEEKER_CURVE_DR } from './torpfield.js';
import { decoyActive } from './countermeasure.js';
import { plnAnalyticProvider } from './plannerCurves.js';
import { engValidateScenario, engBuiltinScenarios, ENG_WEAPONS, ENG_SENSORS, ENG_NM, ENG_DECOY } from './engageScenarios.js';
import { esSenseTick, esPictureUpdate, esPictureDecay, esPictureView, esNewPicture, esEvent, esRef } from './engageSense.js';
import { edBlueTick, edRedTick, edFormSau, edApplyHit, edLayBuoys } from './engageDoctrine.js';
import { epSharedProvider, epEnvOf } from './engagePhysics.js';
import { terrainDepth } from './area.js';
import { eoInitWorld, eoApplyOrders } from './engageOrders.js';
import { etInitWorld, etTick } from './engageTactics.js';

const ENG_DEG = Math.PI / 180;
export const ENG_KEEL_M = 30;
export const ENG_DT_BASE = 10, ENG_DT_WEAPON = 2;
const engNewStats = () => ({ pings: 0, intercepts: 0, firstInterceptT: null, contacts: 0, firstContactT: null, firstProbableT: null, firstCertainT: null, lost: 0, regains: 0, falseCreated: 0, falseDropped: 0, torpAlarms: 0, fired: 0, hits: 0, kills: 0, decoys: 0, buoysLaid: 0, sorties: 0, heloAirS: 0, sauFormedT: null });

/** Shared default provider (analytic curves are cached inside it, so batches reuse them). */
let engDefaultProviderCache = null;
// Detector spread sigma 3 dB [placeholder]: the planner's 6 dB integrates all fluctuation into the curve, giving long single-look tails; here the
// correlated glimpse model carries the look-to-look fluctuation, so a narrower curve keeps 7 kn submarines from being glimpsed at 10x the 50 % range.
export const engDefaultProvider = () => engDefaultProviderCache || (engDefaultProviderCache = plnAnalyticProvider({ shipping: 0.5, windMS: 6, det: { sigma: 3 } }));

// Acoustics of a world: 'full' = transmission loss from the full engine on the scenario's own ocean, terrain and fronts/eddies, per position and
// bearing (engagePhysics.js; the default, used for interactive playback); 'fast' = the simplified analytic model (spreading + Thorp + a crude
// layer penalty; for big batches). The two share every non-propagation term (target levels, self-noise, baffles, detector, glimpse model).
export const ENG_PHYSICS = ['full', 'fast'];
/** Provider for a validated scenario and physics mode (full-physics providers are shared per environment, so batches reuse the fields). */
export const engProviderFor = (S, physics) => (physics === 'fast' ? engDefaultProvider() : epSharedProvider(epEnvOf(S)));
/**
 * Build a world. scenario: a scenario object (validated here) or a built-in id; opts: { physics ('full' default | 'fast'), provider (overrides
 * physics), snapEvery (s, default 30; Infinity = none), dtBase, dtWeapon, orders (the user's paused interventions, sim/engageOrders.js; invalid
 * ones are dropped with a warning), orderOpts ({ anyFire }: with true, other units may also fire at a contact a unit prosecutes on order) }. Throws on scenario errors.
 */
export function engCreateWorld(scenario, seed = 1, opts = {}) {
  const src = typeof scenario === 'string' ? engBuiltinScenarios()[scenario] : scenario;
  const v = engValidateScenario(src);
  if (v.errors.length) throw new Error('engagement scenario: ' + v.errors.join('; '));
  const physics = opts.physics === 'fast' ? 'fast' : 'full';
  const S = v.scenario, world = { scenario: S, warnings: v.warnings, seed: seed >>> 0, t: 0, physics, provider: opts.provider || engProviderFor(S, physics), env: S.env,
    dtBase: opts.dtBase || ENG_DT_BASE, dtWeapon: opts.dtWeapon || ENG_DT_WEAPON, snapEvery: opts.snapEvery ?? 30, nextSnap: 0, snapshots: [],
    platforms: [], byId: {}, buoys: [], buoySeq: 0, buoyFields: [], torps: [], decoys: [], pictures: { blue: esNewPicture('blue'), red: esNewPicture('red') },
    glimpse: new Map(), sonarMemo: new Map(), nextPing: new Map(), tx: [], alarms: { blue: new Map(), red: new Map() }, aware: new Map(), icptLog: new Map(),
    falseTargets: [], falseSeq: 0, shots: new Map(), redShots: [], evading: new Map(), evadeLog: new Map(), sau: null, events: [], stats: { blue: engNewStats(), red: engNewStats() },
    flags: { blue: { probable: false, certain: false, sau: false, attackedT: null }, red: { probable: false, certain: false } }, script: S.script.map(e => ({ ...e, done: false })),
    outcome: null, hvu: null, convoyState: null, owed: 0 };
  const hvuDef = S.convoy ? S.platforms.find(p => p.id === S.convoy.hvu) : null;
  for (const d of S.platforms) {
    const C = PLATFORM_CLASSES[d.cls], air = C.kind === 'helicopter' || C.kind === 'fixedwing';
    const p = { ...d, sensors: d.sensors.slice(), x: d.x, y: d.y, z: C.kind === 'submarine' ? d.depthM : air ? (C.kind === 'helicopter' ? -150 : -1500) : 0, course: d.course, speed: d.speedKn * DYN_KN,
      order: { course: d.course, speed: d.speedKn * DYN_KN, ...(C.kind === 'submarine' ? { depth: d.depthM } : {}) }, waypoints: d.waypoints ? d.waypoints.map(w => ({ ...w })) : [],
      alive: true, inPlay: d.placed, damaged: false, airborne: air && !d.home, fuel: d.enduranceS, weaponsLeft: { ...d.weapons }, decoysLeft: d.decoys, buoysLeft: { ...d.buoys },
      activeOn: false, inSau: false, evadeUntil: 0, doc: { state: C.kind === 'submarine' ? 'patrol' : C.kind === 'helicopter' ? 'deck' : C.kind === 'fixedwing' ? 'orbit' : 'screen' }, patrolCourse: d.course };
    if (C.kind !== 'submarine') p.radiatedDB = d.radiatedDB ?? undefined;
    // v67: a station kept on another of our ships (station.ref) is placed after every unit is in (below), relative to where that ship starts
    const refDef = d.station && d.station.ref && d.station.ref !== (hvuDef && hvuDef.id) ? S.platforms.find(q => q.id === d.station.ref && q.side === d.side && PLATFORM_CLASSES[q.cls] && PLATFORM_CLASSES[q.cls].kind === 'surface') : null;
    if (refDef && d.station && (d.x === 0 && d.y === 0)) p.placeOnRef = true;
    else if (hvuDef && d.station && (d.x === 0 && d.y === 0)) {
      const b = (S.convoy.baseCourse + d.station.brgRel) * ENG_DEG, R = d.station.rangeNm * ENG_NM;
      p.x = hvuDef.x + R * Math.sin(b); p.y = hvuDef.y + R * Math.cos(b); p.course = S.convoy.baseCourse; p.speed = S.convoy.speedKn * DYN_KN; p.order = { course: p.course, speed: p.speed };
    }
    world.platforms.push(p); world.byId[p.id] = p;
  }
  for (const p of world.platforms) if (p.placeOnRef) {
    const o = world.byId[p.station.ref], b = (o.course + p.station.brgRel) * ENG_DEG, R = p.station.rangeNm * ENG_NM;
    p.x = o.x + R * Math.sin(b); p.y = o.y + R * Math.cos(b); p.course = o.course; p.speed = o.speed; p.order = { course: p.course, speed: p.speed }; delete p.placeOnRef;
  }
  for (const p of world.platforms) if (p.home && !p.airborne) { const h = world.byId[p.home]; p.x = h.x; p.y = h.y; }
  for (const b of S.buoyField || []) { world.buoys.push({ id: `b${++world.buoySeq}`, owner: b.owner, laidBy: b.owner, type: b.type, x: b.x, y: b.y, laidT: 0, life: ENG_SENSORS[b.type].lifeS, alive: true }); world.stats.blue.buoysLaid++; }
  if (hvuDef) {
    world.hvu = world.byId[hvuDef.id];
    world.convoyState = { base: S.convoy.baseCourse, orig: S.convoy.baseCourse, speedKn: S.convoy.speedKn, zz: 0, threat: false, lastThreatT: -1e9 };
  }
  eoInitWorld(world, opts.orders, opts.orderOpts);
  /* v74: the user's tactics and objective priorities (sim/engageTactics.js): opts.tactics, else the scenario's own 'tactics'; none = no effect */
  etInitWorld(world, opts.tactics !== undefined ? opts.tactics : src.tactics);
  esEvent(world, 'umpire', 'start', `${S.name}: seed ${world.seed}, ${S.platforms.filter(p => p.side === 'blue').length} blue and ${S.platforms.filter(p => p.side === 'red').length} red units, time limit ${Math.round(S.durationS / 60)} min`, { hasHvu: !!hvuDef, nSubs: S.platforms.filter(p => p.side === 'red' && p.kind === 'submarine').length, victoryRed: S.victory.red });
  engScript(world);
  engSnapshot(world, true);
  return world;
}

// ---------------- script ----------------
function engCond(world, w) {
  const b = world.stats.blue;
  if (w === 'firstContact') return b.firstContactT !== null;
  if (w === 'firstProbable') return world.flags.blue.probable;
  if (w === 'firstCertain') return world.flags.blue.certain;
  if (w === 'firstTorpedo') return world.stats.blue.fired + world.stats.red.fired > 0;
  if (w === 'sauFormed') return !!world.flags.blue.sau;
  return false;
}
function engScript(world) {
  for (const e of world.script) {
    if (e.done) continue;
    const due = e.at !== null ? world.t >= e.at - 1e-9 : engCond(world, e.when);
    if (!due) continue;
    e.done = true;
    const rng = makeRng(hashSeed(`${world.seed}|script|${world.script.indexOf(e)}`));
    if (e.do === 'message') esEvent(world, 'blue', 'script', e.text || '');
    else if (e.do === 'placeThreat') engPlace(world, e, rng);
    else if (e.do === 'formSAU') { if (!edFormSau(world, 'scripted')) e.done = false; }
    else if (e.do === 'heloReady') { const p = world.byId[e.helo]; if (p) { p.readyAtS = world.t; esEvent(world, 'blue', 'script', `${p.name} on deck, ready`); } }
    else if (e.do === 'setEmcon') { world.scenario.doctrine.blue.screenActive = !!e.active; esEvent(world, 'blue', 'script', `Screen ordered ${e.active ? 'ACTIVE' : 'PASSIVE'} (emission control)`); }
    else if (e.do === 'initialDatum') {
      const P = world.pictures.blue, c = { id: 'C' + (++P.seq), side: 'blue', truthId: 'reported', isFalse: false, cls: 'lost', state: 'lost', track: null, born: world.t, lastT: world.t, recent: [], hint: null,
        datum: { x: e.x || 0, y: e.y || 0, t: world.t - (e.ageS || 0), r0: (e.radiusNm || 3) * ENG_NM }, everProbable: true, intercept: false, lastActiveT: -1e9, holders: {}, nMeas: 0 };
      P.contacts.push(c); world.flags.blue.probable = true;
      esEvent(world, 'blue', 'lost', `${e.text || 'Reported submarine'}: datum ${c.id} ${esRef(world, 'blue', c.datum.x, c.datum.y)}, ${Math.round((e.ageS || 0) / 60)} min old, radius ${(e.radiusNm || 3).toFixed(1)} nm`, { contact: c.id });
    } else if (e.do === 'layBuoys') {
      const p = world.byId[e.by]; if (!p || (p.kind !== 'helicopter' && p.kind !== 'fixedwing')) { esEvent(world, 'umpire', 'script', `script: ${e.by} is not an aircraft; buoys not laid`); continue; }
      let cx = e.x || 0, cy = e.y || 0, orient = e.orient ?? 90;
      if (e.ref === 'hvu' && world.hvu) { const b = world.convoyState.base * ENG_DEG, a = (e.aheadNm || 10) * ENG_NM; cx = world.hvu.x + a * Math.sin(b); cy = world.hvu.y + a * Math.cos(b); orient = world.convoyState.base + 90; }
      edLayBuoys(world, p, { pattern: e.pattern || 'line', type: e.type || 'buoyP', n: e.n || 8, spacing: (e.spacingNm || 2) * ENG_NM, cx, cy, orient });
    }
  }
}
function engPlace(world, e, rng) {
  const p = world.byId[e.id]; if (!p || p.inPlay) return;
  const R = e.region || {}, U = (a, d) => (Array.isArray(a) ? a[0] + (a[1] - a[0]) * rng.next() : (Number.isFinite(a) ? a : d));
  let x, y;
  if (R.ref === 'hvu' && world.hvu) {
    const r = U(R.rangeNm, 20) * ENG_NM, b = (world.convoyState.base + U(R.relBrgDeg, 0)) * ENG_DEG;
    x = world.hvu.x + r * Math.sin(b); y = world.hvu.y + r * Math.cos(b);
  } else { const r = (R.radiusNm || 0) * ENG_NM * Math.sqrt(rng.next()), a = 2 * Math.PI * rng.next(); x = (R.x || 0) + r * Math.sin(a); y = (R.y || 0) + r * Math.cos(a); }
  const z = Math.min(PLATFORM_CLASSES[p.cls].maxDepthM || 300, U(R.depthM, p.z || 100), Math.max(5, terrainDepth(world.scenario.area, x, y) - ENG_KEEL_M)), ref = world.hvu || world.platforms.find(q => q.side !== p.side && q.kind === 'surface');
  const toward = ref ? Math.atan2(ref.x - x, ref.y - y) / ENG_DEG : rng.next() * 360, course = ((toward + (rng.next() - 0.5) * 60) % 360 + 360) % 360;
  // the threat's radiated level is uncertain to blue: +-3 dB about the scenario value, drawn per seed [placeholder]
  if (p.radiatedDB !== null && p.radiatedDB !== undefined) p.radiatedDB += 6 * (rng.next() - 0.5);
  Object.assign(p, { x, y, z, course, inPlay: true, patrolCourse: course, order: { course, speed: world.scenario.doctrine.red.patrolKn * DYN_KN, depth: z }, speed: world.scenario.doctrine.red.patrolKn * DYN_KN });
  esEvent(world, 'umpire', 'script', `${p.name} enters the scenario ${esRef(world, 'blue', x, y)}, depth ${Math.round(z)} m, course ${String(Math.round(course) % 360).padStart(3, '0')} (umpire only)`);
}

// ---------------- one tick ----------------
function engTick(world, h) {
  // 1. motion (helicopters on deck ride their ship: doctrine places them)
  for (let i = 0; i < world.platforms.length; i++) {
    const p = world.platforms[i];
    if (!p.alive || !p.inPlay) continue;
    if (p.kind === 'helicopter' && !p.airborne) continue;
    if (p.speedCapMs && p.order && p.order.speed > p.speedCapMs) p.order.speed = p.speedCapMs;
    const n = stepDynamics(p, h);
    p.x = n.x; p.y = n.y; p.z = n.z; p.course = n.course; p.speed = n.speed; p.rudder = n.rudder; p.order = n.order; p.waypoints = n.waypoints; p.hold = n.hold; p.dipM = n.dipM; p.wpFrom = n.wpFrom;
    // a submarine keeps at least ENG_KEEL_M of water under its keel (shelf and seamount terrain): orders below that are capped
    if (p.kind === 'submarine') { const zMax = Math.max(5, terrainDepth(world.scenario.area, p.x, p.y) - ENG_KEEL_M); p.z = Math.min(Math.max(5, p.z), zMax); if (p.order && p.order.depth > zMax) p.order.depth = zMax; }
  }
  // 2. torpedoes (grouped by weapon: each has its own seeker range)
  const targets = world.platforms.filter(p => p.alive && p.inPlay && (p.kind === 'surface' || p.kind === 'submarine'));
  const live = world.torps.filter(q => q.status !== 'hit' && q.status !== 'expired');
  if (live.length) {
    const decoys = world.decoys.filter(d => decoyActive(d, world.t + h) || decoyActive(d, world.t));
    for (const wk of Object.keys(ENG_WEAPONS)) {
      const grp = live.filter(q => q.weapon === wk); if (!grp.length) continue;
      const r = stepTorpedoes(grp, h, targets, { seed: world.seed, seekerRangeM: ENG_WEAPONS[wk].seekerRangeM, decoys, lookup: engDecoyLookup(world, wk) });
      for (const tp of r.torps) {
        const k = world.torps.findIndex(q => q.id === tp.id), old = world.torps[k]; world.torps[k] = tp;
        for (const f of ['weapon', 'launcherId', 'contactId', 'side', 'seeker', 'from']) tp[f] = old[f];
      }
      for (const ev of r.events) engTorpEvent(world, ev);
    }
  }
  world.t += h;
  for (const tp of world.torps) {
    if (tp.status === 'hit' && !tp.resolved) { tp.resolved = true; const tg = world.byId[tp.targetId]; if (tg && tg.alive) edApplyHit(world, tp, tg); engShotEnd(world, tp); }
    else if (tp.status === 'expired' && !tp.resolved) { tp.resolved = true; engShotEnd(world, tp); }
  }
  // 3. buoys expire
  for (const b of world.buoys) if (b.alive && world.t - b.laidT >= b.life) { b.alive = false; b.expiredT = world.t; world.buoyExpired = (world.buoyExpired || 0) + 1; }
  const exp = world.buoys.filter(b => b.expiredT === world.t);
  if (exp.length) esEvent(world, 'blue', 'buoy', `${exp.length} sonobuoy${exp.length > 1 ? 's' : ''} (${[...new Set(exp.map(b => ENG_SENSORS[b.type].label))].join(', ')}) scuttled at end of life`);
  // 4. sensing and pictures
  const meas = esSenseTick(world, h);
  esPictureUpdate(world, 'blue', meas.blue); esPictureUpdate(world, 'red', meas.red);
  esPictureDecay(world, 'blue'); esPictureDecay(world, 'red');
  // 5. script, doctrine
  engScript(world);
  edBlueTick(world, h);
  edRedTick(world);
  etTick(world);
  // the user's orders override blue doctrine for the units they name (none: no effect at all)
  eoApplyOrders(world);
  // 6. outcome
  engOutcome(world);
}
// Seeker curve hook for torpfield (its `lookup`): ships use the placeholder logistic (null); a decoy is either seen like a ship or, with
// probability ENG_DECOY.rejectP drawn once per torpedo-decoy pair, classified as false by the torpedo and ignored (an all-zero curve).
const engCurveMemo = new Map();
function engDecoyLookup(world, wk) {
  const R = ENG_WEAPONS[wk].seekerRangeM;
  let seen = engCurveMemo.get(R);
  if (!seen) { const n = Math.round(SEEKER_CURVE_RMAX / SEEKER_CURVE_DR) + 1, w = Math.max(1, 0.15 * R); seen = { on: { dr: SEEKER_CURVE_DR, pd: Array.from({ length: n }, (_, j) => 1 / (1 + Math.exp((j * SEEKER_CURVE_DR - R) / w))) }, off: { dr: SEEKER_CURVE_DR, pd: new Array(n).fill(0) } }; engCurveMemo.set(R, seen); }
  return (tp, tg) => (tg.decoy ? (makeRng(hashSeed(`${world.seed}|disc|${tp.id}|${tg.id}`)).next() < ENG_DECOY.rejectP ? seen.off : seen.on) : null);
}
function engTorpEvent(world, ev) {
  const tp = world.torps.find(q => q.id === ev.id); if (!tp) return;
  const W = ENG_WEAPONS[tp.weapon], who = world.byId[tp.launcherId];
  if (/^acquired/.test(ev.ev)) { const m = /acquired (\S+)/.exec(ev.ev), tg = world.byId[m[1]], dec = world.decoys.find(d => d.id === m[1]); esEvent(world, 'umpire', 'weapon', `${tp.id} (${W.label} from ${who ? who.name : '?'}) acquires ${tg ? tg.name : dec ? `decoy ${dec.id}` : m[1]}${/ at /.test(ev.ev) ? ev.ev.replace(/^acquired \S+/, '') : ''}`); }
  else if (/detonated on decoy/.test(ev.ev)) esEvent(world, 'umpire', 'weapon', `${tp.id} seduced: detonates on ${ev.ev.replace('detonated on ', '')}`);
  else if (/contact lost/.test(ev.ev)) esEvent(world, 'umpire', 'weapon', `${tp.id} loses its target, ${ev.ev.replace('contact lost ', '')}`);
  else if (/endurance|gave up/.test(ev.ev)) esEvent(world, 'umpire', 'weapon', `${tp.id} runs out (${ev.ev})`);
}
function engShotEnd(world, tp) {
  if (tp.side === 'blue' && tp.contactId) { const s = world.shots.get(tp.contactId); if (s && s.torp === tp.id) s.end = world.t; }
  if (tp.status !== 'hit' || !world.byId[tp.targetId]) esEvent(world, tp.side, 'weapon', `${tp.id} ${tp.status === 'hit' ? 'hit' : 'missed'} (${ENG_WEAPONS[tp.weapon].label})`);
}
function engOutcome(world) {
  if (world.outcome) return;
  const S = world.scenario, blueShips = world.platforms.filter(p => p.side === 'blue' && p.kind === 'surface'), subs = world.platforms.filter(p => p.side === 'red' && p.kind === 'submarine');
  let winner = null, cause = null, detail = '';
  const sunk = blueShips.filter(p => !p.alive);
  if (S.victory.red === 'hvuSunk' ? world.hvu && !world.hvu.alive : sunk.length > 0) {
    const v = S.victory.red === 'hvuSunk' ? world.hvu : sunk[0]; winner = 'red'; cause = S.victory.red === 'hvuSunk' ? 'HVU sunk' : 'ship sunk'; detail = `${v.name} sunk by ${v.killedBy ? `${v.killedBy.weapon} ${v.killedBy.torp} from ${v.killedBy.by}` : 'torpedo'}`;
  } else if (subs.length && subs.every(p => !p.alive)) {
    const v = subs.reduce((a, p) => ((p.killedBy ? p.killedBy.t : -1) >= (a.killedBy ? a.killedBy.t : -1) ? p : a)); winner = 'blue'; cause = subs.length > 1 ? 'all submarines killed' : 'submarine killed'; detail = `${v.name} killed by ${v.killedBy ? `${v.killedBy.weapon} ${v.killedBy.torp} from ${v.killedBy.by}` : 'torpedo'}`;
  } else if (world.t >= S.durationS - 1e-9) {
    winner = 'draw';
    const engaged = world.stats.blue.firstProbableT !== null || world.stats.red.fired > 0;
    cause = world.hvu ? 'the HVU transited unharmed' : 'submarine escaped';
    detail = world.hvu ? `time limit; ${subs.filter(p => p.alive).length} submarine(s) still at large${engaged ? ' (submarine escaped after contact)' : ''}${world.hvu.damaged ? '; HVU damaged' : ''}` : 'time limit with the submarine at large';
  }
  if (winner) {
    world.outcome = { winner, cause, detail, t: world.t };
    esEvent(world, 'umpire', 'outcome', `END: ${winner === 'draw' ? 'DRAW' : winner.toUpperCase() + ' WINS'} - ${cause} (${detail})`);
    engSnapshot(world, true);
  }
}

// ---------------- snapshots ----------------
/** Replay frame of the present state: platforms, buoys, torpedoes, decoys, both pictures. */
export function engFrame(world) {
  return {
    t: world.t,
    platforms: world.platforms.filter(p => p.inPlay).map(p => ({ id: p.id, name: p.name, side: p.side, kind: p.kind, cls: p.cls, role: p.role, x: p.x, y: p.y, z: p.z, course: p.course, speed: p.speed, alive: p.alive, damaged: p.damaged,
      state: p.kind === 'surface' ? (p.inSau ? 'sau' : p.doc.state) : p.doc.state, airborne: p.airborne, dipM: p.dipM || 0, fuel: p.kind === 'helicopter' || p.kind === 'fixedwing' ? p.fuel : null, active: !!p.activeOn, evading: p.evadeUntil > world.t,
      ...engFrameLoads(p) })),
    buoys: world.buoys.filter(b => b.alive).map(b => ({ id: b.id, type: b.type, x: b.x, y: b.y, owner: b.owner })),
    torps: world.torps.filter(q => q.status !== 'hit' && q.status !== 'expired' || world.t - q.t < 30).map(q => ({ id: q.id, side: q.side, weapon: q.weapon, x: q.x, y: q.y, z: q.z, course: q.course, status: q.status, targetId: q.targetId })),
    decoys: world.decoys.filter(d => decoyActive(d, world.t)).map(d => ({ id: d.id, side: d.side, x: d.x, y: d.y })),
    blue: engFrameContacts(world, 'blue'), red: engFrameContacts(world, 'red'),
    sau: world.sau ? { ids: world.sau.ids.slice(), state: world.sau.state, contactId: world.sau.contactId } : null,
  };
}
// Inspection data in frames (the Engagement right-click card and the Section link read it; 2026-11-21, about +19 % frame size): stores left
// (wl weapons, dl decoys, bl buoys; only when the unit carries any), speed cap after damage (cap, m/s), the contact a unit is tasked on (task);
// per contact: born, lastT, nMeas, holders (unit name -> time of its last report), feeds (v70: the sensors that reported it, newest first, at most 8:
// { id, t, name, label, key, plat, mode }), depth estimate (m) and its standard deviation.
function engFrameLoads(p) {
  const o = {};
  if (Object.keys(p.weaponsLeft || {}).length) o.wl = { ...p.weaponsLeft };
  if (p.decoys > 0) o.dl = p.decoysLeft;
  if (Object.keys(p.buoysLeft || {}).length) o.bl = { ...p.buoysLeft };
  if (p.speedCapMs) o.cap = p.speedCapMs;
  if (p.doc && p.doc.contactId) o.task = p.doc.contactId;
  if (p.ordKind) o.ord = p.ordKind;
  return o;
}
function engFrameContacts(world, side) {
  const byId = new Map(world.pictures[side].contacts.concat(world.pictures[side].surface || []).map(c => [c.id, c]));
  return esPictureView(world, side).map(v => { const c = byId.get(v.id); return c ? { ...v, born: c.born, lastT: c.lastT, nMeas: c.nMeas, holders: { ...c.holders }, feeds: c.feeds ? Object.entries(c.feeds).map(([id, f]) => ({ id, ...f })).sort((a, b) => b.t - a.t).slice(0, 8) : [], depthEst: Number.isFinite(c.depthEst) ? c.depthEst : null, depthSd: Number.isFinite(c.depthSd) ? c.depthSd : null } : v; });
}
function engSnapshot(world, force) {
  if (!(world.snapEvery < Infinity)) return;
  if (!force && world.t < world.nextSnap - 1e-9) return;
  world.snapshots.push(engFrame(world));
  world.nextSnap = world.t + world.snapEvery;
}

/** Length (s) of the next tick at the world's present state: dtWeapon while a torpedo is homing or within 8 km of a possible target, 5 s while one
 *  runs further out, else dtBase. Every tick ENDS ON A MULTIPLE OF ITS OWN SIZE (h = min(want, next multiple of want - t)); with sizes that divide
 *  dtBase (2, 5, 10) no tick ever crosses a multiple of dtBase. The tick sequence is therefore a function of the world state alone. */
export function engNextTick(world) {
  const live = world.torps.filter(q => q.status !== 'hit' && q.status !== 'expired');
  const near = live.some(q => q.status === 'homing' || world.platforms.some(p => p.alive && p.inPlay && p.side !== q.side && (p.kind === 'surface' || p.kind === 'submarine') && Math.hypot(p.x - q.x, p.y - q.y) < 8000));
  const want = near ? world.dtWeapon : live.length ? 5 : world.dtBase, t = world.t;
  const toGrid = (Math.floor(t / want + 1e-9) + 1) * want - t;
  return Math.min(want, toGrid > 1e-9 ? toGrid : want, Math.max(1e-6, world.scenario.durationS - t));
}
/**
 * Advance the world by dt seconds (in place). Stops at the outcome. Only WHOLE ticks are run (engNextTick); time that does not complete the next
 * tick is carried in world.owed and spent by the next call, so the result never depends on how the caller slices time: 1 s, 10 s, 60 s slices
 * and a one-shot call give identical events and outcomes (tests/engage.test.mjs).
 */
export function engStep(world, dt) {
  world.owed = (world.owed || 0) + Math.max(0, dt);
  while (!world.outcome) {
    const h = engNextTick(world);
    if (h > world.owed + 1e-9) break;
    engTick(world, h); world.owed -= h;
    engSnapshot(world, false);
  }
  if (world.owed < 1e-9) world.owed = 0;
  return world;
}

/** Incremental use (UI): advance by dt and return { world, events (new since the call), frame, done, outcome }. */
export function runEngagementStep(world, dt) {
  const n0 = world.events.length;
  engStep(world, dt);
  return { world, events: world.events.slice(n0), frame: engFrame(world), done: !!world.outcome, outcome: world.outcome };
}

/** Run a scenario to its end. Returns { outcome, endTime, events, timeline (snapshots), stats, warnings, runtimeMs }. */
export function runEngagement(scenario, seed = 1, opts = {}) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now(), world = engCreateWorld(scenario, seed, opts);
  engStep(world, world.scenario.durationS + 1);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { outcome: world.outcome, endTime: world.t, events: world.events, timeline: world.snapshots, stats: world.stats, warnings: world.warnings, runtimeMs: t1 - t0, world: opts.keepWorld ? world : undefined };
}

const engPct = (a, q) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]; };
/** Monte Carlo over seeds: win / loss / draw rates, end-time distributions, cause breakdown, mean statistics. */
export function batchEngagement(scenario, seeds, opts = {}) {
  const runs = [], causes = {}, byWinner = { blue: [], red: [], draw: [] }, sum = {};
  for (const sd of seeds) {
    const r = runEngagement(scenario, sd, { ...opts, snapEvery: Infinity });
    const o = r.outcome; runs.push({ seed: sd, winner: o.winner, cause: o.cause, detail: o.detail, endTime: r.endTime, runtimeMs: r.runtimeMs, firstDetectT: r.stats.blue.firstContactT, firstProbableT: r.stats.blue.firstProbableT, redFired: r.stats.red.fired, blueFired: r.stats.blue.fired });
    causes[o.cause] = (causes[o.cause] || 0) + 1; byWinner[o.winner].push(r.endTime);
    for (const s of ['blue', 'red']) for (const [k, v] of Object.entries(r.stats[s])) if (typeof v === 'number') { const kk = s + '.' + k; sum[kk] = (sum[kk] || 0) + v; }
  }
  const n = runs.length || 1, dist = a => ({ n: a.length, mean: a.length ? a.reduce((x, y) => x + y, 0) / a.length : null, p10: engPct(a, 0.1), p50: engPct(a, 0.5), p90: engPct(a, 0.9) });
  return { n: runs.length, rates: { blue: byWinner.blue.length / n, red: byWinner.red.length / n, draw: byWinner.draw.length / n }, causes, endTimes: { blue: dist(byWinner.blue), red: dist(byWinner.red), draw: dist(byWinner.draw) },
    firstDetection: dist(runs.map(r => r.firstDetectT).filter(v => v !== null)), meanStats: Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, v / n])), runs, meanRuntimeMs: runs.reduce((a, r) => a + r.runtimeMs, 0) / n };
}
/** Curve requests for preparing an async provider (plnChainProvider) before a run: every sensor at its depth buckets against target depth buckets. */
export function engCurveRequests(scenario) {
  const S = typeof scenario === 'string' ? engValidateScenario(engBuiltinScenarios()[scenario]).scenario : engValidateScenario(scenario).scenario, out = [], seen = new Set();
  const subZ = [25, 50, 75, 100, 125, 150, 175, 200, 225, 250, 275, 300], push = (def, zs, zt, mode) => { const sonar = { preset: def.preset, mode, f: def.f, B: def.B, DI: def.DI, SL: mode === 'active' ? def.SL : 0, depth: zs, beamV: def.beamV }; const k = JSON.stringify([sonar, zt]); if (!seen.has(k)) { seen.add(k); out.push({ sonar, zt, variant: null }); } };
  for (const p of S.platforms) for (const k of p.sensors) {
    const def = ENG_SENSORS[k]; if (!def) continue;
    const zsList = p.kind === 'submarine' ? subZ : [def.depth], ztList = p.side === 'red' ? [12.5] : subZ;
    for (const zs of zsList) for (const zt of ztList) { if (def.passive) push(def, Math.max(12.5, Math.round(zs / 25) * 25), zt, 'passive'); if (def.active) push(def, Math.max(12.5, Math.round(zs / 25) * 25), zt, 'active'); }
  }
  return out;
}
/** Plain-English summary line of a run. */
export const engSummary = r => `${r.outcome.winner === 'draw' ? 'Draw' : r.outcome.winner === 'blue' ? 'Blue wins' : 'Red wins'} at T+${Math.floor(r.endTime / 3600)}:${String(Math.floor(r.endTime % 3600 / 60)).padStart(2, '0')}: ${r.outcome.cause} (${r.outcome.detail})`;
