// Ocean data from NetCDF classic files (src/data/netcdf.js): finds coordinates and variables by CF attributes, extracts a T/S/sound-speed profile at a
// point, turns it into the app's control-point ocean, and cuts bathymetry grids. Pure and DOM-free (page, Web Worker, Node 22).
// Identification: CF standard_name first, then units / axis / positive, then common names (WOA t_an/s_an, model thetao/so, HYCOM water_temp/salinity,
// Argo TEMP/PSAL/PRES, GEBCO elevation, ETOPO z ...). Names are a fallback only; every guess is written into the notes so the user can confirm it.
// Units (project rule 6): SI inside; depth z in metres positive down; latitude/longitude in degrees; temperature degC; practical salinity.
// Layouts: 'grid' (1-D lat and lon on different dimensions: climatologies, model output, bathymetry) and 'profiles' (lat and lon on one shared
// dimension, one value per cast: Argo-style). Curvilinear grids (2-D lat/lon) are reported as not supported yet.
import { ncOpen, ncVar, ncRead, ncReadText, NcError } from './netcdf.js';
import { soundSpeed } from '../physics/seawater.js';
import { DEFAULT_OCEAN } from '../physics/environment.js';
import { depthFromPressure, toNodes, temperatureForSpeed } from './ssp.js';
import { distanceBearing, toLocal, fromLocal } from '../common/geo.js';

const nciLow = s => (typeof s === 'string' ? s : '').trim().toLowerCase();
const nciFile = f => (f && Array.isArray(f.vars) && f.src ? f : ncOpen(f));
const NCI_LAT_UNITS = /^degrees?_?n(orth)?$|^degree_north$|^degrees_north$/;
const NCI_LON_UNITS = /^degrees?_?e(ast)?$|^degree_east$|^degrees_east$/;
const NCI_TIME_UNITS = /^\s*(seconds?|secs?|s|minutes?|mins?|hours?|hrs?|h|days?|d|months?|years?)\s+since\s+/i;
const NCI_BAD_STAT = /standard deviation|standard error|number of|count|anomal|flag|quality|error|uncertainty|variance|minimum|maximum|climatological mean minus/i;
const NCI_BAD_SUFFIX = /_(sd|se|dd|oa|ma|gp|sdo|qc|err|error|std|var|count|flag)$/i;
// Potential to in-situ temperature and absolute to practical salinity: see nciLapseRate / nciInSituFromPotential / NCI_SA_TO_SP below.
export const NCI_SA_TO_SP = 35 / 35.16504;

// ---------- seawater conversions ----------
/**
 * Adiabatic lapse rate (degC per dbar). Bryden (1973) polynomial as given by Fofonoff & Millard (1983), "Algorithms for computation of fundamental
 * properties of seawater", UNESCO Technical Papers in Marine Science 44. S practical salinity, T degC (IPTS-68; ITS-90 difference is negligible here),
 * p dbar. Check value: S = 40, T = 40, p = 10000 -> 3.255976e-4.
 */
export function nciLapseRate(S, T, p) {
  const ds = S - 35;
  return (((-2.1687e-16 * T + 1.8676e-14) * T - 4.6206e-13) * p + ((2.7759e-12 * T - 1.1351e-10) * ds + ((-5.4481e-14 * T + 8.733e-12) * T - 6.7795e-10) * T + 1.8741e-8)) * p
    + (-4.2393e-8 * T + 1.8932e-6) * ds + ((6.6228e-10 * T - 6.836e-8) * T + 8.5258e-6) * T + 3.5803e-5;
}
/** Potential temperature (degC) of water at (S, T, p) referred to pressure pr: one fourth-order Runge-Kutta step (Fofonoff & Millard 1983). */
export function nciPotentialTemp(S, T, p, pr = 0) {
  const h = pr - p;
  const k1 = h * nciLapseRate(S, T, p);
  const k2 = h * nciLapseRate(S, T + k1 / 2, p + h / 2);
  const k3 = h * nciLapseRate(S, T + k2 / 2, p + h / 2);
  const k4 = h * nciLapseRate(S, T + k3, p + h);
  return T + (k1 + 2 * k2 + 2 * k3 + k4) / 6;
}
/** In-situ temperature at pressure p (dbar) from potential temperature theta (reference 0 dbar): solves nciPotentialTemp(S, T, p, 0) = theta. */
export function nciInSituFromPotential(theta, S, p) {
  if (!(p > 0)) return theta;
  let T = theta;
  for (let i = 0; i < 8; i++) { const e = theta - nciPotentialTemp(S, T, p, 0); T += e; if (Math.abs(e) < 1e-9) break; }
  return T;
}
/** Pressure (dbar) at depth z (m): inverse of the Saunders (1981) relation used by ssp.js depthFromPressure (Newton iteration). */
export function nciPressureFromDepth(z, lat = 30) {
  if (!(z > 0)) return 0;
  const s = Math.sin(lat * Math.PI / 180) ** 2, c1 = (5.92 + 5.25 * s) * 1e-3;
  let p = z / (1 - c1);
  for (let i = 0; i < 6; i++) { const f = depthFromPressure(p, lat) - z, d = (1 - c1) - 4.42e-6 * p; p -= f / d; }
  return p;
}

// ---------- time ----------
/** Decode a CF time value: { iso, ms, note }. Calendars other than standard / gregorian / proleptic_gregorian are returned as raw numbers. */
export function nciDecodeTime(value, units, calendar = '') {
  const m = typeof units === 'string' ? units.match(/^\s*(\w+)\s+since\s+(-?\d+)-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}(?:\.\d*)?))?)?\s*(Z|UTC|[+-]\d{1,2}(?::?\d{2})?)?/i) : null;
  const cal = nciLow(calendar);
  if (!m || !Number.isFinite(value)) return { iso: '', ms: NaN, note: 'time units not understood' };
  if (cal && !['standard', 'gregorian', 'proleptic_gregorian', 'none'].includes(cal)) return { iso: '', ms: NaN, note: `calendar "${calendar}" not decoded (value ${value} ${units})` };
  const unit = nciLow(m[1]);
  const ref = Date.UTC(+m[2], +m[3] - 1, +m[4], +(m[5] || 0), +(m[6] || 0), 0) + Math.round(+(m[7] || 0) * 1000);
  let ms;
  if (/^months?$/.test(unit) || /^years?$/.test(unit)) {
    const months = /^years?$/.test(unit) ? value * 12 : value, whole = Math.floor(months), d = new Date(ref);
    d.setUTCMonth(d.getUTCMonth() + whole);
    const next = new Date(d.getTime()); next.setUTCMonth(next.getUTCMonth() + 1);
    ms = d.getTime() + (months - whole) * (next.getTime() - d.getTime());
  } else {
    const f = /^(seconds?|secs?|s)$/.test(unit) ? 1e3 : /^(minutes?|mins?)$/.test(unit) ? 6e4 : /^(hours?|hrs?|h)$/.test(unit) ? 3.6e6 : /^(days?|d)$/.test(unit) ? 8.64e7 : NaN;
    if (!Number.isFinite(f)) return { iso: '', ms: NaN, note: `time unit "${m[1]}" not understood` };
    ms = ref + value * f;
  }
  const iso = new Date(Math.round(ms)).toISOString().replace('T', ' ').replace(/:\d\d\.\d+Z$|\.\d+Z$|Z$/, '');
  return { iso, ms, note: '' };
}

// ---------- identification ----------
function nciMeta(v) {
  const a = v.attrs;
  return { sn: nciLow(a.standard_name), units: nciLow(a.units), axis: nciLow(a.axis), positive: nciLow(a.positive), ln: typeof a.long_name === 'string' ? a.long_name : '', name: nciLow(v.name) };
}
export function nciScoreLat(v) {
  const m = nciMeta(v);
  if (m.sn === 'latitude') return 10;
  if (NCI_LAT_UNITS.test(m.units)) return 8;
  if (['lat', 'latitude', 'nav_lat', 'lat_rho', 'ylat'].includes(m.name)) return 5;
  if (m.axis === 'y' && /deg/.test(m.units)) return 4;
  /* GMT / GDAL style: x, y coordinates named by long_name ("Latitude") or units "degrees" */
  if (/^lat(itude)?\b/i.test(m.ln) && (!m.units || /deg/.test(m.units))) return 4;
  if (m.name === 'y' && /^deg/.test(m.units)) return 3;
  return 0;
}
export function nciScoreLon(v) {
  const m = nciMeta(v);
  if (m.sn === 'longitude') return 10;
  if (NCI_LON_UNITS.test(m.units)) return 8;
  if (['lon', 'long', 'longitude', 'nav_lon', 'lon_rho', 'xlon'].includes(m.name)) return 5;
  if (m.axis === 'x' && /deg/.test(m.units)) return 4;
  if (/^lon(gitude)?\b/i.test(m.ln) && (!m.units || /deg/.test(m.units))) return 4;
  if (m.name === 'x' && /^deg/.test(m.units)) return 3;
  return 0;
}
export function nciScoreZ(v) {
  const m = nciMeta(v);
  if (['depth', 'sea_water_pressure', 'altitude', 'height', 'depth_below_sea_surface', 'sea_water_pressure_due_to_sea_water'].includes(m.sn)) return 10;
  if (m.axis === 'z') return 7;
  if (['depth', 'deptht', 'depthu', 'depthv', 'lev', 'level', 'z', 'pres', 'pressure', 'pres_adjusted', 'st_ocean', 'zlev', 'depth_below_surface', 'zc', 'z_centre', 'z_center', 'zt', 'z_t', 'nav_lev'].includes(m.name)) return 5;
  if (m.positive === 'up' || m.positive === 'down') return 4;
  return 0;
}
export function nciScoreTime(v) {
  const m = nciMeta(v);
  if (m.sn === 'time') return 10;
  if (NCI_TIME_UNITS.test(m.units)) return m.axis === 't' || ['time', 't', 'juld', 'time_counter'].includes(m.name) ? 9 : 6;
  if (m.axis === 't') return 4;
  return 0;
}
function nciBadStat(v, m) { return NCI_BAD_STAT.test(m.ln) || NCI_BAD_SUFFIX.test(v.name); }
export function nciScoreT(v) {
  const m = nciMeta(v);
  let s = 0, kind = 'in-situ';
  if (m.sn === 'sea_water_temperature') s = 10;
  else if (m.sn === 'sea_water_potential_temperature') { s = 10; kind = 'potential'; }
  else if (m.sn === 'sea_water_conservative_temperature') { s = 10; kind = 'conservative'; }
  else if (['t_an', 'temp_adjusted'].includes(m.name)) s = 9;
  else if (['thetao', 'votemper', 'pottmp', 'ptemp', 'theta'].includes(m.name)) { s = 8; kind = 'potential'; }
  else if (['t_mn', 'temp', 'temperature', 'water_temp', 'tempc', 'sea_water_temperature', 't'].includes(m.name)) s = m.name === 't' ? 3 : 7;
  else if (/temperature/i.test(m.ln) && !/air|skin|brightness|dew/i.test(m.ln)) s = 4;
  if (!s) return null;
  if (/potential/i.test(m.ln) && kind === 'in-situ') kind = 'potential';
  if (/conservative/i.test(m.ln)) kind = 'conservative';
  if (m.units && !/^(deg(ree)?s?[ _]?c(elsius)?|celsius|c|degc|°c|k|kelvin|degrees_celsius|degree_celsius|degrees c)$/.test(m.units)) s -= 5;
  if (nciBadStat(v, m)) s -= 20;
  if (m.name === 't_an' || m.name === 'temp_adjusted') s += 0.5;
  return s > 0 ? { name: v.name, score: s, kind, kelvin: /^(k|kelvin)$/.test(m.units) } : null;
}
export function nciScoreS(v) {
  const m = nciMeta(v);
  let s = 0, kind = 'practical';
  if (m.sn === 'sea_water_salinity' || m.sn === 'sea_water_practical_salinity') s = 10;
  else if (m.sn === 'sea_water_absolute_salinity') { s = 10; kind = 'absolute'; }
  else if (m.sn === 'sea_water_preformed_salinity') { s = 6; kind = 'absolute'; }
  else if (['s_an', 'psal_adjusted'].includes(m.name)) s = 9;
  else if (['so', 'vosaline', 'salinity', 'salt', 'psal', 's_mn', 'sal', 'sss'].includes(m.name)) s = 7;
  else if (/salinity/i.test(m.ln)) s = 4;
  if (!s) return null;
  if (/absolute/i.test(m.ln)) kind = 'absolute';
  if (nciBadStat(v, m)) s -= 20;
  if (m.name === 's_an' || m.name === 'psal_adjusted') s += 0.5;
  return s > 0 ? { name: v.name, score: s, kind } : null;
}
export function nciScoreC(v) {
  const m = nciMeta(v);
  let s = 0;
  if (m.sn === 'sea_water_speed_of_sound') s = 10;
  else if (['sound_speed', 'soundspeed', 'svel', 'sspeed', 'sound_velocity', 'svp', 'c', 'speed_of_sound', 'sound', 'snd', 'soundv'].includes(m.name)) s = m.name === 'c' ? 3 : 7;
  else if (/sound (speed|velocity)|speed of sound/i.test(m.ln)) s = 5;
  if (!s) return null;
  if (m.units && !/^(m\/s|m s-1|m s\^-1|m\.s-1|meters?\/second|metres?\/second|ms-1|m sec-1|m\/sec|ms\^-1)$/.test(m.units)) s -= 4;
  if (nciBadStat(v, m)) s -= 20;
  return s > 0 ? { name: v.name, score: s } : null;
}
const NCI_SN_DOWN = ['sea_floor_depth_below_geoid', 'sea_floor_depth_below_sea_surface', 'sea_floor_depth', 'sea_floor_depth_below_reference_ellipsoid', 'sea_floor_depth_below_mean_sea_level', 'depth', 'sea_floor_depth_below_geopotential_datum'];
const NCI_SN_UP = ['altitude', 'height', 'height_above_reference_ellipsoid', 'height_above_mean_sea_level', 'surface_altitude', 'height_above_geoid', 'bedrock_altitude', 'height_above_sea_floor'];
export function nciScoreBathy(v) {
  const m = nciMeta(v);
  let s = 0, sign = 0, how = '';
  if (NCI_SN_DOWN.includes(m.sn)) { s = 10; sign = 1; how = `standard_name ${m.sn} (depth, positive down)`; }
  else if (NCI_SN_UP.includes(m.sn) && m.sn !== 'height_above_sea_floor') { s = 10; sign = -1; how = `standard_name ${m.sn} (elevation, positive up)`; }
  else if (['elevation', 'elev', 'topo', 'topography', 'altitude'].includes(m.name)) { s = 8; sign = -1; how = `name "${v.name}" (elevation, positive up)`; }
  else if (['bathymetry', 'bathy', 'deptho', 'depth', 'h', 'seafloor', 'bed', 'band1', 'z', 'botz', 'bathy_t', 'ht', 'hraw', 'bottom_depth'].includes(m.name)) { s = ['bathymetry', 'bathy', 'deptho', 'botz'].includes(m.name) ? 8 : 5; how = `name "${v.name}"`; }
  else if (/elevation|bathymetr|topograph|sea ?floor|bottom depth|water depth/i.test(m.ln)) { s = 4; sign = /elevation|topograph/i.test(m.ln) ? -1 : 0; how = `long_name "${m.ln}"`; }
  if (!s) return null;
  if (m.positive === 'up') { sign = -1; how += '; positive = up'; }
  else if (m.positive === 'down') { sign = 1; how += '; positive = down'; }
  if (m.units && !/^(m|meters?|metres?)$/.test(m.units)) s -= 3;
  return s > 0 ? { name: v.name, score: s, sign, how } : null;
}
const nciBest = list => list.filter(Boolean).sort((a, b) => b.score - a.score);

/**
 * Roles of the file's variables: { layout: 'grid'|'profiles'|'curvilinear'|'unknown', lat, lon, z, time (variable names or null), latDim, lonDim,
 * zDim, timeDim, profDim, T: [{name, kind, kelvin}], S: [{name, kind}], c: [{name}], bathy: {name, sign, how} | null, notes: [] }.
 */
export function nciIdentify(fileOrBytes) {
  const file = nciFile(fileOrBytes), notes = [];
  const numeric = file.vars.filter(v => v.type !== 2);
  const pick = (score, filter) => { let best = null, bs = 0; for (const v of numeric) { if (filter && !filter(v)) continue; const s = score(v); if (s > bs) { bs = s; best = v; } } return best; };
  const lat1 = pick(nciScoreLat, v => v.dims.length === 1), lon1 = pick(nciScoreLon, v => v.dims.length === 1 && v !== lat1);
  const lat2 = pick(nciScoreLat, v => v.dims.length === 2), lon2 = pick(nciScoreLon, v => v.dims.length === 2 && v !== lat2);
  const out = { layout: 'unknown', lat: null, lon: null, z: null, time: null, latDim: null, lonDim: null, zDim: null, timeDim: null, profDim: null, T: [], S: [], c: [], bathy: null, notes };
  if (lat1 && lon1 && lat1.dims[0] !== lon1.dims[0]) { out.layout = 'grid'; out.lat = lat1.name; out.lon = lon1.name; out.latDim = lat1.dims[0]; out.lonDim = lon1.dims[0]; }
  else if (lat1 && lon1) { out.layout = 'profiles'; out.lat = lat1.name; out.lon = lon1.name; out.profDim = lat1.dims[0]; }
  else if (lat2 && lon2) { out.layout = 'curvilinear'; out.lat = lat2.name; out.lon = lon2.name; notes.push(`Latitude and longitude are 2-D (${lat2.name}, ${lon2.name}): a curvilinear model grid, not supported yet.`); return out; }
  else { notes.push('No latitude/longitude coordinates found (looked for standard_name latitude/longitude, units degrees_north/east and common names).'); }
  const coordNames = new Set([out.lat, out.lon]);
  if (out.layout === 'grid') {
    const zv = pick(nciScoreZ, v => v.dims.length === 1 && !coordNames.has(v.name) && v.dims[0] !== out.latDim && v.dims[0] !== out.lonDim);
    if (zv) { out.z = zv.name; out.zDim = zv.dims[0]; coordNames.add(zv.name); }
  }
  const tv = pick(nciScoreTime, v => v.dims.length === 1 && !coordNames.has(v.name));
  if (tv) { out.time = tv.name; out.timeDim = tv.dims[0]; coordNames.add(tv.name); }
  const data = numeric.filter(v => !coordNames.has(v.name) && v.dims.length >= 1);
  if (out.layout === 'grid') {
    const onGrid = data.filter(v => v.dims.includes(out.latDim) && v.dims.includes(out.lonDim));
    const withZ = onGrid.filter(v => out.zDim && v.dims.includes(out.zDim));
    out.T = nciBest(withZ.map(nciScoreT)); out.S = nciBest(withZ.map(nciScoreS)); out.c = nciBest(withZ.map(nciScoreC));
    const flat = onGrid.filter(v => !(out.zDim && v.dims.includes(out.zDim)) && v.dims.every(d => d === out.latDim || d === out.lonDim || file.dims.find(q => q.name === d).len <= 1 || d === out.timeDim));
    const b = nciBest(flat.map(nciScoreBathy));
    out.bathy = b.length ? b[0] : null;
    if (!out.z && (onGrid.some(v => nciScoreT(v)) || onGrid.some(v => nciScoreS(v)))) notes.push('Temperature/salinity found but no depth axis: these look like surface fields, not profiles.');
  } else if (out.layout === 'profiles') {
    const rows = data.filter(v => v.dims[0] === out.profDim && v.dims.length === 2);
    out.T = nciBest(rows.map(nciScoreT)); out.S = nciBest(rows.map(nciScoreS)); out.c = nciBest(rows.map(nciScoreC));
    const zs = rows.map(v => ({ v, s: nciScoreZ(v) })).filter(q => q.s > 0).sort((a, b) => b.s - a.s);
    const adj = zs.find(q => nciLow(q.v.name) === 'pres_adjusted');
    if (zs.length) { out.z = zs[0].v.name; out.zDim = zs[0].v.dims[1]; out.zAlt = adj && adj.v.name !== out.z ? adj.v.name : (zs.find(q => q.v !== zs[0].v) || {}).v?.name || null; }
    if (!out.z) { const z1 = pick(nciScoreZ, v => v.dims.length === 1 && !coordNames.has(v.name)); if (z1) { out.z = z1.name; out.zDim = z1.dims[0]; } }
  }
  return out;
}

// ---------- axes ----------
function nciAxis(file, name) { return name ? Array.from(ncRead(file, name).data) : []; }
// Fractional index of x in a monotonic array (ascending or descending); null outside [first, last] by more than tolerance (in index units).
function nciFrac(vals, x, tol = 0.5) {
  const n = vals.length;
  if (!n) return null;
  if (n === 1) return Math.abs(x - vals[0]) <= tol * 1 ? 0 : null;
  const asc = vals[n - 1] >= vals[0], a = asc ? vals : null;
  const val = i => (a ? vals[i] : vals[n - 1 - i]);
  let lo = 0, hi = n - 1;
  if (x < val(0)) { const f = (x - val(0)) / (val(1) - val(0)); if (f < -tol) return null; return asc ? 0 : n - 1; }
  if (x > val(n - 1)) { const f = (x - val(n - 1)) / (val(n - 1) - val(n - 2)); if (f > tol) return null; return asc ? n - 1 : 0; }
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (val(m) <= x) lo = m; else hi = m; }
  const f = lo + (x - val(lo)) / (val(hi) - val(lo) || 1);
  return asc ? f : n - 1 - f;
}
/** Longitude axis facts: { min, max, step, periodic (covers 360 degrees), convention '0-360' | '-180-180' }. */
export function nciLonInfo(lons) {
  const n = lons.length;
  let mn = Infinity, mx = -Infinity; for (const v of lons) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const step = n > 1 ? Math.abs(lons[n - 1] - lons[0]) / (n - 1) : 0;
  return { min: mn, max: mx, step, periodic: n > 2 && (mx - mn) + step >= 359.999, convention: mx > 180.0001 ? '0-360' : '-180-180' };
}
/** A longitude moved into the grid's own range [min, min + 360). */
export function nciLonToGrid(lon, info) { return info.min + ((((lon - info.min) % 360) + 360) % 360); }
const nciLon180 = l => ((((l + 180) % 360) + 360) % 360) - 180;
// Bracketing grid indices and weights along longitude, with the 0/360 seam for global grids. Returns { j0, j1, t } or null.
function nciLonBracket(lons, info, lon) {
  const n = lons.length, x = nciLonToGrid(lon, info), asc = lons[n - 1] >= lons[0];
  if (info.periodic && asc && x > info.max) { const t = (x - lons[n - 1]) / (lons[0] + 360 - lons[n - 1]); return { j0: n - 1, j1: 0, t }; }
  const f = nciFrac(lons, x);
  if (f == null) return null;
  const j0 = Math.min(n - 1, Math.floor(f)), j1 = Math.min(n - 1, j0 + 1);
  return { j0, j1, t: f - j0 };
}
function nciLatBracket(lats, lat) {
  const f = nciFrac(lats, lat);
  if (f == null) return null;
  const i0 = Math.min(lats.length - 1, Math.floor(f)), i1 = Math.min(lats.length - 1, i0 + 1);
  return { i0, i1, t: f - i0 };
}
function nciRange(vals) { let a = Infinity, b = -Infinity; for (const v of vals) { if (v < a) a = v; if (v > b) b = v; } return [a, b]; }

// Depth axis in metres positive down from a z variable's values (positive up / altitude negated; pressure converted with Saunders at lat).
function nciDepthsFrom(v, vals, lat, notes) {
  const m = nciMeta(v);
  const isP = /^(dbar|decibars?|db)$/.test(m.units) || m.sn.startsWith('sea_water_pressure') || (['pres', 'pressure', 'pres_adjusted'].includes(m.name) && !m.units);
  if (isP) { notes.push(`Depth from pressure (${v.name}, dbar) with the Saunders (1981) relation at ${lat.toFixed(1)} degrees latitude.`); return vals.map(p => depthFromPressure(p, lat)); }
  let f = 1;
  if (/^(km|kilomet(er|re)s?)$/.test(m.units)) f = 1000; else if (/^(cm|centimet(er|re)s?)$/.test(m.units)) f = 0.01;
  const up = m.positive === 'up' || m.sn === 'altitude' || m.sn === 'height';
  if (up) notes.push(`Depth axis ${v.name} is positive up: negated.`);
  /* no "positive" attribute and every level at or below zero (some model files store depths as negative heights): treated as positive up */
  if (!up && m.positive !== 'down' && vals.length > 1 && vals.every(z => !(z > 0)) && vals.some(z => z < 0)) {
    notes.push(`Depth axis ${v.name} has only negative values and no "positive" attribute: read as height (positive up) and negated.`);
    return vals.map(z => (0 - z) * f);
  }
  if (!m.units) notes.push(`Depth axis ${v.name} has no units: metres assumed.`);
  return vals.map(z => (up ? 0 - z : z) * f);
}

// ---------- profile ----------
function nciColumn(file, name, fixed, zDim) {
  const v = ncVar(file, name), sel = {};
  for (const d of v.dims) {
    if (d === zDim) continue;
    if (d in fixed) sel[d] = fixed[d]; else sel[d] = 0;
  }
  return Array.from(ncRead(file, name, sel).data);
}
function nciFinishProfile(base, raw, lat, notes) {
  const { z, T, S, c, tKind, kelvin, sKind } = raw;
  const n = z.length, out = { z: [], T: [], S: [], c: [], cFile: [], Traw: [] };
  let assumedS = false, converted = false, maxDT = 0;
  const order = z.map((_, i) => i).filter(i => Number.isFinite(z[i])).sort((a, b) => z[a] - z[b]);
  let lastZ = -Infinity;
  for (const i of order) {
    let t = T ? T[i] : NaN, s = S ? S[i] : NaN;
    const cf = c ? c[i] : NaN;
    if (!Number.isFinite(t) && !Number.isFinite(cf)) continue;
    if (z[i] <= lastZ) continue;
    if (Number.isFinite(t) && kelvin) t -= 273.15;
    if (!Number.isFinite(s)) { s = 35; assumedS = true; } else if (sKind === 'absolute') s *= NCI_SA_TO_SP;
    const traw = t;
    if (Number.isFinite(t) && (tKind === 'potential' || tKind === 'conservative') && raw.convert !== false) {
      const tin = nciInSituFromPotential(t, s, nciPressureFromDepth(Math.max(0, z[i]), lat));
      maxDT = Math.max(maxDT, Math.abs(tin - t)); t = tin; converted = true;
    }
    if (!Number.isFinite(t)) t = temperatureForSpeed(cf, s, Math.max(0, z[i]));
    lastZ = z[i];
    out.z.push(z[i]); out.T.push(t); out.S.push(s); out.Traw.push(traw); out.cFile.push(cf); out.c.push(soundSpeed(t, s, Math.max(0, z[i])));
  }
  if (kelvin) notes.push('Temperature in kelvin: converted to degrees Celsius.');
  if (converted) notes.push(`Temperature is ${tKind === 'conservative' ? 'CONSERVATIVE (treated as potential temperature; TEOS-10 would differ by up to ~0.1 degC in most of the ocean)' : 'POTENTIAL'} temperature: converted to in-situ for the Mackenzie sound speed (Fofonoff & Millard 1983 lapse rate, pressure from depth by Saunders 1981); largest change ${maxDT.toFixed(3)} degC.`);
  if (sKind === 'absolute') notes.push('Salinity is ABSOLUTE salinity (g/kg): converted to practical salinity as SA x 35/35.16504 (reference composition; anomaly ignored, sound speed error < 0.05 m/s).');
  if (assumedS) notes.push('No salinity at some or all levels: 35 assumed there.');
  if (!T) notes.push('Sound speed only: temperature inferred at the assumed salinity so the model reproduces the file sound speed.');
  if (out.T.some(t => t < -2 || t > 30) || out.S.some(s => s < 25 || s > 40) || out.z.some(q => q > 8000)) notes.push('Some levels lie outside the Mackenzie (1981) validity range (T -2..30 degC, S 25..40, depth 0..8000 m).');
  const hasC = out.cFile.some(Number.isFinite);
  if (hasC && T) { let d = 0; for (let i = 0; i < out.c.length; i++) if (Number.isFinite(out.cFile[i])) d = Math.max(d, Math.abs(out.c[i] - out.cFile[i])); notes.push(`The file also gives sound speed: largest difference from Mackenzie on its T/S ${d.toFixed(2)} m/s (the app uses Mackenzie).`); }
  if (!hasC) delete out.cFile;
  if (out.z.length < 2) notes.push('Fewer than two valid levels at this position.');
  const points = out.z.map((zz, i) => ({ z: zz, T: out.T[i], S: out.S[i], c: out.c[i] }));
  return { ...base, ...out, points, maxDepth: out.z.length ? out.z[out.z.length - 1] : 0, tKind, notes, qc: notes.map(text => ({ level: /not |outside|fewer|assumed|POTENTIAL|CONSERVATIVE|ABSOLUTE/.test(text) ? 'warn' : 'info', text })), assumed: assumedS ? { salinity: 35 } : {} };
}

/**
 * Depth profile at (lat, lon): { z[], T[] (in-situ degC), S[] (practical), c[] (Mackenzie, the app's own soundSpeed), cFile[]?, Traw[], points[] (the
 * ssp.js profile shape, so toNodes and the SSP panel accept it), lat, lon (asked), gridLat, gridLon, distanceM (asked to grid point used), method,
 * timeIndex, time, source, vars, notes[], qc[] }.
 * Grid files: opts.method 'bilinear' (default) or 'nearest'; levels are kept where the nearest wet column has data (internal gaps skipped, the profile
 * ends at its deepest valid level); bilinear uses the corners valid at each level with renormalised weights; if the nearest column is dry (land) the
 * nearest wet column within opts.searchCells (default 2) cells is used. Profile files: the nearest cast (or opts.profileIndex), QC flags 3, 4, 9 dropped.
 * opts.T / opts.S / opts.c / opts.z override the identified variable names; opts.convertPotential false keeps potential temperature as is.
 */
export function nciProfileAt(fileOrBytes, lat, lon, timeIndex = 0, opts = {}) {
  /* opts.ctx (any object, reused across calls on the same file): caches the identification, the axes and the columns read (gridded import) */
  const file = nciFile(fileOrBytes), C = opts.ctx || null, id = C ? C.id || (C.id = nciIdentify(file)) : nciIdentify(file), notes = [];
  const Tn = opts.T || (id.T[0] && id.T[0].name), Sn = opts.S || (id.S[0] && id.S[0].name), Cn = opts.c || (id.c[0] && id.c[0].name);
  if (!Tn && !Cn) throw new NcError('NO_VARIABLE', `No temperature or sound-speed variable found in ${file.name || 'the file'}. ${id.notes.join(' ')}`);
  const Tinfo = id.T.find(q => q.name === Tn) || (Tn ? nciScoreT(ncVar(file, Tn)) || { name: Tn, kind: 'in-situ' } : null);
  const Sinfo = id.S.find(q => q.name === Sn) || (Sn ? nciScoreS(ncVar(file, Sn)) || { name: Sn, kind: 'practical' } : null);
  const src = `${file.name || 'NetCDF file'} (${file.formatLabel})`;
  if (id.layout === 'profiles') return nciCastProfile(file, id, lat, lon, opts, { Tn, Sn, Cn, Tinfo, Sinfo, src, notes });
  if (id.layout !== 'grid') throw new NcError('NO_VARIABLE', `Cannot locate positions in this file: ${id.notes.join(' ')}`);
  const zName = opts.z || id.z;
  if (!zName) throw new NcError('NO_VARIABLE', 'No depth axis found: the temperature/salinity fields are not profiles.');
  const zv = ncVar(file, zName), zDim = zv.dims[0];
  const ax = C && C.ax ? C.ax : { lats: nciAxis(file, id.lat), lons: nciAxis(file, id.lon) }; if (C) C.ax = ax;
  const lats = ax.lats, lons = ax.lons, li = nciLonInfo(lons);
  const nT = id.timeDim ? (file.dims.find(d => d.name === id.timeDim) || { len: 1 }).len : 1;
  const tDimLen = id.timeDim ? (file.dims.find(d => d.name === id.timeDim).isRecord ? file.numrecs : nT) : 1;
  if (!(Number.isInteger(timeIndex) && timeIndex >= 0 && timeIndex < Math.max(1, tDimLen))) throw new NcError('BAD_SELECTION', `Time index ${timeIndex} out of range (the file has ${tDimLen} time steps).`);
  const la = nciLatBracket(lats, lat), lo = nciLonBracket(lons, li, lon);
  if (!la || !lo) {
    const [a, b] = nciRange(lats);
    throw new NcError('OUTSIDE', `Position ${lat.toFixed(3)}, ${lon.toFixed(3)} is outside the file's grid (latitude ${a}..${b}, longitude ${li.min}..${li.max}${li.periodic ? ', global' : ''}).`);
  }
  const zvals = nciDepthsFrom(zv, Array.from(ncRead(file, zName).data), lat, notes);
  const cache = C ? C.cols || (C.cols = new Map()) : new Map(), here = new Map();
  const col = (i, j) => {
    const key = timeIndex + ':' + i + ',' + j;
    if (here.has(key)) return here.get(key);
    if (cache.has(key)) { const r = { ...cache.get(key) }; r.dist = distanceBearing(lat, lon, lats[i], lons[j]).dist; here.set(key, r); return r; }
    const fixed = { [id.latDim]: i, [id.lonDim]: j };
    if (id.timeDim) fixed[id.timeDim] = timeIndex;
    const r = { i, j, T: Tn ? nciColumn(file, Tn, fixed, zDim) : null, S: Sn ? nciColumn(file, Sn, fixed, zDim) : null, c: Cn ? nciColumn(file, Cn, fixed, zDim) : null };
    r.ok = k => Number.isFinite(r.T ? r.T[k] : r.c[k]);
    r.any = zvals.some((_, k) => r.ok(k));
    r.dist = distanceBearing(lat, lon, lats[i], lons[j]).dist;
    cache.set(key, r); here.set(key, r); if (cache.size > 20000) cache.clear(); return r;
  };
  const W = [[la.i0, lo.j0, (1 - la.t) * (1 - lo.t)], [la.i0, lo.j1, (1 - la.t) * lo.t], [la.i1, lo.j0, la.t * (1 - lo.t)], [la.i1, lo.j1, la.t * lo.t]];
  const merged = new Map(); for (const [i, j, w] of W) { const k = i + ',' + j; merged.set(k, (merged.get(k) || 0) + w); }
  let corners = [...merged.keys()].map(k => { const [i, j] = k.split(',').map(Number); return { c: col(i, j), w: merged.get(k) }; });
  let method = opts.method === 'nearest' ? 'nearest' : 'bilinear';
  let near = corners.reduce((a, b) => (b.c.dist < a.c.dist ? b : a)).c;
  if (!near.any) {
    const R = opts.searchCells ?? 2, cands = [];
    for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) {
      const i = near.i + di; let j = near.j + dj;
      if (i < 0 || i >= lats.length) continue;
      if (j < 0 || j >= lons.length) { if (!li.periodic) continue; j = (j + lons.length) % lons.length; }
      cands.push(col(i, j));
    }
    const wet = cands.filter(q => q.any).sort((a, b) => a.dist - b.dist);
    if (!wet.length) throw new NcError('NO_DATA', `No valid water column within ${R} grid cells of ${lat.toFixed(3)}, ${lon.toFixed(3)} (land or outside the data).`);
    near = wet[0]; method = 'nearest'; corners = [{ c: near, w: 1 }];
    notes.push(`The grid point nearest the position is dry (land/no data): the nearest wet grid point ${(near.dist / 1852).toFixed(1)} nm away is used.`);
  }
  if (method === 'nearest') corners = [{ c: near, w: 1 }];
  const z = [], T = Tn ? [] : null, S = Sn ? [] : null, c = Cn ? [] : null;
  let partial = 0, skipped = 0, deepest = -1;
  zvals.forEach((_, k) => { if (near.ok(k)) deepest = k; });
  for (let k = 0; k <= deepest; k++) {
    if (!near.ok(k)) { skipped++; continue; }
    const acc = arr => {
      let s = 0, w = 0;
      for (const q of corners) { const v = q.c[arr] ? q.c[arr][k] : NaN; if (Number.isFinite(v) && q.c.ok(k)) { s += q.w * v; w += q.w; } }
      return w > 0 ? s / w : NaN;
    };
    if (corners.length > 1 && corners.some(q => !q.c.ok(k))) partial++;
    z.push(zvals[k]);
    if (T) T.push(acc('T'));
    if (S) S.push(acc('S'));
    if (c) c.push(acc('c'));
  }
  if (skipped) notes.push(`${skipped} missing level${skipped === 1 ? '' : 's'} inside the column skipped (interpolated across by the model).`);
  if (partial) notes.push(`${partial} level${partial === 1 ? '' : 's'} near the bottom or a coast used fewer than four grid points (weights renormalised).`);
  const tv = id.time ? ncVar(file, id.time) : null;
  let time = '';
  if (tv) { const tval = ncRead(file, id.time, { [id.timeDim]: timeIndex }).data[0], d = nciDecodeTime(tval, tv.attrs.units, tv.attrs.calendar); time = d.iso || d.note; if (/^months since/i.test(tv.attrs.units || '')) notes.push('Time axis in months: probably a monthly climatology (an average, not a particular day).'); }
  notes.unshift(`${method === 'bilinear' ? 'Bilinear between the surrounding grid points' : 'Nearest grid point'}; nearest point ${lats[near.i].toFixed(3)}, ${nciLon180(lons[near.j]).toFixed(3)} (${(near.dist / 1852).toFixed(2)} nm away). Variables: ${[Tn && `T=${Tn}`, Sn && `S=${Sn}`, Cn && `c=${Cn}`, `z=${zName}`].filter(Boolean).join(', ')}.`);
  const base = { name: `${file.name || 'NetCDF'} @ ${lat.toFixed(3)}, ${lon.toFixed(3)}`, format: 'NetCDF ' + (file.formatLabel || ''), lat, lon, gridLat: lats[near.i], gridLon: nciLon180(lons[near.j]),
    distanceM: near.dist, method, timeIndex, time, source: src, vars: { T: Tn || null, S: Sn || null, c: Cn || null, z: zName }, gridIndex: { i: near.i, j: near.j } };
  return nciFinishProfile(base, { z, T, S, c, tKind: Tinfo ? Tinfo.kind : 'in-situ', kelvin: !!(Tinfo && Tinfo.kelvin), sKind: Sinfo ? Sinfo.kind : 'practical', convert: opts.convertPotential }, lat, notes);
}
// Argo-style cast files: one row per cast along id.profDim.
function nciCastProfile(file, id, lat, lon, opts, ctx) {
  const { Tinfo, Sinfo, src, notes } = ctx;
  const lats = nciAxis(file, id.lat), lons = nciAxis(file, id.lon), P = id.profDim;
  let p = opts.profileIndex, best = Infinity;
  if (p == null) lats.forEach((a, k) => { if (!Number.isFinite(a) || !Number.isFinite(lons[k])) return; const d = distanceBearing(lat, lon, a, lons[k]).dist; if (d < best) { best = d; p = k; } });
  if (p == null || p < 0 || p >= lats.length) throw new NcError('NO_DATA', 'No cast with a valid position.');
  const dist = distanceBearing(lat, lon, lats[p], lons[p]).dist;
  const row = name => (name ? Array.from(ncRead(file, name, { [P]: p }).data) : null);
  const qcRow = name => { const q = file.vars.find(v => v.name === name + '_QC' && v.type === 2 && v.dims[0] === P); return q ? ncReadText(file, q.name, { [P]: [p, 1] })[0] || '' : null; };
  const applyQc = (vals, name) => { const q = qcRow(name); if (!q || !vals) return 0; let n = 0; for (let k = 0; k < vals.length; k++) if ('349'.includes(q[k] || '0') && q[k] !== undefined && q[k] !== ' ' && Number.isFinite(vals[k])) { vals[k] = NaN; n++; } return n; };
  const choose = (list, forced) => {
    const names = forced ? [forced] : list.map(q => q.name);
    for (const n of names) { const r = row(n); if (r && r.filter(Number.isFinite).length >= 2) return { name: n, vals: r }; }
    return names.length ? { name: names[0], vals: row(names[0]) } : { name: null, vals: null };
  };
  const t = choose(id.T, opts.T), s = choose(id.S, opts.S), c = choose(id.c, opts.c);
  let zName = opts.z || id.z, zr = zName ? row(zName) : null;
  if (id.zAlt && /_adjusted$/i.test(id.zAlt) && !opts.z) { const za = row(id.zAlt); if (za && za.filter(Number.isFinite).length >= 2) { zName = id.zAlt; zr = za; } }
  if (!zr) throw new NcError('NO_VARIABLE', 'No depth or pressure variable for the casts.');
  let flagged = 0; for (const q of [[t.vals, t.name], [s.vals, s.name], [c.vals, c.name], [zr, zName]]) flagged += applyQc(q[0], q[1]);
  if (flagged) notes.push(`${flagged} value${flagged === 1 ? '' : 's'} with QC flag 3, 4 or 9 (bad / probably bad / missing) dropped.`);
  const z = nciDepthsFrom(ncVar(file, zName), zr, lats[p], notes);
  const tvar = id.time ? ncVar(file, id.time) : null;
  let time = '';
  if (tvar && tvar.dims[0] === P) { const d = nciDecodeTime(ncRead(file, id.time, { [P]: p }).data[0], tvar.attrs.units, tvar.attrs.calendar); time = d.iso || d.note; }
  notes.unshift(`Cast ${p + 1} of ${lats.length} at ${lats[p].toFixed(3)}, ${lons[p].toFixed(3)} (${(dist / 1852).toFixed(1)} nm from the position asked). Variables: ${[t.name && `T=${t.name}`, s.name && `S=${s.name}`, c.name && `c=${c.name}`, `z=${zName}`].filter(Boolean).join(', ')}.`);
  const tk = t.name ? (id.T.find(q => q.name === t.name) || Tinfo || { kind: 'in-situ' }) : null, sk = s.name ? (id.S.find(q => q.name === s.name) || Sinfo || { kind: 'practical' }) : null;
  const base = { name: `${file.name || 'NetCDF'} cast ${p + 1}`, format: 'NetCDF ' + (file.formatLabel || ''), lat, lon, gridLat: lats[p], gridLon: lons[p], distanceM: dist, method: 'cast',
    timeIndex: null, profileIndex: p, time, source: src, vars: { T: t.name, S: s.name, c: c.name, z: zName } };
  return nciFinishProfile(base, { z, T: t.vals, S: s.vals, c: c.vals, tKind: tk ? tk.kind : 'in-situ', kelvin: !!(tk && tk.kelvin), sKind: sk ? sk.kind : 'practical', convert: opts.convertPotential }, lats[p], notes);
}

// ---------- profile -> app ocean ----------
/**
 * The app's control-point ocean (DEFAULT_OCEAN in 'points' mode, nodes [{ z, T, S }]) from a profile, through ssp.js toNodes (surface extension,
 * extension below the last level with constant T and S, Douglas-Peucker thinning to opts.tolerance m/s, at most opts.maxNodes).
 * Returns { ocean, notes, maxErr (m/s, nodes vs source sound speed) }. opts.maxDepth: water depth to extend to.
 */
export function nciToOceanReport(profile, opts = {}) {
  const pts = (profile.points || profile.z.map((z, i) => ({ z, T: profile.T[i], S: profile.S[i] }))).map(q => ({ z: Math.max(0, q.z), T: q.T, S: q.S }));
  const r = toNodes({ points: pts }, { maxDepth: opts.maxDepth || 0, tolerance: opts.tolerance ?? 0.15, maxNodes: opts.maxNodes ?? 40 });
  const ocean = { ...DEFAULT_OCEAN, mode: 'points', nodes: r.nodes, features: DEFAULT_OCEAN.features.map(f => ({ ...f })) };
  return { ocean, notes: r.notes, maxErr: r.maxErr };
}
/** Ocean object only (see nciToOceanReport). Feed it to buildEnvironment({ ocean }) or the app state's ocean: no engine change needed. */
export function nciToOcean(profile, opts = {}) { return nciToOceanReport(profile, opts).ocean; }

// ---------- bathymetry grids ----------
// Index list along an axis for values inside [a, b] (axis order kept), then every stride-th; grouped into runs readable as one strided hyperslab.
function nciRuns(idx) {
  const runs = [];
  for (const k of idx) {
    const r = runs[runs.length - 1];
    if (r && r.count === 1 && Math.abs(k - r.first) > 0) { r.step = k - r.first; r.count = 2; r.last = k; continue; }
    if (r && r.count > 1 && k - r.last === r.step) { r.count++; r.last = k; continue; }
    runs.push({ first: k, last: k, count: 1, step: 0 });
  }
  return runs.map(r => { const asc = r.step >= 0; return { start: asc ? r.first : r.last, count: r.count, stride: Math.max(1, Math.abs(r.step)), reversed: !asc }; });
}
/**
 * v85: the sign that turns a seabed variable's values into depths (positive down). declared: +1 depth / -1 elevation / 0 unknown (from the
 * metadata); med: the median of its values. Unknown: from the data. Declared depth but the values are mostly negative: they are heights below sea
 * level (ocean models such as SHOC / eReefs write botz that way under standard_name "depth"), so -1. Declared elevation is kept.
 */
export function nciBathySign(declared, med) {
  if (!Number.isFinite(med)) return declared || 1;
  if (!declared) return med < 0 ? -1 : 1;
  return declared > 0 && med < 0 ? -1 : declared;
}
// Median of a strided sample of a variable (to guess the sign convention of an ambiguous bathymetry variable).
function nciSampleMedian(file, v, fixed) {
  const sel = {};
  for (let k = 0; k < v.dims.length; k++) { const d = v.dims[k]; if (d in fixed) sel[d] = fixed[d]; else { const len = v.shape[k]; sel[d] = [0, Math.min(len, 100), Math.max(1, Math.floor(len / 100))]; } }
  const a = Array.from(ncRead(file, v.name, sel).data).filter(Number.isFinite).sort((x, y) => x - y);
  return a.length ? a[a.length >> 1] : NaN;
}
/**
 * Regular bathymetry grid for a latitude/longitude box: { lat0, lon0 (first cell centre, lon in -180..180), dLat, dLon (> 0, degrees), nLat, nLon,
 * depth Float32Array (row-major, row 0 = southern-most, metres positive down, land and no-data NaN), varName, sign, notes, source, stride }.
 * latRange, lonRange: [min, max] degrees; lonRange may cross the antimeridian ([170, -170]) or use 0..360. stride: keep every stride-th cell (read
 * lazily as a strided hyperslab); opts.average true averages stride x stride blocks instead (wet cells only; NaN when most of the block is land).
 * opts.var overrides the variable, opts.sign (+1 depth / -1 elevation) the sign, opts.timeIndex picks a time step, opts.maxCells caps the size.
 */
export function nciBathyGrid(fileOrBytes, latRange, lonRange, stride = 1, opts = {}) {
  const file = nciFile(fileOrBytes), id = nciIdentify(file), notes = [];
  if (id.layout !== 'grid') throw new NcError('NO_VARIABLE', `Not a latitude/longitude grid. ${id.notes.join(' ')}`);
  const bname = opts.var || (id.bathy && id.bathy.name);
  if (!bname) throw new NcError('NO_VARIABLE', `No bathymetry/elevation variable found in ${file.name || 'the file'} (looked for sea_floor_depth / altitude standard names and names such as elevation, z, depth, bathymetry, Band1).`);
  const bv = ncVar(file, bname), info = (id.bathy && id.bathy.name === bname) ? id.bathy : (nciScoreBathy(bv) || { sign: 0, how: `variable "${bname}"` });
  const fixed = {};
  for (let k = 0; k < bv.dims.length; k++) { const d = bv.dims[k]; if (d !== id.latDim && d !== id.lonDim) fixed[d] = d === id.timeDim ? (opts.timeIndex || 0) : 0; }
  let sign = opts.sign || info.sign, how = info.how;
  if (!opts.sign && sign >= 0) {
    const med = nciSampleMedian(file, bv, fixed);
    if (!sign) {
      sign = nciBathySign(0, med);
      how += `; sign not stated, guessed from the data (median ${Number.isFinite(med) ? med.toFixed(0) : '?'} m: ${sign < 0 ? 'mostly negative, so elevation positive up' : 'mostly positive, so depth positive down'}): CONFIRM`;
    } else if (nciBathySign(sign, med) < 0) { sign = -1; how += `; but its values are mostly negative (median ${med.toFixed(0)} m): heights below sea level, as ocean models write them, so depth = minus the value`; }
  }
  notes.push(`Bathymetry from ${bname}: ${how}.`);
  const lats = nciAxis(file, id.lat), lons = nciAxis(file, id.lon), li = nciLonInfo(lons);
  const st = Math.max(1, Math.floor(stride)), avg = !!opts.average && st > 1, step = avg ? 1 : st;
  const [la0, la1] = [Math.min(latRange[0], latRange[1]), Math.max(latRange[0], latRange[1])];
  const eps = 1e-9;
  let latIdx = lats.map((v, i) => i).filter(i => lats[i] >= la0 - eps && lats[i] <= la1 + eps).sort((a, b) => lats[a] - lats[b]);
  let W = lonRange[0], E = lonRange[1];
  if (E < W) E += 360;
  if (E - W >= 360) { E = W + 360 - 1e-9; }
  const x0 = nciLonToGrid(W, li), x1 = x0 + (E - W);
  const lonIdx = [], lonVal = [];
  const order = lons.map((v, j) => j).sort((a, b) => lons[a] - lons[b]);
  for (const j of order) if (lons[j] >= x0 - eps && lons[j] <= x1 + eps) { lonIdx.push(j); lonVal.push(lons[j]); }
  for (const j of order) if (lons[j] + 360 >= x0 - eps && lons[j] + 360 <= x1 + eps && !(lons[j] >= x0 - eps && lons[j] <= x1 + eps)) { lonIdx.push(j); lonVal.push(lons[j] + 360); }
  for (const j of order) if (lons[j] - 360 >= x0 - eps && lons[j] - 360 <= x1 + eps) { lonIdx.unshift(j); lonVal.unshift(lons[j] - 360); }
  if (!latIdx.length || !lonIdx.length) throw new NcError('OUTSIDE', `The box ${la0}..${la1} N, ${lonRange[0]}..${lonRange[1]} E holds no grid points (grid ${nciRange(lats).join('..')} N, ${li.min}..${li.max} E).`);
  if (x1 > li.max + li.step && !li.periodic) notes.push('The box extends east of the grid: cut at its edge.');
  const latSel = latIdx.filter((_, k) => k % step === 0), lonSelK = lonIdx.map((_, k) => k).filter(k => k % step === 0);
  const lonSel = lonSelK.map(k => lonIdx[k]), lonSelVal = lonSelK.map(k => lonVal[k]);
  const nLat = avg ? Math.ceil(latSel.length / st) : latSel.length, nLon = avg ? Math.ceil(lonSel.length / st) : lonSel.length;
  const maxCells = opts.maxCells ?? 4e6;
  if (latSel.length * lonSel.length > maxCells) throw new NcError('TOO_BIG', `The box holds ${latSel.length} x ${lonSel.length} cells (limit ${maxCells}): use a smaller box or a stride of ${Math.ceil(Math.sqrt(latSel.length * lonSel.length / maxCells))} or more.`);
  // Read: one strided hyperslab per (lat run, lon run).
  const full = new Float32Array(latSel.length * lonSel.length).fill(NaN);
  const latRuns = nciRuns(latSel), lonRuns = nciRuns(lonSel);
  const latDimK = bv.dims.indexOf(id.latDim), lonDimK = bv.dims.indexOf(id.lonDim);
  let r0 = 0;
  for (const lr of latRuns) {
    let c0 = 0;
    for (const cr of lonRuns) {
      const sel = { ...fixed, [id.latDim]: [lr.start, lr.count, lr.stride], [id.lonDim]: [cr.start, cr.count, cr.stride] };
      const d = ncRead(file, bname, sel).data, latFirst = latDimK < lonDimK;
      for (let a = 0; a < lr.count; a++) for (let b = 0; b < cr.count; b++) {
        const v = latFirst ? d[a * cr.count + b] : d[b * lr.count + a];
        const row = r0 + (lr.reversed ? lr.count - 1 - a : a), colm = c0 + (cr.reversed ? cr.count - 1 - b : b);
        const depth = sign * v;
        full[row * lonSel.length + colm] = Number.isFinite(depth) && depth > 0 ? depth : NaN;
      }
      c0 += cr.count;
    }
    r0 += lr.count;
  }
  let depth = full, latC = latSel.map(i => lats[i]), lonC = lonSelVal;
  if (avg) {
    depth = new Float32Array(nLat * nLon);
    const nl = lonSel.length;
    for (let I = 0; I < nLat; I++) for (let J = 0; J < nLon; J++) {
      let s = 0, n = 0, tot = 0;
      for (let a = I * st; a < Math.min(latSel.length, (I + 1) * st); a++) for (let b = J * st; b < Math.min(nl, (J + 1) * st); b++) { tot++; const v = full[a * nl + b]; if (Number.isFinite(v)) { s += v; n++; } }
      depth[I * nLon + J] = n * 2 > tot ? s / n : NaN;
    }
    const mean = (arr, k) => { const sl = arr.slice(k * st, (k + 1) * st); return sl.reduce((x, y) => x + y, 0) / sl.length; };
    latC = Array.from({ length: nLat }, (_, I) => mean(latC, I)); lonC = Array.from({ length: nLon }, (_, J) => mean(lonC, J));
    notes.push(`Averaged over ${st} x ${st} blocks (wet cells only; a block more than half land is land).`);
  } else if (st > 1) notes.push(`Every ${st}th cell kept (no averaging: small features between kept cells are lost).`);
  const dLat = nLat > 1 ? (latC[nLat - 1] - latC[0]) / (nLat - 1) : (lats.length > 1 ? Math.abs(lats[1] - lats[0]) * st : 0);
  const dLon = nLon > 1 ? (lonC[nLon - 1] - lonC[0]) / (nLon - 1) : (li.step * st);
  const irr = (vals, d) => vals.some((v, k) => k > 0 && Math.abs(vals[k] - vals[k - 1] - d) > 0.01 * Math.abs(d));
  if ((nLat > 2 && irr(latC, dLat)) || (nLon > 2 && irr(lonC, dLon))) notes.push('Grid spacing is not uniform: treated as regular (positions may be off by part of a cell).');
  let land = 0; for (const v of depth) if (!Number.isFinite(v)) land++;
  if (land) notes.push(`${land} of ${depth.length} cells are land or no data (NaN).`);
  const cellKm = Math.abs(dLat) * 111.2;
  notes.push(`${nLat} x ${nLon} cells, about ${(cellKm * 1000 / 1852).toFixed(2)} nm (${(cellKm * 1000).toFixed(0)} m) north-south per cell.`);
  return { lat0: latC[0], lon0: nciLon180(lonC[0]), dLat, dLon, nLat, nLon, depth, varName: bname, sign, stride: st, averaged: avg, units: 'm',
    source: `${file.name || 'NetCDF file'} (${file.formatLabel}) variable ${bname}`, notes };
}
/** Depth (m, positive down; NaN on land or outside) at (lat, lon) from a grid of nciBathyGrid: bilinear when all four cells are wet, else nearest cell. */
export function nciGridDepthAt(g, lat, lon) {
  const fi = (lat - g.lat0) / (g.dLat || 1), x = g.lon0 + ((((lon - g.lon0) % 360) + 360) % 360), fj = (x - g.lon0) / (g.dLon || 1);
  if (fi < -0.5 || fj < -0.5 || fi > g.nLat - 0.5 || fj > g.nLon - 0.5) return NaN;
  const i0 = Math.max(0, Math.min(g.nLat - 1, Math.floor(fi))), j0 = Math.max(0, Math.min(g.nLon - 1, Math.floor(fj)));
  const i1 = Math.min(g.nLat - 1, i0 + 1), j1 = Math.min(g.nLon - 1, j0 + 1), ti = Math.max(0, Math.min(1, fi - i0)), tj = Math.max(0, Math.min(1, fj - j0));
  const a = g.depth[i0 * g.nLon + j0], b = g.depth[i0 * g.nLon + j1], c = g.depth[i1 * g.nLon + j0], d = g.depth[i1 * g.nLon + j1];
  if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d)) return (a * (1 - tj) + b * tj) * (1 - ti) + (c * (1 - tj) + d * tj) * ti;
  const ni = Math.round(Math.max(0, Math.min(g.nLat - 1, fi))), nj = Math.round(Math.max(0, Math.min(g.nLon - 1, fj)));
  return g.depth[ni * g.nLon + nj];
}
/**
 * The grid seen in the app's map plane (CONTRIBUTING rule 7: x east, y north, metres, azimuthal equidistant about the area centre, common/geo.js).
 * origin: { lat0, lon0 } (an area object works). Returns { depthAt(x, y), latLonOf(x, y), xyOf(lat, lon), bounds { xMin, xMax, yMin, yMax } of the
 * grid's corners, raster(halfSizeM, cellM) -> { x0, y0, dx, nx, ny, depth Float32Array (row 0 = south) } }.
 */
export function nciGridToPlane(g, origin) {
  const o = { lat: origin.lat0, lon: origin.lon0 };
  const depthAt = (x, y) => { const p = fromLocal(o.lat, o.lon, x, y); return nciGridDepthAt(g, p.lat, p.lon); };
  const corners = [[g.lat0, g.lon0], [g.lat0, g.lon0 + (g.nLon - 1) * g.dLon], [g.lat0 + (g.nLat - 1) * g.dLat, g.lon0], [g.lat0 + (g.nLat - 1) * g.dLat, g.lon0 + (g.nLon - 1) * g.dLon]].map(([a, b]) => toLocal(o.lat, o.lon, a, b));
  const bounds = { xMin: Math.min(...corners.map(c => c.x)), xMax: Math.max(...corners.map(c => c.x)), yMin: Math.min(...corners.map(c => c.y)), yMax: Math.max(...corners.map(c => c.y)) };
  return {
    depthAt, bounds,
    latLonOf: (x, y) => fromLocal(o.lat, o.lon, x, y),
    xyOf: (lat, lon) => toLocal(o.lat, o.lon, lat, lon),
    raster(halfSizeM, cellM) {
      const n = Math.max(1, Math.round((2 * halfSizeM) / cellM)) + 1, d = new Float32Array(n * n), x0 = -halfSizeM, y0 = -halfSizeM, dx = (2 * halfSizeM) / (n - 1);
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) d[r * n + c] = depthAt(x0 + c * dx, y0 + r * dx);
      return { x0, y0, dx, nx: n, ny: n, depth: d };
    },
  };
}

// ---------- inventory ----------
/**
 * Human-readable inventory for an import dialog: { text, format, layout, roles (nciIdentify), dims, vars [{ name, dims, shape, type, units,
 * standard_name, long_name, role }], coverage { latMin, latMax, lonMin, lonMax, lonConvention, periodic } | null, depthLevels [m] | null, times
 * [{ index, value, iso }], notes, warnings }.
 */
export function nciSummary(fileOrBytes) {
  const file = nciFile(fileOrBytes), id = nciIdentify(file), lines = [];
  const role = {};
  if (id.lat) role[id.lat] = 'latitude'; if (id.lon) role[id.lon] = 'longitude'; if (id.z) role[id.z] = 'depth/pressure axis'; if (id.time) role[id.time] = 'time';
  id.T.forEach((q, k) => { role[q.name] = (k ? 'temperature (alternative)' : 'temperature') + ` (${q.kind})`; });
  id.S.forEach((q, k) => { role[q.name] = (k ? 'salinity (alternative)' : 'salinity') + ` (${q.kind})`; });
  id.c.forEach((q, k) => { role[q.name] = k ? 'sound speed (alternative)' : 'sound speed'; });
  if (id.bathy) role[id.bathy.name] = `bathymetry (${id.bathy.sign > 0 ? 'depth, positive down; read as heights if its values are mostly negative' : id.bathy.sign < 0 ? 'elevation, positive up' : 'sign to be confirmed'})`;
  const vars = file.vars.map(v => ({ name: v.name, dims: v.dims.slice(), shape: v.shape.slice(), type: v.typeName, units: typeof v.attrs.units === 'string' ? v.attrs.units : '',
    standard_name: typeof v.attrs.standard_name === 'string' ? v.attrs.standard_name : '', long_name: typeof v.attrs.long_name === 'string' ? v.attrs.long_name : '', role: role[v.name] || '' }));
  let coverage = null, depthLevels = null;
  const times = [];
  if (id.lat && id.lon && id.layout !== 'curvilinear') {
    const lats = nciAxis(file, id.lat).filter(Number.isFinite), lons = nciAxis(file, id.lon).filter(Number.isFinite), li = nciLonInfo(lons);
    const [a, b] = nciRange(lats);
    coverage = { latMin: a, latMax: b, lonMin: li.min, lonMax: li.max, lonConvention: li.convention, periodic: id.layout === 'grid' && li.periodic };
  }
  if (id.z && id.layout === 'grid') { const zv = ncVar(file, id.z); depthLevels = nciDepthsFrom(zv, nciAxis(file, id.z), coverage ? (coverage.latMin + coverage.latMax) / 2 : 30, []); }
  if (id.time) {
    const tv = ncVar(file, id.time), vals = nciAxis(file, id.time);
    vals.forEach((v, k) => { if (k < 50) times.push({ index: k, value: v, iso: nciDecodeTime(v, tv.attrs.units, tv.attrs.calendar).iso }); });
  }
  const title = typeof file.attrs.title === 'string' ? file.attrs.title : '';
  lines.push(`${file.name || 'NetCDF file'}: ${file.formatLabel}, ${(file.size / 1024).toFixed(1)} KiB${title ? ` - "${title}"` : ''}`);
  if (typeof file.attrs.Conventions === 'string') lines.push(`Conventions: ${file.attrs.Conventions}`);
  lines.push(`Dimensions: ${file.dims.map(d => `${d.name}=${d.isRecord ? `${file.numrecs} (unlimited)` : d.len}`).join(', ') || 'none'}`);
  lines.push(`Layout: ${{ grid: 'regular latitude/longitude grid', profiles: 'individual casts (profiles)', curvilinear: 'curvilinear grid (not supported yet)', unknown: 'not recognised' }[id.layout]}`);
  if (coverage) lines.push(`Coverage: latitude ${coverage.latMin.toFixed(3)} to ${coverage.latMax.toFixed(3)}, longitude ${coverage.lonMin.toFixed(3)} to ${coverage.lonMax.toFixed(3)} (${coverage.lonConvention}${coverage.periodic ? ', global' : ''})`);
  if (depthLevels) lines.push(`Depth levels (${depthLevels.length}): ${depthLevels.length > 12 ? depthLevels.slice(0, 6).map(z => z.toFixed(0)).join(', ') + ' ... ' + depthLevels.slice(-3).map(z => z.toFixed(0)).join(', ') : depthLevels.map(z => +z.toFixed(1)).join(', ')} m`);
  else if (id.layout === 'profiles' && id.zDim) { const d = file.dims.find(q => q.name === id.zDim); lines.push(`Levels per cast: up to ${d ? d.len : '?'} (${id.z})`); }
  if (times.length) lines.push(`Time steps (${id.timeDim ? (ncVar(file, id.time).shape[0]) : times.length}): ${times.slice(0, 4).map(t => t.iso || t.value).join(', ')}${times.length > 4 ? ', ...' : ''}`);
  lines.push('Variables:');
  for (const v of vars) lines.push(`  ${v.name}(${v.dims.join(', ')}) ${v.type}${v.units ? ` [${v.units}]` : ''}${v.standard_name ? ` ${v.standard_name}` : v.long_name ? ` "${v.long_name}"` : ''}${v.role ? `  <- ${v.role}` : ''}`);
  const use = [];
  if (id.T.length || id.c.length) use.push('sound-speed profiles');
  if (id.bathy) use.push('bathymetry');
  lines.push(use.length ? `Usable for: ${use.join(' and ')}.` : 'Nothing the app can use was recognised: choose the variables by hand.');
  for (const n of id.notes) lines.push('Note: ' + n);
  for (const w of file.warnings) lines.push('Warning: ' + w);
  return { text: lines.join('\n'), format: file.format, formatLabel: file.formatLabel, layout: id.layout, roles: id, dims: file.dims.map(d => ({ name: d.name, len: d.isRecord ? file.numrecs : d.len, unlimited: d.isRecord })),
    vars, coverage, depthLevels, times, notes: id.notes.slice(), warnings: file.warnings.slice() };
}
