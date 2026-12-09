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
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(7000);
const box = await p.locator('#plan').boundingBox(), L0 = await p.evaluate(() => ({ ...window.__sonarTDA.plan.layout }));
const st = () => p.evaluate(() => { const P = window.__sonarTDA.plan; return { z: P.zoom, cx: P.cx, cy: P.cy }; });
chk('starts at whole map', (await p.textContent('#zmTxt')) === 'whole map');
await p.click('#zmIn'); await p.click('#zmIn'); await p.waitForTimeout(300); let s = await st(); chk('zoom in twice = 2.25x', Math.abs(s.z - 2.25) < 0.01, JSON.stringify(s)); chk('zoom label shows', /2\.3×|2\.2×/.test(await p.textContent('#zmTxt')));
// wheel zoom keeps the point under the cursor fixed
const px = box.x + box.width * 0.55, py = box.y + box.height * 0.45;
const before = await p.evaluate(([x, y]) => { const P = window.__sonarTDA.plan, r = document.getElementById('plan').getBoundingClientRect(); return P.fromPx(x - r.left, y - r.top); }, [px, py]);
await p.mouse.move(px, py); await p.mouse.wheel(0, -300); await p.waitForTimeout(300);
const after = await p.evaluate(([x, y]) => { const P = window.__sonarTDA.plan, r = document.getElementById('plan').getBoundingClientRect(); return P.fromPx(x - r.left, y - r.top); }, [px, py]);
s = await st(); chk('wheel zoomed further', s.z > 2.3, JSON.stringify(s)); const pxm = await p.evaluate(() => 1 / window.__sonarTDA.plan.layout.k); chk('point under cursor stays put (within one pixel, mouse positions are rounded to whole pixels)', Math.hypot(before[0] - after[0], before[1] - after[1]) < pxm, JSON.stringify([before, after]));
// pan by dragging empty map
const c0 = await st(); await p.mouse.move(box.x + 60, box.y + 80); await p.mouse.down(); await p.mouse.move(box.x + 160, box.y + 140, { steps: 4 }); await p.mouse.up(); const c1 = await st();
chk('dragging empty map pans', Math.hypot(c1.cx - c0.cx, c1.cy - c0.cy) > 100 && c1.z === c0.z, JSON.stringify([c0, c1]));
chk('platforms were not moved by panning', (await p.evaluate(() => window.__sonarTDA.state.platforms[0].x + ',' + window.__sonarTDA.state.platforms[0].y)) === '0,0');
for (let i = 0; i < 12; i++) await p.click('#zmIn'); s = await st(); chk('zoom limited to 16x', s.z <= 16.0001 && s.z > 15, JSON.stringify(s));
const lim = await p.evaluate(() => { const P = window.__sonarTDA.plan, h = window.__sonarTDA.state.area.sizeM / 2; return Math.abs(P.cx) <= h - h / P.zoom + 1e-6 && Math.abs(P.cy) <= h - h / P.zoom + 1e-6; }); chk('view cannot be panned off the map', lim);
await p.screenshot({ path: '/tmp/claude-0/shots/zoom.png', fullPage: true });
// the search box still works while zoomed
await p.click('#cvBox'); await p.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3); await p.mouse.down(); await p.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(300);
chk('search box works while zoomed', /Search box/.test(await p.textContent('#cvStat')));
await p.click('#zmFit'); s = await st(); chk('Fit returns to the whole map', s.z === 1 && s.cx === 0 && s.cy === 0 && (await p.textContent('#zmTxt')) === 'whole map');
await p.selectOption('#planLayer', 'pd1'); await p.click('#zmIn'); await p.waitForTimeout(300); chk('zoom also works on the other overlays', (await st()).z > 1.4);
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
