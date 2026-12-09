# Sonar TDA – roadmap to a heavyweight ASW training and planning application

Status key: [ ] not started, [~] partly done, [x] done. Session log lives in LOG.md; this file is the plan.
Written 2026-10-15 from the user's goals: 3-D workspace, mobile contacts and torpedo engagements, tactical recommendation tools, ships in company with fixed- and
rotary-wing ASW aircraft, evasion experimentation, sonobuoy fields, an in-app manual for training, simulated scenarios, and software that tries and optimises strategies.

## 0. Guiding principles
1. **One physics core, no DOM.** Environment, acoustics, detection and (later) simulation code stays pure and deterministic so it runs in the browser, a worker, Node batch jobs, WASM and a desktop shell.
2. **Everything is a scenario file.** Versioned JSON schema for environment, platforms, sensors, weapons and events. Every feature (UI, optimiser, manual lessons, tests) loads and saves the same format.
3. **Deterministic, seeded simulation.** Same scenario + same seed = same result. Needed for replay, debugging, Monte Carlo and optimisation.
4. **Explainable outputs.** Every detection, loss of contact or recommendation can answer "why" with its sonar-equation terms.
5. **Open, generic, user-supplied platform data.** The app ships generic placeholder parameters for sonars, targets, torpedoes and countermeasures. Real platform and weapon performance data is supplied by the user as local data packs and never hard-coded.
6. **Validated before trusted.** Optimised tactics are only as good as the model. Every physics module gets benchmark tests; optimiser results carry robustness checks across environment and parameter uncertainty.
7. **Human in the loop.** The software proposes and explains; the operator decides.

## 0b. Real-world data integration (was top priority 2026-10-28; PUSHED BACK DOWN 2026-10-31 because the user is unsure of data formats)
Plan, formats and limits are kept in DATA_INTEGRATION.md. DONE so far: plan and the sound speed profile readers (src/data/ssp.js, 26 tests, unverified formats, not yet wired to any screen). The rest (Data panel, bathymetry, range-dependent profiles, bottom type, wind/sea state/shipping, quality/provenance, HDF5/GRIB) resumes when the user decides on formats or sends sample files. Work continues on the earlier order: TMA aids, torpedo/countermeasure lab, asset allocation and screening, manual/library/replay/optimiser, 3-D last.
- [ ] Phase 1b SSP Data panel + apply to ocean (waits for format decision)
- [ ] Phase 2 bathymetry importers + `grid` terrain
- [ ] Phase 3 range-dependent SSP from data
- [ ] Phase 4 bottom type grids and range-varying bottom in TL/reverb
- [ ] Phase 5 wind, sea state, shipping noise tables/grids
- [ ] Phase 6 data QC, provenance, climatology-vs-now warnings
- [ ] Phase 7 NetCDF-4/HDF5, GRIB (only if needed)

## 1. Foundations (supporting work everything else needs)
- [x] Scenario schema v1 + save/load (JSON; clipboard, file, local slots) – done in v0.6 (sonar/target/noise/reverb/detector/ocean/seabed/view only; platforms and events arrive with the sim engine)
- [~] Schema migration (version field present and checked; no upgrade functions yet) and validation with readable errors (done for v1)
- [x] Units and conventions module (`common/units.js`, v0.8): SI inside, display in kyd (underwater range), nm (surface), m (depth), ft (altitude), kn (speed); underwater range unit is switchable in the UI. Depth/altitude/speed/surface unit selectors get wired in when platforms arrive
- [x] Geodesy (`common/geo.js`, v0.8): lat/lon, great-circle distance/bearing, destination point, local tangent plane; nm-consistent sphere (error vs WGS-84 up to ~0.3 %). Rhumb lines and magnetic variation still to do
- [ ] Simulation clock and time model (real time, accelerated, paused, step), UTC and local time (needed for day/night DSL migration, sun angle)
- [x] Seeded RNG utility (`common/rng.js`, v0.8): xoshiro128**, string seeds, independent forked streams per entity; tested
- [ ] Undo/redo and a command layer for all edits (also gives scripting and recording)
- [ ] Settings persistence, keyboard shortcuts, accessibility (contrast, colour-blind-safe palettes, keyboard control of all tools)
- [ ] Error handling and a diagnostics panel (model warnings such as "frequency outside Chapman-Harris range")
- [ ] Project structure: split `physics/`, `sim/`, `ui/`, `content/` (manual, lessons, data packs), `tools/` (CLI batch runner)
- [ ] Automated test suite in CI (golden-file regression tests, property tests, performance budgets)
- [~] Packaging for locked-down Windows/Linux machines (decided v0.8): the primary deliverable is a single self-contained HTML file (`dist/sonar-tda-offline.html`) that needs no install, no admin rights, no network and no server; it runs in the system browser. Verified to make zero external requests. Desktop wrappers (Tauri/Electron) are deprioritised because unsigned executables are often blocked on locked-down machines; revisit only if the user confirms executables are allowed
- [~] Worker-based compute done (v0.5); headless Node CLI still to do:: run a scenario or a batch of scenarios from the command line (needed for optimisation and CI)

## 2. Environment fidelity
- [~] Range-dependent sound speed c(r,z): parametric front and eddy done (v0.9: 2-D grid with c_r, c_rr, c_rz, tracer and absorption/density use range). Gridded c(r,z) from real data waits for the importers
- [ ] 2.5-D mode: N radials, each a 2-D slice with its own bathymetry/SSP, interpolated into a plan-view coverage map (cheap route to 3-D)
- [ ] Full 3-D propagation (azimuthal coupling) only if radials prove inadequate (fronts, eddies, steep seamounts)
- [ ] Real-world data import (formats TBD by user): SVP/XBT text, NetCDF (WOA, HYCOM, CMEMS), GEBCO bathymetry, sediment/bottom-type grids, wind/wave fields
- [ ] Coherent propagation option: Gaussian beams, then normal modes or parabolic-equation (low frequency, shallow water, Lloyd mirror)
- [ ] Better seabed model: layered sediment, shear, roughness, Mackenzie/Marine Geophysical Survey bottom-loss provinces, user bottom-loss tables
- [ ] Ice cover and Arctic propagation; shallow-water and littoral presets; surface ducts and fronts; internal waves optional
- [ ] Ambient noise upgrade: shipping density maps, wind and rain noise, biologics, directional noise (vertical/horizontal), time of day
- [ ] Environmental uncertainty: ensembles of sound speed profiles, report PD with confidence intervals not single numbers
- [ ] Deep scattering layer migration with time of day; seasonal profile library
- [ ] Surface/bottom reverberation upgrade: time-resolved (multipath time spreading), Doppler, clutter and false-contact generation
- [ ] Optional TL surrogate/cache (precomputed fields, interpolation by depth/frequency/range) so simulations and optimisers do not re-trace every step

## 3. Plan-view and 3-D workspace (3-D scene deliberately LAST: the user wants physical realism before visual polish)
- [ ] Plan-view (map) workspace: chart background, grid, range rings, platform icons, tracks, coverage/PD overlays, bathymetry shading
- [ ] 3-D scene (WebGL/three.js): bathymetry mesh, water column slice planes, rays, TL/PD volumes, platforms, tracks, torpedoes, buoys
- [ ] Linked views: click a point in plan view to see the vertical slice; follow a platform; time scrubber
- [ ] Vertical-slice along arbitrary bearing and along a platform's track
- [ ] Contour and isosurface of PD / signal excess; cumulative detection maps over time
- [ ] Record/replay viewer with timeline, event markers (detect, lose, fire, evade, hit)
- [ ] Performance work: typed arrays, WebGL instancing, level-of-detail, WASM kernel, optional WebGPU compute for TL

## 4. Simulation engine (time-stepped, deterministic)
- [ ] Entity model: surface ships, submarines, fixed-wing and rotary ASW aircraft, sonobuoys, torpedoes, decoys/countermeasures, mines, neutral shipping and biologics
- [ ] Kinematics per class: speed limits, acceleration, turn rate and radius, depth rate, endurance/fuel, climb/descent, hover and dip cycles, buoy and weapon stores
- [ ] Noise source model: radiated noise vs speed, depth and aspect, tonals and transients, cavitation onset, own-ship flow noise vs speed
- [ ] Sensor models per platform: hull, bow, flank and towed arrays (steered beams, DI, beam patterns, bearing accuracy, ambiguity and left/right), VDS, dipping sonar, active/passive sonobuoys (omni, DIFAR, DICASS), radar for snorkel/periscope, MAD, ESM as later options
- [ ] Detection over time: per-scan detection with integration time, false alarms, contact classification confidence
- [ ] Tracking: bearing/range measurements, Kalman or particle filter tracker, data association, uncertainty ellipses, target motion analysis (TMA)
- [ ] Communications: data-link between platforms, delays, range limits, line-of-sight (buoy RF), sharing of contacts
- [ ] Command layer: waypoints, patrol patterns, formation keeping (screens), behaviours (state machines or behaviour trees) for red and blue
- [ ] Scenario editor: place assets on the map, set routes, triggers and timed events, environment per area and time
- [ ] Event log and after-action data model (every decision and detection with its cause)

## 5. Torpedo and countermeasure module (generic, parameter-driven)
- [ ] Generic torpedo model: launch geometry, run-out, enable range, speed/depth profiles, endurance, wire guidance and loss of wire
- [ ] Seeker: active/passive/dual-mode seeker using the same acoustic engine (TL, noise, reverberation, target strength, beam pattern, detection threshold)
- [ ] Homing logic: search patterns (snake, circle, spiral), acquisition, track, loss of contact, re-attack and reacquisition, ignore/classify decoys
- [ ] Guidance laws: pure pursuit, lead pursuit, proportional navigation; terminal homing; depth keeping and thermocline/bottom interaction
- [ ] Countermeasures: acoustic decoys (noisemakers, mobile decoys), jammers, bubble screens, launch logic and depletion
- [ ] Target evasion manoeuvres: speed changes, turns, depth changes, hiding below/above the layer, in the wake or shadow zones, decoy timing
- [ ] Engagement outcome and metrics: hit, miss, lost, evaded; miss distance, time of loss, detections timeline; sensitivity to environment
- [ ] Evasion lab: define a manoeuvre as parameters, run Monte Carlo over seeds, show success rate with confidence bounds, compare manoeuvres side by side
- [ ] Parameter packs (user-supplied) for torpedo and decoy characteristics; nothing real hard-coded
- [ ] Own-ship vulnerability: counter-detection (enemy sensors vs own radiated noise and active emissions)

## 6. ASW tactics and planning tools
- [ ] Ship positioning: best station for towed array/VDS/hull sonar given SSP, layer depth, bathymetry, threat axis; speed vs noise trade ("quiet speed", sprint and drift)
- [ ] Ships in company: screen planning (ahead, flank, circular), station keeping, zig-zag, speed of advance, coverage of the high-value unit
- [ ] Combined air-surface ASW: helicopter dip planning and cycle timing, fixed-wing sonobuoy drops, handoff between assets, endurance and time on station, transit and weapon release ranges
- [ ] Combined detection briefing map (next chunk, with sonobuoy search coverage): one glanceable plan-view picture of the whole force at once. Probability that AT LEAST ONE sensor (every buoy, ship, sub, dipper present, each with its own sonar and depth) detects a target at each map point, P = 1 - product(1 - Pi). Simple three-band colour scheme for briefing: red = not detectable, yellow = possible, green = probable (thresholds user-settable, defaults e.g. <10 %, 10-50 %, >=50 %), legend with the thresholds, option for passive / active / either, coverage percentage of the area (and of a user-drawn search box), sensors marked on the map. Exportable as an image for briefing sheets.
- [ ] Sonobuoy field design: patterns (barrier, grid, hex, line, ring), buoy depth and mode selection, spacing from TL/PD, field life, drop sequencing, cost vs coverage trade
- [ ] Search planning: sweep width, probability of detection per pass, probability maps updated by Bayesian filter (Koopman), datum and expanding-area search
- [ ] Asset allocation: assign ships, helicopters, aircraft and buoys to sectors to maximise cumulative detection probability under constraints (assignment/integer programming, greedy and metaheuristic baselines)
- [ ] Barrier and choke-point planning; transit-route planning for a friendly submarine (minimise counter-detection)
- [ ] Layer-depth and sound-channel advice (above/below layer, convergence-zone timing)
- [ ] Recommendation engine: ranked options with predicted detection range, risk and the sonar-equation reasoning behind each

## 7. Optimisation and automated strategy search
- [ ] Parameterised tactics (genomes): patrol patterns, speeds, depths, buoy spacing, evasion parameters
- [ ] Objective functions: detection probability, time to first detection, track continuity, torpedo evasion success, own-ship risk, cost; multi-objective Pareto front
- [ ] Search algorithms: random/grid baselines, evolutionary (CMA-ES, NSGA-II), Bayesian optimisation; later reinforcement learning or self-play for red/blue
- [ ] Monte Carlo evaluation harness with seeds, confidence intervals, common random numbers for fair comparison
- [ ] Robustness testing: evaluate best strategies across environment ensembles, noise levels, threat types; reject strategies that only exploit simulator quirks
- [ ] Batch runner (Node/CLI/worker pool) with progress, checkpointing, result database
- [ ] Strategy report: what was tried, what won, why (decision points, sensitivity), plus replays of representative runs
- [ ] Threat library: parameterised red behaviours (evasive, aggressive, quiet transit, decoy use) for testing tactics against
- [ ] Surrogate models/TL cache to make millions of evaluations affordable; WASM and multi-thread; optional GPU

## 8. Training system and internal manual
- [ ] In-app manual: searchable, linked, with live "try this" buttons that load a scenario or set parameters
- [ ] Chapters: sonar equation and terms; propagation (layer, duct, CZ, shadow, bottom bounce); noise and reverberation; sonar settings (frequency, pulse length, bandwidth, tilt, beamwidth, source level); detection theory; passive vs active; sonobuoys; helicopter/fixed-wing ASW; screening; torpedo defence; TMA; limitations of the model
- [ ] Glossary and units cheat-sheet; "explain this number" popovers on every readout (sonar-equation breakdown at a point)
- [ ] Guided lessons with objectives and checks (e.g. "set tilt so the target is inside the beam"), quizzes
- [ ] Scenario library with graded difficulty, learning objectives and model answers
- [ ] Instructor mode: author scenarios, lock/hide parameters, inject events, set scoring rules
- [ ] After-action review: replay, decision-point annotation, scoring, comparison with the software's recommended play
- [ ] Debrief export (report with plots) and progress tracking per trainee (local)
- [ ] Sandbox mode for tactic development (change evasion parameters live and rerun)

## 9. Verification and validation (never skip)
- [ ] Benchmark suite against published/reference results: Pekeris waveguide, wedge, Lloyd mirror, ASA/standard TL benchmark cases, comparison with Bellhop and KRAKEN where available. STATUS 2026-10-16: PARTLY DONE (found and fixed a real boundary-reflection bug in the ray tracer; shallow, slope and seamount cases now compared). Bellhop C++ port built (CPU, 2-D) and bridged (tools/bellhop.mjs); deep flat-bottom summer / winter duct / front cases compared, incoherent and coherent (see MODEL_CARD.md, tests/golden/). Validity warnings in UI (src/physics/validity.js). STILL TO DO: Pekeris/KRAKEN normal-mode benchmark, wedge, Lloyd mirror (near-surface source error measured but not fixed), rough surface, other bottom types, Fortran Bellhop, reverberation/noise checks.
- [ ] Physical property tests: reciprocity, energy conservation, monotonic absorption, convergence with ray count and grid size
- [ ] Golden-file regression tests for scenarios; determinism tests (same seed, same result)
- [ ] Model card per module: assumptions, valid ranges, known errors; runtime warnings when outside validity
- [ ] Sensitivity and uncertainty analysis of key outputs
- [ ] Performance budgets and profiling in CI

## 10. Product and delivery
- [ ] Desktop wrapper (Tauri or Electron): DEFERRED, see packaging decision in section 1. Needs confirmation that executables may run on the target machines
- [ ] Data packs: platform, sonar, weapon, decoy, environment libraries as local JSON with schema and validation; user-owned, never uploaded
- [ ] Data-handling guidance: where scenario files live, optional encryption of local data, clear on-screen disclaimer that results are model estimates
- [ ] Scripting/plugin API (JS first) for custom behaviours and analyses; Python bindings optional later
- [ ] Localisation, accessibility, documentation site, release notes, versioning, licence audit of third-party code

## 11. Additional recommendations (not asked for, likely valuable)
- Target aspect- and speed-dependent target strength and radiated noise; array beam patterns and steering loss; bearing and range accuracy models
- Active waveform choices (CW vs FM, Doppler discrimination of moving targets against reverberation) and ping-to-ping processing
- Cumulative detection over repeated pings or passes; false-alarm accounting and classification workload
- Own-ship noise budget and speed/depth trade tools; counter-detection overlay on the main plot
- Weather and time-of-day effects on noise, DSL position and sea state
- Mission planning outputs: search plan, sonobuoy drop plan, sector assignments, exportable briefing sheets
- Recording of all runs with seeds so any result can be reproduced and shared
- A reference "known case" library so users can check the tool against textbook examples

## 12. Suggested build order (revised 2026-10-16: analysis and physical realism first, 3-D last)
1. DONE: foundations (scenario files, units, geodesy, seeded RNG, worker compute, validation tests for convergence and reciprocity).
2. Environment fidelity and V&V (next): range-dependent sound speed c(r,z), better seabed model, coherent propagation (Gaussian beams or normal modes: Lloyd mirror, low frequency, shallow water), time-resolved reverberation, noise upgrades, benchmark suite against published cases, model cards with runtime validity warnings.
3. Plan-view workspace on 2.5-D radials; simulation clock; first mobile platforms and single-sensor detection over time (first mobile contacts).
4. Sonobuoy field layout tool and ship/helicopter search coverage (first tactical planning value).
5. Tracker + TMA so detections become tracks.
6. Generic torpedo + seeker + countermeasures + evasion lab (Monte Carlo).
7. Asset allocation and ships-in-company screen planning.
8. In-app manual v1 and scenario library; after-action replay.
9. Optimiser/batch runner and strategy reports; threat library.
10. 3-D scene; real-data importers once formats are known.
V&V work (section 9) runs alongside every step, not at the end.

## 13. Questions for the user (answers recorded 2026-10-16)
- Operating systems / locked-down machines: ANSWERED. Windows and Linux; assume locked-down machines from the start (no installer, no admin, likely no network). Drives the single-file offline HTML decision.
- Audience: ANSWERED. Just the user: an experimental/tinkering tool growing into a capable academic exercise. No multi-user, instructor or trainee-management features needed yet (keep them on the list as later options).
- Units: ANSWERED. Underwater horizontal distance kiloyards; surface-to-surface nautical miles; depth metres; altitude feet; speed knots.
- Real-world data formats: STILL OPEN (user not sure yet). Importers stay deferred.
- Doctrine/publication structure for the manual: STILL OPEN.
- 3-D vs analysis: ANSWERED. Analysis and scientific realism first; 3-D only after the physics is trustworthy.

## 14. Risks
- **Model fidelity vs trust:** ray theory is weak at low frequency and in shallow water; optimiser output must not be treated as operational truth. Mitigation: V&V, uncertainty, warnings, human in the loop.
- **Scope:** this is multi-month work. Mitigation: strict build order above, each step shippable and tested.
- **Compute:** optimisation needs millions of evaluations. Mitigation: TL cache, WASM, worker pool, CLI batch runner.
- **Data sensitivity:** realistic platform and weapon data may be restricted. Mitigation: generic defaults, local user data packs, no network, no hard-coded real performance data.
- **Free-tier limits on the build process:** keep sessions small and focused; the log and this roadmap let any session resume cold.
