// Browser regression check: plan view -> "Section to contact" / double-click -> Section view along that radial -> back. Dev-only (Playwright + Chromium).
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); const errs = [];
p.on('pageerror', e => errs.push('PAGEERR ' + e)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2500);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) bad++; };
const settle = async re => { for (let i = 0; i < 90; i++) { await p.waitForTimeout(700); const s = await p.textContent('#status'); if (re.test(s)) return s; } return 'TIMEOUT'; };
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; S.area.terrain.type = 'seamount'; S.area.terrain.smX = 10 * 1852; S.area.terrain.smY = 7 * 1852; S.area.terrain.smHeight = 2700; S.area.terrain.smWidth = 3 * 1852; });
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/);
await p.click('#planOpenSec'); const s = await settle(/Updated|Draft|draft|·/);
await p.waitForTimeout(2500);
const r = await p.evaluate(() => { const S = window.__sonarTDA.state; return { bearing: window.__sonarTDA.secBearing(), type: window.__sonarTDA.secBathy().type, marker: S.target.marker, bannerVisible: !document.getElementById('secBanner').hidden, banner: document.getElementById('secBannerText').textContent, planHidden: document.getElementById('planView').hidden, minDepth: Math.round(Math.min(...window.__sonarTDA.secBathy().profile)) }; });
console.log(JSON.stringify(r));
chk('section opened along the contact bearing (~56 deg) from the plan terrain', r.type === 'sampled' && Math.abs(r.bearing - 55.6) < 3 && r.bannerVisible && r.planHidden, r.bearing);
chk('marker placed at the contact range', r.marker && r.marker.r > 30000 && r.marker.r < 35000, JSON.stringify(r.marker));
chk('radial crosses the seamount (shallowest point under 1000 m)', r.minDepth < 1000, r.minDepth + ' m');
await p.screenshot({ path: process.env.SHOT || '/tmp/plan_section.png' });
await p.click('#secToPlan'); await p.waitForTimeout(1500); chk('Back to Plan shows the plan again', !(await p.evaluate(() => document.getElementById('planView').hidden)));
// double click on the map to open a section along an arbitrary bearing (due west of the own ship)
const g = await p.evaluate(() => { const c = document.getElementById('plan').getBoundingClientRect(), S = window.__sonarTDA.state, m = { l: 46, r: 14, t: 14, b: 34 }, side = Math.max(120, Math.min(c.width - m.l - m.r, c.height - m.t - m.b)), x0 = m.l + (c.width - m.l - m.r - side) / 2, half = S.area.sizeM / 2, k = side / (2 * half); return { left: c.left, top: c.top, x0, y0: m.t, half, k }; });
await p.mouse.dblclick(g.left + g.x0 + (-25 * 1852 + g.half) * g.k, g.top + g.y0 + g.half * g.k); await p.waitForTimeout(3500);
const w = await p.evaluate(() => { const S = window.__sonarTDA.state; return { bearing: S._secBearing, marker: S.target.marker }; });
chk('double-click on the map opens a section along bearing ~270 with no marker', Math.abs(w.bearing - 270) < 1.5 && w.marker === null, JSON.stringify(w));
await p.click('#secBack'); await p.waitForTimeout(2000);
chk('Follow-the-contact button clears the chosen bearing', await p.evaluate(() => window.__sonarTDA.state._secBearing === null));
// no special units: the Section follows state.sensorId / state.targetId (any unit), and the former own ship can be deleted
{ const r2 = await p.evaluate(() => { const T = window.__sonarTDA, S = T.state; S.platforms.push({ id: 'h9', name: 'Helo 9', side: 'blue', kind: 'helicopter', x: -10 * 1852, y: 0, z: -150, course: 0, speed: 0 });
    T.setRole('sensor', 'h9'); const u = S.platforms.find(q => q.id === 'h9'); return { sid: S.sensorId, same: S.sonar === u.sonar, preset: u.sonar && u.sonar.preset, b: T.secBearing(), banner: document.getElementById('secBannerText').textContent }; });
  chk('Section follows the sensor unit: a helicopter chosen as sensor gets a dipping sonar, which IS the section sonar, and the bearing is from it', r2.sid === 'h9' && r2.same && r2.preset === 'dipping' && Math.abs(r2.b - 68.2) < 2 && /Helo 9/.test(r2.banner) && /Red submarine/.test(r2.banner), JSON.stringify(r2));
  const r3 = await p.evaluate(() => { const T = window.__sonarTDA, S = T.state; S.platforms.push({ id: 'n7', name: 'Neutral 7', side: 'neutral', kind: 'surface', x: -10 * 1852, y: 20 * 1852, z: 0, course: 0, speed: 0 }); T.setRole('target', 'n7'); return { tid: S.targetId, b: T.secBearing() }; });
  chk('Section follows the target unit (bearing from the sensor toward it)', r3.tid === 'n7' && Math.abs(((r3.b + 180) % 360) - 180) < 1.5, JSON.stringify(r3));
  await p.click('#secToPlan'); await p.waitForTimeout(1200);
  const r4 = await p.evaluate(() => { const T = window.__sonarTDA, S = T.state, i = S.platforms.findIndex(q => q.id === 'own'), n = S.platforms.length; T.plan.deleteUnit(i); return { gone: !S.platforms.some(q => q.id === 'own'), n0: n, n1: S.platforms.length, sid: S.sensorId, tid: S.targetId }; });
  chk('The former own ship can be deleted; the sensor and target choices survive', r4.gone && r4.n1 === r4.n0 - 1 && r4.sid === 'h9' && r4.tid === 'n7', JSON.stringify(r4));
  const pos = await p.evaluate(() => { const T = window.__sonarTDA, L = T.plan.layout, c = document.getElementById('plan').getBoundingClientRect(), u = T.state.platforms.find(q => q.id === 'tgt1'); return [c.left + L.x0 + (u.x - L.cx + L.vh) * L.k, c.top + L.y0 + (L.cy + L.vh - u.y) * L.k]; });
  await p.mouse.click(pos[0], pos[1], { button: 'right' }); await p.waitForTimeout(300);
  const menu = await p.evaluate(() => { const m = document.getElementById('unitMenu'); return m && !m.hidden ? m.textContent : ''; });
  chk('Right-click on a unit opens its menu (sensor, target, section, edit, delete)', /Red submarine/.test(menu) && /Use as sensor/.test(menu) && /Use as target/.test(menu) && /Open section from here/.test(menu) && /Edit/.test(menu) && /Delete/.test(menu), menu.slice(0, 120));
  await p.click('#unitMenu button[data-a="target"]'); await p.waitForTimeout(300);
  chk('Menu "Use as target" sets the target unit', await p.evaluate(() => window.__sonarTDA.state.targetId === 'tgt1')); }
chk('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
await b.close(); process.exit(bad ? 1 : 0);
