# Propagation model: reference validation report

Generated 2026-12-01 15:12 UTC by `node tools/reference_report.mjs` (model run time 64 s). The same cases and tolerances run on every test run as `tests/reference.test.mjs`.
**Result: ALL CASES PASS** (42 of 42 checks).

What is tested: the app's own propagation engine, the one the Section view runs (`src/physics/tl.js` computeTL through `src/physics/job.js` computeFieldJob), at the Section's **Draft** quality (600 rays, the fast first pass) and **Standard** quality (1500 rays, the default final field). Each reference is computed independently in `tools/refmodels.mjs` (closed forms, an exact Pekeris normal-mode solver, Snell-law ray integrals, published absorption formulas); nothing in the references calls the app's ray tracer. No external model output (BELLHOP/KRAKEN) is used here: the earlier BELLHOP comparisons are in MODEL_CARD.md.

How to read it: a **[limit]** check does not claim agreement. It tests a documented limit of the model: that the limit is the size we say it is, and that the app warns about it. Display units: ranges in kiloyards (kyd; 1 kyd = 914.4 m), depths in metres. Where the literature gives km, both are shown.

## Summary

| Case | Verdict | Key result | Tolerance |
|---|---|---|---|
| (a) Isovelocity deep water, free field (spherical spreading + absorption) | PASS | Worst \|difference\| 0.27 dB over all frequencies and both qualities; median 0.02 dB. | median < 0.3 dB, max < 1 dB; alpha within 5 % of Ainslie-McColm |
| (b) Lloyd's mirror (isovelocity half-space, pressure-release surface) | PASS | Nulls reproduced; between nulls within about 1 dB. Far field now follows the coherent 40 log r (slope 39.2 dB/decade; -0.2 dB at 10.9 kyd and -0.4 dB at 20.8 kyd from it), in both directions. Remaining limit: a receiver above the source inside the top grid row is computed at the row centre (measured 10.6 dB too loud far out for 2 m in 13.6 m rows, as predicted). | nulls within 10 %; between nulls median < 1 dB, p90 < 2.5 dB; far field vs coherent median < 1 dB, max < 2 dB (both directions); slope 36-44 dB/decade; documented limit within 1 dB of its formula |
| (c) Pekeris waveguide (isovelocity water over a fluid half-space) | PASS | Range-averaged per-depth / depth-averaged worst errors: 25 Hz standard: 0.86 / 0.51 dB (2 modes); 50 Hz standard: 1.17 / 0.21 dB (4 modes); 100 Hz standard: 1.26 / 0.26 dB (7 modes); 500 Hz standard: 1.89 / 0.32 dB (37 modes); 500 Hz draft: 1.86 / 0.30 dB (37 modes). | >= 7 modes: every depth within 3 dB (1 km range windows), depth-averaged within 1 dB. < 7 modes: depth-averaged within 1 dB and a validity warning (per-depth shapes are not expected from rays). |
| (d) Munk canonical deep-water profile (convergence zone, shadow zone) | PASS | First CZ at 62.1 km = 67.9 kyd (Standard), 62.5 km (Draft); Snell-law span 60.9-61.9 km. CZ TL 72.6 dB. | CZ range within 2.5 km of the Snell-law span and within 55-65 km; shadow >= 20 dB below spherical spreading and >= 30 dB worse than the CZ |
| (e) Surface duct (mixed-layer cutoff frequency) | PASS | In-layer TL fc/4 minus 4 fc: 60 m 14.0 dB, 100 m 13.2 dB, 150 m 13.7 dB (with the image weight off: 0.0, 0.0, 0.0 dB). No-duct reference water: 119.0 dB. | >= 5 dB worse below cutoff; layer-depth direction right; documented limit: no cutoff without the image weight (< 1 dB); validity warning fires |
| (f) Reciprocity (range-dependent: front and terrain) | PASS | strong arrivals: median 1.45 dB, p90 3.39 dB, max 3.39 dB over 8 pairs; weak zones (7 pairs): median 20.19, max 26.88 dB. | strong arrivals: median < 1.5 dB, p90 < 3.5 dB (single points at the Standard ray count; the range-independent test in tests/validation.test.mjs gets median < 1, p90 < 3 with 6000 rays). Weak zones: reported; any disagreement > 6 dB must be in a weak zone |
| (g) Bottom-loss sanity (shallow water, hard vs soft seabed) | PASS | max \|model - reference\| 0.49 dB; TL at 19.7 kyd 59.0 / 65.5 / 67.9 / 68.6 / 70.4 / 77.0 dB (rock ... clay). | max 1.5 dB per window; strict ordering |
| (h) Frequency sweep (band average) | PASS | max difference 3.8e-6 dB. | < 0.001 dB; bounded by the singles; deterministic |

## Known issues found by this set

| Case | Issue | Size | Cause / status |
|---|---|---|---|
| (b) | Receiver shallower than the source inside the top grid row | 10.6 dB too loud far out for a 2 m receiver in 13.6 m rows (3000 m plot depth, Standard); 20 log10(row centre / depth) in general | the receiver-side image weight is evaluated at the centre depth of each grid row |
| (c) | Ray model has no mode cutoff and no mode shapes | at 2 modes per-depth error up to 0.86 dB; below cutoff the model shows ducted TL (71.7 dB at 10.9 kyd) where none should propagate | ray theory (documented; validity card warns below 5 trapped modes) |
| (e) | No surface-duct cutoff in ray theory | below cutoff the model is optimistic by roughly 29.6 dB or less in the layer at 22-44 kyd (between the model and the no-duct value); only 6-9 dB of the expected loss appears | ray theory has no frequency cutoff; a full fix needs a mode or parabolic-equation model. Mitigated by a new validity warning (validity.js, sld argument) |
| (f) | Weak-zone (shadow) levels are not reciprocal | up to 26.9 dB between directions where one direction is more than 10 dB below spherical spreading (shallow source over the shelf vs deep receiver beyond the front) | beam spreading (wide hat beams near caustics) and the fixed shadow floor stand in for diffraction; documented in MODEL_CARD.md |
| (c) | FIXED in v63: beam tails outside the water were lost | before the fix, TL in 100 m water drifted too high with range: +1.1 dB at 21.9 kyd (Standard), +2.2 dB (Draft), growing with range; near-surface and near-seabed cells up to ~3 dB too quiet | tl.js now folds the part of each beam above the surface / below the seabed back into the water with that boundary's reflection loss (method of images). After the fix the Pekeris error is 0.4 dB at every range and the same for Draft, Standard and Fine. opts.foldBeams === false gives the old deposit. Since v65 the fix is on everywhere: the Section (computeFieldJob), Engagement and Planner full physics (engagePhysics.js). The BELLHOP numbers in MODEL_CARD.md predate this change (BELLHOP was not available to re-run). |


## (a) Isovelocity deep water, free field (spherical spreading + absorption): PASS

**Setup.** c = 1500 m/s everywhere, water 10 000 m deep, source and receivers near 5000 m, rays limited to +/-30 deg so no boundary path arrives (free field). Range 1-15 kyd, receivers at the source depth and 800 m above / 1200 m below (slant range, where inside the +/-25 deg cone). 1, 3.5 and 10 kHz, Draft and Standard ray fans.

**Reference.** TL = 20 log10(R) + alpha R / 1000, R slant range (m), alpha in dB/km from Francois & Garrison (1982), the formula the app uses (src/physics/seawater.js absorptionFG) at 4 degC, 35 ppt, 0 m, pH 8. Cross-check of alpha: Ainslie & McColm (1998, JASA 103:1671) simplified closed form of the same physics.

**Model result.** Worst |difference| 0.27 dB over all frequencies and both qualities; median 0.02 dB.

**Tolerance.** median < 0.3 dB, max < 1 dB; alpha within 5 % of Ainslie-McColm

| Check | Result | Numbers |
|---|---|---|
| Absorption: Francois-Garrison (app) within 5 % of the published Ainslie-McColm (1998) closed form, 0.5-30 kHz | PASS | worst 1.9 % |
| Free field 1 kHz, draft: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.02, p90 0.11, max 0.27 dB |
| Free field 3.5 kHz, draft: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.02, p90 0.11, max 0.27 dB |
| Free field 10 kHz, draft: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.02, p90 0.11, max 0.27 dB |
| Free field 1 kHz, standard: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.01, p90 0.06, max 0.20 dB |
| Free field 3.5 kHz, standard: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.01, p90 0.06, max 0.20 dB |
| Free field 10 kHz, standard: \|model - (20 log R + alpha R)\| median < 0.3 dB, max < 1 dB (1-15 kyd) | PASS | median 0.01, p90 0.06, max 0.20 dB |

| f (kHz) | alpha F-G, app (dB/km) | alpha Ainslie-McColm (dB/km) | difference (%) |
|---|---|---|---|
| 0.5 | 0.0251 | 0.0252 | -0.3 |
| 1 | 0.0631 | 0.0639 | -1.2 |
| 3.5 | 0.2217 | 0.2260 | -1.9 |
| 10 | 1.1509 | 1.1709 | -1.7 |
| 30 | 7.6632 | 7.7762 | -1.5 |

![Free field, 10 kHz, receiver at source depth](validation/a_free_field.png)

**What this means for the operator.** Basic spreading and absorption are right: with nothing in the way the model loses exactly what physics says. Any odd result in real water comes from the environment (layers, seabed), not from the arithmetic.

## (b) Lloyd's mirror (isovelocity half-space, pressure-release surface): PASS

**Setup.** c = 1500 m/s, deep water with a fully absorbing seabed (half-space), calm sea. Source 2 m deep (2 wavelengths) at 1500 Hz, receiver 100 m; and the reciprocal (source 100 m, receiver 2 m). Near field 40 m-1.1 kyd (nulls), far field 2-21 kyd.

**Reference.** Coherent image solution p = e^{ikR1}/R1 - e^{ikR2}/R2; nulls where R2 - R1 = n lambda; far field TL = 40 log r - 20 log(2 k zs zr). The app's model is incoherent with an image (Lloyd) weight on each ray: at the source for cells below the source, at the receiver (the ray's angle there) for cells above it. Up to v68 the weight was averaged over a fixed 0.1 rad, which is the 'semi-coherent equivalent' (dotted) that the model used to follow.

**Model result.** Nulls reproduced; between nulls within about 1 dB. Far field now follows the coherent 40 log r (slope 39.2 dB/decade; -0.2 dB at 10.9 kyd and -0.4 dB at 20.8 kyd from it), in both directions. Remaining limit: a receiver above the source inside the top grid row is computed at the row centre (measured 10.6 dB too loud far out for 2 m in 13.6 m rows, as predicted).

**Tolerance.** nulls within 10 %; between nulls median < 1 dB, p90 < 2.5 dB; far field vs coherent median < 1 dB, max < 2 dB (both directions); slope 36-44 dB/decade; documented limit within 1 dB of its formula

| Check | Result | Numbers |
|---|---|---|
| Lloyd mirror, draft: interference nulls (n = 1-3) within 10 % of the analytic ranges | PASS | analytic 387, 173, 88 m; model 388, 172, 89 m |
| Lloyd mirror, draft: coherent TL away from the nulls (40 m-1.1 kyd) median < 1 dB, p90 < 2.5 dB | PASS | median 0.28, p90 0.52 dB |
| Lloyd mirror, draft: far field (2-21 kyd) matches the coherent 40 log r solution, median < 1 dB, max < 2 dB (v69; was 9-15 dB too loud) | PASS | median 0.35, max 1.11 dB |
| Lloyd mirror, draft: reciprocal geometry (source 100 m, receiver 2 m, grid 200 m deep): far field within median 1 dB, max 2 dB (receiver-side image, v69) | PASS | median 0.35, max 1.15 dB |
| Lloyd mirror, standard: interference nulls (n = 1-3) within 10 % of the analytic ranges | PASS | analytic 387, 173, 88 m; model 397, 173, 89 m |
| Lloyd mirror, standard: coherent TL away from the nulls (40 m-1.1 kyd) median < 1 dB, p90 < 2.5 dB | PASS | median 0.26, p90 0.58 dB |
| Lloyd mirror, standard: far field (2-21 kyd) matches the coherent 40 log r solution, median < 1 dB, max < 2 dB (v69; was 9-15 dB too loud) | PASS | median 0.18, max 0.42 dB |
| Lloyd mirror, standard: reciprocal geometry (source 100 m, receiver 2 m, grid 200 m deep): far field within median 1 dB, max 2 dB (receiver-side image, v69) | PASS | median 0.09, max 0.26 dB |
| Lloyd mirror: far-field slope 36-44 dB/decade (coherent 40 log r) | PASS | model 39.2 dB/decade |
| [limit] Lloyd mirror (documented limit): receiver 2 m inside the top grid row (0-13.6 m, 3000 m water): too loud far out by the predicted 20 log(row centre / depth) within 1 dB | PASS | measured median 10.6 dB, predicted 10.7 dB |
| Lloyd mirror, image weight off: fully incoherent two-path sum within 0.5 dB | PASS | max 0.16 dB |

![Lloyd mirror near field (receiver 100 m)](validation/b_lloyd_near.png)

![Lloyd mirror far field](validation/b_lloyd_far.png)

**What this means for the operator.** Close in and far out, the surface interference for a shallow sonar or a shallow target is right: very shallow sources and targets lose the extra 40 log r fall-off at long range, as they should. The one remaining case is a target shallower than the sonar and inside the top row of the picture (row thickness = deepest water / rows: 220 at Standard); the Model validity card says when this applies and by how much.

## (c) Pekeris waveguide (isovelocity water over a fluid half-space): PASS

**Setup.** Water 100 m, c1 = 1500 m/s, density 1000 kg/m3; seabed fluid half-space c2 = 1800 m/s, density 1800 kg/m3, lossless; calm surface, no absorption. Source 50 m; receivers 10, 25, 50, 75, 90 m; 1.1-21.9 kyd. 25, 50, 100, 500 Hz (Standard) and 500 Hz (Draft); 5 Hz below the first-mode cutoff.

**Reference.** Exact normal modes computed in the test (tools/refmodels.mjs pekerisModes: characteristic equation tan(kz D) = -(rho2 kz)/(rho1 gamma) solved by bracketing and bisection; normalisation including the evanescent tail; pressure from Jensen et al., Computational Ocean Acoustics (2nd ed. 2011) eq. 5.14). The incoherent mode sum is the reference for range-averaged TL; the coherent sum is shown for information.

**Model result.** Range-averaged per-depth / depth-averaged worst errors: 25 Hz standard: 0.86 / 0.51 dB (2 modes); 50 Hz standard: 1.17 / 0.21 dB (4 modes); 100 Hz standard: 1.26 / 0.26 dB (7 modes); 500 Hz standard: 1.89 / 0.32 dB (37 modes); 500 Hz draft: 1.86 / 0.30 dB (37 modes).

**Tolerance.** >= 7 modes: every depth within 3 dB (1 km range windows), depth-averaged within 1 dB. < 7 modes: depth-averaged within 1 dB and a validity warning (per-depth shapes are not expected from rays).

| Check | Result | Numbers |
|---|---|---|
| Pekeris reference: root search finds exactly the modes above cutoff f_m = (m - 1/2) c1 c2 / (2 D sqrt(c2^2 - c1^2)) | PASS | mode 1 cutoff 6.78 Hz; modes 5 Hz: 0, 7 Hz: 1, 25 Hz: 2, 50 Hz: 4, 100 Hz: 7, 500 Hz: 37 |
| [limit] Pekeris 25 Hz (2 modes, documented limit): depth-averaged energy still within 1 dB, the validity card warns, and the per-depth error is reported | PASS | per depth max 0.86 dB (mode shapes not reproduced); depth-averaged max 0.51 dB; warning: warn, caution |
| [limit] Pekeris 50 Hz (4 modes, documented limit): depth-averaged energy still within 1 dB, the validity card warns, and the per-depth error is reported | PASS | per depth max 1.17 dB (mode shapes not reproduced); depth-averaged max 0.21 dB; warning: warn, caution |
| Pekeris 100 Hz (7 modes), standard: range-averaged TL (1 km windows, 1.1-21.9 kyd) within 3 dB of the mode solution at every depth; depth-averaged within 1 dB | PASS | per depth median 0.93, max 1.26 dB; depth-averaged max 0.26 dB |
| Pekeris 500 Hz (37 modes), standard: range-averaged TL (1 km windows, 1.1-21.9 kyd) within 3 dB of the mode solution at every depth; depth-averaged within 1 dB | PASS | per depth median 0.19, max 1.89 dB; depth-averaged max 0.32 dB |
| Pekeris 500 Hz single points vs the COHERENT mode sum (information: interference is not modelled) | info | median 3.01, p90 9.40, max 32.17 dB |
| Pekeris 500 Hz (37 modes), draft: range-averaged TL (1 km windows, 1.1-21.9 kyd) within 3 dB of the mode solution at every depth; depth-averaged within 1 dB | PASS | per depth median 0.21, max 1.86 dB; depth-averaged max 0.30 dB |
| [limit] Pekeris below mode-1 cutoff (5 Hz < 6.78 Hz, documented limit): reference has no trapped mode; model still ducts, and the validity card warns | PASS | model TL at 10.9 kyd, 25 m: 71.7 dB (reference: no trapped energy, only leaky paths); warnings: warn, caution, caution, info |

| f (Hz) | quality | modes | depth-averaged max \|err\| (dB) | per-depth median \|err\| (dB) | per-depth max \|err\| (dB) |
|---|---|---|---|---|---|
| 25 | standard | 2 | 0.51 | 0.65 | 0.86 |
| 50 | standard | 4 | 0.21 | 0.41 | 1.17 |
| 100 | standard | 7 | 0.26 | 0.93 | 1.26 |
| 500 | standard | 37 | 0.32 | 0.19 | 1.89 |
| 500 | draft | 37 | 0.30 | 0.21 | 1.86 |

![Pekeris 25 Hz (2 modes), receiver 25 m](validation/c_pekeris_25hz.png)

![Pekeris 500 Hz (37 modes), receiver 25 m](validation/c_pekeris_500hz.png)

**What this means for the operator.** In shallow water the average level the model gives is trustworthy from about 7 trapped modes up (100 Hz in 100 m here). With only a few modes the total energy is right but how it is shared between depths is not: a target near the surface or the seabed can be several dB off (7 dB here at 2 modes). Below the first-mode cutoff real water does not carry sound at all, but the ray model still does: the validity card warns in both cases.

## (d) Munk canonical deep-water profile (convergence zone, shadow zone): PASS

**Setup.** Munk (1974) profile c = 1500 [1 + 0.00737 (eta + e^-eta - 1)], eta = 2 (z - 1300)/1300; 5000 m deep with an absorbing seabed (refracted paths only), calm sea, 1 kHz, no absorption. Source and receiver 100 m. To 109 kyd (100 km).

**Reference.** Snell-law ray integrals computed in the test (tools/refmodels.mjs munkLoopRange: r = integral c / sqrt(cv^2 - c^2) dz over the refracted loop, for every vertex speed between c(100 m) and c(0)). Literature: convergence zones about 55-65 km apart for near-surface source and receiver in the Munk profile (Munk 1974; the Munk-profile ray examples in Jensen et al., Computational Ocean Acoustics, 2nd ed. 2011, ch. 3; values recalled, not re-checked offline).

**Model result.** First CZ at 62.1 km = 67.9 kyd (Standard), 62.5 km (Draft); Snell-law span 60.9-61.9 km. CZ TL 72.6 dB.

**Tolerance.** CZ range within 2.5 km of the Snell-law span and within 55-65 km; shadow >= 20 dB below spherical spreading and >= 30 dB worse than the CZ

| Check | Result | Numbers |
|---|---|---|
| Munk, draft: first convergence zone at 100 m within 2.5 km of the Snell-law span and inside the literature 55-65 km (60-71 kyd) | PASS | model 62.5 km (68.4 kyd); Snell-law refracted paths 60.9-61.9 km, surface-grazing ray 65.4 km |
| Munk, draft: shadow zone 16-60 kyd at 100 m at least 20 dB below spherical spreading and 30 dB worse than the CZ | PASS | shadow excess over spherical >= 30.0 dB; CZ TL 74.6 dB |
| Munk, standard: first convergence zone at 100 m within 2.5 km of the Snell-law span and inside the literature 55-65 km (60-71 kyd) | PASS | model 62.1 km (67.9 kyd); Snell-law refracted paths 60.9-61.9 km, surface-grazing ray 65.4 km |
| Munk, standard: shadow zone 16-60 kyd at 100 m at least 20 dB below spherical spreading and 30 dB worse than the CZ | PASS | shadow excess over spherical >= 30.0 dB; CZ TL 72.6 dB |

![Munk profile, source and receiver 100 m, 1 kHz](validation/d_munk.png)

**What this means for the operator.** Convergence zones and the shadow zone between them come out where physics puts them. The CZ position is good to about 1 km (1 kyd), so a CZ detection annulus can be trusted. The level inside the shadow is a fixed floor (30 dB below spherical spreading), not a calculation: treat shadow-zone detections as unlikely, not as a measured value.

## (e) Surface duct (mixed-layer cutoff frequency): PASS

**Setup.** Mixed layer with the isothermal gradient +0.0163 1/s from 1500 m/s at the surface down to H = 60, 100 or 150 m, then -0.05 1/s; 2000 m deep with an absorbing seabed, calm sea, no absorption. Source at H/2, receivers at H/4, H/2, 3H/4, 22-44 kyd, Draft fan. Frequencies fc/4 and 4 fc.

**Reference.** Lowest-mode cutoff from the WKB condition for a linear-gradient layer under a pressure-release surface: lambda_max = (16/9) sqrt(2 g / c0) H^1.5 = 8.3e-3 H^1.5 m for g = 0.0163 1/s, the classic textbook form (Urick, Principles of Underwater Sound, 3rd ed., ch. 6: lambda_max = 8.23e-3 H^1.5; recalled, not re-checked. Independent check 2026-12-01: a 1992 NUSC surface-duct report, DTIC ADA247257, gives lambda_max(ft) = 0.0047 H(ft)^1.5, which is 8.5e-3 H^1.5 in metres, within 3 % of the constant used). Below cutoff the duct does not trap: in-layer TL tends to the no-duct value.

**Model result.** In-layer TL fc/4 minus 4 fc: 60 m 14.0 dB, 100 m 13.2 dB, 150 m 13.7 dB (with the image weight off: 0.0, 0.0, 0.0 dB). No-duct reference water: 119.0 dB.

**Tolerance.** >= 5 dB worse below cutoff; layer-depth direction right; documented limit: no cutoff without the image weight (< 1 dB); validity warning fires

| Check | Result | Numbers |
|---|---|---|
| Duct cutoff formula: decreases with layer depth as H^-1.5 (reference direction) | PASS | 60 m: 389 Hz, 100 m: 181 Hz, 150 m: 99 Hz |
| Surface duct: in-layer TL (22-44 kyd) at fc/4 is worse than at 4 fc by >= 5 dB for 60, 100 and 150 m layers | PASS | smallest difference 13.2 dB |
| [limit] Surface duct (documented limit): with the source image weight off the ray model has NO cutoff (difference < 1 dB); the expected below-cutoff loss is tens of dB (no-duct water: 119.0 dB) | PASS | largest frequency difference without the image weight 0.00 dB |
| Surface duct: at a fixed 150 Hz (source 20 m, receivers 15/30/45 m) the deeper layer gives the lower TL (direction right; the size is far too small, see the limit above) | PASS | 60 / 100 / 150 m layer: 86.3 / 83.3 / 82.2 dB (cutoffs 389 / 181 / 99 Hz: the 60 m and 100 m layers are below cutoff at 150 Hz) |
| Surface duct: validity card warns below the cutoff (150 Hz in a 60 m layer) and is silent well above it (1.5 kHz) | PASS |  |

| layer H (m) | cutoff fc (Hz) | TL at fc/4 (dB) | TL at 4 fc (dB) | difference (dB) | difference, image weight off (dB) |
|---|---|---|---|---|---|
| 60 | 389 | 88.6 | 74.6 | 14.0 | 0.0 |
| 100 | 181 | 88.2 | 75.1 | 13.2 | 0.0 |
| 150 | 99 | 89.4 | 75.7 | 13.7 | 0.0 |

**What this means for the operator.** A surface duct only works above its cutoff frequency (about 100 Hz for a 150 m layer, 400 Hz for 60 m). The ray model shows part of the loss below cutoff (6-9 dB, through the near-surface source effect), but not the leakage itself, so below or near the cutoff in-layer ranges are optimistic. The Section now warns when the sonar frequency is below or near the cutoff of the current layer.

## (f) Reciprocity (range-dependent: front and terrain): PASS

**Setup.** Through the Section's field job (computeFieldJob, Standard): summer water with a 8.7 kyd wide front to winter water centred at 27 kyd, seabed deepening from about 300 m at the source end over a slope to 2700 m, with a 400 m high bank at 37 kyd, silt, wind 5 m/s, 1 kHz. Depth pairs 50/200, 100/400 and 30/250 m, ranges 17-48 kyd. The reverse run mirrors the whole section about the receiver.

**Reference.** Acoustic reciprocity: TL(source A, receiver B) = TL(source B, receiver A) for a point source in any fluid medium (Helmholtz equation). Tolerance as the existing range-independent test (tests/validation.test.mjs).

**Model result.** strong arrivals: median 1.45 dB, p90 3.39 dB, max 3.39 dB over 8 pairs; weak zones (7 pairs): median 20.19, max 26.88 dB.

**Tolerance.** strong arrivals: median < 1.5 dB, p90 < 3.5 dB (single points at the Standard ray count; the range-independent test in tests/validation.test.mjs gets median < 1, p90 < 3 with 6000 rays). Weak zones: reported; any disagreement > 6 dB must be in a weak zone

| Check | Result | Numbers |
|---|---|---|
| Reciprocity with a front and sloping terrain (Standard), strong arrivals (both directions within 10 dB of spherical spreading): median \|TL(A->B) - TL(B->A)\| < 1.5 dB, p90 < 3.5 dB | PASS | median 1.45, p90 3.39, max 3.39 dB over 8 pairs |
| [limit] Reciprocity (documented limit): every disagreement above 6 dB lies in a weak zone (one direction > 10 dB below spherical spreading) | PASS | 7 weak-zone pairs: median 20.19, max 26.88 dB |

| depths | range (kyd) | TL A->B (dB) | TL B->A (dB) | difference (dB) | zone |
|---|---|---|---|---|---|
| 50 m -> 200 m | 17.5 | 85.5 | 88.2 | -2.7 | strong |
| 50 m -> 200 m | 25.2 | 96.7 | 116.3 | -19.6 | weak |
| 50 m -> 200 m | 32.8 | 101.9 | 121.3 | -19.4 | weak |
| 50 m -> 200 m | 40.5 | 99.7 | 123.5 | -23.9 | weak |
| 50 m -> 200 m | 48.1 | 96.3 | 106.8 | -10.5 | weak |
| 100 m -> 400 m | 17.5 | 76.8 | 76.7 | 0.1 | strong |
| 100 m -> 400 m | 25.2 | 86.5 | 86.9 | -0.4 | strong |
| 100 m -> 400 m | 32.8 | 93.8 | 92.4 | 1.4 | strong |
| 100 m -> 400 m | 40.5 | 89.1 | 87.4 | 1.7 | strong |
| 100 m -> 400 m | 48.1 | 87.4 | 86.8 | 0.5 | strong |
| 30 m -> 250 m | 17.5 | 78.1 | 78.6 | -0.5 | strong |
| 30 m -> 250 m | 25.2 | 96.4 | 118.6 | -22.2 | weak |
| 30 m -> 250 m | 32.8 | 101.1 | 121.3 | -20.2 | weak |
| 30 m -> 250 m | 40.5 | 96.7 | 123.6 | -26.9 | weak |
| 30 m -> 250 m | 48.1 | 95.1 | 98.5 | -3.4 | strong |

**What this means for the operator.** Where sound arrives strongly, swapping who listens and who transmits gives the same loss to within 1-3 dB, even across a front and a slope, so the model is not biased toward one end of a section. In weak (shadow) zones the two directions can differ by 10-27 dB: a shallow source over the shelf "hears" a deep receiver beyond the front far better than the reverse. Both are weak levels made by beam spreading and the shadow floor: read them as "unlikely to detect", never as a number, and be wary of a detection that relies on one.

## (g) Bottom-loss sanity (shallow water, hard vs soft seabed): PASS

**Setup.** Isovelocity water 100 m deep, calm sea, 1000 Hz, source 30 m, receivers 20/50/80 m, 1 km range windows at 2.2, 5.5, 10.9 and 19.7 kyd; the six seabed presets (Hamilton-based table) with no extra loss. Also the default ocean through the Section job.

**Reference.** Incoherent image-source sum (pressure-release surface, flat fluid seabed) with the plane-wave Rayleigh reflection coefficient of a fluid half-space (with attenuation), both written independently in tools/refmodels.mjs. Physics: a faster, denser seabed has a larger critical angle and reflects more energy, so TL increases from rock to clay.

**Model result.** max |model - reference| 0.49 dB; TL at 19.7 kyd 59.0 / 65.5 / 67.9 / 68.6 / 70.4 / 77.0 dB (rock ... clay).

**Tolerance.** max 1.5 dB per window; strict ordering

| Check | Result | Numbers |
|---|---|---|
| Shallow water 100 m, 1 kHz: model vs incoherent image sum with Rayleigh bottom, every seabed type, 1 km windows: max < 1.5 dB | PASS | median 0.07, max 0.49 dB |
| Seabed ordering at 19.7 kyd: rock < gravel < coarse sand < fine sand < silt < clay (harder seabed, less loss) | PASS | 59.0 < 65.5 < 67.9 < 68.6 < 70.4 < 77.0 dB |
| Same ordering through the Section field job (default water, wind 5 m/s, Draft), 11-21 kyd | PASS | 66.0 < 67.0 < 68.2 < 68.7 < 70.6 < 76.7 dB |

| seabed | 2.2 kyd model / ref | 5.5 kyd | 10.9 kyd | 19.7 kyd |
|---|---|---|---|---|
| Rock / basalt | 49.0 / 49.0 | 53.2 / 53.2 | 56.3 / 56.3 | 59.0 / 59.0 |
| Gravel / cobble | 52.3 / 52.4 | 57.4 / 57.5 | 61.6 / 61.7 | 65.5 / 65.6 |
| Coarse sand | 53.7 / 53.7 | 59.3 / 59.3 | 63.8 / 63.9 | 67.9 / 68.0 |
| Fine sand | 54.4 / 54.4 | 60.1 / 60.1 | 64.6 / 64.7 | 68.6 / 68.8 |
| Silt | 56.2 / 56.3 | 62.0 / 62.1 | 66.4 / 66.7 | 70.4 / 70.6 |
| Clay / soft mud | 61.8 / 62.1 | 68.5 / 68.5 | 72.6 / 73.1 | 77.0 / 77.0 |

![Shallow water 100 m, 1 kHz, depth-averaged TL by seabed](validation/g_bottoms.png)

**What this means for the operator.** The seabed setting does what it should: a hard seabed gives long shallow-water ranges, mud gives short ones, and the size of the difference matches plane-wave reflection physics. What the presets do not guarantee is that a real seabed matches its label.

## (h) Frequency sweep (band average): PASS

**Setup.** Winter water (150 m duct), 3000 m silt, wind 5 m/s, source 60 m, 0-33 kyd, Draft. Log sweep 1-4 kHz, 3 points (1000, 2000, 4000 Hz), through the Section field job and freqset.js.

**Reference.** Incoherent band average: intensity mean over the band, TL_band = -10 log10( (1/N) sum 10^(-TL_k/10) ) (the definition the Section states).

**Model result.** max difference 3.8e-6 dB.

**Tolerance.** < 0.001 dB; bounded by the singles; deterministic

| Check | Result | Numbers |
|---|---|---|
| Band average of 1000, 2000, 4000 Hz equals -10 log10(mean 10^(-TL/10)) of the single fields (< 0.001 dB) | PASS | max 3.8e-6 dB |
| Band average lies between the best and worst single frequency everywhere | PASS |  |
| A single frequency of the sweep is bit-identical to the same frequency computed alone (deterministic) | PASS |  |

**What this means for the operator.** The "band average" view is an honest power average of the single frequencies, not an average of decibels, and the same frequency always gives the same field.

## Assumptions and limits by acoustics mode

| Acoustics mode | Valid frequencies and geometries | What it does not do | Cases |
|---|---|---|---|
| Section field, Standard / Fine (full) | >= 100 Hz in deep water; shallow water from about 7 trapped modes (f >= 7 x 1500 / (2 D sqrt(1 - (c/cb)^2)), e.g. >= 100 Hz in 100 m over sand); source >= 2 wavelengths deep for the far field; surface duct only above its cutoff (8.3e-3 H^1.5 m wavelength) | 2-D range-depth, incoherent rays: averages, not interference; shadow zones filled by a fixed floor 30 dB below spherical spreading; no mode cutoff; no out-of-plane effects | a, b, c, d, e, f, g |
| Section field, Draft (fast first pass) | as Standard | fewer rays: same averages (cases a, b, c, d within the same tolerances), noisier single points | a, b, c, d |
| Frequency sweep / list, band average | each frequency as above | incoherent power average over the listed frequencies only (not a continuous band integral) | h |
| Engagement full physics | as Section Draft with a 75-100 m ray step (EP_QUALITY) | same ray engine; coarser grid; validated separately in tests/engagephysics.test.mjs | (engine shared) |
| Engagement / Planner fast acoustics | screening only | simplified range-law model, not the ray engine; not covered by this reference set | - |

General: 2-D range-depth along one bearing (no out-of-plane refraction or diffraction round a seamount); incoherent intensity (average levels, not interference fringes; single points scatter by about 3 dB median, 9 dB p90 against a coherent solution, case c); shadow zones are a fixed floor 30 dB below spherical spreading; sea surface flat except for a coherent roughness loss; seabed a fluid half-space (no shear, no layering). The Section's **Model validity** card states these per scene; v63 adds a surface-duct cutoff warning (case e).

## Startup self-check (both builds)

On every page load (full app and Section edition) `src/physics/selfcheck.js` runs four fixed cases in a few milliseconds and shows "✓ self-check" after the status line (details on hover, and a line in the About box), or a red "Model self-check FAILED" warning. It catches a browser or build that computes differently. Node result now: passed in 15.9 ms.

| Check | Value | Reference | Tolerance |
|---|---|---|---|
| Mackenzie sound speed (published check value) | 1550.74403 | 1550.744 | 0.001 |
| Francois-Garrison absorption, 1 kHz | 0.0631112306 | 0.0631112306 | 6.3e-11 |
| Ray in a linear gradient returns to its depth (m) | 10755.9366 | 10755.9458 | 22 |
| Free-field spreading loss at 3 km (dB) | 69.542057 | 69.5424251 | 0.3 |

## Rerun

`node tests/reference.test.mjs` (PASS/FAIL, about 40 s) and `node tools/reference_report.mjs` (this report and its plots).
