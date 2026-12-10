// Ocean data from NetCDF (src/data/oceanimport.js) on the synthetic fixtures of tools/fixtures/make_nc_fixtures.py (formulas repeated here) and
// small in-test files (tools/fixtures/ncwrite.mjs). No real data.
import { readFileSync } from 'node:fs';
import { ncOpen, ncRead, NcError } from '../src/data/netcdf.js';
import { nciIdentify, nciProfileAt, nciToOcean, nciToOceanReport, nciBathyGrid, nciGridDepthAt, nciGridToPlane, nciSummary, nciLapseRate, nciPotentialTemp, nciInSituFromPotential, nciPressureFromDepth, nciDecodeTime, nciLonInfo, nciLonToGrid, NCI_SA_TO_SP } from '../src/data/oceanimport.js';
import { soundSpeed } from '../src/physics/seawater.js';
import { buildEnvironment, DEFAULT_BATHY, isParametricOcean } from '../src/physics/environment.js';
import { depthFromPressure } from '../src/data/ssp.js';
import { distanceBearing } from '../src/common/geo.js';
import { writeNc } from '../tools/fixtures/ncwrite.mjs';
let fails = 0, passes = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (c) passes++; else fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;
const FX = new URL('./fixtures/netcdf/', import.meta.url);
const open = n => ncOpen(new Uint8Array(readFileSync(new URL(n, FX))), { name: n });
const throwsCode = (fn, code) => { try { fn(); return false; } catch (e) { return e instanceof NcError && e.code === code; } };
// Generating formulas (same as make_nc_fixtures.py).
const DEP = [0, 10, 20, 50, 100, 200, 500, 1000, 2000];
const woaT = (t, z, la, lo) => { const ts = 28 - 0.006 * la * la + 0.5 * Math.sin(lo * Math.PI / 180) + t; return 2 + (ts - 2) * Math.exp(-z / 300); };
const woaS = (t, z, la, lo) => 35 - 0.3 * Math.exp(-z / 500) + 0.005 * la + 0.02 * t;
const woa = open('woa_like.nc'), cm = open('cmems_like_cdf2.nc'), ar = open('argo_like_records.nc'), ge = open('gebco_like.nc');

// ---------- seawater conversions (UNESCO 44 check values) ----------
ok('lapse rate check value (Fofonoff & Millard 1983): 3.255976e-4 degC/dbar at S40 T40 p10000', near(nciLapseRate(40, 40, 10000), 3.255976e-4, 2e-10), nciLapseRate(40, 40, 10000));
ok('potential temperature check value: 36.89073 degC (S40, T40, 10000 dbar to 0)', near(nciPotentialTemp(40, 40, 10000, 0), 36.89073, 2e-5), nciPotentialTemp(40, 40, 10000, 0));
{
  const T = nciInSituFromPotential(2.0, 34.7, 4000);
  ok('in-situ from potential: theta 2.0 C, S 34.7, 4000 dbar -> 2.343 C; round trip exact', near(T, 2.343, 1e-3) && near(nciPotentialTemp(34.7, T, 4000, 0), 2.0, 1e-9), T);
  ok('sound speed with in-situ vs potential at 4000 dbar differs by about 1.48 m/s (blueprint 17.6)', near(soundSpeed(T, 34.7, depthFromPressure(4000, 30)) - soundSpeed(2.0, 34.7, depthFromPressure(4000, 30)), 1.48, 0.03));
  ok('pressure from depth inverts the Saunders relation (1, 1000, 6000 m at 0/45/80 deg)', [1, 1000, 6000].every(z => [0, 45, 80].every(l => near(depthFromPressure(nciPressureFromDepth(z, l), l), z, 1e-6))) && nciPressureFromDepth(0) === 0);
  ok('absolute -> practical salinity factor 35/35.16504', near(35.16504 * NCI_SA_TO_SP, 35, 1e-12));
}
ok('time decoding: days/hours since, months since (climatology), unknown calendar', nciDecodeTime(1, 'days since 1950-01-01 00:00:00 UTC').iso === '1950-01-02 00:00' && nciDecodeTime(657000, 'hours since 1950-01-01').iso === '2024-12-13 00:00'
  && nciDecodeTime(6.5, 'months since 1955-01-01 00:00:00').iso.startsWith('1955-07-16 12:00') && nciDecodeTime(5, 'days since 2000-01-01', '360_day').iso === '' && /calendar/.test(nciDecodeTime(5, 'days since 2000-01-01', '360_day').note));
{
  const g = nciLonInfo([0, 90, 180, 270]), r = nciLonInfo([-41, -40.5, -40]);
  ok('longitude conventions: 0..360 global vs -180..180 regional; wrap into the grid range', g.periodic && g.convention === '0-360' && !r.periodic && r.convention === '-180-180' && nciLonToGrid(-10, g) === 350 && nciLonToGrid(320, r) === -40);
}

// ---------- identification ----------
{
  const id = nciIdentify(woa);
  ok('WOA-like: grid layout, lat/lon/depth/time found by CF attributes', id.layout === 'grid' && id.lat === 'lat' && id.lon === 'lon' && id.z === 'depth' && id.time === 'time');
  ok('WOA-like: t_an chosen, the standard-deviation field t_sd rejected; s_an salinity', id.T[0].name === 't_an' && !id.T.some(q => q.name === 't_sd') && id.T[0].kind === 'in-situ' && id.S[0].name === 's_an' && id.bathy === null);
  const ic = nciIdentify(cm);
  ok('model-like: thetao identified as POTENTIAL temperature, so as practical salinity', ic.T[0].name === 'thetao' && ic.T[0].kind === 'potential' && ic.S[0].name === 'so' && ic.latDim === 'latitude');
  const ia = nciIdentify(ar);
  ok('Argo-like: profiles layout, PRES as the vertical, TEMP/PSAL', ia.layout === 'profiles' && ia.profDim === 'N_PROF' && ia.z === 'PRES' && ia.T[0].name === 'TEMP' && ia.S[0].name === 'PSAL' && ia.time === 'JULD');
  const ig = nciIdentify(ge);
  ok('GEBCO-like: elevation recognised as bathymetry, positive up', ig.bathy && ig.bathy.name === 'elevation' && ig.bathy.sign === -1 && ig.T.length === 0);
}

// ---------- profiles from a grid ----------
{
  const p = nciProfileAt(woa, -20, 90, 0, { method: 'nearest' });
  ok('nearest at a grid node: 9 levels, T and S equal the generating values (packing 0.001, float32)', p.z.join() === DEP.join() && p.T.every((t, k) => near(t, woaT(0, DEP[k], -20, 90), 6e-4)) && p.S.every((s, k) => near(s, woaS(0, DEP[k], -20, 90), 2e-5)) && p.distanceM < 1);
  ok('profile sound speed is the app\'s own Mackenzie soundSpeed(T, S, z) at every level', p.c.every((c, k) => c === soundSpeed(p.T[k], p.S[k], p.z[k])) && p.points.length === 9 && p.points[3].c === p.c[3]);
  ok('profile reports source, grid point, time and variables', /woa_like\.nc/.test(p.source) && p.gridLat === -20 && p.gridLon === 90 && p.time.startsWith('1955-07-16') && p.vars.T === 't_an' && p.vars.z === 'depth');
  const q = nciProfileAt(woa, -30, 101.25, 1);
  const exp = (k, f) => 0.5 * 0.5 * (f(1, DEP[k], -40, 90) + f(1, DEP[k], -40, 112.5) + f(1, DEP[k], -20, 90) + f(1, DEP[k], -20, 112.5));
  ok('bilinear midway between four grid points (time index 1)', q.method === 'bilinear' && q.z.length === 9 && q.T.every((t, k) => near(t, exp(k, woaT), 6e-4)) && q.S.every((s, k) => near(s, exp(k, woaS), 2e-5)));
  const w1 = nciProfileAt(woa, -40, -10, 0), w2 = nciProfileAt(woa, -40, 350, 0);
  const tt = (350 - 337.5) / 22.5, ew = k => (1 - tt) * woaT(0, DEP[k], -40, 337.5) + tt * woaT(0, DEP[k], -40, 360);
  ok('longitude wrap: -10 and 350 give the same profile, bilinear across the 337.5/0 seam', w1.T.every((t, k) => t === w2.T[k]) && w1.T.every((t, k) => near(t, ew(k), 6e-4)) && w1.gridLon === 0);
  const sh = nciProfileAt(woa, 0, 112.5, 0, { method: 'nearest' });
  ok('fill values below the sea floor: profile ends at the deepest valid level (100 m)', sh.z.join() === '0,10,20,50,100' && sh.maxDepth === 100);
  const gap = nciProfileAt(woa, 20, 45, 0, { method: 'nearest' });
  ok('an isolated missing level is skipped, deeper levels kept, and noted', gap.z.join() === '0,10,50,100,200,500,1000,2000' && gap.notes.some(n => /1 missing level/.test(n)));
  const land = nciProfileAt(woa, 0, 135, 0, { method: 'bilinear' });
  ok('a land column falls back to the nearest wet column, with the distance reported', land.method === 'nearest' && land.distanceM > 2e6 && land.z.length >= 5 && land.notes.some(n => /dry/.test(n)));
  const coast = nciProfileAt(woa, -15, 95, 0);
  ok('bilinear next to a shallow column: deeper levels use the remaining corners (renormalised) and say so', coast.z.length === 9 && coast.notes.some(n => /4 levels .*fewer than four/.test(n)));
  const shallowNear = nciProfileAt(woa, 5, 120, 0);
  ok('bilinear where the NEAREST column is the shallow one: the profile stops at its bottom (100 m)', shallowNear.method === 'bilinear' && shallowNear.maxDepth === 100);
  ok('outside the grid -> OUTSIDE error; bad time index -> BAD_SELECTION', throwsCode(() => nciProfileAt(woa, 85, 10), 'OUTSIDE') && throwsCode(() => nciProfileAt(woa, 0, 10, 2), 'BAD_SELECTION'));
}
// ---------- potential temperature product ----------
{
  const p = nciProfileAt(cm, 35, -40, 0, { method: 'nearest' }), k = p.z.length - 1;
  const th = 3 + 15 * Math.exp(-1500 / 250), S = 34.9 + 0.3 * Math.exp(-1500 / 300), Tin = nciInSituFromPotential(th, S, nciPressureFromDepth(1500, 35));
  ok('potential temperature converted to in-situ before Mackenzie (1500 m: about +0.12 C)', p.z[k] === 1500 && near(p.T[k], Tin, 1e-5) && p.T[k] - th > 0.1 && near(p.Traw[k], th, 1e-5) && p.notes.some(n => /POTENTIAL/.test(n)));
  ok('the conversion can be switched off (convertPotential: false)', near(nciProfileAt(cm, 35, -40, 0, { method: 'nearest', convertPotential: false }).T[k], th, 1e-5));
  const m = nciProfileAt(cm, 34, -41, 0, { method: 'nearest' });
  ok('missing_value at depth: profile ends at 500 m', m.z[m.z.length - 1] === 500);
}
// ---------- Argo-like casts (record dimension) ----------
{
  const p = nciProfileAt(ar, 35.9, -38.2);
  const pres = [5, 10, 20, 40, 150, 250, 400];
  ok('nearest cast chosen (cast 2), pressure -> depth (Saunders at the cast latitude), QC flag 4 and fills dropped', p.profileIndex === 1 && p.method === 'cast' && p.z.length === 7 && p.z.every((z, k) => near(z, depthFromPressure(pres[k], 36), 1e-9)) && p.notes.some(n => /QC flag/.test(n)));
  ok('cast values equal the generating formula; time decoded', p.T.every((t, k) => near(t, 4 + 17 * Math.exp(-pres[k] / 200), 1e-5)) && p.time.startsWith('2023-12-'));
  const q = nciProfileAt(ar, 0, 0, 0, { profileIndex: 2 });
  ok('cast picked by index', q.profileIndex === 2 && q.z.length === 11);
}
// ---------- profile -> app ocean -> environment round trip ----------
{
  const p = nciProfileAt(woa, -30, 101.25, 0);
  const rep = nciToOceanReport(p, { maxDepth: 2500 }), ocean = nciToOcean(p, { maxDepth: 2500 });
  ok('nciToOcean: control-point ocean (mode points, nodes z/T/S) accepted as non-parametric', ocean.mode === 'points' && !isParametricOcean(ocean) && ocean.nodes.length >= 2 && ocean.nodes[0].z === 0 && ocean.nodes[ocean.nodes.length - 1].z === 2500 && Array.isArray(ocean.features) && rep.maxErr <= 0.15);
  const env = buildEnvironment({ ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 2500 }, rmax: 10000 });
  let worst = 0; p.z.forEach((z, k) => { worst = Math.max(worst, Math.abs(env.cAt(z) - p.c[k])); });
  ok('buildEnvironment sound-speed column matches the profile at every level (thinning 0.15 m/s)', worst <= 0.16, `worst ${worst.toFixed(3)} m/s`);
  const deep = env.cAt(2400) - soundSpeed(p.T[8], p.S[8], 2400);
  ok('below the deepest level: constant T and S (sound speed keeps the pressure term)', near(deep, 0, 0.16));
  const full = nciToOcean(p, { maxDepth: 2500, tolerance: 0.001, maxNodes: 200 }), env2 = buildEnvironment({ ocean: full, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 2500 }, rmax: 10000 });
  let w2 = 0; p.z.forEach((z, k) => { w2 = Math.max(w2, Math.abs(env2.cAt(z) - p.c[k])); });
  ok('without thinning the environment reproduces the profile to 0.01 m/s', w2 < 0.01, w2);
}
// ---------- sound-speed-only file and Kelvin temperatures ----------
{
  const lat = [10, 11], lon = [20, 21], z = [0, 100, 1000], cvals = [], kvals = [];
  for (const zz of z) for (const a of lat) for (const b of lon) { cvals.push(soundSpeed(15 - zz / 100, 35, zz)); kvals.push(15 - zz / 100 + 273.15); }
  const ax = (name, sn, units) => ({ name, dims: [name], type: 6, data: name === 'lat' ? lat : name === 'lon' ? lon : z, attrs: [{ name: 'standard_name', type: 2, value: sn }, { name: 'units', type: 2, value: units }] });
  const f = ncOpen(writeNc({ version: 1, dims: [{ name: 'z', len: 3 }, { name: 'lat', len: 2 }, { name: 'lon', len: 2 }], vars: [ax('z', 'depth', 'm'), ax('lat', 'latitude', 'degrees_north'), ax('lon', 'longitude', 'degrees_east'),
    { name: 'svel', dims: ['z', 'lat', 'lon'], type: 6, data: cvals, attrs: [{ name: 'standard_name', type: 2, value: 'sea_water_speed_of_sound' }, { name: 'units', type: 2, value: 'm s-1' }] }] }), { name: 'c.nc' });
  const p = nciProfileAt(f, 10, 20, 0, { method: 'nearest' });
  ok('sound speed only: temperature inferred (S 35 assumed) so Mackenzie reproduces the file sound speed', p.vars.c === 'svel' && !p.vars.T && p.c.every((c, k) => near(c, p.cFile[k], 1e-6)) && p.T.every((t, k) => near(t, 15 - z[k] / 100, 1e-6)) && p.notes.some(n => /Sound speed only/.test(n)));
  const g = ncOpen(writeNc({ version: 1, dims: [{ name: 'z', len: 3 }, { name: 'lat', len: 2 }, { name: 'lon', len: 2 }], vars: [ax('z', 'depth', 'm'), ax('lat', 'latitude', 'degrees_north'), ax('lon', 'longitude', 'degrees_east'),
    { name: 'temp', dims: ['z', 'lat', 'lon'], type: 5, data: kvals, attrs: [{ name: 'standard_name', type: 2, value: 'sea_water_temperature' }, { name: 'units', type: 2, value: 'K' }] }] }));
  const k = nciProfileAt(g, 10, 20, 0, { method: 'nearest' });
  ok('temperature in kelvin converted; missing salinity assumed 35 and flagged', k.T.every((t, i) => near(t, 15 - z[i] / 100, 2e-5)) && k.S.every(s => s === 35) && k.assumed.salinity === 35 && k.qc.some(q => q.level === 'warn' && /assumed/.test(q.text)));
}

// ---------- bathymetry ----------
const gebcoElev = (la, lo) => (la > 35.8 && lo < -40.8) ? 50 : Math.round(-3000 + 2400 * Math.exp(-((la - 35) ** 2 + (lo + 40) ** 2) / (2 * 0.15 ** 2)));
{
  const g = nciBathyGrid(ge, [34, 36], [-41, -39]);
  ok('bathy grid: 41 x 41, 0.05 deg, south-west origin', g.nLat === 41 && g.nLon === 41 && near(g.dLat, 0.05, 1e-9) && near(g.dLon, 0.05, 1e-9) && g.lat0 === 34 && g.lon0 === -41 && g.depth instanceof Float32Array);
  const at = (la, lo) => g.depth[Math.round((la - g.lat0) / g.dLat) * g.nLon + Math.round((lo - g.lon0) / g.dLon)];
  ok('bathy sign: elevation -> depth positive down (seamount top 600 m, deep 3000 m)', at(35, -40) === 600 && near(at(34, -39), 3000, 1) && g.sign === -1 && g.units === 'm');
  let island = 0, allOk = true;
  for (let i = 0; i < g.nLat; i++) for (let j = 0; j < g.nLon; j++) { const la = 34 + i * 0.05, lo = -41 + j * 0.05, e = gebcoElev(+la.toFixed(6), +lo.toFixed(6)), d = g.depth[i * g.nLon + j]; if (e >= 0) { island++; if (!Number.isNaN(d)) allOk = false; } else if (d !== -e) allOk = false; }
  ok('every cell equals -elevation; land (elevation >= 0) is NaN', allOk && island === 16 && g.notes.some(n => /16 of 1681 cells are land/.test(n)));
  const s = nciBathyGrid(ge, [34.5, 35.5], [-40.5, -39.5], 2);
  ok('sub-box with stride 2 (lazy strided read) equals every 2nd cell of the full grid', s.nLat === 11 && s.nLon === 11 && near(s.dLat, 0.1, 1e-9) && Array.from(s.depth).every((v, n) => v === at(34.5 + Math.floor(n / 11) * 0.1, -40.5 + (n % 11) * 0.1)));
  const a = nciBathyGrid(ge, [34, 34.15], [-39.15, -39], 2, { average: true });
  const blk = [0, 1].flatMap(i => [0, 1].map(j => at(34 + i * 0.05, -39.15 + j * 0.05)));
  ok('average: block means of wet cells', a.nLat === 2 && a.nLon === 2 && near(a.depth[0], blk.reduce((x, y) => x + y) / 4, 1e-3) && a.averaged);
  ok('nciGridDepthAt: exact at cell centres, bilinear between, NaN on land and outside', nciGridDepthAt(g, 35, -40) === 600 && near(nciGridDepthAt(g, 35.025, -40), (at(35, -40) + at(35.05, -40)) / 2, 1e-3) && Number.isNaN(nciGridDepthAt(g, 35.95, -40.95)) && Number.isNaN(nciGridDepthAt(g, 40, -40)));
  const pl = nciGridToPlane(g, { lat0: 35, lon0: -40 });
  const e = pl.xyOf(35, -39.5), back = pl.latLonOf(e.x, e.y);
  ok('map plane (x east, y north, m about the area centre): centre depth, east offset, round trip', pl.depthAt(0, 0) === 600 && e.x > 45000 && Math.abs(e.y) < 200 && near(back.lat, 35, 1e-9) && near(back.lon, -39.5, 1e-9) && near(distanceBearing(35, -40, 35, -39.5).dist, Math.hypot(e.x, e.y), 1e-6));
  const r = pl.raster(20000, 2000);
  ok('plane raster over +/-20 km: 21 x 21, centre = 600 m, rim deeper', r.nx === 21 && near(r.depth[10 * 21 + 10], 600, 1e-3) && r.depth[0] > 2000 && pl.bounds.xMin < -80000 && pl.bounds.yMax > 100000);
  ok('box outside the grid -> OUTSIDE; T/S file has no bathymetry -> NO_VARIABLE', throwsCode(() => nciBathyGrid(ge, [10, 11], [0, 1]), 'OUTSIDE') && throwsCode(() => nciBathyGrid(woa, [0, 10], [0, 10]), 'NO_VARIABLE'));
  ok('size cap suggests a stride', (() => { try { nciBathyGrid(ge, [34, 36], [-41, -39], 1, { maxCells: 100 }); return false; } catch (x) { return x.code === 'TOO_BIG' && /stride of 5/.test(x.message); } })());
}
{
  // Global 0..350 grid: elevation encodes the column (-1000 - 10 * j). Ranges across the antimeridian and across 0/360.
  const lat = [-80, -70, -60, -50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80], lon = Array.from({ length: 36 }, (_, j) => j * 10);
  const elev = []; for (let i = 0; i < lat.length; i++) for (let j = 0; j < 36; j++) elev.push(-1000 - 10 * j);
  const f = ncOpen(writeNc({ version: 1, dims: [{ name: 'y', len: lat.length }, { name: 'x', len: 36 }], vars: [
    { name: 'y', dims: ['y'], type: 5, data: lat, attrs: [{ name: 'units', type: 2, value: 'degrees_north' }] }, { name: 'x', dims: ['x'], type: 5, data: lon, attrs: [{ name: 'units', type: 2, value: 'degrees_east' }] },
    { name: 'z', dims: ['y', 'x'], type: 3, data: elev, attrs: [{ name: 'units', type: 2, value: 'm' }] }] }), { name: 'global.nc' });
  const g = nciBathyGrid(f, [-5, 5], [170, -170]);
  ok('antimeridian box [170, -170] on a 0..360 grid: columns 170, 180, 190, lon0 170', g.nLon === 3 && g.lon0 === 170 && Array.from(g.depth.subarray(0, 3)).join() === '1170,1180,1190' && g.nLat === 1);
  const h = nciBathyGrid(f, [-5, 5], [-20, 20]);
  ok('box across 0 on a 0..360 grid: 340, 350, 0, 10, 20 with lon0 -20', h.nLon === 5 && h.lon0 === -20 && Array.from(h.depth.subarray(0, 5)).join() === '1340,1350,1000,1010,1020' && near(h.dLon, 10, 1e-9));
  ok('ambiguous "z" with no sign attributes: sign guessed from the data and flagged CONFIRM', h.sign === -1 && h.notes.some(n => /CONFIRM/.test(n)));
  ok('grid depth lookup across the seam (-5 and 355 the same, halfway between the 350 and 0 columns)', near(nciGridDepthAt(h, 0, -5), (1350 + 1000) / 2, 1e-3) && nciGridDepthAt(h, 0, 355) === nciGridDepthAt(h, 0, -5));
}

// ---------- summary ----------
{
  const s = nciSummary(woa);
  ok('summary (grid): coverage, 9 depth levels, 2 time steps, roles, usable for sound speed', s.layout === 'grid' && s.coverage.periodic && s.coverage.lonConvention === '0-360' && s.depthLevels.length === 9 && s.times.length === 2
    && /Depth levels \(9\): 0, 10, 20, 50, 100, 200, 500, 1000, 2000 m/.test(s.text) && /t_an\(time, depth, lat, lon\) short \[degrees_celsius\].*<- temperature \(in-situ\)/.test(s.text) && /Usable for: sound-speed profiles/.test(s.text), s.text);
  const a = nciSummary(ar);
  ok('summary (casts): layout, levels per cast, unlimited dim with 3 records', a.layout === 'profiles' && /individual casts/.test(a.text) && /N_PROF=3 \(unlimited\)/.test(a.text) && /Levels per cast: up to 11/.test(a.text));
  const g = nciSummary(ge);
  ok('summary (bathymetry): elevation role and coverage', /elevation\(lat, lon\).*bathymetry \(elevation, positive up\)/.test(g.text) && /Usable for: bathymetry/.test(g.text) && g.coverage.latMin === 34);
  const hdf = new Uint8Array(64); hdf.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);
  ok('summary of a broken NetCDF-4 file throws a coded HDF5 error', throwsCode(() => nciSummary(hdf), 'H5_SUPERBLOCK'));
  ok('functions accept raw bytes as well as an opened file', nciSummary(new Uint8Array(readFileSync(new URL('gebco_like.nc', FX)))).layout === 'grid');
}

// ---- v60: variable-name variants and axis conventions of the products the user may bring (fixtures 6-9 of make_nc_fixtures.py) ----
{ const L = n => ncOpen(new Uint8Array(readFileSync(new URL('./fixtures/netcdf/' + n, import.meta.url))), { name: n });
  const fr = L('cmems_front.nc'), idf = nciIdentify(fr);
  ok('Copernicus names thetao/so: potential temperature and practical salinity identified', idf.T[0].name === 'thetao' && idf.T[0].kind === 'potential' && idf.S[0].name === 'so' && idf.layout === 'grid');
  const pf = nciProfileAt(fr, 34.5, -40.6), want = 4 + (14 + 8 * 0.5 * (1 + Math.tanh(-0.6 / 0.3)) - 4) * Math.exp(-0.5 / 400);
  ok('descending latitude axis: bilinear profile at a mid-cell position matches the formula (potential ~ in-situ at the surface)', Math.abs(pf.T[0] - want) < 0.05, `${pf.T[0]} vs ${want}`);
  ok('"days since" time decoded', nciSummary(fr).times[0].iso.startsWith('2023-12-04'));
  ok('island (fill values) at the SW corner: the profile there falls back to wet water nearby or reports no data', (() => { try { const q = nciProfileAt(fr, 33.0, -42.0); return /dry/.test(q.notes.join(' ')); } catch (e) { return e.code === 'NO_DATA'; } })());
  const hy = L('hycom_like.nc'), idh = nciIdentify(hy);
  ok('HYCOM names water_temp/salinity identified (in-situ, practical)', idh.T[0].name === 'water_temp' && idh.T[0].kind === 'in-situ' && idh.S[0].name === 'salinity');
  const a = nciProfileAt(hy, 0, 179.5, 1), b = nciProfileAt(hy, 0, -179.5, 1), tw = lo => 5 + 23 + 0.5 * (lo - 180) + 0.3;
  ok('0..360 longitudes across 180: -179.5 E reads grid 180.5, 179.5 E reads 179.5 (both sides of the dateline)', Math.abs(a.T[0] - tw(179.5)) < 0.003 && Math.abs(b.T[0] - tw(180.5)) < 0.003, `${a.T[0]} ${b.T[0]}`);
  ok('"hours since" time steps decoded (time picker values)', nciSummary(hy).times.map(t => t.iso.slice(0, 10)).join(',') === '2024-12-25,2024-12-26');
  const ss = L('soundspeed_like.nc'), ids = nciIdentify(ss), ps = nciProfileAt(ss, 10.5, -29.5);
  ok('sound-speed-only file: sound_speed identified; depth axis stored negative without "positive" is read as positive down', ids.c[0].name === 'sound_speed' && ps.z.join(',') === '0,50,200,1000' && ps.notes.some(n => /only negative values/.test(n)), ps.z.join(','));
  ok('sound-speed-only file: the model reproduces the file sound speed (T inferred at S = 35)', ps.c.every((c, k) => Math.abs(c - ps.cFile[k]) < 0.05));
  const gm = L('gmt_like.nc'), idg = nciIdentify(gm);
  ok('GMT-style x/y named by long_name and "degrees", variable z: grid layout and bathymetry found (sign guessed and flagged)', idg.layout === 'grid' && idg.lat === 'y' && idg.lon === 'x' && idg.bathy && idg.bathy.name === 'z' && idg.bathy.sign === 0);
  const bg = nciBathyGrid(gm, [50, 51], [-5, -4]);
  ok('GMT-style elevation: depths positive down after the guessed sign (80 m at the west edge), CONFIRM note', Math.abs(bg.depth[0] - 80) < 0.01 && bg.notes.some(n => /CONFIRM/.test(n)));
}
console.log(`${passes} pass, ${fails} fail`);
if (fails) process.exit(1);
