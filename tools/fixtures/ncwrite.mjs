// Minimal NetCDF classic WRITER for tests only (CDF-1, CDF-2 and CDF-5). Not part of the app bundle.
// scipy can only write CDF-1/CDF-2, so CDF-5 (64-bit data, ubyte..uint64) fixtures are built here byte by byte, following the same
// specification as src/data/netcdf.js (NetCDF Users Guide file format + PnetCDF CDF-5). Big-endian.
// spec = { version: 1|2|5, numrecs?, streaming?, dims: [{ name, len }] (len 0 = record dim), attrs: [{ name, type, value }],
//          vars: [{ name, dims: [names], type, attrs: [...], data: flat array (record vars: all records, record-major) }] }
// type codes: 1 byte, 2 char, 3 short, 4 int, 5 float, 6 double, 7 ubyte, 8 ushort, 9 uint, 10 int64, 11 uint64. char data/attr values: strings.
const SIZE = [0, 1, 1, 2, 4, 4, 8, 1, 2, 4, 8, 8];
const pad4 = n => (4 - (n % 4)) % 4;

class Buf {
  constructor() { this.parts = []; this.len = 0; }
  push(u8) { this.parts.push(u8); this.len += u8.length; }
  i32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v); this.push(b); }
  u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v); this.push(b); }
  u64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v)); this.push(b); }
  pad() { const p = pad4(this.len); if (p) this.push(new Uint8Array(p)); }
  bytes() { const out = new Uint8Array(this.len); let o = 0; for (const p of this.parts) { out.set(p, o); o += p.length; } return out; }
}
function encodeValues(type, vals) {
  if (type === 2) return new TextEncoder().encode(Array.isArray(vals) ? vals.join('') : vals);
  const arr = Array.isArray(vals) || ArrayBuffer.isView(vals) ? Array.from(vals) : [vals];
  const b = new Uint8Array(arr.length * SIZE[type]), dv = new DataView(b.buffer);
  arr.forEach((v, i) => {
    const o = i * SIZE[type];
    switch (type) {
      case 1: dv.setInt8(o, v); break;
      case 3: dv.setInt16(o, v); break;
      case 4: dv.setInt32(o, v); break;
      case 5: dv.setFloat32(o, v); break;
      case 6: dv.setFloat64(o, v); break;
      case 7: dv.setUint8(o, v); break;
      case 8: dv.setUint16(o, v); break;
      case 9: dv.setUint32(o, v); break;
      case 10: dv.setBigInt64(o, BigInt(v)); break;
      case 11: dv.setBigUint64(o, BigInt(v)); break;
    }
  });
  return b;
}
export function writeNc(spec) {
  const ver = spec.version || 1, big = ver === 5;
  const nn = (b, v) => (big ? b.u64(v) : b.u32(v));
  const name = (b, s) => { const u = new TextEncoder().encode(s); nn(b, u.length); b.push(u); b.pad(); };
  const attrs = (b, list) => {
    if (!list || !list.length) { b.u32(0); nn(b, 0); return; }
    b.u32(12); nn(b, list.length);
    for (const a of list) { const u = encodeValues(a.type, a.value); name(b, a.name); b.i32(a.type); nn(b, a.type === 2 ? u.length : u.length / SIZE[a.type]); b.push(u); b.pad(); }
  };
  const dimIx = Object.fromEntries(spec.dims.map((d, i) => [d.name, i]));
  const recDim = spec.dims.find(d => d.len === 0);
  const vinfo = spec.vars.map(v => {
    const isRec = v.dims.length > 0 && recDim && v.dims[0] === recDim.name;
    let slab = SIZE[v.type]; for (let k = isRec ? 1 : 0; k < v.dims.length; k++) slab *= spec.dims[dimIx[v.dims[k]]].len;
    return { ...v, isRec, slab, vsize: slab + pad4(slab) };
  });
  const recVars = vinfo.filter(v => v.isRec);
  const recsize = recVars.length === 1 ? recVars[0].slab : recVars.reduce((s, v) => s + v.vsize, 0);
  let numrecs = spec.numrecs;
  if (numrecs == null) numrecs = recVars.length ? Math.round(encodeValues(recVars[0].type, recVars[0].data).length / recVars[0].slab) : 0;
  const header = begins => {
    const b = new Buf();
    b.push(new Uint8Array([0x43, 0x44, 0x46, ver]));
    if (spec.streaming) { if (big) b.u64(0xFFFFFFFFFFFFFFFFn); else b.u32(0xFFFFFFFF); } else nn(b, numrecs);
    if (!spec.dims.length) { b.u32(0); nn(b, 0); } else { b.u32(10); nn(b, spec.dims.length); for (const d of spec.dims) { name(b, d.name); nn(b, d.len); } }
    attrs(b, spec.attrs);
    if (!vinfo.length) { b.u32(0); nn(b, 0); } else {
      b.u32(11); nn(b, vinfo.length);
      vinfo.forEach((v, i) => {
        name(b, v.name); nn(b, v.dims.length); for (const d of v.dims) nn(b, dimIx[d]);
        attrs(b, v.attrs); b.i32(v.type); nn(b, v.vsize);
        if (ver === 1) b.u32(begins[i]); else b.u64(begins[i]);
      });
    }
    return b.bytes();
  };
  const hlen = header(vinfo.map(() => 0)).length;
  const begins = []; let off = hlen;
  for (const v of vinfo) if (!v.isRec) { begins[vinfo.indexOf(v)] = off; off += v.vsize; }
  const recStart = off;
  for (const v of vinfo) if (v.isRec) { begins[vinfo.indexOf(v)] = off; off += v.vsize; }
  const total = recStart + numrecs * recsize, out = new Uint8Array(total);
  out.set(header(begins), 0);
  vinfo.forEach((v, i) => {
    const u = encodeValues(v.type, v.data);
    if (!v.isRec) out.set(u.subarray(0, v.slab), begins[i]);
    else for (let r = 0; r < numrecs; r++) out.set(u.subarray(r * v.slab, (r + 1) * v.slab), begins[i] + r * recsize);
  });
  return out;
}
