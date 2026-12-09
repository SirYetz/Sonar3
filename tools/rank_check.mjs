// Browser check: "Best place for one more sensor". Candidates are scored on the coverage map, ranked, shown on the map and listed; a buoy can be laid at a ranked spot.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1366, height: 900 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000);
chk('ranking bar is hidden until the coverage overlay is chosen', !(await p.isVisible('#planRank')));
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(1500);
chk('ranking bar appears in the Coverage tab', await p.isVisible('#planRank'));
chk('sensor list defaults to a copy of the own ship sonar', (await p.inputValue('#rkPreset')) === 'own');
await p.fill('#rkGrid', '3'); await p.dispatchEvent('#rkGrid', 'change');
const done = () => p.waitForFunction(() => /Lay buoy here/.test(document.getElementById('rkOut').innerHTML), null, { timeout: 240000 });
await p.click('#rkRun'); await done();
const R = await p.evaluate(() => window.__sonarTDA.plan.rank);
chk('9 candidate positions tried and the top 5 kept, best first', R && R.nCand === 9 && R.top.length === 5 && R.top.every((q, i) => i === 0 || q.greenGain < R.top[i - 1].greenGain + 1e-12 || (q.greenGain === R.top[i - 1].greenGain && q.meanGain <= R.top[i - 1].meanGain + 1e-12)), JSON.stringify(R && R.top.map(q => [Math.round(q.x), Math.round(q.y), +q.greenGain.toFixed(3), +q.meanGain.toFixed(3)])));
chk('the best spot is not on top of own ship (which already covers its own surroundings)', R && Math.hypot(R.top[0].x, R.top[0].y) > 1000, JSON.stringify([R.top[0].x, R.top[0].y]));
chk('the spot on top of own ship ranks last or near last', R && (() => { const i = R.top.findIndex(q => Math.hypot(q.x, q.y) < 1000); return i === -1 || i >= 3; })());
chk('the top gain is positive', R && (R.top[0].meanGain > 0 || R.top[0].greenGain > 0), JSON.stringify([R.top[0].meanGain, R.top[0].greenGain]));
const txt = await p.textContent('#rkOut'); chk('list reports positions in nm and the gain in points', /E -?\d+\.\d nm, N -?\d+\.\d nm/.test(txt) && /points/.test(txt) && /coarse 61/.test(txt), txt.slice(0, 240));
await p.screenshot({ path: '/tmp/claude-0/rank.png' });
const n0 = await p.evaluate(() => window.__sonarTDA.state.platforms.length);
await p.click('#rkOut button[data-rk="0"]'); await p.waitForTimeout(500);
const lay = await p.evaluate(() => { const S = window.__sonarTDA.state, q = S.platforms[S.platforms.length - 1]; return { n: S.platforms.length, kind: q.kind, x: q.x, y: q.y, z: q.z, side: q.side, sonar: !!q.sonar }; });
chk('Lay buoy here adds one buoy at the ranked position', lay.n === n0 + 1 && lay.kind === 'buoy' && Math.abs(lay.x - R.top[0].x) <= 1 && Math.abs(lay.y - R.top[0].y) <= 1 && lay.sonar && lay.side === 'blue', JSON.stringify(lay));
chk('after the force changes the ranking is marked out of date', /OUT OF DATE/.test(await p.textContent('#rkOut')));
// region: search box in the north-east quarter
await p.evaluate(() => { const h = window.__sonarTDA.state.area.sizeM / 2; window.__sonarTDA.plan.setBox({ x0: 0, y0: 0, x1: h, y1: h }); });
await p.fill('#rkGrid', '2'); await p.dispatchEvent('#rkGrid', 'change'); await p.evaluate(() => { document.getElementById('rkOut').textContent = ''; }); await p.click('#rkRun'); await done();
const R2 = await p.evaluate(() => window.__sonarTDA.plan.rank);
chk('with a search box only positions inside it are tried (4 on a 2x2 grid)', R2.region === true && R2.nCand === 4 && R2.top.every(q => q.x > 0 && q.y > 0), JSON.stringify(R2.top.map(q => [Math.round(q.x), Math.round(q.y)])));
chk('text says the box was used', /inside the search box/.test(await p.textContent('#rkOut')));
// too deep for the water
await p.evaluate(() => { window.__sonarTDA.plan.setBox(null); }); await p.fill('#rkDepth', '5000'); await p.dispatchEvent('#rkDepth', 'change'); await p.click('#rkRun'); await p.waitForFunction(() => /No candidate position/.test(document.getElementById('rkOut').textContent), null, { timeout: 60000 }).then(() => chk('a sensor deeper than the water is refused with a reason', true), () => chk('a sensor deeper than the water is refused with a reason', false, ''));
chk('no errors', !errs.length, errs.join('|').slice(0, 300)); await b.close(); process.exit(bad ? 1 : 0);
