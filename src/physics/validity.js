// Model-validity warnings: pure function, no DOM. Each rule says what it is based on:
//  'measured'  = quantified against Bellhop (C++ port) in tools/bh_compare.mjs (tests/golden/bellhop_compare_*.json) or the v63 reference set (tests/reference.test.mjs)
//  'rule'      = textbook rule of thumb, NOT verified by this project
//  'untested'  = the situation has not been compared with a reference model yet

/**
 * v69: far-field surface-image error (dB, + = model too loud) for a target shallower than the sonar inside the top grid row. Since v69 the model
 * applies the image (Lloyd) weight at the shallower end, sonar or target, and matches the coherent 40 log r far field (docs/VALIDATION_REPORT.md case b);
 * but a cell above the source takes the weight of its row's CENTRE depth, so a target at zt inside the top row (centre rowM / 2) reads
 * 20 log10((rowM / 2) / zt) too loud where the coherent far field applies (beyond about 2 k zs (rowM / 2) / pi). Measured 10.6 dB vs 10.65 predicted
 * (2 m target, 13.6 m rows). Returns { db, fromM } or null when it does not apply.
 */
export function gridRowImageErrorDB(zt, zs, rowM, fHz = 1500, c = 1500) {
  const zc = rowM / 2;
  if (!(zt > 0) || !(rowM > 0) || zt >= zs || zt >= zc) return null;
  const k = 2 * Math.PI * fHz / c;
  return { db: 20 * Math.log10(zc / zt), fromM: 2 * k * zs * zc / Math.PI };
}
// v67 model-limit map. Bit 1 (VL_SHADOW): the ray field carries no more energy than the shadow-zone floor that computeTL adds (TL within marginDB of
// floor + 20 log r + alpha r), so the level shown there is the assumed leakage, not a calculation; the v63 reference case f measured up to 27 dB
// non-reciprocity in such cells (strong arrivals: median 1.4 dB). Bit 2 (VL_IMAGE) marked the near-surface far-field image error up to v68; v69 fixed
// that in the model (physics/tl.js), so no cell carries it now (the bit is kept for the drawing code and saved masks).
export const VL_SHADOW = 1, VL_IMAGE = 2;
export function modelLimitMask(field, { aS = 0, shadowFloorDB = 30, zs = 0, fHz = 1000, sld = 0, c = 1500, marginDB = 3, bottomDepth = null }) {
  const { nr, nz, dr, dz, TL } = field, mask = new Uint8Array(nr * nz);
  let nShadow = 0, nImage = 0, nWet = 0;
  for (let j = 0; j < nr; j++) {
    const r = (j + 0.5) * dr, fl = shadowFloorDB + 20 * Math.log10(Math.max(r, 1)) + aS * r - marginDB, zb = bottomDepth ? bottomDepth(r) : Infinity;
    for (let i = 0; i < nz; i++) {
      const z = (i + 0.5) * dz;
      if (z > zb) continue;
      nWet++;
      const k = i * nr + j;
      if (j > 0 && TL[k] >= fl) { mask[k] = VL_SHADOW; nShadow++; continue; }
    }
  }
  return { mask, nr, nz, dr, dz, nShadow, nImage, nWet };
}
/** Range spans (m, [a, b]) at depth z where the mask has `bit`, at least minCells long. */
export function limitSpansAt(lim, z, bit = VL_SHADOW, minCells = 2) {
  if (!lim) return [];
  const i = Math.min(lim.nz - 1, Math.max(0, Math.floor(z / lim.dz))), out = [];
  let a = -1;
  for (let j = 0; j <= lim.nr; j++) {
    const on = j < lim.nr && (lim.mask[i * lim.nr + j] & bit);
    if (on && a < 0) a = j;
    if (!on && a >= 0) { if (j - a >= minCells) out.push([a * lim.dr, j * lim.dr]); a = -1; }
  }
  return out;
}
export function validityWarnings({ fHz, minDepth, zs, bathyType = 'flat', sigmaDB, c = 1500, windMS = 0, cRatio = 0, beamV = 360, DI = null, reverb = false, sld = 0, zt = 0, rmax = 0, shadowSpans = null, shadowFloorDB = 30, detEdges = [], cellM = 0, rowM = 0 }) {
  const out = [], lam = c / Math.max(fHz, 1), dl = minDepth / lam;
  // Number of trapped modes of an equivalent Pekeris waveguide (isovelocity, fluid seabed): N ~ (2 D f / c) sqrt(1 - (c/cb)^2).
  // Measured against exact normal modes (tools/bh_pekeris.mjs, tests/golden/pekeris_2026-10-16.json): 3 modes -> median 2-4 dB, p90 8-9 dB;
  // 6 modes -> p90 ~2.6 dB, max 8.6; 10 modes -> p90 1.6; >=18 modes -> p90 <= 1.6 dB (mostly <0.8).
  if (cRatio > 1) {
    const N = 2 * minDepth * fHz / c * Math.sqrt(1 - 1 / (cRatio * cRatio));
    if (N < 5) out.push({ level: 'warn', basis: 'measured', text: `Only about ${N.toFixed(0)} trapped modes at the shallowest water: ray theory is poor here (against exact normal modes: median error 2-4 dB, 90th percentile 8-9 dB at 3 modes).` });
    else if (N < 10) out.push({ level: 'caution', basis: 'measured', text: `About ${N.toFixed(0)} trapped modes at the shallowest water: ray theory is marginal (against exact normal modes: 90th percentile about 2.6 dB, worst about 9 dB at 6 modes).` });
  } else if (dl < 10) out.push({ level: 'warn', basis: 'rule', text: `Water is only ${dl.toFixed(0)} wavelengths deep at its shallowest and the seabed is not a reflecting fluid: ray theory is likely unreliable (rule of thumb, not verified).` });
  else if (dl < 30) out.push({ level: 'caution', basis: 'rule', text: `Water is ${dl.toFixed(0)} wavelengths deep at its shallowest: ray results may be poor (rule of thumb, not verified).` });
  if (zs < 2 * lam) out.push({ level: 'caution', basis: 'measured', text: `Source is only ${(zs / lam).toFixed(1)} wavelengths deep: the app applies a surface-image (Lloyd mirror) weight at the shallower end (sonar or target), which matches the coherent image solution near and far (reference case b: within 1 dB to 21 kyd) and against coherent Bellhop cut the error from 6-19 dB too loud to typically 0.5-4 dB (it can over-correct by a few dB at low frequency where few modes propagate).` });
  // v69: the far-field image fall-off is now modelled at both ends; what remains is a target above the sonar inside the top grid row
  // (gridRowImageErrorDB; docs/VALIDATION_REPORT.md case b, documented limit).
  const gr = gridRowImageErrorDB(zt, zs, rowM, fHz, c);
  if (gr && gr.db >= 3 && (!rmax || gr.fromM < rmax)) out.push({ level: 'caution', basis: 'measured', text: `Target (${Math.round(zt)} m) is shallower than the sonar and inside the top row of the picture (0-${Math.round(rowM)} m): its surface interference is computed for the row centre (${(rowM / 2).toFixed(1)} m), so beyond about ${(gr.fromM / 914.4).toFixed(1)} kyd it reads ${gr.db.toFixed(0)} dB too loud. Rows are the deepest water in the section divided by the resolution's row count: Fine resolution or a shorter section in shallower water makes them thinner.` });
  // v67 shadow zones and reciprocity (docs/VALIDATION_REPORT.md case f): only when the target depth crosses a shadow span of real size.
  if (shadowSpans && shadowSpans.length && rmax > 0) {
    const tot = shadowSpans.reduce((s0, [a, b]) => s0 + b - a, 0);
    if (tot >= 0.02 * rmax) {
      const ky = m => (m / 914.4).toFixed(1), list = shadowSpans.slice(0, 3).map(([a, b]) => `${ky(a)}-${ky(b)}`).join(', ') + (shadowSpans.length > 3 ? ` and ${shadowSpans.length - 3} more` : '');
      const tol = Math.max(0.01 * rmax, 2 * cellM);
      const edges = [...new Set((detEdges || []).filter(e => e > 0 && shadowSpans.some(([a, b]) => Math.abs(e - a) <= tol || Math.abs(e - b) <= tol)).map(ky))];
      out.push({ level: 'caution', basis: 'measured', text: `Shadow zone at the target depth (${Math.round(zt)} m) from ${list} kyd: no ray reaches it, so the level there is the assumed leakage (${Math.round(shadowFloorDB)} dB below spherical spreading), not a calculation. Ray results in and near shadow zones are also not reciprocal (reference test: up to 27 dB between the two directions; 1.4 dB median on strong paths), so 1-way and 2-way levels there are uncertain ("Check both directions" below the card measures it for this picture).${edges.length ? ` Detection-zone edges at ${edges.join(', ')} kyd fall on a shadow boundary: treat them as approximate.` : ''} Hatched on the plot when "Model limits" is on.` });
    }
  }
  if (windMS >= 8 && fHz >= 1000) out.push({ level: 'caution', basis: 'untested', text: `Wind ${windMS} m/s at ${fHz} Hz: sea-surface loss uses a simple rough-surface reflection formula (coherent loss only, no bubble or scattering effects). Our ray tracer applies it consistently (matches Bellhop given the same loss), but the formula itself has not been checked against measurements and may be large in error at high wind and frequency.` });
  // A vertical beam of width W (omni in azimuth) has DI of about 10 log10(2 / W[rad]); a total DI below that is physically impossible.
  if (DI !== null && beamV > 0 && beamV < 180) { const DImin = 10 * Math.log10(2 / (beamV * Math.PI / 180)); if (DI < DImin - 0.5) out.push({ level: 'caution', basis: 'rule', text: `Directivity index ${DI} dB is below the ${DImin.toFixed(1)} dB that a ${beamV} degree vertical beam alone would give: set the vertical beamwidth to 360 for an omni sonar, or raise DI. Beam and DI are separate inputs and are not linked.` }); }
  // Surface-duct cutoff (v63, tools/refmodels.mjs ductCutoffHz; docs/VALIDATION_REPORT.md case e): lowest trapped mode of a mixed layer of depth H with the
  // isothermal pressure gradient (0.0163 1/s): lambda_max = 8.3e-3 H^1.5 m (WKB; Urick's textbook form). Ray theory has no cutoff, so below it the model keeps trapping.
  if (sld >= 10 && sld < minDepth) {
    const fc = c / (8.3e-3 * Math.pow(sld, 1.5));
    if (fHz < fc) out.push({ level: 'warn', basis: 'rule', text: `Surface duct about ${Math.round(sld)} m deep traps sound only above roughly ${Math.round(fc)} Hz (approximate cutoff formula). At ${Math.round(fHz)} Hz real sound leaks out of the layer, but the ray model still traps it: in-layer ranges are optimistic (reference test: about 6-9 dB of the expected loss is shown, the rest is missing).` });
    else if (fHz < 2 * fc) out.push({ level: 'caution', basis: 'rule', text: `Surface duct about ${Math.round(sld)} m deep is near its cutoff (roughly ${Math.round(fc)} Hz): leakage out of the layer is underestimated by the ray model, so in-layer ranges may be optimistic.` });
  }
  if (fHz < 100) out.push({ level: 'caution', basis: 'untested', text: 'Below 100 Hz: diffraction dominates, ray theory not compared with a reference model.' });
  if (bathyType !== 'flat') out.push({ level: 'caution', basis: 'untested', text: `Sloping or shoaling bottom (${bathyType}): ray TL agrees with Bellhop (0.1-0.6 dB median on slopes tested, ~5.8 dB p90 in a seamount shadow), but steep slopes with mode coupling have NOT been checked against a coupled-mode or parabolic-equation reference, and gentle slopes only against adiabatic theory in few-mode cases.` });
  if (sigmaDB < 3) out.push({ level: 'caution', basis: 'measured', text: `Level uncertainty below 3 dB understates interference: against a full-wave-style model the point TL scatter was about 3 dB median, 9 dB at the 90th percentile.` });
  // Reverberation (active only). Surface backscatter is the Chapman-Harris empirical fit, stated for 400-6400 Hz and grazing angles below 40 deg; our code
  // clamps the frequency to that band (so the level is frozen at the band edge outside it) but does NOT limit the angle. Bottom (Lambert, mu by type) and
  // volume (Sv) constants are typical literature values entered without a source check; no independent reverberation reference has been run.
  if (reverb) {
    if (fHz < 400 || fHz > 6400) out.push({ level: 'caution', basis: 'rule', text: `Reverberation at ${fHz} Hz: the surface backscatter fit covers only 400-6400 Hz, so the model holds its value from the nearest band edge; surface reverberation here is an extrapolation.` });
    if (windMS < 2) out.push({ level: 'caution', basis: 'rule', text: `Wind ${windMS} m/s: the surface backscatter fit is floored at 1 knot; very calm seas (and bubble-free surfaces) are not represented well.` });
    out.push({ level: 'caution', basis: 'untested', text: 'Reverberation: surface backscatter is only specified for grazing angles under 40 degrees (steeper returns, mainly at short range from a deep sonar, are extrapolated), and the bottom/volume scattering constants are unsourced literature-typical values. Treat reverberation-limited ranges as indicative; no independent reference has been compared.' });
  }
  out.push({ level: 'info', basis: 'measured', text: 'Rays give the average level well (within about 1.5 dB median of Bellhop averaged over about 500 m), but no interference fringes. Measured in 3000 m deep flat water, 200 Hz-1 kHz, vacuum-like surface.' });
  return out;
}

