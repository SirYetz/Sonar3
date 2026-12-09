// Browser check: several sensors. A friendly frigate gets a dipping sonar; a red sub is its contact; pairs, selector, per-sensor settings and CSV are checked.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1200 }, acceptDownloads: true }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(4000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
process.on('exit', () => { if (errs.length) console.log('PAGE ERRORS', errs.slice(0, 3)); });
chk('own ship shows as a sensor but cannot be unticked', (await p.isChecked('#pfIsSensor')) && await p.isDisabled('#pfIsSensor'));
await p.click('#pfAdd'); await p.fill('#pfName', 'Frigate'); await p.selectOption('#pfSide', 'blue');
chk('a new platform is not a sensor and the sensor row is hidden', !(await p.isChecked('#pfIsSensor')) && !(await p.isVisible('#planSensor')));
await p.check('#pfIsSensor');
chk('ticking Sensor shows the sensor settings with the surface-ship default (hull LF 3000 Hz)', (await p.isVisible('#planSensor')) && (await p.inputValue('#psF')) === '3000');
await p.selectOption('#psPreset', 'dipping'); chk('preset sets frequency 5000 Hz', (await p.inputValue('#psF')) === '5000');
await p.fill('#psF', '400'); await p.fill('#psDepth', '80');
const sn = await p.evaluate(() => window.__sonarTDA.state.platforms[2].sonar); chk('field edits are stored and clamped (400 Hz, 80 m)', sn.f === 400 && sn.depth === 80, JSON.stringify(sn));
await p.fill('#psF', '999999'); chk('out-of-range frequency is clamped to 20000 Hz', (await p.evaluate(() => window.__sonarTDA.state.platforms[2].sonar.f)) === 20000); await p.fill('#psF', '400');
await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[2]; q.x = 6 * 1852; q.y = 3 * 1852; });
await p.selectOption('#pfList', '0'); await p.fill('#pfSpeed', '0'); await p.selectOption('#pfList', '1'); await p.fill('#pfCourse', '236'); await p.fill('#pfSpeed', '10');
await p.click('#clkStep'); await p.waitForTimeout(1500); await p.click('#clkStep'); await p.waitForTimeout(3500);
const r = await p.evaluate(() => { const D = window.__sonarTDA.state._det, ids = new Set(); D.forEach(x => Object.keys(x.c).forEach(k => ids.add(k))); return { n: D.length, ids: [...ids].sort(), text: document.getElementById('detText').textContent, selVisible: !document.getElementById('detSensor').parentElement.hidden }; });
console.log(JSON.stringify({ n: r.n, ids: r.ids }));
chk('pairs recorded: own ship and the frigate each against Red submarine', r.ids.join() === 'own>tgt1,p3>tgt1' && r.n >= 2, r.ids.join());
chk('sensor selector is shown when there are several sensors and the summary names the sensor', r.selVisible && /Frigate > Red submarine/.test(r.text) && /Blue frigate > Red submarine/.test(r.text));
chk('the two sensors give different results for the same contact (different sonar settings)', await p.evaluate(() => { const D = window.__sonarTDA.state._det, l = D[D.length - 1].c; return Math.abs(l['own>tgt1'].TL - l['p3>tgt1'].TL) > 0.1 || l['own>tgt1'].range !== l['p3>tgt1'].range; }));
await p.selectOption('#detSensor', 'p3'); await p.waitForTimeout(300);
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#detCsv')]); const csv = (await import('node:fs')).readFileSync(await dl.path(), 'utf8').split('\n').filter(l => !/^# /.test(l));   /* v68: CSV exports carry the classification line as a # comment top and bottom */
chk('CSV header has both sensors', /Blue frigate > Red submarine range_kyd/.test(csv[0]) && /Frigate > Red submarine range_kyd/.test(csv[0]));
await p.screenshot({ path: '/tmp/claude-0/shots/sens.png', fullPage: true });
await p.click('#clkReset'); await p.waitForTimeout(500);
await p.click('#pfAdd'); await p.selectOption('#pfList', '2'); await p.uncheck('#pfIsSensor');
chk('unticking Sensor removes it', (await p.evaluate(() => window.__sonarTDA.state.platforms[2].sonar)) === undefined);
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
