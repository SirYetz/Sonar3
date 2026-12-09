// Browser check: several sensors. A friendly frigate gets a dipping sonar; a red sub is its contact; pairs, selector, per-sensor settings and CSV are checked.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1200 }, acceptDownloads: true }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(4000);
await p.evaluate(() => window.__sonarTDA.plan.tab('all'));
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
chk('sonobuoy controls visible', await p.isVisible('#planBuoys') && (await p.$$eval('#bfKind option', o => o.length)) === 4);
const n0 = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
await p.selectOption('#bfKind', 'line'); await p.fill('#bfN', '6'); await p.fill('#bfSp', '2'); await p.fill('#bfOr', '90'); await p.fill('#bfZ', '40'); await p.click('#bfLay'); await p.waitForTimeout(800);
const L = await p.evaluate(() => window.__sonarTDA.state.platforms.slice(2));
chk('6 buoys added, kind buoy, field flag, depth 40, passive sonar at depth 40', L.length === 6 && L.every(q => q.sonar.depth === 40) && L.every(q => q.kind === 'buoy' && q.field && q.z === 40 && q.sonar && q.sonar.SL === 0), JSON.stringify(L[0]));
chk('buoys 2 nm (3704 m) apart in a row', Math.abs(Math.hypot(L[1].x - L[0].x, L[1].y - L[0].y) - 3704) < 2);
const rec = await p.evaluate(() => window.__sonarTDA.state.platforms.length); chk('scenario holds 8 platforms', rec === n0 + 6);
await p.selectOption('#bfKind', 'grid'); await p.fill('#bfN', '60'); await p.click('#bfLay'); await p.waitForTimeout(500);
chk('count clamped to 40 and platform limit respected', (await p.evaluate(() => window.__sonarTDA.state.platforms.length)) === n0 + 6 + 40);
await p.screenshot({ path: '/tmp/claude-0/shots/buoys.png', fullPage: true });
await p.click('#bfClear'); await p.waitForTimeout(300);
chk('Remove laid buoys leaves the original platforms', (await p.evaluate(() => window.__sonarTDA.state.platforms.length)) === n0);
await p.click('#clkStep'); await p.waitForTimeout(1200); await p.click('#bfLay'); await p.waitForTimeout(300);
chk('laying is refused once the clock has advanced', (await p.evaluate(() => window.__sonarTDA.state.platforms.length)) === n0);
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
