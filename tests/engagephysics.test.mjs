// Full-physics engagement acoustics (sim/engagePhysics.js): keys, determinism, order independence, fronts, layer and shallow-water sanity,
// the pruning bound, scenario environment validation and the Section view hook.
import { epProvider, epEnvOf, epCleanEnvironment, epCellOf, epSectorOf, epTLLowerBound, epComputeField, epDepthBucket, engSectionSetup, EP_CELL_M, EP_SECTOR_DEG, EP_KEEP_Z_M } from '../src/sim/engagePhysics.js';
import { engValidateScenario, engBuiltinScenarios, ENG_SENSORS, ENG_NM } from '../src/sim/engageScenarios.js';
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { esPairSE } from '../src/sim/engageSense.js';
import { plnSeAt } from '../src/sim/plannerCurves.js';
import { sampleTL } from '../src/physics/tl.js';
import { DEFAULT_BATHY } from '../src/physics/environment.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const V = s => engValidateScenario(s).scenario, B = engBuiltinScenarios();
const sonar = (def, mode, depth) => ({ preset: def.preset, mode, f: def.f, B: def.B, DI: def.DI, SL: mode === 'active' ? def.SL : 0, depth: epDepthBucket(depth ?? def.depth), beamV: def.beamV, act: !!def.active });
const same = (a, b) => a.se.length === b.se.length && a.se.every((v, j) => v === b.se[j]);
const mean = (c, r0, r1) => { let s = 0, n = 0; for (let r = r0; r <= r1; r += 250) { const v = plnSeAt(c, r); if (v > -98) { s += v; n++; } } return n ? s / n : -99; };

// ---- keys ----
ok('cells: 2 nm squares, level cells double per range level', EP_CELL_M === 2 * 1852 && epCellOf(100, 100).ix === 0 && epCellOf(-1, 0).ix === -1 && epCellOf(5000, 0, 1).ix === 0 && epCellOf(8000, 0, 1).ix === 1);
ok('sectors: 10 deg, centred on multiples of 10', EP_SECTOR_DEG === 10 && epSectorOf(4.9).b === 0 && epSectorOf(5.1).b === 10 && epSectorOf(357).b === 0 && epSectorOf(-3).b === 0);
// ---- determinism, same key, order independence ----
{ const env = epEnvOf(V(B.convoy)), towed = sonar(ENG_SENSORS.towed, 'passive'), hullA = sonar(ENG_SENSORS.hull, 'active');
  const A = epProvider(env), Bp = epProvider(env);
  const a1 = A.getAt(towed, 150, 1000, 2000, 3, 5000), a2 = A.getAt(hullA, 150, -9000, 30000, 200, 8000);
  const b2 = Bp.getAt(hullA, 150, -9000, 30000, 200, 8000), b1 = Bp.getAt(towed, 150, 1000, 2000, 3, 5000);
  ok('determinism and order independence: two providers queried in opposite orders give identical curves', same(a1, b1) && same(a2, b2), `${A.stats.fields} fields`);
  const c = A.getAt(towed, 150, 1500, 2600, 1, 6000);
  ok('same key, same curve: positions in one cell and bearings in one sector share the curve object', c === a1 && A.stats.curveHits >= 1);
  ok('target depth slicing: one field serves every target depth (deep target is a different curve, no new field)', (() => { const n0 = A.stats.fields, d = A.getAt(towed, 300, 1000, 2000, 3, 5000); return A.stats.fields === n0 && d !== a1 && !same(d, a1); })());
  const far = A.getAt(towed, 150, 1000, 2000, 3, 40000);
  ok('range levels: a far pair uses a coarser-cell, longer field (different curve)', far !== a1 && far.rmax > a1.rmax, `${a1.rmax / 1000} km vs ${far.rmax / 1000} km`);
}
// ---- a front changes the curve across it ----
{ const S = V(B.convoy), noFront = V({ ...B.convoy, area: { ...B.convoy.area, features: [] } }), towed = sonar(ENG_SENSORS.towed, 'passive');
  const P = epProvider(epEnvOf(S)), Q = epProvider(epEnvOf(noFront));
  // the convoy front runs 070 through (0, 15 nm), 40 km wide, warm water south-east: a sensor south of it looking north crosses it
  const withF = P.getAt(towed, 150, 0, -10 * ENG_NM, 0, 30000), without = Q.getAt(towed, 150, 0, -10 * ENG_NM, 0, 30000);
  const d = Math.max(...Array.from(withF.se, (v, j) => Math.abs(v - without.se[j])));
  ok('front: the radial through the front differs from the same radial without it', d > 3, `max |dSE| ${d.toFixed(1)} dB`);
  const north = P.getAt(towed, 150, 0, 40 * ENG_NM, 0, 30000), south = P.getAt(towed, 150, 0, -10 * ENG_NM, 180, 30000);
  ok('front: cells on the two sides of the front see different water (different curves)', !same(north, south) && Math.abs(mean(north, 2000, 30000) - mean(south, 2000, 30000)) > 0.5, `${mean(north, 2000, 30000).toFixed(1)} vs ${mean(south, 2000, 30000).toFixed(1)} dB`);
}
// ---- layer and shallow-water sanity ----
{ // winter water: a 150 m mixed layer (surface duct); the sensor at 200 m is below it
  const S = V({ ...B.convoy, oceanPreset: 'midlatWinter', area: { terrain: { type: 'flat', depth: 4500 }, features: [] } }), P = epProvider(epEnvOf(S));
  const below = sonar(ENG_SENSORS.hull, 'passive', 200), hullS = sonar(ENG_SENSORS.hull, 'passive', 6);
  const deep = P.getAt(below, 250, 0, 0, 0, 5000), hull = P.getAt(hullS, 250, 0, 0, 0, 5000);
  ok('layer (winter, 150 m duct): a 3 kHz sensor below the layer hears a deep target better than a hull array above it', mean(deep, 5000, 15000) > mean(hull, 5000, 15000) + 3, `below ${mean(deep, 5000, 15000).toFixed(1)} dB, hull ${mean(hull, 5000, 15000).toFixed(1)} dB (5-15 km mean SE, target 250 m)`);
  const hs = P.getAt(hullS, 50, 0, 0, 0, 5000);
  ok('layer (winter): the hull array hears a target in the duct far better than one below it', mean(hs, 5000, 15000) > mean(hull, 5000, 15000) + 5, `${mean(hs, 5000, 15000).toFixed(1)} vs ${mean(hull, 5000, 15000).toFixed(1)} dB`); }
{ // summer water: a thin 30 m mixed layer; a hull array hears a shallow target far better than a deep one (the target below the layer is in the shadow)
  const S = V({ ...B.convoy, oceanPreset: 'midlatSummer', area: { terrain: { type: 'flat', depth: 4500 }, features: [] } }), P = epProvider(epEnvOf(S)), hullS = sonar(ENG_SENSORS.hull, 'passive', 6);
  const sh = P.getAt(hullS, 12.5, 0, 0, 0, 5000), dp = P.getAt(hullS, 200, 0, 0, 0, 5000);
  ok('layer (summer): the hull array hears a target in the layer better than one below it', mean(sh, 5000, 15000) > mean(dp, 5000, 15000) + 5, `${mean(sh, 5000, 15000).toFixed(1)} vs ${mean(dp, 5000, 15000).toFixed(1)} dB`); }
{ const S = V(B.barrier), P = epProvider(epEnvOf(S)), towed = sonar(ENG_SENSORS.towed, 'passive', 150);
  const shelf = P.getAt(towed, 300, -30 * ENG_NM, 0, 0, 5000);
  ok('shallow water: a target below the seabed on the 250 m shelf is invalid (-99)', Array.from(shelf.se).slice(0, 20).every(v => v === -99));
  const sh = P.getAt(towed, 100, -30 * ENG_NM, 0, 0, 5000), dp = P.getAt(towed, 100, 20 * ENG_NM, 0, 0, 5000);
  ok('shallow water: shelf and deep-water curves differ (bottom-limited propagation)', !same(sh, dp) && Math.abs(mean(sh, 3000, 15000) - mean(dp, 3000, 15000)) > 1, `shelf ${mean(sh, 3000, 15000).toFixed(1)} dB, deep ${mean(dp, 3000, 15000).toFixed(1)} dB`); }
// ---- pruning bound ----
{ let worst = Infinity, where = '';
  for (const [preset, depth, f, zs] of [['midlatSummer', 4500, 200, 150], ['midlatSummer', 4500, 3000, 6], ['midlatWinter', 250, 1000, 100], ['tropical', 4200, 5000, 150], ['midlatWinter', 3000, 7000, 90]]) {
    const S = V({ ...B.convoy, oceanPreset: preset, area: { terrain: { type: 'flat', depth }, features: [] } }), env = epEnvOf(S), rmax = 30000;
    const F = epComputeField(env, { ...DEFAULT_BATHY, type: 'flat', depth }, rmax, f, zs, 30, null, false);
    for (let r = 50; r < rmax - 200; r += 100) for (let z = 5; z < Math.min(depth, EP_KEEP_Z_M - 30); z += 10) { const d = Math.min(sampleTL(F, r, z), sampleTL(F, r, z, 'TLb')) - epTLLowerBound(r, f); if (d < worst) { worst = d; where = `${preset} ${f} Hz zs ${zs} m, r ${r} m, z ${z} m`; } }
  }
  ok('pruning bound: no computed TL (omni or beam) falls below epTLLowerBound', worst >= 0, `closest ${worst.toFixed(1)} dB at ${where}`); }
{ // pruning is exact: the same run with the bound switched off gives identical events
  const s = { ...B.datum, durationS: 2400 }, a = engCreateWorld(s, 3, { snapEvery: Infinity }); engStep(a, 2401);
  const b = engCreateWorld(s, 3, { snapEvery: Infinity }); const keep = b.provider.seUpper; b.provider = { ...b.provider, seUpper: undefined }; engStep(b, 2401); void keep;
  ok('pruning bound is exact: a 40 min datum run with and without it tells the same story', JSON.stringify(a.events) === JSON.stringify(b.events), `${a.events.length} events`); }
// ---- environment validation ----
{ const d = epCleanEnvironment({});
  ok('environment: absent = default deep water (60 m mixed layer), flat 4000 m, no features', d.ocean.mixedLayerDepth === 60 && d.area.terrain.type === 'flat' && d.area.terrain.depth === 4000 && d.area.features.length === 0 && d.oceanPreset === 'engageDefault' && d.warnings.length === 0);
  const p = epCleanEnvironment({ oceanPreset: 'tropical' });
  ok('environment: an ocean preset key gives that water', p.ocean.surfaceTemp === 29 && p.oceanPreset === 'tropical');
  const bad = epCleanEnvironment({ oceanPreset: 'nope', ocean: undefined, area: { terrain: { type: 'cliff', depth: -5 }, features: [{ id: 'x', type: 'front' }] }, bottom: { type: 'lava' } });
  ok('environment: bad values are replaced or clamped with warnings', bad.area.terrain.type === 'flat' && bad.area.terrain.depth === 10 && bad.area.features.length === 0 && bad.bottom.type === DEFAULT_BATHY.bottomType && bad.warnings.length >= 3, bad.warnings.join(' | '));
  const S = V(B.barrier), again = V(JSON.parse(JSON.stringify(S)));
  ok('environment: a validated scenario round-trips unchanged (scenario file v8 custom section)', JSON.stringify([S.ocean, S.area, S.bottom, S.oceanPreset]) === JSON.stringify([again.ocean, again.area, again.bottom, again.oceanPreset]));
  const old = { ...B.convoy }; delete old.ocean; delete old.oceanPreset; delete old.area; delete old.bottom;
  ok('environment: an old engagement section without one still loads (default water)', engValidateScenario(old).errors.length === 0 && V(old).area.terrain.depth === 4000);
  ok('built-ins: each has its own water, terrain and (convoy, barrier, twoSubs) a front or eddy', ['convoy', 'barrier', 'datum', 'twoSubs'].every(id => V(B[id]).oceanPreset !== 'engageDefault') && V(B.convoy).area.features[0].type === 'front' && V(B.barrier).area.terrain.type === 'slope' && V(B.datum).area.terrain.type === 'seamount' && V(B.twoSubs).area.features[0].type === 'eddy'); }
// ---- full physics in the engine: geometry matters ----
{ const w = engCreateWorld('convoy', 1, { snapEvery: Infinity }), esc = { cls: 'frigate', speed: 10 * 0.5144, course: 0 }, sub = { id: 's', cls: 'submarineDiesel', speed: 6 * 0.5144, course: 180, z: 150, radiatedDB: 125, tsDB: 10 };
  const n = esPairSE(w, esc, ENG_SENSORS.towed, 150, 0, 0, { ...sub, x: 0, y: 8000 }, 'passive'), e = esPairSE(w, esc, ENG_SENSORS.towed, 150, 0, 0, { ...sub, x: 8000, y: 0 }, 'passive');
  ok('engine: full-physics signal excess depends on the bearing (front to the north, none east)', n && e && Math.abs(n.se - e.se) > 0.01 && n.curve !== e.curve, `N ${n && n.se.toFixed(1)} dB, E ${e && e.se.toFixed(1)} dB`); }
// ---- Section view hook ----
{ const w = engCreateWorld('barrier', 2, { snapEvery: Infinity }); engStep(w, 1800);
  const s = engSectionSetup(w, 'esc1', 90), sub = engSectionSetup(w, 'sub1', 270), none = engSectionSetup(w, 'nobody', 0);
  ok('section hook: unknown unit gives null', none === null);
  ok('section hook: position, bearing, terrain profile and the water at the unit with features blended', s.x === w.byId.esc1.x && s.bearingDeg === 90 && s.terrainProfile.depths.length > 100 && s.waterDepthM > 0 && s.oceanHere && Number.isFinite(s.oceanHere.surfaceTemp) && s.area.features.length === 1, `water ${s.waterDepthM.toFixed(0)} m, surface ${s.oceanHere.surfaceTemp.toFixed(2)} C`);
  ok('section hook: the front along the bearing is given as a range-dependent water (or null when it does not reach)', s.rangeDep === null || (s.rangeDep.mode === 'sampled' && s.rangeDep.w.length > 1));
  ok('section hook: every sensor of the unit with f, B, DI, SL, depth, beamV and modes', s.sensors.length === 2 && s.sensors.every(q => [q.f, q.B, q.DI, q.SL, q.depth, q.beamV].every(Number.isFinite) && q.modes.length) && s.sensors.find(q => q.key === 'vds').modes.join() === 'passive,active');
  ok('section hook: own depth for a submarine, 0 for a ship; seabed limits towed depths', sub.ownDepthM === w.byId.sub1.z && s.ownDepthM === 0 && s.sensors.every(q => q.depth <= s.waterDepthM - 15 + 1e-9));
  const P = w.pictures.blue; P.contacts.push({ id: 'Cx', side: 'blue', cls: 'probable', state: 'held', depthEst: 180 });
  const c = engSectionSetup(w, 'esc1', 90, { contactId: 'Cx' });
  ok('section hook: target depth from the contact\'s depth estimate when a contact is given, doctrine depth otherwise', c.targetDepthM === 180 && c.targetDepthFrom === 'contact' && (P.contacts.push({ id: 'Cy', side: 'blue', cls: 'possible', state: 'held' }), engSectionSetup(w, 'esc1', 90, { contactId: 'Cy' }).targetDepthFrom === 'doctrine') && s.targetDepthM === null);
  ok('section hook: pure (the world is unchanged)', (() => { const before = JSON.stringify([w.t, w.events.length, w.byId.esc1.x]); engSectionSetup(w, 'esc1', 45); return JSON.stringify([w.t, w.events.length, w.byId.esc1.x]) === before; })()); }
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
