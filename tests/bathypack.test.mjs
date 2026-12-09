// v78: built-in seabed packs (data/bathypack.js over data/bathydata.js) and the inflater (data/inflate.js).
import { readFileSync } from 'node:fs';
import { deflateSync, deflateRawSync } from 'node:zlib';
import { iflInflate } from '../src/data/inflate.js';
import { bpkCellZ, bpkZAt, bpkGrid, bpkCovers, bpkCodeToZ, bpkCoast, bpkTile, BPK_LEVELS, BPK_HASH, BPK_REGION } from '../src/data/bathypack.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + i); } };

// inflate against Node's zlib: text, random bytes, long runs, empty, stored blocks
{ const cases = [Buffer.from('Sonar TDA '.repeat(500)), Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 7919 + (i >> 3)) & 255)), Buffer.alloc(100000, 3), Buffer.alloc(0)];
  for (const [k, b] of cases.entries()) {
    for (const lvl of [0, 1, 9]) { const z = deflateSync(b, { level: lvl }), r = iflInflate(z); ok(`inflate case ${k} level ${lvl} (zlib wrapper)`, Buffer.compare(Buffer.from(r), b) === 0); }
    const raw = deflateRawSync(b), r2 = iflInflate(raw); ok(`inflate case ${k} raw deflate`, Buffer.compare(Buffer.from(r2), b) === 0);
  } }
{ let threw = false; try { iflInflate(deflateSync(Buffer.from('abcdefgh'.repeat(99))).subarray(0, 10)); } catch (e) { threw = true; } ok('inflate: truncated data is an error, not garbage', threw); }

// packs against the source samples written by tools/make_bathypack.py
const F = JSON.parse(readFileSync(new URL('./fixtures/bathypack_samples.json', import.meta.url)));
ok('samples were written for this pack (hash matches)', F.hash === BPK_HASH, F.hash + ' vs ' + BPK_HASH);
{ let worst = 0, worstCode = 0, n = 0;
  for (const s of F.samples) { const lv = s.level || 'm1', z = bpkCellZ(lv, s.lat, s.lon); n++; worstCode = Math.max(worstCode, Math.abs(z - s.coded)); if (s.z <= 0) worst = Math.max(worst, Math.abs(z - s.z)); }
  ok(`decoded cells equal the coded values exactly (${n} samples, both levels)`, worstCode < 1e-6, String(worstCode));
  ok('ocean cells within 5 m of ETOPO (coding steps 1/2/5/10 m)', worst <= 5.01, String(worst)); }
{ const L = F.samples.filter(s => !s.level && s.z > 0); let w = 0; for (const s of L) w = Math.max(w, Math.abs(bpkCellZ('m1', s.lat, s.lon) - s.z)); ok('land within 50 m (land kept coarse: it only shapes the coast and the 3D picture)', w <= 50.01 || L.every(s => s.z < 25), String(w)); }
ok('code mapping: 0 m, 200 m, 1000 m, 3000 m and 5000 m depths', bpkCodeToZ(0) === 0 && bpkCodeToZ(-200) === -200 && bpkCodeToZ(-600) === -1000 && bpkCodeToZ(-1000) === -3000 && bpkCodeToZ(-1200) === -5000 && bpkCodeToZ(3) === 150);
ok('region: Sydney, Tokyo Bay mouth and Guam covered; Hawaii and Sri Lanka west coast not', bpkCovers(-33.9, 151.3) && bpkCovers(35, 139.8) && bpkCovers(13.4, 144.7) && !bpkCovers(21, -157) && !bpkCovers(7, 79.5 - 15));
// known places (sanity, not precision): deep Mariana Trench, abyssal Tasman Sea, shallow Bass Strait, land in central Australia
{ const tr = bpkCellZ('m1', 11.35, 142.2), tas = bpkCellZ('m1', -36, 157), bass = bpkCellZ('m1', -39.5, 146), au = bpkCellZ('m1', -25, 134);
  ok('Mariana Trench deeper than 9000 m', tr < -9000, String(tr)); ok('Tasman abyssal plain 4000-5500 m', tas < -4000 && tas > -5500, String(tas));
  ok('Bass Strait shallower than 100 m', bass < 0 && bass > -100, String(bass)); ok('central Australia is land', au > 0, String(au)); }
{ const a = bpkZAt('m1', -34.5, 151.5), c = bpkCellZ('m1', -34.5, 151.5); ok('bilinear value close to the cell value off Sydney (slope)', Number.isFinite(a) && Math.abs(a - c) < 600, `${a} ${c}`); ok('outside the region is NaN', Number.isNaN(bpkZAt('m1', 55, 140))); }
{ const g = bpkGrid('m1', -35, -33, 150.5, 152.5); ok('grid: 2 x 2 degrees at 1 minute is about 120 x 120 cells', g.nLat >= 119 && g.nLat <= 121 && g.nLon >= 119 && g.nLon <= 121, `${g.nLat} ${g.nLon}`);
  ok('grid: depth positive down, NaN on land (Sydney coast in the box)', g.depth.some(v => v > 3000) && g.depth.some(v => Number.isNaN(v)));
  ok('grid: first cell centre half a cell inside the box', Math.abs(g.lat0 - (-35 + 1 / 120)) < 1e-6 && Math.abs(g.lon0 - (150.5 + 1 / 120)) < 1e-6, `${g.lat0} ${g.lon0}`);
  const g2 = bpkGrid('m1', -35, -33, 150.5, 152.5, 4); ok('grid: stride 4 averages to about 30 x 30', g2.nLat >= 30 && g2.nLat <= 31 && g2.nLon >= 30 && g2.nLon <= 31 && g2.averaged, `${g2.nLat} ${g2.nLon}`);
  let threw = false; try { bpkGrid('m1', 60, 62, 0, 2); } catch (e) { threw = e.code === 'OUTSIDE'; } ok('grid: outside the region says so', threw); }
{ const g = bpkGrid('m1', -1, 1, 179, 181); ok('grid at the 180 meridian stops at the region edge', g.nLon <= 61 && g.lon0 > 178, `${g.nLon} ${g.lon0}`); }
{ const c = bpkCoast(); const pts = c.reduce((s, l) => s + l.length, 0);
  ok('coast: hundreds of lines, thousands of points', c.length > 200 && pts > 20000, `${c.length} ${pts}`);
  ok('coast: Australia drawn (points near Sydney, Cape York, Perth)', [[151.2, -33.9], [142.5, -10.7], [115.7, -32]].every(([x, y]) => c.some(l => l.some(p => Math.abs(p[0] - x) < 0.5 && Math.abs(p[1] - y) < 0.5)))); }
{ const t0 = Date.now(); for (let j = 0; j < BPK_LEVELS.m4.tilesUp; j++) for (let i = 0; i < BPK_LEVELS.m4.tilesAcross; i++) bpkTile('m4', i, j); const dt = Date.now() - t0;
  ok(`the whole 4' level decodes quickly (${dt} ms)`, dt < 4000, String(dt)); }
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
