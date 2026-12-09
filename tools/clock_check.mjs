// Browser check: simulation clock. Edit contact course/speed through the real inputs, run, pause, step, reset.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1000 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; S.view.planLayer = 'pd1'; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(6000);
const pos = () => p.evaluate(() => window.__sonarTDA.state.platforms.map(q => [q.x / 1852, q.y / 1852]));
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const p0 = await pos();
await p.click('#clkStep'); await p.waitForTimeout(300); const p1 = await pos();
chk('+1 min moves own ship about 10/60 nm north', Math.abs((p1[0][1] - p0[0][1]) - 10 / 60) < 0.01, (p1[0][1] - p0[0][1]).toFixed(3));
chk('time label reads T+00:01:00', (await p.textContent('#clkTime')) === 'T+00:01:00');
await p.focus('#plan'); await p.keyboard.press('Space');
await p.fill('#pfCourse', '180'); await p.fill('#pfSpeed', '20');
const c = await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[1], o = q.cls ? q.order || {} : q; return [o.course, o.speed / (1852 / 3600)]; });
// since 2026-11-19 a platform with a class (default contact: diesel submarine) takes the edit as an ORDER after T+0: it turns and accelerates to it
chk('contact course/speed editable (180 deg, 20 kn; an order for a classed platform)', c[0] === 180 && Math.abs(c[1] - 20) < 1e-6, JSON.stringify(c));
await p.selectOption('#clkRate', '300'); await p.click('#clkPlay'); await p.waitForTimeout(2500); await p.click('#clkPlay');
const t = await p.evaluate(() => window.__sonarTDA.state._clock.t); const p2 = await pos();
chk('running advanced the clock (several minutes at 300x)', t > 300, t.toFixed(0) + ' s');
chk('contact moved south', p2[1][1] < p1[1][1] - 0.3, (p2[1][1] - p1[1][1]).toFixed(2));
await p.waitForTimeout(6000); await p.screenshot({ path: '/tmp/claude-0/shots/clock.png' });
await p.click('#clkReset'); await p.waitForTimeout(500); const p3 = await pos();
chk('reset restores start positions and time', Math.abs(p3[0][1] - p0[0][1]) < 1e-6 && Math.abs(p3[1][0] - p0[1][0]) < 1e-6 && (await p.textContent('#clkTime')) === 'T+00:00:00');
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
