import { adviseManoeuvre, predictAfter } from '../src/sim/tma.js';
import { initFromBearing, predict, updateBearing, ellipse } from '../src/sim/track.js';
import { makeRng } from '../src/common/rng.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const D = Math.PI / 180, KN = 0.514444;
// Target 15 km due north of the observer, moving east at 3 m/s; bearing-only track started from a broad range guess
const obs0 = { x: 0, y: 0, course: 90, speed: 15 * KN }, mkTrack = (t0 = 0) => initFromBearing(t0, 0, 0, 0, 2 * D, 15000, 6000, 4), H = { horizon: 2400 };
{ const trk = mkTrack(), adv = adviseManoeuvre(trk, { ...obs0, course: 0 }, H), rank = c => adv.candidates.findIndex(x => x.course === c);
  console.log('INFO ranking by course:', adv.candidates.map(c => c.course + ':' + c.det.toExponential(1)).join(' '));
  const det = c => adv.candidates.find(x => x.course === c).det;
  ok('opening away from the target (180) is the worst choice, and heading straight at it is at least 10x worse than the best offset course', rank(180) === 11 && det(0) > 10 * adv.candidates[0].det, `rank of 180: ${rank(180)}; det(000)/det(best) = ${(det(0) / adv.candidates[0].det).toFixed(0)}`);
  ok('port and starboard mirror courses give the same uncertainty (symmetry), e.g. 030 and 330', Math.abs(det(30) / det(330) - 1) < 1e-6 && Math.abs(det(60) / det(300) - 1) < 1e-6);
  ok('the best course is off the line of sight and gives a clear gain over holding course (>= 1.5x per dimension)', adv.best.course !== 0 && adv.best.course !== 180 && adv.gain > 1.5 && !adv.keepCourse, `best ${adv.best.course} deg, gain ${adv.gain.toFixed(2)}x`);
  const again = adviseManoeuvre(trk, { ...obs0, course: adv.best.course }, H); ok('already on the best course: advice is to keep it', again.keepCourse === true && again.gain === 1, `gain ${again.gain.toFixed(2)}`); }
{ const trk = mkTrack(), adv = adviseManoeuvre(trk, { ...obs0, course: 0 }, H); const sorted = adv.candidates.every((c, i) => i === 0 || c.det >= adv.candidates[i - 1].det); ok('candidates are sorted best first; 12 courses 30 degrees apart', sorted && adv.candidates.length === 12 && new Set(adv.candidates.map(c => c.course)).size === 12); }
{ const a = adviseManoeuvre(mkTrack(), obs0, H), b = adviseManoeuvre(mkTrack(), obs0, H); ok('repeatable: same inputs, same advice', JSON.stringify(a) === JSON.stringify(b)); }
{ const trk = mkTrack(), short = predictAfter(trk, obs0, 90, obs0.speed, { horizon: 300 }), long = predictAfter(trk, obs0, 90, obs0.speed, { horizon: 2400 }); ok('a longer leg gives a smaller uncertainty volume than a short one (information accumulates)', long.det < short.det, `${short.det.toExponential(1)} -> ${long.det.toExponential(1)}`); }
{ const trk = mkTrack(); const before = JSON.stringify(trk.P); predictAfter(trk, obs0, 90, obs0.speed); ok('the track itself is not changed by the prediction', JSON.stringify(trk.P) === before); }
// Consistency with the real filter: Monte Carlo ellipse after the same leg is close to the predicted one
{ const rng = makeRng(5), tv = [3, 0], course = 90, sp = obs0.speed, horizon = 2400, N = 120; let sumMajor = 0, nOK = 0;
  const predicted = predictAfter(mkTrack(), obs0, course, sp, { horizon, sb: 2 * D, step: 30 });
  for (let r = 0; r < N; r++) { const trk = mkTrack(); let ox = 0, oy = 0; for (let s = 30; s <= horizon; s += 30) { ox += sp * Math.sin(course * D) * 30; oy += sp * Math.cos(course * D) * 30; const tx = 0 + tv[0] * s, ty = 15000 + tv[1] * s, bm = Math.atan2(tx - ox, ty - oy) + rng.normal(0, 2 * D); predict(trk, s, 3e-5); updateBearing(trk, ox, oy, bm, 2 * D); } sumMajor += ellipse(trk).major; nOK++; }
  const mean = sumMajor / nOK; ok('predicted 95 % major axis is within 50 % of the mean of real filter runs on the same leg', Math.abs(predicted.major - mean) / mean < 0.6, `predicted ${predicted.major.toFixed(0)} m, filter runs ${mean.toFixed(0)} m`); }
console.log(fails ? fails + ' FAILED' : 'All tma tests passed'); process.exit(fails ? 1 : 0);
