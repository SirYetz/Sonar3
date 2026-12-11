// v85: the LAYOUT of the user's real model output (two Check a file reports, 2026-12-11: SHOC-style CDF-2, zc(k), latitude/longitude(j, i),
// botz(j, i) with standard_name "depth", 4-D temp/salt/sound/dens/u/v/Kz/sound_channel, wind STRESS) in three variants for how land and cells below
// the seabed are marked (tests/fixtures/userlayout from tools/make_userlayout_fixture.py). Oracle: the analytic fields the generator wrote, cut
// where a level's top is below the seabed.
import { readFileSync } from 'node:fs';
import { ncOpen, ncRead } from '../src/data/netcdf.js';
import { nciIdentify, nciSummary, nciProfileAt, nciBathySign } from '../src/data/oceanimport.js';
import { cvgBuild } from '../src/data/curvi.js';
import { odvLayers } from '../src/data/oceanfield.js';
import { ndgCheck } from '../src/data/ncdiag.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { nciOpenFile, nciPrefetchProfile, nciImportSeabed, nciImportOceanGrid, nciImportProfile } from '../src/ui/ncimport.js';
let fails = 0, passes = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (c) passes++; else fails++; };
const J = o => JSON.stringify(o), B = n => new Uint8Array(readFileSync(new URL('./fixtures/userlayout/' + n, import.meta.url)));

// the sign rule for seabed variables
ok('seabed sign: declared depth with mostly negative values -> heights (SHOC / eReefs botz); declared depth positive kept; elevation kept; unknown from the data',
  nciBathySign(1, -800) === -1 && nciBathySign(1, 800) === 1 && nciBathySign(-1, 300) === -1 && nciBathySign(-1, -300) === -1 && nciBathySign(0, -5) === -1 && nciBathySign(0, 5) === 1 && nciBathySign(1, NaN) === 1);

const NI = 12, results = {}, CF = ncOpen(B('userlayout_cf.nc'), { name: 'cf' });
for (const variant of ['cf', 'nofill', 'zeros']) {
  const name = `userlayout_${variant}.nc`, bytes = B(name), src = ncOpen(bytes, { name });
  ok(`${variant}: the real layout (CDF-2; time unlimited, i, j, k=64; 17 variables in the real order)`, src.version === 2 && J(src.vars.map(v => v.name)) === J(['zc', 'longitude', 'latitude', 'botz', 'time', 'eta', 'salt', 'u', 'v', 'temp', 'wind_u', 'wind_v', 'Kz', 'sound', 'sound_channel', 'sonic_depth', 'dens']) && src.dims.find(d => d.name === 'k').len === 64 && nciIdentify(src).layout === 'curvilinear');
  const V = cvgBuild(src), S = nciSummary(V), id = S.roles;
  ok(`${variant}: every role: temp, salt, sound, zc (64 levels, metres down), botz, time`, id.T[0].name === 'temp' && id.S[0].name === 'salt' && id.c[0].name === 'sound' && id.z === 'zc' && id.bathy.name === 'botz' && id.time === 'time' && S.depthLevels.length === 64 && S.depthLevels.every(z => z > 0), J([S.depthLevels.slice(0, 2), S.depthLevels.slice(-2)]));
  ok(`${variant}: seabed recognised as heights below sea level and used to cut the columns`, V.curvilinear.seabed && V.curvilinear.seabed.var === 'botz' && V.curvilinear.seabed.sign === -1 && V.curvilinear.seabed.levels === 64 && /heights below sea level/.test(V.notes.join(' ')), J(V.curvilinear.seabed));
  const LA = ncRead(src, 'latitude').data, LO = ncRead(src, 'longitude').data, BZ = ncRead(src, 'botz', {}, { mask: false }).data, zc = ncRead(src, 'zc').data;
  const lv = Array.from(zc, z => -z), ord = lv.map((z, k) => k).sort((a, b) => lv[a] - lv[b]), top = [];
  ord.forEach((k, n) => { const up = n ? lv[ord[n - 1]] : 0, th = n + 1 < ord.length ? (lv[ord[n + 1]] - up) / 2 : lv[k] - up; top[k] = lv[k] - th / 2; });
  const prof = {};
  for (const [jj, ii, nm] of [[9, 11, 'offshore'], [9, 4, 'slope'], [3, 3, 'shelf']]) {
    const m = jj * NI + ii, P = nciProfileAt(V, LA[m], LO[m], 1, { method: 'nearest' }), depth = -BZ[m];
    const want = lv.map((z, k) => ({ z, k })).filter(q => top[q.k] < depth).sort((a, b) => a.z - b.z);
    const tsrc = ncRead(CF, 'temp', { time: 1, j: jj, i: ii }).data;
    ok(`${variant}: ${nm} column (${Math.round(depth)} m): exactly the wet levels, the model's values, nothing below the seabed`, J(P.z.map(z => +z.toFixed(3))) === J(want.map(q => +q.z.toFixed(3))) && P.Traw.every((t, n) => Math.abs(t - tsrc[want[n].k]) < 1e-4) && P.Traw.every(t => t > 1 && t < 30), J([P.z.length, want.length, P.Traw.slice(-2)]));
    prof[nm] = P.Traw.map(t => +t.toFixed(4));
  }
  results[variant] = prof;
  const area = { ...JSON.parse(JSON.stringify(DEFAULT_AREA)), lat0: -35.2, lon0: 151.25, sizeM: 30 * 1852 };
  const sea = nciImportSeabed(V, area);
  ok(`${variant}: seabed import: positive depths ${Math.round(sea.stats.min)}..${Math.round(sea.stats.max)} m, land where the model has land`, sea.stats.min > 20 && sea.stats.min < 100 && sea.stats.max > 4000 && sea.stats.land > 5 && sea.stats.land < sea.stats.nodes / 2, J(sea.stats));
  const seaOld = nciImportSeabed(V, area, { outside: 'land' });
  ok(`${variant}: v87 nodes outside the model's own area are not land: ${seaOld.stats.land - sea.stats.land} of them take the built-in seabed (land ${seaOld.stats.land} -> ${sea.stats.land})`, seaOld.stats.land - sea.stats.land > 50 && /outside the file's own area: their depth comes from the built-in seabed/.test(sea.notes.join(' ')), sea.notes.slice(-1)[0]);
  const og = nciImportOceanGrid(V, area, 1);
  ok(`${variant}: gridded ocean: temperatures all real (${og.stats.tMin.toFixed(1)}..${og.stats.tMax.toFixed(1)} °C)`, og.stats.tMin > 1 && og.stats.tMax < 30 && og.stats.levels > 30, J(og.stats));
  const imp = nciImportProfile(V, -34.81, 151.67, 1, { times: S.times });
  ok(`${variant}: profile import compares the file's sound speed`, imp.ocean.nodes.length > 20 && /sound speed/.test(imp.notes.join(' ')), imp.notes.join(' | ').slice(0, 160));
  const L = odvLayers(V), wind = L.layers.find(q => q.key === 'vec:wind_u');
  ok(`${variant}: Ocean data layers: wind_u / wind_v (N m-2) are wind STRESS; sound_channel is a 3-D layer in m; seabed shown positive down`, wind && /Wind stress/.test(wind.label) && L.layers.find(q => q.key === 'var:sound_channel').kind === '3d' && /positive down/.test(L.layers.find(q => q.key === 'var:botz').label), J(L.layers.map(q => q.key + ':' + q.kind)));
  const r = await ndgCheck(Object.assign(new Blob([bytes]), { name }), { app: 'v85' });
  ok(`${variant}: Check a file: ${r.line}`, /^TDA v85 nc cdf2 cv12x18 OK vars 17\/17 \[T S c z lat lon bathy time\]$/.test(r.line), r.line);
}
ok('the three ways of marking land and the seabed give identical columns', J(results.cf) === J(results.nofill) && J(results.nofill) === J(results.zeros));
// raw 1e35 without a fill attribute is missing in any float file
{ const src = ncOpen(B('userlayout_nofill.nc'), { name: 'n' }), t = ncRead(src, 'temp', { time: 0, k: 0 }).data, raw = ncRead(src, 'temp', { time: 0, k: 0 }, { mask: false }).data;
  ok('1e35 written without a _FillValue reads as missing (and is still there unmasked)', Array.from(raw).some(x => x > 1e34) && Array.from(t).every(x => Number.isNaN(x) || x < 40)); }
// large-file path: the seabed and the levels are read up front, the cut is the same
{ const lz = await nciOpenFile(Object.assign(new Blob([B('userlayout_zeros.nc')]), { name: 'userlayout_zeros.nc' }), { memLimit: 0 });
  const f2 = await nciPrefetchProfile(lz.lazy, lz.file, -34.81, 151.67, 1), Q = nciProfileAt(f2, -34.81, 151.67, 1, { method: 'nearest' });
  ok('large-file (lazy) path: the seabed is used too, same column as in memory', lz.file.curvilinear.seabed && J(Q.Traw.map(t => +t.toFixed(4))) === J(results.zeros.offshore), J([Q.Traw.length, results.zeros.offshore.length])); }
console.log(`\n${passes} pass, ${fails} fail`); process.exit(fails ? 1 : 0);
