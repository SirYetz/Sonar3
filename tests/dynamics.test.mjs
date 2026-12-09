import { PLATFORM_CLASSES, DYN_KN, stepDynamics, stepPlatformsDynamic, turnRadiusM, turnRateDps, selfNoiseDB, radiatedNoiseDB, cavitationInceptionKn, inBaffles, baffleLossDB, combineNoiseDB, cleanPlatformDynamics, speedAdjustedConfig } from '../src/sim/dynamics.js';
import { stepPlatforms } from '../src/sim/clock.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, NM_M } from '../src/sim/area.js';
import { noiseLevels, snrPassive } from '../src/physics/detection.js';
let fails = 0, passes = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (c) passes++; else fails++; };
const KN = DYN_KN, A = JSON.parse(JSON.stringify(DEFAULT_AREA));
const run = (p, T, h = 1) => { let q = p; for (let t = 0; t < T - 1e-9; t += h) q = stepDynamics(q, Math.min(h, T - t)); return q; };
const ship = (cls, o = {}) => ({ id: 's', kind: PLATFORM_CLASSES[cls].kind, cls, x: 0, y: 0, z: 0, course: 0, speed: 0, ...o });

// Class table sanity
ok('Every class has the required fields and kind', Object.entries(PLATFORM_CLASSES).every(([, c]) => ['surface', 'submarine', 'helicopter', 'fixedwing', 'buoy'].includes(c.kind) && ['maxSpeedKn', 'cruiseKn', 'accelKnPerMin', 'decelKnPerMin', 'rudderDelayS'].every(k => Number.isFinite(c[k])) && (c.kind !== 'surface' && c.kind !== 'submarine' || c.tacticalDiameterM > 0) && (c.kind !== 'submarine' || (c.maxDepthM > 0 && c.depthRateMps > 0))));

// 1. Frigate 180 deg turn at 20 kn
{ const C = PLATFORM_CLASSES.frigate, v = 20 * KN, R = C.tacticalDiameterM / 2;
  let q = ship('frigate', { speed: v, order: { course: 180, speed: v } }), t = 0, maxX = 0;
  while (Math.abs(((q.course - 180 + 540) % 360) - 180) > 0.01 && t < 1000) { q = stepDynamics(q, 1); t++; maxX = Math.max(maxX, q.x); }
  ok('Frigate 180 deg turn at 20 kn: transfer (lateral displacement) within 5 % of the tactical diameter', Math.abs(q.x - C.tacticalDiameterM) / C.tacticalDiameterM < 0.05, `${q.x.toFixed(0)} m vs ${C.tacticalDiameterM} m`);
  ok('Frigate turns to starboard (east) for an exact 180 and steadies on 180 without overshoot', q.x > 0 && Math.abs(q.course - 180) < 0.01 && Math.abs(maxX - q.x) < 1e-6);
  const tExp = Math.PI * R / v; ok('Turn takes about pi R / v (plus rudder delay)', t > tExp && t < tExp + 2 * C.rudderDelayS, `${t} s vs pi R/v = ${tExp.toFixed(0)} s`);
  const q2 = run(q, 60); ok('After the turn it steadies on 180 at 20 kn', Math.abs(q2.course - 180) < 1e-6 && Math.abs(q2.speed - v) < 1e-9);
  const s10 = run(ship('frigate', { speed: 10 * KN, order: { course: 180, speed: 10 * KN } }), 400); ok('Tactical diameter roughly speed independent (10 kn turn same transfer)', Math.abs(s10.x - C.tacticalDiameterM) / C.tacticalDiameterM < 0.05, s10.x.toFixed(0)); }
{ const q = run(ship('frigate', { course: 10, speed: 15 * KN, order: { course: 300 } }), 1); ok('Shorter direction: 10 -> 300 turns to port', q.course < 10 || q.course > 300, q.course.toFixed(3)); }
{ const q = run(ship('frigate', { speed: 0, order: { course: 90 } }), 60); ok('A stopped ship cannot turn', q.course === 0); }

// 2. Acceleration / speed limits
{ const C = PLATFORM_CLASSES.frigate, tExp = 20 / C.accelKnPerMin * 60; let q = ship('frigate', { order: { speed: 20 * KN } }), t = 0;
  while (q.speed < 20 * KN - 1e-9 && t < 3600) { q = stepDynamics(q, 1); t++; }
  ok('Frigate 0 -> 20 kn takes 20 / accel minutes', Math.abs(t - tExp) <= 1, `${t} s vs ${tExp} s`);
  const d = run({ ...q, order: { speed: 0 } }, 20 / C.decelKnPerMin * 60 + 1); ok('Deceleration 20 -> 0 kn at decelKnPerMin', d.speed === 0);
  const half = run(ship('frigate', { order: { speed: 20 * KN } }), tExp / 2); ok('Distance during acceleration = v t / 2 (uniform acceleration)', Math.abs(half.y - 0.5 * 10 * KN * tExp / 2) < 1, half.y.toFixed(1)); }
{ let vmax = 0; let q = ship('frigate', { order: { speed: 60 * KN } }); for (let t = 0; t < 1200; t++) { q = stepDynamics(q, 1); vmax = Math.max(vmax, q.speed); }
  ok('Speed never exceeds class maximum (ordered 60 kn)', vmax <= PLATFORM_CLASSES.frigate.maxSpeedKn * KN + 1e-9 && Math.abs(vmax - 29 * KN) < 1e-9, (vmax / KN).toFixed(2)); }
{ const q = run(ship('mpa', { z: -300, speed: 200 * KN, order: { speed: 50 * KN } }), 600); ok('MPA never slows below its minimum speed', Math.abs(q.speed - 150 * KN) < 1e-9); }

// 3. Submarine depth
{ const C = PLATFORM_CLASSES.submarineNuclear; const s = ship('submarineNuclear', { z: 100, speed: 8 * KN, order: { depth: 250 } });
  const q60 = run(s, 60); ok('Submarine depth rate respected (60 s at depthRateMps)', Math.abs(q60.z - (100 + 60 * C.depthRateMps)) < 1e-6, q60.z.toFixed(2));
  const deep = run({ ...s, order: { depth: 5000 } }, 3600); ok('Submarine clamped at max depth', deep.z === C.maxDepthM, deep.z);
  const up = run({ ...s, order: { depth: -50 } }, 600); ok('Submarine never above the surface', up.z === 0);
  const fr = run(ship('frigate', { speed: 10 * KN, order: { depth: 200 } }), 60); ok('Surface ship ignores ordered depth', fr.z === 0);
  const A300 = { ...A, terrain: { ...A.terrain, type: 'flat', depth: 300 } }, r = stepPlatformsDynamic([{ ...s, id: 'sub', z: 280, order: { depth: 400 } }], 60, A300).platforms[0]; ok('Wrapper keeps a submarine 10 m off the seabed', Math.abs(r.z - 290) < 1e-9, r.z); }

// 4. Waypoints
{ const C = PLATFORM_CLASSES.frigate, v = 18 * KN, R = C.tacticalDiameterM / 2;
  const wps = [{ x: 0, y: 4000 }, { x: 4000, y: 4000 }, { x: 4000, y: 0, speed: 10 * KN }, { x: 8000, y: 0 }];
  let q = ship('frigate', { speed: v, order: { speed: v }, waypoints: wps }), minD = wps.map(() => Infinity), t = 0, pass = [];
  for (; t < 7200 && q.waypoints.length; t++) { q = stepDynamics(q, 1); wps.forEach((w, i) => { minD[i] = Math.min(minD[i], Math.hypot(w.x - q.x, w.y - q.y)); }); if (pass.length < wps.length - q.waypoints.length) pass.push(t); }
  ok('Waypoint following: passes within a turn radius of every waypoint', minD.every(d => d <= R), minD.map(d => d.toFixed(0)).join(','));
  ok('Waypoint following finishes (no orbiting) in reasonable time', q.waypoints.length === 0 && t < 1.5 * 16000 / v, `${t} s`);
  const after = run(q, 600); ok('After the last waypoint it holds the final leg course (090)', Math.abs(after.course - 90) < 0.5 && Math.abs(after.y) < R, after.course.toFixed(2));
  ok('Waypoint speed takes effect from that waypoint', Math.abs(after.speed - 10 * KN) < 1e-9); }
{ // waypoint inside the turning circle abeam: must not orbit
  let q = ship('frigate', { speed: 20 * KN, order: { speed: 20 * KN }, waypoints: [{ x: 150, y: 50 }, { x: 0, y: 5000 }] }), t = 0;
  for (; t < 3600 && q.waypoints.length; t++) q = stepDynamics(q, 1);
  ok('Waypoint inside the turning circle does not cause an orbit', q.waypoints.length === 0 && t < 1200, `${t} s`); }
{ // helicopter dip
  const C = PLATFORM_CLASSES.helicopter; let q = ship('helicopter', { z: -150, speed: 120 * KN, order: { speed: 120 * KN }, waypoints: [{ x: 0, y: 10000, dip: 150, hold: 300 }, { x: 0, y: 20000 }] }), maxDip = 0, stopT = null, t = 0;
  for (; t < 3600 && (q.waypoints.length || q.hold); t++) { q = stepDynamics(q, 1); maxDip = Math.max(maxDip, q.dipM || 0); if (stopT === null && q.hold && q.speed === 0) stopT = t; }
  ok('Helicopter stops near the dip point, lowers the dome to the ordered depth and recovers it', stopT !== null && maxDip === 150 && q.dipM === 0 && Math.abs(q.y - 20000) < 300, `stop ${stopT} s y ${q.y.toFixed(0)}`);
  ok('Helicopter hovers and pedal-turns at zero speed', run(ship('helicopter', { z: -50, order: { course: 90 } }), 30).course > 80 && turnRateDps(C, 0) === C.maxTurnDps);
  ok('Helicopter turn radius small compared with a frigate', turnRadiusM(C, 60 * KN) < turnRadiusM('frigate', 60 * KN), turnRadiusM(C, 60 * KN).toFixed(0)); }

// 5. Determinism and sub-step independence
{ const s = ship('destroyer', { speed: 5 * KN, order: { speed: 25 * KN, course: 135 }, waypoints: [{ x: 3000, y: -2000 }, { x: 6000, y: 2000 }] });
  const a = run(s, 1800, 1), b = run(s, 1800, 30), c = run(s, 1800, 7.3), d = run(s, 1800, 1);
  ok('Deterministic: same inputs give identical output', JSON.stringify(a) === JSON.stringify(d));
  ok('Sub-step independence: dt 1 s vs 30 s steps agree within a few metres', Math.hypot(a.x - b.x, a.y - b.y) < 3, Math.hypot(a.x - b.x, a.y - b.y).toFixed(3));
  ok('Sub-step independence: dt 1 s vs 7.3 s steps agree within a few metres', Math.hypot(a.x - c.x, a.y - c.y) < 3, Math.hypot(a.x - c.x, a.y - c.y).toFixed(3));
  const src = JSON.stringify(s); run(s, 600); ok('Input platform not mutated', JSON.stringify(s) === src); }

// 6. Wrapper equivalence and edge handling
{ const P = JSON.parse(JSON.stringify(DEFAULT_PLATFORMS)).map(({ cls, ...p }) => p); P.push({ id: 'w', name: 'W', side: 'neutral', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 10 * KN, waypoints: [{ x: 0, y: 1000, speed: 20 * KN }, { x: 3000, y: 1000 }] });
  P.push({ id: 'e', name: 'E', side: 'neutral', kind: 'surface', x: 0, y: 59 * NM_M, z: 0, course: 0, speed: 10 * KN });
  for (const dt of [0, 45, 3600, 3 * 3600]) { const a = stepPlatforms(P, dt, A), b = stepPlatformsDynamic(P, dt, A); ok(`Platforms without cls: identical to clock.stepPlatforms (dt ${dt} s)`, JSON.stringify(a) === JSON.stringify(b)); }
  const r = stepPlatformsDynamic([ship('frigate', { id: 'f', y: 59.9 * NM_M, speed: 20 * KN, order: { speed: 20 * KN } })], 600, A);
  ok('Classed platform stops at the area edge and is reported', r.left.includes('f') && r.platforms[0].speed === 0 && r.platforms[0].order.speed === 0 && r.platforms[0].y === 60 * NM_M);
  const r2 = stepPlatformsDynamic(r.platforms, 600, A); ok('...and stays stopped', r2.platforms[0].speed === 0 && r2.platforms[0].y === 60 * NM_M); }

// 7. Acoustics
{ const sp = [0, 3, 5, 8, 10, 15, 20, 25, 29], s = sp.map(v => selfNoiseDB('frigate', v, 3000));
  ok('Self noise is monotonic non-decreasing in speed and strictly rising above 3 kn', s.every((x, i) => i === 0 || x >= s[i - 1]) && s.slice(2).every((x, i) => x > s[i + 1]), s.map(x => x.toFixed(1)).join(','));
  ok('Self noise at high speed is flow dominated (~60 dB/decade between 20 and 29 kn)', (s[8] - s[6]) / Math.log10(29 / 20) > 45, ((s[8] - s[6]) / Math.log10(29 / 20)).toFixed(1));
  ok('Self noise falls with frequency', selfNoiseDB('frigate', 15, 1000) > selfNoiseDB('frigate', 15, 5000));
  ok('Towed array self noise below hull', selfNoiseDB('frigate', 15, 1000, { sonarPreset: 'towed' }) < selfNoiseDB('frigate', 15, 1000)); }
{ const L = v => radiatedNoiseDB('submarineNuclear', v, 1000, 1000, 125), slope = (L(30) - L(8)) / Math.log10(30 / 8);
  ok('Radiated noise rises ~50-60 dB per decade of speed (no cavitation, deep)', slope >= 50 && slope <= 60, slope.toFixed(1));
  ok('Radiated level at reference speed equals the base level (non-cavitating)', Math.abs(radiatedNoiseDB('submarineNuclear', 12, 1000, 1000, 125) - 125) < 1e-9);
  ok('Radiated noise has a floor at low speed', Math.abs(radiatedNoiseDB('submarineNuclear', 0.5, 1000, 1000, 125) - radiatedNoiseDB('submarineNuclear', 0.1, 1000, 1000, 125)) < 0.1);
  const vi = cavitationInceptionKn('submarineNuclear', 100), lo = radiatedNoiseDB('submarineNuclear', vi - 0.05, 100, 1000, 125), hi = radiatedNoiseDB('submarineNuclear', vi + 0.05, 100, 1000, 125);
  ok('Radiated noise jumps at cavitation inception', hi - lo > 8, `${vi.toFixed(1)} kn: +${(hi - lo).toFixed(1)} dB`);
  ok('Cavitation inception speed increases with depth (sqrt(1 + z/10))', cavitationInceptionKn('submarineNuclear', 0) < cavitationInceptionKn('submarineNuclear', 50) && Math.abs(cavitationInceptionKn('submarineNuclear', 90) / cavitationInceptionKn('submarineNuclear', 0) - Math.sqrt(10)) < 1e-12);
  ok('Same speed: cavitating shallow, quiet deep', radiatedNoiseDB('submarineNuclear', 12, 20, 1000, 125) > radiatedNoiseDB('submarineNuclear', 12, 300, 1000, 125) + 8);
  ok('Platforms without a class keep the base level', radiatedNoiseDB(undefined, 20, 100, 1000, 140) === 140); }
{ const sP = { course: 0 };
  ok('Baffles: target dead astern is in the baffles', inBaffles(sP, 'frigate', 180) && inBaffles(sP, 'frigate', 155));
  ok('Baffles: target ahead and abeam is not', !inBaffles(sP, 'frigate', 0) && !inBaffles(sP, 'frigate', 90) && baffleLossDB(sP, 'frigate', 0) === 0);
  ok('Baffles: partial attenuation taper just outside the arc', (L => L > 0 && L < 20)(baffleLossDB(sP, 'frigate', 145)), baffleLossDB(sP, 'frigate', 145).toFixed(1));
  ok('Baffles: relative to the sensor course', inBaffles({ course: 90 }, 'frigate', 270) && !inBaffles({ course: 90 }, 'frigate', 180));
  ok('Towed array: weak at forward endfire, good astern', inBaffles(sP, 'frigate', 0, { arrayType: 'towed' }) && !inBaffles(sP, 'frigate', 180, { arrayType: 'towed' })); }
{ ok('Noise power sum of two equal levels = +3.01 dB', Math.abs(combineNoiseDB(60, 60) - 63.0103) < 1e-4);
  ok('Noise power sum ignores -Infinity and accepts arrays', combineNoiseDB(50, -Infinity) === 50 && Math.abs(combineNoiseDB([40, 40, 40, 40]) - 46.0206) < 1e-4); }

// 8. Pair config and validation
{ const cfg = { fHz: 3000, bandwidth: 300, DI: 22, shipping: 0.5, windMS: 5, noiseOffset: 0, sourceLevel: 215, targetTS: 15, targetNoiseSL: 125 };
  const sensor = ship('frigate', { speed: 25 * KN }), contact = ship('submarineNuclear', { z: 200, speed: 12 * KN });
  const r = speedAdjustedConfig(cfg, sensor, contact, 0), nl0 = noiseLevels(cfg), nl1 = noiseLevels(r.cfg);
  ok('Pair config: fast own ship raises NL by the power sum with self noise', Math.abs(nl1.NL - (combineNoiseDB(r.ambientDB, r.selfDB) + 10 * Math.log10(300))) < 1e-9 && nl1.NL > nl0.NL + 3, `+${(nl1.NL - nl0.NL).toFixed(1)} dB`);
  const b = speedAdjustedConfig(cfg, sensor, contact, 180); ok('Pair config: baffled contact loses passive signal and both active legs', Math.abs(snrPassive(b.cfg, noiseLevels(b.cfg), 70) - snrPassive(r.cfg, nl1, 70) + 20) < 1e-9 && b.cfg.sourceLevel === 195 && b.cfg.targetTS === -5);
  const n = speedAdjustedConfig(cfg, { course: 0, speed: 10 }, { z: 100, speed: 10 }, 180); ok('Pair config without classes leaves cfg unchanged', JSON.stringify(n.cfg) === JSON.stringify(cfg)); }
{ const c = cleanPlatformDynamics({ kind: 'surface', cls: 'frigate', order: { course: 370, speed: 100, depth: 50 }, waypoints: [{ x: 1, y: 2, hold: 99999, dip: 10 }, { x: NaN, y: 0 }] });
  ok('Validation: class kept, order normalised and clamped, bad waypoint dropped', c.cls === 'frigate' && c.order.course === 10 && Math.abs(c.order.speed - 29 * KN) < 1e-9 && c.waypoints.length === 1 && c.waypoints[0].hold === 7200 && c.warnings.length === 0);
  ok('Validation: unknown class and kind mismatch rejected with warnings', !cleanPlatformDynamics({ kind: 'surface', cls: 'battleship' }).cls && !cleanPlatformDynamics({ kind: 'surface', cls: 'submarineDiesel' }).cls && cleanPlatformDynamics({ kind: 'surface', cls: 'nope' }).warnings.length === 1); }

// Regression (review 2): a fixed-wing aircraft cannot stop or hover
{ let p = { id: 'm', kind: 'fixedwing', cls: 'mpa', x: 0, y: 0, z: -1500, course: 0, speed: 200 * KN, order: { course: 90, speed: 0 } };
  for (let i = 0; i < 10; i++) p = stepDynamics(p, 60);
  ok('Fixed wing: an order of 0 kn is raised to the class minimum (no hovering)', p.speed >= PLATFORM_CLASSES.mpa.minSpeedKn * KN - 1e-6, `${(p.speed / KN).toFixed(1)} kn after 10 min`);
  const half = A.sizeM / 2; let q = { id: 'm2', kind: 'fixedwing', cls: 'mpa', x: half - 2000, y: 0, z: -1500, course: 90, speed: 200 * KN, order: { course: 90, speed: 200 * KN }, waypoints: [{ x: half + 50000, y: 0 }] }, minV = Infinity, hit = false, maxIn = 0;
  const ps0 = [q]; let ps = ps0; for (let t = 0; t < 1800; t += 10) { const r = stepPlatformsDynamic(ps, 10, A); ps = r.platforms; if (r.left.length) hit = true; const m = ps[0]; minV = Math.min(minV, m.speed); if (hit) maxIn = Math.max(maxIn, half - m.x); }
  ok('Fixed wing at the area edge: keeps flying (>= minimum speed), drops waypoints outside and turns back inside', hit && minV >= PLATFORM_CLASSES.mpa.minSpeedKn * KN - 1e-6 && !ps[0].waypoints && maxIn > 5000 && Math.abs(ps[0].x) <= half && Math.abs(ps[0].y) <= half, `min ${(minV / KN).toFixed(0)} kn, back ${(maxIn / 1852).toFixed(1)} nm inside`);
  let s = { ...ship('frigate', { x: half - 500, course: 90, speed: 15 * KN, order: { course: 90, speed: 15 * KN } }) }; for (let t = 0; t < 120; t += 10) s = stepPlatformsDynamic([s], 10, A).platforms[0];
  ok('Ship at the area edge still stops there (unchanged)', s.speed === 0 && s.order.speed === 0); }

console.log(`${passes} pass, ${fails} fail`); if (fails) process.exit(1);
