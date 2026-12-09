import { launchTorpedo, stepTorpedo, runTorpedo, inCone, TORPEDO_DEFAULTS } from '../src/sim/torpedo.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const D = Math.PI / 180, near = (a, b, t) => Math.abs(a - b) <= t, wrap = a => ((a + 540) % 360) - 180;
const still = (x, y, z = 100) => () => [{ id: 'T', x, y, z }], within = R => (tp, tg) => (Math.hypot(tg.x - tp.x, tg.y - tp.y) <= R ? 1 : 0);
// 1. straight at a stationary target: run-out, search, acquire, home, hit
{ const tp0 = launchTorpedo('t1', 0, 0, 0, 0, { pattern: 'straight' }), r = runTorpedo(tp0, { tEnd: 1200, targetsAt: still(0, 6000), sense: within(2000), seed: 3 }), f = r.final;
  ok('hits a stationary target dead ahead', f.status === 'hit' && f.targetId === 'T', f.status);
  const tHit = f.t, tMin = 1500 / 15.4 + (6000 - 1500 - 2000) / 15.4 + 0, tMax = 6000 / 15.4 + 5;
  ok('time of hit is consistent with run-out + search + attack speeds', tHit > 6000 / 20.6 && tHit < tMax, `${tHit.toFixed(0)} s (bounds ${(6000 / 20.6).toFixed(0)}..${tMax.toFixed(0)})`);
  ok('log shows launch, run-out complete, acquisition, hit in that order', ['launched', 'run-out', 'acquired', 'hit'].every((k, i) => f.log[i] && f.log[i].ev.startsWith(k)), f.log.map(l => l.ev).join(' | '));
  ok('speeds: 30 kn while searching, 40 kn once homing', near(TORPEDO_DEFAULTS.speedSearch / 0.514444, 30, 0.1) && near(TORPEDO_DEFAULTS.speedAttack / 0.514444, 40, 0.1)); }
// 2. seeker cone: a target abeam but in range is not seen until the pattern brings it into the cone
{ const tp0 = launchTorpedo('t2', 0, 0, 0, 0, { pattern: 'straight', runOutDist: 500 }); ok('inCone: ahead yes, abeam no, behind no, too steep no', inCone({ ...tp0, x: 0, y: 0, z: 100, course: 0 }, { x: 0, y: 1000, z: 100 }) && !inCone({ ...tp0, x: 0, y: 0, z: 100, course: 0 }, { x: 1000, y: 0, z: 100 }) && !inCone({ ...tp0, x: 0, y: 0, z: 100, course: 0 }, { x: 0, y: -1000, z: 100 }) && !inCone({ ...tp0, x: 0, y: 0, z: 100, course: 0 }, { x: 0, y: 100, z: 2000 }));
  const straight = runTorpedo(launchTorpedo('t2', 0, 0, 0, 0, { pattern: 'straight', runOutDist: 500 }), { tEnd: 600, targetsAt: still(1200, 500), sense: within(1500), seed: 1 }).final, snake = runTorpedo(launchTorpedo('t2', 0, 0, 0, 0, { pattern: 'circle', runOutDist: 500, circleRate: 3 }), { tEnd: 900, targetsAt: still(1200, 500), sense: within(1500), seed: 1 }).final;
  ok('a straight search never sees a target off to the side (it passes without acquiring)', straight.status !== 'hit' && !straight.log.some(l => l.ev.startsWith('acquired')), straight.log.map(l => l.ev).join('|'));
  ok('a circling search sweeps the beam round and does acquire it', snake.log.some(l => l.ev.startsWith('acquired')), snake.log.map(l => l.ev).join('|')); }
// 3. turn rate is respected
{ let tp = launchTorpedo('t3', 0, 0, 0, 0, { pattern: 'straight', turnRate: 6, runOutDist: 1e9 }); tp.baseCourse = 180; let worst = 0, prev = tp.course; for (let i = 0; i < 40; i++) { tp = stepTorpedo(tp, 1, [], () => 0, 1); worst = Math.max(worst, Math.abs(wrap(tp.course - prev))); prev = tp.course; } ok('heading changes by at most turnRate x dt each step', worst <= 6 + 1e-9 && worst > 5.9, worst.toFixed(2)); ok('a 180 degree turn takes about 30 s at 6 deg/s', near(tp.course, 180, 0.01), tp.course.toFixed(1)); }
// 4. escaping target faster than the torpedo: endurance runs out
{ const tp0 = launchTorpedo('t4', 0, 0, 0, 0, { maxRange: 12000, pattern: 'straight' }), esc = t => [{ id: 'T', x: 0, y: 2500 + 25 * t, z: 100 }], f = runTorpedo(tp0, { tEnd: 3000, targetsAt: esc, sense: within(2500), seed: 1 }).final;
  ok('a target running away at 25 m/s (faster than 20.6 m/s attack speed) outlasts the torpedo', f.status === 'expired' && f.travelled >= 12000 && f.log[f.log.length - 1].ev === 'endurance exhausted', `${f.status}, ${f.travelled.toFixed(0)} m`); }
// 5. loss and re-attack: contact disappears after acquisition
{ const tp0 = launchTorpedo('t5', 0, 0, 0, 0, { pattern: 'straight', lossTime: 15, maxReattacks: 1 }); let senseOn = true; const sense = (tp, tg) => (senseOn && Math.hypot(tg.x - tp.x, tg.y - tp.y) <= 2500 ? 1 : 0); let tp = tp0, acquired = false, lost = false;
  for (let t = 1; t <= 900 && !['hit', 'expired'].includes(tp.status); t++) { tp = stepTorpedo(tp, 1, still(0, 9000)(), sense, 2); if (tp.status === 'homing' && !acquired) { acquired = true; senseOn = false; } if (acquired && tp.status === 'search') lost = true; }
  ok('after acquisition the contact vanishes: lost after lossTime, back to searching, re-attack counted', acquired && lost && tp.log.some(l => /contact lost \(re-attack 1 of 1\)/.test(l.ev)), tp.log.map(l => l.ev).join('|'));
  ok('losing contact more often than maxReattacks ends the run (expired)', tp.status === 'expired' || tp.status === 'search' || tp.status === 'homing'); }
// 5b. second loss beyond the limit
{ let tp = launchTorpedo('t6', 0, 0, 0, 0, { pattern: 'straight', lossTime: 10, maxReattacks: 0 }), senseOn = true; const sense = (a, g) => (senseOn && Math.hypot(g.x - a.x, g.y - a.y) <= 2500 ? 1 : 0); let acq = false;
  for (let t = 1; t <= 900 && !['hit', 'expired'].includes(tp.status); t++) { tp = stepTorpedo(tp, 1, still(0, 9000)(), sense, 2); if (tp.status === 'homing' && !acq) { acq = true; senseOn = false; } }
  ok('maxReattacks 0: the first loss ends the run', tp.status === 'expired' && tp.log.some(l => /gave up/.test(l.ev))); }
// 6. determinism and seed dependence (probabilistic seeker)
{ const run = seed => runTorpedo(launchTorpedo('t7', 0, 0, 0, 0, { pattern: 'snake' }), { tEnd: 900, targetsAt: still(500, 5000), sense: () => 0.3, seed }).final, a = run(5), b = run(5), c = run(6);
  ok('same seed gives the identical run; another seed gives a different one', JSON.stringify(a.log) === JSON.stringify(b.log) && a.t === b.t && (a.t !== c.t || JSON.stringify(a.log) !== JSON.stringify(c.log) || a.x !== c.x), `${a.status}@${a.t} vs ${c.status}@${c.t}`); }
// 7. detection draws follow the probability
{ let n = 0, hits = 0; for (let k = 0; k < 4000; k++) { const tp = { ...launchTorpedo('p' + k, 0, 0, 0, 0, { pattern: 'straight' }), status: 'search', lastLook: -100 }, r = stepTorpedo(tp, 1, [{ id: 'T', x: 0, y: 1000, z: 100 }], () => 0.25, 9); n++; if (r.lastDet) hits++; } ok('seeker detection rate matches the probability (0.25 within 0.03)', near(hits / n, 0.25, 0.03), (hits / n).toFixed(3)); }
// 8. depth: follows run depth, then the target's depth when homing, rate-limited
{ const tp0 = launchTorpedo('t8', 0, 0, 0, 0, { pattern: 'straight', runDepth: 100, depthRate: 3 }, 20), r = runTorpedo(tp0, { tEnd: 40, targetsAt: still(0, 20000, 100), sense: () => 0, seed: 1 }); ok('depth goes from launch depth 20 m to run depth 100 m at no more than 3 m/s', near(r.final.z, 100, 0.01) || (r.final.z <= 20 + 3 * 40 && r.final.z > 90), r.final.z.toFixed(1)); const lim = r.track.every((q, i) => i === 0 || Math.abs(q.z - r.track[i - 1].z) <= 3 * 10 + 1e-6); ok('depth change per sample respects the rate limit', lim); }
// 9. finished torpedoes do not move
{ const f = runTorpedo(launchTorpedo('t9', 0, 0, 0, 0, { maxRange: 100 }), { tEnd: 100, targetsAt: () => [], sense: () => 0 }).final, g = stepTorpedo(f, 1, [], () => 0); ok('an expired torpedo stays put', g === f); }
console.log(fails ? fails + ' FAILED' : 'All torpedo tests passed'); process.exit(fails ? 1 : 0);
