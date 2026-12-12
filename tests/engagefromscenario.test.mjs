// The user's own scenario as a living engagement (sim/engageFromScenario.js efsScenarioFromState): every Scenario-tab demonstration converts,
// sides / classes / sensors / HVU / helicopter homes / planned buoys map as documented, the result validates, and runs deterministically.
import { efsScenarioFromState, EFS_DURATION_S } from '../src/sim/engageFromScenario.js';
import { engValidateScenario, ENG_NM } from '../src/sim/engageScenarios.js';
import { engCreateWorld, runEngagement } from '../src/sim/engage.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';
import { tgEncode } from '../src/sim/terraingrid.js';
import { terrainDepth } from '../src/sim/area.js';
import { engSectionSetup } from '../src/sim/engagePhysics.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o));
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
const stateOf = doc => parseScenario(JSON.stringify(doc), defaults).state;

for (const d of DEMO_SCENARIOS) {
  const st = stateOf(d.build()), r = efsScenarioFromState(st);
  ok(`${d.key}: converts without errors`, r.errors.length === 0, r.errors.join('; '));
  const v = engValidateScenario(r.scenario), S = v.scenario;
  ok(`${d.key}: validates (round trip keeps every unit)`, v.errors.length === 0 && S.platforms.length === st.platforms.filter(p => p.kind !== 'buoy').length, `${S.platforms.length}`);
  const sameSides = st.platforms.filter(p => p.kind !== 'buoy').every(p => { const q = S.platforms.find(x => x.id === p.id); return q && q.side === p.side && (!p.cls || q.cls === p.cls); });
  ok(`${d.key}: sides and classes kept`, sameSides);
  const sub = S.platforms.find(p => p.side === 'red');
  ok(`${d.key}: red submarine placed at its position and depth with bow/flank/intercept and heavyweights`, sub && sub.placed && sub.depthM === Math.round(st.platforms.find(p => p.id === sub.id).z) && sub.sensors.join() === 'subBow,subFlank,intercept' && sub.weapons.hwt > 0);
  const vdsShip = st.platforms.find(p => p.side === 'blue' && p.kind === 'surface' && p.sonar && p.sonar.preset === 'vds');
  if (vdsShip) ok(`${d.key}: a VDS ship gets hull + VDS`, S.platforms.find(p => p.id === vdsShip.id).sensors.join() === 'hull,vds');
  const helo = S.platforms.find(p => p.kind === 'helicopter');
  ok(`${d.key}: helicopter based on a blue warship with dipping sonar, torpedoes and buoys`, helo && S.platforms.some(p => p.id === helo.home && p.kind === 'surface' && p.cls !== 'merchant') && helo.sensors.join() === 'dip' && helo.weapons.lwt > 0 && helo.buoys.buoyP > 0);
  ok(`${d.key}: 4 h, SAU on the first POSSUB HIGH`, S.durationS === EFS_DURATION_S && S.script.some(e => e.when === 'firstProbable' && e.do === 'formSAU'));
  ok(`${d.key}: environment carried (ocean, terrain type, features)`, S.area.terrain.type === st.area.terrain.type && S.area.features.length === st.area.features.length && S.ocean.surfaceTemp === st.ocean.surfaceTemp);
}
{ const st = stateOf(DEMO_SCENARIOS.find(d => d.key === 'convoy').build()), r = efsScenarioFromState(st), S = engValidateScenario(r.scenario).scenario;
  ok('convoy demo: the Planner HVU is the engagement HVU, red wins only by sinking it', S.convoy && S.convoy.hvu === 'hvu' && S.victory.red === 'hvuSunk');
  ok('convoy demo: merchant carries no sonar', S.platforms.find(p => p.id === 'hvu').sensors.length === 0);
  // planned buoys (kind buoy) go into the water at T+0; waypoints of blue ships become routes; v95: a neutral ship is merchant traffic (stopped: a warning)
  const st2 = clone(st); st2.platforms.push({ id: 'pl_b1', name: 'Buoy 1', side: 'blue', kind: 'buoy', x: 5 * ENG_NM, y: 0, z: 90, course: 0, speed: 0, sonar: sonarFromPreset('buoy') }, { id: 'n1', name: 'Fisher', side: 'neutral', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0 });
  st2.platforms.find(p => p.id === 'dd2').waypoints = [{ x: 10 * ENG_NM, y: 0, speed: 8 }];
  const r2 = efsScenarioFromState(st2), W = engCreateWorld(r2.scenario, 5, { physics: 'fast', snapEvery: Infinity });
  ok('planned buoy is in the water at T+0, owned by the helicopter', W.buoys.length === 1 && W.buoys[0].type === 'buoyP' && W.byId[W.buoys[0].owner].kind === 'helicopter');
  ok('blue waypoints become the route', W.byId.dd2.waypoints.length === 1 && W.byId.dd2.waypoints[0].x === 10 * ENG_NM);
  ok('neutral ship becomes merchant traffic (v95)', W.byId.n1 && W.byId.n1.side === 'neutral' && W.byId.n1.cls === 'merchant' && !W.byId.n1.sensors.length && r2.warnings.some(w => /neutral ship stopped/.test(w)));
  const empty = efsScenarioFromState({ ...st, platforms: st.platforms.filter(p => p.side === 'blue') });
  ok('no red unit: an error the UI can show', empty.errors.some(e => /no red/.test(e)));
  // deterministic: same seed, same story
  const a = runEngagement(r.scenario, 11, { physics: 'fast', snapEvery: Infinity }), b = runEngagement(efsScenarioFromState(st).scenario, 11, { physics: 'fast', snapEvery: Infinity });
  ok('deterministic run (fast acoustics): same outcome and events', JSON.stringify(a.outcome) === JSON.stringify(b.outcome) && a.events.length === b.events.length && a.events.every((e, i) => e.text === b.events[i].text), `${a.outcome.winner} ${a.outcome.cause} at ${a.endTime} s, ${a.events.length} events`);
}
// gridded seabed (imported bathymetry): passes through engValidateScenario and drives the engagement's terrain
{ const st = stateOf(DEMO_SCENARIOS.find(d => d.key === 'convoy').build()), nx = 41, ny = 41, h = 100 * ENG_NM, dx = 2 * h / (nx - 1), depth = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) depth.push(Math.round(200 + 3800 * i / (nx - 1)));
  st.area.terrain = { ...st.area.terrain, type: 'grid', grid: tgEncode(depth, nx, ny, -h, -h, dx, dx, { source: { file: 'test.nc' } }) };
  const r = efsScenarioFromState(st), S = engValidateScenario(r.scenario).scenario;
  const pts = [[0, 0], [-30 * ENG_NM, 5 * ENG_NM], [40 * ENG_NM, -20 * ENG_NM]];
  ok('grid terrain passes through validation (no flat fallback)', r.errors.length === 0 && S.area.terrain.type === 'grid' && S.area.terrain.grid.hash === st.area.terrain.grid.hash && !r.warnings.some(w => /terrain/.test(w)), r.warnings.join('; '));
  ok('engagement water depth = the scenario grid depth', pts.every(([x, y]) => Math.abs(terrainDepth(S.area, x, y) - terrainDepth(st.area, x, y)) < 1e-9), pts.map(([x, y]) => terrainDepth(S.area, x, y).toFixed(0)).join());
  const W = engCreateWorld(r.scenario, 3, { physics: 'fast', snapEvery: Infinity }), u = W.byId.dd2, set = engSectionSetup(W, 'dd2', 90);
  ok('section setup samples the grid (water depth and profile)', Math.abs(set.waterDepthM - terrainDepth(st.area, u.x, u.y)) < 1e-9 && set.terrainProfile.depths[50] !== set.terrainProfile.depths[0], `${set.waterDepthM.toFixed(0)} m`);
  const bad = clone(st); bad.area.terrain.grid.data = 'xx'; const rb = efsScenarioFromState(bad), Sb = engValidateScenario(rb.scenario).scenario;
  ok('an invalid grid falls back to flat with a warning', Sb.area.terrain.type === 'flat' && rb.warnings.some(w => /gridded seabed/.test(w)), rb.warnings.join('; '));
}
// v67: per-threat goals of a custom mission (state.planner.threats) and added submarines for unmatched threats
{
  const { efsThreatGoal } = await import('../src/sim/engageFromScenario.js');
  const st = stateOf(DEMO_SCENARIOS[0].build()), subs = st.platforms.filter(p => p.side === 'red' && p.kind === 'submarine');
  const line = { a: { x: -20000, y: 30000 }, b: { x: 20000, y: 30000 } }, box = { x0: 10000, y0: 10000, x1: 40000, y1: 30000 };
  st.planner = { hvuId: null, barrier: null, area: null, prosecute: null, threats: [{ kind: 'barrier', ...line, goalNm: 8, speedKn: 7, depthM: 90 }, { kind: 'area', box, behaviour: 'loiter', speedKn: 3, depthM: 150, start: { x: 25000, y: 20000 }, cls: 'submarineNuclear' }, { kind: 'attack', speedKn: 6, depthM: 100, start: { x: -30000, y: -5000 } }] };
  const r = efsScenarioFromState(st), S = r.scenario, red = S.platforms.filter(p => p.side === 'red');
  ok('threats: no errors and the scenario validates', r.errors.length === 0, r.errors.join('; '));
  const s1 = red.find(p => p.id === subs[0].id);
  ok('threats: the first Scenario submarine plays threat 1 (crosses the line, goal 8 nm beyond it)', s1 && s1.transit && Math.abs(Math.abs(s1.transit.y - 30000) - 8 * ENG_NM) < 1 && s1.transit.speedKn === 7 && r.warnings.some(w => /plays Planner threat 1/.test(w)));
  const added = red.filter(p => !subs.some(q => q.id === p.id));
  ok(`threats: ${3 - subs.length} submarine(s) added at the threats' starts`, added.length === 3 - subs.length && r.warnings.some(w => /no red submarine in the Scenario for it/.test(w)));
  const t2 = subs.length >= 2 ? red.find(p => p.id === subs[1].id) : red.find(p => p.name === 'Threat 2');
  ok('threats: threat 2 loiters round the box corners (loop inside the box)', t2 && t2.transit && Array.isArray(t2.transit.loop) && t2.transit.loop.every(q => q.x > box.x0 && q.x < box.x1 && q.y > box.y0 && q.y < box.y1));
  const t3 = red.find(p => p.name === 'Threat 3') || (subs[2] && red.find(p => p.id === subs[2].id));
  ok('threats: an attack threat has no transit goal (red doctrine closes the HVU)', t3 && !t3.transit);
  ok('threats: an added threat keeps its class and depth', subs.length >= 2 || (t2.cls === 'submarineNuclear' && t2.depthM === 150 && t2.x === 25000));
  const S2 = efsScenarioFromState(st, { noThreats: true }).scenario;
  ok('threats: planner trials (noThreats) ignore them', S2.platforms.filter(p => p.side === 'red').length === subs.length && !S2.platforms.some(p => p.side === 'red' && p.transit && p.transit.speedKn === 7));
  const w1 = runEngagement(S, 5, { physics: 'fast', snapEvery: Infinity }), w2 = runEngagement(S, 5, { physics: 'fast', snapEvery: Infinity });
  ok('threats: runs and is deterministic', !!w1.outcome && JSON.stringify(w1.outcome) === JSON.stringify(w2.outcome) && w1.events.length === w2.events.length, `${w1.outcome && w1.outcome.winner} ${Math.round(w1.runtimeMs)} ms`);
  const e = efsThreatGoal({ kind: 'escape', datum: { x: 0, y: 0 }, courseDeg: 90, escapeNm: 10, speedKn: 5, depthM: 200 }, { x: 0, y: 0 });
  ok('efsThreatGoal: escape along the datum course to escape ring + 10 nm', Math.abs(e.x - 20 * ENG_NM) < 1 && Math.abs(e.y) < 1 && e.depthM === 200);
  ok('efsThreatGoal: attack and junk give null', efsThreatGoal({ kind: 'attack' }, { x: 0, y: 0 }) === null && efsThreatGoal(null, {}) === null && efsThreatGoal({ kind: 'barrier' }, { x: 0, y: 0 }) === null);
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
