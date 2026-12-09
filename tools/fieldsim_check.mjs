// Browser check (v68): the standalone Section page on a simulated weak, locked-down field laptop.
//  - CPU throttled 4x and 6x (Chrome DevTools Emulation.setCPUThrottlingRate): time to the first (Draft) picture, to the final picture, and after a change
//  - Web Workers blocked (constructor throws, as under some group policies) and a worker that loads but never answers: the page still computes
//    the picture, a frequency list and the range spread on the main thread
//  - no Popover API (Chromium < 114, older Edge): the classification bar is copied into a modal dialog
//  - localStorage that throws (storage disabled): the page still loads
// Timings print as INFO lines; budgets below are generous [placeholder] limits meant to catch regressions, not targets.
// Usage: node tools/fieldsim_check.mjs [path to sonar-tda-section.html]
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const info = (n, v) => console.log(`INFO ${n}: ${v}`);
const url = `file://${process.argv[2] || new URL('../dist/sonar-tda-section.html', import.meta.url).pathname}`;
const BUDGET = { firstS: 20, finalS: 60 };

async function page(init, cpu = 1) {
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  if (init) await p.addInitScript(init);
  if (cpu > 1) { const s = await p.context().newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: cpu }); }
  const t0 = Date.now(); await p.goto(url);
  return { p, errs, t0 };
}
const status = p => p.evaluate(() => (document.getElementById('status') || {}).textContent || '');
async function waitStatus(p, re, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (re.test(await status(p))) return Date.now() - t0; await p.waitForTimeout(100); } return -1; }
async function firstAndFinal(p, t0, ms) {
  let first = -1, fin = -1; const end = t0 + ms;
  while (Date.now() < end && fin < 0) { const s = await status(p); if (first < 0 && /Draft shown|Updated/.test(s)) first = Date.now() - t0; if (/^Updated/.test(s)) fin = Date.now() - t0; await p.waitForTimeout(100); }
  return { first, fin };
}

// 1-3: CPU throttling
for (const cpu of [1, 4, 6]) {
  const { p, errs, t0 } = await page(null, cpu);
  const r = await firstAndFinal(p, t0, 120000), sc = await p.evaluate(() => { const s = window.__sonarTDA.selfCheck; return s ? { ok: s.ok, ms: s.ms } : null; });
  info(`cpu ${cpu}x load`, `first picture ${(r.first / 1000).toFixed(1)} s, final ${(r.fin / 1000).toFixed(1)} s, self-check ${sc ? sc.ms.toFixed(0) + ' ms' : 'n/a'}, status "${await status(p)}"`);
  chk(`cpu ${cpu}x: a picture within ${BUDGET.firstS} s and the final within ${BUDGET.finalS} s`, r.first > 0 && r.first < BUDGET.firstS * 1000 && r.fin > 0 && r.fin < BUDGET.finalS * 1000, `${r.first} / ${r.fin} ms`);
  chk(`cpu ${cpu}x: self-check passed`, sc && sc.ok);
  // one change of the sonar depth
  const t1 = Date.now(); await p.evaluate(() => { const A = window.__sonarTDA; A.state.sonar.depth = 60; A.recompute(); });
  const r2 = await firstAndFinal(p, t1, 120000);
  info(`cpu ${cpu}x change`, `sonar depth change: first ${(r2.first / 1000).toFixed(1)} s, final ${(r2.fin / 1000).toFixed(1)} s`);
  chk(`cpu ${cpu}x: a change shows a picture again`, r2.fin > 0);
  const hint = await p.evaluate(() => { const e = document.getElementById('slowHint'); return e && !e.hidden ? e.textContent : ''; }), dms = await p.evaluate(() => window.__sonarTDA.state.view.quality);
  info(`cpu ${cpu}x slow-machine note`, `${hint ? 'shown' : 'none'}, quality ${dms}`);
  if (cpu === 1) chk('cpu 1x: no slow-machine note, quality stays Standard', !hint && dms === 'standard');
  chk(`cpu ${cpu}x: no page errors`, !errs.length, errs.join(' | ').slice(0, 300));
  await p.close();
}

// 3b: the honest worst case: 6x CPU AND workers blocked (DevTools throttling slows the page's main thread only, not workers, so this is the case where
// the compute itself runs 6x slower): times, and the longest main-thread block (the page cannot respond during it)
{ const { p, errs, t0 } = await page(() => { window.Worker = function () { throw new Error('blocked'); }; window.__lt = 0; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt = Math.max(window.__lt, e.duration); }).observe({ type: 'longtask', buffered: true }); } catch (e) { /* no longtask API */ } }, 6);
  const r = await firstAndFinal(p, t0, 180000), lt = await p.evaluate(() => window.__lt), q = await p.evaluate(() => window.__sonarTDA.state.view.quality);
  info('cpu 6x + no workers load', `first picture ${(r.first / 1000).toFixed(1)} s, final ${(r.fin / 1000).toFixed(1)} s, longest main-thread block ${(lt / 1000).toFixed(1)} s, quality ${q}, status "${await status(p)}"`);
  const hint = await p.evaluate(() => { const e = document.getElementById('slowHint'); return e && !e.hidden ? e.textContent : ''; });
  info('cpu 6x + no workers slow-machine hint', hint || '(none)');
  chk('cpu 6x + no workers: a final picture', r.fin > 0, `${r.fin} ms`);
  chk('cpu 6x + no workers: switched to Draft with the slow-machine note', q === 'draft' && /Slow machine/.test(hint), q);
  const t5 = Date.now(); await p.click('#slowHint button[data-q="once"]'); const r5 = await firstAndFinal(p, t5, 180000), q5 = await p.evaluate(() => window.__sonarTDA.state.view.quality);
  info('cpu 6x + no workers, Use Standard', `final ${(r5.fin / 1000).toFixed(1)} s, status "${await status(p)}"`);
  chk('cpu 6x + no workers: "Use Standard" goes back to Standard and computes it; the note goes', q5 === 'standard' && r5.fin > 0 && /standard/.test(await status(p)) && await p.evaluate(() => document.getElementById('slowHint').hidden));
  chk('cpu 6x + no workers: no single main-thread block longer than 8 s', lt < 8000, `${Math.round(lt)} ms`);
  chk('cpu 6x + no workers: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

// 4: Worker blocked by policy (constructor throws)
{ const { p, errs, t0 } = await page(() => { window.Worker = function () { throw new Error('SecurityError: blocked by policy'); }; });
  const r = await firstAndFinal(p, t0, 90000);
  chk('workers blocked: the final picture still appears (main thread)', r.fin > 0, `${r.fin} ms`);
  await p.evaluate(() => { const A = window.__sonarTDA; A.state.freq = { ...A.state.freq, mode: 'list', list: '2000, 3500', show: 'sel', sel: 0 }; A.state.view.quality = 'draft'; A.recompute(); });
  const t2 = Date.now(); let ok = false;
  while (Date.now() - t2 < 90000) { ok = await p.evaluate(() => /Best frequency/.test(document.getElementById('readout').textContent)); if (ok) break; await p.waitForTimeout(250); }
  chk('workers blocked: a frequency list computes and the best frequency shows', ok);
  await p.evaluate(() => { const A = window.__sonarTDA; A.state.freq = { ...A.state.freq, mode: 'single' }; A.recompute(); });
  const t3 = Date.now(); let sp = false;
  while (Date.now() - t3 < 120000) { sp = await p.evaluate(() => /likely/.test(document.getElementById('readout').textContent)); if (sp) break; await p.waitForTimeout(250); }
  chk('workers blocked: the range spread (likely / best / worst) computes', sp);
  chk('workers blocked: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

// 5: a worker that loads but never answers (silent block): the watchdog moves the work to the main thread
{ const { p, errs, t0 } = await page(() => { window.Worker = class { constructor() { this.onmessage = null; this.onerror = null; } postMessage() {} terminate() {} }; });
  const r = await firstAndFinal(p, t0, 90000);
  chk('silent worker: the watchdog hands the work to the main thread and the final picture appears', r.fin > 0, `${r.fin} ms`);
  chk('silent worker: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

// 6: no Popover API: the classification bar is copied into a modal dialog
{ const { p, errs } = await page(() => { delete HTMLElement.prototype.showPopover; delete HTMLElement.prototype.hidePopover; delete HTMLElement.prototype.togglePopover; });
  await waitStatus(p, /Updated|Draft/, 60000);
  const r = await p.evaluate(async () => { const d = document.createElement('dialog'); d.innerHTML = '<p>test dialog</p>'; document.body.appendChild(d); d.showModal(); await new Promise(res => setTimeout(res, 200));
    const x = d.querySelector('.clsbInDlg'), rr = x ? x.getBoundingClientRect() : null, top = document.getElementById('clsBarTop');
    const el = x ? document.elementFromPoint(rr.left + rr.width / 2, rr.top + rr.height / 2) : null;
    const out = { has: !!x, text: x ? x.textContent : '', same: x && top ? x.textContent === top.textContent && x.style.background === top.style.background : false, onTop: !!el && x.contains(el) };
    d.close(); await new Promise(res => setTimeout(res, 200)); out.gone = !d.querySelector('.clsbInDlg'); return out; });
  chk('no Popover API: an open modal dialog carries the classification bar at its top, same text and colour, not covered', r.has && r.same && r.onTop, JSON.stringify(r));
  chk('no Popover API: the copy goes when the dialog closes', r.gone);
  chk('no Popover API: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

// 7: storage disabled
{ const { p, errs, t0 } = await page(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError: storage disabled'); } }); });
  const r = await firstAndFinal(p, t0, 90000);
  chk('storage disabled: the page loads and computes', r.fin > 0);
  chk('storage disabled: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

// 8: field log: log a picture, type what was observed, export CSV (classification lines, kyd), the log survives a reload; with storage off it warns
{ const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); await p.goto(url); await waitStatus(p, /^Updated/, 60000);
  await p.evaluate(() => { document.getElementById('flSec').open = true; });
  await p.click('#flAdd'); await p.waitForTimeout(300);
  const n1 = await p.evaluate(() => window.__sonarTDA.fieldLog.list().length);
  chk('field log: "Log this picture" adds an entry with the prediction', n1 === 1 && await p.evaluate(() => { const e = window.__sonarTDA.fieldLog.list()[0]; return e.pred.f1 !== null && e.zt > 0 && e.f > 0 && /Z [A-Z]{3} \d\d$/.test(e.dtg); }));
  await p.fill('#flList input[data-k="r1"]', '7.5'); await p.dispatchEvent('#flList input[data-k="r1"]', 'change'); await p.selectOption('#flList select[data-k="outcome"]', 'detected');
  await p.fill('#flList input[data-k="note"]', 'first contact on the towed array'); await p.dispatchEvent('#flList input[data-k="note"]', 'change');
  const sum = await p.textContent('#flSum'), e = await p.evaluate(() => window.__sonarTDA.fieldLog.list()[0]);
  chk('field log: observed range (kyd), outcome and note kept; summary shows observed − predicted', Math.abs(e.obs.r1 - 7.5 * 914.4) < 1 && e.outcome === 'detected' && /towed/.test(e.note) && /1-way [+−]/.test(sum), sum);
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.click('#flCsv')]), fs = await import('node:fs'), path = await dl.path(), csv = fs.readFileSync(path, 'utf8');
  chk('field log: CSV export has the classification line top and bottom and the observed 7.50 kyd', /^# CLASSIFICATION NOT SET\n/.test(csv) && /# CLASSIFICATION NOT SET\n$/.test(csv) && csv.includes(',7.50,') && /\.csv$/.test(dl.suggestedFilename()), csv.slice(0, 80));
  await p.reload(); await waitStatus(p, /Updated|Draft/, 60000);
  chk('field log: kept after a reload', await p.evaluate(() => window.__sonarTDA.fieldLog.list().length) === 1);
  chk('field log: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await ctx.close(); }
{ const { p, errs } = await page(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } }); });
  await waitStatus(p, /^Updated/, 60000); await p.evaluate(() => { document.getElementById('flSec').open = true; });
  await p.click('#flAdd'); await p.waitForTimeout(300);
  chk('field log, storage off: the entry is made and the page says to export before closing', await p.evaluate(() => window.__sonarTDA.fieldLog.list().length) === 1 && /Export it before closing/.test(await p.textContent('#flWarn')));
  chk('field log, storage off: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await p.close(); }

await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
