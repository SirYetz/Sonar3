// v78: World map helpers (ui/worldmap.js, pure parts): position text, the box, built-in seabed cutting and applying a plan to a scenario.
import { wmFmt, wmFmtPos, wmParse, wmBox, wmBoxOutline, wmInBox, wmBoxBounds, wmCoverage, wmBuiltinSeabed, wmApply, wmShade, WM_DEFAULT_BOX } from '../src/ui/worldmap.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, terrainDepth, terrainIsLand, latLonOf, NM_M } from '../src/sim/area.js';
import { bpkZAt } from '../src/data/bathypack.js';
import { toLocal } from '../src/common/geo.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + i); } };
const near = (a, b, e) => Math.abs(a - b) <= e;
const clone = o => JSON.parse(JSON.stringify(o));
const fresh = () => ({ area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS) });

// text
ok('format: degrees and decimal minutes as on a chart', wmFmt(-35.123333, true) === '35°07.4′S' && wmFmt(151.8, false) === '151°48.0′E' && wmFmt(-0.5, false) === '000°30.0′W' && wmFmtPos(5, 120) === '05°00.0′N 120°00.0′E', [wmFmt(-35.123333, true), wmFmt(151.8, false), wmFmt(-0.5, false), wmFmtPos(5, 120)].join());
ok('format: 59.96 minutes rounds up to the next degree', wmFmt(10.9999, true) === '11°00.0′N', wmFmt(10.9999, true));
{ const cases = [['35 07.4 S', true, -35.12333], ['-35.12', true, -35.12], ['35°07.4\'S', true, -35.12333], ['S35 07.4', true, -35.12333], ['35-07.4S', true, -35.12333], ['35 07 24 S', true, -35.12333], ['151 48.2 E', false, 151.80333], ['151°48.2′E', false, 151.80333], ['40W', false, -40], ['151,5', false, 151.5]];
  for (const [t, isLat, v] of cases) ok(`parse "${t}"`, near(wmParse(t, isLat), v, 1e-4), String(wmParse(t, isLat)));
  for (const [t, isLat] of [['35N', false], ['151E', true], ['abc', true], ['95', true], ['35 61 S', true], ['', true], ['35.5 30 S', true]]) ok(`parse refuses "${t}"`, Number.isNaN(wmParse(t, isLat))); }
// box
{ const b = wmBox({ lat: -35, lon: 151.8, sizeNm: 1000 }); ok('box: side capped at 600 nm, at least 10', b.sizeNm === 600 && wmBox({ lat: 0, lon: 0, sizeNm: 1 }).sizeNm === 10 && wmBox({ lat: 0, lon: 190, sizeNm: 50 }).lon === -170); }
{ const b = { lat: -35, lon: 151.8, sizeNm: 120 }, o = wmBoxOutline(b);
  ok('box outline: closed, corners 60 nm from the centre each way', o.length === 33 && o[0][0] === o[32][0] && o.slice(0, 32).every(([la, lo]) => { const q = toLocal(b.lat, b.lon, la, lo); return near(Math.max(Math.abs(q.x), Math.abs(q.y)), 60 * NM_M, 1); }));
  ok('in box: centre and a point 59 nm east inside, 61 nm east outside', wmInBox(b, -35, 151.8) && wmInBox(b, -35, 151.8 + 59 / 60 / Math.cos(35 * Math.PI / 180)) && !wmInBox(b, -35, 151.8 + 61 / 60 / Math.cos(35 * Math.PI / 180)));
  const B = wmBoxBounds(b); ok('bounds: about 1 degree each side north-south', near(B.N - B.S, 2 + 0.1, 0.02) && B.W < 150.6 && B.E > 153, JSON.stringify(B));
  ok('coverage: EAXA all, Hawaii none, straddling 180 part', wmCoverage(b) === 'all' && wmCoverage({ lat: 21, lon: -157, sizeNm: 100 }) === 'none' && wmCoverage({ lat: -17, lon: 179.9, sizeNm: 100 }) === 'part');
  ok('default box is the EAXA off Sydney', WM_DEFAULT_BOX.lat === -35 && wmCoverage(WM_DEFAULT_BOX) === 'all'); }
// seabed
{ const b = { lat: -35.5, lon: 151.5, sizeNm: 100 }, r = wmBuiltinSeabed(b), g = r.grid;
  ok('built-in seabed: grid for the area, about 1 nm node spacing', g.nx >= 100 && g.nx <= 256 && near(g.dx, 100 * NM_M / (g.nx - 1), 1e-6) && /ETOPO 2022/.test(g.source.file), `${g.nx} ${g.dx}`);
  const A = { ...clone(DEFAULT_AREA), lat0: b.lat, lon0: b.lon, sizeM: 100 * NM_M, terrain: { ...clone(DEFAULT_AREA.terrain), type: 'grid', grid: g } };
  const d0 = terrainDepth(A, 0, 0), z0 = bpkZAt('m1', b.lat, b.lon); ok('built-in seabed: depth at the centre matches the pack (within 2%)', near(d0, -z0, Math.max(5, 0.02 * -z0)), `${d0} ${z0}`);
  const g2 = wmBuiltinSeabed({ lat: -35.5, lon: 151.0, sizeNm: 100 }).grid, A2 = { ...A, lon0: 151.0, terrain: { ...A.terrain, grid: g2 } };
  ok('built-in seabed: land 40 nm west of 151 E (inland of Ulladulla), sea 30 nm east', terrainIsLand(A2, -40 * NM_M, 0) && !terrainIsLand(A2, 30 * NM_M, 0));
  const big = wmBuiltinSeabed({ lat: 10, lon: 130, sizeNm: 600 }); ok('600 nm box: averaged blocks, at most 256 nodes a side', big.grid.nx <= 256 && /averaged/.test(big.grid.source.file), big.grid.source.file); }
// apply
{ const S = fresh(); const r = wmApply(S, { box: { lat: -35, lon: 151.8, sizeNm: 120 }, keepEarth: false });
  ok('apply (move with the box): area there, units keep their x, y', S.area.geo && S.area.lat0 === -35 && near(S.area.sizeM, 120 * NM_M, 1e-6) && S.platforms[1].x === DEFAULT_PLATFORMS[1].x && r.seabed === 'builtin' && S.area.terrain.type === 'grid'); }
{ const S = fresh(); wmApply(S, { box: { lat: -35, lon: 151.8, sizeNm: 120 }, keepEarth: false });
  const real = S.platforms.map(p => latLonOf(S.area, p));
  const r = wmApply(S, { box: { lat: -35.2, lon: 152.0, sizeNm: 120 }, keepEarth: true });
  const now = S.platforms.map(p => latLonOf(S.area, p));
  ok('apply (keep real positions): latitude and longitude unchanged after moving the box 12 nm', now.every((q, i) => near(q.lat, real[i].lat, 1e-6) && near(q.lon, real[i].lon, 1e-6)) && !r.moved.length, JSON.stringify([real, now]));
  const r2 = wmApply(S, { box: { lat: -36.5, lon: 152.0, sizeNm: 60 }, keepEarth: true }), h = 30 * NM_M;
  ok('apply: units that fall outside the box are put on its edge and named', r2.moved.length === 2 && S.platforms.every(p => Math.abs(p.x) <= h + 1e-6 && Math.abs(p.y) <= h + 1e-6) && /put on its edge/.test(r2.notes.join(' ')), JSON.stringify(r2)); }
{ const S = fresh(); wmApply(S, { box: { lat: -35, lon: 151.8, sizeNm: 120 }, keepEarth: false, placed: { tgt1: { lat: -35.3, lon: 152.1 } } });
  const q = latLonOf(S.area, S.platforms[1]); ok('apply: a placed unit goes to its latitude and longitude', near(q.lat, -35.3, 1e-6) && near(q.lon, 152.1, 1e-6)); }
{ const S = fresh(); S.platforms[0].waypoints = [{ x: 5000, y: 5000 }]; wmApply(S, { box: { lat: -35, lon: 151.8, sizeNm: 120 }, keepEarth: false });
  const w = latLonOf(S.area, S.platforms[0].waypoints[0]); wmApply(S, { box: { lat: -35.1, lon: 151.9, sizeNm: 120 }, keepEarth: true }); const w2 = latLonOf(S.area, S.platforms[0].waypoints[0]);
  ok('apply: waypoints keep their real positions too', near(w.lat, w2.lat, 1e-6) && near(w.lon, w2.lon, 1e-6)); }
{ const S = fresh(), before = clone(S.area.terrain); const r = wmApply(S, { box: { lat: 30, lon: -40, sizeNm: 120 }, keepEarth: false });
  ok('apply outside the region: seabed left as it was, and said', r.seabed === 'outside' && JSON.stringify(S.area.terrain) === JSON.stringify(before) && /outside the built-in seabed/.test(r.notes.join(' '))); }
{ const S = fresh(), before = clone(S.area.terrain); wmApply(S, { box: { lat: -35, lon: 151.8, sizeNm: 120 }, seabed: false }); ok('apply with the seabed box unticked keeps the seabed', JSON.stringify(S.area.terrain) === JSON.stringify(before)); }
// shading
{ const flat = v => wmShade(new Float32Array(16).fill(v), 4, 4, 1.85), deep = flat(-5000), shallow = flat(-150), land = flat(800);
  ok('shading: opaque; deep water darker than shallow; land not blue', deep[3] === 255 && deep[2] < shallow[2] && deep[0] + deep[1] < shallow[0] + shallow[1] && land[0] > land[2], [Array.from(deep.slice(0, 4)), Array.from(shallow.slice(0, 4)), Array.from(land.slice(0, 4))].join(' | ')); }
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
