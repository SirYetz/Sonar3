// Fleet force planner: sensor detection curves and the glimpse (fluctuation) model. Pure, DOM-free; runs in Node, a Worker and the page.
//
// CURVE CONTRACT. A curve answers "how good is this sensor against a target at this depth, at range r" as a SIGNAL EXCESS table:
//   curve = { key, mode, dr, se: Float32Array (dB, signal excess at the reference target level, 0 dB = 50 % single-look PD; -99 = invalid,
//             e.g. target below the seabed), sufMax (suffix maximum of se, for range cut-offs), zTab (SE -> normal deviate), refLevel, rmax }.
// Signal excess is linear in the target level (radiated level for passive, target strength for active, also with reverberation because echo and
// reverberation both scale with TS), so ONE table per (sensor, target depth bucket, environment variant) serves every threat level:
//   SE(r, L) = se(r) + (L - refLevel) + (variant dB) - (self-noise dB) - (baffle dB).
// The single-look PD is P = Pd(SE); zTab gives m = PhiInv(P), the "detection deviate" the glimpse model uses.
//
// PROVIDERS. { name, get(sonar, zt, variant) -> curve (sync), prepare(requests) -> Promise (chain provider only), cache: Map }.
//   plnAnalyticProvider: closed-form sonar equation with spherical spreading to r0 then cylindrical, Thorp absorption, Wenz band noise and the
//     project's own detector curve (makePdCurve) for DT50 and the PD spread. Cheap; for tests, fast optimisation, and as the default in the browser.
//   plnChainProvider: the existing transmission-loss chain (computeRadial draft quality -> sliceAtDepth -> snrPassive / activeSE), exactly the
//     numbers sampleContact gives (verified in tests/planner.test.mjs). ONE radial per (sonar, environment variant) at the mission centre and
//     bearing 0: range-dependent terrain and fronts are ignored by the planner (documented limitation). Must be prepared (async) before use.
//
// GLIMPSE MODEL (cumulative detection over time; see plnGlimpse*). Successive looks at one target are NOT independent: the fluctuation of
// propagation and target level that the PD curve integrates out persists for minutes. The model ("lambda-sigma"):
//   detect at time t  <=>  m(t) + c + u(t) > 0,     c ~ N(0, f)        drawn once per (threat hypothesis, sensor) pair  (slow / sigma part)
//                                                   u(t) ~ OU process, variance 1 - f, correlation exp(-|dt| / Tcorr)  (fast / lambda part)
// so the marginal single-look PD at every instant equals the curve (c + u ~ N(0,1)), while repeated looks within Tcorr are strongly correlated.
// The OU process is sampled exactly at arbitrary gaps (rho = exp(-gap / Tcorr)), so refining the time step only adds the few extra
// up-crossings of a continuous process, not new independent chances: halving dt changes cumulative PD by a few points at most (test), whereas
// the naive independent-glimpse model 1 - prod(1 - p_i) inflates it toward 1. Common-mode environment error (all sensors fade together) is
// modelled separately by the per-hypothesis level offset (problem.uncertain.levelSigma) and the environment variants.
import { makePdCurve, Qinv, Phi } from '../physics/detection.js';
import { bandNoise } from '../physics/noise.js';
import { absorptionThorp } from '../physics/seawater.js';
import { computeRadial } from './radials.js';
import { sliceAtDepth } from './planfield.js';
import { terrainProfile } from './radial.js';
import { snrPassive, activeSE, noiseLevels } from '../physics/detection.js';

export const PLN_SE_LO = -60, PLN_SE_HI = 60, PLN_SE_STEP = 0.25;
export const PLN_Z_CUT = -3.5;
export const PLN_DEPTH_BUCKET = 25;
export const PLN_CURVE_DR = 100;
// Reference target levels the tables are built at (dB): the planner shifts them linearly to each hypothesis' level.
export const PLN_REF_RADIATED = 120, PLN_REF_TS = 15;
export const plnDepthBucket = z => Math.max(PLN_DEPTH_BUCKET / 2, Math.round(z / PLN_DEPTH_BUCKET) * PLN_DEPTH_BUCKET);
// Signal-excess -> detection deviate table for a monotone PD function of SE (dB re 50 %).
export function plnZTable(pdOfSe) {
  const n = Math.round((PLN_SE_HI - PLN_SE_LO) / PLN_SE_STEP) + 1, t = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = Math.min(1 - 1e-9, Math.max(1e-9, pdOfSe(PLN_SE_LO + i * PLN_SE_STEP))); t[i] = -Qinv(p); }
  return t;
}
// Detection deviate m for signal excess se (dB) from a zTab (linear interpolation, clamped).
export function plnZOf(zTab, se) {
  const x = (se - PLN_SE_LO) / PLN_SE_STEP;
  if (x <= 0) return zTab[0]; const n = zTab.length - 1; if (x >= n) return zTab[n];
  const i = x | 0, w = x - i; return zTab[i] * (1 - w) + zTab[i + 1] * w;
}
export const plnPdOfZ = m => Phi(m);
// Suffix maximum of se: sufMax[j] = max(se[j..]) (used to find the range beyond which a sensor can never reach the cut-off).
export function plnSuffixMax(se) { const s = new Float32Array(se.length); let m = -1e9; for (let j = se.length - 1; j >= 0; j--) { m = Math.max(m, se[j]); s[j] = m; } return s; }
// Smallest range (m) beyond which SE + dL stays below the deviate cut-off: binary search on the non-increasing suffix maximum.
export function plnCutRange(curve, dL) {
  const need = curve.seCut - dL, s = curve.sufMax; if (!(s[0] >= need)) return 0;
  let lo = 0, hi = s.length - 1; if (s[hi] >= need) return curve.dr * s.length;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid] >= need) lo = mid; else hi = mid; }
  return (lo + 1) * curve.dr;
}
// Signal excess at range r (m) from a curve (linear interpolation between bin centres (j + 0.5) dr; beyond the table -99).
export function plnSeAt(curve, r) {
  const x = r / curve.dr - 0.5, n = curve.se.length; if (x >= n - 1) return x > n - 0.5 ? -99 : curve.se[n - 1];
  if (x <= 0) return curve.se[0]; const j = x | 0, w = x - j; return curve.se[j] * (1 - w) + curve.se[j + 1] * w;
}
// Finish a curve: suffix max and the SE below which the deviate is under PLN_Z_CUT.
export function plnFinishCurve(c) {
  c.sufMax = plnSuffixMax(c.se); let seCut = PLN_SE_HI;
  for (let i = 0; i < c.zTab.length; i++) if (c.zTab[i] >= PLN_Z_CUT) { seCut = PLN_SE_LO + i * PLN_SE_STEP - PLN_SE_STEP; break; }
  c.seCut = seCut; c.r50 = 0; for (let j = 0; j < c.se.length; j++) if (c.se[j] >= 0) c.r50 = (j + 1) * c.dr;
  return c;
}
// Canonical key of a sonar for curve caching (mode matters: the same transducer gives different tables passive and active).
export const plnSonarKey = s => JSON.stringify([s.mode || 'passive', s.f, s.B, s.DI, s.SL || 0, s.depth, s.beamV ?? 30, s.perfect ? s.range : 0]);
const plnPdCache = new Map();
// Detector curve (theory mode, as the app's default detection settings) for a sonar; cached by its parameters.
export function plnDetector(sonar, det = {}) {
  const k = JSON.stringify([sonar.B, det.pfaExp ?? 4, det.T ?? 10, det.sigma ?? 6, det.mode || 'theory', det.manualDT ?? 10]);
  let c = plnPdCache.get(k); if (!c) { c = makePdCurve({ mode: det.mode || 'theory', pfa: Math.pow(10, -(det.pfaExp ?? 4)), bandwidth: sonar.B, integrationTime: det.T ?? 10, manualDT: det.manualDT ?? 10, sigmaDB: det.sigma ?? 6, detSpreadDB: 2 }); plnPdCache.set(k, c); }
  return c;
}

/**
 * Analytic provider. o: { r0 (m, spherical-to-cylindrical transition for PASSIVE paths, default 2000; active paths are spherical both ways), rmax (m, default
 * 60000), shipping, windMS, det (detection settings as the app's state.det), activeDTextra (dB added to the active threshold, default 15 [placeholder]: the
 * energy-detector DT with BT = B x 10 s is far too optimistic for pulsed active processing; this lumps pulse-length integration, boundary and processing losses) }.
 * sonar.perfect = true with sonar.range (m) gives an ideal sensor: SE +40 dB inside range, -99 beyond (tests).
 */
export function plnAnalyticProvider(o = {}) {
  const r0 = o.r0 ?? 2000, rmax = o.rmax ?? 60000, dr = o.dr ?? PLN_CURVE_DR, cache = new Map();
  const tl = (r, fHz, R0) => { const a = absorptionThorp(fHz / 1000) * r / 1000; return (r <= R0 ? 20 * Math.log10(Math.max(1, r)) : 20 * Math.log10(R0) + 10 * Math.log10(r / R0)) + a; };
  function get(sonar, zt, variant) {
    const vk = variant && variant.rangeScale ? variant.rangeScale : 1, key = plnSonarKey(sonar) + '|' + plnDepthBucket(zt) + '|' + vk;
    let c = cache.get(key); if (c) return c;
    const n = Math.ceil(rmax / dr), se = new Float32Array(n), mode = sonar.mode === 'active' ? 'active' : 'passive';
    if (sonar.perfect) {
      for (let j = 0; j < n; j++) se[j] = (j + 0.5) * dr <= sonar.range ? 40 : -99;
      c = { key, mode, dr, se, zTab: plnZTable(s => s >= 0 ? 1 - 1e-9 : 1e-9), refLevel: mode === 'active' ? PLN_REF_TS : PLN_REF_RADIATED, rmax };
      cache.set(key, plnFinishCurve(c)); return c;
    }
    const pd = plnDetector(sonar, o.det), NL = bandNoise(sonar.f, sonar.B, o.shipping ?? 0.5, o.windMS ?? 5, 0), NLeff = NL - (sonar.DI || 0);
    for (let j = 0; j < n; j++) {
      const r = (j + 0.5) * dr / vk, T = tl(r, sonar.f, mode === 'active' ? Infinity : r0);
      se[j] = mode === 'active' ? (sonar.SL || 0) - 2 * T + PLN_REF_TS - NLeff - pd.DT50 - (o.activeDTextra ?? 15) : PLN_REF_RADIATED - T - NLeff - pd.DT50;
    }
    c = { key, mode, dr, se, zTab: plnZTable(s => pd(pd.DT50 + s)), dt50: pd.DT50, refLevel: mode === 'active' ? PLN_REF_TS : PLN_REF_RADIATED, rmax };
    cache.set(key, plnFinishCurve(c)); return c;
  }
  return { name: 'analytic', get, prepare: async () => {}, cache, ready: () => true };
}

/**
 * Chain provider: curves from the full transmission-loss engine. env: { area, ocean, bathyBase, rangeDep, reverb, windMS, shipping, noiseOffset,
 * det (state.det), rmax (m, default 40000), centre {x, y} (where the representative radial starts), run (async job runner), cache (RadialCache) }.
 * A variant may carry `ocean` (a full ocean object) to use a different sound-speed environment; its `dB` offset is applied by the evaluator.
 * prepare(requests: [{ sonar, zt, variant }]) computes the radials (draft quality) and tables; get() then answers synchronously.
 */
export function plnChainProvider(env) {
  const cache = new Map(), rmax = env.rmax ?? 40000, centre = env.centre || { x: 0, y: 0 };
  const keyOf = (sonar, zt, variant) => plnSonarKey(sonar) + '|' + plnDepthBucket(zt) + '|' + (variant && variant.ocean ? JSON.stringify(variant.ocean) : '-');
  const dcfgOf = sonar => ({ fHz: sonar.f, bandwidth: sonar.B, DI: sonar.DI || 0, sourceLevel: sonar.SL || 0, shipping: env.shipping ?? 0.5, windMS: env.windMS ?? 5, noiseOffset: env.noiseOffset || 0, targetTS: PLN_REF_TS, targetNoiseSL: PLN_REF_RADIATED, reverbDT: env.reverb ? env.reverb.DTrev ?? 6 : 6 });
  async function prepare(requests) {
    for (const q of requests) {
      const key = keyOf(q.sonar, q.zt, q.variant); if (cache.has(key)) continue;
      const sn = q.sonar, cfg = { area: env.area, platform: { x: centre.x, y: centre.y }, ocean: q.variant && q.variant.ocean ? q.variant.ocean : env.ocean, bathyBase: env.bathyBase, rangeDep: env.rangeDep || null, reverb: env.reverb || null,
        sonar: { depth: sn.depth, f: sn.f, beamV: sn.beamV ?? 30, tilt: sn.tilt || 0 }, windMS: env.windMS ?? 5, rmax, nRadials: 1, shadowFloor: 30 };
      const r = await computeRadial(cfg, 0, 'draft', { run: env.run, cache: env.cache });
      const zt = plnDepthBucket(q.zt), bottom = terrainProfile(env.area, centre.x, centre.y, r.bearing, rmax), s = sliceAtDepth(r.field, zt, bottom);
      const dcfg = dcfgOf(sn), pd = plnDetector(sn, env.det), nl = noiseLevels(dcfg), mode = sn.mode === 'active' ? 'active' : 'passive', se = new Float32Array(s.nr);
      for (let j = 0; j < s.nr; j++) {
        if (!s.ok[j]) { se[j] = -99; continue; }
        se[j] = mode === 'active' ? activeSE(dcfg, nl, pd, s.TLb[j], s.RL0 ? s.RL0[j] + dcfg.sourceLevel : undefined).se : snrPassive(dcfg, nl, s.TL[j]) - pd.DT50;
      }
      cache.set(key, plnFinishCurve({ key, mode, dr: s.dr, se, zTab: plnZTable(x => pd(pd.DT50 + x)), dt50: pd.DT50, refLevel: mode === 'active' ? PLN_REF_TS : PLN_REF_RADIATED, rmax }));
    }
  }
  function get(sonar, zt, variant) { const c = cache.get(keyOf(sonar, zt, variant)); if (!c) throw new Error('plnChainProvider: curve not prepared for ' + keyOf(sonar, zt, variant)); return c; }
  return { name: 'chain', get, prepare, cache, ready: (sonar, zt, variant) => cache.has(keyOf(sonar, zt, variant)) };
}

// ---- glimpse model state for one (hypothesis, sensor) pair ----
// st = { init: false, c, u, t }. f = fraction of the unit variance that is slow (fixed for the pair). Returns true when the look at time t detects.
export function plnGlimpse(st, rng, m, t, tCorr, f) {
  if (!st.init) { st.init = true; st.c = Math.sqrt(f) * rng.normal(); st.u = Math.sqrt(1 - f) * rng.normal(); }
  else { const rho = Math.exp(-Math.max(0, t - st.t) / Math.max(1, tCorr)); st.u = rho * st.u + Math.sqrt((1 - rho * rho) * (1 - f)) * rng.normal(); }
  st.t = t; return m + st.c + st.u > 0;
}
