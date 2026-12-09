// Planner worker bundle (dist/planner-worker.js, run `node build.mjs` first): parses, carries the Planner engines and the psc-* protocol of
// src/worker/plannerglue.js, and no longer carries the classic planner (removed in v61): its 'start' message gets no reply.
// Determinism of worker runs against Node is checked per mission in tests/plannerscreen|barrier|area|prosecute.test.mjs.
import fs from 'node:fs';
import vm from 'node:vm';

let pass = 0, fail = 0; const ok = (n, c, info = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (info ? '  ' + info : '')); if (c) pass++; else fail++; };
const SRC = new URL('../dist/planner-worker.js', import.meta.url);
if (!fs.existsSync(SRC)) { console.log('FAIL planner worker bundle exists (run node build.mjs first)'); console.log('0 pass, 1 fail'); process.exit(1); }
const code = fs.readFileSync(SRC, 'utf8');
ok('Worker bundle: no </script and parses', !code.includes('</script') && (() => { try { new vm.Script(code); return true; } catch { return false; } })());
ok('Worker bundle carries the Planner engines and the psc-* protocol', ['pscRunGen', 'pbrRunGen', 'parRunGen', 'pprRunGen', "'psc-start'"].every(k => code.includes(k)));
ok('Worker bundle has no classic planner left', !/plnCreateRun|plnRunPlanner|plnUiDynHooks|plnBuildPlan|createPlannerUI/.test(code));
const out = [], self = { postMessage: m => out.push(structuredClone(m)) };
const sandbox = { self, setTimeout, clearTimeout, console, performance, structuredClone };
vm.createContext(sandbox); vm.runInContext(code, sandbox, { filename: 'planner-worker.js' });
self.onmessage({ data: { type: 'start', id: 1, problem: {}, opts: {} } }); self.onmessage({ data: { type: 'cancel', id: 1 } }); self.onmessage({ data: null });
await new Promise(r => setTimeout(r, 50));
ok('A classic "start" message (old page) is ignored: no reply, no error', out.length === 0, JSON.stringify(out));
self.onmessage({ data: { type: 'psc-cancel', id: 9 } }); await new Promise(r => setTimeout(r, 20));
ok('psc-cancel of an unknown job is harmless', out.length === 0);
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
