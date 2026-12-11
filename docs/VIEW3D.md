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


## v83: cutaway block (the sound all round, in one picture)
**Why.** The user wanted the 3D view to show the sound continuously, not as a few Section curtains, "without sacrificing too much performance,
and still easy to view". A first try drew passive/active detection envelopes as see-through solids; the user found them confusing. Four ways
were then shown side by side as interactive examples from real model output off Jervis Bay (cutaway block, 3D ray paths, stacked coverage
maps, rotating sweep). The user chose the **cutaway block**, and the envelopes were removed.

**What.** The 3D header has a **Cutaway block** button (Scenario and Section 3D, both builds). It computes the Section on 8 bearings round the
sensor, then 16, then 32 (`fanMany` in app.js). Results are cached by bearing and shared with Every bearing. Up to 4 bearings run at once on
a pool of workers (cores − 1, capped at 4), which Every bearing now uses too. `v3VolumeFrom` packs the bearings into a volume,
`{ o, brgs, nr, nz, dr, dz, fields { lay }, bottom }`, where `lay` is the Section's current layer, coloured with the Section's own colours.

The block is a cylinder round the sensor out to the Section's range, from the lid down to the seabed, with a wedge cut out. Parts, in
sim/scene3d.js:
* **Lid**: `s3VolSlice` at the lid depth, with the wedge left clear. A 512² texture, blended between bearings.
* **Two cut faces**: `s3CutFace`. These are the worked-out Sections on the bearings either side of the wedge, from the lid down to the
  seabed. The wedge always snaps to worked-out bearings, so the faces are never blended.
* **Outer wall**: `s3WallImage` on `s3Wall`, the layer at the last range all round outside the wedge.

All parts are opaque, depth-tested, nearest-sampled textures. The bearings of the faces are written at their top corners.

Controls:
* **Lid at**: the lid depth; it starts at the target depth.
* **Face me** (default on): the middle of the wedge stays on the bearing from the sensor to the camera.
* **Cut at**: a fixed bearing; moving it unticks Face me.
* **Wedge**: 45, 90, 135 or 180°.

The camera frames the block once per scenario. The button then hides and shows it. The Section curtain and the Every-bearing fan are not drawn
while the block is shown, because they lie inside it.

Without WebGL, `s3CutQuads` gives about 7 k flat-coloured cells, drawn far-first.

**v84: rays on the cut faces** (the user asked for this after choosing the cutaway, as option 2 folded into option 1).
* `fanMany` now asks each worker job for display rays as well. This is a separate, cheap trace (`traceDisplayRays`) using the Section's ray
  count and angle limit, and both are now part of the fan signature. The rays are thinned to at most 300 points (`fanThinRays`) and stored
  with each bearing, so the faces' rays are ready as soon as the wedge turns.
* `s3FaceRays` puts a bearing's rays in its face's plane, moved 0.4 % of the range into the wedge so the face does not hide them. Only the
  parts at or below the lid and inside the last range are kept.
* Drawing: every other ray, coloured as on the Section, with alpha from the ray's total loss (`v3RayAlpha`: 0.9 under 5 dB, down to 0.12 at
  35 dB or more). The many-bounce rays in deep water fade, and the paths that carry the sound stand out. A key sits bottom left.
* The **Rays** tick box (default on) controls them. The simple drawing shows them on the faces turned towards the viewer.
* While the block is shown, the Section curtain's own rays are not drawn.

**Speed.** On the 2-core sandbox, at a real-seabed position off Jervis Bay: about 12 s to the first picture and about 40 s to 32 bearings.
Building the pictures takes a few ms; the lid rebuilds as its slider moves.

**Tests.** tests/scene3d.test.mjs checks the wedge test, bearing interpolation, face and wall images, the lid with its wedge, the wall mesh, and
the simple-drawing cells. tools/cutaway3d_check.mjs runs in both builds and checks:
* the progressive passes, with the block on screen;
* faces on worked-out bearings, and the lid at the target depth;
* framing, the wedge facing the viewer and turning with the view;
* the lid slider, Cut at and Wedge;
* re-colouring on a layer change, and hide/show;
* the simple drawing with WebGL off;
* the block dropped after a scenario change.

## v86: shallow bearings, full-quality cut faces
* **Bug (user field test):** "the 3D view doesn't like to work in depths less than about 100 m". Each bearing's Section is worked out to its
  own deepest water, so the depth grids differ: 0.72 m on bearings into a 109 m coast, 31.5 m out to sea. `v3VolumeFrom` used the first
  bearing's grid for all of them, which stretched shallow bearings about 40 times; they were then cut off at their seabed, leaving a sliver.
  `v3CommonGrid` now copies every bearing onto one grid, as fine as the finest bearing, at most 600 rows, down to the deepest.
* **Lid at:** a square-root slider (position 0–1000 → depth = zmax · x²), so the top 100 m is usable.
* **Full-quality cut faces** (user request):
  * `v3FaceWant` / `v3FaceRun` / `v3FaceFull` work the two face bearings out again at the Section's quality, on their own worker (`v3FaceRunner`),
    450 ms after the wedge settles.
  * Results are cached per bearing under the fan signature plus the quality.
  * Each face is drawn on its own grid (`s3CutFace` with a one-bearing volume).
  * The lid and wall stay draft. The note says which quality is shown, and `info().cut.drawn.full` / `faceRows` report it.
* tools/cutaway3d_check.mjs adds the full-quality faces and the square-root lid.
