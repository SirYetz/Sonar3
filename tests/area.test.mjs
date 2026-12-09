import { newPlatform, canRemove, canAdd, withKind, defaultZ, MAX_PLATFORMS, FT_M } from '../src/sim/area.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, terrainDepth, pairRangeBearing, latLonOf, localOf, advance, platformProblems, inArea, NM_M } from '../src/sim/area.js';
import { serializeScenario, parseScenario, SECTIONS, SCENARIO_VERSION } from '../src/ui/scenario.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const A = clone(DEFAULT_AREA);
ok('Flat terrain is constant', terrainDepth(A, 0, 0) === 3000 && terrainDepth(A, 40 * NM_M, -30 * NM_M) === 3000);
{ const S = { ...clone(A), terrain: { ...A.terrain, type: 'slope', bearing: 90, start: -10 * NM_M, end: 10 * NM_M, shallowDepth: 200, depth: 3000 } };
  ok('Slope: shallow end west, deep end east, linear between', terrainDepth(S, -20 * NM_M, 5) === 200 && terrainDepth(S, 20 * NM_M, 5) === 3000 && near(terrainDepth(S, 0, 0), 1600, 1e-6));
  ok('Slope bearing 90: depth independent of y', near(terrainDepth(S, 3000, -50000), terrainDepth(S, 3000, 50000), 1e-6));
  const R = { ...S, terrain: { ...S.terrain, bearing: 0 } };
  ok('Slope bearing 0 (deepens northward): depth independent of x, increases with y', terrainDepth(R, -40000, 5000) === terrainDepth(R, 40000, 5000) && terrainDepth(R, 0, 9000) > terrainDepth(R, 0, 1000)); }
{ const M = { ...clone(A), terrain: { ...A.terrain, type: 'seamount', smX: 10000, smY: -5000, smHeight: 2000, smWidth: 4000 } };
  ok('Seamount: peak at its centre, base far away, symmetric', near(terrainDepth(M, 10000, -5000), 1000, 1e-6) && near(terrainDepth(M, 10000 + 4000, -5000), terrainDepth(M, 10000, -5000 + 4000), 1e-6) && terrainDepth(M, 90000, 90000) > 2999.9);
  ok('Seamount never shallower than 5 m', terrainDepth({ ...M, terrain: { ...M.terrain, smHeight: 9000 } }, 10000, -5000) === 5); }
{ const p = latLonOf(A, { x: 12345, y: -23456 }), q = localOf(A, p.lat, p.lon);
  ok('Local <-> lat/lon round trip within 1 mm', near(q.x, 12345, 1e-3) && near(q.y, -23456, 1e-3)); }
{ const o = pairRangeBearing(A, { x: 0, y: 0 }, { x: 0, y: 60 * NM_M });
  ok('Range/bearing: 60 nm due north is 60 nm, bearing 000', near(o.range / NM_M, 60, 0.01) && (near(o.bearing, 0, 1e-6) || near(o.bearing, 360, 1e-6)), `${(o.range / NM_M).toFixed(3)} nm ${o.bearing.toFixed(3)}`);
  const e = pairRangeBearing(A, { x: 0, y: 0 }, { x: 30 * NM_M, y: 0 }); ok('Due east 30 nm from the centre: bearing 090, 30 nm', near(e.range / NM_M, 30, 0.01) && near(e.bearing, 90, 1e-6));
  const b = pairRangeBearing(A, { x: -20 * NM_M, y: 10 * NM_M }, { x: 25 * NM_M, y: -15 * NM_M }), c = pairRangeBearing(A, { x: 25 * NM_M, y: -15 * NM_M }, { x: -20 * NM_M, y: 10 * NM_M });
  ok('Range is symmetric; back bearing consistent', near(b.range, c.range, 1e-6) && near(((b.back - c.bearing + 540) % 360) - 180, 0, 1e-6)); }
{ const p = advance({ x: 0, y: 0, course: 90, speed: 10 }, 100); ok('Advance: 10 m/s east for 100 s = 1000 m east', near(p.x, 1000, 1e-9) && near(p.y, 0, 1e-9));
  const n = advance({ x: 0, y: 0, course: 0, speed: 5 }, 60); ok('Advance north', near(n.y, 300, 1e-9) && near(n.x, 0, 1e-9)); }
{ const own = DEFAULT_PLATFORMS[0], sub = DEFAULT_PLATFORMS[1];
  ok('Default platforms are valid', platformProblems(A, own).length === 0 && platformProblems(A, sub).length === 0);
  ok('Submarine above the surface is flagged', platformProblems(A, { ...sub, z: -5 }).length === 1);
  ok('Helicopter underwater is flagged; at 300 m altitude (z=-91) fine', platformProblems(A, { ...own, kind: 'helicopter', z: 10 }).length === 1 && platformProblems(A, { ...own, kind: 'helicopter', z: -91 }).length === 0);
  ok('Platform deeper than the seabed is flagged', platformProblems({ ...A, terrain: { ...A.terrain, depth: 100 } }, sub).length === 1);
  ok('Outside area flagged', platformProblems(A, { ...sub, x: 1e6 }).length === 1 && !inArea(A, 1e6, 0)); }
// scenario v4
const defaults = { sonar: { depth: 100 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS) };
ok('Scenario version is 11 and sections include area, platforms, sensorId, targetId, lab, planner, engagement, planner2 and engageOrders', SCENARIO_VERSION === 11 && SECTIONS.includes('planner2') && SECTIONS.includes('engageOrders') && SECTIONS.includes('sensorId') && SECTIONS.includes('targetId') && SECTIONS.includes('area') && SECTIONS.includes('platforms') && SECTIONS.includes('lab') && SECTIONS.includes('planner') && SECTIONS.includes('engagement'));
{ const s = clone(defaults); s.area.terrain.type = 'seamount'; s.area.terrain.smX = 5000; s.area.lat0 = 12.5; s.platforms.push({ id: 'heli1', name: 'Helo', side: 'blue', kind: 'helicopter', x: 1000, y: 2000, z: -91.4, course: 45, speed: 40 });
  const r = parseScenario(serializeScenario(s, 't'), defaults);
  ok('v4 round trip keeps area edits and a new platform', r.state.area.terrain.type === 'seamount' && r.state.area.lat0 === 12.5 && r.state.platforms.length === 3 && r.state.platforms[2].id === 'heli1' && r.warnings.length === 0, JSON.stringify(r.warnings)); }
{ const v3 = JSON.stringify({ format: 'sonar-tda-scenario', version: 3, state: { sonar: { depth: 60 } } }), r = parseScenario(v3, defaults);
  ok('A v3 file (no area/platforms) loads with defaults and no warnings', r.state.sonar.depth === 60 && r.state.platforms.length === 2 && r.state.area.terrain.type === 'flat' && r.warnings.length === 0, JSON.stringify(r.warnings)); }
{ const bad = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [{ id: 'a', side: 'blue', kind: 'ufo', x: 0, y: 0, z: 0, course: 0, speed: 0 }], area: { sizeM: 1, terrain: { type: 'lava', depth: 99999 } } } };
  const r = parseScenario(JSON.stringify(bad), defaults);
  ok('Invalid platform list is ignored (defaults kept) with a warning', r.state.platforms.length === 2 && r.warnings.some(w => /platform/.test(w)));
  ok('Out-of-range area values are clamped and unknown terrain falls back to flat', r.state.area.sizeM === 10 * NM_M && r.state.area.terrain.depth === 11000 && r.state.area.terrain.type === 'flat'); }
{ const dup = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [DEFAULT_PLATFORMS[0], DEFAULT_PLATFORMS[0]] } }; ok('Duplicate platform ids rejected', parseScenario(JSON.stringify(dup), defaults).warnings.some(w => /platform/.test(w))); }
{ const old = { format: 'sonar-tda-scenario', version: 3, state: { bathy: { type: 'flat', depth: 1200 } } }, r = parseScenario(JSON.stringify(old), { ...defaults, bathy: { type: 'flat', depth: 3000 } });
  ok('Old file with a flat seabed carries its water depth to the map terrain (no warning)', r.state.area.terrain.depth === 1200 && r.state.area.terrain.type === 'flat' && r.warnings.length === 0, JSON.stringify(r.warnings));
  const sl = { format: 'sonar-tda-scenario', version: 3, state: { bathy: { type: 'slope', depth: 3000 } } }, q = parseScenario(JSON.stringify(sl), { ...defaults, bathy: { type: 'flat', depth: 3000 } });
  ok('Old file with a sloping seabed warns that the shape was not applied', q.warnings.some(w => /slope seabed.*not applied/.test(w)) && q.state.area.terrain.type === 'flat'); }
{ const one = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [DEFAULT_PLATFORMS[0]] } }, r = parseScenario(JSON.stringify(one), defaults);
  ok('A platform list with fewer than 2 platforms is ignored (the plan needs own ship and contact)', r.state.platforms.length === 2 && r.warnings.some(w => /at least 2/.test(w)));
  const fast = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [DEFAULT_PLATFORMS[0], { ...DEFAULT_PLATFORMS[1], speed: -5 }] } }, f = parseScenario(JSON.stringify(fast), defaults);
  ok('Negative platform speed is clamped to 0', f.state.platforms[1].speed === 0); }
{ let pl = clone(DEFAULT_PLATFORMS); const n = newPlatform(pl, 'helicopter');
  ok('New platform: unique id, neutral, stationary, aircraft above the surface, inside the area', !pl.some(p => p.id === n.id) && n.side === 'neutral' && n.speed === 0 && n.z < 0 && inArea(A, n.x, n.y));
  pl.push(n); const m = newPlatform(pl); ok('Successive new platforms get distinct ids and positions', m.id !== n.id && (m.x !== n.x || m.y !== n.y));
  ok('Any unit can be removed (the former own ship too) while one is left; out-of-range indexes cannot', canRemove(pl, 0) && canRemove(pl, 1) && canRemove(pl, 2) && !canRemove(pl, 3) && !canRemove(pl, -1) && !canRemove([pl[0]], 0));
  ok('Add stops at the platform limit', canAdd(pl) && !canAdd(new Array(MAX_PLATFORMS).fill(0)));
  const s = withKind(pl[1], 'surface'), sub = withKind(pl[0], 'submarine'); ok('Changing kind resets depth/altitude sensibly', s.z === 0 && sub.z > 0 && defaultZ('fixedwing') < defaultZ('helicopter') && Math.abs(1500 / FT_M - 4921.26) < 0.01);
  ok('Default-kind platforms from the editor pass the platform checks', [ 'surface', 'submarine', 'helicopter', 'fixedwing', 'buoy' ].every(k => platformProblems(A, newPlatform([], k)).length === 0)); }
{ const wp = [{ x: 1000, y: 2000 }, { x: 3000, y: 2000, speed: 7 }], ok1 = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [DEFAULT_PLATFORMS[0], { ...DEFAULT_PLATFORMS[1], waypoints: wp }] } }, r = parseScenario(JSON.stringify(ok1), defaults);
  ok('Waypoints survive a save/load round trip', JSON.stringify(r.state.platforms[1].waypoints) === JSON.stringify(wp) && r.warnings.length === 0);
  const s2 = serializeScenario(r.state, 'w'); ok('Waypoints are written by serializeScenario', JSON.parse(s2).state.platforms[1].waypoints.length === 2);
  const badW = { ...ok1, state: { platforms: [DEFAULT_PLATFORMS[0], { ...DEFAULT_PLATFORMS[1], waypoints: [{ x: 'a', y: 1 }] }] } };
  ok('Invalid waypoints make the platform list ignored with a warning', parseScenario(JSON.stringify(badW), defaults).warnings.some(w => /platform/.test(w)));
  const many = { ...ok1, state: { platforms: [DEFAULT_PLATFORMS[0], { ...DEFAULT_PLATFORMS[1], waypoints: Array.from({ length: 40 }, () => ({ x: 0, y: 0 })) }] } };
  ok('More than 32 waypoints on one platform is rejected', parseScenario(JSON.stringify(many), defaults).warnings.some(w => /platform/.test(w))); }
{ const sn = { preset: 'dipping', depth: 60, f: 5000, B: 500, DI: 15, SL: 205, beamV: 30, tilt: 0 }, doc = { format: 'sonar-tda-scenario', version: 4, state: { platforms: [{ ...DEFAULT_PLATFORMS[0], sonar: { f: 1 } }, DEFAULT_PLATFORMS[1], { id: 'f', name: 'Frigate', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0, sonar: { ...sn, f: 1e9, depth: -3 } }] } }, r = parseScenario(JSON.stringify(doc), defaults);
  ok('A platform sonar is loaded, cleaned and clamped (frequency 20000 Hz, depth 0 m)', r.state.platforms[2].sonar.f === 20000 && r.state.platforms[2].sonar.depth === 0 && r.state.platforms[2].sonar.preset === 'dipping');
  ok('v4 file (migrated to v9): a sonar object on platform 0 is ignored; platform 0 takes the file\'s sonar section and becomes the sensor unit', r.state.platforms[0].sonar && r.state.platforms[0].sonar.f !== 1 && r.state.sensorId === r.state.platforms[0].id && r.state.targetId === r.state.platforms[1].id);
  ok('Sonar round trip through serializeScenario', JSON.parse(serializeScenario(r.state, 'x')).state.platforms[2].sonar.B === 500);
  const badS = { ...doc, state: { platforms: [DEFAULT_PLATFORMS[0], DEFAULT_PLATFORMS[1], { ...doc.state.platforms[2], sonar: 'loud' }] } };
  ok('A non-object sonar makes the platform list ignored with a warning', parseScenario(JSON.stringify(badS), defaults).warnings.some(w => /platform/.test(w))); }
console.log(fails ? fails + ' FAILED' : 'All area tests passed'); process.exit(fails ? 1 : 0);
