// Browser check (v80): the Position block in the Section-only page (Sensor and target): typed position, quick places, Move here
// re-centres the area on the sensor, cuts the built-in seabed, sets the month's water, and keeps the target's range and bearing.
// Usage: node tools/section_position_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const p = await b.newPage({ viewport: { width: 1400, height: 950 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
await p.goto(url('sonar-tda-section.html')); await p.waitForTimeout(3000);
await p.evaluate(() => { window.__sonarTDA.state.view.quality = 'draft'; });
const S = () => p.evaluate(() => { const st = window.__sonarTDA.state, A = st.area, P = st.platforms, o = P.find(q => q.id === st.sensorId) || P[0], t = P.find(q => q.id === st.targetId);
  return { geo: A.geo, terr: A.terrain && A.terrain.type, og: !!A.oceanGrid, label: A.oceanGrid && A.oceanGrid.source && A.oceanGrid.source.timeLabel, dx: t ? t.x - o.x : null, dy: t ? t.y - o.y : null, ox: o.x, oy: o.y,
    where: document.getElementById('sstWhere').textContent, note: document.getElementById('sstNote').textContent, lat: document.getElementById('sstLat').value, lon: document.getElementById('sstLon').value }; });
for (const id of ['sstLat', 'sstLon', 'sstQuick', 'sstGo', 'sstWorld', 'sstSeabed', 'sstWater', 'sstMonth']) chk('visible: ' + id, await p.isVisible('#' + id));
let s0 = await S();
chk('no position yet says so', !s0.geo && /No real position yet/.test(s0.where), s0.where);
await p.click('#sstGo'); await p.waitForTimeout(300);
chk('Move here with nothing typed asks for a position', /Type a latitude/.test((await S()).note));
// quick place: Luzon Strait, July water
await p.selectOption('#sstQuick', { label: 'Luzon Strait' }); await p.selectOption('#sstMonth', '7');
let s1 = await S(); chk('quick place fills the fields', /20°30/.test(s1.lat) && /121°00/.test(s1.lon), J([s1.lat, s1.lon]));
await p.click('#sstGo'); await p.waitForTimeout(2500);
s1 = await S();
chk('area now has a real position at the sensor', s1.geo && Math.abs(s1.geo.lat - 20.5) < 0.01 && Math.abs(s1.geo.lon - 121) < 0.01 && Math.abs(s1.ox) < 1 && Math.abs(s1.oy) < 1, J(s1.geo));
chk('seabed cut from the built-in grid', s1.terr === 'grid', s1.terr);
chk('water is July World Ocean Atlas', s1.og && /July/.test(s1.label || ''), s1.label);
chk('target keeps its range and bearing', Math.abs(s1.dx - s0.dx) < 1 && Math.abs(s1.dy - s0.dy) < 1, J([s0.dx, s0.dy, s1.dx, s1.dy]));
chk('Position line names the place and sources', /20°30/.test(s1.where) && /seabed: real/.test(s1.where) && /July/.test(s1.where), s1.where);
chk('note reports the move', /Sensor now at/.test(s1.note), s1.note);
if (shots) await p.screenshot({ path: shots + '/section_position.png' });
// typed position, seabed only (water unticked keeps the July water)
await p.fill('#sstLat', '35 30 S'); await p.fill('#sstLon', '151 30 E'); await p.uncheck('#sstWater');
await p.press('#sstLon', 'Enter'); await p.waitForTimeout(2500);
const s2 = await S();
chk('typed position + Enter moves there', s2.geo && Math.abs(s2.geo.lat + 35.5) < 0.01 && Math.abs(s2.geo.lon - 151.5) < 0.01, J(s2.geo));
chk('water unticked keeps the water', s2.og && /July/.test(s2.label || ''), s2.label);
chk('target still at the same range and bearing', Math.abs(s2.dx - s0.dx) < 1 && Math.abs(s2.dy - s0.dy) < 1);
const depth = await p.evaluate(() => window.__sonarTDA.state.area.terrain && window.__sonarTDA.state.area.terrain.type);
chk('EAXA seabed is the grid', depth === 'grid');
await p.fill('#sstLat', 'rubbish'); await p.click('#sstGo'); await p.waitForTimeout(300);
chk('bad latitude is refused', /Type a latitude/.test((await S()).note));
chk('no page errors', errs.length === 0, J(errs));
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
