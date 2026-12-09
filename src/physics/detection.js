import { sampleTL } from './tl.js';
import { bandNoise } from './noise.js';
// ---------- statistics helpers ----------
export function erfc(x) { // Numerical Recipes erfcc, |err| < 1.2e-7
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export const Qfunc = x => 0.5 * erfc(x / Math.SQRT2);       // upper-tail normal prob
export const Phi = x => 1 - Qfunc(x);
export function Qinv(p) { // inverse of Q (Acklam rational approximation for the normal quantile)
  p = Math.min(1 - 1e-12, Math.max(1e-12, p));
  const q = 1 - p; // Phi^-1(q)
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const pl = 0.02425;
  if (q < pl) { const s = Math.sqrt(-2 * Math.log(q)); return (((((c[0] * s + c[1]) * s + c[2]) * s + c[3]) * s + c[4]) * s + c[5]) / ((((d[0] * s + d[1]) * s + d[2]) * s + d[3]) * s + 1); }
  if (q > 1 - pl) { const s = Math.sqrt(-2 * Math.log(1 - q)); return -(((((c[0] * s + c[1]) * s + c[2]) * s + c[3]) * s + c[4]) * s + c[5]) / ((((d[0] * s + d[1]) * s + d[2]) * s + d[3]) * s + 1); }
  const s = q - 0.5, r = s * s;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * s / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// Regularised upper incomplete gamma Q(a, x) (series / continued fraction) and chi-square quantile, for the exact energy detector.
function lgamma(x) { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (let j = 0; j < 6; j++) s += c[j] / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
export function gammaQ(a, x) {
  if (x <= 0) return 1;
  const gln = lgamma(a);
  if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 5000; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-15) break; } return Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln)); }
  let b = x + 1 - a, c = 1 / 1e-300, d = 1 / b, h = d;
  for (let i = 1; i < 5000; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break; }
  return Math.exp(-x + a * Math.log(x) - gln) * h;
}
export function chi2UpperQuantile(N, pfa) { let lo = 0, hi = N + 40 * Math.sqrt(2 * N) + 100; for (let i = 0; i < 200; i++) { const m = 0.5 * (lo + hi); if (gammaQ(N / 2, m / 2) > pfa) lo = m; else hi = m; } return 0.5 * (lo + hi); }

// ---------- detector model ----------
// Energy (radiometer) detector, Gaussian signal in Gaussian noise, N = 2BT real samples, SNR_in = in-band signal/noise power ratio at the beamformer output.
//   EXACT (BT up to 5e4):  Pd = Q_gamma(BT, lambda / (2 (1 + SNR_in))),  lambda = chi-square(2BT) upper quantile at Pfa.
//   Gaussian deflection approximation (larger BT, agrees to < 0.1 dB there):  Pd = Q( Qinv(Pfa) - sqrt(B*T) * SNR_in ).
// The approximation used before 2026-10-17 understated the SNR needed (about 0.5 dB at BT=100, 1.6 dB at BT=10, 5 dB at BT=1 for Pd=50%, Pfa=1e-4).
// Known-waveform matched filtering / coherent integration is NOT this model: use manual DT or a larger effective BT for that.
// Signal-level uncertainty (propagation + target fluctuation) of std-dev sigmaDB is integrated out.
export function makePdCurve({ mode = 'theory', pfa = 1e-4, bandwidth = 100, integrationTime = 10, manualDT = 10, sigmaDB = 6, detSpreadDB = 2 }) {
  const BT = Math.max(1, bandwidth * integrationTime);
  const lo = -80, hi = 80, step = 0.25, n = Math.round((hi - lo) / step) + 1;
  const table = new Float32Array(n);
  const lam = mode === 'theory' && BT <= 5e4 ? chi2UpperQuantile(2 * BT, pfa) : 0;
  const base = mode === 'theory'
    ? (lam > 0 ? snr => gammaQ(BT, lam / (2 * (1 + Math.pow(10, snr / 10))))
               : snr => Qfunc(Qinv(pfa) - Math.sqrt(BT) * Math.pow(10, snr / 10)))
    : snr => Phi((snr - manualDT) / detSpreadDB);
  const NX = 41, xs = [], ws = []; let ws_sum = 0;
  for (let i = 0; i < NX; i++) { const x = -4 + 8 * i / (NX - 1); const w = Math.exp(-0.5 * x * x); xs.push(x); ws.push(w); ws_sum += w; }
  for (let i = 0; i < n; i++) {
    const snr = lo + i * step;
    let acc = 0;
    if (sigmaDB < 0.01) acc = base(snr);
    else { for (let k = 0; k < NX; k++) acc += ws[k] * base(snr + sigmaDB * xs[k]); acc /= ws_sum; }
    table[i] = acc;
  }
  const pd = snr => {
    const x = (snr - lo) / step;
    if (x <= 0) return table[0]; if (x >= n - 1) return table[n - 1];
    const i = Math.floor(x), t = x - i; return table[i] * (1 - t) + table[i + 1] * t;
  };
  // SNR for given Pd (inverse by bisection on the monotone table)
  pd.snrFor = p => { let a = lo, b = hi; for (let i = 0; i < 50; i++) { const m = 0.5 * (a + b); if (pd(m) < p) a = m; else b = m; } return 0.5 * (a + b); };
  pd.DT50 = pd.snrFor(0.5);
  pd.BT = BT;
  return pd;
}

// ---------- sonar equation ----------
// cfg: { fHz, bandwidth, DI, shipping, windMS, noiseOffset, sourceLevel (active SL), targetTS,
//        targetNoiseSL (passive: radiated level in band at 1 m), pdModel }
export function noiseLevels(cfg) {
  const NL = bandNoise(cfg.fHz, cfg.bandwidth, cfg.shipping, cfg.windMS, cfg.noiseOffset);
  return { NL, NLeff: NL - cfg.DI };
}

// SNR (dB, in-band at beamformer output) for passive 1-way and active 2-way at a given TL
// v73: cfg.procGainDB (passive narrowband / long-integration gain over the energy detector) and cfg.activeLossDB (added to the active threshold:
// pulse, boundary and processing losses) are optional, 0 when absent; the Section view opened from an engagement sets the engagement's own values.
export const snrPassive = (cfg, nl, TL) => cfg.targetNoiseSL + (cfg.procGainDB || 0) - TL - nl.NLeff;
export const snrActive = (cfg, nl, TL) => cfg.sourceLevel - 2 * TL + cfg.targetTS - nl.NLeff;

// Active signal excess with reverberation. Noise-limited margin and reverb-limited margin are combined as
// interference powers normalised to their thresholds: SE = -10log10(10^(-SEn/10) + 10^(-SEr/10)).
// PD then follows the same detector curve as SE=0 -> 50%.
export function activeSE(cfg, nl, pdCurve, TL, RLj) {
  const echo = cfg.sourceLevel - 2 * TL + cfg.targetTS;
  const seN = echo - nl.NLeff - pdCurve.DT50 - (cfg.activeLossDB || 0);
  const seR = RLj === undefined || RLj < -150 ? Infinity : echo - RLj - cfg.reverbDT;
  const se = seR === Infinity ? seN : -10 * Math.log10(Math.pow(10, -seN / 10) + Math.pow(10, -seR / 10));
  return { echo, seN, seR, se };
}

// Pd fields on the TL grid
export function computePdFields(field, cfg, pdCurve, nl, rev) {
  const n = field.nr * field.nz;
  const pd1 = new Float32Array(n), pd2 = new Float32Array(n), se1 = new Float32Array(n), se2 = new Float32Array(n);
  const DT = pdCurve.DT50;
  for (let i = 0; i < n; i++) {
    const TL = field.TL[i], TLb = field.TLb[i];
    const j = i % field.nr;
    const s1 = snrPassive(cfg, nl, TL), a = activeSE(cfg, nl, pdCurve, TLb, rev ? rev.RL[j] : undefined);
    pd1[i] = pdCurve(s1); pd2[i] = pdCurve(DT + a.se);
    se1[i] = s1 - DT; se2[i] = a.se;
  }
  return { pd1, pd2, se1, se2 };
}

// Along-range analysis at the target depth
export function analyseRow(field, cfg, pdCurve, nl, zt, threshold = 0.5, rev) {
  const out = { r: [], TL: [], pd1: [], pd2: [], snr1: [], snr2: [], echo: [], rl: [], rls: [], rlb: [], rlv: [], noise: nl.NLeff, seN: [], seR: [] };
  const nr = field.nr;
  for (let j = 0; j < nr; j++) {
    const r = (j + 0.5) * field.dr;
    const TL = sampleTL(field, r, zt), TLb = sampleTL(field, r, zt, 'TLb');
    const s1 = snrPassive(cfg, nl, TL), a = activeSE(cfg, nl, pdCurve, TLb, rev ? rev.RL[j] : undefined);
    out.r.push(r); out.TL.push(TL); out.snr1.push(s1); out.snr2.push(a.se + pdCurve.DT50);
    out.pd1.push(pdCurve(s1)); out.pd2.push(pdCurve(pdCurve.DT50 + a.se));
    out.echo.push(a.echo); out.seN.push(a.seN); out.seR.push(a.seR);
    if (rev) { out.rl.push(rev.RL[j]); out.rls.push(rev.RLs[j]); out.rlb.push(rev.RLb[j]); out.rlv.push(rev.RLv[j]); }
  }
  out.intervals1 = intervals(out.r, out.pd1, threshold);
  out.intervals2 = intervals(out.r, out.pd2, threshold);
  out.maxRange1 = out.intervals1.length ? out.intervals1[out.intervals1.length - 1][1] : 0;
  out.maxRange2 = out.intervals2.length ? out.intervals2[out.intervals2.length - 1][1] : 0;
  // first range where reverberation, not noise, limits the echo
  out.reverbLimitedFrom = null;
  if (rev) for (let j = 0; j < out.r.length; j++) if (out.seR[j] < out.seN[j]) { out.reverbLimitedFrom = out.r[j]; break; }
  out.firstRange1 = firstDrop(out.r, out.pd1, threshold);
  out.firstRange2 = firstDrop(out.r, out.pd2, threshold);
  return out;
}

export function intervals(r, pd, th) {
  const res = []; let start = null;
  for (let i = 0; i < r.length; i++) {
    if (pd[i] >= th && start === null) start = i === 0 ? 0 : r[i - 1] + (r[i] - r[i - 1]) * (th - pd[i - 1]) / (pd[i] - pd[i - 1] || 1);
    if ((pd[i] < th || i === r.length - 1) && start !== null) {
      let end = r[i];
      if (pd[i] < th) end = r[i - 1] + (r[i] - r[i - 1]) * (pd[i - 1] - th) / (pd[i - 1] - pd[i] || 1);
      res.push([Math.max(0, start), end]); start = null;
    }
  }
  return res.filter(([a, b]) => b - a > 0);
}
// Range at which PD first falls below threshold (the classic "detection range")
export function firstDrop(r, pd, th) {
  if (pd[0] < th) return 0;
  for (let i = 1; i < r.length; i++) if (pd[i] < th) return r[i - 1] + (r[i] - r[i - 1]) * (pd[i - 1] - th) / (pd[i - 1] - pd[i] || 1);
  return r[r.length - 1];
}

// Figure of merit (max allowable TL for 50% PD)
export const fomPassive = (cfg, nl, pdCurve) => cfg.targetNoiseSL + (cfg.procGainDB || 0) - nl.NLeff - pdCurve.DT50;
export const fomActive = (cfg, nl, pdCurve) => (cfg.sourceLevel + cfg.targetTS - nl.NLeff - pdCurve.DT50 - (cfg.activeLossDB || 0)) / 2; // per-way TL

// Per-depth detection ranges from PD maps. For every depth row: end of the first run with PD >= thr ("first"),
// and the furthest cell with PD >= thr ("furthest", includes convergence zones). NaN when never detected.
export function rangeByDepth(field, pd1, pd2, env, thr) {
  const { nr, nz, dr, dz } = field;
  const out = { z: [], first1: [], far1: [], first2: [], far2: [] };
  const scan = (pd, i) => {
    let first = NaN, far = NaN, inRun = false, done = false;
    // End of a run = threshold crossing interpolated between cell centres, exactly as intervals() does for analyseRow (a dry cell counts as PD 0);
    // the last cell's centre when the run reaches the end of the grid. (Was the far cell edge: review 2026-11-19; equal for a sharp 1 -> 0 step.)
    const pAt = j => ((i + 0.5) * dz <= env.bottomDepth((j + 0.5) * dr) ? pd[i * nr + j] : 0);
    for (let j = 0; j < nr; j++) {
      const p = pAt(j), hit = p >= thr;
      if (!hit) { if (inRun) { inRun = false; done = true; } continue; }
      let end = (j + 0.5) * dr;
      if (j < nr - 1) { const q = pAt(j + 1); if (q < thr) end += dr * (p - thr) / (p - q || 1); }
      far = end; if (!done) { inRun = true; first = end; }
    }
    return [first, far];
  };
  for (let i = 0; i < nz; i++) {
    const [f1, m1] = scan(pd1, i), [f2, m2] = scan(pd2, i);
    out.z.push((i + 0.5) * dz); out.first1.push(f1); out.far1.push(m1); out.first2.push(f2); out.far2.push(m2);
  }
  return out;
}

