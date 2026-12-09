// Ambient noise: Wenz-curve components as parameterised by Coates (1989) / Stojanovic (2006).
// Returns spectrum level in dB re 1 uPa^2/Hz. f in kHz.
export function ambientNoiseSpectrum(fHz, shipping = 0.5, windMS = 5) {
  const f = Math.max(fHz, 1) / 1000;
  const lg = Math.log10;
  const Nt = 17 - 30 * lg(f);
  const Ns = 40 + 20 * (shipping - 0.5) + 26 * lg(f) - 60 * lg(f + 0.03);
  const Nw = 50 + 7.5 * Math.sqrt(windMS) + 20 * lg(f) - 40 * lg(f + 0.4);
  const Nth = -15 + 20 * lg(f);
  const p = x => Math.pow(10, x / 10);
  const total = 10 * lg(p(Nt) + p(Ns) + p(Nw) + p(Nth));
  return { total, turbulence: Nt, shipping: Ns, wind: Nw, thermal: Nth };
}

// Band level (dB re 1 uPa) for bandwidth B Hz, with manual offset (own-ship / flow noise etc).
export function bandNoise(fHz, bandwidthHz, shipping, windMS, offsetDB = 0) {
  const s = ambientNoiseSpectrum(fHz, shipping, windMS);
  return s.total + 10 * Math.log10(Math.max(bandwidthHz, 1e-3)) + offsetDB;
}
