// Surface and seabed reflection losses (dB, positive = loss) as functions of grazing angle.

// Complex helpers (re, im) as [a,b]
const cmul = (x, y) => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
const cdiv = (x, y) => { const d = y[0] * y[0] + y[1] * y[1]; return [(x[0] * y[0] + x[1] * y[1]) / d, (x[1] * y[0] - x[0] * y[1]) / d]; };
function csqrt(x) { // principal root with Im >= 0
  const m = Math.hypot(x[0], x[1]);
  let re = Math.sqrt(Math.max(0, (m + x[0]) / 2));
  let im = Math.sqrt(Math.max(0, (m - x[0]) / 2));
  if (x[1] < 0) im = -im;
  if (im < 0) { re = -re; im = -im; }
  return [re, im];
}

// Seabed presets: ratio of sediment to water sound speed, density (kg/m^3), attenuation (dB per wavelength).
// Values are representative (after Hamilton 1980 / APL-UW HF handbook) and meant to be user-tunable.
export const BOTTOM_TYPES = {
  rock:        { label: 'Rock / basalt',      cRatio: 3.0,  rho: 2700, attDBperLambda: 0.1 },
  gravel:      { label: 'Gravel / cobble',    cRatio: 1.30, rho: 2100, attDBperLambda: 0.6 },
  coarseSand:  { label: 'Coarse sand',        cRatio: 1.20, rho: 2030, attDBperLambda: 0.9 },
  fineSand:    { label: 'Fine sand',          cRatio: 1.145, rho: 1941, attDBperLambda: 0.8 },   // c ratio and density: Hamilton 1980 means (was 1.12 / 1950)
  silt:        { label: 'Silt',               cRatio: 1.057, rho: 1740, attDBperLambda: 0.5 },   // Hamilton 1980 (was 1.03 / 1700). Attenuation 0.5 dB/lambda = k 0.32 dB/m/kHz, inside Hamilton's 0.3-0.9 range for sandy silt / silty sand (terrace silt); deep-sea silt-clay would be 0.03-0.10
  clay:        { label: 'Clay / soft mud',    cRatio: 0.98, rho: 1380, attDBperLambda: 0.1 },   // Hamilton 1980 abyssal plain/pelagic clay ~0.976-0.983, 1.35-1.41 g/cm3 (was 0.99 / 1450; attenuation 0.2 -> 0.1 dB/lambda = k 0.07, middle of Hamilton's deep-sea 0.03-0.10)
};

// Fluid half-space Rayleigh reflection loss. theta = grazing angle (rad).
export function bottomLossDB(theta, f, cWater, rhoWater, bottom) {
  const th = Math.max(theta, 1e-4);
  const c2 = cWater * bottom.cRatio;
  const k1 = 2 * Math.PI * Math.max(f, 1e-3) / cWater;   // f = 0 gave 0/0 = NaN
  const eta = bottom.attDBperLambda / 54.575; // 40*pi*log10(e)
  const k2 = [2 * Math.PI * f / c2, 2 * Math.PI * f / c2 * eta];
  const kz1 = k1 * Math.sin(th);
  // kz2 = sqrt(k2^2 - k1^2 cos^2)
  const k2sq = cmul(k2, k2);
  const kz2 = csqrt([k2sq[0] - k1 * k1 * Math.cos(th) ** 2, k2sq[1]]);
  const num = [bottom.rho * kz1 - rhoWater * kz2[0], -rhoWater * kz2[1]];
  const den = [bottom.rho * kz1 + rhoWater * kz2[0], rhoWater * kz2[1]];
  const R = cdiv(num, den);
  const mag2 = R[0] * R[0] + R[1] * R[1];
  return Math.min(60, -10 * Math.log10(Math.max(mag2, 1e-12))) + (bottom.extraLossDB || 0);
}

// Significant wave height (m) from wind (m/s), fully developed sea (Pierson-Moskowitz).
export const waveHeight = U => 0.0214 * U * U;

// Rough surface coherent-reflection loss. theta grazing (rad), f Hz, wind m/s.
// |R|^2 = exp(-Gamma^2), Gamma = 2 k sigma sin(theta), sigma = Hs/4. Capped for realism.
export function surfaceLossDB(theta, f, windMS, cWater = 1500) {
  const sigma = waveHeight(windMS) / 4;
  const k = 2 * Math.PI * f / cWater;
  const G = 2 * k * sigma * Math.sin(theta);
  return Math.min(25, 4.343 * G * G);
}

