# Sonar TDA

A two-dimensional sonar tactical decision aid: ray-traced transmission loss, 1-way (passive) and 2-way (active) detection range, probability of detection, reverberation, and depth analysis over an adjustable ocean.

## Running it (no install, no admin rights, no network)
1. Open `dist/sonar-tda-offline.html` in any current browser (Edge, Chrome, Firefox) on Windows or Linux. Double-click it or use File > Open.
2. That is all. It is one self-contained file. It makes no network requests (checked by an automated browser test), needs no server, and keeps scenario slots only in the browser's local storage.

`dist/index.html` is the same app but also asks Google Fonts for typefaces; it is only used for the published web copy.

## Units
Underwater range in kiloyards (switchable), depth in metres. Surface distance (nautical miles), altitude (feet) and speed (knots) are defined in `src/common/units.js` for when platforms arrive.

## Rebuilding and testing (needs Node 18+, no packages to install)
- `node build.mjs` rebuilds everything in `dist/`.
- `node tests/<name>.test.mjs` runs one test file; the full set is `physics`, `reverb`, `depth`, `nodes`, `job`, `scenario`, `foundations`, `rangedep`, `validity`, `reflection`, `lloyd`, `area`, `radial`, `radials`, `pool`, `planfield`, `validation`, and the rest of `tests/*.test.mjs` (33 files; `review` holds the regressions from the 2026-11-19 code review). `validation` takes about 70 seconds.

## Files
- `ROADMAP.md` the master plan and build order. `LOG.md` the session-by-session history, known limitations and results.
- `src/physics/` acoustics and detection (no DOM). `src/common/` units, geodesy, seeded RNG. `src/ui/` interface. `src/worker/` background-thread glue.

Results are model estimates for exploration and study, not operational predictions.

Browser checks (need Playwright and Chromium, dev only): every `tools/*_check.mjs`, e.g. `node tools/plan_browser_check.mjs`; `tools/review_check.mjs` covers the 2026-11-19 review fixes. The build refuses to write a bundle that does not parse.
