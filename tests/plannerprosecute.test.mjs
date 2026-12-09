// Planner v2, Prosecution mission (src/sim/plannerProsecute.js through the psc* entry points with mission 'prosecute'): default problem and datum,
// validation, common random numbers, the submarine start (error circle + time late), search patterns and planned dips in the engine, constraint
// repair, an Optimise run at Quick effort (contract shape, recommended >= current on the confirmation trials, reasons, escape routes, run time),
// escape-route classification on crafted evidence, apply round trip, brief, HVU variant, and no-plan identity of the built-in engagements.
// Imports the modules directly (no bundle needed). About 20-30 s.
import fs from 'node:fs';
import vm from 'node:vm';
import { pprDefaultProblem, pprValidateProblem, pprContext, pprTrialSpec, pprRunTrial, pprTrialScenario, pprPatternPoints, pprSubStart, pprCheckPlan, pprRepairPlan, pprClassifyBlindspots, pprAssessmentOf, pprSectorOf, pprApplyPlan, PPR_EFFORT } from '../src/sim/plannerProsecute.js';
import { pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, pscPlanFromState, PSC_DISCLAIMER, PSC_MISSIONS } from '../src/sim/plannerScreen.js';
import { runEngagement } from '../src/sim/engage.js';
import { engBuiltinScenarios } from '../src/sim/engageScenarios.js';
import { parseScenario } from '../src/ui/scenario.js';
import { DEMO_SCENARIOS } from '../src/ui/demos.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES } from '../src/sim/area.js';
import { sonarFromPreset } from '../src/sim/sensors.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o)), NM = 1852, isP = v => typeof v === 'number' && v >= 0 && v <= 1;
const defaults = { sonar: sonarFromPreset('vds'), target: { depth: 150 }, ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer', mode: 'parametric' }, bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, area: clone(DEFAULT_AREA), platforms: clone(DEFAULT_PLATFORMS), sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId, view: { planLayer: 'pd1', planOcean: 'none' }, planner: null };
// the classic 'prosecute' demo: two escorts and a helicopter about 28 nm south-west of a submarine reported at (10, 10) nm
const doc = DEMO_SCENARIOS.find(d => d.key === 'prosecute').build(), state = parseScenario(JSON.stringify(doc), defaults).state;

// registration, default problem, validation
ok('registered in plannerScreen PSC_MISSIONS.prosecute', !!(PSC_MISSIONS.prosecute && PSC_MISSIONS.prosecute.runGen));
const d0 = pscDefaultProblem(state, 'prosecute');
ok('default problem via psc entry: mission prosecute, datum at the reported submarine, force = blue warships and aircraft, no HVU, escape only', d0.mission === 'prosecute' && d0.hvuId === null && d0.forceIds.join() === 'own,ff2,h1' && d0.datum.x === 10 * NM && d0.datum.y === 10 * NM && d0.datum.source === 'scenario' && d0.threat.intent === 'escape' && d0.timeLimitH === 3);
{ const v = pscValidateProblem({ mission: 'prosecute', forceIds: ['own', 'tgt1', 'zzz'], datum: { x: 0, y: 0, errorNm: 99, timeLateMin: -5, courseDeg: 400 }, roles: { own: 'screen', ff2: 'boss' }, threat: { count: 2, escapeNm: 4, intent: 'attack', evasion: 'sideways' }, timeLimitH: 50, effort: 'silly' }, state);
  const p = v.problem;
  ok('validate: force filtered, error and time late clamped, course wrapped, escape ring pushed outside the error circle, one submarine, no HVU -> escape, screen role dropped, bad effort', p.forceIds.join() === 'own' && p.datum.errorNm === 30 && p.datum.timeLateMin === 0 && p.datum.courseDeg === 40 && p.threat.escapeNm > p.datum.errorNm && p.threat.count === 1 && p.threat.intent === 'escape' && p.threat.evasion === 'mixed' && !p.roles.own && !p.roles.ff2 && p.timeLimitH === 12 && p.effort === 'balanced' && v.warnings.length >= 4, v.warnings.join(' | ')); }
const problem = { ...d0, effort: 'quick', seed: 3 };
const vp = pprValidateProblem(problem, state), ctx = pprContext(state, vp.problem);
ok('current plan: the doctrine search (datum in the picture, SAU at T+0), one lead and one support, release at PROBSUB, no buoys', ctx.current.search === 'doctrine' && ctx.current.attack === 'certain' && ctx.current.units.filter(u => u.role === 'lead').length === 1 && ctx.current.buoys === null && ctx.current.units.find(u => u.helo).helo.pattern === 'reserve');

// CRN, submarine start and trial mechanics
{ const a = pprTrialSpec(ctx.problem, 'search', 2, 40, 2), b = pprTrialSpec(ctx.problem, 'search', 2, 40, 2), c = pprTrialSpec(ctx.problem, 'confirm', 2, 40, 2);
  ok('CRN: same trial spec for the same set and index; another set, another seed', JSON.stringify(a) === JSON.stringify(b) && a.seed !== c.seed);
  const all = Array.from({ length: 30 }, (_, i) => pprTrialSpec(ctx.problem, 'confirm', i, 40, 2));
  ok('trial specs: evasion profiles mixed, speed and depth within each profile, start inside error circle + time-late run', ['quiet', 'deep', 'fast'].every(k => all.some(s => s.profile === k)) && all.every(s => { const q = pprSubStart(ctx.D, s), r = Math.hypot(q.x - ctx.D.x, q.y - ctx.D.y) / NM; return r <= ctx.D.errorNm + s.speedKn * 0.5 + 1e-6; })); }
const spec = pprTrialSpec(ctx.problem, 'search', 1, ctx.layer0, ctx.ss0, ctx.awayDeg, false);
const planned = pprRepairPlan({ ...clone(ctx.current), search: 'planned', units: ctx.current.units.map((u, k) => (u.helo ? { ...u, helo: { pattern: 'dip-datum', radiusNm: 2, intervalMin: 15 } } : { ...u, pattern: { kind: k ? 'ring' : 'expanding-square', sizeNm: k ? 6 : 3, rotDeg: 0, speedKn: 10 } })) }, ctx.problem);
{ const r1 = pprRunTrial(ctx, ctx.current, spec), r2 = pprRunTrial(ctx, clone(ctx.current), spec);
  ok('determinism: the same plan on the same trial gives the identical result', JSON.stringify(r1) === JSON.stringify(r2), JSON.stringify(r1));
  const thr = S => JSON.stringify(S.platforms.filter(p => p.side === 'red').map(p => [p.x, p.y, p.depthM, p.transit, p.radiatedDB, p.speedKn]).concat([S.env]));
  ok('CRN: two different plans face the identical submarine and environment', thr(pprTrialScenario(ctx, ctx.current, spec)) === thr(pprTrialScenario(ctx, planned, spec)));
  const Sd = pprTrialScenario(ctx, ctx.current, spec), Sp = pprTrialScenario(ctx, planned, spec);
  ok('doctrine search puts the datum in the picture and forms the SAU at T+0; a planned search does not, its ships fly patterns and the helicopter planned dips', Sd.script.some(e => e.do === 'initialDatum' && e.ageS === 1800 && e.radiusNm === 3) && Sd.script.some(e => e.do === 'formSAU' && e.at === 0) && !Sp.script.some(e => e.do === 'initialDatum') && Sp.platforms.filter(p => p.plan && p.plan.patrol).length === 2 && Sp.platforms.find(p => p.role === 'helo').plan.helo.points.length === 8);
  const Sa = pprTrialScenario(ctx, { ...planned, attack: 'probable' }, spec);
  ok('attack criterion reaches the doctrine (release at POSSUB HIGH)', Sa.doctrine.blue.release.classification === 'probable' && Sd.doctrine.blue.release.classification === 'certain'); }
{ const D = ctx.D, ring = pprPatternPoints(D, { kind: 'ring', sizeNm: 6, rotDeg: 0, speedKn: 10 }), sq = pprPatternPoints(D, { kind: 'expanding-square', sizeNm: 3, rotDeg: 90, speedKn: 8 }), sec = pprPatternPoints(D, { kind: 'sector', sizeNm: 4, rotDeg: 0, speedKn: 10 });
  ok('pattern points: ring of 8 at 6 nm; expanding square starts on the datum, first leg east, growing; sector returns to the datum', ring.length === 8 && ring.every(q => Math.abs(Math.hypot(q.x - D.x, q.y - D.y) - 6 * NM) < 1) && sq[0].x === D.x && sq[1].x > D.x && Math.abs(sq[1].y - D.y) < 1 && sq.length === 9 && sq.every(q => q.speedKn === 8) && sec.filter(q => q.x === D.x && q.y === D.y).length === 3); }
// the engine flies a planned ring until the SAU forms
{ const far = { ...spec, errFrac: 0, speedKn: 3, profile: 'quiet', headingDeg: 0, endS: 3 * 3600 }, S = pprTrialScenario(ctx, planned, far);
  S.sense = { ...(S.sense || {}), falseRatePerHour: 0 };
  S.platforms = S.platforms.map(p => (p.side === 'red' ? { ...p, x: p.x + 60 * NM, y: p.y + 60 * NM, transit: { ...p.transit, x: p.x + 90 * NM, y: p.y + 90 * NM } } : p));
  const r = runEngagement(S, far.seed, { physics: 'fast', snapEvery: 300 }), fr = r.timeline.map(f => f.platforms.find(p => p.id === 'ff2')).filter(Boolean).slice(-4);
  ok('engine: a ship on a planned ring circles the datum at its radius once there (no contact); the helicopter flies its planned dips', fr.length && fr.every(p => Math.abs(Math.hypot(p.x - ctx.D.x, p.y - ctx.D.y) / NM - 6) < 1.2) && r.events.some(e => /barrier dip/.test(e.text)), JSON.stringify(fr.map(p => (Math.hypot(p.x - ctx.D.x, p.y - ctx.D.y) / NM).toFixed(1)))); }

// constraints
{ const plan = clone(planned); plan.units[0].sensors.forEach(s => { if (s.kind !== 'towed') s.mode = 'active'; }); plan.buoys = { n: 12, radiusNm: 5, type: 'buoyA' }; plan.attack = 'probable';
  plan.units[1].pattern = { ...plan.units[0].pattern };
  const P2 = { ...ctx.problem, constraints: { ...ctx.problem.constraints, emcon: 'passive', attack: 'certain', helo: { available: true, maxAirborne: 0 } } }, v = pprCheckPlan(plan, P2), rp = pprRepairPlan(plan, P2);
  ok('check: separation, EMCON, helicopters airborne, buoy limit and fixed release reported', v.length >= 5, v.join(' | '));
  ok('repair: the repaired plan meets every constraint', pprCheckPlan(rp, P2).length === 0, pprCheckPlan(rp, P2).join(' | ')); }

// blind spots: crafted evidence (sectors wrap round north)
{ const mk = (sector, band, kill) => ({ kill, reacq: 0, reacqMin: null, escLost: 0, hvuLost: 0, end: { brg: sector * 45, distNm: 15, band, sector, away: 1 }, endS: 3600 });
  const rs = [mk(7, 'deep', 0), mk(7, 'deep', 0), mk(0, 'deep', 0), mk(0, 'deep', 0), mk(3, 'above layer', 0), mk(2, 'below layer', 1), mk(4, 'deep', 1), mk(5, 'deep', 1)];
  const A0 = pprAssessmentOf(rs, ctx.problem), b = A0.blindspots[0];
  ok('assessment of crafted runs: 8 sectors, kill 3/8, escape cluster north-west + north (wraps), deep', A0.sectors.length === 8 && Math.abs(A0.measure.p - 3 / 8) < 1e-9 && b && b.sectors.sort().join() === '0,7' && b.depthBand === 'deep' && b.sector.fromDeg === 292.5 && b.sector.toDeg === 22.5 && pprSectorOf(350) === 0 && pprSectorOf(23) === 1, JSON.stringify(b));
  const cs = [{ sectors: [2], depthBand: 'deep', share: 0.3 }], base = { recRate: () => 0.3, recKill: 0.5 };
  const k1 = pprClassifyBlindspots(cs, { ...base, alts: [{ label: 'X', rate: () => 0.1, kill: 0.5 }] })[0], k2 = pprClassifyBlindspots(cs, { ...base, alts: [{ label: 'Y', rate: () => 0.1, kill: 0.2 }], assets: [{ label: 'one more helicopter', rate: () => 0.1, recRateExtra: () => 0.4, kill: 0.6, killBase: 0.4, n: 4 }] })[0], k3 = pprClassifyBlindspots(cs, { ...base, alts: [], assets: [] })[0];
  ok('escape-route classes on crafted evidence: closable / needs-assets (an alternative that costs kills does not count) / environment (unmitigable)', k1.kind === 'closable' && k2.kind === 'needs-assets' && k3.kind === 'environment' && k3.fix === null && /UNMITIGABLE/.test(k3.text) && /to the east \(068-113\)/.test(k3.text), k3.text); }

// assessment and optimisation through the psc entry points
const shapeA = (a, n) => a.mission === 'prosecute' && isP(a.measure.p) && a.measure.lo <= a.measure.p && a.measure.p <= a.measure.hi && a.measure.n === n && a.measure.key === 'kill' && isP(a.second.p) && a.second.key === 'reacquire' && isP(a.escorts.pAllSurvive)
  && ['green', 'amber', 'red'].includes(a.light) && a.sectors.length === 8 && a.depthBands.length === 3 && Array.isArray(a.blindspots) && Array.isArray(a.ends);
const A = pscAssess(state, problem, { trials: { confirm: 4 } }), A2 = pscAssess(state, problem, { trials: { confirm: 4 } });
ok('assessment: prosecution shape (kill, regained, escorts, light, 8 sectors, depth bands)', shapeA(A, 4), JSON.stringify(A.measure));
ok('determinism: the same assessment twice', JSON.stringify({ ...A, runtimeMs: 0 }) === JSON.stringify({ ...A2, runtimeMs: 0 }));
const t0 = Date.now(); let prog = 0; const R = pscOptimise(state, problem, { onProgress: () => prog++ }), secs = (Date.now() - t0) / 1000;
ok(`optimise at Quick: result shape, headline, disclaimer, progress (${secs.toFixed(1)} s)`, R.mission === 'prosecute' && shapeA(R.current, PPR_EFFORT.quick.confirm) && R.recommended.plan.mission === 'prosecute' && typeof R.headline === 'string' && R.headline.length > 20 && R.disclaimer === PSC_DISCLAIMER && prog > 0 && Array.isArray(R.reasons) && Array.isArray(R.residual) && Array.isArray(R.sensitivity) && Array.isArray(R.constraintCosts), R.headline);
ok('optimise at Quick: runs in under about 30 s in Node', secs < 35, `${secs.toFixed(1)} s`);
{ const k = a => [a.measure.p, a.second.p], c = k(R.current), r = k(R.recommended.assessment);
  ok('optimise: recommended >= current on the confirmation trials (lexicographic: kill, then regained; status-quo guard)', r[0] > c[0] + 1e-9 || (Math.abs(r[0] - c[0]) < 1e-9 && r[1] >= c[1] - 1e-9) || R.keptCurrent, `${c} -> ${r}`); }
ok('optimise: the recommendation meets the constraints; reasons carry kill deltas and unit ids; escape routes classed with sectors', pprCheckPlan(R.recommended.plan, R.problem).length === 0 && R.reasons.every(q => Number.isFinite(q.delta) && Number.isFinite(q.deltaReacq) && Array.isArray(q.unitIds) && typeof q.text === 'string' && !/undefined|NaN/.test(q.text)) && R.residual.every(b => ['closable', 'needs-assets', 'environment'].includes(b.kind) && b.sector && typeof b.text === 'string'));
ok('optimise: sensitivity lines start from the card figure and name the assumption', R.sensitivity.every(s => /kill \d+ % -> \d+ %/.test(s.text)) && R.sensitivity.length === PPR_EFFORT.quick.sens);

// apply, current plan read back, brief
{ const st2 = { ...state, planner2: { problem } }, plan = R.recommended.plan.search === 'planned' ? R.recommended.plan : pprRepairPlan({ ...planned, buoys: { n: 6, radiusNm: 6, type: 'buoyP' } }, ctx.problem);
  const ap = pscApplyPlan(st2, plan), P = ap.platforms, ship = plan.units.find(u => u.pattern);
  ok('apply: searching ships get their pattern as waypoints and a recorded prosecutePlan (and barrierPlan patrol for Play it out); buoys become Scenario buoy units', P.find(p => p.id === ship.id).prosecutePlan && P.find(p => p.id === ship.id).waypoints.length === 32 && P.find(p => p.id === ship.id).barrierPlan.patrol.length >= 2 && (!plan.buoys || P.filter(p => p.prosecuteBuoy).length === plan.buoys.n) && ap.prosecute && ap.prosecute.search === 'planned');
  const back = pscPlanFromState({ ...state, platforms: P }, vp.problem);
  ok('apply round trip: the current plan read back is the applied planned search, patterns and buoy ring', back.search === 'planned' && JSON.stringify(back.units.filter(u => u.pattern).map(u => u.pattern)) === JSON.stringify(plan.units.filter(u => u.pattern).map(u => u.pattern)) && (!plan.buoys || (back.buoys.n === plan.buoys.n && Math.abs(back.buoys.radiusNm - plan.buoys.radiusNm) < 0.1)));
  ok('apply is pure: the input state is unchanged', !state.platforms.some(p => p.prosecutePlan || p.prosecuteBuoy));
  const md = pscBriefText(R);
  ok('brief: prosecution sections (BLUF, datum, recommended, escape routes, sectors, constraints, sensitivity, assumptions, disclaimer), no undefined/NaN', /# Prosecution plan brief/.test(md) && /## Datum/.test(md) && /## Recommended prosecution/.test(md) && /## Escape routes that stay/.test(md) && /## Sensitivity/.test(md) && /## Assumptions/.test(md) && /Disclaimer/.test(md) && !/undefined|NaN/.test(md), md.slice(0, 200)); }

// HVU variant: a merchant in company makes it the HVU; the threat may go for it
{ const st3 = { ...state, platforms: state.platforms.concat([{ id: 'hvu', name: 'HVU', side: 'blue', kind: 'surface', cls: 'merchant', x: -6 * NM, y: -14 * NM, z: 0, course: 45, speed: 6 }]) };
  const d3 = pprDefaultProblem(st3), v3 = pprValidateProblem({ ...d3, roles: { ff2: 'screen' }, threat: { ...d3.threat, intent: 'attack' } }, st3), c3 = pprContext(st3, v3.problem);
  const s3 = pprTrialSpec(c3.problem, 'search', 0, c3.layer0, c3.ss0, c3.awayDeg, true), S3 = pprTrialScenario(c3, c3.current, s3);
  ok('HVU: default problem picks the merchant, intent mixed; with intent attack the submarine has no transit goal and the run ends only if the HVU is sunk', d3.hvuId === 'hvu' && d3.threat.intent === 'mixed' && s3.attack && !S3.platforms.find(p => p.side === 'red').transit && S3.victory.red === 'hvuSunk' && S3.convoy && S3.convoy.hvu === 'hvu');
  const plan = clone(c3.current); plan.hvu.open = true; plan.units.find(u => u.id === 'ff2').role = 'screen'; plan.units.find(u => u.id === 'ff2').station = { relBrgDeg: 0, rangeNm: 3 };
  const S4 = pprTrialScenario(c3, plan, s3);
  ok('HVU: a screen ship takes a station on the HVU; "HVU opens the datum" turns the base course away from it', S4.platforms.find(p => p.id === 'ff2').station.rangeNm === 3 && Math.abs(S4.convoy.baseCourse - Math.atan2(-16, -24) * 180 / Math.PI - 360) < 1 && S4.doctrine.blue.sau.size === 1); }

// no-plan identity: built-in engagements carry none of the planner fields, and the datum demo replays identically
{ const B = engBuiltinScenarios(), r1 = runEngagement(B.datum, 7, { physics: 'fast', snapEvery: Infinity }), r2 = runEngagement(engBuiltinScenarios().datum, 7, { physics: 'fast', snapEvery: Infinity });
  ok('no plan: built-in scenarios carry no patrol, dip-line or transit fields; the datum demo replays bit-identically', Object.values(B).every(S => S.platforms.every(p => !p.transit && !(p.plan && (p.plan.patrol || (p.plan.helo && p.plan.helo.points))))) && JSON.stringify(r1.events) === JSON.stringify(r2.events) && JSON.stringify(r1.outcome) === JSON.stringify(r2.outcome)); }

// the built planner worker, once build.mjs bundles plannerProsecute (skipped until then)
if (fs.existsSync('dist/planner-worker.js') && fs.readFileSync('dist/planner-worker.js', 'utf8').includes('pprRunGen')) {
  const src = fs.readFileSync('dist/planner-worker.js', 'utf8'), out = [];
  const sb = { self: { postMessage: m => out.push(m) }, setTimeout, clearTimeout, console, performance, Date, Math, JSON }; sb.self.onmessage = null; vm.createContext(sb); vm.runInContext(src, sb);
  sb.self.onmessage({ data: { type: 'psc-start', id: 1, kind: 'assess', state: JSON.parse(JSON.stringify(state)), problem, opts: { trials: { confirm: 4 } } } });
  const t1 = Date.now(); while (!out.some(m => m.type === 'psc-result' || m.type === 'psc-error') && Date.now() - t1 < 60000) await new Promise(r => setTimeout(r, 50));
  const res = out.find(m => m.type === 'psc-result');
  ok('worker: psc-start with mission prosecute answers the same assessment as Node', res && res.result.mission === 'prosecute' && res.result.measure.p === A.measure.p && JSON.stringify(res.result.sectors) === JSON.stringify(A.sectors), JSON.stringify(out.find(m => m.type === 'psc-error') || '').slice(0, 300));
} else console.log('SKIP worker: dist/planner-worker.js does not bundle plannerProsecute yet (see docs/PLANNER_V2_PROSECUTE_UI.md, build order)');

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
