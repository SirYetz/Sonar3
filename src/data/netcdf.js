// NetCDF classic reader: CDF-1 (classic), CDF-2 (64-bit offset) and CDF-5 (64-bit data). Pure and DOM-free (page, Web Worker, Node 22).
// Format: NetCDF Users Guide, "File Format Specifications" (classic and 64-bit offset) and the PnetCDF CDF-5 extension. Everything is big-endian.
// Header: magic 'C','D','F',version; numrecs; dim_list; gatt_list; var_list. Counts/lengths are 4 bytes (8 in CDF-5), variable 'begin' offsets are
// 4 bytes in CDF-1 and 8 bytes in CDF-2/CDF-5. Fixed variables are one row-major block at 'begin'; record variables are interleaved: record r of a
// variable is at begin + r * recsize, recsize = sum of the (4-byte padded) record slabs, except when there is exactly one record variable (no padding).
// Reads are lazy: only the bytes of the requested hyperslab are decoded. A Blob/File can be opened with ncOpenBlob and read with ncReadAsync, which
// fetches only the header and the byte ranges a hyperslab needs (a 450 MB global grid is never loaded whole).
// v81: NetCDF-4 files are HDF5 underneath: read by data/hdf5.js (format 'hdf5'); ncOpen / ncOpenBlob / ncRead / ncReadAsync dispatch to it, and its
// errors come back as NcError with code H5_* plus h5code (H5-01 ...) and the explanation in hint.
// Units: none (raw file values). CF unpacking in ncRead: real = stored * scale_factor + add_offset, missing (NaN) from _FillValue, missing_value,
// valid_min / valid_max / valid_range and the default fill values; _Unsigned = "true" reinterprets signed bytes, shorts and ints. v85: in float and
// double variables that are not packed, values of 1e30 or more (either sign) are missing too: ocean models write 1e35 on land and below the seabed,
// sometimes without a _FillValue attribute, and no real value is that large.

import { h5Open, h5MemSource, h5OpenBlob, h5ReadRaw, h5ReadRawAsync, H5_CODE_TEXT } from './hdf5.js';
// nc_type codes 1..11 (7..11 only in CDF-5).
export const NC_TYPES = [null,
  { name: 'byte', size: 1 }, { name: 'char', size: 1 }, { name: 'short', size: 2 }, { name: 'int', size: 4 }, { name: 'float', size: 4 },
  { name: 'double', size: 8 }, { name: 'ubyte', size: 1 }, { name: 'ushort', size: 2 }, { name: 'uint', size: 4 }, { name: 'int64', size: 8 },
  { name: 'uint64', size: 8 }];
// Default fill values (NUG; CDF-5 types from netcdf.h). Int64 values are given as Numbers (not exact beyond 2^53, see ncRead).
export const NC_DEFAULT_FILL = [null, -127, 0, -32767, -2147483647, 9.9692099683868690e+36, 9.9692099683868690e+36, 255, 65535, 4294967295,
  -9223372036854775806, 18446744073709551614];
const ncArrayCtors = [null, Int8Array, Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array,
  BigInt64Array, BigUint64Array];
const ncGetters = [null,
  (d, o) => d.getInt8(o), (d, o) => d.getUint8(o), (d, o) => d.getInt16(o), (d, o) => d.getInt32(o), (d, o) => d.getFloat32(o),
  (d, o) => d.getFloat64(o), (d, o) => d.getUint8(o), (d, o) => d.getUint16(o), (d, o) => d.getUint32(o), (d, o) => d.getBigInt64(o),
  (d, o) => d.getBigUint64(o)];

// Error with a machine-readable code: NOT_NETCDF, NETCDF4_HDF5, HDF4, GRIB, COMPRESSED, TEXT, HTML, EMPTY, BAD_VERSION, BAD_HEADER, TRUNCATED,
// NEED_BYTES (internal: the header continues past the bytes loaded so far), NO_VARIABLE, BAD_SELECTION, NOT_NUMERIC.
export class NcError extends Error {
  constructor(code, message, info = {}) { super(message); this.name = 'NcError'; this.code = code; Object.assign(this, info); }
}

export const ncU8 = b => b instanceof Uint8Array ? b : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b);
const ncAscii = (u8, a, n) => { let s = ''; for (let i = a; i < Math.min(u8.length, a + n); i++) s += String.fromCharCode(u8[i]); return s; };
const NC_HDF5_SIG = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a];
export const ncHasHdf5SigAt = (u8, off) => off + 8 <= u8.length && NC_HDF5_SIG.every((b, i) => u8[off + i] === b);

/**
 * What kind of file the leading bytes are. Returns { format, supported, code, message, hint, version?, offset? }. format is one of cdf1, cdf2, cdf5,
 * hdf5, hdf4, grib, gzip, zip, bzip2, cdl, html, opendap, empty, unknown. hdf5 is checked at offset 0 and at the user-block offsets 512, 1024, 2048...
 * that fall inside the bytes given (ncOpenBlob also checks further into a large file).
 */
/* The one-time conversions offered for NetCDF-4 files (the netCDF tools, NCO, CDO, or Python with xarray; any of them on any machine). */
export const NC_HDF5_HINT = 'Convert it once to NetCDF classic, then import the new file: "nccopy -k classic in.nc out.nc" (netCDF tools), "ncks -3 in.nc out.nc" (NCO), "cdo -f nc copy in.nc out.nc" (CDO), or in Python: python -c "import xarray as x; x.open_dataset(\'in.nc\').to_netcdf(\'out.nc\', format=\'NETCDF3_64BIT\')". Or choose the NetCDF-3 / classic download option where the data portal offers one.';
export function ncDetect(bytes) {
  const u8 = ncU8(bytes), n = u8.length;
  const no = (format, code, message, hint = '', extra = {}) => ({ format, supported: false, code, message, hint, ...extra });
  const reexport = 'Re-export it as NetCDF classic, e.g. "nccopy -k classic in.nc out.nc" (netCDF tools), "ncks -3 in.nc out.nc" (NCO) or "cdo -f nc copy in.nc out.nc" (CDO), or download the GeoTIFF / ASCII grid / CSV option instead.';
  if (n === 0) return no('empty', 'EMPTY', 'The file is empty.');
  if (n >= 4 && u8[0] === 0x43 && u8[1] === 0x44 && u8[2] === 0x46) {
    const v = u8[3];
    if (v === 1 || v === 2 || v === 5) return { format: 'cdf' + v, version: v, supported: true, code: '', message: ['', 'NetCDF classic (CDF-1)', 'NetCDF 64-bit offset (CDF-2)', '', '', 'NetCDF 64-bit data (CDF-5)'][v], hint: '' };
    return no('unknown', 'BAD_VERSION', `The file starts like NetCDF ("CDF") but has an unknown version byte ${v}.`, 'Only versions 1, 2 and 5 exist.');
  }
  for (let off = 0; off + 8 <= n; off = off === 0 ? 512 : off * 2) {
    if (ncHasHdf5SigAt(u8, off)) return { format: 'hdf5', version: 4, supported: true, code: '', message: 'NetCDF-4 / HDF5' + (off ? ` (after a ${off}-byte user block)` : ''), hint: '', offset: off };
  }
  if (n >= 4 && u8[0] === 0x0e && u8[1] === 0x03 && u8[2] === 0x13 && u8[3] === 0x01) return no('hdf4', 'HDF4', 'This is an HDF4 file (not NetCDF). HDF4 is not supported.', reexport);
  if (ncAscii(u8, 0, 4) === 'GRIB') return no('grib', 'GRIB', 'This is a GRIB file (weather-model format), not NetCDF. GRIB is not supported.', 'Convert with "cdo -f nc copy in.grb out.nc" or download the NetCDF / CSV option.');
  if (u8[0] === 0x1f && u8[1] === 0x8b) return no('gzip', 'COMPRESSED', 'This file is gzip-compressed (.gz). Unzip it first, then open the .nc inside.');
  if (ncAscii(u8, 0, 4) === 'PK\x03\x04') return no('zip', 'COMPRESSED', 'This is a ZIP archive. Extract it first, then open the .nc inside.');
  if (ncAscii(u8, 0, 3) === 'BZh') return no('bzip2', 'COMPRESSED', 'This file is bzip2-compressed. Decompress it first.');
  const head = ncAscii(u8, 0, 512).replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart();
  if (/^netcdf\s+\S+\s*\{/.test(head)) return no('cdl', 'TEXT', 'This is a CDL text listing (ncdump output), not a binary NetCDF file.', 'Open the original .nc file, or rebuild it with "ncgen -o out.nc file.cdl".');
  if (/^<(!doctype\s+html|html|\?xml|head|body)/i.test(head)) return no('html', 'HTML', 'This is a web page (HTML/XML), not NetCDF: the download probably failed or needed a login.', 'Download the file again and check its size.');
  if (/^(Dataset|Attributes)\s*\{/.test(head)) return no('opendap', 'TEXT', 'This is an OPeNDAP text response (DDS/DAS), not a NetCDF file.', 'Ask the server for the ".nc" (binary) response instead.');
  return no('unknown', 'NOT_NETCDF', 'Not a NetCDF file (it does not start with "CDF" or the HDF5 signature).', 'Check that this is the .nc file itself.');
}

// ---------- byte sources ----------
// A source gives DataViews over [off, off + len). mem: the whole file in memory. prefix: the first bytes of a larger file (NEED_BYTES beyond them).
// ranges: byte ranges fetched for one read.
export function ncMemSource(u8) {
  return { kind: 'mem', size: u8.length, u8, view(off, len) {
    if (off < 0 || off + len > u8.length) throw new NcError('TRUNCATED', `The file is truncated: bytes ${off}..${off + len} requested, the file has ${u8.length}.`, { offset: off, length: len });
    return new DataView(u8.buffer, u8.byteOffset + off, len);
  } };
}
function ncPrefixSource(u8, size, blob) {
  return { kind: 'blob', size, u8, blob, view(off, len) {
    if (off < 0 || off + len > size) throw new NcError('TRUNCATED', `The file is truncated: bytes ${off}..${off + len} requested, the file has ${size}.`, { offset: off, length: len });
    if (off + len > u8.length) throw new NcError('NEED_BYTES', 'More of the file is needed.', { need: off + len });
    return new DataView(u8.buffer, u8.byteOffset + off, len);
  } };
}
export function ncRangeSource(size, ranges) {
  return { kind: 'ranges', size, view(off, len) {
    for (const r of ranges) if (off >= r.off && off + len <= r.off + r.u8.length) return new DataView(r.u8.buffer, r.u8.byteOffset + off - r.off, len);
    throw new NcError('TRUNCATED', `Bytes ${off}..${off + len} are not available (file truncated?).`, { offset: off, length: len });
  } };
}

// ---------- header ----------
const NC_DIMENSION = 10, NC_VARIABLE = 11, NC_ATTRIBUTE = 12;
function ncHeaderReader(src, version) {
  let pos = 4;
  const big = version === 5;
  const r = {
    get pos() { return pos; },
    i32() { const v = src.view(pos, 4).getInt32(0); pos += 4; return v; },
    u32() { const v = src.view(pos, 4).getUint32(0); pos += 4; return v; },
    u64() {
      const b = src.view(pos, 8).getBigUint64(0); pos += 8;
      if (b > BigInt(Number.MAX_SAFE_INTEGER)) throw new NcError('BAD_HEADER', `A size or offset in the header is too large (${b}).`);
      return Number(b);
    },
    nonNeg() { return big ? r.u64() : r.u32(); },
    bytes(n) { const d = src.view(pos, n); pos += n + ((4 - (n % 4)) % 4); return new Uint8Array(d.buffer, d.byteOffset, n); },
    name() {
      const n = r.nonNeg();
      if (n > 1e6) throw new NcError('BAD_HEADER', `Implausible name length ${n} at byte ${pos}.`);
      return new TextDecoder('utf-8').decode(r.bytes(n));
    },
  };
  return r;
}
function ncAttrValue(type, n, raw) {
  if (type === 2) { let s = new TextDecoder('utf-8').decode(raw); const z = s.indexOf('\0'); if (z >= 0) s = s.slice(0, z); return s; }
  const T = NC_TYPES[type], dv = new DataView(raw.buffer, raw.byteOffset, raw.length), get = ncGetters[type], out = [];
  for (let i = 0; i < n; i++) { const v = get(dv, i * T.size); out.push(typeof v === 'bigint' ? Number(v) : v); }
  return n === 1 ? out[0] : out;
}
function ncReadAttrs(r, version, where) {
  const tag = r.i32(), count = r.nonNeg(), attrs = Object.create(null), types = Object.create(null);
  if (tag === 0 && count === 0) return { attrs, types };
  if (tag !== NC_ATTRIBUTE) throw new NcError('BAD_HEADER', `Attribute list of ${where}: expected tag 12, found ${tag} at byte ${r.pos - 4 - (version === 5 ? 8 : 4)}.`);
  for (let i = 0; i < count; i++) {
    const name = r.name(), type = r.i32(), n = r.nonNeg();
    if (!(type >= 1 && type <= (version === 5 ? 11 : 6))) throw new NcError('BAD_HEADER', `Attribute ${name} of ${where} has an invalid type code ${type}.`);
    attrs[name] = ncAttrValue(type, n, r.bytes(n * NC_TYPES[type].size));
    types[name] = type;
  }
  return { attrs, types };
}
function ncParseHeader(src, fileName) {
  const m = src.view(0, 4), det = ncDetect(new Uint8Array(m.buffer, m.byteOffset, 4));
  if (!det.supported) throw new NcError(det.code, det.message, { format: det.format, hint: det.hint });
  const version = det.version, r = ncHeaderReader(src, version);
  // numrecs: all bits set = "streaming" (count unknown, inferred from the file size below).
  let numrecs;
  if (version === 5) { const b = src.view(4, 8).getBigUint64(0); numrecs = b === 0xFFFFFFFFFFFFFFFFn ? -1 : Number(b); r.bytes(8); }
  else { const u = src.view(4, 4).getUint32(0); numrecs = u === 0xFFFFFFFF ? -1 : u; r.bytes(4); }
  const dims = [];
  {
    const tag = r.i32(), count = r.nonNeg();
    if (!(tag === 0 && count === 0)) {
      if (tag !== NC_DIMENSION) throw new NcError('BAD_HEADER', `Dimension list: expected tag 10, found ${tag}.`);
      for (let i = 0; i < count; i++) { const name = r.name(), len = r.nonNeg(); dims.push({ id: i, name, len, isRecord: len === 0 }); }
    }
  }
  if (dims.filter(d => d.isRecord).length > 1) throw new NcError('BAD_HEADER', 'More than one unlimited (record) dimension: not a classic NetCDF file.');
  const g = ncReadAttrs(r, version, 'the file');
  const vars = [];
  {
    const tag = r.i32(), count = r.nonNeg();
    if (!(tag === 0 && count === 0)) {
      if (tag !== NC_VARIABLE) throw new NcError('BAD_HEADER', `Variable list: expected tag 11, found ${tag}.`);
      for (let i = 0; i < count; i++) {
        const name = r.name(), nd = r.nonNeg(), dimIds = [];
        if (nd > 1024) throw new NcError('BAD_HEADER', `Variable ${name} claims ${nd} dimensions.`);
        for (let k = 0; k < nd; k++) { const id = r.nonNeg(); if (id >= dims.length) throw new NcError('BAD_HEADER', `Variable ${name} uses dimension id ${id}, only ${dims.length} exist.`); dimIds.push(id); }
        const a = ncReadAttrs(r, version, `variable ${name}`);
        const type = r.i32();
        if (!(type >= 1 && type <= (version === 5 ? 11 : 6))) throw new NcError('BAD_HEADER', `Variable ${name} has an invalid type code ${type}.`);
        const vsize = r.nonNeg(), begin = version === 1 ? r.u32() : r.u64();
        dimIds.forEach((id, k) => { if (dims[id].isRecord && k !== 0) throw new NcError('BAD_HEADER', `Variable ${name}: the record dimension must come first.`); });
        const isRecord = nd > 0 && dims[dimIds[0]].isRecord, size = NC_TYPES[type].size;
        let slabElems = 1; for (let k = isRecord ? 1 : 0; k < nd; k++) slabElems *= dims[dimIds[k]].len;
        vars.push({ id: i, name, dimIds, dims: dimIds.map(id => dims[id].name), type, typeName: NC_TYPES[type].name, size, attrs: a.attrs, attrTypes: a.types,
          vsize, begin, isRecord, slabElems, slabBytes: slabElems * size, shape: null });
      }
    }
  }
  const headerBytes = r.pos;
  const recVars = vars.filter(v => v.isRecord);
  const recsize = recVars.length === 1 ? recVars[0].slabBytes : recVars.reduce((s, v) => s + v.slabBytes + ((4 - (v.slabBytes % 4)) % 4), 0);
  const warnings = [];
  if (numrecs === -1) {
    const first = recVars.length ? Math.min(...recVars.map(v => v.begin)) : src.size;
    numrecs = recsize > 0 ? Math.max(0, Math.floor((src.size - first) / recsize)) : 0;
    warnings.push(`Record count was "streaming" (unknown): ${numrecs} records inferred from the file size.`);
  }
  for (const v of vars) {
    v.shape = v.dimIds.map(id => dims[id].isRecord ? numrecs : dims[id].len);
    v.nelems = v.shape.reduce((a, b) => a * b, 1);
    const end = v.isRecord ? (numrecs > 0 ? v.begin + (numrecs - 1) * recsize + v.slabBytes : v.begin) : v.begin + v.slabBytes;
    v.truncated = end > src.size;
    if (v.truncated) warnings.push(`Variable ${v.name}: its data run past the end of the file (needs ${end} bytes, file has ${src.size}): the file is truncated.`);
    if (v.begin < headerBytes && v.nelems > 0) warnings.push(`Variable ${v.name}: data offset ${v.begin} lies inside the header.`);
  }
  return { format: det.format, version, formatLabel: det.message, name: fileName || '', size: src.size, numrecs, recsize, headerBytes, dims,
    recordDim: dims.find(d => d.isRecord) || null, attrs: g.attrs, attrTypes: g.types, vars, warnings, src };
}

/** Open a NetCDF classic file held in memory (ArrayBuffer, Uint8Array or any typed array view). Throws NcError. */
export function ncOpen(bytes, { name = '' } = {}) {
  const u8 = ncU8(bytes), det = ncDetect(u8);
  if (!det.supported) throw new NcError(det.code, det.message, { format: det.format, hint: det.hint });
  if (det.format === 'hdf5') { try { return ncH5Finish(h5Open(h5MemSource(u8), { name })); } catch (e) { throw ncFromH5(e); } }
  try { return ncParseHeader(ncMemSource(u8), name); }
  catch (e) {
    if (e.code === 'TRUNCATED') throw new NcError('TRUNCATED', `The file is truncated inside its header (${u8.length} bytes): it was probably cut short while downloading.`, { format: det.format });
    throw e;
  }
}
/** Like ncOpen but never throws: { ok: true, file } or { ok: false, error: { code, message, hint, format } }. */
export function ncTryOpen(bytes, opts = {}) {
  try { return { ok: true, file: ncOpen(bytes, opts), error: null }; }
  catch (e) { return { ok: false, file: null, error: { code: e.code || 'ERROR', message: e.message, hint: e.hint || '', format: e.format || 'unknown' } }; }
}
/** v81: HDF5 errors as NcError (code H5_*, h5code, hint = the explanation of the code). NEED (bytes not read yet) becomes LAZY_MISS. */
export function ncFromH5(e) {
  if (e instanceof NcError) return e;
  if (e && e.kind === 'NEED') return new NcError('LAZY_MISS', 'This part of the large file was not read (the reader asked for bytes outside what was fetched). Cut the file to a smaller box (for example with ncks -d) and import that.', { format: 'hdf5', h5code: 'H5-61', hint: H5_CODE_TEXT['H5-61'] });
  const where = e && e.stack ? String(e.stack).split('\n').slice(1, 4).map(l => l.trim().replace(/^at /, '').replace(/ \(.*$/, '')).join(' < ') : '';
  if (e && e.h5code) return new NcError(e.code, `${e.h5code}: ${e.message}`, { format: 'hdf5', h5code: e.h5code, hint: H5_CODE_TEXT[e.h5code] || '', filter: e.filter, at: e.at, where });
  const x = new NcError('H5_INTERNAL', `H5-99: ${e && e.message ? e.message : String(e)}`, { format: 'hdf5', h5code: 'H5-99', hint: H5_CODE_TEXT['H5-99'] });
  x.where = where; return x;
}
// Give HDF5 variables the fields the classic code paths look at (bytes per record slab: the whole variable).
function ncH5Finish(file) { for (const v of file.vars) v.slabBytes = v.shape.reduce((a, b) => a * b, 1) * (v.size || 8); return file; }
/** Open a Blob or File without loading it: reads the header (growing the prefix as needed). Data reads then go through ncReadAsync. */
export async function ncOpenBlob(blob, { name = '', pageSize, firstBytes } = {}) {
  const size = blob.size;
  let n = Math.min(size, 65536);
  for (;;) {
    const u8 = new Uint8Array(await blob.slice(0, n).arrayBuffer());
    let det = ncDetect(u8);
    if (!det.supported && det.code === 'NOT_NETCDF') {
      for (let off = 512; off + 8 <= size; off *= 2) {
        if (off + 8 <= u8.length) continue;
        const s = new Uint8Array(await blob.slice(off, off + 8).arrayBuffer());
        if (ncHasHdf5SigAt(s, 0)) { det = { format: 'hdf5', supported: true, code: '', message: `NetCDF-4 / HDF5 (after a ${off}-byte user block)`, offset: off }; break; }
      }
    }
    if (det.format === 'hdf5' || det.code === 'NETCDF4_HDF5') { try { return ncH5Finish(await h5OpenBlob(blob, { name: name || blob.name || '', pageSize, firstBytes })); } catch (e) { throw ncFromH5(e); } }
    if (!det.supported) throw new NcError(det.code, det.message, { format: det.format, hint: det.hint });
    try { return ncParseHeader(ncPrefixSource(u8, size, blob), name || blob.name || ''); }
    catch (e) {
      if (e.code === 'NEED_BYTES' && n < size) { n = Math.min(size, Math.max(n * 4, e.need + 4096)); continue; }
      if (e.code === 'TRUNCATED') throw new NcError('TRUNCATED', `The file is truncated inside its header (${size} bytes).`, { format: det.format });
      throw e;
    }
  }
}

// ---------- lookup ----------
export function ncVar(file, name) {
  const v = typeof name === 'object' && name ? name : file.vars.find(q => q.name === name);
  if (!v) throw new NcError('NO_VARIABLE', `No variable "${name}" in ${file.name || 'the file'}. Variables: ${file.vars.map(q => q.name).join(', ')}.`);
  return v;
}
export const ncHasVar = (file, name) => file.vars.some(q => q.name === name);
export const ncDim = (file, name) => file.dims.find(d => d.name === name) || null;
/** Attribute value (string for char, Number for a single value, array otherwise); varName null for a global attribute. */
export function ncAttr(file, varName, att) {
  const a = varName == null ? file.attrs : ncVar(file, varName).attrs;
  return Object.prototype.hasOwnProperty.call(a, att) ? a[att] : undefined;
}

// ---------- hyperslab ----------
/**
 * Normalise a selection to { start[], count[], stride[] }. Accepts undefined (everything), { start, count, stride } arrays, or an object keyed by
 * dimension name with a number (one index) or [start, count, stride] (count -1 = to the end).
 */
export function ncSelection(v, sel) {
  const nd = v.shape.length, start = new Array(nd).fill(0), count = v.shape.slice(), stride = new Array(nd).fill(1);
  if (sel && (sel.start || sel.count || sel.stride)) {
    for (let k = 0; k < nd; k++) {
      if (sel.start && sel.start[k] != null) start[k] = sel.start[k];
      if (sel.stride && sel.stride[k] != null) stride[k] = sel.stride[k];
      count[k] = sel.count && sel.count[k] != null && sel.count[k] >= 0 ? sel.count[k] : Math.ceil((v.shape[k] - start[k]) / stride[k]);
    }
  } else if (sel) {
    for (const key of Object.keys(sel)) {
      const k = v.dims.indexOf(key);
      if (k < 0) throw new NcError('BAD_SELECTION', `Variable ${v.name} has no dimension "${key}" (it has ${v.dims.join(', ') || 'none'}).`);
      const s = sel[key];
      if (typeof s === 'number') { start[k] = s; count[k] = 1; }
      else { start[k] = s[0] ?? 0; stride[k] = s[2] ?? 1; count[k] = s[1] != null && s[1] >= 0 ? s[1] : Math.ceil((v.shape[k] - start[k]) / stride[k]); }
    }
  }
  for (let k = 0; k < nd; k++) {
    if (!(Number.isInteger(start[k]) && Number.isInteger(count[k]) && Number.isInteger(stride[k]) && stride[k] >= 1 && start[k] >= 0 && count[k] >= 0))
      throw new NcError('BAD_SELECTION', `Bad selection on ${v.name} dimension ${v.dims[k]}: start ${start[k]}, count ${count[k]}, stride ${stride[k]}.`);
    if (count[k] > 0 && start[k] + (count[k] - 1) * stride[k] >= v.shape[k])
      throw new NcError('BAD_SELECTION', `Selection on ${v.name} dimension ${v.dims[k]} runs past its length ${v.shape[k]} (start ${start[k]}, count ${count[k]}, stride ${stride[k]}).`);
  }
  return { start, count, stride };
}
// Calls fn(offset, elementCount, byteStep) for each innermost run of the selection, in output order.
function ncForRuns(file, v, s, fn) {
  const nd = v.shape.length, size = v.size;
  if (nd === 0) { fn(v.begin, 1, size); return; }
  if (s.count.some(c => c === 0)) return;
  const es = new Array(nd).fill(0);
  let acc = 1;
  for (let k = nd - 1; k >= (v.isRecord ? 1 : 0); k--) { es[k] = acc * size; acc *= v.shape[k]; }
  if (v.isRecord) es[0] = file.recsize;
  const last = nd - 1, step = es[last] * s.stride[last], idx = new Array(nd).fill(0);
  for (;;) {
    let off = v.begin;
    for (let k = 0; k < last; k++) off += (s.start[k] + idx[k] * s.stride[k]) * es[k];
    off += s.start[last] * es[last];
    fn(off, s.count[last], step);
    let k = last - 1;
    while (k >= 0) { if (++idx[k] < s.count[k]) break; idx[k] = 0; k--; }
    if (k < 0) break;
  }
}
function ncDecode(file, src, v, s) {
  const total = s.count.reduce((a, b) => a * b, 1), out = new ncArrayCtors[v.type](total), get = ncGetters[v.type], size = v.size;
  let o = 0;
  ncForRuns(file, v, s, (off, n, step) => {
    const span = (n - 1) * step + size;
    if (span <= 8 * 1048576) { const dv = src.view(off, span); for (let i = 0; i < n; i++) out[o++] = get(dv, i * step); }
    else for (let i = 0; i < n; i++) out[o++] = get(src.view(off + i * step, size), 0);
  });
  return out;
}

/** Raw stored values of a hyperslab in the variable's own type (BigInt64Array / BigUint64Array for int64 / uint64). Returns { data, shape }. */
export function ncReadRaw(file, name, sel, src = file.src) {
  const v = ncVar(file, name), s = ncSelection(v, sel);
  if (file.virtual) return { data: file.virtual.readRaw(v, s), shape: s.count.slice(), dims: v.dims.slice() };
  if (file.format === 'hdf5') { try { return { data: h5ReadRaw(file, v, s), shape: s.count.slice(), dims: v.dims.slice() }; } catch (e) { throw ncFromH5(e); } }
  return { data: ncDecode(file, src, v, s), shape: s.count.slice(), dims: v.dims.slice() };
}

/** Packing and missing-value rules of a variable (CF / NUG): { scale, offset, fill, missing[], vmin, vmax, validPacked, unsigned, packed }. */
export function ncPacking(v) {
  const a = v.attrs, t = v.attrTypes, num = x => Array.isArray(x) ? x[0] : x;
  const scale = typeof num(a.scale_factor) === 'number' ? num(a.scale_factor) : 1, offset = typeof num(a.add_offset) === 'number' ? num(a.add_offset) : 0;
  const unsigned = String(a._Unsigned).toLowerCase() === 'true' && [1, 3, 4].includes(v.type);
  const asType = x => v.type === 5 ? Math.fround(x) : x;
  let fill = a._FillValue !== undefined ? asType(num(a._FillValue)) : (v.type === 1 || v.type === 2 ? null : asType(NC_DEFAULT_FILL[v.type]));
  const missing = a.missing_value === undefined ? [] : [].concat(a.missing_value).filter(x => typeof x === 'number').map(asType);
  let vmin = -Infinity, vmax = Infinity, validType = null;
  if (Array.isArray(a.valid_range) && a.valid_range.length === 2) { vmin = a.valid_range[0]; vmax = a.valid_range[1]; validType = t.valid_range; }
  if (typeof a.valid_min === 'number') { vmin = a.valid_min; validType = t.valid_min; }
  if (typeof a.valid_max === 'number') { vmax = a.valid_max; validType = t.valid_max; }
  const packed = scale !== 1 || offset !== 0;
  // CF: valid_* are in the packed type (compare before unpacking). If they have the type of scale_factor instead, they are unpacked values.
  const validPacked = !packed || validType === v.type || validType == null;
  // Unpacked values have the type of scale_factor / add_offset: compare unpacked valid limits in float precision when those are floats.
  const f32 = packed && (t.scale_factor === 5 || t.add_offset === 5) && !(t.scale_factor === 6 || t.add_offset === 6);
  return { scale, offset, fill, missing, vmin, vmax, validPacked, unsigned, packed, f32, huge: (v.type === 5 || v.type === 6) && !packed };
}

/**
 * Unpacked values of a hyperslab: Float64Array with NaN where missing. Options: mask (default true: _FillValue, missing_value, valid range, default
 * fill, NaN), unpack (default true: scale_factor / add_offset). Returns { data, shape, dims, nMissing, units }. int64 values beyond 2^53 lose precision.
 */
export function ncRead(file, name, sel, { mask = true, unpack = true, src = file.src } = {}) {
  const v = ncVar(file, name);
  if (v.type === 2 || v.type === 12) throw new NcError('NOT_NUMERIC', `Variable ${v.name} is text (${v.typeName}): use ncReadText.`);
  const raw = ncReadRaw(file, v, sel, src), P = ncPacking(v), n = raw.data.length, out = new Float64Array(n);
  const wrap = v.type === 1 ? 256 : v.type === 3 ? 65536 : 4294967296, big = v.type >= 10;
  let nMissing = 0;
  for (let i = 0; i < n; i++) {
    let x = big ? Number(raw.data[i]) : raw.data[i];
    if (mask) {
      if (x !== x || x === P.fill || (P.missing.length && P.missing.includes(x)) || (P.huge && (x >= 1e30 || x <= -1e30))) { out[i] = NaN; nMissing++; continue; }
    }
    if (P.unsigned && x < 0) x += wrap;
    if (mask && P.validPacked && (x < P.vmin || x > P.vmax)) { out[i] = NaN; nMissing++; continue; }
    let y = unpack ? x * P.scale + P.offset : x;
    if (mask && !P.validPacked) { const yc = P.f32 ? Math.fround(y) : y; if (yc < P.vmin || yc > P.vmax) { y = NaN; nMissing++; } }
    out[i] = y;
  }
  return { data: out, shape: raw.shape, dims: raw.dims, nMissing, units: typeof v.attrs.units === 'string' ? v.attrs.units : '' };
}

/** Text of a char variable: a string for 0-D/1-D, otherwise an array of strings (one per last-dimension row), NULs and trailing blanks removed. */
export function ncReadText(file, name, sel) {
  const v = ncVar(file, name);
  if (v.type === 12) { const r = ncReadRaw(file, v, sel); return r.shape.length === 0 ? r.data[0] : Array.from(r.data); }
  if (v.type !== 2) throw new NcError('NOT_NUMERIC', `Variable ${v.name} is not text (it is ${v.typeName}).`);
  const raw = ncReadRaw(file, v, sel), dec = new TextDecoder('utf-8');
  const clean = u => { let s = dec.decode(u); const z = s.indexOf('\0'); if (z >= 0) s = s.slice(0, z); return s.replace(/\s+$/, ''); };
  if (raw.shape.length <= 1) return clean(raw.data);
  const w = raw.shape[raw.shape.length - 1], out = [];
  for (let i = 0; i < raw.data.length; i += w) out.push(clean(raw.data.subarray(i, i + w)));
  return out;
}

/** The byte ranges a hyperslab needs, merged when closer than gapBytes: [{ off, len }]. */
export function ncByteRanges(file, name, sel, gapBytes = 65536) {
  if (file.format === 'hdf5' || file.virtual) throw new NcError('BAD_SELECTION', 'ncByteRanges is for classic files; HDF5 reads use ncReadAsync / ncPrefetchH5.');
  const v = ncVar(file, name), s = ncSelection(v, sel), runs = [];
  ncForRuns(file, v, s, (off, n, step) => {
    const span = (n - 1) * step + v.size;
    if (span <= 8 * 1048576) runs.push([off, off + span]);
    else for (let i = 0; i < n; i++) runs.push([off + i * step, off + i * step + v.size]);
  });
  runs.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of runs) { const l = out[out.length - 1]; if (l && a <= l.off + l.len + gapBytes) l.len = Math.max(l.len, b - l.off); else out.push({ off: a, len: b - a }); }
  return out;
}
/** ncRead (or ncReadText with { text: true }) for a file opened with ncOpenBlob: fetches only the byte ranges the hyperslab needs. */
export async function ncReadAsync(file, name, sel, opts = {}) {
  if (file.virtual) { const v = ncVar(file, name), data = await file.virtual.readRawAsync(v, ncSelection(v, sel)), tmp = { ...file, virtual: { readRaw: () => data } }; return opts.text ? ncReadText(tmp, name, sel) : opts.raw ? ncReadRaw(tmp, name, sel) : ncRead(tmp, name, sel, opts); }
  if (file.format === 'hdf5') { await ncPrefetchH5(file, name, sel); return opts.text ? ncReadText(file, name, sel) : opts.raw ? ncReadRaw(file, name, sel) : ncRead(file, name, sel, opts); }
  if (file.src.kind === 'mem') return opts.text ? ncReadText(file, name, sel) : opts.raw ? ncReadRaw(file, name, sel) : ncRead(file, name, sel, opts);
  const ranges = [];
  for (const r of ncByteRanges(file, name, sel)) {
    if (r.off + r.len > file.size) throw new NcError('TRUNCATED', `Variable ${name}: bytes ${r.off}..${r.off + r.len} lie past the end of the file (${file.size}).`);
    ranges.push({ off: r.off, u8: new Uint8Array(await file.src.blob.slice(r.off, r.off + r.len).arrayBuffer()) });
  }
  const src = ncRangeSource(file.size, ranges);
  if (opts.text) { const f2 = { ...file, src }; return ncReadText(f2, name, sel); }
  if (opts.raw) return ncReadRaw(file, name, sel, src);
  return ncRead(file, name, sel, { ...opts, src });
}
/** v81: large HDF5 files: fetch everything a read needs (metadata and chunks) so that ncRead / ncReadText then run synchronously. */
export async function ncPrefetchH5(file, name, sel) {
  if (file.format !== 'hdf5' || file.h5.src.kind !== 'paged') return;
  const v = ncVar(file, name), s = ncSelection(v, sel);
  try { await h5ReadRawAsync(file, v, s); } catch (e) { throw ncFromH5(e); }
}
