// Browser check: several contacts in the detection record + CSV export. A second hostile submarine is added; a friendly ship and a helicopter must NOT be recorded.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1100 }, acceptDownloads: true }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(4000);
process.on('exit', () => { if (errs.length) console.log('PAGE ERRORS', errs.slice(0, 3)); });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const addPlat = async (name, side, kind) => { await p.click('#pfAdd'); await p.fill('#pfName', name); await p.selectOption('#pfSide', side); await p.selectOption('#pfKind', kind); };
await addPlat('Hostile Sub 2', 'red', 'submarine'); await addPlat('Friendly Frigate', 'blue', 'surface'); await addPlat('Hostile Heli', 'red', 'helicopter');
// put own ship stationary, contacts closing slowly from different bearings
await p.selectOption('#pfList', '0'); await p.fill('#pfSpeed', '0');
await p.selectOption('#pfList', '1'); await p.fill('#pfCourse', '236'); await p.fill('#pfSpeed', '12');
await p.selectOption('#pfList', '2'); await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[2]; q.x = -12 * 1852; q.y = -4 * 1852; }); await p.fill('#pfCourse', '71'); await p.fill('#pfSpeed', '8');
await p.selectOption('#clkRate', '1800'); await p.click('#clkPlay');
for (let i = 0; i < 80; i++) { await p.waitForTimeout(400); if (await p.evaluate(() => window.__sonarTDA.state._clock.t) > 3000) break; } await p.click('#clkPlay'); await p.waitForTimeout(6000);
const r = await p.evaluate(() => { const D = window.__sonarTDA.state._det; const ids = new Set(); D.forEach(x => Object.keys(x.c).forEach(k => ids.add(k))); return { n: D.length, ids: [...ids], t: window.__sonarTDA.state._clock.t, text: document.getElementById('detText').textContent }; });
console.log(JSON.stringify({ n: r.n, ids: r.ids, t: r.t })); console.log(r.text.slice(0, 500));
chk('record has samples for exactly the two hostile submarines (friendly and aircraft excluded)', r.ids.length === 2 && r.ids.includes('own>tgt1') && r.ids.includes('own>p3') && r.n > 10, JSON.stringify(r.ids));
chk('text summarises each contact by name', /Red submarine/.test(r.text) && /Hostile Sub 2/.test(r.text) && !/Friendly Frigate|Hostile Heli/.test(r.text));
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#detCsv')]); const path = await dl.path(); const csv = (await import('node:fs')).readFileSync(path, 'utf8').split('\n').filter(l => !/^# /.test(l));   /* v68: every CSV export carries the classification line as a # comment top and bottom */
chk('CSV downloaded (classification # lines set aside): header has both contacts and one line per sample', dl.suggestedFilename() === 'sonar-tda-detection.csv' && /Red submarine range_kyd/.test(csv[0]) && /Hostile Sub 2 range_kyd/.test(csv[0]) && csv.filter(l => l).length === r.n + 1, `${csv.filter(l => l).length - 1} rows vs ${r.n} samples`);
await p.selectOption('#detMode', 'passive'); await p.screenshot({ path: '/tmp/claude-0/shots/mc.png', fullPage: true });
await p.click('#clkReset'); await p.waitForTimeout(400); chk('reset clears the record and disables CSV', (await p.evaluate(() => window.__sonarTDA.state._det)) === null && await p.isDisabled('#detCsv'));
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
