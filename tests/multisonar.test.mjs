// v92: several sonars per unit (sim/sensors.js), scenario round trip, engagement conversion.
import { unitSonars, sonarSelOf, useUnitSonar, addUnitSonar, removeUnitSonar, syncUnitSonars, sensorList, pairList, sonarFromPreset, sonarName, UNIT_MAX_SONARS } from '../src/sim/sensors.js';
let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' :: ' + (d ?? ''))); if (!c) fails++; };
const ship = () => ({ id: 'P1', name: 'Frigate', side: 'blue', kind: 'surface', x: 0, y: 0, z: 5, course: 0, speed: 5, sonar: sonarFromPreset('hullLF') });
{
  const p = ship(); ok('one sonar: list of one, no p.sonars', unitSonars(p).length === 1 && !p.sonars);
  const k = addUnitSonar(p, 'towed'); ok('add gives index 1 and keeps the hull in use', k === 1 && p.sonar.preset === 'hullLF' && sonarSelOf(p) === 0 && unitSonars(p)[1].preset === 'towed');
  const t = useUnitSonar(p, 1); ok('use the towed array: p.sonar is that object', t === p.sonar && p.sonar.preset === 'towed' && p.sonarSel === 1);
  p.sonar.depth = 333; ok('edits of p.sonar are edits of the list entry', unitSonars(p)[1].depth === 333);
  const q = JSON.parse(JSON.stringify(p)); q.sonar.depth = 444; ok('after a JSON copy p.sonar still wins for the one in use', unitSonars(q)[1].depth === 444);
  addUnitSonar(p, 'vds'); addUnitSonar(p, 'vds'); ok(`at most ${UNIT_MAX_SONARS}`, addUnitSonar(p, 'vds') === -1 && unitSonars(p).length === UNIT_MAX_SONARS);
  ok('remove an unused one keeps the one in use', removeUnitSonar(p, 3) && p.sonar.preset === 'towed' && unitSonars(p).length === 3);
  ok('remove the one in use: the first is used', removeUnitSonar(p, 1) && p.sonar.preset === 'hullLF' && sonarSelOf(p) === 0);
  removeUnitSonar(p, 1); ok('down to one: the list is dropped', !p.sonars && p.sonarSel === undefined && p.sonar.preset === 'hullLF');
  ok('the last sonar cannot be removed', !removeUnitSonar(p, 0));
  p.sonar.name = 'Bow'; ok('own name shown, else the preset label', sonarName(p.sonar) === 'Bow' && sonarName(sonarFromPreset('towed')) === 'Towed array (passive LF)');
  const u = ship(); delete u.sonar; u.sonars = [sonarFromPreset('towed')]; syncUnitSonars(u); ok('no p.sonar: the list goes', !u.sonars);
}
{
  const a = ship(); addUnitSonar(a, 'towed'); const b = { ...ship(), id: 'P2', name: 'Sub', side: 'red', kind: 'submarine' }; delete b.sonar;
  const L = sensorList([b, a], 'P1');
  ok('sensorList: one entry per sonar, the in-use one keeps the unit id', L.length === 2 && L[0].id === 'P1' && L[1].id === 'P1:2' && L[1].unitId === 'P1' && L[1].sonar.preset === 'towed');
  ok('names carry the sonar when a unit has several', /Frigate Towed array/.test(L[1].name));
  const pr = pairList([b, a], 'P1', 'P2'); ok('a pair per sonar, each with its own sonar', pr.length === 2 && pr[0].sonar.preset === 'hullLF' && pr[1].sonar.preset === 'towed' && pr[1].id === 'P1:2>P2');
  useUnitSonar(a, 1); const L2 = sensorList([a], 'P1'); ok('the one in use is listed first and has the unit id', L2[0].sonar.preset === 'towed' && L2[0].id === 'P1');
}
{
  const { serializeScenario, parseScenario } = await import('../src/ui/scenario.js');
  const defaults = { sonar: sonarFromPreset('hullLF'), platforms: [], sensorId: null, targetId: null };
  const a = ship(); addUnitSonar(a, 'towed'); useUnitSonar(a, 1); a.sonar.depth = 280; a.sonar.name = 'TA';
  const st = { sonar: a.sonar, platforms: [a, { ...ship(), id: 'P2', name: 'Sub', side: 'red', kind: 'submarine', sonar: undefined }], sensorId: 'P1', targetId: 'P2' };
  delete st.platforms[1].sonar;
  const r = parseScenario(serializeScenario(st, 't'), defaults);
  const p = r.state && r.state.platforms[0];
  ok('round trip keeps two sonars, the one in use and its settings', p && unitSonars(p).length === 2 && p.sonar.preset === 'towed' && p.sonar.depth === 280 && p.sonar.name === 'TA' && p.sonar === p.sonars[1], JSON.stringify(r.warnings));
  const bad = JSON.parse(serializeScenario(st, 't')); bad.state.platforms[0].sonars = 'x';
  const r2 = parseScenario(JSON.stringify(bad), defaults); ok('a bad sonar list is ignored with a warning; the sonar in use stays', r2.state.platforms[0].sonar.preset === 'towed' && !r2.state.platforms[0].sonars && r2.warnings.some(w => /sonar list/.test(w)));
}
{
  const { efsScenarioFromState } = await import('../src/sim/engageFromScenario.js');
  const { engValidateScenario } = await import('../src/sim/engageScenarios.js');
  const { engCreateWorld, runEngagement } = await import('../src/sim/engage.js');
  const { parseScenario } = await import('../src/ui/scenario.js');
  const { DEMO_SCENARIOS } = await import('../src/ui/demos.js');
  const { DEFAULT_OCEAN, DEFAULT_BATHY } = await import('../src/physics/environment.js');
  const { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } = await import('../src/sim/area.js');
  const clone = o => JSON.parse(JSON.stringify(o));
  const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
  const d = DEMO_SCENARIOS[0], st = parseScenario(JSON.stringify(d.build()), defaults).state;
  const ship = st.platforms.find(p => p.side === 'blue' && p.kind === 'surface' && p.sonar && (!p.cls || p.cls !== 'merchant')), sub = st.platforms.find(p => p.side === 'red' && p.kind === 'submarine');
  ok('demo has a blue warship and a red submarine', !!ship && !!sub);
  if (ship && sub) {
    ship.sonar = sonarFromPreset('hullLF'); delete ship.sonars; addUnitSonar(ship, 'towed'); unitSonars(ship)[1].depth = 300; unitSonars(ship)[1].f = 150;
    if (!sub.sonar) sub.sonar = sonarFromPreset('subBow'); addUnitSonar(sub, 'towed'); unitSonars(sub)[1].depth = 220;
    const r = efsScenarioFromState(st), v = engValidateScenario(r.scenario), S = v.scenario;
    const es = S.platforms.find(p => p.id === ship.id), eb = S.platforms.find(p => p.id === sub.id);
    ok('engagement: the ship gets hull and its towed array (not just the sonar in use)', es && es.sensors.join() === 'hull,towed', es && es.sensors.join());
    ok('engagement: the towed array keeps the depth and frequency set on the unit', es && es.plan && es.plan.sensors.towed && es.plan.sensors.towed.depthM === 300 && es.plan.sensors.towed.freqHz === 150, JSON.stringify(es && es.plan));
    ok('engagement: a submarine with a towed array gets it too', eb && eb.sensors.includes('towed') && eb.plan && eb.plan.sensors.towed.depthM === 220, eb && JSON.stringify(eb.sensors));
    let res = null, err = ''; try { res = runEngagement(S, 3, { maxT: 1800 }); } catch (e) { err = String(e && e.stack || e).slice(0, 300); }
    ok('engagement with several sonars per unit runs', !!res && !err, err);
  }
}
if (fails) process.exit(1); else console.log('All multisonar tests passed');
