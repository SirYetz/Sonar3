// Browser check (v62): the Section-only standalone page (dist/sonar-tda-section.html, `node build.mjs --section`) opened from file:// in Chromium.
// Only the Section is present, no network requests, compute works (single frequency identical to the full build and, when present, to the v60
// reference build), frequency sweep and list, band average, fronts band, dark mode (persisted), classification bar on screen and on an exported PNG
// (pixels read back), splash credit, save/load round trip, a full-app scenario file loads. Screenshots go to SHOTS (default the session scratchpad).
// Usage: node tools/section_standalone_check.mjs [section.html] [full.html]
import { createRequire } from 'node:module';
import fs from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const here = p => new URL(p, import.meta.url).pathname;
const SEC = process.argv[2] || here('../dist/sonar-tda-section.html'), FULL = process.argv[3] || here('../dist/sonar-tda-offline.html');
const REF = process.env.REF_HTML || '';
const SHOTS = process.env.SHOTS || '/tmp/claude-0/-home-claude/4a82efdb-d37e-533c-9ef9-79dfaa35480c/scratchpad/v62s/';
fs.mkdirSync(SHOTS, { recursive: true });
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? ' ' + i : '')); if (!c) bad++; };
const until = async (p, fn, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await p.evaluate(fn)) return true; await p.waitForTimeout(250); } return false; };
const tlHash = () => { const f = window.__sonarTDA.field; if (!f) return null; const u = new Uint8Array(f.TL.buffer, f.TL.byteOffset, f.TL.byteLength); let h = 2166136261; for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16) + ':' + f.nr + 'x' + f.nz; };
async function open(file, w = 1366, h = 768, hash = '') {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true });
  const p = await ctx.newPage(); p.errs = []; p.net = [];
  p.on('pageerror', e => p.errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') p.errs.push(m.text()); });
  p.on('request', r => { if (!/^(file|data|blob|about):/.test(r.url())) p.net.push(r.url()); });
  await p.goto('file://' + file + hash);
  if (!hash) await until(p, () => /Updated/.test(document.getElementById('status').textContent), 60000); else await p.waitForTimeout(300);
  return p;
}

// 1. Full build: a full-app scenario with a front (the 20 nm gap demonstration), and the single-frequency field for comparison
const full = await open(FULL);
const fullHash = await full.evaluate(tlHash);
chk('full build: theme switch, About and classification bar present', await full.evaluate(() => !!document.getElementById('themeSwitch') && !!document.getElementById('aboutBtn') && !!document.getElementById('clsBarTop')));
await full.click('#demoBtn'); await full.click('#demoMenu button[data-pln="gap"]'); await full.waitForTimeout(1500);
const gapText = await full.evaluate(() => window.__sonarTDA.serialize());
chk('full build: demonstration serialised with planner parts', /"planner2"/.test(gapText) && /"features"/.test(gapText));
const selfChk = async (pg, what) => { const r = await pg.evaluate(() => { const s = window.__sonarTDA.selfCheck, el = document.getElementById('selfCheck'), ab = document.getElementById('splCheck'); return s ? { ok: s.ok, ms: s.ms, n: s.checks.length, el: el ? el.textContent : null, cls: el ? el.className : null, about: ab ? ab.textContent : null } : null; });
  chk(`${what}: startup model self-check passed, shown after the status line and in the About box`, !!r && r.ok && r.n === 4 && r.cls === 'ok' && r.el === '✓' && /passed/.test(r.about || ''), JSON.stringify(r));
  chk(`${what}: self-check is cheap (< 50 ms on load)`, !!r && r.ms < 50, r ? r.ms.toFixed(1) + ' ms' : ''); };
await selfChk(full, 'full build');
chk('full build: no page errors', !full.errs.length, full.errs.slice(0, 3).join(' | '));
await full.context().close();
if (REF && fs.existsSync(REF)) { const ref = await open(REF); const refHash = await ref.evaluate(tlHash); chk('single frequency: full build TL bit-identical to the v60 reference build', refHash === fullHash, `${refHash} vs ${fullHash}`); await ref.context().close(); }

// 2. Standalone: only the Section
const p = await open(SEC);
const shape = await p.evaluate(() => ({ plan: !!document.getElementById('planView'), eng: !!document.getElementById('engView'), sw: !!document.getElementById('viewSwitch') && [...document.querySelectorAll('#viewSwitch button')].map(b => b.dataset.v).join() !== 'section,ocean', demo: !!document.getElementById('demoBtn'),
  pw: !!document.getElementById('planner-worker-src'), ew: !!document.getElementById('engage-worker-src'), main: !!document.getElementById('main'), full: window.__sonarTDA.appFull,
  ch: [...document.querySelectorAll('.gdNav li[data-ch]')].map(e => e.dataset.ch), geo: !!document.getElementById('sstGeo'), nc: !!document.getElementById('nciOpen'), sw2: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
chk('standalone: Section present; no Scenario, Planner or Engagement views, tabs (only Section / Ocean data), demos or their workers', shape.main && !shape.plan && !shape.eng && !shape.sw && !shape.demo && !shape.pw && !shape.ew && shape.full === false, JSON.stringify(shape));
chk('standalone: compact sensor/target set-up and NetCDF import in the left rail', shape.geo && shape.nc);
chk('standalone: no horizontal scroll at 1366x768', shape.sw2 <= shape.cw + 1, `${shape.sw2} vs ${shape.cw}`);
const secHash = await p.evaluate(tlHash);
chk('standalone: compute works and the single-frequency field is bit-identical to the full build', !!secHash && secHash === fullHash, `${secHash} vs ${fullHash}`);
await selfChk(p, 'standalone');
await p.screenshot({ path: SHOTS + 'standalone_1366.png' });
// guide limited to Section chapters
await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.waitForTimeout(500);
const chs = await p.evaluate(() => [...document.querySelectorAll('#gdNav li[data-ch]')].map(e => e.dataset.ch));
chk('standalone guide: Section chapters only (no Planner / Engagement), with Classification and display', chs.includes('section') && chs.includes('display') && !chs.includes('planner') && !chs.includes('engagement'), chs.join());
await p.keyboard.press('Escape'); await p.waitForTimeout(300);
// bearing / range set-up moves the target and the section
await p.fill('#sstBrg', '120'); await p.press('#sstBrg', 'Enter'); await p.waitForTimeout(300);
chk('standalone: bearing input turns the section', Math.abs(await p.evaluate(() => window.__sonarTDA.secBearing()) - 120) < 0.6);

// 3. Frequency sweep (draft resolution for speed)
await p.evaluate(() => { window.__sonarTDA.state.view.quality = 'draft'; });
await p.selectOption('#fqMode', 'sweep'); await p.fill('#fqStart', '2000'); await p.press('#fqStart', 'Tab'); await p.fill('#fqStop', '8000'); await p.press('#fqStop', 'Tab'); await p.fill('#fqN', '4'); await p.press('#fqN', 'Tab');
const swOk = await until(p, () => window.__sonarTDA.fq.done() === 4 && !window.__sonarTDA.fq.busy(), 90000);
const sw = await p.evaluate(() => ({ list: window.__sonarTDA.fq.list(), rows: window.__sonarTDA.fq.rows(), bar: !document.getElementById('fqBar').hidden, plot: !document.getElementById('fqPlot').hidden, cards: document.getElementById('readout').textContent }));
chk('sweep: 4 log-spaced frequencies computed', swOk && JSON.stringify(sw.list) === '[2000,3170,5040,8000]', JSON.stringify(sw.list));
chk('sweep: range vs frequency plot and frequency bar shown', sw.bar && sw.plot);
chk('sweep: every frequency has a detection range', sw.rows.every(r => r.far1 !== null), JSON.stringify(sw.rows));
chk('sweep: the 1-way and 2-way cards give the best frequency', (sw.cards.match(/Best frequency/g) || []).length === 2);
await p.click('#fqNext'); await p.waitForTimeout(400);
chk('sweep: stepping shows the next frequency from the cache', await p.evaluate(() => window.__sonarTDA.fq.shownHz() === 3170));
await p.evaluate(() => document.getElementById('fqPlot').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
await p.locator('#fqPlot').screenshot({ path: SHOTS + 'range_vs_frequency.png' });
await p.check('#fqBand'); await until(p, () => window.__sonarTDA.fq.band(), 20000);
chk('sweep: band average shown (incoherent)', await p.evaluate(() => window.__sonarTDA.fq.band() && /Band average/.test(document.getElementById('status').textContent)));
await p.selectOption('#fqMode', 'list'); await p.fill('#fqList', '3500, 5000, 7.5k'); await p.press('#fqList', 'Tab');
chk('list: typed frequencies parsed', JSON.stringify(await p.evaluate(() => window.__sonarTDA.fq.list())) === '[3500,5000,7500]');
await p.selectOption('#fqMode', 'single'); await p.evaluate(() => { window.__sonarTDA.state.view.quality = 'standard'; });

// 4. A full-app scenario file loads (planner/engagement parts kept as data), and its front shows on the section
const loaded = await p.evaluate(t => window.__sonarTDA.applyScenario(t), gapText);
await until(p, () => /Updated/.test(document.getElementById('status').textContent) && window.__sonarTDA.spans.length > 0, 60000);
const after = await p.evaluate(() => ({ msg: document.getElementById('scnMsg').textContent, p2: !!window.__sonarTDA.state.planner2, spans: window.__sonarTDA.spans.map(s => s.label) }));
chk('full-app scenario loads in the standalone', loaded === true && !/not|invalid|error/i.test(after.msg) && after.p2, after.msg);
// aim at the front: the gap demo's sensor looks across it toward its target; if no span, turn the section until one appears
if (!after.spans.length) for (let brg = 0; brg < 360 && !(await p.evaluate(() => window.__sonarTDA.spans.length)); brg += 30) { await p.fill('#sstBrg', String(brg)); await p.press('#sstBrg', 'Enter'); await p.waitForTimeout(1500); }
const sp = await p.evaluate(() => window.__sonarTDA.spans.map(s => ({ a: s.a, b: s.b, label: s.label, tone: s.tone })));
chk('fronts: the section crosses a labelled front or eddy', sp.length > 0 && sp.every(s => /^(Front|Warm eddy|Cold eddy)/.test(s.label)), JSON.stringify(sp));
// pixel test: the bracket along the top of the plot carries the tone colour
const pix = async () => p.evaluate(() => { if (!window.__sonarTDA.spans.length) return { d: [], col: '#000000', why: document.getElementById('status').textContent + ' ' + JSON.stringify(window.__sonarTDA.state.freq) + ' ' + window.__sonarTDA.fq.band() }; const cv = document.getElementById('main'), s = window.__sonarTDA.spans[0], dpr = window.devicePixelRatio || 1, g = cv.getContext('2d'), w = cv.width / dpr, x0 = 54, pw = w - 54 - 12;
  const rmax = window.__sonarTDA.state.view.rmax, x = Math.round((x0 + (s.a + s.b) / 2 / rmax * pw) * dpr), y = Math.round((14 + 9) * dpr); const d = g.getImageData(x, y, 1, 1).data;
  const col = getComputedStyle(document.documentElement).getPropertyValue(s.tone === 'cold' ? '--cold' : '--warm').trim(); return { d: [...d], col }; });
const near = (d, hex) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return c.every((v, i) => Math.abs(v - d[i]) < 40); };
if (process.env.DBG) console.log('before', await p.evaluate(() => [window.__sonarTDA.state._secBearing, JSON.stringify(window.__sonarTDA.state.platforms.map(q => [q.id, Math.round(q.x), Math.round(q.y)])), window.__sonarTDA.state.sensorId, window.__sonarTDA.state.targetId, window.__sonarTDA.secBearing(), document.getElementById('status').textContent, window.__sonarTDA.spans.length]));
await p.click('#setMenu > summary'); await p.click('#themeSwitch button[data-theme="light"]'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
if (process.env.DBG) console.log('after', await p.evaluate(() => [window.__sonarTDA.state._secBearing, JSON.stringify(window.__sonarTDA.state.platforms.map(q => [q.id, Math.round(q.x), Math.round(q.y)])), window.__sonarTDA.state.sensorId, window.__sonarTDA.state.targetId, window.__sonarTDA.secBearing(), document.getElementById('status').textContent, window.__sonarTDA.spans.length]));
let px = await pix(); chk('fronts: labelled band visible at the top of the plot (light)', near(px.d, px.col), JSON.stringify(px));
await p.evaluate(() => document.querySelector('#tabs button:nth-child(7)').click()); await p.waitForTimeout(400);
await p.locator('#plotRow').screenshot({ path: SHOTS + 'section_front_light_dcs.png' });
await p.evaluate(() => document.querySelector('#tabs button:nth-child(1)').click()); await p.waitForTimeout(300);
await p.locator('#plotRow').screenshot({ path: SHOTS + 'section_front_light.png' });
await p.click('#secShow > summary'); await p.uncheck('#showFeat'); await p.waitForTimeout(300); px = await pix(); chk('fronts: "Show fronts & eddies" off hides the band', !near(px.d, px.col)); await p.check('#showFeat'); await p.click('#secShow > summary'); await p.waitForTimeout(300);

// 5. Dark mode
await p.click('#setMenu > summary'); await p.click('#themeSwitch button[data-theme="dark"]'); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
const dk = await p.evaluate(() => { const g = document.getElementById('main').getContext('2d'), dpr = window.devicePixelRatio || 1, d = g.getImageData(Math.round(60 * dpr), Math.round(4 * dpr), 1, 1).data; return { th: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, px: [...d], ls: localStorage.getItem('sonarTDA.theme') }; });
chk('dark mode: page and canvas dark, choice stored', dk.th === 'dark' && /rgb\(10, 19, 23\)/.test(dk.bg) && dk.ls === 'dark', JSON.stringify(dk));
px = await pix(); chk('fronts: labelled band visible at the top of the plot (dark)', near(px.d, px.col), JSON.stringify(px));
await p.locator('#plotRow').screenshot({ path: SHOTS + 'section_front_dark.png' });
await p.evaluate(() => document.querySelector('#tabs button:nth-child(7)').click()); await p.waitForTimeout(400);
await p.locator('#plotRow').screenshot({ path: SHOTS + 'section_front_dark_dcs.png' });
await p.evaluate(() => document.querySelector('#tabs button:nth-child(1)').click());

// 6. Classification bar: on screen, popover, exported PNG top and bottom rows
const bar = await p.evaluate(() => { const r = document.getElementById('clsBarTop').getBoundingClientRect(); return { top: r.top, h: r.height, w: r.width, text: document.getElementById('clsBarTop').textContent, vw: innerWidth }; });
chk('classification bar: full width at the very top, neutral default', bar.top === 0 && bar.h >= 18 && bar.w >= bar.vw - 1 && bar.text === 'CLASSIFICATION NOT SET', JSON.stringify(bar));
await p.click('#clsBarTop'); await p.fill('#clsText', 'TEST MARKING'); await p.click('#clsSw button[data-c="#1f7a3a"]'); await p.check('#clsBottom'); await p.waitForTimeout(200);
await p.screenshot({ path: SHOTS + 'classbar_popover.png', clip: { x: 0, y: 0, width: 1366, height: 420 } });
chk('classification bar: text and colour applied, bottom bar shown, stored', await p.evaluate(() => document.getElementById('clsBarTop').textContent === 'TEST MARKING' && getComputedStyle(document.getElementById('clsBarTop')).backgroundColor === 'rgb(31, 122, 58)' && !document.getElementById('clsBarBot').hidden && JSON.parse(localStorage.getItem('sonarTDA.classBar')).text === 'TEST MARKING'));
await p.click('#clsClose');
await p.click('#secExport summary');
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#secPng')]);
const pngPath = SHOTS + 'export_with_bar.png'; await dl.saveAs(pngPath);
const pngB64 = fs.readFileSync(pngPath).toString('base64');
const rows = await p.evaluate(async src => { const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const at = y => [...g.getImageData(3, y, 1, 1).data]; return { top: at(2), bot: at(im.height - 3), h: im.height }; }, pngB64);
chk('exported PNG: classification bar colour in the top and bottom rows', near(rows.top, '#1f7a3a') && near(rows.bot, '#1f7a3a'), JSON.stringify(rows));
// brief HTML carries the marking too
await p.click('#secExport summary');
const [dl2] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#secBrief')]);
const briefPath = SHOTS + 'export_brief.html'; await dl2.saveAs(briefPath);
chk('exported brief: marking at top and bottom', (fs.readFileSync(briefPath, 'utf8').match(/class="clsbStamp"[^>]*>TEST MARKING</g) || []).length === 2);

// 6b. NetCDF import from the left rail: profile into the Section; the classification bar stays above the modal dialog
await p.setInputFiles('#nciFile', here('../tests/fixtures/netcdf/woa_like.nc')); await p.waitForSelector('#nciUseOcean', { timeout: 15000 });
await p.fill('#nciPLat', '35'); await p.fill('#nciPLon', '-20'); await p.dispatchEvent('#nciPLon', 'change');
await p.waitForFunction(() => !document.getElementById('nciUseOcean').disabled, null, { timeout: 15000 });
const shot = (await p.screenshot({ clip: { x: 0, y: 0, width: 40, height: 20 } })).toString('base64');
const barPx = await p.evaluate(async src => { const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); return [...g.getImageData(5, 5, 1, 1).data]; }, shot);
const barOnTop = near(barPx, '#1f7a3a') && await p.evaluate(() => document.querySelector('dialog[open]') !== null);
chk('NetCDF dialog: classification bar still on top of the modal dialog', barOnTop);
await p.screenshot({ path: SHOTS + 'standalone_netcdf_dialog.png' });
await p.click('#nciUseOcean'); await p.waitForTimeout(300); await p.click('#nciClose');
await until(p, () => /Updated/.test(document.getElementById('status').textContent), 60000);
chk('NetCDF import: the imported profile drives the Section', await p.evaluate(() => !!window.__sonarTDA.state.area.oceanSource && /woa_like/.test(document.getElementById('secBannerText').textContent + JSON.stringify(window.__sonarTDA.state.area.oceanSource))));

// 7. Save / load round trip (marking and frequency set travel in the file)
await p.evaluate(() => { const S = window.__sonarTDA.state; S.freq.mode = 'list'; S.freq.list = '4000, 6000'; });
const s1 = await p.evaluate(() => window.__sonarTDA.serialize());
await p.evaluate(() => { const S = window.__sonarTDA.state; S.classification = { text: 'OTHER', color: '#6b7280', bottom: false }; S.freq.mode = 'single'; });
const ok2 = await p.evaluate(t => window.__sonarTDA.applyScenario(t), s1); await p.waitForTimeout(800);
const s2 = await p.evaluate(() => window.__sonarTDA.serialize());
const j1 = JSON.parse(s1), j2 = JSON.parse(s2);
chk('save/load: round trip gives the same scenario', ok2 && JSON.stringify(j1.state) === JSON.stringify(j2.state) && j2.classification === 'TEST MARKING' && j2.state.freq.list === '4000, 6000');
chk('save/load: marking restored on screen', await p.evaluate(() => document.getElementById('clsBarTop').textContent === 'TEST MARKING'));
chk('standalone: no network requests', !p.net.length, p.net.slice(0, 3).join());
chk('standalone: no page errors', !p.errs.length, p.errs.slice(0, 3).join(' | '));
await p.context().close();

// 8. Splash with the credit (automated browsers skip it unless #splash), dismissed after about 3 s; dark mode remembered after reload
const q = await open(SEC, 1366, 768, '#splash');
const spl = await q.evaluate(() => { const e = document.getElementById('splash'); return { shown: !!e && !e.hidden, text: e ? e.textContent : '' }; });
chk('splash: shown with the credit, version and disclaimer', spl.shown && /Created by Laurence Covell/.test(spl.text) && /v\d{2,}/.test(spl.text) && /placeholder/.test(spl.text), spl.text.slice(0, 120));
await q.screenshot({ path: SHOTS + 'splash.png' });
await q.waitForTimeout(3600);
chk('splash: closes by itself after about 3 s', await q.evaluate(() => document.getElementById('splash').hidden));
await q.click('#helpMenu > summary'); await q.click('#aboutBtn'); await q.waitForTimeout(200); chk('About reopens the splash; a key closes it', await q.evaluate(() => !document.getElementById('splash').hidden)); await q.keyboard.press('Escape'); await q.waitForTimeout(500);
chk('About: closed by a key', await q.evaluate(() => document.getElementById('splash').hidden));
chk('no page errors after reload', !q.errs.length, q.errs.slice(0, 3).join(' | '));
await q.context().close();

// 9. v64 field features (dark screen theme throughout, so print/light and the red-light palette are tested against it): export labels in the PNG
// footer, print in light red-free colours (red channel simulated), warnings for a sonar below the seabed, the range spread on the cards, the
// assumptions line and compare A/B end to end. Screenshots go to SHOTS64 (default the session scratchpad v64/).
const SHOTS64 = process.env.SHOTS64 || SHOTS.replace(/v62s\/?$/, 'v64/');
fs.mkdirSync(SHOTS64, { recursive: true });
const v = await open(SEC, 1366, 900);
await v.click('#setMenu > summary'); await v.click('#themeHost button[data-theme="dark"]'); await v.waitForTimeout(300);
await until(v, () => window.__sonarTDA.sfx.spread().state === 'done', 60000);
const sp64 = await v.evaluate(() => ({ s: window.__sonarTDA.sfx.spread(), c1: (document.querySelector('.card.c1 .sfSpread') || {}).textContent || '', why: (document.querySelector('.card.c1 .sfSpreadWhy') || {}).textContent || '' }));
chk('v64 spread: 1-way card shows "likely x kyd (lo–hi)" with the one-line explanation', /^likely \d+\.\d+ kyd \(\d+\.\d+–\d+\.\d+\)$/.test(sp64.c1) && /layer depth ±20 m, target depth ±\d+ m and FOM ±1 dB/.test(sp64.why) && sp64.s.calc.c1.lo <= sp64.s.calc.c1.likely && sp64.s.calc.c1.likely <= sp64.s.calc.c1.hi, JSON.stringify(sp64));
const big = await v.evaluate(() => document.querySelector('.card.c1 .big span').textContent);
chk('v64 spread: likely equals the big number on the card', sp64.c1.startsWith('likely ' + big + ' '), big + ' / ' + sp64.c1);
await v.locator('#readout').screenshot({ path: SHOTS64 + 'summary_cards_spread.png' });
const asm = await v.evaluate(() => document.getElementById('sfAssume').textContent);
chk('v64 assumptions line under the plot: method, frequency, limits, profile, bottom', /^Assumptions: ray trace, incoherent TL/.test(asm) && /· 1 kHz ·/.test(asm) && /limits: /.test(asm) && /profile: preset /.test(asm) && /bottom: /.test(asm), asm);
// export details: DTG now, position, note; SSP source automatic
await v.click('#secExport summary'); await v.click('#sfDtgNow'); await v.fill('#sfPlace', 'AREA NORTH'); await v.fill('#sfNote', 'FIELD TEST NOTE'); await v.waitForTimeout(100);
const lab = await v.evaluate(() => ({ dtg: document.getElementById('sfDtg').value, ssp: document.getElementById('sfSsp').placeholder, st: window.__sonarTDA.state.exportLabels }));
chk('v64 export details: DTG "now" in DDHHMMZ MON YY, SSP source filled automatically, saved in state', /^\d{6}Z [A-Z]{3} \d{2}$/.test(lab.dtg) && /^preset /.test(lab.ssp) && lab.st.place === 'AREA NORTH' && lab.st.note === 'FIELD TEST NOTE', JSON.stringify(lab));
await v.screenshot({ path: SHOTS64 + 'export_details_menu.png', clip: { x: 500, y: 0, width: 866, height: 620 } });
const [d64] = await Promise.all([v.waitForEvent('download', { timeout: 30000 }), v.click('#secPng')]);
const png64 = SHOTS64 + 'export_with_footer.png'; await d64.saveAs(png64);
const foot = await v.evaluate(() => window.__sonarTDA.sfx.footer().join(' '));
chk('v64 PNG footer: DTG, position, SSP source, note and the assumptions line', /DTG \d{6}Z [A-Z]{3} \d{2}/.test(foot) && /Position: AREA NORTH/.test(foot) && /SSP: preset /.test(foot) && /Note: FIELD TEST NOTE/.test(foot) && /Assumptions:/.test(foot), foot);
// read the exported (print-safe) PNG back: light background although the screen is dark, ink in the footer, nothing red outside the bar, red-light view
const rl = await v.evaluate(async src => {
  const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const W = c.width, H = c.height, bar = Math.round(20 * Math.max(1, W / 1200)) + 2, d = g.getImageData(0, 0, W, H).data;
  let red = 0, n = 0, inkFoot = 0;
  for (let y = bar; y < H - bar; y += 2) for (let x = 0; x < W; x += 2) { const o = (y * W + x) * 4, r = d[o], gg = d[o + 1], b = d[o + 2]; n++; if (r > 150 && r - Math.max(gg, b) > 60) red++; if (y > H - bar - 60 && r < 90) inkFoot++; }
  const bg = [...g.getImageData(4, bar + 4, 1, 1).data];
  // simulated red light: keep the red channel only; markers and lines must still stand out from the paper
  const out = g.createImageData(W, H); for (let i = 0; i < d.length; i += 4) { out.data[i] = d[i]; out.data[i + 1] = 0; out.data[i + 2] = 0; out.data[i + 3] = 255; }
  const r2 = document.createElement('canvas'); r2.width = W; r2.height = H; r2.getContext('2d').putImageData(out, 0, 0);
  return { red, n, inkFoot, bg, sim: r2.toDataURL('image/png').split(',')[1] };
}, fs.readFileSync(png64).toString('base64'));
fs.writeFileSync(SHOTS64 + 'export_redlight_simulated.png', Buffer.from(rl.sim, 'base64'));
chk('v64 print-safe PNG: light background although the screen theme is dark', rl.bg[0] > 240 && rl.bg[1] > 240 && rl.bg[2] > 240, JSON.stringify(rl.bg));
chk('v64 print-safe PNG: no red/orange/pink pixels outside the classification bar', rl.red / rl.n < 0.0005, `${rl.red} of ${rl.n}`);
chk('v64 print-safe PNG: footer text present (dark ink)', rl.inkFoot > 200, rl.inkFoot);
// print: light and red-free whatever the screen theme; key colours contrast under red light
await v.locator('#plotRow').screenshot({ path: SHOTS64 + 'dark_screen.png' });
await v.emulateMedia({ media: 'print' }); await v.evaluate(() => window.__sonarTDA.sfx.before()); await v.waitForTimeout(200);
const pr = await v.evaluate(() => { const cs = getComputedStyle(document.documentElement), t = k => cs.getPropertyValue(k).trim(); const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const keys = ['--sonar', '--tgt', '--c1', '--c2', '--ray0', '--ray1', '--ray2', '--ray3', '--warm', '--cold', '--cT', '--cS', '--cC'];
  const px = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
  return { bg: t('--bg'), plotbg: t('--plotbg'), minC: Math.min(...keys.map(k => (255 - rgb(t(k))[0]) / 255)), reddish: keys.filter(k => { const c = rgb(t(k)); return c[0] > 150 && c[0] - Math.max(c[1], c[2]) > 60; }), px, foot: document.getElementById('printFoot').textContent }; });
chk('v64 print: light theme tokens while the screen theme is dark', pr.bg === '#ffffff' && pr.plotbg === '#ffffff' && pr.px[0] > 240, JSON.stringify(pr));
chk('v64 print: markers, rays, fronts and profile colours red-free and dark under red light (contrast >= 0.6)', pr.minC >= 0.6 && !pr.reddish.length, JSON.stringify(pr));
chk('v64 print: footer with the export details and assumptions on the printed page', /Position: AREA NORTH/.test(pr.foot) && /Assumptions:/.test(pr.foot));
await v.locator('#plotRow').screenshot({ path: SHOTS64 + 'light_print.png' });
await v.evaluate(() => window.__sonarTDA.sfx.after()); await v.emulateMedia({ media: 'screen' }); await v.waitForTimeout(200);
chk('v64 print: screen colours restored after printing', await v.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#0a1317' && !document.documentElement.dataset.palette));
// warnings: make the water shallower than the sonar (100 m) -> the sonar is lifted off the seabed and a gentle warning shows next to Sonar depth and in Check inputs
await v.fill('#c_area_terrain_depth_n', '80'); await v.press('#c_area_terrain_depth_n', 'Enter'); await v.dispatchEvent('#c_area_terrain_depth_n', 'change');
await until(v, () => /Updated/.test(document.getElementById('status').textContent) && !!document.querySelector('#sfChecks li[data-id="sonarBelow"]'), 60000);
const wr = await v.evaluate(() => ({ list: document.getElementById('sfChecks').hidden ? '' : document.getElementById('sfChecks').textContent, near: (document.querySelector('.sfWarn[data-id="sonarBelow"]') || {}).textContent || '', nextTo: !!document.querySelector('.sfWarn[data-id="sonarBelow"]') && document.querySelector('.sfWarn[data-id="sonarBelow"]').previousElementSibling.contains(document.getElementById('c_sonar_depth')), depth: window.__sonarTDA.state.sonar.depth }));
chk('v64 warnings: sonar below the seabed listed in Check inputs and shown next to Sonar depth (non-blocking)', /Check inputs/.test(wr.list) && /below the seabed at the sonar \(80 m\): using 79 m/.test(wr.list) && wr.nextTo && /using 79 m/.test(wr.near) && wr.depth === 79, JSON.stringify(wr));
await v.screenshot({ path: SHOTS64 + 'warnings.png', fullPage: false });
await v.locator('#controls').screenshot({ path: SHOTS64 + 'warnings_rail.png' });
await v.fill('#c_area_terrain_depth_n', '3000'); await v.dispatchEvent('#c_area_terrain_depth_n', 'change');
await v.fill('#c_sonar_depth_n', '100'); await v.dispatchEvent('#c_sonar_depth_n', 'change');
await until(v, () => /Updated/.test(document.getElementById('status').textContent) && window.__sonarTDA.state.sonar.depth === 100 && document.getElementById('sfChecks').hidden, 60000);
chk('v64 warnings: cleared when the inputs are fixed', await v.evaluate(() => document.getElementById('sfChecks').hidden && !document.querySelector('.sfWarn')));
// compare: pin A at 100 m, sonar to 30 m, side by side, auto-diff, difference plot, A vs B card, export with bar + labels
await until(v, () => window.__sonarTDA.sfx.spread().state === 'done', 60000);
await v.click('#pinA');
await v.fill('#c_sonar_depth_n', '30'); await v.dispatchEvent('#c_sonar_depth_n', 'change');
await until(v, () => /Updated/.test(document.getElementById('status').textContent) && window.__sonarTDA.state.sonar.depth === 30, 60000);
await v.check('#cmpInfo input[data-sfx="cmpDiff"]'); await v.waitForTimeout(300);
const cm = await v.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(); return { cmp: window.__sonarTDA.sfx.cmp(), info: document.getElementById('cmpInfo').textContent, a: r('mainA'), b: r('main'), d: r('diff'), card: (document.querySelector('.card.cmpCard') || {}).textContent || '' }; });
chk('v64 compare: A and B side by side at 1366 px, same height', cm.a.width > 300 && Math.abs(cm.a.top - cm.b.top) < 2 && cm.a.right <= cm.b.left && Math.abs(cm.a.height - cm.b.height) < 2, JSON.stringify([cm.a, cm.b]));
chk('v64 compare: auto-diff says "sonar depth 100 → 30 m" and labels A / B', cm.cmp && cm.cmp.diffs.includes('sonar depth 100 → 30 m') && /A:.*sonar 100 m/.test(cm.info) && /B:.*sonar 30 m/.test(cm.info), JSON.stringify(cm.cmp));
chk('v64 compare: difference plot B − A shown under the pair', cm.d.width > 600 && cm.d.top > cm.b.bottom - 1);
chk('v64 compare: summary card shows A vs B ranges', /A vs B/.test(cm.card) && /1-way, first zone.*→/.test(cm.card), cm.card.slice(0, 160));
await v.screenshot({ path: SHOTS64 + 'compare_mode.png', fullPage: true });
const [d65] = await Promise.all([v.waitForEvent('download', { timeout: 30000 }), (async () => { await v.click('#secExport summary'); await v.click('#secPng'); })()]);
const pngC = SHOTS64 + 'compare_export.png'; await d65.saveAs(pngC);
const fc = await v.evaluate(() => window.__sonarTDA.sfx.footer().join(' '));
const cbar = await v.evaluate(async src => { const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); return { top: [...g.getImageData(3, 2, 1, 1).data], w: im.width }; }, fs.readFileSync(pngC).toString('base64'));
chk('v64 compare export: carries the classification bar, the A/B differences and the export details', cbar.top[0] < 140 && cbar.top[1] < 140 && /B differs from A: sonar depth 100 → 30 m/.test(fc) && /Position: AREA NORTH/.test(fc), JSON.stringify(cbar) + ' ' + fc.slice(0, 200));
// narrow width: stacked
await v.setViewportSize({ width: 760, height: 900 }); await v.waitForTimeout(500);
const st64 = await v.evaluate(() => { const a = document.getElementById('mainA').getBoundingClientRect(), b = document.getElementById('main').getBoundingClientRect(); return { a: a.top, b: b.top, ab: a.bottom, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; });
chk('v64 compare: stacked at a narrow width, no horizontal scroll', st64.b >= st64.ab - 1 && st64.sw <= st64.cw + 1, JSON.stringify(st64));
await v.screenshot({ path: SHOTS64 + 'compare_narrow.png' });
await v.setViewportSize({ width: 1366, height: 900 });
await v.click('#cmpInfo button[data-sfx="cmpClear"]'); await v.waitForTimeout(200);
chk('v64 compare: Clear A returns to the single picture', await v.evaluate(() => !document.getElementById('plotRow').classList.contains('cmp') && window.__sonarTDA.sfx.cmp() === null));
const sv64 = JSON.parse(await v.evaluate(() => window.__sonarTDA.serialize()));
chk('v64 scenario: export details saved (additive field, version 11)', sv64.version === 11 && sv64.state.exportLabels && sv64.state.exportLabels.place === 'AREA NORTH');
chk('v64: no page errors', !v.errs.length, v.errs.slice(0, 3).join(' | '));
await v.context().close();
await b.close();
console.log(bad ? `${bad} FAIL` : 'ALL PASS');
process.exit(bad ? 1 : 0);
