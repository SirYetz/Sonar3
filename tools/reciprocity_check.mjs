// Browser check (v69): the "Both directions" card (physics/reciprocity.js via ui/app.js rcRun/rcCard) and the v69 surface-image validity texts,
// on the standalone Section page and the full offline app.
// Usage: node tools/reciprocity_check.mjs
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const dist = new URL('../dist/', import.meta.url).pathname;
const until = async (p, f, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await p.evaluate(f)) return true; await p.waitForTimeout(200); } return false; };
for (const [name, file] of [['standalone', 'sonar-tda-section.html'], ['full app', 'sonar-tda-offline.html']]) {
  const p = await b.newPage({ viewport: { width: 1366, height: 1000 } }), errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  await p.goto('file://' + dist + file);
  await until(p, () => /^Updated/.test(document.getElementById('status').textContent));
  chk(`${name}: the Both directions card offers the check`, await p.evaluate(() => !!document.querySelector('.card.rc [data-sfx="rcRun"]')));
  await p.click('.card.rc [data-sfx="rcRun"]');
  const done = await until(p, () => !!document.querySelector('.card.rc table.rcT'), 90000);
  const rows = await p.evaluate(() => [...document.querySelectorAll('.card.rc table.rcT tbody tr')].map(r => r.innerText));
  chk(`${name}: the check computes and shows the four ranges one way and both ways`, done && rows.length === 4 && rows.every(t => /kyd|none|\d/.test(t)), rows.join(' | ').slice(0, 200));
  chk(`${name}: it reports the loss difference in dB`, /median [\d.]+ dB, max [\d.]+ dB where rays reach/.test(await p.textContent('.card.rc')));
  await p.evaluate(() => { const A = window.__sonarTDA; A.state.target.depth = A.state.target.depth + 20; A.recompute(); });
  await until(p, () => /^Updated/.test(document.getElementById('status').textContent));
  chk(`${name}: a new target depth hides the old result and offers the check again`, await p.evaluate(() => !document.querySelector('.card.rc table.rcT') && !!document.querySelector('.card.rc [data-sfx="rcRun"]')));
  // v69 validity texts: a 2 m sonar over a 100 m target at 1.5 kHz no longer warns (modelled); a 2 m target under a 100 m sonar on a 3000 m plot does
  await p.evaluate(() => { const A = window.__sonarTDA, S = A.state; S.sonar.depth = 2; S.target.depth = 100; S.sonar.f = 1500; A.recompute(); });
  await until(p, () => /^Updated/.test(document.getElementById('status').textContent));
  chk(`${name}: no far-field surface-image caution for a shallow sonar any more`, !/Near-surface source and target|top row of the picture/.test(await p.textContent('#readout')));
  await p.evaluate(() => { const A = window.__sonarTDA, S = A.state; S.sonar.depth = 100; S.target.depth = 2; A.recompute(); });
  await until(p, () => /^Updated/.test(document.getElementById('status').textContent));
  const t = await p.textContent('#readout');
  chk(`${name}: a 2 m target under a 100 m sonar in deep water gets the top-row caution (rows of water depth / 220)`, /top row of the picture/.test(t), (t.match(/Target \(2 m\)[^.]*\./) || ['none'])[0]);
  chk(`${name}: no page errors`, !errs.length, errs.join(' | ').slice(0, 300));
  await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
