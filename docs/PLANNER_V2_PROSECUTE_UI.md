# Planner v2, mission 'prosecute' (v59): UI needs

Engine: `src/sim/plannerProsecute.js` (names `ppr*` / `PPR_*`). It registers itself as `PSC_MISSIONS.prosecute` in `src/sim/plannerScreen.js`, the same way `plannerBarrier.js` does (the last line of the file). Every psc* entry point (`pscDefaultProblem(state, 'prosecute')`, `pscValidateProblem`, `pscPlanFromState`, `pscAssess`, `pscOptimise`, `pscApplyPlan`, `pscBriefText`) and the worker's `psc-*` messages serve it when `problem.mission === 'prosecute'`. The UI calls nothing new.

All numbers are generic placeholders. Display units: underwater horizontal distance kyd, surface distance nm, depth m, altitude ft, speed kn. The engine works in SI (m, s), and the problem fields named `...Nm`, `...Kn`, `...Min` and `...H` are in those units.

## Measures (and why)

- **Headline: "Submarine killed in time"**: P(the submarine is killed within the time limit). This is the purpose of a prosecution.
- **Second figure: "Regained (POSSUB HIGH) within N min"**: P(blue holds the boat at POSSUB HIGH or better within `reacqMin`, default 60 min). It is the first link of the kill chain. It still tells plans apart when kills are rare (short time limits, quiet boats), and it is the next thing a commander can act on.
- **Escort losses** stay as the tie-break and appear on the card as "Escorts all survive". The boat only counter-fires at a prosecuting escort, so losses are near zero in most runs and would not tell plans apart. With an HVU, "HVU survives" is also shown, and an HVU loss counts double in the tie-break.
- **Light**: the same thresholds, applied to the headline (green at 90 % or more, red below 70 %). Expect red often: prosecutions are hard, and the light reports that honestly.

## Problem (step 2 inputs; labels and defaults)

| Field | Label | Default | Notes |
|---|---|---|---|
| `datum.x, datum.y` (m) | Datum | the first red submarine's position (`source: 'scenario'`) | "Pick the datum on the map" button (`source: 'map'`) |
| `datum.timeLateMin` | Time late (min) | 30 | 0–720 |
| `datum.errorNm` | Error radius (nm) | 3 | 0.2–30 |
| `datum.courseDeg` | Last known course (°), blank = unknown | blank (null) | when set, escape headings are drawn within ±60° (wide) / ±25° (narrow) of it |
| `hvuId` | HVU (optional) | the blue merchant, if any | "None" allowed |
| `forceIds` | Units (tick list) | all blue warships, helicopters and MPA | not the HVU |
| `roles[unitId]` | Role per ship: Planner chooses / Search lead / Search support / Screen the HVU | planner chooses | Screen appears only when there is an HVU |
| `timeLimitH` | Time limit (h) | 3 | 0.5–12 |
| `reacqMin` | Regain within (min) | 60 | 10–600 |
| `threat.classes` | Threat class | the scenario's submarine classes | |
| `threat.evasion` | Likely evasion: Quiet / Deep / Fast / Any (mixed) | Any | profiles [placeholder]: quiet 3–5 kn at 80–150 m; deep 5–8 kn at 200–280 m; fast 10–14 kn at 60–120 m |
| `threat.intent` | Threat aims to: Escape / Attack the HVU / Either | Escape (Either if there is an HVU) | |
| `threat.escapeNm` | Escape ring (nm) | 15 | a run ends when the boat is outside it |
| `constraints.emcon` | Active sonar allowed / passive only | active allowed | not usual in a prosecution, but kept |
| `constraints.helo.available`, `.maxAirborne` | Helicopters, Max airborne | yes, 1 | |
| `constraints.buoys.available`, `.max` | Sonobuoys, Max buoys | yes, 8 | a ring needs at least 3 |
| `constraints.weapons.ships`, `.helos` | Torpedoes: ships / helicopters | both yes | if both are off, the warning says no kill is possible |
| `constraints.attack` | Weapon release: Planner chooses / at POSSUB HIGH / at PROBSUB | planner chooses | |
| `constraints.minSepNm` | Min separation of pattern starts (nm) | 1 | |
| `constraints.minStandoffNm` | HVU standoff from datum (nm) | 8 | if the HVU starts closer than this, the plan has it open the datum |
| `uncertainty.layerDepthM / frontNm / seaState` | as for the screen | 20 / 3 / 1 | |
| `uncertainty.spread` | Escape heading spread: wide / narrow | wide | narrow with no known course = away from the force, ±60° |
| `effort`, `seed` | as for the screen | balanced, 1 | Quick takes about 10–20 s on the demo (Node), Balanced about 30–60 s |

`pscValidateProblem` returns `warnings` for the form. Examples: escape ring moved outside the error circle; count forced to 1; screen role dropped because there is no HVU; no weapons.

## Plan (what the recommendation contains)

```
Plan = { mission: 'prosecute', datum, search: 'doctrine' | 'planned', attack: 'probable' | 'certain',
  units: [ { id, name, role: 'lead'|'support'|'screen', pattern: { kind: 'expanding-square'|'sector'|'ring', sizeNm, rotDeg, speedKn } | null,
             station: { relBrgDeg, rangeNm } | null (screen only, on the HVU, relative to its base course),
             sensors: [ { kind, mode, depthM, freqHz } ], helo: { pattern: 'dip-datum'|'dip-ring'|'reserve', radiusNm, intervalMin } | null } ],
  buoys: { n, radiusNm, type: 'buoyP'|'buoyA' } | null,   // ring centred on the datum, in the water at T+0
  hvu: { open: bool } | null }                             // open = the HVU's base course turns straight away from the datum
```

- `search: 'doctrine'` is the CURRENT plan and matches the built-in 'datum' engagement. The datum is in blue's picture at T+0 and the SAU forms at once and searches it. The helicopter lays a buoy pattern and dips on the datum by doctrine. Unit patterns and helicopter patterns are ignored in this mode.
- `search: 'planned'`: the datum is not in the picture. Ships fly their pattern about the datum, the helicopter flies its planned dips, and the buoy ring listens. At the first POSSUB HIGH the SAU forms and the doctrine takes over.
- Helper functions for drawing: `pprPatternPoints(datum, pattern)` gives the closed loop of map points; `pprFurthestOn(datum, kn)` gives the furthest-on radius in nm; `pprSectorOf(brg)` gives the sector index. For dips use the same geometry as the engine: dip-datum = the datum plus N/E/S/W at `radiusNm`; dip-ring = 6 points at `radiusNm`. Buoys are `n` points evenly spaced on `radiusNm`, the first one north.

## Assessment / Result additions (beyond the screen contract)

```
Assessment = { mission: 'prosecute', measure: { key: 'kill', label: 'Submarine killed in time', p, lo, hi, n },
  second: { key: 'reacquire', label: 'Regained (POSSUB HIGH) within 60 min', p, lo, hi },
  escorts: { pAllSurvive, expectedLost, lo, hi }, hvu: { pSurvive, lo, hi, n } | null, light,
  sectors: [8 x { index, fromDeg, toDeg, trials, killed, escaped, escapeShare, text }],   // true bearings from the datum, sector 0 = north
  depthBands: [ { band, trials, killed, pKill, escapeShare } ], meanReacqMin,
  blindspots: [ { kind, sector: { fromDeg, toDeg }, sectors, depthBand, share, text, detail, fix } ],
  ends: [ { brg, distNm, band, killed, reacq } ] (sample) }
Result: as the barrier: reasons[].delta (kill) and .deltaReacq; constraintCosts[].delta; sensitivity[].value (kill); mission 'prosecute'.
```

Blind-spot (escape route) classes are the same as for the screen and barrier:
- **closable**: another plan using the present force closes it.
- **needs-assets**: "one more helicopter dipping across the north-east escape route" or "one more escort with a variable depth sonar across ...", measured on the runs that got away there.
- **environment**: UNMITIGABLE with the tested options.

## Map (Prosecute)

1. **Datum**: a cross at the datum, labelled "Datum, 30 min late". Draw the error circle (`errorNm`), solid and thin. When `courseDeg` is set, add a short arrow from the datum on that course.
2. **Furthest-on circle**: dashed, at `pprFurthestOn(datum, 6)` nm, labelled "Furthest-on (6 kn)". Draw the **escape ring** (`threat.escapeNm`) faint and dotted.
3. **Escape-sector rose**: 8 wedges of 45° centred on the datum, between the furthest-on circle and the escape ring. Shade each wedge by `escapeShare` (no fill at 0, red at the maximum). Hatch the wedges of residual blind spots and label them with their kind ("Needs assets", "UNMITIGABLE"). This replaces the screen's risk rose.
4. **Buoy ring**: dots on the ring, filled for active buoys and hollow for passive.
5. **Search patterns** (planned search only): each ship's `pprPatternPoints` as a thin polyline in that unit's colour, with a small arrowhead on the first leg. A **move arrow** runs from the ship's Scenario position to the first pattern point. Screen ships get a move arrow to their station on the HVU.
6. **Helicopter**: diamonds at the dip points, joined faintly in order.
7. **HVU opens the datum**: a heading arrow from the HVU on the opening course.
8. In doctrine mode, draw only the datum, the circles, the rose and the buoys, and add the caption "Doctrine search: the SAU and helicopter search the datum".

## Command card

- Headline name: **Submarine killed in time** (big %, likely range, light). The current figure goes beside it.
- Second figure: **Regained within 60 min** (use `second.label`). Below it, "Escorts all survive" and, with an HVU, "HVU survives".
- Wording examples (the illustrative numbers come from a demo run):
  - "Recommended: 8 buoys on a 6 nm ring. Kill in time 40 % -> 50 %, regained in time 70 % -> 90 %."
  - "Recommended: search patterns about the datum; Escort 2 9.4 nm ring; fire at POSSUB HIGH. Kill in time 25 % -> 45 %, regained in time 50 % -> 80 %."
  - "Keep the current prosecution: no tested change did better on fresh trials (kill in time 50 %)."
  - Reason: "Weapons released at POSSUB HIGH: earlier shots on a weaker solution (was PROBSUB); kill +13 points."
  - Reason: "Escort 1 leads the search: circles the datum at 9.4 nm (furthest-on ring) at 10 kn, first leg 045 (was: leads the search by doctrine (search and attack unit on the datum)); kill +10 points, regained in time +20 points."
  - Main remaining risk: "Escapes to the north-west to north (293-023), below layer: 15 % of runs get away; needs one more escort with a variable depth sonar across the north escape route."
  - Fix line (short): use the blind spot's `fix`, which is null for environment. For an environment route say: "Accept the risk, add other assets (for example MPA) or start sooner."
- Operator detail tabs: Datum & sectors (the `sectors[].text` lines, depth bands, mean time to regain), Units (role and pattern words), Escape routes (the `detail` text), Constraints' cost, Sensitivity (time late +30 min, submarine +2 kn, error +2 nm, layer, sea state), Assumptions.
- Export brief: `pscBriefText(result)` gives "# Prosecution plan brief" (Markdown). Suggested filename `prosecution-brief-<date>.md`.

## Guide section (guidecontent.js, Planner chapter; same style as 'barrier')

```js
    { id: 'prosecute', title: 'Plan a prosecution', kw: 'prosecution prosecute datum lost contact time late error radius furthest-on expanding square sector search ring buoy ring POSSUB HIGH PROBSUB kill regain escape', html: `
<p>A prosecution starts from a <b>datum</b>: where a submarine was detected or reported, how long ago (time late) and how far out the report may be (error radius). The Planner tells you how often your force <b>kills the submarine within the time limit</b> (the big figure and the light), how often it <b>regains contact (POSSUB HIGH) within the hour</b>, and which way the submarine still gets away.</p>
<ol><li><b>Mission</b>: pick <b>Prosecution: localise and kill a datum</b>. The planner set-up <b>Prosecute a datum</b> opens here.</li>
<li><b>Datum</b>: by default it is where the red submarine sits in the Scenario. Press <b>Pick the datum on the map</b> to move it, then set the time late, the error radius and, if known, the last course.</li>
<li><b>Who and how</b>: tick the ships and aircraft. For each ship, fix its role (search lead, search support, screen the HVU) or leave <b>planner chooses</b>. Set the time limit, the threat (class, likely evasion: quiet, deep or fast; escape or attack the HVU) and the constraints (sonobuoys, helicopters airborne, torpedoes, weapon release at POSSUB HIGH or PROBSUB, HVU standoff).</li>
<li><b>Assess</b> shows how today's doctrine does: the search and attack unit and the helicopter search the datum. <b>Optimise</b> also tries planned search patterns (expanding square, sector search, a ring on the furthest-on circle), sonar depths and modes, helicopter dips, a sonobuoy ring and the release rule. It then confirms the best on fresh runs.</li>
<li><b>The Command card</b>: <b>Submarine killed in time</b> with its likely range and light, the current setup beside it, <b>Regained within 60 min</b>, one sentence, up to three reasons, and the <b>main remaining risk</b>: the escape direction and depth band that stay, and whether a different plan, an extra asset or nothing (environment) closes it.</li>
<li><b>The map</b>: the cross is the datum, with its error circle; the dashed circle is how far the submarine could be by now; the shaded wedges show which way the runs got away (hatched where the risk stays); arrows move each ship to its search pattern; diamonds are helicopter dips, dots are sonobuoys.</li>
<li><b>Decide</b>: <b>Apply to scenario</b> puts the ships on their patterns, sets their sonars, plans the helicopter and lays the buoy ring (<b>Undo apply</b> puts everything back). <b>Play it out in Engagement</b> runs it as a living engagement. <b>Export brief</b> saves a prosecution brief.</li></ol>
<p>All numbers are generic placeholders: the result shows the method, not real-world tactical advice.</p>` },
```

Also update the Planner overview: there are now three missions (screen, barrier, prosecution) in the new planner, and Area search stays classic unless plannerArea has landed.

## Suggested demo (demos.js entry, version 11 with role fields)

```js
  { key: 'datum2', label: 'Prosecute a datum (new Planner)',
    blurb: 'A diesel submarine was reported 30 minutes ago, 3 nm error. Two escorts and a helicopter 12 nm south-west must regain and kill it within 3 hours. Opens the new Planner on the Prosecution mission.',
    build() {
      const platforms = [
        demoShip('own', 'Escort 1', 'blue', 'surface', 'frigate', -8, -9, 0, 45, 16, 'vds'),
        demoShip('ff2', 'Escort 2', 'blue', 'surface', 'frigate', -10, -6, 0, 45, 16, 'hullLF'),
        demoShip('h1', 'Helo 1', 'blue', 'helicopter', 'helicopter', -8, -9, -150, 0, 0, 'dipping'),
        demoShip('tgt1', 'Red submarine', 'red', 'submarine', 'submarineDiesel', 0, 0, 120, 90, 4, null),
      ];
      const state = { ocean: demoOcean('tropical'), area: { terrain: { type: 'flat', depth: 4000 }, features: [] }, platforms, sensorId: 'own', targetId: 'tgt1', view: { planLayer: 'pd1', planOcean: 'none' }, planner: { problem: plnDefaultProblem('prosecute'), effort: 'balanced', dynamics: true, physics: false, datumId: 'tgt1', mine: true } };
      const problem = { ...pprDefaultProblem(state), effort: 'quick' };
      problem.datum = { ...problem.datum, timeLateMin: 30, errorNm: 3, courseDeg: null, source: 'user' };
      state.planner2 = { v: 1, step: 2, problem, sig: '', assess: null, result: null, choice: 'rec' };
      return { format: 'sonar-tda-scenario', version: 11, name: 'Demo: prosecute a datum', app: 'Sonar TDA', state };
    } },
```

The resulting document (sonar objects abridged, positions in m):

```json
{ "format": "sonar-tda-scenario", "version": 11, "name": "Demo: prosecute a datum", "app": "Sonar TDA",
  "state": { "sensorId": "own", "targetId": "tgt1", "ocean": { "preset": "tropical", "mode": "parametric" },
    "area": { "terrain": { "type": "flat", "depth": 4000 }, "features": [] },
    "platforms": [
      { "id": "own", "name": "Escort 1", "side": "blue", "kind": "surface", "cls": "frigate", "x": -14816, "y": -16668, "z": 0, "course": 45, "speed": 8.23, "sonar": { "preset": "vds" } },
      { "id": "ff2", "name": "Escort 2", "side": "blue", "kind": "surface", "cls": "frigate", "x": -18520, "y": -11112, "z": 0, "course": 45, "speed": 8.23, "sonar": { "preset": "hullLF" } },
      { "id": "h1", "name": "Helo 1", "side": "blue", "kind": "helicopter", "cls": "helicopter", "x": -14816, "y": -16668, "z": -150, "course": 0, "speed": 0, "sonar": { "preset": "dipping" } },
      { "id": "tgt1", "name": "Red submarine", "side": "red", "kind": "submarine", "cls": "submarineDiesel", "x": 0, "y": 0, "z": 120, "course": 90, "speed": 2.06 } ],
    "planner2": { "v": 1, "step": 2, "choice": "rec", "sig": "", "assess": null, "result": null,
      "problem": { "mission": "prosecute", "hvuId": null, "forceIds": ["own", "ff2", "h1"], "roles": {},
        "datum": { "x": 0, "y": 0, "timeLateMin": 30, "errorNm": 3, "courseDeg": null, "source": "user" },
        "timeLimitH": 3, "reacqMin": 60,
        "constraints": { "emcon": "active-allowed", "minSepNm": 1, "minStandoffNm": 8, "helo": { "available": true, "maxAirborne": 1 }, "buoys": { "available": true, "max": 8 }, "weapons": { "ships": true, "helos": true }, "attack": "planner" },
        "threat": { "classes": ["submarineDiesel"], "count": 1, "evasion": "mixed", "intent": "escape", "escapeNm": 15 },
        "uncertainty": { "layerDepthM": 20, "frontNm": 3, "seaState": 1, "spread": "wide" }, "effort": "quick", "seed": 1 } } } }
```

For an HVU variant, add `demoShip('hvu', 'HVU', 'blue', 'surface', 'merchant', -14, -16, 0, 45, 12, null)`. The default problem then picks it as the HVU, with intent 'mixed'.

`ui/planner2.js` `p2CleanSection` must accept a problem with `mission: 'prosecute'`: a datum instead of an HVU or line, and `hvuId` may be null. The compact result must keep `mission`.

## Engine hooks needed

**Required for the page and the worker (build order).** build.mjs is not mine to edit.
- `const order = [...]`: add `'sim/plannerProsecute'` after `'sim/plannerBarrier'` (and after `'sim/plannerArea'` if present). It must come after `sim/plannerScreen`, because it writes into `PSC_MISSIONS` at load.
- Worker closure (line 31): add `visit('sim/plannerProsecute');` next to `visit('sim/plannerBarrier');`.
- Verified on a scratch copy with these two edits: the build succeeds, `dist/planner-worker.js` contains the module, and the worker test in `tests/plannerprosecute.test.mjs` passes (it is skipped until the bundle contains `pprRunGen`).

**None needed for planning.** The engine uses only existing overlays: `plan.patrol` (patterns), helicopter `'dip-line'` with `points` (planned dips), `buoyField` (ring), the sub `transit` goal (escape), script `initialDatum` + `formSAU` (doctrine search), `doctrine.blue.release.classification` (POSSUB HIGH/PROBSUB), `doctrine.blue.sau.size`, `station` + `convoy.baseCourse` (screen, HVU opens). No-plan engagement runs are untouched (tested: the built-in datum demo replays bit-identically).

**Optional, for "Play it out in Engagement" to match the planner exactly.** `pprApplyPlan` already records the patterns as `barrierPlan.patrol`, which engageFromScenario already flies, and planned dips as `heloPlan.points`. It also records buoy units (`prosecuteBuoy: true`, `field: true`). It returns `prosecute: { datum, search, attack }` for the UI to store in `state.planner.prosecute`. Not yet passed through:

1. `src/sim/engageFromScenario.js`, `efsScenarioFromState`. When `state.planner.prosecute` is set:
   ```diff
   +  const PR = state.planner && typeof state.planner === 'object' ? state.planner.prosecute : null;
   ...
      const scenario = { ...,
   +    ...(PR && PR.datum ? { script: PR.search === 'doctrine' ? [{ at: 0, do: 'initialDatum', x: PR.datum.x, y: PR.datum.y, ageS: Math.round((PR.datum.timeLateMin || 0) * 60), radiusNm: PR.datum.errorNm || 3, text: 'Reported submarine' }, { at: 0, do: 'formSAU' }] : [{ when: 'firstProbable', do: 'formSAU' }],
   +      doctrine: { blue: { release: { classification: PR.attack === 'probable' ? 'probable' : 'certain' }, sau: { searchTimeS: 4 * 3600 }, classify: { datumMaxAgeS: 4 * 3600 } } } } : {}),
      };
   ```
   In the submarine branch, after the barrier/area goals, add the escape goal. The Scenario's red sub is at the datum, so use its course or the last known course:
   ```diff
   +      if (!d.transit && PR && PR.datum && PR.escape !== false) { const c = Number.isFinite(PR.datum.courseDeg) ? PR.datum.courseDeg : d.course, R = ((PR.escapeNm || 15) + 10) * ENG_NM; d.transit = { x: PR.datum.x + R * Math.sin(c * Math.PI / 180), y: PR.datum.y + R * Math.cos(c * Math.PI / 180), speedKn: 5, depthM: d.depthM }; warnings.push(`${nm}: tries to escape from the Planner's datum (transit doctrine)`); }
   ```
   (`pprApplyPlan` would then also return `escapeNm` from the problem. I can add that once the hook is in.)
2. Optional, `src/sim/engageDoctrine.js`, `edFormSau`: keep ships with role screen out of the SAU. Today `sau.size` limits the SAU, but the nearest escorts are drafted, so a screen ship that happens to be nearer the contact can be drafted.
   ```diff
   -  const cand = edBlueShips(world).filter(p => p.role === 'escort' && p.sensors.some(...))
   +  const cand = edBlueShips(world).filter(p => p.role === 'escort' && !(p.plan && p.plan.screenOnly) && p.sensors.some(...))
   ```
   This also needs `screenOnly: o.screenOnly === true` passed through in `engageScenarios.js` `ecPlanOverlay`. Absent means unchanged, so the built-ins stay bit-identical. I would then set `p.plan.screenOnly = true` for screen ships in `pprTrialScenario`.

## Known limits

- The submarine is placed uniformly in the error circle and moved along its heading for the time late. There is one submarine per trial.
- Buoys are in the water at T+0.
- Without an HVU, the first escort loss ends the run (victory 'anyShipSunk'), counted as no kill.
- On the classic 'prosecute' demo (ships about 28 nm from the datum), Quick often keeps the doctrine search. At Balanced (seed 5) it recommended a buoy ring on the furthest-on circle (kill 40 % -> 50 %, regained in time 70 % -> 90 %), and every escape route came out as "needs assets".
