// Browser check: every built-in demonstration loads without warnings or errors, opens the Planner and can run a fast plan (dev-only).
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const url = 'file://' + (process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname);
const shots = process.env.SHOTDIR || null;
const b = await pw.chromium.launch(); let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const p = await b.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 }); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await p.goto(url); await p.waitForTimeout(2500);   // v90: the planner set-ups are read from the Demos menu (no longer a picker in the Scenario panel)
const keys = await p.evaluate(() => [...document.querySelectorAll('#demoMenu button[data-pln]')].map(o => o.dataset.pln));
chk('four planner demonstrations listed (v61: convoy, gap, area box, datum; all open the Planner)', keys.join() === 'convoy,gap,areabox,prosecute', keys.join());
for (const k of keys) {
  await p.click('#demoBtn'); await p.waitForTimeout(150); await p.click(`#demoMenu button[data-pln="${k}"]`); await p.waitForTimeout(1500);
  const r = await p.evaluate(() => ({ msg: document.getElementById('scnMsg').textContent, plan: !document.getElementById('planView').hidden, n: window.__sonarTDA.state.platforms.length, f: (window.__sonarTDA.state.area.features || []).length, pl: !!window.__sonarTDA.plan.planner2.problem, mode: window.__sonarTDA.plan.mode, tab: document.querySelector('#viewSwitch button[aria-pressed="true"]').dataset.v, own: window.__sonarTDA.plan.planner2.problem.forceIds.includes('own'), sid: window.__sonarTDA.state.sensorId }));
  chk(`demo ${k}: loads cleanly (no warnings) and opens the Planner tab; the former own ship is one of the forces`, /Scenario loaded\./.test(r.msg) && r.plan && r.n >= 4 && r.pl && r.mode === 'planner' && r.tab === 'planner' && r.own && r.sid === 'own', JSON.stringify(r));
  if (k === 'convoy') { await p.evaluate(() => window.__sonarTDA.plan.planner2.go(2)); await p.waitForTimeout(300); const f = await p.evaluate(() => document.querySelector('#planSide').textContent); chk('convoy demo: planner forces come from the scenario ships', /Escort 1/.test(f) && /Escort 2/.test(f) && /Helo 1/.test(f), ''); }
  if (shots) { await p.waitForTimeout(6000); await p.screenshot({ path: `${shots}/demo_${k}.png` }); }
}
chk('no page errors', errs.length === 0, errs.join(' | '));
await b.close(); console.log(bad ? bad + ' FAILED' : 'All demo checks passed'); process.exit(bad ? 1 : 0);
