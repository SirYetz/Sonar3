// Browser check of the Engagement view (ui/engageui.js): demo menu path, every built-in plays to its outcome at high speed, events and key
// events in the log, time-bar and log-timestamp jumps equal a fresh re-simulation, keyboard, batch in the worker and in the forced page fallback
// (seed list opens a replay with the batch's outcome), scenario file round trip, phone width, frame gaps, no page errors (dev-only).
// Screenshots at key moments go to SHOTDIR (default: the session scratchpad) at deviceScaleFactor 2.
import { createRequire } from 'node:module';
import { euSimulateTo, euRunSeed } from '../src/ui/engageui.js';
import { ENGAGE_DEMOS } from '../src/ui/demos.js';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const url = 'file://' + (process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname);
const shots = process.env.SHOTDIR || '/tmp/claude-0/-home-claude/4a82efdb-d37e-533c-9ef9-79dfaa35480c/scratchpad';
const b = await pw.chromium.launch(); let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); if (!c) bad++; };
const J = o => JSON.stringify(o);
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
const info = () => p.evaluate(() => window.__sonarTDA.eng.info());
// full-physics playback computes its transmission-loss radials first (tens of seconds for a 5 h convoy run): wait up to 6 min
const waitSim = async () => { for (let k = 0; k < 3600; k++) { const i = await info(); if (i.simDone) return i; await p.waitForTimeout(100); } return info(); };
const shot = async name => { try { await p.screenshot({ path: `${shots}/engage_${name}.png` }); } catch (e) { console.log('screenshot failed', name, e.message); } };
await p.goto(url); await p.waitForTimeout(1500);

// ---- demo menu ----
await p.click('#demoBtn');
const menu = await p.evaluate(() => ({ eng: [...document.querySelectorAll('#demoMenu [data-eng]')].map(b => b.dataset.eng), pln: [...document.querySelectorAll('#demoMenu [data-pln]')].length, first: document.querySelector('#demoMenu button').dataset.eng }));
chk('Demonstrations menu lists the four living engagements first, then the four planner set-ups (v61: convoy, gap, area box, datum)', J(menu.eng) === J(['convoy', 'barrier', 'datum', 'twoSubs']) && menu.pln === 4 && menu.first === 'convoy', J(menu));
await p.click('#demoMenu [data-eng="convoy"]');
let I = await waitSim();
chk('demo opens the Engagement view ready to play (convoy, demo seed, paused at T+0)', await p.evaluate(() => !document.getElementById('engView').hidden && document.body.classList.contains('engMode')) && I.sec.id === 'convoy' && I.sec.seed === ENGAGE_DEMOS[0].seed && !I.playing && I.t === 0 && I.frames > 100, J({ seed: I.sec.seed, t: I.t, frames: I.frames }));
chk('the run is simulated in the background worker', I.path === 'worker' && I.outcome && I.outcome.winner === 'blue', I.path);
// v69: this Chromium's Math.sin/cos/exp/pow differ from Node's in the last bit for some inputs (tools: compare 200k samples), and a full-physics
// engagement amplifies that, so the browser's own worker run (not Node's) is the reference for the page fallback below.
const wDemo = { endTime: I.endTime, winner: I.outcome && I.outcome.winner };
const ev = await p.evaluate(() => window.__sonarTDA.eng.events());
const DSEED = ENGAGE_DEMOS[0].seed, nodeDemo = euRunSeed('convoy', DSEED);
// no spoiler before Play: the status line never shows the end time, and the log hides the umpire (truth) events while Show truth is off
const st0 = await p.evaluate(() => ({ sim: document.getElementById('engSim').textContent, banner: !document.getElementById('engBanner').hidden, ump: document.getElementById('engFUmp').checked, truth: document.getElementById('engTruth').checked }));
chk('status before Play says "Simulation ready" and reveals no time; no outcome banner', /^Simulation ready/.test(st0.sim) && !/T\+\d/.test(st0.sim) && !st0.banner, J(st0));
await p.evaluate(() => document.getElementById('engTruth').click());
const st1 = await p.evaluate(() => document.getElementById('engFUmp').checked);
await p.evaluate(() => document.getElementById('engTruth').click());
const st2 = await p.evaluate(() => document.getElementById('engFUmp').checked);
chk('umpire log filter is off by default and follows Show truth', st0.ump === false && st0.truth === false && st1 === true && st2 === false, J([st0.ump, st1, st2]));

// ---- play the convoy to its outcome at 600x and measure frame gaps ----
await p.evaluate(() => { const e = window.__sonarTDA.eng; e.setSpeed(600); e.tab('log'); e.resetGaps(); e.play(); });
for (let k = 0; k < 400; k++) { await p.waitForTimeout(100); const i = await info(); if (!i.playing) break; }
I = await info();
const gaps = (await p.evaluate(() => window.__sonarTDA.eng.gaps())).slice(2), maxGap = await p.evaluate(() => window.__sonarTDA.eng.maxGap()), mean = gaps.reduce((a, x) => a + x, 0) / gaps.length;
chk('convoy plays to its outcome at 600x', !I.playing && Math.abs(I.t - I.endTime) < 1e-6 && I.summaryShown, J({ t: I.t, end: I.endTime }));
chk('playback at 600x is smooth: no frame gap over 100 ms', gaps.length > 200 && maxGap < 100, `max ${maxGap.toFixed(0)} ms over the whole run, mean ${mean.toFixed(1)} ms over the last ${gaps.length} frames`);
const logOf = () => p.evaluate(() => ({ n: document.querySelectorAll('#engLog li').length, key: document.querySelectorAll('#engLog li.key').length, kill: document.querySelectorAll('#engLog li.k-kill').length, ump: document.querySelectorAll('#engLog li.s-umpire').length, sum: document.getElementById('engSum').textContent, banner: !document.getElementById('engBanner').hidden }));
await p.evaluate(() => window.__sonarTDA.eng.tab('log')); await p.waitForTimeout(300);
const log0 = await logOf();
const pubU = e => e.side === 'umpire' && ['start', 'hit', 'kill', 'outcome'].includes(e.kind);
chk('event log (umpire off): every blue and red event plus start/hit/kill/outcome, no truth line', log0.n === ev.filter(e => e.side !== 'umpire' || pubU(e)).length && log0.ump === ev.filter(pubU).length && log0.kill >= 1 && log0.key > 10, J({ n: log0.n, key: log0.key, ump: log0.ump, kill: log0.kill }));
await p.evaluate(() => { window.__sonarTDA.eng.tab('log'); document.getElementById('engFUmp').click(); }); await p.waitForTimeout(300);
const log = await logOf();
chk('event log (umpire on): filled, key events highlighted, kill marked', log.n === ev.length && log.key > 20 && log.kill === log0.kill && log.kill >= 1, J({ n: log.n, events: ev.length, key: log.key, kill: log.kill }));   /* v69: the convoy demo now also loses two escorts (each a kill line) */
chk('summary card: outcome, statistics and What decided it', /BLUE WINS/.test(log.sum) && /First true detection/.test(log.sum) && /What decided it/.test(log.sum) && /was killed at T\+0\d:\d\d/.test(log.sum) && log.banner);
await shot('outcome');
// key moments
const tOf = re => { const e = ev.find(x => re.test(x.text)); return e ? e.t : null; };
for (const [name, t] of [['sau', tOf(/detach as a search and attack unit/)], ['buoys', (tOf(/lays a sonobuoy pattern/) || 0) + 300], ['torpedo', tOf(/TORPEDOES IN THE WATER/) + 240]]) {
  if (t === null) { chk(`key moment ${name} found`, false); continue; }
  await p.evaluate(t => { const e = window.__sonarTDA.eng; e.seek(t); e.tab('log'); }, t); await p.waitForTimeout(900); await shot(name);
}
await p.evaluate(() => document.getElementById('engTruth').click()); await p.evaluate(t => window.__sonarTDA.eng.seek(t), tOf(/drops lightweight torpedo t5/) + 30); await p.waitForTimeout(800); await shot('truth');
await p.evaluate(() => document.getElementById('engTruth').click());

// ---- jumps: time bar and log timestamps equal a fresh re-simulation ----
const box = await p.locator('#engTime').boundingBox();
await p.mouse.click(box.x + 8 + (box.width - 16) * 0.3, box.y + box.height - 10);
I = await info();
// same engine: bit-identical; Node's V8 may differ in the last bit of Math functions, so against Node positions agree to a metre
const near = (a, b) => a.platforms.length === b.platforms.length && a.platforms.every((q, k) => Math.hypot(q.x - b.platforms[k].x, q.y - b.platforms[k].y) < 1 && q.alive === b.platforms[k].alive) && a.blue.length === b.blue.length && a.ev === b.ev;
const same = t => p.evaluate(t => { const e = window.__sonarTDA.eng; return JSON.stringify(e.frame(t)) === JSON.stringify(e.resim(t)); }, t);
const fPage = await p.evaluate(() => window.__sonarTDA.eng.frame()), fNode = euSimulateTo('convoy', DSEED, I.t);
chk('time-bar click jumps (snapping to a nearby key event); the frame equals a fresh re-simulation from T+0 (page: exactly; Node: within 1 m)', I.t > 4000 && I.t < 6500 && await same(I.t) && near(fPage, fNode), `t ${I.t.toFixed(0)} s`);
await p.evaluate(() => window.__sonarTDA.eng.tab('log'));
const stamp = await p.evaluate(() => { const bs = [...document.querySelectorAll('#engLog li.key button')]; const b = bs[Math.floor(bs.length / 2)]; b.click(); return +b.dataset.t; });
I = await info(); chk('clicking a log timestamp jumps there (frame = fresh re-simulation)', Math.abs(I.t - stamp) < 1e-6 && await same(stamp), `t ${stamp}`);
// keyboard
await p.focus('#engMap'); const t0 = (await info()).t;
await p.keyboard.press('ArrowRight'); const t1 = (await info()).t;
await p.keyboard.press('Space'); const pl = (await info()).playing; await p.waitForTimeout(300); await p.keyboard.press('Space'); const pl2 = (await info()).playing;
chk('keyboard: right arrow steps a minute, space plays and pauses', Math.abs(t1 - t0 - 60) < 1e-6 && pl && !pl2);

// ---- every other built-in plays to its outcome (last 20 min at 600x) ----
for (const id of ['barrier', 'datum', 'twoSubs']) {
  await p.selectOption('#engScn', id); const i0 = await waitSim();
  await p.evaluate(t => { const e = window.__sonarTDA.eng; e.seek(Math.max(0, t - 1200)); e.setSpeed(600); e.play(); }, i0.endTime);
  for (let k = 0; k < 80; k++) { await p.waitForTimeout(100); if (!(await info()).playing) break; }
  const i1 = await info(), d = ENGAGE_DEMOS.find(q => q.id === id);
  chk(`${id}: loads with its demo seed and plays to the outcome`, i1.sec.seed === d.seed && Math.abs(i1.t - i1.endTime) < 1e-6 && i1.summaryShown && i1.events > 20, `${i1.outcome.winner}: ${i1.outcome.cause} at ${(i1.endTime / 60).toFixed(0)} min`);
}

// ---- batch in the worker; outcome -> seed list -> replay ----
await p.selectOption('#engScn', 'convoy'); await waitSim();
await p.evaluate(() => window.__sonarTDA.eng.tab('batch')); await p.click('#engBatchRun');
await p.waitForTimeout(1500); await shot('batch_progress');
for (let k = 0; k < 600; k++) { await p.waitForTimeout(200); const i = await info(); if (i.batch && i.batch.done) break; }
I = await info();
const bres = await p.evaluate(() => ({ stack: document.querySelectorAll('.engStack button').length, hist: document.querySelectorAll('.engHB').length, causes: document.querySelectorAll('.engCauses li').length }));
chk('batch of 50 seeds runs in the worker with outcome bars, causes and an end-time histogram', I.batch.n === 50 && I.batch.path === 'worker' && bres.stack >= 2 && bres.hist === 10 && bres.causes >= 2, J(bres));
// the browser's V8 may differ from Node's in the last bit of Math functions and a long chaotic run can then end differently, so rows are compared
// with Node as a rate; the page fallback (same engine as the worker) must match the worker exactly
const workerRows = I.batch.rows.slice(), nodeRows = new Map(Array.from({ length: 50 }, (_, i) => [i + 1, euRunSeed('convoy', i + 1, 'fast')]));
const sameNode = workerRows.filter(r => { const q = nodeRows.get(r.seed); return q.winner === r.winner && q.endTime === r.endTime; }).length;
chk('batch rows (default Fast acoustics) equal the same seeds run in Node (at least 40 of 50; last-bit Math differences between engines)', I.batch.physics === 'fast' && sameNode >= 40, `${sameNode}/50 identical`);
await shot('batch');
const w = I.batch.rows.find(r => r.winner === 'red') ? 'red' : 'blue', target = I.batch.rows.find(r => r.winner === w);
await p.click(`.engStack button[data-w="${w}"]`); await p.click(`#engSeedList [data-seed="${target.seed}"]`);
I = await waitSim();
chk('clicking an outcome lists its seeds and opens one for replay with the same outcome', I.sec.seed === target.seed && I.outcome.winner === w && I.endTime === target.endTime, `seed ${target.seed}`);
await p.evaluate(() => window.__sonarTDA.eng.pause());

// ---- scenario file round trip ----
await p.fill('#engSeed', '9'); await p.dispatchEvent('#engSeed', 'change'); await p.check('#engTruth'); await p.selectOption('#engSpeed', '300'); await waitSim();
await p.click('#engRail'); await p.evaluate(() => { const d = document.querySelector('#controls details.sec'); if (d) d.open = true; });
await p.click('#fileMenu > summary'); await p.click('#scnCopy'); await p.waitForTimeout(300);
const text = await p.evaluate(() => navigator.clipboard.readText().catch(() => document.getElementById('scnText').value));
let doc = null; try { doc = JSON.parse(text); } catch (e) { /* ignore */ }
chk('scenario file (v8) carries the engagement section', doc && doc.version >= 8 && doc.state.engagement && doc.state.engagement.seed === 9 && doc.state.engagement.view.truth === true && doc.state.engagement.view.speed === 300);
await p.selectOption('#engScn', 'barrier'); await waitSim();
await p.evaluate(t => window.__sonarTDA.applyScenario(t), text); I = await waitSim();
chk('loading the file restores scenario, seed and view toggles', I.sec.id === 'convoy' && I.sec.seed === 9 && I.sec.view.truth === true && await p.isChecked('#engTruth') && (await p.inputValue('#engSpeed')) === '300', J(I.sec));
await p.click('#engRail');

// ---- forced page fallback: playback and batch on the main thread, never blocking ----
await p.evaluate(() => { window.__sonarTDA.eng.worker.forceLocal = true; window.__sonarTDA.eng.resetGaps(); });
await p.selectOption('#engPhys', 'full'); await waitSim();
await p.fill('#engSeed', String(DSEED)); await p.dispatchEvent('#engSeed', 'change'); I = await waitSim();
chk('fallback: playback recorded on the page gives the same run as the worker in this browser', I.path === 'page' && I.outcome.winner === wDemo.winner && I.endTime === wDemo.endTime && await same(5000), J([I.endTime, wDemo.endTime, nodeDemo.endTime]));
await p.evaluate(() => { window.__sonarTDA.eng.tab('batch'); window.__sonarTDA.eng.resetGaps(); window.__sonarTDA.eng.setSpeed(60); window.__sonarTDA.eng.play(); });
await p.waitForTimeout(500); await p.evaluate(() => window.__sonarTDA.eng.runBatch());
for (let k = 0; k < 2400; k++) { await p.waitForTimeout(200); const i = await info(); if (i.batch && i.batch.done) break; }
I = await info(); const fg = (await p.evaluate(() => window.__sonarTDA.eng.gaps())).slice(2), fmax = await p.evaluate(() => window.__sonarTDA.eng.maxGap());
chk('fallback: batch of 50 runs on the page and matches the worker batch row for row', I.batch.n === 50 && I.batch.path === 'page' && I.batch.rows.every(r => { const q = workerRows.find(x => x.seed === r.seed); return q && q.winner === r.winner && q.endTime === r.endTime; }), J({ n: I.batch.n, path: I.batch.path, physics: I.batch.physics }));
chk('fallback: the page never blocks (frame gaps under 100 ms while the batch runs and playback plays)', fg.length > 100 && fmax < 100, `max ${fmax.toFixed(0)} ms over the whole batch`);
await p.evaluate(() => { window.__sonarTDA.eng.pause(); window.__sonarTDA.eng.worker.forceLocal = false; });

// ---- dark theme and phone width ----
const pd = await b.newPage({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 2, colorScheme: 'dark' }); pd.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await pd.goto(url); await pd.waitForTimeout(1200); await pd.click('#demoBtn'); await pd.click('#demoMenu [data-eng="twoSubs"]'); await pd.waitForTimeout(2000);
await pd.evaluate(() => { const e = window.__sonarTDA.eng; e.seek(8200); }); await pd.check('#engTruth'); await pd.waitForTimeout(800);
await pd.screenshot({ path: `${shots}/engage_dark.png` });
const pm = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); pm.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await pm.goto(url); await pm.waitForTimeout(1200); await pm.click('#demoBtn'); await pm.click('#demoMenu [data-eng="convoy"]'); await pm.waitForTimeout(2000);
await pm.evaluate(() => window.__sonarTDA.eng.seek(6000)); await pm.waitForTimeout(800);
const sw = await pm.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
chk('phone width 390 px: no horizontal scroll', sw.sw <= sw.cw, J(sw));
await pm.screenshot({ path: `${shots}/engage_phone.png` });

chk('no page errors', errs.length === 0, errs.join(' | '));
await b.close(); console.log(bad ? bad + ' FAILED' : 'All engagement checks passed'); process.exit(bad ? 1 : 0);
