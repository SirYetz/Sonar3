// Browser check (v82): the Ocean data view in both builds with the curvilinear model fixture (tests/fixtures/curvi/shoc_like_cdf2.nc): layers,
// depth and time, the map ON SCREEN, the water column, ship and submarine -> Section through the file's water and seabed, 3D surface, built-in ocean.
// Usage: node tools/oceanview_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname, FX = new URL('../tests/fixtures/curvi/', import.meta.url).pathname;
const info = p => p.evaluate(() => window.__sonarTDA.ovw.info());
const waitFor = async (p, fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(150); } };
// distinct colours in the map region of a screenshot (the composited page, not the canvas buffer)
const variety = async (p, sel) => { const r = await p.locator(sel).boundingBox(); const png = await p.screenshot({ clip: r }); return p.evaluate(async b64 => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, s = new Set(); for (let i = 0; i < d.length; i += 4 * 7) s.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4)); return s.size; }, png.toString('base64')); };

for (const build of ['sonar-tda-offline.html', 'sonar-tda-section.html']) {
  const tag = build.includes('section') ? 'Section-only' : 'full app', p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url(build)); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  const btns = await p.evaluate(() => [...document.querySelectorAll('#viewSwitch button')].map(b => b.dataset.v).join());
  chk(`${tag}: view switch has Ocean data`, tag === 'full app' ? btns === 'section,scenario,ocean,planner,engage' : btns === 'section,ocean', btns);
  await p.click('#viewSwitch button[data-v="ocean"]'); await p.waitForTimeout(300);
  chk(`${tag}: Ocean data view shown, Section plots hidden, empty-state message`, await p.isVisible('#ovwView') && !(await p.isVisible('#plotRow')) && await p.isVisible('#ovwEmpty'));
  await p.setInputFiles('#ovwFile', FX + 'shoc_like_cdf2.nc');
  await waitFor(p, () => { const i = window.__sonarTDA.ovw.info(); return i.slice && i.slice.wet > 0; });
  let I = await info(p);
  chk(`${tag}: curvilinear model file opens: temperature first, model fields and currents listed`, I.layer === 'var:temp' && ['var:salt', 'vec:u', 'var:sound', 'var:dens', 'var:eta', 'var:botz', 'var:sonic_depth', 'var:sound_channel', 'vec:wind_u'].every(k => I.layers.includes(k)) && I.depths.length === 10, J(I.layers));
  chk(`${tag}: source line names the file and the resampling`, /shoc_like_cdf2\.nc/.test(I.src) && /curvilinear/.test(I.src), I.src);
  const v1 = await variety(p, '#ovwMap'); chk(`${tag}: temperature map ON SCREEN (colours ${v1})`, v1 > 30);
  if (shots) await p.screenshot({ path: `${shots}/ovw_${tag === 'full app' ? 'full' : 'sec'}_temp.png` });
  await p.evaluate(() => window.__sonarTDA.ovw.set({ layer: 'vec:u', depthIndex: 2, t: 2 })); await waitFor(p, () => window.__sonarTDA.ovw.info().layer === 'vec:u' && window.__sonarTDA.ovw.info().slice && !/Reading/.test(window.__sonarTDA.ovw.info().msg));
  I = await info(p); chk(`${tag}: currents at 20 m, last time step`, I.layer === 'vec:u' && I.t === 2 && I.slice.wet > 0 && /20 m/.test(await p.textContent('#ovwDepthL')), J(I.slice));
  if (shots) await p.screenshot({ path: `${shots}/ovw_${tag === 'full app' ? 'full' : 'sec'}_currents.png` });
  const col = await p.evaluate(() => window.__sonarTDA.ovw.columnAt(-34.7, 151.9).then(c => c && { wet: c.wetLevels, sld: c.sld, bottom: c.bottom, cs: c.cSource }));
  chk(`${tag}: water column at a point: levels to the bottom, SLD, sound speed from the file`, col && col.wet >= 5 && Number.isFinite(col.sld) && /file \(sound\)/.test(col.cs), J(col));
  chk(`${tag}: column panel text`, /Sonic layer depth/.test(await p.textContent('#ovwCol')) && !(await p.isDisabled('#ovwUseProf')));
  await p.evaluate(() => window.__sonarTDA.ovw.set({ layer: 'var:temp', depthIndex: 0, t: 1, ship: { lat: -34.62, lon: 151.75 }, sub: { lat: -34.80, lon: 152.05 } })); await p.waitForTimeout(600);
  chk(`${tag}: ship and sub placed: range in kyd and bearing`, /kyd/.test(await p.textContent('#ovwPair')) && !(await p.isDisabled('#ovwSection')), await p.textContent('#ovwPair'));
  if (shots) await p.screenshot({ path: `${shots}/ovw_${tag === 'full app' ? 'full' : 'sec'}_pair.png` });
  // 3D surface
  await p.click('#ovw3d'); await p.waitForTimeout(2500);
  const V = await p.evaluate(() => { const i = window.__sonarTDA.view3d.info(); return { open: i.open, title: i.title, sheet: i.sheet, mode: i.mode, err: i.err, m: i.markers.map(m => m.text) }; });
  chk(`${tag}: 3D surface: open, surface field sheet, ship and submarine`, V.open && V.sheet && /Ocean data/.test(V.title) && V.m.some(t => /Ship/.test(t)) && V.m.some(t => /Submarine/.test(t)), J(V));
  if (shots) await p.screenshot({ path: `${shots}/ovw_${tag === 'full app' ? 'full' : 'sec'}_3d.png` });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  // Section between them
  await p.click('#ovwSection'); await p.waitForTimeout(1500);
  const S = await p.evaluate(() => { const st = window.__sonarTDA.state, A = st.area; return { geo: A.geo, og: !!(A.oceanGrid && A.oceanGrid.enabled !== false), terr: A.terrain.type, size: A.sizeM / 1852, view: document.getElementById('ovwView').hidden }; });
  chk(`${tag}: Show section: scenario moved between them, file water (gridded) and seabed, Section view open`, S.geo && Math.abs(S.geo.lat + 34.71) < 0.05 && S.og && S.terr === 'grid' && S.view, J(S));
  await waitFor(p, () => /Updated/.test(document.getElementById('status').textContent), 60000);
  if (shots) await p.screenshot({ path: `${shots}/ovw_${tag === 'full app' ? 'full' : 'sec'}_section.png` });
  // built-in ocean around the (now real) position
  await p.click('#viewSwitch button[data-v="ocean"]'); await p.waitForTimeout(300);
  await p.click('#ovwWoa'); await waitFor(p, () => /World Ocean Atlas/.test(window.__sonarTDA.ovw.info().src) && window.__sonarTDA.ovw.info().slice);
  I = await info(p); chk(`${tag}: built-in ocean: WOA temperature and computed sound speed, layer depth and channel axis`, ['der:c', 'der:sld', 'der:axis'].every(k => I.layers.includes(k)) && I.slice.wet > 0, J(I.layers));
  chk(`${tag}: no page errors`, errs.length === 0, J(errs)); await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
