// Planner v2, third mission: PROSECUTION (re-acquire, localise and kill a submarine from a datum). Pure, DOM-free (Node, planner worker, page).
// Registered in sim/plannerScreen.js PSC_MISSIONS.prosecute, so the psc* entry points and the worker's psc-* messages serve it when the Problem has
// mission: 'prosecute'. Same machinery as the screen and the barrier: every candidate prosecution (a Plan) is judged by SEEDED ENGAGEMENT RUNS of
// the user's own scenario with common random numbers, three disjoint seed sets (search / confirm / extra), a status-quo guard, ablation reasons,
// blind-spot classes (closable / needs-assets / environment), constraint costs and sensitivity.
// OBJECTIVE (lexicographic): P(the submarine is killed within the time limit); then P(it is re-acquired, held at POSSUB HIGH or better, within
// reacqMin minutes); then fewer ships lost (the HVU counts double). Re-acquisition is the second measure because it is the first link of the
// kill chain, it separates plans when kills are rare (short time limits, quiet boats), and it is what the commander can act on next; escort
// losses come only from counter-fire and are near zero in most trials, so they stay as the tie-break and on the card.
// DATUM: a reported position {x, y} with a time late (min) and an error radius (nm), and perhaps the submarine's last known course. Blind spots
// are ESCAPE SECTORS (8 x 45 deg true bearings from the datum) x the depth band the submarine was in when the trial ended without a kill.
// TWO WAYS TO SEARCH: 'doctrine' (the Engagement doctrine as in the built-in 'datum' demo: the datum is in blue's picture at T+0, the search and
// attack unit forms at once and searches the datum, the helicopter lays buoys and dips there) and 'planned' (no datum in the picture: ships fly
// the planned search patterns about the datum, the helicopter flies its planned dips, pre-laid buoys listen; the SAU forms on the first POSSUB HIGH
// and from then on the doctrine prosecutes). The CURRENT plan is the doctrine search with the Scenario's sonar settings.
// MODEL LIMITS [placeholder assumptions, stated in the brief]: one submarine per trial, placed uniformly in the error circle and moved along its
// escape heading for the time late; it then heads for a goal beyond the escape ring with the red 'transit' doctrine (engageDoctrine edRedTransit:
// evades torpedoes and close active sonar, counter-fires at a prosecuting escort) or, when the threat may attack an HVU, uses the approach
// doctrine. Pre-laid sonobuoys are in the water at T+0. A trial ends at a kill, when the boat is beyond the escape ring, or at the time limit.
import { efsScenarioFromState } from './engageFromScenario.js';
import { engCreateWorld, engStep } from './engage.js';
import { ENG_NM, ENG_SENSORS } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { terrainDepth } from './area.js';
import { sonarFromPreset } from './sensors.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { plnWilson } from './plannerEval.js';
import { PSC_MISSIONS, PSC_SEA_WIND, PSC_LIGHT, PSC_DISCLAIMER, PSC_BANDS, pscBandOf, pscDepthBand, pscBandDepth, pscCanActive, pscAssignFreqs, pscPct, pscPts } from './plannerScreen.js';

export const PPR_ROLES = ['lead', 'support', 'screen'];
export const PPR_PATTERNS = ['expanding-square', 'sector', 'ring'];
export const PPR_HELO_PATTERNS = ['dip-datum', 'dip-ring', 'reserve'];
export const PPR_EVASION = ['quiet', 'deep', 'fast', 'mixed'];
// Evasion profiles of the submarine [placeholder]: speed (kn) and depth (m) ranges. Quiet = slow and near the layer; deep = well below the layer
// at moderate speed; fast = a noisy sprint shallow enough to keep its sonar useful.
export const PPR_PROFILE = { quiet: { kn: [3, 5], depthM: [80, 150] }, deep: { kn: [5, 8], depthM: [200, 280] }, fast: { kn: [10, 14], depthM: [60, 120] } };
// Search speeds (kn) and pattern sizes [placeholder]: search patterns are flown at 10 kn by default; a ring has 8 points; an expanding square has
// 9 legs; a sector search three 60 deg wedges.
export const PPR_SEARCH_KN = 10;
const PPR_RING_PTS = 8, PPR_SQUARE_LEGS = 9;
// Trial counts per effort (same keys as the screen's PSC_EFFORT). A prosecution trial simulates up to the time limit and ends early at a kill or
// an escape; about 0.2-0.4 s in Node on the demo with fast acoustics: Quick about 10-20 s, Balanced about 30-60 s, Thorough a few minutes.
export const PPR_EFFORT = {
  quick: { search: 3, searchBudget: 27, confirm: 8, ablate: 4, extra: 2, full: 0, finalists: 1, reasons: 3, sens: 2 },
  balanced: { search: 6, searchBudget: 72, confirm: 20, ablate: 8, extra: 5, full: 0, finalists: 2, reasons: 4, sens: 3 },
  thorough: { search: 8, searchBudget: 200, confirm: 40, ablate: 12, extra: 10, full: 0, finalists: 3, reasons: 6, sens: 5 },
};
const PPR_DEG = Math.PI / 180;
const pprNorm = b => ((b % 360) + 360) % 360;
const pprClone = o => JSON.parse(JSON.stringify(o));
const pprR1 = v => Math.round(v * 10) / 10;
const pprFin = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const pprClampN = (v, lo, hi, d) => Math.min(hi, Math.max(lo, pprFin(v, d)));
const pprBearing = (x0, y0, x1, y1) => pprNorm(Math.atan2(x1 - x0, y1 - y0) / PPR_DEG);
const pprNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pprSum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
const pprAt = (D, brg, nm) => ({ x: D.x + nm * ENG_NM * Math.sin(brg * PPR_DEG), y: D.y + nm * ENG_NM * Math.cos(brg * PPR_DEG) });
const PPR_COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Compass word of a bearing: 'north-east'. */
export const pprCompass = b => PPR_COMPASS[Math.round(pprNorm(b) / 45) % 8];
/** Escape sector index (0-7, 45 deg each, sector 0 = 337.5-022.5 = north) of a true bearing. */
export const pprSectorOf = b => Math.round(pprNorm(b) / 45) % 8;
const pprB3 = b => String(Math.round(pprNorm(b)) % 360).padStart(3, '0');
const pprSectorWords = k => `to the ${PPR_COMPASS[k]} (${pprB3(k * 45 - 22.5)}-${pprB3(k * 45 + 22.5)})`;
/** Furthest-on radius (nm) of the datum at T+0 for a speed (kn): error radius plus speed x time late. */
export const pprFurthestOn = (datum, kn) => datum.errorNm + kn * datum.timeLateMin / 60;

// ---------------- problem ----------------
const pprForceOf = P => P.filter(p => p.side === 'blue' && ((p.kind === 'surface' && p.cls !== 'merchant') || p.kind === 'helicopter' || p.kind === 'fixedwing') && !p.prosecuteBuoy && !p.barrierBuoy);
const pprHvuOf = (P, id) => P.find(p => p.id === id && p.side === 'blue' && p.kind === 'surface') || null;
/** Default datum from the scenario: the first red submarine's position (the reported position), 30 min late, 3 nm error, course unknown. */
export function pprDefaultDatum(state) {
  const P = (state && state.platforms) || [], s = P.find(p => p.side === 'red' && p.kind === 'submarine'), F = pprForceOf(P).filter(p => p.kind === 'surface');
  const c = F.length ? { x: F.reduce((a, p) => a + p.x, 0) / F.length, y: F.reduce((a, p) => a + p.y, 0) / F.length } : { x: 0, y: 0 };
  const q = s ? { x: s.x, y: s.y } : { x: c.x, y: c.y + 10 * ENG_NM };
  return { x: Math.round(q.x / 10) * 10, y: Math.round(q.y / 10) * 10, timeLateMin: 30, errorNm: 3, courseDeg: null, source: s ? 'scenario' : 'auto' };
}
/** Default prosecution Problem from the app state. */
export function pprDefaultProblem(state) {
  const P = (state && state.platforms) || [], subs = P.filter(p => p.side === 'red' && p.kind === 'submarine');
  const cls = [...new Set(subs.map(p => p.cls).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine'))], hvu = P.find(p => p.side === 'blue' && p.kind === 'surface' && p.cls === 'merchant');
  return {
    mission: 'prosecute', hvuId: hvu ? hvu.id : null, forceIds: pprForceOf(P).map(p => p.id), datum: pprDefaultDatum(state), roles: {},
    timeLimitH: 3, reacqMin: 60,
    constraints: { emcon: 'active-allowed', minSepNm: 1, minStandoffNm: 8, helo: { available: true, maxAirborne: 1 }, buoys: { available: true, max: 8 }, weapons: { ships: true, helos: true }, attack: 'planner' },
    threat: { classes: cls.length ? cls : ['submarineDiesel'], count: 1, evasion: 'mixed', intent: hvu ? 'mixed' : 'escape', escapeNm: 15 },
    uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1, spread: 'wide' },
    effort: 'balanced', seed: 1,
  };
}
/** Validated copy of a prosecution Problem: { problem, warnings }. */
export function pprValidateProblem(p, state = null) {
  const d = pprDefaultProblem(state || { platforms: [] }), s = p && typeof p === 'object' ? p : {}, w = [];
  const c = s.constraints || {}, dc = d.constraints, th = s.threat || {}, u = s.uncertainty || {}, D0 = s.datum && typeof s.datum === 'object' ? s.datum : {};
  const okXY = Number.isFinite(+D0.x) && Number.isFinite(+D0.y) && D0.x !== null && D0.y !== null;
  if (s.datum && !okXY) w.push('datum position missing; using the scenario\'s submarine position');
  const cd = D0.courseDeg === null || D0.courseDeg === undefined || D0.courseDeg === '' || !Number.isFinite(+D0.courseDeg) ? null : Math.round(pprNorm(+D0.courseDeg));
  const datum = { x: okXY ? +D0.x : d.datum.x, y: okXY ? +D0.y : d.datum.y, timeLateMin: pprClampN(D0.timeLateMin, 0, 720, 30), errorNm: pprClampN(D0.errorNm, 0.2, 30, 3), courseDeg: cd, source: ['scenario', 'user', 'auto', 'map'].includes(D0.source) ? D0.source : 'user' };
  const roles = {}; for (const [k, v] of Object.entries(s.roles && typeof s.roles === 'object' ? s.roles : {})) if (PPR_ROLES.includes(v)) roles[String(k)] = v;
  const out = {
    mission: 'prosecute', hvuId: s.hvuId ? String(s.hvuId) : null, forceIds: Array.isArray(s.forceIds) ? s.forceIds.map(String) : d.forceIds, datum, roles,
    timeLimitH: pprClampN(s.timeLimitH, 0.5, 12, 3), reacqMin: Math.round(pprClampN(s.reacqMin, 10, 600, 60)),
    constraints: { emcon: c.emcon === 'passive' ? 'passive' : 'active-allowed', minSepNm: pprClampN(c.minSepNm, 0.2, 10, dc.minSepNm), minStandoffNm: pprClampN(c.minStandoffNm, 0, 40, dc.minStandoffNm),
      helo: { available: !(c.helo && c.helo.available === false), maxAirborne: Math.round(pprClampN(c.helo && c.helo.maxAirborne, 0, 8, 1)) },
      buoys: { available: !(c.buoys && c.buoys.available === false), max: Math.round(pprClampN(c.buoys && c.buoys.max, 0, 16, 8)) },
      weapons: { ships: !(c.weapons && c.weapons.ships === false), helos: !(c.weapons && c.weapons.helos === false) },
      attack: ['planner', 'probable', 'certain'].includes(c.attack) ? c.attack : 'planner' },
    threat: { classes: (Array.isArray(th.classes) ? th.classes : []).filter(k => PLATFORM_CLASSES[k] && PLATFORM_CLASSES[k].kind === 'submarine'), count: 1,
      evasion: PPR_EVASION.includes(th.evasion) ? th.evasion : 'mixed', intent: ['escape', 'attack', 'mixed'].includes(th.intent) ? th.intent : d.threat.intent, escapeNm: pprClampN(th.escapeNm, 3, 60, 15) },
    uncertainty: { layerDepthM: pprClampN(u.layerDepthM, 0, 200, 20), frontNm: pprClampN(u.frontNm, 0, 30, 3), seaState: Math.round(pprClampN(u.seaState, 0, 3, 1)), spread: u.spread === 'narrow' ? 'narrow' : 'wide' },
    effort: PPR_EFFORT[s.effort] ? s.effort : 'balanced', seed: Math.round(pprFin(s.seed, 1)) >>> 0,
  };
  if (th.count !== undefined && +th.count !== 1) w.push('prosecution models one submarine per trial; threat count set to 1');
  if (!out.threat.classes.length) { out.threat.classes = d.threat.classes; if (Array.isArray(th.classes) && th.classes.length) w.push('threat classes not recognised; using the scenario\'s submarine classes'); }
  if (out.threat.escapeNm <= out.datum.errorNm + 1) { out.threat.escapeNm = pprR1(out.datum.errorNm + 5); w.push(`escape ring must lie outside the error circle; set to ${out.threat.escapeNm} nm`); }
  if (!out.constraints.weapons.ships && !out.constraints.weapons.helos) w.push('no weapons available: the submarine cannot be killed, only re-acquired');
  if (state) {
    const P = state.platforms || [], ok = new Set(pprForceOf(P).map(q => q.id));
    const bad = out.forceIds.filter(id => !ok.has(id));
    if (bad.length) { w.push(`force units ignored (not blue warships or aircraft): ${bad.join(', ')}`); out.forceIds = out.forceIds.filter(id => ok.has(id)); }
    if (!out.forceIds.some(id => P.some(q => q.id === id && q.kind === 'surface'))) w.push('no blue warship in the force: a prosecution needs at least one');
    if (out.hvuId && !pprHvuOf(P, out.hvuId)) { w.push(`HVU ${out.hvuId} not found among the blue ships; no HVU`); out.hvuId = null; }
    if (out.hvuId && out.forceIds.includes(out.hvuId)) out.forceIds = out.forceIds.filter(id => id !== out.hvuId);
  }
  if (!out.hvuId) { if (out.threat.intent !== 'escape' && th.intent) w.push('no HVU: the submarine can only escape'); out.threat.intent = 'escape'; for (const k of Object.keys(out.roles)) if (out.roles[k] === 'screen') { delete out.roles[k]; w.push(`${k}: no HVU to screen; role left to the planner`); } }
  return { problem: out, warnings: w };
}

// ---------------- context and plans ----------------
/** Context: the base engagement scenario (blue = the force and the HVU if any), datum, layer, sea state and the current plan. */
export function pprContext(state, problem) {
  const keep = new Set(problem.forceIds.concat(problem.hvuId ? [problem.hvuId] : [])), P0 = state.platforms || [];
  const st = { ...state, planner: { ...(state.planner && typeof state.planner === 'object' ? state.planner : {}), hvuId: problem.hvuId, barrier: null, area: null, prosecute: null } };
  st.platforms = P0.filter(p => (p.side !== 'blue' || keep.has(p.id) || (p.kind === 'buoy' && !p.prosecuteBuoy && !p.barrierBuoy)) && !(p.side === 'blue' && p.cls === 'merchant' && p.id !== problem.hvuId));
  if (!st.platforms.some(p => p.side === 'red' && p.kind === 'submarine')) st.platforms.push({ id: 'ppr_sub', name: 'Submarine', side: 'red', kind: 'submarine', cls: problem.threat.classes[0], x: problem.datum.x, y: problem.datum.y, z: 100, course: 0, speed: 2 });
  const r = efsScenarioFromState(st, { name: 'Prosecution trial', noThreats: true });
  if (r.errors.length) throw new Error('planner: the scenario cannot be played out: ' + r.errors.join('; '));
  const base = r.scenario, escorts = base.platforms.filter(p => p.side === 'blue' && p.role === 'escort'), helos = base.platforms.filter(p => p.side === 'blue' && p.role === 'helo');
  if (!escorts.length) throw new Error('planner: the prosecution needs at least one blue warship in the force');
  const O = state.ocean || {}, layer0 = Number.isFinite(O.mixedLayerDepth) && O.mixedLayerDepth > 0 ? O.mixedLayerDepth : 60;
  const wind0 = state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6;
  let ss0 = 0; PSC_SEA_WIND.forEach((v, i) => { if (Math.abs(v - wind0) < Math.abs(PSC_SEA_WIND[ss0] - wind0)) ss0 = i; });
  const D = problem.datum, cen = { x: escorts.reduce((a, p) => a + p.x, 0) / escorts.length, y: escorts.reduce((a, p) => a + p.y, 0) / escorts.length };
  const hvu = base.platforms.find(p => p.role === 'hvu') || null;
  const ctx = { state: st, problem, base, D, hvu, awayDeg: pprBearing(cen.x, cen.y, D.x, D.y), warnings: r.warnings.filter(t => !/high-value unit/.test(t)), escorts, helos, layer0, ss0,
    names: Object.fromEntries(base.platforms.map(p => [p.id, p.name])), src: Object.fromEntries(P0.map(p => [p.id, p])) };
  ctx.current = pprPlanFromState(state, problem, ctx);
  return ctx;
}
const pprPatOk = q => !!(q && PPR_PATTERNS.includes(q.kind) && [q.sizeNm, q.rotDeg, q.speedKn].every(Number.isFinite));
/**
 * The CURRENT prosecution as a Plan. A ship that carries a prosecution pattern recorded by a previous pprApplyPlan keeps it (search 'planned');
 * otherwise the plan is the Engagement doctrine search ('doctrine'), with the Scenario's sonar settings, release at the doctrine's PROBSUB, no
 * pre-laid buoys (Planner-laid prosecution buoys in the Scenario become the plan's ring).
 */
export function pprPlanFromState(state, problem, ctx0 = null) {
  const ctx = ctx0 || pprContext(state, problem), P = state.platforms || [], units = [];
  let planned = false;
  for (const e of ctx.escorts) {
    const p = P.find(q => q.id === e.id) || e, pp = p.prosecutePlan && (p.prosecutePlan.role === 'screen' || pprPatOk(p.prosecutePlan.pattern)) ? p.prosecutePlan : null;
    const mode = pp && p.screen && p.screen.mode === 'active' && problem.constraints.emcon !== 'passive' ? 'active' : 'passive';
    const sensors = e.sensors.map(k => {
      const def = ENG_SENSORS[k], son = p.sonar && p.sonar.preset && ({ hullLF: 'hull', vds: 'vds', towed: 'towed' })[p.sonar.preset] === k ? p.sonar : null;
      return { kind: k, mode: pscCanActive(k) ? mode : 'passive', depthM: k === 'hull' ? def.depth : Math.round(son && Number.isFinite(son.depth) ? son.depth : def.depth), freqHz: Math.round(son && Number.isFinite(son.f) ? son.f : def.f) };
    });
    if (pp && pp.role !== 'screen') planned = true;
    const role = pp ? pp.role : (units.some(q => q.role === 'lead') ? 'support' : 'lead'), screen = role === 'screen' && ctx.hvu;
    units.push({ id: e.id, name: e.name, role: screen ? 'screen' : role === 'screen' ? 'support' : role, pattern: pp && !screen && pprPatOk(pp.pattern) ? pprClone(pp.pattern) : null, station: screen && pp.station ? pprClone(pp.station) : screen ? { relBrgDeg: 0, rangeNm: 3 } : null, sensors, helo: null });
  }
  for (const e of ctx.helos) {
    const p = P.find(q => q.id === e.id) || e, hp = p.heloPlan && PPR_HELO_PATTERNS.includes(p.heloPlan.pattern) && p.heloPlan.pattern !== 'reserve' && problem.constraints.helo.available ? p.heloPlan : null;
    units.push({ id: e.id, name: e.name, role: 'support', pattern: null, station: null, sensors: [{ kind: 'dip', mode: problem.constraints.emcon === 'passive' ? 'passive' : 'active', depthM: 150, freqHz: ENG_SENSORS.dip.f }],
      helo: hp ? { pattern: hp.pattern, radiusNm: pprClampN(hp.radiusNm, 0.5, 30, 3), intervalMin: pprClampN(hp.intervalMin, 5, 120, 20) } : { pattern: 'reserve', radiusNm: 3, intervalMin: 20 } });
  }
  const bb = P.filter(q => q.prosecuteBuoy && q.kind === 'buoy'), D = problem.datum;
  let buoys = null;
  if (bb.length) buoys = { n: bb.length, radiusNm: pprR1(bb.reduce((a, q) => a + Math.hypot(q.x - D.x, q.y - D.y), 0) / bb.length / ENG_NM), type: bb.some(q => q.sonar && (q.sonar.SL || 0) > 0) ? 'buoyA' : 'buoyP' };
  const hp0 = ctx.hvu ? P.find(q => q.id === ctx.hvu.id) : null;
  return { mission: 'prosecute', datum: pprClone(D), search: planned ? 'planned' : 'doctrine', attack: problem.constraints.attack === 'probable' ? 'probable' : 'certain', units, buoys, hvu: ctx.hvu ? { open: !!(hp0 && hp0.prosecuteOpen) } : null };
}
/** Search pattern of a ship as a closed loop of map points {x, y, speedKn} about the datum (q: { kind, sizeNm, rotDeg, speedKn }). */
export function pprPatternPoints(D, q) {
  const v = q.speedKn || PPR_SEARCH_KN, out = [], R = q.sizeNm;
  if (q.kind === 'ring') { for (let k = 0; k < PPR_RING_PTS; k++) out.push(pprAt(D, q.rotDeg + k * 360 / PPR_RING_PTS, R)); }
  else if (q.kind === 'sector') { for (let k = 0; k < 3; k++) { out.push({ x: D.x, y: D.y }); out.push(pprAt(D, q.rotDeg + k * 120, R)); out.push(pprAt(D, q.rotDeg + k * 120 + 60, R)); } }
  else {
    /* expanding square: legs of sizeNm/3, 1,1,2,2,3,3,4,4 units, turning right, starting at the datum, then back to it */
    const leg = R / 3; let x = D.x, y = D.y, b = q.rotDeg; out.push({ x, y });
    for (let k = 0; k < PPR_SQUARE_LEGS - 1; k++) { const n = Math.floor(k / 2) + 1; x += n * leg * ENG_NM * Math.sin(b * PPR_DEG); y += n * leg * ENG_NM * Math.cos(b * PPR_DEG); out.push({ x, y }); b += 90; }
  }
  return out.map(p => ({ x: p.x, y: p.y, speedKn: v }));
}
export const pprDipPoints = (D, h) => (h.pattern === 'dip-ring' ? Array.from({ length: 6 }, (_, k) => pprAt(D, k * 60, h.radiusNm)) : [{ x: D.x, y: D.y }, pprAt(D, 0, h.radiusNm), { x: D.x, y: D.y }, pprAt(D, 90, h.radiusNm), { x: D.x, y: D.y }, pprAt(D, 180, h.radiusNm), { x: D.x, y: D.y }, pprAt(D, 270, h.radiusNm)]);
export const pprBuoyPoints = (D, b) => Array.from({ length: b.n }, (_, i) => pprAt(D, i * 360 / b.n, b.radiusNm));
/** Pattern centre-ish point of a unit (datum for patterns, start corner for nothing): used for separation checks at the start of the patterns. */
const pprStart = (D, u) => (u.pattern ? pprPatternPoints(D, u.pattern)[1] : null);
/** Constraint violations of a plan: [text]. */
export function pprCheckPlan(plan, problem) {
  const C = problem.constraints, out = [], D = problem.datum, sh = plan.units.filter(u => !u.helo);
  if (plan.search === 'planned') {
    const st = sh.filter(u => u.pattern);
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = pprStart(D, st[i]), b = pprStart(D, st[j]); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm * ENG_NM - 1) out.push(`${st[i].name || st[i].id} and ${st[j].name || st[j].id} start their patterns closer than ${C.minSepNm} nm`); }
  }
  if (sh.some(u => u.role === 'screen') && !plan.hvu) out.push('a screen role needs an HVU');
  if (C.emcon === 'passive' && (sh.some(u => u.sensors.some(s => s.mode === 'active')) || (plan.buoys && plan.buoys.type === 'buoyA'))) out.push('active sonar planned under passive emission control');
  if (plan.units.filter(u => u.helo && u.helo.pattern !== 'reserve').length > (C.helo.available ? C.helo.maxAirborne : 0)) out.push('more helicopters searching than allowed airborne');
  if (plan.buoys && (!C.buoys.available || plan.buoys.n > C.buoys.max)) out.push(C.buoys.available ? `more than ${C.buoys.max} sonobuoys` : 'sonobuoys not available');
  if (C.attack !== 'planner' && plan.attack !== C.attack) out.push(`weapon release fixed at ${C.attack === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'}`);
  if (plan.hvu && !plan.hvu.open && problem._hvuNm !== undefined && problem._hvuNm < C.minStandoffNm) out.push(`the HVU starts ${pprR1(problem._hvuNm)} nm from the datum (standoff ${C.minStandoffNm} nm) and must open it`);
  return out;
}
/** Nearest plan that meets the constraints. */
export function pprRepairPlan(plan0, problem) {
  const C = problem.constraints, plan = pprClone(plan0), D = problem.datum;
  for (const u of plan.units) if (!u.helo && u.role === 'screen' && !plan.hvu) { u.role = 'support'; u.station = null; }
  if (plan.search === 'planned') {
    const st = plan.units.filter(u => !u.helo && u.pattern);
    for (let it = 0; it < 8; it++) {
      let moved = false;
      for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { const a = pprStart(D, st[i]), b = pprStart(D, st[j]); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm * ENG_NM - 1) { st[j].pattern.rotDeg = pprNorm(st[j].pattern.rotDeg + 90); moved = true; } }
      if (!moved) break;
    }
  }
  if (C.emcon === 'passive') { for (const u of plan.units) for (const s of u.sensors) s.mode = 'passive'; if (plan.buoys) plan.buoys.type = 'buoyP'; }
  let n = C.helo.available ? C.helo.maxAirborne : 0;
  for (const u of plan.units) if (u.helo && u.helo.pattern !== 'reserve') { if (n > 0) n--; else u.helo.pattern = 'reserve'; }
  if (plan.buoys) { if (!C.buoys.available || C.buoys.max < 1) plan.buoys = null; else plan.buoys.n = Math.max(3, Math.min(C.buoys.max, plan.buoys.n)); if (plan.buoys && C.buoys.max < 3) plan.buoys = null; }
  if (C.attack !== 'planner') plan.attack = C.attack;
  if (plan.hvu && problem._hvuNm !== undefined && problem._hvuNm < C.minStandoffNm) plan.hvu.open = true;
  pscAssignFreqs(plan);
  return plan;
}
const pprPlanKey = plan => JSON.stringify([plan.search, plan.attack, plan.hvu ? plan.hvu.open : 0, plan.units.map(u => [u.id, u.role, u.pattern ? [u.pattern.kind, u.pattern.sizeNm, u.pattern.rotDeg, u.pattern.speedKn] : 0, u.station ? [u.station.relBrgDeg, u.station.rangeNm] : 0, u.sensors.map(s => [s.mode, s.depthM, s.freqHz]), u.helo ? [u.helo.pattern, u.helo.radiusNm, u.helo.intervalMin] : 0]), plan.buoys ? [plan.buoys.n, plan.buoys.radiusNm, plan.buoys.type] : 0]);

// ---------------- trials ----------------
/** Trial i of seed set `set`: environment jitters and the submarine (class, profile, speed, depth, heading, position in the error circle, intent). */
export function pprTrialSpec(problem, set, i, layer0, ss0, awayDeg = 0, hasHvu = false) {
  const seed = hashSeed(`${problem.seed}|ppr|${set}|${i}`), rng = makeRng(seed), U = problem.uncertainty, T = problem.threat, D = problem.datum;
  const cls = T.classes[Math.floor(rng.next() * T.classes.length) % T.classes.length];
  const layer = Math.max(10, Math.round(layer0 + (2 * rng.next() - 1) * U.layerDepthM)), frontNm = (2 * rng.next() - 1) * U.frontNm;
  const ss = Math.max(0, Math.min(PSC_SEA_WIND.length - 1, ss0 + Math.round((2 * rng.next() - 1) * U.seaState)));
  const u0 = rng.next(), profile = T.evasion === 'mixed' ? ['quiet', 'deep', 'fast'][Math.min(2, Math.floor(u0 * 3))] : T.evasion, Pf = PPR_PROFILE[profile];
  const speedKn = pprR1(Pf.kn[0] + (Pf.kn[1] - Pf.kn[0]) * rng.next()), depthM = Math.round(Pf.depthM[0] + (Pf.depthM[1] - Pf.depthM[0]) * rng.next());
  const wide = U.spread !== 'narrow', h0 = rng.next(), headingDeg = Math.round(pprNorm(D.courseDeg !== null ? D.courseDeg + (2 * h0 - 1) * (wide ? 60 : 25) : wide ? 360 * h0 : awayDeg + (2 * h0 - 1) * 60));
  const er = Math.sqrt(rng.next()), eb = 360 * rng.next(), dB = pprR1(6 * (rng.next() - 0.5)), ui = rng.next();
  const attack = hasHvu && (T.intent === 'attack' || (T.intent === 'mixed' && ui < 0.5));
  return { set, i, seed, layer, frontNm, seaState: ss, windMS: PSC_SEA_WIND[ss], cls, profile, speedKn, depthM, headingDeg, errFrac: pprR1(er * 100) / 100, errBrg: Math.round(eb), dB, attack, endS: Math.round(problem.timeLimitH * 3600) };
}
const pprSensorsOv = u => { const o = {}; for (const s of u.sensors) o[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode }; return o; };
/** Submarine start (T+0) of a trial: { x, y } after the error offset and the time late along its heading (mods: lateDMin, errDNm, subKnD). */
export function pprSubStart(D, spec, mods = {}) {
  const err = Math.max(0.1, D.errorNm + (mods.errDNm || 0)), late = Math.max(0, D.timeLateMin + (mods.lateDMin || 0)), kn = Math.max(1, spec.speedKn + (mods.subKnD || 0));
  const e = pprAt(D, spec.errBrg, spec.errFrac * err), run = kn * late / 60;
  return { x: e.x + run * ENG_NM * Math.sin(spec.headingDeg * PPR_DEG), y: e.y + run * ENG_NM * Math.cos(spec.headingDeg * PPR_DEG), kn };
}
/** Engagement scenario of one trial (exported for tests). mods: { layerDM, seaStateD, frontDNm, subKnD, subDepthD, lateDMin, errDNm, relax, extra: [platforms] }. */
export function pprTrialScenario(ctx, plan, spec, mods = {}) {
  const S = pprClone(ctx.base), P = ctx.problem, C = P.constraints, D = P.datum, byId = Object.fromEntries(plan.units.map(u => [u.id, u]));
  const layer = spec.layer + (mods.layerDM || 0), wind = PSC_SEA_WIND[Math.min(PSC_SEA_WIND.length - 1, spec.seaState + (mods.seaStateD || 0))], front = spec.frontNm + (mods.frontDNm || 0);
  const silent = C.emcon === 'passive' && mods.relax !== 'emcon', bOk = C.buoys.available || mods.relax === 'buoys', planned = plan.search === 'planned';
  const wShips = C.weapons.ships || mods.relax === 'weapons', wHelos = C.weapons.helos || mods.relax === 'weapons';
  S.durationS = spec.endS;
  let nSau = 0;
  for (const p of S.platforms) {
    const u = byId[p.id]; if (p.side !== 'blue') continue;
    if (p.role === 'escort' && !wShips) p.weapons = { ...p.weapons, lwt: 0 };
    if (p.role === 'helo' && !wHelos) p.weapons = { ...p.weapons, lwt: 0 };
    if (!u) continue;
    if (p.role === 'escort') {
      const sensors = {}; for (const s of u.sensors) if (p.sensors.includes(s.kind)) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
      p.plan = { sensors, active: !silent && u.sensors.some(s => s.mode === 'active'), noActive: silent };
      delete p.station;
      if (u.role === 'screen' && u.station && S.convoy) { p.station = { brgRel: u.station.relBrgDeg, rangeNm: u.station.rangeNm }; delete p.waypoints; }
      else { nSau++; p.plan.sau = u.role === 'lead' ? 'lead' : 'support'; if (planned && u.pattern) { const pts = pprPatternPoints(D, u.pattern); p.plan.patrol = pts; delete p.waypoints; p.course = pprBearing(p.x, p.y, pts[0].x, pts[0].y); p.speedKn = Math.max(p.speedKn || 0, 16); } }
    } else if (p.role === 'helo') {
      p.plan = { sensors: {}, active: false, noActive: silent, helo: planned && u.helo && u.helo.pattern !== 'reserve' ? { pattern: 'dip-line', intervalMin: u.helo.intervalMin, points: pprDipPoints(D, u.helo) } : null };
      if (silent && p.buoys) p.buoys = { ...p.buoys, buoyA: 0 };
      if (!bOk) p.buoys = {};
    }
  }
  if (!C.helo.available && mods.relax !== 'helo') S.platforms = S.platforms.filter(p => p.role !== 'helo');
  if (S.convoy && plan.hvu && plan.hvu.open) S.convoy = { ...S.convoy, baseCourse: Math.round(pprBearing(D.x, D.y, ctx.hvu.x, ctx.hvu.y)) };
  const owner = (S.platforms.find(p => p.side === 'blue' && (p.role === 'helo' || p.role === 'mpa')) || S.platforms.find(p => p.side === 'blue' && p.role === 'escort')).id;
  const field = (S.buoyField || []).slice();
  if (plan.buoys && bOk) for (const q of pprBuoyPoints(D, plan.buoys)) field.push({ type: silent ? 'buoyP' : plan.buoys.type || 'buoyP', x: q.x, y: q.y, owner });
  S.buoyField = (silent ? field.map(b => ({ ...b, type: 'buoyP' })) : field).slice(0, 64);
  for (const x of mods.extra || []) S.platforms.push(x);
  // the submarine
  const subs0 = S.platforms.filter(p => p.side === 'red'); S.platforms = S.platforms.filter(p => p.side !== 'red');
  const src = subs0[0], C2 = PLATFORM_CLASSES[spec.cls], st0 = pprSubStart(D, spec, mods), LDB = { submarineDiesel: 110, submarineNuclear: 114 };
  const wd = terrainDepth(S.area, st0.x, st0.y), z = Math.max(20, Math.min(spec.depthM + (mods.subDepthD || 0), (C2 && C2.maxDepthM) || 300, wd - 30));
  const goal = pprAt(D, spec.headingDeg, P.threat.escapeNm + 10);
  const sub = { ...src, cls: spec.cls, placed: true, x: st0.x, y: st0.y, depthM: z, course: spec.headingDeg, speedKn: st0.kn, radiatedDB: (LDB[spec.cls] ?? src.radiatedDB ?? 112) + spec.dB, weapons: { hwt: 4, ...(src.weapons || {}) } };
  delete sub.transit; delete sub.waypoints;
  if (!(spec.attack && S.convoy)) sub.transit = { x: goal.x, y: goal.y, speedKn: st0.kn, depthM: z };
  S.platforms.push(sub);
  const late = Math.max(0, D.timeLateMin + (mods.lateDMin || 0)), err = Math.max(0.1, D.errorNm + (mods.errDNm || 0));
  S.script = planned ? [{ when: 'firstProbable', do: 'formSAU' }]
    : [{ at: 0, do: 'initialDatum', x: D.x, y: D.y, ageS: Math.round(late * 60), radiusNm: err, text: 'Reported submarine' }, { at: 0, do: 'formSAU' }];
  S.victory = { red: S.convoy ? 'hvuSunk' : 'anyShipSunk' };
  const dB = S.doctrine && S.doctrine.blue ? S.doctrine.blue : {};
  const attack = C.attack !== 'planner' && mods.relax !== 'attack' ? C.attack : plan.attack;
  S.doctrine = { ...(S.doctrine || {}), blue: { ...dB, sau: { ...(dB.sau || {}), size: Math.max(1, Math.min(4, nSau || 1)), searchTimeS: Math.round(spec.endS + 600) }, classify: { ...(dB.classify || {}), datumMaxAgeS: Math.round(spec.endS + late * 60 + 600) }, release: { ...(dB.release || {}), classification: attack === 'probable' ? 'probable' : 'certain' } } };
  S.env = { ...(S.env || {}), windMS: wind, layerDepthM: layer };
  S.ocean = { ...(S.ocean || {}), mixedLayerDepth: layer };
  const feats = (S.area.features || []).map(f => (f.type === 'front' && front ? { ...f, x: f.x + front * ENG_NM * Math.sin(((f.bearing || 0) + 90) * PPR_DEG), y: f.y + front * ENG_NM * Math.cos(((f.bearing || 0) + 90) * PPR_DEG) } : f));
  S.area = { ...S.area, features: feats }; S.ocean.features = feats;
  return S;
}
/**
 * Run one trial: { kill (1: submarine killed within the time limit), reacq (1: held at POSSUB HIGH or better within reacqMin), reacqMin (min, or
 * null), escLost, hvuLost, end: { brg (true bearing from the datum at the end), distNm, band, sector, away (1: beyond the escape ring) }, endS }.
 */
export function pprRunTrial(ctx, plan, spec, mods = {}, physics = 'fast') {
  if (physics === 'full') spec = { ...spec, layer: ctx.layer0, frontNm: 0 };
  const S = pprTrialScenario(ctx, plan, spec, mods), w = engCreateWorld(S, spec.seed, { physics, snapEvery: Infinity }), D = ctx.D, layer = spec.layer + (mods.layerDM || 0), P = ctx.problem;
  const sub = w.platforms.find(p => p.side === 'red'), ring = P.threat.escapeNm * ENG_NM;
  let detT = null;
  while (!w.outcome && w.t < S.durationS) {
    engStep(w, 30);
    if (detT === null) for (const c of w.pictures.blue.contacts) if (c.truthId === sub.id && c.state === 'held' && (c.cls === 'probable' || c.cls === 'certain')) { detT = w.t; break; }
    if (sub.alive && Math.hypot(sub.x - D.x, sub.y - D.y) > ring) break;
  }
  const dist = Math.hypot(sub.x - D.x, sub.y - D.y), brg = pprBearing(D.x, D.y, sub.x, sub.y);
  const esc = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p.role !== 'hvu');
  const rq = detT !== null && detT <= P.reacqMin * 60 ? 1 : 0;
  return { kill: sub.alive ? 0 : 1, reacq: rq, reacqMin: detT === null ? null : Math.round(detT / 60), escLost: esc.filter(p => !p.alive).length, hvuLost: w.hvu && !w.hvu.alive ? 1 : 0,
    end: { brg: Math.round(brg), distNm: pprR1(dist / ENG_NM), band: pscDepthBand(sub.z, layer), sector: pprSectorOf(brg), away: dist > ring ? 1 : 0 }, endS: Math.round(w.t) };
}

// ---------------- statistics ----------------
// Lexicographic key of a trial set: P(kill), P(re-acquired in time), -E[ships lost, HVU double].
const pprKey = rs => [pprSum(rs, r => r.kill) / rs.length, pprSum(rs, r => r.reacq) / rs.length, -pprSum(rs, r => r.escLost + 2 * r.hvuLost) / rs.length];
const pprBetter = (a, b, eps = 1e-9) => { for (let i = 0; i < a.length; i++) { if (a[i] > b[i] + eps) return true; if (a[i] < b[i] - eps) return false; } return false; };
/** Assessment of a set of trial results (prosecution shape; see docs/PLANNER_V2_PROSECUTE_UI.md). */
export function pprAssessmentOf(rs, problem) {
  const n = rs.length, kK = pprSum(rs, r => r.kill), kR = pprSum(rs, r => r.reacq), wk = plnWilson(kK, n), wr = plnWilson(kR, n), all0 = pprSum(rs, r => (r.escLost ? 0 : 1)), we = plnWilson(all0, n), pK = n ? kK / n : 0;
  const hv0 = pprSum(rs, r => (r.hvuLost ? 0 : 1)), wh = plnWilson(hv0, n), N = n || 1;
  const sectors = Array.from({ length: 8 }, (_, k) => {
    const L = rs.filter(r => r.end.sector === k), kill = L.filter(r => r.kill).length, got = L.length - kill;
    return { index: k, fromDeg: pprNorm(k * 45 - 22.5), toDeg: pprNorm(k * 45 + 22.5), trials: L.length, killed: kill, escaped: got, escapeShare: got / N, text: `${pprSectorWords(k)}: ${L.length ? `${got} of ${L.length} runs got away` : 'no runs'}` };
  });
  const depthBands = ['above layer', 'below layer', 'deep'].map(b => { const L = rs.filter(r => r.end.band === b), kill = L.filter(r => r.kill).length; return { band: b, trials: L.length, killed: kill, pKill: L.length ? kill / L.length : null, escapeShare: (L.length - kill) / N }; });
  const rq = rs.map(r => r.reacqMin).filter(v => Number.isFinite(v));
  const sample = [], step = Math.max(1, Math.ceil(n / 60));
  for (let i = 0; i < n; i += step) sample.push({ brg: rs[i].end.brg, distNm: rs[i].end.distNm, band: rs[i].end.band, killed: rs[i].kill, reacq: rs[i].reacq });
  return {
    mission: 'prosecute',
    measure: { key: 'kill', label: 'Submarine killed in time', p: pK, lo: wk.lo, hi: wk.hi, n },
    second: { key: 'reacquire', label: `Regained (POSSUB HIGH) within ${problem.reacqMin} min`, p: n ? kR / n : 0, lo: wr.lo, hi: wr.hi },
    escorts: { pAllSurvive: n ? all0 / n : 0, expectedLost: n ? pprSum(rs, r => r.escLost) / n : 0, lo: we.lo, hi: we.hi },
    hvu: problem.hvuId ? { pSurvive: n ? hv0 / n : 0, lo: wh.lo, hi: wh.hi, n } : null,
    light: pK >= PSC_LIGHT.green ? 'green' : pK < PSC_LIGHT.red ? 'red' : 'amber',
    sectors, depthBands, meanReacqMin: rq.length ? Math.round(rq.reduce((a, v) => a + v, 0) / rq.length) : null,
    blindspots: pprClusters(rs).map(c => ({ ...pprSpot(c), kind: 'closable', provisional: true, text: `${pprClusterWords(c)}: ${pscPct(c.share)} of runs get away there.`, fix: 'Run the planner to test whether a different prosecution closes it.' })),
    ends: sample,
  };
}
// Escape clusters: runs without a kill by (sector, depth band); greedy, a seed cell plus the neighbouring sectors (circular) of the same band.
export function pprClusters(rs) {
  const miss = rs.filter(r => !r.kill), n = miss.length, out = [];
  if (n < 2) return out;
  const cell = new Map(); for (const r of miss) { const k = `${r.end.sector}|${r.end.band}`; cell.set(k, (cell.get(k) || 0) + 1); }
  const used = new Set();
  for (let it = 0; it < 4; it++) {
    let best = null;
    for (const [k, c] of cell) if (!used.has(k) && (!best || c > best[1] || (c === best[1] && k < best[0]))) best = [k, c];
    if (!best) break;
    const [s0, band] = best[0].split('|'), s = +s0, ks = [best[0]];
    for (const d of [-1, 1]) { const k = `${(s + d + 8) % 8}|${band}`; if (!used.has(k) && !ks.includes(k) && cell.get(k) >= 0.5 * best[1]) ks.push(k); }
    const cnt = ks.reduce((a, k) => a + (cell.get(k) || 0), 0);
    if (cnt / n < 0.15 || cnt < 2) break;
    ks.forEach(k => used.add(k));
    const secs = ks.map(k => +k.split('|')[0]);
    out.push({ sectors: secs, depthBand: band, share: cnt / Math.max(1, rs.length), missShare: cnt / n, count: cnt });
  }
  return out;
}
const pprSecSpan = secs => { const s = secs.slice().sort((a, b) => a - b); if (s.length > 1 && s[0] === 0 && s.includes(7)) { const lo = s.filter(k => k >= 4), hi = s.filter(k => k < 4); return [lo[0], hi[hi.length - 1]]; } return [s[0], s[s.length - 1]]; };
const pprSpot = c => { const [a, b] = pprSecSpan(c.sectors); return { sector: { fromDeg: pprNorm(a * 45 - 22.5), toDeg: pprNorm(b * 45 + 22.5) }, sectors: c.sectors, depthBand: c.depthBand, share: c.share }; };
const pprClusterWords = c => { const [a, b] = pprSecSpan(c.sectors); return `Escapes ${a === b ? pprSectorWords(a) : `to the ${PPR_COMPASS[a]} to ${PPR_COMPASS[b]} (${pprB3(a * 45 - 22.5)}-${pprB3(b * 45 + 22.5)})`}, ${c.depthBand}`; };
export const pprRateIn = (rs, c) => (rs.length ? rs.filter(r => !r.kill && r.end.band === c.depthBand && c.sectors.includes(r.end.sector)).length / rs.length : 0);
/**
 * Classify the escape routes that stay (pure; tested on crafted evidence), as pbrClassifyBlindspots does for the barrier: closable when another
 * tested prosecution of the present force at least halves the escape rate there and keeps the kill figure within 5 points; needs-assets when an
 * extra asset halves it; environment otherwise. ev: { recRate(c), recKill, alts: [{label, rate(c), kill}], assets: [{label, rate(c), recRateExtra(c), kill, killBase, n}] }.
 */
export function pprClassifyBlindspots(clusters, ev) {
  return clusters.map((c, ci) => {
    const words = pprClusterWords(c), short = `${words}: ${pscPct(c.share)} of runs get away`, base = { ...pprSpot(c) };
    const r0 = ev.recRate(c), alt = (ev.alts || []).filter(a => r0 > 0 && a.rate(c) <= 0.5 * r0 && a.kill >= ev.recKill - 0.05).sort((a, b) => a.rate(c) - b.rate(c))[0];
    if (alt) return { ...base, kind: 'closable', text: `${short}; closable: ${alt.label}.`, detail: `${short}. A different prosecution with the present force (${alt.label}) closes most of it.`, fix: `${alt.label}: escapes there ${pprR1(r0 * 100)} -> ${pprR1(alt.rate(c) * 100)} per 100 runs, kill ${pscPct(alt.kill)} (recommended ${pscPct(ev.recKill)}).` };
    const as = (ev.assets || []).filter(a => a.cluster === undefined || a.cluster === ci).map(a => ({ a, r: a.recRateExtra(c), q: a.rate(c) })).filter(o => o.r > 0 && o.q <= 0.5 * o.r).sort((x, y) => x.q / x.r - y.q / y.r)[0];
    if (as) return { ...base, kind: 'needs-assets', asset: as.a.label, text: `${short}; needs ${as.a.label}.`, detail: `${short}. The present force cannot close it; ${as.a.label} would close most of it.`, fix: `Add ${as.a.label}: on the ${as.a.n} runs that got away there, escapes ${pprR1(as.r * 100)} -> ${pprR1(as.q * 100)} per 100, kill ${pscPct(as.a.killBase)} -> ${pscPct(as.a.kill)}.` };
    return { ...base, kind: 'environment', text: `${short}; UNMITIGABLE with the tested options.`, detail: `${short}. UNMITIGABLE with the tested options: no prosecution of the force and neither extra asset closed it (${/below|deep/.test(c.depthBand) ? 'the layer shields the submarine from the sensors that can reach it' : 'water and own-ship noise favour the submarine there'}). Command must accept the risk that it escapes this way, add other assets (for example maritime patrol aircraft) or start sooner.`, fix: null };
  });
}

// ---------------- candidate generation ----------------
function pprTemplates(ctx) {
  const P = ctx.problem, C = P.constraints, D = P.datum, cur = ctx.current, act = C.emcon !== 'passive', air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  const fo = pprR1(Math.min(P.threat.escapeNm - 1, pprFurthestOn(D, 6))), out = [];
  const mk = (label, kinds, opts = {}) => {
    const plan = pprClone(cur); plan.search = 'planned'; if (C.attack === 'planner') plan.attack = opts.attack || 'certain';
    const sh = plan.units.filter(u => !u.helo);
    let k = 0;
    for (const u of sh) {
      const fixed = P.roles[u.id];
      if (fixed === 'screen' || (fixed !== 'lead' && fixed !== 'support' && opts.screen && plan.hvu && k > 0 && sh.length >= 3 && !sh.some(z => z.role === 'screen'))) { u.role = 'screen'; u.pattern = null; u.station = { relBrgDeg: Math.round(pprNorm(pprBearing(ctx.hvu.x, ctx.hvu.y, D.x, D.y) - (ctx.base.convoy ? ctx.base.convoy.baseCourse : 0))), rangeNm: 3 }; continue; }
      u.role = fixed || (k === 0 ? 'lead' : 'support'); u.station = null;
      const kind = kinds[Math.min(k, kinds.length - 1)];
      u.pattern = { kind, sizeNm: kind === 'ring' ? fo : pprR1(Math.max(1.5, D.errorNm + (kind === 'sector' ? 1 : 0))), rotDeg: Math.round(pprNorm((D.courseDeg ?? ctx.awayDeg) + k * 180)), speedKn: opts.kn || PPR_SEARCH_KN };
      for (const s of u.sensors) { if (s.kind === 'vds' || s.kind === 'towed') s.depthM = pscBandDepth(opts.band || 'below', s.kind, ctx.layer0); if (pscCanActive(s.kind)) s.mode = opts.mode || 'passive'; }
      k++;
    }
    for (const u of plan.units) if (u.helo) u.helo = { pattern: opts.helo || 'dip-datum', radiusNm: pprR1(opts.helo === 'dip-ring' ? fo : Math.max(1, D.errorNm * 0.7)), intervalMin: 20 };
    plan.buoys = opts.buoys && air && C.buoys.available ? { n: Math.min(C.buoys.max, 8), radiusNm: fo, type: 'buoyP' } : null;
    if (plan.hvu && opts.open) plan.hvu.open = true;
    out.push({ label, plan: pprRepairPlan(plan, P) });
  };
  out.push({ label: 'current', plan: pprRepairPlan(cur, P) });
  if (C.attack === 'planner' && cur.attack !== 'probable') { const p = pprClone(cur); p.attack = 'probable'; out.push({ label: 'doctrine search, fire at POSSUB HIGH', plan: pprRepairPlan(p, P) }); }
  if (air && C.buoys.available) { const p = pprClone(cur); p.buoys = { n: Math.min(C.buoys.max, 8), radiusNm: fo, type: 'buoyP' }; out.push({ label: 'doctrine search inside a buoy ring', plan: pprRepairPlan(p, P) }); }
  mk('expanding squares', ['expanding-square']);
  mk('sector search and a ring', ['sector', 'ring'], { buoys: true });
  mk('furthest-on ring', ['ring'], { helo: 'dip-ring', buoys: true });
  if (act) mk('active search', ['expanding-square', 'ring'], { mode: 'active', band: 'in', attack: 'probable' });
  mk('sector search, sonar above the layer', ['sector'], { band: 'above' });
  if (ctx.hvu) mk('ring with an HVU screen', ['ring'], { screen: true, open: true, buoys: true });
  const seen = new Set(); return out.filter(c => { const k = pprPlanKey(c.plan); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One-element moves of an incumbent plan, round-robin over units (plus plan-level choices); hot = the escape sector with most runs that got away.
function pprMoves(ctx, inc, hot) {
  const P = ctx.problem, C = P.constraints, D = P.datum, per = [], fo = pprR1(Math.min(P.threat.escapeNm - 1, pprFurthestOn(D, 6))), planned = inc.search === 'planned';
  const top = [];
  top.push({ label: planned ? 'doctrine search' : 'planned search', f: v => { v.search = planned ? 'doctrine' : 'planned'; if (!planned) for (const u of v.units) if (!u.helo && u.role !== 'screen' && !u.pattern) u.pattern = { kind: 'expanding-square', sizeNm: pprR1(Math.max(1.5, D.errorNm)), rotDeg: Math.round(ctx.awayDeg), speedKn: PPR_SEARCH_KN }; } });
  if (C.attack === 'planner') top.push({ label: `fire at ${inc.attack === 'probable' ? 'PROBSUB' : 'POSSUB HIGH'}`, f: v => { v.attack = v.attack === 'probable' ? 'certain' : 'probable'; } });
  if (inc.hvu) top.push({ label: inc.hvu.open ? 'HVU holds its course' : 'HVU opens the datum', f: v => { v.hvu.open = !v.hvu.open; } });
  per.push(top.map(m => ({ ...m, id: null })));
  for (const u of inc.units) {
    const list = [], fixed = P.roles[u.id];
    if (u.helo) {
      if (!C.helo.available || !planned) { per.push([]); continue; }
      for (const pt of PPR_HELO_PATTERNS) if (pt !== u.helo.pattern) list.push({ label: `${u.name}: ${pt === 'reserve' ? 'reserve' : pt === 'dip-ring' ? 'dips on a ring' : 'dips on the datum'}`, f: v => { v.helo.pattern = pt; if (pt === 'dip-ring') v.helo.radiusNm = fo; } });
      if (u.helo.pattern !== 'reserve') { for (const d of [2, -1]) list.push({ label: `${u.name}: dip radius ${d > 0 ? '+' : ''}${d} nm`, f: v => { v.helo.radiusNm = pprR1(Math.max(0.5, v.helo.radiusNm + d)); } }); for (const iv of [10, 30]) if (iv !== u.helo.intervalMin) list.push({ label: `${u.name}: dip every ${iv} min`, f: v => { v.helo.intervalMin = iv; } }); }
    } else {
      if (!fixed && inc.hvu && u.role !== 'screen') list.push({ label: `${u.name}: screen the HVU`, f: v => { v.role = 'screen'; v.pattern = null; v.station = { relBrgDeg: Math.round(pprNorm(pprBearing(ctx.hvu.x, ctx.hvu.y, D.x, D.y) - (ctx.base.convoy ? ctx.base.convoy.baseCourse : 0))), rangeNm: 3 }; } });
      if (!fixed && u.role === 'screen') list.push({ label: `${u.name}: join the search`, f: v => { v.role = 'support'; v.station = null; v.pattern = { kind: 'ring', sizeNm: fo, rotDeg: 0, speedKn: PPR_SEARCH_KN }; } });
      if (u.role === 'screen' && u.station) for (const d of [1.5, -1]) list.push({ label: `${u.name}: screen ${d > 0 ? 'further out' : 'closer in'}`, f: v => { v.station.rangeNm = pprR1(Math.max(1.5, Math.min(8, v.station.rangeNm + d))); } });
      if (planned && u.pattern) {
        for (const k of PPR_PATTERNS) if (k !== u.pattern.kind) list.push({ label: `${u.name}: ${k === 'ring' ? 'furthest-on ring' : k === 'sector' ? 'sector search' : 'expanding square'}`, f: v => { v.pattern.kind = k; v.pattern.sizeNm = k === 'ring' ? fo : pprR1(Math.max(1.5, D.errorNm)); } });
        for (const f of [1.4, 0.7]) list.push({ label: `${u.name}: pattern ${f > 1 ? 'larger' : 'smaller'}`, f: v => { v.pattern.sizeNm = pprR1(Math.max(1, Math.min(P.threat.escapeNm, v.pattern.sizeNm * f))); } });
        if (hot !== null) list.push({ label: `${u.name}: pattern toward the ${PPR_COMPASS[hot]}`, f: v => { v.pattern.rotDeg = hot * 45; } });
        for (const kn of [6, 14]) if (kn !== u.pattern.speedKn) list.push({ label: `${u.name}: search at ${kn} kn`, f: v => { v.pattern.speedKn = kn; } });
      }
      for (const s of u.sensors) if (s.kind === 'vds' || s.kind === 'towed') { const b = pscBandOf(s.depthM, ctx.layer0); for (const nb of PSC_BANDS) if (nb !== b) list.push({ label: `${u.name}: ${s.kind} ${nb} the layer`, f: v => { v.sensors.find(z => z.kind === s.kind).depthM = pscBandDepth(nb, s.kind, ctx.layer0); } }); }
      if (C.emcon !== 'passive' && u.sensors.some(s => pscCanActive(s.kind))) { const a = u.sensors.some(s => s.mode === 'active'); list.push({ label: `${u.name}: ${a ? 'passive' : 'active'}`, f: v => { for (const s of v.sensors) if (pscCanActive(s.kind)) s.mode = a ? 'passive' : 'active'; } }); }
    }
    per.push(list.map(m => ({ ...m, id: u.id })));
  }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (air && C.buoys.available && C.buoys.max >= 3) {
    const B = inc.buoys, list = [];
    if (!B) list.push({ label: 'buoy ring on the furthest-on circle', f: v => { v.buoys = { n: Math.min(C.buoys.max, 8), radiusNm: fo, type: 'buoyP' }; } });
    else {
      list.push({ label: 'no buoys', f: v => { v.buoys = null; } });
      for (const d of [2, -2]) list.push({ label: `buoy ring ${d > 0 ? 'wider' : 'tighter'}`, f: v => { v.buoys.radiusNm = pprR1(Math.max(1, Math.min(P.threat.escapeNm, v.buoys.radiusNm + d))); } });
      if (C.emcon !== 'passive') list.push({ label: `${B.type === 'buoyA' ? 'passive' : 'active'} buoys`, f: v => { v.buoys.type = v.buoys.type === 'buoyA' ? 'buoyP' : 'buoyA'; } });
    }
    per.push(list.map(m => ({ ...m, id: 'buoys' })));
  }
  const out = [], L = Math.max(0, ...per.map(l => l.length));
  for (let k = 0; k < L; k++) for (const l of per) if (l[k]) out.push(l[k]);
  return out.map(m => { const plan = pprClone(inc); m.f(m.id === null || m.id === 'buoys' ? plan : plan.units.find(z => z.id === m.id)); return { label: m.label, plan: pprRepairPlan(plan, P) }; });
}

// ---------------- the run ----------------
function* pprEvalGen(ctx, plan, set, n, cache, mods, physics = 'fast', idxs = null) {
  const key = pprPlanKey(plan) + '|' + set + '|' + JSON.stringify(mods || {}) + '|' + physics, have = cache.get(key) || [], list = idxs || Array.from({ length: n }, (_, i) => i);
  cache.set(key, have);
  for (const i of list) if (!have[i]) { have[i] = pprRunTrial(ctx, plan, pprTrialSpec(ctx.problem, set, i, ctx.layer0, ctx.ss0, ctx.awayDeg, !!ctx.hvu), mods || {}, physics); yield 1; }
  return list.map(i => have[i]);
}
/** Prosecution assessment (opts.assessOnly) or optimisation as a step generator; returns the Assessment or the Result. */
export function* pprRunGen(state, problem0, opts = {}) {
  const t0 = pprNow(), vp = pprValidateProblem(problem0, state), problem = vp.problem, E = { ...PPR_EFFORT[problem.effort], ...(opts.trials || {}) };
  const ctx = pprContext(state, problem), cache = new Map(), prog = opts.onProgress || (() => {}), stop = opts.shouldStop || (() => false);
  /* the HVU's starting distance from the datum, used by the standoff check (not part of the saved problem) */
  Object.defineProperty(problem, '_hvuNm', { value: ctx.hvu ? Math.hypot(ctx.hvu.x - problem.datum.x, ctx.hvu.y - problem.datum.y) / ENG_NM : undefined, enumerable: false });
  ctx.current = pprPlanFromState(state, problem, ctx);
  let done = 0, total = E.confirm, phase = 'current', best = null;
  const tick = () => { done++; if (done % 2 === 0 || done === total) prog({ phase, done, total, best }); };
  function* ev(plan, set, n, mods, physics, idxs) { const g = pprEvalGen(ctx, plan, set, n, cache, mods, physics, idxs); let r = g.next(); while (!r.done) { tick(); yield 1; r = g.next(); } return r.value; }
  const A = rs => pprAssessmentOf(rs, problem), K = rs => pprSum(rs, r => r.kill) / Math.max(1, rs.length), Rq = rs => pprSum(rs, r => r.reacq) / Math.max(1, rs.length);
  const curRs = yield* ev(ctx.current, 'confirm', E.confirm), current = A(curRs);
  if (opts.assessOnly) return { ...current, warnings: vp.warnings.concat(ctx.warnings), violations: pprCheckPlan(ctx.current, problem), trials: E.confirm, runtimeMs: Math.round(pprNow() - t0) };
  total = E.confirm + E.searchBudget + E.finalists * E.confirm + E.reasons * E.ablate + (13 + E.sens) * E.extra;
  phase = 'search';
  const tested = [], used0 = done;
  const tryPlan = function* (label, plan) { const rs = yield* ev(plan, 'search', E.search); const c = { label, plan, rs, key: pprKey(rs) }; tested.push(c); return c; };
  let inc = null;
  for (const t of pprTemplates(ctx)) { const c = yield* tryPlan(t.label, t.plan); if (!inc || pprBetter(c.key, inc.key)) inc = c; best = inc.key[0]; if (stop() || done - used0 >= E.searchBudget) break; }
  let improved = true;
  while (improved && !stop() && done - used0 < E.searchBudget) {
    improved = false;
    const miss = inc.rs.filter(r => !r.kill), cnt = new Array(8).fill(0); miss.forEach(r => cnt[r.end.sector]++);
    const hot = miss.length ? cnt.indexOf(Math.max(...cnt)) : null;
    for (const m of pprMoves(ctx, inc.plan, hot)) {
      if (stop() || done - used0 >= E.searchBudget) break;
      if (tested.some(c => pprPlanKey(c.plan) === pprPlanKey(m.plan))) continue;
      const c = yield* tryPlan(`${inc.label}; ${m.label}`, m.plan);
      if (pprBetter(c.key, inc.key)) { inc = c; best = inc.key[0]; improved = true; break; }
    }
  }
  const order = (a, b) => (pprBetter(a.key, b.key) ? -1 : pprBetter(b.key, a.key) ? 1 : 0);
  if (stop()) {
    const pick = tested.filter(c => !pprCheckPlan(c.plan, problem).length).sort(order)[0] || { plan: pprRepairPlan(ctx.current, problem), rs: curRs }, ra = A(pick.rs);
    return { mission: 'prosecute', current, recommended: { plan: pick.plan, assessment: ra }, alternatives: [], headline: `Stopped early: best prosecution so far (search trials only, not confirmed): kill ${pscPct(ra.measure.p)} vs current ${pscPct(current.measure.p)}.`, reasons: [], residual: [], constraintCosts: [], sensitivity: [],
      confidence: `Stopped after ${tested.length} candidates: the figures come from ${pick.rs.length} search trials (biased upward); run again to confirm.`, trials: { search: E.search, confirm: E.confirm, ablate: 0, extra: 0, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pprNow() - t0), disclaimer: PSC_DISCLAIMER,
      problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: false, stopped: true };
  }
  phase = 'confirm';
  const feas = tested.filter(c => !pprCheckPlan(c.plan, problem).length).sort(order), finals = [];
  for (const c of feas) { if (finals.length >= E.finalists) break; if (!finals.some(f => pprPlanKey(f.plan) === pprPlanKey(c.plan))) finals.push(c); }
  for (const f of finals) { f.crs = yield* ev(f.plan, 'confirm', E.confirm); f.ckey = pprKey(f.crs); }
  let rec = finals[0], kept = false;
  const curFeasible = !pprCheckPlan(ctx.current, problem).length;
  // status-quo guard: a choice that does no better than the current prosecution on the confirmation seeds is not recommended
  if (rec && curFeasible && !pprBetter(rec.ckey, pprKey(curRs))) { rec = { label: 'current', plan: ctx.current, crs: curRs, ckey: pprKey(curRs), rs: yield* ev(ctx.current, 'search', E.search) }; kept = true; }
  if (!rec) rec = { label: 'current', plan: pprRepairPlan(ctx.current, problem), rs: [] };
  if (!rec.crs) { rec.crs = yield* ev(rec.plan, 'confirm', E.confirm); rec.ckey = pprKey(rec.crs); }
  const recA = A(rec.crs);
  // ablation reasons
  phase = 'reasons';
  const elems = pprDiffs(ctx, ctx.current, rec.plan), recAb = rec.crs.slice(0, E.ablate), reasons = [];
  for (const el of elems.slice(0, E.reasons)) {
    const rs = yield* ev(pprRepairPlan(el.revert, problem), 'confirm', E.ablate), dK = K(recAb) - K(rs), dR = Rq(recAb) - Rq(rs);
    reasons.push({ text: pprReasonText(ctx, el, dK, dR), delta: dK, deltaReacq: dR, unitIds: el.id ? [el.id] : [], kind: el.kind, element: el.label });
  }
  reasons.sort((a, b) => b.delta - a.delta || b.deltaReacq - a.deltaReacq);
  const shown = reasons.filter((r, i) => i < 3 || (i < 6 && (r.delta > 0 || r.deltaReacq > 0)));
  // escape routes that stay
  phase = 'blind spots';
  const clusters = pprClusters(rec.crs), recX = yield* ev(rec.plan, 'extra', E.extra), assets = [];
  // each escape route (cluster) gets its own extra-asset test across that route, on the confirmation runs that got away there
  for (const [ci, c0] of clusters.entries()) {
    const idx = rec.crs.map((r, i) => (!r.kill && r.end.band === c0.depthBand && c0.sectors.includes(r.end.sector) ? i : -1)).filter(i => i >= 0).slice(0, Math.max(2, E.extra)), hit = idx.map(i => rec.crs[i]);
    if (!idx.length) continue;
    const deep = c0.depthBand !== 'above layer', home = ctx.escorts[0].id, D = problem.datum, passive = problem.constraints.emcon === 'passive';
    const b0 = pprSpot(c0), mid = pprNorm(b0.sector.fromDeg + pprNorm(b0.sector.toDeg - b0.sector.fromDeg) / 2), fo = Math.min(problem.threat.escapeNm - 1, pprFurthestOn(D, 6)), word = PPR_COMPASS[pprSectorOf(mid)];
    const pts = [-20, 0, 20].map(o => pprAt(D, mid + o, fo)), st = pprAt(D, mid, fo);
    const heloX = { id: 'ppr_xhelo', name: 'Extra helicopter', side: 'blue', role: 'helo', cls: 'helicopter', home, sensors: ['dip'], weapons: { lwt: 2 }, buoys: passive ? { buoyP: 8 } : { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS: 600, plan: { sensors: {}, noActive: passive, helo: { pattern: 'dip-line', intervalMin: 20, points: pts } } };
    const escX = { id: 'ppr_xesc', name: 'Extra escort', side: 'blue', role: 'escort', cls: 'frigate', x: st.x, y: st.y, course: pprNorm(mid + 90), speedKn: 5, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12,
      plan: { sensors: { vds: { depthM: pscBandDepth(deep ? 'below' : 'above', 'vds', ctx.layer0), mode: 'passive' } }, active: false, noActive: passive, patrol: [pprAt(D, mid - 15, fo), pprAt(D, mid + 15, fo)].map(q => ({ ...q, speedKn: 5 })) } };
    for (const [label, x] of [[`one more helicopter dipping across the ${word} escape route`, heloX], [`one more escort with a variable depth sonar across the ${word} escape route`, escX]]) {
      const rs = yield* ev(rec.plan, 'confirm', 0, { extra: [x] }, 'fast', idx);
      assets.push({ cluster: ci, label, rs, kill: K(rs), killBase: K(hit), rate: c => pprRateIn(rs, c), recRateExtra: c => pprRateIn(hit, c), n: rs.length });
    }
  }
  const recSearch = rec.rs && rec.rs.length ? rec.rs : yield* ev(rec.plan, 'search', E.search);
  const residual = pprClassifyBlindspots(clusters, { recRate: c => pprRateIn(recSearch, c), recKill: K(recSearch), alts: tested.filter(c => c.plan !== rec.plan && !pprCheckPlan(c.plan, problem).length).map(c => ({ label: pprDiffs(ctx, rec.plan, c.plan).slice(0, 2).map(el => pprChangeWords(el)).join(', ') || c.label, rate: q => pprRateIn(c.rs, q), kill: c.key[0] })), assets });
  residual.sort((a, b) => (a.kind === 'environment' ? 0 : 1) - (b.kind === 'environment' ? 0 : 1) || b.share - a.share);
  // constraint costs and sensitivity: paired changes on the extra trials, applied to the recommended confirmation figure
  phase = 'constraints';
  const hX = K(recX), recK = recA.measure.p, onRec = h => Math.max(0, Math.min(1, recK + (h - hX))), constraintCosts = [];
  for (const v of pprRelaxations(ctx, rec.plan).slice(0, 3)) {
    let bestH = -1;
    for (const pl of v.plans.slice(0, 2)) { const rs = yield* ev(pl, 'extra', E.extra, { relax: v.constraint }); bestH = Math.max(bestH, K(rs)); }
    constraintCosts.push({ constraint: v.constraint, text: bestH > hX ? `${v.words}: kill ${pscPct(recK)} -> ${pscPct(onRec(bestH))} (change measured on ${E.extra} paired trials)` : `${v.words}: no gain found in ${E.extra} paired trials (kill stays ${pscPct(recK)})`, delta: Math.max(0, bestH - hX), base: recK, n: E.extra });
  }
  phase = 'sensitivity';
  const sensitivity = [];
  for (const [assumption, mods, words] of [['time late +30 min', { lateDMin: 30 }, 'Datum 30 min older'], ['submarine +2 kn', { subKnD: 2 }, 'Submarine 2 kn faster'], ['error +2 nm', { errDNm: 2 }, 'Datum error 2 nm larger'], ['layer +20 m', { layerDM: 20 }, 'Layer 20 m deeper'], ['sea state +1', { seaStateD: 1 }, 'Sea state one higher'], ['submarine +60 m', { subDepthD: 60 }, 'Submarine 60 m deeper']]) {
    if (sensitivity.length >= E.sens) continue;
    const rs = yield* ev(rec.plan, 'extra', E.extra, mods), h = K(rs);
    sensitivity.push({ assumption, text: `${words}: kill ${pscPct(recK)} -> ${pscPct(onRec(h))} (change measured on ${E.extra} paired trials)`, value: onRec(h), base: recK, delta: h - hX, n: E.extra });
  }
  const alternatives = finals.filter(f => f !== rec && f.crs && pprPlanKey(f.plan) !== pprPlanKey(rec.plan)).slice(0, 2).map(f => ({ label: pprCharacter(f.plan, rec.plan) || f.label, plan: f.plan, assessment: A(f.crs) }));
  if (!alternatives.length) {
    const kR = pprPlanKey(rec.plan), kC = pprPlanKey(ctx.current), dist = feas.filter(f => pprPlanKey(f.plan) !== kR && pprPlanKey(f.plan) !== kC && f.rs && f.rs.length);
    const pick = dist.find(f => pprCharacter(f.plan, rec.plan)) || dist[0];
    if (pick) { const ch = pprCharacter(pick.plan, rec.plan); alternatives.push({ label: `Runner-up${ch ? ': ' + ch : ''} (search trials only)`, plan: pick.plan, assessment: A(pick.rs), searchOnly: true }); }
  }
  const headline = pprHeadline(elems, reasons, current, recA, kept);
  const n = E.confirm, dd = recK - current.measure.p, noise = 1.96 * Math.sqrt(Math.max(1e-6, (recK * (1 - recK) + current.measure.p * (1 - current.measure.p)) / n));
  const confidence = `${n} confirmation trials per plan (fresh seeds, not those the choice was made on); kill within ${problem.timeLimitH} h ${pscPct(recK)} (95 % ${pscPct(recA.measure.lo)}-${pscPct(recA.measure.hi)}) vs current ${pscPct(current.measure.p)} (${pscPct(current.measure.lo)}-${pscPct(current.measure.hi)}). ${Math.abs(dd) < noise ? 'The difference is within sampling noise at this effort: run Thorough for a firmer answer.' : 'The difference is beyond sampling noise.'} Fast analytic acoustics.`;
  return {
    mission: 'prosecute', current, recommended: { plan: rec.plan, assessment: { ...recA, blindspots: residual } }, alternatives, headline, reasons: shown, residual, constraintCosts, sensitivity, confidence,
    trials: { search: E.search, confirm: E.confirm, ablate: E.ablate, extra: E.extra, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pprNow() - t0), disclaimer: PSC_DISCLAIMER,
    problem, warnings: vp.warnings.concat(ctx.warnings), currentPlan: ctx.current, keptCurrent: kept, reasonsCheck: { totalDelta: K(recAb) - K(curRs.slice(0, E.ablate)), sumDelta: reasons.reduce((a, r) => a + r.delta, 0), n: E.ablate }, stopped: !!stop(),
  };
}
const pprSameP = (a, b) => (!a && !b) || (a && b && a.kind === b.kind && Math.abs(a.sizeNm - b.sizeNm) < 0.3 && Math.abs(a.speedKn - b.speedKn) < 0.5 && Math.abs(((a.rotDeg - b.rotDeg + 540) % 360) - 180) < 10);
// Elements where the recommended plan differs from the current one, each with the recommended plan reverted in just that element.
function pprDiffs(ctx, cur, rec) {
  const out = [], rev = f => { const p = pprClone(rec); f(p); return p; };
  if (rec.search !== cur.search) out.push({ id: null, kind: 'search', label: 'search', from: cur.search, to: rec.search, name: 'Search', revert: rev(p => { p.search = cur.search; }) });
  if (rec.attack !== cur.attack) out.push({ id: null, kind: 'attack', label: 'attack', from: cur.attack, to: rec.attack, name: 'Weapon release', revert: rev(p => { p.attack = cur.attack; }) });
  if (rec.hvu && cur.hvu && rec.hvu.open !== cur.hvu.open) out.push({ id: null, kind: 'hvu', label: 'hvu', from: cur.hvu.open, to: rec.hvu.open, name: 'HVU', revert: rev(p => { p.hvu.open = cur.hvu.open; }) });
  for (const u of rec.units) {
    const c = cur.units.find(q => q.id === u.id); if (!c) continue;
    const at = (p, f) => f(p.units.find(q => q.id === u.id));
    if (!u.helo && (u.role !== c.role || (rec.search === 'planned' && !pprSameP(u.pattern, c.pattern)) || JSON.stringify(u.station) !== JSON.stringify(c.station))) {
      if (u.role === c.role && u.role !== 'screen' && rec.search !== 'planned') { /* pattern unused in a doctrine search */ }
      else out.push({ id: u.id, kind: 'station', label: 'role', from: { role: c.role, pattern: c.pattern, station: c.station }, to: { role: u.role, pattern: u.pattern, station: u.station }, name: u.name, revert: rev(p => at(p, v => { v.role = c.role; v.pattern = c.pattern ? pprClone(c.pattern) : null; v.station = c.station ? pprClone(c.station) : null; })) });
    }
    for (const s of u.sensors) {
      const cs = c.sensors.find(q => q.kind === s.kind); if (!cs) continue;
      if ((s.kind === 'vds' || s.kind === 'towed') && pscBandOf(s.depthM, ctx.layer0) !== pscBandOf(cs.depthM, ctx.layer0)) out.push({ id: u.id, kind: 'sensor', label: `${s.kind} depth`, sensor: s.kind, from: cs.depthM, to: s.depthM, name: u.name, revert: rev(p => at(p, v => { v.sensors.find(q => q.kind === s.kind).depthM = cs.depthM; })) });
    }
    const am = x => x.sensors.some(s => s.mode === 'active');
    if (!u.helo && am(u) !== am(c)) out.push({ id: u.id, kind: 'emcon', label: 'sonar mode', from: am(c) ? 'active' : 'passive', to: am(u) ? 'active' : 'passive', name: u.name, revert: rev(p => at(p, v => { v.sensors.forEach(s => { const q = c.sensors.find(z => z.kind === s.kind); if (q) { s.mode = q.mode; s.freqHz = q.freqHz; } }); })) });
    if (u.helo && c.helo && rec.search === 'planned' && (u.helo.pattern !== c.helo.pattern || (u.helo.pattern !== 'reserve' && (u.helo.intervalMin !== c.helo.intervalMin || u.helo.radiusNm !== c.helo.radiusNm)))) out.push({ id: u.id, kind: 'helo', label: 'helicopter pattern', from: c.helo, to: u.helo, name: u.name, revert: rev(p => at(p, v => { v.helo = pprClone(c.helo); })) });
  }
  const bk = b => (b ? JSON.stringify([b.n, b.radiusNm, b.type]) : '');
  if (bk(rec.buoys) !== bk(cur.buoys)) out.push({ id: null, kind: 'buoys', label: 'buoy ring', from: cur.buoys, to: rec.buoys, name: 'Buoy ring', revert: rev(p => { p.buoys = cur.buoys ? pprClone(cur.buoys) : null; }) });
  return out;
}
/** Words for a ship's role and pattern: 'leads the search, expanding square of 3 nm about the datum at 10 kn'. */
export function pprRoleWords(u, search = 'planned') {
  if (u.role === 'screen') return u.station ? `screens the HVU ${pprR1(u.station.rangeNm)} nm out toward the datum` : 'screens the HVU';
  const r = u.role === 'lead' ? 'leads the search' : 'supports the search';
  if (search !== 'planned' || !u.pattern) return `${r} by doctrine (search and attack unit on the datum)`;
  const q = u.pattern, k = q.kind === 'ring' ? `circles the datum at ${pprR1(q.sizeNm)} nm (furthest-on ring)` : q.kind === 'sector' ? `flies a sector search of ${pprR1(q.sizeNm)} nm about the datum` : `flies an expanding square out to about ${pprR1(q.sizeNm * 4 / 3)} nm from the datum`;
  return `${r}: ${k} at ${q.speedKn} kn, first leg ${String(Math.round(q.rotDeg)).padStart(3, '0')}`;
}
const pprHeloWords = h => (h.pattern === 'dip-datum' ? `dips on the datum and ${pprR1(h.radiusNm)} nm around it (one dip every ${h.intervalMin} min)` : h.pattern === 'dip-ring' ? `dips on a ${pprR1(h.radiusNm)} nm ring round the datum (one dip every ${h.intervalMin} min)` : 'stays on deck in reserve');
const pprBuoyWords = b => (b ? `${b.n} ${b.type === 'buoyA' ? 'active' : 'passive'} sonobuoys in a ${pprR1(b.radiusNm)} nm ring round the datum` : 'no sonobuoy ring');
function pprReasonText(ctx, el, dK, dR) {
  const nums = `kill ${pscPts(dK)}${Math.abs(dR) >= 0.005 ? `, regained in time ${pscPts(dR)}` : ''}`;
  if (el.kind === 'search') return `${el.to === 'planned' ? 'Planned search patterns about the datum' : 'Doctrine search on the datum'} instead of ${el.from === 'planned' ? 'the planned patterns' : 'the doctrine search'}; ${nums}.`;
  if (el.kind === 'attack') return `Weapons released at ${el.to === 'probable' ? 'POSSUB HIGH: earlier shots on a weaker solution' : 'PROBSUB: fewer wasted shots, later'} (was ${el.from === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'}); ${nums}.`;
  if (el.kind === 'hvu') return `The HVU ${el.to ? 'opens the datum at its best speed' : 'holds its course'}; ${nums}.`;
  if (el.kind === 'station') return `${el.name} ${pprRoleWords(el.to)} (was: ${pprRoleWords(el.from)}); ${nums}.`;
  if (el.kind === 'sensor') return `${el.name} sets its ${el.sensor === 'vds' ? 'variable depth sonar' : 'towed array'} ${el.to > el.from ? 'deeper' : 'shallower'} (${el.from} -> ${el.to} m), ${pscBandOf(el.to, ctx.layer0)} the layer; ${nums}.`;
  if (el.kind === 'emcon') return `${el.name} goes ${el.to} (was ${el.from})${el.to === 'active' ? ': echoes find a quiet boat, at the price of counter-detection' : ': covert, the submarine cannot range on its transmissions'}; ${nums}.`;
  if (el.kind === 'buoys') return `${pprBuoyWords(el.to)} (was: ${pprBuoyWords(el.from)}); ${nums}.`;
  return `${el.name} ${pprHeloWords(el.to)} instead of ${el.from.pattern === 'reserve' ? 'waiting on deck for a contact' : pprHeloWords(el.from)}; ${nums}.`;
}
function pprChangeWords(el) {
  if (el.kind === 'search') return el.to === 'planned' ? 'search patterns about the datum' : 'doctrine search';
  if (el.kind === 'attack') return `fire at ${el.to === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'}`;
  if (el.kind === 'hvu') return el.to ? 'HVU opens the datum' : 'HVU holds course';
  if (el.kind === 'station') { const t = el.to; return t.role === 'screen' ? `${el.name} screens the HVU` : t.pattern ? `${el.name} ${t.pattern.kind === 'ring' ? `${pprR1(t.pattern.sizeNm)} nm ring` : t.pattern.kind === 'sector' ? 'sector search' : 'expanding square'}` : `${el.name} ${t.role}`; }
  if (el.kind === 'sensor') return `${el.name} ${el.sensor === 'vds' ? 'VDS' : 'towed array'} ${el.to > el.from ? 'down' : 'up'} to ${el.to} m`;
  if (el.kind === 'emcon') return `${el.name} ${el.to}`;
  if (el.kind === 'buoys') return el.to ? `${el.to.n} buoys on a ${pprR1(el.to.radiusNm)} nm ring` : 'no buoys';
  return `${el.name} ${el.to.pattern === 'reserve' ? 'to deck reserve' : el.to.pattern === 'dip-ring' ? 'dips on a ring' : 'dips on the datum'}`;
}
function pprHeadline(elems, reasons, cur, rec, kept) {
  const nums = `Kill in time ${pscPct(cur.measure.p)} -> ${pscPct(rec.measure.p)}, regained in time ${pscPct(cur.second.p)} -> ${pscPct(rec.second.p)}`;
  if (kept || !elems.length) return `Keep the current prosecution: no tested change did better on fresh trials (kill in time ${pscPct(rec.measure.p)}).`;
  const eff = el => { const r = reasons.find(q => q.element === el.label && (q.unitIds[0] || null) === el.id); return r ? r.delta + 0.01 * r.deltaReacq : -1; };
  const order = elems.slice().sort((a, b) => eff(b) - eff(a)), words = order.slice(0, 3).map(el => pprChangeWords(el));
  return `Recommended: ${words.join('; ')}${order.length > 3 ? ` (+${order.length - 3} more changes)` : ''}. ${nums}.`;
}
function pprCharacter(plan, rec) {
  const act = p => p.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active'));
  if (plan.search !== rec.search) return plan.search === 'planned' ? 'planned search patterns' : 'doctrine search';
  if (plan.attack !== rec.attack) return plan.attack === 'probable' ? 'fire at POSSUB HIGH' : 'fire at PROBSUB';
  if (act(plan) !== act(rec)) return act(plan) ? 'active search' : 'passive only';
  if (!!plan.buoys !== !!rec.buoys) return plan.buoys ? 'with a buoy ring' : 'without buoys';
  const scr = p => p.units.filter(u => u.role === 'screen').length;
  if (scr(plan) !== scr(rec)) return scr(plan) > scr(rec) ? 'more ships on the HVU' : 'more ships searching';
  return null;
}
function pprRelaxations(ctx, plan) {
  const P = ctx.problem, C = P.constraints, out = [], D = P.datum;
  if (C.emcon === 'passive' && plan.units.some(u => u.sensors.some(s => pscCanActive(s.kind)))) { const p = pprClone(plan); for (const u of p.units) if (!u.helo) for (const s of u.sensors) if (pscCanActive(s.kind)) s.mode = 'active'; out.push({ constraint: 'emcon', words: 'Allowing active sonar', plans: [pscAssignFreqs(p)] }); }
  const air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (!C.buoys.available && air) { const p = pprClone(plan); p.buoys = { n: 8, radiusNm: pprR1(Math.min(P.threat.escapeNm - 1, pprFurthestOn(D, 6))), type: 'buoyP' }; out.push({ constraint: 'buoys', words: 'Allowing a sonobuoy ring', plans: [p] }); }
  if (C.attack === 'certain') { const p = pprClone(plan); p.attack = 'probable'; out.push({ constraint: 'attack', words: 'Allowing weapon release at POSSUB HIGH', plans: [p] }); }
  if (!C.weapons.ships || !C.weapons.helos) out.push({ constraint: 'weapons', words: `Allowing ${!C.weapons.ships && !C.weapons.helos ? 'ship and helicopter' : !C.weapons.ships ? 'ship' : 'helicopter'} torpedoes`, plans: [pprClone(plan)] });
  const helos = plan.units.filter(u => u.helo);
  if (C.helo.available && plan.search === 'planned' && helos.length > C.helo.maxAirborne) { const p = pprClone(plan); for (const u of p.units) if (u.helo && u.helo.pattern === 'reserve') u.helo.pattern = 'dip-datum'; out.push({ constraint: 'helo.maxAirborne', words: `Allowing ${helos.length} helicopters airborne`, plans: [p] }); }
  return out;
}

// ---------------- apply and brief ----------------
/**
 * Apply a prosecution plan to the Scenario units (pure: new objects; the UI does undo). Searching ships of a planned search start their pattern
 * from where they are: they get it as waypoints (repeated, at most 32) and the pattern recorded (prosecutePlan: { role, pattern, station, sensors,
 * active }; barrierPlan: { patrol, sensors, active } as well, so engageFromScenario flies the loop in "Play it out" with no change); screen ships
 * record their station; sonar depth / frequency set on the unit's own sonar; helicopters record their pattern (heloPlan, with the dip points); a
 * planned buoy ring replaces earlier Planner prosecution buoys as Scenario buoy units (prosecuteBuoy: true); the HVU records prosecuteOpen and,
 * when it opens the datum, a course away from it. Returns { platforms, orders, notes, prosecute }.
 */
export function pprApplyPlan(state, plan) {
  const D = plan.datum, notes = [], orders = [];
  let P = (state.platforms || []).filter(p => !p.prosecuteBuoy).map(p => pprClone(p));
  const pm = { vds: 'vds', towed: 'towed', hull: 'hullLF', dip: 'dipping' }, planned = plan.search === 'planned';
  for (const u of plan.units) {
    const p = P.find(q => q.id === u.id); if (!p) { notes.push(`${u.name || u.id}: not in the scenario; skipped`); continue; }
    for (const s of u.sensors) if (p.sonar && p.sonar.preset === pm[s.kind]) { if (s.kind !== 'hull' && s.kind !== 'dip') p.sonar.depth = s.depthM; p.sonar.f = s.freqHz; }
    if (u.helo) {
      delete p.heloPlan;
      if (planned) { p.heloPlan = { pattern: u.helo.pattern, intervalMin: u.helo.intervalMin, radiusNm: u.helo.radiusNm, ...(u.helo.pattern !== 'reserve' ? { points: pprDipPoints(D, u.helo).map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) } : {}) }; notes.push(`${p.name || p.id}: ${pprHeloWords(u.helo)}`); }
      else notes.push(`${p.name || p.id}: flies the doctrine datum search (buoys and dips on the datum)`);
      continue;
    }
    const mode = u.sensors.some(s => s.mode === 'active') ? 'active' : 'passive'; p.screen = { mode };
    const sensors = pprSensorsOv(u);
    delete p.barrierPlan;
    p.prosecutePlan = { role: u.role, pattern: planned && u.pattern ? pprClone(u.pattern) : null, station: u.station ? pprClone(u.station) : null, sensors, active: mode === 'active' };
    if (u.role !== 'screen' && planned && u.pattern) {
      const pts = pprPatternPoints(D, u.pattern).map(q => ({ x: Math.round(q.x), y: Math.round(q.y), speedKn: q.speedKn })), kn = pts[0].speedKn * DYN_KN, course = Math.round(pprBearing(p.x, p.y, pts[0].x, pts[0].y));
      p.course = course; p.speed = kn; if (p.order) p.order = { ...p.order, course, speed: kn };
      const wps = []; for (let k = 0; wps.length < 32; k++) { const q = pts[k % pts.length]; wps.push({ x: q.x, y: q.y, speed: q.speedKn * DYN_KN }); }
      p.waypoints = wps;
      p.barrierPlan = { patrol: pts, sensors, active: mode === 'active' };
      orders.push({ id: p.id, course, speed: kn, pattern: u.pattern.kind });
    }
    notes.push(`${p.name || p.id}: ${pprRoleWords(u, plan.search)}`);
  }
  if (plan.hvu) {
    const h = P.find(q => q.id === (state.planner2 && state.planner2.problem && state.planner2.problem.hvuId)) || P.find(q => q.side === 'blue' && q.cls === 'merchant');
    if (h) { h.prosecuteOpen = !!plan.hvu.open; if (plan.hvu.open) { const c = Math.round(pprBearing(D.x, D.y, h.x, h.y)); h.course = c; if (h.order) h.order = { ...h.order, course: c }; delete h.waypoints; notes.push(`${h.name || h.id}: opens the datum on ${String(c).padStart(3, '0')}`); } }
  }
  if (plan.buoys) {
    const act = plan.buoys.type === 'buoyA', son = sonarFromPreset(act ? 'buoyActive' : 'buoy');
    pprBuoyPoints(D, plan.buoys).forEach((q, i) => P.push({ id: `ppr_b${i + 1}`, name: `Datum buoy ${i + 1}`, side: 'blue', kind: 'buoy', cls: 'sonobuoy', field: true, prosecuteBuoy: true, x: Math.round(q.x), y: Math.round(q.y), z: 90, course: 0, speed: 0, sonar: son ? pprClone(son) : undefined }));
    notes.push(pprBuoyWords(plan.buoys));
  }
  return { platforms: P, orders, notes, prosecute: { datum: { ...D }, search: plan.search, attack: plan.attack } };
}
/** Concise Markdown brief of a prosecution Result. */
export function pprBriefText(res) {
  const c = res.current, r = res.recommended.assessment, L = [], P = res.problem || {}, D = P.datum || res.recommended.plan.datum, plan = res.recommended.plan, ci = a => `${pscPct(a.measure.p)} (95 % ${pscPct(a.measure.lo)}-${pscPct(a.measure.hi)})`;
  L.push('# Prosecution plan brief', '', '## BLUF', '', res.headline, '');
  L.push(`- Submarine killed within ${P.timeLimitH} h: recommended ${ci(r)} vs current ${ci(c)}`);
  L.push(`- Regained (POSSUB HIGH or better) within ${P.reacqMin} min: ${pscPct(r.second.p)} vs ${pscPct(c.second.p)}${r.meanReacqMin !== null ? ` (mean time to regain ${r.meanReacqMin} min)` : ''}`);
  L.push(`- Escorts all survive ${pscPct(r.escorts.pAllSurvive)} vs ${pscPct(c.escorts.pAllSurvive)}${r.hvu ? `; HVU survives ${pscPct(r.hvu.pSurvive)} vs ${pscPct(c.hvu.pSurvive)}` : ''}`);
  L.push(`- Risk: ${r.light.toUpperCase()} (current ${c.light.toUpperCase()}; green >= ${pscPct(PSC_LIGHT.green)}, red < ${pscPct(PSC_LIGHT.red)} kill in time)`, '');
  L.push('## Datum', '', `- Position (${Math.round(D.x)}, ${Math.round(D.y)}) m, ${D.timeLateMin} min late, error radius ${D.errorNm} nm${D.courseDeg !== null && D.courseDeg !== undefined ? `, last known course ${String(D.courseDeg).padStart(3, '0')}` : ', course unknown'}; furthest-on circle now about ${pprR1(pprFurthestOn(D, 6))} nm at 6 kn; escape ring ${P.threat ? P.threat.escapeNm : '?'} nm.`, '');
  L.push(`## Recommended prosecution (${plan.search === 'planned' ? 'planned search patterns' : 'doctrine search'}; weapons at ${plan.attack === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'})`, '', '| Unit | Role and pattern | Sensors | Why |', '|---|---|---|---|');
  for (const u of plan.units) {
    const why = (res.reasons || []).filter(q => (q.unitIds || []).includes(u.id)).map(q => `${q.kind} ${pscPts(q.delta)}`).join('; ') || 'unchanged or effect not separated at this effort';
    const sens = u.helo ? 'dipping sonar' : u.sensors.map(s => `${s.kind} ${s.mode}${s.kind === 'hull' ? '' : ` ${s.depthM} m`}${s.mode === 'active' ? ` ${(s.freqHz / 1000).toFixed(2)} kHz` : ''}`).join(', ');
    L.push(`| ${u.name || u.id} | ${u.helo ? (plan.search === 'planned' ? pprHeloWords(u.helo) : 'doctrine: buoys and dips on the datum') : pprRoleWords(u, plan.search)} | ${sens} | ${why} |`);
  }
  L.push('', `- Sonobuoys: ${pprBuoyWords(plan.buoys)}`);
  if (plan.hvu) L.push(`- HVU: ${plan.hvu.open ? 'opens the datum' : 'holds its course'}`);
  L.push('', '## Why', ''); for (const q of res.reasons || []) L.push(`- ${q.text}`);
  L.push('', '## Escape routes that stay (blind spots)', '');
  if (!(res.residual || []).length) L.push('- No concentrated escape route in the confirmation trials.');
  for (const b of res.residual || []) L.push(`- ${b.kind === 'environment' ? '**UNMITIGABLE** ' : b.kind === 'needs-assets' ? '**Needs assets** ' : '**Closable** '}${b.detail || b.text}${b.fix ? ` ${b.fix}` : ''}`);
  L.push('', '## Where the runs ended without a kill (recommended)', ''); for (const s of r.sectors || []) if (s.trials) L.push(`- ${s.text}`);
  L.push('', "## Constraints' cost", ''); if (!(res.constraintCosts || []).length) L.push('- No binding constraint tested.'); for (const q of res.constraintCosts || []) L.push(`- ${q.text}`);
  L.push('', '## Sensitivity', ''); for (const q of res.sensitivity || []) L.push(`- ${q.text}`);
  const T = P.threat || {}, U = P.uncertainty || {};
  L.push('', '## Assumptions', '', `- Threat ${(T.classes || []).join(', ')}, evasion ${T.evasion} (quiet ${PPR_PROFILE.quiet.kn.join('-')} kn, deep ${PPR_PROFILE.deep.kn.join('-')} kn below the layer, fast ${PPR_PROFILE.fast.kn.join('-')} kn), ${T.intent === 'escape' ? 'tries to escape' : T.intent === 'attack' ? 'goes for the HVU' : 'escapes or goes for the HVU (half each)'}; it evades torpedoes and close active sonar and counter-fires at a prosecuting escort.`,
    `- Per trial: start anywhere in the error circle, moved along its heading for the time late; layer depth +-${U.layerDepthM} m, front +-${U.frontNm} nm, sea state +-${U.seaState}; heading ${D.courseDeg !== null && D.courseDeg !== undefined ? `within ${U.spread === 'narrow' ? 25 : 60} deg of the last known course` : U.spread === 'narrow' ? 'away from the force, within 60 deg' : 'any'}; sonobuoys pre-laid at T+0; the doctrine of the Engagement tab once a contact is held.`,
    `- ${res.confidence}`, `- Trials: ${res.trials.search} per candidate in the search (${res.trials.candidates} candidates), ${res.trials.confirm} per plan in confirmation; ${Math.round(res.runtimeMs / 1000)} s.`);
  L.push('', '## Disclaimer', '', res.disclaimer || PSC_DISCLAIMER, '');
  return L.join('\n');
}

PSC_MISSIONS.prosecute = { defaultProblem: pprDefaultProblem, validateProblem: pprValidateProblem, planFromState: pprPlanFromState, runGen: pprRunGen, applyPlan: pprApplyPlan, briefText: pprBriefText };
