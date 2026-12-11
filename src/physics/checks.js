import { soundSpeed, absorptionFG, absorptionThorp } from './seawater.js';
import { marchRay } from './raytrace.js';
import { computeTL, sampleTL } from './tl.js';
import { modelSelfCheck } from './selfcheck.js';

// "Check the model" (v89): textbook cases that anyone can redo on paper or in a spreadsheet, run live against the app's OWN code with inputs
// the user can change. Each case returns the formula, every step of the working with its number, the textbook value, the model value, the
// difference and a pass/fail against a stated tolerance, plus what the case checks and where the formula comes from. Pure, DOM-free.
// The textbook side is coded here independently of the model (it never calls the ray tracer or the TL code); where the model formula itself is
// the textbook formula (Mackenzie, Francois-Garrison) the check adds an independent published cross-check (Medwin 1975, Ainslie-McColm 1998)
// and the published check value. Full reference set: tests/reference.test.mjs, docs/VALIDATION_REPORT.md.

export const CK_KYD = 914.4;
const r3 = v => Math.round(v * 1000) / 1000;
const ckRow = (label, value, unit = '', note = '') => ({ label, value, unit, note });
const ckEnv = (cfun, depth, alpha = 0) => ({
  bathyParams: { bottomType: 'silt', bottomExtraLoss: 0 }, maxDepth: depth, rangeDep: null,
  sample(r, z, o) { const s = cfun(z); o.c = s[0]; o.cz = s[1]; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; },
  cAt: z => cfun(z)[0], alphaAt: () => alpha, rhoAt: () => 1000, bottomDepth: () => depth, bottomSlope: () => 0,
});
const ckClamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : d);
function ckResult(o) { const diff = o.model - o.textbook; return { ...o, diff, ok: o.ok !== undefined ? o.ok : Number.isFinite(diff) && Math.abs(diff) <= o.tol }; }

/** Mackenzie (1981) term by term; Medwin (1975) as an independent cross-check; the published check value. */
export function ckSoundSpeed(inp = {}) {
  const T = ckClamp(inp.T, -2, 40, 15), S = ckClamp(inp.S, 0, 45, 35), D = ckClamp(inp.D, 0, 12000, 100);
  const terms = [
    ['constant', 1448.96], ['4.591 T', 4.591 * T], ['-5.304e-2 T²', -5.304e-2 * T * T], ['2.374e-4 T³', 2.374e-4 * T ** 3],
    ['1.340 (S - 35)', 1.340 * (S - 35)], ['1.630e-2 D', 1.630e-2 * D], ['1.675e-7 D²', 1.675e-7 * D * D],
    ['-1.025e-2 T (S - 35)', -1.025e-2 * T * (S - 35)], ['-7.139e-13 T D³', -7.139e-13 * T * D ** 3],
  ];
  const sum = terms.reduce((a, t) => a + t[1], 0), model = soundSpeed(T, S, D);
  const medwin = 1449.2 + 4.6 * T - 0.055 * T * T + 0.00029 * T ** 3 + (1.34 - 0.010 * T) * (S - 35) + 0.016 * D;
  const inMedwin = T >= 0 && T <= 35 && S >= 0 && S <= 45 && D <= 1000, anchor = soundSpeed(25, 35, 1000);
  return ckResult({
    id: 'c', title: 'Sound speed (Mackenzie 1981)', inputs: { T, S, D },
    what: 'The sound-speed equation every profile in the app goes through: each term of the nine-term formula worked out, their sum against the model, the published check value, and a second, independent formula (Medwin 1975).',
    formula: ['c = 1448.96 + 4.591 T - 5.304e-2 T² + 2.374e-4 T³ + 1.340 (S - 35) + 1.630e-2 D + 1.675e-7 D² - 1.025e-2 T (S - 35) - 7.139e-13 T D³', 'Medwin: c = 1449.2 + 4.6 T - 0.055 T² + 0.00029 T³ + (1.34 - 0.010 T)(S - 35) + 0.016 z'],
    steps: [...terms.map(([l, v]) => ckRow(l, r3(v), 'm/s')), ckRow('sum of the terms', r3(sum), 'm/s'), ckRow('Medwin (1975)', r3(medwin), 'm/s', inMedwin ? 'should agree within about 1 m/s' : 'outside Medwin\'s range (0-35 °C, 0-1000 m): for interest only'),
      ckRow('published check value c(25 °C, 35, 1000 m) = 1550.744', r3(anchor), 'm/s', Math.abs(anchor - 1550.744) <= 0.001 ? 'matches' : 'DOES NOT MATCH')],
    textbook: sum, model, tol: 1e-6, unit: 'm/s',
    ok: Math.abs(sum - model) <= 1e-6 && Math.abs(anchor - 1550.744) <= 0.001 && (!inMedwin || Math.abs(medwin - model) <= 1.0),
    tolText: 'sum of terms = model exactly; check value within 0.001 m/s; Medwin within 1 m/s (inside its range)',
    ref: 'K. V. Mackenzie, J. Acoust. Soc. Am. 70, 807 (1981). H. Medwin, J. Acoust. Soc. Am. 58, 1318 (1975).',
  });
}

/** Francois-Garrison (1982) absorption term by term, against the independent Ainslie-McColm (1998) closed form; Thorp for context. */
export function ckAbsorption(inp = {}) {
  const f = ckClamp(inp.fkHz, 0.05, 100, 3.5), T = ckClamp(inp.T, -2, 35, 10), S = ckClamp(inp.S, 25, 42, 35), z = ckClamp(inp.z, 0, 7000, 100), pH = ckClamp(inp.pH, 7.6, 8.4, 8);
  const c = soundSpeed(T, S, z), TK = T + 273, f2s = f * f;
  const A1 = 8.86 / c * 10 ** (0.78 * pH - 5), f1 = 2.8 * Math.sqrt(S / 35) * 10 ** (4 - 1245 / TK);
  const A2 = 21.44 * S / c * (1 + 0.025 * T), P2 = 1 - 1.37e-4 * z + 6.2e-9 * z * z, f2 = 8.17 * 10 ** (8 - 1990 / TK) / (1 + 0.0018 * (S - 35));
  const A3 = T <= 20 ? 4.937e-4 - 2.59e-5 * T + 9.11e-7 * T * T - 1.50e-8 * T ** 3 : 3.964e-4 - 1.146e-5 * T + 1.45e-7 * T * T - 6.5e-10 * T ** 3, P3 = 1 - 3.83e-5 * z + 4.9e-10 * z * z;
  const boric = A1 * f1 * f2s / (f1 * f1 + f2s), mgso4 = A2 * P2 * f2 * f2s / (f2 * f2 + f2s), water = A3 * P3 * f2s, sum = boric + mgso4 + water, model = absorptionFG(f, T, S, z, pH);
  const zk = z / 1000, g1 = 0.78 * Math.sqrt(S / 35) * Math.exp(T / 26), g2 = 42 * Math.exp(T / 17);
  const am = 0.106 * g1 * f2s / (g1 * g1 + f2s) * Math.exp((pH - 8) / 0.56) + 0.52 * (1 + T / 43) * (S / 35) * g2 * f2s / (g2 * g2 + f2s) * Math.exp(-zk / 6) + 0.00049 * f2s * Math.exp(-(T / 27 + zk / 17));
  const pct = (model - am) / am * 100, inAM = f >= 0.1 && f <= 50;
  return ckResult({
    id: 'alpha', title: 'Absorption (Francois-Garrison 1982)', inputs: { fkHz: f, T, S, z, pH },
    what: 'How much sound energy sea water itself absorbs per kilometre: the three chemical and viscous terms worked out, their sum against the model, and the independent simplified formula of Ainslie & McColm (1998).',
    formula: ['alpha = A1 f1 f² / (f1² + f²)  [boric acid]  + A2 P2 f2 f² / (f2² + f²)  [magnesium sulphate]  + A3 P3 f²  [pure water]   (dB/km, f kHz)', 'Ainslie-McColm: 0.106 f1 f²/(f1²+f²) e^((pH-8)/0.56) + 0.52 (1+T/43)(S/35) f2 f²/(f2²+f²) e^(-z/6) + 0.00049 f² e^-(T/27 + z/17)'],
    steps: [ckRow('sound speed used, c', r3(c), 'm/s'), ckRow('boric acid relaxation f1', r3(f1), 'kHz'), ckRow('MgSO4 relaxation f2', r3(f2), 'kHz'),
      ckRow('boric acid term', boric.toExponential(4), 'dB/km'), ckRow('magnesium sulphate term', mgso4.toExponential(4), 'dB/km'), ckRow('pure water term', water.toExponential(4), 'dB/km'),
      ckRow('sum of the terms', sum.toExponential(5), 'dB/km'), ckRow('Ainslie-McColm (1998)', am.toExponential(5), 'dB/km', `${pct >= 0 ? '+' : ''}${pct.toFixed(2)} % (should be within 5 % for 0.1-50 kHz)`),
      ckRow('Thorp (1967), for context only', absorptionThorp(f).toExponential(4), 'dB/km', 'deep-water rule of thumb near 4 °C; not a pass/fail'),
      ckRow('loss over 10 kyd (9.144 km)', (model * 9.144).toFixed(2), 'dB')],
    textbook: sum, model, tol: Math.abs(sum) * 1e-9 + 1e-15, unit: 'dB/km',
    ok: Math.abs(sum - model) <= Math.abs(sum) * 1e-9 + 1e-15 && (!inAM || Math.abs(pct) <= 5),
    tolText: 'sum of terms = model; within 5 % of Ainslie-McColm (0.1-50 kHz)',
    ref: 'R. E. Francois & G. R. Garrison, J. Acoust. Soc. Am. 72, 1879 (1982). M. A. Ainslie & J. G. McColm, J. Acoust. Soc. Am. 103, 1671 (1998). W. H. Thorp, J. Acoust. Soc. Am. 42, 270 (1967).',
  });
}

// trace one ray in c = c0 + g z (g > 0 bends it back up) with the app's ray tracer; returns { back, maxZ }
function ckRay(c0, g, zs, aDeg, rmax) {
  const env = ckEnv(z => [c0 + g * z, g], 20000);
  let back = NaN, maxZ = zs, down = false;
  marchRay(env, aDeg * Math.PI / 180, { rmax, ds: Math.max(2, Math.min(25, rmax / 4000)), zs, fHz: 1000, windMS: 0, maxSteps: 200000 }, s => {
    if (s.z1 > maxZ) maxZ = s.z1; if (s.z1 > zs + 0.05) down = true;
    if (down && s.z1 <= zs && s.z0 > zs) { back = s.r0 + (s.r1 - s.r0) * (s.z0 - zs) / (s.z0 - s.z1); return false; }
    return true;
  });
  return { back, maxZ };
}

/** The mentor's spreadsheet: skip distance of the limiting ray in a surface duct with a linear gradient. */
export function ckSkip(inp = {}) {
  const H = ckClamp(inp.H, 5, 600, 80), c0 = ckClamp(inp.c0, 1400, 1560, 1500), c1 = ckClamp(inp.c1, c0 + 0.01, c0 + 30, 1500.8);
  const g = (c1 - c0) / H, th = Math.acos(c0 / c1), R = c1 / g, skip = 2 * R * Math.sin(th);
  const ray = ckRay(c0, g, 0, th * 180 / Math.PI, skip * 1.5 + 1000);
  return ckResult({
    id: 'skip', title: 'Skip distance in a surface duct (the mentor\'s spreadsheet)', inputs: { H, c0, c1 },
    what: 'The ray that just grazes the bottom of the layer (the limiting ray): its launch angle, radius of curvature and skip distance from Snell\'s law, against the app\'s ray tracer launched at that angle from the surface.',
    formula: ['g = (c1 - c0) / H     theta = acos(c0 / c1)     R = c1 / g     skip = 2 R sin(theta)'],
    steps: [ckRow('gradient g', g.toFixed(6), '1/s'), ckRow('limiting ray angle theta', (th * 180 / Math.PI).toFixed(4), 'deg'), ckRow('radius of curvature R', r3(R), 'm'),
      ckRow('skip distance (textbook)', r3(skip), 'm', `${(skip / CK_KYD).toFixed(3)} kyd`), ckRow('model: deepest point of the ray', r3(ray.maxZ), 'm', `layer depth ${H} m`),
      ckRow('model: ray back at the surface after', r3(ray.back), 'm', `${(ray.back / CK_KYD).toFixed(3)} kyd`)],
    textbook: skip, model: ray.back, tol: skip * 0.001, unit: 'm', tolText: 'within 0.1 % (the mentor\'s 11 cases agreed within 0.002 %)',
    ref: 'Snell\'s law for a linear gradient (a ray is a circle arc): e.g. R. J. Urick, Principles of Underwater Sound, 3rd ed. (1983), ch. 5; X. Lurton, An Introduction to Underwater Acoustics (2010), ch. 2.',
  });
}

/** Snell's law: the depth at which a ray launched at a given angle turns in a linear gradient. */
export function ckTurning(inp = {}) {
  const zs = ckClamp(inp.zs, 0, 3000, 50), c0 = ckClamp(inp.c0, 1400, 1560, 1490), g = ckClamp(inp.g, 0.001, 0.2, 0.017), a = ckClamp(inp.aDeg, 0.5, 30, 5);
  const cs = c0 + g * zs, cv = cs / Math.cos(a * Math.PI / 180), zt = (cv - c0) / g, R = cv / g, horiz = 2 * R * Math.sin(a * Math.PI / 180);
  const ray = ckRay(c0, g, zs, a, horiz * 1.5 + 1000);
  return ckResult({
    id: 'turn', title: 'Ray turning depth (Snell\'s law)', inputs: { zs, c0, g, aDeg: a },
    what: 'Snell\'s law says a ray turns where the sound speed reaches c(source) / cos(launch angle) (the vertex speed). The app\'s ray tracer is launched from the source and its deepest point is compared with that depth.',
    formula: ['c(z) = c0 + g z     cos(a) / c(zs) = 1 / c_vertex     turning depth = (c_vertex - c0) / g'],
    steps: [ckRow('sound speed at the source c(zs)', r3(cs), 'm/s'), ckRow('vertex speed c(zs) / cos(a)', r3(cv), 'm/s'), ckRow('turning depth (textbook)', r3(zt), 'm'),
      ckRow('model: deepest point of the ray', r3(ray.maxZ), 'm'), ckRow('horizontal distance back to the source depth (textbook)', r3(horiz), 'm', `${(horiz / CK_KYD).toFixed(3)} kyd`), ckRow('model: back at the source depth after', r3(ray.back), 'm')],
    textbook: zt, model: ray.maxZ, tol: Math.max(0.5, zt * 0.002), unit: 'm',
    ok: Math.abs(ray.maxZ - zt) <= Math.max(0.5, zt * 0.002) && Math.abs(ray.back - horiz) <= horiz * 0.002, tolText: 'turning depth within 0.2 % (at least 0.5 m); return distance within 0.2 %',
    ref: 'Snell\'s law: Urick (1983) ch. 5; F. B. Jensen et al., Computational Ocean Acoustics, 2nd ed. (2011), ch. 3.',
  });
}

/** Free field: spherical spreading plus absorption, against the app's transmission-loss field (the Section's own code). */
export function ckSpreading(inp = {}) {
  const rk = ckClamp(inp.rKyd, 0.5, 12, 3), fk = ckClamp(inp.fkHz, 0.1, 30, 3.5), r = rk * CK_KYD, T = 4, S = 35;
  const a = absorptionFG(fk, T, S, 0), Zs = 6000, env = ckEnv(() => [1500, 0], 12000, a);
  const F = computeTL(env, { rmax: r + 1500, zs: Zs, fHz: fk * 1000, windMS: 0, nr: Math.round((r + 1500) / 75), nz: 120, nRays: 81, maxAngleDeg: 20, ds: 50, zmax: 12000, shadowFloorDB: 80, lloyd: false });
  const model = sampleTL(F, r, Zs), sp = 20 * Math.log10(r), ab = a * r / 1000, tb = sp + ab;
  return ckResult({
    id: 'tl', title: 'Free-field transmission loss (spherical spreading + absorption)', inputs: { rKyd: rk, fkHz: fk },
    what: 'With nothing in the way (no surface, no seabed, no layers) sound weakens by spherical spreading plus absorption. The app\'s own transmission-loss code (the one behind every Section) is run in deep, uniform water and read at the chosen range.',
    formula: ['TL = 20 log10(r) + alpha r / 1000     (r in m, alpha in dB/km)'],
    steps: [ckRow('range r', r3(r), 'm', `${rk} kyd`), ckRow('spreading 20 log10 r', sp.toFixed(3), 'dB'), ckRow('absorption alpha (4 °C, 35, Francois-Garrison)', a.toExponential(4), 'dB/km'),
      ckRow('absorption loss alpha r / 1000', ab.toFixed(3), 'dB'), ckRow('textbook TL', tb.toFixed(3), 'dB'), ckRow('model TL (ray field, 1 °/beam, read at the source depth)', model.toFixed(3), 'dB')],
    textbook: tb, model, tol: 0.5, unit: 'dB', tolText: 'within 0.5 dB (the full reference set holds median 0.02 dB, max 0.27 dB)',
    ref: 'Urick (1983) ch. 5; Jensen et al. (2011) ch. 1. Case (a) of docs/VALIDATION_REPORT.md.',
  });
}

/** The sonar equation itself, as the Section uses it: passive and active (noise-limited) with the numbers given. */
export function ckSonarEq(inp = {}) {
  const SL = ckClamp(inp.SL, 100, 260, 220), TL = ckClamp(inp.TL, 20, 200, 75), TS = ckClamp(inp.TS, -40, 40, 10), NL = ckClamp(inp.NL, 0, 150, 70), DI = ckClamp(inp.DI, 0, 40, 20), DT = ckClamp(inp.DT, -30, 40, 10), RS = ckClamp(inp.RS, 60, 200, 130);
  const echo = SL - 2 * TL + TS, seA = echo - (NL - DI) - DT, seP = RS - TL - (NL - DI) - DT;
  const cfg = { sourceLevel: SL, targetTS: TS, targetNoiseSL: RS, procGainDB: 0, activeLossDB: 0 }, nl = { NLeff: NL - DI };
  const modelA = cfg.sourceLevel - 2 * TL + cfg.targetTS - nl.NLeff - DT, modelP = cfg.targetNoiseSL - TL - nl.NLeff - DT;
  return ckResult({
    id: 'se', title: 'Sonar equations (signal excess)', inputs: { SL, TL, TS, NL, DI, DT, RS },
    what: 'The bookkeeping that turns levels into a signal excess. Positive SE means the signal clears the detection threshold. The same arithmetic is shown for any point on a Section with "Show the working".',
    formula: ['Active (noise-limited): SE = SL - 2 TL + TS - (NL - DI) - DT', 'Passive: SE = RL - TL - (NL - DI) - DT   (RL: target radiated level in band at 1 m)'],
    steps: [ckRow('echo level SL - 2 TL + TS', echo.toFixed(1), 'dB'), ckRow('noise after the array NL - DI', (NL - DI).toFixed(1), 'dB'), ckRow('active SE (textbook)', seA.toFixed(1), 'dB'), ckRow('active SE (model arithmetic)', modelA.toFixed(1), 'dB'),
      ckRow('passive SE (textbook)', seP.toFixed(1), 'dB'), ckRow('passive SE (model arithmetic)', modelP.toFixed(1), 'dB')],
    textbook: seA, model: modelA, tol: 1e-9, unit: 'dB', ok: Math.abs(seA - modelA) < 1e-9 && Math.abs(seP - modelP) < 1e-9, tolText: 'identical',
    ref: 'Urick (1983) ch. 2; the Section adds reverberation for active (see Show the working) and a detection curve from SE to PD.',
  });
}

export const CK_CASES = [
  { id: 'c', run: ckSoundSpeed, inputs: [['T', 'Temperature', '°C', 15], ['S', 'Salinity', '', 35], ['D', 'Depth', 'm', 100]] },
  { id: 'alpha', run: ckAbsorption, inputs: [['fkHz', 'Frequency', 'kHz', 3.5], ['T', 'Temperature', '°C', 10], ['S', 'Salinity', '', 35], ['z', 'Depth', 'm', 100], ['pH', 'pH', '', 8]] },
  { id: 'skip', run: ckSkip, inputs: [['H', 'Layer depth', 'm', 80], ['c0', 'Sound speed at the surface', 'm/s', 1500], ['c1', 'Sound speed at the layer depth', 'm/s', 1500.8]] },
  { id: 'turn', run: ckTurning, inputs: [['zs', 'Source depth', 'm', 50], ['c0', 'Sound speed at the surface', 'm/s', 1490], ['g', 'Gradient', '1/s', 0.017], ['aDeg', 'Launch angle (down)', 'deg', 5]] },
  { id: 'tl', run: ckSpreading, inputs: [['rKyd', 'Range', 'kyd', 3], ['fkHz', 'Frequency', 'kHz', 3.5]] },
  { id: 'se', run: ckSonarEq, inputs: [['SL', 'Source level (active)', 'dB', 220], ['TL', 'One-way TL', 'dB', 75], ['TS', 'Target strength', 'dB', 10], ['NL', 'Noise level in band', 'dB', 70], ['DI', 'Directivity index', 'dB', 20], ['DT', 'Detection threshold', 'dB', 10], ['RS', 'Target radiated level (passive)', 'dB', 130]] },
];
export function ckRunAll(over = {}) { const out = CK_CASES.map(C => C.run(over[C.id] || {})); const sc = modelSelfCheck(); return { cases: out, selfCheck: sc, ok: out.every(c => c.ok) && sc.ok }; }
