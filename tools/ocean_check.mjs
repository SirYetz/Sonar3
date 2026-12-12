// Browser check: map fronts/eddies (Ocean tab), drag handles, plan recompute, section through a front, scenario round trip, platform classes. Dev-only (Playwright + Chromium).
// Usage: node tools/ocean_check.mjs [path-to-html]   Screenshots go to $SHOTDIR (default: the current directory) as ocean_*.png.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
let b; try { b = await pw.chromium.launch(); } catch { b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); }
const SHOT = (process.env.SHOTDIR || '.') + '/ocean_';
const ctx = await b.newContext({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 2 });
const p = await ctx.newPage(); const errs = [];
p.on('pageerror', e => errs.push('PAGEERR ' + e)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) bad++; };
const settle = async (re, tries = 120) => { for (let i = 0; i < tries; i++) { await p.waitForTimeout(500); const s = await p.textContent('#status'); if (re.test(s) && !(await p.evaluate(() => document.getElementById('status').dataset.busy === '1'))) return s; } return 'TIMEOUT ' + await p.textContent('#status'); };
const NM = 1852;
// map point (m) -> page pixel
const px = (x, y) => p.evaluate(([x, y]) => { const pl = window.__sonarTDA.plan, L = pl.layout, r = document.getElementById('plan').getBoundingClientRect(); return [r.left + L.x0 + (x - L.cx + L.vh) * L.k, r.top + L.y0 + (L.cy + L.vh - y) * L.k]; }, [x, y]);
const handle = (id, h) => p.evaluate(([id, h]) => { const H = window.__sonarTDA.plan.ocean.handlesOf(id), r = document.getElementById('plan').getBoundingClientRect(); return H && H[h] ? [r.left + H[h][0], r.top + H[h][1]] : null; }, [id, h]);
const feats = () => p.evaluate(() => JSON.parse(JSON.stringify(window.__sonarTDA.state.area.features)));
const drag = async (from, to) => { await p.mouse.move(from[0], from[1]); await p.mouse.down(); for (let k = 1; k <= 8; k++) await p.mouse.move(from[0] + (to[0] - from[0]) * k / 8, from[1] + (to[1] - from[1]) * k / 8); await p.mouse.up(); };

await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); let st = await settle(/Plan: draft/);
chk('plan computes with no features: one uniform radial', /area uniform/.test(st) && await p.evaluate(() => window.__sonarTDA.plan.fanUniform === true), st);

// ---- Ocean tab: add a warm eddy at the map centre, then drag it north-east of the own ship
await p.click('#planTabs button[data-t="ocean"]');
chk('Ocean tab shows an empty list with Add buttons', await p.isVisible('#ofAdd') && /No fronts or eddies/.test(await p.textContent('#ofList')));
await p.selectOption('#ofPreset', 'warmRing'); await p.click('#ofAdd');
let F = await feats();
chk('Add at map centre creates a warm-core ring at the centre', F.length === 1 && F[0].type === 'eddy' && F[0].preset === 'warmRing' && Math.abs(F[0].x) < 1 && Math.abs(F[0].y) < 1, JSON.stringify(F[0]));
const eid = F[0].id;
const h0 = await handle(eid, 'move'), to = await px(12 * NM, 18 * NM); await drag(h0, to);
F = await feats();
chk('dragging the eddy centre moves it (about 12 nm E, 18 nm N)', Math.abs(F[0].x - 12 * NM) < 600 && Math.abs(F[0].y - 18 * NM) < 600, `${(F[0].x / NM).toFixed(2)} ${(F[0].y / NM).toFixed(2)} nm`);
await p.evaluate(() => document.getElementById('plan').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);   // v89: the longer Ocean panel scrolls the page; keep the handle on screen
const r0 = F[0].radius, hr = await handle(eid, 'radius'); await drag(hr, [hr[0] + 25, hr[1] - 25]);
F = await feats(); chk('dragging the radius handle enlarges the eddy', F[0].radius > r0 * 1.05, `${r0} -> ${F[0].radius}`);
st = await settle(/Plan: draft/);
const spread = await p.evaluate(() => { const R = window.__sonarTDA.plan.fieldRanges; return Math.max(...['first1', 'first2', 'max1', 'max2'].filter(k => k in R[0]).map(k => { const v = R.map(q => q[k]); return Math.max(...v) - Math.min(...v); })); });
chk('plan recomputes with the eddy: many radials, ranges differ by bearing', /36 radials/.test(st) && await p.evaluate(() => window.__sonarTDA.plan.fanUniform === false) && spread > 50, `${st} | spread ${spread.toFixed(0)} m`);

// ---- keyboard: arrow moves the selected feature 1 nm east
const xk = (await feats())[0].x; await p.focus('#plan'); await p.keyboard.press('ArrowRight');
chk('ArrowRight moves the selected feature 1 nm east', Math.abs((await feats())[0].x - xk - NM) < 1);

// ---- place a front by clicking the map, then set its line square to the own-ship -> contact section (56 deg)
await p.selectOption('#ofPreset', 'wbcFront'); await p.click('#ofPlace');
chk('Place on map arms placement', (await p.textContent('#ofPlace')).includes('Click'));
const at = await px(8 * NM, 5.5 * NM); await p.mouse.click(at[0], at[1]);
F = await feats(); const fr = F.find(f => f.type === 'front');
chk('clicking the map places a western-boundary-current front there', fr && fr.preset === 'wbcFront' && Math.abs(fr.x - 8 * NM) < 600 && Math.abs(fr.y - 5.5 * NM) < 600, JSON.stringify(fr));
const card = `.ofItem[data-id="${fr.id}"]`;
await p.fill(`${card} input[data-k="bearing"]`, '326'); await p.press(`${card} input[data-k="bearing"]`, 'Tab');
await p.fill(`${card} input[data-k="width"]`, '8'); await p.press(`${card} input[data-k="width"]`, 'Tab');
F = await feats(); let f2 = F.find(f => f.id === fr.id);
chk('typing bearing and width (nm) updates the front', f2.bearing === 326 && Math.abs(f2.width - 8 * NM) < 1, `${f2.bearing} ${f2.width}`);
const hw = await handle(fr.id, 'width'); await drag(hw, [hw[0] + 12, hw[1] + 6]);
f2 = (await feats()).find(f => f.id === fr.id); chk('dragging the width handle changes the transition width', Math.abs(f2.width - 8 * NM) > 200, `${f2.width}`);
const w2 = f2.width, hrot = await handle(fr.id, 'rot'), cen = await handle(fr.id, 'move');
await drag(hrot, [cen[0] + (hrot[0] - cen[0]) * Math.cos(0.3) - (hrot[1] - cen[1]) * Math.sin(0.3), cen[1] + (hrot[0] - cen[0]) * Math.sin(0.3) + (hrot[1] - cen[1]) * Math.cos(0.3)]);
f2 = (await feats()).find(f => f.id === fr.id); chk('dragging the rotation handle turns the front', Math.abs(((f2.bearing - 326 + 540) % 360) - 180) > 8, `${f2.bearing}`);
await p.fill(`${card} input[data-k="bearing"]`, '326'); await p.press(`${card} input[data-k="bearing"]`, 'Tab');
await p.fill(`${card} input[data-k="width"]`, '8'); await p.press(`${card} input[data-k="width"]`, 'Tab');
// strength slider
await p.evaluate(sel => { const i = document.querySelector(sel); i.value = '1.5'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }, `${card} input[data-k="strength"]`);
f2 = (await feats()).find(f => f.id === fr.id); chk('strength slider sets the strength and shows the surface change', f2.strength === 1.5 && /\+9\.0 °C/.test(await p.textContent(`${card} output`)), await p.textContent(`${card} output`));

// ---- background layer + hover read-out
await p.selectOption('#ofBg', 'sst'); await p.waitForTimeout(300);
const bg = await p.evaluate(() => { const B = window.__sonarTDA.plan.ocean.bg; return B && { q: B.q, dmax: B.dmax, ref: B.ref }; });
chk('SST background computed with a visible contrast', bg && bg.q === 'sst' && bg.dmax > 2, JSON.stringify(bg));
const hv = await px(20 * NM, 12 * NM); await p.mouse.move(hv[0], hv[1]); await p.waitForTimeout(250);
const tip = await p.evaluate(() => { const t = document.getElementById('ofTip'); return { hidden: t.hidden, text: t.textContent }; });
chk('hovering the map shows the local water (surface temperature, sonic layer)', !tip.hidden && /Surface .*°C/.test(tip.text) && /Sonic layer/.test(tip.text) && /Feature water/.test(tip.text), tip.text);
st = await settle(/Plan: draft/);
await p.mouse.move(10, 10);
await p.screenshot({ path: SHOT + 'plan.png' });
const box = await p.$('#planMain'); await box.screenshot({ path: SHOT + 'map_sst.png' });
await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; window.__sonarTDA.plan.redraw(); }); await p.waitForTimeout(400); await box.screenshot({ path: SHOT + 'map_dark.png' });
await p.selectOption('#ofBg', 'sld'); await p.waitForTimeout(400);
chk('sonic-layer-depth background computed', await p.evaluate(() => window.__sonarTDA.plan.ocean.bg.q === 'sld'));
await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; window.__sonarTDA.plan.redraw(); }); await p.waitForTimeout(400);
await box.screenshot({ path: SHOT + 'map_light_sld.png' });
await p.evaluate(() => { delete document.documentElement.dataset.theme; }); await p.selectOption('#ofBg', 'none');

// ---- scenario round trip via a browser slot
await p.evaluate(() => { document.getElementById('scnName').closest('details').open = true; }); await p.fill('#scnName', 'ocean-check'); await p.click('#fileMenu > summary'); await p.click('#scnSave');
const before = await feats();
await p.click(`.ofItem[data-id="${eid}"] [data-act="del"]`);
chk('Remove deletes a feature from the list and the map', (await feats()).length === 1 && (await p.$$('.ofItem')).length === 1);
const slot = await p.$$('#scnSlots .slot'); let loaded = false;
for (const s of slot) if ((await s.textContent()).includes('ocean-check')) { await (await s.$('button')).click(); loaded = true; break; }
await p.waitForTimeout(800);
const after = await feats();
chk('scenario save/load round-trips the fronts and eddies', loaded && JSON.stringify(after) === JSON.stringify(before), `${before.length} -> ${after.length}`);
chk('loaded scenario has no warnings', /Scenario loaded\./.test(await p.textContent('#scnMsg')), await p.textContent('#scnMsg'));
chk('Ocean list re-synced after load', (await p.$$('.ofItem')).length === before.length);

// ---- Section view through the front (own ship -> contact at 56 deg)
await p.click('#planOpenSec'); st = await settle(/Updated/);
const sec = await p.evaluate(() => { const T = window.__sonarTDA, f = T.field; let s = 0; for (let i = 0; i < f.TL.length; i++) s += Math.min(200, f.TL[i]); return { spans: T.spans, rd: T.secRangeDep() && T.secRangeDep().mode, tl: s / f.TL.length, banner: document.getElementById('secBannerText').textContent }; });
const frontSpan = sec.spans.find(q => q.id === fr.id);
chk('section through the map front uses sampled water and shades the front span', sec.rd === 'sampled' && frontSpan && frontSpan.a > 5 * NM && frontSpan.a < 14 * NM && !frontSpan.weak, JSON.stringify(sec.spans.map(q => [q.label, (q.a / NM).toFixed(1), (q.b / NM).toFixed(1)])));
chk('section banner mentions the map water', /front.*on the map|on the map.*front|eddy.*on the map/.test(sec.banner));
chk('old section-only front/eddy controls are disabled with a note', await p.evaluate(() => { const n = document.getElementById('c_rdMapNote'); return n && !n.hidden && /placed on the map/.test(n.textContent) && document.getElementById('c_rangeDep_enabled').disabled; }));
await p.evaluate(() => { const d = [...document.querySelectorAll('#controls details.sec')].find(x => /Range dependence/.test(x.textContent)); if (d) d.open = true; });
await p.screenshot({ path: SHOT + 'section.png' });
const plotBox = await p.$('#plotRow'); await plotBox.screenshot({ path: SHOT + 'section_plot.png' });
// same section with no map features: the TL must differ
await p.evaluate(() => { window.__sonarTDA.state.area.features = []; });
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/); await p.click('#planOpenSec'); await settle(/Updated/);
const tl0 = await p.evaluate(() => { const f = window.__sonarTDA.field; let s = 0; for (let i = 0; i < f.TL.length; i++) s += Math.min(200, f.TL[i]); return { tl: s / f.TL.length, spans: window.__sonarTDA.spans.length, rd: window.__sonarTDA.secRangeDep() }; });
chk('section TL with the front differs from the TL with no features', Math.abs(tl0.tl - sec.tl) > 0.05 && tl0.spans === 0, `${sec.tl.toFixed(3)} vs ${tl0.tl.toFixed(3)} dB mean`);

// ---- migrate the old section-only front to the map
await p.evaluate(() => { const S = window.__sonarTDA.state; S.rangeDep.enabled = true; S.rangeDep.mode = 'front'; S.rangeDep.center = 20000; S.rangeDep.width = 6000; });
await p.click('#c_rangeDep_enabled');
const mig = await p.$('#c_migrateRangeDep');
chk('Move-to-map button shown for an enabled section front', mig && await mig.isVisible());
if (mig) await mig.click(); await p.waitForTimeout(500);
const M = await p.evaluate(() => { const S = window.__sonarTDA.state; return { f: S.area.features, on: S.rangeDep.enabled, b: window.__sonarTDA.secBearing() }; });
chk('migration makes one map front square to the section with the far water', M.f.length === 1 && M.f[0].type === 'front' && M.f[0].ocean && !M.on && Math.abs(((M.f[0].bearing - (M.b - 90)) % 360 + 540) % 360 - 180) < 0.6 && Math.abs(Math.hypot(M.f[0].x, M.f[0].y) - 20000) < 50, JSON.stringify(M).slice(0, 220));
await settle(/Updated/);
const ms = await p.evaluate(() => window.__sonarTDA.spans.map(q => [q.label, q.a, q.b]));
chk('migrated front appears on the section from the same range (weight one half at the old front range)', ms.length === 1 && Math.abs(ms[0][1] - 20000) < 500 && ms[0][2] > 25000, JSON.stringify(ms));

// ---- platform classes: every kind offers a class; the note shows turning circle and max speed; predicted turn arc
await p.click('#viewSwitch button[data-v="scenario"]'); await settle(/Plan: draft/); await p.click('#planTabs button[data-t="plat"]');
await p.selectOption('#pfList', '1');
const kinds = ['surface', 'submarine', 'helicopter', 'fixedwing', 'buoy'], got = [];
for (const k of kinds) {
  await p.selectOption('#pfKind', k); const opts = await p.$$eval('#pfCls option', o => o.map(x => x.value));
  const cls = opts.find(v => v); if (cls) await p.selectOption('#pfCls', cls);
  const r = await p.evaluate(() => ({ cls: window.__sonarTDA.state.platforms[1].cls, note: document.getElementById('pfNote').textContent }));
  got.push([k, opts.length, r.cls, r.note.slice(0, 90)]);
}
chk('every kind has a class and selecting it sets the platform class', got.every(g => g[1] >= 2 && g[2]), JSON.stringify(got.map(g => [g[0], g[2]])));
chk('platform note shows turning circle radius and max speed', /turning circle radius 0\.\d\d nm .* max speed \d+ kn/.test(got[0][3]) && /drifts/.test(got[4][3]) && /at \d+ kn/.test(got[2][3]), got.map(g => g[3]).join(' | '));
await p.selectOption('#pfKind', 'submarine'); await p.selectOption('#pfCls', 'submarineDiesel');
await p.selectOption('#pfList', '0'); await p.click('#clkStep'); await p.waitForTimeout(300);
await p.fill('#pfCourse', '120'); await p.waitForTimeout(300);
const ord = await p.evaluate(() => { const o = window.__sonarTDA.state.platforms[0]; return { course: o.course, order: o.order }; });
chk('a course edit with the clock running is an order (ship still on the old course)', ord.order && ord.order.course === 120 && Math.abs(ord.course - 120) > 30, JSON.stringify(ord));
for (let k = 0; k < 6; k++) await p.click('#zmIn');
await p.mouse.move(10, 10); await p.waitForTimeout(300);
await (await p.$('#planMain')).screenshot({ path: SHOT + 'turn.png' }); await p.click('#zmFit');
await p.click('#clkReset');

// ---- phone width
await p.click('#planTabs button[data-t="ocean"]'); await p.selectOption('#ofPreset', 'coldRing'); await p.click('#ofAdd');
await p.setViewportSize({ width: 390, height: 860 }); await p.waitForTimeout(600);
const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
chk('no horizontal page scroll at phone width', ov <= 1, `overflow ${ov}px`);
await (await p.$('#planSide')).screenshot({ path: SHOT + 'phone_tab.png' });
await (await p.$('#planMap')).screenshot({ path: SHOT + 'phone_map.png' });
chk('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await b.close(); process.exit(bad ? 1 : 0);
