# Planner v2: composite "Custom mission" (v61): engine <-> UI contract

User (2026-11-23): "I don't want it to be restrictive to just 4 scenarios: reality is more complex and no scenario will perfectly match those."
Earlier: HVU survivability first, escorts second; understandable at a glance for commanders, operator detail behind it; WHY must be clear;
identify blind spots that cannot be mitigated.

Module: src/sim/plannerCustom.js (prefix pcu), registered as PSC_MISSIONS.custom, so every psc* entry point and every psc-* worker message
serves it when the Problem has `mission: 'custom'` (pscDefaultProblem(state, 'custom'), pscValidateProblem, pscPlanFromState, pscRunGen /
pscAssess / pscOptimise, pscApplyPlan, pscBriefText). The four missions become TEMPLATES that produce custom problems:

  pscTemplate(kind, state, base?) -> custom Problem      kind: 'screen' | 'barrier' | 'area' | 'prosecute'   (exported by src/sim/plannerCustom.js)
      base (optional) = an existing classic problem of that kind; default = pscDefaultProblem(state, kind). Throws if the result does not validate.
  pscDefaultProblem(state, 'custom') -> the screen template when the scenario has a merchant, else the area template.

Units (display rule): underwater horizontal distance kyd, surface distance nm, depth m, altitude ft, speed kn. All x/y are map metres
(x east, y north, about the area centre); bearings degrees true. Fields below named *Nm, *Kn, *H, *Min, *M are in those units (inputs).

## 1. Problem

```
{
  mission: 'custom',
  name: string (<= 60, optional; shown on the card),
  forceIds: [id],                    // blue units the planner may task (warships, helicopters, MPA). Default: all blue except merchants.
  transit: { courseDeg, speedKn } | null,   // motion of the first protected unit (the convoy guide); default from that unit; null without protect
  objectives: [Objective],           // 1-6, PRIORITY ORDER (objective 1 = the headline / big figure)
  threats: [Threat],                 // 1-3 submarines (each one boat)
  window: { durationH },             // 0.5-24 h: every trial runs at most this long
  constraints: { emcon: 'passive'|'active-allowed', minSepNm, maxStationNm, torpedoDefenceNm, maxOffNm,
                 helo: { available, maxAirborne }, buoys: { available, max }, weapons: { ships, helos }, attack: 'planner'|'probable'|'certain' },
  uncertainty: { layerDepthM, frontNm, seaState },
  effort: 'quick'|'balanced'|'thorough', seed,
  tasks: { [unitId]: 'screen'|'patrol'|'search'|'prosecute'|'hold' | { kind, obj } } | absent,
                                     // TASK LOCKS (v61): the planner may only give that unit that task family (obj = objective index of that
                                     // kind, pins it; screen takes no obj). Helicopters: screen = dip-ahead/dip-flank/buoy-barrier, patrol =
                                     // dip-line, search = dip-area, prosecute = dip-datum/dip-ring, hold = reserve. Validation keeps locks only for
                                     // force units and kinds the objectives allow (warning otherwise); a locked unit off its task is a plan
                                     // violation, repair moves it; a lock breaks the template binding (composite engine runs).
  template: { kind, base, sig } | absent    // written by pscTemplate; see section 5. The UI keeps it untouched (drop it to force the composite engine).
}
```

Objective (every objective may carry `mustMeet` and an optional `label`):

| kind | fields | value (per trial set) | better | default mustMeet |
|---|---|---|---|---|
| `protect` | `unitIds: [id]` (first = convoy guide / HVU), `mode: 'all'\|'each'`, `weight` (default 1: value of each listed unit in ownLosses) | P(all listed units survive). `mode: 'each'` is expanded by validation into one protect objective per unit, in order | higher | none |
| `holdLine` | `a: {x,y}`, `b: {x,y}`, `side: 'either'\|'left'\|'right'` (threat side, right of A->B) | P(every threat crossing it held at POSSUB HIGH or better BEFORE it crosses) | higher | none |
| `searchArea` | `box: {x0,y0,x1,y1}`, `timeH` (<= window) | P(every threat in / through the box held at POSSUB HIGH within timeH) | higher | none |
| `datum` | `pos: {x,y}`, `timeLateMin`, `errNm`, `courseDeg` (null = unknown), `regainMin` (default 60), `escapeNm` (default 15) | P(the datum's threat held at POSSUB HIGH again within regainMin) | higher | none |
| `kill` | — | P(every threat killed within the window) | higher | none |
| `ownLosses` | `weights: {unitId: w}` (optional; default: a protected unit counts its protect weight, others 1) | expected blue ship losses per trial (protected units count `weight`) | LOWER | mustMeet = the MAXIMUM acceptable |

`mustMeet`: a probability 0-1 (ownLosses: a loss count >= 0). Met when value >= mustMeet (ownLosses: value <= mustMeet).

Threat (one submarine each):

```
{ id?: string, classes: ['submarineDiesel'|'submarineNuclear', ...],
  start:  { kind: 'area' }                                   // anywhere in the problem region (box of all objective geometry + 10 nm; else the scenario area)
        | { kind: 'box', box: {x0,y0,x1,y1} }
        | { kind: 'sector', unitId, fromDeg, toDeg, rangeNm: [lo, hi] }   // relative to that unit's course (0 = ahead, + starboard)
        | { kind: 'track', unitId, lateralNm }               // lying near that unit's track (the screen's geometry; default 12)
        | { kind: 'line', obj, startNm }                     // obj = index of a holdLine objective: startNm (default 10) before it, threat side
        | { kind: 'datum', obj },                            // obj = index of a datum objective: in the error circle, moved for the time late
  behaviour: { kind: 'attack', unitId? }                     // red approach doctrine against the protected unit (default the first)
           | { kind: 'transit', obj?, goal?: {x,y} }         // through holdLine obj (default the first holdLine), or to goal
           | { kind: 'cross', obj? }                         // enter searchArea obj at an edge, leave through the far side (start ignored)
           | { kind: 'loiter', box? }                        // round 4 random points of box (default the start box / first searchArea box)
           | { kind: 'either', obj? }                        // 50/50 loiter in / cross searchArea obj (the area mission's 'either')
           | { kind: 'evade', obj?, attackShare? },          // away from datum obj beyond its escape ring; attackShare 0-1 = share of trials
                                                             //   in which it attacks the protected unit instead (the prosecution's intent)
  speedKn: [lo, hi], depthM: [lo, hi],
  evasion?: 'quiet'|'deep'|'fast'|'mixed' }                 // datum starts only: speed/depth from the prosecution's evasion profiles
```

Validation (`pscValidateProblem(p, state)` -> `{ problem, warnings, errors }`): numbers clamped with a warning; unknown kinds dropped with a
warning; ERRORS (the run refuses with `errors.join('; ')`) for: no objective; no threat; a protect objective without a blue surface unit in the
scenario; a holdLine shorter than 1 nm; a box smaller than 1 x 1 nm; an objective that no threat can affect (a holdLine no threat transits, a
searchArea no threat enters, a datum no threat starts from); `obj` indices pointing at the wrong kind; no blue warship in the force.
Each message names the objective / threat by number and label ("Objective 2 (Hold line A-B): no threat crosses it; set a threat to transit it").

## 2. Plan

```
{ mission: 'custom', hvuId | null, courseDeg | null, attack: 'certain'|'probable',
  units: [ { id, name,
             task: { kind: 'screen', relBrgDeg, rangeNm }                                  // station on the convoy guide
                 | { kind: 'patrol', obj, pattern: 'station'|'racetrack'|'sprint-drift', f0, f1, offNm, speedKn? }   // on holdLine obj (fractions A->B)
                 | { kind: 'search', obj, pattern: 'sector'|'creeping'|'random', u0, v0, u1, v1, speedKn?, seed? }  // in searchArea obj (box fractions)
                 | { kind: 'prosecute', obj | null, role: 'lead'|'support', pattern: { kind: 'expanding-square'|'sector'|'ring', sizeNm, rotDeg, speedKn } | null }
                       // obj = datum index; pattern null = doctrine prosecution of the datum / first contact
                 | { kind: 'hold' },                                                       // own Scenario course, speed, waypoints
             sensors: [ { kind, mode: 'passive'|'active', depthM, freqHz } ],
             helo: null                                                                     // ships
                 | { pattern: 'dip-ahead'|'dip-flank'|'buoy-barrier', intervalMin }         // relative to the convoy guide
                 | { pattern: 'dip-line', obj, f0, f1, intervalMin }
                 | { pattern: 'dip-area', obj, u0, v0, u1, v1, intervalMin }
                 | { pattern: 'dip-datum'|'dip-ring', obj, radiusNm, intervalMin }
                 | { pattern: 'reserve', intervalMin } } ],
  buoys: [ { kind: 'line', obj, n, f0, f1, offNm, type: 'buoyP'|'buoyA' }
         | { kind: 'field', obj, n, u0, v0, u1, v1, type }
         | { kind: 'ring', obj, n, radiusNm, type } ] }
```

## 3. Result (and the assessment of the current plan)

All existing Result fields stay (current, recommended {plan, assessment}, alternatives, headline, reasons, residual, constraintCosts,
sensitivity, confidence, trials, runtimeMs, disclaimer, problem, warnings, currentPlan, keptCurrent, stopped) plus:

```
mission: 'custom',
engine: 'template:screen'|'template:barrier'|'template:area'|'template:prosecute'|'composite',
headlineObjective: 0,                                   // index into objectives (always the first)
objectives: [ { kind, label, value, lo, hi, light, mustMeet, met, better: 'higher'|'lower', unit: 'p'|'losses', n,
                current: {value, lo, hi, light, met}, recommended: {value, lo, hi, light, met} } ],
mustMeetNote: string | null,                            // e.g. 'No tested plan meets "HVU survives >= 90 %": best plan shown.'
classic: 'screen'|'barrier'|'area'|'prosecute' | absent // engine 'template:*': the top-level fields ARE that mission's Result (current/recommended in
                                                        // its shapes), classicProblem = the classic problem run; problem = the custom problem
blindspotObjective: index | null                         // composite: the objective residual[] comes from
```

Assessment (current, recommended.assessment, alternatives[].assessment) in the composite engine:
`{ mission: 'custom', objectives: [{kind,label,value,lo,hi,light,mustMeet,met}], measure: {key, label, p, lo, hi, n} (= objective 1; for ownLosses p
= expected losses), escorts: {pAllSurvive, expectedLost, lo, hi}, light (objective 1), perObjective: [ objective-specific detail: protect ->
{ sectors, depthBands, attacks } (screen shapes); holdLine -> { segments, depthBands, crossings } (barrier shapes); searchArea -> { nx, ny, cells }
(area shapes); datum/kill -> { sectors (8 escape wedges) } ], blindspots }`.

Light per objective: probability objectives green >= 0.9, red < 0.7 (PSC_LIGHT); ownLosses green <= 0.1, red > 0.3 expected losses
[placeholder policy]; when mustMeet is set: green when met with the lower CI bound, amber when met on the point value only, red when not met.

reasons[] (ablation per changed element): `{ text, kind, unitIds, element, deltas: [number per objective, + = better], delta (= deltas[0]),
deltaHvu (= first protect objective's delta, else delta) }`; text names objective 1's change first, then any other objective that moved >= 3 points.

residual[] / blindspots: from the FIRST objective that is not green (objective 1 if all green and it has spots), with `objective: index`,
`kind: 'closable'|'needs-assets'|'environment'`, `text` (one sentence), `detail`, `fix` (one commander line or null), `evidence`, and the
geometry of that objective's kind: protect `sector, depthBand`; holdLine `segment {f0,f1,fromNm,toNm}, depthBand`; searchArea `box, cells,
depthBand`; datum/kill `sector (true bearing from the datum), depthBand`.

## 4. Scoring and search (engine notes, for the brief)

- Lexicographic with noise tolerance: plans are compared on PAIRED trials (common random numbers). Objective 1 decides when its paired mean
  difference lies outside the 95 % CI (1.96 x SE of the per-trial differences); otherwise objective 2, and so on; if no objective separates,
  the first non-zero mean difference decides. Objectives not listed are appended as silent tie-breaks: ownLosses, then kill.
- mustMeet objectives are constraints: plans compare first on their met flags (in priority order), then as above. A plan that meets none
  still reports, with mustMeetNote.
- A lower objective only counts for a plan that is NOT WORSE in point estimate on every higher objective (pcuCompareInfo); so a within-noise
  loss on objective 1 can never be bought with objective 2 (v61 fix after the UI agent's "HVU 33 % -> 17 %" case).
- Status-quo guard: the recommended plan replaces the current one (or its nearest feasible version) only when it wins on the confirmation
  trials by a mustMeet flag or a significant difference, and never with a lower objective-1 point estimate unless a mustMeet flag decided.
  Too few trials to separate them: the current one is kept, the headline says why, and the confidence line says "Too few confirmation
  trials ... run Balanced or Thorough".
- Search: templates per objective present (protect -> screen rings/arcs, holdLine -> line stations/racetracks/buoy line, searchArea ->
  strips/creeping/dip grid/buoy field, datum -> patterns about the datum/dip ring/buoy ring), units split between objective task families
  (each unit tried on each family, bounded by the effort budget), then one-element moves of the incumbent from the four missions' move sets.

## 5. Templates and equivalence

`pscTemplate(kind, state, base?)` returns a custom problem equivalent to today's mission (objectives, threats and constraints mapped from the
classic problem) and stores `template: { kind, base (the validated classic problem), sig }`. While the generic part of the problem still
has the signature `sig` (objectives, threats, window, forces, constraints, uncertainty; effort, seed, labels and mustMeet are NOT in it), the
run uses the classic engine of that kind (engine 'template:<kind>'): results are IDENTICAL to the old mission for the same seed. Any edit
(add an objective or threat, move a line...) changes the signature and the composite engine runs. Classic problem fields:
screen -> protect [hvu] + ownLosses, threat track-start + attack; barrier -> holdLine + kill + ownLosses, threat line-start + transit;
area -> searchArea + ownLosses, threat box/area start + loiter or transit; prosecute -> kill + datum + ownLosses (weight 2 for the HVU),
threat datum-start + evade (or attack when intent allows).

## 6. UI needs (the other agent)

Inputs:
- Mission step: "Custom" plus the four as templates ("Start from: Screen / Barrier / Area / Prosecution / Blank"); after a template the
  objective and threat lists are editable (editing silently switches to the composite engine: show "Custom (edited from <kind>)").
- Objectives list (drag or up/down to reorder; priority 1 at top; add / remove; 1-6): per kind
  protect: units (multi-select blue ships), all/each, weight; holdLine: pick A and B on the map, threat side; searchArea: pick two corners,
  time on task (h); datum: pick on map, time late (min), error (nm), last course (blank = unknown), regain window (min), escape ring (nm);
  kill: nothing; ownLosses: nothing. Every row: optional "must meet" (% or, for losses, max expected losses).
- Threats list (1-3): classes; start (anywhere / box (pick) / sector of a unit (unit, from-to deg, range nm) / near a unit's track /
  before a line (line objective) / at a datum (datum objective)); behaviour (attack unit / transit line or point (pick) / loiter box / evade
  datum); speed kn lo-hi; depth m lo-hi.
- Window (h), forces, constraints, uncertainty, effort as today.
- Task overrides per unit are optional (planner chooses when absent).

Map drawing per objective: protect -> ring on the protected unit(s) + risk rose (perObjective sectors); holdLine -> line A-B coloured per
segment, hatched gaps; searchArea -> box with cell shading; datum -> cross + error circle + escape ring + escape rose. Per plan task: screen
stations + move arrows, patrol loops (racetrack / sprint-drift), search tracks, prosecution patterns, dip points, buoy line/field/ring.
Threat starts: shaded start region / sector wedge and a behaviour arrow.

Command card: BIG figure = objective 1 (label, value, 95 % range, light, "must meet" tick/cross); then ONE compact row per further objective
(light dot, label, recommended value, "was" current value, must-meet tick/cross); then the headline (what to do), the top reasons (>= 3 points on
any objective, objective 1 first), the main remaining risk (residual[0], naming its objective), confidence. mustMeetNote in amber when set.
Operator detail: per-objective tabs using perObjective; reasons table with one delta column per objective.
For engine 'template:*' results the classic card/map code can be used unchanged (result.classic names the kind; current / recommended /
reasons / residual are in that mission's shapes), with the objective rows added. assessOnly (pscAssess) returns the assessment plus
`objectives` (single side), `engine`, `headlineObjective`.

## 7. Known limits (v61) and what v67 changed

- v67 FIXED: "Play it out" passes one goal per threat. ui/planner2.js `p2ThreatLink(validatedProblem, platforms)` writes
  `state.planner.threats` = [{ kind: 'attack' | 'barrier' {a, b, goalNm} | 'goal' {x, y} | 'area' {box, behaviour 'loiter'|'transit'} |
  'escape' {datum, courseDeg|null, escapeNm}, speedKn, depthM (middle of the threat's ranges), cls, start {x, y} }]; sim/engageFromScenario.js
  `efsThreatGoal` turns each into a transit goal (or none for attack). Red submarine k of the Scenario (in list order) plays threat k; a threat
  with no submarine gets one at its representative start (box centre, sector middle at mid range, ahead on a unit's track, startNm before the
  line's midpoint, the datum, else the middle of the objectives). Mapping choices: 'either' is played as loiter, 'evade' with attackShare >= 0.5
  as attack (Play it out is one run, not a mixture). Planner trials pass `opts.noThreats` (their threats come from the trial spec).
  The link is saved with the scenario (p2CleanPlannerLink keeps `threats`, known kinds only, at most 3).
- v67 FIXED: a screen task may carry `ref` (a protected ship other than the convoy guide): engagement `station.ref` keeps station on that ship
  and its own course (falls back to the guide if it is sunk); placed after all units start. The engine tries "screen shared over the protected
  ships" as a template and "screen <ship>" moves when the protect objective names more than one ship; separation is checked per reference ship,
  torpedo defence on the guide's stations. Apply puts the escort on station relative to that ship. The red attack doctrine still targets the guide.
- v67 FIXED: the search and attack unit takes the ships the plan names first (engagement `plan.sau` 'lead' / 'support': custom prosecute
  tasks, the Prosecution mission's lead/support roles, and applied plans through engageFromScenario), then the nearest capable escorts as before.
- v67: applied screen stations are kept in Play it out (engageFromScenario maps p.station to the engagement station on the HVU or on `ref`).
- v67 speed: the engagement's track-error and classification steps were made allocation-free with identical results (same outcomes, same
  recommendations): Quick on the mixed convoy problem 49 s -> 35 s in Node on this 2-core box (6 trials 7.0 s -> 5.1 s).
