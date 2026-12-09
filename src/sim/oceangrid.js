// Gridded ocean (area.oceanGrid): temperature and salinity columns on a regular raster in the MAP PLANE (x east, y north, metres about the area
// centre), made by ui/ncimport.js from an imported 3-D / 4-D field (time, depth, lat, lon) of temperature/salinity or sound speed, and used along
// every radial as range-dependent water. Pure and DOM-free (page, workers, Node). docs/NETCDF_IMPORT.md section 2.2.
//
// Stored form (area.oceanGrid, also in the scenario file; optional, additive, no SCENARIO_VERSION change):
//   { enabled, nx, ny, x0, y0, dx, dy, z: [level depths m, ascending, the file's own levels], sConst (null when salinity is stored; else the
//     constant practical salinity used, e.g. 35 for sound-speed-only or temperature-only files), data, hash, anchor { lat, lon }, source }
//   node (i, j) at x = x0 + i dx, y = y0 + j dy (row j = 0 SOUTH). data = base64 of little-endian Int16: the T block (nx * ny * L values, node-major:
//   index (j * nx + i) * L + l), then the S block (same layout) unless sConst is set. Value = round(v * OG_SCALE): 0.002 degC and 0.002 in
//   salinity (0.005 m/s of sound speed, far below any product's accuracy); OG_MISSING = land / below the local seabed / no data.
//   T is IN-SITU temperature (degC) and S PRACTICAL salinity: the conversions (potential -> in-situ, absolute -> practical, kelvin, pressure axes,
//   sound speed -> T at the assumed salinity) are done once at import by data/oceanimport.js nciProfileAt, so sound speed here is always the app's
//   own Mackenzie (1981) soundSpeed(T, S, z), exactly as for every other ocean.
//   Size discipline as the 'grid' terrain: at most OG_MAX_N nodes per side and OG_MAX_VALUES stored values (256 KiB binary, 342 KiB base64).
//   hash: content hash recomputed on load (never trusted from a file); it enters every cache key through the radial's ids (see ogRadialRangeDep).
// Sampling (ogProfileAt): bilinear in the map plane between the 4 surrounding nodes, level by level, over the corners that have data at that level
// (weights renormalised: near a coast or a slope the deeper water comes from the deeper columns); a level no corner has is skipped; outside the grid
// the edge nodes continue (like the gridded seabed). Below the deepest level the water keeps that level's T and S (pchip clamps; sound speed still
// rises with pressure), above the first level it keeps the first level's.
// Along a radial (ogRadialRangeDep): profiles every ogStep metres (half the node spacing, 2..10 km) become 'points' oceans ('fars') of a 'sampled'
// rangeDep whose weight rows are one-hot, so physics/environment.js interpolates LINEARLY in T/S between consecutive profiles (two non-zero weights)
// and the main ocean gets weight 0 everywhere: no engine change. Map fronts/eddies are ignored while a gridded ocean is in use (the file already
// holds the real fronts and eddies at its own resolution).
import { destination } from '../common/geo.js';
import { latLonOf, localOf } from './area.js';
import { DEFAULT_OCEAN } from '../physics/environment.js';
import { tgB64Encode, tgB64Decode, tgHashBytes } from './terraingrid.js';

export const OG_MAX_N = 64;
export const OG_MAX_LEVELS = 150;
export const OG_MAX_VALUES = 131072;
export const OG_SCALE = 500;
export const OG_MISSING = -32768;
export const OG_STEP_MIN_M = 2000, OG_STEP_MAX_M = 10000;
const OG_MAX_SPAN_M = 1.2e6;
const ogDecoded = new WeakMap(), ogByHash = new Map(), ogRadMemo = new Map();
const ogGeomKey = g => [g.nx, g.ny, g.x0, g.y0, g.dx, g.dy, g.z.join(' '), g.sConst ?? 'S'].join(',');
const ogQ = v => (Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round(v * OG_SCALE))) : OG_MISSING);

/** The active gridded ocean of an area, or null (absent, disabled or without data). */
export const activeOceanGrid = area => (area && area.oceanGrid && area.oceanGrid.enabled !== false && typeof area.oceanGrid.data === 'string' && area.oceanGrid.hash ? area.oceanGrid : null);
/** Cache-key text of the active gridded ocean ('' without one, so keys are unchanged for scenarios without a grid). */
export const ogKey = area => { const g = activeOceanGrid(area); return g ? 'og:' + g.hash : ''; };

/**
 * Build a stored grid. T, S: arrays nx * ny * L (node-major, level fastest), NaN = missing; S null -> sConst (default 35) is used everywhere.
 * z: level depths (m, ascending). extra: { anchor, source, sConst }.
 */
export function ogEncode(T, S, nx, ny, x0, y0, dx, dy, z, extra = {}) {
  const L = z.length, n = nx * ny * L, two = !!S, buf = new ArrayBuffer(n * 2 * (two ? 2 : 1)), dv = new DataView(buf);
  for (let k = 0; k < n; k++) dv.setInt16(2 * k, ogQ(T[k]), true);
  if (two) for (let k = 0; k < n; k++) dv.setInt16(2 * (n + k), Number.isFinite(T[k]) ? ogQ(S[k]) : OG_MISSING, true);
  const u8 = new Uint8Array(buf), g = { nx, ny, x0, y0, dx, dy, z: z.map(v => Math.round(v * 10) / 10), sConst: two ? null : (Number.isFinite(extra.sConst) ? extra.sConst : 35) };
  return { enabled: true, ...g, data: tgB64Encode(u8), hash: tgHashBytes(u8, ogGeomKey(g)), anchor: extra.anchor || null, source: extra.source || null };
}
/** Decoded values { T: Float32Array, S: Float32Array | null } (NaN = missing), cached per grid object and per content hash. */
export function ogDecode(g) {
  let d = ogDecoded.get(g); if (d) return d;
  d = ogByHash.get(g.hash);
  if (!d) {
    const u8 = tgB64Decode(g.data), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = g.nx * g.ny * g.z.length, two = g.sConst === null || g.sConst === undefined;
    const rd = o => { const a = new Float32Array(n); for (let k = 0; k < n; k++) { const v = dv.getInt16(2 * (o + k), true); a[k] = v === OG_MISSING ? NaN : v / OG_SCALE; } return a; };
    d = { T: rd(0), S: two ? rd(n) : null };
    ogByHash.set(g.hash, d); if (ogByHash.size > 4) ogByHash.delete(ogByHash.keys().next().value);
  }
  ogDecoded.set(g, d); return d;
}
/** Profile at map point (x, y): { z, T, S } over the levels with data (bilinear, renormalised over the corners that have each level), values to 1e-3. */
export function ogProfileAt(g, x, y) {
  const d = ogDecode(g), L = g.z.length;
  const fi = Math.min(g.nx - 1, Math.max(0, (x - g.x0) / g.dx)), fj = Math.min(g.ny - 1, Math.max(0, (y - g.y0) / g.dy));
  const i0 = Math.min(g.nx - 2, Math.floor(fi)), j0 = Math.min(g.ny - 2, Math.floor(fj)), ti = fi - i0, tj = fj - j0;
  const C = [[(j0 * g.nx + i0) * L, (1 - ti) * (1 - tj)], [(j0 * g.nx + i0 + 1) * L, ti * (1 - tj)], [((j0 + 1) * g.nx + i0) * L, (1 - ti) * tj], [((j0 + 1) * g.nx + i0 + 1) * L, ti * tj]];
  const z = [], T = [], S = [], sc = g.sConst;
  for (let l = 0; l < L; l++) {
    let w = 0, t = 0, s = 0;
    for (const [o, cw] of C) { const v = d.T[o + l]; if (cw > 0 && v === v) { w += cw; t += cw * v; if (d.S) s += cw * d.S[o + l]; } }
    if (w < 1e-9) continue;
    z.push(g.z[l]); T.push(Math.round(t / w * 1000) / 1000); S.push(d.S ? Math.round(s / w * 1000) / 1000 : sc);
  }
  return { z, T, S };
}
/** The water at map point (x, y) as an app ocean ('points' mode, nodes = the grid levels; pH and layer settings from base). null where no data. */
export function ogOceanAt(g, x, y, base = DEFAULT_OCEAN) {
  const p = ogProfileAt(g, x, y); if (p.z.length < 1) return null;
  const nodes = p.z.map((z, k) => ({ z, T: p.T[k], S: p.S[k] }));
  if (nodes.length === 1) nodes.push({ z: nodes[0].z + 1, T: nodes[0].T, S: nodes[0].S });
  return { ...DEFAULT_OCEAN, pH: Number.isFinite(base && base.pH) ? base.pH : DEFAULT_OCEAN.pH, mode: 'points', nodes, features: DEFAULT_OCEAN.features.map(f => ({ ...f })) };
}
/** Range step (m) of the profiles taken along a radial: half the node spacing, 2..10 km, whole 100 m. */
export const ogStep = g => Math.round(Math.min(OG_STEP_MAX_M, Math.max(OG_STEP_MIN_M, Math.min(g.dx, g.dy) / 2)) / 100) * 100;
/**
 * Range-dependent water along a great-circle radial from (x0, y0) (same geodesy as radial.js terrainProfile), for the 2-D engine: { enabled, mode:
 * 'sampled', step, w (one-hot rows), fars (points oceans), ids: ['og:<grid hash>:<content hash of the profiles>'], grid: true }. Positions with no
 * data (land) repeat the previous profile. Memoised (last 64 radials).
 */
export function ogRadialRangeDep(area, g, x0, y0, bearingDeg, rmax, main = DEFAULT_OCEAN) {
  const key = [g.hash, area.lat0, area.lon0, x0, y0, bearingDeg, rmax, main && main.pH].join('|');
  const hit = ogRadMemo.get(key); if (hit) return hit;
  const step = ogStep(g), n = Math.ceil(rmax / step) + 2, o = latLonOf(area, { x: x0, y: y0 }), fars = [];
  let h = 2166136261, last = null;
  const mix = v => { h ^= v & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= v >>> 16; h = Math.imul(h, 16777619) >>> 0; };
  for (let k = 0; k < n; k++) {
    const l = k === 0 ? { x: x0, y: y0 } : (q => localOf(area, q.lat, q.lon))(destination(o.lat, o.lon, bearingDeg, k * step));
    let oc = ogOceanAt(g, l.x, l.y, main);
    if (!oc) oc = last ? JSON.parse(JSON.stringify(last)) : { ...DEFAULT_OCEAN, ...main };
    last = oc; fars.push(oc);
    for (const nd of oc.nodes || []) { mix(Math.round(nd.z * 10)); mix(Math.round(nd.T * 1000)); mix(Math.round(nd.S * 1000)); }
    mix(0x7fff);
  }
  const w = fars.map((_, k) => fars.map((__, j) => (j === k ? 1 : 0)));
  const rd = { enabled: true, mode: 'sampled', step, w, fars, ids: ['og:' + g.hash + ':' + h.toString(16)], grid: true };
  ogRadMemo.set(key, rd); if (ogRadMemo.size > 64) ogRadMemo.delete(ogRadMemo.keys().next().value);
  return rd;
}
/** Statistics: { nodes, levels, landNodes (no data at any level), zMax (deepest level with data), tMin, tMax, spacingM, bytes (stored, base64) }. */
export function ogStats(g) {
  const d = ogDecode(g), L = g.z.length, N = g.nx * g.ny; let land = 0, zMax = 0, tMin = Infinity, tMax = -Infinity;
  for (let k = 0; k < N; k++) {
    let any = false;
    for (let l = 0; l < L; l++) { const v = d.T[k * L + l]; if (v !== v) continue; any = true; if (g.z[l] > zMax) zMax = g.z[l]; if (v < tMin) tMin = v; if (v > tMax) tMax = v; }
    if (!any) land++;
  }
  return { nodes: N, levels: L, landNodes: land, zMax, tMin, tMax, spacingM: Math.max(g.dx, g.dy), bytes: g.data.length };
}
const ogStr = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
/**
 * Validate a stored gridded ocean (scenario file): sizes 2..OG_MAX_N per side, 1..OG_MAX_LEVELS ascending levels 0..12000 m, at most OG_MAX_VALUES
 * values, finite geometry within 1200 km, data exactly the stated Int16 count, every value missing or T -5..40 degC / S 0..45, at least one wet node.
 * Returns { grid | null, warnings }. The hash is recomputed.
 */
export function ogClean(src) {
  const warnings = [], bad = w => ({ grid: null, warnings: [...warnings, 'Ignored the gridded ocean: ' + w] });
  if (!src || typeof src !== 'object' || Array.isArray(src)) return bad('not a group');
  const { nx, ny, x0, y0, dx, dy, z, data } = src;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2 || nx > OG_MAX_N || ny > OG_MAX_N) return bad(`size must be 2..${OG_MAX_N} nodes per side`);
  if (![x0, y0, dx, dy].every(Number.isFinite) || dx <= 0 || dy <= 0 || dx * (nx - 1) > OG_MAX_SPAN_M || dy * (ny - 1) > OG_MAX_SPAN_M || Math.abs(x0) > OG_MAX_SPAN_M || Math.abs(y0) > OG_MAX_SPAN_M) return bad('geometry (origin, spacing or span) out of range');
  if (!Array.isArray(z) || z.length < 1 || z.length > OG_MAX_LEVELS || !z.every((v, k) => Number.isFinite(v) && v >= 0 && v <= 12000 && (k === 0 || v > z[k - 1]))) return bad(`levels must be 1..${OG_MAX_LEVELS} ascending depths 0..12000 m`);
  const sConst = src.sConst === null || src.sConst === undefined ? null : src.sConst;
  if (sConst !== null && !(Number.isFinite(sConst) && sConst >= 0 && sConst <= 45)) return bad('constant salinity out of range 0..45');
  const n = nx * ny * z.length, nv = sConst === null ? 2 : 1;
  if (n * nv > OG_MAX_VALUES) return bad(`more than ${OG_MAX_VALUES} values`);
  if (typeof data !== 'string' || data.length !== 4 * Math.ceil(n * nv * 2 / 3) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return bad('data is not base64 of the stated size');
  let u8; try { u8 = tgB64Decode(data); } catch (e) { return bad('data is not valid base64'); }
  if (u8.length !== n * nv * 2) return bad('data length does not match the size');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let wet = 0;
  for (let k = 0; k < n * nv; k++) {
    const v = dv.getInt16(2 * k, true); if (v === OG_MISSING) continue; const x = v / OG_SCALE;
    if (k < n ? x < -5 || x > 40 : x < 0 || x > 45) return bad(`${k < n ? 'temperature' : 'salinity'} ${x} out of range`);
    if (k < n) wet++;
  }
  if (!wet) return bad('no data at any node');
  const g = { nx, ny, x0, y0, dx, dy, z: z.slice(), sConst };
  const a = src.anchor, anchor = a && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Math.abs(a.lat) <= 89 && Math.abs(a.lon) <= 180 ? { lat: a.lat, lon: a.lon } : null;
  const s = src.source && typeof src.source === 'object' ? src.source : null;
  const source = s ? { file: ogStr(s.file, 120), variables: ogStr(s.variables, 120), time: ogStr(s.time, 40), timeLabel: ogStr(s.timeLabel, 40), kind: ogStr(s.kind, 40), note: ogStr(s.note, 300) } : null;
  return { grid: { enabled: src.enabled !== false, ...g, data, hash: tgHashBytes(u8, ogGeomKey(g)), anchor, source }, warnings };
}
