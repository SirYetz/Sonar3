# Design: 2.5-D plan-view workspace (proposal, 2026-10-17, awaiting approval)

Purpose: turn the verified 2-D range-depth engine into a chart-style workspace where platforms sit on a map, coverage is shown in plan view, and (later) things move. No code has been written for this. 3-D rendering is explicitly later (ROADMAP step 10).

## 1. What "2.5-D" means here
Each sensor gets N **radials** (default 72 = every 5 degrees). Each radial is one run of the existing 2-D engine (`computeFieldJob`) along that bearing, using bathymetry and sound speed sampled along the radial from the area's environment. The plan-view picture is the radial fields interpolated in azimuth. It ignores out-of-plane refraction and azimuthal diffraction: that is the standard "N x 2-D" approximation, and it fails near steep seamounts, fronts at a shallow angle to the radial, and canyons. A validity note will say so; a 3-D (Nx2D coupling) option stays on the roadmap only if radials prove inadequate.

## 2. Measured cost (this machine, 2 cores, one worker-equivalent, 60 km, 1 kHz)
Draft 0.31 s, Standard 0.88 s, Fine 1.9 s per radial. 72 radials: 22 s / 63 s / 137 s on one core. Consequences:
- Draft radials (progressive refinement, as now) give a map in a few seconds on a 4-8 core machine; Standard refines in the background.
- If the environment has no azimuthal variation (flat or radially symmetric bathymetry, no front), ONE radial is computed and reused for all bearings (exact, not an approximation). This is the common training case and is instant.
- Cache key: (sensor depth, frequency, bearing, environment hash). Moving a platform horizontally in an area with a uniform environment needs no recompute; only a change in the radial's environment slice or the sensor depth/frequency does.

## 3. Data model (extends scenario JSON v3 -> v4, migration kept)
- `area`: geographic origin (lat/lon), extent (nm), bathymetry grid (regular, metres, optional; default = existing flat/slope/shelf/seamount parameters placed by position), sound-speed field (default = existing parametric profile, optional front/eddy placed by position), wind, shipping.
- `platforms[]`: id, class (surface/sub/helicopter/fixed-wing/buoy), position (x,y in a local metric plane tied to area origin via `common/geo.js`), depth/altitude, course, speed; later a route.
- `sensors[]`: platform id, type (hull/VDS/dipper/buoy, active/passive), depth, frequency, SL, DI, beam, bandwidth (reuses current sonar params).
- `targets[]`: position, depth, course, speed, TS, radiated noise (reuses current target params).
- Everything SI internally; displayed in kyd (underwater range), nm (surface), m (depth), ft (altitude), kn (speed), as agreed.

## 4. Plan view (first deliverable)
- Canvas chart: grid, scale bar in nm, range rings in kyd, bathymetry shading, platform icons with course vectors, drag to place/move.
- Overlay: probability of detection (or signal excess) of a target at a chosen depth, 1-way or 2-way, for the selected sensor; contour at chosen PD; detection range per bearing as a polar outline.
- Linked vertical slice: click a bearing/range and the existing range-depth plot opens for that radial (reuses today's plot code).
- Moving a sensor re-queues only radials whose cache key changed; draft first, refine after.

## 5. Build order (each step one chunk, tests first, pause after each)
1. Area + coordinate model, scenario v4 migration, tests (geodesy round trip, old files load).
2. Radial extractor: environment slice along a bearing from the area (bathymetry grid sampling, front/eddy by position) with tests: a radially symmetric area gives identical radials; a rotated slope gives the expected depth profile.
3. Radial job runner on the worker pool, caching, one-radial shortcut, progressive draft->standard; tests for cache invalidation and determinism.
4. Polar-to-plan interpolation of TL/PD at a target depth; test against a closed-form isovelocity case.
5. Plan-view canvas + overlays + drag; manual browser check.
6. Linked vertical slice and bearing/range readout.
7. Validity: radial approximation notes; cross-check one non-symmetric case (seamount off-axis) of radial plan TL against a direct 2-D run on that bearing (must match by construction) and against Bellhop for the same radial.
Then ROADMAP step 3 continues: simulation clock and first mobile platforms.

## 6. Decisions needed from you
1. Radial spacing default 5 degrees (72) OK? (finer = slower; 2 degrees = 180 radials.)
2. Area size default: 120 nm square? (Underwater ranges to ~60 kyd per radial, as the current default tops out at 120 km.)
3. Bathymetry: start with the parametric shapes placed on the map (no import), and add GEBCO-style grid import later once you know the formats? (Recommended: yes.)
4. Should the plan view be strictly top-down north-up, or allow rotation (heading-up)? (Recommended: north-up first.)

---
## REVISION 2026-10-17 (user counter-proposal, then WITHDRAWN by the user: original radial design stands)
The user later chose the ORIGINAL radial-fan design for its better overview. The pair-slice below survives only as the 'linked vertical slice' (section 4/step 6), not as the primary mechanism. Text below kept for the record.

### (record) two linked 2-D views, one slice per pair
The user proposed: an X/Y plan view for positioning plus the existing X/Z section, where choosing positions on the plan automatically renders the matching X/Z section (terrain and sound speed along the line), controlled by sliders. This replaces the radial fan as the primary mechanism.
- PRIMARY: for each selected sensor-contact pair, extract the environment along the straight line from sensor to contact (bathymetry and sound speed sampled from the area), run ONE `computeFieldJob`, and show the X/Z section plus PD at the contact's range and depth. Cost 0.3-0.9 s per pair (was 22-63 s for a 72-radial fan).
- Moving a contact: reuse the cached slice while the line's environment signature is unchanged (uniform area: always); otherwise recompute at draft quality then refine. Cache key: sensor depth, frequency, bearing quantised to ~1 degree, environment-slice hash.
- Sliders (depth, SL, TS, noise, wind, thermocline etc.) act on the pair's slice exactly as today; plan-view drags change positions.
- OPTIONAL (later, button only): "compute coverage" runs the radial fan for a sensor on demand to paint a PD map on the plan view. Not needed for the first deliverable.
- Build order change: step 3 becomes the pair-slice runner + cache; step 4 (polar interpolation) moves to the optional coverage feature; step 5 plan view is positioning + bathymetry shading + the pair line drawn on the chart; step 6 linked section is now the main window. Steps 1, 2 (area/coordinates, environment extraction along a line) are unchanged.
- Limits unchanged: no sideways refraction or diffraction; validity note stays.

### Measured on a non-uniform area (Chunk U, 2026-10-17)
72 radials of 60 km at 1 kHz with an off-centre seamount, ONE core: draft 26.7 s, standard 156.8 s (2.2 s per standard radial, 2.5x the flat-bottom figure because rough terrain adds bounces). On 4 workers expect roughly 7 s and 40 s. Default plan: draft map first (seconds), standard refinement in the background; 36 radials is a sensible lower-cost option if standard on few cores is too slow.
