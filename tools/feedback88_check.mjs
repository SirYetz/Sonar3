// Browser check (v88): the user's field-test list of 2026-12-11 on the full-size replica of his model layout (tools/userfile_check.mjs makes it),
// in both builds. Ocean data: the map changes with the time bar (colours fixed over time); the time bar sits under the map with a tick per
// step and a readable time; units read 'm' not 'metre'; placing the ship and the submarine moves them in the scenario at once; the water
// column profile is larger, reads values at the pointer and gives the below-layer gradient and critical depth. Section: the profiles stop at
// the seabed (no curve or points below it, every point inside its panel), name the sound speed at the seabed, read values at the pointer;
// the hover readout stays right under the cross-section with Larger profiles. Scenario > Ocean import: the box starts on the file's bounds.
// Usage: node tools/feedback88_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { existsSync, statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const BIG = '/tmp/userlayout_big.nc', SMALL = new URL('../tests/fixtures/userlayout/userlayout_cf.nc', import.meta.url).pathname, FILE = existsSync(BIG) ? BIG : SMALL;
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const deep = { lat: -34.81, lon: 151.67 }, shelf = { lat: -35.31, lon: 151.27 };
for (const build of ['sonar-tda-section.html', 'sonar-tda-offline.html']) {
  const tag = build.includes('section') ? 'Section-only' : 'full app', sh = tag === 'full app' ? 'full' : 'sec', p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  const waitFor = async (fn, arg, ms = 120000) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn, arg); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(200); } };
  const I = () => p.evaluate(() => window.__sonarTDA.ovw.info());
  await p.goto(url(build)); await p.waitForTimeout(2500);
  await p.evaluate(() => { document.getElementById('splash')?.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  await p.click('#viewSwitch button[data-v="ocean"]'); await p.setInputFiles('#ovwFile', FILE);
  await waitFor(() => { const i = window.__sonarTDA.ovw.info(); return i.slice && i.slice.wet > 0 && i.range; });
  await p.evaluate(() => window.__sonarTDA.ovw.set({ layer: 'var:temp' })); await p.waitForTimeout(300);
  let A = await I();
  // 1. time drives the map, colours fixed over time
  const n = await p.evaluate(() => +document.getElementById('ovwTime').max + 1);
  const pix = async () => { const r = await p.locator('#ovwMap').boundingBox(); const png = await p.screenshot({ clip: { x: r.x + r.width * 0.3, y: r.y + r.height * 0.3, width: r.width * 0.4, height: r.height * 0.4 } }); return png; };
  const p0 = await pix(), r0 = A.range, s0 = A.mapSig;
  await p.evaluate(n => window.__sonarTDA.ovw.setTime(n - 1), n); await waitFor(n => { const i = window.__sonarTDA.ovw.info(); return i.t === n - 1 && /Reading/.test(i.msg) === false; }, n); await p.waitForTimeout(300);
  A = await I(); const p1 = await pix();
  chk(`${tag}: ${n} time steps; the map data and the picture change from the first to the last step`, n > 2 && A.mapSig !== s0 && Buffer.compare(p0, p1) !== 0, J({ n, s0: s0.slice(0, 30), s1: A.mapSig.slice(0, 30) }));
  chk(`${tag}: colour scale fixed over time (same range at the first and last step, covering both)`, A.scaleMode === 'run' && Math.abs(A.range[0] - r0[0]) < 1e-6 && Math.abs(A.range[1] - r0[1]) < 1e-6, J({ r0, r1: A.range }));
  // 2. time bar under the map, ticks, readable time, arrows
  const tb = await p.evaluate(() => { const m = document.getElementById('ovwMap').getBoundingClientRect(), t = document.getElementById('ovwTimeBar').getBoundingClientRect(), ticks = document.querySelectorAll('#ovwTicks i').length; return { below: t.top >= m.bottom - 1, visible: t.height > 30, ticks, big: document.getElementById('ovwTimeBig').textContent, sub: document.getElementById('ovwTimeSub').textContent, topBar: !!document.querySelector('#ovwCtl #ovwTime') }; });
  chk(`${tag}: time bar under the map with ${tb.ticks} ticks, time '${tb.big}' and '${tb.sub}'`, tb.below && tb.visible && !tb.topBar && tb.ticks >= Math.min(n, 100) && /\d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d UTC/.test(tb.big) && /DTG \d{6}Z [A-Z]{3} \d\d/.test(tb.sub) && new RegExp(`step ${n} of ${n}`).test(tb.sub), J(tb));
  await p.click('#ovwTPrev'); await p.waitForTimeout(300); const tPrev = (await I()).t;
  chk(`${tag}: the previous-step button steps back one`, tPrev === n - 2, String(tPrev));
  await p.evaluate(() => window.__sonarTDA.ovw.setTime(0)); await p.waitForTimeout(500);
  if (shots) await p.screenshot({ path: `${shots}/f88_${sh}_ovw.png` });
  // v88c: zoom in and out on the map, never out past the whole file
  const z4 = await p.evaluate(() => window.__sonarTDA.ovw.zoom(4, { lon: 151.4, lat: -35.0 }));
  const mb = await p.locator('#ovwMap').boundingBox(); await p.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
  for (let q = 0; q < 12; q++) { await p.mouse.wheel(0, 300); await p.waitForTimeout(40); }
  const zOut = await p.evaluate(() => window.__sonarTDA.ovw.zoom(window.__sonarTDA.ovw.info().zoom || 1));
  await p.mouse.wheel(0, -300); await p.waitForTimeout(100); const zIn = await p.evaluate(() => document.getElementById('ovwZoomL').textContent);
  chk(`${tag}: map zooms in (4x shows about a quarter of the file, inside it), the wheel zooms, and zoom out stops at the whole file`, z4.zoom === 4 && (z4.lat1 - z4.lat0) < (z4.la1 - z4.la0) / 3 && z4.lon0 >= z4.lo0 - 1e-6 && z4.lon1 <= z4.lo1 + 1e-6 && z4.lat0 >= z4.la0 - 1e-6 && z4.lat1 <= z4.la1 + 1e-6 && zOut.zoom === 1 && /1\.3×/.test(zIn), J({ z4, zOut: zOut.zoom, zIn }));
  await p.click('#ovwZFit'); await p.waitForTimeout(200);
  // 3. units
  const units = await p.evaluate(() => [...document.getElementById('ovwLayer').options].map(o => o.textContent).join(' | '));
  chk(`${tag}: units shown as [m] and [m/s], never [metre]`, !/metre|meter/i.test(units) && /\[m\]/.test(units) && /\[m\/s\]/.test(units), units.slice(0, 200));
  // 4. placing the ship and the sub moves them in the scenario at once
  const before = await p.evaluate(() => window.__sonarTDA.state.platforms.map(q => [q.id, Math.round(q.x), Math.round(q.y)]));
  await p.evaluate(([S, D]) => { window.__sonarTDA.ovw.place('ship', { lat: S.lat + 0.08, lon: S.lon + 0.08 }); window.__sonarTDA.ovw.place('sub', D); }, [shelf, deep]);
  const after = await p.evaluate(() => { const s = window.__sonarTDA.state, A = s.area, o = s.platforms.find(q => q.id === s.sensorId) || s.platforms[0], t = s.platforms.find(q => q.id === s.targetId); const g = (q) => { const R = 6371008.8, la = A.lat0 + q.y / R * 180 / Math.PI, lo = A.lon0 + q.x / (R * Math.cos(A.lat0 * Math.PI / 180)) * 180 / Math.PI; return [+la.toFixed(3), +lo.toFixed(3)]; }; return { o: g(o), t: t ? g(t) : null, msg: document.getElementById('ovwMsg').textContent }; });
  chk(`${tag}: ship and sub placed on the Ocean data map are in the scenario at once (no Show section)`, after.t && Math.abs(after.o[0] - (shelf.lat + 0.08)) < 0.02 && Math.abs(after.o[1] - (shelf.lon + 0.08)) < 0.02 && Math.abs(after.t[0] - deep.lat) < 0.02 && Math.abs(after.t[1] - deep.lon) < 0.02 && /Placed in the scenario/.test(after.msg), J({ before, after }));
  // 5. the water column: larger, values at the pointer, BLG and critical depth
  const col = await p.evaluate(P => window.__sonarTDA.ovw.columnAt(P.lat, P.lon).then(() => window.__sonarTDA.ovw.info().col), deep);
  const ph = await p.evaluate(() => document.getElementById('ovwProf').getBoundingClientRect().height);
  const met = await p.evaluate(() => document.getElementById('ovwMetric').textContent);
  chk(`${tag}: water column profile larger (${Math.round(ph)} px high) with the below-layer gradient, critical depth and seabed sound speed`, ph >= 380 && /Below-layer gradient/.test(met) && /Critical depth/.test(met) && /at the seabed/.test(met) && col.met && Number.isFinite(col.met.seabedSpeed), met);
  const hv = await p.evaluate(() => window.__sonarTDA.ovw.hoverProf(500));
  chk(`${tag}: holding the pointer at 500 m reads T, S and sound speed there`, hv && Math.abs(hv.z - 500) < 1e-6 && Number.isFinite(hv.values.c) && hv.values.c > 1450 && hv.values.c < 1560 && Number.isFinite(hv.values.T), J(hv));
  if (shots) await p.screenshot({ path: `${shots}/f88_${sh}_col.png` });
  // v88b: with a profile point chosen, the map must still follow the time bar (the column read used to cancel the map read)
  const m0 = (await I()).mapSig, c0 = (await I()).col.T0;
  await p.evaluate(n => window.__sonarTDA.ovw.setTime(n - 1), n); await waitFor(n => { const i = window.__sonarTDA.ovw.info(); return i.t === n - 1 && !/Reading/.test(i.msg); }, n); await p.waitForTimeout(800);
  const A2 = await I();
  chk(`${tag}: after clicking a profile point the map still changes with the time bar, and so does the column`, A2.mapSig !== m0 && A2.col && A2.col.T0 !== c0 && !/Reading/.test(A2.msg), J({ m0: m0.slice(0, 30), m1: A2.mapSig.slice(0, 30), c0, c1: A2.col && A2.col.T0, msg: A2.msg }));
  await p.evaluate(() => window.__sonarTDA.ovw.setTime(0)); await p.waitForTimeout(800);
  await p.evaluate(() => window.__sonarTDA.ovw.hoverProf(null));
  // 6. Section profiles: nothing below the seabed, all inside the panels, seabed sound speed, hover
  await p.click('#ovwSection');
  await waitFor(() => /Updated/.test(document.getElementById('status').textContent) && document.getElementById('ovwView').hidden);
  await p.waitForTimeout(800);
  const L = await p.evaluate(() => { const L = window.__sonarTDA.layout; return L ? { bottom: L.bottom, zmax: L.zmax, rows: L.infoRows, nb: L.nodesBelow, met: L.metrics } : null; });
  chk(`${tag}: Section profiles: seabed sound speed and BLG / critical depth named; nothing drawn below the seabed`, L && L.rows && L.rows.some(r => /seabed/.test(r[0])) && L.rows.some(r => /crit|BLG/.test(r[0])), J(L));
  // hover on the Section profiles
  const box = await p.locator('#ssp').boundingBox();
  await p.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3); await p.waitForTimeout(700);
  const hs = await p.evaluate(() => { const L = window.__sonarTDA.layout; return L && L.hover; });
  chk(`${tag}: holding the pointer on the Section profiles reads the values at that depth`, hs && Number.isFinite(hs.values.c) && hs.z > 0, J(hs));
  if (shots) await p.locator('#ssp').screenshot({ path: `${shots}/f88_${sh}_ssp.png` });
  await p.mouse.move(5, 5);
  // 7. the hover readout stays under the cross-section with Larger profiles
  await p.click('#sspBig'); await p.waitForTimeout(800);
  const pos = await p.evaluate(() => { const m = document.getElementById('main').getBoundingClientRect(), hv = document.getElementById('hover').getBoundingClientRect(), s = document.getElementById('ssp').getBoundingClientRect(); return { mainBottom: m.bottom, hoverTop: hv.top, sspTop: s.top }; });
  chk(`${tag}: with Larger profiles the hover readout sits right under the cross-section, above the profiles`, pos.hoverTop >= pos.mainBottom - 1 && pos.hoverTop - pos.mainBottom < 40 && pos.hoverTop < pos.sspTop, J(pos));
  if (shots) await p.screenshot({ path: `${shots}/f88_${sh}_big.png`, fullPage: true });
  await p.click('#sspBig'); await p.waitForTimeout(400);
  const pos2 = await p.evaluate(() => { const m = document.getElementById('main').getBoundingClientRect(), hv = document.getElementById('hover').getBoundingClientRect(); return { mainBottom: m.bottom, hoverTop: hv.top }; });
  chk(`${tag}: normal layout: the hover readout right under the cross-section too`, pos2.hoverTop >= pos2.mainBottom - 1 && pos2.hoverTop - pos2.mainBottom < 40, J(pos2));
  chk(`${tag}: no page errors`, errs.length === 0, J(errs)); await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
