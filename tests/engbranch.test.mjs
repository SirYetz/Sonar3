// Engagement branches (ui/engbranch.js, v70): clean, fork, delete, summaries; and the property the feature rests on: a branch forked at t replays its
// parent exactly up to t (deterministic engine) and differs only through the orders given from t on.
import { ebClean, ebFork, ebDelete, ebKey, ebSummary, ebBatchStats, EB_MAX } from '../src/ui/engbranch.js';
import { euRecorder, euFinal } from '../src/ui/engageui.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const o1 = { t: 600, unitId: 'esc1', kind: 'course', course: 90, speedKn: 10 }, o2 = { t: 3000, unitId: 'esc2', kind: 'course', course: 270, speedKn: 12 };
let br = ebClean(null, [o1, o2]);
ok('clean: nothing saved -> branch A active, holding the current orders', br.active === 'A' && br.list.length === 1 && br.list[0].orders.length === 2);
ok('clean: junk dropped (bad ids, duplicates, bad orders), A added, sorted, capped', (() => { const c = ebClean({ active: 'C', list: [{ id: 'C', forkT: 5, orders: [] }, { id: 'C', orders: [] }, { id: 'Z', orders: [] }, { id: 'B', forkT: -1, orders: 'x' }, 7] }, []); return c.list.map(b => b.id).join('') === 'AC' && c.active === 'C' && c.list[1].forkT === 5; })());
const f = ebFork(br, 2000);
ok('fork: new branch B, active, forked at t, keeps only orders given up to t', !f.error && f.br.active === 'B' && f.br.list.length === 2 && f.br.list[1].forkT === 2000 && f.br.list[1].orders.length === 1 && f.br.list[1].orders[0].t === 600 && f.br.list[0].orders.length === 2);
ok('fork: the parent is not changed (copies)', (f.br.list[1].orders[0].course = 45, br.list[0].orders[0].course === 90));
let full = { active: 'A', list: [{ id: 'A', forkT: 0, orders: [] }] }; for (let i = 1; i < EB_MAX; i++) full = ebFork(full, i * 100).br;
ok(`fork: at most ${EB_MAX} branches`, full.list.length === EB_MAX && !!ebFork(full, 1).error && full.list.map(b => b.id).join('') === 'ABCDEF');
const d = ebDelete(f.br, 'B');
ok('delete: removes it, A becomes active; A itself cannot be deleted', d.list.length === 1 && d.active === 'A' && ebDelete(d, 'A').list.length === 1);
ok('run key differs by orders', ebKey('k', [o1]) !== ebKey('k', [o1, o2]) && ebKey('k', []) === ebKey('k', []));
ok('batch stats: fractions and means', (() => { const s = ebBatchStats([{ winner: 'blue', hvuSunk: false, blueLost: 1 }, { winner: 'red', hvuSunk: true, blueLost: 2 }, { winner: 'draw', hvuSunk: false, blueLost: 0 }, { winner: 'blue', hvuSunk: false, blueLost: 1 }]); return s.n === 4 && s.blue === 0.5 && s.red === 0.25 && s.draw === 0.25 && s.hvuSunk === 0.25 && s.blueLostMean === 1; })());
ok('summary of a missing run is null', ebSummary(null) === null);
// determinism: branch = parent orders up to t + a new order at t; frames identical up to t, then the ordered unit differs
const A = euRecorder('convoy', 17, 'fast'); while (!A.done) A.step(50);
const tF = 3000, fo = { t: tF, unitId: 'esc1', kind: 'course', course: 180, speedKn: 20 };
const B = euRecorder('convoy', 17, 'fast', [fo]); while (!B.done) B.step(50);
const i = Math.floor(tF / 10), same = A.frames.slice(0, i).every((fr, k) => JSON.stringify(fr) === JSON.stringify(B.frames[k]));
const after = B.frames.slice(i + 30).some((fr, k) => { const a = A.frames[i + 30 + k]; if (!a) return true; const p = fr.platforms.find(q => q.id === 'esc1'), q = a.platforms.find(x => x.id === 'esc1'); return p && q && Math.hypot(p.x - q.x, p.y - q.y) > 500; });
ok('fork property: identical frames up to the fork time, then the ordered escort goes its own way', same && after, `${i} frames compared`);
const sA = ebSummary(euFinal(A)), sB = ebSummary(euFinal(B));
ok('summaries carry winner, cause, end time and torpedoes fired', sA && sB && ['blue', 'red', 'draw'].includes(sA.winner) && sA.endTime > 0 && Number.isFinite(sA.blueFired));
// saved with the scenario (ui/scenario.js, optional section, no version change)
{ const { serializeScenario, parseScenario } = await import('../src/ui/scenario.js'), { DEMO_SCENARIOS } = await import('../src/ui/demos.js'), { DEFAULT_AREA, DEFAULT_PLATFORMS } = await import('../src/sim/area.js');
  const clone = o => JSON.parse(JSON.stringify(o)), defaults = { sonar: {}, target: { depth: 150 }, ocean: {}, bathy: {}, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: 'own', targetId: 'tgt1', view: {}, planner: null };
  const st = parseScenario(JSON.stringify(DEMO_SCENARIOS[0].build()), defaults).state;
  st.engageBranches = f.br; st.engageOrders = f.br.list.find(q => q.id === 'B').orders;
  const back = parseScenario(serializeScenario(st, 'x'), defaults);
  ok('scenario file: branches saved and read back (active B, two branches, fork time)', back.state.engageBranches && back.state.engageBranches.active === 'B' && back.state.engageBranches.list.length === 2 && back.state.engageBranches.list[1].forkT === 2000);
  st.engageBranches = ebClean(null, []);
  ok('scenario file: a single branch A is not written', !('engageBranches' in JSON.parse(serializeScenario(st, 'x')).state) && parseScenario(serializeScenario(st, 'x'), defaults).state.engageBranches === null);
  const bad = JSON.parse(serializeScenario(st, 'x')); bad.state.engageBranches = 'nope';
  ok('scenario file: an invalid value is ignored with a warning', parseScenario(JSON.stringify(bad), defaults).warnings.some(w => /engageBranches/.test(w)));
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
