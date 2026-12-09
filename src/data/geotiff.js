// GeoTIFF and zip reading for seabed imports (v78): GEBCO's "Data GeoTIFF" downloads (and ETOPO / other geographic GeoTIFFs), with GEBCO's
// Type Identifier (TID) grid when it comes along. A GeoTIFF (or the zip GEBCO sends) is turned into an in-memory NetCDF-3 classic file with lat,
// lon, elevation and tid variables, so the existing NetCDF import (ui/ncimport.js: summary, preview, box, seabed) handles it unchanged.
// Pure and DOM-free (page, workers, Node). Prefix gtf.
// TIFF support: little/big endian, strips or tiles, one sample per pixel, int8/uint8/int16/uint16/int32/uint32/float32/float64, compression none (1),
// LZW (5), Deflate (8, 32946) and PackBits (32773), predictor 1/2/3. Geo: ModelPixelScale + ModelTiepoint (or ModelTransformation without
// rotation), geographic latitude/longitude only (GeographicTypeGeoKey; projected files are refused with a message). GDAL_NODATA honoured.
import { iflInflate } from './inflate.js';

export class GtfError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const gtfIsTiff = u8 => u8.length >= 4 && ((u8[0] === 0x49 && u8[1] === 0x49 && u8[2] === 42 && u8[3] === 0) || (u8[0] === 0x4d && u8[1] === 0x4d && u8[2] === 0 && u8[3] === 42));
export const gtfIsZip = u8 => u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 3 && u8[3] === 4;

// ---------- zip ----------
/** Files of a zip archive: [{ name, data: Uint8Array }] (stored and deflated entries; folders and others skipped). */
export function gtfUnzip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new GtfError('BAD_ZIP', 'This zip file is damaged (no directory at its end): download it again.');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = [];
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new GtfError('BAD_ZIP', 'This zip file is damaged (directory).');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    if (csize === 0xffffffff || usize === 0xffffffff) throw new GtfError('ZIP64', `${name} is too large for this reader (zip64): unzip it and import the .tif file itself.`);
    const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = u8.subarray(start, start + csize);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: iflInflate(raw, usize) });
  }
  return out;
}

// ---------- TIFF ----------
const GTF_TYPES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
function gtfIfd(u8) {
  const le = u8[0] === 0x49, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), big = (le ? dv.getUint16(2, true) : dv.getUint16(2, false)) === 43;
  if (big) throw new GtfError('BIGTIFF', 'BigTIFF files (over 4 GB) are not supported: download a smaller box.');
  const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le), off = u32(4), n = u16(off), tags = {};
  for (let k = 0; k < n; k++) {
    const e = off + 2 + 12 * k, tag = u16(e), type = u16(e + 2), count = u32(e + 4), sz = (GTF_TYPES[type] || 1) * count, vo = sz <= 4 ? e + 8 : u32(e + 8), vals = [];
    if (type === 2) { tags[tag] = new TextDecoder().decode(u8.subarray(vo, vo + count)).replace(/\0+$/, ''); continue; }
    for (let i = 0; i < count && i < 1e6; i++) {
      const o = vo + i * (GTF_TYPES[type] || 1);
      vals.push(type === 3 ? u16(o) : type === 4 ? u32(o) : type === 8 ? dv.getInt16(o, le) : type === 9 ? dv.getInt32(o, le) : type === 11 ? dv.getFloat32(o, le) : type === 12 ? dv.getFloat64(o, le) : type === 5 ? u32(o) / u32(o + 4) : type === 16 ? Number(dv.getBigUint64(o, le)) : u8[o]);
    }
    tags[tag] = vals;
  }
  return { le, dv, tags };
}
function gtfLzw(src, outLen) {
  const out = new Uint8Array(outLen); let op = 0, bp = 0, width = 9, dict = [], prev = null;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict.push([i]); dict.push(null, null); width = 9; prev = null; };
  const read = () => { let v = 0; for (let i = 0; i < width; i++) { const byte = src[(bp + i) >> 3]; v = (v << 1) | (byte === undefined ? 0 : (byte >> (7 - ((bp + i) & 7))) & 1); } bp += width; return v; };
  reset();
  while (op < outLen && (bp >> 3) < src.length) {
    const code = read();
    if (code === 256) { reset(); continue; }
    if (code === 257) break;
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev) entry = prev.concat(prev[0]); else break;
    for (let i = 0; i < entry.length && op < outLen; i++) out[op++] = entry[i];
    if (prev) dict.push(prev.concat(entry[0]));
    prev = entry;
    if (dict.length + 1 >= (1 << width) && width < 12) width++;
  }
  return out;
}
function gtfPackBits(src, outLen) {
  const out = new Uint8Array(outLen); let i = 0, op = 0;
  while (i < src.length && op < outLen) { const n = (src[i++] << 24) >> 24; if (n >= 0) { for (let k = 0; k <= n && op < outLen; k++) out[op++] = src[i++]; } else if (n !== -128) { const b = src[i++]; for (let k = 0; k < 1 - n && op < outLen; k++) out[op++] = b; } }
  return out;
}

/**
 * Read a single-band geographic GeoTIFF: { width, height, values Float64Array (row 0 = the north edge; NaN = no data), west, north (edge of the
 * first pixel), dLon, dLat (> 0, degrees per pixel), pointGrid (PixelIsPoint), sampleType, compression, notes[] }.
 */
export function gtfRead(u8) {
  if (!gtfIsTiff(u8)) throw new GtfError('NOT_TIFF', 'This is not a TIFF file.');
  const { le, tags } = gtfIfd(u8), T = k => (tags[k] ? tags[k][0] : undefined);
  const W = T(256), H = T(257), bps = T(258) || 1, comp = T(259) || 1, spp = T(277) || 1, fmt = T(339) || 1, pred = T(317) || 1, planar = T(284) || 1;
  if (!W || !H) throw new GtfError('BAD_TIFF', 'The TIFF has no image size.');
  if (spp !== 1 && planar === 1) throw new GtfError('BANDS', `The TIFF has ${spp} bands per pixel: a depth file has one. Choose the "Data GeoTIFF" download, not an image.`);
  if (![1, 5, 8, 32946, 32773].includes(comp)) throw new GtfError('COMPRESSION', `TIFF compression ${comp} is not supported (none, LZW, Deflate and PackBits are).`);
  const bytes = bps / 8; if (![1, 2, 4, 8].includes(bytes)) throw new GtfError('BITS', `${bps}-bit samples are not supported.`);
  const tiled = !!tags[322], tw = tiled ? T(322) : W, th = tiled ? T(323) : (T(278) || H), offs = tags[tiled ? 324 : 273], cnts = tags[tiled ? 325 : 279];
  if (!offs || !cnts) throw new GtfError('BAD_TIFF', 'The TIFF has no image data offsets.');
  const across = Math.ceil(W / tw), raw = new Uint8Array(W * H * bytes);
  for (let b = 0; b < offs.length; b++) {
    const bx = tiled ? (b % across) * tw : 0, by = tiled ? Math.floor(b / across) * th : b * th, bh = Math.min(th, H - by), rowsInBlock = tiled ? th : bh, len = tw * rowsInBlock * bytes;
    if (bh <= 0) continue;
    const src = u8.subarray(offs[b], offs[b] + cnts[b]);
    let blk = comp === 1 ? src : comp === 5 ? gtfLzw(src, len) : comp === 32773 ? gtfPackBits(src, len) : iflInflate(src, len);
    if (pred === 2) { blk = new Uint8Array(blk); const dd = new DataView(blk.buffer);
      for (let r = 0; r < rowsInBlock; r++) for (let c = 1; c < tw; c++) { const o = (r * tw + c) * bytes, q = o - bytes;
        if (bytes === 1) blk[o] = (blk[o] + blk[q]) & 255; else if (bytes === 2) dd.setUint16(o, (dd.getUint16(o, le) + dd.getUint16(q, le)) & 65535, le); else if (bytes === 4) dd.setUint32(o, (dd.getUint32(o, le) + dd.getUint32(q, le)) >>> 0, le); } }
    if (pred === 3) { const o2 = new Uint8Array(blk.length); for (let r = 0; r < rowsInBlock; r++) { const R = blk.subarray(r * tw * bytes, (r + 1) * tw * bytes), t = new Uint8Array(R); for (let k = 1; k < t.length; k++) t[k] = (t[k] + t[k - 1]) & 255;
      for (let c = 0; c < tw; c++) for (let k = 0; k < bytes; k++) o2[(r * tw + c) * bytes + (le ? bytes - 1 - k : k)] = t[k * tw + c]; } blk = o2; }
    for (let r = 0; r < bh; r++) { const n = Math.min(tw, W - bx) * bytes; raw.set(blk.subarray(r * tw * bytes, r * tw * bytes + n), ((by + r) * W + bx) * bytes); }
  }
  const dv = new DataView(raw.buffer), N = W * H, values = new Float64Array(N);
  const get = fmt === 3 ? (bytes === 4 ? o => dv.getFloat32(o, le) : o => dv.getFloat64(o, le)) : fmt === 2 ? (bytes === 1 ? o => dv.getInt8(o) : bytes === 2 ? o => dv.getInt16(o, le) : o => dv.getInt32(o, le)) : (bytes === 1 ? o => dv.getUint8(o) : bytes === 2 ? o => dv.getUint16(o, le) : o => dv.getUint32(o, le));
  const ndTxt = tags[42113], nodata = typeof ndTxt === 'string' && ndTxt.trim() !== '' ? Number(ndTxt) : NaN;
  let nNo = 0; for (let k = 0; k < N; k++) { const v = get(k * bytes); if (v !== v || v === nodata) { values[k] = NaN; nNo++; } else values[k] = v; }
  // georeferencing
  const keys = tags[34735] || [], gk = {}; for (let i = 4; i + 3 < keys.length; i += 4) gk[keys[i]] = keys[i + 3];
  if (gk[1024] === 1 || gk[3072]) throw new GtfError('PROJECTED', 'This GeoTIFF is in a projected coordinate system: the app needs latitude/longitude (for GEBCO and ETOPO choose the standard download).');
  const pointGrid = gk[1025] === 2;
  let west, north, dLon, dLat;
  if (tags[33550] && tags[33922]) { const s = tags[33550], t = tags[33922]; dLon = s[0]; dLat = s[1]; west = t[3] - t[0] * dLon; north = t[4] + t[1] * dLat; }
  else if (tags[34264]) { const m = tags[34264]; if (m[1] || m[4]) throw new GtfError('ROTATED', 'Rotated GeoTIFFs are not supported.'); dLon = m[0]; dLat = -m[5]; west = m[3]; north = m[7]; }
  else throw new GtfError('NO_GEO', 'This TIFF has no map position (it is not a GeoTIFF). Choose the "Data GeoTIFF" download.');
  if (pointGrid) { west -= dLon / 2; north += dLat / 2; }
  if (!(dLon > 0 && dLat > 0) || Math.abs(north) > 91 || Math.abs(west) > 361) throw new GtfError('NO_GEO', 'The GeoTIFF position does not look like latitude/longitude degrees.');
  const notes = [`${W} x ${H} cells of ${(dLat * 3600).toFixed(dLat * 3600 < 100 ? 1 : 0)} arc-seconds, ${fmt === 3 ? 'floating point' : fmt === 2 ? 'signed integer' : 'unsigned integer'} ${bps}-bit, ${{ 1: 'uncompressed', 5: 'LZW', 8: 'Deflate', 32946: 'Deflate', 32773: 'PackBits' }[comp]}.`];
  if (nNo) notes.push(`${nNo} cells have no data.`);
  return { width: W, height: H, values, west, north, dLon, dLat, pointGrid, sampleType: `${fmt === 3 ? 'float' : fmt === 2 ? 'int' : 'uint'}${bps}`, compression: comp, notes };
}

// ---------- GEBCO TID ----------
/** GEBCO Type Identifier classes: direct measurement (10-17), indirect/predicted (40-47), unknown (70-72), land (0). */
export function gtfTidClass(v) { return v === 0 ? 'land' : v >= 10 && v <= 19 ? 'measured' : v >= 40 && v <= 49 ? 'predicted' : v >= 70 && v <= 79 ? 'unknown' : 'other'; }
export const GTF_TID_WORDS = { measured: 'measured directly (multibeam, single-beam, lidar, seismic and similar)', predicted: 'estimated (satellite gravity, interpolation, chart contours)', unknown: 'from earlier grids of unknown source' };
/** Shares of sea cells by TID class: { measured, predicted, unknown, n } (fractions 0-1); values: TID numbers (NaN skipped). */
export function gtfTidShares(values) {
  const c = { measured: 0, predicted: 0, unknown: 0, other: 0 }; let n = 0;
  for (const v of values) { if (!(v === v)) continue; const k = gtfTidClass(v); if (k === 'land') continue; c[k]++; n++; }
  return { measured: n ? c.measured / n : 0, predicted: n ? c.predicted / n : 0, unknown: n ? (c.unknown + c.other) / n : 0, n };
}
/** One sentence on how a box's seabed was measured, from TID shares. */
export const gtfTidSentence = s => (s && s.n ? `Of the sea cells, ${Math.round(s.measured * 100)}% were measured directly, ${Math.round(s.predicted * 100)}% estimated (mostly from satellite gravity) and ${Math.round(s.unknown * 100)}% come from earlier grids (GEBCO TID).` : '');

// ---------- in-memory NetCDF-3 ----------
function gtfNcWriter() {
  const parts = []; let len = 0;
  const w = { u8: a => { parts.push(a); len += a.length; }, i32: v => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, false); w.u8(b); },
    name: s => { const b = new TextEncoder().encode(s); w.i32(b.length); w.u8(b); w.pad(b.length); }, pad: n => { if (n % 4) w.u8(new Uint8Array(4 - (n % 4))); }, len: () => len, parts };
  return w;
}
/**
 * NetCDF-3 classic bytes from a GeoTIFF read with gtfRead (elevation, positive up) and an optional TID GeoTIFF of the same grid:
 * dims lat, lon (latitude ascending, cell centres); vars lat, lon (double), elevation (short, metres, _FillValue -32767), tid (byte, _FillValue 127).
 */
export function gtfToNetcdf(elev, tid = null, meta = {}) {
  const W = elev.width, H = elev.height, useTid = tid && tid.width === W && tid.height === H;
  const lat = new Float64Array(H), lon = new Float64Array(W);
  for (let i = 0; i < H; i++) lat[i] = elev.north - (H - 1 - i + 0.5) * elev.dLat;
  for (let j = 0; j < W; j++) { let L = elev.west + (j + 0.5) * elev.dLon; if (L > 180) L -= 360; lon[j] = L; }
  const attrText = (w, name, s) => { w.name(name); w.i32(2); const b = new TextEncoder().encode(s); w.i32(b.length); w.u8(b); w.pad(b.length); };
  const attrNum = (w, name, type, v) => { w.name(name); w.i32(type); w.i32(1); const b = new Uint8Array(4), d = new DataView(b.buffer); if (type === 3) d.setInt16(0, v, false); else if (type === 1) d.setInt8(0, v); else d.setInt32(0, v, false); w.u8(type === 3 ? b.subarray(0, 2) : type === 1 ? b.subarray(0, 1) : b); w.pad(type === 3 ? 2 : type === 1 ? 1 : 4); };
  const vars = [
    { name: 'lat', dims: [0], type: 6, size: H * 8, attrs: w => { attrText(w, 'units', 'degrees_north'); attrText(w, 'standard_name', 'latitude'); } },
    { name: 'lon', dims: [1], type: 6, size: W * 8, attrs: w => { attrText(w, 'units', 'degrees_east'); attrText(w, 'standard_name', 'longitude'); } },
    { name: 'elevation', dims: [0, 1], type: 3, size: H * W * 2, attrs: w => { attrText(w, 'units', 'm'); attrText(w, 'standard_name', 'height_above_mean_sea_level'); attrText(w, 'long_name', 'Elevation relative to sea level'); attrNum(w, '_FillValue', 3, -32767); } },
  ];
  if (useTid) vars.push({ name: 'tid', dims: [0, 1], type: 1, size: H * W, attrs: w => { attrText(w, 'long_name', 'GEBCO Type Identifier (how each cell was measured)'); attrNum(w, '_FillValue', 1, 127); } });
  const hdr = off => {
    const w = gtfNcWriter(); w.u8(new Uint8Array([67, 68, 70, 1])); w.i32(0);
    w.i32(10); w.i32(2); w.name('lat'); w.i32(H); w.name('lon'); w.i32(W);
    w.i32(12); w.i32(2); attrText(w, 'title', meta.title || 'GeoTIFF import'); attrText(w, 'source', meta.source || '');
    w.i32(11); w.i32(vars.length); let o = off;
    for (const v of vars) { w.name(v.name); w.i32(v.dims.length); for (const d of v.dims) w.i32(d); const aw = gtfNcWriter(); let na = 0; const cnt = { name: aw.name, i32: aw.i32, u8: aw.u8, pad: aw.pad }; v.attrs({ ...cnt, name: s => { na++; aw.name(s); } });
      w.i32(12); w.i32(na); for (const p of aw.parts) w.u8(p); w.i32(v.type); const vs = Math.ceil(v.size / 4) * 4; w.i32(vs); w.i32(o); o += vs; }
    return w;
  };
  const begin = hdr(0).len(), h = hdr(begin), total = begin + vars.reduce((s, v) => s + Math.ceil(v.size / 4) * 4, 0), out = new Uint8Array(total);
  let p = 0; for (const a of h.parts) { out.set(a, p); p += a.length; }
  const dv = new DataView(out.buffer); p = begin;
  for (let i = 0; i < H; i++) dv.setFloat64(p + i * 8, lat[i], false); p += H * 8;
  for (let j = 0; j < W; j++) dv.setFloat64(p + j * 8, lon[j], false); p += W * 8;
  for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) { const v = elev.values[(H - 1 - i) * W + j]; dv.setInt16(p + (i * W + j) * 2, v === v ? Math.max(-32766, Math.min(32767, Math.round(v))) : -32767, false); }
  p += Math.ceil(H * W * 2 / 4) * 4;
  if (useTid) for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) { const v = tid.values[(H - 1 - i) * W + j]; out[p + i * W + j] = v === v ? v & 255 : 127; }
  return out;
}
/**
 * Bytes of a .tif or a GEBCO .zip (or several files picked together) -> { bytes (NetCDF-3), name, notes, tidShares | null }.
 * files: [{ name, data: Uint8Array }]. The elevation GeoTIFF is the one without "tid" in its name; a TID GeoTIFF of the same grid is attached.
 */
export function gtfImportFiles(files) {
  const all = [];
  for (const f of files) { if (gtfIsZip(f.data)) for (const z of gtfUnzip(f.data)) all.push(z); else all.push(f); }
  const tifs = all.filter(f => gtfIsTiff(f.data) && /\.tiff?$/i.test(f.name));
  if (!tifs.length) throw new GtfError('NO_TIFF', 'No GeoTIFF (.tif) was found. For GEBCO choose "Geotiff (Data)" as the format.');
  const isTid = f => /(^|[_\-.])tid([_\-.]|$)/i.test(f.name.split('/').pop());
  const el = tifs.filter(f => !isTid(f)), td = tifs.filter(isTid);
  if (!el.length) throw new GtfError('ONLY_TID', 'Only a TID grid was found: it says how the seabed was measured but holds no depths. Download the Bathymetry layer too.');
  if (el.length > 1) throw new GtfError('SEVERAL', `${el.length} depth GeoTIFFs were found (${el.map(f => f.name.split('/').pop()).join(', ')}): import them one at a time.`);
  const E = gtfRead(el[0].data); let D = null;
  const nameE = el[0].name.split('/').pop(), notes = [...E.notes];
  if (td.length) {
    const want = nameE.replace(/\.tiff?$/i, '').replace(/^gebco_(\d+)_/i, 'gebco_$1_tid_'), pick = td.find(f => f.name.split('/').pop().replace(/\.tiff?$/i, '') === want) || td[0];
    try { D = gtfRead(pick.data); if (D.width !== E.width || D.height !== E.height) { notes.push('The TID grid has a different size from the depths and was not used.'); D = null; } } catch (e) { notes.push('The TID grid could not be read: ' + e.message); D = null; }
  }
  const tidShares = D ? gtfTidShares(D.values) : null;
  if (tidShares) notes.push(gtfTidSentence(tidShares).replace('Of the sea cells', 'Over the whole file, of the sea cells'));
  const gebco = /^gebco_\d{4}/i.test(nameE);
  const bytes = gtfToNetcdf(E, D, { title: gebco ? `GEBCO grid (${nameE})` : nameE, source: gebco ? 'GEBCO Compilation Group, GEBCO Grid (public domain; not for navigation)' : 'GeoTIFF' });
  return { bytes, name: nameE.replace(/\.tiff?$/i, '') + '.tif', notes, tidShares, hasTid: !!D };
}
