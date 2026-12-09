// Target motion analysis aids (pure): how should the observer manoeuvre to make a bearing-only track converge? A bearing-only filter cannot measure
// range while the observer holds a steady course; it needs the line of sight to change. adviseManoeuvre predicts, for each candidate observer course, how
// small the track's position uncertainty would become after a given time of bearings, by running the tracker's own covariance update along the planned
// observer path (a bearing measurement exactly equal to the predicted one leaves the estimate unchanged and updates the covariance exactly as the filter
// would). The target is assumed to hold its estimated course and speed. This is a covariance prediction (no random numbers), so the advice is repeatable.
import { updateBearing, predict, ellipse } from './track.js';

// Determinant of a 4x4 matrix (Gaussian elimination, partial pivoting): the volume of the position-and-velocity uncertainty. Bearing-only information shows up
// first in the velocity and along-line-of-sight directions, which the position ellipse alone hides.
function det4(M) { const A = M.map(r => r.slice()); let d = 1; for (let i = 0; i < 4; i++) { let p = i; for (let j = i + 1; j < 4; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; if (Math.abs(A[p][i]) < 1e-300) return 0; if (p !== i) { [A[i], A[p]] = [A[p], A[i]]; d = -d; } d *= A[i][i]; for (let j = i + 1; j < 4; j++) { const f = A[j][i] / A[i][i]; for (let k = i; k < 4; k++) A[j][k] -= f * A[i][k]; } } return d; }
const cloneTrack = t => ({ ...t, x: t.x.slice(), P: t.P.map(r => r.slice()) });
// Predicted track after the observer steers `course` (deg true) at `speed` (m/s) from (ox, oy) for `horizon` s, taking a bearing every `step` s with sd sb (rad).
export function predictAfter(trk, obs, course, speed, { horizon = 1200, step = 30, sb = 2 * Math.PI / 180, q = 3e-5, legDelay = 0 } = {}) {
  const t = cloneTrack(trk), th = course * Math.PI / 180, vx = speed * Math.sin(th), vy = speed * Math.cos(th); let ox = obs.x, oy = obs.y;
  for (let s = step; s <= horizon + 1e-9; s += step) {
    ox += vx * step; oy += vy * step; predict(t, trk.t + s, q);
    const zbar = Math.atan2(t.x[0] - ox, t.x[1] - oy); updateBearing(t, ox, oy, zbar, sb, 1e9);
  }
  const e = ellipse(t); return { major: e.major, minor: e.minor, bearingDeg: e.bearingDeg, area: Math.PI * e.major * e.minor, det: det4(t.P), trk: t };
}
/**
 * trk: a track from track.js; obs: { x, y, course (deg), speed (m/s) }. Candidate courses are ranked by the volume of the final position-and-velocity
 * uncertainty (determinant of the covariance): smaller is better. Returns { current, candidates (best first), best, gain, keepCourse }.
 * `gain` is the factor by which the best course shrinks the uncertainty volume per dimension (4th root of the determinant ratio) compared with holding the present course.
 */
export function adviseManoeuvre(trk, obs, o = {}) {
  const n = o.nCourses || 12, mk = (course, r) => ({ course, major: r.major, minor: r.minor, area: r.area, det: r.det }), cur = predictAfter(trk, obs, obs.course, obs.speed, o), cands = [];
  for (let k = 0; k < n; k++) { const c = (k * 360 / n) % 360; cands.push(mk(c, predictAfter(trk, obs, c, obs.speed, o))); }
  cands.sort((a, b) => a.det - b.det);
  const current = mk(obs.course, cur), best = cands[0], g = Math.pow(cur.det / Math.max(best.det, 1e-300), 0.25), keepCourse = !(g > 1.1);
  return { current, candidates: cands, best: keepCourse ? current : best, gain: keepCourse ? 1 : g, keepCourse };
}
