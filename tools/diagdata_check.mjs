// Browser check (v86): Section Export -> Diagnostic data (JSON) in both builds: the file downloads, holds the scenario, inputs and every
// per-range result, and tools/replay_diag.mjs-style replay of its scenario recomputes the same numbers.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const pw = createRequire('/opt/node22/lib/node_modules/')('playwright');
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
for (const f of ['sonar-tda-section.html', 'sonar-tda-offline.html']) {
  const p = await b.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto('file://' + new URL('../dist/' + f, import.meta.url).pathname); await p.waitForTimeout(2500); await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
  const waitFor = async (fn, ms = 120000) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(250); } };
  await waitFor(() => /Updated/.test(document.getElementById('status').textContent));
  await p.click('#secExport summary'); const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#secDiag')]);
  const path = await dl.path(), J = JSON.parse(readFileSync(path, 'utf8'));
  const R = J.results;
  chk(`${f}: diagnostic file ${dl.suggestedFilename()} (${(readFileSync(path).length / 1024).toFixed(0)} KB) with scenario, inputs, fields and per-range results`, J.kind === 'sonar-tda-diagnostic' && /^sonar-tda-diagnostic-v\d+-\d{12}\.json$/.test(dl.suggestedFilename()) && J.scenario && !J.scenario.error && R.TL.rows.length > 50 && ['TL', 'pd1', 'pd2', 'rl', 'rlb', 'echo'].every(k => Array.isArray(R.atTargetDepth[k])) && J.inputs.seabedAlongM.length > 100 && J.section.fHz > 0 && errs.length === 0);
  await p.evaluate(sc => window.__sonarTDA.applyScenario(JSON.stringify(sc)), J.scenario); await p.evaluate(S => { const st = window.__sonarTDA.state; st.view.quality = S.quality; st.view.rmax = S.rmaxM; window.__sonarTDA.recompute(); }, J.section);
  await p.waitForTimeout(800); await waitFor(() => /Updated/.test(document.getElementById('status').textContent));
  const N = await p.evaluate(() => window.__sonarTDA.diagData().results.atTargetDepth); let md = 0; for (const k of ['TL', 'pd2', 'rl', 'echo']) for (let j = 0; j < N[k].length; j++) if (N[k][j] != null && R.atTargetDepth[k][j] != null) md = Math.max(md, Math.abs(N[k][j] - R.atTargetDepth[k][j]));
  chk(`${f}: replaying the file's scenario gives the same numbers (max difference ${md.toFixed(2)})`, md < 0.05);
  console.log(f, dl.suggestedFilename(), (readFileSync(path).length / 1024).toFixed(0) + ' KB', 'keys', Object.keys(J).join(','), '| row keys', Object.keys(R.atTargetDepth || {}).slice(0, 14).join(','), '| reverb', !!(R.reverbRel && R.reverbRel.bottom), '| TL rows', R.TL.rows.length, 'x', R.TL.rows[0].length, '| scenario', !!(J.scenario && !J.scenario.error), '| status:', await p.textContent('#status'), '| errors', errs);
  await p.close();
}
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
