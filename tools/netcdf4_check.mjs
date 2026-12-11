// Browser check (v81): NetCDF-4 / HDF5 files through the real dialog. Full app: import woa_like_nc4b.nc (big-endian, fletcher32, deflate, small
// chunks) as the area's ocean exactly like the classic file; a truncated NetCDF-4 shows error code H5-03 and its file check report; "Check a
// file…" on a file with LZF compression reports H5-30 at that variable. Section-only page: the same Check a file… and a NetCDF-4 import.
// Usage: node tools/netcdf4_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname, H5 = new URL('../tests/fixtures/hdf5/', import.meta.url).pathname;
const report = async p => { await p.waitForFunction(() => /FEEDBACK LINE/.test((document.getElementById('ndgText') || {}).textContent || ''), null, { timeout: 20000 }); return { line: await p.textContent('#ndgLine'), text: await p.textContent('#ndgText') }; };

{ const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
  await p.click('#planTabs button[data-t="ocean"]'); await p.waitForTimeout(300);
  chk('Ocean tab: Check a file… beside Import', await p.isVisible('#nciCheck') && await p.isVisible('#nciOpen'));
  await p.setInputFiles('#nciFile', H5 + 'woa_like_nc4b.nc'); await p.waitForSelector('#nciUseOcean', { timeout: 15000 });
  const inv = await p.textContent('#nciBody');
  chk('NetCDF-4 inventory: format NetCDF-4, t_an with units (shown as °C since v88), depth levels, time steps', /NetCDF-4/.test(inv) && /t_an/.test(inv) && /°C/.test(inv) && /Depth levels/.test(inv) && /Jul 1955/.test(inv), inv.slice(0, 200));
  await p.fill('#nciPLat', '35'); await p.fill('#nciPLon', '-20'); await p.dispatchEvent('#nciPLon', 'change'); await p.waitForTimeout(400);
  await p.waitForFunction(() => !document.getElementById('nciUseOcean').disabled, null, { timeout: 10000 });
  if (shots) await p.screenshot({ path: shots + '/nc4_dialog.png' });
  await p.click('#nciUseOcean'); await p.waitForTimeout(400);
  const S = await p.evaluate(() => { const s = window.__sonarTDA.state; return { mode: s.ocean.mode, n: s.ocean.nodes.length, src: s.area.oceanSource && s.area.oceanSource.file }; });
  chk('imported as the area ocean, labelled with the NetCDF-4 file', S.n > 3 && S.src === 'woa_like_nc4b.nc' && /woa_like_nc4b\.nc at 35\.0 N 20\.0 W/.test(await p.textContent('#nciProv')), JSON.stringify(S));
  // the same profile as the classic file
  const nodes4 = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.ocean.nodes));
  await p.setInputFiles('#nciFile', new URL('../tests/fixtures/netcdf/woa_like.nc', import.meta.url).pathname); await p.waitForSelector('#nciUseOcean', { timeout: 15000 });
  await p.fill('#nciPLat', '35'); await p.fill('#nciPLon', '-20'); await p.dispatchEvent('#nciPLon', 'change'); await p.waitForTimeout(400);
  await p.waitForFunction(() => !document.getElementById('nciUseOcean').disabled, null, { timeout: 10000 }); await p.click('#nciUseOcean'); await p.waitForTimeout(400);
  chk('the NetCDF-4 profile is identical to the classic file profile', nodes4 === await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.ocean.nodes)));
  // truncated file -> code + report
  await p.setInputFiles('#nciFile', H5 + 'truncated_nc4.nc'); await p.waitForSelector('.nciErr', { timeout: 15000 });
  chk('truncated NetCDF-4: error code H5-03 with its meaning', /Error code H5-03/.test(await p.textContent('.nciErr')) && /cut short/.test(await p.textContent('.nciErr')), (await p.textContent('.nciErr')).slice(0, 200));
  if (shots) await p.screenshot({ path: shots + '/nc4_error.png' });
  await p.click('#nciErrReport'); const R1 = await report(p);
  chk('report from the error: feedback line with H5-03 and the failing step', /H5-03/.test(R1.line) && /FIRST ERROR: H5-03/.test(R1.text) && /First bytes: 89 48 44 46/.test(R1.text), R1.line);
  await p.click('#ndgClose'); await p.click('#nciClose');
  // Check a file… on the LZF file
  await p.setInputFiles('#nciCheckFile', H5 + 'edge_old.h5'); const R2 = await report(p);
  chk('Check a file…: LZF variable -> H5-30 @lzf, the other 3 variables read', /H5-30 @lzf vars 3\/4/.test(R2.line) && /LZF\[32000\]/.test(R2.text), R2.line);
  if (shots) await p.screenshot({ path: shots + '/nc4_report.png' });
  await p.click('#ndgClose');
  await p.setInputFiles('#nciCheckFile', H5 + 'cmems_front_nc4.nc'); const R3 = await report(p);
  chk('Check a file…: a good NetCDF-4 file -> OK and the roles it would import', / OK vars 6\/6 \[T S z lat lon time\]/.test(R3.line), R3.line);
  await p.click('#ndgClose');
  chk('no page errors (full app)', errs.length === 0, JSON.stringify(errs)); await p.close(); }

{ const p = await b.newPage({ viewport: { width: 1400, height: 950 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url('sonar-tda-section.html')); await p.waitForTimeout(3000);
  await p.evaluate(() => { window.__sonarTDA.state.view.quality = 'draft'; document.getElementById('sstData').open = true; });
  await p.waitForTimeout(300);
  chk('Section-only: Check a file… in the Real-world data group', await p.isVisible('#nciCheck'));
  await p.setInputFiles('#nciCheckFile', H5 + 'hycom_like_nc4.nc'); const R = await report(p);
  chk('Section-only: report OK for a NetCDF-4 HYCOM-like file', / OK vars 6\/6/.test(R.line), R.line);
  await p.click('#ndgClose');
  await p.setInputFiles('#nciFile', H5 + 'gebco_like_nc4.nc'); await p.waitForSelector('#nciUseSea', { timeout: 15000 });
  chk('Section-only: NetCDF-4 seabed file offers the seabed import', /NetCDF-4/.test(await p.textContent('#nciBody')) && /elevation/.test(await p.textContent('#nciBody')));
  chk('no page errors (Section-only)', errs.length === 0, JSON.stringify(errs)); await p.close(); }
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
