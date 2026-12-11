// Ocean data view, data side (v82): what can be shown from a gridded ocean file (regular latitude/longitude, or a curvilinear model through
// data/curvi.js), map slices at a depth and time step, the column at one cell, and layers derived from temperature and salinity when the file
// does not carry them: sound speed (Mackenzie 1981, the app's own), density as sigma-t (UNESCO 1981 at the surface pressure), sonic layer
// depth (first sound-speed maximum below the surface, as physics/environment.js profileDiagnostics) and sound channel axis (sound-speed minimum).
// Every read has a "reqs" twin listing the { name, sel } reads it needs, so the UI can prefetch them from a large file (ui/ncimport.js
// nciPrefetch) before reading synchronously. Prefix odv. Units: degrees, metres (depth positive down), file units for file layers.
import { ncRead, ncVar } from './netcdf.js';
import { nciIdentify, nciDecodeTime, nciInSituFromPotential, nciPressureFromDepth, NCI_SA_TO_SP, nciBathySign } from './oceanimport.js';
import { soundSpeed } from '../physics/seawater.js';

const odvLow = s => (typeof s === 'string' ? s : '').toLowerCase();
/** v88: display units, one spelling for each (metre/meters -> m, m s-1 -> m/s, degrees C -> °C, ...); unknown units are kept as written. */
export function odvUnits(u) {
  const t = (typeof u === 'string' ? u : '').trim(), l = t.toLowerCase().replace(/\s+/g, ' ');
  if (!l) return '';
  if (/^(m|metre|metres|meter|meters)$/.test(l)) return 'm';
  if (/^(m s-1|m s\^-1|ms-1|m\/s|m\.s-1|metre\/second|meter\/second|metres per second|meters per second|m sec-1)$/.test(l)) return 'm/s';
  if (/^(degrees? ?c|deg ?c|degc|celsius|degree_celsius|degrees_celsius|°c)$/.test(l)) return '°C';
  if (/^(k|kelvin|degrees? ?k)$/.test(l)) return 'K';
  if (/^(n m-2|nm-2|n\/m2|n m\^-2|n\/m\^2)$/.test(l)) return 'N/m²';
  if (/^(m2 s-1|m2s-1|m\^2 s\^-1|m2\/s)$/.test(l)) return 'm²/s';
  if (/^(kg m-3|kg\/m3|kgm-3|kg m\^-3)$/.test(l)) return 'kg/m³';
  if (/^(psu|pss-78|1e-3|0\.001|ppt|g\/kg|g kg-1)$/.test(l)) return l === 'g/kg' || l === 'g kg-1' ? 'g/kg' : 'psu';
  return t;
}
const odvMeta = v => ({ n: odvLow(v.name), sn: odvLow(v.attrs.standard_name), u: odvLow(v.attrs.units), ln: odvLow(v.attrs.long_name) });
/** Palette kind for a layer: thermal | haline | speed | dense | diverging | depth | plain. */
function odvPalette(m) {
  if (/depth|botz|sonic|channel|mld|mlotst|sld|hraw|bathy|elev/.test(m.n)) return 'depth';
  if (/temp|thetao|sst/.test(m.n) || /temperature/.test(m.sn)) return 'thermal';
  if (/sal|^so$|sss/.test(m.n) || /salinity/.test(m.sn)) return 'haline';
  if (/sound|svel|^c$/.test(m.n) || /speed_of_sound/.test(m.sn)) return 'speed';
  if (/dens|rho|sigma/.test(m.n) || /density/.test(m.sn)) return 'dense';
  if (/^(eta|zos|ssh|ssha|sla|adt)$/.test(m.n) || /sea_surface_height|sea_surface_elevation/.test(m.sn)) return 'diverging';
  if (/depth|botz|sonic|channel|mld|mlotst|sld|hraw/.test(m.n)) return 'depth';
  return 'plain';
}
// eastward / northward pairs: u/v, uo/vo, water_u/water_v, wind_u/wind_v, uwnd/vwnd, u1/u2 …
function odvPairs(vars) {
  const out = [], used = new Set();
  const east = v => { const m = odvMeta(v); return /eastward/.test(m.sn) || /^(u|uo|u1|ucur|water_u|uwnd|u_wind|wind_u|u10|ua|uvel|u_velocity|taux|tau_x)$/.test(m.n) || /(^|_)u$/.test(m.n); };
  for (const a of vars) {
    if (used.has(a.name) || !east(a)) continue;
    const m = odvMeta(a), want = [a.name.replace(/u(?=[^u]*$)/, 'v'), a.name.replace(/^u/, 'v'), a.name.replace(/_u$/, '_v'), a.name.replace(/x$/, 'y'), a.name === 'u1' ? 'u2' : ''];
    const b = vars.find(q => q !== a && !used.has(q.name) && (want.includes(q.name) || (/eastward/.test(m.sn) && odvLow(q.attrs.standard_name) === m.sn.replace('eastward', 'northward'))) && q.dims.join() === a.dims.join());
    if (!b) continue;
    used.add(a.name); used.add(b.name);
    const wind = /wind|wnd|tau|stress/.test(m.n + ' ' + m.ln + ' ' + m.sn) || /n ?m-2|pa/.test(m.u);
    out.push({ u: a.name, v: b.name, wind });
  }
  return out;
}

/**
 * What the file can show: { id (nciIdentify), layers: [{ key, label, units, kind '3d'|'2d', palette, vars: { v } | { u, v } | { T, S }, derived?,
 * vector? }], depths [m] (file levels, shallow first, with their indices k), times [{ index, iso }] }. Needs a regular grid view.
 */
export function odvLayers(file) {
  const id = nciIdentify(file);
  if (id.layout !== 'grid') return { id, layers: [], depths: [], times: [], note: id.notes.join(' ') || 'Not a latitude/longitude grid.' };
  const onGrid = file.vars.filter(v => v.type !== 2 && v.type !== 12 && v.dims.includes(id.latDim) && v.dims.includes(id.lonDim) && ![id.lat, id.lon].includes(v.name));
  const has3 = v => !!id.zDim && v.dims.includes(id.zDim);
  const layers = [], used = new Set();
  for (const p of odvPairs(onGrid)) {
    const a = ncVar(file, p.u), three = has3(a);
    layers.push({ key: 'vec:' + p.u, label: `${p.wind ? 'Wind' + (/n ?m-2|pa/.test(odvLow(a.attrs.units)) ? ' stress' : '') : 'Current'} (${p.u}, ${p.v}): speed and direction`, units: odvUnits(a.attrs.units), kind: three ? '3d' : '2d', palette: 'speed', vars: { u: p.u, v: p.v }, vector: true });
    used.add(p.u); used.add(p.v);
  }
  for (const v of onGrid) {
    if (used.has(v.name)) continue;
    const m = odvMeta(v), ln = typeof v.attrs.long_name === 'string' ? v.attrs.long_name : '';
    const isBed = id.bathy && id.bathy.name === v.name;
    layers.push({ key: 'var:' + v.name, label: isBed ? `Seabed depth (${v.name}, shown positive down)` : `${v.name}${ln && odvLow(ln) !== m.n ? ' - ' + ln : ''}`, units: odvUnits(v.attrs.units), kind: has3(v) ? '3d' : '2d', palette: odvPalette(m), vars: { v: v.name }, bed: isBed ? (id.bathy.sign || 0) : null });
  }
  // derived from temperature and salinity when the file does not carry them
  const T = id.T[0], S = id.S[0];
  if (T && id.zDim) {
    const ts = { T: T.name, S: S ? S.name : null, tKind: T.kind, kelvin: !!T.kelvin, sKind: S ? S.kind : 'practical' };
    const hasName = re => onGrid.some(v => re.test(odvMeta(v).n) || re.test(odvMeta(v).sn));
    if (!id.c.length) layers.push({ key: 'der:c', label: 'Sound speed (computed from temperature and salinity, Mackenzie)', units: 'm/s', kind: '3d', palette: 'speed', vars: ts, derived: 'c' });
    if (!hasName(/dens|rho|sigma|density/)) layers.push({ key: 'der:rho', label: 'Density sigma-t (computed, UNESCO 1981)', units: 'kg/m³ - 1000', kind: '3d', palette: 'dense', vars: ts, derived: 'rho' });
    if (!hasName(/sonic|sld|layer_depth/)) layers.push({ key: 'der:sld', label: 'Sonic layer depth (computed: first sound-speed maximum)', units: 'm', kind: '2d', palette: 'depth', vars: { ...ts, c: id.c[0] ? id.c[0].name : null }, derived: 'sld' });
    if (!hasName(/channel|axis|sofar/)) layers.push({ key: 'der:axis', label: 'Sound channel axis (computed: sound-speed minimum)', units: 'm', kind: '2d', palette: 'depth', vars: { ...ts, c: id.c[0] ? id.c[0].name : null }, derived: 'axis' });
  }
  const order = l => (l.palette === 'thermal' ? 0 : l.vector && !/Wind/.test(l.label) ? 2 : l.palette === 'haline' ? 1 : l.palette === 'speed' ? 3 : l.palette === 'dense' ? 4 : l.palette === 'diverging' ? 5 : l.palette === 'depth' ? 6 : 7);
  layers.sort((a, b) => order(a) - order(b) || (a.derived ? 1 : 0) - (b.derived ? 1 : 0));
  let depths = [];
  if (id.zDim) {
    const zv = ncVar(file, id.z), raw = Array.from(ncRead(file, id.z).data), m = odvMeta(zv);
    const up = m.u !== 'dbar' && (odvLow(zv.attrs.positive) === 'up' || (odvLow(zv.attrs.positive) !== 'down' && raw.every(z => !(z > 0)) && raw.some(z => z < 0)));
    depths = raw.map((z, k) => ({ k, z: up ? -z : z })).filter(q => Number.isFinite(q.z)).sort((a, b) => a.z - b.z);
  }
  const times = [];
  if (id.time) { const tv = ncVar(file, id.time), vals = Array.from(ncRead(file, id.time).data); vals.forEach((x, i) => { const d = nciDecodeTime(x, tv.attrs.units, tv.attrs.calendar); times.push({ index: i, iso: d.iso || String(x), ms: d.ms }); }); }
  return { id, layers, depths, times, note: '' };
}

// ---------- selections ----------
const odvAxisLen = (file, d) => { const q = file.dims.find(x => x.name === d); return q ? (q.isRecord && file.format !== 'hdf5' && file.format !== 'regrid' ? file.numrecs : q.len) : 1; };
/** Stride that keeps a map slice at most maxSide cells on its longer side. */
export function odvStride(file, id, maxSide = 700) { return Math.max(1, Math.ceil(Math.max(odvAxisLen(file, id.latDim), odvAxisLen(file, id.lonDim)) / maxSide)); }
function odvSel(file, id, name, t, k, stride, kAll = false) {
  const v = ncVar(file, name), sel = {};
  for (let q = 0; q < v.dims.length; q++) {
    const d = v.dims[q], n = v.shape[q] || odvAxisLen(file, d);
    sel[d] = d === id.latDim || d === id.lonDim ? [0, Math.ceil(n / stride), stride] : d === id.timeDim ? [Math.min(t, n - 1), 1, 1] : d === id.zDim ? (kAll ? [0, n, 1] : [k, 1, 1]) : [0, 1, 1];
  }
  return sel;
}
function odvNames(L) { const V = L.vars; return [V.v, V.u, V.T, V.S, V.c].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i); }
/** Reads a map slice needs ({ name, sel } list) for prefetching. */
export function odvSliceReqs(file, info, L, t, k, stride) {
  const all = L.derived === 'sld' || L.derived === 'axis';
  return odvNames(L).map(n => ({ name: n, sel: odvSel(file, info.id, n, t, k, all ? Math.max(stride, odvStride(file, info.id, 160)) : stride, all) }));
}

// ---------- derived quantities ----------
/** sigma-t (kg/m³ - 1000) from in-situ temperature (degC) and practical salinity: UNESCO 1981 (Millero and Poisson) at zero pressure. */
export function odvSigmaT(T, S) {
  const rw = 999.842594 + 6.793952e-2 * T - 9.095290e-3 * T * T + 1.001685e-4 * T ** 3 - 1.120083e-6 * T ** 4 + 6.536332e-9 * T ** 5;
  const A = 8.24493e-1 - 4.0899e-3 * T + 7.6438e-5 * T * T - 8.2467e-7 * T ** 3 + 5.3875e-9 * T ** 4, B = -5.72466e-3 + 1.0227e-4 * T - 1.6546e-6 * T * T;
  return rw + A * S + B * Math.pow(Math.max(0, S), 1.5) + 4.8314e-4 * S * S - 1000;
}
/** Sonic layer depth and channel axis of a column: levels z[] (shallow first) and sound speeds c[]: { sld, axis } (m; NaN when undefined). */
export function odvSldAxis(z, c) {
  const P = z.map((d, i) => [d, c[i]]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (P.length < 2) return { sld: NaN, axis: NaN };
  let sld = 0; for (let i = 1; i < P.length - 1; i++) if (P[i][1] >= P[i - 1][1] && P[i][1] > P[i + 1][1]) { sld = P[i][0]; break; }
  // the whole column is the layer only when the speed never falls with depth (v88: a deep rise after a fall is not a layer)
  if (!sld && P.every((p, i) => !i || p[1] >= P[i - 1][1])) sld = P[P.length - 1][0];
  let mi = 0; for (let i = 1; i < P.length; i++) if (P[i][1] < P[mi][1]) mi = i;
  return { sld, axis: mi === 0 || mi === P.length - 1 ? NaN : P[mi][0] };
}
// in-situ temperature and practical salinity at depth z from file values
function odvTS(t, s, z, info) {
  let T = t, S = Number.isFinite(s) ? s : 35;
  if (info.kelvin) T -= 273.15;
  if (info.sKind === 'absolute') S *= NCI_SA_TO_SP;
  if (info.tKind === 'potential' || info.tKind === 'conservative') T = nciInSituFromPotential(T, S, nciPressureFromDepth(Math.max(0, z), -35));
  return [T, S];
}

// ---------- map slice ----------
/**
 * Map slice of layer L at time t and file level k (synchronous: the data must be in memory or prefetched with odvSliceReqs). Returns { nLat,
 * nLon, lats[], lons[] (axis values, file order), v Float32Array (row-major lat index, lon index; NaN = land / no data), u?, w? (vector
 * components), range [lo, hi] (2nd-98th percentile), units, label, depth (m or null) }.
 */
export function odvSlice(file, info, L, t, k, stride = 1) {
  const id = info.id, lats = ncRead(file, id.lat).data, lons = ncRead(file, id.lon).data;
  const all = L.derived === 'sld' || L.derived === 'axis', st = all ? Math.max(stride, odvStride(file, id, 160)) : stride;
  const la = [], lo = []; for (let a = 0; a < lats.length; a += st) la.push(lats[a]); for (let b = 0; b < lons.length; b += st) lo.push(lons[b]);
  const nLat = la.length, nLon = lo.length, n = nLat * nLon;
  // values in (lat, lon) order whatever the variable's dimension order
  const grid = (name, kAll) => {
    const v = ncVar(file, name), sel = odvSel(file, id, name, t, k, st, kAll), d = ncRead(file, name, sel).data, pl = v.dims.indexOf(id.latDim), po = v.dims.indexOf(id.lonDim);
    const kz = kAll ? v.shape[v.dims.indexOf(id.zDim)] : 1, out = new Float32Array(n * kz), pk = kAll ? v.dims.indexOf(id.zDim) : -1;
    const cnt = v.dims.map(q => sel[q][1]), str = []; { let acc = 1; for (let q = cnt.length - 1; q >= 0; q--) { str[q] = acc; acc *= cnt[q]; } }
    for (let kk = 0; kk < kz; kk++) for (let a = 0; a < nLat; a++) for (let b = 0; b < nLon; b++) out[kk * n + a * nLon + b] = d[a * str[pl] + b * str[po] + (pk >= 0 ? kk * str[pk] : 0)];
    return { out, kz };
  };
  const z = info.depths.find(q => q.k === k);
  let v, u = null, w = null;
  const V = L.vars;
  if (L.vector) {
    u = grid(V.u).out; w = grid(V.v).out; v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.hypot(u[i], w[i]);
  } else if (L.derived === 'c' || L.derived === 'rho') {
    const T = grid(V.T).out, S = V.S ? grid(V.S).out : null, zz = z ? z.z : 0; v = new Float32Array(n);
    for (let i = 0; i < n; i++) { if (!Number.isFinite(T[i])) { v[i] = NaN; continue; } const [t2, s2] = odvTS(T[i], S ? S[i] : NaN, zz, V); v[i] = L.derived === 'c' ? soundSpeed(t2, s2, Math.max(0, zz)) : odvSigmaT(L.derived === 'rho' && V.tKind !== 'in-situ' ? T[i] : t2, s2); }
  } else if (L.derived === 'sld' || L.derived === 'axis') {
    const zs = info.depths; v = new Float32Array(n).fill(NaN);
    const C = V.c ? grid(V.c, true) : null, T = C ? null : grid(V.T, true), S = C || !V.S ? null : grid(V.S, true);
    for (let i = 0; i < n; i++) {
      const cz = zs.map(q => { if (C) return C.out[q.k * n + i]; const tt = T.out[q.k * n + i]; if (!Number.isFinite(tt)) return NaN; const [t2, s2] = odvTS(tt, S ? S.out[q.k * n + i] : NaN, q.z, V); return soundSpeed(t2, s2, Math.max(0, q.z)); });
      if (!cz.some(Number.isFinite)) continue;
      const r = odvSldAxis(zs.map(q => q.z), cz); v[i] = L.derived === 'sld' ? r.sld : r.axis;
    }
  } else v = grid(V.v).out;
  if (L.bed != null) { let sg = L.bed; if (sg >= 0) { const f2 = Array.from(v).filter(Number.isFinite).sort((x, y) => x - y); sg = nciBathySign(sg, f2.length ? f2[f2.length >> 1] : NaN); } if (sg < 0) for (let i = 0; i < n; i++) v[i] = -v[i]; for (let i = 0; i < n; i++) if (!(v[i] > 0)) v[i] = NaN; }
  const fin = Array.from(v).filter(Number.isFinite).sort((a, b) => a - b), q = p => (fin.length ? fin[Math.min(fin.length - 1, Math.max(0, Math.floor(p * (fin.length - 1))))] : NaN);
  let range = [q(0.02), q(0.98)];
  if (L.palette === 'diverging' && fin.length) { const m = Math.max(Math.abs(range[0]), Math.abs(range[1])); range = [-m, m]; }
  if (range[0] === range[1]) { const m = Math.abs(range[0]) || 1; range = [range[0] - 0.05 * m, range[1] + 0.05 * m]; }
  return { nLat, nLon, lats: la, lons: lo, v, u, w, range, units: L.units, label: L.label, depth: L.kind === '3d' && z ? z.z : null, stride: st, wet: fin.length };
}

// ---------- column ----------
/** Reads the column at regular cell (a, b) needs. */
export function odvColumnReqs(file, info, a, b, t) {
  const id = info.id, names = [id.T[0] && id.T[0].name, id.S[0] && id.S[0].name, id.c[0] && id.c[0].name, ...info.layers.filter(L => !L.derived).flatMap(L => odvNames(L))].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i);
  return names.map(n => { const v = ncVar(file, n), sel = {}; v.dims.forEach((d, q) => { sel[d] = d === id.latDim ? [a, 1, 1] : d === id.lonDim ? [b, 1, 1] : d === id.timeDim ? [Math.max(0, Math.min(t, (v.shape[q] || odvAxisLen(file, d) || 1) - 1)), 1, 1] : d === id.zDim ? [0, v.shape[q] || odvAxisLen(file, d), 1] : [0, 1, 1]; }); return { name: n, sel }; });
}
/**
 * The water column at regular cell (a, b), time t: { lat, lon, z[] (m, shallow first), T[], S[], c[] (file sound speed or computed), cSource,
 * rho[] (sigma-t, computed), sld, axis (m), surface: { name: value } for every 2-D layer, bottom (deepest wet level, m) }.
 */
export function odvColumn(file, info, a, b, t) {
  const id = info.id, lats = ncRead(file, id.lat).data, lons = ncRead(file, id.lon).data, zs = info.depths;
  const col = name => { if (!name) return null; const r = odvColumnReqs(file, info, a, b, t).find(q => q.name === name); const d = ncRead(file, name, r.sel).data; return zs.map(q => (d.length === 1 ? d[0] : d[q.k])); };
  const Tn = id.T[0] && id.T[0].name, Sn = id.S[0] && id.S[0].name, Cn = id.c[0] && id.c[0].name;
  const T = col(Tn), S = col(Sn), Cf = col(Cn), ts = { tKind: id.T[0] ? id.T[0].kind : 'in-situ', kelvin: !!(id.T[0] && id.T[0].kelvin), sKind: id.S[0] ? id.S[0].kind : 'practical' };
  const z = zs.map(q => q.z), c = [], rho = [], Tin = [];
  for (let i = 0; i < z.length; i++) {
    const tt = T ? T[i] : NaN;
    if (Number.isFinite(tt)) { const [t2, s2] = odvTS(tt, S ? S[i] : NaN, z[i], ts); Tin.push(t2); rho.push(odvSigmaT(t2, s2)); c.push(Cf && Number.isFinite(Cf[i]) ? Cf[i] : soundSpeed(t2, s2, Math.max(0, z[i]))); }
    else { Tin.push(NaN); rho.push(NaN); c.push(Cf ? Cf[i] : NaN); }
  }
  const surface = {};
  for (const L of info.layers) if (L.kind === '2d' && !L.derived) { const n = L.vars.v || L.vars.u; const r = odvColumnReqs(file, info, a, b, t).find(q => q.name === n); if (r) { const d = ncRead(file, n, r.sel).data[0]; if (L.vector) { const w = ncRead(file, L.vars.v, r.sel).data[0]; surface[L.label] = Math.hypot(d, w); } else surface[n] = d; } }
  const wet = z.map((_, i) => Number.isFinite(c[i]) || (T && Number.isFinite(T[i]))), deepest = wet.lastIndexOf(true);
  const r = odvSldAxis(z, c);
  return { lat: lats[a], lon: lons[b], z, T: T || [], S: S || [], c, cSource: Cn ? `file (${Cn})` : 'computed (Mackenzie)', rho, sld: r.sld, axis: r.axis, surface, bottom: deepest >= 0 ? z[deepest] : NaN, wetLevels: wet.filter(Boolean).length };
}
/** Nearest regular cell (a, b) to a position, or null outside the axes. */
export function odvCellAt(file, info, lat, lon) {
  const id = info.id, lats = ncRead(file, id.lat).data, lons = ncRead(file, id.lon).data;
  const near = (arr, x) => { let bi = 0, bd = Infinity; for (let i = 0; i < arr.length; i++) { const d = Math.abs(arr[i] - x); if (d < bd) { bd = d; bi = i; } } return { i: bi, d: bd }; };
  const A = near(lats, lat), lonx = lons.some(x => x > 180) && lon < 0 ? lon + 360 : lon, B = near(lons, lonx);
  const dLa = lats.length > 1 ? Math.abs(lats[1] - lats[0]) : 1, dLo = lons.length > 1 ? Math.abs(lons[1] - lons[0]) : 1;
  return A.d > dLa || B.d > dLo ? null : { a: A.i, b: B.i };
}
