// Browser check of the Engagement right-click menu, properties card and the Section link (ui/engageui.js, ui/engsection.js), and "My scenario".
// Right-click a unit while playing (section item disabled with a hint), pause from the menu, properties card, open the Section from the paused
// playback (banner, sonar, depth, bearing, marker), scenario saving inside the mode saves the user's scenario, Back restores the user's scenario
// byte for byte and the playback time; leaving by another tab restores too; keyboard (Shift+F10, arrows, Escape); My scenario runs the convoy demo.
// Screenshots (deviceScaleFactor 2, 1500 x 950) go to SHOTDIR.
import { createRequire } from 'node:module';
import { demoScenario } from '../src/ui/demos.js';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const url = 'file://' + (process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname);
const shots = process.env.SHOTDIR || '/tmp/claude-0/-home-claude/4a82efdb-d37e-533c-9ef9-79dfaa35480c/scratchpad/r3';
const b = await pw.chromium.launch(); let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!c) bad++; };
const J = o => JSON.stringify(o);
const dif = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i < Math.max(a.length, b.length) ? `first difference at ${i}: ...${a.slice(Math.max(0, i - 80), i + 40)} | ${b.slice(Math.max(0, i - 80), i + 40)}` : ''; };
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2 });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
const info = () => p.evaluate(() => window.__sonarTDA.eng.info());
const shot = async name => { try { await p.screenshot({ path: `${shots}/${name}.png` }); } catch (e) { console.log('screenshot failed', name, e.message); } };
await p.goto(url); await p.waitForTimeout(1500);
// the user's own scenario: a planner demonstration, with a tweak so it is not the default
const ap = await p.evaluate(doc => { try { window.__sonarTDA.applyScenario(JSON.stringify(doc)); return ''; } catch (e) { return String(e); } }, demoScenario('convoy'));
if (ap) console.log('NOTE applyScenario threw (outside this feature):', ap.slice(0, 160));
await p.evaluate(() => { const st = window.__sonarTDA.state; st.target.depth = 137; const t = st.platforms.find(q => q.id === st.targetId); if (t) t.z = 137; window.__sonarTDA.setRole('targetDepth'); });
const user0 = await p.evaluate(() => window.__sonarTDA.serialize());

// ---- convoy engagement, played to T+01:30 ----
await p.evaluate(() => { window.__sonarTDA.setView('engage'); window.__sonarTDA.eng.loadDemo('convoy'); window.__sonarTDA.eng.show(); });
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.frames > 600 || i.simDone) break; await p.waitForTimeout(100); }
await p.evaluate(() => { const e = window.__sonarTDA.eng; e.seek(5400); e.setSpeed(5); e.play(); });
await p.waitForTimeout(400);
const px = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc2'));
await p.mouse.click(px.x, px.y, { button: 'right' }); await p.waitForTimeout(150);
let M = await p.evaluate(() => { const m = document.getElementById('engMenu'); const s = m.querySelector('[data-a=section]'); return { open: !m.hidden, title: (m.querySelector('.emHd b') || {}).textContent, dis: s && s.getAttribute('aria-disabled'), hint: (m.querySelector('.emHint') || {}).textContent, pause: !!m.querySelector('[data-a=pause]'), focus: document.activeElement && document.activeElement.dataset.a }; });
chk('right-click a unit while playing: menu with its name, section item disabled, hint "Pause to open the section"', M.open && M.title === 'Escort 2' && M.dis === 'true' && /Pause to open the section/.test(M.hint) && M.pause && M.focus === 'props', J(M));
await shot('menu_playing');
await p.click('#engMenu [data-a=section]', { force: true }); await p.waitForTimeout(100);
chk('clicking the disabled section item does nothing', await p.evaluate(() => window.__sonarTDA.eng.menuState().mode === 'main'));
await p.click('#engMenu [data-a=pause]'); await p.waitForTimeout(100);
M = await p.evaluate(() => ({ playing: window.__sonarTDA.eng.info().playing, dis: document.querySelector('#engMenu [data-a=section]').getAttribute('aria-disabled'), hint: [...document.querySelectorAll('#engMenu .emHint')].some(h => /section/i.test(h.textContent)) }));
chk('"Pause here" pauses and enables the section item', !M.playing && M.dis === 'false' && !M.hint, J(M));
const tPaused = (await info()).t;
// properties card
await p.click('#engMenu [data-a=props]'); await p.waitForTimeout(150);
const card = await p.evaluate(() => { const c = document.getElementById('engCard'); return { open: !c.hidden, text: c.innerText }; });
chk('properties card: name, class, position from HVU, sensors with depths, stores, contacts in kyd', card.open && /Escort 2/.test(card.text) && /Destroyer/.test(card.text) && /from the HVU/.test(card.text) && /variable depth sonar/.test(card.text) && /100 m/.test(card.text) && /lightweight torpedoes/.test(card.text) && /Contacts/i.test(card.text), card.text.slice(0, 400));
chk('card hides red truth without Show truth', !/Submarine \(truth\)|true range/.test(card.text));
await shot('card');
// Escape closes the menu; Shift+F10 on the focused map opens it for the unit nearest the centre; arrows move focus
await p.focus('#engMap'); await p.keyboard.press('Shift+F10'); await p.waitForTimeout(100);
const k1 = await p.evaluate(() => ({ open: !document.getElementById('engMenu').hidden, f: document.activeElement.dataset.a }));
await p.keyboard.press('ArrowDown'); const k2 = await p.evaluate(() => document.activeElement.dataset.a);
await p.keyboard.press('Escape'); await p.waitForTimeout(50); const k3 = await p.evaluate(() => document.getElementById('engMenu').hidden);
chk('keyboard: Shift+F10 opens the menu, ArrowDown moves, Escape closes', k1.open && k1.f === 'props' && k2 === 'section' && k3, J([k1, k2, k3]));
// click-away closes
await p.mouse.click(px.x, px.y, { button: 'right' }); await p.waitForTimeout(80); await p.mouse.click(30, 300); await p.waitForTimeout(80);
chk('click away closes the menu', await p.evaluate(() => document.getElementById('engMenu').hidden));

// ---- open the Section from the paused playback ----
const userS = await p.evaluate(() => window.__sonarTDA.serialize());
const px2 = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc2'));
await p.mouse.click(px2.x, px2.y, { button: 'right' }); await p.waitForTimeout(100);
await p.click('#engMenu [data-a=section]'); await p.waitForTimeout(100);
const ch = await p.evaluate(() => ({ s: [...document.querySelectorAll('#engMenu input[name=emS]')].map(i => i.parentNode.textContent), t: [...document.querySelectorAll('#engMenu input[name=emT]')].map(i => i.parentNode.textContent) }));
chk('chooser lists the unit\'s sensors (hull, VDS) and directions (contacts, own heading)', ch.s.length === 2 && /hull array/.test(ch.s[0]) && /variable depth/.test(ch.s[1]) && ch.t.some(t => /Own heading/.test(t)), J(ch));
// pick the VDS and the first contact (or the heading)
await p.evaluate(() => { document.querySelectorAll('#engMenu input[name=emS]')[1].click(); });
await shot('chooser');
const pick = await p.evaluate(() => { const t = document.querySelector('#engMenu input[name=emT]:checked'); return t.parentNode.textContent; });
await p.click('#engMenu [data-a=open]');
for (let k = 0; k < 600; k++) { const s = await p.evaluate(() => document.getElementById('status').textContent); if (/^Updated/.test(s)) break; await p.waitForTimeout(100); }
await p.waitForTimeout(300);
const S1 = await p.evaluate(() => { const T = window.__sonarTDA, st = T.state, i = T.engSec.info(); return { view: document.getElementById('engView').hidden, banner: (document.getElementById('engSecBanner') || {}).innerText, bannerHidden: document.getElementById('engSecBanner').hidden, secBannerHidden: document.getElementById('secBanner').hidden, depth: st.sonar.depth, f: st.sonar.f, brg: T.secBearing(), want: i.patch.secBearing, marker: st.target.marker, tDepth: st.target.depth, readout: document.getElementById('readout').innerText.slice(0, 2000), status: document.getElementById('status').textContent, wind: st.noise.wind, feats: st.area.features.length, sigma: st.det.sigma }; });
chk('Section view opens with the engagement banner (unit, sensor, time, target, Back)', (console.log(J([S1.view, S1.bannerHidden, S1.secBannerHidden])), S1.view) && !S1.bannerHidden && S1.secBannerHidden && /Escort 2's variable depth sonar \(100 m\) at T\+01:30/.test(S1.banner) && /Back to engagement/.test(S1.banner) && /temporary|Temporary/.test(S1.banner), S1.banner);
chk('Section sonar is the VDS at its engagement depth, along the chosen bearing', S1.depth === 100 && S1.f === 1000 && Math.abs(S1.brg - S1.want) < 1e-9, J([S1.depth, S1.f, S1.brg, S1.want, pick]));
chk('Section uses the engagement environment (front on the map, wind, detector sigma 3)', S1.feats === 1 && S1.wind === 6 && S1.sigma === 3, J([S1.feats, S1.wind, S1.sigma]));
chk('a contact target puts its estimated range marker on the PD/TL readout', /Own heading/.test(pick) ? !S1.marker : (S1.marker && S1.marker.r > 0 && /At marker/i.test(S1.readout)), J(S1.marker) + ' ' + S1.status + ' ' + S1.readout.slice(0, 300));
await shot('section_from_engagement');
{ const u = await p.evaluate(() => window.__sonarTDA.serialize()); chk('scenario saving inside the mode saves the user\'s scenario, not the snapshot', u === userS, dif(userS, u)); }
// a temporary edit, then Back
await p.evaluate(() => { window.__sonarTDA.state.target.depth = 42; window.__sonarTDA.state.sonar.depth = 77; });
await p.click('#engSecBack'); await p.waitForTimeout(400);
const B1 = await p.evaluate(() => ({ eng: !document.getElementById('engView').hidden, t: window.__sonarTDA.eng.info().t, playing: window.__sonarTDA.eng.info().playing, active: window.__sonarTDA.engSec.active(), bannerHidden: document.getElementById('engSecBanner').hidden }));
const user1 = await p.evaluate(() => window.__sonarTDA.serialize());
chk('Back returns to the Engagement at the same playback time, paused', B1.eng && Math.abs(B1.t - tPaused) < 1e-6 && !B1.playing && !B1.active && B1.bannerHidden, J([B1, tPaused]));
chk('Back restores the user\'s scenario byte for byte (temporary edits discarded)', user1 === userS, dif(userS, user1));
// leaving by another tab restores as well
await p.evaluate(() => window.__sonarTDA.eng.openSectionFor('esc1', 'towed', { kind: 'heading', id: 'heading', bearing: 45, rangeM: null }));
await p.waitForTimeout(300);
const inSecI = await p.evaluate(() => ({ a: window.__sonarTDA.engSec.active(), f: window.__sonarTDA.state.sonar.f, i: window.__sonarTDA.eng.info().playing })); const inSec = inSecI.a && inSecI.f === 200; 
await p.evaluate(() => window.__sonarTDA.setView('scenario')); await p.waitForTimeout(300);
chk('towed array section along a heading, then the Scenario tab restores the user\'s scenario', inSec && (await p.evaluate(() => window.__sonarTDA.serialize())) === userS && !(await p.evaluate(() => window.__sonarTDA.engSec.active())));
// while playing the section link refuses
await p.evaluate(() => { window.__sonarTDA.setView('engage'); window.__sonarTDA.eng.play(); });
chk('section link refused while playing', (await p.evaluate(() => window.__sonarTDA.eng.openSectionFor('esc1', 'towed', { kind: 'heading', id: 'heading', bearing: 0 }))) === false);
await p.evaluate(() => window.__sonarTDA.eng.pause());
// truth: red unit menu and card
await p.evaluate(() => { const x = document.querySelector('#engCard .ecX'); if (x) x.click(); document.getElementById('engTruth').click(); }); await p.waitForTimeout(2500);
const ps = await p.evaluate(() => window.__sonarTDA.eng.pxOf('sub1'));
if (ps) { await p.mouse.click(ps.x, ps.y, { button: 'right' }); await p.waitForTimeout(100); await p.click('#engMenu [data-a=props]', { timeout: 3000 }).catch(() => {}); await p.waitForTimeout(150); }
const rc = await p.evaluate(() => document.getElementById('engCard').innerText);
chk('with Show truth: the submarine can be inspected (depth, bow array)', !!ps && /Submarine/.test(rc) && /Depth/.test(rc) && /bow array/.test(rc), rc.slice(0, 200));
await shot('card_truth');
await p.evaluate(() => document.getElementById('engTruth').click());

// ---- paused interventions (v57): pause -> right-click -> order -> outcome line -> delete ----
await p.evaluate(() => { window.__sonarTDA.setView('engage'); window.__sonarTDA.eng.loadDemo('convoy'); });
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
await p.evaluate(() => { const e = window.__sonarTDA.eng; e.seek(3600); e.pause(); });
await p.waitForTimeout(300);
const base0 = await info(), fr1800 = await p.evaluate(() => JSON.stringify(window.__sonarTDA.eng.frame(1800)));
let pe = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc2'));
await p.mouse.click(pe.x, pe.y, { button: 'right' }); await p.waitForTimeout(120);
const om = await p.evaluate(() => { const b = document.querySelector('#engMenu [data-a=orders]'); return b ? b.getAttribute('aria-disabled') : null; });
chk('paused: a blue unit\'s menu offers "Give orders…" (enabled)', om === 'false', String(om));
await p.click('#engMenu [data-a=orders]'); await p.waitForTimeout(120);
const kinds = await p.evaluate(() => [...document.querySelectorAll('#emOK option')].map(o => o.value));
chk('order kinds for an escort: course, go to, station, sensor depth, sonar mode, prosecute', ['course', 'goto', 'station', 'depth', 'mode', 'prosecute'].every(k => kinds.includes(k)) && !kinds.includes('heloDip'), J(kinds));
await shot('orders_form');
await p.fill('#emOC', '270'); await p.fill('#emOS', '25'); await p.click('#engMenu [data-a=give]');
await p.waitForTimeout(200);
for (let k = 0; k < 1200; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
await p.waitForTimeout(300);
let O = await p.evaluate(() => { const e = window.__sonarTDA.eng; return { o: e.orders(), line: e.orderLine(), i: e.info(), list: document.querySelectorAll('#engOrdList li').length, shown: !document.getElementById('engOrd').hidden, log: e.orderLog(), saved: JSON.parse(window.__sonarTDA.serialize()).state.engageOrders }; });
chk('order recorded at the paused time {t, unitId, kind, ...}', O.o.length === 1 && O.o[0].t === 3600 && O.o[0].unitId === 'esc2' && O.o[0].kind === 'course' && O.o[0].course === 270 && O.o[0].speedKn === 25, J(O.o));
chk('run recomputed; playback paused at the same time on the new branch', O.i.simDone && !O.i.playing && Math.abs(O.i.t - 3600) < 1e-6, J({ t: O.i.t, pl: O.i.playing }));
chk('outcome line: "With your orders: ... (was ... / same as without orders)"', O.shown && /^With your orders: /.test(O.line) && /\((was |same as without orders)/.test(O.line), O.line);
chk('orders list shows the order with its status', O.list === 1 && O.log && O.log[0].status !== 'rejected', J(O.log));
chk('orders are saved with the scenario (state.engageOrders)', Array.isArray(O.saved) && O.saved.length === 1 && O.saved[0].unitId === 'esc2', J(O.saved));
chk('the branch equals the run without orders before the order time', (await p.evaluate(() => JSON.stringify(window.__sonarTDA.eng.frame(1800)))) === fr1800);
const fb = await p.evaluate(() => window.__sonarTDA.eng.frame(3900).platforms.find(q => q.id === 'esc2'));
chk('the ordered escort steers 270 after the order', Math.abs(((fb.course - 270 + 540) % 360) - 180) < 20, fb.course.toFixed(0));
await shot('orders_outcome');
// go to a point: pick on the map
pe = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc4'));
await p.mouse.click(pe.x, pe.y, { button: 'right' }); await p.waitForTimeout(120);
await p.click('#engMenu [data-a=orders]'); await p.waitForTimeout(80);
await p.selectOption('#emOK', 'goto'); await p.waitForTimeout(80);
await p.click('#engMenu [data-a=give]'); await p.waitForTimeout(80);
const picking = await p.evaluate(() => ({ p: window.__sonarTDA.eng.picking(), hint: document.getElementById('engOrdHint').textContent }));
chk('go to: "Pick point on map" waits for a map click, with a hint', picking.p && /Click the map/.test(picking.hint), J(picking));
await p.mouse.click(pe.x + 60, pe.y - 40); await p.waitForTimeout(200);
for (let k = 0; k < 1200; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
O = await p.evaluate(() => window.__sonarTDA.eng.orders());
chk('go to: point order added from the map click', O.length === 2 && O.some(o => o.kind === 'goto' && o.unitId === 'esc4' && Number.isFinite(o.x)), J(O));
// v58: orders drawn on the map from the order time, hover tip names the order, panel beside the map (not over it), collapsible
{
  const mk = await p.evaluate(() => ({ now: window.__sonarTDA.eng.orderMarks(), t: window.__sonarTDA.eng.info().t }));
  chk('map: orders in force are drawn (course tick for Escort 2, go-to point for Escort 4)', mk.now.some(m => m.unitId === 'esc2' && m.kind === 'course') && mk.now.some(m => m.unitId === 'esc4' && m.kind === 'goto'), J(mk));
  await p.evaluate(() => { window.__sonarTDA.eng.seek(3000); window.__sonarTDA.eng.pause(); }); await p.waitForTimeout(150);
  chk('map: nothing drawn before the order time', (await p.evaluate(() => window.__sonarTDA.eng.orderMarks().length)) === 0);
  await p.evaluate(() => { window.__sonarTDA.eng.seek(3600); window.__sonarTDA.eng.pause(); }); await p.waitForTimeout(250);
  const q = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc2')); await p.mouse.move(q.x, q.y); await p.waitForTimeout(150);
  const tip = await p.evaluate(() => document.getElementById('engTip').innerText);
  chk('hover tip shows the order', /your order: course 270/.test(tip), tip);
  await p.mouse.move(5, 5);
  const geo = await p.evaluate(() => { const a = document.getElementById('engOrd').getBoundingClientRect(), m = document.getElementById('engMap').getBoundingClientRect(); return { inSide: !!document.getElementById('engOrd').closest('#engSide'), overlap: !(a.right <= m.left || a.left >= m.right || a.bottom <= m.top || a.top >= m.bottom), a: [a.left, a.top, a.width, a.height].map(Math.round) }; });
  chk('orders panel sits in the side panel above the tabs, not over the map', geo.inSide && !geo.overlap, J(geo));
  await shot('orders_drawn');
  await p.evaluate(() => document.getElementById('engMilSym').click()); await p.waitForTimeout(300); await shot('orders_drawn_milsym');
  await p.evaluate(() => document.getElementById('engMilSym').click());
  await p.click('#engOrd .eoTg'); await p.waitForTimeout(100);
  const col = await p.evaluate(() => { const o = document.getElementById('engOrd'); return { c: window.__sonarTDA.eng.ordersCollapsed(), h: o.getBoundingClientRect().height, sum: document.getElementById('engOrdSum').textContent, body: getComputedStyle(document.getElementById('engOrdBody')).display, exp: o.querySelector('.eoTg').getAttribute('aria-expanded') }; });
  chk('collapse: header click folds the panel to one line showing the outcome line', col.c && col.body === 'none' && col.h < 40 && /^· \S/.test(col.sum) && !/With your orders/.test(col.sum) && col.exp === 'false', J(col));
  await shot('orders_collapsed');
  await p.click('#engOrd .eoTg'); await p.waitForTimeout(100);
  chk('expand again', !(await p.evaluate(() => window.__sonarTDA.eng.ordersCollapsed())));
}
// prosecute lists only contacts held in blue's picture: pause at a time when blue holds one
const tHeld = await p.evaluate(() => { const e = window.__sonarTDA.eng, T = e.info().endTime; for (let t = 600; t < T; t += 60) { const f = e.frame(t); if (f && f.blue.some(c => c.state === 'held')) return t; } return null; });
if (tHeld !== null) { await p.evaluate(t => { window.__sonarTDA.eng.seek(t); window.__sonarTDA.eng.pause(); }, tHeld); await p.waitForTimeout(300); }
pe = await p.evaluate(() => window.__sonarTDA.eng.pxOf('esc1'));
await p.mouse.click(pe.x, pe.y, { button: 'right' }); await p.waitForTimeout(120); await p.click('#engMenu [data-a=orders]'); await p.waitForTimeout(80);
await p.selectOption('#emOK', 'prosecute'); await p.waitForTimeout(80);
const pr = await p.evaluate(() => ({ opts: [...document.querySelectorAll('#emOT option')].map(o => o.value), held: window.__sonarTDA.eng.frame().blue.filter(c => c.state === 'held').map(c => c.id), txt: document.getElementById('engMenu').innerText }));
chk('prosecute offers exactly the contacts blue holds now (no truth)', tHeld !== null && pr.opts.length > 0 && J(pr.opts.slice().sort()) === J(pr.held.slice().sort()), J({ tHeld, ...pr }));
await shot('orders_prosecute');
await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
// a red unit cannot be ordered (truth on)
await p.evaluate(() => { window.__sonarTDA.eng.seek(5400); window.__sonarTDA.eng.pause(); document.getElementById('engTruth').click(); }); await p.waitForTimeout(2500);
const pr2 = await p.evaluate(() => window.__sonarTDA.eng.pxOf('sub1'));
if (pr2) { await p.mouse.click(pr2.x, pr2.y, { button: 'right' }); await p.waitForTimeout(120); }
chk('red units: no "Give orders" in their menu', !!pr2 && (await p.evaluate(() => !document.querySelector('#engMenu [data-a=orders]') && !document.getElementById('engMenu').hidden)));
await p.keyboard.press('Escape'); await p.evaluate(() => document.getElementById('engTruth').click());
// delete an order: list shrinks, run recomputed
await p.click('#engOrdList li button[data-i="0"]'); await p.waitForTimeout(200);
for (let k = 0; k < 1200; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
O = await p.evaluate(() => ({ o: window.__sonarTDA.eng.orders(), n: document.querySelectorAll('#engOrdList li').length, line: window.__sonarTDA.eng.orderLine() }));
chk('delete: order removed, list and outcome line updated', O.o.length === 1 && O.n === 1 && /^With your orders/.test(O.line), J(O));
await p.click('#engOrd [data-a=clear]'); await p.waitForTimeout(200);
for (let k = 0; k < 1200; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
const cl = await p.evaluate(() => ({ i: window.__sonarTDA.eng.info(), hidden: document.getElementById('engOrd').hidden, n: window.__sonarTDA.eng.orders().length }));
chk('clear all: no orders, panel hidden, the run is the one without orders again', cl.n === 0 && cl.hidden && J(cl.i.outcome) === J(base0.outcome) && cl.i.endTime === base0.endTime, J({ a: cl.i.outcome, b: base0.outcome }));

// ---- v58: patrol aircraft orders (barrier demo), options: play on after an order, any unit may also fire (saved) ----
await p.evaluate(() => { window.__sonarTDA.eng.loadDemo('barrier'); window.__sonarTDA.eng.show(); });
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
await p.evaluate(() => { window.__sonarTDA.eng.seek(600); window.__sonarTDA.eng.pause(); }); await p.waitForTimeout(400);
pe = await p.evaluate(() => window.__sonarTDA.eng.pxOf('mpa1'));
await p.mouse.click(pe.x, pe.y, { button: 'right' }); await p.waitForTimeout(120);
const mo = await p.evaluate(() => { const b = document.querySelector('#engMenu [data-a=orders]'); return b ? b.getAttribute('aria-disabled') : null; });
chk('MPA: the patrol aircraft\'s menu offers "Give orders…"', mo === 'false', String(mo));
await p.click('#engMenu [data-a=orders]'); await p.waitForTimeout(100);
const mk2 = await p.evaluate(() => [...document.querySelectorAll('#emOK option')].map(o => o.value));
chk('MPA order kinds: patrol, buoy pattern, return (no ship orders)', ['patrol', 'buoys', 'mpaReturn'].every(k => mk2.includes(k)) && !mk2.includes('course'), J(mk2));
await p.selectOption('#emOK', 'buoys'); await p.waitForTimeout(80);
const altLbl = await p.evaluate(() => document.getElementById('engMenu').innerText);
chk('MPA buoy form: buoy type with count left, pattern, number, spacing nm, altitude ft', /left\)/.test(altLbl) && /Spacing nm/.test(altLbl) && /Altitude ft/.test(altLbl), altLbl.slice(0, 300));
await p.selectOption('#emOP', 'circle'); await p.fill('#emON', '4');
await shot('orders_mpa_form');
await p.click('#engMenu [data-a=give]'); await p.waitForTimeout(80);
await p.mouse.click(pe.x + 50, pe.y + 30); await p.waitForTimeout(200);
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
await p.waitForTimeout(300);
O = await p.evaluate(() => ({ o: window.__sonarTDA.eng.orders(), log: window.__sonarTDA.eng.orderLog(), i: window.__sonarTDA.eng.info(), mk: window.__sonarTDA.eng.orderMarks() }));
chk('MPA buoy order given from a map click; recomputed; drawn; stays paused (default)', O.o.length === 1 && O.o[0].kind === 'buoys' && O.o[0].n === 4 && O.log && O.log[0].status !== 'rejected' && !O.i.playing && O.mk.some(m => m.unitId === 'mpa1'), J({ o: O.o, log: O.log, pl: O.i.playing, mk: O.mk }));
await shot('orders_mpa_buoys');
// play on after an order
await p.selectOption('#engOrdAfter', 'play'); await p.waitForTimeout(50);
await p.evaluate(() => { window.__sonarTDA.eng.seek(2400); window.__sonarTDA.eng.pause(); }); await p.waitForTimeout(300);
const r2 = await p.evaluate(() => window.__sonarTDA.eng.addOrder({ t: 2400, unitId: 'mpa1', kind: 'patrol', x: 20000, y: 10000, boxNm: 10, altFt: 3000 }));
await p.waitForTimeout(500);
O = await p.evaluate(() => ({ i: window.__sonarTDA.eng.info(), opts: window.__sonarTDA.eng.orderOpts(), saved: JSON.parse(window.__sonarTDA.serialize()).state.engageOrdersOpts }));
chk('option "After an order: play on": playback continues after the recompute; saved in state.engageOrdersOpts', r2 === '' && O.i.playing && O.opts.after === 'play' && O.saved && O.saved.after === 'play', J({ r2, pl: O.i.playing, opts: O.opts, saved: O.saved }));
await p.evaluate(() => window.__sonarTDA.eng.pause());
await p.selectOption('#engOrdAtk', 'any'); await p.waitForTimeout(200);
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }
O = await p.evaluate(() => ({ opts: window.__sonarTDA.eng.orderOpts(), saved: JSON.parse(window.__sonarTDA.serialize()).state.engageOrdersOpts, line: window.__sonarTDA.eng.orderLine() }));
chk('option "Attack order: any unit may also fire" recomputes and is saved', O.opts.attack === 'any' && O.saved.attack === 'any' && /With your orders/.test(O.line), J(O));
await p.evaluate(() => window.__sonarTDA.eng.setOrderOpts(null));
await p.click('#engOrd [data-a=clear]'); await p.waitForTimeout(200);
for (let k = 0; k < 2400; k++) { const i = await info(); if (i.simDone) break; await p.waitForTimeout(100); }

// ---- My scenario ----
await p.evaluate(() => document.dispatchEvent(new CustomEvent('sonar:playMine')));
for (let k = 0; k < 900; k++) { const i = await info(); if (i.frames > 30) break; await p.waitForTimeout(100); }
const my = await p.evaluate(() => ({ i: window.__sonarTDA.eng.info(), m: window.__sonarTDA.eng.mineInfo(), sel: document.getElementById('engScn').value, brief: document.getElementById('engBrief').innerText }));
chk('"My scenario" runs the user\'s convoy demonstration in the Engagement view', my.sel === 'mine' && my.m && my.m.errors.length === 0 && my.i.frames > 30 && my.i.playing && /my scenario|convoy/i.test(my.brief) && /Escort 1/.test(my.brief), J({ sel: my.sel, m: my.m, f: my.i.frames, pl: my.i.playing, b: my.brief.slice(0, 300) }));
await p.waitForTimeout(1500); await shot('my_scenario');
{ const noEng = t => { const o = JSON.parse(t); delete o.state.engagement; return JSON.stringify(o); }; const u = await p.evaluate(() => window.__sonarTDA.serialize()); chk('user scenario (apart from the engagement selection) untouched by My scenario', noEng(u) === noEng(userS), dif(noEng(userS), noEng(u))); }
chk('no page errors', errs.length === 0, J(errs));
await b.close();
console.log(bad ? `${bad} FAIL` : 'all PASS'); process.exit(bad ? 1 : 0);
