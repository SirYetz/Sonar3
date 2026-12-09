// Planner v2, Area search mission (src/sim/plannerArea.js through the psc* entry points with mission 'area'): the demo, default problem and box,
// validation, common random numbers, the loiter / transit doctrine (transit.loop), search patterns in the engine, constraint repair, the
// optimisation (contract shape, recommended >= current on the confirmation trials, reasons, blind spots by cell), blind-spot classification on
// crafted evidence, apply round trip with "Play it out" pass-through, brief, scenario-file section, the built planner worker, no-plan identity.
// Small trial counts keep it to about a minute (run `node build.mjs` first for the worker part).
import fs from 'node:fs';
import vm from 'node:vm';
import { parDefaultArea, parValidateProblem, parContext, parTrialSpec, parRunTrial, parTrialScenario, parPatrolPoints, parDipPoints, parBuoyPoints, parCheckPlan, parRepairPlan, parClassifyBlindspots, parGeom, parUV, parCellOf, PAR_EFFORT } from '../src/sim/plannerArea.js';
import { pscDefaultProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, pscPlanFromState } from '../src/sim/plannerScreen.js';
import { runEngagement } from '../src/sim/engage.js';
import { engBuiltinScenarios } from '../src/sim/engageScenarios.js';
import { efsScenarioFromState, efsAreaGoal } from '../src/sim/engageFromScenario.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { p2CleanSection, p2CompactResult, p2AreaShort, p2AreaGeom, p2Mission, p2Measure, p2CellP } from '../src/ui/planner2.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), NM = 1852;
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
const doc = DEMO_SCENARIOS.find(d => d.key === 'areabox').build(), parsed = parseScenario(JSON.stringify(doc), defaults), state = parsed.state;

// demo and problem
ok('areabox demo: version 11 document loads without warnings, with an area planner2 section, roles set', doc.version === 11 && parsed.warnings.length === 0 && state.planner2 && state.planner2.problem.mission === 'area' && state.sensorId === 'own' && state.targetId === 'tgt1', parsed.warnings.join(' | '));
const prob0 = state.planner2.problem, problem = { ...prob0, effort: 'quick', seed: 3 }, G0 = parGeom(prob0.area);
ok('demo box: 30 x 20 nm, 4 x 3 cells, 4 h on task, loitering threat', Math.abs(G0.W / NM - 30) < 0.01 && Math.abs(G0.H / NM - 20) < 0.01 && G0.nx === 4 && G0.ny === 3 && prob0.durationH === 4 && prob0.threat.behaviour === 'loiter');
{ const d = pscDefaultProblem(state, 'area');
  ok('default problem via psc entry: mission area, force = blue warships and aircraft, no HVU, box around force and submarine', d.mission === 'area' && d.hvuId === null && d.forceIds.join() === 'own,ff2,h1' && d.area.source === 'auto' && state.platforms.filter(p => p.kind === 'surface' || p.kind === 'submarine').every(p => p.x > d.area.x0 && p.x < d.area.x1 && p.y > d.area.y0 && p.y < d.area.y1)); }
{ const A = parDefaultArea({ platforms: [{ id: 's', side: 'blue', kind: 'surface', cls: 'frigate', x: 0, y: 0 }] });
  ok('default box: at least 16 x 12 nm around a lone ship', (A.x1 - A.x0) / NM >= 15.9 && (A.y1 - A.y0) / NM >= 11.9 && A.x0 < 0 && A.x1 > 0); }
{ const v = parValidateProblem({ mission: 'area', forceIds: ['own', 'tgt1'], area: { x0: 0, y0: 0, x1: 100, y1: 100 }, threat: { speedKn: [9, 3], behaviour: 'hover' }, durationH: 99, effort: 'silly' }, state);
  ok('validate: tiny box, red force unit, reversed speed range, bad behaviour, time on task and effort fixed with warnings', v.problem.forceIds.join() === 'own' && (v.problem.area.x1 - v.problem.area.x0) > 4 * NM && v.problem.threat.speedKn.join() === '3,9' && v.problem.threat.behaviour === 'loiter' && v.problem.durationH === 12 && v.problem.effort === 'balanced' && v.warnings.length >= 2, v.warnings.join(' | ')); }

// CRN and trial mechanics
const ctx = parContext(state, parValidateProblem(problem, state).problem), G = ctx.G;
{ const a = parTrialSpec(ctx.problem, 'search', 2, 40, 2), b = parTrialSpec(ctx.problem, 'search', 2, 40, 2), c = parTrialSpec(ctx.problem, 'confirm', 2, 40, 2);
  ok('CRN: same trial spec for the same set and index; another set, another seed', JSON.stringify(a) === JSON.stringify(b) && a.seed !== c.seed);
  ok('trial spec: one loitering submarine starting inside the box, four loop points, speed and depth within the spread', a.subs.length === 1 && a.subs[0].behaviour === 'loiter' && a.subs[0].loop.length === 4 && a.subs[0].start.every(v => v > 0 && v < 1) && a.subs[0].speedKn >= 2 && a.subs[0].speedKn <= 6 && a.subs[0].depthM >= 60 && a.subs[0].depthM <= 250);
  const t = parTrialSpec({ ...ctx.problem, threat: { ...ctx.problem.threat, behaviour: 'transit' } }, 'search', 2, 40, 2).subs[0];
  ok('trial spec (transit): enters on an edge and leaves through the opposite side', t.behaviour === 'transit' && t.start.some(v => v === 0 || v === 1) && t.exit.some(v => v === 0 || v === 1)); }
const spec = parTrialSpec(ctx.problem, 'search', 1, ctx.layer0, ctx.ss0);
{ const r1 = parRunTrial(ctx, ctx.current, spec), r2 = parRunTrial(ctx, clone(ctx.current), spec);
  ok('CRN: the same plan on the same trial gives the identical result', JSON.stringify(r1) === JSON.stringify(r2));
  const thr = S => JSON.stringify(S.platforms.filter(p => p.side === 'red').map(p => [p.x, p.y, p.depthM, p.transit, p.radiatedDB]).concat([S.env]));
  const alt = parRepairPlan({ ...ctx.current, units: ctx.current.units.map(u => (u.helo ? u : { ...u, patrol: { pattern: 'sector', u0: 0, v0: 0, u1: 1, v1: 1 } })) }, ctx.problem);
  ok('CRN: two different plans face the identical submarine and environment', thr(parTrialScenario(ctx, ctx.current, spec)) === thr(parTrialScenario(ctx, alt, spec)));
  ok('trial result: detection flag, time to detection within the time on task, hidden time per cell and band', [0, 1].includes(r1.det) && r1.ttdS <= 4 * 3600 && r1.subs[0].exp.every(([k, v]) => /^\d+\|(above layer|below layer|deep)$/.test(k) && v > 0)); }
// the loiter doctrine: an unopposed submarine steers round its loop and stays in the box
{ const S = parTrialScenario(ctx, ctx.current, spec); S.platforms = S.platforms.filter(p => p.side === 'red' || p.id === 'ff2'); const f2 = S.platforms.find(p => p.id === 'ff2'); f2.x = 60 * NM; f2.y = 60 * NM; f2.sensors = ['hull'];
  const r = runEngagement(S, spec.seed, { physics: 'fast', snapEvery: 300 }), pos = r.timeline.map(f => f.platforms.find(p => p.side === 'red')).filter(Boolean), inBox = pos.filter(p => parCellOf(G, ...Object.values(parUV(G, p.x, p.y))) >= 0).length;
  const sub = S.platforms.find(p => p.side === 'red');
  ok('loiter doctrine: the scenario sub carries a transit loop; unopposed it stays in the box (>= 90 % of frames) and moves round', sub.transit && sub.transit.loop.length === 4 && inBox / pos.length >= 0.9 && Math.hypot(pos[pos.length - 1].x - pos[0].x, pos[pos.length - 1].y - pos[0].y) > 1 * NM, `${inBox}/${pos.length}`); }
// search patterns, dips and buoys
{ const q = { pattern: 'creeping', u0: 0, v0: 0, u1: 0.5, v1: 1 }, c = parPatrolPoints(G, q), s = parPatrolPoints(G, { pattern: 'sector', u0: 0.5, v0: 0, u1: 1, v1: 1 }), r = parPatrolPoints(G, { pattern: 'random', u0: 0, v0: 0, u1: 1, v1: 0.5, seed: 7 }, 'own');
  const inside = (pts, b) => pts.every(p => { const w = parUV(G, p.x, p.y); return w.u >= b.u0 - 1e-9 && w.u <= b.u1 + 1e-9 && w.v >= b.v0 - 1e-9 && w.v <= b.v1 + 1e-9; });
  ok('patterns: creeping line legs, sector loop and random walk stay in their sub-area at their speeds; the random walk is repeatable', c.length >= 4 && inside(c, q) && c.every(p => p.speedKn === 12) && s.length === 4 && inside(s, { u0: 0.5, v0: 0, u1: 1, v1: 1 }) && r.length === 8 && inside(r, { u0: 0, v0: 0, u1: 1, v1: 0.5 }) && r.every(p => p.speedKn === 6) && JSON.stringify(r) === JSON.stringify(parPatrolPoints(G, { pattern: 'random', u0: 0, v0: 0, u1: 1, v1: 0.5, seed: 7 }, 'own')));
  const d = parDipPoints(G, { u0: 0, v0: 0, u1: 1, v1: 1 }), b = parBuoyPoints(G, { n: 8, u0: 0, v0: 0, u1: 1, v1: 1 });
  ok('helicopter dip grid (at most 16, inside) and an 8-buoy field inside the box', d.length >= 4 && d.length <= 16 && inside(d, { u0: 0, v0: 0, u1: 1, v1: 1 }) && b.length === 8 && inside(b, { u0: 0, v0: 0, u1: 1, v1: 1 }));
  const plan = clone(ctx.current); plan.units.find(u => u.id === 'own').patrol = q; plan.units.find(u => u.helo).helo = { pattern: 'dip-area', u0: 0, v0: 0, u1: 1, v1: 1, intervalMin: 15 };
  const far = { ...spec, subs: [{ ...spec.subs[0], start: [0.98, 0.98], loop: [[0.98, 0.98], [0.97, 0.98], [0.98, 0.97], [0.97, 0.97]], depthM: 300 }], endS: 5400 };
  const rr = runEngagement(parTrialScenario(ctx, plan, far), far.seed, { physics: 'fast', snapEvery: 300 }), own = rr.timeline.map(f => f.platforms.find(p => p.id === 'own')).filter(p => p && p.state !== 'sau').map(p => parUV(G, p.x, p.y));
  ok('engine: a ship on a creeping line flies its half of the box; the helicopter dips on the area grid', own.length >= 3 && own.every(w => w.u > -0.05 && w.u < 0.55) && rr.events.some(e => /dip/.test(e.text)), JSON.stringify(own.slice(0, 3))); }

// constraints
{ const bad = clone(ctx.current); bad.units.filter(u => !u.helo).forEach(u => { u.patrol = { pattern: 'sector', u0: 0.4, v0: 0.4, u1: 1.3, v1: 0.6 }; u.sensors.forEach(s => { if (s.kind !== 'hull') s.mode = 'active'; }); }); bad.buoys = { n: 40, u0: 0, v0: 0, u1: 1, v1: 1, type: 'buoyA' };
  const P2 = { ...ctx.problem, constraints: { ...ctx.problem.constraints, emcon: 'passive' } }, v = parCheckPlan(bad, P2), fixed = parRepairPlan(bad, P2);
  ok('check: outside the area, too close, active under EMCON and too many buoys flagged; repair clears them all', v.length >= 4 && parCheckPlan(fixed, P2).length === 0, v.join(' | ') + ' || ' + parCheckPlan(fixed, P2).join(' | ')); }
// blind spots on crafted evidence
{ const c = { cells: [5], box: { u0: 0.25, v0: 0.33, u1: 0.5, v1: 0.67 }, depthBand: 'below layer', share: 0.2, missShare: 0.5, count: 5 };
  const k1 = parClassifyBlindspots([c], { G, recRate: () => 1, recDet: 0.6, alts: [{ label: 'Escort 2 sector patrol in the centre', rate: () => 0.3, det: 0.62 }], assets: [] })[0];
  const k2 = parClassifyBlindspots([c], { G, recRate: () => 1, recDet: 0.6, alts: [], assets: [{ label: 'one more helicopter dipping in that part', rate: () => 0.1, recRateExtra: () => 1, det: 0.8, detBase: 0.5, n: 3 }] })[0];
  const k3 = parClassifyBlindspots([c], { G, recRate: () => 1, recDet: 0.6, alts: [], assets: [] })[0];
  ok('blind-spot classes on crafted evidence: closable / needs-assets / environment; short commander fix, numbers in the evidence', k1.kind === 'closable' && k1.fix === 'Escort 2 sector patrol in the centre' && /->/.test(k1.evidence) && k2.kind === 'needs-assets' && k2.fix === 'one more helicopter dipping in the centre' && /re-running the 3 trials/.test(k2.evidence) && k3.kind === 'environment' && k3.fix === null && /UNMITIGABLE/.test(k3.text), JSON.stringify([k1.fix, k2.fix]));
  ok('UI short line for an area blind spot', p2AreaShort(k3) === "Centre, below layer: 50 % of a never-found submarine's time", p2AreaShort(k3)); }

// assessment and optimisation through the psc entry points
const A = pscAssess(state, problem, { trials: { confirm: 5 } });
const isP = v => typeof v === 'number' && v >= 0 && v <= 1;
ok('assess: area shape (measure, mean time to detection, cells 4 x 3, depth bands, light), UI reads the measure', A.mission === 'area' && isP(A.measure.p) && A.measure.n === 5 && A.second.hours >= 0 && A.second.hours <= 4 && A.cells.length === 12 && A.depthBands.length === 3 && ['green', 'amber', 'red'].includes(A.light) && p2Measure(A).label === 'Detected in the area' && p2Mission(problem) === 'area');
// v60: low-data cells get a neighbour-pooled display estimate (pPool, poolN cells); cells with their own figure keep it; same input = same figures
{ const low = A.cells.filter(c => c.pStay === null), own = A.cells.filter(c => c.pStay !== null), A2 = pscAssess(state, problem, { trials: { confirm: 5 } });
  ok('cells: own figure kept (poolN 1), low-data cells pooled with neighbours (poolN 4-25) or null, deterministic', own.every(c => c.pPool === c.pStay && c.poolN === 1) && low.every(c => (c.pPool === null && c.poolN === 0) || (isP(c.pPool) && c.poolN >= 4 && c.poolN <= 25)) && A.cells.every(c => p2CellP(c) === (c.pStay ?? c.pPool)) && JSON.stringify(A2.cells) === JSON.stringify(A.cells), `${own.length} own, ${low.length} low, ${low.filter(c => c.pPool !== null).length} pooled`);
  const unit = { pStay: null, pPool: 0.5, poolN: 4 }; ok('p2CellP: own figure, else pooled, else null (old saved results)', p2CellP(unit) === 0.5 && p2CellP({ pStay: 0.8, pPool: 0.8 }) === 0.8 && p2CellP({ pStay: null }) === null); }
const T = { search: 2, searchBudget: 10, confirm: 6, ablate: 3, extra: 2, reasons: 2, sens: 2, finalists: 1 };
let prog = 0; const R = pscOptimise(state, problem, { trials: T, onProgress: () => prog++ });
ok('optimise: contract shape (current, recommended plan with patterns, headline, reasons, residual, costs, sensitivity, confidence, disclaimer)', R.mission === 'area' && R.recommended.plan.mission === 'area' && R.recommended.plan.units.length === 3 && typeof R.headline === 'string' && Array.isArray(R.reasons) && Array.isArray(R.residual) && Array.isArray(R.constraintCosts) && Array.isArray(R.sensitivity) && /confirmation trials/.test(R.confidence) && /placeholders/.test(R.disclaimer) && prog > 5, R.headline);
ok('optimise: recommended at least as good as current on the confirmation trials (status-quo guard)', R.recommended.assessment.measure.p >= R.current.measure.p - 1e-9 && parCheckPlan(R.recommended.plan, parValidateProblem(problem, state).problem).length === 0, `${R.current.measure.p} -> ${R.recommended.assessment.measure.p}`);
ok('optimise: residual blind spots carry kind, box, band, one-line text and a short fix (no numbers in the fix)', R.residual.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind) && b.box && b.depthBand && typeof b.text === 'string' && (b.fix === null || !/->/.test(b.fix))));
ok('effort table: quick about 50 trials', PAR_EFFORT.quick.confirm + PAR_EFFORT.quick.searchBudget + PAR_EFFORT.quick.reasons * PAR_EFFORT.quick.ablate + 7 * PAR_EFFORT.quick.extra < 70);

// apply, play it out, brief
{ const st2 = { ...state, planner2: { problem } }, ap = pscApplyPlan(st2, R.recommended.plan), P = ap.platforms;
  const ship = R.recommended.plan.units.find(u => u.patrol);
  ok('apply: ships start on their search pattern with waypoints and a recorded areaPlan; buoys become Scenario buoy units', !ship || (P.find(p => p.id === ship.id).areaPlan && P.find(p => p.id === ship.id).waypoints.length === 32 && (!R.recommended.plan.buoys || P.filter(p => p.areaBuoy).length === R.recommended.plan.buoys.n) && ap.area && ap.area.behaviour === 'loiter'));
  const back = pscPlanFromState({ ...state, platforms: P }, parValidateProblem(problem, state).problem);
  ok('apply round trip: the current plan read back equals the applied patterns and buoy count', JSON.stringify(back.units.filter(u => u.patrol).map(u => u.patrol)) === JSON.stringify(R.recommended.plan.units.filter(u => u.patrol).map(u => u.patrol)) && (!R.recommended.plan.buoys || back.buoys.n === R.recommended.plan.buoys.n));
  const E = efsScenarioFromState({ ...state, platforms: P, planner: { hvuId: null, area: ap.area } }), sub = E.scenario.platforms.find(p => p.side === 'red');
  ok('Play it out: the engagement scenario carries the search patterns and a loitering submarine loop in the box', E.errors.length === 0 && (!ship || E.scenario.platforms.some(p => p.plan && p.plan.patrol)) && sub.transit && sub.transit.loop.length === 4 && sub.transit.loop.every(q => q.x > ap.area.x0 && q.x < ap.area.x1 && q.y > ap.area.y0 && q.y < ap.area.y1), E.errors.join());
  const tg = efsAreaGoal({ ...ap.area, behaviour: 'transit' }, { x: ap.area.x0 - 1000, y: (ap.area.y0 + ap.area.y1) / 2 });
  ok('Play it out (transit): the goal lies beyond the far side of the box', tg.x > ap.area.x1 && !tg.loop);
  const md = pscBriefText(R);
  ok('brief: area sections (BLUF, area, recommended, blind spots, cells, second-measure reason, assumptions, disclaimer)', /# Area search plan brief/.test(md) && /## Area/.test(md) && /## Where the submarine can stay hidden/.test(md) && /## Detection by cell/.test(md) && /Second measure/.test(md) && /Disclaimer/.test(md) && !/undefined|NaN/.test(md), md.slice(0, 200)); }

// scenario file section (planner2.js p2CleanSection) for an area problem and result
{ const c = p2CleanSection({ v: 1, step: 4, problem, sig: 'x', result: p2CompactResult(R) });
  ok('scenario file: an area planner2 section (no HVU) with its compact result validates', c.planner2 && c.planner2.result && c.planner2.problem.mission === 'area' && c.planner2.result.mission === 'area' && c.warnings.length === 0, c.warnings.join());
  const bad = p2CleanSection({ v: 1, problem: { ...problem, area: { x0: 'a' } } });
  ok('scenario file: an area problem without a valid box is refused', bad.planner2 === null && bad.warnings.length === 1);
  ok('UI geometry matches the engine (cells)', JSON.stringify(p2AreaGeom(problem.area)) === JSON.stringify((({ x0, y0, x1, y1, W, H, nx, ny }) => ({ x0, y0, x1, y1, W, H, nx, ny }))(parGeom(problem.area)))); }

// no-plan identity: the built-in engagements carry no loop
{ const B = engBuiltinScenarios(), r1 = runEngagement(B.convoy, 5, { physics: 'fast', snapEvery: Infinity });
  ok('no plan: built-in scenarios carry no transit loop', Object.values(B).every(S => S.platforms.every(p => !(p.transit && p.transit.loop))) && r1.outcome); }

// the built planner worker serves mission 'area' through psc-start
if (fs.existsSync('dist/planner-worker.js')) {
  const src = fs.readFileSync('dist/planner-worker.js', 'utf8'), out = [];
  const sb = { self: { postMessage: m => out.push(m) }, setTimeout, clearTimeout, console, performance, Date, Math, JSON }; sb.self.onmessage = null; vm.createContext(sb); vm.runInContext(src, sb);
  sb.self.onmessage({ data: { type: 'psc-start', id: 1, kind: 'assess', state: JSON.parse(JSON.stringify(state)), problem, opts: { trials: { confirm: 5 } } } });
  const t0 = Date.now(); while (!out.some(m => m.type === 'psc-result' || m.type === 'psc-error') && Date.now() - t0 < 60000) await new Promise(r => setTimeout(r, 50));
  const res = out.find(m => m.type === 'psc-result');
  ok('worker: psc-start with mission area answers the same assessment as Node', res && res.result.mission === 'area' && res.result.measure.p === A.measure.p && JSON.stringify(res.result.cells) === JSON.stringify(A.cells), JSON.stringify(out.find(m => m.type === 'psc-error') || '').slice(0, 300));
} else ok('worker: dist/planner-worker.js built', false, 'run node build.mjs first');

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
