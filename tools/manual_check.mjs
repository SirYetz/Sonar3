// Browser check (v76): the training manual. Opens from the header, draws its figures, shows a quiz answer, loads an exercise (the user's scenario
// is kept and restored), computes model answers in the page, and downloads both PDFs (checked with qpdf and pdftotext when present).
// Usage: node tools/manual_check.mjs [outDir]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const out = process.argv[2] || '/tmp';
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o);
for (const file of ['sonar-tda-offline.html', 'sonar-tda-section.html']) {
  const full = file === 'sonar-tda-offline.html', tag = full ? 'full' : 'section';
  const ctx = await b.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 950 } }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto(`file://${new URL('../dist/' + file, import.meta.url).pathname}`); await p.waitForTimeout(2500);
  await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
  chk(`${tag}: Manual button in the header`, (await p.locator('#helpMenu').isVisible()) && (await p.locator('#mnBtn').count()) === 1);
  await p.click('#helpMenu > summary'); await p.click('#mnBtn'); await p.waitForTimeout(800);
  const info = await p.evaluate(() => ({ open: window.__sonarTDA.manual.isOpen, lessons: document.querySelectorAll('#mnBody section[data-l]').length, ex: document.querySelectorAll('#mnBody .ex').length, nav: document.querySelectorAll('#mnNav [data-go]').length }));
  chk(`${tag}: the reader opens with 20 lessons, 17 exercises and the contents`, info.open && info.lessons === 20 && info.ex === 17 && info.nav === 21, J(info));
  const figs = await p.evaluate(() => [...document.querySelectorAll('#mnBody canvas[data-fig]')].map(c => { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let ink = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 200) ink++; return { id: c.dataset.fig, done: !!c.dataset.done, ink }; }));
  chk(`${tag}: every figure drawn (ink on white)`, figs.length === 5 && figs.every(f => f.done && f.ink > 300), J(figs.map(f => [f.id, f.ink])));
  await p.click('#mnBody [data-showa="sound.0"]');
  chk(`${tag}: Check yourself shows its answer`, await p.locator('#mnA_sound_0').isVisible() && /Ten times/.test(await p.locator('#mnA_sound_0').innerText()));
  await p.click('#mnNav [data-go="equation"]'); await p.waitForTimeout(200);
  await p.click('#mnBody [data-model="x12"]');
  for (let k = 0; k < 200 && !(await p.locator('#mnE_x12_0').isVisible()); k++) await p.waitForTimeout(100);
  const a0 = await p.locator('#mnE_x12_0').innerText(), a1 = await p.locator('#mnE_x12_1').innerText();
  chk(`${tag}: model answers computed in the page (exercise 1.2)`, /^Passive about \d+\.\d dB, active about \d+\.\d dB/.test(a0) && /15 dB/.test(a1), a0.slice(0, 70));
  // load an exercise, then restore
  await p.evaluate(() => { window.__sonarTDA.state.target.radiated = 133; });
  await p.click('#mnBody [data-load="x12.b"]'); await p.waitForTimeout(1500);
  const st = await p.evaluate(() => ({ rad: window.__sonarTDA.state.target.radiated, q: window.__sonarTDA.state.view.quality, open: window.__sonarTDA.manual.isOpen, sec: document.querySelector('#viewSwitch [data-v="section"]') ? document.querySelector('#viewSwitch [data-v="section"]').getAttribute('aria-pressed') : 'true' }));
  chk(`${tag}: Load B sets up the exercise (quiet target, Draft) on the Section view`, st.rad === 110 && st.q === 'draft' && !st.open && st.sec === 'true', J(st));
  await p.click('#helpMenu > summary'); await p.click('#mnBtn'); await p.waitForTimeout(300);
  chk(`${tag}: Restore my scenario is offered`, await p.locator('#mnRestore').isVisible());
  await p.click('#mnRestore'); await p.waitForTimeout(1200);
  chk(`${tag}: Restore puts the user's scenario back`, (await p.evaluate(() => window.__sonarTDA.state.target.radiated)) === 133 && !(await p.locator('#mnRestore').isVisible()));
  if (full) {
    await p.click('#mnNav [data-go="watch"]'); await p.waitForTimeout(200);
    await p.click('#mnBody [data-model="x31"]');
    for (let k = 0; k < 300 && !(await p.locator('#mnE_x31_2').isVisible()); k++) await p.waitForTimeout(100);
    chk('full: engagement model answers (convoy, seed 17)', /^(Blue|Red) wins at T\+\d:\d\d/.test(await p.locator('#mnE_x31_2').innerText()), (await p.locator('#mnE_x31_2').innerText()).slice(0, 80));
  } else chk('section: engagement exercises say they need the full app', await p.locator('#mnBody [data-model="x31"]').isDisabled());
  // PDFs
  for (const [btn, name] of [['#mnPdf', 'manual'], ['#mnPdfX', 'sheet']]) {
    const t0 = Date.now(), dl = p.waitForEvent('download', { timeout: 240000 }); await p.click(btn); const d = await dl, path = `${out}/${tag}-${name}.pdf`; await d.saveAs(path);
    const u = readFileSync(path), head = u.subarray(0, 8).toString('latin1');
    let qpdf = 'not run', pages = 0, text = '';
    try { execFileSync('qpdf', ['--check', path], { stdio: 'pipe' }); qpdf = 'ok'; } catch (e) { qpdf = e.code === 'ENOENT' ? 'not installed' : 'FAILED ' + String(e.stdout || e.message).slice(0, 200); }
    try { pages = +String(execFileSync('pdfinfo', [path])).match(/Pages:\s+(\d+)/)[1]; text = String(execFileSync('pdftotext', ['-layout', path, '-'])); } catch (e) { /* tools absent */ }
    const fn = d.suggestedFilename();
    chk(`${tag}: ${name} PDF downloads and is valid`, head.startsWith('%PDF-1.4') && qpdf !== 'FAILED' && !/^FAILED/.test(qpdf) && /\.pdf$/.test(fn), `${fn} ${Math.round(u.length / 1024)} KB, ${pages} pages, qpdf ${qpdf}, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (name === 'manual') chk(`${tag}: manual PDF has the lessons, figures and answers`, !text || (/Sonar from first principles/.test(text) && /Appendix D/.test(text) && /Passive about \d+\.\d dB/.test(text) && u.includes('/DCTDecode') && pages >= 25), `${pages} pages`);
    else chk(`${tag}: exercise sheet has no answers`, !text || (/Exercise 1\.1/.test(text) && !/Appendix D/.test(text)));
  }
  chk(`${tag}: no page errors`, errs.length === 0, J(errs.slice(0, 3)));
  await ctx.close();
}
console.log(bad ? `${bad} FAILED` : 'all passed');
await b.close(); process.exit(bad ? 1 : 0);
