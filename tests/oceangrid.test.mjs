// Gridded ocean (sim/oceangrid.js, area.oceanGrid): encoding/quantisation, content hash, bilinear interpolation, validation, the radial range
// dependence it produces, cache keys (radialSignature, featuresKey, engagement field keys), and bit-identical behaviour without a grid.
// Also the import from a real-format fixture (ui/ncimport.js nciImportOceanGrid on tests/fixtures/netcdf/cmems_front.nc) and the scenario round trip.
import fs from 'node:fs';
import { ogEncode, ogDecode, ogProfileAt, ogOceanAt, ogClean, ogRadialRangeDep, ogStats, ogKey, activeOceanGrid, ogStep, OG_MAX_VALUES, OG_SCALE } from '../src/sim/oceangrid.js';
import { radialRangeDep, featuresKey, featuresUniformAbout, featureField } from '../src/sim/oceanfeatures.js';
import { radialSignature, radialWater, azimuthallyUniform } from '../src/sim/radial.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { DEFAULT_OCEAN, buildEnvironment } from '../src/physics/environment.js';
import { soundSpeed } from '../src/physics/seawater.js';
import { epProvider, epEnvOf, epCleanEnvironment, epDepthBucket } from '../src/sim/engagePhysics.js';
import { engValidateScenario, engBuiltinScenarios, ENG_SENSORS } from '../src/sim/engageScenarios.js';
import { ncOpen } from '../src/data/netcdf.js';
import { nciImportOceanGrid, nciApplyOceanGrid, nciOceanLabel } from '../src/ui/ncimport.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const FIX = new URL('./fixtures/netcdf/', import.meta.url).pathname;

// analytic field: T = 10 + x / 10 km - z / 100 m, S = 35 + y / 100 km; 5 x 4 nodes 10 km apart, 3 levels; node (4, 3) missing (land)
const nx = 5, ny = 4, z = [0, 100, 500], L = z.length, dx = 10000, x0 = -20000, y0 = -15000;
const T = new Float32Array(nx * ny * L), S = new Float32Array(nx * ny * L);
const fT = (x, zz) => 10 + x / 10000 - zz / 100, fS = y => 35 + y / 100000;
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) for (let l = 0; l < L; l++) { const k = (j * nx + i) * L + l, x = x0 + i * dx, y = y0 + j * dx; T[k] = i === 4 && j === 3 ? NaN : fT(x, z[l]); S[k] = i === 4 && j === 3 ? NaN : fS(y); }
const g = ogEncode(T, S, nx, ny, x0, y0, dx, dx, z, { anchor: { lat: 35, lon: -40 }, source: { file: 'analytic' } });
const area = () => ({ ...JSON.parse(JSON.stringify(DEFAULT_AREA)), sizeM: 60 * 1852 });

// ---- encoding, quantisation, hash ----
{ const d = ogDecode(g);
  let e = 0; for (let k = 0; k < T.length; k++) if (Number.isFinite(T[k])) e = Math.max(e, Math.abs(d.T[k] - T[k]), Math.abs(d.S[k] - S[k]));
  ok('quantisation: every stored T/S within half a step (0.001) of the input; missing stays missing', e <= 0.5 / OG_SCALE + 1e-6 && Number.isNaN(d.T[(3 * nx + 4) * L]), `max err ${e.toExponential(2)}`);
  const g2 = ogEncode(T, S, nx, ny, x0, y0, dx, dx, z), T3 = T.slice(); T3[7] += 0.01; const g3 = ogEncode(T3, S, nx, ny, x0, y0, dx, dx, z);
  ok('content hash: identical content -> identical hash; one value changed by 0.01 degC -> different hash', g2.hash === g.hash && g3.hash !== g.hash && /^[0-9a-f]{16}$/.test(g.hash));
  const g4 = ogEncode(T, S, nx, ny, x0 + 1, y0, dx, dx, z);
  ok('content hash covers the geometry (origin moved 1 m -> different hash)', g4.hash !== g.hash);
  ok('stats: levels, land nodes, deepest level, stored size', (() => { const s = ogStats(g); return s.levels === 3 && s.landNodes === 1 && s.zMax === 500 && s.bytes === g.data.length; })());
}
// ---- interpolation ----
{ let e = 0;
  for (const [x, y] of [[-20000, -15000], [-14000, -9000], [3000, 7000], [5500, -2500], [-1, 1]]) {
    const p = ogProfileAt(g, x, y); for (let l = 0; l < p.z.length; l++) e = Math.max(e, Math.abs(p.T[l] - fT(x, p.z[l])), Math.abs(p.S[l] - fS(y)));
  }
  ok('bilinear interpolation reproduces a field linear in x and y (within the 0.002 quantisation)', e < 0.003, `max err ${e.toFixed(4)}`);
  const pe = ogProfileAt(g, 99999, -99999), pc = ogProfileAt(g, 20000, -15000);
  ok('outside the grid the edge nodes continue', pe.T.every((v, l) => Math.abs(v - pc.T[l]) < 1e-9));
  const pl = ogProfileAt(g, 18000, 14000), want = (0.02 * fT(10000, 0) + 0.08 * fT(20000, 0) + 0.18 * fT(10000, 0)) / 0.28;
  ok('next to a missing (land) node: weights renormalised over the corners with data', Math.abs(pl.T[0] - want) < 0.003, `${pl.T[0]} vs about ${want}`);
  const oc = ogOceanAt(g, 0, 0);
  ok('ogOceanAt: a points-mode ocean with the grid levels as nodes', oc.mode === 'points' && oc.nodes.length === 3 && oc.nodes[1].z === 100);
  const env = buildEnvironment({ ocean: oc, bathy: { type: 'flat', depth: 450 }, rmax: 5000, fHz: 1000 });
  ok('sound speed of the gridded water is the Mackenzie equation on the interpolated T/S', Math.abs(env.cAt(100) - soundSpeed(oc.nodes[1].T, oc.nodes[1].S, 100)) < 1e-6);
  const ts = ogEncode(T, null, nx, ny, x0, y0, dx, dx, z, { sConst: 35 });
  ok('temperature-only / sound-speed-only grid: constant salinity, half the size', ts.sConst === 35 && ogProfileAt(ts, 0, 0).S.every(v => v === 35) && ts.data.length < g.data.length * 0.6);
}
// ---- validation ----
{ const r = ogClean(JSON.parse(JSON.stringify(g)));
  ok('ogClean: a stored grid round-trips (hash recomputed, equal)', r.grid && r.grid.hash === g.hash && !r.warnings.length);
  ok('ogClean: a forged hash in the file is ignored', ogClean({ ...g, hash: 'deadbeefdeadbeef' }).grid.hash === g.hash);
  ok('ogClean: bad sizes, levels, base64 length and too many values rejected', !ogClean({ ...g, nx: 1 }).grid && !ogClean({ ...g, z: [0, 500, 100] }).grid && !ogClean({ ...g, data: g.data.slice(4) }).grid
    && !ogClean({ ...g, nx: 64, ny: 64, z: Array.from({ length: 40 }, (_, k) => k * 10) }).grid && OG_MAX_VALUES === 131072);
  const big = new Float32Array(nx * ny * L).fill(50);
  ok('ogClean: out-of-range temperature rejected', !ogClean(ogEncode(big, S, nx, ny, x0, y0, dx, dx, z)).grid);
  ok('ogClean: disabled flag kept', ogClean({ ...g, enabled: false }).grid.enabled === false);
}
// ---- radial range dependence and cache keys ----
{ const A = area(), Ag = { ...area(), oceanGrid: g }, Aoff = { ...area(), oceanGrid: { ...g, enabled: false } };
  const rd = radialRangeDep(Ag, -15000, 0, 90, 30000, undefined, DEFAULT_OCEAN);
  ok('radial: sampled rangeDep with one-hot rows, one points ocean per step, grid ids', rd.mode === 'sampled' && rd.grid && rd.step === ogStep(g) && rd.fars.length === rd.w.length && rd.w.every((r, k) => r.every((v, j) => v === (j === k ? 1 : 0))) && /^og:/.test(rd.ids[0]));
  const env = buildEnvironment({ ocean: DEFAULT_OCEAN, bathy: { type: 'flat', depth: 450 }, rmax: 30000, fHz: 1000, rangeDep: rd }), o = {};
  const c0 = (env.sample(0, 0, o), o.c), c1 = (env.sample(20000, 0, o), o.c), w = ogOceanAt(g, 5000, 0).nodes[0];
  ok('the 2-D environment along the radial follows the grid (surface c rises eastward with T; matches the grid profile 20 km out)', c1 - c0 > 4 && Math.abs(c1 - soundSpeed(w.T, w.S, 0)) < 0.3, `${c0.toFixed(2)} -> ${c1.toFixed(2)} m/s`);
  ok('uniformity: a gridded ocean is never azimuthally uniform (even over flat terrain)', !featuresUniformAbout(Ag, 0, 0, 30000) && !azimuthallyUniform(Ag, 0, 0, 30000) && azimuthallyUniform(A, 0, 0, 30000));
  const g5 = ogEncode(T.map(v => v + 1), S, nx, ny, x0, y0, dx, dx, z), A5 = { ...area(), oceanGrid: g5 };
  ok('radialSignature changes with the grid content (same terrain) and equals the no-grid key when the grid is off', radialSignature(Ag, 0, 0, 90, 30000) !== radialSignature(A, 0, 0, 90, 30000) && radialSignature(A5, 0, 0, 90, 30000) !== radialSignature(Ag, 0, 0, 90, 30000) && radialSignature(Aoff, 0, 0, 90, 30000) === radialSignature(A, 0, 0, 90, 30000));
  ok('featuresKey: the grid hash with a grid, exactly as before without (or with it off)', featuresKey(Ag) === 'og:' + g.hash && featuresKey(A) === '' && featuresKey(Aoff) === '' && ogKey(Aoff) === '' && activeOceanGrid(Aoff) === null);
  ok('no grid: radialRangeDep / radialWater unchanged (null without features, as before)', radialRangeDep(A, 0, 0, 90, 30000) === null && radialWater(Aoff, DEFAULT_OCEAN, 0, 0, 90, 30000) === null);
  const ff = featureField(Ag, DEFAULT_OCEAN, { n: 8, quantity: 'sst' });
  ok('map field (SST) from the grid: warmer to the east', ff.grid && ff.v[7] > ff.v[0] + 2, `${ff.v[0].toFixed(1)} -> ${ff.v[7].toFixed(1)}`);
}
// ---- engagement: the grid passes validation, enters the field key, and no grid is bit-identical ----
{ const B = engBuiltinScenarios(), base = B.convoy, towed = { preset: ENG_SENSORS.towed.preset, mode: 'passive', f: ENG_SENSORS.towed.f, B: ENG_SENSORS.towed.B, DI: ENG_SENSORS.towed.DI, SL: 0, depth: epDepthBucket(ENG_SENSORS.towed.depth), beamV: ENG_SENSORS.towed.beamV, act: false };
  const mk = grid => engValidateScenario({ ...base, area: { ...base.area, features: [], ...(grid ? { oceanGrid: grid } : {}) } }).scenario;
  const big = (dT) => { const n = 9, L2 = 4, zz = [0, 50, 200, 1000], t = new Float32Array(n * n * L2), s = new Float32Array(n * n * L2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) for (let l = 0; l < L2; l++) { const k = (j * n + i) * L2 + l; t[k] = 6 + (12 + dT * i / (n - 1)) * Math.exp(-zz[l] / 300); s[k] = 35; }
    return ogEncode(t, s, n, n, -100000, -100000, 25000, 25000, zz); };
  const gA = big(0), gB = big(8), S0 = mk(null), SA = mk(gA), SB = mk(gB), Soff = mk({ ...gA, enabled: false });
  ok('engagement validation keeps a valid grid (hash recomputed) and drops an invalid one with a warning', SA.area.oceanGrid && SA.area.oceanGrid.hash === gA.hash && !epCleanEnvironment({ area: { oceanGrid: { ...gA, nx: 999 } } }).area.oceanGrid && epCleanEnvironment({ area: { oceanGrid: { ...gA, nx: 999 } } }).warnings.some(w => /gridded ocean/.test(w)));
  const P0 = epProvider(epEnvOf(S0)), PA = epProvider(epEnvOf(SA)), PB = epProvider(epEnvOf(SB)), Poff = epProvider(epEnvOf(Soff));
  const c0 = P0.getAt(towed, 150, 0, 0, 90, 20000), cA = PA.getAt(towed, 150, 0, 0, 90, 20000), cB = PB.getAt(towed, 150, 0, 0, 90, 20000), cOff = Poff.getAt(towed, 150, 0, 0, 90, 20000);
  const same = (a, b) => a.se.length === b.se.length && a.se.every((v, j) => v === b.se[j]);
  ok('engagement: a disabled grid gives curves bit-identical to no grid', same(c0, cOff));
  ok('engagement: two grids with different content give different curves (the grid content is in the field key)', !same(cA, cB) && !same(cA, c0));
  const PA2 = epProvider(epEnvOf(SA)); PA2.getAt(towed, 150, 0, 0, 90, 20000); const n0 = PA2.stats.fields; PA2.getAt(towed, 150, 400, 300, 92, 20000);
  ok('engagement: positions in one cell and sector still share the field with a grid', PA2.stats.fields === n0);
}
// ---- import from a fixture, apply, scenario round trip ----
{ const file = ncOpen(new Uint8Array(fs.readFileSync(FIX + 'cmems_front.nc')), { name: 'cmems_front.nc' });
  const A = { ...area(), lat0: 34.5, lon0: -40, sizeM: 120 * 1852 };
  const r = nciImportOceanGrid(file, A, 0, { fileName: 'cmems_front.nc' });
  ok('import: 8 file levels kept, nodes follow the file cells (0.25 deg -> about 11 per 120 nm), potential T converted', r.grid.z.length === 8 && r.grid.nx >= 9 && r.grid.nx <= 13 && r.notes.some(n => /POTENTIAL/.test(n)), `${r.grid.nx} nodes`);
  const west = ogProfileAt(r.grid, -50000, 0), east = ogProfileAt(r.grid, 50000, 0);
  ok('import: the front is in the grid (surface T west about 14, east about 22 degC, in-situ)', west.T[0] < 15.5 && east.T[0] > 20.5, `${west.T[0]} / ${east.T[0]}`);
  const st = { area: { ...A, geo: null, oceanSource: null }, ocean: { ...DEFAULT_OCEAN } };
  nciApplyOceanGrid(st, r, null);
  ok('apply: the area gets the grid and a real position; the label names it', st.area.oceanGrid === r.grid && st.area.geo && /gridded from cmems_front\.nc \(\d+ × \d+ nodes, 8 levels/.test(nciOceanLabel(st)));
}
// ---- scenario file: optional area.oceanGrid round trip (no version change), invalid grid dropped with a warning, absent = null ----
{ const defaults = { ocean: { ...DEFAULT_OCEAN }, area: JSON.parse(JSON.stringify(DEFAULT_AREA)) };
  const st = JSON.parse(JSON.stringify(defaults)); st.area.oceanGrid = g;
  const back = parseScenario(serializeScenario(st, 't'), defaults);
  ok('scenario: the gridded ocean round-trips (hash recomputed equal) with no warnings about it', back.state.area.oceanGrid && back.state.area.oceanGrid.hash === g.hash && !back.warnings.some(w => /oceanGrid|gridded ocean/.test(w)), back.warnings.join(' | '));
  const st2 = JSON.parse(JSON.stringify(defaults)); st2.area.oceanGrid = { ...g, data: 'AAAA' };
  const bad = parseScenario(serializeScenario(st2, 't'), defaults);
  ok('scenario: an invalid grid is dropped with a warning', bad.state.area.oceanGrid === null && bad.warnings.some(w => /gridded ocean/.test(w)));
  const none = parseScenario(serializeScenario(defaults, 't'), defaults);
  ok('scenario: a file without a grid loads with oceanGrid null and no warnings', none.state.area.oceanGrid === null && !none.warnings.length, none.warnings.join(' | '));
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
