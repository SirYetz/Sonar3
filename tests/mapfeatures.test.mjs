// v79: World map reference layers (data/mapfeatures.js over data/mapdata.js), the user's areas (parsing, cleaning, scenario round trip) and
// the "Every bearing" helpers (ui/secfan.js).
import { MPF_NAMES, MPF_INFO, mpfLines, mpfTileContours, mpfParseAreas, mpfCleanAreas, mpfInside, MPF_MAX_AREAS } from '../src/data/mapfeatures.js';
import { wmParse } from '../src/ui/worldmap.js';
import { sfnBearings, sfnNearest } from '../src/ui/secfan.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS } from '../src/sim/area.js';
import { BPK_LEVELS } from '../src/data/bathypack.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + i); } };
const clone = o => JSON.parse(JSON.stringify(o));
const has = (list, name) => list.some(q => q.name === name);
// names
ok('places: Sydney, Tokyo, Manila, Jakarta, Darwin, and Port Moresby', ['Sydney', 'Tokyo', 'Manila', 'Jakarta', 'Darwin', 'Port Moresby'].every(n => has(MPF_NAMES.places, n)), MPF_NAMES.places.length + ' places');
ok('ports included and marked', MPF_NAMES.places.filter(q => q.kind === 'port').length > 100);
ok('capitals marked (Canberra, Wellington, Beijing)', ['Canberra', 'Wellington', 'Beijing'].every(n => MPF_NAMES.places.some(q => q.name === n && q.kind === 'capital')));
ok('sea names: South China Sea, Coral Sea, Tasman Sea, Philippine Sea, East China Sea, Sea of Japan', ['South China Sea', 'Coral Sea', 'Tasman Sea', 'Philippine Sea', 'East China Sea', 'Sea of Japan'].every(n => has(MPF_NAMES.seas, n)), MPF_NAMES.seas.map(q => q.name).slice(0, 20).join());
ok('island names: Spratly Islands, Paracel Islands', ['Spratly Islands', 'Paracel Islands'].every(n => has(MPF_NAMES.regions, n)), MPF_NAMES.regions.filter(q => /Islands/.test(q.name)).slice(0, 10).map(q => q.name).join());
{ const s = MPF_NAMES.seas.find(q => q.name === 'Tasman Sea'); ok('Tasman Sea label lies between Australia and New Zealand', s && s.lon > 152 && s.lon < 172 && s.lat < -30 && s.lat > -48, JSON.stringify(s)); }
ok('provenance: Marine Regions CC BY 4.0 and Natural Earth', /CC BY 4\.0/.test(MPF_INFO.sources.zones) && /Natural Earth/.test(MPF_INFO.sources.names));
// lines
for (const k of ['12nm', '24nm', 'eez', 'joint', 'borders']) { const L = mpfLines(k); ok(`line layer ${k} decodes (${L.length} lines)`, L.length > (k === 'joint' ? 5 : 30) && L.every(l => l.length >= 2 && l.every(([x, y]) => x >= 55 && x <= 195 && y >= -56 && y <= 56))); }
{ // the Australian EEZ outer limit runs about 200 nm off Sydney: some EEZ line crosses 33.9 S between 154.5 and 156.5 E
  const L = mpfLines('eez'); const hit = L.some(l => l.some(([x, y], i) => i && (y + 33.9) * (l[i - 1][1] + 33.9) <= 0 && x > 154.5 && x < 156.8));
  ok('EEZ: Australia\'s 200 nm limit east of Sydney (about 155.9 E at 33.9 S)', hit); }
{ const L = mpfLines('12nm'); const hit = L.some(l => l.some(([x, y]) => Math.abs(y + 34) < 0.2 && x > 151.2 && x < 151.6)); ok('12 nm limit just off Sydney', hit); }
// contours
{ const L = BPK_LEVELS.m4, ti = Math.floor((157 - L.lon0) / (L.tile * L.step)), tj = Math.floor((-36 - L.lat0) / (L.tile * L.step)), C = mpfTileContours('m4', ti, tj);
  ok('contours: the Tasman tile has 200 m and 4000 m lines (segments in degrees inside the tile)', C[200].length > 0 && C[4000].length > 0 && C[200].every((v, i) => (i % 2 ? v >= -50 && v <= -20 : v >= 150 && v <= 162)), `${C[200].length} ${C[4000].length}`);
  ok('contours: cached', mpfTileContours('m4', ti, tj) === C); }
// areas
{ const gj = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'EAXA test' }, geometry: { type: 'Polygon', coordinates: [[[151, -34.5], [152.5, -34.5], [152.5, -36], [151, -36], [151, -34.5]]] } }, { type: 'Feature', properties: { name: 'Track' }, geometry: { type: 'LineString', coordinates: [[150, -30], [151, -31]] } }] });
  const r = mpfParseAreas(gj, wmParse); ok('GeoJSON: polygon (closing point dropped) and line', r.areas.length === 2 && r.areas[0].name === 'EAXA test' && r.areas[0].pts.length === 4 && r.areas[0].pts[0][0] === -34.5 && r.areas[1].line, JSON.stringify(r));
  ok('inside test: centre of the area in, Sydney out', mpfInside(r.areas[0], -35.2, 151.7) && !mpfInside(r.areas[0], -33.9, 151.2)); }
{ const kml = `<?xml version="1.0"?><kml><Document><Placemark><name><![CDATA[R405A]]></name><Polygon><outerBoundaryIs><LinearRing><coordinates>150.9,-34.6,0 151.9,-34.6,0 151.9,-35.4,0 150.9,-35.4,0 150.9,-34.6,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>`;
  const r = mpfParseAreas(kml, wmParse); ok('KML placemark with CDATA name', r.areas.length === 1 && r.areas[0].name === 'R405A' && r.areas[0].pts.length === 4 && r.areas[0].pts[1][1] === 151.9, JSON.stringify(r)); }
{ const txt = `# exercise area from a notice\nArea A, 34 30 S, 151 00 E\nArea A, 34 30 S, 152 30 E\nArea A, 36 00 S, 152 30 E\nArea A, 36 00 S, 151 00 E\n\n33 00.0 S 151 30.0 E\n33 00.0 S 152 00.0 E\n33 30.0 S 152 00.0 E\n`;
  const r = mpfParseAreas(txt, wmParse); ok('CSV / text: named block and an unnamed block, degrees and minutes', r.areas.length === 2 && r.areas[0].name === 'Area A' && r.areas[0].pts.length === 4 && Math.abs(r.areas[0].pts[0][0] + 34.5) < 1e-9 && r.areas[1].pts.length === 3 && Math.abs(r.areas[1].pts[0][1] - 151.5) < 1e-9, JSON.stringify(r.areas)); }
{ const r = mpfParseAreas('nonsense here', wmParse); ok('nothing found is said', !r.areas.length && /No areas/.test(r.warnings.join(' '))); }
{ const r = mpfCleanAreas([{ name: 'x', pts: [[1, 2], [3, 4]] }, { name: 'y', kind: 'submarine', pts: [[-34, 151], [-34, 152], [-35, 152]] }, 'junk']); ok('clean: too few points and junk dropped, kind kept', r.areas.length === 1 && r.areas[0].kind === 'submarine' && r.warnings.length === 2, JSON.stringify(r)); }
{ const many = Array.from({ length: MPF_MAX_AREAS + 5 }, (_, i) => ({ name: 'a' + i, pts: [[0, 0], [0, 1], [1, 1]] })); ok(`clean: at most ${MPF_MAX_AREAS} areas`, mpfCleanAreas(many).areas.length === MPF_MAX_AREAS); }
{ const defaults = { sonar: { depth: 100 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS) }, s = clone(defaults);
  s.area.mapAreas = [{ id: 'u1', name: 'EAXA', kind: 'exercise', pts: [[-34.5, 151], [-34.5, 152.5], [-36, 152.5]], line: false, note: '' }];
  const r = parseScenario(serializeScenario(s, 't'), defaults); ok('scenario file round trip keeps the map areas', r.state.area.mapAreas.length === 1 && r.state.area.mapAreas[0].name === 'EAXA' && r.state.area.mapAreas[0].pts[2][1] === 152.5, JSON.stringify(r.state.area.mapAreas));
  const old = JSON.parse(serializeScenario(defaults, 't')); delete old.state.area.mapAreas; const r2 = parseScenario(JSON.stringify(old), defaults); ok('older files load with no areas', Array.isArray(r2.state.area.mapAreas) && !r2.state.area.mapAreas.length); }
// every bearing
ok('bearings start at the Section bearing and go round evenly', JSON.stringify(sfnBearings(56.3, 4)) === JSON.stringify([56.3, 146.3, 236.3, 326.3]) && sfnBearings(0, 8).length === 8);
ok('nearest bearing wraps through north', sfnNearest([{ brg: 0 }, { brg: 90 }, { brg: 180 }, { brg: 270 }], 355) === 0 && sfnNearest([{ brg: 0 }, { brg: 90 }], 60) === 1);
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
