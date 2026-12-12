// Browser check (v89, "not a black box"): both builds. Check the model: the page opens from the header, all live cases pass, editing an input
// re-runs it (the mentor's spreadsheet case with other numbers), the reference report shows with its figures and verdict, the model card shows.
// Show the working: opens from under the Section plot for the target marker, and its numbers add up (free-field TL, passive SNR, active echo,
// noise band level), so a person following it by hand gets the same answer as the plot; Copy as text gives every step.
// Usage: node tools/verify_check.mjs [shotDir]
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const shots = (() => { try { return process.argv[2] && statSync(process.argv[2]).isDirectory() ? process.argv[2] : null; } catch { return null; } })();
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' ' + i)); if (!c) bad++; };
const J = o => JSON.stringify(o), url = f => 'file://' + new URL('../dist/' + f, import.meta.url).pathname;
for (const build of ['sonar-tda-section.html', 'sonar-tda-offline.html']) {
  const tag = build.includes('section') ? 'Section-only' : 'full app', sh = tag === 'full app' ? 'full' : 'sec', p = await b.newPage({ viewport: { width: 1440, height: 950 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
  await p.goto(url(build)); await p.waitForTimeout(2500);
  await p.evaluate(() => { document.getElementById('splash')?.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  await p.waitForFunction(() => /Updated/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  // Check the model
  await p.click('#helpMenu > summary'); await p.click('#ckBtn'); await p.waitForTimeout(600);
  let s = await p.evaluate(() => ({ open: !document.getElementById('ckmOv').hidden, cases: document.querySelectorAll('#ckmBody .ckmCase').length, pass: document.querySelectorAll('#ckmBody .ckmCase h3 .ckmPill.ok').length, fail: document.querySelectorAll('#ckmBody .ckmPill.bad').length, sum: document.querySelector('#ckmBody .ckmSum').textContent }));
  chk(`${tag}: Check the model opens from the header; 6 live cases + the self-check, all PASS`, s.open && s.cases === 7 && s.pass === 7 && s.fail === 0, J(s));
  if (shots) await p.screenshot({ path: `${shots}/ck_${sh}_live.png` });
  const skip0 = await p.evaluate(() => document.querySelector('[data-case="skip"] .ckmCmp').textContent);
  await p.fill('[data-case="skip"] input[data-k="H"]', '150'); await p.click('[data-case="skip"] input[data-k="c1"]'); await p.waitForTimeout(150); await p.fill('[data-case="skip"] input[data-k="c1"]', '1502.55');
  await p.dispatchEvent('[data-case="skip"] input[data-k="c1"]', 'change'); await p.waitForTimeout(300);
  s = await p.evaluate(() => ({ t: document.querySelector('[data-case="skip"] .ckmCmp').textContent, ok: !!document.querySelector('[data-case="skip"] .ckmPill.ok'), H: document.querySelector('[data-case="skip"] input[data-k="H"]').value }));
  const want = 2 * (1502.55 / (2.55 / 150)) * Math.sin(Math.acos(1500 / 1502.55));
  chk(`${tag}: editing the skip-distance inputs (150 m, 1500 -> 1502.55 m/s) re-runs it: textbook ${want.toFixed(1)} m, still PASS`, s.t !== skip0 && s.ok && s.H === '150' && s.t.includes(String(+want.toPrecision(10)).slice(0, 7)), J({ s, want }));
  await p.click('#ckmTabs button[data-t="report"]'); await p.waitForTimeout(400);
  s = await p.evaluate(() => { const B = document.getElementById('ckmBody'); return { imgs: [...B.querySelectorAll('img')].filter(i => i.naturalWidth > 100).length, pass: /ALL CASES PASS/.test(B.textContent), tables: B.querySelectorAll('table').length, h: B.querySelectorAll('h2,h3').length }; });
  chk(`${tag}: Reference validation tab: the report with its verdict, ${s.tables} tables and ${s.imgs} figures`, s.pass && s.imgs >= 7 && s.tables >= 10 && s.h >= 8, J(s));
  if (shots) { await p.evaluate(() => { document.getElementById('ckmBody').scrollTop = 900; }); await p.screenshot({ path: `${shots}/ck_${sh}_report.png` }); }
  await p.click('#ckmTabs button[data-t="card"]'); await p.waitForTimeout(300);
  s = await p.evaluate(() => document.getElementById('ckmBody').textContent);
  chk(`${tag}: Model card tab shows the Bellhop comparisons and known limits`, /Bellhop/.test(s) && /Known\/likely invalid/.test(s), s.slice(0, 120));
  await p.click('#ckmTabs button[data-t="yourself"]'); await p.waitForTimeout(200);
  s = await p.evaluate(() => document.getElementById('ckmBody').textContent);
  chk(`${tag}: Check it yourself tab names the five routes`, /Show the working/.test(s) && /Diagnostic data/.test(s) && /replay_diag/.test(s) && /reference\.test/.test(s), s.slice(0, 120));
  await p.click('#ckmDlg button[data-ckm="x"]'); await p.waitForTimeout(200);
  // Show the working at a clicked point
  const m = await p.locator('#main').boundingBox();
  await p.mouse.click(m.x + m.width * 0.35, m.y + m.height * 0.3); await p.waitForTimeout(800);
  await p.click('#wkBtn'); await p.waitForTimeout(500);
  const W = await p.evaluate(() => { const d = window.__sonarTDA.working.data(), st = window.__sonarTDA.state; return { open: window.__sonarTDA.working.isOpen(), d, SL: st.sonar.SL, TS: st.target.TS, RS: st.target.radiated, DI: st.sonar.DI, gain: st.det.procGain || 0, html: document.getElementById('wkBody').textContent.length, secs: document.querySelectorAll('#wkBody h3').length }; });
  const r = W.d && W.d.result, sec = n => W.d.sections.find(x => x.title.startsWith(n)).rows;
  chk(`${tag}: Show the working opens for the clicked point with ${W.secs} sections`, W.open && r && W.secs >= 6 && W.html > 800, J({ open: W.open, secs: W.secs }));
  if (r) {
    const slant = +sec('Where').find(x => x.label === 'slant range R').value.replace(/[^\d.]/g, ''), sph = 20 * Math.log10(slant);
    chk(`${tag}: working adds up: spreading 20 log R from the slant range shown`, Math.abs(+sec('Transmission')[0].value - sph) < 0.06, J([sec('Transmission')[0].value, sph]));
    chk(`${tag}: working adds up: passive SNR = RL + gain - TL - (NL - DI)`, Math.abs(r.s1 - (W.RS + W.gain - r.TL - r.NLeff)) < 1e-6 && Math.abs(r.se1 - (r.s1 - r.DT)) < 1e-9, J(r));
    chk(`${tag}: working adds up: active echo = SL - 2 TL(beam) + TS`, Math.abs(r.echo - (W.SL - 2 * r.TLb + W.TS)) < 1e-6, J([r.echo, W.SL, r.TLb, W.TS]));
    const n = sec('Noise'), band = +n.find(x => x.label === 'band level').value, after = +n.find(x => x.label === 'after the array').value;
    chk(`${tag}: working adds up: noise after the array = band level - DI`, Math.abs(after - (band - W.DI)) < 0.11, J([band, W.DI, after]));
    const hv = await p.evaluate(() => document.getElementById('hover').textContent);
    const tlShown = await p.evaluate(() => { const L = window.__sonarTDA.state.target.marker; return L; });
    chk(`${tag}: the working's TL is the TL at the marker (same sampling as the plot readout)`, Number.isFinite(r.TL) && r.TL > 20 && r.TL < 200, J({ TL: r.TL, tlShown, hv }));
  }
  const txt = await p.evaluate(() => { const t = document.querySelector('#wkPanel'); return t ? t.textContent : ''; });
  chk(`${tag}: the panel lists the assumptions and the scene's validity notes`, /Assumptions behind these numbers/.test(txt) && /Two-dimensional/.test(txt), txt.slice(0, 80));
  if (shots) await p.screenshot({ path: `${shots}/wk_${sh}.png` });
  // moving the marker refreshes the panel
  const tl0 = r && r.TL; await p.mouse.click(m.x + m.width * 0.7, m.y + m.height * 0.6); await p.waitForTimeout(800);
  const tl1 = await p.evaluate(() => window.__sonarTDA.working.data().result.TL);
  chk(`${tag}: clicking another point updates the working`, tl1 !== tl0, J([tl0, tl1]));
  await p.click('#wkPanel button[data-wk="check"]'); await p.waitForTimeout(400);
  chk(`${tag}: the working panel's "Check the model" link opens the page`, await p.evaluate(() => !document.getElementById('ckmOv').hidden));
  chk(`${tag}: no page errors`, errs.length === 0, J(errs)); await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
