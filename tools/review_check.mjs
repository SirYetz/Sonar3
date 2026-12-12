// Browser regression checks for the UI defects found in the code review of 2026-11-19 (dev-only, headless Chromium). Usage: node tools/review_check.mjs [path-to-offline-html]
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const url = 'file://' + (process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname);
const b = await pw.chromium.launch({ args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const mk = async init => { const p = await b.newPage({ viewport: { width: 1400, height: 950 } }); p.errs = []; p.on('pageerror', e => p.errs.push(String(e).slice(0, 200))); if (init) await p.addInitScript(init); await p.goto(url); await p.waitForTimeout(1500); return p; };
const settle = async (p, re = /Updated/) => { for (let i = 0; i < 60; i++) { const s = await p.textContent('#status'); if (re.test(s)) return s; await p.waitForTimeout(500); } return 'TIMEOUT ' + await p.textContent('#status'); };
const scen = state => JSON.stringify({ format: 'sonar-tda-scenario', version: 5, name: 't', state });
const own = { id: 'own', name: 'Own ship', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 5 };

// 1. A worker that fails after starting: the section view must still finish on the main thread.
{ const p = await mk(() => { window.Worker = class { constructor() { } postMessage() { setTimeout(() => this.onerror && this.onerror(new Event('error')), 5); } terminate() { } }; });
  const s = await settle(p); chk('failing worker: section view still finishes (main-thread fallback)', /Updated/.test(s) && p.errs.length === 0, s); await p.close(); }

// 2. Bad view settings in a scenario file are replaced by defaults (no crash).
{ const p = await mk(); await settle(p);
  const ok = await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen({ view: { layer: 'bogus', planLayer: 'bogus', planN: 0, side: 'nope' } }));
  const s = await settle(p); const v = await p.evaluate(() => { const V = window.__sonarTDA.state.view; return [V.layer, V.planLayer, V.planN, V.side]; });
  chk('bad view settings from a file fall back to defaults', ok && /Updated/.test(s) && v.join() === 'tl,pd1,72,profiles' && p.errs.length === 0, v.join() + ' ' + p.errs.join('|'));
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(2000); chk('and the plan view opens without errors', p.errs.length === 0, p.errs.join('|')); await p.close(); }

// 3. Script in a platform name or id is shown as text, never run; the launcher list keeps working.
{ const p = await mk(); await settle(p);
  const evil = { ...own, id: 'x"><b onclick=1>', name: '<img src=x onerror="window.__x=1">', side: 'red', kind: 'submarine', z: 100, x: 3000 };
  await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen({ platforms: [own, { ...own, id: 'c1', name: 'C1', side: 'red', kind: 'submarine', z: 100, x: 9000, y: 9000 }, { ...evil, kind: 'surface', z: 0 }] }));
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500); await p.click('#planTabs button[data-t="wpn"]'); await p.waitForTimeout(300);
  await p.evaluate(() => { const S = window.__sonarTDA.state; S._wpnEvents = S._wpnEvents || []; S._wpnEvents.push({ t: 1, id: '<img src=x onerror="window.__x=1">', ev: '<img src=x onerror="window.__x=1">' }); });
  await p.click('#clkStep'); await p.waitForTimeout(1500);
  const r = await p.evaluate(() => ({ x: !!window.__x, y: !!window.__y, opts: [...document.querySelectorAll('#wpLauncher option')].map(o => o.value) }));
  chk('HTML in names and ids is not executed', !r.x && !r.y, JSON.stringify(r)); chk('launcher option value keeps the exact id', r.opts.includes('x"><b onclick=1>'), JSON.stringify(r.opts)); await p.close(); }

// 4. Reset restores the lab boxes, so the old values are not written back.
{ const p = await mk(); await settle(p); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500); await p.click('#planTabs button[data-t="wpn"]');
  await p.fill('#labSeeds', '55'); await p.dispatchEvent('#labSeeds', 'change'); await p.click('#fileMenu > summary'); await p.click('#reset'); await p.click('#reset'); await p.waitForTimeout(800);
  const v = await p.evaluate(() => [document.getElementById('labSeeds').value, window.__sonarTDA.state.lab.seeds]); chk('Reset puts the lab seeds box back to the default', v[0] === String(v[1]), v.join()); await p.close(); }

// 5. Loading a scenario while the plan is open syncs the plan bar; units change redraws the plan.
{ const p = await mk(); await settle(p); await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
  await p.evaluate(t => window.__sonarTDA.applyScenario(t), scen({ view: { planLayer: 'tl', planRings: false, planN: 36 } })); await p.waitForTimeout(500);
  const c = await p.evaluate(() => [document.getElementById('planLayer').value, document.getElementById('planRings').checked, document.getElementById('planN').value]);
  chk('plan bar matches a scenario loaded in the plan view', c.join() === 'tl,false,36', c.join()); await p.close(); }

// 6. One Blob URL per runner, not one per settings change.
{ const p = await mk(() => { window.__blobs = 0; const o = URL.createObjectURL; URL.createObjectURL = function (x) { window.__blobs++; return o.call(URL, x); }; });
  await settle(p); for (const w of [6, 7, 8, 9, 10]) { await p.evaluate(v => { const el = document.getElementById('c_noise_wind_n'); el.value = v; el.dispatchEvent(new Event('change')); }, w); await settle(p); }
  const n = await p.evaluate(() => window.__blobs); chk('five settings changes create at most two worker Blob URLs', n <= 2, n + ' blobs'); await p.close(); }

// 7. Shrinking the area pulls platforms back onto the map.
{ const p = await mk(); await settle(p);
  await p.evaluate(() => { const el = document.getElementById('c_area_sizeM_n'); el.value = 10; el.dispatchEvent(new Event('change')); }); await p.waitForTimeout(800);
  const r = await p.evaluate(() => { const S = window.__sonarTDA.state, h = S.area.sizeM / 2; return S.platforms.every(q => Math.abs(q.x) <= h + 1e-6 && Math.abs(q.y) <= h + 1e-6) && S.area.sizeM < 30000; });
  chk('platforms stay inside a shrunken area', r && p.errs.length === 0, p.errs.join('|')); await p.close(); }

// 8. Pulse length can be set to 5 ms from the slider's minimum.
{ const p = await mk(); await settle(p);
  await p.evaluate(() => { const d = document.getElementById('c_reverb_pulse').closest('details'); if (d) d.open = true; });
  await p.focus('#c_reverb_pulse'); await p.keyboard.press('Home'); await p.waitForTimeout(300);
  const v = await p.evaluate(() => [window.__sonarTDA.state.reverb.pulse, document.getElementById('c_reverb_pulse_n').value]);
  chk('pulse slider minimum gives 0.005 s and shows it', Math.abs(v[0] - 0.005) < 1e-9 && v[1] === '0.005', v.join()); await p.close(); }

// 9. Sliders respond (a comment once swallowed the slider handler and no check noticed).
{ const p = await mk(); await settle(p); await p.focus('#c_noise_wind'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(300);
  const w = await p.evaluate(() => window.__sonarTDA.state.noise.wind); chk('keyboard on the wind slider changes the setting', w !== 5, String(w)); await p.close(); }

await b.close(); console.log(bad ? bad + ' FAILED' : 'All review checks passed'); process.exit(bad ? 1 : 0);
