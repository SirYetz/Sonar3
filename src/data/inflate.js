// DEFLATE decompression (RFC 1950/1951), synchronous and dependency-free (v78): the built-in seabed packs (data/bathypack.js), deflate-compressed
// GeoTIFFs and zip files (data/geotiff.js). Works in the page, workers and Node. Prefix ifl.
const IFL_LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const IFL_LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const IFL_DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const IFL_DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const IFL_CLORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// canonical Huffman table: counts per length and symbols ordered by code
function iflTable(lengths, n) {
  const count = new Uint16Array(16), sym = new Uint16Array(n), offs = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let i = 0; i < n; i++) if (lengths[i]) sym[offs[lengths[i]]++] = i;
  return { count, sym };
}
let iflFixed = null;
function iflFixedTables() {
  if (iflFixed) return iflFixed;
  const l = new Uint8Array(288); for (let i = 0; i < 288; i++) l[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
  const d = new Uint8Array(30).fill(5);
  iflFixed = { lit: iflTable(l, 288), dist: iflTable(d, 30) };
  return iflFixed;
}

/** Inflate a zlib stream (2-byte header, as Python zlib.compress and TIFF deflate write) or raw DEFLATE data. sizeHint: expected output length. */
export function iflInflate(src, sizeHint = 0) {
  const u8 = src instanceof Uint8Array ? src : new Uint8Array(src);
  let pos = 0;
  if (u8.length >= 2 && (u8[0] & 15) === 8 && ((u8[0] << 8) | u8[1]) % 31 === 0) pos = 2;
  let out = new Uint8Array(Math.max(1024, sizeHint || u8.length * 4)), op = 0, bitBuf = 0, bitCnt = 0;
  const need = n => { if (op + n <= out.length) return; let m = out.length * 2; while (m < op + n) m *= 2; const o = new Uint8Array(m); o.set(out.subarray(0, op)); out = o; };
  const bits = n => {
    while (bitCnt < n) { if (pos >= u8.length) throw new Error('Compressed data ended early.'); bitBuf |= u8[pos++] << bitCnt; bitCnt += 8; }
    const v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v;
  };
  const decode = t => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1); const c = t.count[len];
      if (code - c < first) return t.sym[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error('Bad compressed data (invalid code).');
  };
  let last = 0;
  while (!last) {
    last = bits(1); const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      if (pos + 4 > u8.length) throw new Error('Compressed data ended early.');
      const len = u8[pos] | (u8[pos + 1] << 8); pos += 4;
      if (pos + len > u8.length) throw new Error('Compressed data ended early.');
      need(len); out.set(u8.subarray(pos, pos + len), op); op += len; pos += len; continue;
    }
    let lit, dist;
    if (type === 1) ({ lit, dist } = iflFixedTables());
    else if (type === 2) {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, cl = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) cl[IFL_CLORD[i]] = bits(3);
      const clt = iflTable(cl, 19), L = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist;) {
        const s = decode(clt);
        if (s < 16) L[i++] = s;
        else { let rep = 0, v = 0; if (s === 16) { if (!i) throw new Error('Bad compressed data.'); v = L[i - 1]; rep = 3 + bits(2); } else if (s === 17) rep = 3 + bits(3); else rep = 11 + bits(7); while (rep--) L[i++] = v; }
      }
      lit = iflTable(L.subarray(0, hlit), hlit); dist = iflTable(L.subarray(hlit), hdist);
    } else throw new Error('Bad compressed data (block type 3).');
    for (;;) {
      const s = decode(lit);
      if (s < 256) { need(1); out[op++] = s; continue; }
      if (s === 256) break;
      const k = s - 257; if (k >= 29) throw new Error('Bad compressed data (length).');
      const len = IFL_LBASE[k] + bits(IFL_LEXT[k]), dk = decode(dist); if (dk >= 30) throw new Error('Bad compressed data (distance).');
      const d = IFL_DBASE[dk] + bits(IFL_DEXT[dk]); if (d > op) throw new Error('Bad compressed data (distance too far back).');
      need(len); for (let i = 0; i < len; i++, op++) out[op] = out[op - d];
    }
  }
  return out.subarray(0, op);
}
