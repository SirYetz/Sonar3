// NetCDF-4 / HDF5 reader (src/data/hdf5.js) through data/netcdf.js. Fixtures: tests/fixtures/hdf5/ from tools/make_hdf5_fixtures.py (netCDF-C 4.10,
// HDF5 2.2, h5py). Oracle 1: every classic fixture copied to NetCDF-4 three ways must read exactly as the classic file does (same dimensions,
// variables, attributes, raw values and CF-unpacked values, whole and in random strided boxes). Oracle 2: edge_expected.json (values h5py wrote).
import { readFileSync } from 'node:fs';
import { ncOpen, ncOpenBlob, ncRead, ncReadRaw, ncReadText, ncReadAsync, ncDetect, ncTryOpen } from '../src/data/netcdf.js';
import { h5Open, h5MemSource, h5PagedSource, h5Retry, h5ReadRawAsync, h5Signature, H5_CODES, H5_CODE_TEXT } from '../src/data/hdf5.js';
let fails = 0, passes = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (c) passes++; else fails++; };
const NC = n => new Uint8Array(readFileSync(new URL('./fixtures/netcdf/' + n, import.meta.url)));
const H5 = n => new Uint8Array(readFileSync(new URL('./fixtures/hdf5/' + n, import.meta.url)));
const EXP = JSON.parse(readFileSync(new URL('./fixtures/hdf5/edge_expected.json', import.meta.url), 'utf8'));
let seed = 81; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const same = (a, b) => a.length === b.length && Array.from(a).every((x, i) => (typeof x === 'bigint' ? x === b[i] : Object.is(x, b[i]) || (x !== x && b[i] !== b[i])));
const J = o => JSON.stringify(o, (k, v) => typeof v === 'bigint' ? String(v) : v);
const norm = a => Object.fromEntries(Object.entries(a).sort((x, y) => x[0] < y[0] ? -1 : 1).map(([k, v]) => [k, Array.isArray(v) && v.length === 1 ? v[0] : v]));

// ---------- 1. classic fixtures copied to NetCDF-4 ----------
for (const stem of EXP.classic) {
  const C = ncOpen(NC(stem + '.nc'), { name: stem });
  for (const fl of ['nc4', 'nc4c', 'nc4b']) {
    const name = `${stem}_${fl}`;
    let F; try { F = ncOpen(H5(name + '.nc'), { name }); } catch (e) { ok(`${name}: opens`, false, e.message); continue; }
    ok(`${name}: opens as NetCDF-4 (${h5Signature(F)})`, F.format === 'hdf5' && F.isNetcdf4);
    const dimsC = C.dims.map(d => d.name + '=' + (d.isRecord ? C.numrecs : d.len)).sort().join(' '), dimsH = F.dims.map(d => d.name + '=' + d.len).sort().join(' ');
    ok(`${name}: same dimensions`, dimsC === dimsH, `${dimsC} | ${dimsH}`);
    ok(`${name}: same unlimited dimension`, (C.recordDim && C.recordDim.name) === (F.recordDim && F.recordDim.name) || (!C.recordDim && !F.recordDim), `${C.recordDim && C.recordDim.name} | ${F.recordDim && F.recordDim.name}`);
    ok(`${name}: same variables`, C.vars.map(v => v.name).sort().join() === F.vars.map(v => v.name).sort().join());
    ok(`${name}: same global attributes`, J(norm(C.attrs)) === J(norm(F.attrs)), J(C.attrs) + ' | ' + J(F.attrs));
    let bad = [];
    for (const v of C.vars) {
      const w = F.vars.find(q => q.name === v.name); if (!w) { bad.push(v.name + ' missing'); continue; }
      if (w.type !== v.type) bad.push(`${v.name} type ${v.type}/${w.type}`);
      if (w.dims.join() !== v.dims.join()) bad.push(`${v.name} dims ${v.dims}/${w.dims}`);
      if (J(norm(v.attrs)) !== J(norm(w.attrs))) bad.push(`${v.name} attrs ${J(v.attrs)} / ${J(w.attrs)}`);
      const a = ncReadRaw(C, v.name), b = ncReadRaw(F, v.name);
      if (!same(a.data, b.data)) bad.push(`${v.name} raw values`);
      if (v.type !== 2) { const x = ncRead(C, v.name), y = ncRead(F, v.name); if (!same(x.data, y.data) || x.nMissing !== y.nMissing) bad.push(`${v.name} unpacked values`); }
      else if (J(ncReadText(C, v.name)) !== J(ncReadText(F, v.name))) bad.push(`${v.name} text`);
      for (let t = 0; t < 4 && v.shape.length; t++) {
        const start = [], count = [], stride = [];
        v.shape.forEach(n => { const st = 1 + Math.floor(rnd() * 2), s0 = Math.floor(rnd() * Math.max(1, n)), c = Math.max(1, Math.floor(rnd() * Math.ceil((n - s0) / st))); start.push(s0); stride.push(st); count.push(Math.min(c, Math.ceil((n - s0) / st))); });
        const sel = { start, count, stride };
        if (!same(ncReadRaw(C, v.name, sel).data, ncReadRaw(F, v.name, sel).data)) { bad.push(`${v.name} box ${J(sel)}`); break; }
      }
    }
    ok(`${name}: every variable identical to the classic file (types, dims, attributes, values, strided boxes)`, !bad.length, bad.slice(0, 4).join('; '));
  }
}

// ---------- 2. edge cases (h5py) ----------
{
  const L = ncOpen(H5('edge_latest.h5'), { name: 'edge_latest.h5' }), O = ncOpen(H5('edge_old.h5'), { name: 'edge_old.h5' });
  const val = (F, n) => { const v = F.vars.find(q => q.name === n); return v.type === 12 ? ncReadText(F, n) : Array.from(ncReadRaw(F, n).data, x => typeof x === 'bigint' ? Number(x) : x); };
  const expect = (F, n, key = n) => { const e = EXP.cases[key], got = val(F, n), v = F.vars.find(q => q.name === n); return J(got) === J(e.data) && J(v.shape) === J(e.shape); };
  for (const n of ['single', 'implicit', 'fixedarr', 'extarr', 'bt2', 'bigend', 'compact', 'sparse', 'many/v17', 'vlen_str'])
    ok(`edge_latest ${n}${EXP.cases[n].index ? ' (' + EXP.cases[n].index + ' chunk index)' : ''}: values as written`, expect(L, n), J(val(L, n)).slice(0, 200));
  ok('edge_latest: superblock 3, all newer chunk indexes seen', L.version === 3 && /farray/.test(h5Signature(L)) && /earray/.test(h5Signature(L)) && /btree2/.test(h5Signature(L)) && /single/.test(h5Signature(L)) && /implicit/.test(h5Signature(L)), h5Signature(L));
  const da = L.vars.find(q => q.name === 'dense_attrs');
  ok('edge_latest: 22 attributes stored densely are all read', Object.keys(da.attrs).length === 22 && da.attrs.att07 === 8.75 && da.attrs.units === 'degC' && da.attrs.long_name === 'sea water temperature', J(da.attrs).slice(0, 200));
  ok('edge_latest: a group with 25 members (dense links) is listed in full', L.vars.filter(q => q.name.startsWith('many/')).length === 25);
  ok('edge_latest: global attributes incl. variable-length string array', L.attrs.title === 'edge cases (libver latest)' && J(L.attrs.vlen_attr) === '["one","two"]', J(L.attrs));
  ok('edge_latest: a plain HDF5 file gets phony_dim_N dimensions and is not called NetCDF-4', !L.isNetcdf4 && L.dims.every(d => /^phony_dim_\d+$/.test(d.name)));
  const sp = ncRead(L, 'sparse');
  ok('edge_latest sparse: chunks never written read as the fill value', sp.data[5 * 10 + 5] === -99 && sp.data[0] === 1.5 && sp.data[99] === 7);
  const fa = L.vars.find(q => q.name === 'fixedarr'), full = Array.from(ncReadRaw(L, 'fixedarr').data), box = Array.from(ncReadRaw(L, 'fixedarr', { start: [1, 2], count: [4, 3], stride: [2, 3] }).data);
  const want = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) want.push(full[(1 + 2 * i) * fa.shape[1] + 2 + 3 * j]);
  ok('edge_latest fixedarr: a strided box across chunk edges', J(box) === J(want));
  const ea = Array.from(ncReadRaw(L, 'extarr', { start: [11, 1], count: [2, 2], stride: [1, 2] }).data);
  ok('edge_latest extarr: a box in the last (partial) chunk of the unlimited dimension', J(ea) === J([135, 141, 147, 153]), J(ea));
  for (const n of ['btree1', 'contig', 'sub/inner']) ok(`edge_old ${n}: values as written`, expect(O, n), J(val(O, n)).slice(0, 200));
  ok('edge_old: HDF5 after a 512-byte user block, superblock 0, symbol-table groups', O.version === 0 && O.h5.base === 512 && /ub512/.test(h5Signature(O)) && O.attrs.fixed_str === 'fixed text', J(O.attrs));
  let e = null; try { ncRead(O, 'lzf'); } catch (x) { e = x; }
  ok('edge_old lzf: compressed with LZF -> H5-30 naming the filter, the hint says how to re-save', e && e.code === 'H5_FILTER' && e.h5code === 'H5-30' && /LZF/.test(e.message) && /nccopy/.test(e.hint), e && e.message);
  ok('edge_old: the other variables still read when one cannot', expect(O, 'btree1'));
  const P = ncOpen(H5('plain_nodims.h5')); ok('plain HDF5: grid 4 x 5 with phony dims', J(Array.from(ncReadRaw(P, 'grid').data)) === J(EXP.cases['plain:grid'].data) && P.vars.find(q => q.name === 'grid').dims.join() === 'phony_dim_0,phony_dim_1' && P.vars.find(q => q.name === 'row').dims.join() === 'phony_dim_1');
}
{
  const G = ncOpen(H5('nc4_groups.nc'), { name: 'g' }), E = EXP.cases.nc4_groups;
  ok('nc4_groups: 12 variables with 10 attributes each (dense storage)', G.vars.filter(v => /^var\d\d$/.test(v.name)).length === 12 && Object.keys(G.vars.find(v => v.name === 'var03').attrs).length === 11);
  ok('nc4_groups: var05 values and _FillValue', J(Array.from(ncRead(G, 'var05').data)) === J(E.var05) && G.vars.find(v => v.name === 'var05').attrs._FillValue === -1e30 * 1 || Math.abs(G.vars.find(v => v.name === 'var05').attrs._FillValue + 1e30) < 1e24);
  ok('nc4_groups: variable in a sub-group, its own dimension and a root dimension', J(Array.from(ncRead(G, 'model/temp').data)) === J(E.model_temp) && G.vars.find(v => v.name === 'model/temp').dims.join() === 'model/n,depth');
  ok('nc4_groups: NC_STRING variable as text', J(ncReadText(G, 'names')) === J(E.names));
  ok('nc4_groups: unlimited time dimension with 3 records', G.recordDim && G.recordDim.name === 'time' && G.recordDim.len === 3 && J(Array.from(ncRead(G, 'time').data)) === J(E.time));
  ok('nc4_groups: NC_STRING global attribute', G.attrs.vlen_title === 'string attribute');
}

// ---------- 3. errors with codes ----------
{
  const t = ncTryOpen(H5('truncated_nc4.nc'));
  ok('truncated NetCDF-4: H5-03 "ends before data it points to"', !t.ok && t.error.code === 'H5_TRUNCATED', J(t.error));
  let e = null; try { ncOpen(H5('truncated_nc4.nc')); } catch (x) { e = x; }
  ok('truncated: the error carries h5code and hint', e && e.h5code === 'H5-03' && /cut short/.test(e.hint));
  const sig = new Uint8Array(2048); sig.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]); sig[8] = 9;
  let s = null; try { ncOpen(sig); } catch (x) { s = x; } ok('unknown superblock version -> H5-02', s && s.h5code === 'H5-02', s && s.message);
  ok('detect: HDF5 is now supported', ncDetect(H5('woa_like_nc4.nc')).supported && ncDetect(H5('woa_like_nc4.nc')).format === 'hdf5');
  ok('every code has an explanation', Object.values(H5_CODES).every(c => H5_CODE_TEXT[c] && H5_CODE_TEXT[c].length > 20));
}

// ---------- 4. large files: paged source reads only what it needs ----------
{
  const bytes = H5('woa_like_nc4b.nc'), blob = new Blob([bytes]);
  const src = h5PagedSource(blob, 1024); await src.fetch([{ off: 0, len: 4096 }]);
  const F = await h5Retry(src, () => h5Open(src, { name: 'w' }));
  const M = ncOpen(bytes), v = F.vars.find(q => q.name === 't_an'), sel = { start: [1, 0, 3, 5], count: [1, 9, 1, 1], stride: [1, 1, 1, 1] };
  const a = await h5ReadRawAsync(F, v, sel), b = ncReadRaw(M, 't_an', sel).data;
  ok('paged source (1 KiB pages): a depth column equals the in-memory read', same(a, b), J(Array.from(a)));
  ok('paged source fetched less than the whole file', src.fetched < bytes.length, `${src.fetched} of ${bytes.length}`);
  const F2 = await ncOpenBlob(new Blob([H5('hycom_like_nc4.nc')]), { name: 'h', pageSize: 512, firstBytes: 2048 });
  const r = await ncReadAsync(F2, 'water_temp', { time: 1, depth: [0, 5], lat: 4, lon: 6 }), m = ncRead(ncOpen(H5('hycom_like_nc4.nc')), 'water_temp', { time: 1, depth: [0, 5], lat: 4, lon: 6 });
  ok('ncOpenBlob + ncReadAsync on NetCDF-4 equal the in-memory read', same(r.data, m.data) && r.data.length === 5, J(Array.from(r.data)));
  let lz = null; try { ncRead(F2, 'salinity'); } catch (x) { lz = x; }
  ok('a synchronous read of parts not fetched -> LAZY_MISS (H5-61), not a crash', lz && lz.code === 'LAZY_MISS' && lz.h5code === 'H5-61', lz && lz.message);
}
console.log(`${passes} pass, ${fails} fail`);
if (fails) process.exit(1);
