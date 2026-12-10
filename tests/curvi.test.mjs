// Curvilinear model grids (src/data/curvi.js) through the importer. Fixtures: tests/fixtures/curvi/ from tools/make_curvi_fixture.py (a rotated,
// stretched model grid with a land corner, named like SHOC / eReefs output: zc, botz, temp, salt, sound, u, v, dens ...). Oracle: a brute-force
// nearest model cell for every checked position, and the model's own column there.
import { readFileSync } from 'node:fs';
import { ncOpen, ncRead, ncReadRaw } from '../src/data/netcdf.js';
import { nciIdentify, nciSummary, nciProfileAt } from '../src/data/oceanimport.js';
import { cvgBuild, cvgFind } from '../src/data/curvi.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { nciOpenFile, nciPrefetchProfile, nciPrefetchBox, nciImportProfile, nciImportSeabed, nciImportOceanGrid } from '../src/ui/ncimport.js';
let fails = 0, passes = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (c) passes++; else fails++; };
const B = n => new Uint8Array(readFileSync(new URL('./fixtures/curvi/' + n, import.meta.url)));
const J = o => JSON.stringify(o);
let seed = 82; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

const src = ncOpen(B('shoc_like_cdf2.nc'), { name: 'shoc_like_cdf2.nc' });
ok('source: curvilinear layout found (2-D latitude/longitude)', nciIdentify(src).layout === 'curvilinear' && J(cvgFind(src)) === J({ lat: 'latitude', lon: 'longitude', jDim: 'j', iDim: 'i' }));
const V = cvgBuild(src), c = V.curvilinear;
ok('regular view: about the model spacing, 1-D latitude/longitude, every (j, i) variable on (lat, lon)', c.ni === 28 && c.nj === 36 && Math.abs(c.cellM / 1852 - 1.55) < 0.1 && V.vars.find(v => v.name === 'temp').dims.join() === 'time,k,lat,lon' && V.vars.find(v => v.name === 'latitude').dims.join() === 'lat', J(c));
const S = nciSummary(V), id = S.roles;
ok('importer roles: temp, salt, sound, zc, botz, time', id.layout === 'grid' && id.T[0].name === 'temp' && id.S[0].name === 'salt' && id.c[0].name === 'sound' && id.z === 'zc' && id.bathy && id.bathy.name === 'botz' && id.time === 'time', J({ T: id.T, S: id.S, c: id.c, z: id.z, b: id.bathy }));
ok('depth levels from negative zc (positive up) read as metres down', J(S.depthLevels) === J([800, 500, 300, 200, 120, 75, 40, 20, 8, 1.5]), J(S.depthLevels));
ok('3 time steps decoded', S.times.length === 3 && /2026-12-08/.test(S.times[1].iso));
// nearest-cell oracle
const LA = ncRead(src, 'latitude').data, LO = ncRead(src, 'longitude').data, lats = ncRead(V, 'latitude').data, lons = ncRead(V, 'longitude').data;
const near = (y, x) => { let best = -1, bd = Infinity; for (let m = 0; m < LA.length; m++) { const d = Math.hypot(LA[m] - y, (LO[m] - x) * Math.cos(y * Math.PI / 180)); if (d < bd) { bd = d; best = m; } } return { m: best, d: bd }; };
let bad = [], inside = 0, outside = 0;
const T4 = ncRead(V, 'temp', { time: 2, k: 6 }).data, Ts = ncRead(src, 'temp', { time: 2, k: 6 }).data;
for (let t = 0; t < 400; t++) {
  const a = Math.floor(rnd() * lats.length), b = Math.floor(rnd() * lons.length), cell = V.virtual.cellOf(a, b), n = near(lats[a], lons[b]);
  const vv = T4[a * lons.length + b];
  if (!cell) { outside++; if (Number.isFinite(vv)) bad.push(`outside ${a},${b} has ${vv}`); continue; }
  inside++;
  if (cell.j * 28 + cell.i !== n.m) bad.push(`cell ${a},${b}: ${cell.j},${cell.i} vs nearest ${Math.floor(n.m / 28)},${n.m % 28}`);
  const w = Ts[cell.j * 28 + cell.i]; if (!(Object.is(vv, w) || (Number.isNaN(vv) && Number.isNaN(w)))) bad.push(`value ${a},${b}: ${vv} vs ${w}`);
}
ok(`400 random regular cells: each takes the brute-force nearest model cell's value; cells outside the domain are empty (${inside} inside, ${outside} outside)`, !bad.length && inside > 100 && outside > 20, bad.slice(0, 3).join('; '));
const sub = ncRead(V, 'temp', { time: 1, k: [1, 4, 2], lat: [5, 20, 2], lon: [3, 13, 3] }).data, full = ncRead(V, 'temp', { time: 1 }).data, nk = 10, nL = lats.length, nO = lons.length;
let same = true; for (let k = 0; k < 4; k++) for (let a = 0; a < 20; a++) for (let b = 0; b < 13; b++) { const x = sub[(k * 20 + a) * 13 + b], y = full[((1 + 2 * k) * nL + 5 + 2 * a) * nO + 3 + 3 * b]; if (!(Object.is(x, y) || (Number.isNaN(x) && Number.isNaN(y)))) same = false; }
ok('strided boxes through the regular view equal the same cells of a whole read', same && nk === 10);
// profile = the model column at the nearest cell
const P = nciProfileAt(V, -34.7, 151.9, 1, { method: 'nearest' }), n0 = near(P.gridLat, P.gridLon), col = [];
for (let k = 0; k < 10; k++) col.push(ncRead(src, 'temp', { time: 1, k, j: Math.floor(n0.m / 28), i: n0.m % 28 }).data[0]);
const colT = col.map((t, k) => ({ z: -[-800, -500, -300, -200, -120, -75, -40, -20, -8, -1.5][k], t })).filter(q => Number.isFinite(q.t)).sort((x, y) => x.z - y.z);
ok('profile (nearest) = the model column at the nearest cell, wet levels only, shallow to deep', J(P.Traw.map(x => +x.toFixed(4))) === J(colT.map(q => +q.t.toFixed(4))) && J(P.z) === J(colT.map(q => q.z)), J([P.Traw, colT]));
const imp = nciImportProfile(V, -34.7, 151.9, 1, { times: S.times });
ok('profile import (bilinear on the regular view) gives a usable ocean with the file sound speed compared', imp.ocean.nodes.length >= 3 && /sound speed/.test(imp.notes.join(' ')), imp.notes.join(' | ').slice(0, 200));
let landErr = null; try { nciImportProfile(V, -33.9, 151.32, 0); } catch (e) { landErr = e; }
ok('a position on land or outside the model is refused with a message', landErr && /outside|land|No valid/i.test(landErr.message), landErr && landErr.message);
// seabed and gridded ocean over an area
const area = { ...JSON.parse(JSON.stringify(DEFAULT_AREA)), lat0: -34.55, lon0: 151.95, sizeM: 40 * 1852 };
const sea = nciImportSeabed(V, area);
ok('seabed from botz (negative heights): positive depths, deeper offshore', sea.grid && sea.stats && sea.stats.max > 500 && sea.stats.min < 200, J(sea.stats));
const og = nciImportOceanGrid(V, area, 1);
ok('gridded ocean over the area from temp/salt on zc levels', og && og.grid && og.grid.nx > 4 && og.stats, J(og && og.stats).slice(0, 200));
// other file shapes give the same answers
for (const f of ['shoc_like_nc4.nc', 'shoc_like_zc3d.nc']) {
  const W = cvgBuild(ncOpen(B(f), { name: f })), Q = nciProfileAt(W, -34.7, 151.9, 1, { method: 'nearest' });
  ok(`${f}: same regular grid and the same profile`, W.curvilinear.nLat === c.nLat && J(Q.Traw) === J(P.Traw) && J(Q.z) === J(P.z), J(Q.z));
}
// large-file path: header first, then only the model cells a read needs
{
  const lz = await nciOpenFile(Object.assign(new Blob([B('shoc_like_cdf2.nc')]), { name: 'shoc_like_cdf2.nc' }), { memLimit: 0 });
  ok('large-file open: a regular view over the lazily read file', !lz.error && lz.lazy && lz.file.format === 'regrid' && lz.file.curvilinear.nLat === c.nLat, lz.error && lz.error.message);
  const f2 = await nciPrefetchProfile(lz.lazy, lz.file, -34.7, 151.9, 1), Q = nciProfileAt(f2, -34.7, 151.9, 1, { method: 'nearest' });
  ok('large-file profile identical to the in-memory one', J(Q.Traw) === J(P.Traw), J(Q.Traw));
  const fetched = lz.lazy.ranges.reduce((s, r) => s + r.u8.length, 0);
  ok('large-file path fetched only part of the file', fetched < B('shoc_like_cdf2.nc').length, `${fetched}`);
  const f3 = await nciPrefetchBox(lz.lazy, f2, area, 1, ['temp', 'salt']), og2 = nciImportOceanGrid(f3, area, 1);
  ok('large-file gridded ocean identical', J(og2.stats) === J(og.stats), J(og2.stats).slice(0, 120));
}
// scale: a 1000 x 800 model grid builds quickly
{
  const nj = 1000, ni = 800, lat = new Float64Array(nj * ni), lon = new Float64Array(nj * ni);
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) { const x = i * 1.5, y = j * 1.5, r = 0.4; lat[j * ni + i] = -40 + (x * Math.sin(r) + y * Math.cos(r)) / 111.2; lon[j * ni + i] = 145 + (x * Math.cos(r) - y * Math.sin(r)) / (111.2 * Math.cos(40 * Math.PI / 180)); }
  const fake = { format: 'cdf2', formatLabel: 'test', name: 'big', size: 0, numrecs: 0, dims: [{ name: 'j', len: nj }, { name: 'i', len: ni }], attrs: {}, attrTypes: {}, warnings: [],
    vars: [{ name: 'latitude', dims: ['j', 'i'], shape: [nj, ni], type: 6, attrs: { units: 'degrees_north' }, attrTypes: {} }, { name: 'longitude', dims: ['j', 'i'], shape: [nj, ni], type: 6, attrs: { units: 'degrees_east' }, attrTypes: {} }] };
  const t0 = Date.now(), Wb = cvgBuild(fake, { lat, lon }), ms = Date.now() - t0;
  ok(`an 800 x 1000 model grid (0.8 million cells) builds its regular view in ${ms} ms`, ms < 8000 && Wb.curvilinear.nLat * Wb.curvilinear.nLon <= 1500000, J(Wb.curvilinear));
}
console.log(`${passes} pass, ${fails} fail`);
if (fails) process.exit(1);
