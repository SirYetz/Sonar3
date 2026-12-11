import { soundSpeed, absorptionFG, density } from './seawater.js';

// ---------- Default parameter sets ----------
export const DEFAULT_OCEAN = {
  mode: 'parametric',       // 'parametric' (sliders) or 'points' (draggable control points)
  nodes: [],                // [{ z, T, S }] used when mode === 'points'
  surfaceTemp: 18,          // degC at surface
  mixedLayerDepth: 40,      // m
  mlGradient: 0,            // degC per 100 m inside the mixed layer (+ = warmer with depth -> weak duct)
  thermoclineThickness: 200,// m
  deepTemp: 4,              // degC just below thermocline
  deepGradient: -0.5,       // degC per km below thermocline
  surfaceSalinity: 35.0,
  deepSalinity: 34.8,
  pH: 8.0,
  features: [               // Gaussian anomalies: warm (+dT) or cold (-dT) layers -> shallow sound channels / ducts
    { enabled: false, depth: 250, thickness: 80, dT: -2.0, dS: 0 },
    { enabled: false, depth: 600, thickness: 150, dT: 1.5, dS: 0.1 },
    { enabled: false, depth: 1200, thickness: 300, dT: 0, dS: 0 },
  ],
};

export const DEFAULT_BATHY = {
  type: 'flat',             // flat | slope | shelf | seamount
  depth: 3000,              // m (flat depth / deep end depth / base depth)
  shallowDepth: 200,        // m (slope start / shelf depth)
  rStart: 18288,            // m where slope starts (20 kyd)
  rEnd: 36576,              // m where slope ends (40 kyd)
  seamountHeight: 2000,     // m
  seamountRange: 27432,     // m (30 kyd)
  seamountWidth: 5486.4,      // m (std dev)
  bottomType: 'silt',
  bottomExtraLoss: 2,
  bottomScatterOffset: 0,   // dB added to Lambert backscatter       // dB per bounce
};

// ---------- Temperature / salinity profile ----------
const smooth = u => 0.5 * (1 + Math.cos(Math.PI * Math.min(1, Math.max(0, u)))); // 1 -> 0

export function tempAt(z, P) {
  const mlT = P.surfaceTemp + P.mlGradient * P.mixedLayerDepth / 100;
  let T;
  if (z <= P.mixedLayerDepth) T = P.surfaceTemp + P.mlGradient * z / 100;
  else {
    const base = P.mixedLayerDepth + P.thermoclineThickness;
    if (z < base) T = P.deepTemp + (mlT - P.deepTemp) * smooth((z - P.mixedLayerDepth) / P.thermoclineThickness);
    else T = Math.max(-1.8, P.deepTemp + P.deepGradient * (z - base) / 1000);
  }
  for (const f of P.features) if (f.enabled) {
    const sg = Math.max(f.thickness, 1) / 2.355;
    T += f.dT * Math.exp(-0.5 * ((z - f.depth) / sg) ** 2);
  }
  return T;
}

export function salinityAt(z, P) {
  let S;
  const base = P.mixedLayerDepth + P.thermoclineThickness;
  if (z <= P.mixedLayerDepth) S = P.surfaceSalinity;
  else if (z < base) S = P.deepSalinity + (P.surfaceSalinity - P.deepSalinity) * smooth((z - P.mixedLayerDepth) / P.thermoclineThickness);
  else S = P.deepSalinity;
  for (const f of P.features) if (f.enabled) {
    const sg = Math.max(f.thickness, 1) / 2.355;
    S += f.dS * Math.exp(-0.5 * ((z - f.depth) / sg) ** 2);
  }
  return S;
}

// ---------- Control-point profiles ----------
// Shape-preserving piecewise cubic Hermite (PCHIP) through (z, value) pairs; constant beyond the end nodes.
function pchip(xs, ys) {
  const n = xs.length;
  if (n === 1) return () => ys[0];
  const h = [], dl = [];
  for (let k = 0; k < n - 1; k++) { h.push(xs[k + 1] - xs[k]); dl.push((ys[k + 1] - ys[k]) / h[k]); }
  const d = new Array(n).fill(0);
  if (n === 2) { d[0] = d[1] = dl[0]; }
  else {
    for (let k = 1; k < n - 1; k++) {
      if (dl[k - 1] * dl[k] <= 0) d[k] = 0;
      else { const w1 = 2 * h[k] + h[k - 1], w2 = h[k] + 2 * h[k - 1]; d[k] = (w1 + w2) / (w1 / dl[k - 1] + w2 / dl[k]); }
    }
    const end = (h0, h1, d0, d1) => {
      let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
      if (Math.sign(v) !== Math.sign(d0)) v = 0;
      else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(v) > 3 * Math.abs(d0)) v = 3 * d0;
      return v;
    };
    d[0] = end(h[0], h[1], dl[0], dl[1]);
    d[n - 1] = end(h[n - 2], h[n - 3], dl[n - 2], dl[n - 3]);
  }
  return z => {
    if (z <= xs[0]) return ys[0];
    if (z >= xs[n - 1]) return ys[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= z) lo = m; else hi = m; }
    const t = (z - xs[lo]) / h[lo], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h[lo] * d[lo] + (-2 * t3 + 3 * t2) * ys[lo + 1] + (t3 - t2) * h[lo] * d[lo + 1];
  };
}
export function makeNodeProfile(nodes) {
  const ns = nodes.slice().sort((a, b) => a.z - b.z);
  const xs = ns.map(n => n.z);
  return { T: pchip(xs, ns.map(n => n.T)), S: pchip(xs, ns.map(n => n.S)) };
}
// Sample the parametric profile at sensible depths to seed the control points.
export function nodesFromParams(P, maxDepth) {
  const base = P.mixedLayerDepth + P.thermoclineThickness;
  const cand = [0, 10, 25, 50, 100, 150, 200, 300, 400, 600, 800, 1000, 1500, 2000, 3000, 4000, 5000,
    P.mixedLayerDepth, P.mixedLayerDepth + P.thermoclineThickness / 2, base];
  for (const f of P.features) if (f.enabled) cand.push(f.depth - f.thickness / 2, f.depth, f.depth + f.thickness / 2);
  const zs = cand.filter(z => z > 0 && z < maxDepth - 20).sort((a, b) => a - b);
  const out = [0];
  for (const z of zs) if (z - out[out.length - 1] >= 12) out.push(Math.round(z));
  if (maxDepth - out[out.length - 1] < 12) out.pop();
  out.push(Math.round(maxDepth));
  return out.map(z => ({ z, T: +tempAt(z, P).toFixed(2), S: +salinityAt(z, P).toFixed(2) }));
}

// ---------- Bathymetry ----------
export function buildBathymetry(B, rmax) {
  const step = 50;
  const n = Math.ceil((rmax * 1.05) / step) + 2;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = i * step;
    let v = B.depth;
    if (B.type === 'sampled' && B.profile && B.profile.length > 1) {   // depths sampled along a radial: B.profile[k] at range k * B.profileStep (m); constant beyond the ends
      const x = Math.min(B.profile.length - 1.000001, Math.max(0, r / B.profileStep)), k = Math.floor(x), t = x - k;
      v = B.profile[k] * (1 - t) + B.profile[k + 1] * t;
    } else if (B.type === 'slope' || B.type === 'shelf') {
      const t = Math.min(1, Math.max(0, (r - B.rStart) / Math.max(1, B.rEnd - B.rStart)));
      const s = B.type === 'shelf' ? t : t;
      v = B.shallowDepth + (B.depth - B.shallowDepth) * s;
    } else if (B.type === 'seamount') {
      const g = Math.exp(-0.5 * ((r - B.seamountRange) / B.seamountWidth) ** 2);
      v = B.depth - B.seamountHeight * g;
    }
    d[i] = Math.max(5, v);
  }
  let maxD = 0; for (const v of d) if (v > maxD) maxD = v;
  return {
    step, maxDepth: maxD,
    depth(r) {
      const x = Math.max(0, r) / step; const i = Math.min(n - 2, Math.floor(x)); const t = x - i;
      return d[i] * (1 - t) + d[i + 1] * t;
    },
    slope(r) { // d(depth)/dr
      const i = Math.min(n - 2, Math.max(0, Math.floor(r / step)));
      return (d[i + 1] - d[i]) / step;
    },
    raw: d,
  };
}

// ---------- Range dependence: a front or an eddy ----------
// Weight of the "far" water mass at range r (0 = main ocean, 1 = far ocean).
//  front: smooth step centred on rd.center, total width rd.width.   eddy: Gaussian bump, rd.width = full width at half maximum.
export function rangeWeight(rd, r) {
  if (!rd || !rd.enabled) return 0;
  const w = Math.max(rd.width, 1);
  if (rd.mode === 'eddy') { const sg = w / 2.3548; return Math.exp(-0.5 * ((r - rd.center) / sg) ** 2); }
  return 1 - smooth((r - (rd.center - w / 2)) / w);
}

// Temperature and salinity columns (n samples, spacing dz) for one parametric or node-based ocean description.
function columnTS(ocean, n, dz) {
  const prof = ocean.mode === 'points' && ocean.nodes && ocean.nodes.length >= 2 ? makeNodeProfile(ocean.nodes) : null;
  const T = new Float64Array(n), S = new Float64Array(n);
  for (let i = 0; i < n; i++) { const z = i * dz; T[i] = prof ? prof.T(z) : tempAt(z, ocean); S[i] = prof ? prof.S(z) : salinityAt(z, ocean); }
  return { T, S };
}

// ---------- Blending several water masses ----------
// An ocean is "parametric" unless it is in control-point mode with at least 2 points (same rule as columnTS).
export const isParametricOcean = o => !(o && o.mode === 'points' && o.nodes && o.nodes.length >= 2);
// Weights of K feature oceans, clipped so their sum is at most 1 (scaled down together). The main ocean gets 1 - sum.
export function clipWeights(ws) {
  const out = ws.map(w => (Number.isFinite(w) && w > 0 ? w : 0)); let s = 0; for (const w of out) s += w;
  if (s > 1) for (let k = 0; k < out.length; k++) out[k] /= s;
  return out;
}
const BLEND_KEYS = ['surfaceTemp', 'mixedLayerDepth', 'mlGradient', 'thermoclineThickness', 'deepTemp', 'deepGradient', 'surfaceSalinity', 'deepSalinity', 'pH'];
// PARAMETER blend of a main parametric ocean and K parametric feature oceans with weights ws (clipped): every scalar parameter is the weighted mean,
// so the result has ONE thermocline whose depth, thickness and temperatures move smoothly with the weights (blending the T/S profiles instead
// gives two half-strength thermoclines when the water masses have different thermocline depths). Layer features (ocean.features, matched by slot):
// depth and thickness are the weighted mean over the oceans where the slot is enabled, amplitudes dT/dS are the weighted sum (0 where disabled).
// w = 0 returns the main parameters exactly, a single feature at w = 1 returns that feature's parameters exactly.
export function blendOceanParams(main, fars, ws) {
  const w = clipWeights(ws), all = [main, ...fars], wt = [1 - w.reduce((a, b) => a + b, 0), ...w];
  const out = { ...DEFAULT_OCEAN, ...main, mode: 'parametric', nodes: [] };
  for (const k of BLEND_KEYS) {
    let v = 0, any = false;
    for (let j = 0; j < all.length; j++) { const x = all[j][k] ?? DEFAULT_OCEAN[k]; if (wt[j] !== 0) { v += wt[j] * x; any = true; } }
    out[k] = any ? v : (main[k] ?? DEFAULT_OCEAN[k]);
  }
  const nf = Math.max(...all.map(o => (o.features || []).length));
  out.features = [];
  for (let i = 0; i < nf; i++) {
    let we = 0, d = 0, th = 0, dT = 0, dS = 0;
    for (let j = 0; j < all.length; j++) {
      const f = (all[j].features || [])[i]; if (!f || !f.enabled || wt[j] === 0) continue;
      we += wt[j]; d += wt[j] * f.depth; th += wt[j] * f.thickness; dT += wt[j] * f.dT; dS += wt[j] * (f.dS || 0);
    }
    if (we > 0) out.features.push({ enabled: true, depth: d / we, thickness: th / we, dT, dS });
    else out.features.push({ enabled: false, depth: 0, thickness: 1, dT: 0, dS: 0 });
  }
  return out;
}
// T/S columns (n samples, spacing dz) of the water made of main + K feature oceans with weights ws: parameter blend when all oceans are parametric,
// otherwise (any ocean in control-point mode) the T/S profiles are blended. Returns { T, S, P } (P = blended parameters, or null for a profile blend).
export function blendedColumn(main, fars, ws, n, dz) {
  const w = clipWeights(ws);
  if (isParametricOcean(main) && fars.every(isParametricOcean)) { const P = blendOceanParams(main, fars, w); return { ...columnTS(P, n, dz), P }; }
  const A = columnTS(main, n, dz), T = new Float64Array(n), S = new Float64Array(n); let w0 = 1; for (const x of w) w0 -= x;
  for (let i = 0; i < n; i++) { T[i] = w0 * A.T[i]; S[i] = w0 * A.S[i]; }
  fars.forEach((o, k) => { if (w[k] === 0) return; const B = columnTS(o, n, dz); for (let i = 0; i < n; i++) { T[i] += w[k] * B.T[i]; S[i] += w[k] * B.S[i]; } });
  return { T, S, P: null };
}
// Feature weights at range r of a 'sampled' rangeDep: linear interpolation of rd.w (rows at r = k * rd.step), constant beyond the ends, clipped.
export function sampledWeights(rd, r) {
  const W = rd.w, K = rd.fars.length; if (!W || !W.length) return new Array(K).fill(0);
  const x = Math.min(W.length - 1, Math.max(0, r / rd.step)), k = Math.min(W.length - 2, Math.floor(x)), t = W.length > 1 ? x - k : 0;
  const a = W[Math.max(0, k)], b = W[Math.min(W.length - 1, k + 1)];
  return clipWeights(Array.from({ length: K }, (_, j) => (a[j] || 0) * (1 - t) + (b[j] || 0) * t));
}

// ---------- Environment ----------
// sample(r, z, out) fills out.c, cz, cr, czz, crr, crz.  alphaAt(z, r) is dB/km, rhoAt(z, r) is kg/m^3 (r optional: range-independent unless rangeDep is on).
// rangeDep: { enabled, mode: 'front'|'eddy', center (m), width (m), far: ocean description for the far water mass, blend?: 'params' }
//        or { enabled, mode: 'sampled', step (m), w: [[w_1..w_K] at r = 0, step, 2 step, ...], fars: [ocean_1..ocean_K] } (map-placed fronts/eddies, see sim/oceanfeatures.js).
//  front/eddy blend the main and far T/S PROFILES by rangeWeight() (the original behaviour) unless blend === 'params'; 'sampled' always blends
//  parameters (blendOceanParams) when every ocean is parametric, and falls back to the profile blend when any is in control-point mode.
export function buildEnvironment({ ocean = DEFAULT_OCEAN, bathy = DEFAULT_BATHY, rmax = 50000, fHz = 1000, windMS = 5, rangeDep = null }) {
  const bt = buildBathymetry(bathy, rmax);
  const dz = 1, nz = Math.ceil(bt.maxDepth + 50) + 1;
  const { T, S } = columnTS(ocean, nz, dz);
  const c = new Float64Array(nz), rho = new Float64Array(nz), alpha = new Float64Array(nz);
  for (let i = 0; i < nz; i++) {
    const z = i * dz;
    c[i] = soundSpeed(T[i], S[i], z); rho[i] = density(T[i], S[i], z);
    alpha[i] = absorptionFG(fHz / 1000, T[i], S[i], z, ocean.pH);
  }
  // gradients (smoothed over +/-4 m) for stable czz
  const cz = new Float64Array(nz), czz = new Float64Array(nz);
  const W = 4;
  for (let i = 0; i < nz; i++) {
    const a = Math.max(0, i - W), b = Math.min(nz - 1, i + W);
    cz[i] = (c[b] - c[a]) / ((b - a) * dz);
  }
  for (let i = 0; i < nz; i++) {
    const a = Math.max(0, i - 2 * W), b = Math.min(nz - 1, i + 2 * W);
    czz[i] = (cz[b] - cz[a]) / ((b - a) * dz);
  }
  const lerp = (arr, z) => {
    const x = Math.min(nz - 1.001, Math.max(0, z / dz)); const i = Math.floor(x); const t = x - i;
    return arr[i] * (1 - t) + arr[i + 1] * t;
  };
  const env = {
    fHz, windMS, ocean, bathyParams: bathy, bathy: bt, maxDepth: bt.maxDepth,
    profile: { dz, nz, T, S, c, rho, alpha },
    sample(r, z, out) {
      out.c = lerp(c, z); out.cz = lerp(cz, z); out.czz = lerp(czz, z);
      out.cr = 0; out.crr = 0; out.crz = 0;
    },
    cAt: z => lerp(c, z),
    alphaAt: z => lerp(alpha, z),   // dB/km
    rhoAt: z => lerp(rho, z),
    bottomDepth: r => bt.depth(r),
    bottomSlope: r => bt.slope(r),
    rangeDep: null, farProfile: null,
  };
  if (rangeDep && rangeDep.enabled && rangeDep.mode === 'sampled' && Array.isArray(rangeDep.fars) && rangeDep.fars.length && Array.isArray(rangeDep.w)) addRangeDependence(env, { rangeDep, ocean, rmax, fHz });
  else if (rangeDep && rangeDep.enabled && rangeDep.far && rangeDep.mode !== 'sampled') addRangeDependence(env, { rangeDep, ocean, rmax, fHz });
  return env;
}

// Replace the range-independent lookups with a 2-D (range, depth) sound-speed grid and its derivatives.
// c(r,z) is Mackenzie evaluated on temperature/salinity blended between the main and far columns by rangeWeight().
function addRangeDependence(env, { rangeDep, ocean, rmax, fHz }) {
  const sampled = rangeDep.mode === 'sampled';
  // Legacy front/eddy: far water forced parametric (original behaviour). Sampled features keep their own mode (control points allowed).
  const fars = sampled ? rangeDep.fars.map(f => ({ ...DEFAULT_OCEAN, ...f })) : [{ ...DEFAULT_OCEAN, ...rangeDep.far, mode: 'parametric' }];
  const legacy = !sampled && rangeDep.blend !== 'params';
  const weightsAt = sampled ? r => sampledWeights(rangeDep, r) : r => [rangeWeight(rangeDep, r)];
  const dz = 2, nz = Math.ceil((env.maxDepth + 50) / dz) + 2;
  const dR = Math.max(500, rmax / 240), nR = Math.ceil((rmax * 1.02) / dR) + 2;
  const N = nR * nz;
  const c = new Float32Array(N), cz = new Float32Array(N), czz = new Float32Array(N), cr = new Float32Array(N), crr = new Float32Array(N), crz = new Float32Array(N);
  const wts = new Float64Array(nR), colT = new Array(nR), colS = new Array(nR), colPH = new Float64Array(nR), memo = new Map();
  const A = legacy ? columnTS(ocean, nz, dz) : null, B = legacy ? columnTS(fars[0], nz, dz) : null;
  for (let k = 0; k < nR; k++) {
    if (legacy) {
      const w = rangeWeight(rangeDep, k * dR); wts[k] = w;
      for (let i = 0; i < nz; i++) c[k * nz + i] = soundSpeed((1 - w) * A.T[i] + w * B.T[i], (1 - w) * A.S[i] + w * B.S[i], i * dz);
      continue;
    }
    // Columns with the same weights (e.g. all of the main water) are built once.
    const ws = weightsAt(k * dR), key = ws.map(x => x.toFixed(6)).join(',');
    let col = memo.get(key);
    if (!col) {
      const b = blendedColumn(ocean, fars, ws, nz, dz), cc = new Float64Array(nz);
      for (let i = 0; i < nz; i++) cc[i] = soundSpeed(b.T[i], b.S[i], i * dz);
      col = { T: b.T, S: b.S, c: cc, pH: b.P ? b.P.pH ?? 8 : ocean.pH ?? 8 }; memo.set(key, col);
    }
    wts[k] = ws.reduce((a, x) => a + x, 0); colT[k] = col.T; colS[k] = col.S; colPH[k] = col.pH;
    c.set(col.c, k * nz);
  }
  const W1 = 2, W2 = 4;                                     // depth smoothing: +/-4 m for c_z, +/-8 m for c_zz
  for (let k = 0; k < nR; k++) {
    const o = k * nz;
    for (let i = 0; i < nz; i++) { const a = Math.max(0, i - W1), b = Math.min(nz - 1, i + W1); cz[o + i] = (c[o + b] - c[o + a]) / ((b - a) * dz); }
    for (let i = 0; i < nz; i++) { const a = Math.max(0, i - W2), b = Math.min(nz - 1, i + W2); czz[o + i] = (cz[o + b] - cz[o + a]) / ((b - a) * dz); }
  }
  for (let k = 0; k < nR; k++) {
    const ka = Math.max(0, k - 1), kb = Math.min(nR - 1, k + 1), span = (kb - ka) * dR;
    for (let i = 0; i < nz; i++) {
      const n = k * nz + i;
      cr[n] = (c[kb * nz + i] - c[ka * nz + i]) / span;
      crz[n] = (cz[kb * nz + i] - cz[ka * nz + i]) / span;
      crr[n] = k > 0 && k < nR - 1 ? (c[(k + 1) * nz + i] - 2 * c[n] + c[(k - 1) * nz + i]) / (dR * dR) : 0;
    }
  }
  // absorption and density change slowly: coarser depth grid (10 m)
  const dzA = 10, nzA = Math.ceil((env.maxDepth + 50) / dzA) + 2, pH = ocean.pH ?? 8;
  const alpha = new Float32Array(nR * nzA), rho = new Float32Array(nR * nzA);
  for (let k = 0; k < nR; k++) for (let j = 0; j < nzA; j++) {
    const z = j * dzA, i = Math.min(nz - 1, Math.round(z / dz)), w = wts[k];
    const Tl = legacy ? (1 - w) * A.T[i] + w * B.T[i] : colT[k][i], Sl = legacy ? (1 - w) * A.S[i] + w * B.S[i] : colS[k][i];
    alpha[k * nzA + j] = absorptionFG(fHz / 1000, Tl, Sl, z, legacy ? pH : colPH[k]); rho[k * nzA + j] = density(Tl, Sl, z);
  }
  const cl = (x, n) => Math.min(n - 1.0001, Math.max(0, x));
  env.sample = (r, z, out) => {
    const fx = cl(r / dR, nR), k = fx | 0, tx = fx - k, fz = cl(z / dz, nz), j = fz | 0, tz = fz - j;
    const i00 = k * nz + j, i01 = i00 + 1, i10 = i00 + nz, i11 = i10 + 1;
    const w00 = (1 - tx) * (1 - tz), w01 = (1 - tx) * tz, w10 = tx * (1 - tz), w11 = tx * tz;
    out.c = c[i00] * w00 + c[i01] * w01 + c[i10] * w10 + c[i11] * w11;
    out.cz = cz[i00] * w00 + cz[i01] * w01 + cz[i10] * w10 + cz[i11] * w11;
    out.czz = czz[i00] * w00 + czz[i01] * w01 + czz[i10] * w10 + czz[i11] * w11;
    out.cr = cr[i00] * w00 + cr[i01] * w01 + cr[i10] * w10 + cr[i11] * w11;
    out.crr = crr[i00] * w00 + crr[i01] * w01 + crr[i10] * w10 + crr[i11] * w11;
    out.crz = crz[i00] * w00 + crz[i01] * w01 + crz[i10] * w10 + crz[i11] * w11;
  };
  const bil = (arr, nzx, dzx, r, z) => {
    const fx = cl(r / dR, nR), k = fx | 0, tx = fx - k, fz = cl(z / dzx, nzx), j = fz | 0, tz = fz - j, i00 = k * nzx + j;
    return (arr[i00] * (1 - tz) + arr[i00 + 1] * tz) * (1 - tx) + (arr[i00 + nzx] * (1 - tz) + arr[i00 + nzx + 1] * tz) * tx;
  };
  env.alphaAt = (z, r = 0) => bil(alpha, nzA, dzA, r, z);
  env.rhoAt = (z, r = 0) => bil(rho, nzA, dzA, r, z);
  // The profile shown "at the sonar" must be the blended column at r = 0 (matters when the front/eddy reaches the sonar).
  const P = env.profile, n1 = P.nz;
  if (legacy) {
    const FB = columnTS(fars[0], n1, 1), w0 = wts[0];
    if (w0 > 1e-3) for (let i = 0; i < n1; i++) {
      P.T[i] = (1 - w0) * P.T[i] + w0 * FB.T[i]; P.S[i] = (1 - w0) * P.S[i] + w0 * FB.S[i];
      P.c[i] = soundSpeed(P.T[i], P.S[i], i); P.rho[i] = density(P.T[i], P.S[i], i); P.alpha[i] = absorptionFG(fHz / 1000, P.T[i], P.S[i], i, pH);
    }
    const fc = new Float64Array(n1); for (let i = 0; i < n1; i++) fc[i] = soundSpeed(FB.T[i], FB.S[i], i);
    env.farProfile = { dz: 1, nz: n1, T: FB.T, S: FB.S, c: fc };
    env.rangeDep = { mode: rangeDep.mode, center: rangeDep.center, width: rangeDep.width };
    return;
  }
  const w0 = weightsAt(0);
  if (w0.some(x => x > 1e-3)) {
    const b = blendedColumn(ocean, fars, w0, n1, 1), ph0 = b.P ? b.P.pH ?? 8 : pH;
    for (let i = 0; i < n1; i++) {
      P.T[i] = b.T[i]; P.S[i] = b.S[i];
      P.c[i] = soundSpeed(P.T[i], P.S[i], i); P.rho[i] = density(P.T[i], P.S[i], i); P.alpha[i] = absorptionFG(fHz / 1000, P.T[i], P.S[i], i, ph0);
    }
  }
  // "Far" profile for display: the water where the features are strongest along this range (legacy: the far ocean itself).
  let kMax = 0; for (let k = 1; k < nR; k++) if (wts[k] > wts[kMax] + 1e-9) kMax = k;
  const wm = weightsAt(kMax * dR), FB = blendedColumn(ocean, fars, sampled ? wm : [1], n1, 1);
  const fc = new Float64Array(n1); for (let i = 0; i < n1; i++) fc[i] = soundSpeed(FB.T[i], FB.S[i], i);
  env.farProfile = { dz: 1, nz: n1, T: FB.T, S: FB.S, c: fc, range: kMax * dR, weight: wts[kMax] };
  if (sampled) {
    // Display summary in the legacy shape: centre = range of strongest feature water, width = span where the total weight is at least half of its peak.
    let a = kMax, b = kMax; while (a > 0 && wts[a - 1] >= wts[kMax] / 2) a--; while (b < nR - 1 && wts[b + 1] >= wts[kMax] / 2) b++;
    env.rangeDep = { mode: 'sampled', center: kMax * dR, width: Math.max(dR, (b - a) * dR), peak: wts[kMax], step: rangeDep.step, weightAt: r => sampledWeights(rangeDep, r) };
  } else env.rangeDep = { mode: rangeDep.mode, center: rangeDep.center, width: rangeDep.width, blend: 'params' };
}

// Convenient derived-profile diagnostics for display
export function profileDiagnostics(env) {
  const { c, dz, nz } = env.profile;
  const zmax = Math.min(nz - 1, Math.floor(env.maxDepth));
  let minI = 0, maxSurfI = 0;
  for (let i = 0; i <= zmax; i++) if (c[i] < c[minI]) minI = i;
  // surface-duct: depth of first local max of c below the surface
  let ductDepth = 0;
  for (let i = 1; i < zmax; i++) { if (c[i] >= c[i - 1] && c[i] > c[i + 1]) { ductDepth = i * dz; break; } }
  // Sonic layer depth (SLD): depth of the first sound-speed maximum, else 0
  return { axisDepth: minI * dz, axisSpeed: c[minI], surfaceSpeed: c[0], sonicLayerDepth: ductDepth };
}

/**
 * v88: the numbers an operator reads off a sound-speed profile. z[] (m, shallow first) and c[] (m/s; NaN = no data) down to `bottom` (m; levels
 * below it are ignored). Returns { sld, layerMax, blg, blgTo, axis, axisSpeed, critical, excess, deficit, seabedSpeed, n }:
 * - sld: sonic layer depth, the first sound-speed maximum below the surface (0 = no surface layer; profileDiagnostics' rule).
 * - layerMax: the highest sound speed from the surface to the SLD (the surface value when there is no layer).
 * - blg: below-layer gradient, m/s per 100 m, the mean gradient over the 100 m below the SLD (less when the seabed is closer: blgTo is the depth
 *   it was taken to). Negative = speed falling below the layer (the usual case: a shadow zone forms under the layer). NaN without a layer.
 * - axis / axisSpeed: the sound-speed minimum below the layer (NaN when the minimum is at the seabed: no channel in this water).
 * - critical: critical depth, the depth below the minimum at which the sound speed climbs back to layerMax (linear between levels), or NaN when
 *   it never does above the seabed. excess = bottom - critical (depth excess: room for convergence zones / a full deep channel); deficit = layerMax
 *   minus the speed at the seabed when there is no critical depth (how far short the deep water falls).
 * - seabedSpeed: the sound speed at the deepest level with data (at or above the seabed).
 */
export function sspMetrics(z, c, bottom = Infinity) {
  const P = [];
  for (let i = 0; i < z.length; i++) if (Number.isFinite(z[i]) && Number.isFinite(c[i]) && z[i] <= bottom + 1e-6) P.push([z[i], c[i]]);
  const out = { sld: NaN, layerMax: NaN, blg: NaN, blgTo: NaN, axis: NaN, axisSpeed: NaN, critical: NaN, excess: NaN, deficit: NaN, seabedSpeed: NaN, n: P.length };
  if (P.length < 2) { if (P.length) { out.seabedSpeed = P[0][1]; out.layerMax = P[0][1]; } return out; }
  const at = d => { if (d <= P[0][0]) return P[0][1]; for (let i = 1; i < P.length; i++) if (d <= P[i][0]) { const f = (d - P[i - 1][0]) / ((P[i][0] - P[i - 1][0]) || 1); return P[i - 1][1] + f * (P[i][1] - P[i - 1][1]); } return P[P.length - 1][1]; };
  let si = -1; for (let i = 1; i < P.length - 1; i++) if (P[i][1] >= P[i - 1][1] && P[i][1] > P[i + 1][1]) { si = i; break; }
  out.sld = si > 0 ? P[si][0] : 0;
  out.layerMax = si > 0 ? Math.max(...P.slice(0, si + 1).map(p => p[1])) : P[0][1];
  const zb = P[P.length - 1][0]; out.seabedSpeed = P[P.length - 1][1];
  if (si > 0 && zb > out.sld) { const to = Math.min(out.sld + 100, zb); out.blgTo = to; out.blg = (at(to) - at(out.sld)) / (to - out.sld) * 100; }
  let mi = Math.max(0, si); for (let i = mi; i < P.length; i++) if (P[i][1] < P[mi][1]) mi = i;
  if (mi > 0 && mi < P.length - 1) { out.axis = P[mi][0]; out.axisSpeed = P[mi][1]; }
  for (let i = mi + 1; i < P.length; i++) if (P[i][1] >= out.layerMax) { const [z0, c0] = P[i - 1], [z1, c1] = P[i]; out.critical = c1 === c0 ? z1 : z0 + (out.layerMax - c0) / (c1 - c0) * (z1 - z0); break; }
  const zBed = Number.isFinite(bottom) ? bottom : zb;
  if (Number.isFinite(out.critical)) out.excess = zBed - out.critical; else out.deficit = out.layerMax - out.seabedSpeed;
  return out;
}
