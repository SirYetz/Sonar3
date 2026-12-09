# Sonar TDA – model card (what the numbers mean, and how far to trust them)

Updated 2026-10-16; status section for v63-v67 added 2026-12-01 (read it first). Everything here is either *measured* (against Bellhop, below), a *rule of thumb* (not verified here) or *untested*.

## Status 2026-12-02 (v69): surface image at both ends
- **Fixed, not flagged:** the far-field surface-image (Lloyd's mirror) fall-off. The image weight's averaging window is now LLOYD_REL |a| (0.5) inside the first interference lobe and widens by (phase - pi) / (k z) beyond it, up to the old 0.1 rad (physics/tl.js lloydWeightR); cells above the source take the weight of their own depth and the ray's angle there (receiver side). Reference case b: far field 2-21 kyd now median 0.18 dB / max 0.42 dB from the coherent 40 log r (was 9-15 dB too loud), slope 39 dB/decade; reciprocal geometry (source 100 m, receiver 2 m on a 200 m deep grid) median 0.09 / max 0.26 dB. Isovelocity forward and reverse fields now agree exactly.
- **Remaining limit:** a receiver shallower than the source inside the top grid row is computed at the row centre: 20 log10(row centre / depth) too loud far out (measured 10.6 dB vs 10.65 predicted for 2 m in 13.6 m rows). The Model validity card says when and how much; rows are the deepest water / row count (220 at Standard), so Fine resolution or shallower water reduces it. Deep levels below the shadow-zone floor (30 dB under spherical spreading) are still floored, which limits the coherent fall-off for very shallow pairs at long range (2 m and 2 m at 1.5 kHz beyond about 1 kyd; 6 m and 30 m at 300 Hz beyond about 15 kyd).
- **Two-direction check:** the Section's "Both directions" card computes the field from the target too (physics/reciprocity.js) and shows how far the four detection ranges move when each leg uses its physical direction.
- **Effect on earlier results:** only sources or targets within a few wavelengths of the surface change (hull sonars at low frequency, ship-radiated noise heard by submarines in the Engagement). Two engagement demonstrations needed new seeds to keep their stories (LOG v69).

## Status 2026-12-01 (v63-v67): read this before the Bellhop tables below
- **The Bellhop numbers below predate the v63 beam-fold fix** (tl.js: the part of a beam above the surface or below the seabed is folded back in with that boundary's reflection loss). No Bellhop binary has been available since, so they were not re-run. What the fix changed, measured on typical fields: deep water median 0.00 dB, p99 0.6-0.9 dB, max about 2.5 dB (top rows, louder); shallow water median 0.04-0.6 dB, max about 3.5 dB. Expect the shallow-water incoherent rows to move by up to about 0.6 dB median (towards Bellhop: the old deposit read too quiet with range); the deep-water rows should be unchanged. Re-run `node tools/bh_compare.mjs` and `tools/bh_boundaries.mjs` where a Bellhop binary exists.
- **The fixed reference set** (tests/reference.test.mjs, docs/VALIDATION_REPORT.md) now runs on every test run: free field, absorption, Lloyd mirror, Pekeris normal modes (0.37 dB flat with range after the fix), Munk convergence zone, surface-duct cutoff, reciprocity, six seabeds, band averaging. It replaces the lost Pekeris scripts mentioned under "Next verification steps".
- **Documented limits and what the app now does about them:**

| Limit | Size (reference set) | In the app |
|---|---|---|
| Source very near the surface: far-field surface-image fall-off missing | 9.3 dB too loud at 10.9 kyd, 14.6 dB at 20.8 kyd (2 m source, 1.5 kHz) | FIXED in v69 (see above): within 0.5 dB now; the v65b caution and the v67 hatching of these cells are gone |
| Surface duct below its cutoff frequency | model shows only 6-9 dB of the expected loss | Warning / caution on the validity card (v63) |
| Shadow zones: no ray reaches, level = assumed leakage (default 30 dB below spherical); not reciprocal | up to 27 dB between the two directions (strong paths: median 1.4 dB, p90 3.0 dB) | v67: shadow cells hatched "/" on the Section plot; caution naming the shadow spans at the target depth and any detection-zone edge that falls on a shadow boundary; assumptions-line tag |
| Few trapped modes (shallow water, low frequency) | 2 modes: 7.4 dB per depth | Warning / caution by mode count |

The "Model limits" switch above the Section plot turns the hatching off; the validity card always lists the cautions.
- **Citations:** the surface-duct cutoff constant (8.3e-3 H^1.5 m, quoted as Urick's) was checked on 2026-12-01 against an independent source (a 1992 NUSC surface-duct report, DTIC ADA247257: lambda_max(ft) = 0.0047 H(ft)^1.5 = 8.5e-3 H^1.5 m, within 3 %). The Munk-profile literature range (convergence zones 55-65 km) is still quoted from memory; the test does not depend on it, because it checks the model against Snell-law integrals computed in the test itself.

## What the model is
Range-depth (2-D) incoherent ray theory: RK4 dynamic rays, triangular-beam intensity superposition, Mackenzie sound speed, Francois-Garrison absorption, Rayleigh fluid-bottom loss, wind-roughness surface loss, optional front/eddy. No diffraction, no interference, no shear in the seabed, no 3-D effects (out-of-plane refraction, horizontal bending).

## Reference used
Bellhop via the **bellhopcuda C++ port** (GPL v3, commit d28b217, CPU, 2-D), **not the original Fortran Bellhop** (no Fortran compiler was available). Code: `tools/bellhop.mjs`, `tools/bh_compare.mjs`; data: `tests/golden/bellhop_compare_2026-10-16.json`. Dev-only; the Bellhop binary is not shipped. Bellhop is itself a ray/beam model: it is a cross-check, not ground truth, and no sea-trial data has been used.

## Measured results (ours minus Bellhop, TL < 110 dB, range > 1 km, to 50 km)
Setup: flat/sloping silt bottom (no extra loss), wind 0 (vacuum-like surface), 200 Hz-1 kHz (100 Hz in shallow cases). Data: `tests/golden/`. All numbers are AFTER the reflection fix described below.

**Deep (3000 m flat), summer / winter surface duct / 30 km front, sources 10-150 m**

| Comparison | median abs diff | 90th pct | bias |
|---|---|---|---|
| vs Bellhop incoherent (same method) | 0.05-0.09 dB | 0.26-0.76 dB | -0.02 to +0.06 dB |
| vs Bellhop coherent, averaged over +/-250 m | 0.4-1.6 dB | 1.5-4.4 dB | -0.4 to +0.2 dB |
| vs Bellhop coherent, single points | ~2.9 dB | ~9 dB | about -1.6 to -2.0 dB |

**Shallow and sloping** (flat 100 m and 300 m, 1000 m to 100 m slope, 100 m to 1000 m slope, 3000 m seamount with 500 m peak; seabed sound speed set equal in both models because Bellhop has only one)

| Comparison | median abs diff | 90th pct |
|---|---|---|
| vs Bellhop incoherent | 0.1-0.6 dB (seamount 0.4) | 0.5-3.9 dB (seamount ~5.8) |
| vs Bellhop coherent, +/-250 m average, source >= 2 wavelengths deep | 0.5-3 dB | 1.8-8 dB |
| vs Bellhop coherent, source 10 m deep at 100-200 Hz (0.7-1.3 wavelengths) | 3-7 dB, ours too LOUD by 3-7 dB | 8-12 dB |

Meaning: the average TL is reliable in the tested regimes; a single range/depth point can be wrong by ~9 dB 1 time in 10 (interference). The ray model cannot reproduce the surface-image cancellation of a source within about 2 wavelengths of the surface, and then overestimates level. Maximum differences of 10-40 dB occur at caustics, shadow edges, fringe nulls and behind the seamount (our shadow floor vs Bellhop's near-zero field). The default detection level uncertainty (sigma = 6 dB) exceeds the interference scatter; the UI warns below 3 dB.

## Boundary checks (ours vs Bellhop incoherent, `tools/bh_boundaries.mjs`, 50 km, 1 kHz)
- Seabed types, flat 100 m water (rock, gravel, coarse sand, fine sand, silt, clay): median 0.13-0.84 dB, p90 0.7-2.3 dB. 3000 m water (rock, fine sand, clay): median 0.05-0.60 dB, p90 0.15-1.5 dB. This confirms our Rayleigh fluid-half-space implementation matches Bellhop's for the same seabed parameters. It does NOT confirm that the parameter table (sound-speed ratio, density, attenuation per type) matches real sediments.
- Wind-roughened surface 5/10/15 m/s at 1 and 3.5 kHz: median 0.4-0.85 dB, p90 2-3 dB, while wind changes our mean TL by up to 18 dB (15 m/s, 3.5 kHz), so the test has power. Method: Bellhop was given our own roughness-loss table as a reflection-coefficient file. This checks the implementation (grazing-angle convention, repeated bounces), NOT the roughness formula, which is a simple coherent-loss model that has not been checked against theory or measurements.

## A real bug this found (fixed 2026-10-16)
The dynamic-ray equations were missing the jump in p at boundary reflections when the sound speed has a vertical gradient at the boundary (Porter & Bucker 1987). Over many bounces the beam-width variable q grew exponentially (1e14-1e16 m in 100 m water instead of ~3e4) and shallow-water TL came out 6-60+ dB too high. Even in 3000 m water q was off by up to 2.5x for shallow-angle rays. After the fix q matches independent finite-difference neighbour rays within 5% (`tests/reflection.test.mjs`), and deep-water agreement with Bellhop improved (median 0.14 -> 0.05 dB). Any results produced before this date, particularly surface-duct and bottom-bounce ones, were less accurate.

## Known/likely invalid
- Shallow water: incoherent agreement with Bellhop is good in 100-300 m (above). The <30 / <10 wavelength UI thresholds remain a rule of thumb, not verified. Coherent effects dominate at low frequency.
- Below ~100 Hz: untested.
- Sloping/seamount bathymetry: compared with Bellhop (above), single sediment type (silt) only; behind the seamount ours is brighter than Bellhop (shadow floor).
- Rough-surface formula itself (no bubbles, no scattering), the sediment parameter table, and the extra bottom loss setting: not checked against measurements or independent theory.
- Active reverberation and noise models are unverified against any reference.
- Shadow zones are filled with a leakage floor (default 30 dB below the geometric level) standing in for diffraction; this is a judgement, not a calculation.
- Front/eddy: sound speed only, T/S blend; verified vs Bellhop for one 30 km summer-to-winter front (Bellhop used range-0 absorption).

## Next verification steps (ROADMAP section 9)
Pekeris exact normal-mode benchmark (results recorded above/in LOG; scripts lost in a workspace reset), wedge, slope/seamount and shallow-water Bellhop cases, wind-roughened surface, Fortran Bellhop/KRAKEN on a machine that can build them.

## Near-surface source (added 2026-10-17)
A source-side Lloyd-mirror weight is applied (see LOG Chunk O). Against coherent Bellhop averaged over range, bias is about +-1 dB at >= 0.4 wavelength in 300 m water; unweighted ray theory was 4-19 dB too loud for sources shallower than ~1.3 wavelengths. In ~3-mode water (100 m, 50-100 Hz) it over-corrects by 2-7 dB. A near-surface receiver/target is not corrected. Reproduce: `node tools/bh_nearsurface.mjs <workdir>`.

## Steep slopes (decision 2026-10-17)
No coupled-mode/PE reference is available in this workspace, so the steep-slope (mode-coupling) case is a documented UNVERIFIED limit, shown on the validity card for any non-flat bottom. Building an own coupled-mode solver was judged out of proportion; revisit if a reference becomes available.

## Plan-view radials vs Bellhop (2026-10-18)
Off-axis seamount, ship off-centre, three bearings (summit, flank, clear), 300 and 1000 Hz: median |difference| 0.05–0.15 dB and bias within ±0.05 dB against Bellhop incoherent on the same sampled bottom; against coherent range-smoothed Bellhop median 0.3–1.3 dB, p90 up to 3.9 dB. Radials are independent 2-D runs, so out-of-plane refraction and diffraction around the seamount are not modelled; the shadow behind a seamount is only as good as the 2-D ray result along that bearing. Reproduce with tools/bh_radial.mjs.
