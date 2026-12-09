import { createTrack, initFromFix, initFromBearing, fixCov, predict, updateFix, updateBearing, ellipse, estimate, trackStatus, wrapPi } from '../src/sim/track.js';
import { makeRng } from '../src/common/rng.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const D = Math.PI / 180, near = (a, b, t) => Math.abs(a - b) <= t;
{ const R = fixCov(10000, 0, 50, 1 * D); ok('fixCov: bearing north -> cross-range (x) from bearing noise, range (y) from range noise', near(R[0][0], (10000 * D) ** 2, 1e-6) && near(R[1][1], 2500, 1e-9) && near(R[0][1], 0, 1e-9)); }
{ const R = fixCov(10000, 45 * D, 50, 1 * D); ok('fixCov symmetric, trace invariant under rotation', near(R[0][1], R[1][0], 1e-12) && near(R[0][0] + R[1][1], 2500 + (10000 * D) ** 2, 1e-6)); }
{ const e = ellipse({ P: [[4e6, 0, 0, 0], [0, 1e6, 0, 0]] }), e2 = ellipse({ P: [[1e6, 0, 0, 0], [0, 4e6, 0, 0]] }); const k = Math.sqrt(-2 * Math.log(0.05));
  ok('ellipse: 95 % semi-axes = 2.448 sigma; major axis east = bearing 090, north = 000', near(e.major, k * 2000, 1e-6) && near(e.minor, k * 1000, 1e-6) && near(e.bearingDeg, 90, 1e-6) && near(e2.bearingDeg, 0, 1e-6) || near(e2.bearingDeg, 180 % 180, 1e-6), `${e.bearingDeg} ${e2.bearingDeg}`); }
{ const t = createTrack(0, [0, 0, 5, 0], [[100, 0, 0, 0], [0, 100, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]); predict(t, 100); ok('predict moves the mean and grows the uncertainty', near(t.x[0], 500, 1e-9) && t.P[0][0] > 100 + 100 * 100 * 1 - 1e-6 && t.t === 100); const P = JSON.stringify(t.P); predict(t, 100); predict(t, 50); ok('predict with dt <= 0 changes nothing', JSON.stringify(t.P) === P && t.t === 100); }
// Monte Carlo: active fixes on a steady target; the filter must be accurate AND consistent (mean NEES near 4 degrees of freedom)
{ const rng = makeRng(7), sr = 50, sb = 1 * D, v = 8, crs = 45 * D, N = 300, nFix = 30; let nees = 0, posErr = 0, vErr = 0, rawErr = 0;
  for (let run = 0; run < N; run++) {
    let trk = null; const sx = 0, sy = 0;
    for (let k = 0; k <= nFix; k++) { const t = k * 60, tx = 12000 + v * Math.sin(crs) * t, ty = 8000 + v * Math.cos(crs) * t, r = Math.hypot(tx - sx, ty - sy), b = Math.atan2(tx - sx, ty - sy), rm = r + rng.normal(0, sr), bm = b + rng.normal(0, sb), z = { x: sx + rm * Math.sin(bm), y: sy + rm * Math.cos(bm) }, R = fixCov(rm, bm, sr, sb); if (k === nFix) rawErr += Math.hypot(z.x - tx, z.y - ty) / N;
      if (!trk) trk = initFromFix(t, z, R, 10); else { predict(trk, t, 1e-7); updateFix(trk, z, R); } }
    const tx = 12000 + v * Math.sin(crs) * nFix * 60, ty = 8000 + v * Math.cos(crs) * nFix * 60, e = [trk.x[0] - tx, trk.x[1] - ty, trk.x[2] - v * Math.sin(crs), trk.x[3] - v * Math.cos(crs)];
    // NEES = e' P^-1 e via solving with Gaussian elimination
    const A = trk.P.map((r, i) => [...r, e[i]]); for (let i = 0; i < 4; i++) { let p = i; for (let j = i + 1; j < 4; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; for (let j = i + 1; j < 4; j++) { const f = A[j][i] / A[i][i]; for (let k = i; k < 5; k++) A[j][k] -= f * A[i][k]; } }
    const x = [0, 0, 0, 0]; for (let i = 3; i >= 0; i--) { let s = A[i][4]; for (let j = i + 1; j < 4; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    nees += e.reduce((s, ei, i) => s + ei * x[i], 0); posErr += Math.hypot(e[0], e[1]); vErr += Math.hypot(e[2], e[3]); }
  nees /= N; posErr /= N; vErr /= N;
  ok('active fixes: after 30 fixes the position error is under half of a raw single fix, and speed error under 0.2 m/s', posErr < 0.5 * rawErr && vErr < 0.2, `pos ${posErr.toFixed(1)} m (raw single fix ${rawErr.toFixed(0)} m), vel ${vErr.toFixed(3)} m/s`);
  ok('active fixes: consistent filter (mean NEES within 3.2..4.9 for 4 dof)', nees > 3.2 && nees < 4.9, nees.toFixed(2)); }
// Bearing-only: range is unobservable until the observer manoeuvres
{ const rng = makeRng(11), sb = 1 * D, tv = [3, 4]; let shrunk = 0, good = 0, N = 60, bigBefore = 0;
  for (let run = 0; run < N; run++) {
    const obs = t => (t <= 3600 ? [5 * t, 0] : [5 * 3600, 5 * (t - 3600)]), tgt = t => [20000 + tv[0] * t, 15000 + tv[1] * t];
    let trk = null, majorLeg1 = 0;
    for (let t = 0; t <= 7200; t += 30) { const [ox, oy] = obs(t), [tx, ty] = tgt(t), bm = Math.atan2(tx - ox, ty - oy) + rng.normal(0, sb);
      if (!trk) trk = initFromBearing(t, ox, oy, bm, sb, 25000, 15000, 8); else { predict(trk, t, 1e-7); updateBearing(trk, ox, oy, bm, sb); }
      if (t === 3600) majorLeg1 = ellipse(trk).major; }
    const [fx, fy] = tgt(7200), [ox, oy] = obs(7200), rTrue = Math.hypot(fx - ox, fy - oy), rEst = Math.hypot(trk.x[0] - ox, trk.x[1] - oy), major = ellipse(trk).major;
    if (major < majorLeg1 / 3) shrunk++; if (Math.abs(rEst - rTrue) / rTrue < 0.25) good++; if (majorLeg1 > 5000) bigBefore++; }
  ok('bearing-only on a straight observer leg: position uncertainty stays large (range unobservable)', bigBefore >= N * 0.9, `${bigBefore}/${N}`);
  ok('after the observer turns the ellipse shrinks by more than 3x (almost always)', shrunk >= N * 0.85, `${shrunk}/${N}`);
  ok('after the manoeuvre the range estimate is within 25 % (most runs)', good >= N * 0.75, `${good}/${N}`); }
{ const t = initFromFix(0, { x: 0, y: 0 }, [[2500, 0], [0, 2500]], 5); const r = updateFix(t, { x: 50000, y: 0 }, [[2500, 0], [0, 2500]]); ok('a fix 50 km away is gated out; track unchanged, one miss', r.accepted === false && t.x[0] === 0 && t.misses === 1);
  const r2 = updateFix(t, { x: 30, y: -20 }, [[2500, 0], [0, 2500]]); ok('a nearby fix is accepted and resets the miss counter', r2.accepted === true && t.misses === 0 && t.hits === 1); }
{ const t = initFromBearing(0, 0, 0, 0.5 * D, 1 * D, 10000, 5000, 5); t.x = [0.5 * D * 10000, 10000, 0, 0]; const r = updateBearing(t, 0, 0, 359.5 * D, 1 * D); ok('bearing across north (359.5 vs 0.5 deg) is accepted with a small innovation', r.accepted && r.d2 < 4, r.d2.toFixed(2)); ok('wrapPi', near(wrapPi(3 * Math.PI), Math.PI, 1e-12) && near(wrapPi(-3 * Math.PI), -Math.PI, 1e-12) || near(Math.abs(wrapPi(3 * Math.PI)), Math.PI, 1e-12)); }
{ const t = initFromFix(100, { x: 0, y: 0 }, [[1, 0], [0, 1]]); ok('status: tentative after one hit, confirmed after 3, lost after 600 s silent', trackStatus(t, 100) === 'tentative' && (updateFix(t, { x: 0, y: 0 }, [[1, 0], [0, 1]]), updateFix(t, { x: 0, y: 0 }, [[1, 0], [0, 1]]), trackStatus(t, 100) === 'confirmed') && trackStatus(t, 701) === 'lost'); }
{ const t = createTrack(0, [0, 0, 3, 4], I4()); ok('estimate: speed 5, course 036.9', near(estimate(t).speed, 5, 1e-9) && near(estimate(t).course, 36.87, 0.01)); }
function I4() { return [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]; }
console.log(fails ? fails + ' FAILED' : 'All track tests passed'); process.exit(fails ? 1 : 0);
