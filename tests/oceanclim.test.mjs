// v80: built-in ocean (data/oceanclim.js over data/oceanclimdata.js from tools/make_oceanclim.py) and the NetCDF-3 writer (data/ncwrite.js):
// decoded values against the samples the tool wrote, then the in-memory file through the app's own gridded-ocean import.
import { readFileSync } from 'node:fs';
import { oclMonth, oclCellProfile, oclNetcdf, oclCovers, OCL_HASH, OCL_READY, OCL_MONTH_NAMES } from '../src/data/oceanclim.js';
import { ncwWrite } from '../src/data/ncwrite.js';
import { ncOpen, ncRead } from '../src/data/netcdf.js';
import { nciSummary } from '../src/data/oceanimport.js';
import { nciImportOceanGrid } from '../src/ui/ncimport.js';
import { ogProfileAt } from '../src/sim/oceangrid.js';
import { NM_M } from '../src/sim/area.js';

let pass = 0, fail = 0;
const ok = (n, c, i = '') => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + i); } };
// writer round trip
{ const b = ncwWrite({ dims: [['x', 3], ['y', 2]], gattrs: { title: 'test', n: 2 }, vars: [{ name: 'x', dims: ['x'], type: 'double', attrs: { units: 'm' }, data: [1, 2, 3] }, { name: 'v', dims: ['y', 'x'], type: 'short', attrs: { _FillValue: -9 }, data: [1, 2, 3, 4, 5, -9] }, { name: 'f', dims: ['x'], type: 'float', attrs: {}, data: [0.5, NaN, 2] }, { name: 'b', dims: ['x'], type: 'byte', attrs: {}, data: [1, -2, 3] }] });
  const f = ncOpen(b, { name: 't.nc' }); const x = ncRead(f, 'x').data, v = ncRead(f, 'v').data, fl = ncRead(f, 'f').data, by = ncRead(f, 'b').data;
  ok('writer: doubles, shorts, floats and bytes read back by the app\'s NetCDF reader', x[2] === 3 && v[4] === 5 && fl[0] === 0.5 && by[1] === -2, JSON.stringify([Array.from(x), Array.from(v), Array.from(fl), Array.from(by)])); }
ok('built-in ocean present', OCL_READY);
const F = JSON.parse(readFileSync(new URL('./fixtures/oceanclim_samples.json', import.meta.url)));
ok('samples belong to this build', F.hash === OCL_HASH, F.hash + ' ' + OCL_HASH);
{ let wT = 0, wS = 0, n = 0;
  for (const s of F.samples) { const m = s.month || 1, p = oclCellProfile(m, s.lat, s.lon), k = p ? p.z.indexOf(s.z) : -1; if (k < 0) { wT = 99; continue; } n++; wT = Math.max(wT, Math.abs(p.T[k] - s.T)); wS = Math.max(wS, Math.abs(p.S[k] - s.S)); }
  ok(`decoded T within 0.005 degC and S within 0.0025 of the WOA values (${n} samples, months and deep levels)`, wT <= 0.0051 && wS <= 0.0026, `${wT} ${wS}`); }
ok('coverage: Coral Sea yes, Hawaii no', oclCovers(-18, 156) && !oclCovers(21, -157));
{ const d = oclMonth(1), d2 = oclMonth(1); ok('month decode cached', d === d2 && d.zs.length === d.L && d.zs[0] === 0); }
// through the app's gridded-ocean import, for a 120 nm box in month 7
{ const lat0 = -35.5, lon0 = 153.5, sizeM = 120 * NM_M, dLat = 1.2, dLon = 1.5;
  const bytes = oclNetcdf(7, lat0 - dLat, lat0 + dLat, lon0 - dLon, lon0 + dLon), f = ncOpen(bytes, { name: 'woa23-jul.nc' }), S = nciSummary(f);
  ok('in-memory file: the import sees temperature and salinity on a grid with depth and time', S.layout === 'grid' && S.roles && S.roles.T && S.roles.S, JSON.stringify(S.roles).slice(0, 200));
  const r = nciImportOceanGrid(f, { lat0, lon0, sizeM, terrain: { type: 'flat', depth: 4000 } }, 0, { fileName: 'Built-in ocean: WOA23 July' });
  const pr = ogProfileAt(r.grid, 0, 0), cell = oclCellProfile(7, lat0, lon0);
  ok('gridded ocean made for the area', r.grid.nx >= 2 && r.grid.z.length > 10, JSON.stringify(r.stats).slice(0, 200));
  const k = pr.z.indexOf(100), kc = cell.z.indexOf(100);
  ok('the profile at the centre agrees with the WOA cells round it (100 m, within 1.5 degC)', k >= 0 && kc >= 0 && Math.abs(pr.T[k] - cell.T[kc]) < 1.5, `${pr.T[k]} ${cell.T[kc]}`); }
{ let threw = false; try { oclNetcdf(1, 60, 62, 0, 2); } catch (e) { threw = e.code === 'OUTSIDE'; } ok('a box outside the region says so', threw); }
ok('month names', OCL_MONTH_NAMES.length === 12 && OCL_MONTH_NAMES[6] === 'July');
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
