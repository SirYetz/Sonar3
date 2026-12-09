// Planner v2, second mission: BARRIER (stop a submarine passing through a gap / choke point). Pure, DOM-free (Node, planner worker, page).
// Registered in sim/plannerScreen.js PSC_MISSIONS.barrier, so the psc* entry points and the worker's psc-* messages serve it when the Problem has
// mission: 'barrier'. Same machinery as the screen: every candidate barrier (a Plan) is judged by SEEDED ENGAGEMENT RUNS of the user's own
// scenario with common random numbers, three disjoint seed sets (search / confirm / extra), a status-quo guard, ablation reasons, blind-spot
// classes (closable / needs-assets / environment), constraint costs and sensitivity.
// OBJECTIVE (lexicographic): P(the transiting submarine is detected, held at POSSUB HIGH or better, BEFORE it crosses the barrier line); then
// P(it is killed before it gets PBR_PAST_NM beyond the line); then fewer escort losses. Kill is the second measure because a barrier exists to
// stop the boat: a transiting submarine rarely shoots (only counter-fire at a prosecuting escort), so escort losses are near zero in almost
// every trial and would not separate plans; they stay as the tie-break and on the card.
// BARRIER LINE: two map points A and B. Positions along it are fractions f (0 at A, 1 at B); offsets are metres along the right-hand normal of
// A->B (positive = right of A->B). Blind spots are gaps along the line: K segments x the submarine's depth band at its crossing.
// MODEL LIMITS [placeholder assumptions, stated in the brief]: one transit per trial, starting PBR_START_NM (+-20 %) before the line, heading
// within +-25 deg of straight across, at a speed and depth drawn from the threat spread; the transiting boat follows the red 'transit' doctrine
// (engageDoctrine edRedTransit). Pre-laid sonobuoys are in the water at T+0. Fast analytic acoustics, as for the screen.
import { efsScenarioFromState } from './engageFromScenario.js';
import { engCreateWorld, engStep } from './engage.js';
import { ENG_NM, ENG_SENSORS } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { terrainDepth, terrainIsLand } from './area.js';
import { sonarFromPreset } from './sensors.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { plnWilson } from './plannerEval.js';
import { PSC_MISSIONS, PSC_SEA_WIND, PSC_LIGHT, PSC_DISCLAIMER, PSC_BANDS, pscBandOf, pscDepthBand, pscBandDepth, pscCanActive, pscAssignFreqs, pscPct, pscPts } from './plannerScreen.js';

export const PBR_PATTERNS = ['station', 'racetrack', 'sprint-drift'];
// Patrol speeds and legs [placeholder]: station = a 2 nm leg along the line at 5 kn; racetrack at 10 kn; sprint-and-drift = 10 min at 18 kn
// (deaf) then 20 min at 4 kn (listening).
export const PBR_SPEED = { station: 5, racetrack: 10, sprint: 18, drift: 4 };
const PBR_STATION_LEG_NM = 2, PBR_SPRINT_S = 600, PBR_DRIFT_S = 1200;
// Threat geometry [placeholder]: start 10 nm (+-20 %) before the line, aim 8 nm beyond it; the trial ends 3 nm beyond (the boat is through).
export const PBR_START_NM = 10, PBR_PAST_NM = 3, PBR_GOAL_NM = 8;
// Pre-laid buoy line offset toward the threat side (nm) and the dip spacing of a helicopter dip line (nm) [placeholder].
const PBR_BUOY_OFF_NM = 1.5, PBR_DIP_SPACING_NM = 4;
// Trial counts per effort (same keys as the screen's PSC_EFFORT). A barrier trial simulates 1-3 h and costs about 0.55 s in Node (gap demo,
// fast acoustics), so the counts are lower than the screen's to keep the same wall time: Quick about 30 s, Balanced about 1.5-2 min.
export const PBR_EFFORT = {
  quick: { search: 3, searchBudget: 18, confirm: 8, ablate: 4, extra: 2, full: 0, finalists: 1, reasons: 3, sens: 2 },
  balanced: { search: 6, searchBudget: 40, confirm: 18, ablate: 8, extra: 5, full: 0, finalists: 2, reasons: 4, sens: 3 },
  thorough: { search: 8, searchBudget: 120, confirm: 40, ablate: 12, extra: 10, full: 0, finalists: 3, reasons: 6, sens: 5 },
};
const PBR_DEG = Math.PI / 180;
const pbrNorm = b => ((b % 360) + 360) % 360;
const pbrClone = o => JSON.parse(JSON.stringify(o));
const pbrR1 = v => Math.round(v * 10) / 10;
const pbrR2 = v => Math.round(v * 100) / 100;
const pbrFin = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const pbrClampN = (v, lo, hi, d) => Math.min(hi, Math.max(lo, pbrFin(v, d)));
const pbrBearing = (x0, y0, x1, y1) => pbrNorm(Math.atan2(x1 - x0, y1 - y0) / PBR_DEG);
const pbrNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pbrSum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
const PBR_COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Compass word of a bearing: 'north-east'. */
export const pbrCompass = b => PBR_COMPASS[Math.round(pbrNorm(b) / 45) % 8];

// ---------------- line geometry ----------------
/** Geometry of a barrier line {a, b}: length L (m), unit vector u (A->B) and right-hand normal n. */
export function pbrGeom(line) {
  const dx = line.b.x - line.a.x, dy = line.b.y - line.a.y, L = Math.max(1, Math.hypot(dx, dy)), ux = dx / L, uy = dy / L;
  return { a: line.a, b: line.b, L, ux, uy, nx: uy, ny: -ux, nBrg: pbrBearing(0, 0, uy, -ux) };
}
/** Map point at fraction f along the line, offset off metres along the normal. */
export const pbrAt = (G, f, off = 0) => ({ x: G.a.x + f * G.L * G.ux + off * G.nx, y: G.a.y + f * G.L * G.uy + off * G.ny });
/** Line coordinates of a map point: f (fraction along), d (signed metres along the normal). */
export const pbrCoords = (G, x, y) => ({ f: ((x - G.a.x) * G.ux + (y - G.a.y) * G.uy) / G.L, d: (x - G.a.x) * G.nx + (y - G.a.y) * G.ny });
/** Number of line segments for the blind-spot map: about 4 nm each, 4 to 8. */
export const pbrSegments = G => Math.max(4, Math.min(8, Math.round(G.L / (4 * ENG_NM))));

// ---------------- problem ----------------
const pbrForceOf = P => P.filter(p => p.side === 'blue' && ((p.kind === 'surface' && p.cls !== 'merchant') || p.kind === 'helicopter' || p.kind === 'fixedwing') && !p.barrierBuoy);
/**
 * Default barrier line from the scenario: through the centre of the blue force, square to the direction from the red submarines (or from the
 * south when there are none), long enough to cover the force (at least 20 nm). When the seabed is an imported grid with land, the line is
 * clipped to the water gap on either side of the centre (source 'map'); otherwise source 'auto'.
 */
export function pbrDefaultLine(state) {
  const P = (state && state.platforms) || [], F = pbrForceOf(P).filter(p => p.kind === 'surface'), R = P.filter(p => p.side === 'red' && p.kind === 'submarine');
  const avg = L => ({ x: L.reduce((a, p) => a + p.x, 0) / L.length, y: L.reduce((a, p) => a + p.y, 0) / L.length });
  const c = F.length ? avg(F) : { x: 0, y: 0 }, r = R.length ? avg(R) : { x: c.x, y: c.y - 15 * ENG_NM };
  const ax = Math.atan2(c.x - r.x, c.y - r.y) || 0, ux = Math.cos(ax), uy = -Math.sin(ax);
  let half = 10 * ENG_NM; for (const p of F) half = Math.max(half, Math.abs((p.x - c.x) * ux + (p.y - c.y) * uy) + 3 * ENG_NM);
  half = Math.min(half, 30 * ENG_NM);
  let h0 = half, h1 = half, src = 'auto';
  const A = state && state.area;
  if (A && A.terrain && A.terrain.type === 'grid' && A.terrain.grid) {
    const edge = sgn => { for (let s = 0; s <= 40 * ENG_NM; s += 250) if (terrainIsLand(A, c.x + sgn * s * ux, c.y + sgn * s * uy)) return s; return null; };
    const e0 = edge(-1), e1 = edge(1);
    if (e0 !== null && e1 !== null && e0 + e1 >= 2 * ENG_NM) { h0 = e0; h1 = e1; src = 'map'; }
  }
  const rd = v => Math.round(v / 10) * 10;
  return { a: { x: rd(c.x - h0 * ux), y: rd(c.y - h0 * uy) }, b: { x: rd(c.x + h1 * ux), y: rd(c.y + h1 * uy) }, source: src };
}
/** Default barrier Problem from the app state. */
export function pbrDefaultProblem(state) {
  const P = (state && state.platforms) || [], line = pbrDefaultLine(state), G = pbrGeom(line);
  const subs = P.filter(p => p.side === 'red' && p.kind === 'submarine'), cls = [...new Set(subs.map(p => p.cls).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine'))];
  const sides = [...new Set(subs.map(p => (pbrCoords(G, p.x, p.y).d >= 0 ? 'right' : 'left')))];
  return {
    mission: 'barrier', hvuId: null, forceIds: pbrForceOf(P).map(p => p.id), line,
    patterns: {}, durationH: 6,
    constraints: { emcon: 'active-allowed', minSepNm: 2, maxOffNm: 5, helo: { available: true, maxAirborne: 1 }, buoys: { available: true, max: 8 } },
    threat: { classes: cls.length ? cls : ['submarineDiesel'], count: 1, from: sides.length === 1 ? sides[0] : 'either', speedKn: [4, 8], depthM: [60, 200] },
    uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1, crossSpread: 'wide' },
    effort: 'balanced', seed: 1,
  };
}
const pbrPt = (q, d) => (q && Number.isFinite(+q.x) && Number.isFinite(+q.y) ? { x: +q.x, y: +q.y } : d);
/** Validated copy of a barrier Problem: { problem, warnings }. */
export function pbrValidateProblem(p, state = null) {
  const d = pbrDefaultProblem(state || { platforms: [] }), s = p && typeof p === 'object' ? p : {}, w = [];
  const c = s.constraints || {}, dc = d.constraints, th = s.threat || {}, u = s.uncertainty || {}, L0 = s.line || {};
  let line = { a: pbrPt(L0.a, d.line.a), b: pbrPt(L0.b, d.line.b), source: ['map', 'user', 'auto'].includes(L0.source) ? L0.source : 'user' };
  const len = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y) / ENG_NM;
  if (len < 2 || len > 80) { w.push(`barrier line ${len.toFixed(1)} nm long (needs 2-80 nm); using the default line`); line = d.line; }
  const rng2 = (a, lo, hi, dd) => { const v = Array.isArray(a) && a.length === 2 ? a.map(x => pbrClampN(x, lo, hi, NaN)) : dd; if (!v.every(Number.isFinite)) return dd; return v[0] <= v[1] ? v : [v[1], v[0]]; };
  const pats = {}; for (const [k, v] of Object.entries(s.patterns && typeof s.patterns === 'object' ? s.patterns : {})) if (PBR_PATTERNS.includes(v)) pats[String(k)] = v;
  const out = {
    mission: 'barrier', hvuId: null, forceIds: Array.isArray(s.forceIds) ? s.forceIds.map(String) : d.forceIds, line, patterns: pats, durationH: pbrClampN(s.durationH, 1, 24, 6),
    constraints: { emcon: c.emcon === 'passive' ? 'passive' : 'active-allowed', minSepNm: pbrClampN(c.minSepNm, 0.2, 15, dc.minSepNm), maxOffNm: pbrClampN(c.maxOffNm, 0, 20, dc.maxOffNm),
      helo: { available: !(c.helo && c.helo.available === false), maxAirborne: Math.round(pbrClampN(c.helo && c.helo.maxAirborne, 0, 8, 1)) },
      buoys: { available: !(c.buoys && c.buoys.available === false), max: Math.round(pbrClampN(c.buoys && c.buoys.max, 0, 16, 8)) } },
    threat: { classes: (Array.isArray(th.classes) ? th.classes : []).filter(k => PLATFORM_CLASSES[k] && PLATFORM_CLASSES[k].kind === 'submarine'), count: Math.round(pbrClampN(th.count, 1, 2, 1)),
      from: ['either', 'left', 'right'].includes(th.from) ? th.from : d.threat.from, speedKn: rng2(th.speedKn, 1, 20, d.threat.speedKn), depthM: rng2(th.depthM, 20, 400, d.threat.depthM) },
    uncertainty: { layerDepthM: pbrClampN(u.layerDepthM, 0, 200, 20), frontNm: pbrClampN(u.frontNm, 0, 30, 3), seaState: Math.round(pbrClampN(u.seaState, 0, 3, 1)), crossSpread: u.crossSpread === 'narrow' ? 'narrow' : 'wide' },
    effort: PBR_EFFORT[s.effort] ? s.effort : 'balanced', seed: Math.round(pbrFin(s.seed, 1)) >>> 0,
  };
  if (!out.threat.classes.length) { out.threat.classes = d.threat.classes; if (Array.isArray(th.classes) && th.classes.length) w.push('threat classes not recognised; using the scenario\'s submarine classes'); }
  if (state) {
    const P = state.platforms || [], ok = new Set(pbrForceOf(P).map(q => q.id));
    const bad = out.forceIds.filter(id => !ok.has(id));
    if (bad.length) { w.push(`force units ignored (not blue warships or aircraft): ${bad.join(', ')}`); out.forceIds = out.forceIds.filter(id => ok.has(id)); }
    if (!out.forceIds.some(id => P.some(q => q.id === id && q.kind === 'surface'))) w.push('no blue warship in the force: a barrier needs at least one');
  }
  return { problem: out, warnings: w };
}

// ---------------- context and plans ----------------
/** Context: the base engagement scenario (blue = the force only, no HVU), the line geometry, segments, layer, sea state and the current plan. */
export function pbrContext(state, problem) {
  const keep = new Set(problem.forceIds), P0 = state.platforms || [];
  const st = { ...state, planner: { ...(state.planner && typeof state.planner === 'object' ? state.planner : {}), hvuId: null, barrier: null } };
  st.platforms = P0.filter(p => (p.side !== 'blue' || keep.has(p.id) || (p.kind === 'buoy' && !p.barrierBuoy)) && !(p.side === 'blue' && p.cls === 'merchant'));
  if (!st.platforms.some(p => p.side === 'red' && p.kind === 'submarine')) st.platforms.push({ id: 'pbr_sub', name: 'Submarine', side: 'red', kind: 'submarine', cls: problem.threat.classes[0], x: 0, y: 0, z: 100, course: 0, speed: 2 });
  const r = efsScenarioFromState(st, { name: 'Barrier trial', noThreats: true });
  if (r.errors.length) throw new Error('planner: the scenario cannot be played out: ' + r.errors.join('; '));
  const base = r.scenario, escorts = base.platforms.filter(p => p.side === 'blue' && p.role === 'escort'), helos = base.platforms.filter(p => p.side === 'blue' && p.role === 'helo');
  if (!escorts.length) throw new Error('planner: the barrier needs at least one blue warship in the force');
  const O = state.ocean || {}, layer0 = Number.isFinite(O.mixedLayerDepth) && O.mixedLayerDepth > 0 ? O.mixedLayerDepth : 60;
  const wind0 = state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6;
  let ss0 = 0; PSC_SEA_WIND.forEach((v, i) => { if (Math.abs(v - wind0) < Math.abs(PSC_SEA_WIND[ss0] - wind0)) ss0 = i; });
  const G = pbrGeom(problem.line);
  const ctx = { state: st, problem, base, warnings: r.warnings.filter(t => !/high-value unit/.test(t)), escorts, helos, layer0, ss0, G, K: pbrSegments(G), names: Object.fromEntries(base.platforms.map(p => [p.id, p.name])), src: Object.fromEntries(P0.map(p => [p.id, p])) };
  ctx.current = pbrPlanFromState(state, problem, ctx);
  return ctx;
}
const pbrSpecOk = q => !!(q && PBR_PATTERNS.includes(q.pattern) && [q.f0, q.f1, q.offNm].every(Number.isFinite));
/**
 * The CURRENT barrier as a Plan. A ship that carries a barrier patrol recorded by a previous pbrApplyPlan keeps it; any other ship has patrol
 * null, meaning "as set up in the Scenario" (its own course, speed and waypoints; screen passive). Helicopters keep a recorded pattern or stay
 * in reserve; Planner-laid barrier buoys in the Scenario become the plan's buoy line.
 */
export function pbrPlanFromState(state, problem, ctx0 = null) {
  const ctx = ctx0 || pbrContext(state, problem), P = state.platforms || [], G = ctx.G, units = [];
  for (const e of ctx.escorts) {
    const p = P.find(q => q.id === e.id) || e, bp = p.barrierPlan && pbrSpecOk(p.barrierPlan.spec) ? p.barrierPlan : null;
    const mode = bp && p.screen && p.screen.mode === 'active' && problem.constraints.emcon !== 'passive' ? 'active' : 'passive';
    const sensors = e.sensors.map(k => {
      const def = ENG_SENSORS[k], son = p.sonar && p.sonar.preset && ({ hullLF: 'hull', vds: 'vds', towed: 'towed' })[p.sonar.preset] === k ? p.sonar : null;
      return { kind: k, mode: pscCanActive(k) ? mode : 'passive', depthM: k === 'hull' ? def.depth : Math.round(son && Number.isFinite(son.depth) ? son.depth : def.depth), freqHz: Math.round(son && Number.isFinite(son.f) ? son.f : def.f) };
    });
    units.push({ id: e.id, name: e.name, patrol: bp ? pbrClone(bp.spec) : null, sensors, helo: null });
  }
  for (const e of ctx.helos) {
    const p = P.find(q => q.id === e.id) || e, hp = p.heloPlan && p.heloPlan.pattern === 'dip-line' && problem.constraints.helo.available ? p.heloPlan : null;
    units.push({ id: e.id, name: e.name, patrol: null, sensors: [{ kind: 'dip', mode: problem.constraints.emcon === 'passive' ? 'passive' : 'active', depthM: 150, freqHz: ENG_SENSORS.dip.f }],
      helo: hp ? { pattern: 'dip-line', f0: pbrClampN(hp.f0, 0, 1, 0), f1: pbrClampN(hp.f1, 0, 1, 1), intervalMin: pbrClampN(hp.intervalMin, 5, 120, 20) } : { pattern: 'reserve', f0: 0, f1: 1, intervalMin: 20 } });
  }
  const bb = P.filter(q => q.barrierBuoy && q.kind === 'buoy');
  let buoys = null;
  if (bb.length) { const cs = bb.map(q => pbrCoords(G, q.x, q.y)); buoys = { n: bb.length, f0: pbrR2(Math.max(0, Math.min(...cs.map(c => c.f)))), f1: pbrR2(Math.min(1, Math.max(...cs.map(c => c.f)))), offNm: pbrR1(cs.reduce((a, c) => a + c.d, 0) / cs.length / ENG_NM), type: bb.some(q => q.sonar && (q.sonar.SL || 0) > 0) ? 'buoyA' : 'buoyP' }; }
  return { mission: 'barrier', units, buoys, line: pbrClone(problem.line) };
}
/** Patrol of a unit as a closed loop of map points {x, y, speedKn} (speed of the leg after the point). */
export function pbrPatrolPoints(G, q) {
  const off = q.offNm * ENG_NM, fc = (q.f0 + q.f1) / 2;
  if (q.pattern === 'station') { const h = PBR_STATION_LEG_NM * ENG_NM / 2 / G.L; return [pbrAt(G, fc - h, off), pbrAt(G, fc + h, off)].map(p => ({ ...p, speedKn: PBR_SPEED.station })); }
  const f0 = Math.min(q.f0, q.f1), f1 = Math.max(q.f0, q.f1), span = Math.max((f1 - f0) * G.L, 0.5 * ENG_NM), s0 = fc * G.L - span / 2;
  if (q.pattern === 'racetrack') { const v = Number.isFinite(q.speedKn) ? q.speedKn : PBR_SPEED.racetrack; return [pbrAt(G, s0 / G.L, off), pbrAt(G, (s0 + span) / G.L, off)].map(p => ({ ...p, speedKn: v })); }
  /* sprint and drift: out along the segment and back, sprint legs then drift legs */
  const sp = Math.min(PBR_SPEED.sprint * DYN_KN * PBR_SPRINT_S, span / 2), dr = Math.min(PBR_SPEED.drift * DYN_KN * PBR_DRIFT_S, span / 2), out = [];
  for (const dir of [1, -1]) {
    let s = dir > 0 ? 0 : span, fast = true;
    while (out.length < 30) {
      out.push({ ...pbrAt(G, (s0 + s) / G.L, off), speedKn: fast ? PBR_SPEED.sprint : PBR_SPEED.drift });
      const ns = s + dir * (fast ? sp : dr); fast = !fast;
      if ((dir > 0 && ns >= span - 1) || (dir < 0 && ns <= 1)) break;
      s = ns;
    }
  }
  return out;
}
export const pbrDipPoints = (G, h) => { const f0 = Math.min(h.f0, h.f1), f1 = Math.max(h.f0, h.f1), n = Math.max(2, Math.min(6, Math.round((f1 - f0) * G.L / (PBR_DIP_SPACING_NM * ENG_NM)) + 1)); return Array.from({ length: n }, (_, i) => pbrAt(G, f0 + (f1 - f0) * (n === 1 ? 0.5 : i / (n - 1)), 0)); };
export const pbrBuoyPoints = (G, b) => Array.from({ length: b.n }, (_, i) => pbrAt(G, b.f0 + (b.f1 - b.f0) * (b.n === 1 ? 0.5 : i / (b.n - 1)), b.offNm * ENG_NM));
/** Patrol centre of a unit (map point), or null. */
export const pbrCentre = (G, q) => (q ? pbrAt(G, (q.f0 + q.f1) / 2, q.offNm * ENG_NM) : null);
/** Constraint violations of a plan: [text]. */
export function pbrCheckPlan(plan, problem) {
  const C = problem.constraints, out = [], G = pbrGeom(problem.line), st = plan.units.filter(u => u.patrol);
  for (const u of st) {
    if (Math.abs(u.patrol.offNm) > C.maxOffNm + 1e-6) out.push(`${u.name || u.id} patrols ${pbrR1(Math.abs(u.patrol.offNm))} nm off the line (limit ${C.maxOffNm} nm)`);
    if (Math.min(u.patrol.f0, u.patrol.f1) < -1e-6 || Math.max(u.patrol.f0, u.patrol.f1) > 1 + 1e-6) out.push(`${u.name || u.id} patrols beyond the ends of the line`);
  }
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = pbrCentre(G, st[i].patrol), b = pbrCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm * ENG_NM - 1) out.push(`${st[i].name || st[i].id} and ${st[j].name || st[j].id} patrol closer than ${C.minSepNm} nm`); }
  if (C.emcon === 'passive' && (plan.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')) || (plan.buoys && plan.buoys.type === 'buoyA'))) out.push('active sonar planned under passive emission control');
  if (plan.units.filter(u => u.helo && u.helo.pattern !== 'reserve').length > (C.helo.available ? C.helo.maxAirborne : 0)) out.push('more helicopters on the dip line than allowed airborne');
  if (plan.buoys && (!C.buoys.available || plan.buoys.n > C.buoys.max)) out.push(C.buoys.available ? `more than ${C.buoys.max} sonobuoys` : 'sonobuoys not available');
  return out;
}
/** Nearest plan that meets the constraints (offsets and ends clamped, patrol centres spread along the line, passive under EMCON, helicopters and buoys within limits). */
export function pbrRepairPlan(plan0, problem) {
  const C = problem.constraints, plan = pbrClone(plan0), G = pbrGeom(problem.line), st = plan.units.filter(u => u.patrol);
  for (const u of st) { const q = u.patrol; q.offNm = pbrR1(Math.max(-C.maxOffNm, Math.min(C.maxOffNm, q.offNm))); q.f0 = pbrR2(Math.max(0, Math.min(1, q.f0))); q.f1 = pbrR2(Math.max(0, Math.min(1, q.f1))); if (q.f1 < q.f0) [q.f0, q.f1] = [q.f1, q.f0]; }
  const sepF = C.minSepNm * ENG_NM / G.L;
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
      const a = pbrCentre(G, st[i].patrol), b = pbrCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) >= C.minSepNm * ENG_NM - 1) continue;
      const qa = st[i].patrol, qb = st[j].patrol, ca = (qa.f0 + qa.f1) / 2, cb = (qb.f0 + qb.f1) / 2, d = cb >= ca ? 1 : -1, step = Math.max(0.02, sepF / 2);
      const sh = (q, s) => { const w = q.f1 - q.f0, c = Math.max(w / 2, Math.min(1 - w / 2, (q.f0 + q.f1) / 2 + s)); q.f0 = pbrR2(c - w / 2); q.f1 = pbrR2(c + w / 2); };
      sh(qb, d * step); sh(qa, -d * step); moved = true;
    }
    if (!moved) break;
  }
  if (C.emcon === 'passive') { for (const u of plan.units) for (const s of u.sensors) s.mode = 'passive'; if (plan.buoys) plan.buoys.type = 'buoyP'; }
  let n = C.helo.available ? C.helo.maxAirborne : 0;
  for (const u of plan.units) if (u.helo && u.helo.pattern !== 'reserve') { if (n > 0) n--; else u.helo.pattern = 'reserve'; }
  if (plan.buoys) { if (!C.buoys.available || C.buoys.max < 1) plan.buoys = null; else plan.buoys.n = Math.max(1, Math.min(C.buoys.max, plan.buoys.n)); }
  pscAssignFreqs(plan);
  return plan;
}
const pbrPlanKey = plan => JSON.stringify([plan.units.map(u => [u.id, u.patrol ? [u.patrol.pattern, u.patrol.f0, u.patrol.f1, u.patrol.offNm, u.patrol.speedKn ?? null] : 0, u.sensors.map(s => [s.mode, s.depthM, s.freqHz]), u.helo ? [u.helo.pattern, u.helo.f0, u.helo.f1, u.helo.intervalMin] : 0]), plan.buoys ? [plan.buoys.n, plan.buoys.f0, plan.buoys.f1, plan.buoys.offNm, plan.buoys.type] : 0]);

// ---------------- trials ----------------
/** Trial i of seed set `set`: environment jitters and the transit (side, crossing fraction, heading offset, speed, depth, start distance). */
export function pbrTrialSpec(problem, set, i, layer0, ss0) {
  const seed = hashSeed(`${problem.seed}|pbr|${set}|${i}`), rng = makeRng(seed), U = problem.uncertainty, T = problem.threat, cl = () => T.classes[Math.floor(rng.next() * T.classes.length) % T.classes.length];
  const cls = cl(), layer = Math.max(10, Math.round(layer0 + (2 * rng.next() - 1) * U.layerDepthM)), frontNm = (2 * rng.next() - 1) * U.frontNm;
  const ss = Math.max(0, Math.min(PSC_SEA_WIND.length - 1, ss0 + Math.round((2 * rng.next() - 1) * U.seaState))), wide = U.crossSpread !== 'narrow', subs = [];
  let endS = 0;
  for (let k = 0; k < T.count; k++) {
    const side = T.from === 'right' ? 1 : T.from === 'left' ? -1 : (rng.next() < 0.5 ? 1 : -1), f = wide ? 0.04 + 0.92 * rng.next() : 0.25 + 0.5 * rng.next();
    const offDeg = (2 * rng.next() - 1) * 25, speedKn = pbrR1(T.speedKn[0] + (T.speedKn[1] - T.speedKn[0]) * rng.next()), depthM = Math.round(T.depthM[0] + (T.depthM[1] - T.depthM[0]) * rng.next());
    const startNm = pbrR1(PBR_START_NM * (0.8 + 0.4 * rng.next())), dB = pbrR1(6 * (rng.next() - 0.5));
    subs.push({ cls: k === 0 ? cls : cl(), side, f, offDeg, speedKn, depthM, startNm, dB });
    endS = Math.max(endS, 1.6 * (startNm + PBR_PAST_NM) * ENG_NM / (speedKn * DYN_KN) + 1800);
  }
  return { set, i, seed, layer, frontNm, seaState: ss, windMS: PSC_SEA_WIND[ss], subs, endS: Math.round(Math.min(problem.durationH * 3600, endS)) };
}
const pbrSensorsOv = u => { const o = {}; for (const s of u.sensors) o[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode }; return o; };
/** Engagement scenario of one trial (exported for tests). mods: { layerDM, seaStateD, frontDNm, subKnD, subDepthD, relax, extra: [platforms], extraBuoys: [{type,x,y}] }. */
export function pbrTrialScenario(ctx, plan, spec, mods = {}) {
  const S = pbrClone(ctx.base), P = ctx.problem, C = P.constraints, G = ctx.G, byId = Object.fromEntries(plan.units.map(u => [u.id, u]));
  const layer = spec.layer + (mods.layerDM || 0), wind = PSC_SEA_WIND[Math.min(PSC_SEA_WIND.length - 1, spec.seaState + (mods.seaStateD || 0))], front = spec.frontNm + (mods.frontDNm || 0);
  const silent = C.emcon === 'passive' && mods.relax !== 'emcon', bOk = C.buoys.available || mods.relax === 'buoys';
  S.durationS = spec.endS; S.convoy = null;
  for (const p of S.platforms) {
    const u = byId[p.id]; if (!u || p.side !== 'blue') continue;
    if (p.role === 'escort') {
      const sensors = {}; for (const s of u.sensors) if (p.sensors.includes(s.kind)) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
      p.plan = { sensors, active: !silent && u.sensors.some(s => s.mode === 'active'), noActive: silent };
      if (u.patrol) { const pts = pbrPatrolPoints(G, u.patrol); p.plan.patrol = pts; p.x = pts[0].x; p.y = pts[0].y; p.course = pbrBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y); p.speedKn = pts[pts.length - 1].speedKn; delete p.waypoints; }
    } else if (p.role === 'helo') {
      p.plan = { sensors: {}, active: false, noActive: silent, helo: u.helo && u.helo.pattern === 'dip-line' ? { pattern: 'dip-line', intervalMin: u.helo.intervalMin, points: pbrDipPoints(G, u.helo) } : null };
      if (silent && p.buoys) p.buoys = { ...p.buoys, buoyA: 0 };
      if (!bOk) p.buoys = {};
    }
  }
  if (!C.helo.available && mods.relax !== 'helo') S.platforms = S.platforms.filter(p => p.role !== 'helo');
  const owner = (S.platforms.find(p => p.side === 'blue' && (p.role === 'helo' || p.role === 'mpa')) || S.platforms.find(p => p.side === 'blue' && p.role === 'escort')).id;
  const field = (S.buoyField || []).slice();
  if (plan.buoys && bOk) for (const q of pbrBuoyPoints(G, plan.buoys)) field.push({ type: silent ? 'buoyP' : plan.buoys.type || 'buoyP', x: q.x, y: q.y, owner });
  for (const q of mods.extraBuoys || []) field.push({ ...q, owner });
  S.buoyField = (silent ? field.map(b => ({ ...b, type: 'buoyP' })) : field).slice(0, 64);
  for (const x of mods.extra || []) S.platforms.push(x);
  // the transiting threat
  const subs0 = S.platforms.filter(p => p.side === 'red'); S.platforms = S.platforms.filter(p => p.side !== 'red');
  const LDB = { submarineDiesel: 110, submarineNuclear: 114 };
  spec.subs.forEach((t, k) => {
    const src = subs0[k] || subs0[0], id = subs0[k] ? src.id : `pbr_sub${k + 1}`, C2 = PLATFORM_CLASSES[t.cls];
    const cp = pbrAt(G, t.f, 0), hb = pbrNorm(G.nBrg + (t.side > 0 ? 180 : 0) + t.offDeg) * PBR_DEG, dx = Math.sin(hb), dy = Math.cos(hb);
    const x = cp.x - dx * t.startNm * ENG_NM, y = cp.y - dy * t.startNm * ENG_NM, kn = Math.max(1, t.speedKn + (mods.subKnD || 0));
    const wd = terrainDepth(S.area, x, y), z = Math.max(20, Math.min(t.depthM + (mods.subDepthD || 0), (C2 && C2.maxDepthM) || 300, wd - 30));
    S.platforms.push({ ...src, id, name: src.name || id, cls: t.cls, placed: true, x, y, depthM: z, course: pbrNorm(hb / PBR_DEG), speedKn: kn, radiatedDB: (LDB[t.cls] ?? src.radiatedDB ?? 112) + t.dB, weapons: { hwt: 6, ...(src.weapons || {}) },
      transit: { x: cp.x + dx * PBR_GOAL_NM * ENG_NM, y: cp.y + dy * PBR_GOAL_NM * ENG_NM, speedKn: kn, depthM: z } });
  });
  S.script = [{ when: 'firstProbable', do: 'formSAU' }];
  S.victory = { red: 'anyShipSunk' };
  S.env = { ...(S.env || {}), windMS: wind, layerDepthM: layer };
  S.ocean = { ...(S.ocean || {}), mixedLayerDepth: layer };
  const feats = (S.area.features || []).map(f => (f.type === 'front' && front ? { ...f, x: f.x + front * ENG_NM * Math.sin(((f.bearing || 0) + 90) * PBR_DEG), y: f.y + front * ENG_NM * Math.cos(((f.bearing || 0) + 90) * PBR_DEG) } : f));
  S.area = { ...S.area, features: feats }; S.ocean.features = feats;
  return S;
}
/**
 * Run one trial: { det (1: every submarine held at POSSUB HIGH or better before it crossed), kill (1: every submarine killed), escLost,
 * subs: [{ f (crossing fraction, 0-1), band, det, leadNm (distance before the line at first detection, null if never), killed, crossed }], endS }.
 */
export function pbrRunTrial(ctx, plan, spec, mods = {}, physics = 'fast') {
  if (physics === 'full') spec = { ...spec, layer: ctx.layer0, frontNm: 0 };
  const S = pbrTrialScenario(ctx, plan, spec, mods), w = engCreateWorld(S, spec.seed, { physics, snapEvery: Infinity }), G = ctx.G, layer = spec.layer + (mods.layerDM || 0);
  const reds = w.platforms.filter(p => p.side === 'red'), info = new Map(reds.map(p => [p.id, { side0: Math.sign(pbrCoords(G, p.x, p.y).d) || 1, crossed: null, detT: null, leadNm: null }]));
  while (!w.outcome && w.t < S.durationS) {
    engStep(w, 30);
    for (const c of w.pictures.blue.contacts) {
      if (c.state !== 'held' || (c.cls !== 'probable' && c.cls !== 'certain')) continue;
      const I = info.get(c.truthId); if (!I || I.detT !== null) continue;
      const sub = w.byId[c.truthId]; I.detT = w.t; I.leadNm = pbrR1(pbrCoords(G, sub.x, sub.y).d * I.side0 / ENG_NM);
    }
    let done = true;
    for (const sub of reds) {
      const I = info.get(sub.id), q = pbrCoords(G, sub.x, sub.y);
      if (!I.crossed && sub.alive && q.d * I.side0 < 0) I.crossed = { t: w.t, f: Math.max(0, Math.min(1, q.f)), band: pscDepthBand(sub.z, layer), det: I.detT !== null };
      if (sub.alive && !(I.crossed && -q.d * I.side0 > PBR_PAST_NM * ENG_NM)) done = false;
    }
    if (done) break;
  }
  const esc = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface'), subs = reds.map(sub => {
    const I = info.get(sub.id), q = pbrCoords(G, sub.x, sub.y), cr = I.crossed || { f: Math.max(0, Math.min(1, q.f)), band: pscDepthBand(sub.z, layer), det: I.detT !== null };
    return { f: pbrR2(cr.f), band: cr.band, det: cr.det || (!sub.alive && !I.crossed) ? 1 : 0, leadNm: I.leadNm, killed: sub.alive ? 0 : 1, crossed: I.crossed ? 1 : 0 };
  });
  return { det: subs.every(s => s.det) ? 1 : 0, kill: reds.every(p => !p.alive) ? 1 : 0, escLost: esc.filter(p => !p.alive).length, subs, endS: Math.round(w.t) };
}

// ---------------- statistics ----------------
// Lexicographic key of a trial set: P(detected before crossing), P(killed), -E[escort losses].
const pbrKey = rs => [pbrSum(rs, r => r.det) / rs.length, pbrSum(rs, r => r.kill) / rs.length, -pbrSum(rs, r => r.escLost) / rs.length];
const pbrBetter = (a, b, eps = 1e-9) => { for (let i = 0; i < a.length; i++) { if (a[i] > b[i] + eps) return true; if (a[i] < b[i] - eps) return false; } return false; };
export const pbrSegOf = (f, K) => Math.max(0, Math.min(K - 1, Math.floor(f * K)));
const pbrNmTxt = v => `${Math.round(v)}`;
/** Segment words: '8-12 nm from A'. */
export const pbrSegWords = (G, f0, f1) => `${pbrNmTxt(f0 * G.L / ENG_NM)}–${pbrNmTxt(f1 * G.L / ENG_NM)} nm from A`;
/** Assessment of a set of trial results (barrier shape; see docs/PLANNER_V2_CONTRACT.md, Barrier). */
export function pbrAssessmentOf(rs, G, K) {
  const n = rs.length, kD = pbrSum(rs, r => r.det), kK = pbrSum(rs, r => r.kill), wd = plnWilson(kD, n), wk = plnWilson(kK, n), all0 = pbrSum(rs, r => (r.escLost ? 0 : 1)), we = plnWilson(all0, n);
  const subs = rs.flatMap(r => r.subs), N = subs.length || 1, pD = n ? kD / n : 0;
  const segments = Array.from({ length: K }, (_, i) => {
    const L = subs.filter(s => pbrSegOf(s.f, K) === i), d = L.filter(s => s.det).length, miss = L.length - d;
    return { index: i, f0: i / K, f1: (i + 1) / K, crossings: L.length, detected: d, pDetect: L.length ? d / L.length : null, missShare: miss / N, text: `${pbrSegWords(G, i / K, (i + 1) / K)}: ${L.length ? `${pscPct(d / L.length)} of ${L.length} crossings detected first` : 'no crossings'}` };
  });
  const depthBands = ['above layer', 'below layer', 'deep'].map(b => { const L = subs.filter(s => s.band === b), d = L.filter(s => s.det).length; return { band: b, crossings: L.length, pDetect: L.length ? d / L.length : null, missShare: (L.length - d) / N }; });
  const leads = subs.map(s => s.leadNm).filter(v => Number.isFinite(v) && v > 0);
  const sample = [], step = Math.max(1, Math.ceil(subs.length / 60));
  for (let i = 0; i < subs.length; i += step) sample.push({ f: subs[i].f, band: subs[i].band, det: subs[i].det, killed: subs[i].killed });
  return {
    mission: 'barrier',
    measure: { key: 'detect', label: 'Detected before crossing', p: pD, lo: wd.lo, hi: wd.hi, n },
    second: { key: 'kill', label: 'Submarine killed', p: n ? kK / n : 0, lo: wk.lo, hi: wk.hi },
    escorts: { pAllSurvive: n ? all0 / n : 0, expectedLost: n ? pbrSum(rs, r => r.escLost) / n : 0, lo: we.lo, hi: we.hi },
    light: pD >= PSC_LIGHT.green ? 'green' : pD < PSC_LIGHT.red ? 'red' : 'amber',
    segments, depthBands, meanLeadNm: leads.length ? pbrR1(leads.reduce((a, v) => a + v, 0) / leads.length) : null,
    blindspots: pbrClusters(rs, K).map(c => ({ ...pbrSpot(c, G), kind: 'closable', provisional: true, text: `${pbrClusterWords(c, G)}: ${pscPct(c.share)} of transits slip through undetected.`, fix: 'Run the planner to test whether a different barrier closes it.' })),
    crossings: sample,
  };
}
// Gaps: undetected crossings by (segment, depth band); greedy, a seed cell plus the adjacent segments of the same band; kept while >= 15 % of misses.
export function pbrClusters(rs, K) {
  const subs = rs.flatMap(r => r.subs), miss = subs.filter(s => !s.det), n = miss.length, out = [];
  if (n < 2) return out;
  const cell = new Map(); for (const s of miss) { const k = `${pbrSegOf(s.f, K)}|${s.band}`; cell.set(k, (cell.get(k) || 0) + 1); }
  const used = new Set();
  for (let it = 0; it < 4; it++) {
    let best = null;
    for (const [k, c] of cell) if (!used.has(k) && (!best || c > best[1] || (c === best[1] && k < best[0]))) best = [k, c];
    if (!best) break;
    const [s0, band] = best[0].split('|'), s = +s0, ks = [best[0]];
    for (const d of [-1, 1]) { const k = `${s + d}|${band}`; if (s + d >= 0 && s + d < K && !used.has(k) && cell.get(k) >= 0.5 * best[1]) ks.push(k); }
    const cnt = ks.reduce((a, k) => a + (cell.get(k) || 0), 0);
    if (cnt / n < 0.15 || cnt < 2) break;
    ks.forEach(k => used.add(k));
    const segs = ks.map(k => +k.split('|')[0]).sort((a, b) => a - b);
    out.push({ segs, f0: segs[0] / K, f1: (segs[segs.length - 1] + 1) / K, depthBand: band, share: cnt / Math.max(1, subs.length), missShare: cnt / n, count: cnt, K });
  }
  return out;
}
const pbrSpot = (c, G) => ({ segment: { f0: c.f0, f1: c.f1, fromNm: pbrR1(c.f0 * G.L / ENG_NM), toNm: pbrR1(c.f1 * G.L / ENG_NM) }, segs: c.segs, depthBand: c.depthBand, share: c.share });
const pbrClusterWords = (c, G) => `${pbrSegWords(G, c.f0, c.f1)}, ${c.depthBand}`;
export const pbrRateIn = (rs, c) => (rs.length ? rs.flatMap(r => r.subs).filter(s => !s.det && s.band === c.depthBand && c.segs.includes(pbrSegOf(s.f, c.K))).length / rs.length : 0);
/**
 * Classify the gaps that stay (pure; tested on crafted evidence), as pscClassifyBlindspots does for the screen: closable when another tested
 * barrier of the present force at least halves the undetected-crossing rate there and keeps the detection figure within 5 points; needs-assets
 * when an extra asset halves it; environment otherwise. ev: { G, recRate(c), recDet, alts: [{label, rate(c), det}], assets: [{label, rate(c), recRateExtra(c), det, detBase, n}] }.
 */
export function pbrClassifyBlindspots(clusters, ev) {
  const G = ev.G;
  return clusters.map(c => {
    const words = pbrClusterWords(c, G), short = `${words}: ${pscPct(c.share)} of transits slip through undetected`, base = { ...pbrSpot(c, G) };
    const r0 = ev.recRate(c), alt = (ev.alts || []).filter(a => r0 > 0 && a.rate(c) <= 0.5 * r0 && a.det >= ev.recDet - 0.05).sort((a, b) => a.rate(c) - b.rate(c))[0];
    if (alt) return { ...base, kind: 'closable', text: `${short}; closable by ${alt.label}.`, detail: `${short}. A different barrier of the present force (${alt.label}) closes most of it.`, fix: alt.label, evidence: `${alt.label}: missed crossings there ${pbrR1(r0 * 100)} -> ${pbrR1(alt.rate(c) * 100)} per 100 transits, detection ${pscPct(alt.det)} (recommended ${pscPct(ev.recDet)}).` };
    const as = (ev.assets || []).map(a => ({ a, r: a.recRateExtra(c), q: a.rate(c) })).filter(o => o.r > 0 && o.q <= 0.5 * o.r).sort((x, y) => x.q / x.r - y.q / y.r)[0];
    if (as) return { ...base, kind: 'needs-assets', asset: as.a.label, text: `${short}; needs ${as.a.label}.`, detail: `${short}. The present force cannot close it; ${as.a.label} would close most of it.`, fix: String(as.a.label).replace(/on that gap/, pbrSegWords(G, c.f0, c.f1)), evidence: `Add ${as.a.label}: re-running the ${as.a.n} transits that slipped through there, misses ${pbrR1(as.r * 100)} -> ${pbrR1(as.q * 100)} per 100 of them, detection ${pscPct(as.a.detBase)} -> ${pscPct(as.a.det)}.` };
    return { ...base, kind: 'environment', text: `${short}; UNMITIGABLE with the tested options.`, detail: `${short}. UNMITIGABLE with the tested options: no barrier of the force and neither extra asset closed it (${/below|deep/.test(c.depthBand) ? 'the layer shields the submarine from the sensors that can reach it' : 'water and own-ship noise favour the submarine there'}). Command must accept this risk, add other assets (for example maritime patrol aircraft) or move the barrier.`, fix: null };
  });
}

// ---------------- candidate generation ----------------
function pbrTemplates(ctx) {
  const P = ctx.problem, C = P.constraints, cur = ctx.current, esc = cur.units.filter(u => !u.helo), n = esc.length, out = [], act = C.emcon !== 'passive';
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa'), fixedPat = id => P.patterns[id];
  const mk = (label, pat, opts = {}) => {
    const plan = pbrClone(cur);
    plan.units.filter(u => !u.helo).forEach((u, i) => {
      const f0 = i / n, f1 = (i + 1) / n, pt = fixedPat(u.id) || pat;
      u.patrol = pt === 'station' ? { pattern: 'station', f0: pbrR2((f0 + f1) / 2), f1: pbrR2((f0 + f1) / 2), offNm: opts.off ? opts.off(i) : 0 } : { pattern: pt, f0: pbrR2(f0 + 0.1 / n), f1: pbrR2(f1 - 0.1 / n), offNm: opts.off ? opts.off(i) : 0 };
      for (const s of u.sensors) { if (s.kind === 'vds' || s.kind === 'towed') s.depthM = pscBandDepth(opts.band || 'below', s.kind, ctx.layer0); if (pscCanActive(s.kind)) s.mode = opts.mode || 'passive'; }
    });
    for (const u of plan.units) if (u.helo) u.helo = { pattern: opts.helo || 'dip-line', f0: 0, f1: 1, intervalMin: 20 };
    plan.buoys = opts.buoys === false || !air || !C.buoys.available ? null : { n: Math.min(C.buoys.max, 8), f0: 0.05, f1: 0.95, offNm: P.threat.from === 'either' ? 0 : (P.threat.from === 'right' ? 1 : -1) * PBR_BUOY_OFF_NM, type: 'buoyP' };
    out.push({ label, plan: pbrRepairPlan(plan, P) });
  };
  out.push({ label: 'current', plan: pbrRepairPlan(cur, P) });
  mk('even stations', 'station', { buoys: false });
  mk('stations and a buoy line', 'station');
  mk('racetracks', 'racetrack', { buoys: false });
  mk('sprint and drift', 'sprint-drift', { buoys: false });
  if (act) mk('active stations', 'station', { mode: 'active', band: 'in', buoys: false });
  mk('stations, sonar above the layer', 'station', { band: 'above', helo: 'reserve' });
  if (n >= 2) mk('staggered stations', 'station', { off: i => (i % 2 ? -1 : 1) * Math.min(C.maxOffNm, 2), buoys: false });
  const seen = new Set(); return out.filter(c => { const k = pbrPlanKey(c.plan); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One-element moves of an incumbent plan, round-robin over units (plus the buoy line); hot = the line segment with most missed crossings.
function pbrMoves(ctx, inc, hot) {
  const P = ctx.problem, C = P.constraints, K = ctx.K, per = [], hf0 = hot === null ? null : hot / K, hf1 = hot === null ? null : (hot + 1) / K;
  for (const u of inc.units) {
    const list = [];
    if (u.helo) {
      if (!C.helo.available) { per.push([]); continue; }
      list.push({ label: `${u.name}: ${u.helo.pattern === 'reserve' ? 'dip line' : 'reserve'}`, f: v => { v.helo.pattern = v.helo.pattern === 'reserve' ? 'dip-line' : 'reserve'; } });
      if (u.helo.pattern === 'dip-line') {
        if (hot !== null) list.push({ label: `${u.name}: dips on the gap`, f: v => { v.helo.f0 = pbrR2(Math.max(0, hf0 - 0.05)); v.helo.f1 = pbrR2(Math.min(1, hf1 + 0.05)); } });
        for (const iv of [10, 30]) if (iv !== u.helo.intervalMin) list.push({ label: `${u.name}: dip every ${iv} min`, f: v => { v.helo.intervalMin = iv; } });
        if (u.helo.f0 > 0 || u.helo.f1 < 1) list.push({ label: `${u.name}: dips along the whole line`, f: v => { v.helo.f0 = 0; v.helo.f1 = 1; } });
      }
    } else {
      const q = u.patrol, fixed = P.patterns[u.id];
      if (!q) { list.push({ label: `${u.name}: station on the line`, f: v => { const c = pbrCoords(ctx.G, ...pbrXY(ctx, v.id)); v.patrol = { pattern: fixed || 'station', f0: pbrR2(Math.max(0, Math.min(1, c.f))), f1: pbrR2(Math.max(0, Math.min(1, c.f))), offNm: 0 }; } }); }
      else {
        if (hot !== null) list.push({ label: `${u.name}: to the gap`, f: v => { const w = v.patrol.f1 - v.patrol.f0, c = (hf0 + hf1) / 2; v.patrol.f0 = pbrR2(c - w / 2); v.patrol.f1 = pbrR2(c + w / 2); } });
        for (const d of [0.1, -0.1]) list.push({ label: `${u.name}: ${d > 0 ? 'toward B' : 'toward A'}`, f: v => { v.patrol.f0 = pbrR2(v.patrol.f0 + d); v.patrol.f1 = pbrR2(v.patrol.f1 + d); } });
        for (const d of [2, -2]) list.push({ label: `${u.name}: ${Math.abs(d)} nm ${pbrCompass(ctx.G.nBrg + (d > 0 ? 0 : 180))}`, f: v => { v.patrol.offNm = pbrR1(v.patrol.offNm + d); } });
        if (!fixed) for (const pt of PBR_PATTERNS) if (pt !== q.pattern) list.push({ label: `${u.name}: ${pt}`, f: v => { const c = (v.patrol.f0 + v.patrol.f1) / 2, w = pt === 'station' ? 0 : Math.max(0.15, v.patrol.f1 - v.patrol.f0, 0.6 / Math.max(1, inc.units.filter(z => !z.helo).length)); v.patrol.pattern = pt; v.patrol.f0 = pbrR2(c - w / 2); v.patrol.f1 = pbrR2(c + w / 2); } });
      }
      for (const s of u.sensors) if (s.kind === 'vds' || s.kind === 'towed') { const b = pscBandOf(s.depthM, ctx.layer0); for (const nb of PSC_BANDS) if (nb !== b) list.push({ label: `${u.name}: ${s.kind} ${nb} the layer`, f: v => { v.sensors.find(z => z.kind === s.kind).depthM = pscBandDepth(nb, s.kind, ctx.layer0); } }); }
      if (C.emcon !== 'passive' && u.sensors.some(s => pscCanActive(s.kind))) { const a = u.sensors.some(s => s.mode === 'active'); list.push({ label: `${u.name}: ${a ? 'passive' : 'active'}`, f: v => { for (const s of v.sensors) if (pscCanActive(s.kind)) s.mode = a ? 'passive' : 'active'; } }); }
    }
    per.push(list.map(m => ({ ...m, id: u.id })));
  }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (air && C.buoys.available) {
    const B = inc.buoys, list = [];
    if (!B) list.push({ label: 'buoy line across the gap', f: v => { v.buoys = { n: Math.min(C.buoys.max, 8), f0: 0.05, f1: 0.95, offNm: 0, type: 'buoyP' }; } });
    else {
      list.push({ label: 'no buoys', f: v => { v.buoys = null; } });
      if (hot !== null) list.push({ label: 'buoys on the gap', f: v => { v.buoys.f0 = pbrR2(Math.max(0, hf0 - 0.05)); v.buoys.f1 = pbrR2(Math.min(1, hf1 + 0.05)); } });
      if (C.emcon !== 'passive') list.push({ label: `${B.type === 'buoyA' ? 'passive' : 'active'} buoys`, f: v => { v.buoys.type = v.buoys.type === 'buoyA' ? 'buoyP' : 'buoyA'; } });
      for (const d of [2, -2]) list.push({ label: `buoys ${Math.abs(d)} nm ${pbrCompass(ctx.G.nBrg + (d > 0 ? 0 : 180))}`, f: v => { v.buoys.offNm = pbrR1(v.buoys.offNm + d); } });
    }
    per.push(list.map(m => ({ ...m, id: null })));
  }
  const out = [], L = Math.max(0, ...per.map(l => l.length));
  for (let k = 0; k < L; k++) for (const l of per) if (l[k]) out.push(l[k]);
  return out.map(m => { const plan = pbrClone(inc); m.f(m.id === null ? plan : plan.units.find(z => z.id === m.id)); return { label: m.label, plan: pbrRepairPlan(plan, P) }; });
}
const pbrXY = (ctx, id) => { const p = ctx.src[id] || ctx.base.platforms.find(q => q.id === id); return [p.x, p.y]; };

// ---------------- the run ----------------
function* pbrEvalGen(ctx, plan, set, n, cache, mods, physics = 'fast', idxs = null) {
  const key = pbrPlanKey(plan) + '|' + set + '|' + JSON.stringify(mods || {}) + '|' + physics, have = cache.get(key) || [], list = idxs || Array.from({ length: n }, (_, i) => i);
  cache.set(key, have);
  for (const i of list) if (!have[i]) { have[i] = pbrRunTrial(ctx, plan, pbrTrialSpec(ctx.problem, set, i, ctx.layer0, ctx.ss0), mods || {}, physics); yield 1; }
  return list.map(i => have[i]);
}
/** Barrier assessment (opts.assessOnly) or optimisation as a step generator; returns the Assessment or the Result. */
export function* pbrRunGen(state, problem0, opts = {}) {
  const t0 = pbrNow(), vp = pbrValidateProblem(problem0, state), problem = vp.problem, E = { ...PBR_EFFORT[problem.effort], ...(opts.trials || {}) };
  const ctx = pbrContext(state, problem), G = ctx.G, K = ctx.K, cache = new Map(), prog = opts.onProgress || (() => {}), stop = opts.shouldStop || (() => false);
  let done = 0, total = E.confirm, phase = 'current', best = null;
  const tick = () => { done++; if (done % 2 === 0 || done === total) prog({ phase, done, total, best }); };
  function* ev(plan, set, n, mods, physics, idxs) { const g = pbrEvalGen(ctx, plan, set, n, cache, mods, physics, idxs); let r = g.next(); while (!r.done) { tick(); yield 1; r = g.next(); } return r.value; }
  const A = rs => pbrAssessmentOf(rs, G, K), D = rs => pbrSum(rs, r => r.det) / Math.max(1, rs.length);
  const curRs = yield* ev(ctx.current, 'confirm', E.confirm), current = A(curRs);
  if (opts.assessOnly) return { ...current, warnings: vp.warnings.concat(ctx.warnings), violations: pbrCheckPlan(ctx.current, problem), trials: E.confirm, runtimeMs: Math.round(pbrNow() - t0) };
  total = E.confirm + E.searchBudget + E.finalists * E.confirm + E.reasons * E.ablate + (5 + E.sens) * E.extra;
  phase = 'search';
  const tested = [], used0 = done;
  const tryPlan = function* (label, plan) { const rs = yield* ev(plan, 'search', E.search); const c = { label, plan, rs, key: pbrKey(rs) }; tested.push(c); return c; };
  let inc = null;
  for (const t of pbrTemplates(ctx)) { const c = yield* tryPlan(t.label, t.plan); if (!inc || pbrBetter(c.key, inc.key)) inc = c; best = inc.key[0]; if (stop() || done - used0 >= E.searchBudget) break; }
  let improved = true;
  while (improved && !stop() && done - used0 < E.searchBudget) {
    improved = false;
    const miss = inc.rs.flatMap(r => r.subs).filter(s => !s.det), cnt = new Array(K).fill(0); miss.forEach(s => cnt[pbrSegOf(s.f, K)]++);
    const hot = miss.length ? cnt.indexOf(Math.max(...cnt)) : null;
    for (const m of pbrMoves(ctx, inc.plan, hot)) {
      if (stop() || done - used0 >= E.searchBudget) break;
      if (tested.some(c => pbrPlanKey(c.plan) === pbrPlanKey(m.plan))) continue;
      const c = yield* tryPlan(`${inc.label}; ${m.label}`, m.plan);
      if (pbrBetter(c.key, inc.key)) { inc = c; best = inc.key[0]; improved = true; break; }
    }
  }
  const order = (a, b) => (pbrBetter(a.key, b.key) ? -1 : pbrBetter(b.key, a.key) ? 1 : 0);
  if (stop()) {
    const pick = tested.filter(c => !pbrCheckPlan(c.plan, problem).length).sort(order)[0] || { plan: pbrRepairPlan(ctx.current, problem), rs: curRs }, ra = A(pick.rs);
    return { mission: 'barrier', current, recommended: { plan: pick.plan, assessment: ra }, alternatives: [], headline: `Stopped early: best barrier so far (search trials only, not confirmed): detection before crossing ${pscPct(ra.measure.p)} vs current ${pscPct(current.measure.p)}.`, reasons: [], residual: [], constraintCosts: [], sensitivity: [],
      confidence: `Stopped after ${tested.length} candidates: the figures come from ${pick.rs.length} search trials (biased upward); run again to confirm.`, trials: { search: E.search, confirm: E.confirm, ablate: 0, extra: 0, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pbrNow() - t0), disclaimer: PSC_DISCLAIMER,
      problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: false, stopped: true };
  }
  phase = 'confirm';
  const feas = tested.filter(c => !pbrCheckPlan(c.plan, problem).length).sort(order), finals = [];
  for (const c of feas) { if (finals.length >= E.finalists) break; if (!finals.some(f => pbrPlanKey(f.plan) === pbrPlanKey(c.plan))) finals.push(c); }
  for (const f of finals) { f.crs = yield* ev(f.plan, 'confirm', E.confirm); f.ckey = pbrKey(f.crs); }
  let rec = finals[0], kept = false;
  const curFeasible = !pbrCheckPlan(ctx.current, problem).length;
  // status-quo guard: a choice that does no better than the current barrier on the confirmation seeds is not recommended
  if (rec && curFeasible && !pbrBetter(rec.ckey, pbrKey(curRs))) { rec = { label: 'current', plan: ctx.current, crs: curRs, ckey: pbrKey(curRs), rs: yield* ev(ctx.current, 'search', E.search) }; kept = true; }
  if (!rec) rec = { label: 'current', plan: pbrRepairPlan(ctx.current, problem), rs: [] };
  if (!rec.crs) { rec.crs = yield* ev(rec.plan, 'confirm', E.confirm); rec.ckey = pbrKey(rec.crs); }
  const recA = A(rec.crs);
  // ablation reasons
  phase = 'reasons';
  const elems = pbrDiffs(ctx, ctx.current, rec.plan), recAb = rec.crs.slice(0, E.ablate), reasons = [];
  for (const el of elems.slice(0, E.reasons)) {
    const rs = yield* ev(el.revert, 'confirm', E.ablate), dD = D(recAb) - D(rs), dK = pbrSum(recAb, r => r.kill) / recAb.length - pbrSum(rs, r => r.kill) / rs.length;
    reasons.push({ text: pbrReasonText(ctx, el, dD, dK), delta: dD, deltaKill: dK, unitIds: el.id ? [el.id] : [], kind: el.kind, element: el.label });
  }
  reasons.sort((a, b) => b.delta - a.delta || b.deltaKill - a.deltaKill);
  const shown = reasons.filter((r, i) => i < 3 || (i < 6 && (r.delta > 0 || r.deltaKill > 0)));
  // gaps that stay
  phase = 'blind spots';
  const clusters = pbrClusters(rec.crs, K), recX = yield* ev(rec.plan, 'extra', E.extra), assets = [];
  const inGap = r => clusters.some(c => r.subs.some(s => !s.det && s.band === c.depthBand && c.segs.includes(pbrSegOf(s.f, K))));
  const hitIdx = rec.crs.map((r, i) => (inGap(r) ? i : -1)).filter(i => i >= 0).slice(0, Math.max(2, E.extra)), recHit = hitIdx.map(i => rec.crs[i]);
  if (clusters.length && hitIdx.length) {
    const c0 = clusters[0], deep = c0.depthBand !== 'above layer', home = ctx.escorts[0].id, mid = pbrAt(G, (c0.f0 + c0.f1) / 2, 0), passive = problem.constraints.emcon === 'passive';
    const heloX = { id: 'pbr_xhelo', name: 'Extra helicopter', side: 'blue', role: 'helo', cls: 'helicopter', home, sensors: ['dip'], weapons: { lwt: 2 }, buoys: passive ? { buoyP: 8 } : { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS: 600, plan: { sensors: {}, noActive: passive, helo: { pattern: 'dip-line', intervalMin: 20, points: pbrDipPoints(G, { f0: c0.f0, f1: c0.f1 }) } } };
    const escX = { id: 'pbr_xesc', name: 'Extra escort', side: 'blue', role: 'escort', cls: 'frigate', x: mid.x, y: mid.y, course: G.nBrg + 90, speedKn: 5, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12,
      plan: { sensors: { vds: { depthM: pscBandDepth(deep ? 'below' : 'above', 'vds', ctx.layer0), mode: 'passive' } }, active: false, noActive: passive, patrol: pbrPatrolPoints(G, { pattern: 'station', f0: (c0.f0 + c0.f1) / 2, f1: (c0.f0 + c0.f1) / 2, offNm: 0 }) } };
    for (const [label, x] of [['one more helicopter dipping on that gap', heloX], ['one more escort with a variable depth sonar on that gap', escX]]) {
      const rs = yield* ev(rec.plan, 'confirm', 0, { extra: [x] }, 'fast', hitIdx);
      assets.push({ label, rs, det: D(rs), detBase: D(recHit), rate: c => pbrRateIn(rs, c), recRateExtra: c => pbrRateIn(recHit, c), n: rs.length });
    }
  }
  const recSearch = rec.rs && rec.rs.length ? rec.rs : yield* ev(rec.plan, 'search', E.search);
  const residual = pbrClassifyBlindspots(clusters, { G, recRate: c => pbrRateIn(recSearch, c), recDet: D(recSearch), alts: tested.filter(c => c.plan !== rec.plan && !pbrCheckPlan(c.plan, problem).length).map(c => ({ label: pbrDiffs(ctx, rec.plan, c.plan).slice(0, 2).map(el => pbrChangeWords(ctx, el)).join(', ') || c.label, rate: q => pbrRateIn(c.rs, q), det: c.key[0] })), assets });
  residual.sort((a, b) => (a.kind === 'environment' ? 0 : 1) - (b.kind === 'environment' ? 0 : 1) || b.share - a.share);
  // constraint costs and sensitivity: paired changes on the extra trials, applied to the recommended confirmation figure
  phase = 'constraints';
  const hX = D(recX), recD = recA.measure.p, onRec = h => Math.max(0, Math.min(1, recD + (h - hX))), constraintCosts = [];
  for (const v of pbrRelaxations(ctx, rec.plan).slice(0, 3)) {
    let bestH = -1;
    for (const pl of v.plans.slice(0, 2)) { const rs = yield* ev(pl, 'extra', E.extra, { relax: v.constraint }); bestH = Math.max(bestH, D(rs)); }
    constraintCosts.push({ constraint: v.constraint, text: bestH > hX ? `${v.words}: detection ${pscPct(recD)} -> ${pscPct(onRec(bestH))} (change measured on ${E.extra} paired trials)` : `${v.words}: no gain found in ${E.extra} paired trials (detection stays ${pscPct(recD)})`, delta: Math.max(0, bestH - hX), base: recD, n: E.extra });
  }
  phase = 'sensitivity';
  const sensitivity = [], hasFront = (ctx.base.area.features || []).some(f => f.type === 'front');
  for (const [assumption, mods, words] of [['layer +20 m', { layerDM: 20 }, 'Layer 20 m deeper'], ['submarine +2 kn', { subKnD: 2 }, 'Submarine 2 kn faster'], ['submarine +60 m', { subDepthD: 60 }, 'Submarine 60 m deeper'], ['front +3 nm', { frontDNm: 3 }, 'Front 3 nm further along its normal'], ['sea state +1', { seaStateD: 1 }, 'Sea state one higher'], ['layer -20 m', { layerDM: -20 }, 'Layer 20 m shallower']]) {
    if (sensitivity.length >= E.sens || (/front/.test(assumption) && !hasFront)) continue;
    const rs = yield* ev(rec.plan, 'extra', E.extra, mods), h = D(rs);
    sensitivity.push({ assumption, text: `${words}: detection ${pscPct(recD)} -> ${pscPct(onRec(h))} (change measured on ${E.extra} paired trials)`, value: onRec(h), base: recD, delta: h - hX, n: E.extra });
  }
  const alternatives = finals.filter(f => f !== rec && f.crs && pbrPlanKey(f.plan) !== pbrPlanKey(rec.plan)).slice(0, 2).map(f => ({ label: pbrCharacter(f.plan, rec.plan) || f.label, plan: f.plan, assessment: A(f.crs) }));
  if (!alternatives.length) {
    const kR = pbrPlanKey(rec.plan), kC = pbrPlanKey(ctx.current), dist = feas.filter(f => pbrPlanKey(f.plan) !== kR && pbrPlanKey(f.plan) !== kC && f.rs && f.rs.length);
    const pick = dist.find(f => pbrCharacter(f.plan, rec.plan)) || dist[0];
    if (pick) { const ch = pbrCharacter(pick.plan, rec.plan); alternatives.push({ label: `Runner-up${ch ? ': ' + ch : ''} (search trials only)`, plan: pick.plan, assessment: A(pick.rs), searchOnly: true }); }
  }
  const headline = pbrHeadline(ctx, elems, reasons, current, recA, kept);
  const n = E.confirm, dd = recD - current.measure.p, noise = 1.96 * Math.sqrt(Math.max(1e-6, (recD * (1 - recD) + current.measure.p * (1 - current.measure.p)) / n));
  const confidence = `${n} confirmation trials per plan (fresh seeds, not those the choice was made on); detection before crossing ${pscPct(recD)} (95 % ${pscPct(recA.measure.lo)}-${pscPct(recA.measure.hi)}) vs current ${pscPct(current.measure.p)} (${pscPct(current.measure.lo)}-${pscPct(current.measure.hi)}). ${Math.abs(dd) < noise ? 'The difference is within sampling noise at this effort: run Thorough for a firmer answer.' : 'The difference is beyond sampling noise.'} Fast analytic acoustics.`;
  return {
    mission: 'barrier', current, recommended: { plan: rec.plan, assessment: { ...recA, blindspots: residual } }, alternatives, headline, reasons: shown, residual, constraintCosts, sensitivity, confidence,
    trials: { search: E.search, confirm: E.confirm, ablate: E.ablate, extra: E.extra, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pbrNow() - t0), disclaimer: PSC_DISCLAIMER,
    problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: kept, reasonsCheck: { totalDelta: D(recAb) - D(curRs.slice(0, E.ablate)), sumDelta: reasons.reduce((a, r) => a + r.delta, 0), n: E.ablate }, stopped: !!stop(),
  };
}
const pbrSameQ = (a, b) => (!a && !b) || (a && b && a.pattern === b.pattern && Math.abs((a.f0 + a.f1) / 2 - (b.f0 + b.f1) / 2) < 0.04 && Math.abs((a.f1 - a.f0) - (b.f1 - b.f0)) < 0.08 && Math.abs(a.offNm - b.offNm) < 1);
// Elements where the recommended plan differs from the current one, each with the recommended plan reverted in just that element.
function pbrDiffs(ctx, cur, rec) {
  const out = [], rev = (f) => { const p = pbrClone(rec); f(p); return p; };
  for (const u of rec.units) {
    const c = cur.units.find(q => q.id === u.id); if (!c) continue;
    const at = (p, f) => f(p.units.find(q => q.id === u.id));
    if (!u.helo && !pbrSameQ(u.patrol, c.patrol)) out.push({ id: u.id, kind: 'station', label: 'patrol', from: c.patrol, to: u.patrol, name: u.name, revert: rev(p => at(p, v => { v.patrol = c.patrol ? pbrClone(c.patrol) : null; })) });
    for (const s of u.sensors) {
      const cs = c.sensors.find(q => q.kind === s.kind); if (!cs) continue;
      if ((s.kind === 'vds' || s.kind === 'towed') && pscBandOf(s.depthM, ctx.layer0) !== pscBandOf(cs.depthM, ctx.layer0)) out.push({ id: u.id, kind: 'sensor', label: `${s.kind} depth`, sensor: s.kind, from: cs.depthM, to: s.depthM, name: u.name, revert: rev(p => at(p, v => { v.sensors.find(q => q.kind === s.kind).depthM = cs.depthM; })) });
    }
    const am = x => x.sensors.some(s => s.mode === 'active');
    if (!u.helo && am(u) !== am(c)) out.push({ id: u.id, kind: 'emcon', label: 'sonar mode', from: am(c) ? 'active' : 'passive', to: am(u) ? 'active' : 'passive', name: u.name, revert: rev(p => at(p, v => { v.sensors.forEach(s => { const q = c.sensors.find(z => z.kind === s.kind); if (q) { s.mode = q.mode; s.freqHz = q.freqHz; } }); })) });
    if (u.helo && c.helo && (u.helo.pattern !== c.helo.pattern || (u.helo.pattern !== 'reserve' && (u.helo.intervalMin !== c.helo.intervalMin || u.helo.f0 !== c.helo.f0 || u.helo.f1 !== c.helo.f1)))) out.push({ id: u.id, kind: 'helo', label: 'helicopter pattern', from: c.helo, to: u.helo, name: u.name, revert: rev(p => at(p, v => { v.helo = pbrClone(c.helo); })) });
  }
  const bk = b => (b ? JSON.stringify([b.n, b.f0, b.f1, b.offNm, b.type]) : '');
  if (bk(rec.buoys) !== bk(cur.buoys)) out.push({ id: null, kind: 'buoys', label: 'buoy line', from: cur.buoys, to: rec.buoys, name: 'Buoy line', revert: rev(p => { p.buoys = cur.buoys ? pbrClone(cur.buoys) : null; }) });
  return out;
}
/** Words for a patrol: 'holds station 10 nm from A' / 'patrols 4-12 nm from A at 10 kn' / 'sprints and drifts along 4-12 nm from A'. */
export function pbrPatrolWords(G, q) {
  if (!q) return 'keeps its Scenario course and speed';
  const off = Math.abs(q.offNm) >= 0.5 ? `, ${pbrR1(Math.abs(q.offNm))} nm ${pbrCompass(G.nBrg + (q.offNm > 0 ? 0 : 180))} of the line` : ' on the line';
  if (q.pattern === 'station') return `holds station ${pbrNmTxt((q.f0 + q.f1) / 2 * G.L / ENG_NM)} nm from A${off}`;
  if (q.pattern === 'racetrack') return `patrols ${pbrSegWords(G, q.f0, q.f1)} at ${q.speedKn || PBR_SPEED.racetrack} kn${off}`;
  return `sprints and drifts along ${pbrSegWords(G, q.f0, q.f1)}${off}`;
}
const PBR_HELO_WORDS = { 'dip-line': 'dips along the line', reserve: 'stays on deck in reserve' };
const pbrHeloWords = (G, h) => (h.pattern === 'dip-line' ? `dips along ${h.f0 <= 0 && h.f1 >= 1 ? 'the whole line' : pbrSegWords(G, h.f0, h.f1)} (one dip every ${h.intervalMin} min)` : PBR_HELO_WORDS.reserve);
const pbrBuoyWords = (G, b) => (b ? `${b.n} ${b.type === 'buoyA' ? 'active' : 'passive'} sonobuoys laid along ${pbrSegWords(G, b.f0, b.f1)}${Math.abs(b.offNm) >= 0.5 ? `, ${pbrR1(Math.abs(b.offNm))} nm ${pbrCompass(G.nBrg + (b.offNm > 0 ? 0 : 180))} of the line` : ''}` : 'no sonobuoy line');
function pbrReasonText(ctx, el, dD, dK) {
  const G = ctx.G, nums = `detection ${pscPts(dD)}${Math.abs(dK) >= 0.005 ? `, kill ${pscPts(dK)}` : ''}`;
  if (el.kind === 'station') return `${el.name} ${pbrPatrolWords(G, el.to)} (was: ${pbrPatrolWords(G, el.from)}); ${nums}.`;
  if (el.kind === 'sensor') return `${el.name} sets its ${el.sensor === 'vds' ? 'variable depth sonar' : 'towed array'} ${el.to > el.from ? 'deeper' : 'shallower'} (${el.from} -> ${el.to} m), ${pscBandOf(el.to, ctx.layer0)} the layer; ${nums}.`;
  if (el.kind === 'emcon') return `${el.name} goes ${el.to} (was ${el.from})${el.to === 'active' ? ': echoes find a quiet boat, at the price of counter-detection' : ': covert, the submarine cannot steer round its transmissions'}; ${nums}.`;
  if (el.kind === 'buoys') return `${pbrBuoyWords(G, el.to)} (was: ${pbrBuoyWords(G, el.from)}); ${nums}.`;
  return `${el.name} ${pbrHeloWords(G, el.to)} instead of ${el.from.pattern === 'reserve' ? 'waiting on deck for a contact' : pbrHeloWords(G, el.from)}; ${nums}.`;
}
function pbrChangeWords(ctx, el) {
  const G = ctx.G;
  if (el.kind === 'station') return `${el.name} ${!el.to ? 'back to its Scenario course' : el.to.pattern === 'station' ? `on station ${pbrNmTxt((el.to.f0 + el.to.f1) / 2 * G.L / ENG_NM)} nm from A` : `${el.to.pattern === 'racetrack' ? 'racetrack' : 'sprint-and-drift'} ${pbrSegWords(G, el.to.f0, el.to.f1)}`}`;
  if (el.kind === 'sensor') return `${el.name} ${el.sensor === 'vds' ? 'VDS' : 'towed array'} ${el.to > el.from ? 'down' : 'up'} to ${el.to} m`;
  if (el.kind === 'emcon') return `${el.name} ${el.to}`;
  if (el.kind === 'buoys') return el.to ? `${el.to.n} buoys along ${pbrSegWords(G, el.to.f0, el.to.f1)}` : 'no buoys';
  return `${el.name} ${el.to.pattern === 'reserve' ? 'to deck reserve' : 'dip line'}`;
}
function pbrHeadline(ctx, elems, reasons, cur, rec, kept) {
  const nums = `Detection before crossing ${pscPct(cur.measure.p)} -> ${pscPct(rec.measure.p)}, kill ${pscPct(cur.second.p)} -> ${pscPct(rec.second.p)}`;
  if (kept || !elems.length) return `Keep the current barrier: no tested change did better on fresh trials (detection before crossing ${pscPct(rec.measure.p)}).`;
  const eff = el => { const r = reasons.find(q => q.element === el.label && (q.unitIds[0] || null) === el.id); return r ? r.delta + 0.01 * r.deltaKill : -1; };
  const order = elems.slice().sort((a, b) => eff(b) - eff(a)), words = order.slice(0, 3).map(el => pbrChangeWords(ctx, el));
  return `Recommended: ${words.join('; ')}${order.length > 3 ? ` (+${order.length - 3} more changes)` : ''}. ${nums}.`;
}
function pbrCharacter(plan, rec) {
  const act = p => p.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')), pats = p => p.units.filter(u => u.patrol).map(u => u.patrol.pattern).sort().join();
  if (act(plan) !== act(rec)) return act(plan) ? 'active barrier' : 'passive only';
  if (!!plan.buoys !== !!rec.buoys) return plan.buoys ? 'with a buoy line' : 'without buoys';
  if (pats(plan) !== pats(rec)) { const p = plan.units.filter(u => u.patrol).map(u => u.patrol.pattern); return p.every(x => x === 'station') ? 'stations' : p.every(x => x === 'racetrack') ? 'racetracks' : p.every(x => x === 'sprint-drift') ? 'sprint and drift' : 'mixed patrols'; }
  return null;
}
function pbrRelaxations(ctx, plan) {
  const P = ctx.problem, C = P.constraints, G = ctx.G, out = [], st = plan.units.filter(u => u.patrol);
  if (C.emcon === 'passive' && plan.units.some(u => u.sensors.some(s => pscCanActive(s.kind)))) { const p = pbrClone(plan); for (const u of p.units) if (!u.helo) for (const s of u.sensors) if (pscCanActive(s.kind)) s.mode = 'active'; out.push({ constraint: 'emcon', words: 'Allowing active sonar', plans: [pscAssignFreqs(p)] }); }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (!C.buoys.available && air) { const p = pbrClone(plan); p.buoys = { n: 8, f0: 0.05, f1: 0.95, offNm: 0, type: 'buoyP' }; out.push({ constraint: 'buoys', words: 'Allowing a sonobuoy line', plans: [p] }); }
  const atOff = st.filter(u => Math.abs(u.patrol.offNm) >= C.maxOffNm - 0.05 && C.maxOffNm > 0);
  if (atOff.length) { const p = pbrClone(plan); for (const u of p.units) if (u.patrol && Math.abs(u.patrol.offNm) >= C.maxOffNm - 0.05) u.patrol.offNm = pbrR1(u.patrol.offNm + Math.sign(u.patrol.offNm) * 3); out.push({ constraint: 'maxOffNm', words: `Allowing patrols up to ${C.maxOffNm + 3} nm off the line`, plans: [p] }); }
  let pair = null; for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = pbrCentre(G, st[i].patrol), b = pbrCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) < (C.minSepNm + 0.6) * ENG_NM) pair = [st[i].id, st[j].id]; }
  if (pair) { const p = pbrClone(plan), u = p.units.find(q => q.id === pair[1]), v = p.units.find(q => q.id === pair[0]), d = 0.6 * C.minSepNm * ENG_NM / G.L, c = (v.patrol.f0 + v.patrol.f1) / 2 + ((u.patrol.f0 + u.patrol.f1) / 2 >= (v.patrol.f0 + v.patrol.f1) / 2 ? d : -d), w = u.patrol.f1 - u.patrol.f0; u.patrol.f0 = pbrR2(c - w / 2); u.patrol.f1 = pbrR2(c + w / 2); out.push({ constraint: 'minSepNm', words: `Allowing ships closer than ${C.minSepNm} nm`, plans: [p] }); }
  const helos = plan.units.filter(u => u.helo);
  if (C.helo.available && helos.length > C.helo.maxAirborne) { const p = pbrClone(plan); for (const u of p.units) if (u.helo && u.helo.pattern === 'reserve') u.helo.pattern = 'dip-line'; out.push({ constraint: 'helo.maxAirborne', words: `Allowing ${helos.length} helicopters airborne`, plans: [p] }); }
  return out;
}

// ---------------- apply and brief ----------------
/**
 * Apply a barrier plan to the Scenario units (pure: new objects; the UI does undo). Ships with a patrol start at its first point, steer along
 * it and get it as waypoints (repeated, at most 32) with the patrol recorded (barrierPlan: { spec, patrol, sensors, active }) so the Planner and
 * "Play it out" fly the same loop; sonar depth / frequency set on the unit's own sonar; helicopters record their pattern (heloPlan, with the dip
 * points); a planned buoy line replaces earlier Planner barrier buoys as Scenario buoy units (barrierBuoy: true). Returns { platforms, orders, notes, barrier }.
 */
export function pbrApplyPlan(state, plan) {
  const G = pbrGeom(plan.line), notes = [], orders = [];
  let P = (state.platforms || []).filter(p => !p.barrierBuoy).map(p => pbrClone(p));
  const pm = { vds: 'vds', towed: 'towed', hull: 'hullLF', dip: 'dipping' };
  for (const u of plan.units) {
    const p = P.find(q => q.id === u.id); if (!p) { notes.push(`${u.name || u.id}: not in the scenario; skipped`); continue; }
    for (const s of u.sensors) if (p.sonar && p.sonar.preset === pm[s.kind]) { if (s.kind !== 'hull' && s.kind !== 'dip') p.sonar.depth = s.depthM; p.sonar.f = s.freqHz; }
    if (u.helo) {
      p.heloPlan = { pattern: u.helo.pattern, intervalMin: u.helo.intervalMin, f0: u.helo.f0, f1: u.helo.f1, ...(u.helo.pattern === 'dip-line' ? { points: pbrDipPoints(G, u.helo).map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) } : {}) };
      notes.push(`${p.name || p.id}: ${pbrHeloWords(G, u.helo)}`); continue;
    }
    const mode = u.sensors.some(s => s.mode === 'active') ? 'active' : 'passive'; p.screen = { mode };
    if (!u.patrol) continue;
    const pts = pbrPatrolPoints(G, u.patrol).map(q => ({ x: Math.round(q.x), y: Math.round(q.y), speedKn: q.speedKn })), kn = pts[pts.length - 1].speedKn * DYN_KN, course = Math.round(pbrBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y));
    p.x = pts[0].x; p.y = pts[0].y; p.course = course; p.speed = kn; if (p.order) p.order = { ...p.order, course, speed: kn };
    const wps = []; for (let k = 1; wps.length < 32; k++) { const q = pts[k % pts.length]; wps.push({ x: q.x, y: q.y, speed: q.speedKn * DYN_KN }); }
    p.waypoints = wps;
    const sensors = pbrSensorsOv(u);
    p.barrierPlan = { spec: pbrClone(u.patrol), patrol: pts, sensors, active: mode === 'active' };
    delete p.station;
    orders.push({ id: p.id, course, speed: kn, patrol: u.patrol.pattern });
    notes.push(`${p.name || p.id}: ${pbrPatrolWords(G, u.patrol)}`);
  }
  if (plan.buoys) {
    const act = plan.buoys.type === 'buoyA', son = sonarFromPreset(act ? 'buoyActive' : 'buoy');
    pbrBuoyPoints(G, plan.buoys).forEach((q, i) => P.push({ id: `pbr_b${i + 1}`, name: `Barrier buoy ${i + 1}`, side: 'blue', kind: 'buoy', cls: 'sonobuoy', field: true, barrierBuoy: true, x: Math.round(q.x), y: Math.round(q.y), z: 90, course: 0, speed: 0, sonar: son ? pbrClone(son) : undefined }));
    notes.push(pbrBuoyWords(G, plan.buoys));
  }
  const prob = state.planner2 && state.planner2.problem && state.planner2.problem.mission === 'barrier' ? state.planner2.problem : null, T = prob ? prob.threat : { speedKn: [4, 8], depthM: [60, 200] };
  return { platforms: P, orders, notes, barrier: { a: { ...plan.line.a }, b: { ...plan.line.b }, speedKn: (T.speedKn[0] + T.speedKn[1]) / 2, depthM: Math.round((T.depthM[0] + T.depthM[1]) / 2), goalNm: PBR_GOAL_NM } };
}
/** Concise Markdown brief of a barrier Result. */
export function pbrBriefText(res) {
  const c = res.current, r = res.recommended.assessment, L = [], P = res.problem || {}, G = pbrGeom(P.line || res.recommended.plan.line), ci = a => `${pscPct(a.measure.p)} (95 % ${pscPct(a.measure.lo)}-${pscPct(a.measure.hi)})`;
  L.push('# Barrier plan brief', '', '## BLUF', '', res.headline, '');
  L.push(`- Submarine detected (POSSUB HIGH or better) before it crosses the line: recommended ${ci(r)} vs current ${ci(c)}`);
  L.push(`- Submarine killed: ${pscPct(r.second.p)} vs ${pscPct(c.second.p)}; escorts all survive ${pscPct(r.escorts.pAllSurvive)} vs ${pscPct(c.escorts.pAllSurvive)}`);
  L.push(`- Risk: ${r.light.toUpperCase()} (current ${c.light.toUpperCase()}; green >= ${pscPct(PSC_LIGHT.green)}, red < ${pscPct(PSC_LIGHT.red)} detection before crossing)`, '');
  L.push(`## Barrier line`, '', `- A (${Math.round(G.a.x)}, ${Math.round(G.a.y)}) m to B (${Math.round(G.b.x)}, ${Math.round(G.b.y)}) m: ${pbrR1(G.L / ENG_NM)} nm, line bearing ${String(Math.round(pbrBearing(G.a.x, G.a.y, G.b.x, G.b.y))).padStart(3, '0')}; threat from ${P.threat && P.threat.from !== 'either' ? `the ${pbrCompass(G.nBrg + (P.threat.from === 'right' ? 0 : 180))}` : 'either side'}.`, '');
  L.push('## Recommended barrier', '', '| Unit | Patrol | Sensors | Why |', '|---|---|---|---|');
  for (const u of res.recommended.plan.units) {
    const why = (res.reasons || []).filter(q => (q.unitIds || []).includes(u.id)).map(q => `${q.kind} ${pscPts(q.delta)}`).join('; ') || 'unchanged or effect not separated at this effort';
    const sens = u.helo ? 'dipping sonar' : u.sensors.map(s => `${s.kind} ${s.mode}${s.kind === 'hull' ? '' : ` ${s.depthM} m`}${s.mode === 'active' ? ` ${(s.freqHz / 1000).toFixed(2)} kHz` : ''}`).join(', ');
    L.push(`| ${u.name || u.id} | ${u.helo ? pbrHeloWords(G, u.helo) : pbrPatrolWords(G, u.patrol)} | ${sens} | ${why} |`);
  }
  L.push('', `- Sonobuoys: ${pbrBuoyWords(G, res.recommended.plan.buoys)}`);
  L.push('', '## Why', ''); for (const q of res.reasons || []) L.push(`- ${q.text}`);
  L.push('', '## Gaps that stay (blind spots)', '');
  if (!(res.residual || []).length) L.push('- No concentrated gap in the confirmation trials.');
  for (const b of res.residual || []) L.push(`- ${b.kind === 'environment' ? '**UNMITIGABLE** ' : b.kind === 'needs-assets' ? '**Needs assets** ' : '**Closable** '}${b.detail || b.text}${b.fix ? ` Fix: ${b.fix}.` : ''}${b.evidence ? ` Evidence: ${b.evidence}` : ''}`);
  L.push('', '## Detection along the line (recommended)', ''); for (const s of r.segments || []) L.push(`- ${s.text}`);
  L.push('', "## Constraints' cost", ''); if (!(res.constraintCosts || []).length) L.push('- No binding constraint tested.'); for (const q of res.constraintCosts || []) L.push(`- ${q.text}`);
  L.push('', '## Sensitivity', ''); for (const q of res.sensitivity || []) L.push(`- ${q.text}`);
  const T = P.threat || {}, U = P.uncertainty || {};
  L.push('', '## Assumptions', '', `- Threat ${(T.classes || []).join(', ')} x ${T.count}, ${(T.speedKn || []).join('-')} kn, ${(T.depthM || []).join('-')} m, starting about ${PBR_START_NM} nm before the line and heading across it (within 25 deg); it evades torpedoes and active sonar close aboard and counter-fires at a prosecuting escort.`,
    `- Per trial: layer depth +-${U.layerDepthM} m, front +-${U.frontNm} nm, sea state +-${U.seaState}; crossing point ${U.crossSpread === 'narrow' ? 'in the middle half of the line' : 'anywhere along the line'}; sonobuoys pre-laid at T+0; the doctrine of the Engagement tab (SAU on POSSUB HIGH, helicopter prosecution).`,
    `- ${res.confidence}`, `- Trials: ${res.trials.search} per candidate in the search (${res.trials.candidates} candidates), ${res.trials.confirm} per plan in confirmation; ${Math.round(res.runtimeMs / 1000)} s.`);
  L.push('', '## Disclaimer', '', res.disclaimer || PSC_DISCLAIMER, '');
  return L.join('\n');
}

PSC_MISSIONS.barrier = { defaultProblem: pbrDefaultProblem, validateProblem: pbrValidateProblem, planFromState: pbrPlanFromState, runGen: pbrRunGen, applyPlan: pbrApplyPlan, briefText: pbrBriefText };
