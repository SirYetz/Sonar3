// NetCDF-4 / HDF5 reader (v81). Pure JavaScript, no WebAssembly, DOM-free (page, worker, Node 22): the same job DIVE and other netCDF-Java
// based tools do when they open a NetCDF-4 file. Written from the HDF5 File Format Specification (version 3.0) and checked against files made by
// netCDF-C 4.10 / HDF5 2.2 and h5py (tests/hdf5.test.mjs, tools/make_hdf5_fixtures.py).
// Covers: superblock versions 0-3 (and a user block before it); object headers v1 and v2 with continuation blocks; groups stored as symbol
// tables (v1 B-tree + local heap), as link messages, or densely (fractal heap + v2 B-tree); attributes stored compactly or densely; datatypes
// integer, float, fixed and variable-length strings, enum, bitfield, object references; dataspaces; compact, contiguous and chunked storage with
// every chunk index (v1 B-tree; single chunk, implicit, fixed array, extensible array and v2 B-tree of the 1.10 format, paged or not); filters
// deflate, shuffle and fletcher32; fill values for chunks never written; global heaps (variable-length data, DIMENSION_LIST references).
// NetCDF-4 meaning: dimension-scale datasets are the dimensions (NAME "This is a netCDF dimension but not a netCDF variable" = dimension only);
// DIMENSION_LIST references give each variable's dimensions; netCDF's own bookkeeping attributes are hidden. Plain HDF5 files get netCDF-style
// "phony_dim_N" dimensions. Groups are flattened to "group/name".
// Not covered (clear error codes, see H5_CODE_TEXT): compression other than deflate (szip, LZF, Blosc, Zstandard, bzip2, LZ4...), compound and
// other complex datatypes as variables (skipped with a warning), virtual datasets, shared object-header messages, huge or filtered fractal-heap
// objects, external files. Large files: h5PagedSource reads only the pages it needs (see h5OpenBlob / h5PlanRead).
// Prefix h5. Units: none (raw stored values; CF unpacking happens in data/netcdf.js ncRead).
import { iflInflate } from './inflate.js';

/** Short codes for errors and warnings (shown to the user, with the text below, so a failure can be reported by code). */
export const H5_CODES = { NOT_HDF5: 'H5-01', SUPERBLOCK: 'H5-02', TRUNCATED: 'H5-03', BAD_SIG: 'H5-04', OBJ_HEADER: 'H5-05', MESSAGE: 'H5-06', SOHM: 'H5-07',
  DATATYPE: 'H5-10', COMPOUND: 'H5-11', VLEN: 'H5-12', LAYOUT: 'H5-20', CHUNK_INDEX: 'H5-21', FILTER: 'H5-30', DECOMPRESS: 'H5-31', CHECKSUM: 'H5-32',
  HEAP: 'H5-40', LINK: 'H5-41', DIMS: 'H5-50', TOO_BIG: 'H5-60', LAZY_MISS: 'H5-61', NEED: 'H5-62', INTERNAL: 'H5-99' };
export const H5_CODE_TEXT = {
  'H5-01': 'Not an HDF5 / NetCDF-4 file: the HDF5 signature was not found.',
  'H5-02': 'HDF5 superblock version not known to this reader (versions 0 to 3 are read).',
  'H5-03': 'The file ends before data it points to: it was probably cut short while copying or downloading.',
  'H5-04': 'A structure inside the file does not have the signature expected there: the file is damaged, or uses a layout this reader does not know.',
  'H5-05': 'Object header version not known to this reader.',
  'H5-06': 'An HDF5 message version not known to this reader.',
  'H5-07': 'The file uses shared object-header messages (a space-saving option of some HDF5 writers): not read.',
  'H5-10': 'A datatype this reader does not handle (for example time, opaque or array types).',
  'H5-11': 'A compound (record) datatype: such variables are skipped.',
  'H5-12': 'A variable-length datatype other than strings: skipped.',
  'H5-20': 'A storage layout not read (virtual datasets, or an unknown layout version).',
  'H5-21': 'A chunk index type not known to this reader.',
  'H5-30': 'Compression not available here. Only deflate (gzip), shuffle and fletcher32 are built in. Re-save with deflate, e.g. nccopy -d 4 in.nc out.nc, or convert to classic with nccopy -k classic in.nc out.nc.',
  'H5-31': 'Compressed data could not be unpacked: the file is damaged or truncated.',
  'H5-32': 'A fletcher32 checksum did not match: the data in the file are damaged.',
  'H5-40': 'Group or attribute storage this reader does not handle (huge or filtered fractal-heap objects).',
  'H5-41': 'Soft or external links: ignored.',
  'H5-50': 'Dimensions could not be matched from the NetCDF-4 metadata: dimensions were named phony_dim_N by length.',
  'H5-60': 'The file is too large to read this way here.',
  'H5-61': 'Part of a large file was not read before use (internal: please report).',
  'H5-62': 'More of the file is needed (internal).',
  'H5-99': 'Unexpected internal error in the HDF5 reader (please report the code, step and message).' };
/** HDF5 filter ids and names (registered filters; only 1, 2 and 3 are implemented). */
export const H5_FILTER_NAMES = { 1: 'deflate (gzip)', 2: 'shuffle', 3: 'fletcher32', 4: 'szip', 5: 'n-bit', 6: 'scale-offset', 307: 'bzip2', 32000: 'LZF',
  32001: 'Blosc', 32004: 'LZ4', 32008: 'bitshuffle', 32013: 'ZFP', 32015: 'Zstandard', 32017: 'SZ', 32018: 'FCIDECOMP', 32026: 'Blosc2', 32028: 'SZ3' };
export class H5Error extends Error {
  constructor(kind, message, info = {}) { super(message); this.name = 'H5Error'; this.kind = kind; this.code = 'H5_' + kind; this.h5code = H5_CODES[kind] || 'H5-99'; Object.assign(this, info); }
}
const H5_SIG = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a];
const H5_UNDEF = -1;
const H5_HIDDEN_ATTRS = new Set(['CLASS', 'NAME', 'DIMENSION_LIST', 'REFERENCE_LIST', '_Netcdf4Dimid', '_Netcdf4Coordinates', '_nc3_strict', '_NCProperties', '_SuperblockVersion', '_IsNetcdf4', 'DIMENSION_LABELS']);
const H5_HIDDEN_USED = new Set(['CLASS', 'NAME', 'DIMENSION_LIST', '_Netcdf4Dimid', '_Netcdf4Coordinates', '_NCProperties']);
const H5_NC_DIM_ONLY = 'This is a netCDF dimension but not a netCDF variable';
const H5_NC_TYPE_NAMES = [null, 'byte', 'char', 'short', 'int', 'float', 'double', 'ubyte', 'ushort', 'uint', 'int64', 'uint64', 'string'];
const H5_CTORS = [null, Int8Array, Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, BigInt64Array, BigUint64Array];

// ---------- byte sources ----------
/** Whole file in memory. get(off, len) returns a Uint8Array view. */
export function h5MemSource(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  return { kind: 'mem', size: u8.length, u8,
    get(off, len) { if (off < 0 || len < 0 || off + len > u8.length) throw new H5Error('TRUNCATED', `The file ends at byte ${u8.length} but data are expected at ${off}..${off + len}.`); return u8.subarray(off, off + len); },
    has: () => true };
}
/**
 * A large Blob/File read in pages on demand. get() throws H5Error NEED (with off, len) for bytes not fetched yet; in plan mode (plan = [])
 * getSoft() records the range and returns null instead. fetch(ranges) reads the missing pages. Keeps every page read (memory grows with use).
 */
export function h5PagedSource(blob, pageSize = 262144) {
  const pages = new Map(), size = blob.size, ps = pageSize;
  const S = { kind: 'paged', size, blob, pages, pageSize: ps, fetched: 0, reads: 0,
    has(off, len) { if (len <= 0) return true; for (let p = Math.floor(off / ps); p <= Math.floor((off + len - 1) / ps); p++) if (!pages.has(p)) return false; return true; },
    get(off, len) {
      if (off < 0 || len < 0 || off + len > size) throw new H5Error('TRUNCATED', `The file ends at byte ${size} but data are expected at ${off}..${off + len}.`);
      if (len === 0) return new Uint8Array(0);
      const p0 = Math.floor(off / ps), p1 = Math.floor((off + len - 1) / ps);
      if (p0 === p1) { const pg = pages.get(p0); if (!pg) throw new H5Error('NEED', 'need bytes', { off, len }); return pg.subarray(off - p0 * ps, off - p0 * ps + len); }
      if (!S.has(off, len)) throw new H5Error('NEED', 'need bytes', { off, len });
      const out = new Uint8Array(len); let o = 0;
      for (let p = p0; p <= p1; p++) { const pg = pages.get(p), a = Math.max(off, p * ps) - p * ps, b = Math.min(off + len, (p + 1) * ps) - p * ps; out.set(pg.subarray(a, b), o); o += b - a; }
      return out;
    },
    async fetch(ranges) {
      const want = new Set();
      for (const r of ranges) { const a = Math.max(0, r.off), b = Math.min(size, r.off + Math.max(1, r.len)); for (let p = Math.floor(a / ps); p <= Math.floor((b - 1) / ps); p++) if (!pages.has(p)) want.add(p); }
      const list = [...want].sort((x, y) => x - y);
      for (let i = 0; i < list.length;) {
        let j = i; while (j + 1 < list.length && list[j + 1] === list[j] + 1 && j - i < 63) j++;
        const a = list[i] * ps, b = Math.min(size, (list[j] + 1) * ps), u8 = new Uint8Array(await blob.slice(a, b).arrayBuffer());
        for (let p = list[i]; p <= list[j]; p++) pages.set(p, u8.subarray((p - list[i]) * ps, Math.min(u8.length, (p - list[i] + 1) * ps)));
        S.fetched += b - a; S.reads++; i = j + 1;
      }
    } };
  return S;
}
/** Run fn() (synchronous, may throw NEED) until it succeeds, fetching what it asks for. At most maxRounds fetches. */
export async function h5Retry(src, fn, maxRounds = 4000) {
  for (let k = 0; ; k++) {
    try { return fn(); }
    catch (e) {
      if (!(e && e.kind === 'NEED') || src.kind !== 'paged') throw e;
      if (k >= maxRounds) throw new H5Error('TOO_BIG', `Gave up after ${maxRounds} reads of a large file; cut the file to a smaller box (for example ncks -d) and import that.`);
      await src.fetch([{ off: e.off - src.pageSize, len: e.len + 2 * src.pageSize }]);
    }
  }
}

// ---------- little-endian helpers ----------
const h5Uint = (b, o, n) => { let v = 0, m = 1; for (let i = 0; i < n; i++) { v += b[o + i] * m; m *= 256; } return v; };
const h5IsUndef = (b, o, n) => { for (let i = 0; i < n; i++) if (b[o + i] !== 255) return false; return true; };
const h5Ascii = (b, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; };
const h5Utf8 = new TextDecoder('utf-8');
const h5Log2 = n => { let r = 0; while (n >= 2) { n = Math.floor(n / 2); r++; } return r; };
const h5EncSize = n => Math.floor(h5Log2(n) / 8) + 1;

/** A cursor over a block of the file (absolute offset). */
class H5Buf {
  constructor(ctx, abs, len) { this.ctx = ctx; this.abs = abs; this.b = ctx.src.get(abs, len); this.p = 0; }
  u8() { return this.b[this.p++]; }
  un(n) { const v = h5Uint(this.b, this.p, n); this.p += n; return v; }
  u16() { return this.un(2); } u32() { return this.un(4); }
  addr() { const n = this.ctx.so, u = h5IsUndef(this.b, this.p, n), v = h5Uint(this.b, this.p, n); this.p += n; return u ? H5_UNDEF : v; }
  len() { const n = this.ctx.sl, v = h5Uint(this.b, this.p, n); this.p += n; return v; }
  bytes(n) { const v = this.b.subarray(this.p, this.p + n); this.p += n; return v; }
  str(n) { const s = h5Ascii(this.b, this.p, n); this.p += n; return s; }
  skip(n) { this.p += n; return this; }
  at(p) { this.p = p; return this; }
}
const h5Block = (ctx, addr, len) => { if (addr < 0 || ctx.base + addr >= ctx.src.size) throw new H5Error('TRUNCATED', `The file ends at byte ${ctx.src.size} but a structure is expected at byte ${ctx.base + addr}.`); return new H5Buf(ctx, ctx.base + addr, Math.max(0, Math.min(len, ctx.src.size - ctx.base - addr))); };
const h5Sig = (B, sig, what) => { const s = B.str(4); if (s !== sig) throw new H5Error('BAD_SIG', `Expected ${sig} (${what}) at byte ${B.abs}, found "${s.replace(/[^ -~]/g, '?')}".`, { at: B.abs }); };

// ---------- superblock ----------
function h5FindSig(src) {
  for (let off = 0; off + 8 <= src.size; off = off === 0 ? 512 : off * 2) {
    const b = src.get(off, 8); if (H5_SIG.every((x, i) => b[i] === x)) return off;
  }
  throw new H5Error('NOT_HDF5', 'The HDF5 signature was not found at byte 0 or at any user-block offset (512, 1024, 2048...).');
}
function h5Superblock(src) {
  const at = h5FindSig(src), b = src.get(at, Math.min(256, src.size - at)), ver = b[8];
  const ctx = { src, base: at, so: 8, sl: 8, sbVersion: ver, oh: new Map(), gheap: new Map(), warnings: [], stats: { ohV1: 0, ohV2: 0, dense: 0, layouts: {}, filters: {} } };
  if (ver === 0 || ver === 1) {
    ctx.so = b[13]; ctx.sl = b[14];
    let p = 24 + (ver === 1 ? 4 : 0);
    const B = new H5Buf(ctx, at + p, Math.min(4 * ctx.so + 40 + 2 * ctx.so, src.size - at - p));
    const baseField = B.addr(); B.addr(); const eof = B.addr(); B.addr();
    B.addr(); const rootOH = B.addr(); const cacheType = B.u32(); B.u32();
    const scratch = cacheType === 1 ? { btree: B.addr(), heap: B.addr() } : null;
    ctx.rootAddr = rootOH; ctx.rootScratch = scratch; ctx.eof = eof; ctx.baseField = baseField;
  } else if (ver === 2 || ver === 3) {
    ctx.so = b[9]; ctx.sl = b[10];
    const B = new H5Buf(ctx, at + 12, Math.min(4 * ctx.so + 4, src.size - at - 12));
    ctx.baseField = B.addr(); ctx.extAddr = B.addr(); ctx.eof = B.addr(); ctx.rootAddr = B.addr();
    if (ctx.extAddr !== H5_UNDEF) {
      try { const oh = h5ObjHeader(ctx, ctx.extAddr); if (oh.msgs.some(m => m.type === 0x000F)) throw new H5Error('SOHM', 'The file uses shared object-header messages (superblock extension has a shared message table).'); }
      catch (e) { if (e.kind === 'SOHM' || e.kind === 'NEED') throw e; ctx.warnings.push({ code: H5_CODES.OBJ_HEADER, text: 'Superblock extension could not be read: ' + e.message }); }
    }
  } else throw new H5Error('SUPERBLOCK', `HDF5 superblock version ${ver} is not known to this reader (0 to 3 are).`, { version: ver });
  if (![2, 4, 8].includes(ctx.so) || ![2, 4, 8].includes(ctx.sl)) throw new H5Error('SUPERBLOCK', `Unusual HDF5 address sizes (${ctx.so}, ${ctx.sl} bytes).`);
  return ctx;
}

// ---------- object headers ----------
const H5_MSG_NAMES = { 0: 'NIL', 1: 'dataspace', 2: 'link info', 3: 'datatype', 4: 'fill value (old)', 5: 'fill value', 6: 'link', 7: 'external files', 8: 'layout', 10: 'group info',
  11: 'filter pipeline', 12: 'attribute', 13: 'comment', 14: 'modification time (old)', 15: 'shared message table', 16: 'continuation', 17: 'symbol table', 18: 'modification time',
  19: 'B-tree K values', 20: 'driver info', 21: 'attribute info', 22: 'reference count', 23: 'file space info' };
/** Messages of the object header at addr: { addr, version, msgs: [{ type, flags, at (absolute), size }] }. Cached. */
function h5ObjHeader(ctx, addr) {
  if (ctx.oh.has(addr)) return ctx.oh.get(addr);
  const head = h5Block(ctx, addr, 16), msgs = [], conts = [];
  let version;
  const parseV1 = (abs, len) => {
    const B = new H5Buf(ctx, abs, len);
    while (B.p + 8 <= len) {
      const type = B.u16(), size = B.u16(), flags = B.u8(); B.skip(3);
      if (B.p + size > len) break;
      const at = abs + B.p;
      if (type === 0x10) { const C = new H5Buf(ctx, at, ctx.so + ctx.sl); conts.push({ addr: C.addr(), len: C.len() }); }
      else if (type !== 0) msgs.push({ type, flags, at, size });
      B.skip(size);
    }
  };
  if (head.str(4) === 'OHDR') {
    version = head.u8(); if (version !== 2) throw new H5Error('OBJ_HEADER', `Object header version ${version} at ${addr}.`);
    const flags = head.u8(); let pre = 6;
    if (flags & 0x20) pre += 16; if (flags & 0x10) pre += 4;
    const nsz = 1 << (flags & 3), B0 = h5Block(ctx, addr, pre + nsz); B0.at(pre); const size0 = B0.un(nsz);
    const order = !!(flags & 0x04);
    const parseV2 = (abs, len) => {
      const B = new H5Buf(ctx, abs, len), hsz = order ? 6 : 4;
      while (B.p + hsz <= len) {
        const type = B.u8(), size = B.u16(), mflags = B.u8(), corder = order ? B.u16() : -1;
        if (B.p + size > len) break;
        const at = abs + B.p;
        if (type === 0x10) { const C = new H5Buf(ctx, at, ctx.so + ctx.sl); conts.push({ addr: C.addr(), len: C.len(), v2: true }); }
        else if (type !== 0) msgs.push({ type, flags: mflags, at, size, corder });
        B.skip(size);
      }
    };
    parseV2(ctx.base + addr + pre + nsz, size0);
    while (conts.length) { const c = conts.shift(); const S = h5Block(ctx, c.addr, 4); h5Sig(S, 'OCHK', 'object header continuation'); parseV2(ctx.base + c.addr + 4, c.len - 8); }
    ctx.stats.ohV2++;
  } else {
    head.at(0); version = head.u8();
    if (version !== 1) throw new H5Error('OBJ_HEADER', `Object header version ${version} at byte ${ctx.base + addr} (expected 1 or "OHDR").`);
    head.skip(1); head.u16(); head.u32(); const hsize = head.u32();
    parseV1(ctx.base + addr + 16, hsize);
    while (conts.length) { const c = conts.shift(); parseV1(ctx.base + c.addr, c.len); }
    ctx.stats.ohV1++;
  }
  const oh = { addr, version, msgs };
  for (const m of msgs) if (m.flags & 0x02 && m.type !== 3 && m.type !== 1) ctx.warnings.push({ code: H5_CODES.SOHM, text: `Shared ${H5_MSG_NAMES[m.type] || 'message ' + m.type} in object ${addr}.` });
  ctx.oh.set(addr, oh);
  return oh;
}
const h5Msg = (ctx, m) => new H5Buf(ctx, m.at, m.size);
const h5Find = (oh, type) => oh.msgs.find(m => m.type === type) || null;

// ---------- datatype, dataspace, fill, filters, layout ----------
/** Parse a datatype at the cursor: { cls, size, le, signed, kind, ... }. kind: int | float | string | vlenstr | vlen | ref | compound | other. */
function h5Dtype(B) {
  const cv = B.u8(), cls = cv & 15, ver = cv >> 4, f0 = B.u8(), f1 = B.u8(), f2 = B.u8(), size = B.u32();
  const t = { cls, ver, size, le: true, signed: false, kind: 'other' };
  if (cls === 0 || cls === 4) { t.le = !(f0 & 1); t.signed = cls === 0 && !!(f0 & 8); t.kind = 'int'; B.skip(4); }
  else if (cls === 1) { t.le = !(f0 & 1) && !(f0 & 0x40); t.vax = !!(f0 & 0x40) && !!(f0 & 1); t.kind = 'float'; B.skip(12); if (size !== 4 && size !== 8) t.kind = 'other'; }
  else if (cls === 2) { t.kind = 'other'; B.skip(2); }
  else if (cls === 3) { t.kind = 'string'; t.pad = f0 & 15; t.utf8 = (f0 >> 4) === 1; }
  else if (cls === 5) { t.kind = 'other'; const n = f0 | (f1 << 8); B.skip(n); }
  else if (cls === 6) { t.kind = 'compound'; t.nmembers = f0 | (f1 << 8); t.skipProps = true; }
  else if (cls === 7) { t.kind = 'ref'; t.refType = f0 & 15; }
  else if (cls === 8) { const base = h5Dtype(B); const n = f0 | (f1 << 8); t.kind = base.kind; t.le = base.le; t.signed = base.signed; t.enumBase = base; t.nmembers = n; t.skipProps = true; }
  else if (cls === 9) { t.vtype = f0 & 15; t.utf8 = ((f1 & 15)) === 1; t.base = h5Dtype(B); t.kind = t.vtype === 1 ? 'vlenstr' : 'vlen'; }
  else if (cls === 10) { const nd = B.u8(); if (ver < 3) B.skip(3); const dims = []; for (let i = 0; i < nd; i++) dims.push(B.u32()); if (ver < 3) B.skip(4 * nd); t.dims = dims; t.base = h5Dtype(B); t.kind = 'array'; }
  return t;
}
/** NetCDF type code for a datatype (null if it has none): 1 byte .. 11 uint64, 2 char, 12 string. */
function h5NcType(t) {
  if (t.kind === 'int') { const s = t.signed; return t.size === 1 ? (s ? 1 : 7) : t.size === 2 ? (s ? 3 : 8) : t.size === 4 ? (s ? 4 : 9) : t.size === 8 ? (s ? 10 : 11) : null; }
  if (t.kind === 'float') return t.vax ? null : t.size === 4 ? 5 : t.size === 8 ? 6 : null;
  if (t.kind === 'string') return t.size === 1 ? 2 : 12;
  if (t.kind === 'vlenstr') return 12;
  return null;
}
function h5Dataspace(B) {
  const ver = B.u8(), rank = B.u8(), flags = B.u8();
  let type = 1;
  if (ver === 1) { B.skip(5); type = rank === 0 ? 0 : 1; }
  else if (ver === 2) type = B.u8();
  else throw new H5Error('MESSAGE', `Dataspace message version ${ver}.`);
  const dims = [], max = [];
  for (let i = 0; i < rank; i++) dims.push(B.len());
  if (flags & 1) for (let i = 0; i < rank; i++) { const u = h5IsUndef(B.b, B.p, B.ctx.sl); max.push(u ? Infinity : B.len()); if (u) B.skip(B.ctx.sl); }
  else max.push(...dims);
  return { rank, dims, max, scalar: type === 0, nul: type === 2, count: type === 2 ? 0 : dims.reduce((a, b) => a * b, 1) };
}
function h5FillValue(ctx, oh) {
  const m = h5Find(oh, 5);
  if (m) {
    const B = h5Msg(ctx, m), ver = B.u8();
    if (ver === 1 || ver === 2) { B.u8(); B.u8(); const def = B.u8(); if (ver === 1 || def) { const n = B.u32(); return n ? B.bytes(n) : null; } return null; }
    if (ver === 3) { const fl = B.u8(); if (fl & 0x20) { const n = B.u32(); return n ? B.bytes(n) : null; } return null; }
    return null;
  }
  const o = h5Find(oh, 4); if (o) { const B = h5Msg(ctx, o), n = B.u32(); return n ? B.bytes(n) : null; }
  return null;
}
function h5Filters(ctx, oh) {
  const m = h5Find(oh, 11); if (!m) return [];
  const B = h5Msg(ctx, m), ver = B.u8(), n = B.u8(), out = [];
  if (ver === 1) B.skip(6);
  for (let i = 0; i < n; i++) {
    const id = B.u16(), nameLen = ver === 1 || id >= 256 ? B.u16() : 0, flags = B.u16(), nv = B.u16();
    let name = '';
    if (nameLen) { name = h5Ascii(B.b, B.p, nameLen).replace(/\0.*$/, ''); B.skip(ver === 1 ? Math.ceil(nameLen / 8) * 8 : nameLen); }
    const cd = []; for (let k = 0; k < nv; k++) cd.push(B.u32());
    if (ver === 1 && nv % 2) B.skip(4);
    out.push({ id, name: H5_FILTER_NAMES[id] || name || 'filter ' + id, flags, optional: !!(flags & 1), cd });
  }
  return out;
}
function h5Layout(ctx, oh) {
  const m = h5Find(oh, 8); if (!m) throw new H5Error('LAYOUT', 'Dataset without a layout message.');
  const B = h5Msg(ctx, m), ver = B.u8();
  if (ver === 1 || ver === 2) {
    const nd = B.u8(), cls = B.u8(); B.skip(5);
    const addr = cls !== 0 ? B.addr() : H5_UNDEF, dims = []; for (let i = 0; i < nd; i++) dims.push(B.u32());
    if (cls === 0) { const n = B.u32(); return { cls: 'compact', data: B.bytes(n), ver }; }
    if (cls === 1) return { cls: 'contig', addr, ver };
    return { cls: 'chunked', addr, chunk: dims.slice(0, nd - 1), elem: dims[nd - 1], index: 'btree1', ver };
  }
  if (ver === 3 || ver === 4 || ver === 5) {
    const cls = B.u8();
    if (cls === 0) { const n = B.u16(); return { cls: 'compact', data: B.bytes(n), ver }; }
    if (cls === 1) { const addr = B.addr(), size = B.len(); return { cls: 'contig', addr, size, ver }; }
    if (cls === 2 && ver === 3) { const nd = B.u8(), addr = B.addr(), dims = []; for (let i = 0; i < nd; i++) dims.push(B.u32()); return { cls: 'chunked', addr, chunk: dims.slice(0, nd - 1), elem: dims[nd - 1], index: 'btree1', ver }; }
    if (cls === 2) {
      const flags = B.u8(), nd = B.u8(), enc = B.u8(), dims = []; for (let i = 0; i < nd; i++) dims.push(B.un(enc));
      const it = B.u8(), L = { cls: 'chunked', chunk: dims.slice(0, nd - 1), elem: dims[nd - 1], ver, flags };
      if (it === 1) { L.index = 'single'; if (flags & 2) { L.filteredSize = B.len(); L.filterMask = B.u32(); } }
      else if (it === 2) L.index = 'implicit';
      else if (it === 3) { L.index = 'farray'; L.pageBits = B.u8(); }
      else if (it === 4) { L.index = 'earray'; L.ea = { maxBits: B.u8(), idxElmts: B.u8(), minPtrs: B.u8(), minElmts: B.u8(), pageBits: B.u8() }; }
      else if (it === 5) { L.index = 'btree2'; B.u32(); B.u8(); B.u8(); }
      else throw new H5Error('CHUNK_INDEX', `Chunk index type ${it} is not known to this reader.`);
      L.addr = B.addr();
      return L;
    }
    if (cls === 3) throw new H5Error('LAYOUT', 'Virtual dataset (its data live in other files): not read.');
  }
  throw new H5Error('LAYOUT', `Layout message version ${ver}.`);
}

// ---------- heaps ----------
function h5LocalHeap(ctx, addr) {
  const B = h5Block(ctx, addr, 8 + 2 * ctx.sl + ctx.so); h5Sig(B, 'HEAP', 'local heap'); B.skip(4); const size = B.len(); B.len(); const data = B.addr();
  return { data, size, name: off => { const R = h5Block(ctx, data + off, Math.min(1024, size - off)); let n = 0; while (n < R.b.length && R.b[n]) n++; return h5Utf8.decode(R.b.subarray(0, n)); } };
}
/** Object `index` of the global heap collection at collAddr (Uint8Array). */
function h5GlobalHeapObj(ctx, collAddr, index) {
  let coll = ctx.gheap.get(collAddr);
  if (!coll) {
    const H = h5Block(ctx, collAddr, 8 + ctx.sl); h5Sig(H, 'GCOL', 'global heap'); H.skip(4); const size = H.len();
    const B = h5Block(ctx, collAddr, size); B.at(8 + ctx.sl); coll = new Map();
    while (B.p + 8 + ctx.sl <= size) {
      const idx = B.u16(); B.u16(); B.skip(4); const n = B.len();
      if (idx === 0) break;
      coll.set(idx, B.b.subarray(B.p, B.p + n)); B.skip(Math.ceil(n / 8) * 8);
    }
    ctx.gheap.set(collAddr, coll);
  }
  const o = coll.get(index); if (!o) throw new H5Error('HEAP', `Global heap object ${index} missing in collection ${collAddr}.`);
  return o;
}
/** Fractal heap at addr: { get(heapId Uint8Array) -> Uint8Array }. */
function h5FractalHeap(ctx, addr) {
  const so = ctx.so, sl = ctx.sl, B = h5Block(ctx, addr, 4 + 1 + 2 + 2 + 1 + 4 + sl + so + sl + so + sl * 8 + 2 + sl * 2 + 2 + 2 + so + 2 + sl + 4 + 4);
  h5Sig(B, 'FRHP', 'fractal heap'); B.u8();
  const idLen = B.u16(), filtLen = B.u16(), flags = B.u8(), maxManaged = B.u32(); B.len(); B.addr(); B.len(); B.addr(); B.len(); B.len(); B.len(); B.len(); B.len(); B.len(); B.len(); B.len();
  const width = B.u16(), startSize = B.len(), maxDirect = B.len(), maxHeapBits = B.u16(); B.u16(); const root = B.addr(), rootRows = B.u16();
  if (filtLen) throw new H5Error('HEAP', 'Fractal heap with I/O filters (compressed group or attribute storage).');
  ctx.stats.dense++;
  const offSize = Math.ceil(maxHeapBits / 8), lenSize = Math.min(Math.ceil(h5Log2(maxDirect) / 8), h5EncSize(maxManaged)), csum = !!(flags & 2);
  const maxDirectRows = h5Log2(maxDirect) - h5Log2(startSize) + 2;
  const rowSize = r => r <= 1 ? startSize : startSize * Math.pow(2, r - 1);
  // find the direct block holding heap offset `off` inside an indirect block (nrows rows, first block at heap offset base)
  const findIn = (ibAddr, nrows, base, off) => {
    const nDirect = Math.min(nrows, maxDirectRows) * width, nInd = Math.max(0, nrows - maxDirectRows) * width;
    const IB = h5Block(ctx, ibAddr, 5 + so + offSize + nDirect * so + nInd * so + 4); h5Sig(IB, 'FHIB', 'fractal heap indirect block'); IB.u8(); IB.addr(); IB.un(offSize);
    let o = base;
    for (let r = 0; r < nrows; r++) for (let c = 0; c < width; c++) {
      const sz = rowSize(r);
      if (r < maxDirectRows) { const a = IB.addr(); if (off >= o && off < o + sz) return { addr: a, base: o }; }
      else { const a = IB.addr(); if (off >= o && off < o + sz) { const sub = h5Log2(sz) - h5Log2(startSize * width) + 1; return findIn(a, sub, o, off); } }
      o += sz;
    }
    return null;
  };
  return { idLen,
    get(id) {
      const type = (id[0] >> 4) & 3;
      if (type === 2) { if (idLen <= 18) { const n = (id[0] & 15) + 1; return id.subarray(1, 1 + n); } const n = (((id[0] & 15) << 8) | id[1]) + 1; return id.subarray(2, 2 + n); }
      if (type === 1) throw new H5Error('HEAP', 'Huge object in a fractal heap (a very large attribute or link): not read.');
      const off = h5Uint(id, 1, offSize), len = h5Uint(id, 1 + offSize, lenSize);
      let blk;
      if (rootRows === 0) blk = { addr: root, base: 0 };
      else blk = findIn(root, rootRows, 0, off);
      if (!blk || blk.addr === H5_UNDEF) throw new H5Error('HEAP', `Fractal heap object at offset ${off} not found.`);
      const D = h5Block(ctx, blk.addr + (off - blk.base), len);
      return D.b;
    } };
}

// ---------- B-trees ----------
/** Every record of a version 2 B-tree: array of Uint8Array (record bytes). */
function h5BTree2Records(ctx, addr) {
  const so = ctx.so, H = h5Block(ctx, addr, 16 + so + 2 + ctx.sl + 4); h5Sig(H, 'BTHD', 'v2 B-tree header'); H.u8();
  const type = H.u8(), nodeSize = H.u32(), recSize = H.u16(), depth = H.u16(); H.u8(); H.u8(); const root = H.addr(), rootN = H.u16();
  const info = [{ max: Math.floor((nodeSize - 10) / recSize), cum: 0, cumSize: 0 }]; info[0].cum = info[0].max;
  const maxNrecSize = h5EncSize(info[0].max);
  for (let u = 1; u <= depth; u++) {
    const ptr = so + maxNrecSize + (u > 1 ? info[u - 1].cumSize : 0), max = Math.floor((nodeSize - (10 + ptr)) / (recSize + ptr));
    const cum = (max + 1) * info[u - 1].cum + max; info.push({ max, cum, cumSize: h5EncSize(cum) });
  }
  const out = [];
  const walk = (a, n, d) => {
    if (a === H5_UNDEF || n === 0 && d === 0) return;
    const B = h5Block(ctx, a, nodeSize); h5Sig(B, d === 0 ? 'BTLF' : 'BTIN', 'v2 B-tree node'); B.u8(); B.u8();
    const recs = []; for (let i = 0; i < n; i++) recs.push(B.bytes(recSize));
    if (d === 0) { out.push(...recs); return; }
    const kids = []; for (let i = 0; i <= n; i++) { const ca = B.addr(), cn = B.un(maxNrecSize); if (d > 1) B.un(info[d - 1].cumSize); kids.push([ca, cn]); }
    for (let i = 0; i <= n; i++) { walk(kids[i][0], kids[i][1], d - 1); if (i < n) out.push(recs[i]); }
  };
  walk(root, rootN, depth);
  return { type, records: out };
}
/** Every entry of a version 1 B-tree. type 0 (group): [{ heapOff, child }] of symbol-node addresses; type 1 (chunks): [{ size, mask, offs, addr }]. */
function h5BTree1(ctx, addr, ndimsKey) {
  const out = [], so = ctx.so;
  const walk = a => {
    const H = h5Block(ctx, a, 8 + 2 * so); h5Sig(H, 'TREE', 'v1 B-tree node'); const type = H.u8(), level = H.u8(), n = H.u16();
    const keySize = type === 0 ? ctx.sl : 8 + 8 * (ndimsKey + 1), B = h5Block(ctx, a, 8 + 2 * so + (n + 1) * keySize + n * so); B.at(8 + 2 * so);
    for (let i = 0; i < n; i++) {
      let key;
      if (type === 0) key = { heapOff: B.len() };
      else { const size = B.u32(), mask = B.u32(), offs = []; for (let k = 0; k <= ndimsKey; k++) offs.push(B.un(8)); key = { size, mask, offs }; }
      const child = B.addr();
      if (level > 0) walk(child); else out.push({ ...key, addr: child, child });
    }
  };
  walk(addr);
  return out;
}

// ---------- groups and attributes ----------
function h5ParseLinkMsg(ctx, B) {
  const ver = B.u8(); if (ver !== 1) throw new H5Error('MESSAGE', `Link message version ${ver}.`);
  const flags = B.u8(), type = flags & 8 ? B.u8() : 0, corder = flags & 4 ? B.un(8) : -1; if (flags & 16) B.u8();
  const nlen = B.un(1 << (flags & 3)), name = h5Utf8.decode(B.bytes(nlen));
  if (type === 0) return { name, addr: B.addr(), corder };
  return { name, corder, addr: H5_UNDEF, kind: type === 1 ? 'soft' : type === 64 ? 'external' : 'type ' + type };
}
/** Hard links of a group object header: [{ name, addr }]. */
function h5GroupLinks(ctx, oh, scratch) {
  const out = [], skipped = [];
  const add = L => { if (L.addr === H5_UNDEF) skipped.push(L); else out.push(L); };
  const st = h5Find(oh, 17);
  const symbolTable = (btree, heapAddr) => {
    const heap = h5LocalHeap(ctx, heapAddr);
    for (const e of h5BTree1(ctx, btree, 0)) {
      const N = h5Block(ctx, e.child, 8); h5Sig(N, 'SNOD', 'symbol table node'); N.u8(); N.u8(); const n = N.u16();
      const S = h5Block(ctx, e.child + 8, n * (2 * ctx.so + 24));
      for (let i = 0; i < n; i++) { const nameOff = S.len(), a = S.addr(); S.skip(24); add({ name: heap.name(nameOff), addr: a }); }
    }
  };
  if (st) { const B = h5Msg(ctx, st); symbolTable(B.addr(), B.addr()); }
  else if (scratch && scratch.btree !== undefined && !oh.msgs.some(m => m.type === 2 || m.type === 6)) symbolTable(scratch.btree, scratch.heap);
  for (const m of oh.msgs) if (m.type === 6) add(h5ParseLinkMsg(ctx, h5Msg(ctx, m)));
  const li = h5Find(oh, 2);
  if (li) {
    const B = h5Msg(ctx, li); B.u8(); const fl = B.u8(); if (fl & 1) B.skip(8); const heapA = B.addr(), nameBt = B.addr();
    if (heapA !== H5_UNDEF && nameBt !== H5_UNDEF) {
      const heap = h5FractalHeap(ctx, heapA), bt = h5BTree2Records(ctx, nameBt);
      for (const r of bt.records) add(h5ParseLinkMsg(ctx, h5BufOf(ctx, heap.get(r.subarray(4, 4 + heap.idLen)))));
    }
  }
  if (out.length && out.every(L => L.corder >= 0)) out.sort((a, b) => a.corder - b.corder);
  for (const s of skipped) ctx.warnings.push({ code: H5_CODES.LINK, text: `Link "${s.name}" is a ${s.kind} link: ignored.` });
  return out;
}
/** A cursor over bytes already in memory (heap objects). */
function h5BufOf(ctx, u8) { const B = Object.create(H5Buf.prototype); B.ctx = ctx; B.abs = -1; B.b = u8; B.p = 0; return B; }
function h5ParseAttr(ctx, B, size) {
  const start = B.p, ver = B.u8();
  let flags = 0; if (ver === 1) B.u8(); else flags = B.u8();
  const nlen = B.u16(), tlen = B.u16(), slen = B.u16(); if (ver === 3) B.u8();
  const pad = n => ver === 1 ? Math.ceil(n / 8) * 8 : n;
  const name = h5Utf8.decode(B.b.subarray(B.p, B.p + nlen)).replace(/\0+$/, ''); B.skip(pad(nlen));
  if (flags & 1) throw new H5Error('SOHM', `Attribute ${name} uses a shared datatype.`);
  const tp = B.p, dt = h5Dtype(B); B.at(tp + pad(tlen));
  const sp = B.p, ds = h5Dataspace(B); B.at(sp + pad(slen));
  const data = B.b.subarray(B.p, start + size > B.p ? start + size : B.b.length);
  return { name, dt, ds, data };
}
/** Attributes of an object header: { name: { dt, ds, data } } in file order. */
function h5Attrs(ctx, oh) {
  const out = [];
  for (const m of oh.msgs) if (m.type === 12) { try { out.push({ ...h5ParseAttr(ctx, h5Msg(ctx, m), m.size), corder: m.corder ?? -1 }); } catch (e) { if (e.kind === 'NEED') throw e; ctx.warnings.push({ code: e.h5code || H5_CODES.MESSAGE, text: 'Attribute skipped: ' + e.message }); } }
  const ai = h5Find(oh, 21);
  if (ai) {
    const B = h5Msg(ctx, ai); B.u8(); const fl = B.u8(); if (fl & 1) B.skip(2); const heapA = B.addr(), nameBt = B.addr();
    if (heapA !== H5_UNDEF && nameBt !== H5_UNDEF) {
      const heap = h5FractalHeap(ctx, heapA), bt = h5BTree2Records(ctx, nameBt);
      for (const r of bt.records) { const u = heap.get(r.subarray(0, 8)); try { out.push({ ...h5ParseAttr(ctx, h5BufOf(ctx, u), u.length), corder: h5Uint(r, 9, 4) }); } catch (e) { if (e.kind === 'NEED') throw e; ctx.warnings.push({ code: e.h5code || H5_CODES.MESSAGE, text: 'Attribute skipped: ' + e.message }); } }
    }
  }
  if (out.length && out.every(a => a.corder >= 0)) out.sort((a, b) => a.corder - b.corder);
  return out;
}
/** Decode n elements of datatype dt from bytes: numbers (Number; int64 as Number), strings, or object addresses (refs). */
function h5DecodeElems(ctx, dt, u8, n) {
  const out = [];
  if (dt.kind === 'int' || dt.kind === 'float') {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), s = dt.size, le = dt.le;
    for (let i = 0; i < n && (i + 1) * s <= u8.length; i++) {
      const o = i * s;
      if (dt.kind === 'float') out.push(s === 4 ? dv.getFloat32(o, le) : dv.getFloat64(o, le));
      else if (s === 1) out.push(dt.signed ? dv.getInt8(o) : dv.getUint8(o));
      else if (s === 2) out.push(dt.signed ? dv.getInt16(o, le) : dv.getUint16(o, le));
      else if (s === 4) out.push(dt.signed ? dv.getInt32(o, le) : dv.getUint32(o, le));
      else if (s === 8) out.push(Number(dt.signed ? dv.getBigInt64(o, le) : dv.getBigUint64(o, le)));
    }
    return out;
  }
  if (dt.kind === 'string') { for (let i = 0; i < n; i++) out.push(h5Utf8.decode(u8.subarray(i * dt.size, (i + 1) * dt.size)).replace(/\0[\s\S]*$/, '').replace(dt.pad === 2 ? / +$/ : /$^/, '')); return out; }
  if (dt.kind === 'vlenstr' || dt.kind === 'vlen') {
    const es = 4 + ctx.so + 4;
    for (let i = 0; i < n; i++) {
      const o = i * es, len = h5Uint(u8, o, 4), coll = h5IsUndef(u8, o + 4, ctx.so) ? H5_UNDEF : h5Uint(u8, o + 4, ctx.so), idx = h5Uint(u8, o + 4 + ctx.so, 4);
      if (!len || coll === H5_UNDEF || coll === 0) { out.push(dt.kind === 'vlenstr' ? '' : []); continue; }
      const obj = h5GlobalHeapObj(ctx, coll, idx);
      if (dt.kind === 'vlenstr') out.push(h5Utf8.decode(obj.subarray(0, len)).replace(/\0[\s\S]*$/, ''));
      else if (dt.base.kind === 'ref') { const r = []; for (let k = 0; k < len; k++) r.push(h5Uint(obj, k * ctx.so, ctx.so)); out.push(r); }
      else out.push(h5DecodeElems(ctx, dt.base, obj.subarray(0, len * dt.base.size), len));
    }
    return out;
  }
  if (dt.kind === 'ref') { for (let i = 0; i < n; i++) out.push(h5Uint(u8, i * dt.size, Math.min(dt.size, ctx.so))); return out; }
  throw new H5Error(dt.kind === 'compound' ? 'COMPOUND' : 'DATATYPE', `Datatype class ${dt.cls} cannot be decoded.`);
}
function h5AttrValue(ctx, a) {
  const n = a.ds.nul ? 0 : a.ds.count;
  if (a.dt.kind === 'string' && a.dt.size >= 1) { const v = h5DecodeElems(ctx, a.dt, a.data, n); return a.dt.size === 1 ? v.join('') : n === 1 ? v[0] : v; }
  const v = h5DecodeElems(ctx, a.dt, a.data, n);
  if (a.dt.kind === 'vlenstr') return n === 1 ? v[0] : v;
  return n === 1 && a.ds.rank === 0 ? v[0] : n === 1 && a.dt.kind !== 'vlen' ? v[0] : v;
}

// ---------- reading the file structure ----------
/**
 * Open an HDF5 / NetCDF-4 file from a source (h5MemSource / h5PagedSource). Returns a netCDF-like description, the same shape as
 * data/netcdf.js ncOpen gives for classic files (format 'hdf5'), plus h5 details used by h5ReadRaw. Throws H5Error.
 */
export function h5Open(src, { name = '' } = {}) {
  const ctx = h5Superblock(src), objs = [], seen = new Set(), addrName = new Map();
  const walk = (addr, path, scratch, depth) => {
    if (seen.has(addr) || depth > 32) return; seen.add(addr);
    const oh = h5ObjHeader(ctx, addr), isData = oh.msgs.some(m => m.type === 8);
    if (isData) { objs.push({ addr, path, oh }); addrName.set(addr, path); return; }
    const links = h5GroupLinks(ctx, oh, scratch);
    objs.push({ addr, path, oh, group: true });
    for (const L of links) walk(L.addr, path ? path + '/' + L.name : L.name, null, depth + 1);
  };
  walk(ctx.rootAddr, '', ctx.rootScratch, 0);
  const root = objs.find(o => o.path === '' && o.group);
  const attrsOf = oh => { const raw = h5Attrs(ctx, oh), attrs = {}, types = {}, hidden = {}; for (const a of raw) { if (H5_HIDDEN_ATTRS.has(a.name) && !H5_HIDDEN_USED.has(a.name)) continue; let v; try { v = h5AttrValue(ctx, a); } catch (e) { if (e.kind === 'NEED') throw e; ctx.warnings.push({ code: e.h5code || H5_CODES.DATATYPE, text: `Attribute ${a.name} skipped: ${e.message}` }); continue; } if (H5_HIDDEN_ATTRS.has(a.name)) hidden[a.name] = v; else { attrs[a.name] = v; types[a.name] = h5NcType(a.dt) || (a.dt.kind === 'vlenstr' ? 12 : 0); } } return { attrs, types, hidden }; };
  const gA = root ? attrsOf(root.oh) : { attrs: {}, types: {}, hidden: {} };
  // datasets
  const dsets = [];
  for (const o of objs) {
    if (o.group) continue;
    try {
      const dtm = h5Find(o.oh, 3), dsm = h5Find(o.oh, 1);
      if (!dtm || !dsm) continue;
      if (dtm.flags & 2) throw new H5Error('SOHM', 'Shared (committed) datatype.');
      const dt = h5Dtype(h5Msg(ctx, dtm)), ds = h5Dataspace(h5Msg(ctx, dsm)), A = attrsOf(o.oh);
      dsets.push({ o, dt, ds, A });
    } catch (e) { if (e.kind === 'NEED') throw e; ctx.warnings.push({ code: e.h5code || H5_CODES.INTERNAL, text: `Dataset ${o.path} skipped: ${e.message}` }); }
  }
  // dimensions: dimension scales, then DIMENSION_LIST references; phony dims otherwise
  const dims = [], dimByAddr = new Map(), dimName = (p) => p;
  for (const d of dsets) {
    if (d.A.hidden.CLASS !== 'DIMENSION_SCALE') continue;
    const len = d.ds.dims[0] || 0, unl = d.ds.max[0] === Infinity;
    const D = { name: dimName(d.o.path), len, isRecord: unl, unlimited: unl, addr: d.o.addr };
    dims.push(D); dimByAddr.set(d.o.addr, D);
    d.isDimOnly = typeof d.A.hidden.NAME === 'string' && d.A.hidden.NAME.startsWith(H5_NC_DIM_ONLY);
    d.isScale = true;
  }
  const phony = new Map(); let phonyN = 0, dimsGuessed = false;
  const vars = [];
  for (const d of dsets) {
    if (d.isDimOnly) continue;
    const t = h5NcType(d.dt);
    if (t == null) { ctx.warnings.push({ code: d.dt.kind === 'compound' ? H5_CODES.COMPOUND : d.dt.kind === 'vlen' ? H5_CODES.VLEN : H5_CODES.DATATYPE, text: `Variable ${d.o.path} skipped: its datatype (HDF5 class ${d.dt.cls}${d.dt.kind === 'float' ? ', ' + d.dt.size + '-byte float' : ''}) is not one NetCDF uses for numbers or text.` }); continue; }
    let L, filters;
    try { L = h5Layout(ctx, d.o.oh); filters = h5Filters(ctx, d.o.oh); }
    catch (e) { if (e.kind === 'NEED') throw e; ctx.warnings.push({ code: e.h5code || H5_CODES.LAYOUT, text: `Variable ${d.o.path} skipped: ${e.message}` }); continue; }
    const rank = d.ds.rank;
    let vdims = null;
    if (d.isScale && rank === 1) vdims = [dimByAddr.get(d.o.addr).name];
    else if (Array.isArray(d.A.hidden.DIMENSION_LIST) && d.A.hidden.DIMENSION_LIST.length === rank) {
      const names = d.A.hidden.DIMENSION_LIST.map(r => { const a = Array.isArray(r) ? r[0] : r, D = dimByAddr.get(a); return D ? D.name : null; });
      if (names.every(Boolean)) vdims = names;
    }
    if (!vdims && Array.isArray(d.A.hidden._Netcdf4Coordinates)) {
      const ids = d.A.hidden._Netcdf4Coordinates, byId = new Map(dsets.filter(q => q.isScale).map(q => [q.A.hidden._Netcdf4Dimid, dimByAddr.get(q.o.addr).name]));
      const names = ids.map(i => byId.get(i)); if (names.length === rank && names.every(Boolean)) vdims = names;
    }
    if (!vdims) {
      vdims = d.ds.dims.map(len => { const k = (d.o.path.includes('/') ? d.o.path.replace(/\/[^/]*$/, '/') : '') + len; if (!phony.has(k)) { const nm = 'phony_dim_' + phonyN++; phony.set(k, nm); dims.push({ name: nm, len, isRecord: false, unlimited: false, phony: true }); } return phony.get(k); });
      if (rank && dims.some(q => !q.phony)) dimsGuessed = true;
    }
    const isStr = t === 12, fixedStr = d.dt.kind === 'string' && d.dt.size > 1;
    vars.push({ name: d.o.path, dims: vdims, shape: d.ds.dims.slice(), type: t, typeName: H5_NC_TYPE_NAMES[t], size: isStr ? (fixedStr ? d.dt.size : 0) : d.dt.size,
      attrs: d.A.attrs, attrTypes: d.A.types, isRecord: false, begin: 0, h5: { addr: d.o.addr, dt: d.dt, ds: d.ds, layout: L, filters, fill: h5FillValue(ctx, d.o.oh) } });
    ctx.stats.layouts[L.cls === 'chunked' ? L.index : L.cls] = (ctx.stats.layouts[L.cls === 'chunked' ? L.index : L.cls] || 0) + 1;
    for (const f of filters) ctx.stats.filters[f.id] = (ctx.stats.filters[f.id] || 0) + 1;
  }
  for (const D of dims) for (const v of vars) v.dims.forEach((n, k) => { if (n === D.name && v.shape[k] > D.len) D.len = v.shape[k]; });
  if (dimsGuessed) ctx.warnings.push({ code: H5_CODES.DIMS, text: 'Some variables have no NetCDF-4 dimension list: their dimensions were named phony_dim_N by length.' });
  const isNc4 = dims.some(q => !q.phony) || '_NCProperties' in gA.hidden;
  const label = `${isNc4 ? 'NetCDF-4' : 'HDF5'} (HDF5 superblock version ${ctx.sbVersion}${ctx.base ? `, after a ${ctx.base}-byte user block` : ''})`;
  const recD = dims.find(q => q.isRecord);
  return { format: 'hdf5', version: ctx.sbVersion, formatLabel: label, isNetcdf4: isNc4, name, size: src.size, numrecs: recD ? recD.len : 0, recsize: 0, headerBytes: 0, dims,
    recordDim: dims.find(q => q.isRecord) || null, attrs: gA.attrs, attrTypes: gA.types, vars, warnings: ctx.warnings.map(w => `[${w.code}] ${w.text}`), h5warnings: ctx.warnings,
    src, h5: ctx, ncProperties: gA.hidden._NCProperties || '' };
}

// ---------- chunk index ----------
const h5Prod = a => a.reduce((x, y) => x * y, 1);
function h5ChunkSizeLen(L, elemSize, so = 8) { if (L.ver >= 5) return so; const bytes = h5Prod(L.chunk) * elemSize; return Math.min(8, 1 + Math.floor((h5Log2(bytes) + 8) / 8)); }
/** A lookup for chunk number `scaled` (array of chunk coordinates): returns { addr, size, mask } or null (never written). */
function h5ChunkIndex(file, v) {
  const ctx = file.h5, L = v.h5.layout, rank = v.shape.length, es = v.h5.dt.size, filtered = v.h5.filters.length > 0;
  if (v.h5.chunkIdx) return v.h5.chunkIdx;
  const nCh = v.shape.map((n, k) => Math.ceil(n / L.chunk[k])), maxD = v.h5.ds.max.map((m, k) => m === Infinity ? v.shape[k] : Math.max(m, v.shape[k]));
  const maxCh = maxD.map((n, k) => Math.ceil(n / L.chunk[k])), full = h5Prod(L.chunk) * es;
  const key = s => s.join(',');
  let get;
  if (L.addr === H5_UNDEF) get = () => null;
  else if (L.index === 'btree1') {
    const map = new Map();
    for (const e of h5BTree1(ctx, L.addr, rank)) map.set(key(e.offs.slice(0, rank).map((o, k) => Math.floor(o / L.chunk[k]))), { addr: e.addr, size: e.size, mask: e.mask });
    get = s => map.get(key(s)) || null;
  } else if (L.index === 'single') get = () => ({ addr: L.addr, size: L.filteredSize || full, mask: L.filterMask || 0 });
  else if (L.index === 'implicit') get = s => { let i = 0; for (let k = 0; k < rank; k++) i = i * maxCh[k] + s[k]; return { addr: L.addr + i * full, size: full, mask: 0 }; };
  else if (L.index === 'btree2') {
    const bt = h5BTree2Records(ctx, L.addr), map = new Map(), csl = h5ChunkSizeLen(L, es, ctx.so);
    for (const r of bt.records) {
      const so = ctx.so, a = h5IsUndef(r, 0, so) ? H5_UNDEF : h5Uint(r, 0, so); let p = so, size = full, mask = 0;
      if (bt.type === 11) { size = h5Uint(r, p, csl); p += csl; mask = h5Uint(r, p, 4); p += 4; }
      const s = []; for (let k = 0; k < rank; k++) { s.push(h5Uint(r, p, 8)); p += 8; }
      if (a !== H5_UNDEF) map.set(key(s), { addr: a, size, mask });
    }
    get = s => map.get(key(s)) || null;
  } else if (L.index === 'farray' || L.index === 'earray') {
    const csl = filtered ? h5ChunkSizeLen(L, es, ctx.so) : 0, elSize = ctx.so + (filtered ? csl + 4 : 0);
    const decodeEl = (b, o) => { if (h5IsUndef(b, o, ctx.so)) return null; const a = h5Uint(b, o, ctx.so); if (!filtered) return { addr: a, size: full, mask: 0 }; return { addr: a, size: h5Uint(b, o + ctx.so, csl), mask: h5Uint(b, o + ctx.so + csl, 4) }; };
    if (L.index === 'farray') {
      const H = h5Block(ctx, L.addr, 8 + ctx.sl + ctx.so + 4); h5Sig(H, 'FAHD', 'fixed array header'); H.u8(); H.u8(); const esz = H.u8(), pageBits = H.u8(), nEnt = H.len(), dblk = H.addr();
      const pageN = 1 << pageBits, paged = nEnt > pageN, npages = Math.ceil(nEnt / pageN), pre = 6 + ctx.so;
      const bitmap = paged ? Math.ceil(npages / 8) : 0;
      get = s => {
        let i = 0; for (let k = 0; k < rank; k++) i = i * maxCh[k] + s[k];
        if (i >= nEnt || dblk === H5_UNDEF) return null;
        let off;
        if (!paged) off = pre + i * esz;
        else { const pg = Math.floor(i / pageN); off = pre + bitmap + 4 + pg * (pageN * esz + 4) + (i % pageN) * esz; }
        const B = h5Block(ctx, dblk, off + esz); if (B.str(4) !== 'FADB') throw new H5Error('BAD_SIG', 'Expected FADB (fixed array data block).');
        return decodeEl(B.b, off);
      };
      if (esz !== elSize) ctx.warnings.push({ code: H5_CODES.CHUNK_INDEX, text: `Fixed array element size ${esz} differs from the expected ${elSize}.` });
    } else {
      const E = L.ea, H = h5Block(ctx, L.addr, 12 + 6 * ctx.sl + ctx.so + 4); h5Sig(H, 'EAHD', 'extensible array header'); H.u8(); H.u8();
      const esz = H.u8(), maxBits = H.u8(), idxN = H.u8(), minElmts = H.u8(), minPtrs = H.u8(), pageBits = H.u8(); H.len(); H.len(); H.len(); H.len(); H.len(); H.len(); const iblk = H.addr();
      const nsblks = 1 + maxBits - h5Log2(minElmts), sb = []; let start = 0, startD = 0;
      for (let u = 0; u < nsblks; u++) { const nd = 1 << Math.floor(u / 2), de = minElmts * (1 << Math.floor((u + 1) / 2)); sb.push({ nd, de, start, startD }); start += nd * de; startD += nd; }
      const ibSblks = 2 * h5Log2(minPtrs), ndAddrs = 2 * (minPtrs - 1), nsAddrs = nsblks - ibSblks, offSize = Math.ceil(maxBits / 8), pageN = 1 << pageBits;
      const dblkElem = (dAddr, u, j) => {
        const de = sb[u].de, paged = de > pageN, pre = 6 + ctx.so + offSize;
        let off;
        if (!paged) off = pre + j * esz;
        else { const pg = Math.floor(j / pageN); off = pre + 4 + pg * (pageN * esz + 4) + (j % pageN) * esz; }
        const B = h5Block(ctx, dAddr, off + esz); if (B.str(4) !== 'EADB') throw new H5Error('BAD_SIG', 'Expected EADB (extensible array data block).');
        return decodeEl(B.b, off);
      };
      get = s => {
        const u0 = v.h5.ds.max.findIndex(m => m === Infinity), order = u0 > 0 ? [u0, ...[...Array(rank).keys()].filter(k => k !== u0)] : [...Array(rank).keys()];
        let i = 0; for (const k of order) i = i * maxCh[k] + s[k];
        if (iblk === H5_UNDEF) return null;
        const IB = h5Block(ctx, iblk, 6 + ctx.so + idxN * esz + ndAddrs * ctx.so + nsAddrs * ctx.so + 4); h5Sig(IB, 'EAIB', 'extensible array index block');
        const pre = 6 + ctx.so;
        if (i < idxN) return decodeEl(IB.b, pre + i * esz);
        const j = i - idxN; let u = 0; while (u + 1 < nsblks && sb[u + 1].start <= j) u++;
        const within = j - sb[u].start, di = Math.floor(within / sb[u].de), ej = within % sb[u].de;
        if (u < ibSblks) { const a = h5Uint(IB.b, pre + idxN * esz + (sb[u].startD + di) * ctx.so, ctx.so); if (h5IsUndef(IB.b, pre + idxN * esz + (sb[u].startD + di) * ctx.so, ctx.so)) return null; return dblkElem(a, u, ej); }
        const so2 = pre + idxN * esz + ndAddrs * ctx.so + (u - ibSblks) * ctx.so; if (h5IsUndef(IB.b, so2, ctx.so)) return null;
        const sAddr = h5Uint(IB.b, so2, ctx.so), dPaged = sb[u].de > pageN, npg = dPaged ? sb[u].de / pageN : 0, bm = dPaged ? Math.ceil(sb[u].nd * npg / 8) : 0;
        const SB = h5Block(ctx, sAddr, 6 + ctx.so + offSize + bm + sb[u].nd * ctx.so + 4); h5Sig(SB, 'EASB', 'extensible array secondary block');
        const po = 6 + ctx.so + offSize + bm + di * ctx.so; if (h5IsUndef(SB.b, po, ctx.so)) return null;
        return dblkElem(h5Uint(SB.b, po, ctx.so), u, ej);
      };
    }
  } else throw new H5Error('CHUNK_INDEX', `Chunk index "${L.index}".`);
  v.h5.chunkIdx = { get, nCh };
  return v.h5.chunkIdx;
}
/** The bytes of one stored chunk after the filters, or null in plan mode when the raw bytes are not fetched yet. */
function h5DecodeChunk(file, v, c, plan) {
  const ctx = file.h5, abs = ctx.base + c.addr, L = v.h5.layout, es = v.h5.dt.size, full = h5Prod(L.chunk) * es;
  if (plan) { if (!ctx.src.has(abs, c.size)) { plan.push({ off: abs, len: c.size }); return null; } }
  let b = ctx.src.get(abs, c.size);
  const fl = v.h5.filters;
  for (let k = fl.length - 1; k >= 0; k--) {
    if (c.mask & (1 << k)) continue;
    const f = fl[k];
    if (f.id === 1) { try { b = iflInflate(b, full); } catch (e) { throw new H5Error('DECOMPRESS', `Deflate failed in ${v.name} (chunk at byte ${abs}): ${e.message}`); } }
    else if (f.id === 2) { const n = Math.floor(b.length / es), out = new Uint8Array(b.length); for (let j = 0; j < es; j++) for (let i = 0; i < n; i++) out[i * es + j] = b[j * n + i]; out.set(b.subarray(n * es), n * es); b = out; }
    else if (f.id === 3) { if (b.length < 4) throw new H5Error('CHECKSUM', `Chunk of ${v.name} too short for its fletcher32 checksum.`); const d = b.subarray(0, b.length - 4); if (!h5Fletcher32Ok(d, b.subarray(b.length - 4))) throw new H5Error('CHECKSUM', `fletcher32 checksum mismatch in ${v.name} (chunk at byte ${abs}).`); b = d; }
    else throw new H5Error('FILTER', `${v.name} is compressed with ${f.name} (HDF5 filter ${f.id}), which is not built in.`, { filter: f.id, filterName: f.name });
  }
  if (b.length < full) { const o = new Uint8Array(full); o.set(b); b = o; }
  return b;
}
function h5Fletcher32Ok(d, sum) {
  let s1 = 0, s2 = 0, len = Math.floor(d.length / 2), p = 0;
  while (len) { let t = Math.min(360, len); len -= t; do { s1 += (d[p] << 8) | d[p + 1]; p += 2; s2 += s1; } while (--t); s1 = (s1 & 0xffff) + (s1 >>> 16); s2 = (s2 & 0xffff) + (s2 >>> 16); }
  if (d.length % 2) { s1 += d[p] << 8; s2 += s1; s1 = (s1 & 0xffff) + (s1 >>> 16); s2 = (s2 & 0xffff) + (s2 >>> 16); }
  s1 = (s1 & 0xffff) + (s1 >>> 16); s2 = (s2 & 0xffff) + (s2 >>> 16);
  const want = h5Uint(sum, 0, 4), got = ((s2 << 16) | s1) >>> 0, swapped = (((got & 0xff) << 24) | ((got & 0xff00) << 8) | ((got >>> 8) & 0xff00) | (got >>> 24)) >>> 0;
  return want === got || want === swapped;
}

// ---------- reading data ----------
const h5Getter = (dt, nc) => {
  const le = dt.le;
  if (nc === 5) return (d, o) => d.getFloat32(o, le); if (nc === 6) return (d, o) => d.getFloat64(o, le);
  if (nc === 1) return (d, o) => d.getInt8(o); if (nc === 7 || nc === 2) return (d, o) => d.getUint8(o);
  if (nc === 3) return (d, o) => d.getInt16(o, le); if (nc === 8) return (d, o) => d.getUint16(o, le);
  if (nc === 4) return (d, o) => d.getInt32(o, le); if (nc === 9) return (d, o) => d.getUint32(o, le);
  if (nc === 10) return (d, o) => d.getBigInt64(o, le); if (nc === 11) return (d, o) => d.getBigUint64(o, le);
  return null;
};
/**
 * Raw stored values of a hyperslab s = { start[], count[], stride[] } (already checked) as the typed array of the variable's netCDF type
 * (Uint8Array of characters for char; array of strings for string variables). plan (array): collect byte ranges not yet fetched instead.
 */
export function h5ReadRaw(file, v, s, plan = null) {
  const ctx = file.h5, L = v.h5.layout, dt = v.h5.dt, es = dt.size, rank = v.shape.length, total = h5Prod(s.count);
  const isStr = v.type === 12, out = isStr ? new Array(total).fill('') : new H5_CTORS[v.type](total);
  if (total === 0) return out;
  const get = isStr ? null : h5Getter(dt, v.type);
  const fillBytes = v.h5.fill && v.h5.fill.length >= es ? v.h5.fill.subarray(0, es) : null;
  if (rank === 0) {
    const bytes = L.cls === 'compact' ? L.data : L.cls === 'contig' ? (plan && !ctx.src.has(ctx.base + L.addr, es) ? (plan.push({ off: ctx.base + L.addr, len: es }), null) : ctx.src.get(ctx.base + L.addr, es)) : h5DecodeChunk(file, v, h5ChunkIndex(file, v).get([]) || { addr: H5_UNDEF }, plan);
    if (!bytes) return out;
    if (isStr) out[0] = h5DecodeElems(ctx, dt, bytes, 1)[0]; else out[0] = get(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), 0);
    return out;
  }
  if (L.cls === 'compact' || L.cls === 'contig') {
    if (L.cls === 'contig' && L.addr === H5_UNDEF) { if (fillBytes && !isStr) { const x = get(new DataView(fillBytes.buffer, fillBytes.byteOffset, es), 0); out.fill(x); } return out; }
    const strides = new Array(rank); let acc = es; for (let k = rank - 1; k >= 0; k--) { strides[k] = acc; acc *= v.shape[k]; }
    const last = rank - 1, n = s.count[last], step = strides[last] * s.stride[last];
    let o = 0; const idx = new Array(rank).fill(0);
    for (;;) {
      let off = 0; for (let k = 0; k < last; k++) off += (s.start[k] + idx[k] * s.stride[k]) * strides[k]; off += s.start[last] * strides[last];
      const span = (n - 1) * step + es;
      let b;
      if (L.cls === 'compact') b = L.data.subarray(off, off + span);
      else { const abs = ctx.base + L.addr + off; if (plan) { if (!ctx.src.has(abs, span)) plan.push({ off: abs, len: span }); } else b = ctx.src.get(abs, span); }
      if (b) {
        if (isStr) { for (let i = 0; i < n; i++) out[o + i] = h5DecodeElems(ctx, dt, b.subarray(i * step, i * step + (dt.kind === 'vlenstr' ? 4 + ctx.so + 4 : es)), 1)[0]; }
        else { const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); for (let i = 0; i < n; i++) out[o + i] = get(dv, i * step); }
      }
      o += n;
      let k = last - 1; while (k >= 0) { if (++idx[k] < s.count[k]) break; idx[k] = 0; k--; } if (k < 0) break;
    }
    return out;
  }
  // chunked: visit each chunk that the selection touches
  const C = L.chunk, ix = h5ChunkIndex(file, v);
  const lo = s.start.map((a, k) => Math.floor(a / C[k])), hi = s.start.map((a, k) => Math.floor((a + (s.count[k] - 1) * s.stride[k]) / C[k]));
  const outStr = new Array(rank); { let a = 1; for (let k = rank - 1; k >= 0; k--) { outStr[k] = a; a *= s.count[k]; } }
  const chStr = new Array(rank); { let a = 1; for (let k = rank - 1; k >= 0; k--) { chStr[k] = a; a *= C[k]; } }
  const cs = lo.slice();
  const fillVal = !isStr && fillBytes ? get(new DataView(fillBytes.buffer, fillBytes.byteOffset, es), 0) : null;
  for (;;) {
    const c = ix.get(cs);
    let bytes = null;
    if (c) bytes = h5DecodeChunk(file, v, c, plan);
    if (!plan) {
      const dv = bytes ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
      const strs = bytes && isStr ? h5DecodeElems(ctx, dt, bytes, h5Prod(C)) : null;
      // the selection indices inside this chunk, per dimension
      const sel = []; let empty = false;
      for (let k = 0; k < rank; k++) {
        const c0 = cs[k] * C[k], c1 = c0 + C[k] - 1, list = [];
        let i = Math.max(0, Math.ceil((c0 - s.start[k]) / s.stride[k]));
        for (; i < s.count[k]; i++) { const g = s.start[k] + i * s.stride[k]; if (g > c1) break; list.push([i, g - c0]); }
        if (!list.length) { empty = true; break; } sel.push(list);
      }
      if (!empty) {
        const pos = new Array(rank).fill(0);
        for (;;) {
          let o = 0, ci = 0; for (let k = 0; k < rank; k++) { const q = sel[k][pos[k]]; o += q[0] * outStr[k]; ci += q[1] * chStr[k]; }
          if (bytes) out[o] = isStr ? strs[ci] : get(dv, ci * es); else if (fillVal != null) out[o] = fillVal;
          let k = rank - 1; while (k >= 0) { if (++pos[k] < sel[k].length) break; pos[k] = 0; k--; } if (k < 0) break;
        }
      }
    }
    let k = rank - 1; while (k >= 0) { if (++cs[k] <= hi[k]) break; cs[k] = lo[k]; k--; } if (k < 0) break;
  }
  return out;
}
/** Byte ranges still to fetch before h5ReadRaw(file, v, s) can run synchronously on a paged source (metadata misses throw NEED). */
export function h5PlanRead(file, v, s) { const plan = []; h5ReadRaw(file, v, s, plan); return plan; }
/** Open a Blob/File of any size: reads pages on demand (start with the first MiB). */
export async function h5OpenBlob(blob, opts = {}) {
  const src = h5PagedSource(blob, opts.pageSize || 262144);
  await src.fetch([{ off: 0, len: Math.min(blob.size, opts.firstBytes ?? 1048576) }]);
  return h5Retry(src, () => h5Open(src, opts));
}
/** Make sure everything a read needs is in memory (paged sources), then return h5ReadRaw's result. */
export async function h5ReadRawAsync(file, v, s) {
  const src = file.h5.src;
  if (src.kind === 'paged') {
    for (let round = 0; round < 64; round++) {
      let plan;
      try { plan = h5PlanRead(file, v, s); }
      catch (e) { if (e.kind !== 'NEED') throw e; await src.fetch([{ off: e.off - src.pageSize, len: e.len + 2 * src.pageSize }]); continue; }
      if (!plan.length) break;
      await src.fetch(plan);
    }
  }
  return h5ReadRaw(file, v, s);
}
/** One-line summary for reports: "sb2 oh2:14 btree1:3 single:2 f1:5 f2:5 dense". */
export function h5Signature(file) {
  const c = file.h5, st = c.stats;
  return [`sb${c.sbVersion}`, st.ohV1 ? `oh1:${st.ohV1}` : '', st.ohV2 ? `oh2:${st.ohV2}` : '', ...Object.entries(st.layouts).map(([k, n]) => `${k}:${n}`), ...Object.entries(st.filters).map(([k, n]) => `f${k}:${n}`), st.dense ? 'dense' : '', c.base ? 'ub' + c.base : ''].filter(Boolean).join(' ');
}
