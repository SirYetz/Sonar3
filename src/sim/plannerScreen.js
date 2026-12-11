// Planner v2: screen a high-value unit (HVU) in transit (pure, DOM-free; runs in Node, the planner worker and the page). Contract:
// docs/PLANNER_V2_CONTRACT.md. Every candidate disposition (a Plan) is judged by SEEDED ENGAGEMENT RUNS (sim/engage.js) of the user's own
// scenario (sim/engageFromScenario.js) with a planner overlay per unit (engageScenarios.js ecPlanOverlay: stations relative to the HVU, sensor
// depth / frequency / screen mode, emission control, helicopter screening pattern). Objective (lexicographic): P(HVU survives), then expected
// escort losses, then P(submarine killed) as a tie-break.
// TRIALS. Trial i of a seed set draws (common/rng.js, keyed by problem seed, set and i): the threat class, its start (a point near the HVU's
// track, so an encounter happens: see pscTrialSpec), its depth, the layer depth, the front offset and the sea state, within the Problem's
// uncertainty. Every candidate sees the SAME trials (common random numbers), so differences between candidates are not sampling luck of
// different threats. Three disjoint seed sets: search (choosing), confirm (reporting the current and recommended plans, ablation reasons) and
// extra (blind-spot asset tests, constraint costs, sensitivity), so the reported numbers are not the ones the choice was made on (winner's curse).
// MODEL LIMITS [placeholder assumptions, documented in the brief]: one encounter window per trial (the run ends 1.5 h after the HVU passes the
// threat's start point, or earlier once the submarine is astern, out of torpedo reach and cannot catch up); fast analytic acoustics for the
// search and confirmation (full physics only as a cross-check on 'thorough': it costs 8-20 s per run); active-sonar mutual interference is
// not simulated, it is kept out of the plan by the frequency rule (PSC_FREQ_STEP).
import { efsScenarioFromState } from './engageFromScenario.js';
import { engCreateWorld, engStep } from './engage.js';
import { ENG_NM, ENG_KYD, ENG_SENSORS, ENG_RED_DOCTRINE } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { plnWilson } from './plannerEval.js';

// Other missions (mission: 'barrier' -> sim/plannerBarrier.js) register their engine here; every psc* entry point below passes a problem, plan or
// result of that mission on to it, so the worker protocol and the UI stay the same for all missions.
export const PSC_MISSIONS = {};
const pscMis = o => (o && typeof o === 'object' && o.mission && o.mission !== 'screen' ? PSC_MISSIONS[o.mission] || null : null);
export const PSC_DISCLAIMER = 'All platform, sensor and weapon numbers are generic placeholders: the recommendation shows the method, not real-world tactical advice.';
// Traffic light policy [placeholder]: green when P(HVU survives) >= 0.9, red below 0.7, amber between.
export const PSC_LIGHT = { green: 0.9, red: 0.7 };
// Trial counts per effort (measured in Node on the convoy demo: about 0.33 s per fast trial, 10-25 s per full-physics trial): search trials per candidate, the
// search budget (trials), confirmation trials, ablation trials (first k confirmation seeds), extra-set trials, full-physics cross-check trials.
export const PSC_EFFORT = {
  quick: { search: 4, searchBudget: 24, confirm: 10, ablate: 6, extra: 3, full: 0, finalists: 1, reasons: 4, sens: 3 },
  balanced: { search: 8, searchBudget: 100, confirm: 30, ablate: 10, extra: 12, full: 0, finalists: 2, reasons: 6, sens: 5 },
  thorough: { search: 10, searchBudget: 200, confirm: 50, ablate: 16, extra: 16, full: 2, finalists: 3, reasons: 6, sens: 5 },
};
// Sea state -> wind speed (m/s) [placeholder table, SS0..SS6].
export const PSC_SEA_WIND = [1, 3, 5, 7, 10, 13, 16];
// Active centre-frequency rule [placeholder]: ships using the same kind of active sonar are spaced by 15 % of its nominal frequency
// (offsets 0, +1, -1, +2, -2 steps), enough to keep their pulses out of each other's receive band. Interference itself is not simulated.
export const PSC_FREQ_STEP = 0.15;
// Sensor depth relative to the layer (m) [placeholder]: above = half the layer depth (>= 10), in = at the layer, below = layer + 50.
export const PSC_BANDS = ['above', 'in', 'below'];
const PSC_MAX_DEPTH = { vds: 300, towed: 400 };
const PSC_DEEP_M = 120;
const PSC_HORIZON_S = 5400, PSC_EARLY_MARGIN_NM = 12;
const PSC_DEG = Math.PI / 180;
const pscNorm = b => ((b % 360) + 360) % 360;
const pscWrap = b => { const a = pscNorm(b); return a > 180 ? a - 360 : a; };
const pscClone = o => JSON.parse(JSON.stringify(o));
const pscR1 = v => Math.round(v * 10) / 10;
export const pscPct = p => `${Math.round(p * 100)} %`;
export const pscPts = d => `${d >= 0 ? '+' : ''}${Math.round(d * 100)} points`;
const pscBearing = (x0, y0, x1, y1) => pscNorm(Math.atan2(x1 - x0, y1 - y0) / PSC_DEG);
const pscNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pscFin = (v, d) => (Number.isFinite(+v) ? +v : d);
const pscClampN = (v, lo, hi, d) => Math.min(hi, Math.max(lo, pscFin(v, d)));
/** Relative bearing in words (0 = ahead, positive to starboard). */
export function pscRelWords(b) { const w = pscWrap(b), a = Math.abs(w), side = w >= 0 ? 'starboard' : 'port'; if (a < 15) return 'ahead'; if (a < 75) return `on the ${side} bow`; if (a < 105) return `on the ${side} beam`; if (a < 165) return `on the ${side} quarter`; return 'astern'; }

// ---------------- problem ----------------
function pscHvuOf(state, id) {
  const P = (state && state.platforms) || [], blue = P.filter(p => p.side === 'blue' && p.kind === 'surface');
  return blue.find(p => p.id === id) || blue.find(p => state.planner && p.id === state.planner.hvuId) || blue.find(p => p.cls === 'merchant') || blue[0] || null;
}
function pscRouteCourse(h) {
  const w = Array.isArray(h.waypoints) && h.waypoints.length ? h.waypoints[h.waypoints.length - 1] : null;
  if (w) return Math.round(pscBearing(h.x, h.y, w.x, w.y));
  return Math.round(pscNorm(Number.isFinite(h.order && h.order.course) ? h.order.course : h.course || 0));
}
/** Default Problem from the app state (Scenario units): HVU, force, transit, constraints, threat and uncertainty defaults. */
export function pscDefaultProblem(state, mission = 'screen') {
  if (mission !== 'screen' && PSC_MISSIONS[mission]) return PSC_MISSIONS[mission].defaultProblem(state);
  const P = (state && state.platforms) || [], h = pscHvuOf(state, null);
  const subs = P.filter(p => p.side === 'red' && p.kind === 'submarine'), cls = [...new Set(subs.map(p => p.cls).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine'))];
  const sp = h ? (Number.isFinite(h.order && h.order.speed) ? h.order.speed : h.speed) : 0;
  return {
    hvuId: h ? h.id : null,
    forceIds: P.filter(p => p.side === 'blue' && (!h || p.id !== h.id) && ['surface', 'helicopter', 'buoy', 'fixedwing'].includes(p.kind)).map(p => p.id),
    transit: { courseDeg: h ? pscRouteCourse(h) : 0, speedKn: Math.max(4, Math.round((sp || 0) / DYN_KN) || 12), durationH: 4 },
    constraints: { emcon: 'active-allowed', minSepNm: 1.5, maxStationNm: 8, helo: { available: true, maxAirborne: 1 }, buoys: { available: true }, torpedoDefenceNm: 3 },
    threat: { classes: cls.length ? cls : ['submarineDiesel'], count: Math.max(1, Math.min(2, subs.length)), from: 'any' },
    uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1, threatStartSpread: 'wide' },
    effort: 'balanced', seed: 1,
  };
}
/** Validated copy of a Problem (missing or bad fields from the defaults of the state, if given). Returns { problem, warnings }. */
export function pscValidateProblem(p, state = null) {
  if (pscMis(p)) return pscMis(p).validateProblem(p, state);
  const d = pscDefaultProblem(state || { platforms: [] }), s = p && typeof p === 'object' ? p : {}, w = [];
  const c = s.constraints || {}, dc = d.constraints, t = s.transit || {}, th = s.threat || {}, u = s.uncertainty || {};
  const out = {
    hvuId: s.hvuId != null ? String(s.hvuId) : d.hvuId,
    forceIds: Array.isArray(s.forceIds) ? s.forceIds.map(String) : d.forceIds,
    transit: { courseDeg: pscNorm(pscFin(t.courseDeg, d.transit.courseDeg)), speedKn: pscClampN(t.speedKn, 2, 30, d.transit.speedKn), durationH: pscClampN(t.durationH, 0.5, 24, 4) },
    constraints: { emcon: c.emcon === 'passive' ? 'passive' : 'active-allowed', minSepNm: pscClampN(c.minSepNm, 0.2, 10, dc.minSepNm), maxStationNm: pscClampN(c.maxStationNm, 1, 30, dc.maxStationNm),
      helo: { available: !(c.helo && c.helo.available === false), maxAirborne: Math.round(pscClampN(c.helo && c.helo.maxAirborne, 0, 8, 1)) }, buoys: { available: !(c.buoys && c.buoys.available === false) }, torpedoDefenceNm: pscClampN(c.torpedoDefenceNm, 0.5, 15, dc.torpedoDefenceNm) },
    threat: { classes: (Array.isArray(th.classes) ? th.classes : []).filter(k => PLATFORM_CLASSES[k] && PLATFORM_CLASSES[k].kind === 'submarine'), count: Math.round(pscClampN(th.count, 1, 3, d.threat.count)),
      from: th.from && typeof th.from === 'object' && Array.isArray(th.from.sectorDeg) && th.from.sectorDeg.length === 2 ? { sectorDeg: th.from.sectorDeg.map(v => pscWrap(pscFin(v, 0))) } : 'any' },
    uncertainty: { layerDepthM: pscClampN(u.layerDepthM, 0, 200, 20), frontNm: pscClampN(u.frontNm, 0, 30, 3), seaState: Math.round(pscClampN(u.seaState, 0, 3, 1)), threatStartSpread: u.threatStartSpread === 'narrow' ? 'narrow' : 'wide' },
    effort: PSC_EFFORT[s.effort] ? s.effort : 'balanced', seed: Math.round(pscFin(s.seed, 1)) >>> 0,
  };
  if (!out.threat.classes.length) { out.threat.classes = d.threat.classes; if (Array.isArray(th.classes) && th.classes.length) w.push('threat classes not recognised; using the scenario\'s submarine classes'); }
  if (out.constraints.maxStationNm < out.constraints.minSepNm) { out.constraints.maxStationNm = out.constraints.minSepNm; w.push('maxStationNm raised to minSepNm'); }
  if (state) {
    const P = state.platforms || [];
    if (!P.some(q => q.id === out.hvuId && q.side === 'blue' && q.kind === 'surface')) { w.push(`HVU "${out.hvuId}" is not a blue ship; using ${d.hvuId}`); out.hvuId = d.hvuId; }
    const bad = out.forceIds.filter(id => !P.some(q => q.id === id && q.side === 'blue') || id === out.hvuId);
    if (bad.length) { w.push(`force units ignored (not blue units or the HVU): ${bad.join(', ')}`); out.forceIds = out.forceIds.filter(id => !bad.includes(id)); }
  }
  return { problem: out, warnings: w };
}

// ---------------- context and plans ----------------
// Context: the base engagement scenario (once), the force, the reference layer depth and the current plan.
export function pscContext(state, problem) {
  const st = { ...state, planner: { ...(state.planner && typeof state.planner === 'object' ? state.planner : {}), hvuId: problem.hvuId } };
  const keep = new Set([problem.hvuId, ...problem.forceIds]);
  st.platforms = (state.platforms || []).filter(p => p.side !== 'blue' || keep.has(p.id));
  const r = efsScenarioFromState(st, { name: 'Planner trial', noThreats: true });
  if (r.errors.length) throw new Error('planner: the scenario cannot be played out: ' + r.errors.join('; '));
  const base = r.scenario, hvu = base.platforms.find(p => p.role === 'hvu');
  if (!hvu) throw new Error('planner: no high-value unit');
  const escorts = base.platforms.filter(p => p.side === 'blue' && p.role === 'escort'), helos = base.platforms.filter(p => p.side === 'blue' && p.role === 'helo');
  const O = state.ocean || {}, layer0 = Number.isFinite(O.mixedLayerDepth) && O.mixedLayerDepth > 0 ? O.mixedLayerDepth : 60;
  const wind0 = state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6;
  let ss0 = 0; PSC_SEA_WIND.forEach((v, i) => { if (Math.abs(v - wind0) < Math.abs(PSC_SEA_WIND[ss0] - wind0)) ss0 = i; });
  const ctx = { state: st, problem, base, warnings: r.warnings, hvuId: hvu.id, escorts, helos, layer0, ss0, names: Object.fromEntries(base.platforms.map(p => [p.id, p.name])), src: Object.fromEntries(st.platforms.map(p => [p.id, p])) };
  ctx.current = pscPlanFromState(st, problem, ctx);
  return ctx;
}
export const pscBandDepth = (band, kind, L) => Math.round(Math.min(PSC_MAX_DEPTH[kind] || 300, band === 'above' ? Math.max(10, L / 2) : band === 'in' ? L : L + 50));
/** Band of a sensor depth relative to the layer depth L: 'above' | 'in' | 'below'. */
export const pscBandOf = (z, L) => (z < L - 10 ? 'above' : z > L + 15 ? 'below' : 'in');
/** Depth band of a submarine depth relative to the layer: 'above layer' | 'below layer' | 'deep' (PSC_DEEP_M below the layer). */
export const pscDepthBand = (z, L) => (z < L ? 'above layer' : z < L + PSC_DEEP_M ? 'below layer' : 'deep');
export const pscCanActive = k => !!(ENG_SENSORS[k] && ENG_SENSORS[k].active);
/**
 * The CURRENT disposition as a Plan: each escort's station is its present position relative to the HVU and the transit course (or the station
 * a previous pscApplyPlan recorded), its sensors with the Scenario sonar's depth and frequency, passive unless the unit records an active screen
 * mode; helicopters in reserve unless the unit records a pattern.
 */
export function pscPlanFromState(state, problem, ctx0 = null) {
  if (pscMis(problem)) return pscMis(problem).planFromState(state, problem);
  const ctx = ctx0 || pscContext(state, problem), P = state.platforms || [], h = P.find(p => p.id === problem.hvuId), course = problem.transit.courseDeg, units = [];
  for (const e of ctx.escorts) {
    const p = P.find(q => q.id === e.id) || e;
    let station = null;
    if (p.station && Number.isFinite(p.station.relBrgDeg) && Number.isFinite(p.station.rangeNm)) station = { relBrgDeg: pscWrap(p.station.relBrgDeg), rangeNm: p.station.rangeNm };
    else if (h) { const r = Math.hypot(p.x - h.x, p.y - h.y) / ENG_NM; if (r <= 25) station = { relBrgDeg: Math.round(pscWrap(pscBearing(h.x, h.y, p.x, p.y) - course)), rangeNm: pscR1(r) }; }
    const mode = p.screen && p.screen.mode === 'active' && problem.constraints.emcon !== 'passive' ? 'active' : 'passive';
    const sensors = e.sensors.map(k => {
      const def = ENG_SENSORS[k], son = p.sonar && p.sonar.preset && ({ hullLF: 'hull', vds: 'vds', towed: 'towed' })[p.sonar.preset] === k ? p.sonar : null;
      return { kind: k, mode: pscCanActive(k) ? mode : 'passive', depthM: k === 'hull' ? def.depth : Math.round(son && Number.isFinite(son.depth) ? son.depth : def.depth), freqHz: Math.round(son && Number.isFinite(son.f) ? son.f : def.f) };
    });
    units.push({ id: e.id, name: e.name, station, sensors, helo: null });
  }
  for (const e of ctx.helos) {
    const p = P.find(q => q.id === e.id) || e, hp = p.heloPlan && ['dip-ahead', 'dip-flank', 'buoy-barrier', 'reserve'].includes(p.heloPlan.pattern) ? p.heloPlan : null;
    units.push({ id: e.id, name: e.name, station: null, sensors: [{ kind: 'dip', mode: problem.constraints.emcon === 'passive' ? 'passive' : 'active', depthM: 150, freqHz: ENG_SENSORS.dip.f }], helo: { pattern: hp && problem.constraints.helo.available ? hp.pattern : 'reserve', intervalMin: hp ? pscClampN(hp.intervalMin, 5, 120, 20) : 20 } });
  }
  return { units, phases: [], hvuId: problem.hvuId, courseDeg: problem.transit.courseDeg };
}
/** Constraint violations of a plan: [text]. */
export function pscCheckPlan(plan, problem) {
  const C = problem.constraints, out = [], st = plan.units.filter(u => u.station);
  for (const u of st) {
    if (u.station.rangeNm > C.maxStationNm + 1e-6) out.push(`${u.name || u.id} station ${pscR1(u.station.rangeNm)} nm is beyond the ${C.maxStationNm} nm limit`);
    if (u.station.rangeNm < C.minSepNm - 1e-6) out.push(`${u.name || u.id} is closer than ${C.minSepNm} nm to the HVU`);
  }
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) if (pscSep(st[i].station, st[j].station) < C.minSepNm - 1e-6) out.push(`${st[i].name || st[i].id} and ${st[j].name || st[j].id} are closer than ${C.minSepNm} nm`);
  if (st.length && !st.some(u => u.station.rangeNm <= C.torpedoDefenceNm + 1e-6)) out.push(`no escort within ${C.torpedoDefenceNm} nm of the HVU (torpedo defence)`);
  if (C.emcon === 'passive' && plan.units.some(u => u.sensors.some(s => s.mode === 'active'))) out.push('active sonar planned under passive emission control');
  if (plan.units.filter(u => u.helo && u.helo.pattern !== 'reserve').length > (C.helo.available ? C.helo.maxAirborne : 0)) out.push('more helicopters screening than allowed airborne');
  if (!C.buoys.available && plan.units.some(u => u.helo && u.helo.pattern === 'buoy-barrier')) out.push('sonobuoys not available');
  return out;
}
function pscSep(a, b) { const ax = a.rangeNm * Math.sin(a.relBrgDeg * PSC_DEG), ay = a.rangeNm * Math.cos(a.relBrgDeg * PSC_DEG), bx = b.rangeNm * Math.sin(b.relBrgDeg * PSC_DEG), by = b.rangeNm * Math.cos(b.relBrgDeg * PSC_DEG); return Math.hypot(ax - bx, ay - by); }
/** Nearest plan that meets the constraints (stations clamped, spread apart, one escort pulled in for torpedo defence; modes passive under EMCON). */
export function pscRepairPlan(plan0, problem) {
  const C = problem.constraints, plan = pscClone(plan0), st = plan.units.filter(u => u.station);
  for (const u of st) u.station.rangeNm = pscR1(Math.min(C.maxStationNm, Math.max(C.minSepNm, u.station.rangeNm)));
  if (st.length && !st.some(u => u.station.rangeNm <= C.torpedoDefenceNm + 1e-6)) { const u = st.slice().sort((a, b) => a.station.rangeNm - b.station.rangeNm)[0]; u.station.rangeNm = Math.max(C.minSepNm, Math.min(C.torpedoDefenceNm, C.maxStationNm)); }
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) if (pscSep(st[i].station, st[j].station) < C.minSepNm - 1e-6) { const s = st[j].station, d = pscWrap(s.relBrgDeg - st[i].station.relBrgDeg) >= 0 ? 1 : -1; s.relBrgDeg = Math.round(pscWrap(s.relBrgDeg + 10 * d)); moved = true; }
    if (!moved) break;
  }
  if (C.emcon === 'passive') for (const u of plan.units) for (const s of u.sensors) s.mode = 'passive';
  let n = C.helo.available ? C.helo.maxAirborne : 0;
  for (const u of plan.units) if (u.helo && u.helo.pattern !== 'reserve') { if (n > 0 && (C.buoys.available || u.helo.pattern !== 'buoy-barrier')) n--; else u.helo.pattern = u.helo.pattern === 'buoy-barrier' && n > 0 ? (n--, 'dip-ahead') : 'reserve'; }
  pscAssignFreqs(plan);
  return plan;
}
/** Frequency rule (PSC_FREQ_STEP): active sensors of the same kind get centre frequencies 0, +1, -1, +2, -2 steps off the nominal. */
export function pscAssignFreqs(plan) {
  const k = {};
  for (const u of plan.units) for (const s of u.sensors) {
    if (!pscCanActive(s.kind) || s.kind === 'dip') continue;
    if (s.mode !== 'active') continue;
    const i = k[s.kind] = (k[s.kind] ?? -1) + 1, step = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2), f0 = ENG_SENSORS[s.kind].f;
    s.freqHz = Math.round(f0 * (1 + PSC_FREQ_STEP * step));
  }
  return plan;
}
const pscPlanKey = plan => JSON.stringify(plan.units.map(u => [u.id, u.station ? [u.station.relBrgDeg, u.station.rangeNm] : 0, u.sensors.map(s => [s.mode, s.depthM, s.freqHz]), u.helo ? [u.helo.pattern, u.helo.intervalMin, u.helo.sectorDeg ?? null] : 0]));

// ---------------- trials ----------------
/** Trial i of seed set `set` ('search' | 'confirm' | 'extra' | 'full'): the jitters and the threat start, all from the problem seed. */
export function pscTrialSpec(problem, set, i, layer0, ss0) {
  const seed = hashSeed(`${problem.seed}|psc|${set}|${i}`), rng = makeRng(seed), U = problem.uncertainty, T = problem.transit, v = T.speedKn * DYN_KN;
  const cls = problem.threat.classes[Math.floor(rng.next() * problem.threat.classes.length) % problem.threat.classes.length];
  const layer = Math.max(10, Math.round(layer0 + (2 * rng.next() - 1) * U.layerDepthM)), frontNm = (2 * rng.next() - 1) * U.frontNm;
  const ss = Math.max(0, Math.min(PSC_SEA_WIND.length - 1, ss0 + Math.round((2 * rng.next() - 1) * U.seaState)));
  const wide = U.threatStartSpread !== 'narrow', subs = [];
  let tc = 0;
  for (let k = 0; k < problem.threat.count; k++) {
    let relBrgDeg, rangeNm;
    if (problem.threat.from && problem.threat.from.sectorDeg) {
      const [a, b] = problem.threat.from.sectorDeg, span = pscNorm(b - a) || 360;
      relBrgDeg = pscWrap(a + span * rng.next()); rangeNm = 10 + 10 * rng.next(); tc = Math.max(tc, Math.min(T.durationH * 3600, 3600 + rangeNm * ENG_NM / Math.max(v, 1)));
    } else {
      // a submarine lying near the HVU's track: it passes the start point at t_c (0.6-1.4 h, at most half the transit), lateral offset up to
      // 12 nm (wide) or 6 nm (narrow) either side and +-4 nm along the track [placeholder geometry]
      const t = Math.min(0.5 * T.durationH * 3600, (0.6 + 0.8 * rng.next()) * 3600), lat = (2 * rng.next() - 1) * (wide ? 12 : 6), along = v * t / ENG_NM + (2 * rng.next() - 1) * 4;
      relBrgDeg = pscWrap(Math.atan2(lat, along) / PSC_DEG); rangeNm = Math.max(2, Math.hypot(lat, along)); tc = Math.max(tc, t);
    }
    subs.push({ cls: k === 0 ? cls : problem.threat.classes[Math.floor(rng.next() * problem.threat.classes.length) % problem.threat.classes.length], relBrgDeg, rangeNm, depthM: Math.round(50 + 230 * rng.next()) });
  }
  return { set, i, seed, layer, frontNm, seaState: ss, windMS: PSC_SEA_WIND[ss], subs, endS: Math.round(Math.min(T.durationH * 3600, tc + PSC_HORIZON_S)) };
}
// Engagement scenario of one trial (exported for tests): the base scenario + the plan overlay + the trial's threat and environment.
export function pscTrialScenario(ctx, plan, spec, mods = {}) {
  const S = pscClone(ctx.base), P = ctx.problem, C = P.constraints, T = P.transit, byId = Object.fromEntries(plan.units.map(u => [u.id, u]));
  const layer = spec.layer + (mods.layerDM || 0), wind = PSC_SEA_WIND[Math.min(PSC_SEA_WIND.length - 1, spec.seaState + (mods.seaStateD || 0))], front = spec.frontNm + (mods.frontDNm || 0);
  S.durationS = spec.endS;
  S.convoy = { ...S.convoy, baseCourse: T.courseDeg, speedKn: T.speedKn, zigzag: [] };
  const hvu = S.platforms.find(p => p.id === ctx.hvuId); hvu.course = T.courseDeg; hvu.speedKn = T.speedKn; delete hvu.waypoints;
  const silent = C.emcon === 'passive' && mods.relax !== 'emcon';
  for (const p of S.platforms) {
    const u = byId[p.id]; if (!u || p.side !== 'blue') continue;
    if (p.role === 'escort') {
      if (u.station) { p.station = { brgRel: u.station.relBrgDeg, rangeNm: u.station.rangeNm }; p.x = 0; p.y = 0; delete p.waypoints; p.course = T.courseDeg; p.speedKn = T.speedKn; }
      const sensors = {}; for (const s of u.sensors) if (p.sensors.includes(s.kind)) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
      p.plan = { sensors, active: !silent && u.sensors.some(s => s.mode === 'active'), noActive: silent };
    } else if (p.role === 'helo') {
      p.plan = { sensors: {}, active: false, noActive: silent, helo: u.helo && u.helo.pattern !== 'reserve' ? { ...u.helo } : null };
      if (silent && p.buoys) p.buoys = { ...p.buoys, buoyA: 0 };
      if (!C.buoys.available) p.buoys = {};
    }
  }
  if (!C.helo.available) S.platforms = S.platforms.filter(p => p.role !== 'helo');
  if (silent) S.buoyField = (S.buoyField || []).map(b => ({ ...b, type: 'buoyP' }));
  for (const x of mods.extra || []) S.platforms.push(x);
  // threat: the scenario's submarines (or a generic one), placed by the trial
  const subs0 = S.platforms.filter(p => p.side === 'red'); S.platforms = S.platforms.filter(p => p.side !== 'red');
  const script = [{ when: 'firstProbable', do: 'formSAU' }];
  spec.subs.forEach((t, k) => {
    const src = subs0[k] || subs0[0] || { id: 'psc_sub', name: 'Submarine', side: 'red', role: 'sub', sensors: ['subBow', 'subFlank', 'intercept'], weapons: { hwt: 6 }, decoys: 4, tsDB: 10, course: 180, speedKn: 4 };
    const id = subs0[k] ? src.id : `psc_sub${k + 1}`, L = { submarineDiesel: 110, submarineNuclear: 114 };
    S.platforms.push({ ...src, id, name: src.name || id, cls: t.cls, placed: false, x: 0, y: 0, depthM: t.depthM, radiatedDB: L[t.cls] ?? src.radiatedDB ?? 112, weapons: { hwt: 6, ...(src.weapons || {}) } });
    script.push({ at: 0, do: 'placeThreat', id, region: { ref: 'hvu', rangeNm: [t.rangeNm, t.rangeNm], relBrgDeg: [t.relBrgDeg, t.relBrgDeg], depthM: [t.depthM, t.depthM] } });
  });
  S.script = script;
  S.victory = { red: 'hvuSunk' };
  S.env = { ...(S.env || {}), windMS: wind, layerDepthM: layer };
  S.ocean = { ...(S.ocean || {}), mixedLayerDepth: layer };
  const feats = (S.area.features || []).map(f => (f.type === 'front' && front ? { ...f, x: f.x + front * ENG_NM * Math.sin(((f.bearing || 0) + 90) * PSC_DEG), y: f.y + front * ENG_NM * Math.cos(((f.bearing || 0) + 90) * PSC_DEG) } : f));
  S.area = { ...S.area, features: feats }; S.ocean.features = feats;
  return S;
}
/** Run one trial of a plan: { hvu (1 survived), escLost, subKilled, attacks: [{relBrgDeg, rangeKyd, depthM, band, outcome}], detect: {relBrgDeg, band} | null, endS }. */
export function pscRunTrial(ctx, plan, spec, mods = {}, physics = 'fast') {
  /* full physics: layer and front at their nominal values, so the acoustic fields are computed once and shared across trials */
  if (physics === 'full') spec = { ...spec, layer: ctx.layer0, frontNm: 0 };
  const S = pscTrialScenario(ctx, plan, spec, mods), w = engCreateWorld(S, spec.seed, { physics, snapEvery: Infinity });
  const course = ctx.problem.transit.courseDeg, layer = spec.layer + (mods.layerDM || 0), attacks = [];
  let nShots = 0, detect = null;
  const sprint = ENG_RED_DOCTRINE.sprintKn * DYN_KN, vH = ctx.problem.transit.speedKn * DYN_KN;
  while (!w.outcome && w.t < S.durationS) {
    engStep(w, 30);
    const h = w.hvu;
    while (nShots < w.redShots.length) {
      const s = w.redShots[nShots++], sub = w.byId[s.sub];
      if (attacks.length && attacks[attacks.length - 1].t === s.t && attacks[attacks.length - 1].sub === s.sub) continue;
      attacks.push({ t: s.t, sub: s.sub, target: s.target, relBrgDeg: Math.round(pscWrap(pscBearing(h.x, h.y, sub.x, sub.y) - course)), rangeKyd: pscR1(Math.hypot(sub.x - h.x, sub.y - h.y) / ENG_KYD), depthM: Math.round(sub.z), band: pscDepthBand(sub.z, layer) });
    }
    if (!detect && h) {
      const c = w.pictures.blue.contacts.find(q => q.state === 'held' && (q.cls === 'probable' || q.cls === 'certain') && w.byId[q.truthId] && w.byId[q.truthId].side === 'red');
      if (c) { const sub = w.byId[c.truthId]; detect = { relBrgDeg: Math.round(pscWrap(pscBearing(h.x, h.y, sub.x, sub.y) - course)), band: pscDepthBand(sub.z, layer) }; }
    }
    // early end: every live submarine astern of the HVU, beyond torpedo reach plus a margin even after a sprint for the rest of the trial,
    // and well clear of every escort, with no torpedo running [placeholder rule]
    if (w.t > 1200 && h && h.alive && !w.torps.some(q => q.status !== 'hit' && q.status !== 'expired')) {
      const subs = w.platforms.filter(p => p.side === 'red' && p.alive && p.inPlay);
      const gone = subs.every(sub => {
        const r = Math.hypot(sub.x - h.x, sub.y - h.y), rel = Math.abs(pscWrap(pscBearing(h.x, h.y, sub.x, sub.y) - (w.convoyState ? w.convoyState.base : course)));
        const near = w.platforms.some(p => p.side === 'blue' && p.alive && p.kind === 'surface' && Math.hypot(p.x - sub.x, p.y - sub.y) < 8 * ENG_NM);
        return rel > 100 && !near && r - Math.max(0, sprint - vH) * (S.durationS - w.t) > (ENG_RED_DOCTRINE.fireRangeM + PSC_EARLY_MARGIN_NM * ENG_NM);
      });
      if (subs.length && gone) break;
    }
  }
  const hvu = w.hvu, hvuOk = hvu && hvu.alive ? 1 : 0, esc = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p !== hvu);
  const lost = esc.filter(p => !p.alive).length, killed = w.platforms.filter(p => p.side === 'red').every(p => !p.alive) ? 1 : 0;
  for (const a of attacks) { const tg = w.byId[a.target]; a.outcome = tg && tg === hvu ? (hvuOk ? 'missed' : 'hvu sunk') : tg && tg.kind === 'surface' ? (tg.alive ? 'missed' : 'escort sunk') : 'missed'; delete a.t; delete a.sub; delete a.target; }
  return { hvu: hvuOk, escLost: lost, subKilled: killed, attacks, detect, endS: Math.round(w.t) };
}

// ---------------- statistics ----------------
const pscSum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
// Lexicographic key of a trial set: P(HVU), -E[escort losses], P(sub killed).
const pscKey = rs => [pscSum(rs, r => r.hvu) / rs.length, -pscSum(rs, r => r.escLost) / rs.length, pscSum(rs, r => r.subKilled) / rs.length];
const pscBetter = (a, b, eps = 1e-9) => { for (let i = 0; i < a.length; i++) { if (a[i] > b[i] + eps) return true; if (a[i] < b[i] - eps) return false; } return false; };
const PSC_SECTOR_NAMES = ['ahead', 'starboard bow (30)', 'starboard bow (60)', 'starboard beam', 'starboard quarter (120)', 'starboard quarter (150)', 'astern', 'port quarter (150)', 'port quarter (120)', 'port beam', 'port bow (60)', 'port bow (30)'];
export const pscSectorOf = rel => Math.round(pscNorm(rel) / 30) % 12;
const pscSectorSpan = k => ({ fromDeg: pscNorm(k * 30 - 15), toDeg: pscNorm(k * 30 + 15) });
/** Assessment of a set of trial results (contract shape). */
export function pscAssessmentOf(rs) {
  const n = rs.length, k = pscSum(rs, r => r.hvu), wi = plnWilson(k, n), all0 = pscSum(rs, r => (r.escLost ? 0 : 1)), we = plnWilson(all0, n);
  const pS = n ? k / n : 0, att = rs.flatMap(r => r.attacks), det = rs.map(r => r.detect).filter(Boolean);
  const sectors = Array.from({ length: 12 }, (_, i) => {
    const a = att.filter(q => pscSectorOf(q.relBrgDeg) === i).length, d = det.filter(q => pscSectorOf(q.relBrgDeg) === i).length, as = att.length ? a / att.length : 0, ds = det.length ? d / det.length : 0;
    return { ...pscSectorSpan(i), attackShare: as, detectShare: ds, text: `${PSC_SECTOR_NAMES[i]}: ${pscPct(as)} of attacks, ${pscPct(ds)} of first detections` };
  });
  const depthBands = ['above layer', 'below layer', 'deep'].map(b => ({ band: b, attackShare: att.length ? att.filter(q => q.band === b).length / att.length : 0 }));
  const sample = [], step = Math.max(1, Math.ceil(att.length / 60));
  for (let i = 0; i < att.length; i += step) sample.push({ relBrgDeg: att[i].relBrgDeg, rangeKyd: att[i].rangeKyd, depthM: att[i].depthM, outcome: att[i].outcome });
  return {
    hvu: { pSurvive: pS, lo: wi.lo, hi: wi.hi, n },
    escorts: { pAllSurvive: n ? all0 / n : 0, expectedLost: n ? pscSum(rs, r => r.escLost) / n : 0, lo: we.lo, hi: we.hi },
    light: pS >= PSC_LIGHT.green ? 'green' : pS < PSC_LIGHT.red ? 'red' : 'amber',
    sectors, depthBands, blindspots: pscClusters(rs).map(c => ({ ...c, kind: 'closable', provisional: true, text: `${pscClusterWords(c)}: ${pscPct(c.share)} of attacks.`, fix: 'Run the planner to test whether a different arrangement closes it.' })),
    attacks: sample, pSubKilled: n ? pscSum(rs, r => r.subKilled) / n : 0, nAttacks: att.length,
  };
}
// Attack clusters (sector x depth band): greedy, a seed cell plus the adjacent sectors of the same band; kept while >= 15 % of attacks.
export function pscClusters(rs) {
  const att = rs.flatMap(r => r.attacks), n = att.length, out = [];
  if (n < 2) return out;
  const cell = new Map();
  for (const a of att) { const k = `${pscSectorOf(a.relBrgDeg)}|${a.band}`; cell.set(k, (cell.get(k) || 0) + 1); }
  const used = new Set();
  for (let it = 0; it < 4; it++) {
    let best = null;
    for (const [k, c] of cell) if (!used.has(k) && (!best || c > best[1] || (c === best[1] && k < best[0]))) best = [k, c];
    if (!best) break;
    const [s0, band] = best[0].split('|'), s = +s0, ks = [best[0]];
    for (const d of [-1, 1]) { const k = `${(s + d + 12) % 12}|${band}`; if (!used.has(k) && cell.get(k) >= 0.5 * best[1]) ks.push(k); }
    const cnt = ks.reduce((a, k) => a + (cell.get(k) || 0), 0);
    if (cnt / n < 0.15 || cnt < 2) break;
    ks.forEach(k => used.add(k));
    const secs = ks.map(k => +k.split('|')[0]).sort((a, b) => ((a - s + 18) % 12) - ((b - s + 18) % 12));
    out.push({ sector: { fromDeg: pscSectorSpan(secs[0]).fromDeg, toDeg: pscSectorSpan(secs[secs.length - 1]).toDeg }, depthBand: band, share: cnt / n, cells: secs, count: cnt });
  }
  return out;
}
const pscClusterWords = c => { const mid = pscNorm(c.sector.fromDeg + pscNorm(c.sector.toDeg - c.sector.fromDeg) / 2); return `${pscRelWords(mid)} (${String(Math.round(c.sector.fromDeg)).padStart(3, '0')}-${String(Math.round(c.sector.toDeg)).padStart(3, '0')} relative), ${c.depthBand}`; };
// Attack rate per trial inside a cluster's cells.
export const pscRateIn = (rs, c) => rs.length ? rs.flatMap(r => r.attacks).filter(a => a.band === c.depthBand && c.cells.includes(pscSectorOf(a.relBrgDeg))).length / rs.length : 0;
/** Commander's one-line fix for an extra asset: 'one more helicopter dipping on the port bow' (the evidence goes to Operator detail). */
export function pscFixShort(label, c) {
  const mid = pscNorm(c.sector.fromDeg + pscNorm(c.sector.toDeg - c.sector.fromDeg) / 2);
  return String(label).replace(/\s*\((dipping) on that sector\)/, ' $1 on that sector').replace('on that sector', pscRelWords(mid));
}
/**
 * Classify residual blind spots (pure; tested on crafted evidence). clusters: from pscClusters of the recommended plan; ev: { recRate(c) (attack
 * rate per trial in the cluster, recommended plan, search seeds), alts: [{ label, rate(c), hvu }] (other tested arrangements, same seeds), recHvu,
 * assets: [{ label, rate(c), hvu, recRateExtra(c) }] (the recommended plan plus one extra asset vs without, extra seeds) }.
 * closable: another arrangement at least halves the rate and keeps HVU survival within 5 points; needs-assets: an extra asset halves it;
 * environment: neither. Each has text (one sentence, for the Command card) and detail (the full explanation, for Operator detail and the brief).
 */
export function pscClassifyBlindspots(clusters, ev) {
  return clusters.map(c => {
    /* text: one sentence for the Command card; detail: the full explanation for Operator detail and the brief */
    const words = pscClusterWords(c), base = `${words}: ${pscPct(c.share)} of the attacks that remain`, short = `${words}: ${pscPct(c.share)} of remaining attacks`;
    const r0 = ev.recRate(c), alt = (ev.alts || []).filter(a => a.rate(c) <= 0.5 * r0 && a.hvu >= ev.recHvu - 0.05 && r0 > 0).sort((a, b) => a.rate(c) - b.rate(c))[0];
    if (alt) return { kind: 'closable', sector: c.sector, depthBand: c.depthBand, share: c.share, text: `${short}; closable by ${alt.label}.`, detail: `${base}. A different arrangement of the present force (${alt.label}) closes most of it.`, fix: alt.label, evidence: `${alt.label}: attacks there ${pscR1(r0 * 100)} -> ${pscR1(alt.rate(c) * 100)} per 100 transits, HVU survival ${pscPct(alt.hvu)} (recommended ${pscPct(ev.recHvu)}).` };
    const as = (ev.assets || []).map(a => ({ a, r: a.recRateExtra(c), q: a.rate(c) })).filter(o => o.r > 0 && o.q <= 0.5 * o.r).sort((x, y) => x.q / x.r - y.q / y.r)[0];
    if (as) return { kind: 'needs-assets', sector: c.sector, depthBand: c.depthBand, share: c.share, asset: as.a.label, text: `${short}; needs ${as.a.label}.`, detail: `${base}. The present force cannot close it; ${as.a.label} would close most of it.`, fix: pscFixShort(as.a.label, c), evidence: `Add ${as.a.label}: re-running the ${as.a.n ?? ''} attacked transits with it, attacks there ${pscR1(as.r * 100)} -> ${pscR1(as.q * 100)} per 100 of them, HVU survival ${pscPct(as.a.hvuBase)} -> ${pscPct(as.a.hvu)}.` };
    return { kind: 'environment', sector: c.sector, depthBand: c.depthBand, share: c.share, text: `${short}; UNMITIGABLE with the tested options.`, detail: `${base}. UNMITIGABLE with the tested options: no arrangement of the force and neither extra asset closed it (${/below|deep/.test(c.depthBand) ? 'the layer shields the submarine from the screen' : 'geometry and own-ship noise favour the submarine'}). Command must accept this risk or change the transit (route, speed, timing).`, fix: null };
  });
}

// ---------------- candidate generation ----------------
function pscEscorts(plan) { return plan.units.filter(u => u.station !== undefined && !u.helo); }
function pscTemplates(ctx) {
  const P = ctx.problem, C = P.constraints, cur = ctx.current, n = ctx.escorts.length, out = [];
  const mk = (label, stations, opts = {}) => {
    const plan = pscClone(cur);
    pscEscorts(plan).forEach((u, i) => { if (stations[i]) u.station = { relBrgDeg: Math.round(pscWrap(stations[i][0])), rangeNm: pscR1(stations[i][1]) }; for (const s of u.sensors) { if (s.kind === 'vds' || s.kind === 'towed') s.depthM = pscBandDepth(opts.band || 'below', s.kind, ctx.layer0); if (pscCanActive(s.kind) && s.kind !== 'dip') s.mode = opts.mode || 'passive'; } });
    for (const u of plan.units) if (u.helo) u.helo = { pattern: opts.helo || 'dip-ahead', intervalMin: 20 };
    out.push({ label, plan: pscRepairPlan(plan, P) });
  };
  const R = Math.min(C.maxStationNm, Math.max(C.torpedoDefenceNm + 1, 0.6 * C.maxStationNm)), Rt = Math.max(C.minSepNm, Math.min(C.torpedoDefenceNm, C.maxStationNm));
  out.push({ label: 'current (within the constraints)', plan: pscRepairPlan(cur, P) });
  if (n) {
    mk('forward arc', Array.from({ length: n }, (_, i) => [n === 1 ? 0 : -60 + 120 * i / (n - 1), i === Math.floor(n / 2) ? Rt : R]), { mode: C.emcon === 'passive' ? 'passive' : 'active' });
    mk('all-round ring', Array.from({ length: n }, (_, i) => [360 * i / n + (n % 2 ? 0 : 180 / n), Math.max(Rt, 0.5 * (R + Rt))]), { mode: 'passive', helo: 'dip-flank' });
    mk('tight screen', Array.from({ length: n }, (_, i) => [360 * i / n, Rt]), { mode: C.emcon === 'passive' ? 'passive' : 'active', band: 'in' });
    if (n >= 2) mk('forward arc and stern guard', Array.from({ length: n }, (_, i) => (i === n - 1 ? [180, Rt] : [n === 2 ? 0 : -45 + 90 * i / (n - 2), R])), { mode: 'passive', helo: 'buoy-barrier' });
  }
  const seen = new Set(); return out.filter(c => { const k = pscPlanKey(c.plan); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One-element moves of an incumbent plan, round-robin over units; hot = the sector index with most attacks / detections in its trials.
function pscMoves(ctx, inc, hot) {
  const P = ctx.problem, C = P.constraints, per = [];
  for (const u of inc.units) {
    const list = [];
    if (u.helo && C.helo.available) {
      for (const pat of ['dip-ahead', 'dip-flank', 'buoy-barrier', 'reserve']) if (pat !== u.helo.pattern && (pat !== 'buoy-barrier' || C.buoys.available)) list.push({ label: `${u.name}: ${pat}`, f: v => { v.helo.pattern = pat; } });
      for (const iv of [10, 30]) if (iv !== u.helo.intervalMin) list.push({ label: `${u.name}: dip every ${iv} min`, f: v => { v.helo.intervalMin = iv; } });
    } else if (u.station) {
      if (hot !== null) list.push({ label: `${u.name}: to the hot sector`, f: v => { v.station = { relBrgDeg: pscWrap(hot * 30), rangeNm: Math.max(C.minSepNm, Math.min(C.maxStationNm, C.torpedoDefenceNm + 1)) }; } });
      for (const d of [30, -30]) list.push({ label: `${u.name}: ${d > 0 ? 'right' : 'left'} 30`, f: v => { v.station.relBrgDeg = Math.round(pscWrap(v.station.relBrgDeg + d)); } });
      for (const d of [1.5, -1.5]) list.push({ label: `${u.name}: range ${d > 0 ? '+' : ''}${d}`, f: v => { v.station.rangeNm = pscR1(v.station.rangeNm + d); } });
      for (const s of u.sensors) if (s.kind === 'vds' || s.kind === 'towed') { const b = pscBandOf(s.depthM, ctx.layer0); for (const nb of PSC_BANDS) if (nb !== b) list.push({ label: `${u.name}: ${s.kind} ${nb} the layer`, f: v => { v.sensors.find(q => q.kind === s.kind).depthM = pscBandDepth(nb, s.kind, ctx.layer0); } }); }
      if (C.emcon !== 'passive' && u.sensors.some(s => pscCanActive(s.kind))) { const act = u.sensors.some(s => s.mode === 'active'); list.push({ label: `${u.name}: ${act ? 'passive' : 'active'}`, f: v => { for (const s of v.sensors) if (pscCanActive(s.kind)) s.mode = act ? 'passive' : 'active'; } }); }
    }
    per.push(list.map(m => ({ ...m, id: u.id })));
  }
  const out = [], L = Math.max(0, ...per.map(l => l.length));
  for (let k = 0; k < L; k++) for (const l of per) if (l[k]) out.push(l[k]);
  return out.map(m => { const plan = pscClone(inc), u = plan.units.find(q => q.id === m.id); m.f(u); return { label: m.label, plan: pscRepairPlan(plan, P) }; });
}

// ---------------- the run (a generator: one trial per step, so the worker can report progress and cancel) ----------------
function* pscEvalGen(ctx, plan, set, n, cache, mods, physics = 'fast', idxs = null) {
  const key = pscPlanKey(plan) + '|' + set + '|' + JSON.stringify(mods || {}) + '|' + physics, have = cache.get(key) || [], list = idxs || Array.from({ length: n }, (_, i) => i);
  cache.set(key, have);
  for (const i of list) if (!have[i]) { have[i] = pscRunTrial(ctx, plan, pscTrialSpec(ctx.problem, set, i, ctx.layer0, ctx.ss0), mods || {}, physics); yield 1; }
  return list.map(i => have[i]);
}
/** Assessment of the current disposition (pscAssess) or the full optimisation (pscOptimise) as a step generator; returns the result. */
export function* pscRunGen(state, problem0, opts = {}) {
  if (pscMis(problem0)) return yield* pscMis(problem0).runGen(state, problem0, opts);
  const t0 = pscNow(), vp = pscValidateProblem(problem0, state), problem = vp.problem, E = { ...PSC_EFFORT[problem.effort], ...(opts.trials || {}) };
  const ctx = pscContext(state, problem), cache = new Map(), prog = opts.onProgress || (() => {}), stop = opts.shouldStop || (() => false);
  let done = 0, total = E.confirm, phase = 'current', best = null;
  const tick = () => { done++; if (done % 2 === 0 || done === total) prog({ phase, done, total, best }); };
  function* ev(plan, set, n, mods, physics, idxs) { const g = pscEvalGen(ctx, plan, set, n, cache, mods, physics, idxs); let r = g.next(); while (!r.done) { tick(); yield 1; r = g.next(); } return r.value; }
  const curRs = yield* ev(ctx.current, 'confirm', E.confirm);
  const current = pscAssessmentOf(curRs);
  if (opts.assessOnly) return { ...current, warnings: vp.warnings.concat(ctx.warnings), violations: pscCheckPlan(ctx.current, problem), trials: E.confirm, runtimeMs: Math.round(pscNow() - t0) };
  total = E.confirm + E.searchBudget + E.finalists * E.confirm + E.reasons * E.ablate + (5 + E.sens) * E.extra + 2 * E.full;
  // search: templates, then one-element moves of the incumbent (common random numbers on the search seeds)
  phase = 'search';
  const tested = [], used0 = done;
  const tryPlan = function* (label, plan) { const rs = yield* ev(plan, 'search', E.search); const c = { label, plan, rs, key: pscKey(rs) }; tested.push(c); return c; };
  let inc = null;
  for (const t of pscTemplates(ctx)) { const c = yield* tryPlan(t.label, t.plan); if (!inc || pscBetter(c.key, inc.key)) inc = c; best = inc.key[0]; if (stop() || done - used0 >= E.searchBudget) break; }
  let improved = true;
  while (improved && !stop() && done - used0 < E.searchBudget) {
    improved = false;
    const att = inc.rs.flatMap(r => r.attacks.map(a => a.relBrgDeg)), cnt = new Array(12).fill(0); att.forEach(b => cnt[pscSectorOf(b)]++);
    const hot = att.length ? cnt.indexOf(Math.max(...cnt)) : null;
    for (const m of pscMoves(ctx, inc.plan, hot)) {
      if (stop() || done - used0 >= E.searchBudget) break;
      if (tested.some(c => pscPlanKey(c.plan) === pscPlanKey(m.plan))) continue;
      const c = yield* tryPlan(`${inc.label}; ${m.label}`, m.plan);
      if (pscBetter(c.key, inc.key)) { inc = c; best = inc.key[0]; improved = true; break; }
    }
  }
  // stopped by the user: report the best plan so far on its search trials only, without the confirmation and explanation phases
  if (stop()) {
    const pick = tested.filter(c => !pscCheckPlan(c.plan, problem).length).sort((a, b) => (pscBetter(a.key, b.key) ? -1 : pscBetter(b.key, a.key) ? 1 : 0))[0] || { plan: pscRepairPlan(ctx.current, problem), rs: curRs };
    const ra = pscAssessmentOf(pick.rs);
    return { current, recommended: { plan: pick.plan, assessment: ra }, alternatives: [], headline: `Stopped early: best plan so far (search trials only, not confirmed): HVU survival ${pscPct(ra.hvu.pSurvive)} vs current ${pscPct(current.hvu.pSurvive)}.`, reasons: [], residual: [], constraintCosts: [], sensitivity: [],
      confidence: `Stopped after ${tested.length} candidates: the recommended plan's numbers come from ${pick.rs.length} search trials (biased upward: winner's curse); run again to confirm.`, trials: { search: E.search, confirm: E.confirm, ablate: 0, extra: 0, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pscNow() - t0), disclaimer: PSC_DISCLAIMER,
      problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: false, reasonsCheck: { totalDeltaHvu: 0, sumDeltaHvu: 0, n: 0 }, fullCheck: null, stopped: true };
  }
  // finalists (feasible, distinct, by search key) on the confirmation seeds
  phase = 'confirm';
  const feas = tested.filter(c => !pscCheckPlan(c.plan, problem).length).sort((a, b) => (pscBetter(a.key, b.key) ? -1 : pscBetter(b.key, a.key) ? 1 : 0));
  const finals = [];
  for (const c of feas) { if (finals.length >= E.finalists) break; if (!finals.some(f => pscPlanKey(f.plan) === pscPlanKey(c.plan))) finals.push(c); }
  for (const f of finals) { f.crs = yield* ev(f.plan, 'confirm', E.confirm); f.ckey = pscKey(f.crs); }
  let rec = finals[0];
  const curFeasible = !pscCheckPlan(ctx.current, problem).length;
  let kept = false;
  // status-quo guard: if the search's choice does no better than the current disposition on the confirmation seeds, keep the current one
  if (rec && curFeasible && !pscBetter(rec.ckey, pscKey(curRs))) { rec = { label: 'current', plan: ctx.current, crs: curRs, ckey: pscKey(curRs), rs: yield* ev(ctx.current, 'search', E.search) }; kept = true; }
  // current outside the constraints: if the choice does no better than it, also confirm the nearest feasible version of it and keep the better
  if (rec && !curFeasible && !pscBetter(rec.ckey, pscKey(curRs))) {
    const rp = pscRepairPlan(ctx.current, problem);
    if (pscPlanKey(rp) !== pscPlanKey(rec.plan)) { const crs = yield* ev(rp, 'confirm', E.confirm); if (pscBetter(pscKey(crs), rec.ckey)) rec = { label: 'current (within the constraints)', plan: rp, crs, ckey: pscKey(crs), rs: yield* ev(rp, 'search', E.search) }; }
  }
  if (!rec) rec = { label: 'current', plan: pscRepairPlan(ctx.current, problem), rs: [] };
  if (!rec.crs) { rec.crs = yield* ev(rec.plan, 'confirm', E.confirm); rec.ckey = pscKey(rec.crs); }
  const recA = pscAssessmentOf(rec.crs);
  // ablation reasons: revert one element at a time (first E.ablate confirmation seeds)
  phase = 'reasons';
  const elems = pscDiffs(ctx, ctx.current, rec.plan), recAb = rec.crs.slice(0, E.ablate), reasons = [];
  for (const el of elems.slice(0, E.reasons)) {
    const rs = yield* ev(el.revert, 'confirm', E.ablate), dH = pscSum(recAb, r => r.hvu) / recAb.length - pscSum(rs, r => r.hvu) / rs.length, dE = pscSum(rs, r => r.escLost) / rs.length - pscSum(recAb, r => r.escLost) / recAb.length;
    reasons.push({ text: pscReasonText(el, dH, dE, current), deltaHvu: dH, deltaEscort: dE, unitIds: [el.id], kind: el.kind, element: el.label });
  }
  reasons.sort((a, b) => b.deltaHvu - a.deltaHvu || b.deltaEscort - a.deltaEscort);
  const shown = reasons.filter((r, i) => i < 3 || (i < 6 && (r.deltaHvu > 0 || r.deltaEscort > 0)));
  const curAb = curRs.slice(0, E.ablate), totalAb = pscSum(recAb, r => r.hvu) / Math.max(1, recAb.length) - pscSum(curAb, r => r.hvu) / Math.max(1, curAb.length);
  // blind spots: clusters of the recommended plan's residual attacks; evidence from the search (alternatives) and from extra-asset runs
  phase = 'blind spots';
  const clusters = pscClusters(rec.crs), recX = yield* ev(rec.plan, 'extra', E.extra), assets = [];
  // asset tests re-run the confirmation trials in which the recommended plan was attacked inside a blind spot (targeted: same trials with and
  // without the extra asset, so the comparison is paired), at most E.extra of them
  const hitIdx = rec.crs.map((r, i) => (clusters.some(c => r.attacks.some(a => a.band === c.depthBand && c.cells.includes(pscSectorOf(a.relBrgDeg)))) ? i : -1)).filter(i => i >= 0).slice(0, Math.max(2, E.extra));
  const recHit = hitIdx.map(i => rec.crs[i]);
  if (clusters.length) {
    const c0 = clusters[0], mid = pscNorm(c0.sector.fromDeg + pscNorm(c0.sector.toDeg - c0.sector.fromDeg) / 2), deepBand = c0.depthBand !== 'above layer';
    const home = ctx.escorts[0] ? ctx.escorts[0].id : ctx.hvuId;
    const heloX = { id: 'psc_xhelo', name: 'Extra helicopter', side: 'blue', role: 'helo', cls: 'helicopter', home, sensors: ['dip'], weapons: { lwt: 2 }, buoys: problem.constraints.emcon === 'passive' ? { buoyP: 8 } : { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS: 600, plan: { sensors: {}, noActive: problem.constraints.emcon === 'passive', helo: { pattern: 'dip-flank', intervalMin: 20, sectorDeg: pscWrap(mid), rangeNm: 4 } } };
    const escX = { id: 'psc_xesc', name: 'Extra escort', side: 'blue', role: 'escort', cls: 'frigate', x: 0, y: 0, course: problem.transit.courseDeg, speedKn: problem.transit.speedKn, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12, station: { brgRel: pscWrap(mid), rangeNm: Math.min(problem.constraints.maxStationNm, problem.constraints.torpedoDefenceNm + 1) }, plan: { sensors: { vds: { depthM: pscBandDepth(deepBand ? 'below' : 'above', 'vds', ctx.layer0), mode: 'passive' } }, active: false, noActive: problem.constraints.emcon === 'passive' } };
    for (const [label, x] of [['one more helicopter (dipping on that sector)', heloX], ['one more escort with a variable depth sonar on that sector', escX]]) {
      const rs = yield* ev(rec.plan, 'confirm', 0, { extra: [x] }, 'fast', hitIdx);
      assets.push({ label, rs, hvu: pscSum(rs, r => r.hvu) / rs.length, hvuBase: pscSum(recHit, r => r.hvu) / recHit.length, rate: c => pscRateIn(rs, c), recRateExtra: c => pscRateIn(recHit, c), n: rs.length });
    }
  }
  const recSearch = rec.rs && rec.rs.length ? rec.rs : yield* ev(rec.plan, 'search', E.search);
  const residual = pscClassifyBlindspots(clusters, { recRate: c => pscRateIn(recSearch, c), recHvu: pscSum(recSearch, r => r.hvu) / recSearch.length, alts: tested.filter(c => c.plan !== rec.plan && !pscCheckPlan(c.plan, problem).length).map(c => ({ label: pscDiffs(ctx, rec.plan, c.plan).slice(0, 3).map(pscChangeWords).join(', ') || c.label, rate: q => pscRateIn(c.rs, q), hvu: c.key[0] })), assets });
  residual.sort((a, b) => (a.kind === 'environment' ? 0 : 1) - (b.kind === 'environment' ? 0 : 1) || b.share - a.share);
  // constraint costs: the recommended plan with each binding constraint relaxed (best of a few variants that use the slack; extra seeds)
  phase = 'constraints';
  /* Constraint costs and sensitivity are paired differences measured on the few 'extra' trials (the plan with and without the change, same seeds),
     applied to the recommended figure from the confirmation trials, so every line starts from the HVU survival the Command card shows. */
  const hX = pscSum(recX, r => r.hvu) / recX.length, recH = recA.hvu.pSurvive, onRec = h => Math.max(0, Math.min(1, recH + (h - hX))), constraintCosts = [];
  for (const v of pscRelaxations(ctx, rec.plan).slice(0, 3)) {
    let bestH = -1;
    for (const pl of v.plans.slice(0, 2)) { const rs = yield* ev(pl, 'extra', E.extra, { relax: v.constraint }); bestH = Math.max(bestH, pscSum(rs, r => r.hvu) / rs.length); }
    constraintCosts.push({ constraint: v.constraint, text: bestH > hX ? `${v.words}: HVU survival ${pscPct(recH)} -> ${pscPct(onRec(bestH))} (change measured on ${E.extra} paired trials)` : `${v.words}: no gain found in ${E.extra} paired trials (HVU survival stays ${pscPct(recH)})`, deltaHvu: Math.max(0, bestH - hX), base: recH, n: E.extra });
  }
  // sensitivity of the recommended plan
  phase = 'sensitivity';
  const sensitivity = [];
  for (const [assumption, mods, words] of [['layer +20 m', { layerDM: 20 }, 'Layer 20 m deeper'], ['layer -20 m', { layerDM: -20 }, 'Layer 20 m shallower'], ['front +3 nm', { frontDNm: 3 }, 'Front 3 nm further along its normal'], ['front -3 nm', { frontDNm: -3 }, 'Front 3 nm the other way'], ['sea state +1', { seaStateD: 1 }, 'Sea state one higher']]) {
    if (sensitivity.length >= E.sens || (/front/.test(assumption) && !(ctx.base.area.features || []).some(f => f.type === 'front'))) continue;
    const rs = yield* ev(rec.plan, 'extra', E.extra, mods), h = pscSum(rs, r => r.hvu) / rs.length;
    sensitivity.push({ assumption, text: `${words}: HVU survival ${pscPct(recH)} -> ${pscPct(onRec(h))} (change measured on ${E.extra} paired trials)`, hvu: onRec(h), base: recH, delta: h - hX, n: E.extra });
  }
  // alternatives: other confirmed finalists, labelled by character
  const alternatives = finals.filter(f => f !== rec && f.crs && pscPlanKey(f.plan) !== pscPlanKey(rec.plan)).slice(0, 2).map(f => ({ label: pscCharacter(ctx, f.plan, rec.plan) || f.label, plan: f.plan, assessment: pscAssessmentOf(f.crs) }));
  /* with one finalist (Quick) there is no confirmed alternative: offer the best distinct searched candidate (not the current plan), on its search
     trials only (no extra trials), labelled as such */
  if (!alternatives.length) {
    const kR = pscPlanKey(rec.plan), kC = pscPlanKey(ctx.current), dist = feas.filter(f => pscPlanKey(f.plan) !== kR && pscPlanKey(f.plan) !== kC && f.rs && f.rs.length);
    const pick = dist.find(f => pscCharacter(ctx, f.plan, rec.plan)) || dist[0];
    if (pick) { const ch = pscCharacter(ctx, pick.plan, rec.plan); alternatives.push({ label: `Runner-up${ch ? ': ' + ch : ''} (search trials only)`, plan: pick.plan, assessment: pscAssessmentOf(pick.rs), searchOnly: true }); }
  }
  // full-physics cross-check (thorough): current and recommended on a few trials with the transmission-loss chain
  let fullCheck = null;
  if (E.full > 0 && !stop()) {
    phase = 'full physics';
    const a = yield* ev(ctx.current, 'full', E.full, null, 'full'), b = yield* ev(rec.plan, 'full', E.full, null, 'full');
    fullCheck = { n: E.full, current: pscSum(a, r => r.hvu) / E.full, recommended: pscSum(b, r => r.hvu) / E.full };
  }
  const headline = pscHeadline(elems, reasons, current, recA, kept);
  const n = E.confirm, dHv = recA.hvu.pSurvive - current.hvu.pSurvive;
  const confidence = `${n} confirmation trials per plan (fresh seeds, not those the choice was made on); HVU survival ${pscPct(recA.hvu.pSurvive)} (95 % ${pscPct(recA.hvu.lo)}-${pscPct(recA.hvu.hi)}) vs current ${pscPct(current.hvu.pSurvive)} (${pscPct(current.hvu.lo)}-${pscPct(current.hvu.hi)}). ${Math.abs(dHv) < 1.96 * Math.sqrt(Math.max(1e-6, (recA.hvu.pSurvive * (1 - recA.hvu.pSurvive) + current.hvu.pSurvive * (1 - current.hvu.pSurvive)) / n)) ? 'The difference is within sampling noise at this effort: run Thorough for a firmer answer.' : 'The difference is beyond sampling noise.'} Fast analytic acoustics${fullCheck ? `; full-physics cross-check on ${fullCheck.n} trials: current ${pscPct(fullCheck.current)}, recommended ${pscPct(fullCheck.recommended)}` : ''}.`;
  return {
    current, recommended: { plan: rec.plan, assessment: { ...recA, blindspots: residual } }, alternatives, headline, reasons: shown, residual, constraintCosts, sensitivity, confidence,
    trials: { search: E.search, confirm: E.confirm, ablate: E.ablate, extra: E.extra, full: E.full, candidates: tested.length, total: done }, runtimeMs: Math.round(pscNow() - t0), disclaimer: PSC_DISCLAIMER,
    problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: kept, reasonsCheck: { totalDeltaHvu: totalAb, sumDeltaHvu: reasons.reduce((a, r) => a + r.deltaHvu, 0), n: E.ablate }, fullCheck, stopped: !!stop(),
  };
}
// Elements where the recommended plan differs from the current one, each with the recommended plan reverted in just that element.
function pscDiffs(ctx, cur, rec) {
  const out = [];
  for (const u of rec.units) {
    const c = cur.units.find(q => q.id === u.id); if (!c) continue;
    const rev = f => { const p = pscClone(rec), v = p.units.find(q => q.id === u.id); f(v); return p; };
    if (u.station && c.station && (Math.abs(pscWrap(u.station.relBrgDeg - c.station.relBrgDeg)) >= 10 || Math.abs(u.station.rangeNm - c.station.rangeNm) >= 0.5)) out.push({ id: u.id, kind: 'station', label: 'station', from: c.station, to: u.station, name: u.name, revert: rev(v => { v.station = pscClone(c.station); }) });
    for (const s of u.sensors) {
      const cs = c.sensors.find(q => q.kind === s.kind); if (!cs) continue;
      if ((s.kind === 'vds' || s.kind === 'towed') && pscBandOf(s.depthM, ctx.layer0) !== pscBandOf(cs.depthM, ctx.layer0)) out.push({ id: u.id, kind: 'sensor', label: `${s.kind} depth`, sensor: s.kind, from: cs.depthM, to: s.depthM, name: u.name, revert: rev(v => { v.sensors.find(q => q.kind === s.kind).depthM = cs.depthM; }) });
    }
    const am = x => x.sensors.some(s => s.mode === 'active');
    if (am(u) !== am(c) && !u.helo) out.push({ id: u.id, kind: 'emcon', label: 'sonar mode', from: am(c) ? 'active' : 'passive', to: am(u) ? 'active' : 'passive', name: u.name, revert: rev(v => { v.sensors.forEach((s, i) => { const q = c.sensors.find(z => z.kind === s.kind); if (q) { s.mode = q.mode; s.freqHz = q.freqHz; } }); }) });
    if (u.helo && c.helo && (u.helo.pattern !== c.helo.pattern || (u.helo.pattern !== 'reserve' && u.helo.intervalMin !== c.helo.intervalMin))) out.push({ id: u.id, kind: 'helo', label: 'helicopter pattern', from: c.helo, to: u.helo, name: u.name, revert: rev(v => { v.helo = pscClone(c.helo); }) });
  }
  return out;
}
const PSC_HELO_WORDS = { 'dip-ahead': 'dips ahead of the HVU', 'dip-flank': 'dips on alternate flanks', 'buoy-barrier': 'lays a passive buoy line ahead, then dips ahead', reserve: 'stays on deck in reserve' };
function pscReasonText(el, dH, dE, cur) {
  const nums = `HVU survival ${pscPts(dH)}${Math.abs(dE) >= 0.005 ? `, escort losses ${dE >= 0 ? '-' : '+'}${Math.abs(dE).toFixed(2)} per transit` : ''}`;
  if (el.kind === 'station') {
    const k = pscSectorOf(el.to.relBrgDeg), sh = [k - 1, k, k + 1].reduce((a, i) => a + cur.sectors[(i + 12) % 12].attackShare, 0);
    return `${el.name} moves to ${pscRelWords(el.to.relBrgDeg)} at ${el.to.rangeNm} nm (was ${pscRelWords(el.from.relBrgDeg)} at ${el.from.rangeNm} nm): the 90-degree sector around its new station carried ${pscPct(sh)} of attacks on the current plan; ${nums}.`;
  }
  if (el.kind === 'sensor') return `${el.name} sets its ${el.sensor === 'vds' ? 'variable depth sonar' : 'towed array'} ${el.to > el.from ? 'deeper' : 'shallower'} (${el.from} -> ${el.to} m), ${el.to > el.from ? 'below' : 'above'} the layer${el.to > el.from ? ' where the submarine hides' : ''}; ${nums}.`;
  if (el.kind === 'emcon') return `${el.name} goes ${el.to} (was ${el.from})${el.to === 'active' ? ': echoes find a quiet submarine sooner, at the price of counter-detection' : ': stays covert, the submarine cannot range on its transmissions'}; ${nums}.`;
  return `${el.name} ${PSC_HELO_WORDS[el.to.pattern]}${el.to.pattern !== 'reserve' ? ` (one dip every ${el.to.intervalMin} min)` : ''} instead of ${el.from.pattern === 'reserve' ? 'waiting on deck for a contact' : PSC_HELO_WORDS[el.from.pattern]}; ${nums}.`;
}
// Imperative words for one change (headline).
function pscChangeWords(el) {
  if (el.kind === 'station') return `${el.name} to ${pscRelWords(el.to.relBrgDeg).replace(/^on the /, 'the ').replace(/^(ahead|astern)$/, 'a station $1')} at ${el.to.rangeNm} nm`;
  if (el.kind === 'sensor') return `${el.name} ${el.sensor === 'vds' ? 'VDS' : 'towed array'} ${el.to > el.from ? 'down' : 'up'} to ${el.to} m`;
  if (el.kind === 'emcon') return `${el.name} sonar ${el.to} (${el.from} in your setup${el.to === 'active' ? '; your Constraints allow active' : ''})`;
  return `${el.name} ${el.to.pattern === 'reserve' ? 'to deck reserve' : el.to.pattern}`;
}
function pscHeadline(elems, reasons, cur, rec, kept) {
  const nums = `HVU survival ${pscPct(cur.hvu.pSurvive)} -> ${pscPct(rec.hvu.pSurvive)}, expected escort losses ${cur.escorts.expectedLost.toFixed(2)} -> ${rec.escorts.expectedLost.toFixed(2)}`;
  if (kept || !elems.length) return `Keep the current disposition: no tested change did better on fresh trials (HVU survival ${pscPct(rec.hvu.pSurvive)}).`;
  const eff = el => { const r = reasons.find(q => q.element === el.label && q.unitIds[0] === el.id); return r ? r.deltaHvu + 0.01 * r.deltaEscort : -1; };
  const order = elems.slice().sort((a, b) => eff(b) - eff(a)), words = order.slice(0, 3).map(pscChangeWords);
  return `Recommended: ${words.join('; ')}${order.length > 3 ? ` (+${order.length - 3} more changes)` : ''}. ${nums}.`;
}
function pscCharacter(ctx, plan, rec) {
  const st = plan.units.filter(u => u.station), mr = st.length ? st.reduce((a, u) => a + u.station.rangeNm, 0) / st.length : 0, rs = rec.units.filter(u => u.station), rr = rs.length ? rs.reduce((a, u) => a + u.station.rangeNm, 0) / rs.length : 0;
  const act = plan.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')), ract = rec.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active'));
  if (act !== ract) return act ? 'active screen' : 'passive only';
  if (mr < rr - 0.8) return 'tight screen'; if (mr > rr + 0.8) return 'wide screen';
  return null;
}
// Binding constraints of a plan and variants that use the slack when each is relaxed.
function pscRelaxations(ctx, plan) {
  const P = ctx.problem, C = P.constraints, out = [], st = plan.units.filter(u => u.station);
  if (C.emcon === 'passive' && plan.units.some(u => u.sensors.some(s => pscCanActive(s.kind)))) {
    const p = pscClone(plan); for (const u of p.units) if (!u.helo) for (const s of u.sensors) if (pscCanActive(s.kind)) s.mode = 'active';
    out.push({ constraint: 'emcon', words: 'Allowing active sonar', plans: [pscAssignFreqs(p)], relaxProblem: { emcon: 'active-allowed' } });
  }
  const atMax = st.filter(u => u.station.rangeNm >= C.maxStationNm - 0.05);
  if (atMax.length) { const p = pscClone(plan); for (const u of p.units) if (u.station && u.station.rangeNm >= C.maxStationNm - 0.05) u.station.rangeNm = pscR1(C.maxStationNm + 3); out.push({ constraint: 'maxStationNm', words: `Allowing stations out to ${C.maxStationNm + 3} nm`, plans: [p] }); }
  let pair = null; for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) if (pscSep(st[i].station, st[j].station) < C.minSepNm + 0.6) pair = [st[i].id, st[j].id];
  if (pair) { const p = pscClone(plan), u = p.units.find(q => q.id === pair[1]), v = p.units.find(q => q.id === pair[0]); u.station = { ...v.station, rangeNm: pscR1(Math.max(0.5, v.station.rangeNm - 0.8)) }; out.push({ constraint: 'minSepNm', words: `Allowing ships closer than ${C.minSepNm} nm`, plans: [p] }); }
  const close = st.filter(u => u.station.rangeNm <= C.torpedoDefenceNm + 1e-6);
  if (close.length === 1 && st.length > 1) { const p = pscClone(plan), u = p.units.find(q => q.id === close[0].id); u.station.rangeNm = pscR1(Math.min(C.maxStationNm, C.torpedoDefenceNm + 2.5)); out.push({ constraint: 'torpedoDefenceNm', words: `Releasing the close escort from torpedo defence (${C.torpedoDefenceNm} nm)`, plans: [p] }); }
  const helos = plan.units.filter(u => u.helo);
  if (C.helo.available && helos.length > C.helo.maxAirborne) { const p = pscClone(plan); for (const u of p.units) if (u.helo && u.helo.pattern === 'reserve') u.helo.pattern = 'dip-flank'; out.push({ constraint: 'helo.maxAirborne', words: `Allowing ${helos.length} helicopters airborne`, plans: [p] }); }
  return out;
}

/** Assess the current disposition (synchronous). opts: { trials: {confirm}, onProgress, shouldStop }. */
export function pscAssess(state, problem, opts = {}) { const g = pscRunGen(state, problem, { ...opts, assessOnly: true }); let r = g.next(); while (!r.done) r = g.next(); return r.value; }
/** Optimise (synchronous): Result per the contract. opts: { onProgress({phase, done, total, best}), shouldStop(), trials (overrides of PSC_EFFORT) }. */
export function pscOptimise(state, problem, opts = {}) { const g = pscRunGen(state, problem, opts); let r = g.next(); while (!r.done) r = g.next(); return r.value; }

// ---------------- apply and brief ----------------
/**
 * Apply a plan to the Scenario units (pure: new objects; the UI does undo). Escorts are placed on their station relative to the HVU and the
 * transit course, steer the HVU's course and speed, and (when the HVU has waypoints) get waypoints offset from the HVU's route leg by leg, so
 * they keep station along it; the station is also recorded on the unit (station: {relBrgDeg, rangeNm}). Sonar depth and frequency are set on
 * the unit's own sonar when it is the planned sensor; the screen mode is recorded (screen: {mode}); helicopters record their pattern (heloPlan).
 * Returns { platforms, orders: [{ id, course, speed, station }], notes: [text] }.
 */
export function pscApplyPlan(state, plan) {
  if (pscMis(plan)) return pscMis(plan).applyPlan(state, plan);
  const P = (state.platforms || []).map(p => pscClone(p)), notes = [], orders = [];
  const prob = state.planner && state.planner.problem && state.planner.problem.transit ? state.planner.problem : null;
  const h = P.find(p => plan.hvuId ? p.id === plan.hvuId : state.planner && p.id === state.planner.hvuId) || pscHvuOf({ ...state, platforms: P }, null);
  if (!h) return { platforms: P, orders, notes: ['no HVU: plan not applied'] };
  const course = Number.isFinite(plan.courseDeg) ? plan.courseDeg : prob ? prob.transit.courseDeg : pscRouteCourse(h), speed = Number.isFinite(h.order && h.order.speed) ? h.order.speed : h.speed;
  const off = (x, y, c, s) => ({ x: x + s.rangeNm * ENG_NM * Math.sin((c + s.relBrgDeg) * PSC_DEG), y: y + s.rangeNm * ENG_NM * Math.cos((c + s.relBrgDeg) * PSC_DEG) });
  for (const u of plan.units) {
    const p = P.find(q => q.id === u.id); if (!p) { notes.push(`${u.name || u.id}: not in the scenario; skipped`); continue; }
    if (u.station) {
      const q = off(h.x, h.y, course, u.station); p.x = q.x; p.y = q.y; p.course = course; p.speed = speed; if (p.order) p.order = { ...p.order, course, speed };
      p.station = { relBrgDeg: u.station.relBrgDeg, rangeNm: u.station.rangeNm };
      if (Array.isArray(h.waypoints) && h.waypoints.length) {
        let px = h.x, py = h.y; p.waypoints = h.waypoints.map(w => { const c = pscBearing(px, py, w.x, w.y), r = off(w.x, w.y, c, u.station); px = w.x; py = w.y; return { ...w, x: r.x, y: r.y }; });
        notes.push(`${p.name || p.id}: station ${pscRelWords(u.station.relBrgDeg)} ${u.station.rangeNm} nm, waypoints follow the HVU's route`);
      } else { delete p.waypoints; notes.push(`${p.name || p.id}: station ${pscRelWords(u.station.relBrgDeg)} ${u.station.rangeNm} nm`); }
      orders.push({ id: p.id, course, speed, station: p.station });
    }
    const pm = { vds: 'vds', towed: 'towed', hull: 'hullLF', dip: 'dipping' };
    for (const s of u.sensors) if (p.sonar && p.sonar.preset === pm[s.kind]) { if (s.kind !== 'hull' && s.kind !== 'dip') p.sonar.depth = s.depthM; p.sonar.f = s.freqHz; }
    if (!u.helo) { const m = u.sensors.some(s => s.mode === 'active') ? 'active' : 'passive'; p.screen = { mode: m }; }
    if (u.helo) { p.heloPlan = { pattern: u.helo.pattern, intervalMin: u.helo.intervalMin }; notes.push(`${p.name || p.id}: ${PSC_HELO_WORDS[u.helo.pattern]}${u.helo.pattern !== 'reserve' ? `, one dip every ${u.helo.intervalMin} min` : ''}`); }
  }
  return { platforms: P, orders, notes };
}
const pscStationWords = s => (s ? `${pscRelWords(s.relBrgDeg)}, ${String(Math.round(pscNorm(s.relBrgDeg))).padStart(3, '0')} rel, ${s.rangeNm} nm` : 'free');
const pscSensorWords = u => (u.helo ? `${PSC_HELO_WORDS[u.helo.pattern]}${u.helo.pattern !== 'reserve' ? ` (dip every ${u.helo.intervalMin} min)` : ''}` : u.sensors.map(s => `${s.kind} ${s.mode}${s.kind === 'hull' ? '' : ` ${s.depthM} m`}${s.mode === 'active' ? ` ${(s.freqHz / 1000).toFixed(2)} kHz` : ''}`).join(', '));
/** Concise Markdown brief of a Result. */
export function pscBriefText(res) {
  if (pscMis(res && res.problem)) return pscMis(res.problem).briefText(res);
  const c = res.current, r = res.recommended.assessment, L = [], ci = a => `${pscPct(a.hvu.pSurvive)} (95 % ${pscPct(a.hvu.lo)}-${pscPct(a.hvu.hi)})`;
  L.push('# Screen plan brief', '', '## BLUF', '', res.headline, '');
  L.push(`- HVU survival: recommended ${ci(r)} vs current ${ci(c)}`);
  L.push(`- Escorts: all survive ${pscPct(r.escorts.pAllSurvive)} vs ${pscPct(c.escorts.pAllSurvive)}; expected losses ${r.escorts.expectedLost.toFixed(2)} vs ${c.escorts.expectedLost.toFixed(2)}`);
  L.push(`- Risk: ${r.light.toUpperCase()} (current ${c.light.toUpperCase()}; green >= ${pscPct(PSC_LIGHT.green)}, red < ${pscPct(PSC_LIGHT.red)} HVU survival)`, '');
  L.push('## Recommended disposition', '', '| Unit | Station | Sensors | Why |', '|---|---|---|---|');
  const cp = res.currentPlan;
  for (const u of res.recommended.plan.units) { const c0 = cp && cp.units.find(q => q.id === u.id), same = c0 && pscPlanKey({ units: [c0] }) === pscPlanKey({ units: [u] }); const why = (res.reasons || []).filter(q => q.unitIds.includes(u.id)).map(q => `${q.kind} ${pscPts(q.deltaHvu)}`).join('; ') || (same ? 'unchanged' : 'changed; effect not separated at this effort'); L.push(`| ${u.name || u.id} | ${u.helo ? 'airborne / deck' : pscStationWords(u.station)} | ${pscSensorWords(u)} | ${why} |`); }
  L.push('', '## Why', ''); for (const q of res.reasons || []) L.push(`- ${q.text}`);
  L.push('', '## Residual risks', '');
  if (!(res.residual || []).length) L.push('- No concentrated blind spot in the confirmation trials.');
  for (const b of res.residual || []) L.push(`- ${b.kind === 'environment' ? '**UNMITIGABLE** ' : b.kind === 'needs-assets' ? '**Needs assets** ' : '**Closable** '}${b.detail || b.text}${b.fix ? ` Fix: ${b.fix}.` : ''}${b.evidence ? ` Evidence: ${b.evidence}` : ''}`);
  L.push('', "## Constraints' cost", ''); if (!(res.constraintCosts || []).length) L.push('- No binding constraint tested.'); for (const q of res.constraintCosts || []) L.push(`- ${q.text}`);
  L.push('', '## Sensitivity', ''); for (const q of res.sensitivity || []) L.push(`- ${q.text}`);
  const P = res.problem || {}, T = P.transit || {};
  L.push('', '## Assumptions', '', `- Transit ${String(Math.round(T.courseDeg || 0)).padStart(3, '0')} at ${T.speedKn} kn for ${T.durationH} h; threat ${((P.threat || {}).classes || []).join(', ')} x ${(P.threat || {}).count}, starting near the track (or the given sector).`,
    `- Per trial: layer depth +-${(P.uncertainty || {}).layerDepthM} m, front +-${(P.uncertainty || {}).frontNm} nm, sea state +-${(P.uncertainty || {}).seaState}; one encounter window per trial; the doctrine of the Engagement tab (SAU on POSSUB HIGH, helicopter prosecution, evasion).`,
    `- ${res.confidence}`, `- Trials: ${res.trials.search} per candidate in the search (${res.trials.candidates} candidates), ${res.trials.confirm} per plan in confirmation; ${Math.round(res.runtimeMs / 1000)} s.`);
  L.push('', '## Disclaimer', '', res.disclaimer || PSC_DISCLAIMER, '');
  return L.join('\n');
}
