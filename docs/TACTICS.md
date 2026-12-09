# User tactics and objective priorities (v74): engine <-> UI contract

Agreed with the user on the roadmap whiteboard (2026-12-05): user rules sit ON TOP of the default doctrine (defaults fill the gaps); the red side is
edited with the same editor; rule sets live in a reusable library and are COPIED into each scenario; the objective and response lists stand as drafted.
Engine: src/sim/engageTactics.js (prefix et). Tab: src/ui/engtactics.js (prefix etu), mounted by ui/engageui.js as Engagement > Tactics.
All tactics and numbers are generic [placeholder] values, not real doctrine.

## 1. Value
```
tactics = { sets: [ { fromT (s), blue: SideSet, red: SideSet }, ... ] }   // a plain { blue, red } is one set from T+0; at most 6 sets
SideSet = { priorities: [key, ...], rules: [Rule] (<= 24), doctrine: { 'path.in.doctrine': value } }
Rule    = { name, on, when: { ev, atMin? }, if: [Cond] (<= 3, all must hold), units: 'auto' | 'all' | unitId, n (1-4, auto only), then: { act, ...params }, holdMin (1-240) }
```
- Where it travels: `engCreateWorld(scenario, seed, { tactics })`, else `scenario.tactics`. The UI puts the active branch's value on the scenario
  object it sends to the worker, so play, base and batch runs all use it. Saved in the scenario file as the optional `engageTactics` section.
- `etValidate(raw, S)` -> `{ tactics | null, warnings }`. null (nothing given, or every set default) = exactly the run without tactics.
- The set in force at time t is the last with `fromT <= t`. A branch forked at T+x that edits its rules gets a set from T+x (`etuEdit`), so it
  replays its parent exactly before the fork.

## 2. Priorities -> doctrine dials
Objectives: blue `hvu, ships, kill, barrier, quiet`; red `hvu, survive, anyShip, quiet` (default order = that list). An objective at rank i above the
HVU objective (rank h) has strength (h - i) / h; below it, none. `ET_DIALS[side][objective]` lists `{ p, f }` (numbers scaled from the scenario's
value: v * (1 + s (f - 1)), rounded where `int`) or `{ p, to }` (set when s >= 0.5). Order: scenario doctrine -> dials (weakest objective first)
-> explicit `doctrine` edits (always win). `etDialWords` gives the changes in words for the tab.

## 3. Rules
| | blue | red |
|---|---|---|
| when | contact, possubHigh, probsub, lost, buoyContact, torpAlarm, held (every step), time (atMin) | targetHeld, counterDetected, torpAlarm, held, time |
| if | rangeHvu (kyd, < or >), sector (relative to the HVU's base course), cls (at least), sensors (platforms reporting in 10 min), sau (formed) | rangeTarget (kyd), icptRange (kyd), weapons (at least), damaged |
| then | formSau {n}, heloDip, heloBuoys {n, radiusNm}, attack, close {kn}, evade {kn}, turnAway {deg, kn}, active, passive, silent, holdStation | attackTarget {n}, counterFire, evade, goDeep {m}, slow {kn}, breakOff |

- `etTick` runs after both doctrines and before the user's orders: rules in order; each event occurrence fires a rule once (continuous `held`
  refreshes tasks; discrete actions - SAU, turn-away, red fire, evade, break off - wait max(10 min, holdMin) per contact).
- Tasks: one per unit and category (move, sonar, depth, speed); an earlier rule replaces a later rule's task, never the reverse; a unit under a
  user order (movement) or ordered sonar mode is skipped; ships evading a torpedo are left alone. Helicopter tasks set `orderCtl` (doctrine keeps
  fuel / bingo) and end when the dip, the buoy ring or the drop is done.
- Every action logs a `tactic` event "(your tactic: name)" and counts in `world.stats[side].tactics`.
- `etConflicts(side, sideSet, S)`: shadowed rules (same event, conditions, units and category below an earlier rule), contradicting sonar modes,
  unknown units, rules needing an HVU in a scenario without one, SAU / turn-away on every held step, red snap shots without a range. Shown, never refused.
- `ET_BUILTIN`: the default doctrine as 12 rules in words with editable params (stored as `doctrine` edits; unit conversions min <-> s, kyd <-> m).

## 4. Library (ui/engtactics.js)
`localStorage['sonarTDA.tacticsLib'] = [{ name, side, set: SideSet, savedT }]` (<= 40), plus the read-only `ET_STARTERS`. Export / import file
`{ format: 'sonar-tda-tactics', version: 1, entries }`. "Copy into this scenario" replaces that side of the active branch's tactics with a copy.

## 5. Measured (fast acoustics, seeds 1-12, v74)
| scenario | default (blue / red / draw) | HVU first, close screen | Aggressive SAU | Quiet barrier | red: cautious | red: aggressive |
|---|---|---|---|---|---|---|
| convoy | 9 / 2 / 1 | 10 / 2 / 0 | 9 / 2 / 1 | 10 / 2 / 0 | 7 / 3 / 2 | 10 / 1 / 1 |
| barrier | 10 / 1 / 1 | 12 / 0 / 0 | 12 / 0 / 0 | 11 / 0 / 1 | 10 / 0 / 2 | 8 / 1 / 3 |
| datum | 10 / 2 / 0 | 10 / 2 / 0 | 9 / 3 / 0 | 9 / 3 / 0 | 11 / 0 / 1 | 7 / 5 / 0 |
| twoSubs | 3 / 2 / 7 | 7 / 2 / 3 | 4 / 1 / 7 | 4 / 1 / 7 | 7 / 1 / 4 | 1 / 3 / 8 |
Twelve seeds separate only large effects (about 4 or more of 12); use Compare over 20 seeds, or the 50-seed Batch, before drawing conclusions.
