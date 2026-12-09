// Browser check: waypoints. Click two waypoints for the contact, run, it must pass through them in order; reset restores the plan.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1100 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(4000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const geom = await p.evaluate(() => { const c = document.getElementById('plan').getBoundingClientRect(), S = window.__sonarTDA.state, m = { l: 46, r: 14, t: 14, b: 34 }, side = Math.max(120, Math.min(c.width - m.l - m.r, c.height - m.t - m.b)), x0 = m.l + (c.width - m.l - m.r - side) / 2, half = S.area.sizeM / 2, k = side / (2 * half); return { left: c.left, top: c.top, x0, y0: m.t, half, k }; });
const toScr = (x, y) => [geom.left + geom.x0 + (x + geom.half) * geom.k, geom.top + geom.y0 + (geom.half - y) * geom.k];
await p.selectOption('#pfList', '1'); await p.fill('#pfSpeed', '30');
await p.click('#pfWp');
for (const [x, y] of [[15, 25], [-10, 25]]) { const [sx, sy] = toScr(x * 1852, y * 1852); await p.mouse.click(sx, sy); }
await p.click('#pfWp');
let wp = await p.evaluate(() => window.__sonarTDA.state.platforms[1].waypoints);
chk('two waypoints added by clicking the map', wp && wp.length === 2 && Math.abs(wp[0].x / 1852 - 15) < 0.5 && Math.abs(wp[0].y / 1852 - 25) < 0.5, JSON.stringify(wp));
await p.click('#pfWpUndo'); chk('Undo removes the last waypoint', (await p.evaluate(() => window.__sonarTDA.state.platforms[1].waypoints.length)) === 1);
const [sx, sy] = toScr(-10 * 1852, 25 * 1852); await p.click('#pfWp'); await p.mouse.click(sx, sy); await p.click('#pfWp');
await p.selectOption('#clkRate', '1800'); await p.click('#clkPlay');
for (let i = 0; i < 60; i++) { await p.waitForTimeout(400); if (await p.evaluate(() => window.__sonarTDA.state._clock.t) > 2.3 * 3600) break; } await p.click('#clkPlay');
const r = await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[1]; return { x: q.x / 1852, y: q.y / 1852, course: q.course, wl: (q.waypoints || []).length, t: window.__sonarTDA.state._clock.t }; });
console.log(JSON.stringify(r));
chk('contact went through both waypoints (all consumed) and is heading west on the last leg', r.wl === 0 && Math.abs(r.course - 270) < 1 && r.y > 24.5 && r.y < 25.5 && r.x < 15, JSON.stringify(r));
await p.click('#pfWp'); chk('waypoint mode is refused after the clock has run', (await p.getAttribute('#pfWp', 'aria-pressed')) === 'false');
await p.screenshot({ path: '/tmp/claude-0/shots/wp.png' });
await p.click('#clkReset'); await p.waitForTimeout(500);
const after = await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[1]; return { wl: (q.waypoints || []).length, x: q.x / 1852, y: q.y / 1852 }; });
chk('Reset time restores the start position and the waypoint list', after.wl === 2 && Math.abs(after.x - 15) < 0.01 && Math.abs(after.y - 10) < 0.01, JSON.stringify(after));
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
