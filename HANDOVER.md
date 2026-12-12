# HANDOVER — Sonar TDA (state at v95, 2026-12-12; section 5 newest first)

Creator: Laurence Covell. Personal offline 2-D sonar tactical decision aid / ASW training tool.
This file plus LOG.md (full history, newest at the bottom) is everything a new session needs.

## 1. What it is
- Single-file offline HTML app, plain ES modules, no dependencies, own bundler `build.mjs`.
- Must run from file:// on locked-down Windows/Linux (Edge/Chrome), no network, no external fonts/scripts.
- Generic placeholder numbers only — never real platforms, sonars or weapons.
- Units shown to the user: underwater horizontal distance kyd, surface distance nm, depth m, altitude ft, speed kn. SI internally.

## 2. Build, test, run
- `node build.mjs --all` → `dist/index.html` (full app, ~3.5 MB) and `dist/sonar-tda-section.html` (standalone Section-only, ~0.8 MB). `--section` builds only the standalone; no flag builds only the full app.
- Unit tests: `node tests/<name>.test.mjs` (60 files). Browser checks: `node tools/<name>_check.mjs` (33, Playwright/Chromium).
- Everything: `bash tools/runall.sh <outdir> all` → `<outdir>/summary.txt` (each line "name exit=0 0 fails").
- Frame-gap / runtime timing checks (engage_check, detlog_check, engage runtime, engageorders, plannerprosecute quick) fail under CPU load; re-run alone before believing them.
- Rules (CONTRIBUTING_AGENTS.md): named exports only; single-line imports; every top-level name unique across src (the unique-name grep must print nothing); no code after `//` on the same line; no Math.random in sim code (common/rng.js); edit build.mjs line-by-line.
- Published (claude.ai artifacts): full app https://claude.ai/artifact/Tm7b2n6n4S9BXZVPzSdeDK, standalone https://claude.ai/artifact/XfNSoDnoQq8cajRci9ZT1b (see the last LOG entry for the version now live). Publishing from a new chat needs the URL passed and a read first; the full app declares the `downloads` capability.

## 3. Architecture (detail: blueprint/SONAR_TDA_BLUEPRINT.md, docs/)
- Tabs: Section | Scenario | Planner | Engagement. All share one unit list; `state.sensorId` / `state.targetId` pick the Section's sensor and target.
- Scenario file: SCENARIO_VERSION 11 (additive optional fields since: planner2, engageOrders, engageOrdersOpts, oceanGrid, frequency set, classification, exportLabels).
- Section: ray-based TL (fast/full), frequency single/sweep/list, fronts & eddies bands, compare A/B, range spread, input warnings, assumptions line, Export menu (PNG/Brief/Print) with classification bar + export labels, print always light and red-light safe.
- Ocean data: NetCDF classic CDF-1/2/5 reader (src/data/netcdf.js), import dialog with preview + draggable box (src/ui/ncimport.js), gridded T/S ocean along radials (src/sim/oceangrid.js), grid terrain (src/sim/terraingrid.js). NetCDF-4/HDF5 refused with `nccopy -k classic` hint. Checklist for user files: docs/NETCDF_IMPORT.md §0.1.
- Engagement: deterministic seeded engine (src/sim/engage*.js), worker + main-thread fallback, APP-6A symbols, paused orders (src/sim/engageOrders.js), full physics provider src/sim/engagePhysics.js, branches (ui/engbranch.js), user tactics and objective priorities (v74: src/sim/engageTactics.js engine, ui/engtactics.js Tactics tab; contract docs/TACTICS.md).
- Planner v2: mission registry PSC_MISSIONS in src/sim/plannerScreen.js; modules plannerBarrier/Area/Prosecute/Custom. Custom = ordered objectives (protect, holdLine, searchArea, datum, kill, ownLosses; optional mustMeet), 1–3 threats, per-unit task locks. The four classic missions are templates (pscTemplate). Lexicographic ranking: a lower objective only counts if not worse in point estimate on every higher one. UI src/ui/planner2.js. Contracts: docs/PLANNER_V2_*.md. Classic planner removed in v61.
- Branding/splash: src/ui/branding.js (name "SONAR TDA" placeholder, placeholder logo, "Created by Laurence Covell"), docs/BRANDING.md. Classification bar: src/ui/classbar.js. Theme: src/ui/theme.js.
- Validation: tests/reference.test.mjs (8 reference cases), tools/reference_report.mjs → docs/VALIDATION_REPORT.md + docs/validation/*.png; startup self-check src/physics/selfcheck.js.

## 4. User preferences and decisions (keep honouring)
- HVU survival first, escorts second; Planner must be readable at a glance by commanders, detail for operators, the WHY explicit, unmitigable blind spots shown.
- Planner should not be limited to fixed scenario types (hence custom missions).
- Section view is the near-term priority: it goes to live field testing via the standalone. Planner/Engagement polish is longer term.
- Print: always light theme and avoid red/orange/pink for anything meaningful (read under red light). No red night-mode theme needed.
- Classification bar: editable text and colour, no real classification names in presets; user will refine later.
- User is designing a real name and logo — swap them in via branding.js when supplied.
- Work in large chunks, publish often, update LOG.md each step, avoid repeating effort.

## 5. OPEN — pick up exactly here
0000l. **v95 (latest):** merchant shipping in the Engagement (neutral traffic: masking, MERCHANT classification, shipping-lane generator). See LOG v95
  for what is not done yet (Section/coverage masking, HVU self-noise, re-entering traffic).
  **PARKED BY THE USER (2026-12-12): launch and fire rules, both forms (Planner mission rules and paused Engagement umpire orders), including any
  user-defined rule framework. Claude could not build these in the v95 chat (a safety check stopped the work). The user will do this himself later.
  Do not start it unless the user asks.**
  Remaining in the user's order: doctrine consistency (needs the colleague's concrete cases), then new field-test feedback.
0000j. **v87 (latest):** colleague notes round 2:
  - the Force coverage → Planner blank map;
  - Planner diff of all sensors, plus map labels and trial counts (Assess vs Optimise);
  - Mil symbols tick box;
  - briefing notes;
  - New scenario;
  - seabed outside a model file from the built-in ETOPO.

  Proposed but not built: merchants, multiple sensors, helicopters and weapons, and launch rules.
0000i. **v86:** field-test round 1:
  - the 2-way SE/PD vertical line (bottom-reverberation cliff at the end of a bounce zone: Fresnel-spread triangular footprints plus a field floor);
  - the 3D shallow-water bug (per-bearing depth grids now on one common grid; square-root lid slider);
  - full-quality cut faces;
  - Diagnostic data export plus tools/replay_diag.mjs.

  OPEN: the seabed outside a model file's area reads as land. PROCESS: targeted tests per batch, full suite at the end of the round.
0000h. **v85:** the user's real model file layout (CDF-2, 79 × 52 × 64 levels × 21-25 steps, botz negative under standard_name depth, wind stress, 4-D sound_channel). Replica fixtures and tests. Fixes: seabed sign, raw 1e35 fills, land and below-seabed cells left empty in the curvilinear view, Check a file on big files (axes fetched). docs/OCEANDATA.md v85. WAITING: the user's field test of v85 on the real files.
0000g. **v84:** rays on the cutaway's cut faces (every other Section ray, faded by loss, only below the lid; Rays tick box). **v83:** 3D Cutaway block, chosen by the user from four interactive examples (the envelope solids were confusing and are gone). Section on 8->16->32 bearings (worker pool). Lid = current layer at a chosen depth; two cut faces = worked-out Sections; outer wall. The wedge faces the viewer or sits at Cut at; Wedge 45-180°; simple drawing without WebGL. docs/VIEW3D.md.
0000f. **v82:** curvilinear model grids (src/data/curvi.js, nearest-cell regular view, lazy-capable) and the Ocean data view (new tab, both builds: layers by depth/time, currents, computed c/sigma-t/SLD/axis, column at a point, ship+sub -> Section through file water and seabed, 3D surface). docs/OCEANDATA.md. WAITING: the user's file dimension shapes (Dimensions / Variables lines of the report) and his field test of v82.
0000e. **v81:** NetCDF-4 / HDF5 read directly (src/data/hdf5.js, pure JS, all chunk indexes, deflate/shuffle/fletcher32, paged for big files) and a file check report with error codes H5-01..H5-99 (src/data/ncdiag.js; Check a file… in the Ocean tab and the Section-only page). docs/NETCDF4.md. The user will test on his own networks and send back feedback lines like 'TDA v81 nc hdf5 sb2 ... H5-30 @thetao vars 5/6'.
0000d. **v80:** Built-in monthly ocean from World Ocean Atlas 2023 (1 deg, 70-180E 50S-50N, temperature + salinity, months to 1500 m, annual below): Ocean tab 'Built-in ocean' row and World map Water card (month); both builds. Manual Part 4 'Real places and the newer views' (4 lessons, x41-x43) plus x21 (hull vs dipping) and x32 (convoy batch); 20 lessons, 17 exercises. docs/OCEANCLIM.md. Full app 37 MB, Section-only 34 MB; published copies are split into 3 files by tools/split_web.mjs (32 MiB host limit).
0000c. **v79:** World map names, maritime zones (Marine Regions CC BY 4.0), depth contours, My areas (user's exercise/danger/submarine areas: draw/type/import; area.mapAreas), Section line; World map in the Section-only page (now 26 MB); Every bearing (fan of sections, polar diagram, 3D fan) in both builds. Also a hotfix in v78: the 3D scene was hidden on screen by the label canvas's global background (checks now look at screenshots). docs/WORLDMAP.md, LOG v79. Military areas: no open data source; the user adds their own.
0000b. **v78:** World map + built-in seabed (ETOPO 2022 1' and 4', 70E-180E, 50S-50N, inside the app: 28 MB) + GEBCO GeoTIFF/zip import with TID (docs/WORLDMAP.md; LOG v78). The user's GEBCO_2026 sample files are test fixtures (tests/fixtures/gebco). The ETOPO source .nc files are NOT in the package (160 MB): rebuild the pack only if the user resends them. Follow-ups to offer: AusBathyTopo 250m for Australian boxes; GEBCO TID shading on the map; place names; EEZ lines; NetCDF-4 reader.
0000a. **v77:** 3D view built (docs/VIEW3D.md; LOG v77): Scenario 3D (seabed, units at depth/altitude, Section curtain, coverage sheet) and Engagement 3D following the clock; own WebGL renderer with a 2D fallback; full app only. Every roadmap item is now done. Board section e47 holds the 3D guesses for the user to confirm (fan of curtains, red's picture). Follow-ups to offer: a fan of curtains, red's picture in 3D, a 3D figure in the manual.
0000. **v76:** training manual built as agreed (docs/MANUAL.md; LOG v76). Next on the roadmap: 3D view (last item). Manual follow-ups worth offering: more exercises for Parts 2-3 (coverage and Planner answers need the plan worker, so they are qualitative today), a trainee progress record, and the user's own review of the text.
000. **v75 (latest):** sonobuoy field designer (sim/buoyfield.js, Scenario > Sensors and buoys > Design a field; LOG v75). Roadmap whiteboard is now https://claude.ai/artifact/LQNoZqErAcbmNNh3uZYrEb (private; the old public one is read-only to the tools). NEXT on the roadmap: the internal training manual built from the guide (proposal and open questions on the board, section e34: read the answer lines e40, e42, e44, e46 first and agree before building), then 3D last. Possible follow-ups: buoy fields in the Planner's search (it lays fields already) using the designer's spacing; per-buoy fields in non-uniform water.
00. **v74 (latest, see LOG):** user tactics and objective priorities BUILT as agreed on the whiteboard (rules on top of default doctrine; red editable; library copied into each scenario; lists as drafted). Engagement > Tactics tab; docs/TACTICS.md has the value, the dials, the rule vocabulary and a 12-seed measurement of the starter sets. Not done: the Planner's own objective ranking is not yet linked to the Engagement priorities (Play it out could map protect/holdLine/kill/ownLosses onto them); the public roadmap whiteboard could not be updated from the chat (public artifacts are read-only to the tools): e17/e18 are done, e19's answers accepted. NEXT on the roadmap: sonobuoy field layouts, then training manual, 3D last.
0. **v73 (see LOG):** the torpedo datum is now worked where the torpedoes came from (passive-bearing datum gate on the bearing line, torpedo-datum priority for 30 min, SAU shifts to it). The Section opened from the Engagement now uses the Engagement's own level terms (engageSense `esPairTerms`: processing gain, self-noise, target level, active processing loss) and has an "Engagement check" readout card. **Next, agreed with the user on the whiteboard (e17, e18):** rethink the default tactics. v73b did the first part: false contacts need 4 min of reports or a second platform for POSSUB HIGH; the SAU needs a confirmed contact; unconfirmed datums are searched 20 min; one salvo makes one datum. Demos re-seeded: barrier 6, datum 11, twoSubs 36. Then design user-introduced tactics and objective priorities, and agree the design with the user BEFORE building. The proposal and 4 open questions are on the whiteboard (section e19); read the answer lines (e25, e27, e29, e31) first.
1. **Done (v65):** the tl.js beam-fold fix (energy of a beam outside the water reflected back in with the boundary loss instead of lost; up to ~3 dB near surface/seabed and in shallow water, ~0 dB median in deep water) is ON everywhere: Section, Engagement and Planner (user chose this). Section and Engagement agree again (tests/engageinspect). Demo seeds/stories re-checked: see LOG v65. `opts.foldBeams === false` still exists in tl.js for comparison only.
2. **JJVV (WMO BATHY) cast import is in (v66, first cut, UNVERIFIED: docs/JJVV.md, src/data/jjvv.js, src/ui/castimport.js).** Waiting on the user's first real JJVV message to confirm the depth/temperature group layout (three candidate layouts are auto-chosen now; probe/recorder code tables, year decade, export-label fill still open). EDF/CSV XBT files would use the existing delimited reader (no EDF reader). Also real oceanographic .nc files + `ncdump -h` output; their data source (WOA/Copernicus/HYCOM/Argo/GEBCO) was never stated.
3. User will test the standalone on the field laptop themselves using docs/FIELD_TEST.md (v68 made it ready: sliced main-thread fallback, worker ready-watchdog, slow-machine Draft default, deferred self-check, classification bar inside dialogs without the Popover API, Field log with CSV/table export; simulated in tools/fieldsim_check.mjs). Waiting on their report (section D of that doc).
7. **Roadmap (user's order, whiteboard https://claude.ai/artifact/KLZz9PiVCsP8Zezr793iEb):** step 1 field-ready Section DONE (v68); step 2 DONE (v69: surface image at both ends, within 0.5 dB of the coherent solution to 21 kyd; validation re-run; Both directions card; demos re-seeded); step 3 DONE (v70: Engagement branches - fork a paused run, compare over 20 seeds; plus sensor attribution on the map and classification names POSSUB LOW / POSSUB HIGH / PROBSUB); Planner realism and readability DONE (v71: attackers choose among protected ships; 10-second command card); evasion lab DONE (v72: turn toward, sprint and drift, 95 % bounds, compare up to four manoeuvres); NEXT: sonobuoy field layouts, then training manual, 3D last; was step 3: Engagement branching (fork a paused run, compare outcomes); alongside: Planner realism (attackers choose among protected ships) and readability; later: torpedo-evasion lab, sonobuoy layouts, training manual, 3D.
4. **Model-limit warnings done (v65b + v67):** far-field surface-image caution (v65b); v67: Section "Model limits" hatching (shadow cells where the level is only the assumed leakage and not reciprocal; near-surface-source cells that read too loud), a shadow-zone/reciprocity caution naming spans and detection edges at the target depth, MODEL_CARD.md status section (Bellhop tables predate the v63 fold fix; expected shift stated), duct-cutoff constant checked against DTIC ADA247257. Still open: no correction of either error in the TL itself (only flagged); Bellhop not re-run (no binary); Munk 55-65 km range quoted from memory.
5. **Planner backlog mostly done (v67):** Play it out gives each threat its own goal (and adds a submarine for a threat the Scenario lacks); screen stations can be kept on a second protected ship (station.ref); the SAU is formed from the plan's lead/support ships; applied stations are kept in Play it out; Quick ~28 % faster with identical results (mixed problem 49 -> 35 s on this 2-core box). Open: the red attack doctrine still targets only the convoy guide; at Quick the engine often keeps the current plan (by design).
6. Minor: self-check takes 22–36 ms on a cold load; classification bar sits above dialogs only on Chromium ≥ 114.

GitHub: the project is at https://github.com/SirYetz/Sonar3 (PUBLIC). Layout: src/ tests/ tools/ docs/ blueprint/ + the .md files + build.mjs/package.json, with the two offline builds at the top (sonar-tda-offline.html, sonar-tda-section.html); dist/ and node_modules/ are ignored. First push 2026-12-10 (v80). USER RULE (2026-12-10): push to GitHub at the end of EVERY publish (copy src tests tools docs blueprint, the .md files, build.mjs, package.json and the two offline builds into the clone, commit, push).

## PLANNED (after the field-test fixes): verifiability, "not a black box" (user + his mentor, 2026-12-11)
His mentor checked the model against a simple skip-distance spreadsheet (linear-gradient surface duct: θ = acos(c0/c1), R = c1/g,
skip = 2 R sin θ). The ray tracer matched to within 0.002 % over 11 cases (10-400 m layers, gradients 0.010-0.017 /s). The concern is valid,
though: the app must earn trust by being checkable, not taken on faith. Ideas to plan with the user:
- an in-app "Check the model" page: textbook cases (skip distance, spherical/cylindrical spreading, Lloyd's mirror, Snell, Mackenzie,
  absorption) run live, each showing formula vs model side by side, with the user able to change the inputs;
- for any Section: "show the working" at a clicked point (which paths arrive, their losses, TL, SE terms, the reverberation components);
- documented assumptions and limits per result, with references;
- the Diagnostic data export plus replay (v86) so a result can be independently re-run;
- the existing docs/VALIDATION_REPORT.md surfaced in the app.

## PARKED (user, 2026-12-11): colleague's bigger additions, later work
The user asked to keep this round to fixes and adjustments. These come back after the round (and after or alongside the verifiability work):
- merchant vessels in the Engagement (masking noise, shelter, clutter for both sides); DONE v95;
- several sensors per unit (e.g. hull sonar plus towed array, each with its own settings); DONE v92;
- helicopters and torpedo/weapon counts in the unit editor; DONE v93;
- launch and fire rules: Planner Mission trigger rules vs deeper live Engagement orders: PARKED by the user as his own work (2026-12-12), not for Claude;
- "doctrine sometimes smart, sometimes not": needs concrete cases from the colleague before changing anything.
