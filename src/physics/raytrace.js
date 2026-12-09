import { bottomLossDB, surfaceLossDB, BOTTOM_TYPES } from './boundary.js';

// 2-D (range-depth) ray tracer with dynamic ray equations (Cerveny / Porter & Bucker).
// State y = [r, z, xi, zeta, q, p]; xi = cos(a)/c, zeta = sin(a)/c, a = angle below horizontal.
//   dr/ds = c xi,  dz/ds = c zeta,  dxi/ds = -c_r/c^2,  dzeta/ds = -c_z/c^2
//   dq/ds = c p,   dp/ds = -c_nn q / c^2        (q = ray-tube width per radian of launch angle)

const scratch = { c: 0, cz: 0, cr: 0, czz: 0, crr: 0, crz: 0 };

function deriv(env, y, d) {
  env.sample(y[0], y[1], scratch);
  const c = scratch.c, c2 = c * c;
  d[0] = c * y[2];
  d[1] = c * y[3];
  d[2] = -scratch.cr / c2;
  d[3] = -scratch.cz / c2;
  const sa = c * y[3], ca = c * y[2]; // sin(a), cos(a)
  const cnn = scratch.crr * sa * sa - 2 * scratch.crz * sa * ca + scratch.czz * ca * ca;
  d[4] = c * y[5];
  d[5] = -cnn * y[4] / c2;
}

const k1 = new Float64Array(6), k2 = new Float64Array(6), k3 = new Float64Array(6), k4 = new Float64Array(6), tmp = new Float64Array(6);

function rk4(env, y, h, out) {
  deriv(env, y, k1);
  for (let i = 0; i < 6; i++) tmp[i] = y[i] + 0.5 * h * k1[i];
  deriv(env, tmp, k2);
  for (let i = 0; i < 6; i++) tmp[i] = y[i] + 0.5 * h * k2[i];
  deriv(env, tmp, k3);
  for (let i = 0; i < 6; i++) tmp[i] = y[i] + h * k3[i];
  deriv(env, tmp, k4);
  for (let i = 0; i < 6; i++) out[i] = y[i] + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
}

// Jump of the dynamic-ray variable p at a reflection from a boundary where the sound speed has a gradient (Porter & Bucker 1987).
// Unfolding the reflection turns the boundary into a kink in c(w): the normal derivative of c flips sign (jump -2 gN), and
// integrating dp/ds = -c_nn q / c^2 across that kink gives  dp = 2 q gN cos^2(theta) / (c^2 sin(theta)),
// gN = grad(c) . N with N the unit normal pointing out of the water, theta = grazing angle. Without it q grows exponentially
// over many bounces in shallow water (found by comparison with Bellhop, 2026-10-16).
export function reflectionJumpP(q, c, gN, graz) {
  const s = Math.max(Math.sin(graz), 1e-3), co = Math.cos(graz);
  return 2 * q * gN * co * co / (c * c * s);
}

/**
 * Trace one ray.
 * opt: { rmax, ds, zs, fHz, windMS, maxLossDB, maxSteps }
 * visit(seg): called per path segment with seg = {r0,z0,r1,z1,q0,q1,L0,L1,nSurf,nBot}; return false to stop.
 * Returns {nSurf, nBot, loss, steps, endRange}.
 */
export function marchRay(env, alphaRad, opt, visit) {
  const { rmax, zs, fHz, windMS } = opt;
  const ds = opt.ds, maxLoss = opt.maxLossDB ?? 160, maxSteps = opt.maxSteps ?? 60000;
  const bottom = { ...(BOTTOM_TYPES[env.bathyParams.bottomType] || BOTTOM_TYPES.fineSand), extraLossDB: env.bathyParams.bottomExtraLoss || 0 };
  env.sample(0, zs, scratch);
  const c0 = scratch.c;
  let y = new Float64Array([0, zs, Math.cos(alphaRad) / c0, Math.sin(alphaRad) / c0, 0, 1 / c0]);
  let yn = new Float64Array(6);
  let L = 0, nSurf = 0, nBot = 0, steps = 0;
  const seg = { r0: 0, z0: 0, r1: 0, z1: 0, q0: 0, q1: 0, L0: 0, L1: 0, nSurf: 0, nBot: 0 };
  // start inside the water column
  if (y[1] <= 0.01) y[1] = 0.01;
  const b0 = env.bottomDepth(0); if (y[1] >= b0 - 0.01) y[1] = b0 - 0.01;

  while (steps++ < maxSteps) {
    rk4(env, y, ds, yn);
    const c = scratch.c;
    let hit = 0; // 1 surface, 2 bottom
    let f = 1;
    if (yn[1] < 0) { hit = 1; f = y[1] / (y[1] - yn[1]); }
    else if (yn[1] > env.bottomDepth(yn[0])) {
      hit = 2;
      // bisection for intersection
      let lo = 0, hi = 1;
      for (let it = 0; it < 30; it++) {
        const m = 0.5 * (lo + hi);
        const rr = y[0] + m * (yn[0] - y[0]), zz = y[1] + m * (yn[1] - y[1]);
        if (zz > env.bottomDepth(rr)) hi = m; else lo = m;
      }
      f = lo;
    }
    // loss along (possibly truncated) step: absorption from local alpha at mid-depth
    const dr = f * (yn[0] - y[0]), dzz = f * (yn[1] - y[1]);
    const dlen = Math.hypot(dr, dzz);
    const zmid = Math.min(env.maxDepth, Math.max(0, y[1] + 0.5 * dzz));
    const Lend = L + env.alphaAt(zmid, y[0] + 0.5 * dr) * dlen / 1000;

    const qEnd = y[4] + f * (yn[4] - y[4]);
    seg.r0 = y[0]; seg.z0 = y[1]; seg.q0 = y[4]; seg.L0 = L; seg.nSurf = nSurf; seg.nBot = nBot;
    seg.r1 = y[0] + dr; seg.z1 = y[1] + dzz; seg.q1 = qEnd; seg.L1 = Lend;
    if (visit && visit(seg) === false) { return { nSurf, nBot, loss: Lend, steps, endRange: seg.r1 }; }
    L = Lend;

    if (hit === 0) {
      const t = y; y = yn; yn = t;
    } else {
      // move to the boundary point
      for (let i = 0; i < 6; i++) y[i] = y[i] + f * (yn[i] - y[i]);
      env.sample(y[0], y[1], scratch);
      const cc = scratch.c;
      const tr = cc * y[2], tz = cc * y[3];  // unit tangent (cos a, sin a)
      if (hit === 1) {
        const graz = Math.asin(Math.min(1, Math.abs(tz)));
        if (opt.onBoundary) opt.onBoundary(1, y[0], graz, L, y[4]);
        L += surfaceLossDB(graz, fHz, windMS, cc);
        if (!opt.noReflectionJump) y[5] += reflectionJumpP(y[4], cc, -scratch.cz, graz);   // outward normal is -z
        y[1] = 0.001; y[3] = Math.abs(y[3]); nSurf++;
      } else {
        const phi = Math.atan(env.bottomSlope(y[0]));
        const nr = -Math.sin(phi), nz = Math.cos(phi); // unit normal pointing into the seabed
        const dot = tr * nr + tz * nz;
        const graz = Math.asin(Math.min(1, Math.abs(dot)));
        if (opt.onBoundary) opt.onBoundary(2, y[0], graz, L, y[4]);
        const bUse = env.bathyParams.bottomSoundSpeed > 0 ? { ...bottom, cRatio: env.bathyParams.bottomSoundSpeed / cc } : bottom;   // optional fixed seabed sound speed (m/s), 0/absent = ratio to local water speed
        L += bottomLossDB(graz, fHz, cc, env.rhoAt(y[1], y[0]), bUse);
        if (!opt.noReflectionJump) y[5] += reflectionJumpP(y[4], cc, scratch.cr * nr + scratch.cz * nz, graz);   // outward normal points into the seabed
        const rr = tr - 2 * dot * nr, rz = tz - 2 * dot * nz;
        y[2] = rr / cc; y[3] = rz / cc;
        y[1] = env.bottomDepth(y[0]) - 0.001; nBot++;
      }
    }
    if (y[0] >= rmax) break;
    if (y[2] <= 0) break;       // ray turned back toward the source (steep slope reflection)
    if (L > maxLoss) break;
  }
  return { nSurf, nBot, loss: L, steps, endRange: y[0] };
}

// Choose step size from range scale.
export const defaultStep = rmax => Math.max(2, Math.min(25, rmax / 2500));

// Trace a fan of display rays, returning polylines (thinned) with bounce classification.
export function traceDisplayRays(env, { rmax, zs, fHz, windMS, nRays = 41, maxAngleDeg = 30, maxLossDB = 120 }) {
  const ds = defaultStep(rmax);
  const out = [];
  for (let i = 0; i < nRays; i++) {
    const a = nRays === 1 ? 0 : (-maxAngleDeg + (2 * maxAngleDeg * i) / (nRays - 1));
    const pts = [0, zs];
    let k = 0;
    let last = null;
    const res = marchRay(env, a * Math.PI / 180, { rmax, ds, zs, fHz, windMS, maxLossDB }, seg => {
      // store every ~stride, but always on boundary hits (when direction changes abruptly)
      if (k++ % 4 === 0 || seg.z1 <= 0.01 || seg.z1 >= env.bottomDepth(seg.r1) - 0.01) pts.push(seg.r1, seg.z1);
      last = seg;
    });
    if (last) pts.push(last.r1, last.z1);
    out.push({ angleDeg: a, pts: Float32Array.from(pts), nSurf: res.nSurf, nBot: res.nBot, loss: res.loss });
  }
  return out;
}
