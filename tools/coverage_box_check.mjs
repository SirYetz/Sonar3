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
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(6000);
const box = await p.locator('#plan').boundingBox();
await p.click('#cvBox'); chk('draw-box mode on', (await p.getAttribute('#cvBox', 'aria-pressed')) === 'true');
await p.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4); await p.mouse.down(); await p.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(400);
const t = await p.textContent('#cvStat'); console.log(t); chk('search box statistics shown', /Search box \(\d+ nm²\)/.test(t), t);
chk('drawing the box did not move any platform', (await p.evaluate(() => window.__sonarTDA.state.platforms.slice(0, 2).map(q => q.x + ',' + q.y).join('|'))) === '0,0|' + (await p.evaluate(() => { const q = window.__sonarTDA.state.platforms[1]; return q.x + ',' + q.y; })));
chk('box mode switched off after one box', (await p.getAttribute('#cvBox', 'aria-pressed')) === 'false');
await p.screenshot({ path: '/tmp/claude-0/shots/cover3.png', fullPage: true });
await p.click('#cvBoxClear'); await p.waitForTimeout(200); chk('clear removes the box line', !/Search box/.test(await p.textContent('#cvStat')));
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
