// A small NetCDF-3 classic (CDF-1) writer (v80): in-memory files for the existing NetCDF import (data/netcdf.js ncOpen, ui/ncimport.js), so
// built-in data (data/oceanclim.js) goes through exactly the same reading, conversions and checks as a user's file. Pure. Prefix ncw.
const NCW_TYPES = { byte: [1, 1], short: [3, 2], int: [4, 4], float: [5, 4], double: [6, 8] };

/**
 * Bytes of a NetCDF-3 classic file. spec: { dims: [[name, length]], gattrs: { name: string | number }, vars: [{ name, dims: [dim names],
 * type: 'byte'|'short'|'int'|'float'|'double', attrs: { name: string | number (numbers stored in the variable's type) }, data: array-like }] }.
 * NaN in float/double data is written as is; give integer types a _FillValue attribute and the fill value in the data.
 */
export function ncwWrite(spec) {
  const dimIndex = new Map(spec.dims.map(([n], i) => [n, i])), dimLen = new Map(spec.dims);
  const enc = new TextEncoder();
  const hdr = (offsets) => {
    const parts = []; let len = 0;
    const u8 = a => { parts.push(a); len += a.length; }, i32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, false); u8(b); };
    const pad = n => { if (n % 4) u8(new Uint8Array(4 - (n % 4))); }, name = s => { const b = enc.encode(s); i32(b.length); u8(b); pad(b.length); };
    const attrs = (A, numType) => {
      const keys = Object.keys(A || {}); if (!keys.length) { i32(0); i32(0); return; }
      i32(12); i32(keys.length);
      for (const k of keys) {
        name(k); const v = A[k];
        if (typeof v === 'string') { i32(2); const b = enc.encode(v); i32(b.length); u8(b); pad(b.length); }
        else { const [code, size] = NCW_TYPES[numType || 'double']; i32(code); i32(1); const b = new Uint8Array(size), d = new DataView(b.buffer); ncwPut(d, 0, numType || 'double', v); u8(b); pad(size); }
      }
    };
    u8(new Uint8Array([67, 68, 70, 1])); i32(0);
    i32(10); i32(spec.dims.length); for (const [n, l] of spec.dims) { name(n); i32(l); }
    attrs(spec.gattrs, 'double');
    i32(11); i32(spec.vars.length);
    spec.vars.forEach((v, k) => {
      name(v.name); i32(v.dims.length); for (const d of v.dims) i32(dimIndex.get(d));
      attrs(v.attrs, v.type); i32(NCW_TYPES[v.type][0]);
      const n = v.dims.reduce((a, d) => a * dimLen.get(d), 1), vs = Math.ceil(n * NCW_TYPES[v.type][1] / 4) * 4; i32(vs); i32(offsets ? offsets[k] : 0);
    });
    return { parts, len };
  };
  const sizes = spec.vars.map(v => Math.ceil(v.dims.reduce((a, d) => a * dimLen.get(d), 1) * NCW_TYPES[v.type][1] / 4) * 4);
  const begin = hdr(null).len, offs = []; let o = begin; for (const s of sizes) { offs.push(o); o += s; }
  const H = hdr(offs), out = new Uint8Array(o); let p = 0; for (const a of H.parts) { out.set(a, p); p += a.length; }
  const dv = new DataView(out.buffer);
  spec.vars.forEach((v, k) => { const size = NCW_TYPES[v.type][1], n = sizes[k] / 1; const data = v.data; for (let i = 0; i < data.length && i * size < n; i++) ncwPut(dv, offs[k] + i * size, v.type, data[i]); });
  return out;
}
function ncwPut(d, o, type, v) {
  if (type === 'byte') d.setInt8(o, v); else if (type === 'short') d.setInt16(o, v, false); else if (type === 'int') d.setInt32(o, v, false);
  else if (type === 'float') d.setFloat32(o, v, false); else d.setFloat64(o, v, false);
}
