// Gridded seabed (sim/terraingrid.js, terrain type 'grid'): storage, bilinear sampling, edges, land, validation, cache keys, sections against the
// equivalent parametric slope, land blocking sound, the engagement full-physics provider over a grid, scenario v10 migration and round trip.
import { DEFAULT_AREA, NM_M, terrainDepth, terrainIsLand, platformProblems } from '../src/sim/area.js';
import { tgEncode, tgDecode, tgDepthAt, tgIsLand, tgClean, terrainKey, TG_LAND, TG_MAX_N } from '../src/sim/terraingrid.js';
import { terrainProfile, radialBathy, azimuthallyUniform, radialSignature } from '../src/sim/radial.js';
import { uniformTerrainKey } from '../src/sim/radials.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeFieldJob } from '../src/physics/job.js';
import { epProvider, epEnvOf, epDepthBucket } from '../src/sim/engagePhysics.js';
import { engValidateScenario, engBuiltinScenarios, ENG_SENSORS } from '../src/sim/engageScenarios.js';
import { plnSeAt } from '../src/sim/plannerCurves.js';
import { serializeScenario, parseScenario, SCENARIO_VERSION, SCENARIO_FORMAT } from '../src/ui/scenario.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const gridOf = (fn, n, half) => { const d = new Float32Array(n * n), dx = 2 * half / (n - 1); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = fn(-half + i * dx, -half + j * dx); return tgEncode(d, n, n, -half, -half, dx, dx); };
const areaWith = g => ({ ...clone(DEFAULT_AREA), terrain: { ...clone(DEFAULT_AREA.terrain), type: 'grid', grid: g } });

// ---- storage ----
{ const d = new Float32Array([100, 200.4, NaN, 0, -5, 11000, 12000, 3.6, 4000]), g = tgEncode(d, 3, 3, -1000, -1000, 1000, 1000), b = tgDecode(g);
  ok('encode/decode: whole metres, NaN/<=0 -> land, clipped at 11000', b[0] === 100 && b[1] === 200 && Number.isNaN(b[2]) && Number.isNaN(b[3]) && Number.isNaN(b[4]) && b[5] === 11000 && b[6] === 11000 && b[7] === 4, Array.from(b).join(','));
  ok('stored form is compact base64 of Int16 (4 chars per 3 bytes) with a 16-hex content hash', g.data.length === 4 * Math.ceil(18 / 3) && /^[0-9a-f]{16}$/.test(g.hash));
  const big = gridOf(() => 3000, TG_MAX_N, 60 * NM_M); ok(`${TG_MAX_N} x ${TG_MAX_N} grid stores in about 171 KiB`, big.data.length < 180000, String(big.data.length)); }
// ---- bilinear sampling, edges, land ----
{ const plane = (x, y) => 3000 + 0.01 * x + 0.02 * y, g = gridOf(plane, 65, 50000), A = areaWith(g);
  let worst = 0; for (const [x, y] of [[0, 0], [1234, -4321], [-33333, 22222], [49000, 49000], [-12345.6, 7777.7]]) worst = Math.max(worst, Math.abs(tgDepthAt(g, x, y) - plane(x, y)));
  ok('bilinear: a plane is reproduced inside the grid (within the 1 m storage step)', worst <= 0.6, worst.toFixed(3) + ' m');
  ok('edges: outside the grid the edge value continues', near(tgDepthAt(g, 80000, 0), plane(50000, 0), 0.6) && near(tgDepthAt(g, -90000, -90000), plane(-50000, -50000), 0.6) && near(tgDepthAt(g, 0, 70000), plane(0, 50000), 0.6));
  ok('terrainDepth uses the grid', near(terrainDepth(A, 1000, 2000), plane(1000, 2000), 0.6));
  const B = clone(A); B.terrain.grid = null; ok('type grid without a grid falls back to the flat depth', terrainDepth(B, 0, 0) === DEFAULT_AREA.terrain.depth); }
{ // 5 x 5 nodes 1 km apart, west two columns land
  const d = new Float32Array(25); for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) d[j * 5 + i] = i < 2 ? NaN : 1000;
  const g = tgEncode(d, 5, 5, -2000, -2000, 1000, 1000), A = areaWith(g);
  ok('land: all four nodes land -> NaN from the grid, 5 m (app minimum) from terrainDepth, flagged as land', Number.isNaN(tgDepthAt(g, -1500, 0)) && terrainDepth(A, -1500, 0) === 5 && terrainIsLand(A, -1500, 0) && tgIsLand(g, -1400, 0));
  ok('coast: land counts as 0 m in the blend, so the seabed shoals to the coastline', near(tgDepthAt(g, -500, 0), 500, 1) && near(tgDepthAt(g, -900, 0), 100, 1) && !terrainIsLand(A, -400, 0));
  ok('units: a ship on land is reported; an aircraft over land is not', platformProblems(A, { kind: 'surface', x: -1800, y: 0, z: 0 }).some(s => /land/.test(s)) && !platformProblems(A, { kind: 'helicopter', x: -1800, y: 0, z: -150 }).some(s => /land/.test(s)));
  ok('parametric terrains never have land', !terrainIsLand(clone(DEFAULT_AREA), 0, 0)); }
// ---- validation ----
{ const g = gridOf((x, y) => 2000 + x / 100, 9, 20000), r = tgClean(clone(g));
  ok('tgClean accepts a valid grid and keeps its geometry', r.grid && r.grid.nx === 9 && r.grid.hash === g.hash && !r.warnings.length);
  ok('tgClean recomputes a tampered hash', tgClean({ ...clone(g), hash: 'deadbeefdeadbeef' }).grid.hash === g.hash);
  const bad = [['too big', { ...g, nx: TG_MAX_N + 1 }], ['non-integer size', { ...g, nx: 8.5 }], ['negative spacing', { ...g, dx: -1 }], ['span too large', { ...g, dx: 2e5 }], ['not base64', { ...g, data: g.data.replace(/^..../, '!!!!') }],
    ['wrong length', { ...g, data: g.data.slice(4) }], ['NaN origin', { ...g, x0: NaN }], ['all land', tgEncode(new Float32Array(4).fill(NaN), 2, 2, 0, 0, 1, 1)], ['missing', null]];
  const dv = new Float32Array(81).fill(100); const raw = tgEncode(dv, 9, 9, 0, 0, 10, 10); const u8 = Uint8Array.from(atob(raw.data), c => c.charCodeAt(0)); new DataView(u8.buffer).setInt16(0, -7, true);
  bad.push(['negative depth', { ...raw, data: btoa(String.fromCharCode(...u8)) }]);
  const res = bad.map(([n, s]) => [n, tgClean(s)]); ok('tgClean rejects bad grids with a warning: ' + bad.map(b => b[0]).join(', '), res.every(([, r]) => r.grid === null && r.warnings.length === 1), res.filter(([, r]) => r.grid).map(([n]) => n).join(',')); }
// ---- cache keys ----
{ const sh = (x) => 3000 - 2800 / (1 + Math.exp(x / 8000)), g1 = gridOf(sh, 65, 60 * NM_M), g2 = gridOf(x => sh(x - 3000), 65, 60 * NM_M), A1 = areaWith(g1), A2 = areaWith(g2);
  ok('grid terrain is never azimuthally uniform', !azimuthallyUniform(A1, 0, 0, 40000));
  ok('radial signature changes with the grid', radialSignature(A1, -20000, 0, 90, 40000) !== radialSignature(A2, -20000, 0, 90, 40000));
  ok('uniform-terrain key and terrainKey change with the grid; terrainKey omits the bulky data', uniformTerrainKey(A1, null) !== uniformTerrainKey(A2, null) && terrainKey(A1.terrain) !== terrainKey(A2.terrain) && !terrainKey(A1.terrain).includes(g1.data.slice(0, 80)) && terrainKey(A1.terrain).includes(g1.hash)); }
// ---- section across a gridded shelf vs the parametric slope ----
const job = b => computeFieldJob({ ocean: DEFAULT_OCEAN, bathy: b, rmax: 40000, fHz: 1000, windMS: 5, zs: 100, q: { nRays: 600, nr: 200, nz: 100 }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: null }).field;
{ const S = { ...clone(DEFAULT_AREA), terrain: { ...clone(DEFAULT_AREA.terrain), type: 'slope', bearing: 90, start: -5 * NM_M, end: 10 * NM_M, shallowDepth: 200, depth: 3000 } };
  const G = areaWith(gridOf((x, y) => terrainDepth(S, x, y), 129, 60 * NM_M));
  const pS = terrainProfile(S, -10 * NM_M, 0, 90, 40000), pG = terrainProfile(G, -10 * NM_M, 0, 90, 40000); let md = 0; for (let k = 0; k < pS.length; k++) md = Math.max(md, Math.abs(pS[k] - pG[k]));
  ok('gridded shelf: the radial depth profile matches the slope terrain (within gradient x spacing / 4 = 45 m at the two kinks, 1.7 km nodes)', md < 45, md.toFixed(1) + ' m');
  const fS = job(radialBathy(S, DEFAULT_BATHY, -10 * NM_M, 0, 90, 40000)), fG = job(radialBathy(G, DEFAULT_BATHY, -10 * NM_M, 0, 90, 40000));
  let n = 0, tot = 0; for (let i = 0; i < fS.TL.length; i++) if (fS.TL[i] < 120 && fG.TL[i] < 120) { tot += Math.abs(fS.TL[i] - fG.TL[i]); n++; }
  ok('gridded shelf: section TL matches the slope terrain (mean |dTL| < 1.5 dB)', tot / n < 1.5, (tot / n).toFixed(2) + ' dB'); }
// ---- land blocks sound ----
{ const flat = gridOf(() => 1500, 129, 60 * NM_M), isl = gridOf(x => (x > 9000 && x < 14000 ? NaN : 1500), 129, 60 * NM_M);
  const mk = g => job(radialBathy(areaWith(g), DEFAULT_BATHY, 0, 0, 90, 40000)), F = mk(flat), I = mk(isl);
  const at = (f, r, z) => f.TL[Math.round(z / f.dz) * f.nr + Math.round(r / f.dr)] ?? f.TL[Math.round(r / f.dr) * f.nz + Math.round(z / f.dz)];
  let s = 0, m = 0; for (const r of [20000, 25000, 30000, 35000]) for (const z of [50, 100, 300]) { s += Math.min(200, at(I, r, z)) - at(F, r, z); m++; }
  ok('a radial crossing a 5 km island: TL behind it at least 30 dB higher than over open water', s / m >= 30, (s / m).toFixed(1) + ' dB'); }
// ---- engagement full physics over a grid shelf ----
{ const S0 = engValidateScenario({ ...engBuiltinScenarios().convoy, area: { terrain: { type: 'flat', depth: 4000 }, features: [] } }).scenario;
  const envFlat = epEnvOf(S0), envGrid = epEnvOf(S0);
  envGrid.area = { ...envGrid.area, terrain: { ...envGrid.area.terrain, type: 'grid', grid: gridOf(x => (x < 0 ? 150 : 150 + Math.min(3850, x / 4)), 129, envGrid.area.sizeM / 2) } };
  const def = ENG_SENSORS.towed, son = { preset: def.preset, mode: 'passive', f: def.f, B: def.B, DI: def.DI, SL: 0, depth: epDepthBucket(def.depth), beamV: def.beamV, act: false };
  const cF = epProvider(envFlat).getAt(son, 100, -20000, 0, 270, 5000), cG = epProvider(envGrid).getAt(son, 100, -20000, 0, 270, 5000);
  let d = 0; for (let r = 1000; r <= 20000; r += 1000) d = Math.max(d, Math.abs(plnSeAt(cF, r) - plnSeAt(cG, r)));
  ok('engagement full-physics curve over a gridded 150 m shelf differs from the flat 4000 m one', d > 3, `max |dSE| ${d.toFixed(1)} dB`); }
// ---- scenario v10 ----
{ ok('scenario version is 11', SCENARIO_VERSION === 11);
  const defaults = { area: clone(DEFAULT_AREA) };
  const v9 = JSON.stringify({ format: SCENARIO_FORMAT, version: 9, state: { area: { lat0: 35, lon0: -40, sizeM: 120 * NM_M, terrain: { type: 'slope', depth: 3000, shallowDepth: 200, bearing: 90, start: -1000, end: 1000 }, features: [] } } });
  const r9 = parseScenario(v9, defaults);
  ok('v9 file loads without warnings; geo and ocean provenance absent, terrain kept', !r9.error && r9.warnings.length === 0 && r9.state.area.geo === null && r9.state.area.oceanSource === null && r9.state.area.terrain.type === 'slope' && !('grid' in r9.state.area.terrain), r9.warnings.join('; '));
  const st = clone(defaults); st.area.geo = { lat: 36.5, lon: -12.25 }; st.area.lat0 = 36.5; st.area.lon0 = -12.25; st.area.terrain.type = 'grid'; st.area.terrain.grid = gridOf((x, y) => 2000 + x / 50 + (Math.abs(y) < 3000 && x < -40000 ? NaN : 0), 97, 60 * NM_M);
  st.area.oceanSource = { file: 'woa_like.nc', vars: 'T=t_an, S=s_an', lat: 36.5, lon: -12.25, gridLat: 40, gridLon: -11.25, timeIndex: 0, time: '1955-01-16', timeLabel: 'Jan 1955', method: 'bilinear', nodesSig: '8:abc', note: '' };
  const txt = serializeScenario(st, 'grid round trip'), back = parseScenario(txt, defaults), A = back.state.area;
  ok('round trip with a grid: no warnings, identical grid, geo, provenance', !back.error && back.warnings.length === 0 && A.terrain.type === 'grid' && A.terrain.grid.data === st.area.terrain.grid.data && A.terrain.grid.hash === st.area.terrain.grid.hash && A.geo.lat === 36.5 && A.lat0 === 36.5 && A.lon0 === -12.25 && A.oceanSource.timeLabel === 'Jan 1955', back.warnings.join('; '));
  let worst = 0; for (let k = 0; k < 50; k++) { const x = (k * 7919 % 200000) - 100000, y = (k * 104729 % 200000) - 100000; const a = terrainDepth(st.area, x, y), b = terrainDepth(A, x, y); worst = Math.max(worst, Math.abs(a - b)); }
  ok('round trip: sampled depths identical', worst === 0);
  ok('the file is compact (grid of 97 x 97 nodes under 30 KB of JSON)', txt.length < 30000, String(txt.length));
  const j = JSON.parse(txt); j.state.area.terrain.grid.data = 'xx'; j.state.area.geo = { lat: 95, lon: 0 }; j.state.area.oceanSource = { file: '' };
  const bad = parseScenario(JSON.stringify(j), defaults);
  ok('invalid grid -> flat with warnings; invalid geo and provenance ignored with warnings', bad.state.area.terrain.type === 'flat' && bad.state.area.geo === null && bad.state.area.oceanSource === null && bad.warnings.length === 4, bad.warnings.join('; ')); }
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
