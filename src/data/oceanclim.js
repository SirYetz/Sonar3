// Built-in ocean (v80): monthly temperature and salinity for 70E-180E, 50S-50N (World Ocean Atlas 2023, 1991-2020 normal, 1 degree), decoded from
// data/oceanclimdata.js (tools/make_oceanclim.py), and turned into an in-memory NetCDF-3 file for a box and month so the existing gridded-ocean
// import (ui/ncimport.js nciImportOceanGrid: profiles, conversions, map-plane raster) makes the scenario's water. Pure. Prefix ocl.
import { OCL_INFO, OCL_MONTHS, OCL_DEEP } from './oceanclimdata.js';
import { iflInflate } from './inflate.js';
import { ncwWrite } from './ncwrite.js';

export const OCL_REGION = OCL_INFO.region;
export const OCL_SOURCE = OCL_INFO.source;
export const OCL_HASH = OCL_INFO.hash;
export const OCL_READY = OCL_MONTHS.length === 12 && OCL_MONTHS.every(s => typeof s === 'string' && s.length > 0);
export const OCL_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const oclMemo = new Map();

function oclB64(s) {
  if (typeof atob === 'function') { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  return new Uint8Array(globalThis.Buffer.from(s, 'base64'));
}
/** Decode one block: { T, S } Float32Array(cells * L), NaN beyond each cell's valid levels. */
function oclBlock(b64, L) {
  const cells = OCL_INFO.nLat * OCL_INFO.nLon, u8 = iflInflate(oclB64(b64));
  let p = 0;
  const part = q => {
    const n = u8.subarray(p, p + cells); p += cells;
    let tot = 0; for (let c = 0; c < cells; c++) tot += n[c];
    const lo = u8.subarray(p, p + tot), hi = u8.subarray(p + tot, p + 2 * tot); p += 2 * tot;
    const out = new Float32Array(cells * L).fill(NaN); let k = 0;
    for (let c = 0; c < cells; c++) { let v = 0; for (let l = 0; l < n[c]; l++, k++) { const z = lo[k] | (hi[k] << 8), d = (z >>> 1) ^ -(z & 1); v = l ? v + d : d; out[c * L + l] = v * q; } }
    return out;
  };
  const T = part(OCL_INFO.qT), S = part(OCL_INFO.qS);
  return { T, S };
}
/** Month m (1-12): { zs (level depths m), T, S (Float32Array cells * L: in-situ degC, practical salinity; NaN = land / below the seabed) }. */
export function oclMonth(m) {
  if (!OCL_READY) throw Object.assign(new Error('The built-in ocean is not in this build.'), { code: 'NO_DATA' });
  m = Math.max(1, Math.min(12, m | 0));
  let r = oclMemo.get(m); if (r) return r;
  const Lm = OCL_INFO.zMonth.length, Ld = OCL_INFO.zDeep.length, L = Lm + Ld, cells = OCL_INFO.nLat * OCL_INFO.nLon;
  const top = oclBlock(OCL_MONTHS[m - 1], Lm), deep = Ld ? oclDeep() : null, T = new Float32Array(cells * L), S = new Float32Array(cells * L);
  for (let c = 0; c < cells; c++) {
    for (let l = 0; l < Lm; l++) { T[c * L + l] = top.T[c * Lm + l]; S[c * L + l] = top.S[c * Lm + l]; }
    /* the deep (annual) levels continue a column only where the month's column reaches 1500 m */
    const full = Number.isFinite(top.T[c * Lm + Lm - 1]);
    for (let l = 0; l < Ld; l++) { T[c * L + Lm + l] = full ? deep.T[c * Ld + l] : NaN; S[c * L + Lm + l] = full ? deep.S[c * Ld + l] : NaN; }
  }
  r = { zs: [...OCL_INFO.zMonth, ...OCL_INFO.zDeep], T, S, L };
  oclMemo.set(m, r); if (oclMemo.size > 3) oclMemo.delete(oclMemo.keys().next().value);
  return r;
}
let oclDeepMemo = null;
function oclDeep() { return oclDeepMemo || (oclDeepMemo = oclBlock(OCL_DEEP, OCL_INFO.zDeep.length)); }
/** Does the built-in ocean cover (lat, lon)? */
export function oclCovers(lat, lon) { const L = ((lon % 360) + 360) % 360; return OCL_READY && lat >= OCL_REGION.S && lat <= OCL_REGION.N && L >= OCL_REGION.W && L <= OCL_REGION.E; }
/** Profile of the cell containing (lat, lon) in month m: { z, T, S } over the valid levels (no interpolation; for checks and the read-out). */
export function oclCellProfile(m, lat, lon) {
  const d = oclMonth(m), L0 = ((lon % 360) + 360) % 360, r = Math.floor(lat - OCL_REGION.S), c = Math.floor(L0 - OCL_REGION.W);
  if (r < 0 || c < 0 || r >= OCL_INFO.nLat || c >= OCL_INFO.nLon) return null;
  const k = r * OCL_INFO.nLon + c, z = [], T = [], S = [];
  for (let l = 0; l < d.L; l++) { const t = d.T[k * d.L + l], s = d.S[k * d.L + l]; if (!Number.isFinite(t) || !Number.isFinite(s)) break; z.push(d.zs[l]); T.push(t); S.push(s); }
  return { z, T, S };
}
/**
 * In-memory NetCDF-3 bytes of month m over a box (degrees; longitudes in 0-360 or -180-180, W < E possibly above 180), padded by one cell each
 * side: dims time(1), depth, lat, lon; vars temperature (in-situ degC), salinity (practical), coordinates; _FillValue NaN. For nciImportOceanGrid.
 */
export function oclNetcdf(m, S, N, W, E) {
  const d = oclMonth(m), R = OCL_REGION, nLon = OCL_INFO.nLon;
  const w = ((W % 360) + 360) % 360, e = w + Math.max(0, E - W);
  const r0 = Math.max(0, Math.floor(S - R.S) - 1), r1 = Math.min(OCL_INFO.nLat - 1, Math.floor(N - R.S) + 1);
  const c0 = Math.max(0, Math.floor(w - R.W) - 1), c1 = Math.min(nLon - 1, Math.floor(e - R.W) + 1);
  if (r1 < r0 || c1 < c0) throw Object.assign(new Error('The box is outside the built-in ocean (70°E to 180°, 50°S to 50°N).'), { code: 'OUTSIDE' });
  const nl = r1 - r0 + 1, nc = c1 - c0 + 1, L = d.L, T = new Float32Array(L * nl * nc), Sa = new Float32Array(L * nl * nc);
  for (let l = 0; l < L; l++) for (let i = 0; i < nl; i++) for (let j = 0; j < nc; j++) { const k = (r0 + i) * nLon + (c0 + j), o = (l * nl + i) * nc + j; T[o] = d.T[k * L + l]; Sa[o] = d.S[k * L + l]; }
  const lat = Array.from({ length: nl }, (_, i) => R.S + r0 + i + 0.5), lon = Array.from({ length: nc }, (_, j) => { const v = R.W + c0 + j + 0.5; return v > 180 ? v - 360 : v; });
  return ncwWrite({
    dims: [['time', 1], ['depth', L], ['lat', nl], ['lon', nc]],
    gattrs: { title: `World Ocean Atlas 2023, ${OCL_MONTH_NAMES[m - 1]} (1991-2020 normal), built in`, source: OCL_SOURCE },
    vars: [
      { name: 'time', dims: ['time'], type: 'double', attrs: { units: 'months since 2000-01-01 00:00:00', calendar: 'standard', standard_name: 'time' }, data: [m - 1] },
      { name: 'depth', dims: ['depth'], type: 'float', attrs: { units: 'm', positive: 'down', standard_name: 'depth' }, data: d.zs },
      { name: 'lat', dims: ['lat'], type: 'double', attrs: { units: 'degrees_north', standard_name: 'latitude' }, data: lat },
      { name: 'lon', dims: ['lon'], type: 'double', attrs: { units: 'degrees_east', standard_name: 'longitude' }, data: lon },
      { name: 'temperature', dims: ['time', 'depth', 'lat', 'lon'], type: 'float', attrs: { units: 'degrees_Celsius', standard_name: 'sea_water_temperature', long_name: 'In situ temperature (WOA23 objectively analysed mean)', _FillValue: NaN }, data: T },
      { name: 'salinity', dims: ['time', 'depth', 'lat', 'lon'], type: 'float', attrs: { units: '1', standard_name: 'sea_water_practical_salinity', long_name: 'Practical salinity (WOA23 objectively analysed mean)', _FillValue: NaN }, data: Sa },
    ],
  });
}
