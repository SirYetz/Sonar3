// Browser check (v87): a colleague's field-test notes (full app).
// 1 Scenario with Force coverage, then the Planner: the map is drawn (terrain, units) with the Planner's own panel and no page error (it
//   crashed drawing 'cover' as a layer and stayed blank), and back in the Scenario the coverage is still there.
// 2 A visible "Mil symbols" tick box on the Scenario / Planner toolbar (it was hidden in Map layers), shared with the Engagement one.
// 3 Briefing notes in the Scenario panel: saved in the scenario file, shown with the scenario's name on the Engagement Briefing tab (My scenario).
// 4 New scenario: asks to confirm, then a clean scenario (name and briefing cleared, one blue ship and one red submarine), units kept.
// Usage: node tools/feedback87_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = []; p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 300)));
await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
const variety = async sel => { const r = await p.locator(sel).boundingBox(); const png = await p.screenshot({ clip: r }); return p.evaluate(async b64 => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, s = new Set(); for (let k = 0; k < d.length; k += 16) s.add((d[k] >> 3) + ',' + (d[k + 1] >> 3) + ',' + (d[k + 2] >> 3)); return s.size; }, png.toString('base64')); };
// 1
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(4000);
const vScn = await variety('#plan');
await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(2500);
const vPln = await variety('#plan'), panel = await p.evaluate(() => ({ cover: !document.getElementById('planCover').hidden, p2: !!document.querySelector('.p2Steps, #p2, .p2Wiz, [data-step]') }));
if (shots) await p.screenshot({ path: `${shots}/fb87_planner_after_cover.png` });
chk(`Force coverage then Planner: the map is drawn (${vPln} colours), the Planner's own panel shows, not the coverage one, no page error`, vPln > 12 && !panel.cover && errs.length === 0, JSON.stringify({ vPln, panel, errs: errs.slice(0, 2) }));
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
chk('back in the Scenario the force coverage is still shown', await p.isVisible('#planCover') && (await variety('#plan')) > 12, `scenario colours ${vScn}`);
// 2
chk('Mil symbols tick box on the Scenario toolbar (not inside Map layers)', await p.isVisible('#planMilSym') && !(await p.evaluate(() => !!document.getElementById('planMilSym').closest('#mapLayers'))));
await p.check('#planMilSym'); await p.waitForTimeout(400);
await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(1200);
chk('Mil symbols on the Planner toolbar too, and the setting is shared with the Engagement view', await p.isVisible('#planMilSym') && await p.isChecked('#planMilSym') && await p.evaluate(() => window.__sonarTDA.state.view.milSymbols === true && (!document.getElementById('engMilSym') || document.getElementById('engMilSym').checked)));
await p.uncheck('#planMilSym');
// 3
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(800);
await p.evaluate(() => { const d = document.querySelector('#controls details.sec'); if (d) d.open = true; });
await p.fill('#scnName', 'Exercise Kookaburra'); await p.fill('#scnBrief', 'Situation: a red SSK is believed to be east of the convoy route.\n\nMission: screen the HVU through the area.');
const saved = JSON.parse(await p.evaluate(() => window.__sonarTDA.serialize()));
chk('briefing notes are saved in the scenario file', saved.state.briefing && /red SSK/.test(saved.state.briefing.text), JSON.stringify(saved.state.briefing));
await p.click('#viewSwitch button[data-v="engage"]'); await p.waitForTimeout(1500);
await p.evaluate(() => { const s = document.getElementById('engScn'); if (s) { s.value = 'mine'; s.dispatchEvent(new Event('change')); } }); await p.waitForTimeout(2500);
await p.evaluate(() => { const t = document.querySelector('#engTabs [data-t="brief"]'); if (t) t.click(); }); await p.waitForTimeout(500);
const brief = await p.evaluate(() => document.getElementById('engBrief').innerText);
if (shots) await p.screenshot({ path: `${shots}/fb87_brief.png` });
chk('Engagement Briefing (My scenario) shows the name and the briefing notes', /Exercise Kookaburra/i.test(brief) && /red SSK/.test(brief) && /screen the HVU/.test(brief), brief.slice(0, 200));
// 4
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(800);
await p.evaluate(() => { const d = document.querySelector('#controls details.sec'); if (d) d.open = true; });
const nBefore = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
await p.evaluate(() => { const st = window.__sonarTDA.state; st.platforms.push({ ...JSON.parse(JSON.stringify(st.platforms[0])), id: 'extra1', name: 'Extra ship', x: 5000, y: 5000 }); });
await p.click('#fileMenu > summary'); await p.click('#scnNew'); await p.waitForTimeout(300);
const armed = await p.textContent('#scnNew'), still = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
chk('New scenario first asks to confirm (nothing changed yet)', /Confirm/.test(armed) && still === nBefore + 1, armed);
const unitsBefore = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.units));
await p.click('#scnNew'); await p.waitForTimeout(1500);
const after = await p.evaluate(() => ({ n: window.__sonarTDA.state.platforms.length, sides: window.__sonarTDA.state.platforms.map(q => q.side).join(','), name: document.getElementById('scnName').value, brief: document.getElementById('scnBrief').value, bt: window.__sonarTDA.state.briefing.text, units: JSON.stringify(window.__sonarTDA.state.units) }));
chk('confirmed: a clean scenario (blue and red units only, name and briefing cleared), display units kept', after.n <= 3 && /blue/.test(after.sides) && /red/.test(after.sides) && !after.name && !after.brief && !after.bt && after.units === unitsBefore, JSON.stringify(after));
chk('no page errors', errs.length === 0, JSON.stringify(errs.slice(0, 3)));
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
