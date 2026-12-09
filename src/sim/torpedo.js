// Torpedo model (pure): kinematics, search, seeker detection, acquisition, homing, loss and re-attack, hit or expiry. GENERIC PLACEHOLDER PARAMETERS ONLY:
// nothing here describes any real weapon (project rule: real performance data is supplied by the user as local data, never hard-coded).
// The seeker's physics is injected: sense(torpedo, target) returns the probability of detecting that target at this moment (from the same transmission-loss and
// detection chain as every other sensor), so this module owns only geometry, timing and decisions. Detections are drawn from a seeded generator
// (same seed, torpedo and time always give the same draw). Positions are map metres (x east, y north), depth z in metres down, course in degrees true, time in s.
import { makeRng, hashSeed } from '../common/rng.js';

export const TORPEDO_DEFAULTS = {
  speedSearch: 15.4, speedAttack: 20.6,      // m/s (30 kn search, 40 kn attack)
  runDepth: 100, searchDepth: 100,           // m
  maxRange: 30000,                           // m of travel (endurance)
  turnRate: 6,                               // deg/s
  depthRate: 3,                              // m/s
  runOutDist: 1500,                          // m on the launch course before the seeker is enabled
  beamH: 60,                                 // seeker full horizontal width (deg), centred ahead
  beamV: 40,                                 // seeker full vertical width (deg)
  pingEvery: 2,                              // s between seeker looks
  confirmN: 2, confirmWindow: 10,            // detections needed within this many seconds to switch to homing
  lossTime: 20,                              // s without a detection while homing before contact is declared lost
  maxReattacks: 2,                           // searches resumed after loss
  pattern: 'snake', snakeAngle: 30, snakeLeg: 25, circleRate: 3,   // search pattern; deg, s, deg/s (a 3 deg/s circle at 30 kn has a radius of about 300 m)
  lethalRadius: 15, lethalDepth: 30,         // m
  bearingSigma: 2,                           // deg, seeker bearing error
};
const DEG = Math.PI / 180, norm360 = a => ((a % 360) + 360) % 360, wrap180 = a => ((a + 540) % 360) - 180;
const bearingTo = (x0, y0, x1, y1) => norm360(Math.atan2(x1 - x0, y1 - y0) / DEG);

// Closest horizontal distance between torpedo and target DURING the step, not just at its end: with a 1 s step the torpedo (20.6 m/s) and a target
// closing at more than about 9 m/s could otherwise jump through the 30 m lethal circle (review 2026-11-19). Relative motion is linear over the step;
// the target's start is back-projected from its velocity (vx, vy, m/s) when given, else it is taken as fixed.
export function closestApproach(a0, a1, tg, dt) {
  const tx0 = tg.x - (tg.vx || 0) * dt, ty0 = tg.y - (tg.vy || 0) * dt, rx0 = tx0 - a0.x, ry0 = ty0 - a0.y, rx1 = tg.x - a1.x, ry1 = tg.y - a1.y;
  const dx = rx1 - rx0, dy = ry1 - ry0, L2 = dx * dx + dy * dy, u = L2 > 0 ? Math.max(0, Math.min(1, -(rx0 * dx + ry0 * dy) / L2)) : 1;
  return Math.hypot(rx0 + u * dx, ry0 + u * dy);
}
export function launchTorpedo(id, x, y, course, t0, params = {}, z = 20) {
  const p = { ...TORPEDO_DEFAULTS, ...params };
  return { id, p, t: t0, t0, x, y, z, course: norm360(course), baseCourse: norm360(course), speed: p.speedSearch, status: 'runout', travelled: 0, dets: [], lastDet: null, lastLook: -1e9, reattacks: 0, snakeSign: 1, snakeT: 0, targetId: null, log: [{ t: t0, ev: 'launched' }] };
}
const note = (tp, ev) => { tp.log.push({ t: tp.t, ev }); };

// Is target inside the seeker cone? (horizontal width beamH, vertical beamV, centred on heading, level)
export function inCone(tp, tgt) {
  const dx = tgt.x - tp.x, dy = tgt.y - tp.y, r = Math.hypot(dx, dy), off = Math.abs(wrap180(bearingTo(tp.x, tp.y, tgt.x, tgt.y) - tp.course)), dz = (tgt.z ?? tp.z) - tp.z, el = Math.abs(Math.atan2(dz, Math.max(r, 1))) / DEG;
  return off <= tp.p.beamH / 2 && el <= tp.p.beamV / 2;
}

/**
 * Advance a torpedo by dt seconds (use dt <= 1). Returns a NEW state. targets: [{ id, x, y, z }] at the new time; sense(tp, tgt) -> probability of detection in [0, 1];
 * seed: random seed for the detection draws and bearing noise.
 */
export function stepTorpedo(tp0, dt, targets, sense, seed = 1) {
  if (['hit', 'expired'].includes(tp0.status)) return tp0;
  const tp = { ...tp0, dets: tp0.dets.slice(), log: tp0.log.slice() }, p = tp.p;
  // 1. decisions (seeker looks happen on a fixed cadence once the run-out is over)
  const tNow = tp.t + dt;
  if (tp.status !== 'runout' && tNow - tp.lastLook >= p.pingEvery - 1e-9) {
    tp.lastLook = tNow; let best = null;
    for (const tg of targets) {
      if (tp.status === 'homing' && tp.targetId && tg.id !== tp.targetId) continue;
      if (!inCone(tp, tg)) continue; const pd = sense(tp, tg); if (!(pd > 0)) continue;
      const rng = makeRng(hashSeed(`${seed}|${tp.id}|${tg.id}|${Math.round(tNow * 10)}`)), u = rng.next(); if (u >= pd) continue;
      const r = Math.hypot(tg.x - tp.x, tg.y - tp.y), b = bearingTo(tp.x, tp.y, tg.x, tg.y) + rng.normal(0, p.bearingSigma);
      if (!best || r < best.range) best = { id: tg.id, t: tNow, range: r, bearing: norm360(b), z: tg.z };
    }
    if (best) {
      tp.lastDet = best; tp.dets.push(best.t); tp.dets = tp.dets.filter(t => tNow - t <= p.confirmWindow);
      if (tp.status === 'search' && tp.dets.length >= p.confirmN) { tp.status = 'homing'; tp.targetId = best.id; tp.speed = p.speedAttack; note({ ...tp, t: tNow }, `acquired ${best.id} at ${(best.range / 914.4).toFixed(1)} kyd`); tp.log[tp.log.length - 1].t = tNow; }
    }
  }
  if (tp.status === 'homing' && tp.lastDet && tNow - tp.lastDet.t > p.lossTime) { tp.status = 'search'; tp.targetId = null; tp.dets = []; tp.speed = p.speedSearch; tp.reattacks++; tp.baseCourse = tp.lastDet.bearing; tp.snakeT = 0; tp.snakeSign = 1; tp.log.push({ t: tNow, ev: `contact lost (re-attack ${tp.reattacks} of ${p.maxReattacks})` }); if (tp.reattacks > p.maxReattacks) { tp.status = 'expired'; tp.log.push({ t: tNow, ev: 'gave up after the last re-attack' }); } }
  // 2. desired course and depth
  let wantCourse = tp.course, wantDepth = p.searchDepth;
  if (tp.status === 'runout') { wantCourse = tp.baseCourse; wantDepth = p.runDepth; }
  else if (tp.status === 'homing') { wantCourse = tp.lastDet.bearing; if (Number.isFinite(tp.lastDet.z)) wantDepth = tp.lastDet.z; }
  else if (tp.status === 'search') {
    if (p.pattern === 'circle') wantCourse = tp.course + 90;   // keep turning right; the heading rate is limited to circleRate
    else if (p.pattern === 'snake') { tp.snakeT += dt; if (tp.snakeT >= p.snakeLeg) { tp.snakeT = 0; tp.snakeSign = -tp.snakeSign; } wantCourse = tp.baseCourse + tp.snakeSign * p.snakeAngle; }
    else wantCourse = tp.baseCourse;
  }
  // 3. move: turn-rate and depth-rate limited
  const rate = tp.status === 'search' && p.pattern === 'circle' ? Math.min(p.circleRate, p.turnRate) : p.turnRate, dc = Math.max(-rate * dt, Math.min(rate * dt, wrap180(wantCourse - tp.course))); tp.course = norm360(tp.course + dc);
  const dzm = Math.max(-p.depthRate * dt, Math.min(p.depthRate * dt, wantDepth - tp.z)); tp.z += dzm;
  const ds = tp.speed * dt; tp.x += ds * Math.sin(tp.course * DEG); tp.y += ds * Math.cos(tp.course * DEG); tp.travelled += ds; tp.t = tNow;
  // 4. end conditions
  if (tp.status === 'runout' && tp.travelled >= p.runOutDist) { tp.status = 'search'; tp.baseCourse = tp.course; tp.snakeT = 0; tp.lastLook = tNow; note(tp, 'run-out complete, seeker enabled'); }
  for (const tg of targets) { const r = closestApproach(tp0, tp, tg, dt); if (r <= p.lethalRadius && Math.abs((tg.z ?? tp.z) - tp.z) <= p.lethalDepth && tp.status !== 'runout') { if (tg.decoy) { tp.status = 'expired'; tp.targetId = tg.id; note(tp, `detonated on decoy ${tg.id}`); return tp; } tp.status = 'hit'; tp.targetId = tg.id; note(tp, `hit ${tg.id}`); return tp; } }
  if (tp.travelled >= p.maxRange && tp.status !== 'expired') { tp.status = 'expired'; note(tp, 'endurance exhausted'); }
  return tp;
}

/**
 * Run a torpedo to the end of its life or tEnd. targetsAt(t) -> [{ id, x, y, z }]. Returns { final, track: [{ t, x, y, z, course, status }] (every `every` seconds) }.
 */
export function runTorpedo(tp0, { tEnd = 3600, dt = 1, targetsAt, sense, seed = 1, every = 10 } = {}) {
  let tp = tp0; const track = [{ t: tp.t, x: tp.x, y: tp.y, z: tp.z, course: tp.course, status: tp.status }]; let nextOut = tp.t + every;
  while (tp.t < tEnd && !['hit', 'expired'].includes(tp.status)) { tp = stepTorpedo(tp, dt, targetsAt(tp.t + dt), sense, seed); if (tp.t >= nextOut - 1e-9) { track.push({ t: tp.t, x: tp.x, y: tp.y, z: tp.z, course: tp.course, status: tp.status }); nextOut += every; } }
  track.push({ t: tp.t, x: tp.x, y: tp.y, z: tp.z, course: tp.course, status: tp.status }); return { final: tp, track };
}
