// Map-placed ocean fronts and eddies (mesoscale features) for the 2.5-D workspace. Pure and DOM-free.
// A feature changes the WATER, not the terrain: at a map point the water is the main ocean blended with up to MAX_FEATURES feature oceans,
// with one weight per feature (0 = main water, 1 = the feature's water). The blend is a PARAMETER blend (physics/environment.js blendOceanParams):
// mixed-layer depth, thermocline thickness, temperatures, gradients and salinities are weighted means, so the thermocline moves smoothly and stays
// single. If the main ocean (or an explicit feature ocean) is in control-point mode the T/S profiles are blended instead (documented fallback).
//
// Feature schema (area.features, at most MAX_FEATURES):
//   { id (string <= 24), type: 'front' | 'eddy', name (string <= 40), x, y (m, map plane about the area centre: x east, y north),
//     preset: key of FEATURE_PRESETS  OR  ocean: a full ocean description (replacement water, used as is),
//     strength: multiplier on the preset offsets (default 1, 0..2), offset: optional per-parameter overrides of the preset offsets,
//     front: bearing (deg true, the direction the front LINE runs; the feature water lies on the RIGHT-hand side looking along the bearing),
//            width (m, full width of the transition: weight 0 at -width/2, 0.5 on the line, 1 at +width/2 across it; cosine step, the same shape as
//            the original section-only front). The line is infinite (crosses the whole area).
//     eddy:  radius (m) = e-FOLDING radius R of a Gaussian weight w = exp(-(d/R)^2): w = 0.5 at 0.83 R, the geostrophic current of the
//            implied thermocline displacement peaks at R / sqrt(2) = 0.71 R, w < 1e-3 beyond 2.63 R.  kind: 'warm' | 'cold' (picks the default preset). }
// Distances are map-plane distances (the area plane is azimuthal-equidistant about the area centre; error < 0.3 % inside a 600 nm area).
import { destination } from '../common/geo.js';
import { latLonOf, localOf, terrainDepth } from './area.js';
import { DEFAULT_OCEAN, blendOceanParams, blendedColumn, clipWeights, isParametricOcean } from '../physics/environment.js';
import { soundSpeed } from '../physics/seawater.js';
import { activeOceanGrid, ogKey, ogOceanAt, ogRadialRangeDep } from './oceangrid.js';

export const MAX_FEATURES = 4;
export const FEATURE_STEP_M = 250;          // default range step of a radial's weight samples (the 2-D engine grid is >= 500 m)
export const FEATURE_W_MIN = 1e-3;          // weights below this are treated as zero (radial sampling, uniformity test)
const EDDY_REACH = Math.sqrt(Math.log(1 / FEATURE_W_MIN));          // eddy weight < 1e-3 beyond EDDY_REACH * radius (2.63)
const FRONT_U0 = Math.acos(1 - 2 * FEATURE_W_MIN) / Math.PI;      // front weight reaches 1e-3 at u = FRONT_U0 of the transition (0.020)

// Feature presets. Every preset is an OFFSET added to the main ocean's parameters (then clamped to physical bounds), so the same ring or front
// adapts to whichever main ocean is chosen (summer, winter, tropical...). Magnitudes are typical open-literature values for the named class of
// feature, not a description of any particular ring or front: all are [placeholder] to be replaced by real data (.nc fields) later.
export const FEATURE_PRESETS = {
  warmRing: { label: 'Warm-core ring', type: 'eddy', kind: 'warm', radius: 60000,
    offset: { surfaceTemp: 4, mixedLayerDepth: 100, thermoclineThickness: 300, surfaceSalinity: 0.4 },
    why: 'Western-boundary warm-core rings are 100-200 km across with a subtropical core 3-5 C warmer at the surface and isotherms depressed 300-500 m (Olson 1991 review) [placeholder]' },
  coldRing: { label: 'Cold-core ring', type: 'eddy', kind: 'cold', radius: 75000,
    offset: { surfaceTemp: -3, mixedLayerDepth: -15, thermoclineThickness: -200, surfaceSalinity: -0.5 },
    why: 'Cold-core rings are 150-300 km across, carry fresher slope/subpolar water, surface 2-5 C colder, isotherms domed several hundred metres upward (Olson 1991 review) [placeholder]' },
  shelfSlope: { label: 'Shelf-slope front (shelf water beyond)', type: 'front', width: 15000,
    offset: { surfaceTemp: -2, surfaceSalinity: -1.5, deepSalinity: -0.6, mixedLayerDepth: -10, thermoclineThickness: -100 },
    why: 'Shelf-break fronts separate shelf water 1-2 psu fresher and (in winter) 2-4 C colder over 10-20 km (e.g. Middle Atlantic Bight climatology) [placeholder; temperature sign is seasonal]' },
  wbcFront: { label: 'Western-boundary-current front (warm side beyond)', type: 'front', width: 40000,
    offset: { surfaceTemp: 6, mixedLayerDepth: 40, thermoclineThickness: 450, surfaceSalinity: 1.0, deepSalinity: 0.2 },
    why: 'Gulf-Stream-like north wall: 4-8 C surface change over 20-50 km, main-thermocline isotherms ~500 m deeper on the warm side, ~1 psu saltier [placeholder]' },
  polarFront: { label: 'Polar front (polar water beyond)', type: 'front', width: 50000,
    offset: { surfaceTemp: -3, deepTemp: -1.5, surfaceSalinity: -0.3, deepSalinity: -0.1, thermoclineThickness: -100 },
    why: 'Polar fronts (e.g. Antarctic Polar Front, Iceland-Faroe front) show 2-4 C and 0.2-0.5 psu across 30-50 km at the surface, colder water below too [placeholder]' },
};
const CLAMP = { surfaceTemp: [-1.8, 35], deepTemp: [-1.8, 30], mixedLayerDepth: [0, 6000], thermoclineThickness: [20, 3000], surfaceSalinity: [0, 42], deepSalinity: [0, 42], mlGradient: [-10, 10], deepGradient: [-10, 10], pH: [7, 8.5] };
const defaultPresetOf = f => (f.type === 'eddy' ? (f.kind === 'cold' ? 'coldRing' : 'warmRing') : 'wbcFront');

// The water of feature f: f.ocean as given (replacement), or the main ocean plus the (scaled) preset offsets, clamped. Always returns a fresh object.
export function featureOcean(f, main = DEFAULT_OCEAN) {
  if (f.ocean && typeof f.ocean === 'object') return JSON.parse(JSON.stringify({ ...DEFAULT_OCEAN, ...f.ocean }));
  const pr = FEATURE_PRESETS[f.preset] || FEATURE_PRESETS[defaultPresetOf(f)], k = Number.isFinite(f.strength) ? f.strength : 1;
  const off = { ...pr.offset, ...(f.offset && typeof f.offset === 'object' ? f.offset : {}) };
  // A control-point main ocean still carries its parametric fields; the feature water is built from those (parametric), see header.
  const o = JSON.parse(JSON.stringify({ ...DEFAULT_OCEAN, ...main, mode: 'parametric', nodes: [] }));
  for (const key of Object.keys(off)) if (Number.isFinite(off[key]) && key in CLAMP) {
    const [lo, hi] = CLAMP[key]; o[key] = Math.min(hi, Math.max(lo, (o[key] ?? DEFAULT_OCEAN[key]) + k * off[key]));
  }
  if (o.deepTemp > o.surfaceTemp + o.mlGradient * o.mixedLayerDepth / 100) o.deepTemp = o.surfaceTemp + o.mlGradient * o.mixedLayerDepth / 100;   // no inverted thermocline from an offset
  return o;
}

const finite = (...v) => v.every(Number.isFinite);
const validFeature = f => f && typeof f === 'object' && (f.type === 'front' || f.type === 'eddy') && finite(f.x, f.y) &&
  (f.type === 'front' ? finite(f.bearing, f.width) && f.width > 0 : finite(f.radius) && f.radius > 0);
// The features that take part in the physics: valid ones only, at most MAX_FEATURES, in list order.
export const activeFeatures = area => (area && Array.isArray(area.features) ? area.features.filter(validFeature).slice(0, MAX_FEATURES) : []);

// Weight of one feature at map point (x, y).
function weightOf(f, x, y) {
  if (f.type === 'eddy') { const d2 = (x - f.x) ** 2 + (y - f.y) ** 2; return Math.exp(-d2 / (f.radius * f.radius)); }
  const b = f.bearing * Math.PI / 180, s = (x - f.x) * Math.cos(b) - (y - f.y) * Math.sin(b);     // signed distance, + on the right of the bearing
  const u = Math.min(1, Math.max(0, (s + f.width / 2) / f.width));
  return 0.5 * (1 - Math.cos(Math.PI * u));
}
/** Raw (unclipped) weight of every active feature at map point (x, y), in activeFeatures order. */
export function featureWeights(area, x, y) { return activeFeatures(area).map(f => weightOf(f, x, y)); }

/** The water at map point (x, y): { weights (clipped), fars (feature oceans), ocean (blended parameters, or null when the profile-blend fallback applies) }. */
export function featureOceanAt(area, main, x, y) {
  /* a gridded ocean (sim/oceangrid.js) replaces the features: the water here is the grid's profile */
  const og = activeOceanGrid(area); if (og) return { weights: [], fars: [], ocean: ogOceanAt(og, x, y, main) || main };
  const F = activeFeatures(area), fars = F.map(f => featureOcean(f, main)), weights = clipWeights(F.map(f => weightOf(f, x, y)));
  const param = isParametricOcean(main) && fars.every(isParametricOcean);
  return { weights, fars, ocean: param ? blendOceanParams(main, fars, weights) : null };
}
/** T, S (and Mackenzie c) columns at map point (x, y): n samples spaced dz from the surface. Works for parametric and control-point main oceans. */
export function featureProfileAt(area, main, x, y, n = 1001, dz = 1) {
  const og = activeOceanGrid(area);
  if (og) { const oc = ogOceanAt(og, x, y, main) || main, col = blendedColumn(oc, [], [], n, dz), cg = new Float64Array(n); for (let i = 0; i < n; i++) cg[i] = soundSpeed(col.T[i], col.S[i], i * dz); return { dz, n, T: col.T, S: col.S, c: cg, weights: [] }; }
  const F = activeFeatures(area), fars = F.map(f => featureOcean(f, main)), ws = F.map(f => weightOf(f, x, y));
  const col = blendedColumn(main, fars, ws, n, dz), c = new Float64Array(n);
  for (let i = 0; i < n; i++) c[i] = soundSpeed(col.T[i], col.S[i], i * dz);
  return { dz, n, T: col.T, S: col.S, c, weights: clipWeights(ws) };
}

/**
 * Range-dependent water along a great-circle radial from map point (x0, y0) on bearingDeg (same geodesy as radial.js terrainProfile), for the 2-D engine:
 * { enabled: true, mode: 'sampled', step, w: [[w_1..w_K] at r = 0, step, ...], fars: [ocean_1..ocean_K], ids } or null when no feature reaches the radial.
 * main = the main ocean (feature waters are offsets from it). Weights are rounded to 1e-3 (stable cache keys; < 0.1 % of the feature contrast),
 * features that never reach 1e-3 on this radial are dropped, and trailing rows equal to the last one are trimmed (the engine holds the last row).
 */
export function radialRangeDep(area, x0, y0, bearingDeg, rmax, step = FEATURE_STEP_M, main = DEFAULT_OCEAN) {
  const og = activeOceanGrid(area); if (og) return ogRadialRangeDep(area, og, x0, y0, bearingDeg, rmax, main);
  const F = activeFeatures(area); if (!F.length) return null;
  const o = latLonOf(area, { x: x0, y: y0 }), n = Math.ceil(rmax / step) + 2, rows = new Array(n), used = new Array(F.length).fill(false);
  for (let k = 0; k < n; k++) {
    const l = k === 0 ? { x: x0, y: y0 } : (q => localOf(area, q.lat, q.lon))(destination(o.lat, o.lon, bearingDeg, k * step));
    rows[k] = F.map((f, j) => { const w = Math.round(weightOf(f, l.x, l.y) * 1000) / 1000; if (w > 0) used[j] = true; return w; });
  }
  const keep = F.map((_, j) => j).filter(j => used[j]); if (!keep.length) return null;
  const w = rows.map(r => keep.map(j => r[j])), same = (a, b) => a.every((v, j) => v === b[j]);
  let end = w.length; while (end > 2 && same(w[end - 2], w[end - 1])) end--;
  return { enabled: true, mode: 'sampled', step, w: w.slice(0, end), fars: keep.map(j => featureOcean(F[j], main)), ids: keep.map(j => F[j].id) };
}

/**
 * True when the features look the same on every bearing from (x0, y0) out to rmax (m): no feature reaches weight 1e-3 inside that disc, or the only
 * ones that do are eddies centred on the point (within 1 m). rmax omitted = infinite (conservative). A 1 % + 100 m margin covers plane-vs-great-circle distance.
 */
export function featuresUniformAbout(area, x0, y0, rmax = Infinity) {
  if (activeOceanGrid(area)) return false;
  const R = rmax * 1.01 + 100;
  for (const f of activeFeatures(area)) {
    if (f.type === 'eddy') { const d = Math.hypot(x0 - f.x, y0 - f.y); if (d < 1) continue; if (d - EDDY_REACH * f.radius < R) return false; continue; }
    const b = f.bearing * Math.PI / 180, s = (x0 - f.x) * Math.cos(b) - (y0 - f.y) * Math.sin(b), sOn = -f.width / 2 + FRONT_U0 * f.width;
    if (s + R >= sOn) return false;
  }
  return true;
}
// Display-only feature fields: they never change the ocean, so they are left out of cache keys (renaming a front must not recompute anything).
const FEATURE_DISPLAY_KEYS = new Set(['name', 'label', 'color', 'colour', 'note', 'notes']);
/** Short stable text describing the features' physics (for cache keys; display-only fields such as the name excluded); '' when there are none. */
/* With a gridded ocean the key is its content hash (features are then ignored); without one the key is exactly as before. */
export const featuresKey = area => { const og = ogKey(area); if (og) return og; const F = activeFeatures(area); return F.length ? JSON.stringify(F.map(f => Object.fromEntries(Object.entries(f).filter(([k]) => !FEATURE_DISPLAY_KEYS.has(k) && !k.startsWith('_'))))) : ''; };

/**
 * Field for drawing on the plan map: quantity 'sst' (surface temperature, C), 'sld' (sonic layer depth, m), 'c' (sound speed at depth z, m/s) or
 * 'weight' (total feature weight, 0..1) on an n x n grid of cell centres covering the area (row 0 = south, like coverage maps).
 * Cost: weights O(n^2 * features); profiles are built once per distinct weight vector quantised to 1/200 (one front: <= 201 profiles; worst case n^2).
 * SLD uses a 2 m column down to zMax (default 1000 m) per distinct vector: one front at n = 64 measured ~10-30 ms in Node; 'sst' and 'weight' ~1 ms.
 * SLD here = depth of the first sound-speed maximum below the surface (as profileDiagnostics), zMax when c increases all the way down (duct at least
 * that deep; profileDiagnostics reports 0 there), capped at the local terrain depth.
 */
export function featureField(area, main, { n = 64, quantity = 'sst', z = 100, zMax = 1000 } = {}) {
  if (activeOceanGrid(area)) return ogFeatureField(area, main, n, quantity, z, zMax);
  const F = activeFeatures(area), fars = F.map(f => featureOcean(f, main)), half = area.sizeM / 2, cell = 2 * half / n, v = new Float32Array(n * n), memo = new Map();
  const dz = 2, nzc = quantity === 'sst' ? 1 : quantity === 'c' ? Math.ceil(z / dz) + 2 : Math.ceil(zMax / dz) + 1;
  const valueFor = ws => {
    const col = blendedColumn(main, fars, ws, nzc, dz);
    if (quantity === 'sst') return col.T[0];
    if (quantity === 'c') { const i = Math.min(nzc - 2, Math.floor(z / dz)), t = z / dz - i; return soundSpeed(col.T[i] * (1 - t) + col.T[i + 1] * t, col.S[i] * (1 - t) + col.S[i + 1] * t, z); }
    let prev = soundSpeed(col.T[0], col.S[0], 0), cur = soundSpeed(col.T[1], col.S[1], dz);
    for (let i = 1; i < nzc - 1; i++) { const nx = soundSpeed(col.T[i + 1], col.S[i + 1], (i + 1) * dz); if (cur >= prev && cur > nx) return i * dz; prev = cur; cur = nx; }
    return cur >= prev ? zMax : 0;
  };
  let mn = Infinity, mx = -Infinity;
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
    const x = -half + (ix + 0.5) * cell, y = -half + (iy + 0.5) * cell, raw = F.map(f => weightOf(f, x, y));
    let val;
    if (quantity === 'weight') val = Math.min(1, raw.reduce((a, b) => a + b, 0));
    else {
      const ws = raw.map(w => Math.round(w * 200) / 200), key = ws.join(',');
      val = memo.get(key); if (val === undefined) { val = valueFor(ws); memo.set(key, val); }
      if (quantity === 'sld') val = Math.min(val, terrainDepth(area, x, y));
    }
    v[iy * n + ix] = val; if (val < mn) mn = val; if (val > mx) mx = val;
  }
  return { n, half, cell, quantity, z, v, min: mn, max: mx, profiles: memo.size };
}

// featureField for a gridded ocean: every cell's own grid profile (same quantities; 'weight' is 1 where the grid has water, 0 on land).
function ogFeatureField(area, main, n, quantity, z, zMax) {
  const og = activeOceanGrid(area), half = area.sizeM / 2, cell = 2 * half / n, v = new Float32Array(n * n);
  const dz = 2, nzc = quantity === 'sst' ? 1 : quantity === 'c' ? Math.ceil(z / dz) + 2 : Math.ceil(zMax / dz) + 1;
  let mn = Infinity, mx = -Infinity, k = 0;
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
    const x = -half + (ix + 0.5) * cell, y = -half + (iy + 0.5) * cell, oc = ogOceanAt(og, x, y, main);
    let val;
    if (quantity === 'weight') val = oc ? 1 : 0;
    else {
      const col = blendedColumn(oc || main, [], [], Math.max(2, nzc), dz);
      if (quantity === 'sst') val = col.T[0];
      else if (quantity === 'c') { const i = Math.min(nzc - 2, Math.floor(z / dz)), t = z / dz - i; val = soundSpeed(col.T[i] * (1 - t) + col.T[i + 1] * t, col.S[i] * (1 - t) + col.S[i + 1] * t, z); }
      else {
        let prev = soundSpeed(col.T[0], col.S[0], 0), cur = soundSpeed(col.T[1], col.S[1], dz); val = 0;
        for (let i = 1; i < nzc - 1; i++) { const nx = soundSpeed(col.T[i + 1], col.S[i + 1], (i + 1) * dz); if (cur >= prev && cur > nx) { val = i * dz; break; } prev = cur; cur = nx; if (i === nzc - 2 && cur >= prev) val = zMax; }
        val = Math.min(val, terrainDepth(area, x, y));
      }
    }
    v[k++] = val; if (val < mn) mn = val; if (val > mx) mx = val;
  }
  return { n, half, cell, quantity, z, v, min: mn, max: mx, profiles: n * n, grid: true };
}

// ---- editing and validation (pure; the UI and scenario loader call these) ----
/** A new feature of the preset's type at (x, y) with an unused id; sizes from the preset. */
export function newFeature(features, presetKey = 'warmRing', x = 0, y = 0, bearing = 0) {
  const pr = FEATURE_PRESETS[presetKey] || FEATURE_PRESETS.warmRing, ids = new Set((features || []).map(f => f.id)); let k = (features || []).length + 1; while (ids.has('f' + k)) k++;
  const base = { id: 'f' + k, type: pr.type, name: `${pr.label} ${k}`, x, y, preset: FEATURE_PRESETS[presetKey] ? presetKey : 'warmRing', strength: 1 };
  return pr.type === 'eddy' ? { ...base, radius: pr.radius, kind: pr.kind } : { ...base, bearing, width: pr.width };
}
/** Validate a feature list from a scenario file: { features, warnings }. Drops invalid entries, clamps sizes, keeps at most MAX_FEATURES. */
export function cleanFeatures(list, sizeM = Infinity) {
  const warnings = [], out = [];
  if (list === undefined) return { features: [], warnings };
  if (!Array.isArray(list)) return { features: [], warnings: ['Ignored area.features (expected a list)'] };
  const ids = new Set(), lim = Number.isFinite(sizeM) ? sizeM : 1e7, cl = (v, lo, hi, what) => { const r = Math.min(hi, Math.max(lo, v)); if (r !== v) warnings.push(`Feature ${what} out of range; clamped`); return r; };
  for (const f of list) {
    if (out.length >= MAX_FEATURES) { warnings.push(`Only ${MAX_FEATURES} fronts/eddies are allowed; extra ones ignored`); break; }
    if (!validFeature(f) || typeof f.id !== 'string' || !f.id || f.id.length > 24 || ids.has(f.id)) { warnings.push('Ignored an invalid front/eddy (needs a unique id, type front|eddy, finite x, y and bearing/width or radius)'); continue; }
    const g = { id: f.id, type: f.type, name: typeof f.name === 'string' ? f.name.slice(0, 40) : f.id, x: cl(f.x, -lim, lim, 'x'), y: cl(f.y, -lim, lim, 'y'), strength: Number.isFinite(f.strength) ? cl(f.strength, 0, 2, 'strength') : 1 };
    if (f.ocean && typeof f.ocean === 'object') g.ocean = f.ocean;
    else { g.preset = FEATURE_PRESETS[f.preset] && FEATURE_PRESETS[f.preset].type === f.type ? f.preset : defaultPresetOf(f); if (f.preset !== undefined && g.preset !== f.preset) warnings.push(`Unknown or mismatched feature preset ${String(f.preset).slice(0, 30)}; using ${g.preset}`); }
    if (f.offset && typeof f.offset === 'object') { g.offset = {}; for (const k of Object.keys(f.offset)) if (k in CLAMP && Number.isFinite(f.offset[k])) g.offset[k] = f.offset[k]; }
    if (f.type === 'front') { g.bearing = ((f.bearing % 360) + 360) % 360; g.width = cl(f.width, 500, 200000, 'width'); }
    else { g.radius = cl(f.radius, 2000, 300000, 'radius'); g.kind = f.kind === 'cold' ? 'cold' : 'warm'; }
    ids.add(g.id); out.push(g);
  }
  return { features: out, warnings };
}
