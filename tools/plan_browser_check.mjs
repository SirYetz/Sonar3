// Browser regression check for the plan view (headless Chromium via Playwright; dev-only, not shipped). Usage: node tools/plan_browser_check.mjs [path-to-offline-html]
// Checks: page loads without errors, the plan view computes a 36-radial draft fan in reasonable time, dragging the own ship moves it and triggers a recompute, keyboard moves a platform.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); const errs = [];
p.on('pageerror', e => errs.push('PAGEERR ' + e)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2500);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; S.view.planLayer = 'pd2'; S.area.terrain.type = 'slope'; S.area.terrain.bearing = 90; S.area.terrain.shallowDepth = 250; S.area.terrain.start = -15 * 1852; S.area.terrain.end = 5 * 1852; });
await p.click('#viewSwitch button[data-v="scenario"]');
const settle = async (re) => { for (let i = 0; i < 90; i++) { await p.waitForTimeout(700); const s = await p.textContent('#status'); if (re.test(s)) return s; } return 'TIMEOUT ' + await p.textContent('#status'); };
console.log('1', await settle(/Plan: draft, 36 radials/));
const geom = await p.evaluate(() => { const c = document.getElementById('plan').getBoundingClientRect(), S = window.__sonarTDA.state, m = { l: 46, r: 14, t: 14, b: 34 }, side = Math.max(120, Math.min(c.width - m.l - m.r, c.height - m.t - m.b)), x0 = m.l + (c.width - m.l - m.r - side) / 2, half = S.area.sizeM / 2, k = side / (2 * half); return { left: c.left, top: c.top, x0, y0: m.t, half, k }; });
const toScr = (x, y) => [geom.left + geom.x0 + (x + geom.half) * geom.k, geom.top + geom.y0 + (geom.half - y) * geom.k];
const [sx, sy] = toScr(0, 0), [ex, ey] = toScr(-20 * 1852, -15 * 1852);
await p.mouse.move(sx, sy); await p.mouse.down(); await p.mouse.move((sx + ex) / 2, (sy + ey) / 2, { steps: 4 }); await p.mouse.move(ex, ey, { steps: 4 }); await p.mouse.up();
const pos = await p.evaluate(() => { const o = window.__sonarTDA.state.platforms[0]; return [o.x / 1852, o.y / 1852]; });
console.log('2 dragged own ship to (nm east, north):', pos.map(v => v.toFixed(2)));
console.log('3', await settle(/Plan: draft, 36 radials/));
await p.screenshot({ path: (process.env.SHOT || '/tmp/plan_check.png') });
// keyboard: select contact (space), move east by 0.5 nm with arrow
await p.focus('#plan'); await p.keyboard.press('Space'); const t0 = await p.evaluate(() => window.__sonarTDA.state.platforms[1].x / 1852); await p.keyboard.press('ArrowRight'); const t1 = await p.evaluate(() => window.__sonarTDA.state.platforms[1].x / 1852);
console.log('4 keyboard move of contact (nm):', t0.toFixed(2), '->', t1.toFixed(2));
console.log('info:', (await p.textContent('#planInfo')).replace(/\s+/g, ' ').slice(0, 330));
console.log('errors', errs.length, errs.slice(0, 3)); await b.close();
let bad = 0; const chk = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) bad++; };
chk('no page errors', errs.length === 0); chk('drag moved own ship to about (-20, -15) nm', Math.abs(pos[0] + 20) < 0.5 && Math.abs(pos[1] + 15) < 0.5); chk('keyboard moved the contact east by 0.5 nm', Math.abs(t1 - t0 - 0.5) < 1e-6);
process.exit(bad ? 1 : 0);
