// Browser check (v92): several sonars per unit. Scenario > Units: add a towed array to the sensor unit, set its depth, use it in the Section (Sonar
// group follows, the Section selector appears), coverage and detection log count both, save and open the scenario keeps both, remove one.
// Then the Section-only build reads the same file and offers the sonar choice. Usage: node tools/multisonar_check.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? ' ' + i : '')); if (!c) bad++; };
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 300)));
await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1200);
await p.click('#planTabs button[data-t="units"]').catch(() => {}); await p.waitForTimeout(300);
// select the sensor unit in the list
const sid = await p.evaluate(() => document.getElementById('roleSensor').value);
await p.evaluate(sid => { const L = document.getElementById('pfList'); const opts = [...L.options]; const i = opts.findIndex(o => /./.test(o.text) && window.__dummy === undefined && o.text); }, sid);
const idx = await p.evaluate(() => { const rs = document.getElementById('roleSensor'), name = rs.options[rs.selectedIndex].text; const L = document.getElementById('pfList'); const o = [...L.options].find(o => o.text.replace(/^\d+ /, '') === name.replace(/ \(no sonar yet\)$/, '')); return o ? o.value : null; });
await p.selectOption('#pfList', idx); await p.waitForTimeout(300);
chk('Units tab: the sensor unit shows a Sonars list with Add sonar', await p.isVisible('#psList') && await p.isVisible('#psAdd') && !(await p.isVisible('#psDel')));
await p.click('#psAdd'); await p.waitForTimeout(300);
const s1 = await p.evaluate(() => ({ n: document.getElementById('psList').options.length, shown: document.getElementById('psPreset').value, del: !document.getElementById('psDel').hidden, use: !document.getElementById('psUse').hidden }));
chk('Add sonar: a second sonar (towed array) is shown for editing, Remove and Use in Section appear', s1.n === 2 && s1.shown === 'towed' && s1.del && s1.use, JSON.stringify(s1));
await p.fill('#psDepth', '320'); await p.fill('#psName', 'TA 2087'); await p.waitForTimeout(200);
const before = await p.evaluate(() => document.getElementById('c_sonar_preset').value);
chk('editing the second sonar leaves the Section sonar (in use) alone', before !== 'towed', before);
await p.click('#psUse'); await p.waitForTimeout(600);
const s2 = await p.evaluate(() => ({ pre: document.getElementById('c_sonar_preset').value, row: !document.getElementById('secSonarRow').hidden, opt: document.getElementById('secSonarSel').selectedOptions[0].text, list: [...document.getElementById('psList').options].map(o => o.text) }));
chk('Use in Section: the Sonar group now shows the towed array and the Section sonar selector appears', s2.pre === 'towed' && s2.row && s2.opt === 'TA 2087' && /in use/.test(s2.list[1]), JSON.stringify(s2));
const depthInput = await p.evaluate(() => { const e = document.querySelector('[data-k="sonar.depth"] input, #c_sonar_depth'); return e ? +e.value : null; });
chk('the Sonar group depth is the towed array depth', depthInput === 320, String(depthInput));
// Section selector back to the hull
await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(800); await p.evaluate(() => { const d = document.querySelector('details.sec[data-rail="sonar"]'); if (d) d.open = true; });
chk('Section view: the sonar selector is visible in the Sonar group', await p.isVisible('#secSonarSel'));
await p.selectOption('#secSonarSel', '0'); await p.waitForTimeout(600);
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(800); await p.click('#planTabs button[data-t="units"]').catch(() => {});
chk('Section selector: back to the first sonar', await p.evaluate(() => document.getElementById('c_sonar_preset').value !== 'towed'));
// detection log selector lists both sonars
const detOpts = await p.evaluate(() => [...document.getElementById('detSensor').options].map(o => o.text));
chk('the detection log has an entry per sonar', detOpts.some(t => /TA 2087/.test(t)) && detOpts.length >= 2, JSON.stringify(detOpts));
// save and reopen
await p.click('#fileMenu summary'); await p.waitForTimeout(200);
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#scnDl')]);
const file = await dl.path(), doc = JSON.parse(readFileSync(file, 'utf8')), su = doc.state.platforms.find(q => q.id === doc.state.sensorId);
chk('the scenario file holds both sonars and which is in use', su && Array.isArray(su.sonars) && su.sonars.length === 2 && su.sonars[1].depth === 320 && su.sonars[1].name === 'TA 2087' && su.sonarSel === 0, JSON.stringify(su && su.sonars));
await p.selectOption('#psList', '1'); await p.click('#psDel'); await p.waitForTimeout(300);
chk('Remove: back to one sonar, the Section selector hides', await p.evaluate(() => document.getElementById('psList').options.length === 1 && document.getElementById('secSonarRow').hidden));
await p.click('#fileMenu summary'); await p.waitForTimeout(200); await p.click('#scnOpen').catch(() => {});
await p.setInputFiles('#scnFile', file); await p.waitForTimeout(1500);
chk('Open the saved file: both sonars are back', await p.evaluate(() => !document.getElementById('secSonarRow').hidden && document.getElementById('secSonarSel').options.length === 2));
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(6000);
chk('force coverage runs with a two-sonar unit (no page error)', errs.length === 0 && await p.isVisible('#planCover'), errs.slice(0, 1).join(''));
chk('full app: no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
// Section-only build reads the file
const q = await ctx.newPage(), e2 = []; q.on('pageerror', e => e2.push(String(e).slice(0, 200)));
await q.goto('file://' + new URL('../dist/sonar-tda-section.html', import.meta.url).pathname); await q.waitForTimeout(2500);
await q.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
const inp = await q.evaluate(() => { const f = document.querySelector('input[type=file][accept*="json"]') || document.getElementById('scnFile'); return f ? f.id : null; });
if (inp) { await q.setInputFiles('#' + inp, file); await q.waitForTimeout(1500); }
chk('Section-only: the sonar choice appears for a unit with two sonars', !!inp && await q.evaluate(() => !document.getElementById('secSonarRow').hidden), String(inp));
if (inp) { await q.selectOption('#secSonarSel', '1'); await q.waitForTimeout(500); chk('Section-only: choosing the towed array changes the Sonar group', await q.evaluate(() => document.getElementById('c_sonar_preset').value === 'towed')); }
chk('Section-only: no page errors', e2.length === 0, e2.join(' | '));
await b.close(); console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
