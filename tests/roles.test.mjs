// No special units (scenario v9): v8 -> v9 migration, strict validation of sensorId / targetId, deleting the former own ship, demos.
// (v61: the classic planner's forces/apply checks went with the classic planner; tests/plannerui.test.mjs covers the new Planner.)
import { parseScenario, serializeScenario, SCENARIO_VERSION } from '../src/ui/scenario.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES, NM_M, canRemove, moveUnit } from '../src/sim/area.js';
import { resolveRoles, sonarFromPreset, sensorList } from '../src/sim/sensors.js';
import { contactList } from '../src/sim/detlog.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { DEFAULT_OCEAN } from '../src/physics/environment.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), KN = 1852 / 3600;
const defaults = { sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 }, target: { depth: 150 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId };
// ---- migration ----
{ const v8 = { format: 'sonar-tda-scenario', version: 8, state: { sonar: { preset: 'hullLF', depth: 7, f: 3500, B: 350, DI: 20, SL: 225, beamV: 20, tilt: 0 },
    platforms: [{ id: 'ownA', name: 'Own ship', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 5 }, { id: 'subB', name: 'Contact 1', side: 'red', kind: 'submarine', x: 9000, y: 0, z: 120, course: 0, speed: 2 }, { id: 'f3', name: 'F3', side: 'blue', kind: 'surface', x: 1, y: 2, z: 0, course: 0, speed: 0, sonar: sonarFromPreset('vds') }] } };
  const r = parseScenario(JSON.stringify(v8), defaults);
  ok('v8 -> v9: loads with no warnings', r.warnings.length === 0, JSON.stringify(r.warnings));
  ok('v8 -> v9: the sonar section becomes platforms[0].sonar', r.state.platforms[0].sonar && r.state.platforms[0].sonar.f === 3500 && r.state.platforms[0].sonar.depth === 7);
  ok('v8 -> v9: sensorId = platforms[0].id, targetId = platforms[1].id', r.state.sensorId === 'ownA' && r.state.targetId === 'subB');
  ok('v8 -> v9: the live sonar equals the sensor unit\'s sonar; other unit sonars kept', r.state.sonar.f === 3500 && r.state.platforms[2].sonar.f === 1000);
  const s9 = JSON.parse(serializeScenario(r.state, 'x')); ok('Saved as v11 with sensorId, targetId and the sonar on its unit', s9.version === 11 && SCENARIO_VERSION === 11 && s9.state.sensorId === 'ownA' && s9.state.targetId === 'subB' && s9.state.platforms[0].sonar.f === 3500);
  const back = parseScenario(JSON.stringify(s9), defaults); ok('v9 round trip: no warnings, roles and sonars kept', back.warnings.length === 0 && back.state.sensorId === 'ownA' && back.state.targetId === 'subB' && back.state.platforms[0].sonar.f === 3500, JSON.stringify(back.warnings)); }
{ const v1 = { format: 'sonar-tda-scenario', version: 3, state: { sonar: { depth: 60 } } }, r = parseScenario(JSON.stringify(v1), defaults);
  ok('Old file without platforms: default units, the file sonar on the default sensor unit, no warnings', r.warnings.length === 0 && r.state.sensorId === 'own' && r.state.platforms[0].sonar.depth === 60); }
// ---- strict validation of the new fields ----
{ const base = JSON.parse(serializeScenario({ ...defaults, sonar: defaults.platforms[0].sonar }, 'b'));
  const one = (patch) => parseScenario(JSON.stringify({ ...base, state: { ...base.state, ...patch } }), defaults);
  let r = one({ sensorId: 'nope' }); ok('v9: a sensorId naming no unit is ignored with a warning', r.warnings.some(w => /sensorId/.test(w)) && r.state.sensorId === 'own');
  r = one({ sensorId: 5 }); ok('v9: a non-string sensorId is ignored with a warning', r.warnings.some(w => /sensorId/.test(w)));
  r = one({ targetId: 'own' }); ok('v9: a targetId equal to the sensor is rejected (null) with a warning', r.warnings.some(w => /targetId/.test(w)) && r.state.targetId === null);
  r = one({ targetId: null }); ok('v9: targetId null (a chosen bearing) is valid', r.warnings.length === 0 && r.state.targetId === null, JSON.stringify(r.warnings));
  r = one({ sensorId: 'tgt1' }); ok('v9: a sensor unit without a sonar is replaced by a unit with one, with a warning', r.state.sensorId === 'own' && r.warnings.some(w => /no sonar/.test(w)));
  const s1 = { ...base, state: { ...base.state, platforms: [base.state.platforms[1]], sensorId: 'tgt1', targetId: null } }; r = parseScenario(JSON.stringify(s1), defaults);
  ok('v9: one unit is enough; with no sonar anywhere it is given the file sonar and becomes the sensor', r.state.platforms.length === 1 && r.state.sensorId === 'tgt1' && r.state.platforms[0].sonar && r.warnings.some(w => /no sonar/.test(w))); }
// ---- demos ----
const dDefaults = { ...clone(defaults), ocean: { ...clone(DEFAULT_OCEAN), preset: 'x', mode: 'parametric' }, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
for (const d of DEMO_SCENARIOS) { const doc = d.build(), r = parseScenario(JSON.stringify(doc), dDefaults); r.warnings = r.warnings.filter(w => !/unknown setting ocean\./.test(w)); /* the app's full defaults are checked in the browser (tools/demo_check.mjs) */
  ok(`Demo ${d.key}: a current document (v9; the gap, area box and prosecute demos v11 for their planner2 sections; no classic planner state) that loads with no warnings; sensor and target set, every blue ship has its own sonar`, (doc.version === 9 || (d.key === 'gap' && doc.version === 11 && r.state.planner2 && r.state.planner2.problem.mission === 'barrier') || (d.key === 'areabox' && doc.version === 11 && r.state.planner2 && r.state.planner2.problem.mission === 'area') || (d.key === 'prosecute' && doc.version === 11 && r.state.planner2 && r.state.planner2.problem.mission === 'prosecute')) && r.warnings.length === 0 && r.state.sensorId === 'own' && r.state.targetId === 'tgt1' && r.state.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p.cls !== 'merchant').every(p => p.sonar) && !(r.state.planner && r.state.planner.problem), JSON.stringify(r.warnings)); }
// ---- deleting / reordering ANY unit (the former own ship included) ----
{ const P = clone(DEFAULT_PLATFORMS); P.push({ id: 'h', name: 'Helo', side: 'blue', kind: 'helicopter', x: 0, y: 0, z: -150, course: 0, speed: 0, sonar: sonarFromPreset('dipping') });
  ok('The former own ship can be deleted', canRemove(P, 0)); P.splice(0, 1);
  const r = resolveRoles(P, 'own', 'tgt1'); ok('After deleting it the helicopter (next unit with a sonar) is the sensor and the submarine stays the target', r.sensorId === 'h' && r.targetId === 'tgt1');
  ok('Contacts now come from the new sensor unit', contactList(P, r.sensorId, r.targetId).map(c => c.id).join() === 'tgt1' && sensorList(P, r.sensorId)[0].id === 'h');
  const Q = clone(DEFAULT_PLATFORMS), j = moveUnit(Q, 0, 1); ok('Reorder: the former own ship moves down the list; ends are fixed', j === 1 && Q[1].id === 'own' && moveUnit(Q, 1, 1) === 1); }
// ---- Section follows the roles (app geometry uses these ids, not positions) ----
{ const P = clone(DEFAULT_PLATFORMS).reverse(); const r = resolveRoles(P, 'own', 'tgt1');
  ok('Section roles follow the ids whatever the list order', r.sensorId === 'own' && r.targetId === 'tgt1' && P[0].id === 'tgt1'); }
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
