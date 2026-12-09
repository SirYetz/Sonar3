// Browser check (v79): World map layers (names, zones, contours, Section line), My areas (draw, type, import, on the Scenario map, saved in the
// scenario), the World map in the Section-only page, and "Every bearing" (fan of sections, polar diagram, choosing a bearing, 3D fan) in both builds.
// Usage: node tools/worldmap2_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync, writeFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const KML = '/tmp/wm2_area.kml';
writeFileSync(KML, '<?xml version="1.0"?><kml><Document><Placemark><name>Test KML area</name><Polygon><outerBoundaryIs><LinearRing><coordinates>151.0,-35.0,0 151.6,-35.0,0 151.6,-35.6,0 151.0,-35.6,0 151.0,-35.0,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Document></kml>');
const fanWait = async p => { for (let k = 0; k < 240; k++) { await p.waitForTimeout(500); const i = await p.evaluate(() => window.__sonarTDA.secFan.info()); if (!i.busy && i.list.length) return i; } return p.evaluate(() => window.__sonarTDA.secFan.info()); };

{ const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
  await p.click('#pvWorld'); await p.waitForTimeout(800);
  const W = () => p.evaluate(() => window.__sonarTDA.plan.world.info());
  await p.selectOption('#wmMonth', '7');
  const ap = await p.evaluate(() => { const w = window.__sonarTDA.plan.world; w.setBox({ lat: -35.3, lon: 151.3, sizeNm: 120 }); return w.apply(); });
  { const og = await p.evaluate(() => { const g = window.__sonarTDA.state.area.oceanGrid; return g && { file: g.source.file, label: g.source.timeLabel, enabled: g.enabled, nx: g.nx }; });
    chk('Use this box with Water ticked: the built-in ocean for July across the area', og && og.enabled && /World Ocean Atlas 2023, July/.test(og.file) && og.nx >= 2 && /Water: World Ocean Atlas July/.test(ap.notes.join(' ')), J([og, ap.notes])); }
  await p.click('#wmFitR'); await p.waitForTimeout(800); let I = await W();
  chk('region view: country and sea names (AUSTRALIA, Coral Sea, South China Sea)', ['AUSTRALIA', 'Coral Sea', 'South China Sea'].every(t => I.labels.some(l => l.text === t)), J(I.labels.map(l => l.text).slice(0, 30)));
  chk('all layers on by default, legend credits Marine Regions', Object.values(I.layers).every(Boolean) && /Marine Regions \(VLIZ\), CC BY 4\.0/.test(await p.textContent('#wmLegend')));
  await p.evaluate(() => window.__sonarTDA.plan.world.setView({ lat: -34.9, lon: 151.4, ppd: 120 })); await p.waitForTimeout(800); I = await W();
  chk('zoomed to the EAXA: Sydney and Wollongong named, Section line drawn from the sensor', I.labels.some(l => l.text === 'Sydney') && I.labels.some(l => l.text === 'Wollongong') && I.section && Math.hypot(I.section.x1 - I.section.x0, I.section.y1 - I.section.y0) > 50, J(I.section));
  if (shots) await p.screenshot({ path: shots + '/wm2_eaxa.png' });
  await p.uncheck('#wmL_places'); await p.waitForTimeout(300); I = await W(); chk('turning a layer off removes its names (and is remembered)', !I.labels.some(l => l.text === 'Sydney') && await p.evaluate(() => JSON.parse(localStorage.getItem('sonarTDA.wmLayers')).places === false));
  await p.check('#wmL_places');
  // draw an area
  const box = await p.locator('#wmWrap').boundingBox();
  await p.click('#wmDraw'); for (const [la, lo] of [[-34.6, 151.2], [-34.6, 151.8], [-35.2, 151.8]]) { const q = await p.evaluate(([a, o]) => window.__sonarTDA.plan.world.toPx(a, o), [la, lo]); await p.mouse.click(box.x + q.x, box.y + q.y); await p.waitForTimeout(80); }
  I = await W(); chk('drawing: three corners so far', I.drawing === 3, String(I.drawing));
  await p.click('#wmFinish'); await p.waitForTimeout(300);
  let A = await p.evaluate(() => window.__sonarTDA.state.area.mapAreas);
  chk('Finish adds the drawn area to the scenario', A.length === 1 && A[0].pts.length === 3 && Math.abs(A[0].pts[0][0] + 34.6) < 0.02, J(A));
  // type positions
  await p.click('#wmTypeB'); await p.fill('#wmTypeT', '35 40 S 151 10 E\n35 40 S 151 40 E\n36 00 S 151 40 E\n36 00 S 151 10 E'); await p.click('#wmTypeAdd'); await p.waitForTimeout(200);
  // import KML
  await p.setInputFiles('#wmFile', KML); await p.waitForTimeout(400);
  A = await p.evaluate(() => window.__sonarTDA.state.area.mapAreas);
  chk('typed and imported (KML) areas added', A.length === 3 && A[2].name === 'Test KML area' && A[1].pts.length === 4, J(A.map(a => a.name)));
  // rename and kind in the list
  const row = p.locator('#wmAreas > div').nth(2); await row.locator('select').selectOption('submarine'); await row.locator('input').fill('Sub area'); await row.locator('input').dispatchEvent('change'); await p.waitForTimeout(200);
  A = await p.evaluate(() => window.__sonarTDA.state.area.mapAreas); chk('rename and change kind', A[2].name === 'Sub area' && A[2].kind === 'submarine');
  I = await W(); chk('areas drawn and named on the world map', I.areas.length === 3 && I.labels.some(l => l.text === 'Sub area'), J(I.areas.map(a => a.name)));
  if (shots) await p.screenshot({ path: shots + '/wm2_areas.png' });
  await p.click('#wmRemember'); await p.waitForTimeout(100);
  await p.locator('#wmAreas > div').nth(0).locator('button').nth(1).click(); await p.waitForTimeout(200);
  chk('remove an area', (await p.evaluate(() => window.__sonarTDA.state.area.mapAreas.length)) === 2);
  await p.click('#wmRecall'); await p.waitForTimeout(200);
  chk('add remembered areas brings back the missing one only', (await p.evaluate(() => window.__sonarTDA.state.area.mapAreas.length)) === 3);
  await p.keyboard.press('Escape'); await p.waitForTimeout(800);
  const saved = await p.evaluate(() => JSON.parse(window.__sonarTDA.serialize()).state.area.mapAreas.length); chk('areas are saved in the scenario file', saved === 3, String(saved));
  if (shots) await p.screenshot({ path: shots + '/wm2_scenario_areas.png' });
  // the Ocean tab's built-in ocean row: change the month
  await p.click('#planTabs button[data-t="ocean"]'); await p.waitForTimeout(300);
  await p.selectOption('#nciClimM', '1'); await p.click('#nciClimUse'); await p.waitForTimeout(1500);
  { const og = await p.evaluate(() => window.__sonarTDA.state.area.oceanGrid.source.file); chk('Ocean tab: Built-in ocean, January, Use for this area', /January/.test(og) && /Done: January average/.test(await p.textContent('#nciClimMsg')), og); }
  if (shots) await p.screenshot({ path: shots + '/ocean_builtin.png' });
  // Every bearing (full app)
  await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(4000);
  chk('Section: Every bearing button', await p.isVisible('#secFanBtn'));
  await p.click('#secFanBtn'); let F = await fanWait(p);
  chk('Every bearing: 8 sections by default, the first on the Section bearing', F.list.length === 8 && Math.abs(F.list[0].brg - (await p.evaluate(() => window.__sonarTDA.secBearing()))) < 0.06, J(F.list.map(e => e.brg)));
  chk('Every bearing: the seabed differs by bearing here, so the ranges do too', new Set(F.list.map(e => Math.round(e.far2 / 500))).size > 2 || new Set(F.list.map(e => Math.round(e.far1 / 200))).size > 2, J(F.list.map(e => [e.far1, e.far2].map(Math.round))));
  chk('Every bearing: eight small sections and a polar diagram', (await p.locator('#sfnGrid figure').count()) === 8 && await p.isVisible('#sfnPolar'));
  if (shots) await p.screenshot({ path: shots + '/fan_panel.png' });
  const target = F.list[3].brg; await p.locator('#sfnGrid figure').nth(3).click(); await p.waitForTimeout(500);
  chk('clicking a section makes it the Section bearing', Math.abs((await p.evaluate(() => window.__sonarTDA.secBearing())) - target) < 0.06 && /Section bearing set to/.test((await p.evaluate(() => window.__sonarTDA.secFan.info())).msg));
  await p.selectOption('#sfnN', '4'); F = await fanWait(p); chk('4 bearings', F.list.length === 4);
  await p.click('#sfn3d'); await p.waitForTimeout(2000);
  const V = await p.evaluate(() => window.__sonarTDA.view3d.info()); chk('Show in 3D: four curtains round the sensor', V.open && V.curtains === 4 && /4 sections round the sensor/.test(V.note), J([V.curtains, V.note]));
  await p.click('#v3Close');
  chk('full app: no page errors', errs.length === 0, J(errs));
  await p.close(); }
{ // Section-only page
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url('sonar-tda-section.html')); await p.waitForTimeout(2500);
  chk('Section-only: World map… button', await p.isVisible('#sstWorld'));
  await p.click('#sstWorld'); await p.waitForTimeout(1200);
  const I = await p.evaluate(() => window.__sonarTDA.world.info());
  chk('Section-only: the World map opens with the box off Sydney', I.open && Math.abs(I.box.lat + 35) < 1e-9);
  await p.evaluate(() => { const w = window.__sonarTDA.world; w.setBox({ lat: 20, lon: 121, sizeNm: 100 }); w.apply(); w.close(); }); await p.waitForTimeout(4000);
  const S = await p.evaluate(() => { const A = window.__sonarTDA.state.area; return { geo: A.geo, src: A.terrain.grid && A.terrain.grid.source.file, bathy: window.__sonarTDA.secBathy().type }; });
  chk('Section-only: Use this box puts the section on the Luzon Strait seabed', S.geo && S.geo.lat === 20 && /Built-in seabed/.test(S.src) && S.bathy === 'sampled', J(S));
  chk('Section-only: and its water from the built-in ocean', await p.evaluate(() => /World Ocean Atlas/.test((window.__sonarTDA.state.area.oceanGrid || { source: {} }).source.file || '')));
  if (shots) await p.screenshot({ path: shots + '/sec_luzon.png' });
  await p.click('#secFanBtn'); const F = await fanWait(p);
  chk('Section-only: Every bearing works', F.list.length === 8, J(F.list.length));
  chk('Section-only: Every bearing has Show in 3D (v80)', await p.isVisible('#sfn3d') && !(await p.isDisabled('#sfn3d')));
  await p.click('#sfn3d'); await p.waitForTimeout(3000);
  { const n = await p.evaluate(() => { const i = window.__sonarTDA.view3d.info(); return { open: i.open, note: i.note }; }); chk('Section-only: the fan stands round the sensor in 3D', n.open && /8 sections round the sensor/.test(n.note || ''), J(n)); }
  if (shots) await p.screenshot({ path: shots + '/fan3d_section_only.png' });
  await p.keyboard.press('Escape');
  chk('Section-only: no page errors', errs.length === 0, J(errs));
  await p.close(); }
await b.close();
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
