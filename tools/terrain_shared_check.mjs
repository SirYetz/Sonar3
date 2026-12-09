// Browser check: one shared terrain. Set terrain via the real control; moving the contact must not change the terrain; the Section view follows own ship -> contact on that terrain.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 1000 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; S.view.planLayer = 'pd1'; });
const setCtl = async (id, v) => { await p.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]); };
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(500);
console.log('terrain control visible:', await p.isVisible('#c_area_terrain_type'));
await setCtl('c_area_terrain_type', 'seamount'); await p.waitForTimeout(500);
for (const [id, v] of [['c_area_terrain_smX', 12], ['c_area_terrain_smY', 8], ['c_area_terrain_smHeight', 2500], ['c_area_terrain_smWidth', 4]]) await setCtl(id, v);
await p.mouse.move(5, 5); await p.waitForTimeout(8000);
await p.screenshot({ path: '/tmp/claude-0/shots/ts_plan1.png' });
const terr0 = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.area.terrain));
await p.focus('#plan'); await p.keyboard.press('Space'); for (let i = 0; i < 10; i++) await p.keyboard.press('ArrowLeft');
const terr1 = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.area.terrain));
await p.waitForTimeout(7000); await p.screenshot({ path: '/tmp/claude-0/shots/ts_plan2.png' });
await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(4000);
await p.screenshot({ path: '/tmp/claude-0/shots/ts_sec.png' });
const info = await p.evaluate(() => ({ banner: document.getElementById('secBannerText').textContent, marker: window.__sonarTDA.state.target.marker, bearing: window.__sonarTDA.state._secBearing }));
console.log(info); console.log('errors', errs);
let bad = 0; const chk = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) bad++; };
chk('terrain unchanged by moving the contact', terr0 === terr1); chk('no errors', errs.length === 0); chk('section banner names the terrain', /map terrain/.test(info.banner)); chk('marker at contact', !!info.marker);
await b.close(); process.exit(bad ? 1 : 0);
