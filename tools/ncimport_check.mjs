// Browser check: real-world data in the Ocean tab. Import woa_like.nc as the area's ocean (Section uses it, banner and provenance), gebco_like.nc as
// the gridded seabed (map shading with land, hover latitude/longitude, Section follows), broken NetCDF-4 error view, area position editing. Dev-only.
// Usage: node tools/ncimport_check.mjs [path-to-html]   Screenshots go to $SHOTDIR (default: the current directory) as nci_*.png.
import { createRequire } from 'node:module';
import fs from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
let b; try { b = await pw.chromium.launch(); } catch { b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
const DIR = process.env.SHOTDIR || '.', SHOT = DIR + '/nci_', FIX = new URL('../tests/fixtures/netcdf/', import.meta.url).pathname;
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 });
const p = await ctx.newPage(); const errs = [];
p.on('pageerror', e => errs.push('PAGEERR ' + e)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) bad++; };
const settle = async (re, tries = 160) => { for (let i = 0; i < tries; i++) { await p.waitForTimeout(500); const s = await p.textContent('#status'); if (re.test(s) && !(await p.evaluate(() => document.getElementById('status').dataset.busy === '1'))) return s; } return 'TIMEOUT ' + await p.textContent('#status'); };
const surfC = () => p.evaluate(() => { const L = window.__sonarTDA.layout; const s = L && L.labels && L.labels.find(q => q.kinds.includes('surface')); return s ? s.c : null; });
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await settle(/Updated/); const c0 = await surfC();

// ---- Ocean tab block ----
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/);
await p.click('#planTabs button[data-t="ocean"]');
chk('Ocean tab has the real-world block: position (off) and Import NetCDF', await p.isVisible('#nciOpen') && !(await p.isChecked('#nciGeoOn')) && /No real-world data/.test(await p.textContent('#nciProv')));
await p.screenshot({ path: SHOT + '1_tab.png' });

// ---- ocean profile from woa_like.nc ----
await p.setInputFiles('#nciFile', FIX + 'woa_like.nc');
await p.waitForSelector('#nciUseOcean', { timeout: 10000 });
const inv = await p.textContent('#nciBody');
chk('dialog shows the inventory: variables with units, coverage, depth levels, time steps', /t_an/.test(inv) && /degrees_celsius/.test(inv) && /Coverage/.test(inv) && /Depth levels/.test(inv) && /Time steps/.test(inv) && /Jul 1955/.test(inv));
await p.fill('#nciPLat', '35'); await p.fill('#nciPLon', '-20'); await p.dispatchEvent('#nciPLon', 'change'); await p.waitForTimeout(400);
await p.waitForFunction(() => !document.getElementById('nciUseOcean').disabled, null, { timeout: 10000 });
chk('profile preview drawn with notes', /35\.0 N 20\.0 W/.test(await p.textContent('#nciPNotes')), (await p.textContent('#nciPNotes')).slice(0, 120));
await p.screenshot({ path: SHOT + '2_dialog_profile.png' });
// a click on the coverage map moves the position
{ const r = await p.locator('#nciMap').boundingBox(); await p.mouse.click(r.x + r.width * 0.3, r.y + r.height * 0.4); await p.waitForTimeout(400);
  chk('clicking the coverage map sets the position', (await p.inputValue('#nciPLon')) !== '-20.00' && (await p.inputValue('#nciPLon')) !== '-20');
  await p.fill('#nciPLat', '35'); await p.fill('#nciPLon', '-20'); await p.dispatchEvent('#nciPLon', 'change'); await p.waitForTimeout(300);
  await p.waitForFunction(() => !document.getElementById('nciUseOcean').disabled, null, { timeout: 10000 }); }
await p.click('#nciUseOcean'); await p.waitForTimeout(300);
const S1 = await p.evaluate(() => { const S = window.__sonarTDA.state; return { mode: S.ocean.mode, n: S.ocean.nodes.length, geo: S.area.geo, src: S.area.oceanSource }; });
chk('Use as the area\'s ocean: points ocean, geo anchor and provenance set', S1.mode === 'points' && S1.n >= 3 && S1.geo && S1.geo.lat === 35 && S1.geo.lon === -20 && S1.src && S1.src.file === 'woa_like.nc', JSON.stringify(S1.geo));
await p.click('#nciClose');
chk('Ocean tab shows the provenance and the position', /imported from woa_like\.nc at 35\.0 N 20\.0 W, Jul 1955/.test(await p.textContent('#nciProv')) && await p.isChecked('#nciGeoOn') && (await p.inputValue('#nciLat')) === '35.000');
await p.click('#viewSwitch button[data-v="section"]'); await settle(/Updated/);
const c1 = await surfC(), ban = await p.textContent('#secBannerText');
chk('Section uses the imported profile (surface sound speed changed) and the banner says so', c0 !== null && c1 !== null && Math.abs(c1 - c0) > 0.5 && /Ocean: imported from woa_like\.nc at 35\.0 N 20\.0 W, Jul 1955/.test(ban), `${c0 && c0.toFixed(1)} -> ${c1 && c1.toFixed(1)} m/s`);
chk('Water column group notes the import', /imported from woa_like/.test(await p.textContent('#controls')));
await p.screenshot({ path: SHOT + '3_section_ocean.png' });

// ---- seabed from gebco_like.nc ----
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/); await p.click('#planTabs button[data-t="ocean"]');
await p.setInputFiles('#nciFile', FIX + 'gebco_like.nc'); await p.waitForSelector('#nciUseSea', { timeout: 10000 });
chk('seabed card offers to fit the area to the smaller file (checked)', await p.isChecked('#nciFit') && /98 nm square/.test(await p.textContent('#nciBody')));
await p.screenshot({ path: SHOT + '4_dialog_seabed.png' });
await p.click('#nciUseSea'); await p.waitForFunction(() => /Done/.test(document.getElementById('nciSMsg').textContent), null, { timeout: 10000 });
const S2 = await p.evaluate(() => { const A = window.__sonarTDA.state.area; return { type: A.terrain.type, n: A.terrain.grid && A.terrain.grid.nx, size: A.sizeM / 1852, geo: A.geo }; });
chk('Use as the seabed: grid terrain, area fitted (98 nm at 35 N 40 W)', S2.type === 'grid' && S2.n >= 33 && S2.size === 98 && S2.geo.lat === 35 && S2.geo.lon === -40, JSON.stringify(S2));
await p.click('#nciClose'); const st = await settle(/Plan: draft/);
chk('plan recomputes over the gridded seabed (not uniform)', /36 radials/.test(st) && await p.evaluate(() => window.__sonarTDA.plan.fanUniform === false), st);
chk('provenance lists the seabed', /gridded from gebco_like\.nc/.test(await p.textContent('#nciProv')));
// the full 120 nm area (larger than the file north-south... and east-west): import again without fitting, so the file's NW land is on the map
await p.evaluate(() => { window.__sonarTDA.state.area.sizeM = 120 * 1852; });
await p.setInputFiles('#nciFile', FIX + 'gebco_like.nc'); await p.waitForSelector('#nciUseSea', { timeout: 10000 }); await p.uncheck('#nciFit');
await p.click('#nciUseSea'); await p.waitForFunction(() => /Done/.test(document.getElementById('nciSMsg').textContent), null, { timeout: 10000 });
chk('without fitting, the grid covers the 120 nm area about the anchor and includes land', await p.evaluate(() => { const A = window.__sonarTDA.state.area; return A.sizeM === 120 * 1852 && A.terrain.grid.dx * (A.terrain.grid.nx - 1) > 120 * 1852 - 2; }) && /% land/.test(await p.textContent('#nciSMsg')), await p.textContent('#nciSMsg'));
await p.click('#nciClose'); await settle(/Plan: draft/);
// hover read-out: latitude/longitude and land in the NW corner
{ const r = await p.locator('#plan').boundingBox(), L = await p.evaluate(() => { const L = window.__sonarTDA.plan.layout; return { x0: L.x0, y0: L.y0, side: L.side }; });
  await p.mouse.move(r.x + L.x0 + L.side * 0.015, r.y + L.y0 + L.side * 0.015); await p.waitForTimeout(250); const t1 = await p.textContent('#ofTip');
  await p.mouse.move(r.x + L.x0 + L.side * 0.62, r.y + L.y0 + L.side * 0.55); await p.waitForTimeout(250); const t2 = await p.textContent('#ofTip');
  chk('hover read-out shows latitude/longitude; land in the NW corner; the seabed elsewhere', /° N, .*° W/.test(t2) && /Land/.test(t1) && /Seabed \d+ m|seabed \d+ m/.test(t2), `${t1.replace(/\s+/g, ' ')} | ${t2.replace(/\s+/g, ' ').slice(0, 120)}`);
  await p.screenshot({ path: SHOT + '5_map_seabed.png' });
  await p.click('#planTabs button[data-t="plat"]'); await p.mouse.move(r.x + L.x0 + L.side * 0.3, r.y + L.y0 + L.side * 0.7); await p.waitForTimeout(250);
  chk('with a real position the read-out also shows in the Units tab (brief)', /° N/.test(await p.textContent('#ofTip')) && !/Surface/.test(await p.textContent('#ofTip'))); }
await p.click('#viewSwitch button[data-v="section"]'); await settle(/Updated/);
const sb = await p.evaluate(() => { const b = window.__sonarTDA.secBathy(); return { type: b.type, min: Math.min(...b.profile), max: Math.max(...b.profile) }; });
chk('Section samples the gridded seabed along the radial', sb.type === 'sampled' && sb.max > 2500, JSON.stringify(sb));
chk('Section banner names the gridded seabed', /gridded from gebco_like\.nc/.test(await p.textContent('#secBannerText')));
await p.screenshot({ path: SHOT + '6_section_seabed.png' });
// toward the seamount: bearing from the sensor to the area centre crosses it
await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms.find(q => q.id === S.sensorId); o.x = -30000; o.y = 0; });
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/);
await p.evaluate(() => window.__sonarTDA.plan.ocean && 0); await p.click('#viewSwitch button[data-v="section"]');
await p.evaluate(() => { window.__sonarTDA.state._secBearing = 90; }); await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/);
await p.evaluate(() => { window.__sonarTDA.state._secBearing = 90; }); await p.click('#viewSwitch button[data-v="section"]'); await settle(/Updated/);
const sb2 = await p.evaluate(() => { const b = window.__sonarTDA.secBathy(); return Math.min(...b.profile); });
chk('a section east across the imported seamount rises to it (< 1000 m)', sb2 < 1000, sb2.toFixed(0) + ' m');
await p.screenshot({ path: SHOT + '7_section_seamount.png' });

// ---- preset clears the provenance; flat seabed button ----
await p.selectOption('#c_ocean_preset', 'tropical'); await settle(/Updated/);
chk('choosing a preset clears the ocean provenance', await p.evaluate(() => window.__sonarTDA.state.area.oceanSource === null) && !/imported from woa/.test(await p.textContent('#secBannerText')));
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/); await p.click('#planTabs button[data-t="ocean"]');
await p.click('#nciProv [data-nci="flat"]'); await p.waitForTimeout(200);
chk('"Use a flat seabed" switches the terrain and keeps the grid for later', await p.evaluate(() => { const T = window.__sonarTDA.state.area.terrain; return T.type === 'flat' && !!T.grid; }) && await p.isVisible('#nciProv [data-nci="grid"]'));
await p.click('#nciProv [data-nci="grid"]');
// ---- broken NetCDF-4 file: coded error ----
{ const f = DIR + '/nci_netcdf4.nc', h = new Uint8Array(4096); h.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]); fs.writeFileSync(f, h);
  await p.setInputFiles('#nciFile', f); await p.waitForSelector('.nciErr', { timeout: 10000 });
  chk('broken NetCDF-4 file (signature only): error code H5-02 shown, with the nccopy -k classic fallback and the report button', /Error code H5-02/.test(await p.textContent('.nciErr')) && /nccopy -k classic/.test(await p.textContent('.nciErr')) && await p.isVisible('#nciErrReport'));
  await p.screenshot({ path: SHOT + '8_netcdf4.png' }); await p.click('#nciClose'); fs.unlinkSync(f); }
// ---- position editing ----
await p.fill('#nciLat', '40.5'); await p.dispatchEvent('#nciLat', 'change'); await p.waitForTimeout(200);
chk('editing the latitude moves the anchor and warns that the seabed grid stays', await p.evaluate(() => window.__sonarTDA.state.area.geo.lat === 40.5 && window.__sonarTDA.state.area.lat0 === 40.5) && /Import it again/.test(await p.textContent('#nciProv')));
await p.uncheck('#nciGeoOn'); await p.waitForTimeout(200);
chk('unticking the real position clears the anchor', await p.evaluate(() => window.__sonarTDA.state.area.geo === null));
await settle(/Plan: draft/);

// ---- v60: preview, box drag/resize/typed bounds, gridded T/S (cmems_front.nc: a front at 40 W), Section shows range-varying water ----
await p.setInputFiles('#nciFile', FIX + 'cmems_front.nc'); await p.waitForSelector('#nciUseGrid', { timeout: 10000 }); await p.waitForTimeout(500);
{ const facts = await p.textContent('#nciBoxFacts');
  chk('preview: box facts show the area size (nm), land share, scenario size (KB) and the bounds inputs', /Area: \d+ nm square/.test(facts) && /Land or no data in the box: \d+ %/.test(facts) && /Scenario file: about \d+ KB/.test(facts) && /gridded ocean \d+ × \d+ nodes × 8 levels/.test(facts) && (await p.inputValue('#nciBS')) !== '', facts.replace(/\s+/g, ' ').slice(0, 260));
  chk('preview: depth selector lists the file levels; the slice is drawn', (await p.locator('#nciLev option').count()) === 8 && await p.isVisible('#nciLev'));
  await p.screenshot({ path: SHOT + '9_preview.png' });
  const geo = async () => p.evaluate(() => { const v = k => +document.getElementById(k).value; return { S: v('nciBS'), N: v('nciBN'), W: v('nciBW'), E: v('nciBE') }; });
  const px = async (lat, lon) => { const r = await p.locator('#nciMap').boundingBox(); return { x: r.x + (lon - (-42 - 0.32)) / (4.64) * r.width, y: r.y + ((36 + 0.24) - lat) / 3.48 * r.height }; };
  const g0 = await geo(), c0 = await px((g0.S + g0.N) / 2, (g0.W + g0.E) / 2);
  await p.mouse.move(c0.x, c0.y); await p.mouse.down(); await p.mouse.move(c0.x - 30, c0.y + 10, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(200);
  const g1 = await geo();
  chk('dragging the box moves it (west and south)', g1.W < g0.W - 0.2 && g1.S < g0.S - 0.05, JSON.stringify([g0, g1]));
  const k1 = await px(g1.N, g1.E); await p.mouse.move(k1.x, k1.y); await p.mouse.down(); await p.mouse.move(k1.x - 25, k1.y + 25, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(200);
  const g2 = await geo();
  chk('dragging a corner resizes the box', g2.N - g2.S < g1.N - g1.S - 0.2, JSON.stringify(g2));
  await p.fill('#nciBS', '33.6'); await p.fill('#nciBN', '35.4'); await p.fill('#nciBW', '-41.1'); await p.fill('#nciBE', '-38.9'); await p.click('#nciBSet'); await p.waitForTimeout(200);
  chk('typed bounds set the box (square covering them)', /Area: 1(0[89]|1\d) nm square centred 34\.5 N 40\.0 W/.test(await p.textContent('#nciBoxFacts')), (await p.textContent('#nciBoxFacts')).slice(0, 80));
  await p.selectOption('#nciLev', '4'); await p.waitForTimeout(300);
  chk('changing the depth level redraws the preview (label names 150 m)', /at 150 m/.test(await p.evaluate(() => document.getElementById('nciBoxFacts').textContent)));
  await p.click('#nciUseGrid'); await p.waitForFunction(() => /Done/.test(document.getElementById('nciOMsg').textContent), null, { timeout: 20000 });
  const G = await p.evaluate(() => { const A = window.__sonarTDA.state.area; return { on: A.oceanGrid && A.oceanGrid.enabled, nx: A.oceanGrid && A.oceanGrid.nx, L: A.oceanGrid && A.oceanGrid.z.length, size: A.sizeM / 1852, geo: A.geo, mode: window.__sonarTDA.state.ocean.mode }; });
  chk('Use the box as a gridded ocean: grid stored, area fitted to the box, centre profile as fallback', G.on && G.nx >= 5 && G.L === 8 && G.mode === 'points' && Math.abs(G.geo.lat - 34.5) < 0.01, JSON.stringify(G));
  await p.screenshot({ path: SHOT + '10_grid_done.png' }); await p.click('#nciClose');
  chk('Ocean tab provenance names the gridded ocean', /gridded from cmems_front\.nc/.test(await p.textContent('#nciProv')));
  await p.click('#planTabs button[data-t="ocean"]'); await settle(/Plan: draft/); await p.screenshot({ path: SHOT + '11_map_grid.png' });
  await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms.find(q => q.id === S.sensorId); o.x = -40000; o.y = 0; S._secBearing = 90; });
  await p.click('#viewSwitch button[data-v="section"]'); await settle(/Updated/);
  const rd = await p.evaluate(() => { const r = window.__sonarTDA.secRangeDep(); if (!r || !r.grid) return null; const t0 = r.fars[0].nodes[0].T, t1 = r.fars[r.fars.length - 1].nodes[0].T; return { n: r.fars.length, t0, t1 }; });
  chk('Section water comes from the grid and varies with range across the front (surface T west vs east)', rd && rd.n > 5 && rd.t1 - rd.t0 > 2, JSON.stringify(rd));
  const txt = await p.evaluate(() => document.body.innerText);
  const m = txt.match(/c at (\d+) m ([\d.]+)–([\d.]+) m\/s along this section/);
  chk('Section readout reports the gridded ocean and a range-varying sound speed', /Gridded ocean/.test(txt) && m && +m[3] - +m[2] > 3, m ? m[0] : 'no readout');
  chk('Section banner names the gridded ocean', /gridded from cmems_front\.nc/.test(await p.textContent('#secBannerText')));
  await p.screenshot({ path: SHOT + '12_section_grid.png' });
  await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/); await p.click('#planTabs button[data-t="ocean"]');
  await p.click('#nciProv [data-nci="nogrid"]'); await p.waitForTimeout(200);
  chk('"Use one profile instead" switches the grid off and keeps it', await p.evaluate(() => { const g = window.__sonarTDA.state.area.oceanGrid; return g && g.enabled === false; }) && await p.isVisible('#nciProv [data-nci="ogrid"]'));
  await settle(/Plan: draft/); }
chk('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close();
console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
