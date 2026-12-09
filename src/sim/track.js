// Target tracker (pure): constant-velocity Kalman / extended Kalman filter in map coordinates (x east, y north, metres; time in seconds).
// State [x, y, vx, vy], covariance P (4x4, row arrays). Measurements: a position FIX (active range + bearing, converted to Cartesian with the
// correct correlated covariance) and a BEARING-ONLY measurement (passive; extended filter, bearing clockwise from north, wrapped innovation).
// Every update is gated (chi-square on the innovation) and reports whether it was accepted. Joseph-form covariance update keeps P symmetric positive.
// Process noise: white acceleration with spectral density q (m^2/s^3); q ~ 1e-5 .. 1e-4 suits a steady submarine, larger for a manoeuvring one.
const I4 = () => [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
/* plain loops (same summation order as the former map/reduce, so bit-identical results; about 3x less garbage) */
const mul = (A, B) => { const n = A.length, m = B[0].length, K = B.length, out = new Array(n); for (let i = 0; i < n; i++) { const r = A[i], o = new Array(m); for (let j = 0; j < m; j++) { let s = 0; for (let k = 0; k < K; k++) s += r[k] * B[k][j]; o[j] = s; } out[i] = o; } return out; };
const tr = A => { const n = A.length, m = A[0].length, out = new Array(m); for (let j = 0; j < m; j++) { const o = new Array(n); for (let i = 0; i < n; i++) o[i] = A[i][j]; out[j] = o; } return out; };
const add = (A, B) => A.map((r, i) => r.map((v, j) => v + B[i][j]));
const sub = (A, B) => A.map((r, i) => r.map((v, j) => v - B[i][j]));
const inv = A => { if (A.length === 1) return [[1 / A[0][0]]]; const [[a, b], [c, d]] = A, det = a * d - b * c; return [[d / det, -b / det], [-c / det, a / det]]; };
export const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
export const CHI2_GATE = { 1: 9.0, 2: 13.8 };   // about 99.7 % (1 dof) and 99.9 % (2 dof)

export function createTrack(t, x, P) { return { t, x: x.slice(), P: P.map(r => r.slice()), hits: 0, misses: 0, updates: 0, lastHit: t, born: t }; }
// Track from a first position fix. Speed is unknown: velocity prior sd vSd (m/s) on each axis.
export function initFromFix(t, z, R, vSd = 8) { const P = [[R[0][0], R[0][1], 0, 0], [R[1][0], R[1][1], 0, 0], [0, 0, vSd * vSd, 0], [0, 0, 0, vSd * vSd]]; return createTrack(t, [z.x, z.y, 0, 0], P); }
// Track from a first bearing from a sensor at (sx, sy): assumed range r0 with sd rSd along the line of sight (broad), bearing noise sb (rad).
export function initFromBearing(t, sx, sy, theta, sb, r0, rSd, vSd = 8) {
  const s = Math.sin(theta), c = Math.cos(theta), ar = rSd * rSd, ac = (r0 * sb) ** 2;   // along (s,c) and across (c,-s)
  const pxx = ar * s * s + ac * c * c, pyy = ar * c * c + ac * s * s, pxy = (ar - ac) * s * c;
  return createTrack(t, [sx + r0 * s, sy + r0 * c, 0, 0], [[pxx, pxy, 0, 0], [pxy, pyy, 0, 0], [0, 0, vSd * vSd, 0], [0, 0, 0, vSd * vSd]]);
}
// Covariance of a position fix made from range r (sd sr, metres) and bearing b (sd sb, radians) about a sensor: R = J diag(sr^2, (r sb)^2) J^T.
export function fixCov(r, b, sr, sb) {
  const s = Math.sin(b), c = Math.cos(b), a = sr * sr, d = (r * sb) ** 2;
  return [[a * s * s + d * c * c, (a - d) * s * c], [(a - d) * s * c, a * c * c + d * s * s]];
}
export function predict(trk, t, q = 3e-5) {
  const dt = t - trk.t; if (dt <= 0) return trk;
  const F = I4(); F[0][2] = dt; F[1][3] = dt; const d2 = dt * dt, d3 = d2 * dt;
  const Q = [[q * d3 / 3, 0, q * d2 / 2, 0], [0, q * d3 / 3, 0, q * d2 / 2], [q * d2 / 2, 0, q * dt, 0], [0, q * d2 / 2, 0, q * dt]];
  trk.x = [trk.x[0] + dt * trk.x[2], trk.x[1] + dt * trk.x[3], trk.x[2], trk.x[3]]; trk.P = add(mul(mul(F, trk.P), tr(F)), Q); trk.t = t; return trk;
}
// Generic update. z: measurement array (m = 1 or 2), zHat: predicted measurement, H: m x 4, R: m x m, wrap: indices of angle components.
function update(trk, z, zHat, H, R, wrap, gate) {
  const m = z.length, y = z.map((v, i) => { const e = v - zHat[i]; return wrap.includes(i) ? wrapPi(e) : e; }), S = add(mul(mul(H, trk.P), tr(H)), R), Si = inv(S);
  const d2 = y.reduce((s, yi, i) => s + yi * Si[i].reduce((q, v, j) => q + v * y[j], 0), 0);
  if (d2 > (gate ?? CHI2_GATE[m])) { trk.misses++; return { accepted: false, d2 }; }
  const K = mul(mul(trk.P, tr(H)), Si), IKH = sub(I4(), mul(K, H));
  trk.x = trk.x.map((v, i) => v + K[i].reduce((s, k, j) => s + k * y[j], 0));
  trk.P = add(mul(mul(IKH, trk.P), tr(IKH)), mul(mul(K, R), tr(K)));
  trk.hits++; trk.updates++; trk.lastHit = trk.t; trk.misses = 0; return { accepted: true, d2 };
}
export const updateFix = (trk, z, R, gate) => update(trk, [z.x, z.y], [trk.x[0], trk.x[1]], [[1, 0, 0, 0], [0, 1, 0, 0]], R, [], gate);
export function updateBearing(trk, sx, sy, theta, sb, gate) {
  const dx = trk.x[0] - sx, dy = trk.x[1] - sy, r2 = dx * dx + dy * dy; if (r2 < 1) return { accepted: false, d2: Infinity };
  return update(trk, [theta], [Math.atan2(dx, dy)], [[dy / r2, -dx / r2, 0, 0]], [[sb * sb]], [0], gate);
}
// 95 % (default) error ellipse of the position estimate: semi-axes (m) and the bearing (deg, clockwise from north) of the major axis.
export function ellipse(trk, p = 0.95) {
  const a = trk.P[0][0], b = trk.P[0][1], d = trk.P[1][1], h = (a + d) / 2, g = Math.sqrt(((a - d) / 2) ** 2 + b * b), l1 = h + g, l2 = Math.max(0, h - g), k = Math.sqrt(-2 * Math.log(1 - p));
  let ang = 0.5 * Math.atan2(2 * b, a - d);                                    // direction of the major axis measured from +x (east) towards +y (north)
  let brg = (90 - ang * 180 / Math.PI) % 360; if (brg < 0) brg += 360;
  return { major: k * Math.sqrt(l1), minor: k * Math.sqrt(l2), bearingDeg: brg % 180 };
}
export const estimate = trk => { const sp = Math.hypot(trk.x[2], trk.x[3]); let c = Math.atan2(trk.x[2], trk.x[3]) * 180 / Math.PI; if (c < 0) c += 360; return { x: trk.x[0], y: trk.x[1], speed: sp, course: c }; };
// Track state machine: tentative until `confirm` hits, lost after `maxMissS` seconds without an accepted update.
export const trackStatus = (trk, t, { confirm = 3, maxMissS = 600 } = {}) => (t - trk.lastHit > maxMissS ? 'lost' : trk.updates + 1 >= confirm ? 'confirmed' : 'tentative');
