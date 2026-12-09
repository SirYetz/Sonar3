// Seawater acoustics: sound speed, absorption, density. Depth z in metres (positive down).

// Mackenzie (1981) nine-term equation. T degC, S ppt, D metres.
export function soundSpeed(T, S, D) {
  return 1448.96 + 4.591 * T - 5.304e-2 * T * T + 2.374e-4 * T * T * T
    + 1.340 * (S - 35) + 1.630e-2 * D + 1.675e-7 * D * D
    - 1.025e-2 * T * (S - 35) - 7.139e-13 * T * D * D * D;
}

// Francois & Garrison (1982) absorption, dB/km. f in kHz, T degC, S ppt, z m, pH.
export function absorptionFG(fkHz, T, S, z, pH = 8.0) {
  const c = soundSpeed(T, S, z);
  const TK = T + 273;
  const A1 = (8.86 / c) * Math.pow(10, 0.78 * pH - 5);
  const f1 = 2.8 * Math.sqrt(S / 35) * Math.pow(10, 4 - 1245 / TK);
  const A2 = 21.44 * (S / c) * (1 + 0.025 * T);
  const P2 = 1 - 1.37e-4 * z + 6.2e-9 * z * z;
  const f2 = (8.17 * Math.pow(10, 8 - 1990 / TK)) / (1 + 0.0018 * (S - 35));
  const A3 = T <= 20
    ? 4.937e-4 - 2.59e-5 * T + 9.11e-7 * T * T - 1.50e-8 * T * T * T
    : 3.964e-4 - 1.146e-5 * T + 1.45e-7 * T * T - 6.5e-10 * T * T * T;
  const P3 = 1 - 3.83e-5 * z + 4.9e-10 * z * z;
  const f = fkHz, f2s = f * f;
  return A1 * f1 * f2s / (f1 * f1 + f2s)
    + A2 * P2 * f2 * f2s / (f2 * f2 + f2s)
    + A3 * P3 * f2s;
}

// Thorp absorption (dB/km), f in kHz. Used only as a cross-check.
export function absorptionThorp(fkHz) {
  const f2 = fkHz * fkHz;
  return 0.11 * f2 / (1 + f2) + 44 * f2 / (4100 + f2) + 2.75e-4 * f2 + 0.003;
}

// Seawater density kg/m^3 (simple approximation, adequate for acoustic impedance).
export function density(T, S, z) {
  return 1027 + 0.78 * (S - 35) - 0.16 * (T - 10) - 0.004 * (T - 10) * (T - 10) + 0.0045 * z;
}
