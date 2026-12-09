// Browser check (v75): Scenario > Sensors and buoys > Design a field. Barrier about the selected unit, area from a search box, the depth comparison,
// the sweep table (click a row to choose another number), the drop plan, laying the field in drop order, and Force coverage afterwards.
// Usage: node tools/buoyfield_check.mjs [screenshotDir]
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1500, height: 1100 } }), errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), shots = process.argv[2] || null;
await p.goto(`file://${new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000);
await p.click('#planTabs button[data-t="buoy"]'); await p.waitForTimeout(300);
chk('the designer is in the Sensors and buoys tab', await p.locator('#bfdRun').isVisible());
const opts = await p.$$eval('#bfdPurpose option', o => o.map(x => x.value));
chk('purposes: barrier, area, ring', J(opts) === J(['barrier', 'area', 'ring']), J(opts));
const wait = async () => { await p.waitForTimeout(200); for (let k = 0; k < 1200 && await p.evaluate(() => window.__sonarTDA.plan.bfdBusy); k++) await p.waitForTimeout(100); return p.evaluate(() => window.__sonarTDA.plan.bfd); };
const n0 = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
const t0 = Date.now(); await p.click('#bfdRun'); let R = await wait(); const ms = Date.now() - t0;
chk('barrier design finishes', R && R.purpose === 'barrier' && !R.none, `${(ms / 1000).toFixed(1)} s ${J(R && { depth: R.depth, n: R.n, sp: Math.round(R.spacing), m: R.metric })}`);
chk('…every listed depth that fits the water was compared, with ranges', R && R.tried.length >= 3 && R.tried.every(t => t.median >= 0), J(R && R.tried));
chk('…a recommended number, spacing and depth', R && R.n >= 2 && R.spacing > 0 && [30, 90, 150, 300].includes(R.depth));
chk('…drop plan with lay time and listening window', R && R.drop && R.drop.layS > 0 && R.drop.windowS > 0, J(R && R.drop));
const out = await p.locator('#bfdOut').innerText();
chk('the panel names the recommendation and the drop plan in words', /(Recommended|Best found): \d+ buoys at \d+ m, [\d.]+ nm apart/.test(out) && /Drop plan/.test(out) && /listens for/.test(out), out.split('\n').find(l => /Recommended/.test(l)) || out.slice(0, 120));
const rows = await p.$$eval('#bfdOut tr[data-n]', r => r.map(x => +x.dataset.n));
const other = rows.find(n => n !== R.n);
await p.click(`#bfdOut tr[data-n="${other}"]`); await p.waitForTimeout(200);
const R2 = await p.evaluate(() => window.__sonarTDA.plan.bfd);
chk('clicking a sweep row chooses that number', R2.n === other, `${R.n} -> ${R2.n}`);
if (shots) { await p.locator('#planCanvasWrap, #plan').first().screenshot({ path: `${shots}/bfd_map.png` }); await p.locator('#bfdBox').screenshot({ path: `${shots}/bfd_panel.png` }); }
await p.click('#bfdLay'); await p.waitForTimeout(400);
const laid = await p.evaluate(() => window.__sonarTDA.state.platforms.filter(q => q.kind === 'buoy' && q.field).map(q => ({ z: q.z, s: q.sonar && q.sonar.depth })));
chk('Lay this field adds the chosen number of buoys at the chosen depth', laid.length === other && laid.every(q => q.z === R.depth && q.s === R.depth) && (await p.evaluate(() => window.__sonarTDA.state.platforms.length)) === n0 + other, `${laid.length} laid`);
// area from a search box
await p.click('#bfClear'); await p.waitForTimeout(200);
await p.evaluate(() => window.__sonarTDA.plan.setBox({ x0: -15000, y0: -10000, x1: 15000, y1: 10000 }));
await p.selectOption('#bfdPurpose', 'area'); await p.fill('#bfdDepths', '90'); await p.click('#bfdRun'); R = await wait();
chk('area design from the search box (one depth)', R && R.purpose === 'area' && R.tried.length === 1 && R.n >= 2, J(R && { n: R.n, m: R.metric }));
const outA = await p.locator('#bfdOut').innerText();
chk('…uses the search box and reports area shares', /Field from the search box/.test(outA) && /Probable/.test(outA));
await p.selectOption('#bfdPurpose', 'ring'); await p.click('#bfdRun'); R = await wait();
chk('ring design round the box centre', R && R.purpose === 'ring' && R.n >= 3, J(R && { n: R.n, m: R.metric }));
chk('no page errors', errs.length === 0, J(errs.slice(0, 3)));
console.log(bad ? `${bad} FAILED` : 'all passed');
await b.close(); process.exit(bad ? 1 : 0);
