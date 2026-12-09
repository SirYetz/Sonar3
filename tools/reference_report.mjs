// Writes docs/VALIDATION_REPORT.md and the plots in docs/validation/*.png from the reference validation set (tools/refcases.mjs, the same
// cases and tolerances as tests/reference.test.mjs). Plots are drawn on a canvas in headless Chromium (Playwright, as the other browser checks).
// Usage: node tools/reference_report.mjs        (about 40 s; set NO_PLOTS=1 to skip the browser)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { runReferenceCases, RC_LIMITS } from './refcases.mjs';
import { modelSelfCheck } from '../src/physics/selfcheck.js';
const here = p => new URL(p, import.meta.url).pathname;
const DOCS = here('../docs/'), PLOTS = DOCS + 'validation/';
fs.mkdirSync(PLOTS, { recursive: true });
const t0 = Date.now();
const { cases, ms } = runReferenceCases({ log: c => console.log(`${c.pass ? 'PASS' : 'FAIL'} case ${c.id} (${c.ms} ms)`) });
const sc = modelSelfCheck();

// ---------- plots ----------
function drawPlot(spec) {
  const W = 760, H = 380, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  const L = 62, R = 16, T = 34, B = 46, cols = ['#1f6fb2', '#d1471f', '#2a8f4e', '#9b59b6', '#c98500', '#555555'];
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of spec.series) s.xs.forEach((x, i) => { const y = s.ys[i]; if (!Number.isFinite(y)) return; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
  const pad = (y1 - y0) * 0.05 || 1; y0 = Math.floor((y0 - pad) / 5) * 5; y1 = Math.ceil((y1 + pad) / 5) * 5;
  const X = x => L + (x - x0) / (x1 - x0) * (W - L - R), Y = y => (spec.invert ? T + (y - y0) / (y1 - y0) * (H - T - B) : H - B - (y - y0) / (y1 - y0) * (H - T - B));
  for (const b of spec.vbands || []) { g.fillStyle = 'rgba(201,133,0,.18)'; g.fillRect(X(b[0]), T, Math.max(2, X(b[1]) - X(b[0])), H - T - B); g.fillStyle = '#8a5a00'; g.font = '11px sans-serif'; g.fillText(b[2], X(b[0]) + 4, H - B - 6); }
  g.strokeStyle = '#e3e8ea'; g.lineWidth = 1; g.font = '11px sans-serif'; g.fillStyle = '#333';
  const nice = (a, b, n) => { const st = Math.pow(10, Math.floor(Math.log10((b - a) / n))), m = [1, 2, 5, 10].find(k => (b - a) / (k * st) <= n) * st; const out = []; for (let v = Math.ceil(a / m) * m; v <= b + 1e-9; v += m) out.push(+v.toFixed(6)); return out; };
  for (const v of nice(x0, x1, 8)) { g.beginPath(); g.moveTo(X(v), T); g.lineTo(X(v), H - B); g.stroke(); g.textAlign = 'center'; g.fillText(String(v), X(v), H - B + 14); }
  for (const v of nice(y0, y1, 6)) { g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(W - R, Y(v)); g.stroke(); g.textAlign = 'right'; g.fillText(String(v), L - 6, Y(v) + 4); }
  g.strokeStyle = '#333'; g.strokeRect(L, T, W - L - R, H - T - B);
  g.textAlign = 'center'; g.font = '12px sans-serif'; g.fillText(spec.x, (L + W - R) / 2, H - 10);
  g.save(); g.translate(14, (T + H - B) / 2); g.rotate(-Math.PI / 2); g.fillText(spec.y + (spec.invert ? ' (down = more loss)' : ''), 0, 0); g.restore();
  g.font = 'bold 13px sans-serif'; g.textAlign = 'left'; g.fillText(spec.title, L, 20);
  spec.series.forEach((s, k) => {
    g.strokeStyle = cols[k % cols.length]; g.lineWidth = s.thin ? 0.7 : 2; g.setLineDash(s.dash ? [7, 5] : s.dot ? [2, 4] : []); if (s.thin) g.globalAlpha = 0.45;
    g.beginPath(); let on = false; s.xs.forEach((x, i) => { const y = s.ys[i]; if (!Number.isFinite(y)) { on = false; return; } const py = Math.max(T, Math.min(H - B, Y(y))); if (on) g.lineTo(X(x), py); else { g.moveTo(X(x), py); on = true; } }); g.stroke();
    g.globalAlpha = 1; g.setLineDash([]);
    const lx = W - R - 230, ly = T + 14 + 16 * k; g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(lx - 4, ly - 11, 228, 15);
    g.strokeStyle = cols[k % cols.length]; g.lineWidth = 2; g.setLineDash(s.dash ? [7, 5] : s.dot ? [2, 4] : []); g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 24, ly - 4); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#222'; g.font = '11px sans-serif'; g.fillText(s.label, lx + 30, ly);
  });
  return cv.toDataURL('image/png');
}
const plots = cases.flatMap(c => c.plots || []);
if (!process.env.NO_PLOTS && plots.length) {
  let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
  const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.setContent('<!doctype html><html><body></body></html>');
  for (const spec of plots) {
    const thin = { ...spec, series: spec.series.map(s => ({ ...s, xs: Array.from(s.xs), ys: Array.from(s.ys) })) };
    const url = await p.evaluate(`(${drawPlot.toString()})(${JSON.stringify(thin)})`);
    fs.writeFileSync(PLOTS + spec.file, Buffer.from(url.split(',')[1], 'base64'));
  }
  await b.close();
}

// ---------- report ----------
const esc = t => String(t).replace(/\|/g, '\\|');
const tbl = (head, rows) => `| ${head.map(esc).join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map(r => `| ${r.map(esc).join(' | ')} |`).join('\n')}\n`;
const nPass = cases.reduce((a, c) => a + c.checks.filter(k => !k.infoOnly && k.pass).length, 0), nAll = cases.reduce((a, c) => a + c.checks.filter(k => !k.infoOnly).length, 0);
let md = `# Propagation model: reference validation report

Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by \`node tools/reference_report.mjs\` (model run time ${(ms / 1000).toFixed(0)} s). The same cases and tolerances run on every test run as \`tests/reference.test.mjs\`.
**Result: ${cases.every(c => c.pass) ? 'ALL CASES PASS' : 'SOME CASES FAIL'}** (${nPass} of ${nAll} checks).

What is tested: the app's own propagation engine, the one the Section view runs (\`src/physics/tl.js\` computeTL through \`src/physics/job.js\` computeFieldJob), at the Section's **Draft** quality (600 rays, the fast first pass) and **Standard** quality (1500 rays, the default final field). Each reference is computed independently in \`tools/refmodels.mjs\` (closed forms, an exact Pekeris normal-mode solver, Snell-law ray integrals, published absorption formulas); nothing in the references calls the app's ray tracer. No external model output (BELLHOP/KRAKEN) is used here: the earlier BELLHOP comparisons are in MODEL_CARD.md.

How to read it: a **[limit]** check does not claim agreement. It tests a documented limit of the model: that the limit is the size we say it is, and that the app warns about it. Display units: ranges in kiloyards (kyd; 1 kyd = 914.4 m), depths in metres. Where the literature gives km, both are shown.

## Summary

${tbl(['Case', 'Verdict', 'Key result', 'Tolerance'], cases.map(c => [`(${c.id}) ${c.title}`, c.pass ? 'PASS' : 'FAIL', c.model, c.tolerance]))}
## Known issues found by this set

${tbl(['Case', 'Issue', 'Size', 'Cause / status'], cases.filter(c => c.known).map(c => [`(${c.id})`, c.known.what, c.known.size, c.known.why]).concat([['(c)', 'FIXED in v63: beam tails outside the water were lost', 'before the fix, TL in 100 m water drifted too high with range: +1.1 dB at 21.9 kyd (Standard), +2.2 dB (Draft), growing with range; near-surface and near-seabed cells up to ~3 dB too quiet', 'tl.js now folds the part of each beam above the surface / below the seabed back into the water with that boundary\'s reflection loss (method of images). After the fix the Pekeris error is 0.4 dB at every range and the same for Draft, Standard and Fine. opts.foldBeams === false gives the old deposit. Since v65 the fix is on everywhere: the Section (computeFieldJob), Engagement and Planner full physics (engagePhysics.js). The BELLHOP numbers in MODEL_CARD.md predate this change (BELLHOP was not available to re-run).']]))}
`;
for (const c of cases) {
  md += `\n## (${c.id}) ${c.title}: ${c.pass ? 'PASS' : 'FAIL'}\n\n**Setup.** ${c.setup}\n\n**Reference.** ${c.reference}\n\n**Model result.** ${c.model}\n\n**Tolerance.** ${c.tolerance}\n\n`;
  md += tbl(['Check', 'Result', 'Numbers'], c.checks.map(k => [(k.limit ? '[limit] ' : '') + k.name, k.infoOnly ? 'info' : k.pass ? 'PASS' : 'FAIL', k.info || '']));
  for (const t of c.tables || []) md += '\n' + tbl(t.head, t.rows);
  for (const p of c.plots || []) md += `\n![${p.title}](validation/${p.file})\n`;
  md += `\n**What this means for the operator.** ${c.meaning}\n`;
}
md += `
## Assumptions and limits by acoustics mode

${tbl(['Acoustics mode', 'Valid frequencies and geometries', 'What it does not do', 'Cases'], RC_LIMITS)}
General: 2-D range-depth along one bearing (no out-of-plane refraction or diffraction round a seamount); incoherent intensity (average levels, not interference fringes; single points scatter by about 3 dB median, 9 dB p90 against a coherent solution, case c); shadow zones are a fixed floor 30 dB below spherical spreading; sea surface flat except for a coherent roughness loss; seabed a fluid half-space (no shear, no layering). The Section's **Model validity** card states these per scene; v63 adds a surface-duct cutoff warning (case e).

## Startup self-check (both builds)

On every page load (full app and Section edition) \`src/physics/selfcheck.js\` runs four fixed cases in a few milliseconds and shows "✓ self-check" after the status line (details on hover, and a line in the About box), or a red "Model self-check FAILED" warning. It catches a browser or build that computes differently. Node result now: ${sc.ok ? 'passed' : 'FAILED'} in ${sc.ms.toFixed(1)} ms.

${tbl(['Check', 'Value', 'Reference', 'Tolerance'], sc.checks.map(c => [c.name, String(+c.got.toPrecision(9)), String(+c.want.toPrecision(9)), String(+c.tol.toPrecision(2))]))}
## Rerun

\`node tests/reference.test.mjs\` (PASS/FAIL, about 40 s) and \`node tools/reference_report.mjs\` (this report and its plots).
`;
fs.writeFileSync(DOCS + 'VALIDATION_REPORT.md', md);
console.log(`wrote docs/VALIDATION_REPORT.md and ${plots.length} plots in ${((Date.now() - t0) / 1000).toFixed(0)} s; ${cases.every(c => c.pass) ? 'ALL PASS' : 'FAIL'}`);
