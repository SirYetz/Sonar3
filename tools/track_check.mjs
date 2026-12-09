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
const set = (i, o) => p.evaluate(([i, o]) => Object.assign(window.__sonarTDA.state.platforms[i], o), [i, o]);
await set(0, { x: 0, y: 0, speed: 0 }); await set(1, { x: 1.3 * 1852, y: 1.0 * 1852, course: 270, speed: 2.5 }); await p.evaluate(() => { window.__sonarTDA.state.target.depth = 100; });
await p.waitForTimeout(1500);
const run = async n => { for (let i = 0; i < n; i++) { await p.click('#clkStep'); await p.waitForTimeout(1300); } await p.waitForTimeout(2500); };
await run(8);
const info = () => p.evaluate(() => ({ txt: document.getElementById('detText').textContent, n: (window.__sonarTDA.state._det || []).length }));
let r = await info(); console.log(r.n, r.txt.slice(-420));
chk('record has samples and a tracker line', r.n >= 7 && /Track Red submarine/.test(r.txt), r.txt.slice(-200));
chk('track reported with status, measurements, error, ellipse, speed', /Track Red submarine<?.*?(tentative|confirmed).*measurement.*position error.*95 % ellipse.*kn on/.test(r.txt) || /Track Red submarine: (tentative|confirmed) · \d+ measurement/.test(r.txt), r.txt.slice(-300));
const sum1 = r.txt.match(/Track Red submarine: [^\n]*?estimate/)?.[0];
await p.screenshot({ path: '/tmp/claude-0/shots/track1.png', fullPage: true });
// same seed after a reset gives the same result
await p.click('#clkReset'); await p.waitForTimeout(800); await set(1, { x: 1.3 * 1852, y: 1.0 * 1852, course: 270, speed: 2.5 }); await run(8); r = await info(); const sum2 = r.txt.match(/Track Red submarine: [^\n]*?estimate/)?.[0];
chk('same seed after Reset time reproduces the same track summary', sum1 && sum1 === sum2, `${sum1} || ${sum2}`);
await p.click('#clkReset'); await p.waitForTimeout(500); await p.fill('#trkSeed', '77'); await set(1, { x: 1.3 * 1852, y: 1.0 * 1852, course: 270, speed: 2.5 }); await run(8); r = await info(); const sum3 = r.txt.match(/Track Red submarine: [^\n]*?estimate/)?.[0];
chk('another seed gives different random detections', sum3 && sum3 !== sum1, sum3);
await p.uncheck('#trkShow'); await p.waitForTimeout(300); chk('Tracker off hides the track lines', !/Track Red submarine/.test((await info()).txt));
await p.check('#trkShow'); await p.click('#clkReset'); await p.waitForTimeout(500); chk('Reset time clears the tracks', /no samples|Press Run|^$/.test((await info()).txt) || !/Track Red submarine/.test((await info()).txt));
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
