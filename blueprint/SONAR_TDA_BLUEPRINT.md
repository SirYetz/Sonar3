# Sonar TDA: Complete Design Blueprint

Nov 18, 2026 · @Laurence

## 1. Purpose, scope and how to use this blueprint

This blueprint lets an offline AI rebuild the Sonar TDA from an empty folder to its current state, with no outside research: the equations, constants, algorithms, acceptance numbers and the reasons for each choice are all written here.

**What the system is.** A single-file, offline web application. At its core is a 2-D tactical decision aid (TDA): given a user-defined ocean, it predicts underwater transmission loss (TL), 1-way (passive) and 2-way (active) detection ranges, and probability of detection (% PD). Around that core it has grown into a plan-view simulator with moving platforms, several sensors, sonobuoy fields, a coverage briefing map, a tracker with target motion analysis (TMA) aids, torpedoes with decoys and evasion, and a seeded Monte Carlo lab.

**Who it is for.** One user, building a capable academic exercise to experiment with. There are no multi-user, instructor or trainee features. It must run on Windows and Linux machines that may be locked down (no installer, no admin rights, no network).

**Priorities, in order.** (1) Scientific realism and honest limits. (2) Repeatable, seeded, testable results. (3) A usable interface. (4) 3-D visuals, deliberately last.

### How a builder AI should use this document

1. Read sections 2 and 3 first. The build rules in section 3 cause failures that unit tests do not catch.
2. Build in the order of section 18. Each step names its modules, points to the physics and maths sections it needs, and gives acceptance tests with numbers.
3. Treat the numbers in section 10 as the acceptance targets. They are what the original build measured, so matching them means the physics is right.
4. Never skip verification, and never claim a result you did not run.

### Evidence tags used throughout

| Tag | Meaning |
| --- | --- |
| \[analytic\] | Proven or checked against a closed-form solution |
| \[measured\] | Measured against Bellhop, Monte Carlo or a convergence study |
| \[rule\] | Rule of thumb, not verified |
| \[placeholder\] | Generic number with no real-world source; replace with user data |
| \[untested\] | Implemented but not independently checked |

### Conventions that apply everywhere

| Item | Rule |
| --- | --- |
| Internal units | SI: metres, seconds, hertz, m/s, radians inside the maths |
| Display units | Underwater horizontal range in kiloyards (kyd, switchable to km, nm or m); surface-to-surface distance in nautical miles (nm); depth in metres; altitude in feet; speed in knots |
| Map plane | x east, y north, in metres, about an area origin (latitude, longitude); north-up |
| Depth axis | z positive down; aircraft have z < 0 |
| Bearings | Degrees true, clockwise from north |
| Levels | dB re 1 uPa for sound pressure, dB re 1 uPa at 1 m for source level |
| Time | Simulation seconds from a clock start; real time is separate |

### Out of scope for the base build

Real platform, sonar or weapon performance data (the app ships generic placeholders and accepts user data packs later); 3-D rendering; NetCDF-4/HDF5 and GRIB readers; any network access at run time.

## 2. Requirements, constraints and recorded decisions

The system must predict sonar and detection ranges from real physical features of the ocean, driven first by idealised user inputs, and be extensible to 3-D and real data files. Everything below comes from the user's own requests, in the order they were made.

### Original functional requirements (v0.1 brief)

| ID | Requirement |
| --- | --- |
| F1 | Variable sonar depth: surface ship, submarine, dipping sonar or underwater array |
| F2 | Ray tracing of sound through the water in 2-D |
| F3 | Controllable source level (the emitted "volume") |
| F4 | 1-way (passive) and 2-way (active) detection ranges |
| F5 | Probability of detection as a % PD |
| F6 | Controllable ocean: thermocline, shallow and deep sound channels, with temperature, salinity and sound speed profiles drawn beside the main plot |
| F7 | Adjustable target detectability (target strength and radiated noise), so a submarine is less detectable than a whale |
| F8 | Adjustable background noise level that changes detection range |
| F9 | Other features useful for judging sonar effectiveness (added: figure of merit, convergence-zone intervals, click-to-probe, depth sweeps) |
| F10 | A log of what was done and what is left, written every session |

### Features added later at the user's request

Scenario save and load; units in kyd, nm, m, ft and kn; range-dependent ocean (front and eddy); a plan-view map with moving platforms; several contacts and sensors; sonobuoy fields; a red/yellow/green force coverage briefing map with a search box, zoom and time sweep; a tracker and TMA advice; torpedoes, decoys, target evasion and a Monte Carlo lab with parameter sweeps; best-sensor-position ranking; larger side plots, sound speed on hover and labelled surface, maximum and minimum sound speed.

### Recorded user decisions

| Date | Decision |
| --- | --- |
| 2026-10-16 | Windows and Linux; assume locked-down machines from the start. Audience is the user alone. Units: kyd underwater range, nm surface range, m depth, ft altitude, kn speed. |
| 2026-10-16 | Analysis and scientific realism first; 3-D only after the physics is trusted. |
| 2026-10-17 | 2.5-D design: the user first proposed a plan view plus one linked slice per sensor-contact pair, then chose the original radial-fan design for its overview. The pair slice survives as the linked vertical section. Defaults: 72 radials, 120 nm square area, parametric terrain placed on the map, north-up. |
| 2026-10-28 | Real-world data integration made top priority; all four data types wanted (sound speed profiles, seabed depth, bottom type, wind/sea state/shipping noise). |
| 2026-10-31 | Data integration pushed back down because file formats are undecided; resume tracker/TMA and torpedo lab first. CSV and data import deferred until formats are known. |
| 2026-11-02 | Four quality-of-life changes (section 16). |
| Standing | Work in short chunks, update the log after each chunk, pause so the user can say continue. Work spreads over many days and sessions, and usage limits have interrupted work before, so avoid repeating effort. |

### Hard constraints

1. **Offline single file.** The deliverable is one self-contained HTML file that needs no install, no admin rights, no network and no server. It must make zero external requests and run from file:// with a Web Worker.
2. **No runtime dependencies.** Plain ES modules plus a hand-written bundler. The original build sandbox had no package registry, so no library was ever available; keep it that way, because third-party code is hard to ship in a locked-down single file.
3. **No real platform or weapon data in the code.** All sonar, target, torpedo and decoy numbers are generic \[placeholder\] values. Real data arrives later as user-supplied local data packs.
4. **Physics code has no DOM code.** Every physics and simulation module must run unchanged in the browser, a Web Worker and Node, so it can be tested headless, batched and later ported.
5. **Deterministic and seeded.** The same scenario and seed give the same result. All randomness comes from one seeded generator.
6. **Honest about limits.** Every module records its assumptions and known errors, and the interface shows validity warnings tagged \[measured\], \[rule\] or \[untested\].

### Decisions the user has not yet made

| Open item | Effect |
| --- | --- |
| Real-world data file formats and how files will be obtained | Data panel, bathymetry, range-dependent profiles, bottom type and wind/noise import stay parked (section 17) |
| Doctrine or publication structure for the in-app manual | Manual and lessons not started |
| Whether executables may run on the target machines | Desktop wrapper deferred |

## 3. System architecture, module map and build rules

*Updated 2026-11-23 (v60) to the current code: four workspace tabs, Planner v2 with a mission registry, Engagement orders, scenario file version 11, three worker bundles and the test/check layout.*

The system is three layers of plain ES modules (physics, simulation, interface), joined into one HTML file by a hand-written bundler (`build.mjs`, about 70 lines). Physics and simulation modules contain no DOM code, so the same files run in the page, in Web Workers and in Node tests. Simulation randomness comes only from `common/rng.js` (makeRng, hashSeed, fork) keyed by (seed, entity, time), so every run is reproducible from its seed.

### Workspace tabs

The header holds a view switch with four tabs, plus **Guide**, **Demonstrations** and **Reset to defaults**. All four tabs share one scenario state and one unit list (there is no special "own ship" or "contact": `state.sensorId` and `state.targetId` name the units the Section view uses, and every unit owns its own sonar).

| Tab | What it is | Main modules |
| --- | --- | --- |
| Section | Range-depth transmission loss and % PD from the sensor unit toward the target unit (sections 4-10, 16) | physics/*, ui/draw, ui/controls |
| Scenario | The map: build the situation (units, sensors, sonobuoys, ocean and map features, seabed, coverage, weapons). Right-click a unit for its menu | ui/plan, ui/scenario, ui/oceanmap, ui/milsym, sim/area, sim/coverage |
| Planner | Planner v2: an offline solver that recommends a disposition for one of four missions and explains it (Command card, Operator detail, brief). The older planner is kept behind "Classic planner (older design)" until the user decides | ui/planner2, sim/plannerScreen (+ mission modules), ui/plannerui + sim/planner (classic) |
| Engagement | A living, seeded engagement on the scenario's units with full or fast acoustics: playback, jump, batches, "What decided it", paused orders | sim/engage*, ui/engageui, ui/engsection |

### Layers and data flow

1. **Interface state** (`ui/app.js`) holds the scenario: sonar, target, noise, reverb, detector, ocean, seabed, view, area, platforms (units), sensorId/targetId, lab, planner (classic), engagement, planner2, engageOrders and engageOrdersOpts.
2. A **field job** (`physics/job.js`, `computeFieldJob`) turns that state into a transmission-loss field (environment, rays, TL, optional reverberation). A **worker pool** (`sim/pool.js`) runs jobs off the main thread with Draft-then-refine, cancellation and caching; without Workers the same code runs synchronously.
3. The **detection chain** (`physics/detection.js`) converts a TL field into signal excess and % PD, 1-way and 2-way.
4. The **plan view** (`sim/radials.js`, `sim/planfield.js`) runs one field job per bearing and interpolates onto the map; `sim/coverage.js` combines unit sensors.
5. The **engagement engine** (`sim/engage.js` and helpers) moves every unit with doctrine, senses with the same physics (`sim/engagePhysics.js`: full-engine TL fields per position and bearing, shared per environment and cached up to 160 MB; or the fast analytic model), builds each side's picture, flies torpedoes and decoys, and records events and frames.
6. **Planner v2** runs many seeded engagement trials of candidate plans (common random numbers) and scores them; see below.
7. `ui/draw.js`, `ui/plan.js`, `ui/engageui.js` and `ui/planner2.js` render to canvas.

### Planner v2: the mission registry

`sim/plannerScreen.js` owns the shared machinery and an empty registry `PSC_MISSIONS = {}`. Each mission module registers itself at load time with the same hooks: `defaultProblem, validateProblem, planFromState, runGen, applyPlan, brief`. Every public entry point (`pscDefaultProblem, pscValidateProblem, pscPlanFromState, pscAssess, pscOptimise, pscApplyPlan, pscBriefText`) reads `problem.mission` and dispatches, so the worker's `psc-*` messages and the UI calls are the same for all missions.

| Mission | Module (prefix) | Headline measure | Second measure |
| --- | --- | --- | --- |
| screen (HVU in transit) | sim/plannerScreen (psc) | HVU survives | escorts survive |
| barrier (line A-B) | sim/plannerBarrier (pbr) | submarine detected (PROBSUB or better) before crossing | submarine killed |
| area (search box) | sim/plannerArea (par) | detected to PROBSUB within the time on task | mean time to first detection |
| prosecute (datum) | sim/plannerProsecute (ppr) | submarine killed in time | regained within the window |

Shared method: search trials on candidate plans, confirmation trials on finalists, a status-quo guard (the recommendation is never worse than the current plan on the confirmation trials), ablation reasons (what each change is worth), blind spots classed closable / needs-assets / environment, constraint costs, sensitivity, and an effort table (Quick, Balanced, Thorough). Results carry a one-line commander `fix` and the numbers in `evidence`. The engagement engine reads optional plan fields (patrols, dip lines, transit goals, loops, datum script); built-in scenarios carry none, so their runs are unchanged.

Area search cells: each cell of the box (about 7 nm) gets pStay, the chance a submarine staying there is detected (constant-rate estimate), or null with under 0.2 h of hidden time. Since v60 a low-data cell also carries `pPool`, the same estimate pooled over the 3 x 3 (then 5 x 5) neighbouring cells, shown faintly with a dashed edge and "~" on the map; scores and blind spots never use it.

### Engagement orders

`sim/engageOrders.js` (eo*): while paused, the user gives blue units orders `{ t, unitId, kind, ... }` with kinds course, goto, station, depth, mode, heloDip, heloReturn, prosecute, cancel, and for the maritime patrol aircraft patrol, buoys, mpaReturn. Orders are validated (red units refused), applied after both doctrines in each tick, and the run is recomputed from T+0 so it stays deterministic. No orders means a byte-identical run. Options `{ attack: ordered | any, after: pause | play }` live in `state.engageOrdersOpts`.

### Scenario file (version 11)

`ui/scenario.js` writes versioned JSON (`SCENARIO_VERSION = 11`) with the sections `sonar, target, noise, reverb, det, ocean, bathy, view, units, rangeDep, area, platforms, sensorId, targetId, lab, planner, engagement, planner2, engageOrders, engageOrdersOpts`. Older files migrate on load (v<=8 to the shared unit list, v<=10 with no planner2 state and no orders). `planner2` holds the problem, step, choice, input signature and the last result without per-trial data; a restored result is marked stale when units or environment changed.

### Bundles and workers

`build.mjs` concatenates the modules in one fixed order list into one IIFE (page) and builds three workers, each embedded in the page as `<script type="text/plain">` and started from a Blob URL:

| Output | Contents | Glue |
| --- | --- | --- |
| page (`dist/index.html`, `dist/bundle.js`) | every module in the order list | ui/app |
| field worker (`dist/worker.js`) | the eight physics modules up to physics/job | worker/glue.js |
| planner worker (`dist/planner-worker.js`) | physics, sim modules of the classic planner and `ui/plannerui` (pure hooks), plus the import closure of the four Planner v2 mission modules, in page order | worker/plannerglue.js |
| engage worker (`dist/engage-worker.js`) | import closure of sim/engage and ui/engageui, in page order | worker/engageglue.js |

`dist/sonar-tda-offline.html` is the page without the web-font lines (no network requests). The build refuses to write if any bundle fails to parse, if a module in a worker closure is missing from the order list, or if two bundled modules share a top-level name. Note: the string `'sim/planner'` appears twice in build.mjs (page order and classic planner worker list); edit it line-specifically.

### Module map

| Module | Role |
| --- | --- |
| physics/seawater, noise, boundary, environment, raytrace, tl, reverb, job | Sound speed, absorption, ambient noise, boundary losses, environment and range dependence, ray tracing, TL, reverberation, the field job |
| physics/detection, presets, validity | Sonar equations and detector, generic presets \[placeholder\], validity warnings |
| common/units, rng, geo | Unit conversion; seeded generator; geodesy |
| sim/terraingrid, area, clock, dynamics, oceanfeatures | Gridded seabed, map area and units, time stepping, ship manoeuvre dynamics, fronts and eddies |
| sim/radial, radials, pool, planfield, detlog, sensors, buoys, coverage | Plan view, worker pool, detection over time, unit sensors, sonobuoys, coverage |
| sim/track, trackfeed, tma, torpedo, countermeasure, evasion, torpfield, labrun, seekercurve | Tracker and TMA; torpedo, decoys, evasion and the lab |
| sim/plannerSchema, plannerCurves, plannerMissions, plannerEval, plannerExplain, planner | Classic planner |
| sim/engageScenarios, engagePhysics, engageSense, engageDoctrine, engageOrders, engage, engageInspect, engageFromScenario | Engagement engine: built-in scenarios, acoustics, sensing and pictures, doctrine, orders, world and tick, inspection, conversion of the Scenario tab state |
| sim/plannerScreen, plannerBarrier, plannerArea, plannerProsecute | Planner v2 machinery and missions |
| data/ssp, netcdf, oceanimport; ui/ncimport | Sound speed profile readers; NetCDF classic reader and ocean import (see section 17 and docs/NETCDF_IMPORT.md) |
| ui/oceanmap, save, plannerui, planner2, demos, milsym, engageui, scenario, draw, controls, plan, engsection, guidecontent, guidetours, guide, app | Interface |
| worker/glue, plannerglue, engageglue | Worker message handlers |

The template is `src/ui/template.html` (markup and CSS). Stale files from early versions (`src/app1_state.js`, `src/core.js`, `src/style.css`, `src/template.html`, `test/test_core.js`) were deleted in v60 and must not be recreated.

### Bundler rules (these break the page silently if ignored)

1. One scope: a module may only use names from modules earlier in the order list, and every top-level name must be unique across `src/`. Check: `grep -rhoE "^(export )?(async )?(function\*?|const|let|class) [A-Za-z_$][A-Za-z0-9_$]*" src | awk '{print $NF}' | sort | uniq -d` prints nothing.
2. Imports on one line each, ending with `;` (the bundler deletes them).
3. Named exports only (`export const|function|async function|class`); never `export default` or a trailing `export { a, b }`.
4. No code after a `//` comment on the same line.
5. No bundle may contain the text `</script`.

### Test and check layout

- `tests/<name>.test.mjs`: plain Node scripts importing `src` directly; each prints `PASS name` / `FAIL name`, ends with `N pass, M fail`, exits 1 on failure. About 57 files. Worker tests load the built `dist/*-worker.js`, so run `node build.mjs` first. `validation.test.mjs` takes about 70 s; `engageui.test.mjs` (about 2 min, the four full-physics demonstration stories) and `engageui2.test.mjs` (about 1 min, the engage worker bundle and the 40-run "What decided it" check) were split in v60.
- `tools/*_check.mjs`: browser checks (Playwright + headless Chromium, dev only) against `dist/`, e.g. `planner2_check`, `demo_check`, `layout_check`, `guide_check`, `engage_check`, `engage_menu_check`, `load_check`. A check passes only with its expected PASS count and no FAIL; timing checks can flake under load and are re-run alone.
- `tools/bh_*.mjs`: comparisons with an independent ray code (section 10).
- Rules for agents: `CONTRIBUTING_AGENTS.md`. History and open items: `LOG.md`.

## 4. Core physics: sound speed, absorption, density and ambient noise

Four closed-form models feed everything else: Mackenzie sound speed, Francois-Garrison absorption, a linear density fit, and Wenz-curve ambient noise. All are in `physics/seawater.js` and `physics/noise.js` and are cheap enough to evaluate on a 1 m depth grid.

### 4.1 Sound speed (Mackenzie 1981)

Sound speed c in m/s from temperature T in degrees C, salinity S in parts per thousand and depth D in metres:

```latex
c = 1448.96 + 4.591\,T - 5.304\times10^{-2}T^{2} + 2.374\times10^{-4}T^{3} + 1.340\,(S-35) + 1.630\times10^{-2}D + 1.675\times10^{-7}D^{2} - 1.025\times10^{-2}\,T\,(S-35) - 7.139\times10^{-13}\,T\,D^{3}
```

**Why this equation.** It is a single nine-term polynomial with a published standard deviation of about 0.07 m/s over the open-ocean range (T roughly 2 to 30 C, S 25 to 40, D 0 to 8000 m), so it is accurate enough that sound speed is never the limiting error, and it is trivial to code and differentiate numerically. Longer equations (Chen-Millero, Del Grosso) differ from it by well under 1 m/s in normal conditions and would add code without changing any detection result. Outside that range, for example below -2 C or above 30 C, treat results as extrapolation.

**Physical meaning.** Sound speed rises with temperature (about 4 m/s per C near 10 C), with salinity (1.34 m/s per ppt) and with depth through pressure (about 0.016 m/s per m). A warm surface layer therefore gives a speed maximum near the surface, the thermocline gives a strong negative gradient, and pressure makes speed rise again in the deep isothermal water. The speed minimum between them is the deep sound channel axis. Rays bend toward lower speed (section 7), so these three features create surface ducts, shadow zones, convergence zones and channels.

### 4.2 Absorption (Francois and Garrison 1982)

Absorption alpha in dB/km from frequency f in kHz, temperature T (C), salinity S (ppt), depth z (m) and pH, with c from section 4.1 and T\_K = T + 273. Three terms: boric acid relaxation, magnesium sulphate relaxation and pure-water viscosity.

```latex
\alpha = A_1 \frac{f_1 f^{2}}{f_1^{2}+f^{2}} + A_2 P_2 \frac{f_2 f^{2}}{f_2^{2}+f^{2}} + A_3 P_3 f^{2}
```

```latex
A_1 = \frac{8.86}{c}\,10^{0.78\,pH-5},\qquad f_1 = 2.8\sqrt{S/35}\;10^{\,4-1245/T_K}
```

```latex
A_2 = 21.44\,\frac{S}{c}\,(1+0.025\,T),\qquad P_2 = 1 - 1.37\times10^{-4}z + 6.2\times10^{-9}z^{2},\qquad f_2 = \frac{8.17\;10^{\,8-1990/T_K}}{1+0.0018\,(S-35)}
```

```latex
A_3 = \begin{cases} 4.937\times10^{-4} - 2.59\times10^{-5}T + 9.11\times10^{-7}T^{2} - 1.50\times10^{-8}T^{3} & T \le 20\,^\circ\mathrm{C}\\ 3.964\times10^{-4} - 1.146\times10^{-5}T + 1.45\times10^{-7}T^{2} - 6.5\times10^{-10}T^{3} & T > 20\,^\circ\mathrm{C}\end{cases},\qquad P_3 = 1 - 3.83\times10^{-5}z + 4.9\times10^{-10}z^{2}
```

The default pH is 8.0. Absorption is evaluated at every depth, so a ray loses energy at the rate of the water it is actually in, and the tracer integrates it along the ray (section 7). The Thorp formula is kept only as a cross-check:

```latex
\alpha_{Thorp} = \frac{0.11 f^{2}}{1+f^{2}} + \frac{44 f^{2}}{4100+f^{2}} + 2.75\times10^{-4}f^{2} + 0.003 \quad \text{(dB/km, f in kHz)}
```

**Why Francois-Garrison.** It depends on temperature, salinity, depth and pH, which Thorp ignores, and it is the standard reference in the 0.4 to 1000 kHz band. Absorption grows steeply with frequency (0.06 dB/km at 1 kHz but 15 dB/km at 50 kHz at 10 C, see 4.5), so it sets the ceiling on high-frequency range. **Limitation:** below 0.4 kHz the fit is extrapolated and gives lower values than Thorp (0.0039 against 0.0077 dB/km at 200 Hz). Treat absorption at low frequency as indicative.

### 4.3 Density

Density is used only for acoustic impedance at the seabed, so a simple linear fit is enough:

```latex
\rho = 1027 + 0.78\,(S-35) - 0.16\,(T-10) - 0.004\,(T-10)^{2} + 0.0045\,z \quad \text{(kg/m}^3\text{)}
```

### 4.4 Ambient noise (Wenz curves, Coates / Stojanovic parameterisation)

Spectrum level N in dB re 1 uPa squared per Hz, with f in kHz (floored at 1 Hz), shipping activity s from 0 to 1 (default 0.5) and wind speed w in m/s (default 5). Four components add as powers.

```latex
N_t = 17 - 30\log_{10} f \qquad N_s = 40 + 20(s-0.5) + 26\log_{10} f - 60\log_{10}(f+0.03)
```

```latex
N_w = 50 + 7.5\sqrt{w} + 20\log_{10} f - 40\log_{10}(f+0.4) \qquad N_{th} = -15 + 20\log_{10} f
```

```latex
N = 10\log_{10}\left(10^{N_t/10}+10^{N_s/10}+10^{N_w/10}+10^{N_{th}/10}\right),\qquad NL_{band} = N + 10\log_{10}B + \text{offset}
```

B is the receiver bandwidth in Hz and the offset (dB) stands in for own-ship or flow noise. Turbulence dominates below about 10 Hz, distant shipping from about 10 to 200 Hz, wind-driven surface agitation from about 200 Hz to 50 kHz, and thermal noise above that. The user's shipping and wind sliders therefore move the detection range most strongly at low and mid frequency respectively. These curves are empirical averages, not a site model: real noise varies by tens of dB with location, season and rain.

### 4.5 Known-answer checks

Use these numbers to confirm the four modules before going further.

| Quantity | Inputs | Expected |
| --- | --- | --- |
| Sound speed | T 0, S 35, D 0 | 1448.96 m/s |
| Sound speed | T 10, S 35, D 0 | 1489.80 m/s |
| Sound speed | T 10, S 35, D 1000 | 1506.26 m/s |
| Sound speed | T 4, S 34.8, D 3000 | 1516.56 m/s |
| Sound speed | T 22, S 35.5, D 0 | 1527.38 m/s |
| Absorption | 1 kHz, 10 C, S 35, z 0 | 0.0600 dB/km |
| Absorption | 3.5 kHz, 10 C, S 35, z 0 | 0.2099 dB/km |
| Absorption | 10 kHz, 10 C, S 35, z 0 | 0.9601 dB/km |
| Absorption | 50 kHz, 10 C, S 35, z 0 | 15.352 dB/km |
| Thorp | 1, 3.5, 10, 50 kHz | 0.069, 0.239, 1.187, 17.47 dB/km |
| Density | T 10, S 35, z 0 | 1027.00 kg/m3 |
| Noise spectrum | 1 kHz, s 0.5, w 5 | 60.95 dB (wind 60.93, shipping 39.23) |
| Noise spectrum | 100 Hz, s 0.5, w 5 | 67.79 dB (shipping 67.16) |
| Noise spectrum | 1 kHz, s 0, w 0 | 44.30 dB |
| Noise spectrum | 1 kHz, s 1, w 15 | 73.22 dB |
| Noise band level | 1 kHz, B 100 Hz, s 0.5, w 5 | 80.95 dB |

Francois-Garrison should sit 10 to 15 percent below Thorp between 1 and 50 kHz at 10 C; a result outside that band means a coding error.

## 5. Ocean environment model

The environment turns a handful of user parameters, or a set of draggable control points, into a sound speed field c(r, z) with the derivatives the ray tracer needs, plus absorption, density and a seabed depth table. It lives in `physics/environment.js` and is built by `buildEnvironment({ocean, bathy, rmax, fHz, windMS, rangeDep})`.

### 5.1 Parametric temperature and salinity profile

The profile has four zones: mixed layer, thermocline, deep water, and optional anomalies. Let M be the mixed layer depth, H the thermocline thickness, base = M + H, T\_s the surface temperature, g\_m the mixed-layer gradient (C per 100 m), T\_d the deep temperature and g\_d the deep gradient (C per km).

```latex
T_{ml} = T_s + g_m M/100, \qquad s(u) = \tfrac12\bigl(1+\cos(\pi\,\mathrm{clamp}(u,0,1))\bigr)
```

```latex
T(z) = \begin{cases} T_s + g_m z/100 & z \le M \\ T_d + (T_{ml}-T_d)\, s\!\left(\dfrac{z-M}{H}\right) & M < z < \text{base} \\ \max\bigl(-1.8,\; T_d + g_d (z-\text{base})/1000\bigr) & z \ge \text{base} \end{cases}
```

The raised-cosine step s(u) falls smoothly from 1 to 0, so the thermocline has zero slope at both ends and the sound speed gradient has no kinks. Salinity uses the same step between surface salinity S\_s and deep salinity S\_d: S = S\_s above M, S = S\_d + (S\_s - S\_d) s(u) in the thermocline, S = S\_d below. The floor of -1.8 C is the freezing point of seawater.

**Anomalies (shallow sound channels and ducts).** Up to three Gaussian layers add to T and S:

```latex
T \mathrel{+}= \Delta T\, e^{-\frac12\left(\frac{z-z_0}{\sigma}\right)^2},\qquad \sigma = \frac{\text{thickness}}{2.355}
```

The thickness is therefore the full width at half maximum (2.355 = 2 sqrt(2 ln 2)). A cold layer (negative dT) makes a sound speed minimum, which traps energy in a channel; a warm layer makes a maximum, which can make a duct. Defaults, all disabled: 250 m / 80 m / -2.0 C; 600 m / 150 m / +1.5 C and +0.1 ppt; 1200 m / 300 m / 0.

### 5.2 Draggable control points

In points mode the profile is a list of nodes {z, T, S}. Temperature and salinity are interpolated separately with a shape-preserving piecewise cubic Hermite interpolant (PCHIP, Fritsch-Carlson style), constant beyond the end nodes.

1. For nodes k with spacing h\_k = z\_(k+1) - z\_k and secant slope d\_k = (y\_(k+1) - y\_k) / h\_k.
2. Interior derivative: 0 if d\_(k-1) and d\_k differ in sign or either is 0; otherwise a weighted harmonic mean, with w1 = 2 h\_k + h\_(k-1), w2 = h\_k + 2 h\_(k-1): m\_k = (w1 + w2) / (w1/d\_(k-1) + w2/d\_k).
3. End derivative from a three-point formula m = ((2 h0 + h1) d0 - h0 d1) / (h0 + h1); set to 0 if its sign differs from d0, and to 3 d0 if d0 and d1 differ in sign and |m| exceeds 3|d0|. Two nodes use the secant slope.
4. Evaluate with the standard Hermite basis on \[z\_k, z\_(k+1)\].

**Why PCHIP.** A natural cubic spline overshoots between nodes and can invent a temperature inversion that was never entered, which would create a false sound channel. PCHIP never overshoots: monotone data stay monotone.

Sound speed then comes from Mackenzie as usual. Dragging a point on the sound speed panel solves for the temperature that gives the requested speed at that node's salinity and depth (clamped to -2 to 35 C). Behaviour to reproduce: end nodes cannot be deleted or moved in depth; at least 3 nodes are kept; double-click adds or deletes a node; panel ranges are frozen during a drag and the full recompute runs on release or after a 200 ms pause. `nodesFromParams` seeds about 15 nodes from the sliders by sampling candidate depths (0, 10, 25, 50, 100, 150, 200, 300, 400, 600, 800, 1000, 1500, 2000, 3000, 4000, 5000, the layer boundaries and each enabled feature's centre and half-width points), keeping depths at least 12 m apart and ending at the seabed depth.

### 5.3 Sound speed field and derivatives

Range-independent case: a 1 m depth grid from 0 to (maximum seabed depth + 50 m) holds T, S, c, density and absorption. The ray equations (section 7) need the first and second depth derivatives of c, which must be smooth or the dynamic ray (spreading) is noisy:

```latex
c_z[i] = \frac{c[i+4]-c[i-4]}{8\,\Delta z},\qquad c_{zz}[i] = \frac{c_z[i+8]-c_z[i-8]}{16\,\Delta z}
```

(window indices are clamped at the ends). In the range-independent case c\_r = c\_rr = c\_rz = 0. `env.sample(r, z, out)` fills `out.c, cz, czz, cr, crr, crz` by linear interpolation. `alphaAt(z)` returns absorption in dB/km and `rhoAt(z)` density.

### 5.4 Bathymetry

`buildBathymetry(B, rmax)` makes a table of seabed depth every 50 m out to 1.05 rmax plus margin, linearly interpolated, with a floor of 5 m. Slope is the finite difference between table entries.

| Type | Depth at range r |
| --- | --- |
| flat | B.depth |
| slope and shelf | linear from shallowDepth at rStart to depth at rEnd, constant outside (shelf and slope are the same ramp) |
| seamount | depth - height x exp(-0.5 ((r - centre)/width)^2); width is a standard deviation |
| sampled | linear interpolation of a depth list `profile` at spacing `profileStep`, constant beyond the ends; used for radials taken from the map (section 11) |

Defaults: depth 3000 m, shallowDepth 200 m, rStart 18 288 m (20 kyd), rEnd 36 576 m (40 kyd), seamount height 2000 m, centre 27 432 m (30 kyd), width 5486.4 m, bottom type silt with 2 dB extra loss per bounce.

### 5.5 Range dependence: front and eddy

A second "far" water mass, with its own four tunable parameters, is blended with the main ocean by a range weight w(r) (0 = main, 1 = far):

```latex
w_{front}(r) = 1 - s\!\left(\frac{r-(r_c - W/2)}{W}\right),\qquad w_{eddy}(r) = \exp\!\left(-\tfrac12\,\frac{(r-r_c)^2}{\sigma_e^2}\right),\;\; \sigma_e = \frac{W}{2.3548}
```

For a front, W is the full width of the transition and r\_c its centre; for an eddy, W is the full width at half maximum. **Temperature and salinity are blended, then Mackenzie gives c**, never the sound speeds themselves, so the field stays physically consistent. The grid is dz = 2 m and dR = max(500 m, rmax / 240). Depth derivatives use windows of +/-4 m (c\_z) and +/-8 m (c\_zz); range derivatives use central differences (c\_r, c\_rz) and a second difference (c\_rr); `sample` interpolates bilinearly. Absorption and density use a coarser 10 m depth grid. When the feature reaches the sonar, the profile displayed "at the sonar" is the blended column at r = 0. The UI minimum width is 2 kyd because ray theory is least trustworthy at a sharper front.

### 5.6 Profile diagnostics

`profileDiagnostics(env)` returns the channel axis (depth and speed of the minimum c), the surface speed and the sonic layer depth (depth of the first local sound-speed maximum below the surface, 0 if none). The interface labels these and, since 2026-11-02, also marks the surface, maximum and minimum sound speed with their depths.

### 5.7 Ocean presets and check values

The presets are scenarios for exploring the tool, not site data. Common to all: pH 8, no anomalies except where stated, mixed-layer gradient 0.

| Preset | T\_s | M (m) | H (m) | T\_d | g\_d (C/km) | S\_s | S\_d |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mid-latitude summer | 22 | 30 | 350 | 5 | -0.4 | 35.5 | 34.8 |
| Mid-latitude winter (surface duct) | 12 | 150 | 300 | 5 | -0.4 | 35.0 | 34.8 |
| Tropical | 29 | 50 | 400 | 5 | -0.5 | 34.8 | 34.7 |
| Isothermal | 8 | 3000 | 100 | 8 | 0 | 35 | 35 |
| Warm shallow shelf | 26 | 15 | 30 | 20 | 0 | 34 | 35 |
| Arctic | -1.7 | 30 | 100 | -1.0 | 0 | 31.5 | 34.9 |

Arctic adds one anomaly: 300 m, 250 m thick, +2.2 C (the warm Atlantic layer).

Expected sound speeds from `buildEnvironment` on a 3000 m flat bottom:

| Preset | c at surface | maximum (depth) | channel axis (depth) | Sonic layer depth |
| --- | --- | --- | --- | --- |
| Mid-latitude summer | 1527.38 | 1527.94 (39 m) | 1476.53 m/s (374 m) | 39 m |
| Mid-latitude winter | 1496.82 | 1516.48 (3000 m) | 1477.64 m/s (440 m) | 162 m |
| Tropical | 1543.07 | 1543.97 (60 m) | 1477.56 m/s (445 m) | 60 m |
| Isothermal | 1482.41 | 1532.67 (3000 m) | none (axis at surface) | 0 |

The module's built-in default ocean (18 C, M 40, H 200, T\_d 4, g\_d -0.5; the user interface starts from the mid-latitude summer preset instead, section 16.3) gives T = 18.00 at 0 and 40 m, 15.114 at 100 m, 4.000 at 240 m, 3.970 at 300 m, 3.620 at 1000 m. Bathymetry checks (60 km table): slope gives 200 m at 0, about 201 m at 18 288 m (the 50 m table step rounds the corner), 1600 m at 27 432 m, about 2998 m at 36 576 m and 3000 m at 50 000 m; seamount gives 3000 m at 0, 1000 m at the centre (27 432 m) and 1786.9 m one width away. Front weight with centre 30 km, width 10 km is 0, 0, 0.5, 1, 1 at 20, 25, 30, 35, 40 km; an eddy of the same centre and FWHM gives 1.0 at the centre and 0.5 at 5 km either side.

## 6. Seabed and sea-surface boundary models

Every time a ray touches the surface or seabed it loses energy, and these losses decide how far multi-bounce and surface-duct energy travels. `physics/boundary.js` returns loss in dB (positive = loss) as a function of grazing angle theta, the angle between the ray and the boundary plane.

### 6.1 Seabed: fluid half-space (Rayleigh) reflection

The seabed is a lossy fluid half-space with sound speed c2 = cRatio x c1, density rho2 and attenuation alpha in dB per wavelength. Water has sound speed c1 (the local value at the bounce), density rho1 and wavenumber k1 = 2 pi f / c1.

```latex
k_{z1} = k_1\sin\theta,\qquad k_{z2} = \sqrt{k_2^{2} - k_1^{2}\cos^{2}\theta},\qquad k_2 = \frac{2\pi f}{c_2}\,(1 + i\eta)
```

```latex
R = \frac{\rho_2 k_{z1} - \rho_1 k_{z2}}{\rho_2 k_{z1} + \rho_1 k_{z2}},\qquad \text{loss} = \min\!\bigl(60,\; -10\log_{10}|R|^{2}\bigr) + \text{extra}
```

**Attenuation.** An amplitude decay of alpha dB per wavelength corresponds to an imaginary wavenumber fraction eta = alpha / 54.575, where 54.575 = 8.686 dB per neper x 2 pi radians per wavelength (equal to 40 pi log10 e). The square root is the principal root with Im(k\_z2) >= 0 so the transmitted wave decays with depth into the sediment. Grazing angle is floored at 1e-4 rad to avoid a zero at grazing incidence. The 60 dB cap stops numerical noise, and `extraLossDB` (default 2 dB per bounce for silt) is a user tuning allowance for roughness and layering that a half-space cannot represent.

**Why this model.** It is the simplest physically complete seabed: it gives total reflection below the critical angle (when the sediment is faster than water), a loss that rises beyond it, and a depth-dependent phase that a later coherent model can reuse. Its limits are real: no shear waves, no sediment layering, no roughness scattering, and one set of parameters per bottom type. Treat bottom loss as a tuning parameter.

**Critical angle.** When cRatio > 1, theta\_c = arccos(1 / cRatio). Below theta\_c the loss is only the sediment attenuation, so low-grazing energy is trapped and travels far; above it, energy leaks into the seabed. Expect about 18.9 degrees for silt and 29.1 degrees for fine sand. A slow bottom (clay, cRatio < 1) has no critical angle and is lossy at every angle.

| Type | cRatio | Density (kg/m3) | Attenuation (dB/wavelength) | Source |
| --- | --- | --- | --- | --- |
| Rock / basalt | 3.0 | 2700 | 0.1 | representative |
| Gravel / cobble | 1.30 | 2100 | 0.6 | representative |
| Coarse sand | 1.20 | 2030 | 0.9 | representative |
| Fine sand | 1.145 | 1941 | 0.8 | Hamilton 1980 means |
| Silt | 1.057 | 1740 | 0.5 | Hamilton 1980 (0.5 dB/wavelength is k = 0.32 dB/m/kHz, inside Hamilton's 0.3 to 0.9 range for sandy silt) |
| Clay / soft mud | 0.98 | 1380 | 0.1 | Hamilton 1980 abyssal clay (deep-sea range 0.03 to 0.10) |

The default seabed is silt with 2 dB extra loss, chosen after earlier versions with sand and rock produced unrealistic trapped, noisy multi-bounce fields. The table's parameters were not validated against measured sediment; the Bellhop comparison (section 10) checks the implementation of the formula only.

A known mismatch: Bellhop uses one seabed sound speed for the whole run, while this model uses cRatio times the local water sound speed at each bounce. An optional `bathy.bottomSoundSpeed` (m/s, 0 = off) fixes the seabed speed for comparisons; it has no UI or scenario field yet.

### 6.2 Sea surface: wind-roughened coherent reflection

A rough surface scatters part of the incident energy away from the specular direction, so the coherent reflected energy falls. With wind speed U in m/s:

```latex
H_s = 0.0214\,U^{2},\qquad \sigma = H_s/4,\qquad \Gamma = 2k\sigma\sin\theta,\qquad |R|^{2} = e^{-\Gamma^{2}},\qquad \text{loss} = \min(25,\; 4.343\,\Gamma^{2})
```

Hs is the significant wave height of a fully developed sea (Pierson-Moskowitz), sigma the RMS surface height, and Gamma the Rayleigh roughness parameter. The loss is 10 log10(e) Gamma^2 = 4.343 Gamma^2 dB, capped at 25 dB. It rises with frequency, wind and grazing angle, so a calm sea reflects almost perfectly (surface ducts work) and a rough sea at high frequency removes steep rays quickly. The same |R| is used in the Lloyd-mirror weighting of source-side interference (section 7).

**Limits.** This is coherent loss only. It ignores bubble clouds, wave shadowing and surface backscatter (reverberation has its own model, section 9). The Bellhop check was fed this model's own loss table, so it confirms the angle convention and implementation, not the formula; the formula itself is \[untested\] against measurement. The interface warns at 8 m/s or more and 1 kHz or more.

### 6.3 Check values

Use these to confirm `boundary.js` (f = 1 kHz, c1 = 1500 m/s, rho1 = 1027 kg/m3).

| Bottom | 5 deg | 10 deg | 20 deg | 30 deg | 45 deg | 89 deg |
| --- | --- | --- | --- | --- | --- | --- |
| Silt (dB) | 0.56 | 0.94 | 3.82 | 8.42 | 10.12 | 10.95 |
| Fine sand (dB) | 0.26 | 0.44 | 0.67 | 2.54 | 7.02 | 8.68 |
| Rock (dB) | 0 | 0 | 0 | 0 | 0 | 2.21 |
| Clay (dB) | 10.22 | 23.19 | 22.82 | 19.24 | 17.91 | 17.28 |

Surface loss, U in m/s: Hs = 0.535 m at 5, 2.14 m at 10, 4.815 m at 15. Loss at theta = 10 deg, 1 kHz: 0.164 dB at 5 m/s, 2.631 dB at 10 m/s. At 5 deg, 1 kHz, 10 m/s: 0.663 dB. At 10 deg, 3.5 kHz, 10 m/s and at 30 deg, 1 kHz, 15 m/s the cap of 25 dB applies.

## 7. Ray tracing and transmission loss

Transmission loss (TL) is computed by tracing a fan of rays from the source through the sound speed field, following each ray's width as it spreads or focuses, adding absorption and boundary losses along the way, and summing the beams onto a range-depth grid. The code is `physics/raytrace.js` (one ray) and `physics/tl.js` (the field).

### 7.1 Why ray theory

Ray theory treats sound as rays that obey Snell's law. It is fast (about 0.9 s for a full 65 kyd field at Standard quality on one core), it shows the physics a user wants to see (ducts, shadow zones, convergence zones, bottom bounce), and it reduces cleanly to analytic cases for testing. Its weaknesses are real: no diffraction, no modal interference, singular intensity at caustics, and poor accuracy at low frequency in shallow water. The design therefore uses ray theory with **beam smoothing** (no caustic singularities), adds explicit patches where an error was measured (shadow-zone floor, Lloyd mirror), and shows validity warnings (section 10). A coherent method (normal modes or parabolic equation) is the planned upgrade for low frequency and is not built.

### 7.2 Ray equations

A ray is parameterised by arc length s. The state is y = \[r, z, xi, zeta, q, p\], where the ray angle a is measured below horizontal, xi = cos(a)/c and zeta = sin(a)/c (the slowness components), and (q, p) are the dynamic-ray variables.

```latex
\frac{dr}{ds} = c\,\xi,\quad \frac{dz}{ds} = c\,\zeta,\quad \frac{d\xi}{ds} = -\frac{c_r}{c^{2}},\quad \frac{d\zeta}{ds} = -\frac{c_z}{c^{2}}
```

```latex
\frac{dq}{ds} = c\,p,\qquad \frac{dp}{ds} = -\frac{c_{nn}}{c^{2}}\,q,\qquad c_{nn} = c_{rr}\sin^{2}a - 2c_{rz}\sin a\cos a + c_{zz}\cos^{2}a
```

The first four equations are Snell's law in differential form: in a range-independent ocean xi = cos(a)/c is constant, so a ray bends toward lower sound speed and turns where c reaches c0 / cos(a0). The pair (q, p) is the standard dynamic ray system (Cerveny; Porter and Bucker 1987): q is the width of the ray tube per radian of launch angle, so the beam width at arc length s for a fan with angular spacing da is W = |q| da. c\_nn is the second derivative of sound speed normal to the ray, which is why section 5 smooths c\_zz.

**Initial conditions** for a source at depth zs and launch angle a0: r = 0, z = zs (clamped to 0.01 m below the surface and 0.01 m above the seabed), xi = cos(a0)/c0, zeta = sin(a0)/c0, q = 0, p = 1/c0 with c0 the sound speed at the source. In a uniform medium this gives q = s (arc length), the geometric spreading of a point source.

### 7.3 Numerical integration and boundaries

1. Integrate with classical fourth-order Runge-Kutta, step ds = clamp(rmax / 2500, 2 m, 25 m) (23.8 m for the default 65 kyd). The six-component state is advanced four times per step, each calling `env.sample(r, z)`.
2. After each step, test for the surface (z < 0): the crossing fraction is f = z\_old / (z\_old - z\_new). For the seabed (z > bottomDepth(r)): find the crossing by 30 bisection steps on the segment.
3. For the partial step, accumulate absorption: loss += alpha(z\_mid, r\_mid) x segment length / 1000, with alpha in dB/km evaluated at the segment midpoint.
4. At a **surface** hit with grazing angle g = asin(|zeta c|): add `surfaceLossDB(g, f, wind, c)`, flip the vertical direction (zeta = |zeta|), place z = 0.001 m.
5. At a **bottom** hit: the seabed normal is n = (-sin(phi), cos(phi)) with phi = atan(slope); grazing angle g = asin(|t . n|) for unit tangent t; add `bottomLossDB`; reflect the tangent, t' = t - 2 (t . n) n, and place the ray 0.001 m above the seabed.
6. Stop when r >= rmax, when xi <= 0 (the ray turned back toward the source, possible after a steep slope reflection), when accumulated loss exceeds the cap (130 dB for TL, 120 dB for display rays), or after 60 000 steps.

### 7.4 The reflection jump in the dynamic ray (a bug worth remembering)

When a ray reflects from a boundary where the sound speed has a gradient, p must jump or the beam width q grows without bound over many bounces. Unfolding the reflection turns the boundary into a kink in c whose normal derivative flips sign; integrating dp/ds across the kink gives (Porter and Bucker 1987):

```latex
\Delta p = \frac{2\,q\,g_N\cos^{2}\theta}{c^{2}\sin\theta},\qquad g_N = \nabla c\cdot\mathbf N
```

N is the unit normal pointing out of the water (-z at the surface; into the seabed at the bottom), theta the grazing angle (sin theta floored at 1e-3). The first version of this tracer omitted the jump. Comparison with Bellhop showed TL 6 to 60 dB too high in 100 to 300 m of water (114 dB against 61 dB at 20 km over a lossless rock bottom): q grew to 1e14 to 1e16 m instead of about 3e4 m after many bounces. With the jump, q matches finite-difference neighbour rays within 1 to 5 percent (before: off by 10 to 10 million times in shallow water, up to 2.5 times in 3000 m). Keep an option `noReflectionJump` for tests only. Lesson: any ray model needs a many-bounce shallow-water test against an independent code.

### 7.5 Intensity, beams and the TL grid

**Power conservation.** An isotropic source with unit intensity at 1 m radiates 2 pi cos(a0) da of power into the launch-angle band da (solid angle between a0 and a0 + da). At range r that power crosses a ring of area 2 pi r W, so the beam's mean intensity is:

```latex
I = \frac{\cos a_0\; da}{r\,W}\;10^{-L/10},\qquad W = \max\bigl(|q|\,da,\; \Delta z\cos\theta_r\bigr)
```

L is the accumulated absorption plus boundary loss in dB, and theta\_r the local ray inclination. In free space this gives I = 1/r^2, so TL = -10 log10 I = 20 log10 r (spherical spreading, referenced to 1 m). The floor on W of one depth cell prevents beams thinner than the grid from aliasing.

**Hat beams.** Each beam is spread over depth with a triangular ("hat") weight w = 1 - |z\_cell - z\_ray| / Wz, with half-width Wz = W / cos(theta\_r). A triangle of half-width W and peak 1 has area W, so the beam carries exactly the power computed above. Rays are launched uniformly from -80 to +80 degrees, spacing da = 160 deg / (nRays - 1) in radians. Cells use centres at (j + 0.5) dr and (i + 0.5) dz, and each segment of the ray is binned by interpolating q and L linearly along the segment.

**Shadow-zone floor.** Rays leave real shadow zones empty, giving infinite TL. A floor stands in for diffraction and scattering:

```latex
I_{floor} = 10^{-F/10}\;\frac{10^{-\alpha_s r/10}}{r^{2}},\qquad TL = \max\bigl(0,\; -10\log_{10}(I + I_{floor})\bigr)
```

F defaults to 30 dB below spherical spreading (a user control, range 10 to 60) and alpha\_s is the absorption at the source depth in dB per metre. It is an unvalidated knob. Bellhop's coherent field behind a seamount is deeper in shadow than this floor allows (p90 error about 5.8 dB there).

**Vertical beam pattern for active sonar.** A second field, `TLb`, weights each ray by a Gaussian power pattern in launch angle off the beam axis (tilt), with the -3 dB point at half the stated vertical beamwidth and a cut-off at -40 dB:

```latex
w_b = \exp\!\left(-\tfrac12\left(\frac{\Delta a}{(B_v/2)/1.17741}\right)^{2}\right),\quad w_b < 10^{-4} \Rightarrow 0
```

Passive 1-way detection uses the omnidirectional TL; 2-way echo and reverberation use TLb. A beamwidth of 180 degrees or more switches the weight to 1. This replaced an earlier flat window with taper, which was 1.2 to 3 dB too lossy on average and about 10 dB at the 90th percentile for narrow beams. The pattern is not a real array response: no sidelobes.

### 7.6 Lloyd-mirror source weight

A source within a few wavelengths of the surface interferes with its own surface image. A ray launched at +a and its surface-reflected partner at -a arrive with path difference 2 zs sin a and a pi phase flip, so their coherent sum is |1 - R e^{i phi}|^2 rather than the incoherent 1 + R^2. With k = 2 pi f / c and R = 10^(-surfaceLoss / 20):

```latex
w_{L} = \max\!\left(0,\ \frac{1 + R^{2} - 2R\cos\varphi\ \mathrm{sinc}(\kappa)}{1+R^{2}}\right),\quad \varphi = 2kz_s\sin|a_0|,\quad \kappa = k z_s\cos a_0\,\max(da,\,0.1)
```

The cosine term is averaged over a fixed 0.1 rad of launch angle (that is the sinc factor), not over the ray spacing, so the result does not depend on ray count (an earlier version tied to ray spacing broke the grid and reciprocity tests). When zs is many wavelengths the sinc is near 0 and w\_L is about 1. Without this weight, ray theory over-predicted level for a shallow source against coherent Bellhop averaged over range by 18 to 19 dB at 0.1 wavelength depth, 10 to 12 dB at 0.3 to 0.4, 4 to 8 dB at 0.7 to 1.3, and about 0.5 dB beyond 3 wavelengths. After it, bias is within about +/-1 dB at 0.4 wavelength or more in 300 m water. In 100 m water at 50 to 100 Hz (about 3 modes) it over-corrects by 2 to 7 dB, where ray theory is poor anyway. **Source side only**: a receiver or target near the surface has its own image and is not corrected.

### 7.7 Quality settings

| Quality | Rays | Range cells | Depth cells | Typical use |
| --- | --- | --- | --- | --- |
| Draft | 600 | 300 | 150 | First result in about 0.2 s; plan-view fans |
| Standard | 1500 | 500 | 220 | Default |
| Fine | 3200 | 800 | 320 | When a result sits near a threshold |

Measured against a 10 000-ray reference at 1 kHz, 100 m source, 3000 m water, points 4 to 55 km (4.4 to 60 kyd): Standard median error 0.27 to 0.31 dB, p90 2.3 to 2.8 dB, worst 7 to 12 dB (at caustics); Fine median 0.12 to 0.19, p90 0.9 to 1.2, worst 3 to 5 dB; 6000 rays median 0.05 to 0.08, p90 0.4 to 0.6 dB. Grid size barely matters (median 0.03 to 0.12 dB), so ray-count noise is the main numerical error. These show consistency, not physical accuracy.

### 7.8 Algorithm

```text
computeTL(env, opts):
  dr = rmax/nr ; dz = zmax/nz ; da = 2*maxAngle/(nRays-1)       (maxAngle = 80 deg)
  I, Ib = zero grids nr*nz ; bnd = per-range-bin boundary illumination (section 9)
  for k in 0..nRays-1:
    a0 = -maxAngle + k*da ; wL = lloydWeight(a0, zs, f, c(zs), wind, da)
    wb = beam weight(a0 - tilt) ; (1 if omni)
    marchRay(env, a0, onBoundary, visit):
      onBoundary: add illumination to bnd bins over footprint F = W/sin(graz)
      visit(segment): for each range cell centre inside [r0, r1]:
         interpolate z, q, L ; W = max(|q|*da, dz*cosT) ; amp = wL*cos(a0)*da/(r*W)*10^(-L/10)
         spread amp*hat over the depth cells within +/-Wz ; add to I, and amp*hat*wb to Ib
  TL  = max(0, -10 log10(I  + Ifloor)) ; TLb = same with Ib
  return {TL, TLb, nr, nz, dr, dz, bnd}
```

### 7.9 Regression values

Original code, Standard quality, mid-latitude summer ocean, flat 3000 m silt seabed (2 dB extra loss), source 100 m, 1 kHz, wind 5 m/s, omni beam, rmax 65 kyd, no reverberation. The values depend on ray-count noise, so accept a rebuilt tracer if it is within 3 dB at each point and shows the same structure: a shadow zone, then a convergence-zone rise near 30 kyd.

| Range (kyd) | Depth (m) | TL (dB) |
| --- | --- | --- |
| 1 | 100 | 56.95 |
| 5 | 100 | 77.24 |
| 5 | 150 | 77.91 |
| 10 | 150 | 86.32 |
| 20 | 150 | 83.18 |
| 30 | 150 | 84.23 |
| 40 | 150 | 88.91 |
| 50 | 150 | 94.16 |
| 55 | 150 | 94.32 |

The 1 kyd value is below the spherical-spreading figure (59.2 dB plus absorption) because the range cell is 130 m wide and the field is rough within a few cells of the source; do not use it as a test target and keep ranges beyond about 2 kyd in comparisons, as the Bellhop studies did.

## 8. Sonar equations, detector theory and probability of detection

Detection is a comparison of the signal-to-noise ratio (SNR) at the detector with the SNR that gives a 50 percent chance of detection (DT50). The probability of detection (PD) then follows from the statistics of an energy detector, with uncertainty in received level integrated out. The code is `physics/detection.js` and `physics/noise.js`.

### 8.1 Sonar equations

All levels are in dB. NL is the band noise level (section 4.4), DI the receiving directivity index, and NL\_eff = NL - DI the noise referred to the beamformer output.

```latex
\text{Passive (1-way):}\quad SNR = SL_t - TL - NL_{eff}
```

```latex
\text{Active (2-way):}\quad SNR = SL + TS - 2\,TL_b - NL_{eff}
```

SL\_t is the target's radiated noise in the receiver band at 1 m, SL the sonar source level, TS the target strength. TL is read from the omnidirectional field at the target depth (passive receive assumed omni in the vertical); TL\_b comes from the beam-weighted field, so the vertical beam pattern shapes both the outgoing ping and the returning echo path. The same TL is used both ways (reciprocity: sonar and target depths are fixed and the ray paths are reversible). Signal excess is SE = SNR - DT50.

**Figure of merit (FOM)** is the largest TL that still gives 50 percent detection. It turns the field of TL into a single number and shows where convergence zones bring detection back:

```latex
FOM_{passive} = SL_t - NL_{eff} - DT_{50},\qquad FOM_{active} = \tfrac12\,(SL + TS - NL_{eff} - DT_{50}) \;\text{(per way)}
```

### 8.2 The detector: exact energy (radiometer) detector

For an unknown, noise-like signal in noise, the optimum detector sums the energy in the band over the integration time. With bandwidth B and integration time T the statistic uses N = 2BT real samples, so BT is the time-bandwidth product. Let rho be the in-band input SNR as a power ratio. Under noise only, the normalised energy is chi-square with N degrees of freedom; with a Gaussian signal present, the same statistic divided by (1 + rho) is chi-square with N degrees of freedom. Fixing the false-alarm probability Pfa sets the threshold, and PD follows:

```latex
\lambda:\; P(\chi^{2}_{2BT} > \lambda) = P_{fa},\qquad P_D = Q_\Gamma\!\left(BT,\ \frac{\lambda}{2(1+\rho)}\right)
```

Q\_Gamma(a, x) is the regularised upper incomplete gamma function, and P(chi-square with N degrees of freedom > x) = Q\_Gamma(N/2, x/2). For very large time-bandwidth products (BT above 50 000) the code switches to the Gaussian deflection approximation, which agrees to better than 0.1 dB there:

```latex
P_D = Q\!\left(Q^{-1}(P_{fa}) - \sqrt{BT}\,\rho\right)
```

Before 2026-10-17 the tool used the Gaussian approximation everywhere. It understated the SNR needed at 50 percent PD (Pfa = 1e-4) by about 0.5 dB at BT = 100, 1.6 dB at BT = 10 and 5 dB at BT = 1, so the exact form replaced it.

**Scope.** This is a non-coherent detector for a Gaussian signal. Matched filtering and coherent integration against a known waveform are not modelled; for those, use manual DT (below) or a larger effective BT.

**Numerical methods, to be reproduced without a library.**

1. erfc: the Numerical Recipes `erfcc` Chebyshev fit, error below 1.2e-7. Q(x) = 0.5 erfc(x / sqrt 2).
2. Q inverse: Acklam's rational approximation of the normal quantile (p clamped to \[1e-12, 1 - 1e-12\]).
3. Log-gamma: the Lanczos series with six coefficients (Numerical Recipes `gammln`).
4. Q\_Gamma(a, x): for x < a + 1 the power series; otherwise the Lentz continued fraction; both to a relative tolerance of 1e-15, at most 5000 terms.
5. Chi-square upper quantile: bisection (200 iterations) between 0 and N + 40 sqrt(2N) + 100.

### 8.3 Level uncertainty and the PD curve

Received level is never exactly the ray-theory value, because of propagation fluctuation, ray-theory error and target fluctuation. The detector curve is therefore averaged over a Gaussian spread of sigma dB (default 6 dB) in received level:

```latex
\overline{P_D}(s) = \frac{\sum_{k=0}^{40} w_k\,P_D(s + \sigma x_k)}{\sum_k w_k},\quad x_k = -4 + \tfrac{8k}{40},\quad w_k = e^{-x_k^{2}/2}
```

The curve is tabulated for SNR from -80 to +80 dB in 0.25 dB steps and read by linear interpolation. DT50 is found by bisection (50 iterations) on the monotone table. The default of 6 dB is a judgement: against Bellhop the ray field had median error near 3 dB and 90th-percentile error near 9 dB in difficult geometries (section 10), and the interface warns for values below 3 dB.

**Manual mode** replaces the detector with a fixed threshold and a normal spread: PD = Phi((SNR - DT) / 2 dB), defaults DT = 10 dB and spread 2 dB, so that the user can enter a measured detection threshold or a coherent-processing result.

**Detector settings (defaults):** mode theory; Pfa = 10^-4 (exponent 4); bandwidth = the sonar bandwidth (100 Hz); integration time T = 10 s, so BT = 1000; level uncertainty 6 dB; the "detected" decision threshold is PD >= 50 percent.

### 8.4 Active detection limited by reverberation

An echo competes with noise and with reverberation (section 9). Each interferer has its own threshold, and the two are combined as powers normalised to those thresholds:

```latex
SE_N = E - NL_{eff} - DT_{50},\quad SE_R = E - RL - DT_{rev},\quad E = SL - 2\,TL_b + TS
```

```latex
SE = -10\log_{10}\!\left(10^{-SE_N/10} + 10^{-SE_R/10}\right),\qquad P_D = \overline{P_D}(DT_{50} + SE)
```

If there is no reverberation (RL below -150 dB or reverberation switched off) SE = SE\_N, which reduces exactly to the noise-limited SNR. Where SE\_N equals SE\_R, SE is 3 dB lower than either (for example, two margins of 10 dB give 6.99 dB). DT\_rev defaults to 6 dB and is separate from the noise threshold, because time-bandwidth processing gain does not help against reverberation, which is correlated with the signal. **Limit:** reverberation is not Gaussian noise, so this is a heuristic rather than a derived detector; it is \[untested\] against an independent reverberation-limited model.

### 8.5 Outputs computed from a TL field

| Function | Output |
| --- | --- |
| `computePdFields` | PD and signal-excess grids for 1-way and 2-way over the whole range-depth plane; 2-way uses TLb and the reverberation level in each range bin |
| `analyseRow` | At the target depth, every range cell: TL, SNR, PD (1-way and 2-way), echo, noise and reverberation levels, SE\_N and SE\_R |
| `intervals(r, pd, th)` | All range intervals with PD >= threshold, with linear-interpolated crossing points, so convergence zones and shadow gaps both show |
| `firstDrop` | The "classic" detection range: the first range where PD falls below the threshold (0 if already below at the first cell) |
| `maxRange` | End of the last interval, which includes convergence zones |
| `reverbLimitedFrom` | First range where SE\_R < SE\_N |
| `rangeByDepth` | For each depth row, the end of the first run with PD >= threshold and the furthest wet cell with PD >= threshold |
| `fomPassive`, `fomActive` | Figures of merit above |

Detection ranges are reported in kyd, and detection range versus sonar depth and target depth sweeps reuse these functions at Draft quality.

### 8.6 Defaults and check values

Default platform (Variable-depth sonar preset, placeholder values): 1 kHz, bandwidth 100 Hz, DI 18 dB, source level 215 dB, depth 100 m, vertical beamwidth 30 degrees, tilt 0. Default target (typical submarine preset, placeholder): TS 15 dB, radiated 125 dB, depth 150 m. Noise: shipping 0.5, wind 5 m/s, offset 0.

| Quantity | Expected |
| --- | --- |
| Q inverse of 1e-4 | 3.719 |
| Q(1.96) | 0.0250 |
| Chi-square upper quantile, 2000 d.o.f., Pfa 1e-4 | 2243.81 |
| DT50, exact detector, sigma 0, Pfa 1e-4, BT = 1 | 10.90 dB |
| same, BT = 10 | 2.33 dB |
| same, BT = 100 | -3.77 dB |
| same, BT = 1000 | -9.13 dB |
| DT50, default (BT 1000, sigma 6 dB) | -9.29 dB |
| PD at SNR -20, -10, -5, 0, 5, 10 dB (default curve) | 0.042, 0.454, 0.757, 0.935, 0.990, 0.999 |
| Manual mode, DT 10 dB | DT50 = 10.00 dB |
| NL band (1 kHz, 100 Hz, s 0.5, w 5), NL\_eff with DI 18 | 80.95 dB, 62.95 dB |
| FOM passive; FOM active per way (default platform and target) | 71.34 dB; 88.17 dB |
| At TL = 70 dB: passive SNR; active SNR | -7.95 dB; 27.05 dB (echo 90 dB) |
| At TL = 70 dB with no reverberation: SE\_N = SE | 36.34 dB |

## 9. Reverberation model

An active echo competes with reverberation, the sound scattered back from the surface, the seabed and the water volume. At short and medium range in deep water this, not noise, usually limits active detection, so ignoring it overstates active range. The model is first-order and monostatic (one sonar transmits and receives) and is resolved by ground range. The code is `physics/reverb.js`, plus boundary illumination gathered inside `computeTL` while the rays are traced. It is computed once per field with a source level of 0 dB; each sensor then adds its own source level.

### 9.1 Geometry and structure

A pulse of length tau at the sonar occupies, at ground range r, a ring of width c tau / 2. With horizontal beamwidth Theta (radians) the scattering area for a boundary is A = (c tau / 2) r Theta. The same ring, times depth, gives the scattering volume in the water.

**Boundary reverberation (surface and seabed).** Every ray that touches the boundary at range r deposits its incident intensity over a footprint along the boundary:

```latex
I_{inc} = w_L\,\frac{\cos a_0\,da}{r\,W}\,10^{-L/10},\qquad W = \max\bigl(|q|\,da,\ \Delta r\,\sin\gamma\bigr),\qquad F = \frac{W}{\sin\gamma}
```

Here gamma is the grazing angle (sin gamma floored at 0.02), Delta r the range-cell width, and the intensity is the one from section 7.5. The footprint of length F centred on r is shared among the range bins it overlaps, in proportion to the overlap, and each contribution is multiplied by the vertical beam weight. Two sums are kept per bin, for surface and for seabed separately: the incident intensity, and the incident intensity times the backscatter strength S (a linear ratio):

```latex
\Sigma_I = \sum I_{inc}\,\frac{\text{overlap}}{\Delta r}\,w_b,\qquad \Sigma_{IS} = \sum I_{inc}\,\frac{\text{overlap}}{\Delta r}\,w_b\,S,\qquad RL_{bnd} = SL + 10\log_{10}\bigl(A\,\Sigma_I\,\Sigma_{IS}\bigr)
```

The product of the two sums is the monostatic form of sum over outgoing paths i and returning paths j of I\_i I\_j S: sound goes out along any ray that lights the patch and comes back along any ray that leaves it. Because the beam weight w\_b appears in both sums, transmit and receive patterns both apply. **Approximation:** S is taken at the angle of the returning ray rather than computed for every i-j pair.

**Volume reverberation.** Using the beam-weighted TL field, at range r:

```latex
RL_{vol} = SL + 10\log_{10}\!\left[\frac{c\tau}{2}\,r\,\Theta\int_0^{z_b(r)} S_v(z)\,I(r,z)^{2}\,dz\right],\qquad I = 10^{-TL_b/10}\ \ (S_v \text{ linear})
```

I appears squared because the sound is attenuated and spread on the way out and again on the way back. The integral runs over the wet depth cells only.

**Total.** RL = SL + 10 log10(L\_surface + L\_bottom + L\_volume) with each L the linear term including its A, and a floor of -200 dB for an empty contribution. In `computeFieldJob`, any bin with RL not above -400 dB is set to -400 so that interpolation stays finite.

### 9.2 Scattering strengths

**Surface: Chapman-Harris (1962), in the form given by Urick.** Grazing angle theta in degrees (clamped to 0.5 to 90), frequency f in Hz (clamped to 400 to 6400), wind speed v in knots (v = 1.944 x wind in m/s, at least 1):

```latex
\beta = 158\,\bigl(v\,f^{1/3}\bigr)^{-0.58},\qquad S_s = 3.3\,\beta\,\log_{10}\!\frac{\theta}{30} - 42.4\,\log_{10}\beta + 2.6\ \ \text{dB}
```

It is an empirical fit for 400 to 6400 Hz; outside that band the frequency is clamped, so results are indicative only. It has no bubble-cloud or breaking-wave term.

**Seabed: Lambert's rule.** S\_b = mu + 20 log10(sin theta) dB, with sin theta floored at 0.02 and mu by bottom type, plus an optional user offset (`bottomScatterOffset`, dB):

| Type | Rock | Gravel | Coarse sand | Fine sand | Silt | Clay | Unknown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mu (dB) | -17 | -22 | -24 | -27 | -32 | -35 | -30 |

These are typical literature values and are \[placeholder\] for a specific site. The Lambert form is chosen because it is simple and widely used for backscatter at moderate grazing angle; it fails at low grazing angle, where measured strength falls faster.

**Volume.** The scattering strength per unit volume is background plus an optional deep scattering layer (a Gaussian in depth):

```latex
S_v(z) = 10^{S_{v0}/10} + 10^{S_{v,dsl}/10}\exp\!\left(-\tfrac12\left(\frac{z-z_{dsl}}{t_{dsl}/2.355}\right)^{2}\right)
```

Defaults: S\_v0 = -75 dB, layer off; when on, centre 400 m, thickness (full width at half maximum) 150 m, strength -65 dB. The layer is a shallow band of migrating organisms that scatters strongly and can dominate reverberation at some depths.

### 9.3 Defaults

Pulse length 0.1 s, horizontal beamwidth 20 degrees (vertical beamwidth 30 degrees comes from the sonar settings), volume scattering -75 dB, deep scattering layer off, reverberation detection threshold DT\_rev 6 dB. With these defaults, the sample submarine is reverberation-limited at nearly all ranges, which is realistic for a loud active ping in deep water.

### 9.4 Verification and limits

Verified: volume reverberation agrees with an analytic calculation to about 2.5 dB (1.7 dB observed) on a simple field; a narrower beam lowers reverberation as it should; TL along the beam axis is unchanged by switching reverberation on. The surface and seabed scattering strengths and the boundary-illumination approach have not been compared with another code or with measurements \[untested\].

Known limits, in order of importance:

1. **Arrival time is taken as ground range.** Echoes and reverberation from the same range bin are assumed to arrive together, so the time spreading of multipath (a steep ray arrives later than a flat one) is ignored. Real reverberation is smeared in time.
2. First-order only: no multiple scattering, no bistatic geometry, no sidelobes, no Doppler or frequency discrimination between a moving target and stationary reverberation.
3. The surface strength is an empirical fit confined to 400 to 6400 Hz.
4. Seabed mu are generic and one value covers every angle through Lambert's rule.
5. Reverberation is computed separately along each radial, with no azimuthal variation in the scatterers.

### 9.5 Check values

Grazing-angle strengths (dB), 1 kHz:

| Angle (deg) | 5 | 10 | 20 | 30 | 45 |
| --- | --- | --- | --- | --- | --- |
| Surface, wind 5 m/s | -70.28 | -59.24 | -48.20 | -41.74 | -35.28 |
| Surface, wind 10 m/s | -53.43 | -46.04 | -38.66 | -34.34 | -30.02 |

Surface at 3 kHz, wind 5 m/s: -51.98 dB at 10 degrees and -37.83 dB at 30 degrees. At 200 Hz the frequency clamps to 400 Hz, giving -65.89 dB at 10 degrees (the same as 400 Hz).

Seabed: silt -47.21, -41.32, -35.01, -32.00 dB at 10, 20, 45 and 90 degrees; fine sand -42.21, -36.32, -30.01, -27.00; rock -32.21, -26.32, -20.01, -17.00. Volume at 0 m with defaults: -75.00 dB; at the layer centre with the layer on: -64.59 dB.

Reverberation level with SL = 0 dB (add the real source level), mid-latitude summer ocean, flat 3000 m silt seabed, source 100 m, 1 kHz, wind 5 m/s, vertical beam 30 degrees, pulse 0.1 s, horizontal beam 20 degrees, Standard quality, defaults for scattering:

| Range (kyd) | Total (dB) | Surface (dB) | Bottom (dB) | Volume (dB) |
| --- | --- | --- | --- | --- |
| 2 | -128.59 | -166.26 | -200 (none) | -128.59 |
| 5 | -135.35 | -196.00 | -157.59 | -135.37 |
| 10 | -139.20 | -179.25 | -146.97 | -140.00 |
| 20 | -149.11 | -174.13 | -159.42 | -149.55 |
| 30 | -151.43 | -179.50 | -171.33 | -151.49 |
| 40 | -157.51 | -183.83 | -171.38 | -157.71 |
| 55 | -155.80 | -194.10 | -162.88 | -156.75 |

A rebuilt model should match these to within about 3 dB at each range, and should show volume reverberation dominating at short and medium range, with a bottom-bounce contribution appearing at 5 to 10 kyd.

## 10. Verification and measured accuracy

This section is the evidence base. A rebuilding AI should reproduce each test and expect numbers of the same size. Evidence tags: \[analytic\] exact closed form; \[measured\] compared against an independent code; \[rule\] a stated engineering rule; \[placeholder\] a parameter table not independently validated; \[untested\] never checked.

### 10.1 Analytic checks \[analytic\]

| Test | Expected result |
| --- | --- |
| Isovelocity deep water, source and receiver, direct path plus surface and bottom images | Ray TL equals the direct + image closed form within 0.05 dB |
| Linear sound-speed gradient | For gradient g = 0.05 1/s and c0 = 1500 m/s the ray path is a circular arc of radius R = c/(g cos a): turning depth within 3 m of the prediction and range of the turning point (apex) within 40 m of R sin(a0) |
| Horizontal gradient (Snell invariant across a front) | Ray position error about 0.1 m at 15, 30 and 45 km (16.4, 32.8 and 49.2 kyd) |
| Mackenzie sound speed, Francois-Garrison vs Thorp | Reference values in section 4 tables; absorption agrees with Thorp within the band stated there |
| Free-space spreading | TL = 20 log10(r) at 1 m reference, exact at 1 and 2 km (confirmed against Bellhop too) |

### 10.2 Numerical convergence \[measured\]

Setup: 1 kHz, 100 m source, 3000 m water, points 4 to 55 km (4.4 to 60 kyd) and 30 to 1500 m depth, compared with a 10 000-ray fine-grid reference of the same code.

| Quality | Median error | 90th percentile | Worst |
| --- | --- | --- | --- |
| Standard (1500 rays) | 0.27-0.31 dB | 2.3-2.8 dB | 7-12 dB at caustics |
| Fine (3200 rays) | 0.12-0.19 dB | 0.9-1.2 dB | 3-5 dB |
| 6000 rays | 0.05-0.08 dB | 0.4-0.6 dB | - |

Grid resolution barely matters (median 0.03-0.12 dB). Reciprocity, |TL(100 to 300 m) - TL(300 to 100 m)|: median 0.28 dB, p90 0.8-1.4 dB, worst up to 4.3 dB. Absorption is additive. These run in `tests/validation.test.mjs` (about 70 s).

### 10.3 Independent code comparison \[measured\]

Reference: the C++ port of Bellhop (bellhopcuda, commit d28b217, GPL v3, CPU-only 2-D build), not the original Fortran. Build: `cmake .. -DCMAKE_BUILD_TYPE=Release -DBHC_ENABLE_CUDA=OFF -DBHC_DIM_ENABLE_3D=OFF -DBHC_DIM_ENABLE_NX2D=OFF`. A dev-only bridge (`tools/bellhop.mjs`) writes Bellhop .env and .bty files from a scenario (absorption as dB per wavelength, Rayleigh-equivalent bottom) and reads the .shd output. The offline AI will not have Bellhop; it should instead treat the numbers below as acceptance targets for its own implementation and, if it can, validate against any ray or beam code it has.

Matching rules for fair comparison: wind 0, bottom extra loss 0, both codes incoherent with hat beams, points with TL below 110 dB and range above 1 km, Bellhop depth box = seabed + 50 m (a too-tight box cut off bottom-bounce rays and produced false shadow), and one common seabed sound speed (Bellhop uses a single value; the project exposes optional `bathy.bottomSoundSpeed` for this, not in the UI).

| Comparison | Result (ours minus Bellhop) |
| --- | --- |
| Deep, summer / winter duct / front, sources 10-150 m, 200 Hz and 1 kHz, incoherent | median 0.05-0.2 dB, p90 0.3-1.2 dB, bias +0.06 to +0.16 dB (0.14 to 0.05 median after the reflection fix) |
| Same, worst points | 10-17 dB at isolated caustics and shadow edges |
| Flat 100 and 300 m water | median 0.35-0.6 dB, p90 1.2-3.9 dB |
| Slopes | median 0.1-0.6 dB |
| Seamount | median 0.4 dB, p90 about 5.8 dB (shadow behind the peak: ours has a leakage floor) |
| Seabed types (rock, gravel, coarse sand, fine sand, silt, clay) | median 0.05-0.84 dB, p90 0.15-2.3 dB |
| Wind 5, 10, 15 m/s at 1 and 3.5 kHz | median 0.4-0.85 dB, p90 2-3 dB; wind changes our TL by up to 18 dB so the test has power |

Limits of the wind and seabed rows: Bellhop was fed the project's own roughness-loss and sediment tables, so these confirm the implementation (including the grazing-angle convention), not the formula or the sediment parameters. Those remain \[placeholder\].

### 10.4 Coherent interference ignored by ray theory \[measured\]

Against coherent Bellhop, the incoherent field is right on average but not point by point: with a 250 m intensity smoothing, bias -0.4 to +0.3 dB, median 0.4-1.6 dB, p90 1.9-4.5 dB; raw points have median about 2.9 dB, p90 about 9 dB, max 35-42 dB. A single-range prediction can be off by about 9 dB one time in ten. This is why the detection chain averages over level uncertainty (sigma default 6 dB, section 8) and why the UI warns when sigma is below 3 dB.

### 10.5 The reflection-jump bug (lesson)

Symptom: in 100-300 m water the TL was 6 to 60 dB too high versus Bellhop (114 dB against 61 dB at 20 km, 21.9 kyd, over lossless rock). Cause: the dynamic-ray variables (q, p) were left unchanged at boundary reflections. With a sound-speed gradient at the boundary, p must jump by dp = 2 q gN cos^2(theta) / (c^2 sin(theta)), gN = grad(c) dot N, N the outward normal (Porter and Bucker 1987, derived by unfolding the reflection). Without it q grew to 1e14-1e16 m instead of about 3e4 m. Rule for the rebuilder: implement the jump before any shallow-water test, and test with a lossless rock bottom against an independent solution.

### 10.6 Near-surface source (Lloyd mirror) \[measured\] and \[rule\]

Ray theory over-predicts a very shallow source. Averaged over range against coherent Bellhop (100 and 300 m water, 50-500 Hz, sources 3, 10, 25 m): too loud by 18-19 dB at 0.1 wavelength depth, 10-12 dB at 0.3-0.4, 4-8 dB at 0.7-1.3, about 0.5 dB beyond 3 wavelengths. The source weight of section 7 (Lloyd mirror, fixed 0.1 rad angle averaging) brings the bias within about +-1 dB (median 1.2-2.5 dB, p90 4-6 dB) at 0.4 wavelength or deeper in 300 m water. In 100 m water at 50-100 Hz (about three modes) it over-corrects by +2 to +7 dB, where ray theory is weak anyway. The validity module encodes this as a \[measured\] warning (source shallower than 2 wavelengths); it now holds 14 warning conditions in all (trapped-mode count in shallow water, water depth in wavelengths, near-surface source, wind at 1 kHz or more, DI inconsistent with the vertical beamwidth, below 100 Hz, sloping bottom, sigma below 3 dB, three reverberation-band and wind cautions, and a general accuracy note); 8 existed when the Bellhop work finished.

### 10.7 Off-axis radial and test inventory

The plan view uses one radial per bearing over sampled terrain; a non-symmetric radial (seamount off-axis) was cross-checked against Bellhop on the same terrain sample. The full suite is 32 test files (31 fast ones plus the slow validation file); all pass at the time of writing. Regression numbers (default DT50 -9.29 dB; TL 77.24 dB at 5 kyd, 100 m) are in section 8 and appendix 20.

### 10.8 What is not verified

Shallow water at low frequency against modes; Pekeris or KRAKEN comparison; Fortran Bellhop; Gaussian-beam runs; sediment and rough-surface parameter tables against measurements; reverberation and noise against data; scattering from the sea floor beyond Lambert's rule. Anyone using the tool for real decisions must treat results as training-grade.

## 11. The 2.5-D plan view

The section view is a 2-D vertical slice. The plan view answers "what does the map look like at the target depth" by running many independent 2-D slices (radials) from the sensor and interpolating between them. It is called 2.5-D because azimuthal coupling (horizontal refraction, out-of-plane scattering) is ignored: each radial is a separate range-dependent 2-D problem.

### 11.1 Map frame and geodesy

The scenario area is a square of side `sizeM` (default 120 nm, 1 nm = 1852 m) centred on (lat0, lon0) = (35, -40). Local coordinates are x east, y north in metres, north up, bearings clockwise from true north. Geodesy (`common/geo.js`) uses a sphere of radius R = 1852 x 60 x 180 / pi (so 1 nm is exactly one arc-minute), good to about 0.3 % against WGS-84, far inside acoustic uncertainty. Functions: `distanceBearing` (haversine distance, initial and back bearing), `destination`, `toLocal`/`fromLocal` (azimuthal equidistant tangent plane; distances and bearings from the origin are exact). Underwater distances are shown in kiloyards (1 kyd = 914.4 m) in the UI; the physics works in metres.

### 11.2 Radial fan

For a sensor at (x, y) the fan holds N bearings evenly spaced over 360 degrees (default N = 72, so 5 degrees apart). `planFan` returns the single bearing \[0\] when the environment is azimuthally uniform (`azimuthallyUniform`: flat terrain, or a seamount centred within 1 m of the platform), which cuts the cost by a factor N. Each radial is the same job as a section view (`computeFieldJob`, section 7) with the bathymetry replaced by a sampled profile:

`radialBathy` returns the base bathymetry with `type: 'sampled'`, `profile` = depths along the bearing rounded to 0.1 m, `profileStep` = 100 m, `depth` = max of the profile. `terrainProfile` samples the terrain along the great-circle path at 100 m steps. Terrain kinds: flat (default 3000 m), slope (bearing, start -10 nm, end +10 nm, shallow depth 200 m, linear ramp between), seamount (Gaussian of height 2000 m and sigma 3 nm at map position smX, smY), and sampled. Front and eddy range dependence (section 5) are not yet placed on the map; they apply to the section view only. Bearing is rounded to 0.1 degree before computing.

### 11.3 Caching

Each radial is keyed by `envHash` plus `radialSignature`. `envHash` covers: ocean, base bathymetry (profile removed), range dependence, sonar depth, frequency, vertical beamwidth and tilt, wind, rmax, shadow floor, and the reverberation settings (DTrev zeroed so changing the reverb threshold does not invalidate). `radialSignature` samples the terrain along the radial at 500 m, rounds depths to 1 m, and hashes with FNV (32-bit, offset 2166136261, prime 16777619). Two radials with the same signature share one result, so moving a platform along a flat or symmetric region is nearly free. `RadialCache` is an LRU with up to 4000 entries or 400 MB. The detection settings (Pfa, threshold, sigma) are NOT in the key because PD is formed after TL.

### 11.4 Progressive refinement and workers

`computeFanProgressive` runs the draft quality first (600 rays, 300 range cells, 150 depth cells) so the map appears quickly, then the standard (1500, 500, 220); fine is 3200, 800, 320. Radials are distributed over a worker pool (the physics bundle in `worker.js`, glue in `worker/glue.js`); if workers are unavailable (file:// restrictions, tests) the same functions run on the main thread. A new request cancels or supersedes an old one using a generation counter.

### 11.5 Interpolation onto the grid

`planField` builds a regular grid centred on the sensor (default n = 121 cells per side, half-width extent = rmax, so cell = 2 rmax / n; row 0 = south). For each cell: range r and bearing phi from the sensor; `sliceAtDepth` extracts TL versus range at the target depth for each radial (interpolating between depth cells, marking cells below the seabed invalid); then

- azimuth: take the two bracketing radials, interpolate their TL in dB linearly in angle, with wraparound at 360 degrees;
- range: linear interpolation along each radial.

TL in dB is interpolated (not intensity) because interference and caustic structure along azimuth is not physical in 2.5-D and dB interpolation avoids spurious bright spots. The exact-point query `at(x, y)` uses the same rule and is what the probe marker, the detection log and the torpedo models use. For a two-way (active) map the field carries the reverberation level relative to SL = 0 dB (`RL0`); the plan adds the source level (`rl = RL0 + sourceLevel`) and the signal excess then follows section 8. A cell is invalid (hatched) when the target depth is below the local seabed or outside the radial range.

### 11.6 Known-answer checks

In an isovelocity uniform area the plan field equals the single-radial TL at the same range from any bearing; for a seamount centred on the sensor the fan collapses to one radial and the plan is rotationally symmetric. The project's planfield tests assert: a uniform area gives PD and TL maps that are exactly rotation and mirror symmetric (worst difference below 1e-5); the plan's radial detection ranges equal the section view's analyseRow first and furthest ranges to 1e-6 m, passive and active; the 50 % contour on the map matches the radial range within 1.5 cells; an off-centre seamount gives a non-uniform 36-radial fan and a non-symmetric map. Browser regression (dev-only `tools/plan_browser_check.mjs`) confirmed: uniform area one radial in 1.3 s at standard; off-centre seamount with 72 radials shows the convergence-zone ring distorted by the peak; own ship dragged to (-20, -15) nm on the slope area gives a small detection area in 250 m water; drag lands within 0.3 nm; no console errors; no external requests.

![Figure 11-1](figure_11-1_plan_view.png) &#91;image: Plan view of the current build: 2-way PD map around the own ship, with a seamount near the contact\]

Figure 11-1. The Plan view as built: 36 draft radials, 2-way PD overlay, range rings, seabed shading, own ship at the origin and Contact 1 at 15 nm east, 10 nm north. A 2400 m seamount was placed near the contact by setting the state directly, so the left-hand Terrain control still reads Flat in this capture. The ring of higher PD at about 19 nm (about 38 kyd) is the convergence zone; the concentric rings at 15 nm east, 5 nm north mark the seamount rising into the water column. Contact 1 sits just north of the seamount.

### 11.7 Limits

No horizontal refraction; azimuthal spacing of 5 degrees gives a lateral resolution of about 0.09 x range (at 50 nm, 4.4 nm between radials) and fine structure between radials is interpolated; seamount shadow edges are smeared. Land and coastlines are not modelled.

## 12. Simulation: clock, platforms, sensors, detection over time

All simulation code is pure functions of explicit state; the UI owns the timer and rendering. No `Math.random` is used anywhere in simulation code, so a scenario with a seed is exactly reproducible.

### 12.1 Random numbers (`common/rng.js`)

Generator: xoshiro128 star-star (the "\*\*" variant), seeded by splitmix32. splitmix32 step on a 32-bit state a: a = a + 0x9e3779b9; t = a XOR (a >> 16); t = imul(t, 0x21f0aaad); t = t XOR (t >> 15); t = imul(t, 0x735a2d97); output = (t XOR (t >> 15)) as unsigned 32-bit, where imul is 32-bit integer multiplication. `hashSeed` is FNV-1a 32-bit over the string (offset 2166136261, prime 16777619). The four state words come from four splitmix outputs (if all are zero, s0 = 1). xoshiro step: result = imul(rotl(imul(s1, 5), 7), 9); t = s1 << 9; s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = rotl(s3, 11). API: `next` in \[0,1) (u32 / 2^32), `range`, `int`, `pick`, `normal` (Box-Muller with a cached spare) and `fork(label)`, which returns an independent child stream deterministic in (parent seed, label), so adding an entity does not reshuffle others. Use one fork per entity or sensor.

### 12.2 Clock

Time t is seconds since scenario start. `CLOCK_RATES` = 1, 10, 60, 300, 1800 simulated seconds per real second; default rate 60. `freshClock()` = {t: 0, running: false, rate: 60}. `fmtClock(t)` prints T+HH:MM:SS.

### 12.3 Platform motion (`sim/clock.js`)

A platform has x, y (m), course (deg true), speed (m/s), depth, optional waypoints \[{x, y, speed?}\]. `movePlatform(p, h)` moves for h seconds in the plane: with no waypoint, x += v h sin(course), y += v h cos(course). With waypoints it steers to the first (course = atan2(dx, dy) mod 360), and on arrival snaps to it, removes it, takes the waypoint speed if given (honoured for the rest of the step), and carries the leftover time to the next waypoint. After the last waypoint it keeps its final heading. `stepPlatforms(platforms, dt, area)` integrates in sub-steps no longer than `MAX_SUBSTEP_S` = 30 s so turns are not cut short at high time rates; a platform that would leave the square area is clamped to the edge, its speed set to 0 and its id reported in `left`. `recordTrails` appends \[t, x, y\] every 60 s, capped at 720 points. Plane geometry is exact within a 120 nm area to within the sphere's flat-map error, which the project accepts.

### 12.4 Platforms and sides

Kinds: surface, submarine, helicopter, fixedwing, buoy. Sides: blue, red, neutral. Maximum 64 platforms. Platform 0 (own ship) and platform 1 (primary contact) cannot be removed. Defaults: Own ship (id `own`, blue, surface) at (0, 0), z 0, course 0, 10 kn (its sonar depth comes from the Sonar settings, not from z); Contact 1 (id `tgt1`, red, submarine) at (15, 10) nm, z 150 m, course 270, 5 kn. Platform z is positive down, so aircraft have z < 0. `platformProblems(area, p)` returns readable problems: an aircraft not above the surface (z >= 0), a submarine or buoy above it (z < 0), a platform deeper than the local seabed, or one outside the area. (Field types are validated separately when a scenario loads, section 16.4.)

### 12.5 Sensors and pairs (`sim/sensors.js`)

Own ship always carries a sensor, the main Sonar settings. Any other platform becomes a sensor if it carries a `sonar` object. `cleanSonar` clamps each field to `SONAR_LIMITS`: depth 0-6000 m, f 20-20 000 Hz, B 1-5000 Hz, DI 0-35 dB, SL 0-250 dB, beamV 3-360 degrees, tilt -60 to 60 degrees; non-finite values fall back to the preset. `sonarFromPreset(key)` returns a complete object (default preset `vds`, variable depth sonar). Contacts: for own ship, the primary contact always plus every other-side surface ship or submarine; for other sensors, every other-side surface ship or submarine. `pairList` returns every sensor-contact pair with id `sensorId>contactId`; with one sensor the pair's name is the contact's.

### 12.6 Detection over time (`sim/detlog.js`)

For each pair and each sample time the sensor's radial toward the contact is used (one radial, not the whole fan). `sampleContact(field, range, o)`: extract the TL slice at the contact depth over the terrain profile; if range is outside \[0.5 dr, nr dr - 0.5 dr) report not-in-range; otherwise linearly interpolate TL (and the bottom-influence TLb, and RL0 if present) at that range; then

- passive PD: pd1 = PD(snrPassive(cfg, noise, TL)) via the detector curve (section 8);
- active PD: pd2 = PD(DT50 + activeSE(cfg, noise, curve, TLb, rl0).se) with the reverberation-limited signal excess of section 9.

Both are forced to 0 when the contact sits in an invalid cell. `summariseSeries(series, threshold = 0.5)` reports, for each mode, the first time PD reaches the threshold (and the range then) and the fraction of samples at or above it. Rows are { t, c: { \[platformId\]: { range, bearing, inRange, valid, TL, pd1, pd2 } } }; `seriesFor` selects one contact; `csvOf` writes time\_s then per contact range (kyd), bearing (deg), TL (dB), passive and active PD (%) with quoted names.

### 12.7 Limits

Sampling is limited by the radial cache hit rate: a moving sensor invalidates cache entries when the terrain signature changes, so over uniform areas the cost is one radial per sensor. Time-varying environment (tides, diurnal heating) is not modelled. Platform dynamics are kinematic only: no turning radius or acceleration.

## 13. Force coverage, sonobuoy fields and placement advice

This layer turns the single-sensor plan view (section 11) into a briefing picture for a whole force: where can at least one sensor detect a target of the current Target settings at the current target depth, and where should one more sensor go.

### 13.1 Combining sensors

For each sensor k and map point the single-sensor probability of detection is P\_k (section 11, mode passive, active or either). For "either" the two modes are treated as independent: `P = 1 - (1 - pd1)(1 - pd2)`. Sensors are combined as independent trials:

`P = 1 - product over k of (1 - P_k)`, each P\_k clamped to \[0, 1\] (non-finite becomes 0).

Independence is ASSUMED. It ignores common-mode fading (several sensors hearing the same convergence zone are not independent) and the correlation of the target's own fluctuation, so the result is optimistic when many sensors overlap. This must stay visible in the UI.

Bands: red = P below `possible` (default 0.10), yellow = possible (0.10 to 0.50), green = probable (P at or above `probable`, default 0.50). Cells where the terrain is shallower than target depth + 1 m are NOGO (target would be below the seabed) and are excluded from every statistic. The stored PD does not depend on thresholds, so `rebandMap` re-bands without recomputation.

### 13.2 Algorithm (`coverageMap`)

1. Grid: n cells per side (default 101) over the square area, cell = sizeM / n, row 0 = south, cell centres at -half + (i + 0.5) cell.
2. For every sensor: build a DRAFT radial fan (default 24 radials, not 72, for speed) from the sensor's own position, depth, frequency, vertical beamwidth, tilt, and the shared environment; get detection settings (`detCfg(sonar)`, `pdOf(sonar)`) and noise levels; form a `planField` on a coarse n = 3 grid because only its `at(dx, dy)` query is used.
3. For every map cell: skip NOGO; for each sensor query `at(x - sx, y - sy)`; ignore sensors for which the point is out of range; count it as covering when P\_k is at least `possible`; multiply (1 - P\_k).
4. Radials are shared through the radial cache wherever terrain signatures match, so in flat water one radial serves every buoy with the same sonar. A cancel flag aborts between sensors.

Result: pd (Float32, n x n), band (Uint8 RED=0, YELLOW=1, GREEN=2, NOGO=3), per-sensor counts, stats (fractions of valid cells in each band, possible-or-better, valid and no-go counts).

### 13.3 Statistics helpers

`boxStats(res, box)`: fractions of cells whose centre lies in a rectangle, NOGO excluded, plus mean P and area in nm squared (cells x (cell / 1852)^2). `combineOverTime(maps, how)` merges maps from different times (sensors moving): `any` gives `1 - product(1 - P_t)` (optimistic: the same target seen repeatedly under nearly the same conditions); `best` gives `max P_t` (a floor); the truth lies between. Thresholds and NOGO cells come from the first map.

### 13.4 Sonobuoy layouts (`sim/buoys.js`)

`layPattern(kind, {cx, cy, n, spacing, orient})` returns n positions (metres) centred on (cx, cy); n is clamped to 1..40 (`MAX_BUOYS`), spacing at least 1 m (default 9260 m = 5 nm). Let a = orient (bearing of the first row, default 90 degrees), e = (sin a, cos a) along the row, p = (cos a, -sin a) across.

- line (barrier): points (k s, 0) for k = 0..n-1;
- grid: cols = ceil(sqrt(n)); point k at ((k mod cols) s, floor(k / cols) s);
- triangle (staggered): cols = ceil(sqrt(1.15 n)); row r = floor(k / cols); point ((k mod cols) s + (r odd ? s / 2 : 0), r s sqrt(3) / 2), so neighbours in adjacent rows are exactly s apart;
- circle (ring): R = s / (2 sin(pi / n)) (R = 0 for n = 1), so adjacent buoys are s apart; point k at R(sin(t + a), cos(t + a)), t = 2 pi k / n.

Line, grid and triangle are re-centred on their mean point, then rotated by orient.

### 13.5 Placement ranking (`rankPlacements`)

Given a finished base coverage map and candidate positions each with its own single-sensor map k.pd on the same grid, evaluate for every region cell the combined `p = 1 - (1 - base)(1 - k)`. Report meanPd, meanGain (vs base), green (fraction of region cells with p at or above the probable threshold) and greenGain. Sort by greenGain, ties by meanGain. `candidateGrid(area, region, nx = 7, ny = nx)` supplies nx x ny cell-centre candidates over a box (or the whole map). Cost: one single-sensor map per candidate, so keep candidates to tens, not hundreds.

### 13.6 Limits

Independence (above); draft quality radials; no sensor failure or battery life; passive buoys are modelled with the same detector as ship sonars apart from DI and noise settings; omni buoys have no bearing accuracy in the coverage map (that appears only in tracking, section 14).

## 14. Tracking and target motion analysis

Tracking turns per-sample detection probabilities (section 12) into random detections, measurements and a filtered track, so the trainee sees what a real operator would see: an error ellipse that shrinks or grows.

### 14.1 Filter model (`sim/track.js`)

State `x = [x, y, vx, vy]` (map metres, m/s), covariance P (4 x 4). Constant-velocity motion with white acceleration noise of spectral density q (m^2/s^3, default 3e-5; 1e-5 to 1e-4 for a steady submarine, larger for a manoeuvring one).

Predict over dt: `x <- F x`, `P <- F P F^T + Q`, with F = identity plus dt on the (x,vx) and (y,vy) entries, and per axis

`Q = q [[dt^3/3, dt^2/2], [dt^2/2, dt]]` (position/velocity pair).

Update with measurement z, predicted measurement h(x), Jacobian H, noise R: innovation y = z - h (angle components wrapped to \[-pi, pi\]); S = H P H^T + R; Mahalanobis d2 = y^T S^-1 y; the measurement is GATED: reject (count a miss) if d2 exceeds the chi-square limit, 9.0 for 1 degree of freedom (bearing, about 99.7 %) and 13.8 for 2 (fix, about 99.9 %). Otherwise K = P H^T S^-1, x <- x + K y, and the Joseph form `P <- (I - K H) P (I - K H)^T + K R K^T`, which keeps P symmetric positive. Inverses are closed-form for 1 x 1 and 2 x 2.

Measurement types:

- position fix: z = (x, y), H = \[\[1,0,0,0\],\[0,1,0,0\]\], linear;
- bearing-only (extended filter): theta = atan2(dx, dy) with dx, dy from sensor to estimate, H = \[dy/r^2, -dx/r^2, 0, 0\], r^2 = dx^2 + dy^2 (rejected if r^2 < 1 m^2); bearing clockwise from north.

Initialisation: from a fix, state (x, y, 0, 0), position covariance R, velocity prior sd 8 m/s per axis. From a first bearing: assumed range r0 (default 20 000 m) with sd rSd (15 000 m) along the line of sight and (r0 \* sb) across; with s = sin(theta), c = cos(theta), ar = rSd^2, ac = (r0 sb)^2: Pxx = ar s^2 + ac c^2, Pyy = ar c^2 + ac s^2, Pxy = (ar - ac) s c. Fix covariance from range r (sd sr) and bearing b (sd sb): `R = J diag(sr^2, (r sb)^2) J^T`, i.e. \[\[a s^2 + d c^2, (a - d) s c\], \[(a - d) s c, a c^2 + d s^2\]\], a = sr^2, d = (r sb)^2.

Outputs: `estimate` (position, speed, course), `ellipse` (95 % error ellipse: semi-axes k sqrt(lambda) with k = sqrt(-2 ln(1 - p)), major-axis bearing = 90 degrees minus the angle from east, modulo 180), and `trackStatus` (tentative until 3 hits, confirmed, lost after 600 s without an accepted update).

### 14.2 From detections to measurements (`sim/trackfeed.js`)

For each sensor-contact pair and sample time: skip if out of range or invalid. Draw u1 and u2 from an RNG seeded by the string `seed|pairId|round(t)` (FNV hash, section 12.1), so a draw depends only on (seed, pair, time), not on processing order. Passive detection if u1 < pd1; active detection if the sensor has SL > 0 and u2 < pd2.

- Active: range error sd `max(20 m, 1 % of range)`, bearing error sd from DI; measurement is a position FIX with the covariance above.
- Passive: bearing-only measurement with sd from DI; bearing noise Gaussian.
- If both detect, the active fix is used.
- Bearing sd by array directivity: DI at least 15 dB gives 1.5 degrees; at least 8 dB gives 3; at least 3 dB gives 5; below 3 dB (omni sonobuoy treated as DIFAR-like) gives 8 degrees.

`feedTracks(store, t, measurements, truth, opts)` advances every track to t, starts a track on the first measurement of a contact (a lost track restarts from the new detection, keeping the history with a break marker), applies that time's measurements, and appends a history record (estimate, ellipse, status, number accepted, and error against the truth for scoring).

### 14.3 Honest limits

DATA ASSOCIATION IS PERFECT: no clutter, no false alarms, no confusion between contacts. Constant-velocity motion; manoeuvring targets are handled only by larger q. Bearing noise is Gaussian and unbiased; no bearing ambiguity (port/starboard) for line arrays. These optimisms are intended for a first training aid and must be stated in the interface.

### 14.4 Manoeuvre advice for bearing-only tracks (`sim/tma.js`)

A bearing-only filter cannot measure range while the observer holds a steady course; it needs the line of sight to change. `predictAfter(trk, obs, course, speed, {horizon 1200 s, step 30 s, sb 2 degrees, q})` clones the track, moves the observer along a candidate course, and at each step runs `predict` then a bearing update with the measurement equal to the predicted bearing and the gate opened (1e9). Such a measurement leaves the estimate unchanged but updates P exactly as the real filter would, so the output is a covariance prediction with no random numbers and is repeatable. The target is assumed to keep its estimated course and speed.

`adviseManoeuvre` tries nCourses (12) evenly spaced courses, ranks them by det(P), the determinant of the 4 x 4 position-and-velocity covariance (computed by Gaussian elimination with partial pivoting; position ellipse area alone hides information that first appears in velocity and line-of-sight directions), and reports `gain = (det_current / det_best)^(1/4)`, the per-dimension shrink factor. If gain is not above 1.1 it advises keeping the present course.

### 14.5 Expected behaviour to assert in tests

The project's own tests (tests/track.test.mjs and tests/tma.test.mjs) assert the following; a rebuild should pass the same checks. Tracker: fixCov for a north bearing puts bearing noise on x and range noise on y, is symmetric and its trace is rotation invariant; the 95 % ellipse semi-axes are 2.448 sigma, with major axis east reported as bearing 090; predict moves the mean and grows the uncertainty; after 30 active fixes the position error is under half a single raw fix and the speed error under 0.2 m/s; the filter is consistent (mean NEES between 3.2 and 4.9 for 4 degrees of freedom); bearing-only on a straight observer leg leaves the position uncertainty large (range unobservable) in at least 90 % of runs, and after the observer turns the ellipse shrinks by more than 3 times in at least 85 % of runs, with the range estimate within 25 % in at least 75 %; a fix 50 km away is gated out and counts a miss, a nearby fix is accepted and resets the miss count; a bearing innovation across north (0.5 degrees versus 359.5) is wrapped correctly; status is tentative after one hit, confirmed after 3, lost after 600 s silent; estimate of velocity (3, 4) m/s is speed 5 m/s, course 036.9. TMA advice: opening away from the target (180) ranks worst and heading straight at it is at least 10 times worse than the best offset course; mirror courses (030 and 330) give identical uncertainty; the best course is off the line of sight with gain at least 1.5 per dimension; once on the best course the advice is to keep it; candidates are sorted; advice is repeatable; a longer leg gives more information; the prediction does not change the track; the predicted 95 % major axis is close to the mean of real filter runs on the same leg (test tolerance 60 %).

## 15. Torpedo engagement model, decoys, evasion and the lab

Project rule: every number in this layer is a GENERIC PLACEHOLDER. Nothing describes a real weapon, decoy or doctrine; real performance data, if ever used, is supplied by the user as local data and never hard-coded. The seeker's acoustics are not invented here: the seeker is treated as an active sonar and its detection probability comes from the same transmission-loss and detection chain as every other sensor.

### 15.1 Torpedo state machine (`sim/torpedo.js`)

Units: map metres, depth z in metres down, course in degrees true, time in seconds, step dt of at most 1 s. Defaults (`TORPEDO_DEFAULTS`):

| Parameter | Value | Meaning |
| --- | --- | --- |
| speedSearch / speedAttack | 15.4 / 20.6 m/s | 30 kn and 40 kn |
| runDepth, searchDepth | 100 m |  |
| maxRange | 30 000 m | endurance, distance travelled |
| turnRate, depthRate | 6 deg/s, 3 m/s | rate limits |
| runOutDist | 1500 m | straight run on the launch course before the seeker is enabled |
| beamH, beamV | 60 deg, 40 deg | seeker full widths, centred on heading, level |
| pingEvery | 2 s | seeker look interval |
| confirmN, confirmWindow | 2 detections in 10 s | needed to switch to homing |
| lossTime | 20 s | without a detection while homing, contact is lost |
| maxReattacks | 2 | searches resumed after loss |
| pattern | snake, snakeAngle 30 deg, snakeLeg 25 s, circleRate 3 deg/s | search pattern (a 3 deg/s circle at 30 kn has radius about 300 m) |
| lethalRadius, lethalDepth | 15 m, 30 m | detonation test |
| bearingSigma | 2 deg | seeker bearing error |

Statuses: runout, search, homing, hit, expired. Each step:

1. Seeker look (only when not in runout and at least pingEvery since the last look). For every target in the cone (|bearing off heading| at most beamH/2 and elevation angle |atan2(dz, r)| at most beamV/2; while homing only the chosen target is considered) get pd = sense(torpedo, target); draw u from an RNG seeded by `seed|torpedoId|targetId|round(10 t)`; detection if u < pd. The nearest detected target becomes the detection record, with bearing = true bearing + Normal(0, bearingSigma) and its depth. Detection times are kept for confirmWindow seconds; in search, confirmN detections switch to homing at speedAttack and lock the target id.
2. Loss: homing and no detection for lossTime seconds returns to search at speedSearch, increments reattacks, sets the base course to the last detection bearing, and if reattacks exceeds maxReattacks the torpedo expires ("gave up").
3. Desired course and depth: runout holds the launch course at runDepth; homing steers at the last detected bearing and the last detected depth; search follows the pattern (snake: base course plus or minus snakeAngle, flipping every snakeLeg seconds; circle: keep turning right at limited rate; straight: base course).
4. Motion: course change limited to rate x dt (wrap to +-180), depth change limited to depthRate x dt, then advance along the new course; accumulate distance travelled.
5. End conditions: runout ends when travelled reaches runOutDist (seeker enabled, base course = current course); if a target is within lethalRadius horizontally and lethalDepth vertically (not in runout) the torpedo hits, or, when the target is a decoy, detonates on it and expires; endurance exhaustion expires it.

`runTorpedo` loops steps with a targets function until the end or tEnd and returns the final state and a track sampled every 10 s.

### 15.2 Seeker detection (`sim/torpfield.js`, `sim/seekercurve.js`)

Placeholder active seeker `SEEKER_SONAR`: f 15 kHz, B 2 kHz, DI 20 dB, SL 200 dB, tilt 0, beams 60 x 40 degrees; limits f 1-20 kHz, B 10-5000 Hz, DI 0-35, SL 100-250, beamH 10-180, beamV 5-120 (`cleanSeeker` clamps every field, missing fields from defaults).

The acoustic mode builds, per seeker/target situation, a tabulated curve of active PD versus range: one draft radial (single radial, 8 km, 50 m table step, so 161 points) from the seeker toward the target through `computeRadial`, then for each range `sampleContact(...).pd2` using the seeker's own detection config (target TS from the Target settings, or the decoy's TS), noise levels and detector curve. Depths are bucketed (seeker to 25 m, target to 10 m, minimum 5 m) so curves are reused; the cache key combines `envHash`, terrain, target, detection, noise, reverb settings, target bucket, a uniform flag or a coarse position and 15-degree bearing bucket, and the seeker parameters (B, DI, SL, decoy TS). `curveAt` interpolates linearly and returns 0 beyond the table; `curveHalfRange` gives the first range where the curve falls below 50 %.

Fallback when no curve is ready: a logistic in range, `pd = 1 / (1 + exp((r - R50) / w))`, R50 = 1828.8 m (2 kyd, placeholder), w = max(1, 0.15 R50).

Targets: other-side surface ships and submarines (neutral excluded). Inside a step, platform positions are back-projected along their velocity to the sub-step time. At most 8 torpedoes at once (`MAX_TORPEDOES`); ids t1, t2, ...; launch depth is the launcher's depth or 20 m if on the surface.

### 15.3 Decoys (`sim/countermeasure.js`)

A decoy is a stationary acoustic source left at the deployment point with an equivalent target strength TS (default 30 dB, range 0-60) and a life (default 600 s, 30-3600). To the seeker it is another echo-giving target, indistinguishable from a ship; a torpedo reaching it detonates and expires. At most 6 live decoys across all platforms; depth is max(5 m, platform depth); ids d1, d2, ... never reused.

### 15.4 Evasion (`sim/countermeasure.js`, `sim/evasion.js`)

Basic order: away = bearing from torpedo to target; put the torpedo `offDeg` off the tail (default 45) on the side needing the smaller turn, running at least the given speed (default 12.9 m/s, never slower than current). Rules: none; turn (steady turn away); zigzag (switch side every legSec, default 60 s). Parameters: speed 1-60 kn (default 25), offDeg 10-90, legSec 10-600, and `auto`, which drops a decoy when a homing torpedo is within 3000 m (at most one per ship per 120 s). Orders are reissued at most every 10 s and clear waypoints. All of this is generic placeholder tactics.

### 15.5 The lab (`sim/labrun.js`)

A headless, repeatable experiment: same spec, seed and curve lookup always give the same outcome. `runLab(spec, opts)`: copy the t = 0 platforms; each step (dt default 1 s) execute due script actions (launch a torpedo from a platform on a bearing with pattern snake, straight or circle; or drop a decoy), advance platforms, advance torpedoes, apply the evasion rule; stop early when the script is finished and every torpedo has ended. Script is at most 40 actions; end time 60-14 400 s (default 3600); seeds 1-200 (default 20). Outcome: launched, hit, time of first hit, hits, decoyed, gave up, expired, decoys dropped. `summariseRuns` reports over runs with a launch: hit rate, mean time to hit, decoyed rate, gave-up rate, mean decoys. `cleanLab` validates a saved lab object and returns warnings. Parameter sweeps (`SWEEP_PARAMS`: evasion speed 5-40 kn, angle 10-90 degrees, leg time 20-300 s, decoy TS 10-50 dB, decoy life 60-900 s, seeker SL 150-220 dB) run one setting over 2 to 9 evenly spaced rounded values via `labVariant`.

### 15.6 Limits

No weapon hydrodynamics, wake homing, countermeasure discrimination, or submarine counter-fire; the target cannot out-turn or out-dive the torpedo beyond the simple rule; single-radial seeker curves ignore horizontal geometry; hit tests are geometric. This layer is for decision-training experiments, not weapon performance prediction.

## 16. User interface and the scenario file

The UI is a thin layer: every calculation lives in pure modules (sections 4-15), so the UI can be rebuilt freely and the logic tested in Node without a browser.

### 16.1 Layout and views

One HTML page, no framework, system fonts only (the offline build makes no external request at all). Left: a control panel built from a declarative schema (`SCHEMA` in `ui/controls.js`), a list of accordion sections each with items bound to state paths such as `ocean.surfaceTemp`. An item has a key path, label, unit, min, max (a number or a function of state), step, optional log scale, optional `hint`, optional `when(state)` visibility, an optional `dim` of `surface` or underwater (so the unit system formats it in nm or kyd), and a type (slider by default, or select, check, button). Sections in order, with their on-screen titles: Terrain & map area; Sonar / receiver; Target; Background noise; Active reverberation; Detection model; Water column (presets, parameters, features, control points); Range dependence (front / eddy); Seabed type; Display & numerics (maximum range, quality, rays, shadow floor). `getPath` and `setPath` read and write dotted paths; `buildControls(root, state, onChange, onAction)` renders it.

(v60 note: the current build has four workspace tabs, Section | Scenario | Planner | Engagement, described in section 3. The text below describes the Section view and the original plan view, which became the Scenario tab's map.)

Main area, two views sharing the same state:

- Section view (vertical slice): the main canvas `drawMain` showing one of the layers in `LAYERS` (transmission loss 40-120 dB reversed ramp; 1-way PD %; 2-way PD %; 1-way and 2-way signal excess -40 to +40 dB diverging ramp; sound speed 1480-1540 m/s; sound speed change -10 to +10 m/s), optional ray overlay, seabed fill, sonar and target markers, a click-to-probe marker; beside it a profile pane (`drawProfiles`: T, S, c versus depth with layer depth and duct diagnostics), a PD-versus-range chart (`drawPD`), a levels chart (`drawLevels`: signal, noise, reverberation components), and a range-versus-depth chart (`drawRangeVsDepth`: first detection range and all detection zones per depth, 1-way and 2-way). Canvases share margins (left 54, right 12, top 14, bottom 36 px) so depth axes line up. `fitCanvas` handles device pixel ratio.
- Plan view: the map canvas (north up, drag ships, arrow keys move the selected platform, space selects the next) with overlays (TL, PD, signal excess at the target depth; force coverage stoplight; terrain shading; tracks and ellipses; torpedoes, decoys; buoy field) and a side panel with four tabs: Platforms (add, remove, edit kind, side, position, course, speed, depth, waypoints, sonar preset), Sensors and buoys (layout patterns of section 13), Coverage (mode, possible and probable thresholds, time span, placement ranking), Weapons (launch, decoys, evasion rule, lab script, sweeps). Below it a detection-over-time card (section 12.6) with CSV export.

Status messages announce long computations and say when results come from draft or standard quality. A validity banner lists the checks of section 8.3 and 10 (shallow water at low frequency, near-surface source, sigma below 3 dB, etc.).

![Figure 16-1](figure_16-1_section_view.png) &#91;image: Section view of the current build with default settings: transmission loss with ray paths, profile pane, PD-versus-range chart and the 1-way and 2-way range readouts\]

Figure 16-1. The Section view as built, default settings (summer profile, 100 m variable depth sonar at 1 kHz, 3000 m flat bottom). Left: control panel accordion. Centre: transmission loss with ray paths and the 2-way FOM contour; the convergence-zone structure at about 36 to 38 kyd is visible in the PD chart below and in the readouts at the lower right. Right: temperature, salinity and sound-speed profiles with surface-layer depth (39 m) and sound-channel axis (374 m).

### 16.2 Units

Internal units are SI (metres, seconds, metres per second). Display units follow the project rule: underwater horizontal distance in kiloyards (1 kyd = 914.4 m), surface-to-surface distance in nautical miles (1852 m), depth in metres, altitude in feet, speed in knots. The `dim` field in the schema chooses the formatter.

### 16.3 Default state

Sonar: depth 100 m, 1000 Hz, B 100 Hz, DI 18 dB, SL 215 dB, vertical beam 30 degrees, tilt 0. Target (typical submarine preset): depth 150 m, TS 15 dB, radiated level 125 dB. Reverberation ON by default: pulse 0.1 s, horizontal beam 20 degrees, Sv -75 dB, deep scattering layer off (depth 400 m, thickness 150 m, Sv -65 dB), DTrev 6 dB. Noise: shipping 0.5, wind 5 m/s, offset 0. Detection: theory mode, Pfa exponent 4 (1e-4), integration time 10 s, manual DT 10 dB, level sigma 6 dB, threshold 50 %. View: rmax 65 kyd, quality standard, 72 radials, 41 display rays, max angle 30 degrees, shadow floor 30 dB. Ocean: the module default with the mid-latitude summer preset applied on start. Range dependence: off; front mode, centre 30 kyd, width 8 kyd, far water mass = mid-latitude winter preset. Area: 120 nm square at (35 N, 40 W), flat 3000 m; slope defaults deep end toward 090, start -10 nm, end +10 nm, shallow 200 m; seamount at the area centre, height 2000 m, sigma 3 nm. Underwater unit: kyd.

### 16.4 Scenario file schema (versioned JSON)

```
{ "format": "sonar-tda-scenario", "version": 11, "name": "...", "app": "Sonar TDA",
  "state": { sonar, target, noise, reverb, det, ocean, bathy, view, units, rangeDep, area, platforms, sensorId, targetId,
             lab, planner, engagement, planner2, engageOrders, engageOrdersOpts } }
```

Version history: v1 stored view.rmax in kilometres; v2 stores metres and adds a units section; v3 adds `rangeDep` (front and eddy); v4 adds `area` and `platforms` (the seabed shape moved from `bathy` to `area.terrain`); v5 adds `lab`; later versions add the classic `planner` and `engagement` sections, v9 the shared unit list (`sensorId`, `targetId`, every unit owns its sonar), and v11 `planner2` and `engageOrders` (`engageOrdersOpts` rides along without a version change); see section 3. Every older file loads unchanged. A file with a newer version than the app is refused with a message.

Serialisation (`serializeScenario`): copy each listed section, dropping keys that start with an underscore and the transient `marker`. Parsing (`parseScenario(text, defaults)`) never trusts the file: JSON errors and a missing format marker return an error; a deep copy of the defaults is merged key by key keeping only keys of the same type (numbers must be finite, objects must be objects, arrays elementwise); unknown keys produce a warning and are ignored. Special cases: ocean `nodes` (at most 200, each with finite z, T, S); `platforms` validated as a whole (2 to 64 platforms, own ship first then the contact, unique ids of at most 24 characters, kind in surface, submarine, helicopter, fixedwing, buoy, side in blue, red, neutral, finite x, y, z, course, speed, speed clamped 0-400 m/s, at most 32 waypoints each, optional validated `sonar`; if invalid the whole list is ignored with a warning); `lab` through `cleanLab`. Area values are clamped (lat -89..89, lon -180..180, size 10-600 nm, depths 10-11 000 m, seamount width 100-200 000 m, height 0-11 000 m, bearing -360..720) with a warning, and an unknown terrain type becomes flat. A v3-or-older file whose `bathy` was not flat carries over only a flat depth, with a warning that the shape now lives on the map.

A scenario that will embed real data (section 17) must store the derived, resampled arrays and provenance, not the raw file, so that it reproduces without the file. This needs a new `datasets` section and a version bump with a migration.

### 16.5 Offline and locked-down machines

The deliverable is a single HTML file (`sonar-tda-offline.html`) with the worker source embedded as a text script and started from a Blob URL; a main-thread fallback runs when workers are blocked. No network, installs, or local storage is required. Windows and Linux with any current browser are supported.

### 16.6 Quality-of-life behaviours worth preserving

Keyboard operation of the plan view; drag landing within 0.3 nm; validated number fields that clamp and explain; hints on every slider; a model card (MODEL\_CARD.md in the project, a document rather than an in-app page) stating the model, the reference code, the measured accuracy table and the known-invalid cases; the in-app validity warnings come from physics/validity.js (validityWarnings, taking frequency, minimum water depth, source depth, terrain type, sigma, sound speed, wind, seabed speed ratio, vertical beamwidth, DI and whether reverberation is on); CSV export of the detection log; saved scenarios with warnings listed after loading.

## 17. Real-world data integration (including NetCDF)

Status in the project: only the sound-speed-profile readers exist (`src/data/ssp.js`, tested on synthetic files, none verified against real files). The user has stated that real-world oceanographic data will come as `.nc` (NetCDF) files. Most such files from current ocean products are NetCDF-4, which is HDF5 underneath, and the project has NOT yet implemented any NetCDF reader. This section therefore (a) records what exists, (b) specifies precisely what a rebuilder must write for NetCDF, with the file format baked in because the rebuilder is offline, and (c) fixes the physics conversions that real data require.

### 17.1 Ground rules (keep)

1. The app stays one offline HTML file: data come in by opening or dragging a file, read in the browser, nothing uploaded.
2. No third-party libraries: every parser is hand-written and tested against synthetic files built to the published specification; each format is marked UNVERIFIED until a real sample is tested.
3. Provenance is never lost: source file name, size, checksum, format, units found, QC messages, what the data were applied to. A saved scenario embeds the derived resampled data plus provenance.
4. Honesty: climatology is not today's ocean; a profile at one point is not the ocean everywhere; gridded depth is only as good as its resolution. Show data type, age, coverage, and what was extrapolated.
5. Georeferencing: project latitude and longitude into the map plane about (lat0, lon0) with the geodesy of section 11.1.
6. Units: detect from attributes, confirm with the user; never silently guess feet versus metres, dbar versus metres, Fahrenheit versus Celsius.

### 17.2 What exists: sound-speed profile import (`data/ssp.js`)

Readers: delimited text or CSV (which also covers Sippican-style XBT text exports; there is no separate XBT parser), SeaBird .cnv, Caris SVP, World Ocean Atlas CSV. Format detection order in parseSSP: WOA header "DEPTHS (M):", then Caris "Section" lines or \[SVP\_VERSION, then SeaBird \*END\* with # name lines, else delimited. Profile object: `{name, format, lat, lon, time, points: [{z, c?, T?, S?}], qc: [{level, text}], assumed}`. Shared QC (`finishProfile`): flip an all-negative depth axis; reorder bottom-to-top casts; drop repeated and out-of-order depths; flag values outside plausible limits (c 1400-1650 m/s, T -2.5-40 C, S 0-42, depth up to 12 000 m); derive c from T and S when absent (35 PSU assumed, with a warning); flag spikes (more than 5 m/s from the median of six neighbours, not removed); warn if the profile starts deeper than 15 m. Missing-value sentinels: values at or below -990, at or above 9990, exactly 99.99, or about -9.99e-29. Pressure to depth: Saunders 1981, `z = (1 - c1) p - 2.21e-6 p^2` with `c1 = (5.92 + 5.25 sin^2 lat) 1e-3`, p in dbar, z in m. Conversion to model nodes (`toNodes`): sound-speed-only profiles get a temperature found by bisection on the model's own sound speed at an assumed salinity (so the model reproduces the measurement), the surface is extended with the first value, depths beyond the last point extended with constant T and S (sound speed keeps rising with pressure), then Douglas-Peucker thinning of c(z) to a tolerance of 0.15 m/s (relaxed by 1.5 steps until at most 40 nodes), reporting the largest remaining error.

### 17.3 NetCDF classic format (CDF-1, CDF-2, CDF-5): complete specification

All values big-endian. A reader must support: header, dimensions, global attributes, variables, fixed-size and record variables, strided hyperslab reads, attribute-based unpacking. Read the file lazily with `File.slice` (never load a 450 MB global grid into memory).

Header layout:

- magic: bytes `C D F` then version byte: 1 = classic (32-bit offsets), 2 = 64-bit offset, 5 = 64-bit data (CDF-5). Anything else (see 17.4) is an error with a clear message.
- numrecs: 4 bytes (8 bytes in CDF-5); the value 0xFFFFFFFF means streaming (unknown).
- dim\_list: either ABSENT = two zero words (tag 0, count 0), or tag NC\_DIMENSION = 10, count, then per dimension: name, length. A length of 0 marks the record (unlimited) dimension.
- gatt\_list: ABSENT or tag NC\_ATTRIBUTE = 12, count, then per attribute: name, nc\_type, nelems, values.
- var\_list: ABSENT or tag NC\_VARIABLE = 11, count, then per variable: name, number of dims, dimension ids (4 bytes each; 8 in CDF-5), the variable's own att\_list, nc\_type, vsize, begin.

Encodings. A name is: length (4 bytes; 8 in CDF-5), then the characters, padded with zero bytes to a multiple of 4. Counts and lengths are 4 bytes in CDF-1 and CDF-2, 8 bytes in CDF-5. `vsize` is 4 bytes in CDF-1 and CDF-2 (8 in CDF-5). `begin` (file offset of the variable's data) is 4 bytes in CDF-1 and 8 bytes in CDF-2 and CDF-5. Attribute values are padded with zeros to a multiple of 4 bytes.

nc\_type codes: 1 byte (signed 8-bit), 2 char (text), 3 short (int16), 4 int (int32), 5 float (IEEE 32), 6 double (IEEE 64); CDF-5 adds 7 ubyte, 8 ushort, 9 uint, 10 int64, 11 uint64.

Data layout. A fixed variable (no record dimension) is one contiguous block of vsize bytes at `begin`, row-major (last dimension varies fastest), each element big-endian. Record variables (first dimension is the record dimension) are interleaved: for record r the variable's slab lives at `begin + r * recsize`, where recsize is the sum of the vsize of all record variables, and each slab holds the variable's remaining dimensions row-major. (Special case: when there is exactly one record variable, its records are packed without padding, so use its true slab size as recsize.) numrecs gives the number of records.

Default fill values when a value was never written: byte -127, char 0, short -32767, int -2147483647, float and double 9.9692099683868690e+36; CDF-5 adds ubyte 255, ushort 65535, uint 4294967295, int64 -9223372036854775806, uint64 18446744073709551614. vsize is the size of the whole variable (fixed) or of one record's slab (record variable), rounded up to a multiple of 4 bytes.

Packing and missing data (CF conventions): attributes `_FillValue` and `missing_value` mark missing data (compare before unpacking); `scale_factor` and `add_offset` give `real = stored * scale_factor + add_offset`; `valid_min`, `valid_max`, `valid_range` bound valid stored values; `units`, `long_name`, `standard_name`, `positive` (up or down) and `axis` (X, Y, Z, T) describe meaning; `_Unsigned = "true"` reinterprets signed bytes or shorts as unsigned.

A minimal reader skeleton (data structures to build): `{version, dims: [{name, len, isRecord}], attrs, vars: {name: {dims, shape, type, attrs, begin, vsize, isRecord}}, numrecs}`; `readVar(name, start[], count[], stride[])` returns a typed array in native byte order after byte-swapping (use `DataView` getters with big-endian default) and unpacks to Float64 or Float32 with NaN for missing.

### 17.4 NetCDF-4 / HDF5

A file beginning with the 8 bytes 89 48 44 46 0D 0A 1A 0A (the HDF5 signature; may also sit at offsets 512, 1024, ... after a user block) is NetCDF-4. These are the default for most current products (GEBCO and ETOPO grids, Copernicus Marine, HYCOM, World Ocean Atlas NetCDF, ERA5 from the newer data store). A hand-written reader is a larger project and is \[untested\]. Minimum subset that covers typical gridded ocean files, to be implemented in this order:

1. Superblock (versions 0-3): read the sizes of offsets and lengths and the root group object-header address.
2. Object headers, version 1 (older) and version 2 (signature OHDR, with checksum), including continuation blocks. Messages needed: dataspace (0x01), datatype (0x03), fill value (0x05, old 0x04), data layout (0x08), filter pipeline (0x0B), attribute (0x0C), link (0x06), link info (0x02), group info (0x0A), symbol table (0x11), attribute info (0x15), and object header continuation (0x10), which points to the next block of messages and must be followed.
3. Groups: old style = symbol table message pointing to a version-1 B-tree (group nodes) plus a local heap and symbol table nodes (signature SNOD); new style = link messages directly or a fractal heap. Start with the old style and compact link messages, but expect to need dense storage early: NetCDF-4 files track creation order, and a group with more than about 8 links (variables plus dimensions), or an object with more than about 8 attributes, is normally stored densely in a fractal heap indexed by version-2 B-trees. Treat this as likely on real files (from memory, \[untested\]) and confirm on the first sample.
4. Datatypes: fixed-point (int8, int16, int32, int64, signed or unsigned), IEEE floating point (32 and 64, little or big endian per the datatype's byte-order bit), fixed-length strings; ignore compound and variable-length types except for attributes you need (variable-length strings in attributes need the global heap; support only if required).
5. Data layout: contiguous (read directly), compact (data inside the header), chunked (version 3 layout with a version-1 B-tree chunk index of type 1, each key giving chunk size, filter mask and chunk offsets per dimension). Gotcha: the chunked layout stores rank + 1 dimensions, the last being the element size in bytes, and each chunk key has rank + 1 offsets with the last always 0. Version-4 layouts (single chunk, implicit, fixed array, extensible array, version-2 B-tree) occur when the writer used the newest library settings; implement the single-chunk case first and report the others as unsupported.
6. Filters: deflate (id 1; each chunk is a zlib stream; use the browser-native `DecompressionStream('deflate')`, asynchronous, or a hand-written inflate), shuffle (id 2; undo by regrouping bytes: for element size n and chunk of m elements the stored bytes are n planes of m bytes; interleave them back), Fletcher32 (id 3; ignore the trailing 4-byte checksum). Anything else is reported as unsupported.
7. NetCDF-4 conventions on top of HDF5: dimensions are datasets with a `CLASS = DIMENSION_SCALE` attribute; a variable's dimension order comes from `DIMENSION_LIST` references (object references into those datasets) (a variable-length attribute of object references, so reading it needs the global heap, signature GCOL) or, if that is unreadable, from matching the dataspace shape to coordinate variables of equal length; a dimension with no coordinate variable is still a dataset, marked by a NAME attribute saying it is a netCDF dimension but not a netCDF variable (from memory); `_FillValue` is an attribute (or the fill-value message); packing attributes are as in 17.3. Unlimited dimensions give chunked datasets with a current size in the dataspace message.

When the HDF5 reader is not yet built, the app must still open the file far enough to say exactly what it is and what to do: "This is a NetCDF-4 (HDF5) file. Re-export it as NetCDF classic (for example `nccopy -k classic in.nc out.nc`), GeoTIFF or ASCII grid, or wait for HDF5 support". Keep the in-app guide up to date with where to find each format.

### 17.5 Mapping NetCDF content to model inputs

Do not rely on variable names; identify by CF attributes first (`standard_name`, `units`, `axis`, `positive`), then by common names as a fallback and always confirm with the user. Names below are typical from memory and are \[untested\]:

| Content | Typical variables | Notes |
| --- | --- | --- |
| Bathymetry | `elevation` (GEBCO, int16, m), `z` (ETOPO), `depth`, `bathymetry`, `Band1` | Sign convention varies: elevation is positive up so depth = -elevation; `positive = down` means already depth. Land cells (elevation above 0) become no-go. |
| Temperature and salinity | `t_an`, `s_an` (World Ocean Atlas, in-situ temperature); `thetao`, `so` (Copernicus Marine, potential temperature); `water_temp`, `salinity` (HYCOM) | Dimensions typically \[time\]\[depth\]\[lat\]\[lon\]; `depth` in m positive down. |
| Wind | `u10`, `v10` (ERA5), speed = sqrt(u10^2 + v10^2) | 10 m wind in m/s. |
| Sea state | `swh` (significant wave height, m), `mwp`, `mwd` | The model derives Hs from wind (Hs = 0.0214 U^2); a measured swh can override. |
| Coordinates | `lat`/`latitude`, `lon`/`longitude`, `depth`/`lev`, `time` | Latitude may run north-to-south; longitude may use 0-360 instead of -180-180: normalise. Check `units` of time ("days since ...", "seconds since ..."). |

Steps for a gridded subset: find the grid indices covering the scenario area plus a margin (with 0-360 wrap handling), read only that hyperslab, unpack, mask fill values, convert units, then resample onto the map plane (bilinear; block-mean when downsampling) and record resolution and coverage. For bathymetry feed the result to a new `grid` terrain type (section 11.2) sampled by `terrainDepth`. For a T and S field, extract a profile at each radial or at chosen points (sections 17.6 and 5).

### 17.6 Physics conversions that real ocean data need

The sound-speed formula of section 4 (Mackenzie) takes IN-SITU temperature, practical salinity (PSU) and depth. Many model products (for example Copernicus `thetao` and many reanalyses; for HYCOM check its attributes) give POTENTIAL temperature (temperature a water parcel would have if moved adiabatically to the surface). Using potential temperature as if it were in-situ biases the sound speed low by an amount that grows with depth. World Ocean Atlas gives in-situ temperature; check each product's `long_name` or `standard_name` (`sea_water_potential_temperature` versus `sea_water_temperature`, or `sea_water_conservative_temperature`).

Conversion from potential temperature theta (reference 0 dbar) to in-situ T at pressure p (dbar) and salinity S: solve theta(S, T, p, 0) = theta\_given for T by bisection, where the potential temperature function integrates the adiabatic lapse rate Gamma (degrees C per dbar) from p to 0 with the fourth-order Runge-Kutta method in one step: with H = 0 - p, k1 = H Gamma(S, T, p), k2 = H Gamma(S, T + k1/2, p + H/2), k3 = H Gamma(S, T + k2/2, p + H/2), k4 = H Gamma(S, T + k3, p + H), theta = T + (k1 + 2 k2 + 2 k3 + k4)/6. The lapse rate (Fofonoff and Millard 1983, UNESCO Technical Paper 44):

`Gamma = [((-2.1687e-16 T + 1.8676e-14) T - 4.6206e-13) p + ((2.7759e-12 T - 1.1351e-10)(S - 35) + ((-5.4481e-14 T + 8.733e-12) T - 6.7795e-10) T + 1.8741e-8)] p + (-4.2393e-8 T + 1.8932e-6)(S - 35) + ((6.6228e-10 T - 6.836e-8) T + 8.5258e-6) T + 3.5803e-5`

Known-answer checks (computed in this project): Gamma(S = 40, T = 40, p = 10 000 dbar) = 3.25598e-4 C/dbar (UNESCO check value 3.255976e-4); theta(S = 40, T = 40 C at 10 000 dbar to the surface) = 36.8907 C (UNESCO check value 36.89073). Worked examples with the project's sound-speed function: theta = 2.0 C, S = 34.7, p = 4000 dbar gives in-situ T = 2.343 C, and the sound speed with the in-situ value is 1.48 m/s higher than with theta used directly; theta = 4.0 C, S = 34.9, p = 1000 dbar gives in-situ T = 4.077 C and a 0.32 m/s difference. Pressure from depth: use the inverse of the Saunders relation of 17.2 (or p \~ 1.0 dbar per metre for a first estimate, error under 3 % in the top few thousand metres).

Salinity: Mackenzie expects practical salinity. If a product gives absolute salinity (g/kg, `sea_water_absolute_salinity`) convert (SP is about SA / 1.004715) or warn. Depth: product depth axes are geometric depth in metres; the physics module uses depth in metres, so no conversion is needed, but pressure-based axes must be converted as in 17.2.

Coverage rules: data are valid only inside the file's grid; in the model never extrapolate silently: extend only at the surface and below the last point as in `toNodes`, and report.

### 17.7 Range-dependent fields and bottom type

A gridded T and S field along each radial gives a sound-speed field c(r, z): sample the grid at points along the great-circle radial every few km, build a profile per point, and use the existing range-dependence pipeline (section 5): piecewise-linear interpolation of c in range between profiles, with the horizontal gradient terms in the ray equations. Check the result against the single-profile case when the field is horizontally uniform (it must reproduce it to 0.1 dB). Bottom type (sediment class or grain size) needs a TL-engine change so the seabed reflection varies with range, and the same for bottom reverberation; tests must reproduce the constant-bottom results when the grid is uniform. Wind and shipping fields give local wind at each sensor and a shipping-density index per sensor for the noise model.

### 17.8 Build order for data work

1. Classic NetCDF reader with a synthetic writer for tests: write files with several variable types, a record dimension, packed variables and fill values, and round-trip them.
2. Bathymetry grid terrain from an elevation variable, with resampling tests against analytic surfaces (a plane and a Gaussian) and a round trip through the scenario file.
3. T and S grids to profiles, with the potential-temperature conversion above.
4. HDF5 subset reader in the order of 17.4, tested against files written by a reference library if one is available, otherwise against hand-built minimal HDF5 files.
5. Range-dependent fields, bottom type, wind and shipping.

Each step: tests first, an UNVERIFIED label until a real file passes, a log entry, then a pause.

## 18. Step-by-step build order

Build bottom-up, one stage at a time, with the stage's acceptance test passing before moving on. Every stage ends with a log entry. Numbers in brackets point to the section that specifies it.

### 18.0 Repository and conventions

1. Create the tree: `src/physics`, `src/common`, `src/sim`, `src/data`, `src/ui`, `src/worker`, `tests`, `tests/golden`, `tools`, `dist`, plus `package.json` containing only `{"type":"module","name":"sonar-tda","version":"0.1.0"}`. No dependencies, ever.
2. Module rules (they exist because the bundler is hand-written): plain ES modules; named exports only (`export const`, `export function`, `export async function`, `export class`); each import on a single line; never a trailing `export { ... }` block (it breaks the page); every top-level name unique across ALL modules because they are concatenated into one scope (the build must throw on duplicates); no top-level await; pure functions of explicit arguments; no `Math.random` in simulation code.
3. Bundler (`build.mjs`, about 35 lines): an ordered list of modules; read each, delete `import` lines and the word `export` before `const|let|function|async|class`, concatenate with `// ===== name =====` banners inside one IIFE, inline into the HTML template; build the worker bundle from the eight physics modules (seawater, noise, boundary, environment, raytrace, reverb, tl, job) plus `worker/glue.js`; refuse a worker source containing the closing script tag; write `dist/index.html`, `bundle.js`, `worker.js` and `sonar-tda-offline.html` (the last with all external font links removed; warn if any external URL remains). Order of modules: physics/seawater, noise, boundary, environment, raytrace, reverb, tl, job, detection, presets, validity; common/units, rng, geo; sim/area, clock, radial, radials, pool, planfield, detlog, sensors, buoys, coverage, track, trackfeed, tma, torpedo, countermeasure, evasion, torpfield, labrun, seekercurve; data/ssp; ui/scenario, draw, controls, plan, app.
4. Tests: one file per module, `tests/<name>.test.mjs`, plain Node (`node:assert` and `node:test` style), run all with a shell loop over `tests/*.test.mjs`; golden reference outputs in `tests/golden/*.json`. The slow validation file (about 70 s) is run on demand.

### 18.1 Stage 1 - sea water physics (section 4)

Mackenzie sound speed, Francois-Garrison absorption (with Thorp as a cross-check), density, Wenz/Coates noise components, boundary losses (Rayleigh seabed with the sediment table, wind-roughened surface loss). Accept: the reference tables of section 4 reproduce to the printed digits; absorption agrees with Thorp within the stated band.

### 18.2 Stage 2 - environment (section 5)

Parametric temperature and salinity profile (raised-cosine thermocline, Gaussian features), PCHIP interpolation, smoothed c\_z and c\_zz, bathymetry types, front and eddy. Accept: values at the check depths of section 5, monotone PCHIP, bathymetry check values.

### 18.3 Stage 3 - ray tracing and transmission loss (sections 6, 7)

RK4 ray tracer with dynamic ray equations, boundary reflection with the p-jump, hat-beam TL, shadow floor, vertical beam pattern, Lloyd-mirror source weight, quality presets. Accept in this order: (a) isovelocity deep-water TL equals the direct-plus-images closed form within 0.05 dB; (b) linear gradient turning depth; (c) horizontal-gradient Snell test (about 0.1 m at 15, 30, 45 km); (d) convergence with ray count (standard median error about 0.3 dB against a 10 000-ray run); (e) reciprocity; (f) shallow water with a lossless rock bottom shows no q blow-up (the reflection-jump lesson of 10.5); (g) default regression TL = 77.24 dB at 5 kyd, 100 m.

### 18.4 Stage 4 - detection and reverberation (sections 8, 9)

Exact chi-square detector with the Gaussian-deflection approximation for large time-bandwidth products, level-uncertainty averaging, DT50, manual mode, active signal excess with reverberation limit, FOM, boundary and volume reverberation. Accept: default DT50 = -9.29 dB; the RL totals and PD values tabulated in sections 8 and 9.

### 18.5 Stage 5 - section view UI (section 16)

Control schema, canvases, layers, probes, scenario save and load, validity banner, worker pool with main-thread fallback. Accept: loads offline with zero external requests and zero console errors; scenario round trip; headless browser screenshot matches the layout described in 16.1.

### 18.6 Stage 6 - validation against an independent code (section 10)

If any independent ray or beam code is available, reproduce the comparison matrix of 10.3 and store golden files; otherwise rely on the analytic and convergence tests. Add the validity warnings of 10.6 and the model-card text.

### 18.7 Stage 7 - 2.5-D plan view (section 11)

Geodesy, area and terrain, platforms and kinematics, radial extraction, fan computation with cache and worker pool, plan field interpolation, plan canvas with draggable ships. Accept: uniform area collapses to one radial; seamount at the sensor is rotationally symmetric; plan along a radial equals the section view; cache hit when moving over uniform terrain.

### 18.8 Stage 8 - simulation (section 12)

Seeded RNG, clock with sub-stepping, waypoints, trails, sensors and pairs, detection over time with CSV export. Accept: waypoint carry-over test, area-edge stop, reproducible draws.

### 18.9 Stage 9 - force coverage and sonobuoy layouts (section 13)

Combination of independent sensors, bands, placement ranking, layout patterns, time-combined maps. Accept: single-sensor map equals the plan PD; two identical sensors give 1 - (1 - P)^2; ring spacing equals the requested neighbour distance.

### 18.10 Stage 10 - tracking and TMA (section 14)

Kalman and extended Kalman filter, perfect-association measurement generation, manoeuvre advice. Accept: Joseph-form covariance stays symmetric positive; a fix shrinks the ellipse; steady-course bearings leave range unobservable; a course change gives gain above 1.1.

### 18.11 Stage 11 - torpedo, decoy, evasion, lab (section 15)

State machine, acoustic seeker curves from the same TL chain, decoys, evasion rules, headless lab with seeds and sweeps. Accept: runs are bit-identical for the same seed; decoy detonation expires the torpedo; summaries match hand counts on a scripted case.

### 18.12 Stage 12 - real data (section 17)

NetCDF classic reader with a synthetic writer, bathymetry grid terrain, T and S profiles with potential-temperature conversion, HDF5 subset, range-dependent fields, bottom type, wind and shipping.

### 18.13 Stage 13 - later goals (the user's long-term list)

3-D view after realism; aircraft (fixed and rotary wing) as sensors and launchers; manual and lessons; scenario optimiser that searches strategies against threats (needs headless runs, which the lab provides); instructor mode. Each added feature loads and saves through the same scenario file.

### 18.14 Working rules that kept the project healthy

Write tests before moving on; update LOG.md after every chunk; pause between chunks; label every claim with its evidence tag; never ship a number you cannot reproduce; keep real platform and weapon data out of the program (generic placeholders only).

## 19. Limitations, risks and lessons learned

### 19.1 Physical limitations (carry these into the interface)

- Ray theory: no diffraction, no modal interference. Level is right on average, wrong point by point (10.4). Poor at low frequency in shallow water, near caustics and in shadow zones; the shadow floor (default 30 dB) is a stand-in, \[untested\] against measurements.
- Francois-Garrison absorption is extrapolated below 0.4 kHz.
- Sediment table and wind-roughened surface loss are \[placeholder\]: checked only for implementation, not against measurements (10.3).
- Reverberation is first-order, monostatic, located by ground range; noise models are empirical fits (Wenz/Coates) with large natural variance.
- 2.5-D: no horizontal refraction or out-of-plane scattering; 5-degree radials interpolated in dB (11.7).
- Sensors in a force are treated as independent (13.1); data association in tracking is perfect (14.3).
- Torpedo, decoy and evasion models are generic placeholders and are not performance predictions (15.6).
- Range-dependence (front, eddy) is not yet placed on the map; the bottom type is constant in range.
- The geometry is a sphere of radius 1852 x 60 x 180 / pi metres; error against WGS-84 about 0.3 %.

### 19.2 Verification gaps

The only independent-code comparison is with the C++ port of Bellhop (not the original Fortran), mostly in deep water over a fluid half-space. Not done: shallow water at low frequency against normal modes, rough surface formula, sediment parameters, reverberation and noise against data, real data files of any format (section 17), the original generation scripts of the Gaussian and normal-mode checks (lost).

### 19.3 Engineering lessons

1. A single wrong boundary condition (the missing p-jump on reflection) made shallow-water results wildly wrong while deep-water results looked fine. Test the hard regime, with a lossless boundary, early (10.5).
2. Comparing against another code needs matched assumptions first (seabed sound speed, depth box, surface roughness, absorption convention); one of the early large discrepancies was an export bug, not a model bug.
3. The hand-written bundler shares one scope: duplicate top-level names silently override each other. The build now throws; keep that guard.
4. A trailing `export { }` block, multi-line imports, or default exports break the bundle.
5. Fixed Lloyd-mirror averaging and the shadow floor are engineering choices; document them as such, with the measured error.
6. Progressive refinement (draft then standard) makes the plan view usable; share radials through a cache keyed by environment and terrain signature.
7. Determinism is a feature: seeded draws keyed by (seed, entity, time), no `Math.random`, no dependence on processing order.
8. Keep the physics modules DOM-free and runnable unchanged in a worker, in Node, or on the main thread.
9. Scenario files must validate everything they load and report warnings; old versions must keep loading.
10. Do not trust numbers copied from memory: reproduce them from code; documents written from memory need a closing review for garbled sentences.

### 19.4 Risks for a rebuilder

Over-trusting a pretty map (always show the validity banner); letting placeholder tables become de facto truth; building the 3-D UI before the physics is validated; skipping the cache and then finding the plan view unusably slow; letting dependencies creep in on a locked-down machine; assuming NetCDF-4 files can be read with a classic reader.

## 20. Appendices

### A. Presets (generic placeholders)

Target presets (TS dB, radiated level dB): quiet submarine 8 / 100; typical submarine 15 / 125; older noisy submarine 20 / 140; merchant surface ship 25 / 170; large whale 5 / 170; moored mine -10 / 0; fish school -25 / 60; custom 10 / 130.

Sonar presets (f Hz, B Hz, DI dB, SL dB, depth m): hull-mounted LF 3000, 300, 22, 215, 6; dipping MF 5000, 500, 15, 205, 60; variable depth LF (default) 1000, 100, 18, 215, 100; submarine bow array 3000, 300, 25, 220, 150; towed array passive 200, 20, 15, 0, 200; sonobuoy omni passive 500, 50, 0, 0, 90.

Ocean presets (surface T C, mixed-layer depth m, thermocline thickness m, deep T C, deep gradient C per km, surface S, deep S): mid-latitude summer (default) 22, 30, 350, 5, -0.4, 35.5, 34.8; mid-latitude winter surface duct 12, 150, 300, 5, -0.4, 35.0, 34.8; tropical 29, 50, 400, 5, -0.5, 34.8, 34.7; isothermal cold 8, 3000, 100, 8, 0, 35, 35; warm shallow shelf 26, 15, 30, 20, 0, 34, 35; arctic -1.7, 30, 100, -1.0, 0, 31.5, 34.9, with a warm Atlantic-layer feature (depth 300 m, thickness 250 m, dT +2.2 C). Deep gradient is in degrees C per km below the thermocline; mlGradient is 0 in every preset. Source file: `presets.js` in the project.

### B. Constants and conventions

1 nm = 1852 m; 1 kyd = 914.4 m; 1 kn = 1852 / 3600 m/s = 0.5144 m/s; Earth radius 1852 x 60 x 180 / pi = 6 366 707 m; wind speed conversion used in surface scattering: 1 m/s = 1.944 kn; Hs = 0.0214 U^2; surface reverberation frequency clamp 400-6400 Hz; seabed reverberation mu: rock -17, gravel -22, coarse sand -24, fine sand -27, silt -32, clay -35 dB (default -30); bearing clockwise from north; x east, y north; depth positive down; time in seconds.

### C. Module map

physics: seawater, noise, boundary, environment, raytrace, reverb, tl, job, detection, presets, validity. common: units, rng, geo. sim: area, clock, radial, radials, pool, planfield, detlog, sensors, buoys, coverage, track, trackfeed, tma, torpedo, countermeasure, evasion, torpfield, labrun, seekercurve. data: ssp. ui: scenario, draw, controls, plan, app, template.html. worker: glue. tools (development only, not bundled): Bellhop bridge and comparison scripts, browser regression scripts.

### D. Test inventory

Unit tests, one per module: area, buoys, clock, countermeasure, coverage, depth, detlog, foundations, job, labrun, lloyd, nodes, physics, placement, planfield, pool, radial, radials, rangedep, reflection, reverb, scenario, sensors, ssp, tma, torpedo, torpfield, track, trackfeed, validation (slow), validity. All pass at the time of writing; the build is clean. Browser regression scripts (headless Chromium, dev-only) exist for the plan view, platform editor, quality-of-life behaviour, robustness and load checks. The last chunk (BA) was built but its browser regression was not finished and it was not published.

### E. Glossary

TL transmission loss; PD probability of detection; Pfa false-alarm probability; DT detection threshold (DT50 the 50 % point); SE signal excess; FOM figure of merit; SL source level; TS target strength; NL noise level; DI directivity index; RL reverberation level; DSL deep scattering layer; SSP sound-speed profile; CZ convergence zone; TMA target motion analysis; TDA tactical decision aid; Sv volume scattering strength; Hs significant wave height; BT time-bandwidth product; Lloyd mirror the interference pattern of a source and its surface image; radial one vertical slice of the 2.5-D fan; kyd kiloyard; nm nautical mile.

### F. Evidence tags

&#91;analytic\] exact closed form or defining equation; \[measured\] compared with an independent code or data; \[rule\] an engineering rule with stated basis; \[placeholder\] a parameter with no validation; \[untested\] never checked.

### G. Where to read more offline

The rebuilder cannot browse, so every needed equation is in sections 4 to 17. Standard references behind them: Urick, Principles of Underwater Sound; Jensen, Kuperman, Porter, Schmidt, Computational Ocean Acoustics; Porter and Bucker 1987 (Gaussian beam tracing); Mackenzie 1981; Francois and Garrison 1982; Wenz 1962; Coates 1989; Chapman and Harris 1962; Hamilton (sediment acoustics); Fofonoff and Millard 1983 (UNESCO Technical Paper 44); Saunders 1981; Bar-Shalom, Li, Kirubarajan, Estimation with Applications to Tracking and Navigation.
