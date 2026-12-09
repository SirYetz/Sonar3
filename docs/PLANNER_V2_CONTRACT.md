# Planner v2 (screen an HVU in transit): engine <-> UI contract

User's vision (2026-11-21, verbatim intent): after a scenario is set up, the planner models the scenario and recommends a disposition for the fleet/unit: task-group spacing with mutual self-defence, sonar coverage, sensor depths, settings, frequencies, helicopter/buoy employment, to MAXIMISE SURVIVABILITY: the HVU's survival first, escorts' survival second. It must identify blind spots that cannot be mitigated (command must understand the risk of an activity). Planning AND briefing tool. Seamless with the Scenario tab (same units, same map). Pseudo-randomness (seeded) gives variability so risk is legitimate (distributions with confidence). Understandable AT A GLANCE for commanders (decide fast), with depth for operators. Today's planner after "Run planner" is too complex: too many lines, unclear WHAT is recommended and WHY.

Objective (lexicographic): maximise P(HVU survives the transit); then minimise expected escort losses (and P(any escort lost)). Estimated from seeded engagement runs (sim/engage.js) with threat, environment and sensor variability; confidence intervals (Wilson for proportions).

Module: src/sim/plannerScreen.js (pure, DOM-free, runs in the planner worker and in Node). Names prefixed psc.

  pscDefaultProblem(state) -> Problem
  pscValidateProblem(p) -> { problem, warnings }
  pscAssess(state, problem, opts) -> Assessment                 // the CURRENT disposition as built in Scenario
  pscOptimise(state, problem, opts) -> Result                   // opts: { onProgress({phase, done, total, best}), shouldStop() }
  pscApplyPlan(state, plan) -> { platforms, orders, notes }     // new unit list for the Scenario (stations/sonar settings), undoable by the UI
  pscBriefText(result) -> string                                // plain-text brief (Markdown-ish) for export

Problem = {
  hvuId, forceIds[],                       // blue units used (ships, helicopters, buoys); default all blue except HVU
  transit: { courseDeg, speedKn, durationH },   // default from the HVU unit's course/speed/route; 4 h
  constraints: {
    emcon: 'passive' | 'active-allowed',   // default 'active-allowed'
    minSepNm, maxStationNm,                // default 1.5 and 8
    helo: { available: true, maxAirborne: n }, buoys: { available: true },
    torpedoDefenceNm,                      // escort within this of the HVU counts as mutual support; default 3 [placeholder]
  },
  threat: { classes: ['submarineDiesel'|'submarineNuclear'...], count: 1, from: 'any' | { sectorDeg: [a, b] } },  // default from red units in the scenario
  uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1, threatStartSpread: 'wide' },   // +/- jitters applied per trial
  effort: 'quick' | 'balanced' | 'thorough', seed
}

Assessment = {
  hvu: { pSurvive, lo, hi, n }, escorts: { pAllSurvive, expectedLost, lo, hi },
  light: 'green' | 'amber' | 'red',        // thresholds documented in code [placeholder policy: green >= 0.9 HVU survival, red < 0.7]
  sectors: [ { fromDeg, toDeg, attackShare, detectShare, text } ] x 12 (relative to the HVU's course, 0 = ahead),
  depthBands: [ { band: 'above layer' | 'below layer' | 'deep', attackShare } ],
  blindspots: [ { kind: 'closable' | 'needs-assets' | 'environment', sector:{fromDeg,toDeg}, depthBand, share, text, fix: text|null } ],
  attacks: [ { relBrgDeg, rangeKyd, depthM, outcome } ]   // sample of where the submarine got its shots away (for the risk rose)
}

Plan = {
  units: [ { id, station: { relBrgDeg, rangeNm } | null, sensors: [ { kind, mode: 'passive'|'active', depthM, freqHz } ], helo: { pattern: 'dip-ahead'|'dip-flank'|'buoy-barrier'|'reserve', intervalMin } | null } ],
  phases: [ { atH, label, changes: [...] } ]   // optional: changes at a front / shelf break
}

Result = {
  current: Assessment,
  recommended: { plan, assessment },
  alternatives: [ { label, plan, assessment } ],     // 1-3 genuinely different options (e.g. 'passive only', 'tight screen')
  headline: 'one sentence: what to do',
  reasons: [ { text, deltaHvu, deltaEscort, unitIds, kind: 'station'|'sensor'|'helo'|'emcon'|'phase' } ],   // FROM ABLATION: revert each change, measure the loss; sorted by effect; plain words with numbers
  residual: [ blindspot ... ],                       // what stays after the recommendation; 'environment' ones flagged as unmitigable; 'needs-assets' say which asset fixes it (measured by re-running with that asset)
  constraintCosts: [ { constraint, text, deltaHvu } ], // e.g. 'Allowing active sonar: HVU survival 82% -> 91%'
  sensitivity: [ { assumption, text, hvu } ],        // e.g. 'layer 20 m deeper: HVU survival 91% -> 78%'
  confidence: text, trials: { search, confirm }, runtimeMs,
  disclaimer: 'All platform, sensor and weapon numbers are generic placeholders: the recommendation shows the method, not real-world tactical advice.'
}

## Barrier (v58): mission 'barrier' (src/sim/plannerBarrier.js, registered in plannerScreen PSC_MISSIONS; same psc* functions and psc-* worker messages)

Objective (lexicographic): P(submarine held at POSSUB HIGH or better BEFORE it crosses the line A-B); then P(submarine killed); then fewer escort losses.
Kill is the second measure: a transiting boat only counter-fires, so escort losses are ~0 in almost every trial and would not separate plans.
Light: the same thresholds on the headline figure (green >= 0.9, red < 0.7).

  Problem = { mission: 'barrier', hvuId: null, forceIds[], line: { a: {x,y}, b: {x,y}, source: 'user'|'auto'|'map' }, patterns: { unitId: 'station'|'racetrack'|'sprint-drift' } (absent = planner chooses),
    durationH, constraints: { emcon, minSepNm, maxOffNm, helo: { available, maxAirborne }, buoys: { available, max } },
    threat: { classes, count (1-2), from: 'either'|'left'|'right' (right = right of A->B), speedKn: [lo, hi], depthM: [lo, hi] },
    uncertainty: { layerDepthM, frontNm, seaState, crossSpread: 'wide'|'narrow' }, effort, seed }
  Plan = { mission: 'barrier', line, units: [ { id, patrol: { pattern, f0, f1 (fractions A->B), offNm (+ = right of A->B), speedKn? } | null (= own Scenario course),
    sensors: [...as screen], helo: { pattern: 'dip-line'|'reserve', f0, f1, intervalMin } | null } ], buoys: { n, f0, f1, offNm, type: 'buoyP'|'buoyA' } | null }
  Assessment = { mission: 'barrier', measure: { key: 'detect', label, p, lo, hi, n }, second: { key: 'kill', label, p, lo, hi }, escorts, light,
    segments: [ { index, f0, f1, crossings, detected, pDetect|null, missShare, text } ] (4-8, about 4 nm each), depthBands: [ { band, crossings, pDetect, missShare } ],
    meanLeadNm, blindspots: [ { kind, segment: { f0, f1, fromNm, toNm }, segs, depthBand, share (of all transits, undetected there), text, detail, fix } ], crossings (sample) }
  Result: as the screen, plus mission: 'barrier'; reasons[].delta / deltaKill (instead of deltaHvu); constraintCosts[].delta; sensitivity[].value.
  pscApplyPlan(state, plan) -> { platforms (ships at patrol start with 32 waypoints and barrierPlan; helicopters heloPlan with dip points; buoy units barrierBuoy: true), orders, notes, barrier } ;
  the UI stores barrier in state.planner.barrier so "Play it out" gives the red submarines the transit doctrine (engageFromScenario efsBarrierGoal).

## Area search (v59): mission 'area' (src/sim/plannerArea.js, registered in plannerScreen PSC_MISSIONS; same psc* functions and psc-* worker messages)

Objective (lexicographic): P(a submarine present in the area is held at POSSUB HIGH or better within the time on task); then the mean time to first detection
(restricted to the time on task: an undetected submarine counts as the whole time; lower is better); then fewer escort losses. Time, not kills, is second:
to clear or hold an area the boat must be found early, and the time separates plans with the same detection figure; the kill depends on the prosecution
after detection, so a trial ends at the first POSSUB HIGH.

  Problem = { mission: 'area', hvuId: null, forceIds[], area: { x0, y0, x1, y1, source: 'user'|'auto' } (m), patterns: { unitId: 'sector'|'creeping'|'random' },
    durationH (time on task), constraints: { emcon, minSepNm, helo: { available, maxAirborne }, buoys: { available, max } },
    threat: { classes, count (1-2), behaviour: 'loiter'|'transit'|'either', speedKn: [lo, hi], depthM: [lo, hi] }, uncertainty: { layerDepthM, frontNm, seaState }, effort, seed }
  Plan = { mission: 'area', area, units: [ { id, patrol: { pattern, u0, v0, u1, v1 (sub-area as box fractions, u east, v north), speedKn?, seed? (random walk) } | null,
    sensors, helo: { pattern: 'dip-area'|'reserve', u0, v0, u1, v1, intervalMin } | null } ], buoys: { n, u0, v0, u1, v1, type } | null }
  Assessment = { mission: 'area', measure: { key: 'detect', label: 'Detected in the area', p, lo, hi, n }, second: { key: 'ttd', label, hours, lo, hi, totH, meanDetectedH },
    escorts, light, nx, ny, cells: [ { index, ix, iy, u0, v0, u1, v1, hours (hidden per trial), dets, pStay (1 - exp(-rate x time on task) | null), missShare } ],
    depthBands, blindspots: [ { kind, cells, box, where, depthBand, share, missShare, text, detail, fix (one commander line) | null, evidence } ] }
  Result: as the barrier, plus reasons[].deltaTtdH. pscApplyPlan -> { platforms (ships areaPlan + waypoints; helicopters heloPlan.points; buoys areaBuoy), orders, notes, area };
  the UI stores area in state.planner.area so "Play it out" gives the red submarine a loiter loop in the box (or a transit through it): engageFromScenario efsAreaGoal.
  Engine additions (absent = unchanged): sub transit.loop (engageScenarios validator, engageDoctrine edRedTransit steers round the loop).

## v59: blind-spot fix wording (all missions)
blindspot.fix is now ONE short commander line ('one more helicopter dipping 0–8 nm from A', or the change words of a closable alternative); the numbers
moved to blindspot.evidence (Operator detail and the brief). The UI also cuts an older long fix at its first colon (p2FixShort).

## Custom mission (v61): mission 'custom' (src/sim/plannerCustom.js, PSC_MISSIONS.custom; full contract in docs/PLANNER_V2_CUSTOM.md)
Ordered objectives (protect / holdLine / searchArea / datum / kill / ownLosses, each with optional mustMeet), 1-3 threats (start x behaviour x
speed/depth spread), a window; plans give each unit a task (screen / patrol / search / prosecute / hold) plus sensors, helicopter dip pattern and
buoy fields. Lexicographic ranking with paired-noise tolerance (pcuCompare); mustMeet as constraints. pscTemplate(kind, state, base?) turns the
four missions into custom problems; unedited, they run the classic engine (identical figures, engine 'template:<kind>'); edited, the composite
engine (engine 'composite'). Result adds objectives[], headlineObjective, mustMeetNote, engine; reasons[].deltas per objective.
