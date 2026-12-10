// Curvilinear model grids (v82): ocean models such as SHOC / COMPAS / eReefs, ROMS and NEMO store latitude and longitude as 2-D tables, one
// position per model cell (latitude(j, i), longitude(j, i)), often rotated and stretched to follow a coast. The importer and the Ocean data view
// work on regular latitude/longitude grids, so cvgBuild puts a regular grid over the model domain at about the model's own spacing and gives
// each regular cell the value of the NEAREST model cell (no smoothing: every value shown is one the model wrote). Regular cells further than
// about 0.75 of a local model-cell diagonal from any model cell centre (outside the model domain) are empty.
// The result is a "virtual" file with the same shape as a data/netcdf.js file (format 'regrid'): latitude and longitude become 1-D, every
// variable on (j, i) is seen on (lat, lon), everything else (depth levels, time) passes through. Reads go to the source file only for the model
// cells a selection needs (data/netcdf.js ncReadRaw / ncReadAsync dispatch to file.virtual), so 1 GB files work through the lazy path.
// Depth levels stored as zc(k) pass through; zc(k, j, i) or zc(time, k, j, i) (the same levels everywhere, written per cell) become a 1-D level
// list from a sample of wet columns, with a note.
// v85 (the user's real files: SHOC-style CDF-2, zc(k), botz(j, i) under standard_name "depth" but negative): when the file has a seabed variable
// on the model cells, every read through the view leaves LAND cells (no positive depth) and LEVELS BELOW THE LOCAL SEABED empty, whatever the file
// wrote there (a fill value, 1e35 without a fill attribute, or zeros). A level is kept while its top (its centre less half its thickness) is above
// the seabed, so a model's part-filled bottom cell stays. Only if at least a tenth of the cells have a depth (a credible seabed).
// Prefix cvg. Units: degrees (positions), metres (spacing, depths), as stored for data.
import { ncRead, ncReadRaw, ncReadAsync, ncVar, ncSelection, ncPacking, NcError, NC_DEFAULT_FILL } from './netcdf.js';
import { nciScoreLat, nciScoreLon, nciScoreZ, nciScoreBathy, nciBathySign } from './oceanimport.js';

const CVG_MAX_CELLS = 1500000;
const CVG_DEG_M = 111195;
const cvgMedian = a => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };

/** The 2-D latitude / longitude variables of a curvilinear file: { lat, lon, jDim, iDim } or null. */
export function cvgFind(file) {
  const two = file.vars.filter(v => v.dims.length === 2 && v.type !== 2);
  let lat = null, lon = null, bl = 0, bo = 0;
  for (const v of two) { const s = nciScoreLat(v); if (s > bl) { bl = s; lat = v; } }
  for (const v of two) { if (v === lat) continue; const s = nciScoreLon(v); if (s > bo) { bo = s; lon = v; } }
  if (!lat || !lon || lat.dims.join() !== lon.dims.join()) return null;
  return { lat: lat.name, lon: lon.name, jDim: lat.dims[0], iDim: lat.dims[1] };
}

/**
 * Build the regular-grid view of a curvilinear file. pre (optional): { lat, lon } Float64Arrays already read (row-major j, i), zLevels (metres
 * as stored) for a multi-dimensional depth variable. opts.maxCells caps the regular grid (default 1.5 million cells). Returns the virtual file.
 */
export function cvgBuild(src, pre = {}, opts = {}) {
  const f = cvgFind(src);
  if (!f) throw new NcError('NO_VARIABLE', 'No 2-D latitude/longitude pair found: not a curvilinear grid.');
  const nj = src.dims.find(d => d.name === f.jDim).len, ni = src.dims.find(d => d.name === f.iDim).len, N = nj * ni;
  const LA = pre.lat || ncRead(src, f.lat).data, LO0 = pre.lon || ncRead(src, f.lon).data;
  const notes = [];
  // longitudes: keep one continuous range (a domain across 180 degrees is moved to 0..360)
  let lmin = Infinity, lmax = -Infinity; for (let m = 0; m < N; m++) { const x = LO0[m]; if (Number.isFinite(x) && Number.isFinite(LA[m])) { if (x < lmin) lmin = x; if (x > lmax) lmax = x; } }
  const wrap = lmax - lmin > 180, LO = new Float64Array(N);
  for (let m = 0; m < N; m++) { const x = LO0[m]; LO[m] = wrap && x < 0 ? x + 360 : x; }
  let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity, valid = 0;
  for (let m = 0; m < N; m++) { const a = LA[m], b = LO[m]; if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90) continue; valid++; if (a < la0) la0 = a; if (a > la1) la1 = a; if (b < lo0) lo0 = b; if (b > lo1) lo1 = b; }
  if (!valid) throw new NcError('NO_DATA', `The 2-D ${f.lat} / ${f.lon} hold no valid positions.`);
  const cosm = Math.max(0.05, Math.cos((la0 + la1) / 2 * Math.PI / 180));
  // local cell size (degrees of latitude): distance to the next cell along i and along j
  const dI = new Float32Array(N).fill(NaN), dJ = new Float32Array(N).fill(NaN);
  const dist = (m, n) => { const a = LA[m], b = LA[n]; if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(LO[m]) || !Number.isFinite(LO[n])) return NaN; return Math.hypot(b - a, (LO[n] - LO[m]) * Math.cos((a + b) / 2 * Math.PI / 180)); };
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    const m = j * ni + i;
    dI[m] = i + 1 < ni ? dist(m, m + 1) : i > 0 ? dist(m, m - 1) : NaN;
    dJ[m] = j + 1 < nj ? dist(m, m + ni) : j > 0 ? dist(m, m - ni) : NaN;
  }
  const sample = [], sstep = Math.max(1, Math.floor(N / 20000));
  for (let m = 0; m < N; m += sstep) { const a = dI[m], b = dJ[m]; if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) sample.push(Math.min(a, b)); }
  let d = cvgMedian(sample);
  if (!(d > 0)) d = Math.max((la1 - la0) / Math.max(1, nj), 1e-4);
  // regular grid at the model's own spacing, coarsened if it would be too large
  let dLat = d, nLat = Math.floor((la1 - la0) / dLat) + 1, dLon = d / cosm, nLon = Math.floor((lo1 - lo0) / dLon) + 1;
  const maxCells = opts.maxCells || CVG_MAX_CELLS;
  if (nLat * nLon > maxCells) { const k = Math.sqrt(nLat * nLon / maxCells); dLat *= k; dLon *= k; nLat = Math.floor((la1 - la0) / dLat) + 1; nLon = Math.floor((lo1 - lo0) / dLon) + 1; notes.push(`The regular grid is ${k.toFixed(1)} times coarser than the model cells (capped at ${maxCells} cells).`); }
  const lats = new Float64Array(nLat), lons = new Float64Array(nLon);
  for (let a = 0; a < nLat; a++) lats[a] = la0 + a * dLat;
  for (let b = 0; b < nLon; b++) { const x = lo0 + b * dLon; lons[b] = !wrap && x > 180 ? x - 360 : x; }
  // nearest model cell for each regular cell (bucket search)
  const bs = 2 * Math.max(d, dLat), bLat = Math.max(1, Math.ceil((la1 - la0) / bs) + 1), bLon = Math.max(1, Math.ceil((lo1 - lo0) * cosm / bs) + 1);
  const head = new Int32Array(bLat * bLon).fill(-1), next = new Int32Array(N).fill(-1);
  const bucket = (a, b) => { const r = Math.floor((a - la0) / bs), c = Math.floor((b - lo0) * cosm / bs); return r < 0 || c < 0 || r >= bLat || c >= bLon ? -1 : r * bLon + c; };
  for (let m = 0; m < N; m++) { if (!Number.isFinite(LA[m]) || !Number.isFinite(LO[m])) continue; const k = bucket(LA[m], LO[m]); if (k < 0) continue; next[m] = head[k]; head[k] = m; }
  const map = new Int32Array(nLat * nLon).fill(-1);
  let filled = 0;
  for (let a = 0; a < nLat; a++) {
    const y = lats[a], r = Math.floor((y - la0) / bs);
    for (let b = 0; b < nLon; b++) {
      const x = lo0 + b * dLon, c = Math.floor((x - lo0) * cosm / bs);
      let best = -1, bd = Infinity;
      for (let rr = r - 1; rr <= r + 1; rr++) { if (rr < 0 || rr >= bLat) continue; for (let cc = c - 1; cc <= c + 1; cc++) { if (cc < 0 || cc >= bLon) continue; for (let m = head[rr * bLon + cc]; m >= 0; m = next[m]) { const dy = LA[m] - y, dx = (LO[m] - x) * cosm, q = dy * dy + dx * dx; if (q < bd) { bd = q; best = m; } } } }
      if (best < 0) continue;
      const diag = Math.hypot(Number.isFinite(dI[best]) ? dI[best] : d, Number.isFinite(dJ[best]) ? dJ[best] : d);
      if (Math.sqrt(bd) <= 0.75 * diag) { map[a * nLon + b] = best; filled++; }
    }
  }
  notes.unshift(`Curvilinear model grid ${ni} x ${nj} cells (about ${(d * CVG_DEG_M / 1852).toFixed(2)} nm apart) shown on a regular ${nLat} x ${nLon} latitude/longitude grid, ${(dLat * CVG_DEG_M / 1852).toFixed(2)} nm spacing: each value is the nearest model cell's (${Math.round(100 * filled / (nLat * nLon))}% of the regular grid lies inside the model domain).`);
  // virtual dimensions and variables
  const latDim = src.dims.some(q => q.name === 'lat') ? 'lat_regular' : 'lat', lonDim = src.dims.some(q => q.name === 'lon') ? 'lon_regular' : 'lon';
  const dims = src.dims.filter(q => q.name !== f.jDim && q.name !== f.iDim).map(q => ({ ...q }));
  dims.push({ name: latDim, len: nLat, isRecord: false }, { name: lonDim, len: nLon, isRecord: false });
  const vars = [], memv = new Map(), skipped = [];
  const latV = ncVar(src, f.lat), lonV = ncVar(src, f.lon);
  vars.push({ name: f.lat, dims: [latDim], shape: [nLat], type: 6, typeName: 'double', size: 8, attrs: { units: 'degrees_north', standard_name: 'latitude', long_name: latV.attrs.long_name || 'latitude' }, attrTypes: {}, isRecord: false, begin: 0 });
  vars.push({ name: f.lon, dims: [lonDim], shape: [nLon], type: 6, typeName: 'double', size: 8, attrs: { units: 'degrees_east', standard_name: 'longitude', long_name: lonV.attrs.long_name || 'longitude' }, attrTypes: {}, isRecord: false, begin: 0 });
  memv.set(f.lat, lats); memv.set(f.lon, lons);
  let zInfo = null;
  for (const v of src.vars) {
    if (v.name === f.lat || v.name === f.lon) continue;
    const pj = v.dims.indexOf(f.jDim), pi = v.dims.indexOf(f.iDim);
    if (pj < 0 && pi < 0) { vars.push({ ...v, passthrough: true }); continue; }
    if (pj < 0 || pi < 0) { skipped.push(v.name); continue; }
    // a depth variable stored per cell becomes one list of levels
    const zs = nciScoreZ(v);
    if (zs > 0 && v.dims.length >= 3 && !zInfo) {
      const kDim = v.dims.find((q, k) => k !== pj && k !== pi && !src.dims.find(x => x.name === q).isRecord && (src.dims.find(x => x.name === q).len || 0) > 1);
      if (kDim) {
        const levels = pre.zLevels || cvgLevels(src, v, f, kDim);
        if (levels) { vars.push({ name: v.name, dims: [kDim], shape: [levels.length], type: 6, typeName: 'double', size: 8, attrs: { ...v.attrs }, attrTypes: { ...v.attrTypes }, isRecord: false, begin: 0 }); memv.set(v.name, Float64Array.from(levels)); zInfo = { name: v.name, kDim }; notes.push(`Depth levels ${v.name} are stored per cell: one list of ${levels.length} levels taken from the wet columns (median per level).`); continue; }
      }
    }
    const nd = v.dims.map(q => (q === f.jDim ? latDim : q === f.iDim ? lonDim : q)), shape = v.shape.map((n, k) => (k === pj ? nLat : k === pi ? nLon : n));
    vars.push({ ...v, dims: nd, shape, isRecord: v.isRecord, gridded: { pj, pi } });
  }
  if (skipped.length) notes.push(`Not shown (on cell edges rather than centres): ${skipped.slice(0, 8).join(', ')}${skipped.length > 8 ? ' …' : ''}.`);
  const bed = cvgSeabed(src, f, N, pre, zInfo, memv, notes);
  const G = { src, f, nj, ni, nLat, nLon, map, lats, lons, dLat, dLon, d, wrap, memv, bed };
  const vf = { format: 'regrid', version: src.version, formatLabel: `${src.formatLabel}, curvilinear grid resampled to regular latitude/longitude`, name: src.name, size: src.size, numrecs: src.numrecs, recsize: 0,
    dims, recordDim: dims.find(q => q.isRecord) || null, attrs: src.attrs, attrTypes: src.attrTypes, vars, warnings: [...notes, ...(src.warnings || [])], src: { kind: 'virtual', size: src.size },
    curvilinear: { ni, nj, nLat, nLon, dLat, dLon, cellM: d * CVG_DEG_M, filledShare: filled / (nLat * nLon), latVar: f.lat, lonVar: f.lon, jDim: f.jDim, iDim: f.iDim, zFromCells: zInfo ? zInfo.name : null, seabed: bed ? { var: bed.name, sign: bed.sign, wetCells: bed.wet, levels: bed.kDim ? bed.levels.length : 0 } : null }, notes };
  vf.virtual = cvgVirtual(vf, G);
  return vf;
}
/** The model's seabed variable on the cells (2-D on j, i) and depth levels: { name, sign, depth Float32Array per cell (m, NaN = land), wet, kDim,
 * levels (m, positive down, per index of kDim), top (m: each level's top) } or null (no seabed variable, or not credible). */
function cvgSeabed(src, f, N, pre, zInfo, memv, notes) {
  let bv = null, best = 0;
  for (const v of src.vars) { const own = v.dims.filter(q => q !== f.jDim && q !== f.iDim); if (!v.dims.includes(f.jDim) || !v.dims.includes(f.iDim) || own.some(q => (src.dims.find(x => x.name === q).len || 1) > 1 && !src.dims.find(x => x.name === q).isRecord)) continue; const sc = nciScoreBathy(v); if (sc && sc.score > best) { best = sc.score; bv = { v, sc }; } }
  if (!bv) return null;
  let raw;
  try { raw = pre.bed && pre.bed.name === bv.v.name ? pre.bed.data : ncRead(src, bv.v.name, Object.fromEntries(bv.v.dims.filter(q => q !== f.jDim && q !== f.iDim).map(q => [q, 0]))).data; } catch { return null; }
  if (!raw || raw.length !== N) return null;
  const sign = nciBathySign(bv.sc.sign, cvgMedian(Array.from(raw))), depth = new Float32Array(N);
  let wet = 0; for (let m = 0; m < N; m++) { const x = sign * raw[m]; depth[m] = Number.isFinite(x) && x > 0 ? x : NaN; if (depth[m] > 0) wet++; }
  if (wet < 0.1 * N) { notes.push(`Seabed ${bv.v.name}: too few cells with a depth to use it to mark land and the seabed.`); return null; }
  // depth levels: the per-cell levels found above, else a 1-D depth variable on a non-record dimension
  let kDim = null, lv = null, zv = null;
  if (zInfo) { kDim = zInfo.kDim; lv = Array.from(memv.get(zInfo.name)); zv = src.vars.find(v => v.name === zInfo.name); }
  else { zv = src.vars.find(v => v.dims.length === 1 && nciScoreZ(v) > 0 && !src.dims.find(x => x.name === v.dims[0]).isRecord && (src.dims.find(x => x.name === v.dims[0]).len || 0) > 1); if (zv) { kDim = zv.dims[0]; try { lv = Array.from(pre.z1 && pre.z1.name === zv.name ? pre.z1.data : ncRead(src, zv.name).data); } catch { lv = null; } } }
  let levels = null, top = null;
  if (lv && lv.length > 1 && lv.every(Number.isFinite)) {
    const up = String(zv.attrs.positive || '').toLowerCase() === 'up' || lv.every(z => z <= 0);
    levels = lv.map(z => (up ? -z : z));
    const ord = levels.map((z, k) => k).sort((a, b) => levels[a] - levels[b]); top = new Array(levels.length);
    ord.forEach((k, n) => { const up1 = n > 0 ? levels[ord[n - 1]] : 0, dn1 = n + 1 < ord.length ? levels[ord[n + 1]] : null, th = dn1 == null ? levels[k] - up1 : (dn1 - up1) / 2; top[k] = levels[k] - Math.max(0, th) / 2; });
  } else kDim = null;
  notes.push(`Seabed from ${bv.v.name}${sign < 0 ? ' (heights below sea level, read as depth)' : ''}: ${wet} of ${N} model cells are sea; land cells${kDim ? ' and levels below each cell\'s seabed' : ''} are left empty.`);
  return { name: bv.v.name, sign, depth, wet, kDim, levels, top };
}
/** The same regular-grid view over another copy of the source (for the lazy path: a source with more of the file fetched). */
export function cvgWith(vf, src) { const G = { ...vf.virtual.G, src }; const out = { ...vf }; out.virtual = cvgVirtual(out, G); return out; }
/** Async build for files opened lazily (data/netcdf.js ncOpenBlob): reads the 2-D positions first. */
export async function cvgBuildAsync(src, opts = {}) {
  const f = cvgFind(src); if (!f) throw new NcError('NO_VARIABLE', 'Not a curvilinear grid.');
  const lat = (await ncReadAsync(src, f.lat)).data, lon = (await ncReadAsync(src, f.lon)).data;
  let zLevels = null;
  const zv = src.vars.find(v => v.dims.length >= 3 && v.dims.includes(f.jDim) && v.dims.includes(f.iDim) && nciScoreZ(v) > 0);
  if (zv) zLevels = await cvgLevelsAsync(src, zv, f);
  const pre = { lat, lon, zLevels };
  const bv = src.vars.filter(v => v.dims.includes(f.jDim) && v.dims.includes(f.iDim) && v.dims.length <= 3 && nciScoreBathy(v)).sort((a, b) => nciScoreBathy(b).score - nciScoreBathy(a).score)[0];
  if (bv) try { pre.bed = { name: bv.name, data: (await ncReadAsync(src, bv.name, Object.fromEntries(bv.dims.filter(q => q !== f.jDim && q !== f.iDim).map(q => [q, 0])))).data }; } catch { /* the seabed cut is skipped */ }
  const z1 = src.vars.find(v => v.dims.length === 1 && nciScoreZ(v) > 0 && !src.dims.find(x => x.name === v.dims[0]).isRecord);
  if (z1 && !zv) try { pre.z1 = { name: z1.name, data: (await ncReadAsync(src, z1.name)).data }; } catch { /* no levels: land only */ }
  return cvgBuild(src, pre, opts);
}
// Per-level median of a per-cell depth variable over up to 400 cells spread across the grid (first time step).
function cvgLevelSel(src, v, f) {
  const nj = src.dims.find(d => d.name === f.jDim).len, ni = src.dims.find(d => d.name === f.iDim).len, sj = Math.max(1, Math.floor(nj / 20)), si = Math.max(1, Math.floor(ni / 20)), sel = {};
  for (const d of v.dims) sel[d] = d === f.jDim ? [0, Math.ceil(nj / sj), sj] : d === f.iDim ? [0, Math.ceil(ni / si), si] : null;
  return sel;
}
function cvgLevelsFrom(src, v, f, sel, data) {
  const kDim = v.dims.find(d => d !== f.jDim && d !== f.iDim && !src.dims.find(x => x.name === d).isRecord && src.dims.find(x => x.name === d).len > 1);
  if (!kDim) return null;
  const s = ncSelection(v, sel), kk = v.dims.indexOf(kDim), nk = s.count[kk], per = data.length / nk, out = [];
  const strides = []; let acc = 1; for (let q = s.count.length - 1; q >= 0; q--) { strides[q] = acc; acc *= s.count[q]; }
  for (let k = 0; k < nk; k++) { const vals = []; for (let o = 0; o < data.length; o++) { if (Math.floor(o / strides[kk]) % nk !== k) continue; vals.push(data[o]); } out.push(cvgMedian(vals)); }
  return per && out.every(Number.isFinite) ? out : null;
}
function cvgLevels(src, v, f) { const sel = cvgLevelSel(src, v, f); for (const d of v.dims) if (!sel[d]) sel[d] = src.dims.find(x => x.name === d).isRecord || d === f.jDim ? [0, 1, 1] : [0, -1, 1]; return cvgLevelsFrom(src, v, f, sel, ncRead(src, v.name, sel).data); }
async function cvgLevelsAsync(src, v, f) { const sel = cvgLevelSel(src, v, f); for (const d of v.dims) if (!sel[d]) sel[d] = src.dims.find(x => x.name === d).isRecord ? [0, 1, 1] : [0, -1, 1]; return cvgLevelsFrom(src, v, f, sel, (await ncReadAsync(src, v.name, sel)).data); }

// ---------- reading ----------
function cvgVirtual(vf, G) {
  const ctor = [null, Int8Array, Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, BigInt64Array, BigUint64Array];
  // plan a read: the source variable, the source selection and a function that gathers the source values into the output
  const plan = (v, s) => {
    if (G.memv.has(v.name)) { const a = G.memv.get(v.name), out = new Float64Array(s.count[0] || 0); for (let k = 0; k < out.length; k++) out[k] = a[s.start[0] + k * s.stride[0]]; return { mem: out }; }
    if (v.passthrough) return { name: v.name, sel: { start: s.start, count: s.count, stride: s.stride }, gather: d => d };
    const { pj, pi } = v.gridded, nb = s.count[pi], na = s.count[pj], cells = new Int32Array(na * nb);
    let jmin = Infinity, jmax = -1, imin = Infinity, imax = -1;
    for (let a = 0; a < na; a++) for (let b = 0; b < nb; b++) {
      const m = G.map[(s.start[pj] + a * s.stride[pj]) * G.nLon + s.start[pi] + b * s.stride[pi]]; cells[a * nb + b] = m;
      if (m < 0) continue; const j = Math.floor(m / G.ni), i = m - j * G.ni;
      if (j < jmin) jmin = j; if (j > jmax) jmax = j; if (i < imin) imin = i; if (i > imax) imax = i;
    }
    const total = s.count.reduce((x, y) => x * y, 1), C = ctor[v.type] || Float64Array;
    const P = ncPacking(v), fillRaw = v.type === 5 || v.type === 6 ? NaN : (P.fill != null ? P.fill : NC_DEFAULT_FILL[v.type]);
    const fillVal = C === BigInt64Array || C === BigUint64Array ? BigInt(Math.round(Number(fillRaw) || 0)) : fillRaw;
    if (jmax < 0) return { mem: new C(total).fill(fillVal) };
    const sStart = s.start.slice(), sCount = s.count.slice(), sStride = s.stride.slice();
    sStart[pj] = jmin; sCount[pj] = jmax - jmin + 1; sStride[pj] = 1; sStart[pi] = imin; sCount[pi] = imax - imin + 1; sStride[pi] = 1;
    const rs = []; { let acc = 1; for (let q = sCount.length - 1; q >= 0; q--) { rs[q] = acc; acc *= sCount[q]; } }
    const cellOff = new Int32Array(na * nb);
    /* v85: land cells and levels below the local seabed are left empty (not the seabed variable itself) */
    const B = G.bed && v.name !== G.bed.name ? G.bed : null, kk = B && B.kDim ? v.dims.indexOf(B.kDim) : -1;
    for (let c = 0; c < cells.length; c++) { const m = cells[c]; if (m < 0) { cellOff[c] = -1; continue; } const j = Math.floor(m / G.ni), i = m - j * G.ni; cellOff[c] = (j - jmin) * rs[pj] + (i - imin) * rs[pi]; }
    const gather = d => {
      const out = new C(total), nd = s.count.length, idx = new Array(nd).fill(0);
      for (let o = 0; o < total; o++) {
        let base = 0; for (let q = 0; q < nd; q++) if (q !== pj && q !== pi) base += idx[q] * rs[q];
        const c = idx[pj] * nb + idx[pi], co = cellOff[c];
        if (co < 0) out[o] = fillVal;
        else if (B) { const bd = B.depth[cells[c]]; out[o] = !(bd > 0) || (kk >= 0 && B.top[s.start[kk] + idx[kk] * s.stride[kk]] >= bd) ? fillVal : d[base + co]; }
        else out[o] = d[base + co];
        let q = nd - 1; while (q >= 0) { if (++idx[q] < s.count[q]) break; idx[q] = 0; q--; }
      }
      return out;
    };
    return { name: v.name, sel: { start: sStart, count: sCount, stride: sStride }, gather };
  };
  return {
    G,
    readRaw(v, s) { const p = plan(v, s); if (p.mem) return p.mem; return p.gather(ncReadRaw(G.src, p.name, p.sel).data); },
    async readRawAsync(v, s) { const p = plan(v, s); if (p.mem) return p.mem; return p.gather((await ncReadAsync(G.src, p.name, p.sel, { raw: true })).data); },
    /** The source reads ({ name, sel }) a virtual read needs (for the lazy-file prefetch). */
    sourceReqs(name, sel) { const v = ncVar(vf, name), p = plan(v, ncSelection(v, sel)); return p.mem ? [] : [{ name: p.name, sel: p.sel }]; },
    /** Source cell (j, i) and its position for a regular cell (a, b), or null outside the model domain. */
    cellOf(a, b) { const m = G.map[a * G.nLon + b]; if (m < 0) return null; const j = Math.floor(m / G.ni), i = m - j * G.ni; return { j, i }; },
  };
}
