// Gridded seabed ('grid' terrain type): a regular raster of water depths in the MAP PLANE (x east, y north, metres about the area centre), made by
// resampling an imported bathymetry file (ui/ncimport.js) and sampled bilinearly by sim/area.js terrainDepth. Pure and DOM-free (page, workers, Node).
//
// Stored form (area.terrain.grid, also in the scenario file): { nx, ny, x0, y0, dx, dy, data, hash, anchor, source }
//   node (i, j) lies at x = x0 + i * dx, y = y0 + j * dy (row j = 0 is the SOUTHERN edge); data = base64 of nx * ny little-endian Int16 values,
//   water depth in whole metres (positive down, 0..11000), TG_LAND (-32768) for land / no data. 1 m quantisation is below GEBCO's own vertical
//   accuracy and the radial cache key already rounds depths to 1 m. 256 x 256 nodes = 128 KiB binary, 171 KiB base64.
//   hash: content hash (recomputed on load, never trusted from a file), used in cache keys; anchor { lat, lon }: the area centre the grid was made for;
//   source: provenance strings for the UI.
// Sampling rules: outside the grid the nearest edge value continues (the area may be enlarged after an import). Land nodes count as depth 0 in the
// bilinear blend, so the seabed shoals smoothly to the coastline; where all four nodes are land the point is land. terrainDepth then applies the
// app's 5 m minimum water depth everywhere, so a radial crossing land meets a seabed at 5 m: rays reflect off the rising slope with bottom loss and
// cannot carry energy through land in any useful amount (tests/terraingrid.test.mjs measures the loss behind an island).
export const TG_LAND = -32768;
export const TG_MAX_N = 256;
export const TG_MAX_SPAN_M = 1.2e6;
const tgDecoded = new WeakMap(), tgByHash = new Map();

export function tgB64Encode(u8) {
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function tgB64Decode(str) {
  const s = atob(str), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
// Two FNV-1a passes (different seeds) over the bytes and the geometry: 16 hex digits.
export function tgHashBytes(u8, extra) {
  let a = 2166136261, b = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < u8.length; i++) { a ^= u8[i]; a = Math.imul(a, 16777619) >>> 0; b ^= u8[i]; b = Math.imul(b, 0x01000193 ^ 0x2f) >>> 0; }
  for (let i = 0; i < extra.length; i++) { const c = extra.charCodeAt(i); a ^= c; a = Math.imul(a, 16777619) >>> 0; b ^= c; b = Math.imul(b, 0x0100019d) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
const tgGeomKey = g => [g.nx, g.ny, g.x0, g.y0, g.dx, g.dy].join(',');

/** Build a stored grid from depths (Float32Array/array nx * ny, row 0 south, metres positive down, NaN or <= 0 = land). */
export function tgEncode(depth, nx, ny, x0, y0, dx, dy, extra = {}) {
  const buf = new ArrayBuffer(nx * ny * 2), dv = new DataView(buf);
  for (let k = 0; k < nx * ny; k++) { const v = depth[k]; dv.setInt16(2 * k, Number.isFinite(v) && v > 0 ? Math.min(11000, Math.round(v)) : TG_LAND, true); }
  const u8 = new Uint8Array(buf), g = { nx, ny, x0, y0, dx, dy };
  return { ...g, data: tgB64Encode(u8), hash: tgHashBytes(u8, tgGeomKey(g)), anchor: extra.anchor || null, source: extra.source || null };
}
/** Depths of a stored grid as a Float32Array (NaN = land), decoded once per grid object (and once per content hash, for copies sent to workers). */
export function tgDecode(g) {
  let d = tgDecoded.get(g); if (d) return d;
  d = g.hash ? tgByHash.get(g.hash) : null;
  if (!d) {
    const u8 = tgB64Decode(g.data), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = g.nx * g.ny; d = new Float32Array(n);
    for (let k = 0; k < n; k++) { const v = dv.getInt16(2 * k, true); d[k] = v === TG_LAND ? NaN : v; }
    if (g.hash) { tgByHash.set(g.hash, d); if (tgByHash.size > 6) tgByHash.delete(tgByHash.keys().next().value); }
  }
  tgDecoded.set(g, d); return d;
}
// Fractional node indices of (x, y), clamped onto the grid (edge values continue outside).
function tgIdx(g, x, y) {
  const fi = Math.min(g.nx - 1, Math.max(0, (x - g.x0) / g.dx)), fj = Math.min(g.ny - 1, Math.max(0, (y - g.y0) / g.dy));
  const i0 = Math.min(g.nx - 2, Math.floor(fi)), j0 = Math.min(g.ny - 2, Math.floor(fj));
  return { i0, j0, ti: fi - i0, tj: fj - j0 };
}
/** Water depth (m) at map point (x, y): bilinear, land nodes as 0 m; NaN when all four surrounding nodes are land. */
export function tgDepthAt(g, x, y) {
  const d = tgDecode(g), { i0, j0, ti, tj } = tgIdx(g, x, y), n = g.nx, k = j0 * n + i0;
  const a = d[k], b = d[k + 1], c = d[k + n], e = d[k + n + 1];
  if (a !== a && b !== b && c !== c && e !== e) return NaN;
  const z = v => (v === v ? v : 0);
  return (z(a) * (1 - ti) + z(b) * ti) * (1 - tj) + (z(c) * (1 - ti) + z(e) * ti) * tj;
}
/** True when the nearest grid node to (x, y) is land (for the map's land colour and unit checks). */
export function tgIsLand(g, x, y) {
  const d = tgDecode(g), { i0, j0, ti, tj } = tgIdx(g, x, y);
  return Number.isNaN(d[(j0 + (tj >= 0.5 ? 1 : 0)) * g.nx + i0 + (ti >= 0.5 ? 1 : 0)]);
}
/** Statistics of a stored grid: { min, max (m, water only), land (node count), nodes, spacingM }. */
export function tgStats(g) {
  const d = tgDecode(g); let mn = Infinity, mx = -Infinity, land = 0;
  for (const v of d) { if (v !== v) { land++; continue; } if (v < mn) mn = v; if (v > mx) mx = v; }
  return { min: land === d.length ? 0 : mn, max: land === d.length ? 0 : mx, land, nodes: d.length, spacingM: Math.max(g.dx, g.dy) };
}
/** Cache-key form of a terrain: the terrain object with the grid's bulky data replaced by its content hash. */
export const terrainKey = T => JSON.stringify(T, (k, v) => (k === 'data' && typeof v === 'string' && v.length > 64 ? undefined : v));

const tgStr = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
/**
 * Validate a stored grid (scenario file): sizes 2..TG_MAX_N per side, finite geometry, spacing > 0, span <= TG_MAX_SPAN_M, data exactly nx * ny Int16
 * values each a depth 0..11000 m or TG_LAND, at least one water node. Returns { grid | null, warnings }. The hash is recomputed.
 */
export function tgClean(src) {
  const warnings = [], bad = w => ({ grid: null, warnings: [...warnings, 'Ignored the gridded seabed: ' + w] });
  if (!src || typeof src !== 'object') return bad('not a group');
  const { nx, ny, x0, y0, dx, dy, data } = src;
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 2 || ny < 2 || nx > TG_MAX_N || ny > TG_MAX_N) return bad(`size must be 2..${TG_MAX_N} nodes per side`);
  if (![x0, y0, dx, dy].every(Number.isFinite) || dx <= 0 || dy <= 0 || dx * (nx - 1) > TG_MAX_SPAN_M || dy * (ny - 1) > TG_MAX_SPAN_M || Math.abs(x0) > TG_MAX_SPAN_M || Math.abs(y0) > TG_MAX_SPAN_M) return bad('geometry (origin, spacing or span) out of range');
  if (typeof data !== 'string' || data.length !== 4 * Math.ceil(nx * ny * 2 / 3) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return bad('data is not base64 of the stated size');
  let u8; try { u8 = tgB64Decode(data); } catch (e) { return bad('data is not valid base64'); }
  if (u8.length !== nx * ny * 2) return bad('data length does not match the size');
  const dv = new DataView(u8.buffer); let wet = 0;
  for (let k = 0; k < nx * ny; k++) { const v = dv.getInt16(2 * k, true); if (v === TG_LAND) continue; if (v < 0 || v > 11000) return bad(`depth ${v} m out of range 0..11000`); wet++; }
  if (!wet) return bad('every node is land');
  const g = { nx, ny, x0, y0, dx, dy };
  const a = src.anchor, anchor = a && Number.isFinite(a.lat) && Number.isFinite(a.lon) && Math.abs(a.lat) <= 89 && Math.abs(a.lon) <= 180 ? { lat: a.lat, lon: a.lon } : null;
  const s = src.source && typeof src.source === 'object' ? src.source : null;
  const source = s ? { file: tgStr(s.file, 120), variable: tgStr(s.variable, 64), note: tgStr(s.note, 300) } : null;
  return { grid: { ...g, data, hash: tgHashBytes(u8, tgGeomKey(g)), anchor, source }, warnings };
}

/**
 * Resample a latitude/longitude bathymetry grid (data/oceanimport.js nciBathyGrid) into a stored map-plane grid covering the square area
 * (area.sizeM, centre area.lat0/lon0). Node spacing follows the file's own cell size, at least 33 and at most maxN nodes per side. Points outside
 * the file's box take the nearest value inside it (clamped latitude/longitude), so only real land is land. depthAtLatLon(g, lat, lon) is
 * nciGridDepthAt (passed in to keep this module free of data/ imports for the workers).
 */
export function tgFromLatLonGrid(g, area, depthAtLatLon, fromLocalFn, opts = {}) {
  const maxN = Math.min(TG_MAX_N, opts.maxN || TG_MAX_N), half = area.sizeM / 2;
  const cellM = Math.max(1, Math.min(Math.abs(g.dLat) * 111195, Math.abs(g.dLon) * 111195 * Math.cos(area.lat0 * Math.PI / 180)) || 1000);
  const n = Math.max(33, Math.min(maxN, Math.round(area.sizeM / cellM) + 1)), dx = area.sizeM / (n - 1), d = new Float32Array(n * n);
  const latLo = g.lat0, latHi = g.lat0 + (g.nLat - 1) * g.dLat, lonLo = g.lon0, lonHi = g.lon0 + (g.nLon - 1) * g.dLon;
  const lonRel = lon => { let v = lon; while (v < lonLo - 180) v += 360; while (v > lonLo + 180) v -= 360; return v; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = fromLocalFn(area.lat0, area.lon0, -half + i * dx, -half + j * dx);
    const la = Math.min(Math.max(latLo, latHi), Math.max(Math.min(latLo, latHi), p.lat)), lo = Math.min(Math.max(lonLo, lonHi), Math.max(Math.min(lonLo, lonHi), lonRel(p.lon)));
    d[j * n + i] = depthAtLatLon(g, la, lo, p.lat, p.lon);   // v87: the true position too (for nodes outside the grid's own coverage)
  }
  return tgEncode(d, n, n, -half, -half, dx, dx, { anchor: { lat: area.lat0, lon: area.lon0 }, source: opts.source || null });
}
