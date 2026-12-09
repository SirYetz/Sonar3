// Browser check (v78): the World map and the built-in seabed; GEBCO GeoTIFF and zip imports through the Ocean tab; unit positions in latitude and
// longitude. Usage: node tools/worldmap_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), FIX = new URL('../tests/fixtures/gebco/', import.meta.url).pathname;
const url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const variety = p => p.evaluate(() => { const a = document.getElementById('wmCv'), c = document.createElement('canvas'); c.width = 200; c.height = 120; const g = c.getContext('2d'); g.drawImage(a, 0, 0, 200, 120); const d = g.getImageData(0, 0, 200, 120).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)); return s.size; });
const W = p => p.evaluate(() => window.__sonarTDA.plan.world.info());
const A = p => p.evaluate(() => { const S = window.__sonarTDA.state, A = S.area, g = A.terrain.grid; return { geo: A.geo, sizeNm: A.sizeM / 1852, type: A.terrain.type, src: g && g.source && g.source.file, note: g && g.source && g.source.note, nx: g && g.nx, units: S.platforms.map(q => ({ id: q.id, name: q.name, x: q.x, y: q.y })) }; });

const p = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(2000);
chk('World button on the map toolbar', await p.isVisible('#pvWorld'));
await p.click('#pvWorld'); await p.waitForTimeout(1500);
let I = await W(p);
chk('opens; with no real position the box starts off Sydney (35 S 151.8 E, 120 nm) and says so', I.open && Math.abs(I.box.lat + 35) < 1e-9 && Math.abs(I.box.lon - 151.8) < 1e-9 && I.box.sizeNm === 120 && /no real position/.test(I.msg), J(I.box));
chk('built-in seabed covers the box', /covers the box/.test(I.cov), I.cov);
const v0 = await variety(p); chk('map drawn: seabed shading, coast, grid (many colours)', v0 > 40, 'colours ' + v0);
if (shots) await p.screenshot({ path: shots + '/wm_open.png' });
await p.click('#wmFitR'); await p.waitForTimeout(400); if (shots) await p.screenshot({ path: shots + '/wm_region.png' });
// hover read-out over the Tasman Sea
const box = await p.locator('#wmWrap').boundingBox();
const tas = await p.evaluate(() => window.__sonarTDA.plan.world.toPx(-36, 157)); await p.mouse.move(box.x + tas.x, box.y + tas.y); await p.waitForTimeout(150);
I = await W(p); chk('hover reads position and depth (Tasman Sea 4000-5500 m)', /36°00\.\d′S 157°00\.\d′E/.test(I.read) && /depth (4\d{3}|5[0-4]\d{2}) m/.test(I.read), I.read);
// typed box (EAXA), then Use this box
await p.click('#wmFitB'); await p.waitForTimeout(300);
await p.fill('#wmLat', '35 30 S'); await p.press('#wmLat', 'Enter'); await p.fill('#wmLon', '151 30.0 E'); await p.press('#wmLon', 'Enter'); await p.fill('#wmSize', '100'); await p.press('#wmSize', 'Enter'); await p.waitForTimeout(200);
I = await W(p); chk('typed centre and side (35 30 S, 151 30.0 E, 100 nm)', Math.abs(I.box.lat + 35.5) < 1e-9 && Math.abs(I.box.lon - 151.5) < 1e-9 && I.box.sizeNm === 100, J(I.box));
const before = await A(p);
await p.click('#wmApply'); await p.waitForTimeout(1500);
let S = await A(p);
chk('Use this box: area at 35.5 S 151.5 E, 100 nm', S.geo && Math.abs(S.geo.lat + 35.5) < 1e-9 && Math.abs(S.geo.lon - 151.5) < 1e-9 && Math.abs(S.sizeNm - 100) < 1e-9, J(S.geo));
chk('Use this box: seabed cut from the built-in grid (named, not for navigation)', S.type === 'grid' && /Built-in seabed: ETOPO 2022, 1 arc-minute/.test(S.src) && /Not for navigation/.test(S.note) && S.nx >= 100, J([S.src, S.nx]));
chk('Use this box (no earlier position): units keep their place in the box', S.units.every((u, i) => Math.abs(u.x - before.units[i].x) < 1 && Math.abs(u.y - before.units[i].y) < 1));
I = await W(p); chk('message confirms the move and the seabed', /Scenario now centred at 35°30\.0′S 151°30\.0′E, 100 nm square\. Seabed cut/.test(I.msg), I.msg);
await p.click('#wmClose'); await p.waitForTimeout(1500);
// map in the Scenario view now shows the coast (land west of the centre near Jervis Bay)
chk('the seabed includes the coast (land cells west of the centre)', /cells are land/.test(S.note), S.note);
if (shots) await p.screenshot({ path: shots + '/wm_scenario_after.png' });
// unit position fields
await p.click('#planTabs button[data-t="units"]').catch(() => {}); await p.waitForTimeout(300);
const posShown = await p.isVisible('#pfPosL'); chk('Units tab: Position shown once the area has a real position', posShown);
if (posShown) {
  await p.fill('#pfLat', '35 40.0 S'); await p.fill('#pfLon', '151 40.0 E'); await p.press('#pfLon', 'Enter'); await p.waitForTimeout(300);
  const u = await p.evaluate(() => { const S = window.__sonarTDA.state, i = +document.getElementById('pfList').value, q = S.platforms[i]; return { x: q.x, y: q.y, lat: document.getElementById('pfLat').value, lon: document.getElementById('pfLon').value }; });
  chk('typed unit position moves the unit (10 nm south, about 8 nm east of the centre)', Math.abs(u.y + 10 * 1852) < 60 && Math.abs(u.x - 10 * 60 * Math.cos(35.6 * Math.PI / 180) * 1852 / 60 * 1) < 600 && u.lat === '35°40.0′S' && u.lon === '151°40.0′E', J(u));
  await p.fill('#pfLat', '20 00 S'); await p.press('#pfLat', 'Enter'); await p.waitForTimeout(200);
  chk('a position outside the area is refused with a message', /outside the area/.test(await p.textContent('#status')));
}
// reopen: keep real positions by default; drag the box east; place a unit by clicking; resize from a corner
await p.click('#pvWorld'); await p.waitForTimeout(800);
I = await W(p); chk('reopened at the area; units keep real positions by default', Math.abs(I.box.lat + 35.5) < 1e-9 && await p.isChecked('#wmKeepE'));
const c0 = await p.evaluate(() => window.__sonarTDA.plan.world.toPx(-35.5, 151.5));
await p.mouse.move(box.x + c0.x, box.y + c0.y); await p.mouse.down(); await p.mouse.move(box.x + c0.x + 60, box.y + c0.y, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
I = await W(p); chk('dragging the box moves it east', I.box.lon > 151.55 && Math.abs(I.box.lat + 35.5) < 0.05, J(I.box));
const cr = I.corners[2]; await p.mouse.move(box.x + cr.x, box.y + cr.y); await p.mouse.down(); await p.mouse.move(box.x + cr.x + 40, box.y + cr.y - 40, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(200);
const I2 = await W(p); chk('dragging a corner makes the box bigger', I2.box.sizeNm > I.box.sizeNm + 5, `${I.box.sizeNm} -> ${I2.box.sizeNm}`);
const firstId = (await A(p)).units[0].id, firstName = (await A(p)).units[0].name;
await p.evaluate(id => window.__sonarTDA.plan.world.pick(id), firstId);
const tgt = await p.evaluate(b => window.__sonarTDA.plan.world.toPx(b.lat - 0.2, b.lon + 0.1), I2.box);
await p.mouse.click(box.x + tgt.x, box.y + tgt.y); await p.waitForTimeout(200);
const plan = await p.evaluate(() => window.__sonarTDA.plan.world.plan());
chk('clicking the map places the picked unit', plan.placed[firstId] && Math.abs(plan.placed[firstId].lat - (I2.box.lat - 0.2)) < 0.02, J(plan.placed));
await p.click('#wmApply'); await p.waitForTimeout(1200);
I = await W(p); const placedU = I.units.find(u => u.id === firstId);
chk('after applying, the placed unit sits where it was clicked', placedU && Math.abs(placedU.lat - (I2.box.lat - 0.2)) < 0.02 && Math.abs(placedU.lon - (I2.box.lon + 0.1)) < 0.02, J(placedU));
const others = I.units.filter(u => u.id !== firstId);
chk('after applying, the other units kept their real positions (inside the box)', others.every(u => u.inside), J(others.map(u => [u.name, u.inside])));
// zoomed in (1 arc-minute tiles) draws without errors
await p.evaluate(() => window.__sonarTDA.plan.world.setView({ ppd: 400 })); await p.waitForTimeout(800);
const v1 = await variety(p); chk('zoomed in (1 arc-minute tiles) the map still draws', v1 > 15, 'colours ' + v1);
if (shots) await p.screenshot({ path: shots + '/wm_zoom.png' });
// outside the region
await p.fill('#wmLat', '30 N'); await p.press('#wmLat', 'Enter'); await p.fill('#wmLon', '40 W'); await p.press('#wmLon', 'Enter'); await p.waitForTimeout(200);
I = await W(p); chk('a box outside the region says the seabed will be left as it is', /Outside the built-in seabed/.test(I.cov), I.cov);
await p.click('#wmApply'); await p.waitForTimeout(800); S = await A(p); I = await W(p);
chk('applied outside: area moved, seabed left as it was (still the built-in grid from before)', Math.abs(S.geo.lat - 30) < 1e-9 && /Built-in seabed/.test(S.src) && /left as it was/.test(I.msg), I.msg);
await p.keyboard.press('Escape'); await p.waitForTimeout(300);
chk('Esc closes the world map', !(await W(p)).open);
chk('World map: no page errors', errs.length === 0, J(errs));
// ---------------- GEBCO import through the Ocean tab ----------------
await p.evaluate(() => { const S = window.__sonarTDA.state; S.area.geo = null; });
await p.click('#planTabs button[data-t="ocean"]'); await p.waitForTimeout(300);
chk('Ocean tab: Import NetCDF or GeoTIFF, and World map…', /GeoTIFF/.test(await p.textContent('#nciOpen')) && await p.isVisible('#nciWorld'));
await p.setInputFiles('#nciFile', FIX + 'gebco_2026_luzon_strait.zip'); await p.waitForSelector('#nciUseSea', { timeout: 15000 });
const body = await p.textContent('#nciBody');
chk('GEBCO zip: inventory shows elevation, the TID line and the coverage', /elevation/.test(body) && /measured directly/.test(body) && /19\.00 to 21\.00/.test(body), body.slice(0, 400));
if (shots) await p.screenshot({ path: shots + '/wm_gebco_dialog.png' });
await p.click('#nciUseSea'); await p.waitForFunction(() => /Done/.test(document.getElementById('nciSMsg').textContent), null, { timeout: 15000 });
S = await A(p); chk('GEBCO zip: seabed from the GeoTIFF, with how it was measured', S.type === 'grid' && /gebco_2026_n21\.0_s19\.0_w120\.0_e122\.0/.test(S.src) && /measured directly/.test(S.note), J([S.src, S.note]));
await p.click('#nciClose'); await p.waitForTimeout(500);
await p.setInputFiles('#nciFile', FIX + 'gebco_2026_n-33.0_s-37.0_w150.0_e153.0_geotiff.tif'); await p.waitForSelector('#nciUseSea', { timeout: 15000 });
chk('GEBCO .tif on its own (no TID) opens too', /-37\.00 to -33\.00/.test(await p.textContent('#nciBody')));
await p.click('#nciClose');
chk('GEBCO import: no page errors', errs.length === 0, J(errs));
await p.close();
{ // Section-only build: GeoTIFF import there too, no World map
  const q = await b.newPage(), e2 = []; q.on('pageerror', e => e2.push(String(e).slice(0, 200)));
  await q.goto(url('sonar-tda-section.html')); await q.waitForTimeout(1500);
  const r = await q.evaluate(() => ({ world: !!document.getElementById('pvWorld') && document.getElementById('pvWorld').offsetParent !== null, imp: (document.getElementById('nciOpen') || {}).textContent || '' }));
  chk('Section-only build: no World map; the import reads GeoTIFF too', !r.world && /GeoTIFF/.test(r.imp), J(r));
  chk('Section-only build: no page errors', e2.length === 0, J(e2));
  await q.close();
}
await b.close();
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
