// Browser check (v95): merchant shipping. Scenario > Units > Merchant shipping lane adds neutral merchants (two-way, named, saved in the file);
// Remove lane takes them away; Play it out (Engagement > My scenario, fast acoustics) carries them as neutral traffic on the plot, and blue's
// picture shows MERCHANT contacts. Usage: node tools/traffic_check.mjs [screenshotDir]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = process.argv[2] || '';
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c || i === '' ? '' : ' ' + i)); if (!c) bad++; };
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 300)));
await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1000);
await p.click('#planTabs button[data-t="units"]').catch(() => {}); await p.waitForTimeout(300);
const n0 = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
chk('the Merchant shipping lane box is in Scenario > Units', await p.evaluate(() => { const d = document.getElementById('trfBox'); return !!d && d.offsetParent !== null; }));
await p.evaluate(() => { document.getElementById('trfBox').open = true; });
await p.fill('#trfName', 'Lane A'); await p.fill('#trfHdg', '90'); await p.fill('#trfOff', '8'); await p.fill('#trfN', '4'); await p.fill('#trfSp', '5'); await p.fill('#trfKn', '12');
await p.check('#trfTwo'); await p.click('#trfAdd'); await p.waitForTimeout(500);
const s1 = await p.evaluate(() => { const P = window.__sonarTDA.state.platforms; return { n: P.length, lane: P.filter(q => q.lane === 'Lane A').map(q => ({ side: q.side, cls: q.cls, name: q.name, course: q.course })), note: document.getElementById('trfNote').textContent, sel: document.getElementById('pfName').value }; });
chk('Add lane: four neutral merchants, two each way', s1.n === n0 + 4 && s1.lane.length === 4 && s1.lane.every(q => q.side === 'neutral' && q.cls === 'merchant') && s1.lane.map(q => q.course).join() === '90,270,90,270', JSON.stringify(s1));
chk('the note says what was added and the last ship is selected for editing', /4 merchants added on Lane A/.test(s1.note) && s1.sel === 'Lane A 4', s1.note + ' / ' + s1.sel);
if (shots) await p.screenshot({ path: `${shots}/traffic_scenario.png` });
const saved = JSON.parse(await p.evaluate(() => window.__sonarTDA.serialize()));
chk('the scenario file keeps the lane ships and their lane name', saved.state.platforms.filter(q => q.lane === 'Lane A' && q.side === 'neutral').length === 4);
// Play it out with fast acoustics
await p.click('#viewSwitch button[data-v="engage"]'); await p.waitForTimeout(1500);
await p.evaluate(() => { const s = document.getElementById('engPhys'); if (s) { s.value = 'fast'; s.dispatchEvent(new Event('change')); } });
await p.evaluate(() => { const s = document.getElementById('engScn'); if (s) { s.value = 'mine'; s.dispatchEvent(new Event('change')); } });
let info = null; for (let k = 0; k < 120; k++) { await p.waitForTimeout(1000); info = await p.evaluate(() => window.__sonarTDA.eng.info()); if (info.simDone) break; }
chk('My scenario with traffic simulates to the end', info && info.simDone, JSON.stringify(info && { t: info.t, frames: info.frames }));
const f = await p.evaluate(() => { const E = window.__sonarTDA.eng, fr = E.frame(0), last = E.frame(1e9); return { neu: fr.platforms.filter(q => q.side === 'neutral').map(q => q.name), surf: E.frames ? null : null, merch: E.events().filter(e => /classified MERCHANT/.test(e.text)).length }; });
chk('the plot carries the four merchants as neutral units', f.neu.length === 4 && f.neu.every(nm => /^Lane A/.test(nm)), JSON.stringify(f.neu));
const brief = await p.evaluate(() => { const t = document.querySelector('#engTabs [data-t="brief"]'); if (t) t.click(); return new Promise(r => setTimeout(() => r(document.getElementById('engBrief').innerText), 400)); });
chk('the briefing lists the merchants', /4 neutral merchants/.test(brief) || /Lane A 1/.test(brief), brief.slice(0, 300));
// find a frame where blue holds a MERCHANT contact (blue's escorts usually hear a lane ship within the run)
const mt = await p.evaluate(() => { const E = window.__sonarTDA.eng, ev = E.events().find(e => /classified MERCHANT/.test(e.text)); if (!ev) return null; const fr = E.frame(ev.t + 10); return { t: ev.t, text: ev.text, c: fr.blue.filter(c => c.state === 'surface').map(c => c.label + ' ' + c.id) }; });
chk('blue classifies a lane ship as MERCHANT and the frame carries it as a surface contact', mt && mt.c.length >= 1 && mt.c.every(s => /^MERCHANT C\d+/.test(s)), JSON.stringify(mt));
if (mt && shots) { await p.evaluate(t => { const E = window.__sonarTDA.eng; E.pause(); E.seek(t + 60); }, mt.t); await p.click('#engFit').catch(() => {}); await p.waitForTimeout(800); await p.screenshot({ path: `${shots}/traffic_engage.png` }); await p.check('#engMil').catch(() => {}); await p.evaluate(() => { const c = [...document.querySelectorAll('label')].find(l => /Mil symbols/.test(l.textContent)); const i = c && c.querySelector('input'); if (i && !i.checked) i.click(); }); await p.waitForTimeout(600); await p.screenshot({ path: `${shots}/traffic_engage_ms.png` }); }
// Remove lane
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(800);
await p.click('#planTabs button[data-t="units"]').catch(() => {}); await p.waitForTimeout(300);
await p.evaluate(() => { document.getElementById('trfBox').open = true; });
await p.fill('#trfName', 'Lane A'); await p.click('#trfDel'); await p.waitForTimeout(400);
const s2 = await p.evaluate(() => ({ n: window.__sonarTDA.state.platforms.length, note: document.getElementById('trfNote').textContent }));
chk('Remove lane takes the four ships away', s2.n === n0 && /4 ships of Lane A removed/.test(s2.note), JSON.stringify(s2));
chk('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
await b.close(); console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
