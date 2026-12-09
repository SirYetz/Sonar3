// Reference validation set for the propagation model (v63): closed-form and semi-analytic references (free field, Lloyd mirror, Pekeris normal
// modes, Munk convergence zone, surface-duct cutoff, reciprocity with a front and terrain, seabed ordering, band average). Cases and tolerances:
// tools/refcases.mjs; references: tools/refmodels.mjs; readable report: `node tools/reference_report.mjs` -> docs/VALIDATION_REPORT.md.
// Checks marked [limit] test a DOCUMENTED model limit (what the model cannot do, and that the app says so) rather than agreement.
import { runReferenceCases } from '../tools/refcases.mjs';
import { modelSelfCheck } from '../src/physics/selfcheck.js';
let pass = 0, fail = 0;
const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); if (c) pass++; else fail++; };
const { ms } = runReferenceCases({ log: c => {
  for (const k of c.checks) { if (k.infoOnly) { console.log(`INFO (${c.id}) ${k.name}  ${k.info || ''}`); continue; } ok(`(${c.id}) ${k.limit ? '[limit] ' : ''}${k.name}`, k.pass, k.info || ''); }
  console.log(`INFO (${c.id}) ${c.ms} ms`);
} });
const sc = modelSelfCheck();
ok('Startup self-check passes in Node and its four checks agree with their references', sc.ok && sc.checks.length === 4, sc.checks.map(c => `${c.name}: ${c.got}`).join('; '));
console.log(`INFO total ${(ms / 1000).toFixed(1)} s`);
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
