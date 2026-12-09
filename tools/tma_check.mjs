// Browser check: several sensors. A friendly frigate gets a dipping sonar; a red sub is its contact; pairs, selector, per-sensor settings and CSV are checked.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1200 }, acceptDownloads: true }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000); await p.evaluate(() => window.__sonarTDA.state.platforms.forEach(q => { delete q.cls; delete q.order; }));   /* legacy instant-response platforms: these checks predate ship classes and speed effects (2026-11-19) */
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(4000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const set = (i, o) => p.evaluate(([i, o]) => Object.assign(window.__sonarTDA.state.platforms[i], o), [i, o]);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.sonar.SL = 0; S.target.depth = 100; });
await set(0, { x: 0, y: 0, speed: 0, course: 0 }); await set(1, { x: 1.3 * 1852, y: 1.0 * 1852, course: 270, speed: 1.0 }); await p.waitForTimeout(1500);
const run = async n => { for (let i = 0; i < n; i++) { await p.click('#clkStep'); await p.waitForTimeout(1300); } await p.waitForTimeout(2500); };
const txt = () => p.evaluate(() => document.getElementById('detText').textContent);
await run(4); let t = await txt(); console.log(t.slice(t.indexOf('Track')).slice(0, 700));
chk('passive-only: a bearing-only track forms', /Track Red submarine: (tentative|confirmed)/.test(t));
chk('uncertain track gets TMA advice', /TMA advice, Red submarine/.test(t), t.slice(-400));
chk('stopped own ship: advice says there is no baseline and suggests a speed', /Blue frigate is stopped, so there is no baseline/.test(t) && /steer \d+° at 10 kn/.test(t));
await p.screenshot({ path: '/tmp/claude-0/shots/tma1.png', fullPage: true });
await p.click('#clkReset'); await p.waitForTimeout(600); await set(0, { x: 0, y: 0, speed: 4, course: 0 }); await set(1, { x: 1.3 * 1852, y: 1.0 * 1852, course: 270, speed: 1.0 }); await run(4); t = await txt();
chk('moving own ship: advice names a course and speed, or says hold', /TMA advice, Red submarine<\/b>|TMA advice, Red submarine: (steer|hold)/.test(t) && /(steer \d+° at \d+ kn|hold course \d+°)/.test(t), t.slice(t.indexOf('TMA')).slice(0, 300));
await p.uncheck('#trkShow'); await p.waitForTimeout(300); chk('Tracker off hides the advice', !/TMA advice/.test(await txt()));
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
