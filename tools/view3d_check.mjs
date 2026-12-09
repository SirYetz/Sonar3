// Browser check (v77): the 3D view. Scenario 3D (button, WebGL, seabed, units, Section curtain, coverage sheet, presets, depth stretch, orbit,
// zoom, Esc, picture), Engagement 3D (live at the clock, torpedoes and buoys, truth hides the submarine), the 2D fallback when WebGL is off,
// and the Section-only build (no 3D). Usage: node tools/view3d_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { writeFileSync, statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o);
const url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
// how varied the 3D picture is: distinct colour buckets in the WebGL/2D canvas
const variety = p => p.evaluate(() => { const a = document.getElementById('v3Gl'), c = document.createElement('canvas'); c.width = 200; c.height = 120; const g = c.getContext('2d'); g.drawImage(a, 0, 0, 200, 120); const d = g.getImageData(0, 0, 200, 120).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)); return s.size; });
const info = p => p.evaluate(() => window.__sonarTDA.view3d.info());
// v78 fix: what is really ON SCREEN (a screenshot of the panel), not the WebGL buffer: an opaque overlay once hid the whole scene on screen while
// the buffer was fine. Colour buckets of the middle of the 3D area as composited by the browser.
const screenVariety = async p => { const buf = await p.locator('#v3Wrap').screenshot(); const b64 = buf.toString('base64');
  return p.evaluate(async src => { const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode(); const c = document.createElement('canvas'); c.width = 200; c.height = 120; const g = c.getContext('2d'); g.drawImage(im, im.width * 0.2, im.height * 0.25, im.width * 0.6, im.height * 0.5, 0, 0, 200, 120); const d = g.getImageData(0, 0, 200, 120).data, s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)); return s.size; }, b64); };
// headless screenshots do not capture the WebGL layer: save the picture the panel itself composes (WebGL + labels) instead
const shot3d = async (p, name) => { if (!shots) return; const u = await p.evaluate(() => { const a = document.getElementById('v3Gl'), o = document.getElementById('v3Ov'), c = document.createElement('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.drawImage(a, 0, 0); g.drawImage(o, 0, 0); return c.toDataURL('image/png'); }); writeFileSync(`${shots}/${name}.png`, Buffer.from(u.split(',')[1], 'base64')); };

{ // ---------------- Scenario ----------------
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
  await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(2500);
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(2500);
  chk('Scenario: 3D button on the map toolbar', await p.locator('#pv3d').isVisible());
  await p.click('#pv3d'); await p.waitForTimeout(1500);
  let I = await info(p);
  chk('Scenario: the panel opens with WebGL', I.open && I.mode === 'webgl' && !I.err, J({ mode: I.mode, err: I.err }));
  chk('Scenario: every unit is marked with its name', ['Blue frigate', 'Red submarine'].every(n => I.markers.some(m => m.text.startsWith(n))), J(I.markers.map(m => m.text)));
  chk('Scenario: the submarine reads its depth', I.markers.some(m => /Red submarine · \d+ m deep/.test(m.text)));
  chk('Scenario: the Section curtain is there, labelled', I.curtain && /Section: .* along \d+°/.test(I.note), I.note);
  const v0 = await variety(p); chk('Scenario: the picture has seabed, sea and curtain (many colours)', v0 > 25, 'colours ' + v0);
  const sv0 = await screenVariety(p); chk('Scenario: the 3D scene is visible ON SCREEN (not hidden by the label layer)', sv0 > 25, 'on-screen colours ' + sv0);
  await shot3d(p, 'v3_scenario');
  // camera
  const c0 = await p.evaluate(() => window.__sonarTDA.view3d.camera());
  const box = await p.locator('#v3Wrap').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await p.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
  const c1 = await p.evaluate(() => window.__sonarTDA.view3d.camera());
  chk('drag turns the view (bearing and tilt change)', Math.abs(c1.yaw - c0.yaw) > 10 && c1.pitch > c0.pitch, J([c0.yaw, c1.yaw, c0.pitch, c1.pitch]));
  await p.mouse.wheel(0, -400); await p.waitForTimeout(200);
  const c2 = await p.evaluate(() => window.__sonarTDA.view3d.camera()); chk('wheel zooms in', c2.dist < c1.dist * 0.8, J([c1.dist, c2.dist]));
  await p.mouse.move(box.x + 200, box.y + 200); await p.keyboard.down('Shift'); await p.mouse.down(); await p.mouse.move(box.x + 300, box.y + 260, { steps: 5 }); await p.mouse.up(); await p.keyboard.up('Shift'); await p.waitForTimeout(200);
  const c3 = await p.evaluate(() => window.__sonarTDA.view3d.camera()); chk('Shift-drag moves the view without turning it', (c3.at[0] !== c2.at[0] || c3.at[2] !== c2.at[2]) && c3.yaw === c2.yaw);
  await p.click('#v3Panel [data-v="overhead"]'); await p.waitForTimeout(300);
  const ov = await p.evaluate(() => window.__sonarTDA.view3d.camera()); chk('Overhead: straight down, north up', ov.pitch > 85 && ov.yaw === 0);
  I = await info(p); const fr = I.markers.find(m => m.text.startsWith('Blue frigate')), sub = I.markers.find(m => m.text.startsWith('Red submarine'));
  chk('Overhead: the submarine (15 nm east, 10 nm north of the frigate) is right of and above it', sub && fr && sub.x > fr.x && sub.y < fr.y, J([fr, sub]));
  await p.click('#v3Panel [data-v="sensor"]'); await p.waitForTimeout(300);
  const sv = await p.evaluate(() => window.__sonarTDA.view3d.camera()); chk('From the sensor: looking along the Section bearing (about 056°)', Math.abs(sv.yaw - 56.3) < 3, String(sv.yaw));
  await p.click('#v3Panel [data-v="oblique"]'); await p.waitForTimeout(200);
  const gap = I => I.markers.find(m => m.text.startsWith('Red submarine')).y - I.markers.find(m => m.text.startsWith('Blue frigate')).y, yb = gap(await info(p));
  await p.fill('#v3Ex', '40'); await p.dispatchEvent('#v3Ex', 'input'); await p.waitForTimeout(300);
  I = await info(p); chk('depth stretch ×40: the note says so and the submarine sits further below the frigate on the screen', I.ex === 40 && /×40/.test(I.note) && gap(I) > yb + 3, J([yb, gap(I)]));
  await p.uncheck('#v3Cur'); await p.waitForTimeout(200); I = await info(p); chk('Section box off: the label goes', !/Section:/.test(I.note));
  await p.check('#v3Cur');
  // hover tip
  const m = I.markers.find(q => q.text.startsWith('Red submarine')); await p.mouse.move(box.x + m.x, box.y + m.y); await p.waitForTimeout(150);
  chk('hovering a unit names it', await p.locator('#v3Tip').isVisible() && /Red submarine/.test(await p.locator('#v3Tip').innerText()));
  // picture
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }).catch(() => null), p.click('#v3Png')]);
  chk('Save picture downloads a PNG', dl && /\.png$/.test(dl.suggestedFilename()), dl ? dl.suggestedFilename() : 'no download');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  chk('Esc closes the panel', !(await info(p)).open && await p.locator('#v3Panel').isHidden());
  // coverage sheet
  await p.selectOption('#planLayer', 'cover'); for (let k = 0; k < 600 && !(await p.evaluate(() => window.__sonarTDA.plan.cover3d && window.__sonarTDA.plan.cover3d())); k++) await p.waitForTimeout(100);
  await p.waitForTimeout(500); await p.click('#pv3d'); await p.waitForTimeout(800); I = await info(p);
  chk('coverage computed: shown as a sheet at the target depth', I.sheet && /Coverage at \d+ m/.test(I.note), I.note);
  await shot3d(p, 'v3_cover');
  await p.click('#v3Close');
  chk('Scenario: no page errors', errs.length === 0, J(errs));
  await p.close();
}
{ // ---------------- Engagement ----------------
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(1500);
  await p.click('#demoBtn'); await p.click('#demoMenu [data-eng="convoy"]');
  for (let k = 0; k < 3000 && !(await p.evaluate(() => window.__sonarTDA.eng.info().simDone)); k++) await p.waitForTimeout(100);
  const end = await p.evaluate(() => window.__sonarTDA.eng.info().endTime);
  // find a time with a torpedo in the water
  const tT = await p.evaluate(e => { for (let t = 0; t < e; t += 10) { const f = window.__sonarTDA.eng.frame(t); if (f && f.torps.some(q => q.status !== 'hit' && q.status !== 'expired')) return t; } return null; }, end);
  await p.evaluate(t => window.__sonarTDA.eng.seek(t), tT == null ? end / 2 : tT + 20); await p.waitForTimeout(300);
  chk('Engagement: 3D button in the bar', await p.locator('#eng3d').isVisible());
  await p.click('#eng3d'); await p.waitForTimeout(1200);
  let I = await info(p);
  chk('Engagement: opens at the clock time', I.open && I.title === '3D · Engagement' && /T\+\d\d:\d\d/.test(I.note), I.note);
  chk('Engagement: blue units shown, submarine hidden without truth', I.markers.length > 2 && !I.markers.some(m => /submarine/i.test(m.text) && !/^Contact/.test(m.text)) && /submarine hidden/.test(I.note), J(I.markers.map(m => m.text).slice(0, 12)));
  if (tT != null) chk('Engagement: a torpedo in the water is marked', I.markers.some(m => /^Torpedo/.test(m.text)), String(tT));
  const f0 = I.frames; await p.waitForTimeout(600); chk('Engagement: the view keeps drawing (follows the clock)', (await info(p)).frames > f0 + 5);
  await p.click('#v3Close'); await p.check('#engTruth'); await p.waitForTimeout(200); await p.click('#eng3d'); await p.waitForTimeout(600);
  I = await info(p); chk('Engagement: with Show truth the submarine appears at its depth', I.markers.some(m => /· \d+ m deep/.test(m.text) && !/^Contact/.test(m.text)), J(I.markers.map(m => m.text).slice(0, 14)));
  await shot3d(p, 'v3_engage');
  await p.click('#v3Close');
  chk('Engagement: no page errors', errs.length === 0, J(errs));
  await p.close();
}
{ // ---------------- 2D fallback ----------------
  const p = await b.newPage({ viewport: { width: 1200, height: 800 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.addInitScript(() => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, a) { return /webgl/.test(k) ? null : o.call(this, k, a); }; });
  await p.goto(url('sonar-tda-offline.html')); await p.waitForTimeout(2000);
  await p.evaluate(() => window.__sonarTDA.open3d('scenario')); await p.waitForTimeout(800);
  const I = await info(p); const v = await variety(p);
  chk('WebGL off: the simple drawing is used and says so', I.mode === '2d' && /WebGL is off/.test(I.note), I.note);
  chk('WebGL off: seabed lines and units still drawn', v > 6 && I.markers.length >= 2, 'colours ' + v);
  const sv2 = await screenVariety(p); chk('WebGL off: the drawing is visible on screen', sv2 > 6, 'on-screen colours ' + sv2);
  await shot3d(p, 'v3_2d');
  chk('WebGL off: no page errors', errs.length === 0, J(errs));
  await p.close();
}
{ // ---------------- Section-only build ----------------
  const p = await b.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto(url('sonar-tda-section.html')); await p.waitForTimeout(1500);
  // v80: the 3D view is in the Section-only page too, opened from the Section toolbar
  chk('Section-only build: a 3D button on the Section toolbar', await p.isVisible('#sec3d') && !!(await p.evaluate(() => !!window.__sonarTDA.view3d)));
  await p.waitForTimeout(2500); await p.click('#sec3d'); await p.waitForTimeout(2500);
  const I = await info(p);
  chk('Section-only build: 3D opens with WebGL', I.open && I.mode === 'webgl' && !I.err, J({ mode: I.mode, err: I.err }));
  chk('Section-only build: units marked and the Section curtain labelled', ['Blue frigate', 'Red submarine'].every(n => I.markers.some(m => m.text.startsWith(n))) && I.curtain && /Section: .* along \d+°/.test(I.note), J({ m: I.markers.map(m => m.text), note: I.note }));
  const sv = await screenVariety(p); chk('Section-only build: the 3D scene is visible ON SCREEN', sv > 25, 'on-screen colours ' + sv);
  if (shots) await p.screenshot({ path: shots + '/v3_section_only.png' });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  chk('Section-only build: no page errors', errs.length === 0, J(errs));
  await p.close();
}
await b.close();
console.log(bad ? `\n${bad} FAILED` : '\nall passed');
process.exit(bad ? 1 : 0);
