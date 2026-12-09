import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const defaults = { sonar: { depth: 100, f: 1000, preset: 'vds' }, target: { depth: 150, marker: null }, noise: { wind: 5 }, reverb: { enabled: true }, det: { mode: 'theory' },
  ocean: { surfaceTemp: 18, mode: 'parametric', nodes: [], features: [{ enabled: false, depth: 250 }, { enabled: false, depth: 600 }] }, bathy: { type: 'flat', depth: 3000 }, rangeDep: { enabled: false, mode: 'front', center: 27432, far: { surfaceTemp: 12, preset: 'midlatWinter' } }, view: { rmax: 60, layer: 'tl' }, _bottom0: 3000 };
const s = JSON.parse(JSON.stringify(defaults)); s.sonar.depth = 40; s.ocean.mode = 'points'; s.ocean.nodes = [{ z: 0, T: 20, S: 35 }, { z: 500, T: 8, S: 34.9 }, { z: 3000, T: 3, S: 34.8 }]; s.ocean.features[1].enabled = true; s.target.marker = { r: 1, z: 2 };
const txt = serializeScenario(s, 'test');
const r = parseScenario(txt, defaults);
ok('Round trip keeps edits', r.state.sonar.depth === 40 && r.state.ocean.nodes.length === 3 && r.state.ocean.features[1].enabled === true && r.state.ocean.mode === 'points');
ok('Round trip has no warnings, keeps name', r.warnings.length === 0 && r.name === 'test', JSON.stringify(r.warnings));
ok('Marker and underscore fields are not saved', !txt.includes('marker') && !txt.includes('_bottom0'));
ok('Not JSON is rejected', !!parseScenario('{oops', defaults).error);
ok('Wrong format is rejected', !!parseScenario('{"format":"x","version":1,"state":{}}', defaults).error);
ok('Newer version is rejected', /newer/.test(parseScenario('{"format":"sonar-tda-scenario","version":99,"state":{}}', defaults).error));
const bad = JSON.stringify({ format: 'sonar-tda-scenario', version: 1, state: { sonar: { depth: 'deep', f: 2000, extra: 1 }, ocean: { nodes: [{ z: 1 }] } } });
const rb = parseScenario(bad, defaults);
ok('Bad types keep defaults and warn', rb.state.sonar.depth === 100 && rb.state.sonar.f === 2000 && rb.warnings.length >= 3, rb.warnings.join(' | '));
ok('Missing sections fall back to defaults', rb.state.bathy.depth === 3000);
ok('NaN/Infinity numbers are rejected', parseScenario('{"format":"sonar-tda-scenario","version":1,"state":{"sonar":{"depth":1e999}}}', defaults).state.sonar.depth === 100);
{ // v1 -> v2 migration: rmax km -> m
  const v1 = JSON.stringify({ format: 'sonar-tda-scenario', version: 1, state: { view: { rmax: 80 }, sonar: { depth: 60 } } });
  const m = parseScenario(v1, defaults);
  ok('v1 file migrates rmax from km to metres', m.state.view.rmax === 80000 && m.state.sonar.depth === 60 && m.warnings.some(w => /Upgraded/.test(w)), m.state.view.rmax);
  const v2 = JSON.stringify({ format: 'sonar-tda-scenario', version: 2, state: { view: { rmax: 80000 } } });
  ok('v2 file keeps metres untouched', parseScenario(v2, defaults).state.view.rmax === 80000);
}
{ // range-dependence section round trip, and an older (v2) file without it loads cleanly
  const s2 = JSON.parse(JSON.stringify(defaults)); s2.rangeDep.enabled = true; s2.rangeDep.mode = 'eddy'; s2.rangeDep.far.surfaceTemp = 25;
  const r2 = parseScenario(serializeScenario(s2, 'rd'), defaults);
  ok('rangeDep round trip', r2.state.rangeDep.enabled === true && r2.state.rangeDep.mode === 'eddy' && r2.state.rangeDep.far.surfaceTemp === 25 && r2.warnings.length === 0, JSON.stringify(r2.warnings));
  const old = JSON.stringify({ format: 'sonar-tda-scenario', version: 2, state: { sonar: { depth: 70 } } });
  const r3 = parseScenario(old, defaults);
  ok('A v2 file without rangeDep loads with defaults and no warnings', r3.state.sonar.depth === 70 && r3.state.rangeDep.enabled === false && r3.warnings.length === 0, JSON.stringify(r3.warnings));
}
// ---- lab section (v5)
{ const withLab = JSON.parse(JSON.stringify(defaults)); withLab.lab = { seeker: { f: 9000, B: 1000, DI: 22, SL: 190, beamH: 50, beamV: 30 }, decoy: { TS: 35, life: 300 }, evasion: { name: 'zigzag', kn: 20, offDeg: 60, legSec: 90, auto: true }, seeds: 7, tEnd: 1800, script: [{ t: 0, kind: 'torp', from: 'own', bearing: 90, pattern: 'snake' }, { t: 60, kind: 'decoy', from: 'tgt1', TS: 35, life: 300 }] };
  const d2 = JSON.parse(JSON.stringify(defaults)); d2.lab = { seeker: {}, decoy: {}, evasion: {}, seeds: 20, tEnd: 3600, script: [] };
  const txt2 = serializeScenario(withLab, 'lab'), r2 = parseScenario(txt2, d2);
  ok('Lab section round trips (seeker, decoy, evasion, seeds, script)', r2.state.lab.seeker.f === 9000 && r2.state.lab.decoy.TS === 35 && r2.state.lab.evasion.name === 'zigzag' && r2.state.lab.evasion.auto === true && r2.state.lab.seeds === 7 && r2.state.lab.tEnd === 1800 && r2.state.lab.script.length === 2 && r2.state.lab.script[1].kind === 'decoy', JSON.stringify(r2.state.lab).slice(0, 200));
  ok('Lab round trip has no warnings', r2.warnings.length === 0, JSON.stringify(r2.warnings));
  const hostile = JSON.stringify({ format: 'sonar-tda-scenario', version: 5, state: { lab: { seeker: { f: 'x', SL: 9999 }, evasion: { name: 'rm -rf', kn: 1e9 }, seeds: 99999, tEnd: -5, script: [{ t: -1, kind: 'torp', from: 'a', bearing: 0 }, { t: 0, kind: 'torp', from: 'own', bearing: 10 }, 'junk', null, { t: 0, kind: 'decoy', from: 'own' }] } } });
  const r3b = parseScenario(hostile, d2), L = r3b.state.lab;
  ok('Hostile lab values are cleaned: clamped, unknown rule dropped, bad actions removed with a warning', L.seeker.SL === 250 && L.evasion.name === 'none' && L.evasion.kn === 60 && L.seeds === 200 && L.tEnd === 60 && L.script.length === 2 && r3b.warnings.some(w => /Lab script/.test(w)), JSON.stringify([L, r3b.warnings]).slice(0, 300));
  const old = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 4, state: {} }), d2); ok('A v4 file without a lab loads with the default lab and no warnings', old.state.lab.script.length === 0 && old.warnings.length === 0, JSON.stringify(old.warnings));
  const notObj = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 5, state: { lab: [1, 2] } }), d2); ok('A lab section of the wrong type is ignored with a warning', notObj.state.lab.script.length === 0 && notObj.warnings.some(w => /lab/i.test(w)));
  const many = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 5, state: { lab: { script: Array.from({ length: 80 }, (_, i) => ({ t: i, kind: 'torp', from: 'own', bearing: 0 })) } } }), d2); ok('Script is capped at 40 actions', many.state.lab.script.length === 40);
}
// ---- map fronts and eddies (v6): area.features validated by cleanFeatures
{ const dA = JSON.parse(JSON.stringify(defaults)); dA.area = { sizeM: 222240, lat0: 0, lon0: 0, terrain: { type: 'flat', depth: 3000, shallowDepth: 200, bearing: 0, smWidth: 9000, smHeight: 0 }, features: [] };
  const sA = JSON.parse(JSON.stringify(dA)); sA.area.features = [{ id: 'f1', type: 'eddy', name: 'Warm ring', x: 10000, y: -5000, preset: 'warmRing', strength: 1.3, radius: 40000, kind: 'warm' }, { id: 'f2', type: 'front', name: 'North wall', x: 0, y: 20000, preset: 'wbcFront', strength: 0.8, bearing: 70, width: 30000 }];
  const tA = serializeScenario(sA, 'feat'), rA = parseScenario(tA, dA), F = rA.state.area.features;
  ok('Scenario file format is version 11', JSON.parse(tA).version === 11);
  ok('Fronts and eddies round trip (type, place, preset, strength, size, bearing)', F.length === 2 && F[0].type === 'eddy' && F[0].x === 10000 && F[0].strength === 1.3 && F[0].radius === 40000 && F[0].kind === 'warm' && F[1].type === 'front' && F[1].bearing === 70 && F[1].width === 30000 && F[1].preset === 'wbcFront' && F[1].name === 'North wall', JSON.stringify(F));
  ok('Feature round trip has no warnings', rA.warnings.length === 0, JSON.stringify(rA.warnings));
  const v5 = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 5, state: { area: { sizeM: 222240 } } }), dA);
  ok('A v5 file loads with no features and no warnings', Array.isArray(v5.state.area.features) && v5.state.area.features.length === 0 && v5.warnings.length === 0, JSON.stringify(v5.warnings));
  const junk = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 6, state: { area: { features: [{ id: 'a', type: 'eddy', x: 0, y: 0, radius: 1e9 }, { id: 'a', type: 'eddy', x: 0, y: 0, radius: 5000 }, { id: 'b', type: 'blob', x: 0, y: 0 }, { id: 'c', type: 'front', x: 9e9, y: 0, bearing: 400, width: 10000, preset: 'warmRing' }, { id: 'd', type: 'eddy', x: 0, y: 0, radius: 9000 }, { id: 'e', type: 'eddy', x: 0, y: 0, radius: 9000 }, { id: 'g', type: 'eddy', x: 0, y: 0, radius: 9000 }] } } }), dA);
  const J = junk.state.area.features;
  ok('Bad features are dropped or clamped with warnings (duplicate id, unknown type, size, place, preset, max 4)', J.length === 4 && J[0].radius === 300000 && J[1].id === 'c' && J[1].x === 111120 && J[1].bearing === 40 && J[1].preset === 'wbcFront' && junk.warnings.length >= 5, JSON.stringify([J, junk.warnings]));
  const notList = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 6, state: { area: { features: 'warm' } } }), dA);
  ok('A features entry that is not a list is ignored with one warning', notList.state.area.features.length === 0 && notList.warnings.length === 1 && /features/.test(notList.warnings[0]), JSON.stringify(notList.warnings));
}
// ---- planner section: since v61 only the new Planner's link for Play it out; a classic-planner problem (v7-v60) is dropped silently
{ const dP = JSON.parse(JSON.stringify(defaults)); dP.planner = null;
  const old = { format: 'sonar-tda-scenario', version: 10, state: { planner: { problem: { mission: { type: 'barrier', gap: { width: 30000 } } }, include: { esc2: false }, effort: 'fast', hvuId: 'own', chosen: { label: 'B' } } } };
  const r = parseScenario(JSON.stringify(old), dP);
  ok('A classic planner section loads without warnings; only the HVU link is kept', r.warnings.length === 0 && r.state.planner && r.state.planner.hvuId === 'own' && !('problem' in r.state.planner), JSON.stringify(r.warnings));
  const only = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 7, state: { planner: { problem: { mission: { type: 'raid' } } } } }), dP);
  ok('A classic planner section with nothing to keep is dropped silently', only.state.planner === null && only.warnings.length === 0, JSON.stringify(only.warnings));
  const sL = JSON.parse(JSON.stringify(dP)); sL.planner = { hvuId: null, barrier: { a: { x: 0, y: 0 }, b: { x: 9000, y: 0 }, speedKn: 5, depthM: 120 }, area: null, prosecute: null };
  const rL = parseScenario(serializeScenario(sL, 'link'), dP);
  ok('The Planner link (barrier for Play it out) round trips', rL.warnings.length === 0 && rL.state.planner.barrier.b.x === 9000, JSON.stringify(rL.warnings));
  const r6 = parseScenario(JSON.stringify({ format: 'sonar-tda-scenario', version: 6, state: {} }), dP);
  ok('A v6 file without a planner section loads with none and no warnings', r6.state.planner === null && r6.warnings.length === 0);
}
console.log(fails ? fails + ' FAILED' : 'All scenario tests passed'); process.exit(fails ? 1 : 0);
