// Fixed reference validation set for the propagation model (v63). Shared by tests/reference.test.mjs (PASS/FAIL on every test run) and
// tools/reference_report.mjs (docs/VALIDATION_REPORT.md with plots). Each case runs the app's own propagation entry points
// (physics/tl.js computeTL, the engine of physics/job.js computeFieldJob that the Section view runs, at the Section's Draft = first/fast pass and
// Standard = final quality) and compares with a reference computed independently in tools/refmodels.mjs.
// Display units in the outputs: underwater range in kiloyards (kyd), depth in metres.
import * as RM from './refmodels.mjs';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { computeFieldJob } from '../src/physics/job.js';
import { absorptionFG } from '../src/physics/seawater.js';
import { BOTTOM_TYPES } from '../src/physics/boundary.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { validityWarnings, gridRowImageErrorDB } from '../src/physics/validity.js';
import { fqResolve, fqBandField } from '../src/physics/freqset.js';

// The Section's quality levels (src/ui/app.js QUALITY): Draft is the fast first pass, Standard the default final field.
export const RC_QUALITY = { draft: { nRays: 600, nr: 300, nz: 150 }, standard: { nRays: 1500, nr: 500, nz: 220 } };
const KYD = 914.4;
const kyd = m => m / KYD;
const db = I => -10 * Math.log10(I);
const lin = t => Math.pow(10, -t / 10);
const stat = a => { const s = a.slice().sort((x, y) => x - y); return { med: s[Math.floor(s.length / 2)], p90: s[Math.min(s.length - 1, Math.floor(s.length * 0.9))], max: s[s.length - 1] }; };
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : String(v));
const f2 = v => (Number.isFinite(v) ? v.toFixed(2) : String(v));
const oceanOf = key => ({ ...JSON.parse(JSON.stringify(DEFAULT_OCEAN)), ...OCEAN_PRESETS[key].p });
const tlRun = (env, o) => computeTL(env, { windMS: 0, maxAngleDeg: 80, shadowFloorDB: 30, ...o });

function caseA() {
  // (a) isovelocity deep water, free field
  const checks = [], series = [], T = 4, S = 35, z = 0, zs = 5000, rmax = 15000;
  const absRows = [];
  for (const fk of [0.5, 1, 3.5, 10, 30]) {
    const fg = absorptionFG(fk, T, S, z), am = RM.absorptionAM(fk, T, S, z / 1000);
    absRows.push([fk, fg, am, 100 * (fg / am - 1)]);
  }
  const absWorst = Math.max(...absRows.map(r => Math.abs(r[3])));
  checks.push({ name: 'Absorption: Francois-Garrison (app) within 5 % of the published Ainslie-McColm (1998) closed form, 0.5-30 kHz', pass: absWorst < 5, info: `worst ${f1(absWorst)} %` });
  const res = [];
  for (const q of ['draft', 'standard']) for (const fk of [1, 3.5, 10]) {
    const al = absorptionFG(fk, T, S, z);
    const env = RM.refEnv({ cfun: RM.isoC(1500), depth: 10000, alpha: al, rmax });
    // rays limited to +/-30 deg (ray density as the Section's +/-80 deg fan) so no surface/bottom path reaches the receivers: a true free field
    const F = tlRun(env, { rmax, zs, fHz: fk * 1000, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: Math.round(RC_QUALITY[q].nRays * 30 / 80), maxAngleDeg: 30, zmax: 10000, lloyd: false });
    const err = [];
    for (let r = 1000; r <= 14000; r += 250) for (const dz of [0, -800, 1200]) { if (Math.abs(dz) > r * Math.tan(25 * Math.PI / 180)) continue; const R = Math.hypot(r, dz); err.push(Math.abs(sampleTL(F, r, zs + dz) - RM.tlSpherical(R, al))); }
    const s = stat(err); res.push({ q, fk, al, s });
    checks.push({ name: `Free field ${fk} kHz, ${q}: |model - (20 log R + alpha R)| median < 0.3 dB, max < 1 dB (1-15 kyd)`, pass: s.med < 0.3 && s.max < 1, info: `median ${f2(s.med)}, p90 ${f2(s.p90)}, max ${f2(s.max)} dB` });
    if (q === 'standard' && fk === 10) {
      const xs = [], ym = [], yr = [];
      for (let r = 500; r <= 14500; r += 250) { xs.push(kyd(r)); ym.push(sampleTL(F, r, zs)); yr.push(RM.tlSpherical(r, al)); }
      series.push({ label: 'Model (Standard)', xs, ys: ym }, { label: 'Reference 20 log r + alpha r', xs, ys: yr, dash: true });
    }
  }
  const worst = Math.max(...res.map(r => r.s.max));
  return { id: 'a', title: 'Isovelocity deep water, free field (spherical spreading + absorption)', checks,
    setup: 'c = 1500 m/s everywhere, water 10 000 m deep, source and receivers near 5000 m, rays limited to +/-30 deg so no boundary path arrives (free field). Range 1-15 kyd, receivers at the source depth and 800 m above / 1200 m below (slant range, where inside the +/-25 deg cone). 1, 3.5 and 10 kHz, Draft and Standard ray fans.',
    reference: 'TL = 20 log10(R) + alpha R / 1000, R slant range (m), alpha in dB/km from Francois & Garrison (1982), the formula the app uses (src/physics/seawater.js absorptionFG) at 4 degC, 35 ppt, 0 m, pH 8. Cross-check of alpha: Ainslie & McColm (1998, JASA 103:1671) simplified closed form of the same physics.',
    model: `Worst |difference| ${f2(worst)} dB over all frequencies and both qualities; median ${f2(Math.max(...res.map(r => r.s.med)))} dB.`,
    tolerance: 'median < 0.3 dB, max < 1 dB; alpha within 5 % of Ainslie-McColm',
    meaning: 'Basic spreading and absorption are right: with nothing in the way the model loses exactly what physics says. Any odd result in real water comes from the environment (layers, seabed), not from the arithmetic.',
    tables: [{ head: ['f (kHz)', 'alpha F-G, app (dB/km)', 'alpha Ainslie-McColm (dB/km)', 'difference (%)'], rows: absRows.map(r => [r[0], r[1].toFixed(4), r[2].toFixed(4), r[3].toFixed(1)]) }],
    plots: [{ file: 'a_free_field.png', title: 'Free field, 10 kHz, receiver at source depth', x: 'Range (kyd)', y: 'TL (dB)', invert: true, series }] };
}

function caseB() {
  // (b) Lloyd's mirror: half-space with a pressure-release surface
  const checks = [], zs = 2, zr = 100, f = 1500, c = 1500;
  const nulls = RM.lloydNulls(zs, zr, f, 5000, c);
  const env = RM.refEnv({ cfun: RM.isoC(c), depth: 3000, bottom: { cRatio: 1.2, rho: 1800, extraLossDB: 60 }, rmax: 20000 });
  const out = {};
  for (const q of ['draft', 'standard']) {
    const near = tlRun(env, { rmax: 1000, zs, fHz: f, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: RC_QUALITY[q].nRays, zmax: 400 });
    const far = tlRun(env, { rmax: 20000, zs, fHz: f, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: RC_QUALITY[q].nRays, zmax: 3000 });
    // model nulls: local TL maxima near each analytic null (search +/-30 %)
    const found = nulls.map(rn => { let best = -1, rb = 0; for (let r = rn * 0.7; r <= rn * 1.3; r += 1) { const t = sampleTL(near, r, zr); if (t > best) { best = t; rb = r; } } return rb; });
    const nullErr = found.map((r, i) => Math.abs(r / nulls[i] - 1) * 100);
    checks.push({ name: `Lloyd mirror, ${q}: interference nulls (n = 1-3) within 10 % of the analytic ranges`, pass: Math.max(...nullErr) < 10, info: `analytic ${nulls.map(x => x.toFixed(0)).join(', ')} m; model ${found.map(x => x.toFixed(0)).join(', ')} m` });
    const between = [];
    for (let r = 40; r <= 1000; r += 10) { if (nulls.some(n => Math.abs(r / n - 1) < 0.15)) continue; between.push(Math.abs(sampleTL(near, r, zr) - RM.tlLloyd(r, zs, zr, f, c))); }
    const sb = stat(between);
    checks.push({ name: `Lloyd mirror, ${q}: coherent TL away from the nulls (40 m-1.1 kyd) median < 1 dB, p90 < 2.5 dB`, pass: sb.med < 1 && sb.p90 < 2.5, info: `median ${f2(sb.med)}, p90 ${f2(sb.p90)} dB` });
    const dev = [], gap = [];
    for (let r = 2000; r <= 19000; r += 500) { dev.push(Math.abs(sampleTL(far, r, zr) - RM.tlLloyd(r, zs, zr, f, c))); gap.push(RM.tlLloyd(r, zs, zr, f, c) - sampleTL(far, r, zr)); }
    const sd = stat(dev);
    checks.push({ name: `Lloyd mirror, ${q}: far field (2-21 kyd) matches the coherent 40 log r solution, median < 1 dB, max < 2 dB (v69; was 9-15 dB too loud)`, pass: sd.med < 1 && sd.max < 2, info: `median ${f2(sd.med)}, max ${f2(sd.max)} dB` });
    // reciprocal geometry: source 100 m, receiver 2 m (the shallow end is the receiver), on a grid fine enough to resolve 2 m (plot depth 200 m)
    const rxF = tlRun(env, { rmax: 20000, zs: zr, fHz: f, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: RC_QUALITY[q].nRays, zmax: 200 });
    const rxd = []; for (let r = 2000; r <= 19000; r += 500) rxd.push(Math.abs(sampleTL(rxF, r, zs) - RM.tlLloyd(r, zr, zs, f, c)));
    const sr = stat(rxd);
    checks.push({ name: `Lloyd mirror, ${q}: reciprocal geometry (source ${zr} m, receiver ${zs} m, grid 200 m deep): far field within median 1 dB, max 2 dB (receiver-side image, v69)`, pass: sr.med < 1 && sr.max < 2, info: `median ${f2(sr.med)}, max ${f2(sr.max)} dB` });
    out[q] = { near, far, rxF, gapMax: Math.max(...gap), gap10: RM.tlLloyd(10000, zs, zr, f, c) - sampleTL(far, 10000, zr), gap20: RM.tlLloyd(19000, zs, zr, f, c) - sampleTL(far, 19000, zr) };
  }
  const F = out.standard.far, slope = (sampleTL(F, 19000, zr) - sampleTL(F, 5000, zr)) / Math.log10(19000 / 5000);
  checks.push({ name: 'Lloyd mirror: far-field slope 36-44 dB/decade (coherent 40 log r)', pass: slope > 36 && slope < 44, info: `model ${f1(slope)} dB/decade` });
  // documented limit: a receiver shallower than the source inside the top grid row takes the row centre's image weight, so far out it reads
  // 20 log10(row centre / depth) too loud (physics/validity.js gridRowImageErrorDB, which the Model validity card uses)
  const coarse = tlRun(env, { rmax: 20000, zs: zr, fHz: f, nr: 500, nz: 220, nRays: 1500, zmax: 3000 }), zc = 3000 / 220 / 2, pred = gridRowImageErrorDB(zs, zr, 3000 / 220, f).db;
  const cg = []; for (let r = 6000; r <= 19000; r += 500) cg.push(RM.tlLloyd(r, zr, zs, f, c) - sampleTL(coarse, r, zs));
  const scg = stat(cg);
  checks.push({ name: `Lloyd mirror (documented limit): receiver ${zs} m inside the top grid row (0-${f1(2 * zc)} m, 3000 m water): too loud far out by the predicted 20 log(row centre / depth) within 1 dB`, limit: true, pass: Math.abs(scg.med - pred) < 1, info: `measured median ${f1(scg.med)} dB, predicted ${f1(pred)} dB` });
  // pure incoherent sanity (no image weight): two equal paths, TL = -10 log(1/R1^2 + 1/R2^2)
  const G = tlRun(env, { rmax: 20000, zs, fHz: f, nr: 500, nz: 220, nRays: 1500, zmax: 3000, lloyd: false });
  const inc = []; for (let r = 2000; r <= 19000; r += 500) { const R1 = Math.hypot(r, zr - zs), R2 = Math.hypot(r, zr + zs); inc.push(Math.abs(sampleTL(G, r, zr) - db(1 / (R1 * R1) + 1 / (R2 * R2)))); }
  const si = stat(inc);
  checks.push({ name: 'Lloyd mirror, image weight off: fully incoherent two-path sum within 0.5 dB', pass: si.max < 0.5, info: `max ${f2(si.max)} dB` });
  const xs = [], ym = [], yc = [], xs2 = [], ym2 = [], yc2 = [], ysemi = [];
  for (let r = 40; r <= 1000; r += 4) { xs.push(r); ym.push(sampleTL(out.standard.near, r, zr)); yc.push(RM.tlLloyd(r, zs, zr, f, c)); }
  for (let r = 1000; r <= 19500; r += 250) { xs2.push(kyd(r)); ym2.push(sampleTL(F, r, zr)); yc2.push(RM.tlLloyd(r, zs, zr, f, c)); ysemi.push(RM.tlLloydSemi(r, zs, zr, f, c)); }
  return { id: 'b', title: "Lloyd's mirror (isovelocity half-space, pressure-release surface)", checks,
    setup: `c = 1500 m/s, deep water with a fully absorbing seabed (half-space), calm sea. Source ${zs} m deep (${zs * f / c} wavelengths) at ${f} Hz, receiver ${zr} m; and the reciprocal (source ${zr} m, receiver ${zs} m). Near field 40 m-1.1 kyd (nulls), far field 2-21 kyd.`,
    reference: "Coherent image solution p = e^{ikR1}/R1 - e^{ikR2}/R2; nulls where R2 - R1 = n lambda; far field TL = 40 log r - 20 log(2 k zs zr). The app's model is incoherent with an image (Lloyd) weight on each ray: at the source for cells below the source, at the receiver (the ray's angle there) for cells above it. Up to v68 the weight was averaged over a fixed 0.1 rad, which is the 'semi-coherent equivalent' (dotted) that the model used to follow.",
    model: `Nulls reproduced; between nulls within about 1 dB. Far field now follows the coherent 40 log r (slope ${f1(slope)} dB/decade; ${f1(-out.standard.gap10)} dB at 10.9 kyd and ${f1(-out.standard.gap20)} dB at 20.8 kyd from it), in both directions. Remaining limit: a receiver above the source inside the top grid row is computed at the row centre (measured ${f1(scg.med)} dB too loud far out for 2 m in 13.6 m rows, as predicted).`,
    tolerance: 'nulls within 10 %; between nulls median < 1 dB, p90 < 2.5 dB; far field vs coherent median < 1 dB, max < 2 dB (both directions); slope 36-44 dB/decade; documented limit within 1 dB of its formula',
    meaning: 'Close in and far out, the surface interference for a shallow sonar or a shallow target is right: very shallow sources and targets lose the extra 40 log r fall-off at long range, as they should. The one remaining case is a target shallower than the sonar and inside the top row of the picture (row thickness = deepest water / rows: 220 at Standard); the Model validity card says when this applies and by how much.',
    known: { what: 'Receiver shallower than the source inside the top grid row', size: `${f1(scg.med)} dB too loud far out for a 2 m receiver in 13.6 m rows (3000 m plot depth, Standard); 20 log10(row centre / depth) in general`, why: 'the receiver-side image weight is evaluated at the centre depth of each grid row' },
    plots: [{ file: 'b_lloyd_near.png', title: 'Lloyd mirror near field (receiver 100 m)', x: 'Range (m)', y: 'TL (dB)', invert: true, series: [{ label: 'Model (Standard)', xs, ys: ym }, { label: 'Coherent reference', xs, ys: yc, dash: true }] },
      { file: 'b_lloyd_far.png', title: 'Lloyd mirror far field', x: 'Range (kyd)', y: 'TL (dB)', invert: true, series: [{ label: 'Model (Standard, v69)', xs: xs2, ys: ym2 }, { label: 'Coherent reference (40 log r)', xs: xs2, ys: yc2, dash: true }, { label: 'Up to v68 (0.1 rad average)', xs: xs2, ys: ysemi, dot: true }] }] };
}

function caseC() {
  // (c) Pekeris waveguide: exact normal modes
  const checks = [], D = 100, zs = 50, c1 = 1500, c2 = 1800, rho2 = 1800, depths = [10, 25, 50, 75, 90];
  const env = RM.refEnv({ cfun: RM.isoC(c1), depth: D, bottom: { cRatio: c2 / c1, rho: rho2 }, rmax: 20000 });
  // reference self-consistency: mode count = number of cutoffs below f
  let cutOk = true; const cutInfo = [];
  for (const f of [5, 7, 25, 50, 100, 500]) { const n = RM.pekerisModes({ fHz: f, D, c1, c2, rho2 }).modes.length; let m = 0; while (RM.pekerisCutoff(m + 1, D, c1, c2) < f) m++; if (n !== m) cutOk = false; cutInfo.push(`${f} Hz: ${n}`); }
  checks.push({ name: 'Pekeris reference: root search finds exactly the modes above cutoff f_m = (m - 1/2) c1 c2 / (2 D sqrt(c2^2 - c1^2))', pass: cutOk, info: `mode 1 cutoff ${f2(RM.pekerisCutoff(1, D, c1, c2))} Hz; modes ${cutInfo.join(', ')}` });
  const rows = [], plotSeries = [];
  for (const [f, q] of [[25, 'standard'], [50, 'standard'], [100, 'standard'], [500, 'standard'], [500, 'draft']]) {
    const P = RM.pekerisModes({ fHz: f, D, c1, c2, rho2 });
    const F = tlRun(env, { rmax: 20000, zs, fHz: f, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: RC_QUALITY[q].nRays, zmax: D });
    const err = [], all = []; let pointErr = [];
    for (let w0 = 1000; w0 < 20000; w0 += 1000) {
      let Am = 0, Ar = 0, An = 0;
      for (const z of depths) {
        let im = 0, ir = 0, n = 0;
        for (let r = w0; r < w0 + 1000; r += 10) { const tm = sampleTL(F, r, z), t = RM.pekerisTL(P, r, zs, z); im += lin(tm); ir += lin(t.inc); n++; if (f === 500 && q === 'standard' && r % 100 === 0) pointErr.push(Math.abs(tm - t.coh)); }
        err.push(Math.abs(db(im / n) - db(ir / n))); Am += im / n; Ar += ir / n; An++;
      }
      all.push(Math.abs(db(Am / An) - db(Ar / An)));
    }
    const s = stat(err), sa = stat(all), N = P.modes.length;
    const vw = validityWarnings({ fHz: f, minDepth: D, zs, sigmaDB: 6, cRatio: c2 / c1 });
    rows.push([f, q, N, f2(sa.max), f2(s.med), f2(s.max)]);
    if (N >= 7) {
      checks.push({ name: `Pekeris ${f} Hz (${N} modes), ${q}: range-averaged TL (1 km windows, 1.1-21.9 kyd) within 3 dB of the mode solution at every depth; depth-averaged within 1 dB`, pass: s.max < 3 && sa.max < 1, info: `per depth median ${f2(s.med)}, max ${f2(s.max)} dB; depth-averaged max ${f2(sa.max)} dB` });
    } else {
      checks.push({ name: `Pekeris ${f} Hz (${N} modes, documented limit): depth-averaged energy still within 1 dB, the validity card warns, and the per-depth error is reported`, limit: true, pass: sa.max < 1 && vw.some(w => w.level === 'warn' || /trapped modes/.test(w.text)), info: `per depth max ${f2(s.max)} dB (mode shapes not reproduced); depth-averaged max ${f2(sa.max)} dB; warning: ${vw.filter(w => /modes/.test(w.text)).map(w => w.level).join(', ') || 'none'}` });
    }
    if (pointErr.length) { const sp = stat(pointErr); checks.push({ name: 'Pekeris 500 Hz single points vs the COHERENT mode sum (information: interference is not modelled)', info: `median ${f2(sp.med)}, p90 ${f2(sp.p90)}, max ${f2(sp.max)} dB`, pass: true, infoOnly: true }); }
    if (f === 500 && q === 'standard' || f === 25) {
      const xs = [], ym = [], yi = [], yc = [];
      for (let r = 500; r <= 20000; r += 50) { xs.push(kyd(r)); ym.push(sampleTL(F, r, 25)); const t = RM.pekerisTL(P, r, zs, 25); yi.push(t.inc); yc.push(t.coh); }
      plotSeries.push({ file: `c_pekeris_${f}hz.png`, title: `Pekeris ${f} Hz (${N} modes), receiver 25 m`, x: 'Range (kyd)', y: 'TL (dB)', invert: true, series: [{ label: 'Coherent modes', xs, ys: yc, thin: true }, { label: 'Model (Standard)', xs, ys: ym }, { label: 'Incoherent mode sum', xs, ys: yi, dash: true }] });
    }
  }
  // cutoff: below mode 1 nothing is trapped (reference); the ray model has no cutoff (documented limit)
  const fBelow = 5, Pb = RM.pekerisModes({ fHz: fBelow, D, c1, c2, rho2 });
  const Fb = tlRun(env, { rmax: 20000, zs, fHz: fBelow, nr: 300, nz: 150, nRays: 600, zmax: D });
  const tlb = sampleTL(Fb, 10000, 25), vwb = validityWarnings({ fHz: fBelow, minDepth: D, zs, sigmaDB: 6, cRatio: c2 / c1 });
  checks.push({ name: `Pekeris below mode-1 cutoff (${fBelow} Hz < ${f2(RM.pekerisCutoff(1, D, c1, c2))} Hz, documented limit): reference has no trapped mode; model still ducts, and the validity card warns`, limit: true, pass: Pb.modes.length === 0 && vwb.some(w => w.level === 'warn'), info: `model TL at 10.9 kyd, 25 m: ${f1(tlb)} dB (reference: no trapped energy, only leaky paths); warnings: ${vwb.map(w => w.level).join(', ')}` });
  return { id: 'c', title: 'Pekeris waveguide (isovelocity water over a fluid half-space)', checks,
    setup: `Water ${D} m, c1 = ${c1} m/s, density 1000 kg/m3; seabed fluid half-space c2 = ${c2} m/s, density ${rho2} kg/m3, lossless; calm surface, no absorption. Source ${zs} m; receivers ${depths.join(', ')} m; 1.1-21.9 kyd. 25, 50, 100, 500 Hz (Standard) and 500 Hz (Draft); 5 Hz below the first-mode cutoff.`,
    reference: 'Exact normal modes computed in the test (tools/refmodels.mjs pekerisModes: characteristic equation tan(kz D) = -(rho2 kz)/(rho1 gamma) solved by bracketing and bisection; normalisation including the evanescent tail; pressure from Jensen et al., Computational Ocean Acoustics (2nd ed. 2011) eq. 5.14). The incoherent mode sum is the reference for range-averaged TL; the coherent sum is shown for information.',
    model: `Range-averaged per-depth / depth-averaged worst errors: ${rows.map(r => `${r[0]} Hz ${r[1]}: ${r[5]} / ${r[3]} dB (${r[2]} modes)`).join('; ')}.`,
    tolerance: '>= 7 modes: every depth within 3 dB (1 km range windows), depth-averaged within 1 dB. < 7 modes: depth-averaged within 1 dB and a validity warning (per-depth shapes are not expected from rays).',
    meaning: 'In shallow water the average level the model gives is trustworthy from about 7 trapped modes up (100 Hz in 100 m here). With only a few modes the total energy is right but how it is shared between depths is not: a target near the surface or the seabed can be several dB off (7 dB here at 2 modes). Below the first-mode cutoff real water does not carry sound at all, but the ray model still does: the validity card warns in both cases.',
    known: { what: 'Ray model has no mode cutoff and no mode shapes', size: `at 2 modes per-depth error up to ${rows.find(r => r[0] === 25)[5]} dB; below cutoff the model shows ducted TL (${f1(tlb)} dB at 10.9 kyd) where none should propagate`, why: 'ray theory (documented; validity card warns below 5 trapped modes)' },
    tables: [{ head: ['f (Hz)', 'quality', 'modes', 'depth-averaged max |err| (dB)', 'per-depth median |err| (dB)', 'per-depth max |err| (dB)'], rows }],
    plots: plotSeries };
}

function caseD() {
  // (d) Munk canonical deep-water profile: first convergence zone and shadow zone
  const checks = [], zs = 100, zr = 100, rmax = 100000;
  const cs = RM.munkC(zs).c, c0 = RM.munkC(0).c, loops = [];
  for (let k = 0; k <= 40; k++) loops.push(RM.munkLoopRange(cs + (c0 - cs) * k / 40 + 1e-6, zs, zr).range);
  const rLo = Math.min(...loops), rHi = Math.max(...loops), rSurf = RM.munkLoopRange(c0 - 1e-9).range;
  const env = RM.refEnv({ cfun: RM.munkC, depth: 5000, bottom: { cRatio: 1.2, rho: 1800, extraLossDB: 60 }, rmax });
  const out = {};
  for (const q of ['draft', 'standard']) {
    const F = tlRun(env, { rmax, zs, fHz: 1000, nr: RC_QUALITY[q].nr, nz: RC_QUALITY[q].nz, nRays: RC_QUALITY[q].nRays, zmax: 5000 });
    let best = 1e9, rb = 0; for (let r = 40000; r <= 80000; r += 100) { const t = sampleTL(F, r, zr); if (t < best) { best = t; rb = r; } }
    let shMin = 1e9; for (let r = 15000; r <= 55000; r += 250) shMin = Math.min(shMin, sampleTL(F, r, zr) - 20 * Math.log10(r));
    out[q] = { F, rb, best };
    checks.push({ name: `Munk, ${q}: first convergence zone at 100 m within 2.5 km of the Snell-law span and inside the literature 55-65 km (60-71 kyd)`, pass: rb >= rLo - 2500 && rb <= rHi + 2500 && rb >= 55000 && rb <= 65000, info: `model ${(rb / 1000).toFixed(1)} km (${f1(kyd(rb))} kyd); Snell-law refracted paths ${(rLo / 1000).toFixed(1)}-${(rHi / 1000).toFixed(1)} km, surface-grazing ray ${(rSurf / 1000).toFixed(1)} km` });
    checks.push({ name: `Munk, ${q}: shadow zone 16-60 kyd at 100 m at least 20 dB below spherical spreading and 30 dB worse than the CZ`, pass: shMin >= 20 && shMin + 20 * Math.log10(30000) - best > 30, info: `shadow excess over spherical >= ${f1(shMin)} dB; CZ TL ${f1(best)} dB` });
  }
  const xs = [], ym = [], ysp = [];
  for (let r = 1000; r <= rmax; r += 250) { xs.push(kyd(r)); ym.push(sampleTL(out.standard.F, r, zr)); ysp.push(20 * Math.log10(r)); }
  return { id: 'd', title: 'Munk canonical deep-water profile (convergence zone, shadow zone)', checks,
    setup: 'Munk (1974) profile c = 1500 [1 + 0.00737 (eta + e^-eta - 1)], eta = 2 (z - 1300)/1300; 5000 m deep with an absorbing seabed (refracted paths only), calm sea, 1 kHz, no absorption. Source and receiver 100 m. To 109 kyd (100 km).',
    reference: 'Snell-law ray integrals computed in the test (tools/refmodels.mjs munkLoopRange: r = integral c / sqrt(cv^2 - c^2) dz over the refracted loop, for every vertex speed between c(100 m) and c(0)). Literature: convergence zones about 55-65 km apart for near-surface source and receiver in the Munk profile (Munk 1974; the Munk-profile ray examples in Jensen et al., Computational Ocean Acoustics, 2nd ed. 2011, ch. 3; values recalled, not re-checked offline).',
    model: `First CZ at ${(out.standard.rb / 1000).toFixed(1)} km = ${f1(kyd(out.standard.rb))} kyd (Standard), ${(out.draft.rb / 1000).toFixed(1)} km (Draft); Snell-law span ${(rLo / 1000).toFixed(1)}-${(rHi / 1000).toFixed(1)} km. CZ TL ${f1(out.standard.best)} dB.`,
    tolerance: 'CZ range within 2.5 km of the Snell-law span and within 55-65 km; shadow >= 20 dB below spherical spreading and >= 30 dB worse than the CZ',
    meaning: 'Convergence zones and the shadow zone between them come out where physics puts them. The CZ position is good to about 1 km (1 kyd), so a CZ detection annulus can be trusted. The level inside the shadow is a fixed floor (30 dB below spherical spreading), not a calculation: treat shadow-zone detections as unlikely, not as a measured value.',
    plots: [{ file: 'd_munk.png', title: 'Munk profile, source and receiver 100 m, 1 kHz', x: 'Range (kyd)', y: 'TL (dB)', invert: true, series: [{ label: 'Model (Standard)', xs, ys: ym }, { label: 'Spherical spreading', xs, ys: ysp, dash: true }], vbands: [[kyd(rLo), kyd(rHi), 'Snell-law CZ']] }] };
}

function caseE() {
  // (e) surface duct: approximate cutoff frequency
  const checks = [], rows = [];
  const H0 = [60, 100, 150], fcs = H0.map(H => RM.ductCutoffHz(H));
  checks.push({ name: 'Duct cutoff formula: decreases with layer depth as H^-1.5 (reference direction)', pass: fcs[0] > fcs[1] && fcs[1] > fcs[2] && Math.abs(fcs[0] / fcs[2] - Math.pow(150 / 60, 1.5)) < 1e-9, info: H0.map((H, i) => `${H} m: ${fcs[i].toFixed(0)} Hz`).join(', ') });
  const inLayer = (H, f, zs, lloyd = true, zr = null) => {
    const env = RM.refEnv({ cfun: RM.ductC(1500, 0.0163, H, -0.05), depth: 2000, bottom: { cRatio: 1.2, rho: 1800, extraLossDB: 60 }, rmax: 40000 });
    const F = tlRun(env, { rmax: 40000, zs, fHz: f, nr: 300, nz: 150, nRays: 600, zmax: 2000, lloyd });
    let I = 0, n = 0; for (let r = 20000; r <= 40000; r += 200) for (const z of zr || [H * 0.25, H * 0.5, H * 0.75]) { I += lin(sampleTL(F, r, z)); n++; }
    return db(I / n);
  };
  const noDuct = (() => { const env = RM.refEnv({ cfun: RM.ductC(1500, -0.05, 1, -0.05), depth: 2000, bottom: { cRatio: 1.2, rho: 1800, extraLossDB: 60 }, rmax: 40000 }); const F = tlRun(env, { rmax: 40000, zs: 50, fHz: 400, nr: 300, nz: 150, nRays: 600, zmax: 2000 }); let I = 0, n = 0; for (let r = 20000; r <= 40000; r += 200) for (const z of [25, 50, 75]) { I += lin(sampleTL(F, r, z)); n++; } return db(I / n); })();
  let minDrop = 1e9, maxNoImg = 0;
  for (let i = 0; i < H0.length; i++) {
    const H = H0[i], fc = fcs[i], lo = inLayer(H, fc / 4, H / 2), hi = inLayer(H, 4 * fc, H / 2), loN = inLayer(H, fc / 4, H / 2, false), hiN = inLayer(H, 4 * fc, H / 2, false);
    rows.push([H, fc.toFixed(0), f1(lo), f1(hi), f1(lo - hi), f1(loN - hiN)]);
    minDrop = Math.min(minDrop, lo - hi); maxNoImg = Math.max(maxNoImg, Math.abs(loN - hiN));
  }
  checks.push({ name: 'Surface duct: in-layer TL (22-44 kyd) at fc/4 is worse than at 4 fc by >= 5 dB for 60, 100 and 150 m layers', pass: minDrop >= 5, info: `smallest difference ${f1(minDrop)} dB` });
  checks.push({ name: 'Surface duct (documented limit): with the source image weight off the ray model has NO cutoff (difference < 1 dB); the expected below-cutoff loss is tens of dB (no-duct water: ' + f1(noDuct) + ' dB)', limit: true, pass: maxNoImg < 1, info: `largest frequency difference without the image weight ${f2(maxNoImg)} dB` });
  const dir = [60, 100, 150].map(H => inLayer(H, 150, 20, true, [15, 30, 45]));
  checks.push({ name: 'Surface duct: at a fixed 150 Hz (source 20 m, receivers 15/30/45 m) the deeper layer gives the lower TL (direction right; the size is far too small, see the limit above)', pass: dir[0] > dir[1] && dir[1] > dir[2], info: `60 / 100 / 150 m layer: ${dir.map(f1).join(' / ')} dB (cutoffs ${fcs.map(x => x.toFixed(0)).join(' / ')} Hz: the 60 m and 100 m layers are below cutoff at 150 Hz)` });
  const vw = validityWarnings({ fHz: 150, minDepth: 2000, zs: 20, sigmaDB: 6, sld: 60 }), vw2 = validityWarnings({ fHz: 1500, minDepth: 2000, zs: 20, sigmaDB: 6, sld: 60 });
  checks.push({ name: 'Surface duct: validity card warns below the cutoff (150 Hz in a 60 m layer) and is silent well above it (1.5 kHz)', pass: vw.some(w => w.level === 'warn' && /Surface duct/.test(w.text)) && !vw2.some(w => /Surface duct/.test(w.text)) });
  return { id: 'e', title: 'Surface duct (mixed-layer cutoff frequency)', checks,
    setup: 'Mixed layer with the isothermal gradient +0.0163 1/s from 1500 m/s at the surface down to H = 60, 100 or 150 m, then -0.05 1/s; 2000 m deep with an absorbing seabed, calm sea, no absorption. Source at H/2, receivers at H/4, H/2, 3H/4, 22-44 kyd, Draft fan. Frequencies fc/4 and 4 fc.',
    reference: 'Lowest-mode cutoff from the WKB condition for a linear-gradient layer under a pressure-release surface: lambda_max = (16/9) sqrt(2 g / c0) H^1.5 = 8.3e-3 H^1.5 m for g = 0.0163 1/s, the classic textbook form (Urick, Principles of Underwater Sound, 3rd ed., ch. 6: lambda_max = 8.23e-3 H^1.5; recalled, not re-checked. Independent check 2026-12-01: a 1992 NUSC surface-duct report, DTIC ADA247257, gives lambda_max(ft) = 0.0047 H(ft)^1.5, which is 8.5e-3 H^1.5 in metres, within 3 % of the constant used). Below cutoff the duct does not trap: in-layer TL tends to the no-duct value.',
    model: `In-layer TL fc/4 minus 4 fc: ${rows.map(r => `${r[0]} m ${r[4]} dB`).join(', ')} (with the image weight off: ${rows.map(r => r[5]).join(', ')} dB). No-duct reference water: ${f1(noDuct)} dB.`,
    tolerance: '>= 5 dB worse below cutoff; layer-depth direction right; documented limit: no cutoff without the image weight (< 1 dB); validity warning fires',
    meaning: 'A surface duct only works above its cutoff frequency (about 100 Hz for a 150 m layer, 400 Hz for 60 m). The ray model shows part of the loss below cutoff (6-9 dB, through the near-surface source effect), but not the leakage itself, so below or near the cutoff in-layer ranges are optimistic. The Section now warns when the sonar frequency is below or near the cutoff of the current layer.',
    known: { what: 'No surface-duct cutoff in ray theory', size: `below cutoff the model is optimistic by roughly ${f1(noDuct - Math.max(...rows.map(r => +r[2])))} dB or less in the layer at 22-44 kyd (between the model and the no-duct value); only 6-9 dB of the expected loss appears`, why: 'ray theory has no frequency cutoff; a full fix needs a mode or parabolic-equation model. Mitigated by a new validity warning (validity.js, sld argument)' },
    tables: [{ head: ['layer H (m)', 'cutoff fc (Hz)', 'TL at fc/4 (dB)', 'TL at 4 fc (dB)', 'difference (dB)', 'difference, image weight off (dB)'], rows }],
    plots: [] };
}

function caseF() {
  // (f) reciprocity on a range-dependent case: front + sloping terrain, through the Section's job (computeFieldJob)
  const checks = [], A = oceanOf('midlatSummer'), B = oceanOf('midlatWinter'), q = RC_QUALITY.standard;
  const step = 100, depthAt = r => 1500 + 1200 * Math.tanh((r - 22000) / 6000) - 400 * Math.exp(-0.5 * ((r - 34000) / 2500) ** 2);
  const job = (zs, prof, ocean, rangeDep, rmax) => computeFieldJob({ ocean, bathy: { ...DEFAULT_BATHY, type: 'sampled', profile: prof, profileStep: step, bottomType: 'silt', bottomExtraLoss: 0 }, rangeDep, rmax, fHz: 1000, windMS: 5, zs, q, beamV: 360, tilt: 0, shadowFloor: 30, rays: false }).field;
  const Rs = [16000, 23000, 30000, 37000, 44000], lit = [], shadow = [], rows = [];
  for (const [za, zb] of [[50, 200], [100, 400], [30, 250]]) {
    const n = Math.ceil(50000 / step) + 1, prof = []; for (let i = 0; i < n; i++) prof.push(depthAt(i * step));
    const fwd = job(za, prof, A, { enabled: true, mode: 'front', center: 25000, width: 8000, far: B }, 46000);
    for (const R of Rs) {
      const m = Math.ceil((R + 2000) / step) + 1, pm = []; for (let i = 0; i < m; i++) pm.push(depthAt(Math.max(0, R - i * step)));
      const rev = job(zb, pm, B, { enabled: true, mode: 'front', center: R - 25000, width: 8000, far: A }, R + 1000);
      const t1 = sampleTL(fwd, R, zb), t2 = sampleTL(rev, R, za);
      // weak zone: either direction more than 10 dB below spherical spreading (shadow / leakage levels made by beam spreading and the shadow floor)
      const sph = 20 * Math.log10(R), sh = Math.max(t1, t2) > sph + 10;
      (sh ? shadow : lit).push(Math.abs(t1 - t2)); rows.push([`${za} m -> ${zb} m`, f1(kyd(R)), f1(t1), f1(t2), f1(t1 - t2), sh ? 'weak' : 'strong']);
    }
  }
  const s = stat(lit), sh = shadow.length ? stat(shadow) : { med: 0, max: 0 };
  checks.push({ name: 'Reciprocity with a front and sloping terrain (Standard), strong arrivals (both directions within 10 dB of spherical spreading): median |TL(A->B) - TL(B->A)| < 1.5 dB, p90 < 3.5 dB', pass: lit.length >= 6 && s.med < 1.5 && s.p90 < 3.5, info: `median ${f2(s.med)}, p90 ${f2(s.p90)}, max ${f2(s.max)} dB over ${lit.length} pairs` });
  const big = rows.filter(r => Math.abs(+r[4]) > 6);
  checks.push({ name: 'Reciprocity (documented limit): every disagreement above 6 dB lies in a weak zone (one direction > 10 dB below spherical spreading)', limit: true, pass: big.every(r => r[5] === 'weak'), info: shadow.length ? `${shadow.length} weak-zone pairs: median ${f2(sh.med)}, max ${f2(sh.max)} dB` : 'no weak-zone pairs' });
  return { id: 'f', title: 'Reciprocity (range-dependent: front and terrain)', checks,
    setup: 'Through the Section\'s field job (computeFieldJob, Standard): summer water with a 8.7 kyd wide front to winter water centred at 27 kyd, seabed deepening from about 300 m at the source end over a slope to 2700 m, with a 400 m high bank at 37 kyd, silt, wind 5 m/s, 1 kHz. Depth pairs 50/200, 100/400 and 30/250 m, ranges 17-48 kyd. The reverse run mirrors the whole section about the receiver.',
    reference: 'Acoustic reciprocity: TL(source A, receiver B) = TL(source B, receiver A) for a point source in any fluid medium (Helmholtz equation). Tolerance as the existing range-independent test (tests/validation.test.mjs).',
    model: `strong arrivals: median ${f2(s.med)} dB, p90 ${f2(s.p90)} dB, max ${f2(s.max)} dB over ${lit.length} pairs; weak zones (${shadow.length} pairs): median ${f2(sh.med)}, max ${f2(sh.max)} dB.`,
    tolerance: 'strong arrivals: median < 1.5 dB, p90 < 3.5 dB (single points at the Standard ray count; the range-independent test in tests/validation.test.mjs gets median < 1, p90 < 3 with 6000 rays). Weak zones: reported; any disagreement > 6 dB must be in a weak zone',
    meaning: 'Where sound arrives strongly, swapping who listens and who transmits gives the same loss to within 1-3 dB, even across a front and a slope, so the model is not biased toward one end of a section. In weak (shadow) zones the two directions can differ by 10-27 dB: a shallow source over the shelf "hears" a deep receiver beyond the front far better than the reverse. Both are weak levels made by beam spreading and the shadow floor: read them as "unlikely to detect", never as a number, and be wary of a detection that relies on one.',
    known: { what: 'Weak-zone (shadow) levels are not reciprocal', size: shadow.length ? `up to ${f1(sh.max)} dB between directions where one direction is more than 10 dB below spherical spreading (shallow source over the shelf vs deep receiver beyond the front)` : 'none in this set', why: 'beam spreading (wide hat beams near caustics) and the fixed shadow floor stand in for diffraction; documented in MODEL_CARD.md' },
    tables: [{ head: ['depths', 'range (kyd)', 'TL A->B (dB)', 'TL B->A (dB)', 'difference (dB)', 'zone'], rows }], plots: [] };
}

function caseG() {
  // (g) bottom loss: shallow water, hard vs soft seabed
  const checks = [], D = 100, zs = 30, f = 1000, types = ['rock', 'gravel', 'coarseSand', 'fineSand', 'silt', 'clay'], rows = [], series = [];
  const errs = [], means = [];
  for (const k of types) {
    const b = BOTTOM_TYPES[k], R2 = th => RM.rayleighR2(th, b.cRatio, b.rho, b.attDBperLambda);
    const F = tlRun(RM.refEnv({ cfun: RM.isoC(1500), depth: D, bottom: k, rmax: 20000 }), { rmax: 20000, zs, fHz: f, nr: 500, nz: 220, nRays: 1500, zmax: D });
    const row = [BOTTOM_TYPES[k].label]; let mm = 0;
    for (const r of [2000, 5000, 10000, 18000]) {
      let im = 0, ir = 0, n = 0;
      for (let rr = r - 500; rr <= r + 500; rr += 50) for (const z of [20, 50, 80]) { im += lin(sampleTL(F, rr, z)); ir += lin(RM.imageSumTL(rr, zs, z, D, R2)); n++; }
      errs.push(Math.abs(db(im / n) - db(ir / n))); row.push(`${f1(db(im / n))} / ${f1(db(ir / n))}`); if (r === 18000) mm = db(im / n);
    }
    rows.push(row); means.push(mm);
    const xs = [], ys = []; for (let r = 500; r <= 19500; r += 250) { let I = 0; for (const z of [20, 50, 80]) I += lin(sampleTL(F, r, z)); xs.push(kyd(r)); ys.push(db(I / 3)); }
    series.push({ label: BOTTOM_TYPES[k].label, xs, ys });
  }
  const s = stat(errs), ordered = means.every((v, i) => i === 0 || v > means[i - 1]);
  checks.push({ name: 'Shallow water 100 m, 1 kHz: model vs incoherent image sum with Rayleigh bottom, every seabed type, 1 km windows: max < 1.5 dB', pass: s.max < 1.5, info: `median ${f2(s.med)}, max ${f2(s.max)} dB` });
  checks.push({ name: 'Seabed ordering at 19.7 kyd: rock < gravel < coarse sand < fine sand < silt < clay (harder seabed, less loss)', pass: ordered, info: means.map(f1).join(' < ') + ' dB' });
  // the same ordering through the Section's job with the app's own water (default ocean)
  const appM = types.map(k => { const F = computeFieldJob({ ocean: JSON.parse(JSON.stringify(DEFAULT_OCEAN)), bathy: { ...DEFAULT_BATHY, type: 'flat', depth: D, bottomType: k, bottomExtraLoss: 0 }, rmax: 20000, fHz: f, windMS: 5, zs, q: RC_QUALITY.draft, beamV: 360, tilt: 0, shadowFloor: 30, rays: false }).field; let I = 0, n = 0; for (let r = 10000; r <= 19000; r += 250) for (const z of [20, 50, 80]) { I += lin(sampleTL(F, r, z)); n++; } return db(I / n); });
  checks.push({ name: 'Same ordering through the Section field job (default water, wind 5 m/s, Draft), 11-21 kyd', pass: appM.every((v, i) => i === 0 || v > appM[i - 1]), info: appM.map(f1).join(' < ') + ' dB' });
  return { id: 'g', title: 'Bottom-loss sanity (shallow water, hard vs soft seabed)', checks,
    setup: `Isovelocity water ${D} m deep, calm sea, ${f} Hz, source ${zs} m, receivers 20/50/80 m, 1 km range windows at 2.2, 5.5, 10.9 and 19.7 kyd; the six seabed presets (Hamilton-based table) with no extra loss. Also the default ocean through the Section job.`,
    reference: 'Incoherent image-source sum (pressure-release surface, flat fluid seabed) with the plane-wave Rayleigh reflection coefficient of a fluid half-space (with attenuation), both written independently in tools/refmodels.mjs. Physics: a faster, denser seabed has a larger critical angle and reflects more energy, so TL increases from rock to clay.',
    model: `max |model - reference| ${f2(s.max)} dB; TL at 19.7 kyd ${means.map(f1).join(' / ')} dB (rock ... clay).`,
    tolerance: 'max 1.5 dB per window; strict ordering',
    meaning: 'The seabed setting does what it should: a hard seabed gives long shallow-water ranges, mud gives short ones, and the size of the difference matches plane-wave reflection physics. What the presets do not guarantee is that a real seabed matches its label.',
    tables: [{ head: ['seabed', '2.2 kyd model / ref', '5.5 kyd', '10.9 kyd', '19.7 kyd'], rows }],
    plots: [{ file: 'g_bottoms.png', title: 'Shallow water 100 m, 1 kHz, depth-averaged TL by seabed', x: 'Range (kyd)', y: 'TL (dB)', invert: true, series }] };
}

function caseH() {
  // (h) frequency sweep: band average = power average of the single-frequency fields
  const checks = [], ocean = oceanOf('midlatWinter');
  const fr = fqResolve({ mode: 'sweep', start: 1000, stop: 4000, n: 3, scale: 'log' }, 3000).freqs;
  const fields = fr.map(f => computeFieldJob({ ocean, bathy: { ...DEFAULT_BATHY }, rmax: 30000, fHz: f, windMS: 5, zs: 60, q: RC_QUALITY.draft, beamV: 360, tilt: 0, shadowFloor: 30, rays: false }).field);
  const band = fqBandField(fields);
  let worst = 0, inside = true;
  for (let i = 0; i < band.TL.length; i += 7) {
    let s = 0; for (const F of fields) s += lin(F.TL[i]);
    const ref = db(s / fields.length); worst = Math.max(worst, Math.abs(band.TL[i] - ref));
    const lo = Math.min(...fields.map(F => F.TL[i])), hi = Math.max(...fields.map(F => F.TL[i])); if (band.TL[i] < lo - 1e-3 || band.TL[i] > hi + 1e-3) inside = false;
  }
  checks.push({ name: `Band average of ${fr.join(', ')} Hz equals -10 log10(mean 10^(-TL/10)) of the single fields (< 0.001 dB)`, pass: worst < 1e-3, info: `max ${worst.toExponential(1)} dB` });
  checks.push({ name: 'Band average lies between the best and worst single frequency everywhere', pass: inside });
  const again = computeFieldJob({ ocean, bathy: { ...DEFAULT_BATHY }, rmax: 30000, fHz: fr[1], windMS: 5, zs: 60, q: RC_QUALITY.draft, beamV: 360, tilt: 0, shadowFloor: 30, rays: false }).field;
  checks.push({ name: 'A single frequency of the sweep is bit-identical to the same frequency computed alone (deterministic)', pass: again.TL.every((v, i) => v === fields[1].TL[i]) });
  return { id: 'h', title: 'Frequency sweep (band average)', checks,
    setup: `Winter water (150 m duct), 3000 m silt, wind 5 m/s, source 60 m, 0-33 kyd, Draft. Log sweep 1-4 kHz, 3 points (${fr.join(', ')} Hz), through the Section field job and freqset.js.`,
    reference: 'Incoherent band average: intensity mean over the band, TL_band = -10 log10( (1/N) sum 10^(-TL_k/10) ) (the definition the Section states).',
    model: `max difference ${worst.toExponential(1)} dB.`,
    tolerance: '< 0.001 dB; bounded by the singles; deterministic',
    meaning: 'The "band average" view is an honest power average of the single frequencies, not an average of decibels, and the same frequency always gives the same field.',
    plots: [] };
}

// Assumptions and limits per acoustics mode (report table).
export const RC_LIMITS = [
  ['Section field, Standard / Fine (full)', '>= 100 Hz in deep water; shallow water from about 7 trapped modes (f >= 7 x 1500 / (2 D sqrt(1 - (c/cb)^2)), e.g. >= 100 Hz in 100 m over sand); source >= 2 wavelengths deep for the far field; surface duct only above its cutoff (8.3e-3 H^1.5 m wavelength)', '2-D range-depth, incoherent rays: averages, not interference; shadow zones filled by a fixed floor 30 dB below spherical spreading; no mode cutoff; no out-of-plane effects', 'a, b, c, d, e, f, g'],
  ['Section field, Draft (fast first pass)', 'as Standard', 'fewer rays: same averages (cases a, b, c, d within the same tolerances), noisier single points', 'a, b, c, d'],
  ['Frequency sweep / list, band average', 'each frequency as above', 'incoherent power average over the listed frequencies only (not a continuous band integral)', 'h'],
  ['Engagement full physics', 'as Section Draft with a 75-100 m ray step (EP_QUALITY)', 'same ray engine; coarser grid; validated separately in tests/engagephysics.test.mjs', '(engine shared)'],
  ['Engagement / Planner fast acoustics', 'screening only', 'simplified range-law model, not the ray engine; not covered by this reference set', '-'],
];

export function runReferenceCases({ only = null, log = null } = {}) {
  const all = { a: caseA, b: caseB, c: caseC, d: caseD, e: caseE, f: caseF, g: caseG, h: caseH }, cases = [];
  const t0 = Date.now();
  for (const [id, fn] of Object.entries(all)) {
    if (only && !only.includes(id)) continue;
    const t = Date.now(), c = fn(); c.ms = Date.now() - t; c.pass = c.checks.every(k => k.pass); cases.push(c);
    if (log) log(c);
  }
  return { cases, ms: Date.now() - t0 };
}
