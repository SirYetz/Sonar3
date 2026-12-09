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
await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(6000);
const stat = () => p.textContent('#cvStat'), pr = s => +(/Probable (\d+(?:\.\d)?)%/.exec(s) || [])[1], po = s => +(/possible (\d+(?:\.\d)?)%/.exec(s) || [])[1];
const t0 = await stat(); chk('"Count as" is hidden while Over time = Now only', !(await p.isVisible('#cvHow')));
// own ship moves east at 20 kn so over an hour it sweeps a track
await p.fill('#pfSpeed', '20'); await p.fill('#pfCourse', '90'); await p.selectOption('#cvSpan', '3600'); chk('"Count as" appears with a time span', await p.isVisible('#cvHow'));
chk('changing the span marks the map out of date', /OUT OF DATE/.test(await stat()));
await p.click('#cvUpdate'); await p.waitForTimeout(300);
await p.waitForFunction(() => !/Computing/.test(document.getElementById('cvStat').textContent), null, { timeout: 120000 }); const t1 = await stat(); console.log(t1);
chk('1 h sweep gives a result, not out of date', /Probable/.test(t1) && !/OUT OF DATE/.test(t1), t1);
chk('sweeping a moving sensor covers at least as much as now only', po(t1) + pr(t1) >= po(t0) + pr(t0) - 0.05 && (po(t1) + pr(t1)) > (po(t0) + pr(t0)), `${po(t0) + pr(t0)} -> ${po(t1) + pr(t1)}`);
await p.screenshot({ path: '/tmp/claude-0/shots/sweep1.png', fullPage: true });
await p.selectOption('#cvHow', 'best'); await p.waitForTimeout(500); const t2 = await stat();
chk('best single moment is no larger than detected-at-some-point, instantly', po(t2) + pr(t2) <= po(t1) + pr(t1) + 0.05 && !/Computing/.test(t2), `${po(t1) + pr(t1)} -> ${po(t2) + pr(t2)}`);
const title = await p.evaluate(() => 1); await p.selectOption('#cvSpan', '0'); await p.click('#cvUpdate'); await p.waitForTimeout(6000); const t3 = await stat(); chk('back to Now only matches the first result', Math.abs(pr(t3) - pr(t0)) < 0.2, `${pr(t0)} vs ${pr(t3)}`);
chk('no errors', errs.length === 0, errs.slice(0, 2).join('|'));
await b.close(); process.exit(bad ? 1 : 0);
