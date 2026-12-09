// Reverberation: surface, bottom and volume scattering, range-resolved at the sonar (monostatic).
// First-order model: scatterers are located by ground range; multipath is handled by summing incident
// intensities over all ray paths (RL ~ A * [sum I] * [sum I*Ss]).

// Chapman-Harris (1962) surface backscatter strength, dB (form given by Urick): beta = 158 (v f^(1/3))^-0.58,
// Ss = 3.3 beta log10(theta/30) - 42.4 log10(beta) + 2.6.  theta grazing (rad), f Hz, wind v in knots.
// Empirical fit for 400-6400 Hz; frequency is clamped to that band.
export function surfaceScatteringDB(theta, fHz, windMS) {
  const th = Math.max(0.5, Math.min(90, theta * 180 / Math.PI));
  const f = Math.min(6400, Math.max(400, fHz));
  const v = Math.max(windMS * 1.944, 1); // knots
  const beta = 158 * Math.pow(v * Math.pow(f, 1 / 3), -0.58);
  return 3.3 * beta * Math.log10(th / 30) - 42.4 * Math.log10(beta) + 2.6;
}

// Lambert's-rule bottom backscatter: Sb = mu + 10 log10(sin^2 theta). mu by seabed type (dB), typical literature values.
export const BOTTOM_MU = { rock: -17, gravel: -22, coarseSand: -24, fineSand: -27, silt: -32, clay: -35 };
export function bottomScatteringDB(theta, bottomType) {
  const mu = BOTTOM_MU[bottomType] ?? -30;
  const s = Math.max(Math.sin(theta), 0.02);
  return mu + 20 * Math.log10(s);
}

// Volume scattering strength profile (dB per m^3 re 1 m^-1 approx): background plus optional deep scattering layer.
export function volumeSv(z, rv) {
  let lin = Math.pow(10, rv.Sv / 10);
  if (rv.dslEnabled) lin += Math.pow(10, rv.dslSv / 10) * Math.exp(-0.5 * ((z - rv.dslDepth) / (rv.dslThickness / 2.355)) ** 2);
  return lin;
}

/**
 * Range-resolved reverberation level (dB re 1 uPa, same band as the source level).
 * rv: { enabled, pulse (s), beamH (deg), Sv, dslEnabled, dslDepth, dslThickness, dslSv }
 * Returns arrays of length field.nr (dB; -400 when no contribution, so RL0 + SL stays below the -150 dB no-reverberation test).
 */
export function computeReverb(env, field, cfg, rv) {
  const { nr, nz, dr, dz, TLb: TL, bnd } = field;
  const c = env.cAt(cfg.zs ?? 0);
  const Theta = rv.beamH * Math.PI / 180;
  const half = c * rv.pulse / 2;
  const RLs = new Float32Array(nr), RLb = new Float32Array(nr), RLv = new Float32Array(nr), RL = new Float32Array(nr);
  const dB = x => (x > 0 ? 10 * Math.log10(x) : -400);   // empty bin: far below the -150 dB 'no reverberation' test in activeSE even after adding a 250 dB source level
  for (let j = 0; j < nr; j++) {
    const r = (j + 0.5) * dr;
    const A = half * r * Theta;
    // surface/bottom: A * sumI * sumIS  (cell-averaged over the range bin)
    const ls = A * bnd.surfI[j] * bnd.surfIS[j], lb = A * bnd.botI[j] * bnd.botIS[j];
    // volume: (c tau/2) r Theta * integral Sv(z) I(r,z)^2 dz  (I from the TL grid)
    let integ = 0;
    const bz = env.bottomDepth(r);
    for (let i = 0; i < nz; i++) {
      const z = (i + 0.5) * dz; if (z > bz) break;
      const I = Math.pow(10, -TL[i * nr + j] / 10);
      integ += volumeSv(z, rv) * I * I * dz;
    }
    const lv = half * r * Theta * integ;
    RLs[j] = cfg.sourceLevel + dB(ls); RLb[j] = cfg.sourceLevel + dB(lb); RLv[j] = cfg.sourceLevel + dB(lv);
    RL[j] = cfg.sourceLevel + dB(ls + lb + lv);
  }
  return { RL, RLs, RLb, RLv };
}
