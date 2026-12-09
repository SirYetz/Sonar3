# Planner v2: what the UI (src/ui/planner2.js) needs from the engine

Written by the UI agent for the engine agent. The UI is built against docs/PLANNER_V2_CONTRACT.md and runs today on a dev-only stand-in
(tools/planner2_mock.js, injected by tools/planner2_check.mjs; never bundled).

1. Build: add 'sim/plannerScreen' to `order` in build.mjs before 'ui/plannerui' (the UI calls the psc* functions by name, guarded with
   `typeof pscAssess === 'function'`, so no import line is needed; add `import { ... } from '../sim/plannerScreen.js';` to planner2.js later if you like).
2. Worker (src/worker/plannerglue.js + workerMods2). The UI uses the worker only when the planner-worker source contains the text `pscOptimise`.
   Proposed protocol (planner2.js p2MakeWorker):
   - in  `{ type: 'psc', id, op: 'assess' | 'optimise', state, problem, opts: { effort } }`  (state = the app state without `_`-prefixed keys,
     platforms = START positions when the scenario clock has run; structured-clone safe)
   - in  `{ type: 'cancel', id }`  -> make `shouldStop()` true; reply with the partial Result (the UI says "Stopped early")
   - out `{ type: 'started', id }` at once (5 s watchdog, else the UI falls back to the page path)
   - out `{ type: 'progress', id, progress: { phase, done, total, best } }`  phase words the UI knows: search, confirm, reasons/ablation,
     blindspots/residual, sensitivity, constraints, alternatives (others shown as-is); best = number (HVU survival) or { pSurvive }
   - out `{ type: 'result', id, result }` / `{ type: 'error', id, error }`
   The page fallback calls `await pscAssess(state, problem, { onProgress, shouldStop })` and `await pscOptimise(...)`; a Promise or a plain value both work.
3. pscApplyPlan(state, plan) must return platforms at START positions; the UI snapshots state.platforms before and restores them on Undo, and
   sets state.planner.hvuId so efsScenarioFromState picks the same HVU for "Play it out in Engagement".
4. Optional, for the "Sensor coverage" map layer (disabled until present): `plan.units[].sensors[].rangeKyd` (a typical detection range).
5. Texts used verbatim on the Command card: Result.headline, reasons[].text (top 3 by deltaHvu, with deltaHvu shown as "+9 pts"),
   residual[0] (largest share) text + fix; blindspot.sector is relative to the HVU course (0 = ahead). Please keep them short (one line each ideally).
6. Assessment.light: the UI falls back to green >= 0.9, red < 0.7 if absent.

## Update after the engine landed (UI now uses the engine's protocol: psc-start / psc-cancel / psc-started / psc-progress / psc-result / psc-error)
Seen on the convoy demo at Quick effort (browser, 46-62 s):
- reasons[]: the top entries had deltaHvu 0 and -0.17 ("+0 points", "-17 points") while the headline claims 30 % -> 80 %. A commander reads
  "Why: +0 pts, -17 pts" as contradictory. Suggest: order by deltaHvu descending, keep only changes worth > 0, or merge per unit; or say plainly
  that at Quick effort the ablation cannot separate the changes.
- headline grammar: "Escort 2 to on the starboard bow at 3 nm" (pscRelWords already contains "on the"). Card wants one short sentence.
- residual[].text is long (three sentences). The card shows its own short line from sector/depthBand/share plus "Cannot be closed" / fix;
  the full text appears in Operator detail > Blind spots. A short `title` field would help.
- sensitivity "HVU 67 %" vs recommended 80 % (different seeds?) reads as inconsistent; say which base the sensitivity uses.
- alternatives: [] at Quick effort; Compare then shows Current vs Recommended only (handled).
- Quick takes about 1 minute in the browser; the contract hoped quick = a first look in seconds.
