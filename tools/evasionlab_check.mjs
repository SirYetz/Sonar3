// Browser check (v72): the evasion lab in Scenario > Weapons: the new manoeuvres, 95 % bounds on the lab and sweep, and Compare manoeuvres.
// Usage: node tools/evasionlab_check.mjs
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const A = window.__sonarTDA; if (A.showTab) A.showTab('plan'); });
await p.click('button:has-text("Scenario")').catch(() => {}); await p.waitForTimeout(800);
await p.evaluate(() => window.__sonarTDA.plan.tab('wpn')); await p.waitForTimeout(400);
chk('Weapons panel: the evasion rules include Turn toward and Sprint and drift, with a drift speed', await p.evaluate(() => [...document.querySelectorAll('#wpEvRule option')].map(o => o.value).join() === 'turn,zigzag,toward,sprintDrift' && !!document.getElementById('wpEvDrift')));
chk('Compare manoeuvres: four default rows (A-D)', await p.evaluate(() => document.querySelectorAll('#cmpRows .cmpR').length === 4));
await p.selectOption('#wpSeek', 'simple'); await p.click('#wpToTgt'); await p.click('#wpLaunch'); await p.waitForTimeout(300);
await p.fill('#labSeeds', '10');
await p.evaluate(() => window.__sonarTDA.plan.runLab()); for (let k = 0; k < 600 && /Running/.test(await p.textContent('#labOut')); k++) await p.waitForTimeout(200);
chk('Lab run shows the hit rate with 95 % bounds', /hit \d+ %<\/b> \(95 %: \d+-\d+ %\)|hit \d+ % \(95 %: \d+-\d+ %\)/.test(await p.innerHTML('#labOut')), (await p.textContent('#labOut')).slice(0, 160));
await p.selectOption('#cmpRows .cmpR[data-i="1"] select', 'sprintDrift'); await p.waitForTimeout(200);
chk('a row switched to Sprint and drift shows leg and drift inputs', await p.evaluate(() => !!document.querySelector('#cmpRows .cmpR[data-i="1"] input[data-k="driftKn"]') && !!document.querySelector('#cmpRows .cmpR[data-i="1"] input[data-k="legSec"]')));
await p.evaluate(() => window.__sonarTDA.plan.runCompare()); for (let k = 0; k < 1500 && /Comparing/.test(await p.textContent('#cmpOut')); k++) await p.waitForTimeout(200);
const R = await p.evaluate(() => window.__sonarTDA.plan.compareLast), rows = await p.evaluate(() => [...document.querySelectorAll('#cmpOut table tr')].slice(1).map(r => r.innerText.replace(/\s+/g, ' ')));
chk('Compare runs every manoeuvre on the same seeds: four rows with hit %, 95 % bounds and a verdict, one marked best', R && R.length === 4 && R.filter(r => r.verdict === 'best').length === 1 && rows.length === 4 && rows.every(t => /\d+ %.*\d+-\d+ %/.test(t)) && R[1].ev.name === 'sprintDrift', rows.join(' | ').slice(0, 300));
chk('the comparison is saved with the lab settings', await p.evaluate(() => window.__sonarTDA.state.lab.compare.length === 4 && window.__sonarTDA.state.lab.compare[1].name === 'sprintDrift'));
chk('no page errors', !errs.length, errs.join(' | '));
await b.close(); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
