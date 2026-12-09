// v78: GeoTIFF / zip reading (data/geotiff.js) with the real GEBCO_2026 downloads the user sent (Sydney / EAXA box without TID, Luzon Strait zip
// with TID) and synthetic TIFFs written by tifffile (deflate, LZW, PackBits, predictors 2 and 3, tiles, big-endian), then the NetCDF import path.
import { readFileSync } from 'node:fs';
import { gtfRead, gtfUnzip, gtfImportFiles, gtfIsTiff, gtfIsZip, gtfTidShares, gtfTidSentence } from '../src/data/geotiff.js';
import { ncOpen, ncRead } from '../src/data/netcdf.js';
import { nciSummary } from '../src/data/oceanimport.js';
import { nciImportSeabed } from '../src/ui/ncimport.js';
import { tgDepthAt } from '../src/sim/terraingrid.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + i); } };
const fx = f => new Uint8Array(readFileSync(new URL('./fixtures/gebco/' + f, import.meta.url)));
const REF = JSON.parse(readFileSync(new URL('./fixtures/gebco/reference.json', import.meta.url))), SYN = JSON.parse(readFileSync(new URL('./fixtures/gebco/synthetic.json', import.meta.url)));

// real GEBCO GeoTIFF (EAXA box, int16, uncompressed strips)
const syd = fx('gebco_2026_n-33.0_s-37.0_w150.0_e153.0_geotiff.tif');
{ const t = gtfRead(syd); ok('GEBCO Sydney/EAXA: size 720 x 960, 15 arc-seconds', t.width === 720 && t.height === 960 && Math.abs(t.dLat * 3600 - 15) < 1e-6, `${t.width} ${t.height}`);
  ok('GEBCO Sydney/EAXA: corner 150E 33S (cell edges)', Math.abs(t.west - 150) < 1e-6 && Math.abs(t.north + 33) < 1e-6, `${t.west} ${t.north}`);
  ok('GEBCO Sydney/EAXA: every sampled cell equals tifffile', REF.sydney.pts.every(([r, c, v]) => t.values[r * t.width + c] === v));
  let mn = Infinity, mx = -Infinity; for (const v of t.values) { if (v < mn) mn = v; if (v > mx) mx = v; } ok('GEBCO Sydney/EAXA: range -5341 to 1334 m', mn === REF.sydney.min && mx === REF.sydney.max); }
// zip with TID
const zip = fx('gebco_2026_luzon_strait.zip');
{ ok('zip and TIFF recognised by their first bytes', gtfIsZip(zip) && gtfIsTiff(syd) && !gtfIsTiff(zip));
  const files = gtfUnzip(zip); ok('zip: the two GeoTIFFs and the two PDFs come out', files.filter(f => /\.tif$/.test(f.name)).length === 2 && files.filter(f => /\.pdf$/.test(f.name)).length === 2, files.map(f => f.name).join());
  const el = gtfRead(files.find(f => /geotiff\.tif$/.test(f.name) && !/_tid_/.test(f.name)).data), td = gtfRead(files.find(f => /_tid_/.test(f.name)).data);
  ok('Luzon: depths equal tifffile', REF.luzon.pts.every(([r, c, v]) => el.values[r * el.width + c] === v));
  ok('Luzon: TID values equal tifffile', REF.luzon.tid.every(([r, c, v]) => td.values[r * td.width + c] === v));
  const s = gtfTidShares(td.values); ok('Luzon: 66% measured, 34% estimated (as computed by numpy)', Math.abs(s.measured - REF.luzon.tidShares.measured) < 1e-9 && Math.abs(s.predicted - REF.luzon.tidShares.predicted) < 1e-9, JSON.stringify(s));
  ok('TID sentence', /66% were measured directly, 34% estimated/.test(gtfTidSentence(s)), gtfTidSentence(s)); }
// synthetic encodings
for (const [name, pts] of Object.entries(SYN)) { const t = gtfRead(fx(name)); ok(`synthetic ${name}`, pts.every(([r, c, v]) => Math.abs(t.values[r * t.width + c] - v) < 1e-6) && Math.abs(t.west - 150) < 1e-9 && Math.abs(t.north + 34) < 1e-9, JSON.stringify(pts.map(([r, c]) => t.values[r * t.width + c]))); }
// errors
{ const e = (f, code) => { try { f(); return false; } catch (x) { return x.code === code; } };
  ok('not a TIFF / damaged zip / only TID are explained', e(() => gtfRead(new Uint8Array(20)), 'NOT_TIFF') && e(() => gtfUnzip(zip.subarray(0, 4000)), 'BAD_ZIP') && e(() => gtfImportFiles(gtfUnzip(zip).filter(f => /_tid_/.test(f.name))), 'ONLY_TID')); }
// import path: zip -> NetCDF-3 -> summary -> seabed for a 60 nm area in the Luzon Strait
{ const imp = gtfImportFiles([{ name: 'GEBCO_09_Dec_2026.zip', data: zip }]);
  ok('import: TID attached and summarised', imp.hasTid && /measured directly/.test(imp.notes.join(' ')), imp.notes.join(' | '));
  const f = ncOpen(imp.bytes, { name: imp.name }), S = nciSummary(f);
  ok('import: the NetCDF summary sees a regular grid with elevation as the seabed', S.layout === 'grid' && S.roles.bathy && S.roles.bathy.name === 'elevation' && S.roles.bathy.sign === -1, JSON.stringify(S.roles.bathy));
  ok('import: coverage 19-21N 120-122E', Math.abs(S.coverage.latMin - 19.002) < 0.01 && Math.abs(S.coverage.latMax - 20.998) < 0.01 && Math.abs(S.coverage.lonMin - 120.002) < 0.01, JSON.stringify(S.coverage));
  const lat = ncRead(f, 'lat').data; ok('import: latitude ascending (cell centres)', lat[1] > lat[0] && Math.abs(lat[0] - (19 + 1 / 480)) < 1e-9);
  const el = gtfRead(gtfUnzip(zip).find(q => /geotiff\.tif$/.test(q.name) && !/_tid_/.test(q.name)).data), zz = ncRead(f, 'elevation').data;
  ok('import: values land in the right rows (north row of the TIFF = last NetCDF row)', zz[(el.height - 1) * el.width + 7] === el.values[7] && zz[7] === el.values[(el.height - 1) * el.width + 7]);
  const area = { lat0: 20, lon0: 121, sizeM: 60 * 1852 }, r = nciImportSeabed(f, area, { fileName: imp.name });
  ok('import: seabed grid made for the area, deep water in the Luzon Strait', r.grid.nx >= 200 && r.stats && r.grid.source.file === imp.name, JSON.stringify(r.stats));
  // cell at the centre of the area against the GeoTIFF directly (row from the north edge)
  const row = Math.floor((21 - 20) * 240), col = Math.floor((121 - 120) * 240), want = -(el.values[row * 480 + col] + el.values[(row - 1) * 480 + col] + el.values[row * 480 + col - 1] + el.values[(row - 1) * 480 + col - 1]) / 4;
  const got = tgDepthAt(r.grid, 0, 0); ok('import: depth at the area centre matches the GEBCO cells around it (within 30 m)', Math.abs(got - want) < 30, `${got} vs ${want}`);
  ok('import: the seabed notes say how the box was measured', /measured directly/.test(r.notes.join(' ')) && /measured/.test(r.grid.source.note || ''), r.notes.join(' | ')); }
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
