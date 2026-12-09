// Browser check: detection over time. Contact steams toward a stationary own ship at 1800x; the PD record must fill, show a first passive detection, and reset.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1100 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000); await p.evaluate(() => window.__sonarTDA.state.platforms.forEach(q => { delete q.cls; delete q.order; }));   /* legacy instant-response platforms: these checks predate ship classes and speed effects (2026-11-19) */
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; S.view.planLayer = 'pd1'; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(5000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const info0 = await p.textContent('#planInfo');
await p.fill('#pfSpeed', '0');                                  // own ship (selected by default) stops
await p.focus('#plan'); await p.keyboard.press('Space'); await p.fill('#pfCourse', '236'); await p.fill('#pfSpeed', '12');
await p.selectOption('#clkRate', '1800'); await p.click('#clkPlay');
for (let i = 0; i < 60; i++) { await p.waitForTimeout(500); if (await p.evaluate(() => window.__sonarTDA.state._clock.t) > 6000) break; } await p.click('#clkPlay'); await p.waitForTimeout(4000);
console.log(await p.evaluate(() => document.getElementById('detText').textContent.slice(-260)));
const r = await p.evaluate(() => { const D = window.__sonarTDA.state._det.map(r => ({ t: r.t, ...r.c['own>tgt1'] })); return { n: D.length, first: D[0], last: D[D.length - 1], maxPd1: Math.max(...D.map(q => q.pd1)), t: window.__sonarTDA.state._clock.t, text: document.getElementById('detText').textContent }; });
console.log('ts', await p.evaluate(() => window.__sonarTDA.state._det.slice(0, 5).map(q => Math.round(q.t)).join(',') + ' ... gaps>90s: ' + window.__sonarTDA.state._det.filter((q, i, a) => i && q.t - a[i - 1].t > 90).length));
console.log(JSON.stringify({ n: r.n, t: r.t, maxPd1: r.maxPd1, first: r.first, last: r.last })); console.log(r.text);
chk('samples recorded (about one per simulated minute)', Math.abs(r.n - r.t / 60) < 3, r.n + ' samples over ' + (r.t / 60).toFixed(0) + ' min');
{ const m = /2-way PD \(active\)\s*(\d+) %/.exec(info0.replace(/\s+/g, ' ')); chk('time-series first sample agrees with the plan card (active PD within 4 points)', m && Math.abs(+m[1] - r.first.pd2 * 100) <= 4, (m && m[1]) + ' vs ' + (r.first.pd2 * 100).toFixed(1)); }
chk('first sample is at T+0 and the contact starts far away (PD ~0)', r.first.t === 0 && r.first.pd1 < 0.05 && r.first.range > 25000);
chk('range closes over time', r.last.range < r.first.range - 10000, (r.last.range / 914.4).toFixed(1) + ' kyd');
chk('passive PD reaches detection as the contact closes', r.maxPd1 > 0.5, r.maxPd1.toFixed(2));
chk('text reports a first detection time', /first detection T\+/.test(r.text));
await p.screenshot({ path: '/tmp/claude-0/shots/det.png', fullPage: true });
await p.click('#clkReset'); await p.waitForTimeout(500);
chk('reset clears the record', (await p.evaluate(() => window.__sonarTDA.state._det)) === null);
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
