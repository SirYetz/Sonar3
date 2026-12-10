// NetCDF classic reader (src/data/netcdf.js). Fixtures: tests/fixtures/netcdf/*.nc written by scipy (tools/fixtures/make_nc_fixtures.py, with
// expected.json = raw values read back by scipy as an independent oracle) and CDF-5 / special files built in-test (tools/fixtures/ncwrite.mjs and
// one literal byte listing). All values synthetic.
import { readFileSync } from 'node:fs';
import { NC_HDF5_HINT, ncDetect, ncOpen, ncTryOpen, ncOpenBlob, ncReadAsync, ncByteRanges, ncVar, ncAttr, ncRead, ncReadRaw, ncReadText, ncSelection, ncPacking, NcError, NC_TYPES, NC_DEFAULT_FILL } from '../src/data/netcdf.js';
import { writeNc } from '../tools/fixtures/ncwrite.mjs';
let fails = 0, passes = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (c) passes++; else fails++; };
const FX = new URL('./fixtures/netcdf/', import.meta.url);
const load = n => new Uint8Array(readFileSync(new URL(n, FX)));
const EXP = JSON.parse(readFileSync(new URL('expected.json', FX), 'utf8'));
const throwsCode = (fn, code) => { try { fn(); return false; } catch (e) { return e instanceof NcError && e.code === code; } };
const near = (a, b, t) => Math.abs(a - b) <= t;

// ---------- detection ----------
{
  const hdf = new Uint8Array(2048); hdf.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const hdfUB = new Uint8Array(2048); hdfUB.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 1024);
  const d0 = ncDetect(hdf), d1 = ncDetect(hdfUB);
  ok('detect: HDF5 signature at 0 -> NetCDF-4 / HDF5, supported since v81', d0.format === 'hdf5' && d0.supported && /NetCDF-4/.test(d0.message));
  ok('detect: HDF5 signature after a 1024-byte user block', d1.format === 'hdf5' && d1.offset === 1024);
  const t = ncTryOpen(hdf, { name: 'x.nc' });
  ok('ncTryOpen on a signature-only HDF5 file returns a coded error (H5_SUPERBLOCK), no throw', !t.ok && t.error.code === 'H5_SUPERBLOCK' && t.error.format === 'hdf5' && /H5-02/.test(t.error.message), JSON.stringify(t.error));
  ok('ncOpen on a signature-only HDF5 file throws NcError H5_SUPERBLOCK', throwsCode(() => ncOpen(hdf), 'H5_SUPERBLOCK'));
  ok('detect: CDF-1, CDF-2, CDF-5 version bytes', ncDetect(load('woa_like.nc')).format === 'cdf1' && ncDetect(load('cmems_like_cdf2.nc')).format === 'cdf2' && ncDetect(new Uint8Array([67, 68, 70, 5])).format === 'cdf5');
  const enc = s => new TextEncoder().encode(s);
  ok('detect: gzip, zip, HDF4, GRIB, CDL text, HTML page, empty, random', ncDetect(new Uint8Array([0x1f, 0x8b, 8, 0])).code === 'COMPRESSED' && ncDetect(enc('PK\x03\x04xx')).format === 'zip'
    && ncDetect(new Uint8Array([0x0e, 3, 0x13, 1])).code === 'HDF4' && ncDetect(enc('GRIB....')).code === 'GRIB' && ncDetect(enc('netcdf woa {\ndimensions:')).format === 'cdl'
    && ncDetect(enc('<!DOCTYPE html><html>')).code === 'HTML' && ncDetect(new Uint8Array(0)).code === 'EMPTY' && ncDetect(enc('hello world')).code === 'NOT_NETCDF');
  ok('detect: CDF with unknown version byte -> BAD_VERSION', throwsCode(() => ncOpen(new Uint8Array([67, 68, 70, 3, 0, 0, 0, 0])), 'BAD_VERSION'));
}

// ---------- header (scipy CDF-1) ----------
const woa = ncOpen(load('woa_like.nc'), { name: 'woa_like.nc' });
ok('header: format, dims, record dim absent', woa.format === 'cdf1' && woa.dims.map(d => `${d.name}=${d.len}`).join() === 'time=2,depth=9,lat=7,lon=16,nbounds=2' && woa.recordDim === null && woa.numrecs === 0);
ok('header: global attributes (text)', ncAttr(woa, null, 'Conventions') === 'CF-1.6' && /Synthetic WOA-like/.test(ncAttr(woa, null, 'title')));
{
  const t = ncVar(woa, 't_an');
  ok('header: variable dims, shape, type and attributes', t.typeName === 'short' && t.dims.join() === 'time,depth,lat,lon' && t.shape.join() === '2,9,7,16' && t.attrs.units === 'degrees_celsius'
    && t.attrs._FillValue === -32767 && near(t.attrs.scale_factor, 0.001, 1e-9) && t.attrTypes.scale_factor === 5 && t.attrs.add_offset === 15);
  ok('header: data begins after the header, sizes consistent', woa.vars.every(v => v.begin >= woa.headerBytes) && woa.warnings.length === 0 && t.slabBytes === 2 * 9 * 7 * 16 * 2);
}

// ---------- every fixture against scipy's own reading ----------
for (const fn of Object.keys(EXP)) {
  const f = ncOpen(load(fn), { name: fn }), e = EXP[fn];
  let bad = [];
  for (const [vn, ev] of Object.entries(e.vars)) {
    const v = ncVar(f, vn), raw = ncReadRaw(f, vn).data;
    const got = v.type === 2 ? Array.from(raw, c => (c ? String.fromCharCode(c) : '')) : Array.from(raw);
    const same = got.length === ev.raw.length && v.shape.join() === ev.shape.join() && got.every((x, i) => (ev.raw[i] === null ? !Number.isFinite(x) : x === ev.raw[i] || (typeof x === 'number' && Math.abs(x - ev.raw[i]) <= Math.abs(ev.raw[i]) * 1e-15)));
    if (!same) bad.push(vn);
  }
  ok(`scipy oracle: every variable of ${fn} decodes byte-exact (${Object.keys(e.vars).length} variables, version byte ${e.version_byte})`, bad.length === 0 && f.version === e.version_byte, bad.join());
}

// ---------- every classic type and attribute types ----------
const ty = ncOpen(load('types_classic.nc'));
{
  const r = n => Array.from(ncReadRaw(ty, n).data);
  ok('byte (int8) extremes', r('b').join() === '-128,-1,0,1,127' && ncReadRaw(ty, 'b').data instanceof Int8Array);
  ok('short (int16) extremes', r('s').join() === '-32768,-1,0,1,32767');
  ok('int (int32) extremes', r('i').join() === '-2147483648,-1,0,1,2147483647');
  ok('float (IEEE 32)', r('f').join() === [-1.5, 0, 3.25, Math.fround(1e30), -7.125].join());
  ok('double (IEEE 64), incl. 1e-300 and pi', r('d').join() === [-1e300, 0, Math.PI, 1e-300, 2.5].join());
  ok('char variable -> text, NUL padding removed', ncReadText(ty, 'c') === 'abc');
  ok('attributes: int scalar, double array, text', ncAttr(ty, null, 'i_att') === -7 && JSON.stringify(ncAttr(ty, null, 'd_atts')) === '[1.5,-2.25]' && ncAttr(ty, null, 'text_att') === 'hello');
  ok('ncRead refuses a char variable, ncReadText a numeric one', throwsCode(() => ncRead(ty, 'c'), 'NOT_NUMERIC') && throwsCode(() => ncReadText(ty, 'b'), 'NOT_NUMERIC'));
}
// ---------- packing / fill (CF and NUG rules) ----------
{
  const d = n => Array.from(ncRead(ty, n).data);
  const pk = d('pk');
  ok('scale_factor/add_offset unpack; _FillValue and valid_range (packed) -> NaN', Number.isNaN(pk[0]) && pk[1] === 10 && pk[2] === 15 && pk[3] === 60 && Number.isNaN(pk[4]), pk.join());
  const mv = d('mv');
  ok('missing_value array (two values) -> NaN', Number.isNaN(mv[0]) && mv[1] === 1 && Number.isNaN(mv[2]) && mv[3] === 2 && mv[4] === 3, mv.join());
  ok('_Unsigned = "true" byte reinterpreted 0..255', d('ub').join() === '255,128,0,127,1');
  const df = d('dflt');
  ok('no _FillValue: the default float fill 9.969e36 is missing', df[0] === 1 && Number.isNaN(df[1]) && df[4] === 4 && ncRead(ty, 'dflt').nMissing === 1);
  const vr = d('vrun');
  ok('valid_max in the unpacked (float) type compared after unpacking, float precision (5.0 kept)', near(vr[0], 1, 1e-6) && near(vr[2], 5, 1e-6) && Number.isNaN(vr[3]) && Number.isNaN(vr[4]), vr.join());
  ok('mask:false / unpack:false give stored values', Array.from(ncRead(ty, 'pk', undefined, { mask: false, unpack: false }).data).join() === '-1,0,10,100,101');
  ok('byte has no default fill (NUG): -127 is data', (() => { const f = ncOpen(writeNc({ version: 1, dims: [{ name: 'n', len: 2 }], vars: [{ name: 'b', dims: ['n'], type: 1, data: [-127, 5] }] })); return Array.from(ncRead(f, 'b').data).join() === '-127,5'; })());
  ok('ncPacking reports the rules', (() => { const p = ncPacking(ncVar(ty, 'pk')); return p.scale === 0.5 && p.offset === 10 && p.fill === -1 && p.vmin === 0 && p.vmax === 100 && p.validPacked; })());
  const t = ncRead(woa, 't_an', { time: 0, depth: 0, lat: 2, lon: 4 }).data[0];
  const Texp = 2 + (28 - 0.006 * 400 + 0.5 * Math.sin(Math.PI / 2) - 2) * 1;
  ok('packed short temperature unpacks to the generating value (0.001 resolution)', near(t, Texp, 6e-4), `${t} vs ${Texp}`);
  const land = ncRead(woa, 't_an', { time: 0, lat: 3, lon: 6 }).data, sal = ncRead(woa, 's_an', { time: 0, lat: 3, lon: 6 }).data;
  ok('land column: short _FillValue and float _FillValue 9.969e36 both NaN', land.every(Number.isNaN) && sal.every(Number.isNaN));
}

// ---------- hyperslabs ----------
{
  const full = ncRead(woa, 't_an').data, [NT, NZ, NY, NX] = ncVar(woa, 't_an').shape;
  const at = (a, k, i, j) => full[((a * NZ + k) * NY + i) * NX + j];
  const cases = [{ start: [1, 2, 1, 3], count: [1, 4, 3, 5], stride: [1, 2, 2, 2] }, { start: [0, 0, 0, 15], count: [2, 9, 7, 1], stride: [1, 1, 1, 1] }, { start: [0, 8, 6, 0], count: [1, 1, 1, 16], stride: [1, 1, 1, 1] }, { start: [0, 0, 0, 0], count: [2, 3, 4, 4], stride: [1, 4, 2, 5] }];
  let good = true;
  for (const s of cases) {
    const r = ncRead(woa, 't_an', s).data; let o = 0;
    for (let a = 0; a < s.count[0]; a++) for (let k = 0; k < s.count[1]; k++) for (let i = 0; i < s.count[2]; i++) for (let j = 0; j < s.count[3]; j++) {
      const e = at(s.start[0] + a * s.stride[0], s.start[1] + k * s.stride[1], s.start[2] + i * s.stride[2], s.start[3] + j * s.stride[3]), g = r[o++];
      if (!(Object.is(e, g) || e === g)) good = false;
    }
    if (o !== r.length) good = false;
  }
  ok('hyperslab (start/count/stride, 4 cases) equals the slice of a full read', good);
  const byName = ncRead(woa, 't_an', { time: 1, depth: [1, 3, 2], lat: 4 }).data;
  ok('selection by dimension name equals the start/count/stride form', byName.length === 3 * 16 && Array.from(byName).every((v, n) => Object.is(v, at(1, 1 + 2 * Math.floor(n / 16), 4, n % 16))));
  ok('bad selections throw BAD_SELECTION', throwsCode(() => ncRead(woa, 't_an', { lat: 7 }), 'BAD_SELECTION') && throwsCode(() => ncRead(woa, 't_an', { start: [0, 0, 0, 0], count: [1, 1, 1, 9], stride: [1, 1, 1, 2] }), 'BAD_SELECTION') && throwsCode(() => ncRead(woa, 't_an', { nope: 1 }), 'BAD_SELECTION'));
  ok('unknown variable throws NO_VARIABLE (lists the variables)', (() => { try { ncRead(woa, 'zz'); return false; } catch (e) { return e.code === 'NO_VARIABLE' && /t_an/.test(e.message); } })());
  const sel = ncSelection(ncVar(woa, 't_an'), { depth: [2, -1, 3] });
  ok('count -1 means to the end of the dimension', sel.count.join() === '2,3,7,16' && sel.stride[1] === 3);
}

// ---------- record (unlimited) dimension: interleaving ----------
{
  const ar = ncOpen(load('argo_like_records.nc'));
  ok('record dim: numrecs 3, recsize = sum of 4-byte padded slabs (184)', ar.recordDim.name === 'N_PROF' && ar.numrecs === 3 && ar.recsize === 184 && ncVar(ar, 'TEMP').isRecord && !ncVar(ar, 'DATA_TYPE').isRecord);
  ok('record vars of mixed types decode: int, short (padded slab), double', ncReadRaw(ar, 'CYCLE_NUMBER').data.join() === '1,2,3' && ncReadRaw(ar, 'NB_SAMPLE').data.join() === '11,8,11' && Array.from(ncRead(ar, 'LATITUDE').data).join() === '35,36,-10');
  ok('char record variable (strings per record) and fixed char variable', JSON.stringify(ncReadText(ar, 'PLATFORM_NUMBER')) === '["9900001","9900002","9900003"]' && ncReadText(ar, 'DATA_TYPE') === 'Argo profile');
  const T = ncRead(ar, 'TEMP').data, row1 = ncRead(ar, 'TEMP', { N_PROF: 1 }).data, col = ncRead(ar, 'TEMP', { N_LEVELS: 3 }).data;
  ok('record hyperslab: one record and one level across records match the full read', Array.from(row1).every((v, k) => Object.is(v, T[11 + k])) && Array.from(col).every((v, p) => Object.is(v, T[p * 11 + 3])));
  ok('record values: fill (99999) beyond the last level is NaN', Number.isNaN(row1[8]) && near(row1[0], 4 + 17 * Math.exp(-5 / 200), 1e-5));
  const strided = ncRead(ar, 'PSAL', { N_PROF: [0, 2, 2], N_LEVELS: [1, 3, 4] }).data, P = ncRead(ar, 'PSAL').data;
  ok('strided record hyperslab (records 0 and 2, levels 1,5,9)', strided.length === 6 && [0, 2].every((p, a) => [1, 5, 9].every((k, b) => Object.is(strided[a * 3 + b], P[p * 11 + k]))));
}

// ---------- CDF-2 (64-bit offsets) ----------
{
  const cm = ncOpen(load('cmems_like_cdf2.nc'));
  const th = ncRead(cm, 'thetao', { time: 0, depth: 0, latitude: 2, longitude: 2 }).data[0];
  ok('CDF-2: 8-byte offsets parsed; float value correct', cm.format === 'cdf2' && near(th, 3 + 15 * Math.exp(-0.5 / 250), 1e-5));
  ok('CDF-2: missing_value 1e20 masked', Number.isNaN(ncRead(cm, 'thetao', { time: 0, depth: 5, latitude: 0, longitude: 0 }).data[0]));
}

// ---------- CDF-5 ----------
{
  // Literal byte listing (independent of the test writer): one ushort variable v(x=3) = [0x0102, 65535, 7].
  const b = [67, 68, 70, 5, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 11, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 118, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 128,
    1, 2, 255, 255, 0, 7, 0, 0];
  const f = ncOpen(new Uint8Array(b));
  ok('CDF-5 hand-written bytes: 8-byte counts, ushort data', b.length === 136 && f.format === 'cdf5' && ncVar(f, 'v').typeName === 'ushort' && ncReadRaw(f, 'v').data.join() === '258,65535,7' && Array.from(ncRead(f, 'v').data).join() === '258,NaN,7');
  // All eleven types, a record dimension and CDF-5 attributes through the test writer.
  const big = 2n ** 53n + 1n;
  const spec = { version: 5, dims: [{ name: 'rec', len: 0 }, { name: 'n', len: 3 }],
    attrs: [{ name: 'i64att', type: 10, value: [-5] }, { name: 'u16att', type: 8, value: [1, 65535] }, { name: 'title', type: 2, value: 'cdf5 test' }],
    vars: [
      { name: 'b', dims: ['n'], type: 1, data: [-128, 0, 127] }, { name: 'c', dims: ['n'], type: 2, data: 'xyz' }, { name: 's', dims: ['n'], type: 3, data: [-2, 0, 2] },
      { name: 'i', dims: ['n'], type: 4, data: [-3, 0, 3] }, { name: 'f', dims: ['n'], type: 5, data: [0.5, -0.25, 8] }, { name: 'd', dims: ['n'], type: 6, data: [0.1, -1e200, 3] },
      { name: 'ub', dims: ['n'], type: 7, data: [0, 200, 255] }, { name: 'us', dims: ['n'], type: 8, data: [0, 40000, 65534] }, { name: 'ui', dims: ['n'], type: 9, data: [0, 3000000000, 4294967294] },
      { name: 'i64', dims: ['n'], type: 10, data: [-(2n ** 62n), big, -9223372036854775806n] }, { name: 'u64', dims: ['n'], type: 11, data: [0n, big, 2n ** 64n - 1n] },
      { name: 'rb', dims: ['rec', 'n'], type: 7, data: [1, 2, 3, 4, 5, 6], attrs: [{ name: 'scale_factor', type: 6, value: [0.5] }] },
      { name: 'ri', dims: ['rec'], type: 10, data: [10n, -20n] },
    ] };
  const g = ncOpen(writeNc(spec));
  const raw = n => ncReadRaw(g, n).data;
  ok('CDF-5: byte, short, int, float, double', raw('b').join() === '-128,0,127' && raw('s').join() === '-2,0,2' && raw('i').join() === '-3,0,3' && raw('f').join() === '0.5,-0.25,8' && raw('d').join() === '0.1,-1e+200,3');
  ok('CDF-5: char', ncReadText(g, 'c') === 'xyz');
  ok('CDF-5: ubyte, ushort, uint', raw('ub').join() === '0,200,255' && raw('us').join() === '0,40000,65534' && raw('ui').join() === '0,3000000000,4294967294');
  ok('CDF-5: int64 / uint64 exact as BigInt (2^53 + 1 kept)', raw('i64') instanceof BigInt64Array && raw('i64')[1] === big && raw('u64')[1] === big && raw('u64')[2] === 2n ** 64n - 1n);
  ok('CDF-5: default fills of the new types are missing (ubyte 255, ushort 65535 absent, int64 -9223372036854775806)', Number.isNaN(ncRead(g, 'ub').data[2]) && Number.isNaN(ncRead(g, 'i64').data[2]) && ncRead(g, 'us').data[2] === 65534);
  ok('CDF-5: attributes (int64, ushort array, text)', ncAttr(g, null, 'i64att') === -5 && JSON.stringify(ncAttr(g, null, 'u16att')) === '[1,65535]' && ncAttr(g, null, 'title') === 'cdf5 test');
  ok('CDF-5: record variables interleaved (ubyte slab 3 bytes padded to 4, int64), scale applied', g.numrecs === 2 && g.recsize === 12 && Array.from(ncRead(g, 'rb').data).join() === '0.5,1,1.5,2,2.5,3' && raw('ri').join() === '10,-20');
  ok('CDF-1 cannot hold CDF-5 types: type code 7 in a CDF-1 header is BAD_HEADER', (() => { const u = writeNc({ ...spec, version: 1, vars: [spec.vars[6]] }); return throwsCode(() => ncOpen(u), 'BAD_HEADER'); })());
  ok('NC_TYPES and default fills cover all 11 types', NC_TYPES.length === 12 && NC_DEFAULT_FILL.length === 12 && NC_TYPES[11].name === 'uint64');
}

// ---------- single record variable (no padding), streaming numrecs ----------
{
  const one = writeNc({ version: 1, dims: [{ name: 't', len: 0 }, { name: 'k', len: 3 }], vars: [{ name: 'q', dims: ['t', 'k'], type: 1, data: [1, 2, 3, 4, 5, 6, 7, 8, 9] }] });
  const f = ncOpen(one);
  ok('one record variable of bytes: records packed without padding (recsize 3)', f.recsize === 3 && one.length === ncVar(f, 'q').begin + 9 && Array.from(ncRead(f, 'q').data).join() === '1,2,3,4,5,6,7,8,9');
  const st = writeNc({ version: 2, streaming: true, numrecs: 4, dims: [{ name: 't', len: 0 }], vars: [{ name: 'a', dims: ['t'], type: 4, data: [1, 2, 3, 4] }, { name: 'b', dims: ['t'], type: 3, data: [5, 6, 7, 8] }] });
  const g = ncOpen(st);
  ok('streaming numrecs (all bits set) inferred from the file size, with a warning', g.numrecs === 4 && g.warnings.some(w => /streaming/.test(w)) && ncReadRaw(g, 'b').data.join() === '5,6,7,8');
}

// ---------- truncated / corrupt files ----------
{
  const u = load('woa_like.nc');
  ok('truncated inside the header -> TRUNCATED with a plain message', (() => { try { ncOpen(u.subarray(0, 100)); return false; } catch (e) { return e.code === 'TRUNCATED' && /truncated inside its header/.test(e.message); } })());
  const cut = ncOpen(u.subarray(0, u.length - 100));
  ok('truncated data: opens with a warning naming the variable', cut.warnings.some(w => /s_an.*truncated/.test(w)));
  ok('truncated data: reading the cut variable throws TRUNCATED, earlier variables still read', throwsCode(() => ncRead(cut, 's_an'), 'TRUNCATED') && ncRead(cut, 'lat').data.length === 7 && ncRead(cut, 's_an', { time: 0 }).data.length === 9 * 7 * 16);
  const bad = u.slice(0, 400); bad[11] = 99;
  ok('corrupt dimension tag -> BAD_HEADER', throwsCode(() => ncOpen(bad), 'BAD_HEADER'));
  ok('magic only, nothing else -> TRUNCATED', throwsCode(() => ncOpen(new Uint8Array([67, 68, 70, 1])), 'TRUNCATED'));
  const t2 = ncTryOpen(new Uint8Array([1, 2, 3, 4, 5]));
  ok('random bytes -> NOT_NETCDF error object', !t2.ok && t2.error.code === 'NOT_NETCDF');
}

// ---------- Blob: lazy header growth and ranged reads ----------
{
  const nZ = 10, nLat = 200, nLon = 300, data = new Array(nZ * nLat * nLon).fill(0).map((_, k) => (k % 977) - 400);
  const longText = 'x'.repeat(150000);
  const bytes = writeNc({ version: 2, dims: [{ name: 'depth', len: nZ }, { name: 'lat', len: nLat }, { name: 'lon', len: nLon }], attrs: [{ name: 'history', type: 2, value: longText }],
    vars: [{ name: 'z', dims: ['depth', 'lat', 'lon'], type: 5, data }] });
  let fetched = 0;
  const blob = new Blob([bytes]), slice0 = blob.slice.bind(blob);
  blob.slice = (a, b) => { fetched += Math.min(b, bytes.length) - a; return slice0(a, b); };
  const f = await ncOpenBlob(blob, { name: 'big.nc' });
  ok('ncOpenBlob: header longer than the first 64 KiB read by growing the prefix', f.headerBytes > 150000 && ncAttr(f, null, 'history').length === 150000);
  fetched = 0;
  const colA = await ncReadAsync(f, 'z', { lat: 50, lon: 123 }), colM = ncRead(ncOpen(bytes), 'z', { lat: 50, lon: 123 });
  ok('ncReadAsync (one depth column of a 10 x 200 x 300 grid) equals the in-memory read', Array.from(colA.data).every((v, k) => v === colM.data[k]) && colA.data.length === nZ);
  ok('ncReadAsync fetched only the 10 values (40 bytes) of a 2.4 MB file', fetched === nZ * 4, `${fetched} of ${bytes.length}`);
  const rows = await ncReadAsync(f, 'z', { depth: 3, lat: [20, 2] });
  ok('ncReadAsync of two adjacent rows equals the in-memory read', rows.data.length === 2 * nLon && Array.from(rows.data).every((v, k) => v === ncRead(ncOpen(bytes), 'z', { depth: 3, lat: [20, 2] }).data[k]));
  const rr = ncByteRanges(f, 'z', { depth: 0, lat: [10, 2], lon: [0, 300] });
  ok('ncByteRanges merges contiguous rows into one range', rr.length === 1 && rr[0].len === 2 * nLon * 4);
  const blobT = new Blob([load('argo_like_records.nc')]), ft = await ncOpenBlob(blobT, { name: 'a.nc' });
  ok('ncReadAsync text and record variables through a Blob', JSON.stringify(await ncReadAsync(ft, 'PLATFORM_NUMBER', undefined, { text: true })) === '["9900001","9900002","9900003"]');
  const hdfBig = new Uint8Array(200000); hdfBig.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 131072);
  ok('ncOpenBlob finds an HDF5 signature after a 128 KiB user block (then a coded error: no superblock)', await ncOpenBlob(new Blob([hdfBig])).then(() => false, e => e.code === 'H5_SUPERBLOCK' && e.h5code === 'H5-02'));
  ok('ncOpenBlob on a truncated header -> TRUNCATED', await ncOpenBlob(new Blob([bytes.subarray(0, 120000)])).then(() => false, e => e.code === 'TRUNCATED'));
}

// ---- v60: real-product conventions on the new fixtures (packed HYCOM-like shorts with valid_range, sound speed with missing_value/valid_range) ----
{ const h = ncOpen(load('hycom_like.nc')), wt = ncRead(h, 'water_temp', { time: 0, depth: 0, lat: [0, 1, 1], lon: [0, 2, 1] }).data;
  ok('HYCOM-like: CDF-2, int16 unpacked with scale_factor/add_offset, a value outside valid_range masked', h.format === 'cdf2' && Number.isNaN(wt[0]) && Math.abs(wt[1] - (5 + 23 + 0.5 * (177.5 - 180))) < 0.002, Array.from(wt).join(','));
  const fill = ncRead(h, 'water_temp', { time: 0, depth: 4, lat: 8, lon: 12 }).data[0], raw = ncReadRaw(h, 'water_temp', { time: 0, depth: 4, lat: 8, lon: 12 }).data[0];
  ok('HYCOM-like: _FillValue -30000 -> NaN (raw value kept by ncReadRaw)', Number.isNaN(fill) && raw === -30000);
  const c = ncOpen(load('soundspeed_like.nc')), cv = ncRead(c, 'sound_speed').data;
  ok('sound-speed file: missing_value and valid_range both masked, other values intact', Number.isNaN(cv[0]) && Number.isNaN(cv[3 * 9 + 8]) && Math.abs(cv[1] - 1540.5) < 1e-3);
  const t = ncTryOpen(Uint8Array.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  ok('the classic-conversion hint is still exported (used when a NetCDF-4 file cannot be read): nccopy and the xarray one-liner', /nccopy -k classic/.test(NC_HDF5_HINT) && /to_netcdf\('out\.nc', format='NETCDF3_64BIT'\)/.test(NC_HDF5_HINT));
}
console.log(`${passes} pass, ${fails} fail`);
if (fails) process.exit(1);
