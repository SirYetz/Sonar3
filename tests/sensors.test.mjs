import { sonarFromPreset, cleanSonar, sensorList, contactsOf, pairList, resolveRoles, userSide, SONAR_LIMITS, SENSOR_PRESET_FOR_KIND } from '../src/sim/sensors.js';
import { SONAR_PRESETS } from '../src/physics/presets.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const mk = (id, side, kind, extra = {}) => ({ id, name: id, side, kind, x: 0, y: 0, z: 0, course: 0, speed: 0, ...extra });
const own = sonarFromPreset('vds');
ok('Preset gives a complete settings object', ['preset', 'depth', 'f', 'B', 'DI', 'SL', 'beamV', 'tilt'].every(k => k in own) && own.f === 1000 && own.depth === 100);
ok('Unknown preset falls back to VDS; passive presets have SL 0', sonarFromPreset('nope').preset === 'vds' && sonarFromPreset('towed').SL === 0 && sonarFromPreset('buoy').DI === 0);
{ const c = cleanSonar({ preset: 'x', depth: -5, f: 1e9, B: NaN, DI: 12, SL: 999, beamV: 1, tilt: 100 });
  ok('cleanSonar clamps every field and fills missing/non-finite ones from the preset', c.depth === 0 && c.f === 20000 && c.B === sonarFromPreset('vds').B && c.DI === 12 && c.SL === 250 && c.beamV === 3 && c.tilt === 60 && c.preset === 'vds');
  ok('cleanSonar rejects non-objects', cleanSonar(null) === null && cleanSonar(5) === null && cleanSonar('x') === null); }
{ const P = [mk('own', 'blue', 'surface', { sonar: own }), mk('c1', 'red', 'submarine'), mk('b1', 'blue', 'surface', { sonar: sonarFromPreset('dipping') }), mk('r2', 'red', 'surface'), mk('h', 'red', 'helicopter')];
  const ss = sensorList(P, 'own');
  ok('Sensors: every unit that carries a sonar, each with its own sonar object', ss.map(s => s.id).join() === 'own,b1' && ss[0].sonar === own && ss[1].sonar.f === 5000);
  ok('The sensor unit is listed first wherever it is in the list', sensorList(P, 'b1').map(s => s.id).join() === 'b1,own');
  ok('Contacts: the target unit plus hostile surface/sub (not aircraft)', contactsOf(P, ss[0], 'c1').map(c => c.id).join() === 'c1,r2');
  ok('Other sensors: every other-side surface ship or submarine, never itself or aircraft', contactsOf(P, ss[1], null).map(c => c.id).join() === 'c1,r2');
  const pl = pairList(P, 'own', 'c1');
  ok('Pair list: sensor-major, ids sensor>contact, names include the sensor when there are several', pl.map(x => x.id).join() === 'own>c1,own>r2,b1>c1,b1>r2' && pl[2].name === 'b1 > c1');
  ok('With a single sensor, pair names are just the contact names', pairList(P.slice(0, 2), 'own', 'c1')[0].name === 'c1');
  const red = [mk('own', 'blue', 'surface', { sonar: own }), mk('c1', 'red', 'submarine'), mk('rs', 'red', 'submarine', { sonar: sonarFromPreset('subBow') })];
  ok('A red sensor detects blue platforms and not its own side (the other red sub)', contactsOf(red, sensorList(red, 'own')[1], null).map(c => c.id).join() === 'own');
  ok('Every preset yields settings inside the limits', Object.keys(SONAR_PRESETS).every(k => { const s = sonarFromPreset(k); return Object.keys(SONAR_LIMITS).every(f => s[f] >= SONAR_LIMITS[f][0] && s[f] <= SONAR_LIMITS[f][1]); }));
  ok('Every kind has a default sonar preset that exists', ['surface', 'submarine', 'helicopter', 'fixedwing', 'buoy'].every(k => SONAR_PRESETS[SENSOR_PRESET_FOR_KIND[k]])); }
// sensor / target roles
{ const P = [mk('a', 'blue', 'surface', { sonar: own }), mk('b', 'red', 'submarine'), mk('c', 'blue', 'helicopter', { sonar: sonarFromPreset('dipping') })];
  let r = resolveRoles(P, 'a', 'b'); ok('Valid roles are kept', r.sensorId === 'a' && r.targetId === 'b' && r.notes.length === 0);
  r = resolveRoles(P, 'b', 'a'); ok('A sensor without a sonar falls back to the first unit with one; target equal to it is kept when different', r.sensorId === 'a' && r.targetId === null, JSON.stringify(r));
  const Q = P.slice(1); r = resolveRoles(Q, 'a', 'b'); ok('Deleting the sensor unit: the next unit with a sonar takes over, the target stays', r.sensorId === 'c' && r.targetId === 'b');
  const R = [mk('x', 'red', 'submarine'), mk('y', 'blue', 'surface')]; r = resolveRoles(R, 'gone', 'y', { ...own, f: 2500 });
  ok('No unit has a sonar: the first unit gets a copy of the section sonar and becomes the sensor', r.sensorId === 'x' && R[0].sonar && R[0].sonar.f === 2500 && r.targetId === 'y' && r.notes.length > 0);
  ok('A target that no longer exists is cleared (chosen bearing)', resolveRoles(P, 'a', 'zzz').targetId === null);
  ok('User side: the sensor unit\'s side, blue when it is neutral', userSide(P, 'a') === 'blue' && userSide([mk('n', 'neutral', 'surface')], 'n') === 'blue' && userSide([mk('r', 'red', 'surface')], 'r') === 'red'); }
console.log(fails ? fails + ' FAILED' : 'All sensors tests passed'); process.exit(fails ? 1 : 0);
