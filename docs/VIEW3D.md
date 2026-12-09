# 3D view (v77) — contract

Modules: `src/sim/scene3d.js` (pure geometry, prefix `s3`, Node-tested) and `src/ui/view3d.js` (panel + renderer, prefix `v3`). Full app only: both are in the Section build's EXCLUDE list.

## Frame
World units are kilometres. x east, y up, z **south** (map north = -z). A map point (x, y) in metres with depth d (m, positive down; negative = altitude, as platform `z`) maps to `s3World(x, y, d, ex) = [x/1000, -d/1000*ex, -y/1000]`. `ex` is the depth stretch (1-50); `s3AutoEx(bounds, maxDepth)` starts it so the deepest water is about a quarter of the width.

## Scene spec (what app.js hands the panel; asked for again every frame while `live`)
```
{ title, key,                       // key: terrain identity; the seabed mesh is rebuilt only when it (or ex) changes
  bounds: { x0, y0, x1, y1 },       // map metres
  depthAt(x, y) -> m, land(x, y) -> bool,
  units: [{ id, name, x, y, z, side: 'blue'|'red'|'other', kind, alive, note }],
  buoys: [{ x, y, name }], torps: [{ x, y, z, side }],
  lines: [{ pts: [[x, y, d]], rgba: [r, g, b, a] }], rings: [{ x, y, r, rgba }],
  curtain: { o: {x, y}, brg, rmax, zmax, img, key, label } | null,   // img: canvas, columns = range, rows = depth
  sheet: { d, img, key, label } | null,                             // img: canvas, north edge on top, covers bounds
  focus: { x, y, z, brg } | null, clock: string | null, live: bool }
```
Scenario spec: `v3ScenarioSpec()` in app.js (curtain from `cache.field` + `layerData()` + `layerColor`, rays from `cache.rays`, sheet from `plan.cover3d()`). Engagement spec: `v3EngageSpec()` from `eng.view3d()` (area, interpolated frame at the clock, truth flag, whole-run box, track trail helper).

## API
`window.__sonarTDA.open3d('scenario' | 'engage', { view, ex, mode: '2d' })`; `window.__sonarTDA.view3d`: `open, close, isOpen, setEx, preset(kind), refresh, mode(), camera(), setCamera(c), info()` (info: open, mode, ex, frames, markers [{text, x, y}], note, err, title, curtain, sheet).

## Renderer
WebGL 1, `alpha: false`, `preserveDrawingBuffer: true` (for Save picture). Three programs: lit (seabed), textured (curtain, sheet; alpha uniform, discards transparent texels), per-vertex colour (lines, surface). Transparent layers drawn last without depth writes. 2D fallback when no WebGL context or a shader fails: seabed as coloured wire lines, the same line set, the same overlay. Markers, labels and hover live on a 2D overlay canvas (no occlusion by the seabed).

## Not yet (board guesses)
A fan of curtains every 30° as an option; red's own picture in 3D (only with truth).
