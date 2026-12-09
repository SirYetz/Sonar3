// Planner v2, composite Custom mission (src/sim/plannerCustom.js through the psc* entry points with mission 'custom'): schema validation,
// lexicographic ranking with noise tolerance, mustMeet, a mixed protect + hold-line problem with two threats (contract shape, apply round trip,
// brief), the four templates (exact equality with the old missions through the template engine; the composite engine within noise), determinism
// and the built planner worker. Small trial counts (run `node build.mjs` first for the worker part).
import fs from 'node:fs';
import vm from 'node:vm';
import { pscTemplate, pcuValidateProblem, pcuCompare, pcuCompareInfo, pcuCheckPlan, pcuRepairPlan, pcuLight, pcuContext, pcuTrialSpec, pcuTrialScenario, pcuRunTrial, pcuRelevant, pcuSig } from '../src/sim/plannerCustom.js';
import { pscAssess, pscOptimise, pscBriefText, pscApplyPlan, pscPlanFromState, pscValidateProblem, pscDefaultProblem } from '../src/sim/plannerScreen.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), NM = 1852;
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
const demo = k => parseScenario(JSON.stringify(DEMO_SCENARIOS.find(d => d.key === k).build()), defaults).state;
const state = demo('convoy'), hvu = state.platforms.find(p => p.side === 'blue' && p.cls === 'merchant');
const strip = r => JSON.stringify({ ...r, runtimeMs: 0 });

// ---------- schema ----------
{ const v = pcuValidateProblem({ mission: 'custom', objectives: [], threats: [] }, state);
  ok('validate: no objective and no threat are errors with clear messages', v.errors.some(e => /No objective/.test(e)) && v.errors.some(e => /No threat/.test(e)), v.errors.join(' | ')); }
{ const v = pcuValidateProblem({ mission: 'custom', objectives: [{ kind: 'holdLine', a: { x: 0, y: 0 } }, { kind: 'nonsense' }, { kind: 'protect', unitIds: ['zzz'] }], threats: [{ start: { kind: 'line', obj: 0 }, behaviour: { kind: 'transit' } }] }, state);
  ok('validate: missing line end, non-ship protect, unknown kind; threat referring to a dropped objective', v.errors.some(e => /Objective 1 \(hold a line\): pick both ends/.test(e)) && v.errors.some(e => /Objective 3 \(protect\)/.test(e)) && v.warnings.some(w => /unknown kind "nonsense"/.test(w)) && v.errors.some(e => /Threat 1/.test(e)), v.errors.concat(v.warnings).join(' | ')); }
{ const v = pcuValidateProblem({ mission: 'custom', objectives: [{ kind: 'protect', unitIds: [hvu.id] }, { kind: 'holdLine', a: { x: 0, y: 0 }, b: { x: 10 * NM, y: 0 } }], threats: [{ behaviour: { kind: 'attack' } }] }, state);
  ok('validate: an objective no threat can affect is an error naming it', v.errors.some(e => /Objective 2 .*no threat crosses it/.test(e)), v.errors.join(' | ')); }
{ const v = pcuValidateProblem({ mission: 'custom', objectives: [{ kind: 'protect', unitIds: [hvu.id, 'own'], mode: 'each', mustMeet: 1.7 }, { kind: 'ownLosses', mustMeet: 0.5 }, { kind: 'ownLosses' }], threats: [{ classes: ['nope'], behaviour: { kind: 'attack' }, speedKn: [9, 3] }], window: { durationH: 99 }, effort: 'silly' }, state);
  const P = v.problem;
  ok('validate: protect "each" expands per unit; mustMeet clamped; duplicate ownLosses dropped; reversed speeds, bad classes, window and effort fixed', !v.errors.length && P.objectives.length === 3 && P.objectives[0].unitIds.length === 1 && P.objectives[1].unitIds[0] === 'own' && P.objectives[0].mustMeet === 1 && P.threats[0].speedKn.join() === '3,9' && P.threats[0].classes.length && P.window.durationH === 24 && P.effort === 'balanced' && v.warnings.length >= 2, v.errors.concat(v.warnings).join(' | ')); }

// ---------- ranking ----------
{ const keys = [{ kind: 'protect', mustMeet: null }, { kind: 'holdLine', mustMeet: null }, { kind: 'ownLosses', mustMeet: null }], R = (a, b, c) => ({ vals: [a, b, c] });
  const A = [R(1, 1, 0), R(1, 1, 0), R(0, 1, 0), R(1, 1, 0), R(1, 1, 0), R(1, 1, 0)], B = [R(1, 0, 0), R(1, 0, 0), R(1, 0, 0), R(1, 0, 0), R(1, 0, 0), R(0, 0, 0)];
  ok('lexicographic with tolerance: objective 1 equal in point estimate (different trials), objective 2 clearly better -> A wins', pcuCompare(keys, A, B) === 1 && pcuCompare(keys, B, A) === -1 && pcuCompareInfo(keys, A, B).sig);
  const A2 = [R(1, 1, 0), R(1, 1, 0), R(0, 1, 0), R(1, 1, 0), R(1, 1, 0), R(1, 1, 0)], B2 = Array.from({ length: 6 }, () => R(1, 0, 0));
  ok('v61 fix: objective 1 worse within noise can NOT be bought with a significant objective-2 gain (B wins on objective 1, not significant)', pcuCompare(keys, A2, B2) === -1 && !pcuCompareInfo(keys, B2, A2).sig);
  { const km = [{ kind: 'protect', mustMeet: 0.95 }, { kind: 'holdLine', mustMeet: null }, { kind: 'ownLosses', mustMeet: null }];
    const cur = [R(1, 0, 0), R(1, 0, 0), R(0, 0, 0), R(0, 0, 0), R(0, 0, 0), R(0, 0, 0)], cand = [R(1, 1, 0), R(0, 1, 0), R(0, 1, 0), R(0, 1, 0), R(0, 1, 0), R(0, 1, 0)];
    ok('UI-agent case: HVU survival must reach 95 %, current 33 %, candidate 17 % with the line always held: the current plan ranks first', pcuCompare(km, cur, cand) === 1 && pcuCompare(km, cand, cur) === -1); }
  const C = Array.from({ length: 8 }, () => R(1, 0, 0)), D = Array.from({ length: 8 }, () => R(0, 1, 0));
  ok('lexicographic: a significant objective-1 difference decides regardless of objective 2', pcuCompare(keys, C, D) === 1);
  const E = Array.from({ length: 6 }, () => R(1, 1, 0)), F = Array.from({ length: 6 }, (_, i) => R(1, 1, i < 4 ? 1 : 0));
  ok('lexicographic: ownLosses is lower-better', pcuCompare(keys, E, F) === 1);
  const G = [R(1, 0, 0), R(1, 0, 0), R(1, 0, 0), R(0, 0, 0)], H = [R(1, 1, 0), R(1, 1, 0), R(1, 1, 0), R(1, 1, 0)];
  ok('lexicographic: with no significant difference, the first non-zero mean decides (objective 1)', pcuCompare(keys, H, G) === 1 && pcuCompare(keys, G, H) === -1);
  const km = [{ kind: 'protect', mustMeet: 0.9 }, { kind: 'holdLine', mustMeet: null }];
  const M1 = Array.from({ length: 10 }, (_, i) => ({ vals: [i < 9 ? 1 : 0, 0] })), M2 = Array.from({ length: 10 }, (_, i) => ({ vals: [i < 8 ? 1 : 0, 1] }));
  ok('mustMeet: the plan meeting objective 1\'s threshold ranks first even though objective 2 is far worse', pcuCompare(km, M1, M2) === 1);
  ok('lights: mustMeet met with its interval green, on the value amber, not met red; losses lower-better', pcuLight({ kind: 'protect', mustMeet: 0.8 }, 0.95, 0.85, 1) === 'green' && pcuLight({ kind: 'protect', mustMeet: 0.8 }, 0.85, 0.6, 0.95) === 'amber' && pcuLight({ kind: 'protect', mustMeet: 0.8 }, 0.7, 0.5, 0.9) === 'red' && pcuLight({ kind: 'ownLosses', mustMeet: null }, 0.05) === 'green' && pcuLight({ kind: 'ownLosses', mustMeet: null }, 0.5) === 'red'); }

// ---------- mixed protect + hold line, two threats ----------
const tpl = pscTemplate('screen', state), mixed = clone(tpl);
delete mixed.template;
mixed.name = 'Escort through a choke point';
mixed.objectives = [{ ...tpl.objectives[0], mustMeet: 0.7 }, { kind: 'holdLine', a: { x: hvu.x - 10 * NM, y: hvu.y + 25 * NM }, b: { x: hvu.x + 10 * NM, y: hvu.y + 25 * NM }, side: 'either' }, { kind: 'kill', mustMeet: 0.99 }];
mixed.threats = [tpl.threats[0], { classes: ['submarineDiesel'], start: { kind: 'line', obj: 1 }, behaviour: { kind: 'transit', obj: 1 }, speedKn: [4, 8], depthM: [60, 200] }];
mixed.effort = 'quick'; mixed.seed = 3;
const T = { search: 2, searchBudget: 6, confirm: 4, ablate: 2, extra: 1, full: 0, finalists: 1, reasons: 2, sens: 1 };
{ const v = pscValidateProblem(mixed, state), P = v.problem;
  ok('mixed problem validates through the psc entry (no errors), relevance: line <- threat 2 only', !v.errors.length && JSON.stringify(pcuRelevant(P)) === '[[0,1],[1],[0,1]]', v.errors.join(' | '));
  const ctx = pcuContext(state, P), a = pcuTrialSpec(ctx, 'search', 2), b = pcuTrialSpec(ctx, 'search', 2), c = pcuTrialSpec(ctx, 'confirm', 2);
  ok('two threats: CRN (same spec for the same set and index), one attacker and one transit with a goal beyond the line', JSON.stringify(a) === JSON.stringify(b) && a.seed !== c.seed && a.subs.length === 2 && a.subs[0].attack && a.subs[1].behaviour === 'transit' && a.subs[1].goal);
  const S = pcuTrialScenario(ctx, ctx.current, a), reds = S.platforms.filter(p => p.side === 'red');
  ok('trial scenario: two red submarines, the attacker without a transit goal, the transiter with one; convoy on the protected unit', reds.length === 2 && !reds[0].transit && !!reds[1].transit && S.convoy && S.convoy.hvu === hvu.id);
  const r = pcuRunTrial(ctx, ctx.current, a);
  ok('trial result: one value per key (3 objectives + ownLosses tie-break), line records only the relevant threat', r.vals.length === 4 && r.lines[1].length === 1 && r.vals.slice(0, 3).every(x => x === 0 || x === 1)); }
const R = pscOptimise(state, mixed, { trials: T });
{ ok('mixed optimise: composite engine, objectives[] per objective with current and recommended, headline objective 0', R.engine === 'composite' && R.mission === 'custom' && R.headlineObjective === 0 && R.objectives.length === 3 && R.objectives.every(o => ['kind', 'label', 'value', 'lo', 'hi', 'light', 'mustMeet', 'met'].every(k => k in o) && o.current && o.recommended));
  ok('mixed optimise: kept the legacy fields (current, recommended plan + assessment, reasons, residual, confidence, trials)', R.current && R.recommended.plan.units.length >= 4 && Array.isArray(R.reasons) && Array.isArray(R.residual) && typeof R.confidence === 'string' && R.trials.total > 0);
  ok('reasons carry a delta per objective (delta = objective 1)', R.reasons.every(q => q.deltas.length === 3 && q.delta === q.deltas[0]));
  ok('mustMeet: kill >= 99 % is not met: the note says so and a plan is still recommended', /Not met/.test(R.mustMeetNote || '') && R.objectives[2].met === false && !!R.recommended.plan, R.mustMeetNote);
  ok('blind spots from the first non-green objective, classed closable / needs-assets / environment', R.blindspotObjective === R.recommended.assessment.objectives.findIndex(o => o.light !== 'green') || (R.blindspotObjective === 0 && R.recommended.assessment.objectives.every(o => o.light === 'green')) || R.residual.length === 0, `obj ${R.blindspotObjective}`);
  ok('residual entries name their objective and class', R.residual.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind) && b.objective === R.blindspotObjective));
  const brief = pscBriefText(R);
  ok('brief lists every objective', R.problem.objectives.every((o, i) => brief.includes(`| ${i + 1} | ${R.objectives[i].label} |`)) && /UNMITIGABLE|No concentrated|Needs assets|Closable/.test(brief));
  const ap = pscApplyPlan(state, R.recommended.plan), back = pscPlanFromState({ ...state, platforms: ap.platforms }, R.problem);
  ok('apply round trip: the applied tasks and helicopter patterns read back as the plan', JSON.stringify(back.units.map(u => u.task || u.helo)) === JSON.stringify(R.recommended.plan.units.map(u => u.task || u.helo)) && ap.notes.length >= 4); }
{ const o1 = R.objectives[0];
  ok('v61 fix: the recommended plan never has a lower objective-1 point estimate than the current one (no mustMeet trade here)', o1.value >= o1.current.value - 1e-9, `${o1.current.value} -> ${o1.value}`);
  ok('v61 fix: when kept for too few trials, the confidence line says so', !R.keptCurrent || /Too few confirmation trials|no tested change|lowers/.test(R.confidence + R.headline), R.confidence); }
{ const m95 = clone(mixed); m95.objectives[0].mustMeet = 0.95; m95.seed = 11;
  const R9 = pscOptimise(state, m95, { trials: T }), o = R9.objectives[0];
  ok('v61 fix (repro, protect must reach 95 % + hold a line): HVU survival not lowered by the recommendation', o.value >= o.current.value - 1e-9, `${o.current.value} -> ${o.value}; ${R9.headline}`); }
{ const v = pcuValidateProblem({ ...mixed, tasks: { own: 'patrol', dd2: { kind: 'patrol', obj: 1 }, h1: 'screen', zzz: 'hold', ff3: 'search' } }, state);
  ok('task locks: kept for force units and kinds the objectives allow (string or {kind, obj}); unknown unit and impossible kind dropped with warnings', JSON.stringify(v.problem.tasks) === JSON.stringify({ own: 'patrol', dd2: { kind: 'patrol', obj: 1 }, h1: 'screen' }) && v.warnings.some(w => /zzz/.test(w)) && v.warnings.some(w => /search/.test(w)), JSON.stringify(v.problem.tasks) + ' ' + v.warnings.join(' | '));
  const P = v.problem, ctx = pcuContext(state, P), rp = pcuRepairPlan(ctx.current, P);
  ok('task locks: the current screen of a patrol-locked ship is a violation; repair moves it onto the line', pcuCheckPlan(ctx.current, P).some(t => /locked/.test(t)) && rp.units.find(u => u.id === 'own').task.kind === 'patrol' && !pcuCheckPlan(rp, P).some(t => /locked/.test(t)));
  const RL = pscOptimise(state, { ...mixed, tasks: { own: 'patrol', h1: 'screen' } }, { trials: T }), plans = [RL.recommended.plan, ...RL.alternatives.map(a => a.plan)];
  ok('task locks: the search respects them (recommended and alternatives)', plans.every(pl => pl.units.find(u => u.id === 'own').task.kind === 'patrol' && ['dip-ahead', 'dip-flank', 'buoy-barrier'].includes(pl.units.find(u => u.id === 'h1').helo.pattern)), JSON.stringify(plans.map(pl => pl.units.map(u => (u.task || u.helo).kind || u.helo.pattern)))); }
{ const R2 = pscOptimise(state, mixed, { trials: T });
  ok('determinism: same problem and seed, identical Result (except runtimeMs)', strip(R2) === strip(R)); }

// ---------- templates ----------
const TA = { confirm: 4 };
for (const [kind, key] of [['screen', 'convoy'], ['barrier', 'gap'], ['area', 'areabox'], ['prosecute', 'prosecute']]) {
  const s = demo(key), base = s.planner2 && s.planner2.problem && (s.planner2.problem.mission || 'screen') === kind ? s.planner2.problem : pscDefaultProblem(s, kind);
  const t = { ...pscTemplate(kind, s, base), effort: 'quick', seed: 5 }, old = { ...base, effort: 'quick', seed: 5 };
  const a = pscAssess(s, t, { trials: TA }), o = pscAssess(s, old, { trials: TA });
  const head = x => (x.measure ? x.measure.p : x.hvu.pSurvive);
  ok(`template ${kind}: unedited custom problem runs the ${kind} engine and gives the IDENTICAL headline figure (and assessment)`, a.engine === `template:${kind}` && head(a) === head(o) && a.objectives[0].value === head(o) && (x => { for (const k of ['objectives', 'engine', 'headlineObjective', 'customProblem']) delete x[k]; return strip(x); })({ ...a }) === strip(o), `${head(a)} vs ${head(o)}`);
  const c = pscAssess(s, { ...t, template: undefined }, { trials: TA }), v = c.objectives[0];
  ok(`template ${kind}: the composite engine on the same problem agrees within noise (95 % intervals overlap)`, c.engine === 'composite' && v.lo <= (a.objectives[0].hi ?? 1) + 1e-9 && v.hi >= (a.objectives[0].lo ?? 0) - 1e-9, `composite ${v.value.toFixed(2)} [${v.lo.toFixed(2)}-${v.hi.toFixed(2)}] vs ${head(o).toFixed(2)}`);
  if (kind === 'barrier') {
    const TB = { search: 2, searchBudget: 4, confirm: 3, ablate: 2, extra: 1, full: 0, finalists: 1, reasons: 1, sens: 1 }, ro = pscOptimise(s, old, { trials: TB }), rt = pscOptimise(s, t, { trials: TB });
    ok('template barrier: optimise through the template equals the old mission (plan, figures, reasons), plus objectives[]', strip({ ...rt, mission: 'barrier', classic: 0, classicProblem: 0, problem: ro.problem, engine: 0, headlineObjective: 0, objectives: 0, mustMeetNote: 0, warnings: ro.warnings }) === strip({ ...ro, classic: 0, classicProblem: 0, engine: 0, headlineObjective: 0, objectives: 0, mustMeetNote: 0 }) && rt.objectives.length === 3 && /from the barrier template/.test(pscBriefText(rt)));
    const ed = clone(t); ed.objectives[0].a.x += NM;
    ok('editing a template (line moved) changes the signature: the composite engine runs', pcuSig(pcuValidateProblem(ed, s).problem) !== t.template.sig);
  }
}

// ---------- worker ----------
{ const SRC = new URL('../dist/planner-worker.js', import.meta.url);
  if (!fs.existsSync(SRC)) ok('worker bundle exists (node build.mjs)', false);
  else {
    const out = [], self = { postMessage: m => out.push(structuredClone(m)) };
    const sandbox = { self, setTimeout, clearTimeout, console, performance, structuredClone, Date };
    vm.createContext(sandbox); vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox);
    self.onmessage({ data: structuredClone({ type: 'psc-start', id: 4, kind: 'optimise', state, problem: mixed, opts: { trials: T } }) });
    for (let k = 0; k < 2400 && !out.some(m => m.type === 'psc-result' || m.type === 'psc-error'); k++) await new Promise(r => setTimeout(r, 50));
    const m = out.find(q => q.type === 'psc-result'), e = out.find(q => q.type === 'psc-error');
    ok('worker: the built planner worker gives the identical custom Result to Node (except runtimeMs)', m && strip(m.result) === strip(R), e ? e.error.slice(0, 300) : '');
  } }

// ---------- v67: screen stations on a second protected ship (station.ref) and SAU from plan roles ----------
{ const { runEngagement } = await import('../src/sim/engage.js');
  const st2 = clone(state), h1 = st2.platforms.find(p => p.id === hvu.id), h2 = { ...clone(h1), id: 'hvu2', name: 'Merchant 2', x: h1.x + 6 * NM, y: h1.y };
  st2.platforms.push(h2);
  const t = pscTemplate('screen', st2); t.forceIds = t.forceIds.filter(id => id !== 'hvu2'); t.objectives[0] = { ...t.objectives[0], unitIds: [hvu.id, 'hvu2'], mode: 'each' };
  const v = pcuValidateProblem(t, st2), P = v.problem, ctx = pcuContext(st2, P);
  ok('ref: the second protected merchant is a station reference (ctx.otherProt)', !v.errors.length && ctx.otherProt.join() === 'hvu2', v.errors.join('; '));
  const plan = clone(ctx.current), esc = plan.units.filter(u => !u.helo);
  esc[0].task = { kind: 'screen', relBrgDeg: 0, rangeNm: 2 }; esc[1].task = { kind: 'screen', relBrgDeg: 0, rangeNm: 2, ref: 'hvu2' };
  ok('ref: same relative station on different ships is not a separation clash', !pcuCheckPlan(plan, P).some(m => /closer than/.test(m)), pcuCheckPlan(plan, P).join('; '));
  const { pcuTaskOk } = await import('../src/sim/plannerCustom.js');
  ok('ref: a station on a ship that is not protected is not a valid task', pcuTaskOk({ kind: 'screen', relBrgDeg: 0, rangeNm: 2, ref: 'hvu2' }, P) && !pcuTaskOk({ kind: 'screen', relBrgDeg: 0, rangeNm: 2, ref: 'zzz' }, P));
  const spec = pcuTrialSpec(ctx, 'search', 0), S = pcuTrialScenario(ctx, plan, spec);
  const e1 = S.platforms.find(p => p.id === esc[1].id);
  ok('v71: in the trial every protected ship but the guide is a high-value target for red (hv)', S.platforms.find(p => p.id === 'hvu2').hv === true && !S.platforms.find(p => p.id === hvu.id).hv && !S.platforms.some(p => p.side === 'blue' && p.id !== 'hvu2' && p.hv));
  ok('ref: the trial scenario carries station.ref for that escort only', e1.station && e1.station.ref === 'hvu2' && !S.platforms.find(p => p.id === esc[0].id).station.ref);
  S.durationS = 1200; S.platforms = S.platforms.filter(p => p.side !== 'red' || p === S.platforms.find(q => q.side === 'red'));
  const red = S.platforms.find(p => p.side === 'red'); red.x = h1.x - 60 * NM; red.y = h1.y - 60 * NM; delete red.transit;
  const r = runEngagement(S, 3, { physics: 'fast', snapEvery: Infinity, keepWorld: true }), W = r.world, m2 = W.byId.hvu2, e = W.byId[esc[1].id];
  const sx = m2.x + 2 * NM * Math.sin(m2.course * Math.PI / 180), sy = m2.y + 2 * NM * Math.cos(m2.course * Math.PI / 180);
  ok('ref: in the engagement the escort keeps station 2 nm ahead of Merchant 2, not of the HVU', e.alive && Math.hypot(e.x - sx, e.y - sy) < 0.8 * NM, `${(Math.hypot(e.x - sx, e.y - sy) / NM).toFixed(2)} nm off station`);
  const T = (await import('../src/sim/plannerCustom.js')).pcuTaskWords;
  ok('ref: task words name the ship', /on Merchant 2$/.test(T(ctx, esc[1].task)));
  const ap = pscApplyPlan(st2, { ...plan, mission: 'custom' }, P), pe = (ap.platforms || st2.platforms).find(p => p.id === esc[1].id);
  ok('ref: apply puts the escort on station relative to Merchant 2 and records the reference', pe && pe.station && pe.station.ref === 'hvu2' && Math.hypot(pe.x - h2.x, pe.y - h2.y) < 2.2 * NM);
}
{ // SAU from plan roles: a prosecute-tasked escort forms the SAU even when another escort is nearer the datum
  const { runEngagement } = await import('../src/sim/engage.js'), { engBuiltinScenarios } = await import('../src/sim/engageScenarios.js');
  const B = clone(Object.values(engBuiltinScenarios()).find(x => x && x.id === 'datum'));
  const esc = B.platforms.filter(p => p.side === 'blue' && p.role === 'escort');
  if (esc.length >= 2) {
    B.doctrine = { ...(B.doctrine || {}), blue: { ...((B.doctrine || {}).blue || {}), sau: { ...(((B.doctrine || {}).blue || {}).sau || {}), size: 1 } } };
    const sauOf = sc => { const r = runEngagement(sc, 24, { physics: 'fast', snapEvery: Infinity }), ev = r.events.find(x => /as a search and attack unit/.test(x.text)); return ev ? ev.text : ''; };
    const t0 = sauOf(B), pick = esc.find(e => !t0.includes(e.name + ' detaches'));
    pick.plan = { ...(pick.plan || {}), sensors: (pick.plan && pick.plan.sensors) || {}, sau: 'lead' };
    const t1 = sauOf(B);
    ok('SAU: the ship the plan names (plan.sau) detaches instead of the doctrine choice', t0 && t1.includes(pick.name + ' detaches') && !t0.includes(pick.name + ' detaches'), `doctrine: ${t0.slice(0, 60)} | planned: ${t1.slice(0, 60)}`);
  } else ok('SAU: built-in with two escorts found', false);
}
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
