// Planner v2, Barrier mission (src/sim/plannerBarrier.js through the psc* entry points with mission 'barrier'): default problem and line,
// validation, common random numbers, the transit doctrine (the submarine crosses, the barrier detects), patrols and dip line in the engine,
// constraint repair, the optimisation (contract shape, recommended >= current on the confirmation trials, reasons, blind spots), gap
// classification on crafted evidence, apply round trip with "Play it out" pass-through, brief, the built planner worker, and no-plan identity.
// Small trial counts keep it to about a minute (run `node build.mjs` first for the worker part).
import fs from 'node:fs';
import vm from 'node:vm';
import { pbrDefaultProblem, pbrDefaultLine, pbrValidateProblem, pbrContext, pbrTrialSpec, pbrRunTrial, pbrTrialScenario, pbrPatrolPoints, pbrCheckPlan, pbrRepairPlan, pbrClassifyBlindspots, pbrGeom, pbrCoords, pbrAssessmentOf, PBR_EFFORT } from '../src/sim/plannerBarrier.js';
import { pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, pscPlanFromState, PSC_DISCLAIMER } from '../src/sim/plannerScreen.js';
import { runEngagement } from '../src/sim/engage.js';
import { engBuiltinScenarios } from '../src/sim/engageScenarios.js';
import { efsScenarioFromState } from '../src/sim/engageFromScenario.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { p2CleanSection } from '../src/ui/planner2.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), NM = 1852;
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
const doc = DEMO_SCENARIOS.find(d => d.key === 'gap').build(), parsed = parseScenario(JSON.stringify(doc), defaults), state = parsed.state;
const isP = v => typeof v === 'number' && v >= 0 && v <= 1;

// demo and problem
ok('gap demo: version 11 document loads without warnings, with a barrier planner2 section', doc.version === 11 && parsed.warnings.length === 0 && state.planner2 && state.planner2.problem.mission === 'barrier', parsed.warnings.join(' | '));
const prob0 = state.planner2.problem, problem = { ...prob0, effort: 'quick', seed: 3 };
ok('demo line: 20 nm gap, threat from the south (right of A->B)', Math.abs(pbrGeom(prob0.line).L / NM - 20) < 0.01 && prob0.threat.from === 'right' && Math.round(pbrGeom(prob0.line).nBrg) === 180);
{ const d = pscDefaultProblem(state, 'barrier');
  ok('default problem via psc entry: mission barrier, force = blue warships and aircraft, no HVU, line through the force', d.mission === 'barrier' && d.hvuId === null && d.forceIds.join() === 'own,ff2,h1' && d.line && d.line.source === 'auto' && pbrGeom(d.line).L >= 20 * NM - 1); }
{ const L = pbrDefaultLine({ platforms: [{ id: 's', side: 'blue', kind: 'surface', cls: 'frigate', x: 0, y: 0 }, { id: 'r', side: 'red', kind: 'submarine', cls: 'submarineDiesel', x: 0, y: -20 * NM }] }), G = pbrGeom(L);
  ok('default line is square to the threat axis (east-west for a submarine to the south)', Math.abs(L.a.y) < 20 && Math.abs(L.b.y) < 20 && Math.abs(G.L / NM - 20) < 0.1); }
{ const v = pscValidateProblem({ mission: 'barrier', forceIds: ['own', 'tgt1', 'zzz'], line: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }, threat: { speedKn: [9, 3], from: 'up' }, effort: 'silly' }, state);
  ok('validate: too-short line, red/unknown force units, reversed speed range, bad side and effort fixed with warnings', v.problem.forceIds.join() === 'own' && pbrGeom(v.problem.line).L > 2 * NM && v.problem.threat.speedKn.join() === '3,9' && v.problem.effort === 'balanced' && v.warnings.length >= 2, v.warnings.join(' | ')); }

// CRN and trial mechanics
const ctx = pbrContext(state, pbrValidateProblem(problem, state).problem);
{ const a = pbrTrialSpec(ctx.problem, 'search', 2, 40, 2), b = pbrTrialSpec(ctx.problem, 'search', 2, 40, 2), c = pbrTrialSpec(ctx.problem, 'confirm', 2, 40, 2);
  ok('CRN: same trial spec for the same set and index; another set, another seed', JSON.stringify(a) === JSON.stringify(b) && a.seed !== c.seed);
  ok('trial spec: one submarine from the threat side, speed and depth within the spread', a.subs.length === 1 && a.subs[0].side === 1 && a.subs[0].speedKn >= 3 && a.subs[0].speedKn <= 7 && a.subs[0].depthM >= 80 && a.subs[0].depthM <= 260); }
const spec = pbrTrialSpec(ctx.problem, 'search', 1, ctx.layer0, ctx.ss0);
{ const r1 = pbrRunTrial(ctx, ctx.current, spec), r2 = pbrRunTrial(ctx, clone(ctx.current), spec);
  ok('CRN: the same plan on the same trial gives the identical result', JSON.stringify(r1) === JSON.stringify(r2));
  const thr = S => JSON.stringify(S.platforms.filter(p => p.side === 'red').map(p => [p.x, p.y, p.depthM, p.transit, p.radiatedDB]).concat([S.env]));
  const alt = pbrRepairPlan({ ...ctx.current, units: ctx.current.units.map(u => (u.helo ? u : { ...u, patrol: { pattern: 'station', f0: 0.5, f1: 0.5, offNm: 0 } })) }, ctx.problem);
  ok('CRN: two different plans face the identical submarine and environment', thr(pbrTrialScenario(ctx, ctx.current, spec)) === thr(pbrTrialScenario(ctx, alt, spec))); }
// the transit doctrine: an unopposed submarine crosses the line toward its goal
{ const S = pbrTrialScenario(ctx, ctx.current, spec); S.platforms = S.platforms.filter(p => p.side === 'red' || p.id === 'ff2'); const f2 = S.platforms.find(p => p.id === 'ff2'); f2.x = 40 * NM; f2.y = 40 * NM; f2.sensors = ['hull'];
  const r = runEngagement(S, spec.seed, { physics: 'fast', snapEvery: 300 }), sub = r.timeline[r.timeline.length - 1].platforms.find(p => p.side === 'red'), G = pbrGeom(ctx.problem.line);
  ok('transit doctrine: an unopposed submarine crosses from the south to the north side of the line', pbrCoords(G, sub.x, sub.y).d < -2 * NM && r.timeline.some(f => f.platforms.some(p => p.side === 'red' && p.state === 'transit')), JSON.stringify(pbrCoords(G, sub.x, sub.y))); }
// patrols and the dip line in the engine
{ const G = pbrGeom(ctx.problem.line), pts = pbrPatrolPoints(G, { pattern: 'sprint-drift', f0: 0.2, f1: 0.6, offNm: 1 }), st = pbrPatrolPoints(G, { pattern: 'station', f0: 0.5, f1: 0.5, offNm: 0 });
  ok('patrol points: sprint-and-drift alternates 18 and 4 kn along its segment; station is a 2 nm leg at 5 kn', pts.length >= 4 && pts.some(q => q.speedKn === 18) && pts.some(q => q.speedKn === 4) && pts.every(q => { const c = pbrCoords(G, q.x, q.y); return c.f > 0.19 && c.f < 0.61 && Math.abs(c.d - NM) < 1; }) && st.length === 2 && Math.abs(Math.hypot(st[1].x - st[0].x, st[1].y - st[0].y) - 2 * NM) < 1 && st.every(q => q.speedKn === 5));
  const plan = clone(ctx.current); plan.units.find(u => u.id === 'own').patrol = { pattern: 'racetrack', f0: 0.1, f1: 0.5, offNm: 0 }; plan.units.find(u => u.helo).helo = { pattern: 'dip-line', f0: 0, f1: 1, intervalMin: 15 };
  const far = { ...spec, subs: [{ ...spec.subs[0], startNm: 60 }], endS: 7200 }, r = runEngagement(pbrTrialScenario(ctx, plan, far), far.seed, { physics: 'fast', snapEvery: 300 });
  const fr = r.timeline.map(f => f.platforms.find(p => p.id === 'own')), k = fr.findIndex(p => p && p.state === 'sau'), own = fr.slice(0, k < 0 ? fr.length : k).filter(Boolean).map(p => pbrCoords(G, p.x, p.y));
  ok('engine: a ship on a racetrack flies its segment of the line (before any SAU detachment); the helicopter flies the dip line with no contact', own.length >= 2 && own.every(c => c.f > 0.05 && c.f < 0.55 && Math.abs(c.d) < 1.5 * NM) && r.events.some(e => /barrier dip/.test(e.text)), JSON.stringify(own.slice(0, 4))); }

// constraints
{ const plan = clone(ctx.current); plan.units[0].patrol = { pattern: 'station', f0: 0.5, f1: 0.5, offNm: 9 }; plan.units[1].patrol = { pattern: 'station', f0: 0.52, f1: 0.52, offNm: 9 }; plan.units[0].sensors.forEach(s => { if (s.kind !== 'towed') s.mode = 'active'; }); plan.buoys = { n: 12, f0: 0, f1: 1, offNm: 0, type: 'buoyA' };
  const P2 = { ...ctx.problem, constraints: { ...ctx.problem.constraints, emcon: 'passive' } }, v = pbrCheckPlan(plan, P2), rp = pbrRepairPlan(plan, P2);
  ok('check: off-line limit, separation, EMCON and buoy limit violations reported', v.length >= 4, v.join(' | '));
  ok('repair: the repaired plan meets every constraint', pbrCheckPlan(rp, P2).length === 0, pbrCheckPlan(rp, P2).join(' | ')); }
{ const cs = [{ segs: [2], f0: 0.4, f1: 0.6, depthBand: 'deep', share: 0.3, K: 5 }], G = pbrGeom(ctx.problem.line), base = { G, recRate: () => 0.3, recDet: 0.7 };
  const k1 = pbrClassifyBlindspots(cs, { ...base, alts: [{ label: 'X', rate: () => 0.1, det: 0.7 }] })[0], k2 = pbrClassifyBlindspots(cs, { ...base, alts: [], assets: [{ label: 'one more helicopter', rate: () => 0.1, recRateExtra: () => 0.4, det: 0.8, detBase: 0.6, n: 4 }] })[0], k3 = pbrClassifyBlindspots(cs, { ...base, alts: [], assets: [] })[0];
  ok('gap classes on crafted evidence: closable / needs-assets / environment (unmitigable), one-sentence text, segment in nm', k1.kind === 'closable' && k2.kind === 'needs-assets' && k3.kind === 'environment' && k3.fix === null && /UNMITIGABLE/.test(k3.text) && /8–12 nm from A/.test(k3.text) && k3.segment.fromNm === 8); }

// assessment and optimisation (through the psc entry points)
const T = { search: 2, searchBudget: 6, confirm: 5, ablate: 3, extra: 2, finalists: 1, reasons: 2, sens: 1 };
const A = pscAssess(state, problem, { trials: { confirm: 5 } });
const shapeA = a => a.mission === 'barrier' && isP(a.measure.p) && a.measure.lo <= a.measure.p && a.measure.p <= a.measure.hi && a.measure.n === 5 && isP(a.second.p) && isP(a.escorts.pAllSurvive)
  && ['green', 'amber', 'red'].includes(a.light) && a.segments.length === 5 && a.segments.every(s => typeof s.f0 === 'number' && (s.pDetect === null || isP(s.pDetect)) && isP(s.missShare)) && a.depthBands.length === 3 && Array.isArray(a.blindspots) && Array.isArray(a.crossings);
ok('assessment: barrier shape (measure, second, escorts, light, 5 segments, depth bands)', shapeA(A), JSON.stringify(A.measure));
ok('assessment: the demo as set up lets most transits through undetected (ships heading away)', A.measure.p <= 0.4, String(A.measure.p));
let prog = 0; const R = pscOptimise(state, problem, { trials: T, onProgress: () => prog++ });
ok('optimise: result shape, headline, disclaimer, progress', R.mission === 'barrier' && shapeA(R.current) && R.recommended && R.recommended.plan.mission === 'barrier' && typeof R.headline === 'string' && R.disclaimer === PSC_DISCLAIMER && prog > 0 && Array.isArray(R.reasons) && Array.isArray(R.residual) && Array.isArray(R.sensitivity), R.headline);
ok('optimise: recommended >= current on the confirmation trials (status-quo guard)', R.recommended.assessment.measure.p >= R.current.measure.p - 1e-9 && R.recommended.assessment.measure.n === 5, `${R.current.measure.p} -> ${R.recommended.assessment.measure.p}`);
ok('optimise: the recommendation puts ships on patrols that meet the constraints', R.recommended.plan.units.filter(u => u.patrol).length >= 1 && pbrCheckPlan(R.recommended.plan, R.problem).length === 0);
ok('optimise: reasons carry delta (detection points) and unit ids; residual gaps are classed', R.reasons.every(r => Number.isFinite(r.delta) && Array.isArray(r.unitIds) && typeof r.text === 'string') && R.residual.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind) && b.segment));
{ const R2 = pscOptimise(state, problem, { trials: T }); ok('optimise: deterministic for the same seed', R2.headline === R.headline && JSON.stringify(R2.recommended.plan) === JSON.stringify(R.recommended.plan)); }
ok('effort table: Quick stays small (about 30 s on the demo)', PBR_EFFORT.quick.confirm + PBR_EFFORT.quick.searchBudget <= 30);

// apply, current plan read back, Play it out pass-through, brief
{ const st2 = { ...state, planner2: { problem } }, ap = pscApplyPlan(st2, R.recommended.plan), P = ap.platforms, own = P.find(p => p.id === 'own');
  const ship = R.recommended.plan.units.find(u => u.patrol);
  ok('apply: ships start on their patrol with waypoints and a recorded barrierPlan; buoys become Scenario buoy units', P.find(p => p.id === ship.id).barrierPlan && P.find(p => p.id === ship.id).waypoints.length === 32 && (!R.recommended.plan.buoys || P.filter(p => p.barrierBuoy).length === R.recommended.plan.buoys.n) && ap.barrier && ap.barrier.a);
  const back = pscPlanFromState({ ...state, platforms: P }, pbrValidateProblem(problem, state).problem);
  ok('apply round trip: the current plan read back equals the applied patrols and buoy line', JSON.stringify(back.units.filter(u => u.patrol).map(u => u.patrol)) === JSON.stringify(R.recommended.plan.units.filter(u => u.patrol).map(u => u.patrol)) && (!R.recommended.plan.buoys || back.buoys.n === R.recommended.plan.buoys.n));
  const E = efsScenarioFromState({ ...state, platforms: P, planner: { hvuId: null, barrier: ap.barrier } });
  ok('Play it out: the engagement scenario carries the patrols and the submarine transit goal across the line', E.errors.length === 0 && E.scenario.platforms.some(p => p.plan && p.plan.patrol) && E.scenario.platforms.find(p => p.side === 'red').transit && !E.scenario.convoy, E.errors.join());
  const md = pscBriefText(R);
  ok('brief: barrier sections (BLUF, line, recommended, gaps, detection along the line, assumptions, disclaimer)', /# Barrier plan brief/.test(md) && /## Barrier line/.test(md) && /## Gaps that stay/.test(md) && /## Detection along the line/.test(md) && /Disclaimer/.test(md) && !/undefined|NaN/.test(md), md.slice(0, 200)); }

// scenario file section (planner2.js p2CleanSection) for a barrier problem and result
{ const c = p2CleanSection({ v: 1, step: 4, problem, sig: 'x', result: JSON.parse(JSON.stringify({ ...R, problem: undefined })) });
  ok('scenario file: a barrier planner2 section (no HVU) with its result validates', c.planner2 && c.planner2.result && c.planner2.problem.mission === 'barrier' && c.warnings.length === 0, c.warnings.join()); }

// no-plan identity: the built-in demo engagements do not use the new fields
{ const B = engBuiltinScenarios(), r1 = runEngagement(B.convoy, 5, { physics: 'fast', snapEvery: Infinity });
  ok('no plan: built-in scenarios carry no patrol, dip-line or transit fields', Object.values(B).every(S => S.platforms.every(p => !p.transit && !(p.plan && (p.plan.patrol || (p.plan.helo && p.plan.helo.points))))) && r1.outcome); }

// the built planner worker serves mission 'barrier' through psc-start
if (fs.existsSync('dist/planner-worker.js')) {
  const src = fs.readFileSync('dist/planner-worker.js', 'utf8'), out = [];
  const sb = { self: { postMessage: m => out.push(m) }, setTimeout, clearTimeout, console, performance, Date, Math, JSON }; sb.self.onmessage = null; vm.createContext(sb); vm.runInContext(src, sb);
  sb.self.onmessage({ data: { type: 'psc-start', id: 1, kind: 'assess', state: JSON.parse(JSON.stringify(state)), problem, opts: { trials: { confirm: 5 } } } });
  const t0 = Date.now(); while (!out.some(m => m.type === 'psc-result' || m.type === 'psc-error') && Date.now() - t0 < 60000) await new Promise(r => setTimeout(r, 50));
  const res = out.find(m => m.type === 'psc-result');
  ok('worker: psc-start with mission barrier answers the same assessment as Node', res && res.result.mission === 'barrier' && res.result.measure.p === A.measure.p && JSON.stringify(res.result.segments) === JSON.stringify(A.segments), JSON.stringify(out.find(m => m.type === 'psc-error') || '').slice(0, 300));
} else ok('worker: dist/planner-worker.js built', false, 'run node build.mjs first');

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
