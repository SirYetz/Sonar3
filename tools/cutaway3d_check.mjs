// Browser check (v83): the cutaway block in the 3D view (Section-only page and full app), off Jervis Bay (real seabed and water): the 3D view from
// the Section toolbar, "Cutaway block" -> 8, 16, 32 bearings worked out several at a time; the block drawn ON SCREEN (lid, two cut faces on worked-out
// bearings, outer wall, ray paths on the faces), the camera framed on it, the wedge turning to face the viewer, the lid moving with its slider, Cut at / Wedge controls, the
// layer change re-colouring it, hide / show, the simple drawing (no WebGL) drawing it too, and the block dropped when the scenario changes.
// Usage: node tools/cutaway3d_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync, writeFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
const info = p => p.evaluate(() => window.__sonarTDA.view3d.info());
const waitFor = async (p, fn, ms) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(250); } };
// the picture the panel composes (WebGL + labels): headless screenshots do not capture the WebGL layer
const composed = p => p.evaluate(() => { const a = document.getElementById('v3Gl'), o = document.getElementById('v3Ov'), c = document.createElement('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.drawImage(a, 0, 0); g.drawImage(o, 0, 0); return c.toDataURL('image/png'); });
const save = async (p, name) => { if (!shots) return; const u = await composed(p); writeFileSync(`${shots}/${name}.png`, Buffer.from(u.split(',')[1], 'base64')); };
// colour on a coarse grid of the 3D picture (to compare pictures)
const grid = p => p.evaluate(() => { const a = document.getElementById('v3Gl'), c = document.createElement('canvas'); c.width = 200; c.height = 120; const g = c.getContext('2d'); g.drawImage(a, 0, 0, 200, 120); const d = g.getImageData(0, 0, 200, 120).data, out = []; for (let k = 0; k < d.length; k += 4) out.push(d[k], d[k + 1], d[k + 2]); return out; });
const diff = (A, B) => { let n = 0; for (let k = 0; k < A.length; k += 3) if (Math.abs(A[k] - B[k]) + Math.abs(A[k + 1] - B[k + 1]) + Math.abs(A[k + 2] - B[k + 2]) > 40) n++; return n / (A.length / 3); };
const tag3 = t => (t === 'full app' ? 'full' : 'sec');

for (const build of ['sonar-tda-section.html', 'sonar-tda-offline.html']) {
  const tag = build.includes('section') ? 'Section-only' : 'full app', p = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url(build)); await p.waitForTimeout(3000);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
  if (tag === 'Section-only') { await p.selectOption('#sstQuick', { label: 'East Australian exercise area (off Jervis Bay)' }); await p.click('#sstGo'); }
  await waitFor(p, () => /Updated/.test(document.getElementById('status').textContent), 60000);
  await p.click('#sec3d'); await p.waitForTimeout(1500);
  let I = await info(p);
  chk(`${tag}: 3D opens with the Cutaway block button, no block yet`, I.open && I.mode === 'webgl' && I.volBtn && I.volBtnText === 'Cutaway block' && !I.volume && !I.cut.drawn, J({ btn: I.volBtnText, v: I.volume }));
  const before = await grid(p), camBefore = await p.evaluate(() => window.__sonarTDA.view3d.camera());
  const sensorW = await p.evaluate(() => { const st = window.__sonarTDA.state, o = st.platforms.find(q => q.id === st.sensorId) || st.platforms[0]; return [o.x / 1000, 0, -o.y / 1000]; });
  const t0 = Date.now(); await p.click('#v3Vol');
  const first = await waitFor(p, () => { const i = window.__sonarTDA.view3d.info(); return i.volume && i.volume.bearings >= 8 && i.cut.drawn ? i : null; }, 120000);
  chk(`${tag}: first pass (8 bearings) drawn as a block in ${((Date.now() - t0) / 1000).toFixed(1)} s: lid, two faces, outer wall`, first && first.cut.drawn.lid && first.cut.drawn.faces === 2 && first.cut.drawn.wall, J(first && first.cut));
  await save(p, `cut_${tag3(tag)}_8`);
  const done = await waitFor(p, () => { const v = window.__sonarTDA.view3d.info().volume; return v && v.refined && !v.busy ? v : null; }, 400000);
  chk(`${tag}: refined to 32 bearings in ${((Date.now() - t0) / 1000).toFixed(0)} s (several bearings at a time); button now hides / shows it`, done && done.bearings === 32 && /Hide cutaway/.test((await info(p)).volBtnText), J(done));
  await p.waitForTimeout(600); I = await info(p);
  const D = I.cut.drawn, wedge = ((D.b1 - D.b0) % 360 + 360) % 360;
  chk(`${tag}: the cut faces are on worked-out bearings ${D.b0.toFixed(1)}° and ${D.b1.toFixed(1)}° (a 90° wedge); lid at the target depth`, wedge === 90 && D.d === (await p.evaluate(() => Math.round(window.__sonarTDA.state.target.depth))), J(D));
  const cam = await p.evaluate(() => window.__sonarTDA.view3d.camera());
  chk(`${tag}: the camera framed the block (centred on the sensor, closer than the whole area)`, cam.dist < camBefore.dist && Math.hypot(cam.at[0] - sensorW[0], cam.at[2] - sensorW[2]) < 1, J({ cam, camBefore }));
  /* the wedge faces the viewer: its middle bearing within half a step of the bearing from the sensor to the eye */
  const eyeBrg = await p.evaluate(() => { const c = window.__sonarTDA.view3d.camera(), st = window.__sonarTDA.state, o = st.platforms.find(q => q.id === st.sensorId) || st.platforms[0], y = c.yaw * Math.PI / 180, pt = c.pitch * Math.PI / 180, e = [c.at[0] - Math.sin(y) * Math.cos(pt) * c.dist, 0, c.at[2] + Math.cos(y) * Math.cos(pt) * c.dist]; return (Math.atan2(e[0] * 1000 - o.x, -e[2] * 1000 - o.y) / Math.PI * 180 + 360) % 360; });
  const mid = (D.b0 + 45) % 360, off = Math.abs(((mid - eyeBrg) % 360 + 540) % 360 - 180);
  chk(`${tag}: the wedge is turned towards the viewer (middle ${mid.toFixed(0)}°, viewer on ${eyeBrg.toFixed(0)}°)`, off <= 360 / 32 / 2 + 0.5, J({ mid, eyeBrg, off }));
  const on = await grid(p); await save(p, `cut_${tag3(tag)}_32`);
  chk(`${tag}: the block is ON SCREEN (${(diff(before, on) * 100).toFixed(0)} % of the picture changed)`, diff(before, on) > 0.08, '');
  // v83: ray paths on the two cut faces (as many as the Section draws), and the Rays tick box
  const nRays = await p.evaluate(() => window.__sonarTDA.state.view.nRays), full = () => p.evaluate(() => { const a = document.getElementById('v3Gl'), c = document.createElement('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.drawImage(a, 0, 0); return Array.from(g.getImageData(0, 0, c.width, c.height).data); });
  const fd = (A, B) => { let n = 0; for (let k = 0; k < A.length; k += 4) if (Math.abs(A[k] - B[k]) + Math.abs(A[k + 1] - B[k + 1]) + Math.abs(A[k + 2] - B[k + 2]) > 30) n++; return n / (A.length / 4); };
  I = await info(p); const fr = I.cut.drawn.rays;
  chk(`${tag}: rays drawn on both cut faces (${fr}: every other one of the Section's ${nRays}), with the ray key`, fr && fr[0] >= Math.floor(nRays / 2) && fr[1] >= Math.floor(nRays / 2), J(I.cut.drawn));
  const r1 = await full(p); await p.uncheck('#v3CutR'); await p.waitForTimeout(600); const r0 = await full(p); I = await info(p);
  chk(`${tag}: untick Rays: they go (${(fd(r1, r0) * 100).toFixed(1)} % of pixels changed)`, !I.cut.rays && !I.cut.drawn.rays && fd(r1, r0) > 0.004, J(I.cut));
  await save(p, `cut_${tag3(tag)}_norays`); await p.check('#v3CutR'); await p.waitForTimeout(600);
  // v86: the cut faces are recomputed at the Section's quality once the wedge settles
  const ff = await waitFor(p, () => { const c = window.__sonarTDA.view3d.info().cut.drawn; return c && c.full && c.full.every(Boolean) ? c : null; }, 120000);
  chk(`${tag}: the cut faces are worked out at the Section's own quality (${await p.evaluate(() => window.__sonarTDA.state.view.quality)}), the lid and wall stay draft`, ff && ff.faceRows.every(n => n > 150) && /faces at (standard|fine) quality/.test((await info(p)).note), J(ff));
  // turn the camera: the wedge follows
  await p.evaluate(() => { const c = window.__sonarTDA.view3d.camera(); window.__sonarTDA.view3d.setCamera({ ...c, yaw: c.yaw + 120 }); }); await p.waitForTimeout(600);
  const D2 = (await info(p)).cut.drawn, turned = Math.abs((((D2.b0 - D.b0) % 360) + 540) % 360 - 180);
  chk(`${tag}: turning the view by 120° turns the wedge with it (${D.b0.toFixed(0)}° -> ${D2.b0.toFixed(0)}°)`, Math.abs(turned - 120) <= 12, J({ D2, turned }));
  await save(p, `cut_${tag3(tag)}_turned`);
  // lid deeper
  const g1 = await grid(p); await p.evaluate(() => { const el = document.getElementById('v3SliceZ'), zm = window.__sonarTDA.view3d.info().volume ? (window.__sonarTDA.view3d.info().cut.zmax || 0) : 0; return zm; }); await p.evaluate(() => { const el = document.getElementById('v3SliceZ'), V = window.__sonarTDA.view3d.info(); el.value = String(Math.round(1000 * Math.sqrt(800 / V.cut.zmax))); el.dispatchEvent(new Event('input')); }); await p.waitForTimeout(800); I = await info(p); const g2 = await grid(p);
  chk(`${tag}: lid moved to 800 m (picture changes, words say so)`, Math.abs(I.cut.drawn.d - 800) <= 25 && /^(7[89]\d|8[0-2]\d) m$/.test(await p.textContent('#v3SliceT')) && diff(g1, g2) > 0.02 && /lid (7[89]\d|8[0-2]\d) m/.test(I.note), J({ d: I.cut.drawn.d, ch: diff(g1, g2), note: I.note.slice(0, 160) }));
  await save(p, `cut_${tag3(tag)}_lid800`);
  // Cut at: stops following, snaps to a worked-out bearing; wedge width
  await p.fill('#v3CutB', '30'); await p.dispatchEvent('#v3CutB', 'input'); await p.selectOption('#v3CutW', '180'); await p.waitForTimeout(800); I = await info(p);
  chk(`${tag}: Cut at 030 with a 180° wedge: Face me unticked, faces on worked-out bearings 180° apart near 030°`, !I.cut.follow && !(await p.isChecked('#v3CutF')) && Math.abs((((I.cut.drawn.b1 - I.cut.drawn.b0) % 360) + 360) % 360 - 180) < 0.01 && Math.abs((((I.cut.drawn.b0 - 30) % 360) + 540) % 360 - 180) <= 6, J(I.cut));
  await save(p, `cut_${tag3(tag)}_180`);
  // layer change re-colours it
  const g3 = await grid(p); await p.evaluate(() => { document.querySelector('#tabs button[data-k="se1"]').click(); window.__sonarTDA.view3d.refresh(); }); await p.waitForTimeout(1500); const g4 = await grid(p);
  chk(`${tag}: changing the Section layer re-colours the block (${(diff(g3, g4) * 100).toFixed(0)} % changed)`, diff(g3, g4) > 0.02, '');
  await save(p, `cut_${tag3(tag)}_se1`);
  // hide / show
  await p.click('#v3Vol'); await p.waitForTimeout(600); I = await info(p);
  chk(`${tag}: Hide cutaway hides it (controls go, Section curtain back)`, !I.cut.drawn && (await p.isHidden('#v3VolC')) && /Show cutaway/.test(I.volBtnText), J(I.cut));
  await p.click('#v3Vol'); await p.waitForTimeout(600); I = await info(p);
  chk(`${tag}: Show cutaway brings it back`, !!I.cut.drawn, '');
  // the simple drawing (no WebGL)
  await p.keyboard.press('Escape'); await p.waitForTimeout(300); await p.close();
  const q = await b.newPage({ viewport: { width: 1400, height: 900 } }); const errs2 = []; q.on('pageerror', e => errs2.push(String(e).slice(0, 300)));
  await q.addInitScript(() => { const f = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return /webgl/.test(t) ? null : f.call(this, t, o); }; });
  await q.goto(url(build)); await q.waitForTimeout(3000); await q.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
  if (tag === 'Section-only') { await q.selectOption('#sstQuick', { label: 'East Australian exercise area (off Jervis Bay)' }); await q.click('#sstGo'); }
  await waitFor(q, () => /Updated/.test(document.getElementById('status').textContent), 60000);
  await q.click('#sec3d'); await q.waitForTimeout(1000); await q.click('#v3Vol');
  const s8 = await waitFor(q, () => { const i = window.__sonarTDA.view3d.info(); return i.cut.drawn && i.cut.drawn.quads ? i : null; }, 120000);
  chk(`${tag}: simple drawing (WebGL off): the block is drawn as ${s8 ? s8.cut.drawn.quads : 0} coloured cells`, s8 && s8.mode === '2d' && s8.cut.drawn.quads > 1000, J(s8 && s8.cut));
  chk(`${tag}: simple drawing: rays on the faces too`, s8 && s8.cut.drawn.rays && s8.cut.drawn.rays[0] > 10, J(s8 && s8.cut.drawn));
  await waitFor(q, () => { const v = window.__sonarTDA.view3d.info().volume; return v && v.refined && !v.busy; }, 400000); await q.waitForTimeout(800);
  if (shots) { const u = await q.evaluate(() => { const a = document.getElementById('v3Gl'), o = document.getElementById('v3Ov'), c = document.createElement('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.drawImage(a, 0, 0); g.drawImage(o, 0, 0); return c.toDataURL('image/png'); }); writeFileSync(`${shots}/cut_${tag3(tag)}_simple.png`, Buffer.from(u.split(',')[1], 'base64')); }
  // scenario change drops the block
  await q.keyboard.press('Escape'); await q.waitForTimeout(300);
  await q.evaluate(() => { const st = window.__sonarTDA.state; st.target.depth = st.target.depth + 37; window.__sonarTDA.recompute && window.__sonarTDA.recompute(); });
  await waitFor(q, () => /Updated/.test(document.getElementById('status').textContent), 60000);
  await q.click('#sec3d'); await q.waitForTimeout(1200); I = await q.evaluate(() => window.__sonarTDA.view3d.info());
  chk(`${tag}: after a scenario change the old block is not shown`, !I.volume && !I.cut.drawn, J(I.volume));
  chk(`${tag}: no page errors`, errs.length === 0 && errs2.length === 0, J([errs, errs2])); await q.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
