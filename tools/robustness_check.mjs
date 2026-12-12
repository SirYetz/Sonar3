// Robustness regression checks found by the Chunk AC code review (dev-only, headless Chromium).
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const mk = async () => { const p = await b.newPage({ viewport: { width: 1400, height: 1000 } }); p.errs = []; p.on('pageerror', e => p.errs.push(String(e).slice(0, 160))); p.on('console', m => { if (m.type() === 'error') p.errs.push(m.text().slice(0, 160)); });
  await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(1800); await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; }); return p; };
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const scen = (platforms) => JSON.stringify({ format: 'sonar-tda-scenario', version: 4, name: 't', state: platforms ? { platforms } : {} });
const P1 = { id: 'own', name: 'Own', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 5 };
// 1: scenario with one platform, then Plan and Section
{ const p = await mk(); const r = await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen([P1]));  await p.click('#viewSwitch button[data-v="scenario"]').catch(()=>{}); await p.waitForTimeout(2500); await p.click('#viewSwitch button[data-v="section"]').catch(()=>{}); await p.waitForTimeout(1500);
  chk('scenario with 1 platform: defaults kept, no crash in Plan/Section', p.errs.length === 0, p.errs.join('|')); await p.close(); }
// 2: empty platform list
{ const p = await mk(); await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen([])); await p.click('#viewSwitch button[data-v="scenario"]').catch(()=>{}); await p.waitForTimeout(2500);
  chk('scenario with 0 platforms: no crash', p.errs.length === 0, p.errs.join('|')); await p.close(); }
// 3: save while mid-run: which positions are saved?
{ const p = await mk(); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000); await p.click('#clkStep'); await p.click('#clkStep'); await p.waitForTimeout(300);
  const s = await p.evaluate(() => { const S = window.__sonarTDA.state; return { y: S.platforms[0].y, start: S._clockStart && S._clockStart[0].y }; }); chk('clock start positions are remembered (saved scenarios use them)', s.y > 100 && s.start === 0); await p.close(); }
// 4: reset during run, leave plan during run, rapid view switching
{ const p = await mk(); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000); await p.selectOption('#clkRate', '1800'); await p.click('#clkPlay'); await p.waitForTimeout(1500);
  await p.click('#fileMenu > summary'); await p.click('#reset'); await p.click('#reset'); await p.waitForTimeout(800); await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(1200); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
  const st = await p.evaluate(() => ({ running: window.__sonarTDA.state._clock && window.__sonarTDA.state._clock.running, btn: document.getElementById('clkPlay').textContent }));
  chk('Reset to defaults mid-run, then view switching: no errors, clock stopped', p.errs.length === 0 && st.running === false, p.errs.join('|')); await p.close(); }
// 5: clear record while a sample is computing (stall check)
{ const p = await mk(); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000);
  await p.evaluate(() => { const S = window.__sonarTDA.state; S.area.terrain.type = 'slope'; }); await p.click('#clkStep'); await p.click('#clkReset'); await p.click('#clkStep'); await p.waitForTimeout(5000);
  const n5 = await p.evaluate(() => (window.__sonarTDA.state._det || []).length); chk('record restarts after being cleared mid-compute (no stall)', n5 >= 1 && p.errs.length === 0, n5 + ' samples'); await p.close(); }
// 6: HTML in a platform name
{ const p = await mk(); await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen([P1, { ...P1, id: 'x', name: '<img src=x onerror="window.__pwn=1">', side: 'red', kind: 'submarine', z: 100, x: 9000, y: 9000 }])); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(2500);
  chk('platform name containing HTML is not executed', !(await p.evaluate(() => !!window.__pwn))); await p.close(); }
await b.close(); process.exit(bad ? 1 : 0);
