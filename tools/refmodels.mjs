// Reference solutions for the propagation validation set (v63). Dev/test only: never bundled (not under src/).
// Everything here is computed independently of the app's propagation code: closed forms, a Pekeris normal-mode solver (root search),
// Snell-law ray integrals for the Munk profile, a WKB surface-duct cutoff, and published absorption formulas.
// The only app code used here is the environment *interface* (buildEnvironment's object shape), so the app's ray tracer can be run in
// idealised water (isovelocity, Munk, linear gradients) that the app's T/S -> Mackenzie path cannot express.
import { buildEnvironment, DEFAULT_BATHY } from '../src/physics/environment.js';
import { BOTTOM_TYPES } from '../src/physics/boundary.js';

// ---------- idealised environments with the app's interface ----------
// cfun(z) -> { c, cz, czz } (analytic). bottom: { cRatio, rho, attDBperLambda, extraLossDB } or a BOTTOM_TYPES key. alpha: dB/km (constant).
let refBottomN = 0;
export function refEnv({ cfun, depth, bottom = 'silt', alpha = 0, rhoW = 1000, rmax = 50000, fHz = 1000 }) {
  let key = bottom;
  if (typeof bottom === 'object') { key = '__ref' + (refBottomN++); BOTTOM_TYPES[key] = { label: 'reference', cRatio: bottom.cRatio, rho: bottom.rho, attDBperLambda: bottom.attDBperLambda || 0 }; }
  const extra = typeof bottom === 'object' ? bottom.extraLossDB || 0 : 0;
  const env = buildEnvironment({ bathy: { ...DEFAULT_BATHY, type: 'flat', depth, bottomType: key, bottomExtraLoss: extra }, rmax, fHz, windMS: 0 });
  env.sample = (r, z, o) => { const s = cfun(z); o.c = s.c; o.cz = s.cz; o.czz = s.czz; o.cr = 0; o.crr = 0; o.crz = 0; };
  env.cAt = z => cfun(z).c; env.alphaAt = () => alpha; env.rhoAt = () => rhoW;
  return env;
}
export const isoC = c0 => () => ({ c: c0, cz: 0, czz: 0 });
// Munk (1974) canonical profile: c = c1 [1 + eps (eta + e^-eta - 1)], eta = 2 (z - z1) / B; z1 = 1300 m, B = 1300 m, c1 = 1500 m/s, eps = 0.00737.
export const MUNK = { c1: 1500, z1: 1300, B: 1300, eps: 0.00737 };
export const munkC = z => { const { c1, z1, B, eps } = MUNK, e = 2 * (z - z1) / B, x = Math.exp(-e); return { c: c1 * (1 + eps * (e + x - 1)), cz: c1 * eps * (1 - x) * 2 / B, czz: c1 * eps * x * 4 / (B * B) }; };
// Surface duct: c = c0 + g1 z down to H, then c(H) + g2 (z - H) (smoothed corner over +/- 5 m so c_zz stays finite).
export function ductC(c0, g1, H, g2) {
  const w = 5;
  return z => {
    if (z <= H - w) return { c: c0 + g1 * z, cz: g1, czz: 0 };
    if (z >= H + w) return { c: c0 + g1 * H + g2 * (z - H), cz: g2, czz: 0 };
    const u = (z - (H - w)) / (2 * w), cz = g1 + (g2 - g1) * u;
    const c = c0 + g1 * (H - w) + g1 * (z - (H - w)) + (g2 - g1) * (z - (H - w)) * u / 2;
    return { c, cz, czz: (g2 - g1) / (2 * w) };
  };
}

// ---------- (a) absorption: published closed forms ----------
// Ainslie & McColm (1998), J. Acoust. Soc. Am. 103, 1671: simplified Francois-Garrison. f kHz, T degC, S ppt, z km, dB/km.
export function absorptionAM(fk, T, S, zkm, pH = 8) {
  const f1 = 0.78 * Math.sqrt(S / 35) * Math.exp(T / 26), f2 = 42 * Math.exp(T / 17), f = fk * fk;
  return 0.106 * f1 * f / (f1 * f1 + f) * Math.exp((pH - 8) / 0.56) + 0.52 * (1 + T / 43) * (S / 35) * f2 * f / (f2 * f2 + f) * Math.exp(-zkm / 6) + 0.00049 * f * Math.exp(-(T / 27 + zkm / 17));
}
// Free field: spherical spreading plus absorption, TL re 1 m.
export const tlSpherical = (r, alphaDBkm) => 20 * Math.log10(r) + alphaDBkm * r / 1000;

// ---------- (b) Lloyd's mirror: isovelocity half-space, pressure-release surface ----------
// Coherent: p = e^{ikR1}/R1 - e^{ikR2}/R2 (re 1 m). TL = -20 log10 |p|.
export function tlLloyd(r, zs, zr, fHz, c = 1500) {
  const k = 2 * Math.PI * fHz / c, R1 = Math.hypot(r, zr - zs), R2 = Math.hypot(r, zr + zs);
  const re = Math.cos(k * R1) / R1 - Math.cos(k * R2) / R2, im = Math.sin(k * R1) / R1 - Math.sin(k * R2) / R2;
  return -10 * Math.log10(re * re + im * im);
}
// Far-field limit (kR >> 1, r >> zs, zr): |p| = 2 sin(k zs zr / r) / r -> TL = 40 log r - 20 log(2 k zs zr).
export const tlLloydFar = (r, zs, zr, fHz, c = 1500) => 40 * Math.log10(r) - 20 * Math.log10(2 * (2 * Math.PI * fHz / c) * zs * zr);
// Null ranges: path difference R2 - R1 = n lambda (n = 1, 2, ...), solved by bisection.
export function lloydNulls(zs, zr, fHz, rmax, c = 1500) {
  const lam = c / fHz, out = [], d = r => Math.hypot(r, zr + zs) - Math.hypot(r, zr - zs);
  for (let n = 1; ; n++) {
    if (d(0) <= n * lam * (1 + 1e-9)) break;
    let lo = 0, hi = rmax; if (d(hi) > n * lam) break;
    for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (d(m) > n * lam) lo = m; else hi = m; }
    out.push((lo + hi) / 2);
  }
  return out;
}

// ---------- (c) Pekeris waveguide: exact normal modes ----------
// Isovelocity water (c1, rho1, depth D) over a lossless fluid half-space (c2 > c1, rho2). Pressure-release surface.
// Modes psi(z) = A sin(kz z) in the water, psi(D) e^{-gamma (z - D)} below; kz^2 + kr^2 = k1^2, gamma^2 = kr^2 - k2^2.
// Dispersion: tan(kz D) = -(rho2 kz) / (rho1 gamma). Roots by bracketing on kz in (0, sqrt(k1^2 - k2^2)).
export function pekerisModes({ fHz, D, c1 = 1500, c2, rho1 = 1000, rho2 }) {
  const w = 2 * Math.PI * fHz, k1 = w / c1, k2 = w / c2, kzMax = Math.sqrt(k1 * k1 - k2 * k2);
  const F = kz => { const g = Math.sqrt(Math.max(0, kzMax * kzMax - kz * kz)); return rho1 * g * Math.sin(kz * D) + rho2 * kz * Math.cos(kz * D); };
  const modes = [], N = Math.max(400, Math.ceil(kzMax * D / Math.PI) * 40);
  let a = 1e-9, fa = F(a);
  for (let i = 1; i <= N; i++) {
    const b = kzMax * i / N * (1 - 1e-12), fb = F(b);
    if (fa * fb < 0) {
      let lo = a, hi = b, flo = fa;
      for (let it = 0; it < 100; it++) { const m = (lo + hi) / 2, fm = F(m); if (flo * fm <= 0) hi = m; else { lo = m; flo = fm; } }
      const kz = (lo + hi) / 2, kr = Math.sqrt(k1 * k1 - kz * kz), g = Math.sqrt(Math.max(1e-30, kr * kr - k2 * k2));
      const s = Math.sin(kz * D), norm = (D / 2 - Math.sin(2 * kz * D) / (4 * kz)) / rho1 + s * s / (2 * g * rho2);
      modes.push({ kz, kr, gamma: g, A: 1 / Math.sqrt(norm) });
    }
    a = b; fa = fb;
  }
  return { modes, k1, k2, rho1, D };
}
const psiAt = (m, z, D) => (z <= D ? m.A * Math.sin(m.kz * z) : m.A * Math.sin(m.kz * D) * Math.exp(-m.gamma * (z - D)));
// Pressure re the free-field level at 1 m (p0 = 1 / (4 pi)): Jensen et al., Computational Ocean Acoustics (2nd ed. 2011) eq. 5.14:
//   p(r, z) = i / (rho(zs) sqrt(8 pi r)) e^{-i pi/4} sum psi_m(zs) psi_m(z) e^{i kr r} / sqrt(kr)
// Returns { coh, inc } TL in dB (inc = incoherent mode sum, the stationary-phase average of the coherent field over range).
export function pekerisTL(P, r, zs, z) {
  let re = 0, im = 0, inc = 0;
  for (const m of P.modes) {
    const a = psiAt(m, zs, P.D) * psiAt(m, z, P.D) / Math.sqrt(m.kr);
    re += a * Math.cos(m.kr * r); im += a * Math.sin(m.kr * r); inc += a * a;
  }
  const s = 4 * Math.PI / (P.rho1 * Math.sqrt(8 * Math.PI * r));
  return { coh: -10 * Math.log10((re * re + im * im) * s * s), inc: -10 * Math.log10(inc * s * s) };
}
// Mode m cutoff frequency (Jensen et al. eq. 2.190 form): f_m = (m - 1/2) c1 c2 / (2 D sqrt(c2^2 - c1^2)).
export const pekerisCutoff = (m, D, c1, c2) => (m - 0.5) * c1 * c2 / (2 * D * Math.sqrt(c2 * c2 - c1 * c1));

// ---------- (d) Munk profile: Snell-law ray integrals ----------
// Horizontal range of one full refracted cycle of a ray with vertex (turning) speed cv, between depths where c(z) = cv.
// r = integral cot(theta) dz over the loop; with cos(theta) = c/cv: dr/dz = c / sqrt(cv^2 - c^2). Substitution near the turning points.
export function munkLoopRange(cv, zFrom, zTo) {
  const c = z => munkC(z).c, root = (lo, hi) => { for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if ((c(m) - cv) * (c(lo) - cv) > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
  const zUp = c(0) >= cv ? root(0, MUNK.z1) : 0, zDn = root(MUNK.z1, 8000);
  // integral of c / sqrt(cv^2 - c^2) over [a, b]; nodes clustered at both ends (sin^2 map) to integrate the inverse-square-root turning point
  const leg = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b), n = 6000; let s = 0;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, zz = lo + (hi - lo) * Math.sin(t * Math.PI / 2) ** 2, dz = (hi - lo) * (Math.PI / 2) * Math.sin(t * Math.PI) / n, cc = c(zz); s += cc / Math.sqrt(Math.max(1e-12, cv * cv - cc * cc)) * dz; }
    return s; };
  const zf = zFrom ?? zUp, zt = zTo ?? zUp;
  return { range: leg(zf, zDn) + leg(zDn, zt), zUp, zDn };
}

// ---------- (e) surface duct: WKB cutoff ----------
// Mixed layer of thickness H with sound-speed gradient g (1/s) above a negative gradient. Lowest mode trapped when
// k int_0^H sqrt(2 g (H - z) / c0) dz = 3 pi / 4 (pressure-release surface phase pi, turning-point phase pi/2), i.e.
// lambda_max = (16 / 9) sqrt(2 g / c0) H^{3/2},  f_c = c0 / lambda_max.
// For g = 0.0163 1/s (isothermal water, pressure term) and c0 = 1500 m/s this is lambda_max = 8.3e-3 H^{3/2} (metres), the same form and
// constant as the classic textbook approximation (Urick, Principles of Underwater Sound, 3rd ed. 1983, ch. 6: lambda_max = 8.23e-3 H^{3/2}).
export const ductCutoffHz = (H, g = 0.0163, c0 = 1500) => c0 / ((16 / 9) * Math.sqrt(2 * g / c0) * Math.pow(H, 1.5));

// ---------- (g) shallow water: Rayleigh reflection and an incoherent image sum ----------
// Rayleigh plane-wave reflection coefficient of a fluid half-space (sound speed c2 = cRatio c1, density rho2, attenuation in dB per wavelength),
// written out here independently of src/physics/boundary.js. theta = grazing angle (rad). Returns |R|^2.
export function rayleighR2(theta, cRatio, rho2, attDBperLambda, rho1 = 1000) {
  const n = 1 / cRatio, d = attDBperLambda / (40 * Math.PI * Math.LOG10E);
  // complex index: k2 = (k1 / cRatio)(1 + i d), so kz2 / k1 = sqrt(n^2 (1 + i d)^2 - cos^2), root with Im >= 0 (decaying into the seabed)
  const nr = n, ni = n * d, n2r = nr * nr - ni * ni - Math.cos(theta) ** 2, n2i = 2 * nr * ni;
  const m = Math.hypot(n2r, n2i); let sr = Math.sqrt((m + n2r) / 2), si = Math.sqrt(Math.max(0, (m - n2r) / 2)); if (n2i < 0) si = -si;
  if (si < 0) { sr = -sr; si = -si; }
  const s = Math.sin(theta), mrho = rho2 / rho1;
  const ar = mrho * s - sr, ai = -si, br = mrho * s + sr, bi = si;
  return (ar * ar + ai * ai) / (br * br + bi * bi);
}
// Incoherent image sum for isovelocity water of depth D, pressure-release flat surface (|R| = 1), flat fluid bottom; TL re 1 m.
// Image depths of the four families (source, surface image) x (bottom images): z_img = 2 m D +- zs, each bottom pair adds one bounce.
export function imageSumTL(r, zs, zr, D, R2fn, nMax = 4000) {
  let I = 0;
  for (let m = 0; m < nMax; m++) {
    for (const [dz, nb] of [[2 * m * D + zr - zs, m], [2 * m * D + zr + zs, m], [2 * (m + 1) * D - zr - zs, m + 1], [2 * (m + 1) * D - zr + zs, m + 1]]) {
      const v = Math.abs(dz), R = Math.hypot(r, v), th = Math.atan2(v, r);
      const term = (nb ? Math.pow(R2fn(th), nb) : 1) / (R * R); I += term;
    }
    if (m > 10 && Math.pow(R2fn(Math.atan2(2 * m * D, r)), m) / (r * r + 4 * m * m * D * D) < I * 1e-7) break;
  }
  return -10 * Math.log10(I);
}

// ---------- (b) semi-coherent equivalent of the app's source-side image weight ----------
// The app documents (MODEL_CARD "Near-surface source", tl.js header) a source-side Lloyd weight averaged over 0.1 rad of launch angle:
//   w(a) = (1 + R^2 - 2 R cos(2 k zs sin a) sinc(k zs cos a 0.1)) / (1 + R^2),  R = 1 for a calm sea.
// Semi-coherent half-space TL = -10 log10( w(a1) / R1^2 + w(a2) / R2^2 ), a1/a2 the direct and surface-reflected path angles at the source.
export function tlLloydSemi(r, zs, zr, fHz, c = 1500, dA = 0.1) {
  const k = 2 * Math.PI * fHz / c, w = a => { const x = k * zs * Math.cos(a) * dA, s = Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x; return Math.max(0, (2 - 2 * Math.cos(2 * k * zs * Math.sin(Math.abs(a))) * s) / 2); };
  const R1 = Math.hypot(r, zr - zs), R2 = Math.hypot(r, zr + zs);
  return -10 * Math.log10(w(Math.atan2(zr - zs, r)) / (R1 * R1) + w(Math.atan2(zr + zs, r)) / (R2 * R2));
}
