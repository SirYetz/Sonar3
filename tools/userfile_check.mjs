// Browser check (v85): a full-size replica of the LAYOUT of the user's model output (tools/make_userlayout_fixture.py --big: CDF-2, 79 x 52 cells,
// 64 levels, 21 steps, 178 MB, 17 variables named and typed as in his Check a file reports) through what he will do with the real file, in both
// builds: Check a file (feedback line with every role and the curvilinear resampling), the Ocean data view (all layers, 64 levels, 21 steps, the
// map on screen, the seabed positive down, a water column that stops at the local seabed), then Show section (the Section through the file's
// water and seabed). Also the three small variants (tests/fixtures/userlayout: CF fill, 1e35 without a fill attribute, zeros below the seabed) give
// the same column. The replica is written to /tmp if missing (needs python3 with netCDF4; otherwise only the small variants run).
// Usage: node tools/userfile_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const BIG = '/tmp/userlayout_big.nc', SMALL = new URL('../tests/fixtures/userlayout/', import.meta.url).pathname;
if (!existsSync(BIG)) { try { execFileSync('python3', [new URL('./make_userlayout_fixture.py', import.meta.url).pathname, '--big', BIG], { stdio: 'inherit' }); } catch (e) { console.log('NOTE could not write the full-size replica: ' + e.message.slice(0, 120)); } }
const big = existsSync(BIG) ? BIG : SMALL + 'userlayout_cf.nc';
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const info = p => p.evaluate(() => window.__sonarTDA.ovw.info());
const waitFor = async (p, fn, ms = 60000) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(250); } };
const variety = async (p, sel) => { const r = await p.locator(sel).boundingBox(); const png = await p.screenshot({ clip: r }); return p.evaluate(async b64 => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, s = new Set(); for (let k = 0; k < d.length; k += 16) s.add((d[k] >> 3) + ',' + (d[k + 1] >> 3) + ',' + (d[k + 2] >> 3)); return s.size; }, png.toString('base64')); };
const deep = { lat: -34.81, lon: 151.67 }, shelf = { lat: -35.31, lon: 151.27 };   // offshore (about 4300 m) and shelf (about 330 m) model cells

for (const build of ['sonar-tda-section.html', 'sonar-tda-offline.html']) {
  const tag = build.includes('section') ? 'Section-only' : 'full app', p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url(build)); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  // 1. Check a file (full app: in the Scenario view's Ocean tab)
  if (tag === 'full app') { await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500); await p.click('#planTabs button[data-t="ocean"]'); await p.waitForTimeout(300); }
  if (await p.locator('#nciCheckFile').count()) {
    const t0 = Date.now(); await p.setInputFiles('#nciCheckFile', big);
    const rep = await waitFor(p, () => { const d = document.getElementById('ndgText'); return d && /FEEDBACK LINE/.test(d.textContent) ? d.textContent : null; }, 180000);
    const line = rep && (rep.match(/TDA v\d+ [^\n]*?\]/) || [''])[0];
    chk(`${tag}: Check a file on the ${big === BIG ? '178 MB replica' : 'small replica'} in ${((Date.now() - t0) / 1000).toFixed(1)} s: every role found, curvilinear resampled`, rep && /OK vars 17\/17 \[T S c z lat lon bathy time\]/.test(line) && /cv52x79/.test(line) && /resample the curvilinear grid/.test(rep) && /Seabed from botz \(heights below sea level, read as depth\)/.test(rep), line || (rep || '').slice(-300));
    if (shots && rep) await p.screenshot({ path: `${shots}/uf_${tag === 'full app' ? 'full' : 'sec'}_check.png` });
    if (await p.locator('#ndgClose').count()) await p.click('#ndgClose');
  } else chk(`${tag}: Check a file control present`, false);
  // 2. Ocean data view
  await p.click('#viewSwitch button[data-v="ocean"]'); await p.waitForTimeout(300);
  const t1 = Date.now(); await p.setInputFiles('#ovwFile', big);
  await waitFor(p, () => { const i = window.__sonarTDA.ovw.info(); return i.slice && i.slice.wet > 0; }, 180000);
  let I = await info(p);
  chk(`${tag}: Ocean data opens the file in ${((Date.now() - t1) / 1000).toFixed(1)} s: temperature first; salinity, currents, sound speed, density, sea level, seabed, sound channel, sonic depth, wind stress, Kz`, I.layer === 'var:temp' && ['var:salt', 'vec:u', 'var:sound', 'var:dens', 'var:eta', 'var:botz', 'var:sound_channel', 'var:sonic_depth', 'vec:wind_u', 'var:Kz'].every(k => I.layers.includes(k)), J(I.layers));
  chk(`${tag}: 64 depth levels and ${big === BIG ? 21 : 3} time steps`, I.depths.length === 64 && (await p.evaluate(() => +document.getElementById('ovwTime').max + 1)) === (big === BIG ? 21 : 3), J({ d: I.depths.length, tmax: await p.evaluate(() => document.getElementById('ovwTime').max) }));
  const v1 = await variety(p, '#ovwMap'); chk(`${tag}: temperature map ON SCREEN (colours ${v1})`, v1 > 30);
  const wl = await p.evaluate(() => { const L = window.__sonarTDA.ovw.info().layers; return document.getElementById('ovwLayer') ? [...document.getElementById('ovwLayer').options].filter(o => /wind_u/.test(o.value)).map(o => o.textContent).join() : ''; });
  chk(`${tag}: wind_u / wind_v (N m-2) shown as wind STRESS, not wind speed`, /Wind stress/.test(wl), wl);
  if (shots) await p.screenshot({ path: `${shots}/uf_${tag === 'full app' ? 'full' : 'sec'}_temp.png` });
  await p.evaluate(() => window.__sonarTDA.ovw.set({ layer: 'var:botz' })); await waitFor(p, () => { const i = window.__sonarTDA.ovw.info(); return i.layer === 'var:botz' && i.slice && i.slice.range; });
  I = await info(p); chk(`${tag}: seabed layer positive down, deeper offshore (${Math.round(I.slice.range[0])}..${Math.round(I.slice.range[1])} m)`, I.slice.range[0] > 0 && I.slice.range[1] > 3000, J(I.slice));
  if (shots) await p.screenshot({ path: `${shots}/uf_${tag === 'full app' ? 'full' : 'sec'}_botz.png` });
  for (const [nm, P, lo, hi] of [['offshore', deep, 3800, 4700], ['shelf', shelf, 200, 450]]) {
    const col = await p.evaluate(P => window.__sonarTDA.ovw.columnAt(P.lat, P.lon).then(c => c && { wet: c.wetLevels, bottom: c.bottom, deepest: c.z ? Math.max(...c.z.filter((z, k) => Number.isFinite((c.T || c.v || [])[k]))) : null, Tmin: c.T ? Math.min(...c.T.filter(Number.isFinite)) : null, cs: c.cSource }), P);
    chk(`${tag}: ${nm} water column stops at its seabed (${col && Math.round(col.bottom)} m, ${col && col.wet} levels), no fill values or zeros below it`, col && col.bottom > lo && col.bottom < hi && col.wet > 10 && (col.Tmin == null || (col.Tmin > 1 && col.Tmin < 30)), J(col));
  }
  // 3. Section between a ship on the shelf and a submarine offshore, through the file's water and seabed
  await p.evaluate(([S, D]) => window.__sonarTDA.ovw.set({ layer: 'var:temp', depthIndex: 50, t: 4, ship: { lat: S.lat + 0.08, lon: S.lon + 0.08 }, sub: D }), [shelf, deep]); await p.waitForTimeout(800);
  const t2 = Date.now(); await p.click('#ovwSection');
  await waitFor(p, () => /Updated/.test(document.getElementById('status').textContent) && document.getElementById('ovwView').hidden, 180000);
  const S = await p.evaluate(() => { const st = window.__sonarTDA.state, A = st.area; return { og: !!(A.oceanGrid && A.oceanGrid.enabled !== false), terr: A.terrain.type, status: document.getElementById('status').textContent }; });
  chk(`${tag}: Show section in ${((Date.now() - t2) / 1000).toFixed(1)} s: the file's water (gridded) and seabed in the Section`, S.og && S.terr === 'grid' && /Updated/.test(S.status), J(S));
  if (shots) await p.screenshot({ path: `${shots}/uf_${tag === 'full app' ? 'full' : 'sec'}_section.png` });
  // the three small variants give the same column
  const cols = [];
  for (const v of ['cf', 'nofill', 'zeros']) {
    await p.click('#viewSwitch button[data-v="ocean"]'); await p.waitForTimeout(300); await p.setInputFiles('#ovwFile', SMALL + `userlayout_${v}.nc`);
    await waitFor(p, n => { const i = window.__sonarTDA.ovw.info(); return i.name && i.name.includes(n) && i.slice && i.slice.wet > 0; }, 60000);
    cols.push(await p.evaluate(P => window.__sonarTDA.ovw.columnAt(P.lat, P.lon).then(c => c && JSON.stringify([c.wetLevels, Math.round(c.bottom), (c.T || []).filter(Number.isFinite).map(x => +x.toFixed(3))])), deep));
  }
  chk(`${tag}: CF fill, 1e35 without a fill attribute, and zeros below the seabed all give the same column`, cols[0] && cols[0] === cols[1] && cols[1] === cols[2], cols.map(c => (c || '').slice(0, 60)).join(' | '));
  chk(`${tag}: no page errors`, errs.length === 0, J(errs)); await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
