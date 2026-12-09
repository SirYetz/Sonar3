// Browser check of the "Mil symbols" toggle (ui/milsym.js): one shared setting (state.view.milSymbols, off by default) drives the Plan view and
// the Engagement view; toggling it changes the map pixels, keeps the two checkboxes in step, shows the key, survives a scenario file round
// trip and raises no page errors. Screenshots (deviceScaleFactor 2) go to SHOTDIR when set, in the light and dark themes (dev-only).
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const url = 'file://' + (process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname);
const shots = process.env.SHOTDIR || null;
const b = await pw.chromium.launch(); let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!c) bad++; };
const J = o => JSON.stringify(o);
const p = await b.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 }); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
const shot = async (name, sel) => { if (!shots) return; try { if (sel) await p.locator(sel).screenshot({ path: `${shots}/milsym_${name}.png` }); else await p.screenshot({ path: `${shots}/milsym_${name}.png` }); } catch (e) { console.log('screenshot failed', name, e.message); } };
const pixels = id => p.evaluate(id => document.getElementById(id).toDataURL(), id);
const theme = t => p.evaluate(t => { document.documentElement.dataset.theme = t; }, t);
await p.goto(url); await p.waitForTimeout(2000);

chk('default: Mil symbols off in state and both checkboxes', await p.evaluate(() => window.__sonarTDA.state.view.milSymbols === false && !document.getElementById('planMilSym').checked && !document.getElementById('engMilSym').checked));

// ---- Plan view: convoy demo plus a neutral merchant and a red nuclear submarine near the force ----
await p.click('#demoBtn'); await p.click('#demoMenu [data-pln="convoy"]'); await p.waitForTimeout(2500);
await p.evaluate(() => {
  const T = window.__sonarTDA, s = T.state, o = s.platforms[0], NM = 1852;
  s.platforms.push({ id: 'pm1', name: 'Merchant Alpha', side: 'neutral', kind: 'surface', cls: 'merchant', x: o.x + 9 * NM, y: o.y + 4 * NM, z: 0, course: 200, speed: 7 });
  s.platforms.push({ id: 'ps1', name: 'Sub Kilo', side: 'red', kind: 'submarine', cls: 'submarineNuclear', x: o.x - 7 * NM, y: o.y + 9 * NM, z: 150, course: 120, speed: 3 });
  s.platforms.push({ id: 'pu1', name: 'Unknown 1', side: 'other', kind: 'surface', x: o.x + 4 * NM, y: o.y - 9 * NM, z: 0, course: 0, speed: 0 });
  T.plan.tab('plat');
});
await theme('light'); await p.waitForTimeout(800);
await p.evaluate(() => document.getElementById('zmIn').click()); await p.waitForTimeout(800);
const plan0 = await pixels('plan');
await shot('plan_off_light', '#plan');
await p.click('#mapLayers > summary'); await p.click('#planMilSym'); await p.click('#mapLayers > summary'); await p.waitForTimeout(800);
const plan1 = await pixels('plan');
const st1 = await p.evaluate(() => ({ s: window.__sonarTDA.state.view.milSymbols, e: document.getElementById('engMilSym').checked }));
chk('Plan view: ticking Mil symbols sets the shared setting and the Engagement checkbox', st1.s === true && st1.e === true, J(st1));
chk('Plan view: map pixels change when symbols are switched on', plan0 !== plan1);
await shot('plan_on_light', '#plan');
await theme('dark'); await p.evaluate(() => window.__sonarTDA.plan.redraw()); await p.waitForTimeout(1500);
await shot('plan_on_dark', '#plan');
await theme('light'); await p.evaluate(() => window.__sonarTDA.plan.redraw()); await p.waitForTimeout(800);

// ---- scenario round trip keeps the setting; a file without it loads as off ----
const doc = await p.evaluate(() => JSON.parse(JSON.stringify({ view: window.__sonarTDA.state.view })));
chk('scenario view section carries milSymbols', doc.view.milSymbols === true);
const loads = await p.evaluate(() => {
  const T = window.__sonarTDA, ap = T.applyScenario; if (!ap) return null;
  const mk = v => JSON.stringify({ format: 'sonar-tda-scenario', version: 8, state: { view: v } });
  const r1 = ap(mk({ milSymbols: false })) && T.state.view.milSymbols === false && !document.getElementById('planMilSym').checked;
  const r2 = ap(mk({ milSymbols: true })) && T.state.view.milSymbols === true && document.getElementById('planMilSym').checked;
  const r3 = ap(mk({ planRings: true })) && T.state.view.milSymbols === false;
  const r4 = ap(mk({ milSymbols: 'yes' })) && T.state.view.milSymbols === false;
  return { r1, r2, r3, r4, msg: document.getElementById('scnMsg').textContent };
});
chk('scenario load: true / false load as given, absent loads as off, a bad value falls back to off', loads && loads.r1 && loads.r2 && loads.r3 && loads.r4, J(loads));

// ---- Engagement view: convoy, at the SAU detachment (POSSUB HIGH held, helicopters up) ----
await p.click('#demoBtn'); await p.click('#demoMenu [data-eng="convoy"]');
for (let k = 0; k < 200; k++) { if ((await p.evaluate(() => window.__sonarTDA.eng.info().simDone))) break; await p.waitForTimeout(100); }
const ev = await p.evaluate(() => window.__sonarTDA.eng.events());
const tOf = re => { const e = ev.find(x => re.test(x.text)); return e ? e.t : null; };
const tSau = tOf(/detach as a search and attack unit/), tBuoy = tOf(/lays a sonobuoy pattern/);
const tPoss = (ev.find(e => e.side === 'blue' && /POSSUB LOW|possible/i.test(e.text)) || {}).t;
const tAt = Math.max(tSau || 0, tBuoy || 0) + 420;
await p.evaluate(() => { const c = document.getElementById('engMilSym'); if (c.checked) c.click(); });
await p.evaluate(t => { const e = window.__sonarTDA.eng; e.pause(); e.seek(t); }, tAt); await p.waitForTimeout(900);
const fr = await p.evaluate(() => { const f = window.__sonarTDA.eng.frame(); return { blue: f.blue.map(c => c.cls), air: f.platforms.filter(q => q.airborne).length, buoys: f.buoys.length }; });
const eng0 = await pixels('engMap');
await shot('engage_off_light', '#engMapWrap');
await p.click('#engMilSym'); await p.waitForTimeout(900);
const eng1 = await pixels('engMap');
const st2 = await p.evaluate(() => ({ s: window.__sonarTDA.state.view.milSymbols, pl: document.getElementById('planMilSym').checked, key: !document.getElementById('engMilKey').hidden }));
chk('Engagement view: ticking Mil symbols sets the shared setting, the Plan checkbox and shows the key', st2.s === true && st2.pl === true && st2.key, J(st2));
chk('Engagement view: map pixels change when symbols are switched on', eng0 !== eng1, J(fr));
await shot('engage_on_light', '#engMapWrap');
await p.evaluate(() => { document.getElementById('engLegend').open = true; }); await p.waitForTimeout(300); await shot('engage_key', '#engLegend');
await p.click('#engTruth'); await p.waitForTimeout(900);
const eng2 = await pixels('engMap');
chk('Engagement view: Show truth adds the true submarine symbol', eng2 !== eng1);
await shot('engage_on_truth_light', '#engMapWrap');
await p.click('#engRedPic'); await p.waitForTimeout(900); await shot('engage_on_truth_redpic_light', '#engMapWrap'); await p.click('#engRedPic');
await theme('dark'); await p.waitForTimeout(900); await shot('engage_on_truth_dark', '#engMapWrap');
await p.click('#engTruth'); await p.waitForTimeout(900); await shot('engage_on_dark', '#engMapWrap');
if (tPoss !== undefined) { await p.evaluate(t => window.__sonarTDA.eng.seek(t + 30), tPoss); await p.waitForTimeout(900); await shot('engage_poss_dark', '#engMapWrap'); }
await theme('light');
// off again: back to the default drawing
await p.click('#engMilSym'); await p.waitForTimeout(600);
const st3 = await p.evaluate(() => ({ s: window.__sonarTDA.state.view.milSymbols, key: document.getElementById('engMilKey').hidden }));
chk('unticking turns the symbols off everywhere and hides the key', st3.s === false && st3.key, J(st3));
chk('no page errors', errs.length === 0, errs.join(' | '));
await b.close(); console.log(bad ? bad + ' FAILED' : 'All mil symbol checks passed'); process.exit(bad ? 1 : 0);
