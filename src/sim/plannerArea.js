// Planner v2, third mission: AREA SEARCH (clear or hold an area against a submarine). Pure, DOM-free (Node, planner worker, page). Registered in
// sim/plannerScreen.js PSC_MISSIONS.area, so the psc* entry points and the worker's psc-* messages serve it when the Problem has mission: 'area'.
// Same machinery as the screen and the barrier: every candidate search plan is judged by SEEDED ENGAGEMENT RUNS of the user's own scenario with
// common random numbers, three disjoint seed sets (search / confirm / extra), a status-quo guard, ablation reasons, blind-spot classes
// (closable / needs-assets / environment), constraint costs and sensitivity.
// OBJECTIVE (lexicographic): P(a submarine present in the area is detected, held at POSSUB HIGH or better, within the time on task); then the MEAN
// TIME TO FIRST DETECTION (restricted to the time on task: an undetected submarine counts as the whole time on task; lower is better); then fewer
// escort losses. Why time to detection and not the kill rate as the second measure: to clear or hold an area the search plan must find the boat
// early (every hour it stays hidden it can act: lay mines, shadow, attack), and the time separates plans that reach the same detection figure;
// the kill depends mostly on the prosecution AFTER the first POSSUB HIGH (the Prosecution mission's job), so a trial ends at the first detection
// and the kill is not scored here. Ending there also keeps the trials short.
// AREA: an axis-aligned box {x0, y0, x1, y1} (m, map plane). Positions in it are fractions u (west->east) and v (south->north). Blind spots are
// cells of the box (about 7 nm, 2-5 per side) x the submarine's depth band, scored by the time the submarine spent there UNDETECTED.
// MODEL LIMITS [placeholder assumptions, stated in the brief]: one submarine (or two) per trial, present from T+0: a LOITERING boat starts at a
// random point of the box and steers round four random points in it; a TRANSITING boat enters at a random point of the edge and heads for a
// random point of the far side. Both follow the red transit doctrine (engageDoctrine edRedTransit: no approach, evade torpedoes and active sonar
// close aboard, counter-fire at a prosecuting escort). Search units are on task from T+0 (ships at the start of their pattern, sonobuoys in the
// water). Fast analytic acoustics, as for the screen.
import { efsScenarioFromState } from './engageFromScenario.js';
import { engCreateWorld, engStep } from './engage.js';
import { ENG_NM, ENG_SENSORS } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { terrainDepth } from './area.js';
import { sonarFromPreset } from './sensors.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { plnWilson } from './plannerEval.js';
import { PSC_MISSIONS, PSC_SEA_WIND, PSC_LIGHT, PSC_DISCLAIMER, PSC_BANDS, pscBandOf, pscDepthBand, pscBandDepth, pscCanActive, pscAssignFreqs, pscPct, pscPts } from './plannerScreen.js';

export const PAR_PATTERNS = ['sector', 'creeping', 'random'];
export const PAR_BEHAVIOURS = ['loiter', 'transit', 'either'];
// Search speeds [placeholder]: sector patrol 10 kn, creeping line 12 kn, random-walk station 6 kn (quiet, listening).
export const PAR_SPEED = { sector: 10, creeping: 12, random: 6 };
// Creeping-line track spacing and helicopter dip spacing (nm), random-walk points, cell size target (nm) [placeholder].
const PAR_TRACK_NM = 3, PAR_DIP_NM = 4, PAR_RW_POINTS = 8, PAR_CELL_NM = 7;
// Exposure sampling interval (s): every 300 s each undetected submarine adds its time to the cell and depth band it is in.
const PAR_SAMPLE_S = 300;
// Trial counts per effort (same keys as the screen's PSC_EFFORT). An area trial lasts up to the time on task but ends at the first detection;
// measured about 0.3 s in Node on the area demo (fast acoustics): Quick about 15 s in Node (30 s in the browser), Balanced about 45 s in Node.
export const PAR_EFFORT = {
  quick: { search: 3, searchBudget: 21, confirm: 8, ablate: 4, extra: 2, full: 0, finalists: 1, reasons: 3, sens: 2 },
  balanced: { search: 6, searchBudget: 72, confirm: 18, ablate: 8, extra: 5, full: 0, finalists: 2, reasons: 4, sens: 3 },
  thorough: { search: 8, searchBudget: 160, confirm: 40, ablate: 12, extra: 10, full: 0, finalists: 3, reasons: 6, sens: 5 },
};
const PAR_DEG = Math.PI / 180;
const parNorm = b => ((b % 360) + 360) % 360;
const parClone = o => JSON.parse(JSON.stringify(o));
const parR1 = v => Math.round(v * 10) / 10;
const parR2 = v => Math.round(v * 100) / 100;
const parFin = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const parClampN = (v, lo, hi, d) => Math.min(hi, Math.max(lo, parFin(v, d)));
const parBearing = (x0, y0, x1, y1) => parNorm(Math.atan2(x1 - x0, y1 - y0) / PAR_DEG);
const parNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const parSum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
/** Hours as words: 0.75 -> '45 min', 1.5 -> '1.5 h'. */
export const parHoursText = h => (!Number.isFinite(h) ? '–' : h < 1 ? `${Math.round(h * 60)} min` : `${parR1(h)} h`);

// ---------------- area geometry ----------------
/** Geometry of an area box: corners, width W and height H (m), cells nx x ny. */
export function parGeom(area) {
  const x0 = Math.min(area.x0, area.x1), x1 = Math.max(area.x0, area.x1), y0 = Math.min(area.y0, area.y1), y1 = Math.max(area.y0, area.y1), W = Math.max(1, x1 - x0), H = Math.max(1, y1 - y0);
  const nx = Math.max(2, Math.min(5, Math.round(W / (PAR_CELL_NM * ENG_NM)))), ny = Math.max(2, Math.min(5, Math.round(H / (PAR_CELL_NM * ENG_NM))));
  return { x0, y0, x1, y1, W, H, nx, ny };
}
/** Map point at fractions (u east, v north) of the box. */
export const parAt = (G, u, v) => ({ x: G.x0 + u * G.W, y: G.y0 + v * G.H });
/** Box fractions of a map point. */
export const parUV = (G, x, y) => ({ u: (x - G.x0) / G.W, v: (y - G.y0) / G.H });
/** Cell index of box fractions (row-major from the south-west corner), or -1 outside the box. */
export const parCellOf = (G, u, v) => (u < 0 || u > 1 || v < 0 || v > 1 ? -1 : Math.min(G.ny - 1, Math.floor(v * G.ny)) * G.nx + Math.min(G.nx - 1, Math.floor(u * G.nx)));
/** Cell bounds as fractions. */
export const parCellBox = (G, k) => { const ix = k % G.nx, iy = Math.floor(k / G.nx); return { u0: ix / G.nx, v0: iy / G.ny, u1: (ix + 1) / G.nx, v1: (iy + 1) / G.ny, ix, iy }; };
const PAR_PART = [['south-west', 'south', 'south-east'], ['west', 'centre', 'east'], ['north-west', 'north', 'north-east']];
/** Part of the box in words for fractions (u, v): 'north-east part', 'centre'. */
export const parPartWords = (u, v) => { const w = PAR_PART[v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2][u < 1 / 3 ? 0 : u < 2 / 3 ? 1 : 2]; return w === 'centre' ? 'centre of the area' : `${w} part of the area`; };
/** Sub-box words in nm from the south-west corner: 'x 0–15 nm, y 7–14 nm from the SW corner'. */
export const parBoxWords = (G, q) => `x ${Math.round(q.u0 * G.W / ENG_NM)}–${Math.round(q.u1 * G.W / ENG_NM)} nm, y ${Math.round(q.v0 * G.H / ENG_NM)}–${Math.round(q.v1 * G.H / ENG_NM)} nm from the SW corner`;

// ---------------- problem ----------------
const parForceOf = P => P.filter(p => p.side === 'blue' && ((p.kind === 'surface' && p.cls !== 'merchant') || p.kind === 'helicopter' || p.kind === 'fixedwing') && !p.areaBuoy && !p.barrierBuoy);
/**
 * Default area box from the scenario: around the blue force and the red submarines, padded 5 nm, at least 16 x 12 nm and at most 60 nm a side
 * (source 'auto').
 */
export function parDefaultArea(state) {
  const P = (state && state.platforms) || [], U = parForceOf(P).filter(p => p.kind === 'surface').concat(P.filter(p => p.side === 'red' && p.kind === 'submarine'));
  const xs = U.length ? U.map(p => p.x) : [0], ys = U.length ? U.map(p => p.y) : [0], pad = 5 * ENG_NM;
  let x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  const fit = (a, b, lo, hi) => { const c = (a + b) / 2, h = Math.min(hi, Math.max(lo, b - a)) / 2; return [c - h, c + h]; };
  [x0, x1] = fit(x0, x1, 16 * ENG_NM, 60 * ENG_NM); [y0, y1] = fit(y0, y1, 12 * ENG_NM, 60 * ENG_NM);
  const rd = v => Math.round(v / 100) * 100;
  return { x0: rd(x0), y0: rd(y0), x1: rd(x1), y1: rd(y1), source: 'auto' };
}
/** Default area-search Problem from the app state. */
export function parDefaultProblem(state) {
  const P = (state && state.platforms) || [], subs = P.filter(p => p.side === 'red' && p.kind === 'submarine'), cls = [...new Set(subs.map(p => p.cls).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine'))];
  return {
    mission: 'area', hvuId: null, forceIds: parForceOf(P).map(p => p.id), area: parDefaultArea(state), patterns: {}, durationH: 4,
    constraints: { emcon: 'active-allowed', minSepNm: 3, helo: { available: true, maxAirborne: 1 }, buoys: { available: true, max: 12 } },
    threat: { classes: cls.length ? cls : ['submarineDiesel'], count: 1, behaviour: 'loiter', speedKn: [2, 6], depthM: [60, 250] },
    uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1 },
    effort: 'balanced', seed: 1,
  };
}
/** Validated copy of an area Problem: { problem, warnings }. */
export function parValidateProblem(p, state = null) {
  const d = parDefaultProblem(state || { platforms: [] }), s = p && typeof p === 'object' ? p : {}, w = [];
  const c = s.constraints || {}, dc = d.constraints, th = s.threat || {}, u = s.uncertainty || {}, A0 = s.area || {};
  let area = ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(+A0[k])) ? { x0: Math.min(+A0.x0, +A0.x1), y0: Math.min(+A0.y0, +A0.y1), x1: Math.max(+A0.x0, +A0.x1), y1: Math.max(+A0.y0, +A0.y1), source: ['user', 'auto'].includes(A0.source) ? A0.source : 'user' } : d.area;
  const wn = (area.x1 - area.x0) / ENG_NM, hn = (area.y1 - area.y0) / ENG_NM;
  if (wn < 4 || hn < 4 || wn > 100 || hn > 100) { w.push(`search area ${wn.toFixed(1)} x ${hn.toFixed(1)} nm (needs 4-100 nm a side); using the default area`); area = d.area; }
  const rng2 = (a, lo, hi, dd) => { const v = Array.isArray(a) && a.length === 2 ? a.map(x => parClampN(x, lo, hi, NaN)) : dd; if (!v.every(Number.isFinite)) return dd; return v[0] <= v[1] ? v : [v[1], v[0]]; };
  const pats = {}; for (const [k, v] of Object.entries(s.patterns && typeof s.patterns === 'object' ? s.patterns : {})) if (PAR_PATTERNS.includes(v)) pats[String(k)] = v;
  const out = {
    mission: 'area', hvuId: null, forceIds: Array.isArray(s.forceIds) ? s.forceIds.map(String) : d.forceIds, area, patterns: pats, durationH: parClampN(s.durationH, 1, 12, 4),
    constraints: { emcon: c.emcon === 'passive' ? 'passive' : 'active-allowed', minSepNm: parClampN(c.minSepNm, 0.2, 20, dc.minSepNm),
      helo: { available: !(c.helo && c.helo.available === false), maxAirborne: Math.round(parClampN(c.helo && c.helo.maxAirborne, 0, 8, 1)) },
      buoys: { available: !(c.buoys && c.buoys.available === false), max: Math.round(parClampN(c.buoys && c.buoys.max, 0, 32, 12)) } },
    threat: { classes: (Array.isArray(th.classes) ? th.classes : []).filter(k => PLATFORM_CLASSES[k] && PLATFORM_CLASSES[k].kind === 'submarine'), count: Math.round(parClampN(th.count, 1, 2, 1)),
      behaviour: PAR_BEHAVIOURS.includes(th.behaviour) ? th.behaviour : d.threat.behaviour, speedKn: rng2(th.speedKn, 1, 20, d.threat.speedKn), depthM: rng2(th.depthM, 20, 400, d.threat.depthM) },
    uncertainty: { layerDepthM: parClampN(u.layerDepthM, 0, 200, 20), frontNm: parClampN(u.frontNm, 0, 30, 3), seaState: Math.round(parClampN(u.seaState, 0, 3, 1)) },
    effort: PAR_EFFORT[s.effort] ? s.effort : 'balanced', seed: Math.round(parFin(s.seed, 1)) >>> 0,
  };
  if (!out.threat.classes.length) { out.threat.classes = d.threat.classes; if (Array.isArray(th.classes) && th.classes.length) w.push('threat classes not recognised; using the scenario\'s submarine classes'); }
  if (state) {
    const P = state.platforms || [], ok = new Set(parForceOf(P).map(q => q.id));
    const bad = out.forceIds.filter(id => !ok.has(id));
    if (bad.length) { w.push(`force units ignored (not blue warships or aircraft): ${bad.join(', ')}`); out.forceIds = out.forceIds.filter(id => ok.has(id)); }
    if (!out.forceIds.some(id => P.some(q => q.id === id && q.kind === 'surface'))) w.push('no blue warship in the force: an area search needs at least one');
  }
  return { problem: out, warnings: w };
}

// ---------------- context and plans ----------------
/** Context: the base engagement scenario (blue = the force only), the area geometry, layer, sea state and the current plan. */
export function parContext(state, problem) {
  const keep = new Set(problem.forceIds), P0 = state.platforms || [];
  const st = { ...state, planner: { ...(state.planner && typeof state.planner === 'object' ? state.planner : {}), hvuId: null, barrier: null, area: null } };
  st.platforms = P0.filter(p => (p.side !== 'blue' || keep.has(p.id) || (p.kind === 'buoy' && !p.areaBuoy && !p.barrierBuoy)) && !(p.side === 'blue' && p.cls === 'merchant'));
  if (!st.platforms.some(p => p.side === 'red' && p.kind === 'submarine')) st.platforms.push({ id: 'par_sub', name: 'Submarine', side: 'red', kind: 'submarine', cls: problem.threat.classes[0], x: 0, y: 0, z: 100, course: 0, speed: 2 });
  const r = efsScenarioFromState(st, { name: 'Area search trial', noThreats: true });
  if (r.errors.length) throw new Error('planner: the scenario cannot be played out: ' + r.errors.join('; '));
  const base = r.scenario, escorts = base.platforms.filter(p => p.side === 'blue' && p.role === 'escort'), helos = base.platforms.filter(p => p.side === 'blue' && p.role === 'helo');
  if (!escorts.length) throw new Error('planner: the area search needs at least one blue warship in the force');
  const O = state.ocean || {}, layer0 = Number.isFinite(O.mixedLayerDepth) && O.mixedLayerDepth > 0 ? O.mixedLayerDepth : 60;
  const wind0 = state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6;
  let ss0 = 0; PSC_SEA_WIND.forEach((v, i) => { if (Math.abs(v - wind0) < Math.abs(PSC_SEA_WIND[ss0] - wind0)) ss0 = i; });
  const G = parGeom(problem.area);
  const ctx = { state: st, problem, base, warnings: r.warnings.filter(t => !/high-value unit/.test(t)), escorts, helos, layer0, ss0, G, K: G.nx * G.ny, names: Object.fromEntries(base.platforms.map(p => [p.id, p.name])), src: Object.fromEntries(P0.map(p => [p.id, p])) };
  ctx.current = parPlanFromState(state, problem, ctx);
  return ctx;
}
const parBoxOk = q => !!(q && [q.u0, q.v0, q.u1, q.v1].every(Number.isFinite));
const parSpecOk = q => !!(q && PAR_PATTERNS.includes(q.pattern) && parBoxOk(q));
/**
 * The CURRENT search as a Plan. A ship that carries an area patrol recorded by a previous parApplyPlan keeps it; any other ship has patrol null
 * ("as set up in the Scenario": its own course, speed and waypoints; passive). Helicopters keep a recorded dip pattern or stay in reserve;
 * Planner-laid area buoys in the Scenario become the plan's buoy field.
 */
export function parPlanFromState(state, problem, ctx0 = null) {
  const ctx = ctx0 || parContext(state, problem), P = state.platforms || [], G = ctx.G, units = [];
  for (const e of ctx.escorts) {
    const p = P.find(q => q.id === e.id) || e, ap = p.areaPlan && parSpecOk(p.areaPlan.spec) ? p.areaPlan : null;
    const mode = ap && p.screen && p.screen.mode === 'active' && problem.constraints.emcon !== 'passive' ? 'active' : 'passive';
    const sensors = e.sensors.map(k => {
      const def = ENG_SENSORS[k], son = p.sonar && p.sonar.preset && ({ hullLF: 'hull', vds: 'vds', towed: 'towed' })[p.sonar.preset] === k ? p.sonar : null;
      return { kind: k, mode: pscCanActive(k) ? mode : 'passive', depthM: k === 'hull' ? def.depth : Math.round(son && Number.isFinite(son.depth) ? son.depth : def.depth), freqHz: Math.round(son && Number.isFinite(son.f) ? son.f : def.f) };
    });
    units.push({ id: e.id, name: e.name, patrol: ap ? parClone(ap.spec) : null, sensors, helo: null });
  }
  for (const e of ctx.helos) {
    const p = P.find(q => q.id === e.id) || e, hp = p.heloPlan && p.heloPlan.pattern === 'dip-area' && parBoxOk(p.heloPlan) && problem.constraints.helo.available ? p.heloPlan : null;
    units.push({ id: e.id, name: e.name, patrol: null, sensors: [{ kind: 'dip', mode: problem.constraints.emcon === 'passive' ? 'passive' : 'active', depthM: 150, freqHz: ENG_SENSORS.dip.f }],
      helo: hp ? { pattern: 'dip-area', u0: hp.u0, v0: hp.v0, u1: hp.u1, v1: hp.v1, intervalMin: parClampN(hp.intervalMin, 5, 120, 20) } : { pattern: 'reserve', u0: 0, v0: 0, u1: 1, v1: 1, intervalMin: 20 } });
  }
  const bb = P.filter(q => q.areaBuoy && q.kind === 'buoy');
  let buoys = null;
  if (bb.length) { const cs = bb.map(q => parUV(G, q.x, q.y)), cl = v => parR2(Math.max(0, Math.min(1, v))); buoys = { n: bb.length, u0: cl(Math.min(...cs.map(c => c.u))), v0: cl(Math.min(...cs.map(c => c.v))), u1: cl(Math.max(...cs.map(c => c.u))), v1: cl(Math.max(...cs.map(c => c.v))), type: bb.some(q => q.sonar && (q.sonar.SL || 0) > 0) ? 'buoyA' : 'buoyP' }; }
  return { mission: 'area', units, buoys, area: parClone(problem.area) };
}
const parSeedOf = (q, id) => (Number.isFinite(q.seed) ? q.seed : hashSeed(`par|rw|${id}`));
/** Search pattern of a unit as a closed loop of map points {x, y, speedKn}. unitId keys the random walk's own draws (deterministic). */
export function parPatrolPoints(G, q, unitId = '') {
  const v = Number.isFinite(q.speedKn) ? q.speedKn : PAR_SPEED[q.pattern] || 10, u0 = Math.min(q.u0, q.u1), u1 = Math.max(q.u0, q.u1), v0 = Math.min(q.v0, q.v1), v1 = Math.max(q.v0, q.v1);
  const pt = (u, w) => ({ ...parAt(G, u, w), speedKn: v });
  if (q.pattern === 'sector') {
    /* a loop round the sub-area, inset a quarter of it (so the sonar sweeps the whole sub-area) */
    const iu = (u1 - u0) / 4, iv = (v1 - v0) / 4;
    return [pt(u0 + iu, v0 + iv), pt(u1 - iu, v0 + iv), pt(u1 - iu, v1 - iv), pt(u0 + iu, v1 - iv)];
  }
  if (q.pattern === 'creeping') {
    /* legs across the short side, spaced PAR_TRACK_NM along the long side, inset 10 %; out and back on alternate legs */
    const wM = (u1 - u0) * G.W, hM = (v1 - v0) * G.H, alongU = wM >= hM, L = alongU ? wM : hM, n = Math.max(2, Math.min(8, Math.round(L / (PAR_TRACK_NM * ENG_NM)) + 1)), out = [];
    for (let i = 0; i < n; i++) {
      const f = 0.1 + 0.8 * (n === 1 ? 0.5 : i / (n - 1)), a = 0.1, b = 0.9, e0 = i % 2 ? b : a, e1 = i % 2 ? a : b;
      if (alongU) { const u = u0 + f * (u1 - u0); out.push(pt(u, v0 + e0 * (v1 - v0)), pt(u, v0 + e1 * (v1 - v0))); }
      else { const w = v0 + f * (v1 - v0); out.push(pt(u0 + e0 * (u1 - u0), w), pt(u0 + e1 * (u1 - u0), w)); }
    }
    return out.slice(0, 16);
  }
  /* random-walk station: PAR_RW_POINTS points drawn inside the sub-area (inset 10 %) from the unit's own seed */
  const rng = makeRng(parSeedOf(q, unitId)), out = [];
  for (let i = 0; i < PAR_RW_POINTS; i++) out.push(pt(u0 + (0.1 + 0.8 * rng.next()) * (u1 - u0), v0 + (0.1 + 0.8 * rng.next()) * (v1 - v0)));
  return out;
}
/** Helicopter dip points over a sub-area: a grid about PAR_DIP_NM apart, flown boustrophedon, at most 16. */
export function parDipPoints(G, h) {
  const u0 = Math.min(h.u0, h.u1), u1 = Math.max(h.u0, h.u1), v0 = Math.min(h.v0, h.v1), v1 = Math.max(h.v0, h.v1);
  let nx = Math.max(1, Math.round((u1 - u0) * G.W / (PAR_DIP_NM * ENG_NM))), ny = Math.max(1, Math.round((v1 - v0) * G.H / (PAR_DIP_NM * ENG_NM)));
  while (nx * ny > 16) { if (nx >= ny) nx--; else ny--; }
  const out = [];
  for (let j = 0; j < ny; j++) for (let i0 = 0; i0 < nx; i0++) { const i = j % 2 ? nx - 1 - i0 : i0; out.push(parAt(G, u0 + (i + 0.5) / nx * (u1 - u0), v0 + (j + 0.5) / ny * (v1 - v0))); }
  return out;
}
/** Sonobuoy field points: n buoys on a grid over the sub-area (columns by its aspect). */
export function parBuoyPoints(G, b) {
  const u0 = Math.min(b.u0, b.u1), u1 = Math.max(b.u0, b.u1), v0 = Math.min(b.v0, b.v1), v1 = Math.max(b.v0, b.v1), asp = Math.max(0.1, ((u1 - u0) * G.W) / Math.max(1, (v1 - v0) * G.H));
  const cols = Math.max(1, Math.min(b.n, Math.round(Math.sqrt(b.n * asp)))), rows = Math.max(1, Math.ceil(b.n / cols)), out = [];
  for (let k = 0; k < b.n; k++) { const i = k % cols, j = Math.floor(k / cols); out.push(parAt(G, u0 + (i + 0.5) / cols * (u1 - u0), v0 + (j + 0.5) / rows * (v1 - v0))); }
  return out;
}
/** Centre of a sub-area (map point), or null. */
export const parCentre = (G, q) => (q ? parAt(G, (q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2) : null);
/** Constraint violations of a plan: [text]. */
export function parCheckPlan(plan, problem) {
  const C = problem.constraints, out = [], G = parGeom(problem.area), st = plan.units.filter(u => u.patrol);
  for (const u of st) if (Math.min(u.patrol.u0, u.patrol.v0, u.patrol.u1, u.patrol.v1) < -1e-6 || Math.max(u.patrol.u0, u.patrol.v0, u.patrol.u1, u.patrol.v1) > 1 + 1e-6) out.push(`${u.name || u.id} searches outside the area`);
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = parCentre(G, st[i].patrol), b = parCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm * ENG_NM - 1) out.push(`${st[i].name || st[i].id} and ${st[j].name || st[j].id} search closer than ${C.minSepNm} nm`); }
  if (C.emcon === 'passive' && (plan.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')) || (plan.buoys && plan.buoys.type === 'buoyA'))) out.push('active sonar planned under passive emission control');
  if (plan.units.filter(u => u.helo && u.helo.pattern !== 'reserve').length > (C.helo.available ? C.helo.maxAirborne : 0)) out.push('more helicopters dipping than allowed airborne');
  if (plan.buoys && (!C.buoys.available || plan.buoys.n > C.buoys.max)) out.push(C.buoys.available ? `more than ${C.buoys.max} sonobuoys` : 'sonobuoys not available');
  return out;
}
const parClampBox = (q, minU, minV) => {
  for (const k of ['u0', 'v0', 'u1', 'v1']) q[k] = parR2(Math.max(0, Math.min(1, q[k])));
  if (q.u1 < q.u0) [q.u0, q.u1] = [q.u1, q.u0]; if (q.v1 < q.v0) [q.v0, q.v1] = [q.v1, q.v0];
  if (q.u1 - q.u0 < minU) { const c = Math.max(minU / 2, Math.min(1 - minU / 2, (q.u0 + q.u1) / 2)); q.u0 = parR2(c - minU / 2); q.u1 = parR2(c + minU / 2); }
  if (q.v1 - q.v0 < minV) { const c = Math.max(minV / 2, Math.min(1 - minV / 2, (q.v0 + q.v1) / 2)); q.v0 = parR2(c - minV / 2); q.v1 = parR2(c + minV / 2); }
  return q;
};
/** Nearest plan that meets the constraints (sub-areas inside the box and at least 2 nm a side, centres spread apart, passive under EMCON, helicopters and buoys within limits). */
export function parRepairPlan(plan0, problem) {
  const C = problem.constraints, plan = parClone(plan0), G = parGeom(problem.area), st = plan.units.filter(u => u.patrol), mu = Math.min(1, 2 * ENG_NM / G.W), mv = Math.min(1, 2 * ENG_NM / G.H);
  for (const u of st) parClampBox(u.patrol, mu, mv);
  for (const u of plan.units) if (u.helo) parClampBox(u.helo, mu, mv);
  if (plan.buoys) parClampBox(plan.buoys, mu, mv);
  const along = G.W >= G.H ? ['u0', 'u1'] : ['v0', 'v1'], len = G.W >= G.H ? G.W : G.H;
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) {
      const a = parCentre(G, st[i].patrol), b = parCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) >= C.minSepNm * ENG_NM - 1) continue;
      const qa = st[i].patrol, qb = st[j].patrol, ca = (qa[along[0]] + qa[along[1]]) / 2, cb = (qb[along[0]] + qb[along[1]]) / 2, d = cb >= ca ? 1 : -1, step = Math.max(0.02, C.minSepNm * ENG_NM / len / 2);
      const sh = (q, s) => { const w = q[along[1]] - q[along[0]], c = Math.max(w / 2, Math.min(1 - w / 2, (q[along[0]] + q[along[1]]) / 2 + s)); q[along[0]] = parR2(c - w / 2); q[along[1]] = parR2(c + w / 2); };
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
const parBK = q => [q.u0, q.v0, q.u1, q.v1];
const parPlanKey = plan => JSON.stringify([plan.units.map(u => [u.id, u.patrol ? [u.patrol.pattern, ...parBK(u.patrol), u.patrol.speedKn ?? null, u.patrol.seed ?? null] : 0, u.sensors.map(s => [s.mode, s.depthM, s.freqHz]), u.helo ? [u.helo.pattern, ...parBK(u.helo), u.helo.intervalMin] : 0]), plan.buoys ? [plan.buoys.n, ...parBK(plan.buoys), plan.buoys.type] : 0]);

// ---------------- trials ----------------
/** Trial i of seed set `set`: environment jitters and each submarine (behaviour, class, speed, depth, start, loiter points or transit exit). */
export function parTrialSpec(problem, set, i, layer0, ss0) {
  const seed = hashSeed(`${problem.seed}|par|${set}|${i}`), rng = makeRng(seed), U = problem.uncertainty, T = problem.threat, cl = () => T.classes[Math.floor(rng.next() * T.classes.length) % T.classes.length];
  const cls = cl(), layer = Math.max(10, Math.round(layer0 + (2 * rng.next() - 1) * U.layerDepthM)), frontNm = (2 * rng.next() - 1) * U.frontNm;
  const ss = Math.max(0, Math.min(PSC_SEA_WIND.length - 1, ss0 + Math.round((2 * rng.next() - 1) * U.seaState))), subs = [];
  const edge = () => { const s = rng.next() * 4, f = s % 1, side = Math.floor(s); return { side, uv: side === 0 ? [f, 0] : side === 1 ? [1, f] : side === 2 ? [f, 1] : [0, f] }; };
  for (let k = 0; k < T.count; k++) {
    const beh = T.behaviour === 'either' ? (rng.next() < 0.5 ? 'loiter' : 'transit') : T.behaviour, speedKn = parR1(T.speedKn[0] + (T.speedKn[1] - T.speedKn[0]) * rng.next());
    const depthM = Math.round(T.depthM[0] + (T.depthM[1] - T.depthM[0]) * rng.next()), dB = parR1(6 * (rng.next() - 0.5)), c = k === 0 ? cls : cl();
    if (beh === 'loiter') {
      const start = [parR2(0.05 + 0.9 * rng.next()), parR2(0.05 + 0.9 * rng.next())], loop = Array.from({ length: 4 }, () => [parR2(0.1 + 0.8 * rng.next()), parR2(0.1 + 0.8 * rng.next())]);
      subs.push({ cls: c, behaviour: beh, speedKn, depthM, dB, start, loop });
    } else {
      /* enters at a random point of the edge, leaves through a random point of the opposite side */
      const e = edge(), f = rng.next(), opp = (e.side + 2) % 4, exit = opp === 0 ? [f, 0] : opp === 1 ? [1, f] : opp === 2 ? [f, 1] : [0, f];
      subs.push({ cls: c, behaviour: beh, speedKn, depthM, dB, start: e.uv.map(parR2), exit: exit.map(parR2) });
    }
  }
  return { set, i, seed, layer, frontNm, seaState: ss, windMS: PSC_SEA_WIND[ss], subs, endS: Math.round(problem.durationH * 3600) };
}
/** Engagement scenario of one trial (exported for tests). mods: { layerDM, seaStateD, frontDNm, subKnD, subDepthD, relax, extra: [platforms] }. */
export function parTrialScenario(ctx, plan, spec, mods = {}) {
  const S = parClone(ctx.base), P = ctx.problem, C = P.constraints, G = ctx.G, byId = Object.fromEntries(plan.units.map(u => [u.id, u]));
  const layer = spec.layer + (mods.layerDM || 0), wind = PSC_SEA_WIND[Math.min(PSC_SEA_WIND.length - 1, spec.seaState + (mods.seaStateD || 0))], front = spec.frontNm + (mods.frontDNm || 0);
  const silent = C.emcon === 'passive' && mods.relax !== 'emcon', bOk = C.buoys.available || mods.relax === 'buoys';
  S.durationS = spec.endS; S.convoy = null;
  for (const p of S.platforms) {
    const u = byId[p.id]; if (!u || p.side !== 'blue') continue;
    if (p.role === 'escort') {
      const sensors = {}; for (const s of u.sensors) if (p.sensors.includes(s.kind)) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
      p.plan = { sensors, active: !silent && u.sensors.some(s => s.mode === 'active'), noActive: silent };
      if (u.patrol) { const pts = parPatrolPoints(G, u.patrol, u.id); p.plan.patrol = pts; p.x = pts[0].x; p.y = pts[0].y; p.course = parBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y); p.speedKn = pts[pts.length - 1].speedKn; delete p.waypoints; }
    } else if (p.role === 'helo') {
      p.plan = { sensors: {}, active: false, noActive: silent, helo: u.helo && u.helo.pattern === 'dip-area' ? { pattern: 'dip-line', intervalMin: u.helo.intervalMin, points: parDipPoints(G, u.helo) } : null };
      if (silent && p.buoys) p.buoys = { ...p.buoys, buoyA: 0 };
      if (!bOk) p.buoys = {};
    }
  }
  if (!C.helo.available && mods.relax !== 'helo') S.platforms = S.platforms.filter(p => p.role !== 'helo');
  const owner = (S.platforms.find(p => p.side === 'blue' && (p.role === 'helo' || p.role === 'mpa')) || S.platforms.find(p => p.side === 'blue' && p.role === 'escort')).id;
  const field = (S.buoyField || []).slice();
  if (plan.buoys && bOk) for (const q of parBuoyPoints(G, plan.buoys)) field.push({ type: silent ? 'buoyP' : plan.buoys.type || 'buoyP', x: q.x, y: q.y, owner });
  S.buoyField = (silent ? field.map(b => ({ ...b, type: 'buoyP' })) : field).slice(0, 64);
  for (const x of mods.extra || []) S.platforms.push(x);
  // the submarine(s) in the area
  const subs0 = S.platforms.filter(p => p.side === 'red'); S.platforms = S.platforms.filter(p => p.side !== 'red');
  const LDB = { submarineDiesel: 110, submarineNuclear: 114 };
  spec.subs.forEach((t, k) => {
    const src = subs0[k] || subs0[0], id = subs0[k] ? src.id : `par_sub${k + 1}`, C2 = PLATFORM_CLASSES[t.cls], kn = Math.max(1, t.speedKn + (mods.subKnD || 0));
    const s0 = parAt(G, t.start[0], t.start[1]), wd = terrainDepth(S.area, s0.x, s0.y), z = Math.max(20, Math.min(t.depthM + (mods.subDepthD || 0), (C2 && C2.maxDepthM) || 300, wd - 30));
    let goal, loop = null;
    if (t.behaviour === 'loiter') { loop = t.loop.map(q => parAt(G, q[0], q[1])); goal = loop[0]; }
    else { const e = parAt(G, t.exit[0], t.exit[1]), b = parBearing(s0.x, s0.y, e.x, e.y) * PAR_DEG; goal = { x: e.x + 8 * ENG_NM * Math.sin(b), y: e.y + 8 * ENG_NM * Math.cos(b) }; }
    S.platforms.push({ ...src, id, name: src.name || id, cls: t.cls, placed: true, x: s0.x, y: s0.y, depthM: z, course: parBearing(s0.x, s0.y, goal.x, goal.y), speedKn: kn, radiatedDB: (LDB[t.cls] ?? src.radiatedDB ?? 112) + t.dB, weapons: { hwt: 6, ...(src.weapons || {}) },
      transit: { x: goal.x, y: goal.y, speedKn: kn, depthM: z, ...(loop ? { loop: loop.map(q => ({ x: q.x, y: q.y })) } : {}) } });
  });
  S.script = [{ when: 'firstProbable', do: 'formSAU' }];
  S.victory = { red: 'anyShipSunk' };
  S.env = { ...(S.env || {}), windMS: wind, layerDepthM: layer };
  S.ocean = { ...(S.ocean || {}), mixedLayerDepth: layer };
  const feats = (S.area.features || []).map(f => (f.type === 'front' && front ? { ...f, x: f.x + front * ENG_NM * Math.sin(((f.bearing || 0) + 90) * PAR_DEG), y: f.y + front * ENG_NM * Math.cos(((f.bearing || 0) + 90) * PAR_DEG) } : f));
  S.area = { ...S.area, features: feats }; S.ocean.features = feats;
  return S;
}
/**
 * Run one trial: { det (1: every submarine held at POSSUB HIGH or better within the time on task), ttdS (time of the last first-detection, or the time
 * on task if any stayed undetected), escLost, subs: [{ det, detT, cell, band, exp: [[cell|band, seconds]] (time spent undetected in the area per
 * cell and depth band), behaviour }], endS }. The run ends when every submarine is detected, has left the area (transit) or at the time on task.
 */
export function parRunTrial(ctx, plan, spec, mods = {}, physics = 'fast') {
  if (physics === 'full') spec = { ...spec, layer: ctx.layer0, frontNm: 0 };
  const S = parTrialScenario(ctx, plan, spec, mods), w = engCreateWorld(S, spec.seed, { physics, snapEvery: Infinity }), G = ctx.G, layer = spec.layer + (mods.layerDM || 0), TOT = spec.endS;
  const reds = w.platforms.filter(p => p.side === 'red'), info = new Map(reds.map((p, k) => [p.id, { detT: null, cell: -1, band: null, exp: new Map(), inside: false, left: false, beh: spec.subs[k] ? spec.subs[k].behaviour : 'loiter' }]));
  let nextS = 0;
  while (!w.outcome && w.t < S.durationS) {
    engStep(w, 30);
    for (const c of w.pictures.blue.contacts) {
      if (c.state !== 'held' || (c.cls !== 'probable' && c.cls !== 'certain')) continue;
      const I = info.get(c.truthId); if (!I || I.detT !== null || I.left) continue;
      const sub = w.byId[c.truthId], q = parUV(G, sub.x, sub.y); I.detT = w.t; I.cell = parCellOf(G, Math.max(0, Math.min(1, q.u)), Math.max(0, Math.min(1, q.v))); I.band = pscDepthBand(sub.z, layer);
    }
    const sample = w.t >= nextS;
    if (sample) nextS = w.t + PAR_SAMPLE_S;
    let done = true;
    for (const sub of reds) {
      const I = info.get(sub.id); if (I.detT !== null || I.left || !sub.alive) continue;
      const q = parUV(G, sub.x, sub.y), k = parCellOf(G, q.u, q.v), mu = ENG_NM / G.W, mv = ENG_NM / G.H;
      if (k >= 0) I.inside = true;
      /* a transiting boat that has been inside and is now clear of the box by 1 nm has gone: undetected for the rest of the trial */
      if (I.beh === 'transit' && I.inside && (q.u < -mu || q.u > 1 + mu || q.v < -mv || q.v > 1 + mv)) { I.left = true; continue; }
      if (sample && k >= 0) { const key = `${k}|${pscDepthBand(sub.z, layer)}`; I.exp.set(key, (I.exp.get(key) || 0) + PAR_SAMPLE_S); }
      done = false;
    }
    if (done) break;
  }
  const esc = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface');
  const subs = reds.map(sub => { const I = info.get(sub.id); return { det: I.detT !== null ? 1 : 0, detT: I.detT, cell: I.cell, band: I.band, exp: [...I.exp.entries()], behaviour: I.beh }; });
  const det = subs.every(s => s.det) ? 1 : 0;
  return { det, ttdS: det ? Math.max(...subs.map(s => s.detT)) : TOT, escLost: esc.filter(p => !p.alive).length, subs, endS: Math.round(w.t) };
}

// ---------------- statistics ----------------
// Lexicographic key of a trial set: P(detected within the time on task), -mean time to detection (fraction of the time on task), -E[escort losses].
const parKey = (rs, TOT) => [parSum(rs, r => r.det) / rs.length, -parSum(rs, r => r.ttdS) / rs.length / Math.max(1, TOT), -parSum(rs, r => r.escLost) / rs.length];
const parBetter = (a, b, eps = 1e-9) => { for (let i = 0; i < a.length; i++) { if (a[i] > b[i] + eps) return true; if (a[i] < b[i] - eps) return false; } return false; };
// Hidden time (s) per cell|band key over a trial set, and detections per cell|band. missedOnly: only submarines never detected within the time on
// task (the blind spots: where a boat that is never found spends its time).
function parExposure(rs, missedOnly = false) {
  const hid = new Map(), dets = new Map();
  for (const r of rs) for (const s of r.subs) { if (missedOnly && s.det) continue; for (const [k, v] of s.exp) hid.set(k, (hid.get(k) || 0) + v); if (s.det && s.cell >= 0) { const k = `${s.cell}|${s.band}`; dets.set(k, (dets.get(k) || 0) + 1); } }
  return { hid, dets };
}
// Low-data cells (pStay null, common at Quick): a display estimate pooled with the neighbouring cells, the 3 x 3 block first and then the 5 x 5
// block, the same constant-rate formula on the pooled hidden time and detections. pPool stays null when even the 5 x 5 block has too little data;
// poolN = number of cells pooled (1 = the cell's own figure). Only for the map and tables: blind spots and scores never use it.
function parPoolCell(G, k, own, cellStat, bands) {
  if (own !== null) return { pPool: own, poolN: 1 };
  const ci = k % G.nx, cj = Math.floor(k / G.nx);
  for (const r of [1, 2]) {
    const keys = []; let m = 0;
    for (let j = Math.max(0, cj - r); j <= Math.min(G.ny - 1, cj + r); j++) for (let i = Math.max(0, ci - r); i <= Math.min(G.nx - 1, ci + r); i++) { m++; for (const x of bands) keys.push(`${j * G.nx + i}|${x}`); }
    const s = cellStat(keys);
    if (s.pStay !== null) return { pPool: s.pStay, poolN: m };
  }
  return { pPool: null, poolN: 0 };
}
/**
 * Assessment of a set of trial results (area shape). Per cell: the hidden time per trial (hours), the detections there, and pStay = the chance a
 * submarine that stays in that cell for the whole time on task is detected, 1 - exp(-rate * TOT) with rate = detections / hidden hours there
 * (a constant-hazard estimate; null when the cell saw under 0.2 h of hidden time).
 */
export function parAssessmentOf(rs, G, TOT) {
  const n = rs.length, kD = parSum(rs, r => r.det), wd = plnWilson(kD, n), all0 = parSum(rs, r => (r.escLost ? 0 : 1)), we = plnWilson(all0, n), pD = n ? kD / n : 0;
  const { hid, dets } = parExposure(rs), totH = [...hid.values()].reduce((a, v) => a + v, 0) / 3600 || 1, Th = TOT / 3600;
  const tt = rs.map(r => r.ttdS / 3600), mean = n ? tt.reduce((a, v) => a + v, 0) / n : Th, sd = n > 1 ? Math.sqrt(tt.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1)) : 0, half = n > 1 ? 1.96 * sd / Math.sqrt(n) : 0;
  const det = rs.flatMap(r => r.subs.filter(s => s.det).map(s => s.detT / 3600)), meanDet = det.length ? det.reduce((a, v) => a + v, 0) / det.length : null;
  const cellStat = (keys) => { let h = 0, d = 0; for (const k of keys) { h += (hid.get(k) || 0) / 3600; d += dets.get(k) || 0; } return { h, d, pStay: h + d > 0 && h >= 0.2 ? 1 - Math.exp(-(d / Math.max(h, 1e-6)) * Th) : null }; };
  const bands = ['above layer', 'below layer', 'deep'];
  const cells = Array.from({ length: G.nx * G.ny }, (_, k) => { const b = parCellBox(G, k), s = cellStat(bands.map(x => `${k}|${x}`)); return { index: k, ...b, hours: n ? s.h / n : 0, dets: s.d, pStay: s.pStay, missShare: s.h / totH, ...parPoolCell(G, k, s.pStay, cellStat, bands) }; });
  const depthBands = bands.map(x => { const keys = Array.from({ length: G.nx * G.ny }, (_, k) => `${k}|${x}`), s = cellStat(keys); return { band: x, hours: n ? s.h / n : 0, dets: s.d, pStay: s.pStay, missShare: s.h / totH }; });
  const sample = []; for (const r of rs.slice(0, 60)) for (const s of r.subs) if (s.det && s.cell >= 0) sample.push({ cell: s.cell, band: s.band, detT: s.detT });
  return {
    mission: 'area',
    measure: { key: 'detect', label: 'Detected in the area', p: pD, lo: wd.lo, hi: wd.hi, n },
    second: { key: 'ttd', label: 'Mean time to first detection', hours: parR2(mean), lo: parR2(Math.max(0, mean - half)), hi: parR2(Math.min(Th, mean + half)), totH: Th, meanDetectedH: meanDet === null ? null : parR2(meanDet), text: `${parHoursText(mean)} (an undetected submarine counts as the full ${parHoursText(Th)})` },
    escorts: { pAllSurvive: n ? all0 / n : 0, expectedLost: n ? parSum(rs, r => r.escLost) / n : 0, lo: we.lo, hi: we.hi },
    light: pD >= PSC_LIGHT.green ? 'green' : pD < PSC_LIGHT.red ? 'red' : 'amber',
    nx: G.nx, ny: G.ny, cells, depthBands, hiddenHours: parR2(n ? totH / n : 0),
    blindspots: parClusters(rs, G).map(c => ({ ...parSpot(c, G), kind: 'closable', provisional: true, text: `${parClusterWords(c, G)}: ${pscPct(c.missShare)} of the time a never-found submarine spends in the area.`, fix: 'Run the planner to test whether a different search plan closes it.' })),
    detections: sample,
  };
}
// Cells x depth band where a submarine that is never found spends its time: greedy, a seed cell plus its 4-neighbours of the same band holding
// at least 40 % of the seed's time (at most one, so the cluster is a rectangle of one or two cells); kept while >= 15 % of all the missed boats' time in the area. share = that fraction of the
// missed time x the miss rate, i.e. the fraction of all submarine-time on task spent hidden there and never found.
export function parClusters(rs, G) {
  const { hid } = parExposure(rs, true), tot = [...hid.values()].reduce((a, v) => a + v, 0), out = [], subs = rs.reduce((a, r) => a + r.subs.length, 0), miss = rs.reduce((a, r) => a + r.subs.filter(s => !s.det).length, 0), mf = subs ? miss / subs : 0;
  if (tot < 1800) return out;
  const used = new Set();
  for (let it = 0; it < 4; it++) {
    let best = null;
    for (const [k, c] of hid) if (!used.has(k) && (!best || c > best[1] || (c === best[1] && k < best[0]))) best = [k, c];
    if (!best) break;
    const [k0, band] = best[0].split('|'), c0 = +k0, ks = [best[0]], ix = c0 % G.nx, iy = Math.floor(c0 / G.nx);
    const nb = [[ix - 1, iy], [ix + 1, iy], [ix, iy - 1], [ix, iy + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < G.nx && b < G.ny).map(([a, b]) => `${b * G.nx + a}|${band}`).filter(k => !used.has(k) && (hid.get(k) || 0) >= 0.4 * best[1]).sort((a, b) => hid.get(b) - hid.get(a));
    ks.push(...nb.slice(0, 1));
    const cnt = ks.reduce((a, k) => a + (hid.get(k) || 0), 0);
    if (cnt / tot < 0.15) break;
    ks.forEach(k => used.add(k));
    const cells = ks.map(k => +k.split('|')[0]).sort((a, b) => a - b), bx = cells.map(k => parCellBox(G, k));
    out.push({ cells, depthBand: band, share: mf * cnt / tot, missShare: cnt / tot, hours: cnt / 3600 / Math.max(1, rs.length), box: { u0: Math.min(...bx.map(b => b.u0)), v0: Math.min(...bx.map(b => b.v0)), u1: Math.max(...bx.map(b => b.u1)), v1: Math.max(...bx.map(b => b.v1)) } });
  }
  return out;
}
const parSpot = (c, G) => ({ cells: c.cells, box: c.box, missShare: c.missShare ?? c.share, where: parPartWords((c.box.u0 + c.box.u1) / 2, (c.box.v0 + c.box.v1) / 2), boxText: parBoxWords(G, c.box), depthBand: c.depthBand, share: c.share });
const parClusterWords = (c, G) => `${parPartWords((c.box.u0 + c.box.u1) / 2, (c.box.v0 + c.box.v1) / 2)} (${parBoxWords(G, c.box)}), ${c.depthBand}`;
// Hidden hours per trial inside a cluster's cells and band.
export const parRateIn = (rs, c) => (rs.length ? rs.reduce((a, r) => a + r.subs.reduce((b, s) => b + (s.det ? 0 : 1) * s.exp.filter(([k]) => { const [ci, band] = k.split('|'); return band === c.depthBand && c.cells.includes(+ci); }).reduce((x, [, v]) => x + v, 0), 0), 0) / 3600 / rs.length : 0);
/**
 * Classify the blind spots that stay (pure; tested on crafted evidence), as for the screen and the barrier: closable when another tested search
 * plan of the present force at least halves the hidden time there and keeps the detection figure within 5 points; needs-assets when an extra
 * asset halves it; environment otherwise. ev: { G, recRate(c), recDet, alts: [{label, rate(c), det}], assets: [{label, rate(c), recRateExtra(c), det, detBase, n}] }.
 * fix is one commander line; evidence holds the numbers (Operator detail and the brief).
 */
export function parClassifyBlindspots(clusters, ev) {
  const G = ev.G;
  return clusters.map(c => {
    const words = parClusterWords(c, G), short = `${words}: ${pscPct(c.missShare ?? c.share)} of the time a never-found submarine spends in the area`, base = { ...parSpot(c, G) }, place = parPartWords((c.box.u0 + c.box.u1) / 2, (c.box.v0 + c.box.v1) / 2).replace(/ of the area$/, '');
    const r0 = ev.recRate(c), alt = (ev.alts || []).filter(a => r0 > 0 && a.rate(c) <= 0.5 * r0 && a.det >= ev.recDet - 0.05).sort((a, b) => a.rate(c) - b.rate(c))[0];
    if (alt) return { ...base, kind: 'closable', text: `${short}; closable by ${alt.label}.`, detail: `${short}. A different search plan of the present force (${alt.label}) closes most of it.`, fix: alt.label, evidence: `${alt.label}: hidden time there ${parR1(r0 * 60)} -> ${parR1(alt.rate(c) * 60)} min per trial, detection ${pscPct(alt.det)} (recommended ${pscPct(ev.recDet)}).` };
    const as = (ev.assets || []).map(a => ({ a, r: a.recRateExtra(c), q: a.rate(c) })).filter(o => o.r > 0 && o.q <= 0.5 * o.r).sort((x, y) => x.q / x.r - y.q / y.r)[0];
    if (as) return { ...base, kind: 'needs-assets', asset: as.a.label, text: `${short}; needs ${as.a.label}.`, detail: `${short}. The present force cannot close it; ${as.a.label} would close most of it.`, fix: String(as.a.label).replace(/in that part/, `in the ${place}`), evidence: `Add ${as.a.label}: re-running the ${as.a.n} trials in which the submarine hid there, hidden time ${parR1(as.r * 60)} -> ${parR1(as.q * 60)} min per trial, detection ${pscPct(as.a.detBase)} -> ${pscPct(as.a.det)}.` };
    return { ...base, kind: 'environment', text: `${short}; UNMITIGABLE with the tested options.`, detail: `${short}. UNMITIGABLE with the tested options: no search plan of the force and neither extra asset closed it (${/below|deep/.test(c.depthBand) ? 'the layer shields the submarine from the sensors that can reach it' : 'water and own-ship noise favour the submarine there'}). Command must accept this risk, add other assets (for example maritime patrol aircraft) or shrink the area.`, fix: null };
  });
}

// ---------------- candidate generation ----------------
// Strips of the box along its long side, one per ship: [u0, v0, u1, v1].
const parStrips = (G, n) => Array.from({ length: n }, (_, i) => (G.W >= G.H ? [i / n, 0, (i + 1) / n, 1] : [0, i / n, 1, (i + 1) / n]).map(parR2));
function parTemplates(ctx) {
  const P = ctx.problem, C = P.constraints, cur = ctx.current, esc = cur.units.filter(u => !u.helo), n = esc.length, out = [], act = C.emcon !== 'passive', G = ctx.G;
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa'), strips = parStrips(G, Math.max(1, n));
  const mk = (label, pat, opts = {}) => {
    const plan = parClone(cur);
    plan.units.filter(u => !u.helo).forEach((u, i) => {
      const [u0, v0, u1, v1] = strips[i], pt = P.patterns[u.id] || pat;
      u.patrol = { pattern: pt, u0, v0, u1, v1, ...(pt === 'random' ? { seed: hashSeed(`${P.seed}|par|rw|${u.id}`) % 100000 } : {}) };
      for (const s of u.sensors) { if (s.kind === 'vds' || s.kind === 'towed') s.depthM = pscBandDepth(opts.band || 'below', s.kind, ctx.layer0); if (pscCanActive(s.kind)) s.mode = opts.mode || 'passive'; }
    });
    for (const u of plan.units) if (u.helo) u.helo = { pattern: opts.helo || 'dip-area', u0: 0, v0: 0, u1: 1, v1: 1, intervalMin: 20 };
    plan.buoys = opts.buoys && air && C.buoys.available ? { n: Math.min(C.buoys.max, 12), u0: 0, v0: 0, u1: 1, v1: 1, type: 'buoyP' } : null;
    out.push({ label, plan: parRepairPlan(plan, P) });
  };
  out.push({ label: 'current', plan: parRepairPlan(cur, P) });
  mk('creeping lines, area split between the ships', 'creeping');
  mk('sector patrols, area split', 'sector');
  mk('random-walk stations (quiet)', 'random');
  mk('creeping lines and a sonobuoy field', 'creeping', { buoys: true });
  if (act) mk('active sector patrols', 'sector', { mode: 'active', band: 'in' });
  mk('creeping lines, sonar above the layer', 'creeping', { band: 'above', helo: 'reserve' });
  const seen = new Set(); return out.filter(c => { const k = parPlanKey(c.plan); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One-element moves of an incumbent plan, round-robin over units (plus the buoy field); hot = the cell with most hidden time.
function parMoves(ctx, inc, hot) {
  const P = ctx.problem, C = P.constraints, G = ctx.G, per = [], hb = hot === null ? null : parCellBox(G, hot);
  const toHot = q => { const w = q.u1 - q.u0, h = q.v1 - q.v0, cu = (hb.u0 + hb.u1) / 2, cv = (hb.v0 + hb.v1) / 2; q.u0 = parR2(cu - w / 2); q.u1 = parR2(cu + w / 2); q.v0 = parR2(cv - h / 2); q.v1 = parR2(cv + h / 2); const du = q.u0 < 0 ? -q.u0 : q.u1 > 1 ? 1 - q.u1 : 0, dv = q.v0 < 0 ? -q.v0 : q.v1 > 1 ? 1 - q.v1 : 0; q.u0 = parR2(q.u0 + du); q.u1 = parR2(q.u1 + du); q.v0 = parR2(q.v0 + dv); q.v1 = parR2(q.v1 + dv); };
  const scale = (q, f) => { const cu = (q.u0 + q.u1) / 2, cv = (q.v0 + q.v1) / 2, w = (q.u1 - q.u0) * f / 2, h = (q.v1 - q.v0) * f / 2; q.u0 = parR2(cu - w); q.u1 = parR2(cu + w); q.v0 = parR2(cv - h); q.v1 = parR2(cv + h); };
  for (const u of inc.units) {
    const list = [];
    if (u.helo) {
      if (!C.helo.available) { per.push([]); continue; }
      list.push({ label: `${u.name}: ${u.helo.pattern === 'reserve' ? 'dips over the area' : 'reserve'}`, f: v => { v.helo.pattern = v.helo.pattern === 'reserve' ? 'dip-area' : 'reserve'; } });
      if (u.helo.pattern === 'dip-area') {
        if (hb) list.push({ label: `${u.name}: dips where the submarine hides`, f: v => { const m = 0.5 / Math.max(G.nx, G.ny); v.helo.u0 = parR2(Math.max(0, hb.u0 - m)); v.helo.v0 = parR2(Math.max(0, hb.v0 - m)); v.helo.u1 = parR2(Math.min(1, hb.u1 + m)); v.helo.v1 = parR2(Math.min(1, hb.v1 + m)); } });
        for (const iv of [10, 30]) if (iv !== u.helo.intervalMin) list.push({ label: `${u.name}: dip every ${iv} min`, f: v => { v.helo.intervalMin = iv; } });
        if (u.helo.u0 > 0 || u.helo.v0 > 0 || u.helo.u1 < 1 || u.helo.v1 < 1) list.push({ label: `${u.name}: dips over the whole area`, f: v => { Object.assign(v.helo, { u0: 0, v0: 0, u1: 1, v1: 1 }); } });
      }
    } else {
      const q = u.patrol, fixed = P.patterns[u.id];
      if (!q) list.push({ label: `${u.name}: searches the whole area`, f: v => { v.patrol = { pattern: fixed || 'creeping', u0: 0, v0: 0, u1: 1, v1: 1 }; } });
      else {
        if (hb) list.push({ label: `${u.name}: to where the submarine hides`, f: v => toHot(v.patrol) });
        list.push({ label: `${u.name}: smaller sub-area`, f: v => scale(v.patrol, 0.7) }, { label: `${u.name}: larger sub-area`, f: v => scale(v.patrol, 1.4) });
        if (!fixed) for (const pt of PAR_PATTERNS) if (pt !== q.pattern) list.push({ label: `${u.name}: ${pt === 'random' ? 'random-walk station' : pt === 'creeping' ? 'creeping line' : 'sector patrol'}`, f: v => { v.patrol.pattern = pt; if (pt === 'random' && !Number.isFinite(v.patrol.seed)) v.patrol.seed = hashSeed(`${P.seed}|par|rw|${v.id}`) % 100000; } });
        list.push({ label: `${u.name}: ${(q.speedKn || PAR_SPEED[q.pattern]) > 8 ? 'slow, quiet search (6 kn)' : 'faster search (12 kn)'}`, f: v => { v.patrol.speedKn = (q.speedKn || PAR_SPEED[q.pattern]) > 8 ? 6 : 12; } });
      }
      for (const s of u.sensors) if (s.kind === 'vds' || s.kind === 'towed') { const b = pscBandOf(s.depthM, ctx.layer0); for (const nb of PSC_BANDS) if (nb !== b) list.push({ label: `${u.name}: ${s.kind} ${nb} the layer`, f: v => { v.sensors.find(z => z.kind === s.kind).depthM = pscBandDepth(nb, s.kind, ctx.layer0); } }); }
      if (C.emcon !== 'passive' && u.sensors.some(s => pscCanActive(s.kind))) { const a = u.sensors.some(s => s.mode === 'active'); list.push({ label: `${u.name}: ${a ? 'passive' : 'active'}`, f: v => { for (const s of v.sensors) if (pscCanActive(s.kind)) s.mode = a ? 'passive' : 'active'; } }); }
    }
    per.push(list.map(m => ({ ...m, id: u.id })));
  }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (air && C.buoys.available) {
    const B = inc.buoys, list = [];
    if (!B) list.push({ label: 'sonobuoy field over the area', f: v => { v.buoys = { n: Math.min(C.buoys.max, 12), u0: 0, v0: 0, u1: 1, v1: 1, type: 'buoyP' }; } });
    else {
      list.push({ label: 'no buoys', f: v => { v.buoys = null; } });
      if (hb) list.push({ label: 'buoys where the submarine hides', f: v => { Object.assign(v.buoys, { u0: hb.u0, v0: hb.v0, u1: hb.u1, v1: hb.v1 }); } });
      if (C.emcon !== 'passive') list.push({ label: `${B.type === 'buoyA' ? 'passive' : 'active'} buoys`, f: v => { v.buoys.type = v.buoys.type === 'buoyA' ? 'buoyP' : 'buoyA'; } });
      if (B.n + 4 <= C.buoys.max) list.push({ label: `${B.n + 4} buoys`, f: v => { v.buoys.n += 4; } });
    }
    per.push(list.map(m => ({ ...m, id: null })));
  }
  const out = [], L = Math.max(0, ...per.map(l => l.length));
  for (let k = 0; k < L; k++) for (const l of per) if (l[k]) out.push(l[k]);
  return out.map(m => { const plan = parClone(inc); m.f(m.id === null ? plan : plan.units.find(z => z.id === m.id)); return { label: m.label, plan: parRepairPlan(plan, P) }; });
}

// ---------------- the run ----------------
function* parEvalGen(ctx, plan, set, n, cache, mods, physics = 'fast', idxs = null) {
  const key = parPlanKey(plan) + '|' + set + '|' + JSON.stringify(mods || {}) + '|' + physics, have = cache.get(key) || [], list = idxs || Array.from({ length: n }, (_, i) => i);
  cache.set(key, have);
  for (const i of list) if (!have[i]) { have[i] = parRunTrial(ctx, plan, parTrialSpec(ctx.problem, set, i, ctx.layer0, ctx.ss0), mods || {}, physics); yield 1; }
  return list.map(i => have[i]);
}
/** Area-search assessment (opts.assessOnly) or optimisation as a step generator; returns the Assessment or the Result. */
export function* parRunGen(state, problem0, opts = {}) {
  const t0 = parNow(), vp = parValidateProblem(problem0, state), problem = vp.problem, E = { ...PAR_EFFORT[problem.effort], ...(opts.trials || {}) }, TOT = problem.durationH * 3600;
  const ctx = parContext(state, problem), G = ctx.G, cache = new Map(), prog = opts.onProgress || (() => {}), stop = opts.shouldStop || (() => false);
  let done = 0, total = E.confirm, phase = 'current', best = null;
  const tick = () => { done++; if (done % 2 === 0 || done === total) prog({ phase, done, total, best }); };
  function* ev(plan, set, n, mods, physics, idxs) { const g = parEvalGen(ctx, plan, set, n, cache, mods, physics, idxs); let r = g.next(); while (!r.done) { tick(); yield 1; r = g.next(); } return r.value; }
  const A = rs => parAssessmentOf(rs, G, TOT), D = rs => parSum(rs, r => r.det) / Math.max(1, rs.length), K = rs => parKey(rs, TOT);
  const curRs = yield* ev(ctx.current, 'confirm', E.confirm), current = A(curRs);
  if (opts.assessOnly) return { ...current, warnings: vp.warnings.concat(ctx.warnings), violations: parCheckPlan(ctx.current, problem), trials: E.confirm, runtimeMs: Math.round(parNow() - t0) };
  total = E.confirm + E.searchBudget + E.finalists * E.confirm + E.reasons * E.ablate + (5 + E.sens) * E.extra;
  phase = 'search';
  const tested = [], used0 = done;
  const tryPlan = function* (label, plan) { const rs = yield* ev(plan, 'search', E.search); const c = { label, plan, rs, key: K(rs) }; tested.push(c); return c; };
  let inc = null;
  for (const t of parTemplates(ctx)) { const c = yield* tryPlan(t.label, t.plan); if (!inc || parBetter(c.key, inc.key)) inc = c; best = inc.key[0]; if (stop() || done - used0 >= E.searchBudget) break; }
  let improved = true;
  while (improved && !stop() && done - used0 < E.searchBudget) {
    improved = false;
    const { hid } = parExposure(inc.rs), cnt = new Array(ctx.K).fill(0); for (const [k, v] of hid) cnt[+k.split('|')[0]] += v;
    const hot = cnt.some(v => v > 0) ? cnt.indexOf(Math.max(...cnt)) : null;
    for (const m of parMoves(ctx, inc.plan, hot)) {
      if (stop() || done - used0 >= E.searchBudget) break;
      if (tested.some(c => parPlanKey(c.plan) === parPlanKey(m.plan))) continue;
      const c = yield* tryPlan(`${inc.label}; ${m.label}`, m.plan);
      if (parBetter(c.key, inc.key)) { inc = c; best = inc.key[0]; improved = true; break; }
    }
  }
  const order = (a, b) => (parBetter(a.key, b.key) ? -1 : parBetter(b.key, a.key) ? 1 : 0);
  if (stop()) {
    const pick = tested.filter(c => !parCheckPlan(c.plan, problem).length).sort(order)[0] || { plan: parRepairPlan(ctx.current, problem), rs: curRs }, ra = A(pick.rs);
    return { mission: 'area', current, recommended: { plan: pick.plan, assessment: ra }, alternatives: [], headline: `Stopped early: best search plan so far (search trials only, not confirmed): detection in the area ${pscPct(ra.measure.p)} vs current ${pscPct(current.measure.p)}.`, reasons: [], residual: [], constraintCosts: [], sensitivity: [],
      confidence: `Stopped after ${tested.length} candidates: the figures come from ${pick.rs.length} search trials (biased upward); run again to confirm.`, trials: { search: E.search, confirm: E.confirm, ablate: 0, extra: 0, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(parNow() - t0), disclaimer: PSC_DISCLAIMER,
      problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: false, stopped: true };
  }
  phase = 'confirm';
  const feas = tested.filter(c => !parCheckPlan(c.plan, problem).length).sort(order), finals = [];
  for (const c of feas) { if (finals.length >= E.finalists) break; if (!finals.some(f => parPlanKey(f.plan) === parPlanKey(c.plan))) finals.push(c); }
  for (const f of finals) { f.crs = yield* ev(f.plan, 'confirm', E.confirm); f.ckey = K(f.crs); }
  let rec = finals[0], kept = false;
  const curFeasible = !parCheckPlan(ctx.current, problem).length;
  // status-quo guard: a choice that does no better than the current search on the confirmation seeds is not recommended
  if (rec && curFeasible && !parBetter(rec.ckey, K(curRs))) { rec = { label: 'current', plan: ctx.current, crs: curRs, ckey: K(curRs), rs: yield* ev(ctx.current, 'search', E.search) }; kept = true; }
  if (!rec) rec = { label: 'current', plan: parRepairPlan(ctx.current, problem), rs: [] };
  if (!rec.crs) { rec.crs = yield* ev(rec.plan, 'confirm', E.confirm); rec.ckey = K(rec.crs); }
  const recA = A(rec.crs), TTD = rs => parSum(rs, r => r.ttdS) / Math.max(1, rs.length) / 3600;
  // ablation reasons: revert one element at a time (first E.ablate confirmation seeds)
  phase = 'reasons';
  const elems = parDiffs(ctx, ctx.current, rec.plan), recAb = rec.crs.slice(0, E.ablate), reasons = [];
  for (const el of elems.slice(0, E.reasons)) {
    const rs = yield* ev(el.revert, 'confirm', E.ablate), dD = D(recAb) - D(rs), dT = TTD(rs) - TTD(recAb);
    reasons.push({ text: parReasonText(ctx, el, dD, dT), delta: dD, deltaTtdH: dT, unitIds: el.id ? [el.id] : [], kind: el.kind, element: el.label });
  }
  reasons.sort((a, b) => b.delta - a.delta || b.deltaTtdH - a.deltaTtdH);
  const shown = reasons.filter((r, i) => i < 3 || (i < 6 && (r.delta > 0 || r.deltaTtdH > 0)));
  // blind spots that stay
  phase = 'blind spots';
  const clusters = parClusters(rec.crs, G), recX = yield* ev(rec.plan, 'extra', E.extra), assets = [];
  const inSpot = r => clusters.some(c => parRateIn([r], c) > 0);
  const hitIdx = rec.crs.map((r, i) => (inSpot(r) ? i : -1)).filter(i => i >= 0).slice(0, Math.max(2, E.extra)), recHit = hitIdx.map(i => rec.crs[i]);
  if (clusters.length && hitIdx.length) {
    const c0 = clusters[0], deep = c0.depthBand !== 'above layer', home = ctx.escorts[0].id, passive = problem.constraints.emcon === 'passive', bx = c0.box;
    const heloX = { id: 'par_xhelo', name: 'Extra helicopter', side: 'blue', role: 'helo', cls: 'helicopter', home, sensors: ['dip'], weapons: { lwt: 2 }, buoys: passive ? { buoyP: 8 } : { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS: 600, plan: { sensors: {}, noActive: passive, helo: { pattern: 'dip-line', intervalMin: 20, points: parDipPoints(G, bx) } } };
    const pts = parPatrolPoints(G, { pattern: 'sector', ...bx }), escX = { id: 'par_xesc', name: 'Extra escort', side: 'blue', role: 'escort', cls: 'frigate', x: pts[0].x, y: pts[0].y, course: 90, speedKn: PAR_SPEED.sector, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12,
      plan: { sensors: { vds: { depthM: pscBandDepth(deep ? 'below' : 'above', 'vds', ctx.layer0), mode: 'passive' } }, active: false, noActive: passive, patrol: pts } };
    for (const [label, x] of [['one more helicopter dipping in that part', heloX], ['one more escort with a variable depth sonar searching that part', escX]]) {
      const rs = yield* ev(rec.plan, 'confirm', 0, { extra: [x] }, 'fast', hitIdx);
      assets.push({ label, rs, det: D(rs), detBase: D(recHit), rate: c => parRateIn(rs, c), recRateExtra: c => parRateIn(recHit, c), n: rs.length });
    }
  }
  const recSearch = rec.rs && rec.rs.length ? rec.rs : yield* ev(rec.plan, 'search', E.search);
  const residual = parClassifyBlindspots(clusters, { G, recRate: c => parRateIn(recSearch, c), recDet: D(recSearch), alts: tested.filter(c => c.plan !== rec.plan && !parCheckPlan(c.plan, problem).length).map(c => ({ label: parDiffs(ctx, rec.plan, c.plan).slice(0, 2).map(el => parChangeWords(ctx, el)).join(', ') || c.label, rate: q => parRateIn(c.rs, q), det: c.key[0] })), assets });
  residual.sort((a, b) => (a.kind === 'environment' ? 0 : 1) - (b.kind === 'environment' ? 0 : 1) || b.share - a.share);
  // constraint costs and sensitivity: paired changes on the extra trials, applied to the recommended confirmation figure
  phase = 'constraints';
  const hX = D(recX), recD = recA.measure.p, onRec = h => Math.max(0, Math.min(1, recD + (h - hX))), constraintCosts = [];
  for (const v of parRelaxations(ctx, rec.plan).slice(0, 3)) {
    let bestH = -1;
    for (const pl of v.plans.slice(0, 2)) { const rs = yield* ev(pl, 'extra', E.extra, { relax: v.constraint }); bestH = Math.max(bestH, D(rs)); }
    constraintCosts.push({ constraint: v.constraint, text: bestH > hX ? `${v.words}: detection ${pscPct(recD)} -> ${pscPct(onRec(bestH))} (change measured on ${E.extra} paired trials)` : `${v.words}: no gain found in ${E.extra} paired trials (detection stays ${pscPct(recD)})`, delta: Math.max(0, bestH - hX), base: recD, n: E.extra });
  }
  phase = 'sensitivity';
  const sensitivity = [], hasFront = (ctx.base.area.features || []).some(f => f.type === 'front');
  for (const [assumption, mods, words] of [['layer +20 m', { layerDM: 20 }, 'Layer 20 m deeper'], ['submarine +60 m', { subDepthD: 60 }, 'Submarine 60 m deeper'], ['submarine +2 kn', { subKnD: 2 }, 'Submarine 2 kn faster'], ['front +3 nm', { frontDNm: 3 }, 'Front 3 nm further along its normal'], ['sea state +1', { seaStateD: 1 }, 'Sea state one higher'], ['layer -20 m', { layerDM: -20 }, 'Layer 20 m shallower']]) {
    if (sensitivity.length >= E.sens || (/front/.test(assumption) && !hasFront)) continue;
    const rs = yield* ev(rec.plan, 'extra', E.extra, mods), h = D(rs);
    sensitivity.push({ assumption, text: `${words}: detection ${pscPct(recD)} -> ${pscPct(onRec(h))} (change measured on ${E.extra} paired trials)`, value: onRec(h), base: recD, delta: h - hX, n: E.extra });
  }
  const alternatives = finals.filter(f => f !== rec && f.crs && parPlanKey(f.plan) !== parPlanKey(rec.plan)).slice(0, 2).map(f => ({ label: parCharacter(f.plan, rec.plan) || f.label, plan: f.plan, assessment: A(f.crs) }));
  if (!alternatives.length) {
    const kR = parPlanKey(rec.plan), kC = parPlanKey(ctx.current), dist = feas.filter(f => parPlanKey(f.plan) !== kR && parPlanKey(f.plan) !== kC && f.rs && f.rs.length);
    const pick = dist.find(f => parCharacter(f.plan, rec.plan)) || dist[0];
    if (pick) { const ch = parCharacter(pick.plan, rec.plan); alternatives.push({ label: `Runner-up${ch ? ': ' + ch : ''} (search trials only)`, plan: pick.plan, assessment: A(pick.rs), searchOnly: true }); }
  }
  const headline = parHeadline(ctx, elems, reasons, current, recA, kept);
  const n = E.confirm, dd = recD - current.measure.p, noise = 1.96 * Math.sqrt(Math.max(1e-6, (recD * (1 - recD) + current.measure.p * (1 - current.measure.p)) / n));
  const confidence = `${n} confirmation trials per plan (fresh seeds, not those the choice was made on); detection in the area within ${parHoursText(problem.durationH)} ${pscPct(recD)} (95 % ${pscPct(recA.measure.lo)}-${pscPct(recA.measure.hi)}) vs current ${pscPct(current.measure.p)} (${pscPct(current.measure.lo)}-${pscPct(current.measure.hi)}). ${Math.abs(dd) < noise ? 'The difference is within sampling noise at this effort: run Thorough for a firmer answer.' : 'The difference is beyond sampling noise.'} Fast analytic acoustics.`;
  return {
    mission: 'area', current, recommended: { plan: rec.plan, assessment: { ...recA, blindspots: residual } }, alternatives, headline, reasons: shown, residual, constraintCosts, sensitivity, confidence,
    trials: { search: E.search, confirm: E.confirm, ablate: E.ablate, extra: E.extra, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(parNow() - t0), disclaimer: PSC_DISCLAIMER,
    problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: kept, reasonsCheck: { totalDelta: D(recAb) - D(curRs.slice(0, E.ablate)), sumDelta: reasons.reduce((a, r) => a + r.delta, 0), n: E.ablate }, stopped: !!stop(),
  };
}
const parSameQ = (a, b) => (!a && !b) || (a && b && a.pattern === b.pattern && ['u0', 'v0', 'u1', 'v1'].every(k => Math.abs(a[k] - b[k]) < 0.04) && (a.speedKn ?? null) === (b.speedKn ?? null));
// Elements where the recommended plan differs from the current one, each with the recommended plan reverted in just that element.
function parDiffs(ctx, cur, rec) {
  const out = [], rev = (f) => { const p = parClone(rec); f(p); return p; };
  for (const u of rec.units) {
    const c = cur.units.find(q => q.id === u.id); if (!c) continue;
    const at = (p, f) => f(p.units.find(q => q.id === u.id));
    if (!u.helo && !parSameQ(u.patrol, c.patrol)) out.push({ id: u.id, kind: 'station', label: 'search pattern', from: c.patrol, to: u.patrol, name: u.name, revert: rev(p => at(p, v => { v.patrol = c.patrol ? parClone(c.patrol) : null; })) });
    for (const s of u.sensors) {
      const cs = c.sensors.find(q => q.kind === s.kind); if (!cs) continue;
      if ((s.kind === 'vds' || s.kind === 'towed') && pscBandOf(s.depthM, ctx.layer0) !== pscBandOf(cs.depthM, ctx.layer0)) out.push({ id: u.id, kind: 'sensor', label: `${s.kind} depth`, sensor: s.kind, from: cs.depthM, to: s.depthM, name: u.name, revert: rev(p => at(p, v => { v.sensors.find(q => q.kind === s.kind).depthM = cs.depthM; })) });
    }
    const am = x => x.sensors.some(s => s.mode === 'active');
    if (!u.helo && am(u) !== am(c)) out.push({ id: u.id, kind: 'emcon', label: 'sonar mode', from: am(c) ? 'active' : 'passive', to: am(u) ? 'active' : 'passive', name: u.name, revert: rev(p => at(p, v => { v.sensors.forEach(s => { const q = c.sensors.find(z => z.kind === s.kind); if (q) { s.mode = q.mode; s.freqHz = q.freqHz; } }); })) });
    if (u.helo && c.helo && (u.helo.pattern !== c.helo.pattern || (u.helo.pattern !== 'reserve' && (u.helo.intervalMin !== c.helo.intervalMin || parBK(u.helo).join() !== parBK(c.helo).join())))) out.push({ id: u.id, kind: 'helo', label: 'helicopter pattern', from: c.helo, to: u.helo, name: u.name, revert: rev(p => at(p, v => { v.helo = parClone(c.helo); })) });
  }
  const bk = b => (b ? JSON.stringify([b.n, ...parBK(b), b.type]) : '');
  if (bk(rec.buoys) !== bk(cur.buoys)) out.push({ id: null, kind: 'buoys', label: 'buoy field', from: cur.buoys, to: rec.buoys, name: 'Buoy field', revert: rev(p => { p.buoys = cur.buoys ? parClone(cur.buoys) : null; }) });
  return out;
}
const PAR_PAT_WORDS = { sector: 'sector patrol', creeping: 'creeping-line search', random: 'random-walk station' };
/** Words for a search pattern: 'creeping-line search over the west part of the area (x 0–15 nm, y 0–20 nm from the SW corner) at 12 kn'. */
export function parPatrolWords(G, q) {
  if (!q) return 'keeps its Scenario course and speed';
  const whole = q.u0 <= 0.01 && q.v0 <= 0.01 && q.u1 >= 0.99 && q.v1 >= 0.99;
  return `${PAR_PAT_WORDS[q.pattern] || q.pattern} ${whole ? 'over the whole area' : `in the ${parPartWords((q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2)} (${parBoxWords(G, q)})`} at ${q.speedKn || PAR_SPEED[q.pattern]} kn`;
}
const parHeloWords = (G, h) => (h.pattern === 'dip-area' ? `dips ${h.u0 <= 0.01 && h.v0 <= 0.01 && h.u1 >= 0.99 && h.v1 >= 0.99 ? 'over the whole area' : `in the ${parPartWords((h.u0 + h.u1) / 2, (h.v0 + h.v1) / 2)}`} (${parDipPoints(G, h).length} dip points, one dip every ${h.intervalMin} min)` : 'stays on deck in reserve');
const parBuoyWords = (G, b) => (b ? `${b.n} ${b.type === 'buoyA' ? 'active' : 'passive'} sonobuoys laid as a field ${b.u0 <= 0.01 && b.v0 <= 0.01 && b.u1 >= 0.99 && b.v1 >= 0.99 ? 'over the whole area' : `in the ${parPartWords((b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2)}`}` : 'no sonobuoy field');
function parReasonText(ctx, el, dD, dT) {
  const G = ctx.G, nums = `detection ${pscPts(dD)}${Math.abs(dT) >= 0.05 ? `, first detection ${parHoursText(Math.abs(dT))} ${dT >= 0 ? 'sooner' : 'later'}` : ''}`;
  if (el.kind === 'station') return `${el.name}: ${parPatrolWords(G, el.to)} (was: ${parPatrolWords(G, el.from)}); ${nums}.`;
  if (el.kind === 'sensor') return `${el.name} sets its ${el.sensor === 'vds' ? 'variable depth sonar' : 'towed array'} ${el.to > el.from ? 'deeper' : 'shallower'} (${el.from} -> ${el.to} m), ${pscBandOf(el.to, ctx.layer0)} the layer; ${nums}.`;
  if (el.kind === 'emcon') return `${el.name} goes ${el.to} (was ${el.from})${el.to === 'active' ? ': echoes find a quiet boat, at the price of counter-detection' : ': covert, the submarine cannot steer round its transmissions'}; ${nums}.`;
  if (el.kind === 'buoys') return `${parBuoyWords(G, el.to)} (was: ${parBuoyWords(G, el.from)}); ${nums}.`;
  return `${el.name} ${parHeloWords(G, el.to)} instead of ${el.from.pattern === 'reserve' ? 'waiting on deck for a contact' : parHeloWords(G, el.from)}; ${nums}.`;
}
function parChangeWords(ctx, el) {
  if (el.kind === 'station') return `${el.name} ${!el.to ? 'back to its Scenario course' : `${PAR_PAT_WORDS[el.to.pattern]} ${el.to.u0 <= 0.01 && el.to.v0 <= 0.01 && el.to.u1 >= 0.99 && el.to.v1 >= 0.99 ? 'over the whole area' : `in the ${parPartWords((el.to.u0 + el.to.u1) / 2, (el.to.v0 + el.to.v1) / 2).replace(/ of the area$/, '')}`}`}`;
  if (el.kind === 'sensor') return `${el.name} ${el.sensor === 'vds' ? 'VDS' : 'towed array'} ${el.to > el.from ? 'down' : 'up'} to ${el.to} m`;
  if (el.kind === 'emcon') return `${el.name} ${el.to}`;
  if (el.kind === 'buoys') return el.to ? `${el.to.n} buoys as a field` : 'no buoys';
  return `${el.name} ${el.to.pattern === 'reserve' ? 'to deck reserve' : 'dips over the area'}`;
}
function parHeadline(ctx, elems, reasons, cur, rec, kept) {
  const nums = `Detection in the area ${pscPct(cur.measure.p)} -> ${pscPct(rec.measure.p)}, mean time to first detection ${parHoursText(cur.second.hours)} -> ${parHoursText(rec.second.hours)}`;
  if (kept || !elems.length) return `Keep the current search: no tested change did better on fresh trials (detection in the area ${pscPct(rec.measure.p)}).`;
  const eff = el => { const r = reasons.find(q => q.element === el.label && (q.unitIds[0] || null) === el.id); return r ? r.delta + 0.01 * r.deltaTtdH : -1; };
  const order = elems.slice().sort((a, b) => eff(b) - eff(a)), words = order.slice(0, 3).map(el => parChangeWords(ctx, el));
  return `Recommended: ${words.join('; ')}${order.length > 3 ? ` (+${order.length - 3} more changes)` : ''}. ${nums}.`;
}
function parCharacter(plan, rec) {
  const act = p => p.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')), pats = p => p.units.filter(u => u.patrol).map(u => u.patrol.pattern).sort().join();
  if (act(plan) !== act(rec)) return act(plan) ? 'active search' : 'passive only';
  if (!!plan.buoys !== !!rec.buoys) return plan.buoys ? 'with a buoy field' : 'without buoys';
  if (pats(plan) !== pats(rec)) { const p = plan.units.filter(u => u.patrol).map(u => u.patrol.pattern); return p.every(x => x === 'creeping') ? 'creeping lines' : p.every(x => x === 'sector') ? 'sector patrols' : p.every(x => x === 'random') ? 'random-walk stations' : 'mixed patterns'; }
  return null;
}
function parRelaxations(ctx, plan) {
  const P = ctx.problem, C = P.constraints, G = ctx.G, out = [], st = plan.units.filter(u => u.patrol);
  if (C.emcon === 'passive' && plan.units.some(u => u.sensors.some(s => pscCanActive(s.kind)))) { const p = parClone(plan); for (const u of p.units) if (!u.helo) for (const s of u.sensors) if (pscCanActive(s.kind)) s.mode = 'active'; out.push({ constraint: 'emcon', words: 'Allowing active sonar', plans: [pscAssignFreqs(p)] }); }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (!C.buoys.available && air) { const p = parClone(plan); p.buoys = { n: 12, u0: 0, v0: 0, u1: 1, v1: 1, type: 'buoyP' }; out.push({ constraint: 'buoys', words: 'Allowing a sonobuoy field', plans: [p] }); }
  let pair = null; for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = parCentre(G, st[i].patrol), b = parCentre(G, st[j].patrol); if (Math.hypot(a.x - b.x, a.y - b.y) < (C.minSepNm + 1) * ENG_NM) pair = [st[i].id, st[j].id]; }
  if (pair) { const p = parClone(plan), u = p.units.find(q => q.id === pair[1]), v = p.units.find(q => q.id === pair[0]); Object.assign(u.patrol, { u0: v.patrol.u0, v0: v.patrol.v0, u1: v.patrol.u1, v1: v.patrol.v1 }); out.push({ constraint: 'minSepNm', words: `Allowing ships closer than ${C.minSepNm} nm`, plans: [p] }); }
  const helos = plan.units.filter(u => u.helo);
  if (C.helo.available && helos.length > C.helo.maxAirborne) { const p = parClone(plan); for (const u of p.units) if (u.helo && u.helo.pattern === 'reserve') u.helo.pattern = 'dip-area'; out.push({ constraint: 'helo.maxAirborne', words: `Allowing ${helos.length} helicopters airborne`, plans: [p] }); }
  if (C.buoys.available && plan.buoys && plan.buoys.n >= C.buoys.max && air) { const p = parClone(plan); p.buoys.n = Math.min(32, C.buoys.max + 8); out.push({ constraint: 'buoys.max', words: `Allowing ${C.buoys.max + 8} sonobuoys`, plans: [p] }); }
  return out;
}

// ---------------- apply and brief ----------------
/**
 * Apply an area plan to the Scenario units (pure: new objects; the UI does undo). Ships with a search pattern start at its first point, steer
 * along it and get it as waypoints (repeated, at most 32) with the pattern recorded (areaPlan: { spec, patrol, sensors, active }) so the Planner
 * and "Play it out" fly the same loop; sonar depth / frequency set on the unit's own sonar; helicopters record their dip pattern (heloPlan with
 * the dip points); a planned buoy field replaces earlier Planner area buoys as Scenario buoy units (areaBuoy: true). Returns { platforms, orders, notes, area }.
 */
export function parApplyPlan(state, plan) {
  const G = parGeom(plan.area), notes = [], orders = [];
  let P = (state.platforms || []).filter(p => !p.areaBuoy).map(p => parClone(p));
  const pm = { vds: 'vds', towed: 'towed', hull: 'hullLF', dip: 'dipping' };
  for (const u of plan.units) {
    const p = P.find(q => q.id === u.id); if (!p) { notes.push(`${u.name || u.id}: not in the scenario; skipped`); continue; }
    for (const s of u.sensors) if (p.sonar && p.sonar.preset === pm[s.kind]) { if (s.kind !== 'hull' && s.kind !== 'dip') p.sonar.depth = s.depthM; p.sonar.f = s.freqHz; }
    if (u.helo) {
      p.heloPlan = { pattern: u.helo.pattern, intervalMin: u.helo.intervalMin, u0: u.helo.u0, v0: u.helo.v0, u1: u.helo.u1, v1: u.helo.v1, ...(u.helo.pattern === 'dip-area' ? { points: parDipPoints(G, u.helo).map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) } : {}) };
      notes.push(`${p.name || p.id}: ${parHeloWords(G, u.helo)}`); continue;
    }
    const mode = u.sensors.some(s => s.mode === 'active') ? 'active' : 'passive'; p.screen = { mode };
    if (!u.patrol) continue;
    const pts = parPatrolPoints(G, u.patrol, u.id).map(q => ({ x: Math.round(q.x), y: Math.round(q.y), speedKn: q.speedKn })), kn = pts[pts.length - 1].speedKn * DYN_KN, course = Math.round(parBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y));
    p.x = pts[0].x; p.y = pts[0].y; p.course = course; p.speed = kn; if (p.order) p.order = { ...p.order, course, speed: kn };
    const wps = []; for (let k = 1; wps.length < 32; k++) { const q = pts[k % pts.length]; wps.push({ x: q.x, y: q.y, speed: q.speedKn * DYN_KN }); }
    p.waypoints = wps;
    const sensors = {}; for (const s of u.sensors) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
    p.areaPlan = { spec: parClone(u.patrol), patrol: pts, sensors, active: mode === 'active' };
    delete p.station; delete p.barrierPlan;
    orders.push({ id: p.id, course, speed: kn, pattern: u.patrol.pattern });
    notes.push(`${p.name || p.id}: ${parPatrolWords(G, u.patrol)}`);
  }
  if (plan.buoys) {
    const act = plan.buoys.type === 'buoyA', son = sonarFromPreset(act ? 'buoyActive' : 'buoy');
    parBuoyPoints(G, plan.buoys).forEach((q, i) => P.push({ id: `par_b${i + 1}`, name: `Area buoy ${i + 1}`, side: 'blue', kind: 'buoy', cls: 'sonobuoy', field: true, areaBuoy: true, x: Math.round(q.x), y: Math.round(q.y), z: 90, course: 0, speed: 0, sonar: son ? parClone(son) : undefined }));
    notes.push(parBuoyWords(G, plan.buoys));
  }
  const prob = state.planner2 && state.planner2.problem && state.planner2.problem.mission === 'area' ? state.planner2.problem : null, T = prob ? prob.threat : { behaviour: 'loiter', speedKn: [2, 6], depthM: [60, 250] };
  return { platforms: P, orders, notes, area: { x0: G.x0, y0: G.y0, x1: G.x1, y1: G.y1, behaviour: T.behaviour === 'transit' ? 'transit' : 'loiter', speedKn: (T.speedKn[0] + T.speedKn[1]) / 2, depthM: Math.round((T.depthM[0] + T.depthM[1]) / 2) } };
}
/** Concise Markdown brief of an area Result. */
export function parBriefText(res) {
  const c = res.current, r = res.recommended.assessment, L = [], P = res.problem || {}, G = parGeom(P.area || res.recommended.plan.area), ci = a => `${pscPct(a.measure.p)} (95 % ${pscPct(a.measure.lo)}-${pscPct(a.measure.hi)})`, Th = P.durationH || (r.second && r.second.totH) || 4;
  L.push('# Area search plan brief', '', '## BLUF', '', res.headline, '');
  L.push(`- Submarine in the area detected (POSSUB HIGH or better) within the ${parHoursText(Th)} on task: recommended ${ci(r)} vs current ${ci(c)}`);
  L.push(`- Mean time to first detection: ${parHoursText(r.second.hours)} vs ${parHoursText(c.second.hours)} (an undetected submarine counts as the full time on task)`);
  L.push(`- Risk: ${r.light.toUpperCase()} (current ${c.light.toUpperCase()}; green >= ${pscPct(PSC_LIGHT.green)}, red < ${pscPct(PSC_LIGHT.red)} detection in the area)`, '');
  L.push('## Area', '', `- Box ${parR1(G.W / ENG_NM)} x ${parR1(G.H / ENG_NM)} nm, south-west corner (${Math.round(G.x0)}, ${Math.round(G.y0)}) m, north-east corner (${Math.round(G.x1)}, ${Math.round(G.y1)}) m; ${G.nx} x ${G.ny} cells for the blind-spot map.`, '');
  L.push('## Recommended search plan', '', '| Unit | Pattern | Sensors | Why |', '|---|---|---|---|');
  for (const u of res.recommended.plan.units) {
    const why = (res.reasons || []).filter(q => (q.unitIds || []).includes(u.id)).map(q => `${q.kind} ${pscPts(q.delta)}`).join('; ') || 'unchanged or effect not separated at this effort';
    const sens = u.helo ? 'dipping sonar' : u.sensors.map(s => `${s.kind} ${s.mode}${s.kind === 'hull' ? '' : ` ${s.depthM} m`}${s.mode === 'active' ? ` ${(s.freqHz / 1000).toFixed(2)} kHz` : ''}`).join(', ');
    L.push(`| ${u.name || u.id} | ${u.helo ? parHeloWords(G, u.helo) : parPatrolWords(G, u.patrol)} | ${sens} | ${why} |`);
  }
  L.push('', `- Sonobuoys: ${parBuoyWords(G, res.recommended.plan.buoys)}`);
  L.push('', '## Why', ''); for (const q of res.reasons || []) L.push(`- ${q.text}`);
  L.push('', '## Where the submarine can stay hidden (blind spots)', '');
  if (!(res.residual || []).length) L.push('- No concentrated blind spot in the confirmation trials.');
  for (const b of res.residual || []) L.push(`- ${b.kind === 'environment' ? '**UNMITIGABLE** ' : b.kind === 'needs-assets' ? '**Needs assets** ' : '**Closable** '}${b.detail || b.text}${b.fix ? ` Fix: ${b.fix}.` : ''}${b.evidence ? ` Evidence: ${b.evidence}` : ''}`);
  L.push('', '## Detection by cell (recommended)', '', `Chance that a submarine staying in the cell for the whole ${parHoursText(Th)} is detected (constant-hazard estimate from the trials):`, '');
  for (const k of r.cells || []) L.push(`- ${parBoxWords(G, k)}: ${k.pStay !== null ? pscPct(k.pStay) : Number.isFinite(k.pPool) ? `about ${pscPct(k.pPool)} (low data: pooled with ${k.poolN - 1} neighbouring cells)` : 'too little data'}; ${parHoursText(k.hours)} hidden per trial`);
  L.push('', "## Constraints' cost", ''); if (!(res.constraintCosts || []).length) L.push('- No binding constraint tested.'); for (const q of res.constraintCosts || []) L.push(`- ${q.text}`);
  L.push('', '## Sensitivity', ''); for (const q of res.sensitivity || []) L.push(`- ${q.text}`);
  const T = P.threat || {}, U = P.uncertainty || {};
  L.push('', '## Assumptions', '', `- Threat ${(T.classes || []).join(', ')} x ${T.count}, ${T.behaviour === 'either' ? 'loitering or transiting (half each)' : T.behaviour === 'transit' ? 'transiting through the area' : 'loitering in the area'}, ${(T.speedKn || []).join('-')} kn, ${(T.depthM || []).join('-')} m; present from T+0; it evades torpedoes and active sonar close aboard and counter-fires at a prosecuting escort.`,
    `- Per trial: layer depth +-${U.layerDepthM} m, front +-${U.frontNm} nm, sea state +-${U.seaState}; search units on task from T+0 (sonobuoys in the water); a trial ends at the first POSSUB HIGH.`,
    '- Second measure: the mean time to first detection (an undetected submarine counts as the full time on task). To clear or hold an area the boat must be found early, and the time separates plans with the same detection figure; the kill depends mostly on the prosecution after detection (the Prosecution mission), so it is not scored here.',
    `- ${res.confidence}`, `- Trials: ${res.trials.search} per candidate in the search (${res.trials.candidates} candidates), ${res.trials.confirm} per plan in confirmation; ${Math.round(res.runtimeMs / 1000)} s.`);
  L.push('', '## Disclaimer', '', res.disclaimer || PSC_DISCLAIMER, '');
  return L.join('\n');
}

PSC_MISSIONS.area = { defaultProblem: parDefaultProblem, validateProblem: parValidateProblem, planFromState: parPlanFromState, runGen: parRunGen, applyPlan: parApplyPlan, briefText: parBriefText };
