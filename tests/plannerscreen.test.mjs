// Planner v2, screen an HVU in transit (src/sim/plannerScreen.js; contract docs/PLANNER_V2_CONTRACT.md): contract shape, determinism (Node and
// the built planner worker), common random numbers, recommended >= current on the confirmation trials (convoy demo), constraint respect,
// ablation reasons, blind-spot classification on crafted evidence, the engine overlay (EMCON, helicopter screen), apply-plan round trip, brief.
// Small trial counts keep it to about a minute (run `node build.mjs` first for the worker part).
import fs from 'node:fs';
import vm from 'node:vm';
import { pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, pscPlanFromState, pscCheckPlan, pscRepairPlan, pscTrialSpec, pscRunTrial, pscContext, pscTrialScenario, pscClassifyBlindspots, pscAssignFreqs, PSC_DISCLAIMER } from '../src/sim/plannerScreen.js';
import { runEngagement } from '../src/sim/engage.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o));
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
const state = parseScenario(JSON.stringify(DEMO_SCENARIOS.find(d => d.key === 'convoy').build()), defaults).state;
const T = { search: 3, searchBudget: 9, confirm: 6, ablate: 3, extra: 2, full: 0, finalists: 1, reasons: 3, sens: 2 };
// maxStationNm 9: the demo's current stations (8.5 nm) are then feasible, so the status-quo guard applies (an infeasible current may beat every feasible plan)
const problem0 = pscDefaultProblem(state), problem = { ...problem0, constraints: { ...problem0.constraints, maxStationNm: 9 }, effort: 'quick', seed: 7 };
const isP = v => typeof v === 'number' && v >= 0 && v <= 1;

// problem
ok('default problem: HVU, force, transit from the convoy demo', problem.hvuId === 'hvu' && problem.forceIds.join() === 'own,dd2,ff3,h1' && problem.transit.speedKn === 14 && problem.threat.classes.join() === 'submarineNuclear');
{ const v = pscValidateProblem({ hvuId: 'tgt1', forceIds: ['own', 'zzz'], constraints: { minSepNm: 5, maxStationNm: 2 }, effort: 'silly' }, state);
  ok('validate: bad HVU, unknown force unit, max < minSep, bad effort fixed with warnings', v.problem.hvuId === 'hvu' && v.problem.forceIds.join() === 'own' && v.problem.constraints.maxStationNm === 5 && v.problem.effort === 'balanced' && v.warnings.length >= 3, v.warnings.join(' | ')); }

// CRN: trial specs depend on (seed, set, index) only, never on the plan; sets are disjoint
{ const a = pscTrialSpec(problem, 'search', 3, 40, 3), b = pscTrialSpec(problem, 'search', 3, 40, 3), c = pscTrialSpec(problem, 'confirm', 3, 40, 3);
  ok('CRN: same trial spec for the same set and index; different set, different seed', JSON.stringify(a) === JSON.stringify(b) && a.seed !== c.seed); }
const ctx = pscContext(state, pscValidateProblem(problem, state).problem);
{ const spec = pscTrialSpec(ctx.problem, 'search', 1, ctx.layer0, ctx.ss0), r1 = pscRunTrial(ctx, ctx.current, spec), r2 = pscRunTrial(ctx, clone(ctx.current), spec);
  ok('CRN: the same plan on the same trial gives the identical result', JSON.stringify(r1) === JSON.stringify(r2));
  const S1 = pscTrialScenario(ctx, ctx.current, spec), alt = pscRepairPlan(ctx.current, ctx.problem), S2 = pscTrialScenario(ctx, alt, spec);
  const thr = S => JSON.stringify([S.script.find(e => e.do === 'placeThreat'), S.env, S.platforms.filter(p => p.side === 'red').map(p => [p.cls, p.depthM])]);
  ok('CRN: two different plans face the identical threat and environment in a trial', thr(S1) === thr(S2)); }

// engine overlay: EMCON passive -> no transmissions at all; helicopter screen pattern launches without any contact
{ const spec = pscTrialSpec(ctx.problem, 'search', 2, ctx.layer0, ctx.ss0), act = clone(ctx.current); for (const u of act.units) for (const s of u.sensors) if (s.kind === 'hull' || s.kind === 'vds' || s.kind === 'dip') s.mode = 'active';
  const ra = runEngagement(pscTrialScenario(ctx, pscAssignFreqs(act), spec), spec.seed, { physics: 'fast', snapEvery: Infinity });
  const ctxP = pscContext(state, pscValidateProblem({ ...problem, constraints: { ...problem.constraints, emcon: 'passive' } }, state).problem);
  const rp = runEngagement(pscTrialScenario(ctxP, act, spec), spec.seed, { physics: 'fast', snapEvery: Infinity });
  ok('overlay: active plan pings; EMCON passive never transmits (ships, dips, buoys)', ra.stats.blue.pings > 0 && rp.stats.blue.pings === 0, `${ra.stats.blue.pings} / ${rp.stats.blue.pings}`);
  const hp = clone(ctx.current); hp.units.find(u => u.helo).helo = { pattern: 'dip-ahead', intervalMin: 15 }; spec.subs[0].rangeNm = 60; spec.subs[0].relBrgDeg = 180;
  const rh = runEngagement(pscTrialScenario(ctx, hp, { ...spec, endS: 3600 }), spec.seed, { physics: 'fast', snapEvery: Infinity });
  ok('overlay: helicopter flies its screen pattern with no threat held', rh.events.some(e => /planned screen/.test(e.text))); }

// assessment
const A = pscAssess(state, problem, { trials: { confirm: 6 } });
const shapeA = a => isP(a.hvu.pSurvive) && isP(a.hvu.lo) && isP(a.hvu.hi) && a.hvu.lo <= a.hvu.pSurvive && a.hvu.pSurvive <= a.hvu.hi && Number.isInteger(a.hvu.n) && isP(a.escorts.pAllSurvive) && a.escorts.expectedLost >= 0 && isP(a.escorts.lo) && isP(a.escorts.hi)
  && ['green', 'amber', 'red'].includes(a.light) && a.sectors.length === 12 && a.sectors.every(s => typeof s.fromDeg === 'number' && typeof s.toDeg === 'number' && isP(s.attackShare) && isP(s.detectShare) && typeof s.text === 'string')
  && a.depthBands.length === 3 && a.depthBands.every(b => ['above layer', 'below layer', 'deep'].includes(b.band) && isP(b.attackShare)) && Array.isArray(a.blindspots) && a.blindspots.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind) && b.sector && typeof b.text === 'string')
  && Array.isArray(a.attacks) && a.attacks.every(q => typeof q.relBrgDeg === 'number' && typeof q.rangeKyd === 'number' && typeof q.depthM === 'number' && typeof q.outcome === 'string');
ok('assessment: contract shape', shapeA(A), JSON.stringify(A.hvu));
ok('assessment: light follows the thresholds', A.light === (A.hvu.pSurvive >= 0.9 ? 'green' : A.hvu.pSurvive < 0.7 ? 'red' : 'amber'));

// optimisation
let progressN = 0;
const R = pscOptimise(state, problem, { trials: T, onProgress: () => progressN++ });
ok('result: contract shape', shapeA(R.current) && shapeA(R.recommended.assessment) && Array.isArray(R.recommended.plan.units) && Array.isArray(R.recommended.plan.phases) && Array.isArray(R.alternatives) && R.alternatives.every(a => typeof a.label === 'string' && a.plan && shapeA(a.assessment))
  && typeof R.headline === 'string' && R.headline.length > 10 && Array.isArray(R.reasons) && R.reasons.every(q => typeof q.text === 'string' && typeof q.deltaHvu === 'number' && typeof q.deltaEscort === 'number' && Array.isArray(q.unitIds) && ['station', 'sensor', 'helo', 'emcon', 'phase'].includes(q.kind))
  && Array.isArray(R.residual) && R.residual.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind)) && R.constraintCosts.every(q => typeof q.constraint === 'string' && typeof q.text === 'string' && typeof q.deltaHvu === 'number')
  && R.sensitivity.every(q => typeof q.assumption === 'string' && typeof q.text === 'string' && isP(q.hvu)) && typeof R.confidence === 'string' && R.trials.search === 3 && R.trials.confirm === 6 && typeof R.runtimeMs === 'number' && R.disclaimer === PSC_DISCLAIMER);
ok('result: plan units carry station / sensors / helo per contract', R.recommended.plan.units.every(u => (u.station === null || (typeof u.station.relBrgDeg === 'number' && typeof u.station.rangeNm === 'number')) && u.sensors.every(s => typeof s.kind === 'string' && ['passive', 'active'].includes(s.mode) && typeof s.depthM === 'number' && typeof s.freqHz === 'number') && (u.helo === null || ['dip-ahead', 'dip-flank', 'buoy-barrier', 'reserve'].includes(u.helo.pattern))));
ok('result: progress reported', progressN > 5);
ok('convoy demo: recommended >= current on the confirmation trials (HVU survival)', R.recommended.assessment.hvu.pSurvive >= R.current.hvu.pSurvive, `${R.recommended.assessment.hvu.pSurvive} vs ${R.current.hvu.pSurvive}`);
ok('result: current assessment equals pscAssess on the same confirmation seeds', JSON.stringify(R.current.hvu) === JSON.stringify(A.hvu));
ok('result: recommended plan meets the constraints', pscCheckPlan(R.recommended.plan, R.problem).length === 0, pscCheckPlan(R.recommended.plan, R.problem).join('; '));
ok('reasons: sorted by effect, at most 6, bounded deltas, units exist', R.reasons.length <= 6 && R.reasons.every((q, i) => i === 0 || R.reasons[i - 1].deltaHvu >= q.deltaHvu - 1e-9) && R.reasons.every(q => Math.abs(q.deltaHvu) <= 1 && q.unitIds.every(id => R.recommended.plan.units.some(u => u.id === id))));
ok('reasons: ablation sum and total improvement agree within 1 (interactions allowed)', Number.isFinite(R.reasonsCheck.sumDeltaHvu) && Math.abs(R.reasonsCheck.sumDeltaHvu - R.reasonsCheck.totalDeltaHvu) <= 1, JSON.stringify(R.reasonsCheck));
const B = pscBriefText(R);
ok('brief: BLUF, disposition table, residual risks, constraints, sensitivity, assumptions, disclaimer', ['## BLUF', '| Unit | Station | Sensors | Why |', '## Residual risks', "## Constraints' cost", '## Sensitivity', '## Assumptions', PSC_DISCLAIMER].every(k => B.includes(k)));

// determinism: again in Node, and in the built planner worker
{ const strip = r => JSON.stringify({ ...r, runtimeMs: 0 });
  const SRC = new URL('../dist/planner-worker.js', import.meta.url);
  if (!fs.existsSync(SRC)) ok('worker bundle exists (node build.mjs)', false);
  else {
    const out = [], self = { postMessage: m => out.push(structuredClone(m)) }, sandbox = { self, setTimeout, clearTimeout, console, performance, structuredClone };
    vm.createContext(sandbox); vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox);
    self.onmessage({ data: structuredClone({ type: 'psc-start', id: 9, kind: 'optimise', state, problem, opts: { trials: T } }) });
    for (let i = 0; i < 2000 && !out.some(m => m.type === 'psc-result' || m.type === 'psc-error'); i++) await new Promise(r => setTimeout(r, 20));
    const m = out.find(q => q.type === 'psc-result'), e = out.find(q => q.type === 'psc-error');
    ok('worker: psc-started, progress and result messages', out[0].type === 'psc-started' && out.some(q => q.type === 'psc-progress') && !!m, e ? e.error.slice(0, 300) : '');
    ok('determinism: the worker (an independent re-run) gives the identical Result to Node (except runtimeMs)', m && strip(m.result) === strip(R));
    const out2 = []; self.postMessage = q => out2.push(structuredClone(q));
    self.onmessage({ data: { type: 'psc-start', id: 10, kind: 'optimise', state, problem, opts: { trials: T } } });
    await new Promise(r => setTimeout(r, 300)); self.onmessage({ data: { type: 'psc-cancel', id: 10 } });
    for (let i = 0; i < 3000 && !out2.some(q => q.type === 'psc-result' || q.type === 'psc-error'); i++) await new Promise(r => setTimeout(r, 20));
    const m2 = out2.find(q => q.type === 'psc-result');
    ok('worker: cancel stops the search and still returns a Result', m2 && m2.result.stopped === true && m2.result.trials.total < R.trials.total, m2 ? `${m2.result.trials.total} < ${R.trials.total}` : JSON.stringify(out2.find(q => q.type === 'psc-error') || {}).slice(0, 200));
  }
}

// constraints: EMCON passive, tighter stations
{ const p2 = { ...problem, constraints: { ...problem.constraints, emcon: 'passive', maxStationNm: 5, minSepNm: 2 } };
  const R3 = pscOptimise(state, p2, { trials: { ...T, confirm: 4, searchBudget: 6, ablate: 2, reasons: 2, sens: 1, extra: 1 } }), units = [R3.recommended.plan, ...R3.alternatives.map(a => a.plan)].flatMap(p => p.units);
  ok('constraints: EMCON passive => no active sensor in any offered plan', units.every(u => u.sensors.every(s => s.mode === 'passive')));
  ok('constraints: maxStation and minSep respected, one escort inside torpedo defence', pscCheckPlan(R3.recommended.plan, R3.problem).length === 0 && units.filter(u => u.station).every(u => u.station.rangeNm <= 5 + 1e-9), pscCheckPlan(R3.recommended.plan, R3.problem).join('; '));
  ok('constraints: the EMCON cost is reported', R3.constraintCosts.some(q => q.constraint === 'emcon')); }
{ const bad = clone(ctx.current); bad.units.forEach(u => { if (u.station) u.station = { relBrgDeg: 0, rangeNm: 12 }; });
  const rp = pscRepairPlan(bad, ctx.problem);
  ok('repair: stacked, too-distant stations become a feasible plan', pscCheckPlan(bad, ctx.problem).length > 0 && pscCheckPlan(rp, ctx.problem).length === 0, pscCheckPlan(rp, ctx.problem).join('; '));
  const act = clone(rp); act.units.forEach(u => u.sensors.forEach(s => { if (s.kind === 'vds') s.mode = 'active'; })); pscAssignFreqs(act);
  const f = act.units.flatMap(u => u.sensors.filter(s => s.kind === 'vds' && s.mode === 'active').map(s => s.freqHz));
  ok('frequency rule: active VDS centre frequencies at least 15 % apart', f.length >= 2 && f.every((a, i) => f.every((b, j) => i === j || Math.abs(a - b) >= 0.149 * 1000))); }

// blind spots on crafted evidence
{ const c = { sector: { fromDeg: 165, toDeg: 195 }, depthBand: 'below layer', share: 0.5, cells: [6], count: 10 };
  const nil = () => 0.4, lo = () => 0.1;
  const [k1] = pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [{ label: 'ring', rate: nil, hvu: 0.7 }], assets: [{ label: 'one more helicopter', rate: lo, recRateExtra: nil, hvu: 0.85, hvuBase: 0.7 }] });
  ok('blind spot: no helicopter, below-layer stern approach, a helicopter closes it => needs-assets naming the helicopter', k1.kind === 'needs-assets' && /helicopter/.test(k1.asset) && /helicopter/.test(k1.fix), k1.text);
  const [k2] = pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [{ label: 'ring', rate: () => 0.35, hvu: 0.72 }], assets: [{ label: 'one more helicopter', rate: () => 0.38, recRateExtra: nil, hvu: 0.7, hvuBase: 0.7 }] });
  ok('blind spot: nothing helps => environment, flagged unmitigable, no fix', k2.kind === 'environment' && k2.fix === null && /UNMITIGABLE/.test(k2.text));
  const [k3] = pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [{ label: 'stern guard', rate: lo, hvu: 0.68 }], assets: [] });
  ok('blind spot: another arrangement halves it at similar HVU survival => closable', k3.kind === 'closable' && /stern guard/.test(k3.text)); }
{ const c = { sector: { fromDeg: 165, toDeg: 195 }, depthBand: 'below layer', share: 0.5, cells: [6], count: 10 }, nil = () => 0.4, lo = () => 0.1;
  const ks = [pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [], assets: [{ label: 'one more helicopter', rate: lo, recRateExtra: nil, hvu: 0.85, hvuBase: 0.7 }] })[0], pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [], assets: [] })[0], pscClassifyBlindspots([c], { recRate: nil, recHvu: 0.7, alts: [{ label: 'stern guard', rate: lo, hvu: 0.68 }], assets: [] })[0]];
  const oneSentence = t => typeof t === 'string' && t.endsWith('.') && !/\.\s+\S/.test(t.slice(0, -1).replace(/\d\.\d/g, ''));
  ok('v57 blind spots: text is one short sentence for the card, the long explanation is in detail', ks.every(k => oneSentence(k.text) && typeof k.detail === 'string' && k.detail.length > k.text.length + 20 && k.text.length <= 140), ks.map(k => k.text).join(' | '));
  ok('v57 blind spots: the result residual and the brief use the same split', R.residual.every(b => oneSentence(b.text) && typeof b.detail === 'string') && R.residual.every(b => B.includes(b.detail)), R.residual.map(b => b.text).join(' | ')); }
{ const rh = R.recommended.assessment.hvu.pSurvive, pc = v => `${Math.round(v * 100)} %`;
  ok('v57 sensitivity: every line starts from the recommended HVU figure and says it is a paired change', R.sensitivity.length > 0 && R.sensitivity.every(q => q.base === rh && q.text.includes(`HVU survival ${pc(rh)} ->`) && /paired trials/.test(q.text) && isP(q.hvu)), R.sensitivity.map(q => q.text).join(' | '));
  ok('v57 constraint costs: quoted against the recommended figure too', R.constraintCosts.every(q => q.text.includes(pc(rh)))); }
ok('v57 alternatives: with one finalist (Quick) an alternative is still offered (a searched-only one is labelled so)', R.alternatives.length >= 1 && R.alternatives.every(a => a.plan && a.assessment && (!a.searchOnly || /search trials only/.test(a.label))) && R.alternatives.every(a => JSON.stringify(a.plan.units) !== JSON.stringify(R.recommended.plan.units)), R.alternatives.map(a => a.label).join(' | '));
{ const R2 = pscOptimise(state, problem, { trials: T });
  ok('v57 determinism: the same problem and seed give the identical Result again (alternatives and sensitivity included)', JSON.stringify({ ...R2, runtimeMs: 0 }) === JSON.stringify({ ...R, runtimeMs: 0 }) && R2.trials.total === R.trials.total); }

// apply plan: pure, round trip
{ const before = JSON.stringify(state), ap = pscApplyPlan(state, R.recommended.plan), st2 = { ...state, platforms: ap.platforms };
  ok('apply: pure (input state unchanged), notes and orders given', JSON.stringify(state) === before && ap.notes.length > 0 && ap.orders.length === R.recommended.plan.units.filter(u => u.station).length);
  const back = pscPlanFromState(st2, R.problem), norm = p => JSON.stringify(p.units.map(u => [u.id, u.station && [Math.round(u.station.relBrgDeg), u.station.rangeNm], u.sensors.map(s => [s.kind, s.mode, s.kind === 'hull' ? 0 : s.depthM]), u.helo && [u.helo.pattern, u.helo.intervalMin]]));
  ok('apply: round trip (stations, sensor depths, modes, helicopter pattern)', norm(back) === norm(R.recommended.plan), norm(back) + ' vs ' + norm(R.recommended.plan));
  const h = ap.platforms.find(p => p.id === 'hvu'), u = R.recommended.plan.units.find(q => q.station), p = ap.platforms.find(q => q.id === u.id);
  ok('apply: escort placed on its station relative to the HVU and the transit course', Math.abs(Math.hypot(p.x - h.x, p.y - h.y) / 1852 - u.station.rangeNm) < 0.01); }

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
