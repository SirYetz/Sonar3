// v86: load a Diagnostic data file (Section Export -> Diagnostic data) into the app, recompute, and compare with the numbers it recorded.
// Usage: node tools/replay_diag.mjs file.json [shotDir]   (uses the build named in the file: section or full)
// Prints the recorded vs recomputed results at the target depth (max differences) and saves a screenshot if shotDir is given.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const D = JSON.parse(readFileSync(process.argv[2], 'utf8')), shots = process.argv[3];
if (D.kind !== 'sonar-tda-diagnostic') { console.log('not a diagnostic file'); process.exit(1); }
const page = D.build === 'section' ? 'sonar-tda-section.html' : 'sonar-tda-offline.html';
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1500, height: 950 } }); p.on('pageerror', e => console.log('PAGE ERROR', String(e).slice(0, 200)));
await p.goto('file://' + new URL('../dist/' + page, import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
const waitFor = async (fn, ms = 300000) => { const t0 = Date.now(); for (;;) { const r = await p.evaluate(fn); if (r) return r; if (Date.now() - t0 > ms) return null; await p.waitForTimeout(250); } };
console.log(`file: app ${D.app} (${D.build}), generated ${D.generated}, view ${D.view}; now running ${page}`);
await p.evaluate(sc => window.__sonarTDA.applyScenario(JSON.stringify(sc)), D.scenario);
await p.evaluate(S => { const st = window.__sonarTDA.state; st.view.quality = S.quality; st.view.rmax = S.rmaxM; if (S.layer) st.view.layer = S.layer; window.__sonarTDA.recompute(); }, D.section);
await p.waitForTimeout(800); await waitFor(() => /Updated/.test(document.getElementById('status').textContent) && window.__sonarTDA.diagData().results);
const N = await p.evaluate(() => window.__sonarTDA.diagData());
console.log(`bearing ${D.section.bearingDeg} -> ${N.section.bearingDeg}; f ${D.section.fHz} -> ${N.section.fHz}; grid ${JSON.stringify(D.results.grid)} -> ${JSON.stringify(N.results.grid)}`);
const A = D.results.atTargetDepth || {}, B = N.results.atTargetDepth || {};
for (const k of Object.keys(A)) { if (!Array.isArray(A[k]) || !Array.isArray(B[k])) continue; let m = 0, at = 0; for (let j = 0; j < Math.min(A[k].length, B[k].length); j++) { if (A[k][j] == null || B[k][j] == null) continue; const d = Math.abs(A[k][j] - B[k][j]); if (d > m) { m = d; at = j; } } console.log(`  ${k.padEnd(6)} max |recorded - now| ${m.toFixed(1)} at bin ${at}`); }
if (shots) await p.screenshot({ path: `${shots}/replay.png` });
await b.close();
