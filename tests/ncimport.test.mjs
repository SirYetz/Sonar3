// NetCDF import pipeline (ui/ncimport.js pure parts) end to end with the synthetic fixtures: profile -> area ocean with provenance and geo anchor,
// bathymetry -> gridded seabed over the area, lazy (Blob, header-only) reads equal the in-memory ones, NetCDF-4 refusal, labels and validation.
import fs from 'node:fs';
import { ncOpen } from '../src/data/netcdf.js';
import { nciSummary } from '../src/data/oceanimport.js';
import { nciOpenFile, nciPrefetchProfile, nciImportProfile, nciApplyOcean, nciImportSeabed, nciApplySeabed, nciFitArea, nciCoverageBox, nciOceanLabel, nciSeabedLabel, nciCleanOceanSource, nciLatLonText, nciTimeLabel, nciNodesSig, nciSetGeo } from '../src/ui/ncimport.js';
import { DEFAULT_AREA, NM_M, terrainDepth, terrainIsLand } from '../src/sim/area.js';
import { tgStats } from '../src/sim/terraingrid.js';
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { radialBathy } from '../src/sim/radial.js';
import { computeFieldJob } from '../src/physics/job.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), F = n => fs.readFileSync('tests/fixtures/netcdf/' + n);
const freshState = () => ({ area: clone(DEFAULT_AREA), ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer' }, platforms: [{ id: 'own', x: 100000, y: -90000, waypoints: [{ x: 120000, y: 0 }] }] });

// ---- labels and validation ----
ok('lat/lon text', nciLatLonText({ lat: 35, lon: -40 }) === '35.000° N, 40.000° W' && nciLatLonText({ lat: -12.5, lon: 190 }, 1) === '12.5° S, 170.0° W');
ok('time labels: month and year for climatologies, date and time otherwise', nciTimeLabel('1955-01-16 12:00', true) === 'Jan 1955' && nciTimeLabel('2024-12-13 00:00', false) === '2024-12-13 00:00');
ok('provenance validation: good kept, junk rejected', nciCleanOceanSource({ file: 'a.nc', lat: 1, lon: 2, extra: 5 }).source.file === 'a.nc' && nciCleanOceanSource({ lat: 1 }).source === null && nciCleanOceanSource('x').source === null);

// ---- ocean profile ----
const woa = ncOpen(F('woa_like.nc'), { name: 'woa_like.nc' }), sumW = nciSummary(woa);
{ const S = freshState(), imp = nciImportProfile(woa, 35, -20, 1, { area: S.area, fileName: 'woa_like.nc', times: sumW.times });
  ok('profile import: points-mode ocean, provenance with file, variables, position and month', imp.ocean.mode === 'points' && imp.ocean.nodes.length >= 3 && imp.source.file === 'woa_like.nc' && /T=t_an/.test(imp.source.vars) && imp.source.lat === 35 && imp.source.timeLabel === 'Aug 1955', JSON.stringify(imp.source).slice(0, 160));
  nciApplyOcean(S, imp);
  ok('apply: state.ocean replaced, preset cleared, geo anchor set from the profile position (area had none)', S.ocean.mode === 'points' && S.ocean.preset === '' && S.area.geo.lat === 35 && S.area.geo.lon === -20 && S.area.lat0 === 35 && S.area.lon0 === -20);
  ok('label: "Ocean: imported from woa_like.nc at 35.0 N 20.0 W, Aug 1955"', nciOceanLabel(S) === 'Ocean: imported from woa_like.nc at 35.0 N 20.0 W, Aug 1955', nciOceanLabel(S));
  const env = buildEnvironment({ ocean: S.ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 3000 }, rmax: 1000 }); let worst = 0;
  imp.profile.z.forEach((z, i) => { if (z <= 2900) worst = Math.max(worst, Math.abs(env.profile.c[Math.round(z)] - imp.profile.c[i])); });
  ok('the engine reproduces the file sound speed at every level (within 0.2 m/s)', worst < 0.2, worst.toFixed(3) + ' m/s');
  S.ocean.nodes[1].T += 1; ok('label notes later edits of the points', /edited since/.test(nciOceanLabel(S)));
  S.ocean.mode = 'parametric'; ok('no ocean label once back to sliders', nciOceanLabel(S) === '');
  const S2 = freshState(); nciSetGeo(S2, 10, 30); nciApplyOcean(S2, imp); ok('an existing geo anchor is kept', S2.area.geo.lat === 10 && S2.area.geo.lon === 30);
  let threw = ''; try { nciImportProfile(woa, 80, 0, 0, {}); } catch (e) { threw = e.message; } ok('position outside the file: readable error', threw.length > 10, threw.slice(0, 90)); }
{ const cm = ncOpen(F('cmems_like_cdf2.nc'), { name: 'cmems_like_cdf2.nc' }), imp = nciImportProfile(cm, 35, -40, 0, { times: nciSummary(cm).times });
  ok('potential-temperature file (CDF-2) imports with a conversion note', imp.ocean.nodes.length >= 3 && imp.notes.some(n => /potential/i.test(n))); }

// ---- seabed ----
const geb = ncOpen(F('gebco_like.nc'), { name: 'gebco_like.nc' }), sumG = nciSummary(geb), cb = nciCoverageBox(sumG.coverage);
ok('coverage box of the seabed file: centre 35 N 40 W, about 98 x 120 nm', near(cb.lat, 35, 1e-9) && near(cb.lon, -40, 1e-9) && near(cb.ewNm, 98.3, 0.5) && near(cb.nsNm, 120, 1e-6), JSON.stringify(cb));
function near(a, b, t) { return Math.abs(a - b) <= t; }
{ const S = freshState(), r = nciImportSeabed(geb, { lat0: 35, lon0: -40, sizeM: 120 * NM_M }, { fileName: 'gebco_like.nc' });
  nciApplySeabed(S, r.grid); const st = tgStats(r.grid);
  ok('seabed import: grid covering the area, <= 256 nodes a side, land and water present', r.grid.nx >= 33 && r.grid.nx <= 256 && near(r.grid.dx * (r.grid.nx - 1), 120 * NM_M, 1) && st.land > 0 && st.max > 2900 && S.area.terrain.type === 'grid', `${r.grid.nx} nodes, ${JSON.stringify(st)}`);
  ok('geo anchor set from the grid when absent; seabed label', S.area.geo && S.area.geo.lat === 35 && /gridded from gebco_like.nc/.test(nciSeabedLabel(S)), nciSeabedLabel(S));
  // the fixture's seamount (shallowest near the centre) and land (NW corner) appear where expected on the map plane
  ok('seamount at the centre is shallower than the surroundings; NW corner is land', terrainDepth(S.area, 0, 0) < 1000 && terrainDepth(S.area, 30000, -30000) > 2900 && terrainIsLand(S.area, -55 * NM_M, 55 * NM_M), `${terrainDepth(S.area, 0, 0).toFixed(0)} m at the centre`);
  // the gridded seabed reaches the Section view's engine through radialBathy
  const b = radialBathy(S.area, DEFAULT_BATHY, -30000, 0, 90, 40000), f = computeFieldJob({ ocean: DEFAULT_OCEAN, bathy: b, rmax: 40000, fHz: 1000, windMS: 5, zs: 50, q: { nRays: 300, nr: 100, nz: 60 }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: null }).field;
  ok('a section across the imported seamount samples it (minimum depth along the radial < 1000 m) and computes', Math.min(...b.profile) < 1000 && f.TL.some(Number.isFinite)); }
{ const S = freshState(); nciFitArea(S, cb.lat, cb.lon, Math.min(cb.ewNm, cb.nsNm));
  ok('fit the area to the file: 98 nm square at the file centre, units and waypoints clamped inside', S.area.sizeM === 98 * NM_M && S.area.geo.lat === 35 && Math.abs(S.platforms[0].x) <= S.area.sizeM / 2 && Math.abs(S.platforms[0].y) <= S.area.sizeM / 2 && S.platforms[0].waypoints[0].x === S.area.sizeM / 2); }
{ let e = ''; try { nciImportSeabed(woa, { lat0: 35, lon0: -40, sizeM: 50 * NM_M }); } catch (x) { e = x.message; } ok('seabed from a file without bathymetry: readable error', /No bathymetry/.test(e)); }

// ---- lazy (large-file) path: header only, then the byte ranges a read needs ----
{ const blobW = new Blob([F('woa_like.nc')]); blobW.name = 'woa_like.nc';
  const lz = await nciOpenFile(Object.assign(blobW, {}), { memLimit: 0, name: 'woa_like.nc' });
  ok('lazy open: header plus coordinate variables only', lz.lazy && !lz.error && lz.lazy.ranges.reduce((s, r) => s + r.u8.length, 0) < F('woa_like.nc').length, lz.error ? lz.error.message : `${lz.lazy.ranges.length} ranges`);
  const sumL = nciSummary(lz.file); ok('lazy summary equals the in-memory one', sumL.text === sumW.text.replace(/^[^:]*:/, sumL.text.split(':')[0] + ':'));
  const fl = await nciPrefetchProfile(lz.lazy, lz.file, 35, -20, 1), a = nciImportProfile(fl, 35, -20, 1, { times: sumL.times }), b = nciImportProfile(woa, 35, -20, 1, { times: sumW.times });
  ok('lazy profile equals the in-memory profile', JSON.stringify(a.ocean.nodes) === JSON.stringify(b.ocean.nodes) && nciNodesSig(a.ocean.nodes) === nciNodesSig(b.ocean.nodes)); }
{ const mem = await nciOpenFile(new Blob([F('gebco_like.nc')]), { name: 'g.nc' }); ok('small files are read whole', mem.lazy === false && mem.file && !mem.error); }
// ---- refusals ----
{ const h = new Uint8Array(2048); h.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]); const r = await nciOpenFile(new Blob([h]), { name: 'x4.nc' });
  ok('broken NetCDF-4/HDF5 file: a coded error (H5-02) with an explanation', r.error && r.error.code === 'H5_SUPERBLOCK' && /H5-02/.test(r.error.message) && r.error.hint.length > 20, r.error && r.error.message);
  // v81: real NetCDF-4 files import exactly like their classic originals, in memory and through the large-file path
  const H = n => new Uint8Array(fs.readFileSync(new URL('./fixtures/hdf5/' + n, import.meta.url)));
  for (const fl of ['nc4', 'nc4b']) {
    const m4 = await nciOpenFile(new Blob([H('woa_like_' + fl + '.nc')]), { name: 'woa_like_' + fl + '.nc' });
    const s4 = nciSummary(m4.file), sC = nciSummary(woa);
    ok(`NetCDF-4 (${fl}) summary lists the same roles, levels and coverage as the classic file`, !m4.error && s4.layout === sC.layout && JSON.stringify(s4.depthLevels) === JSON.stringify(sC.depthLevels) && JSON.stringify(s4.coverage) === JSON.stringify(sC.coverage), m4.error ? m4.error.message : s4.text.slice(0, 300));
    const p4 = nciImportProfile(m4.file, 35, -20, 1, { times: s4.times }), pC = nciImportProfile(woa, 35, -20, 1, { times: sC.times });
    ok(`NetCDF-4 (${fl}) profile identical to the classic import`, JSON.stringify(p4.ocean.nodes) === JSON.stringify(pC.ocean.nodes));
    const lz4 = await nciOpenFile(new Blob([H('woa_like_' + fl + '.nc')]), { memLimit: 0, name: 'woa_like_' + fl + '.nc' });
    const f4 = await nciPrefetchProfile(lz4.lazy, lz4.file, 35, -20, 1), q4 = nciImportProfile(f4, 35, -20, 1, { times: s4.times });
    ok(`NetCDF-4 (${fl}) large-file path: profile identical`, lz4.lazy && !lz4.error && JSON.stringify(q4.ocean.nodes) === JSON.stringify(pC.ocean.nodes), lz4.error ? lz4.error.message : '');
  }
  const t = await nciOpenFile(new Blob(['<html>not data</html>']), { name: 'page.nc' }); ok('an HTML error page is refused with a message', t.error && t.error.message.length > 5, t.error && t.error.message); }
// ---- v60: box, preview slice, statistics and size plans (pure parts of the preview before import) ----
{ const N2 = await import('../src/ui/ncimport.js'), { nciIdentify } = await import('../src/data/oceanimport.js');
  const L = n => ncOpen(new Uint8Array(fs.readFileSync(new URL('./fixtures/netcdf/' + n, import.meta.url))), { name: n });
  const b = N2.nciBoxBounds({ lat: 0, lon: 180, sizeNm: 120 });
  ok('box across the dateline: west > east, crosses flagged, 1 degree half-width at the equator', b.crosses && b.W > 0 && b.E < 0 && Math.abs(b.N - 1) < 0.01 && Math.abs(b.W - 179) < 0.01);
  const bb = N2.nciBoxFromBounds(-1, 1, 179, -179);
  ok('typed bounds across 180 give the covering square box', Math.abs(bb.lat) < 1e-9 && Math.abs(Math.abs(bb.lon) - 180) < 1e-9 && bb.sizeNm === 120, JSON.stringify(bb));
  const fr = L('cmems_front.nc'), id = nciIdentify(fr), sum = nciSummary(fr);
  const db = N2.nciDefaultBox(sum, { ...DEFAULT_AREA, geo: null }), db2 = N2.nciDefaultBox(sum, { ...DEFAULT_AREA, geo: { lat: 34, lon: -41 }, sizeM: 50 * NM_M }), db3 = N2.nciDefaultBox(sum, { ...DEFAULT_AREA, geo: { lat: 10, lon: 10 } });
  ok('default box: the file (centre, smaller extent) without a position; the area when its centre is inside the file; the file otherwise', db.lat === 34.5 && db.lon === -40 && db.sizeNm === 180 && db2.sizeNm === 50 && db2.lat === 34 && db3.lat === 34.5, JSON.stringify([db, db2, db3]));
  const sl = N2.nciSlice(fr, id, { name: 'thetao', level: 0 });
  ok('preview slice: descending latitude delivered north row first, west to east, island as NaN in the SW corner', sl.lats[0] === 36 && sl.lats[sl.ny - 1] === 33 && sl.lons[0] === -42 && Number.isNaN(sl.v[(sl.ny - 1) * sl.nx]) && sl.v[sl.nx - 1] > sl.v[0] + 5 && sl.depth === 0.5);
  const st = N2.nciBoxStats(sum, { lat: 33.1, lon: -41.6, sizeNm: 30 }, sl, null, N2.nciCellM(fr, id, 33.1).min);
  ok('box statistics: land share counts the island cells inside the box; outside share and the coarse-file warning', st.landShare > 0.2 && st.outside > 0.2 && st.warnings.some(w => /outside the file/.test(w)) && st.warnings.some(w => /cells are about/.test(w)), JSON.stringify({ l: st.landShare, o: st.outside, w: st.warnings }));
  const plan = N2.nciOceanGridPlan(fr, id, 600 * NM_M, 6000, 34.5), plan2 = N2.nciOceanGridPlan(fr, id, 120 * NM_M, 500, 34.5);
  ok('gridded-ocean size plan: at most 64 nodes and within the value cap; levels below the deepest water dropped', plan.n <= 64 && plan.values <= 131072 && plan.L === 8 && plan2.L === 7 && plan2.notes.some(n => /left out/.test(n)) && plan.kb > 0, JSON.stringify([plan.n, plan.L, plan2.L]));
  const gm = L('gmt_like.nc'), gs = N2.nciSlice(gm, nciIdentify(gm), { name: 'z' });
  ok('preview of a bathymetry variable: water depth positive down (sign guessed from the data)', gs.kind === 'bathy' && gs.lo >= 19 && gs.hi <= 121 && !gs.v.some(Number.isNaN), `${gs.lo}..${gs.hi}`);
  ok('seabed size plan: 33..256 nodes per side', N2.nciSeabedPlan(460, 600 * NM_M).n === 256 && N2.nciSeabedPlan(100000, 20 * NM_M).n === 33);
  const h = L('hycom_like.nc'), hid = nciIdentify(h), area = { ...JSON.parse(JSON.stringify(DEFAULT_AREA)), lat0: 0, lon0: 180, sizeM: 100 * NM_M };
  const r = N2.nciImportOceanGrid(h, area, 1, { fileName: 'hycom_like.nc', times: nciSummary(h).times });
  ok('gridded import across the dateline (0..360 file, packed shorts, time step 2): all 5 levels', r.grid.nx >= 5 && r.grid.z.length === 5, r.notes.join(' '));
  const { ogProfileAt } = await import('../src/sim/oceangrid.js'), w = ogProfileAt(r.grid, -80000, 0), e = ogProfileAt(r.grid, 80000, 0);
  ok('  ... and the east-west gradient (0.5 degC per degree of longitude, 1.44 degrees apart) survives the seam', e.T[0] - w.T[0] > 0.6 && e.T[0] - w.T[0] < 0.85, `${w.T[0]} -> ${e.T[0]}`);
  ok('gridded ocean label carries the time step chosen', /Dec 2024|2024-12-26/.test(r.grid.source.timeLabel), r.grid.source.timeLabel);
  const lz = await N2.nciOpenFile(new Blob([fs.readFileSync(new URL('./fixtures/netcdf/cmems_front.nc', import.meta.url))]), { name: 'cmems_front.nc', memLimit: 1000 });
  const pre = await N2.nciPrefetch(lz.lazy, [{ name: 'thetao', sel: N2.nciSliceSel(lz.file, id, { name: 'thetao', level: 2 }).sel }]), sl2 = N2.nciSlice(pre, id, { name: 'thetao', level: 2 }), sl3 = N2.nciSlice(fr, id, { name: 'thetao', level: 2 });
  ok('large (lazy) file: the prefetched preview slice equals the in-memory one', lz.lazy && sl2.v.every((v, k) => Object.is(v, sl3.v[k])));
  const pb = await N2.nciPrefetchBox(lz.lazy, lz.file, { lat0: 34.5, lon0: -40, sizeM: 60 * NM_M }, 0, ['thetao', 'so']);
  const rl = N2.nciImportOceanGrid(pb, { ...JSON.parse(JSON.stringify(DEFAULT_AREA)), lat0: 34.5, lon0: -40, sizeM: 60 * NM_M }, 0), rm = N2.nciImportOceanGrid(fr, { ...JSON.parse(JSON.stringify(DEFAULT_AREA)), lat0: 34.5, lon0: -40, sizeM: 60 * NM_M }, 0);
  ok('large (lazy) file: the gridded import from the prefetched box equals the in-memory one', rl.grid.hash === rm.grid.hash);
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
