// Planner v2: COMPOSITE "Custom mission" (pure, DOM-free; Node, planner worker, page). Contract: docs/PLANNER_V2_CUSTOM.md. Registered as
// PSC_MISSIONS.custom, so every psc* entry point and the worker's psc-* messages serve a Problem with mission: 'custom'.
// A custom problem lists OBJECTIVES in priority order (protect units, hold a line, search an area, regain a datum, kill, own losses), 1-3
// THREATS (start region x behaviour x speed/depth spread) and a time window. A plan gives every unit a TASK (screen on the convoy guide, patrol a
// line, search a box, prosecute a datum, hold) plus sensors, helicopter dip patterns and sonobuoy fields, reusing the four missions' geometry
// (plannerBarrier pbr*, plannerArea par*, plannerProsecute ppr*, plannerScreen psc*).
// SCORING: seeded engagement trials with common random numbers (search / confirm / extra seed sets, as the four missions). Plans compare
// LEXICOGRAPHICALLY WITH NOISE TOLERANCE (pcuCompare): objective 1 decides when its paired per-trial difference lies outside the 95 % interval,
// otherwise objective 2, and so on; with no significant difference the first non-zero mean decides. mustMeet objectives are constraints:
// plans compare first on their met flags in priority order. Unlisted ownLosses and kill are appended as silent tie-breaks.
// TEMPLATES: pscTemplate(kind, state) turns today's four missions into custom problems; while such a problem is unedited (signature unchanged)
// the run uses that mission's own engine, so its figures are IDENTICAL to the old mission for the same seed (engine 'template:<kind>').
// MODEL LIMITS [placeholder assumptions, stated in the brief]: each threat is one submarine following the red doctrine (approach for 'attack',
// the transit doctrine otherwise); the screen station is relative to the first protected unit (the convoy guide); the search and attack unit
// forms on the first POSSUB HIGH (nearest escorts); fast analytic acoustics.
import { efsScenarioFromState } from './engageFromScenario.js';
import { engCreateWorld, engStep } from './engage.js';
import { ENG_NM, ENG_KYD, ENG_SENSORS, ENG_RED_DOCTRINE } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { terrainDepth } from './area.js';
import { sonarFromPreset } from './sensors.js';
import { makeRng, hashSeed } from '../common/rng.js';
import { plnWilson } from './plannerEval.js';
import { PSC_MISSIONS, PSC_SEA_WIND, PSC_LIGHT, PSC_DISCLAIMER, PSC_BANDS, pscBandOf, pscDepthBand, pscBandDepth, pscCanActive, pscAssignFreqs, pscPct, pscPts, pscRelWords, pscDefaultProblem, pscValidateProblem, pscRunGen, pscBriefText, pscAssessmentOf, pscClusters, pscRateIn, pscSectorOf, pscClassifyBlindspots } from './plannerScreen.js';
import { pbrGeom, pbrAt, pbrCoords, pbrSegments, pbrPatrolPoints, pbrDipPoints, pbrBuoyPoints, pbrClusters, pbrRateIn, pbrSegOf, pbrClassifyBlindspots, pbrAssessmentOf, pbrSegWords, PBR_PATTERNS, PBR_PAST_NM, PBR_GOAL_NM, PBR_START_NM } from './plannerBarrier.js';
import { parGeom, parAt, parUV, parCellOf, parPatrolPoints, parDipPoints, parBuoyPoints, parClusters, parRateIn, parClassifyBlindspots, parAssessmentOf, parPartWords, PAR_PATTERNS } from './plannerArea.js';
import { pprPatternPoints, pprDipPoints, pprBuoyPoints, pprClusters, pprRateIn, pprClassifyBlindspots, pprAssessmentOf, pprSectorOf, PPR_PROFILE, PPR_PATTERNS } from './plannerProsecute.js';

export const PCU_KINDS = ['protect', 'holdLine', 'searchArea', 'datum', 'kill', 'ownLosses'];
export const PCU_STARTS = ['area', 'box', 'sector', 'track', 'line', 'datum'];
export const PCU_BEHAVIOURS = ['attack', 'transit', 'cross', 'loiter', 'either', 'evade'];
export const PCU_TASKS = ['screen', 'patrol', 'search', 'prosecute', 'hold'];
export const PCU_HELO_PATTERNS = ['dip-ahead', 'dip-flank', 'buoy-barrier', 'dip-line', 'dip-area', 'dip-datum', 'dip-ring', 'reserve'];
// Trial counts per effort (same keys as PSC_EFFORT). A composite trial runs up to the window (0.3-0.7 s in Node with fast acoustics on a
// 4-unit, 2-objective problem; up to ~0.8 s when slow transits run the whole window): Quick about 30 s and Balanced about 2 min.
export const PCU_EFFORT = {
  quick: { search: 2, searchBudget: 14, confirm: 6, ablate: 3, extra: 2, full: 0, finalists: 1, reasons: 2, sens: 1 },
  balanced: { search: 4, searchBudget: 50, confirm: 12, ablate: 6, extra: 3, full: 0, finalists: 2, reasons: 4, sens: 2 },
  thorough: { search: 8, searchBudget: 200, confirm: 40, ablate: 12, extra: 10, full: 0, finalists: 3, reasons: 6, sens: 5 },
};
// Light for expected own losses [placeholder policy]: green <= 0.1 ships per trial, red above 0.3.
export const PCU_LOSS_LIGHT = { green: 0.1, red: 0.3 };
export const PCU_LABELS = { protect: 'Protected units survive', holdLine: 'Detected before crossing', searchArea: 'Detected in the area', datum: 'Regained from the datum', kill: 'Submarine killed', ownLosses: 'Own ships lost' };
const PCU_DEG = Math.PI / 180;
const PCU_SAMPLE_S = 300;
const pcuNorm = b => ((b % 360) + 360) % 360;
const pcuWrap = b => { const a = pcuNorm(b); return a > 180 ? a - 360 : a; };
const pcuClone = o => JSON.parse(JSON.stringify(o));
const pcuR1 = v => Math.round(v * 10) / 10;
const pcuR2 = v => Math.round(v * 100) / 100;
const pcuFin = (v, d) => (v !== null && v !== '' && v !== undefined && Number.isFinite(+v) ? +v : d);
const pcuClampN = (v, lo, hi, d) => Math.min(hi, Math.max(lo, pcuFin(v, d)));
const pcuBearing = (x0, y0, x1, y1) => pcuNorm(Math.atan2(x1 - x0, y1 - y0) / PCU_DEG);
const pcuNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const pcuSum = (rs, f) => rs.reduce((a, r) => a + f(r), 0);
const pcuPt = q => (q && q.x !== null && q.y !== null && q.x !== '' && q.y !== '' && Number.isFinite(+q.x) && Number.isFinite(+q.y) ? { x: +q.x, y: +q.y } : null);
const pcuBoxN = b => (b && [b.x0, b.y0, b.x1, b.y1].every(v => Number.isFinite(+v) && v !== null) ? { x0: Math.min(+b.x0, +b.x1), y0: Math.min(+b.y0, +b.y1), x1: Math.max(+b.x0, +b.x1), y1: Math.max(+b.y0, +b.y1) } : null);
const pcuOverlap = (a, b) => !!(a && b && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1);
const pcuRange2 = (v, lo, hi, d) => { const a = Array.isArray(v) && v.length === 2 ? v.map(x => pcuClampN(x, lo, hi, NaN)) : null; if (!a || a.some(x => !Number.isFinite(x))) return d.slice(); return a[0] <= a[1] ? a : [a[1], a[0]]; };
const pcuAtB = (p, brg, nm) => ({ x: p.x + nm * ENG_NM * Math.sin(brg * PCU_DEG), y: p.y + nm * ENG_NM * Math.cos(brg * PCU_DEG) });
const pcuForceOf = P => P.filter(p => p.side === 'blue' && ((p.kind === 'surface' && p.cls !== 'merchant') || p.kind === 'helicopter' || p.kind === 'fixedwing') && !p.areaBuoy && !p.barrierBuoy && !p.prosecuteBuoy && !p.pcuField);
const pcuLabel = o => o.label || PCU_LABELS[o.kind];
/** Furthest-on radius of a datum (nm) at 6 kn [placeholder], the size of search patterns, dip rings and buoy rings about it. */
export const pcuFurthestNm = o => Math.max(1, Math.min(20, o.errNm + 6 * o.timeLateMin / 60));

// ---------------- problem ----------------
/** Per objective, the indices of the threats that can affect it (protect, kill and ownLosses: all). */
export function pcuRelevant(P) {
  return P.objectives.map((o, j) => P.threats.map((_, k) => k).filter(k => {
    const t = P.threats[k], b = t.behaviour, st = t.start;
    if (o.kind === 'holdLine') return (b.kind === 'transit' && b.obj === j) || (st.kind === 'line' && st.obj === j);
    if (o.kind === 'searchArea') return ((b.kind === 'cross' || b.kind === 'either') && b.obj === j) || (b.kind === 'loiter' && pcuOverlap(b.box, o.box)) || (st.kind === 'box' && pcuOverlap(st.box, o.box));
    if (o.kind === 'datum') return (st.kind === 'datum' && st.obj === j) || (b.kind === 'evade' && b.obj === j);
    return true;
  }));
}
// Signature of the generic part of a problem (template binding): labels, mustMeet, effort and seed left out.
export const pcuSig = p => JSON.stringify([p.forceIds, p.transit, p.objectives.map(o => ({ ...o, label: undefined, mustMeet: undefined })), p.threats, p.window, p.constraints, p.uncertainty, p.tasks || null]);
function pcuUnitCourse(u) {
  const w = Array.isArray(u.waypoints) && u.waypoints.length ? u.waypoints[u.waypoints.length - 1] : null;
  if (w) return Math.round(pcuBearing(u.x, u.y, w.x, w.y));
  return Math.round(pcuNorm(Number.isFinite(u.order && u.order.course) ? u.order.course : u.course || 0));
}
/** Validated copy of a custom Problem: { problem, warnings, errors } (errors: the run refuses; each names the objective or threat). */
export function pcuValidateProblem(p, state = null) {
  const s = p && typeof p === 'object' ? p : {}, w = [], errors = [], P = (state && state.platforms) || [], byId = id => P.find(q => q.id === id);
  const nameOf = id => { const q = byId(id); return (q && (q.name || q.id)) || id; };
  const window = { durationH: pcuClampN(s.window && s.window.durationH, 0.5, 24, 4) };
  const objectives = [], map = [];
  const raw = Array.isArray(s.objectives) ? s.objectives : [];
  raw.forEach((o0, i) => {
    const o = o0 && typeof o0 === 'object' ? o0 : {}, tag = `Objective ${i + 1}`;
    map[i] = -1;
    if (!PCU_KINDS.includes(o.kind)) { w.push(`${tag}: unknown kind "${o.kind}"; left out`); return; }
    if ((o.kind === 'kill' || o.kind === 'ownLosses') && objectives.some(q => q.kind === o.kind)) { w.push(`${tag}: a second "${o.kind}" objective; left out`); return; }
    const mm = o.mustMeet === undefined || o.mustMeet === null || o.mustMeet === '' || !Number.isFinite(+o.mustMeet) ? null : o.kind === 'ownLosses' ? pcuClampN(o.mustMeet, 0, 20, 0) : pcuClampN(o.mustMeet, 0, 1, 0.9);
    const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 60) : null, b = { kind: o.kind, label, mustMeet: mm };
    map[i] = objectives.length;
    if (o.kind === 'protect') {
      const ids = (Array.isArray(o.unitIds) ? o.unitIds : []).map(String), okIds = state ? ids.filter(id => { const q = byId(id); return q && q.side === 'blue' && q.kind === 'surface'; }) : ids;
      if (okIds.length < ids.length) w.push(`${tag} (protect): ignored units that are not blue ships: ${ids.filter(x => !okIds.includes(x)).join(', ')}`);
      if (!okIds.length) { errors.push(`${tag} (protect): no blue ship to protect; choose at least one`); map[i] = -1; return; }
      const weight = pcuClampN(o.weight, 0.1, 10, 1);
      if (o.mode === 'each' && okIds.length > 1) okIds.forEach(id => objectives.push({ ...b, unitIds: [id], mode: 'all', weight, label: `${label || 'Survives'}: ${nameOf(id)}` }));
      else objectives.push({ ...b, unitIds: okIds, mode: 'all', weight });
    } else if (o.kind === 'holdLine') {
      const a = pcuPt(o.a), bb = pcuPt(o.b);
      if (!a || !bb) { errors.push(`${tag} (hold a line): pick both ends A and B`); map[i] = -1; return; }
      if (Math.hypot(bb.x - a.x, bb.y - a.y) < ENG_NM) { errors.push(`${tag} (hold a line): the line is shorter than 1 nm`); map[i] = -1; return; }
      objectives.push({ ...b, a, b: bb, side: ['left', 'right'].includes(o.side) ? o.side : 'either' });
    } else if (o.kind === 'searchArea') {
      const box = pcuBoxN(o.box);
      if (!box) { errors.push(`${tag} (search an area): pick two corners of the box`); map[i] = -1; return; }
      if (box.x1 - box.x0 < ENG_NM || box.y1 - box.y0 < ENG_NM) { errors.push(`${tag} (search an area): the box is smaller than 1 x 1 nm`); map[i] = -1; return; }
      const timeH = pcuClampN(o.timeH, 0.25, 24, window.durationH);
      if (timeH > window.durationH) w.push(`${tag}: time on task cut to the ${window.durationH} h window`);
      objectives.push({ ...b, box, timeH: Math.min(timeH, window.durationH) });
    } else if (o.kind === 'datum') {
      const pos = pcuPt(o.pos);
      if (!pos) { errors.push(`${tag} (datum): pick the datum position`); map[i] = -1; return; }
      const errNm = pcuClampN(o.errNm, 0.2, 30, 3), cd = o.courseDeg === null || o.courseDeg === undefined || o.courseDeg === '' || !Number.isFinite(+o.courseDeg) ? null : Math.round(pcuNorm(+o.courseDeg));
      let escapeNm = pcuClampN(o.escapeNm, 3, 60, 15);
      if (escapeNm <= errNm + 1) { escapeNm = pcuR1(errNm + 5); w.push(`${tag}: escape ring set to ${escapeNm} nm (outside the error circle)`); }
      objectives.push({ ...b, pos, timeLateMin: pcuClampN(o.timeLateMin, 0, 720, 30), errNm, courseDeg: cd, regainMin: Math.round(pcuClampN(o.regainMin, 10, 600, 60)), escapeNm });
    } else if (o.kind === 'kill') objectives.push(b);
    else {
      const ws = {}; for (const [k, v] of Object.entries(o.weights && typeof o.weights === 'object' ? o.weights : {})) if (Number.isFinite(+v)) ws[String(k)] = pcuClampN(v, 0, 10, 1);
      objectives.push({ ...b, weights: ws });
    }
  });
  if (objectives.length > 6) { w.push('more than 6 objectives; only the first 6 are used'); objectives.length = 6; }
  if (!objectives.length) errors.push('No objective: add at least one (for example protect a ship or hold a line).');
  const M = i => (Number.isInteger(+i) && map[+i] !== undefined && map[+i] >= 0 && map[+i] < objectives.length ? map[+i] : null);
  const firstOf = kind => { const j = objectives.findIndex(o => o.kind === kind); return j >= 0 ? j : null; };
  const prot = objectives.find(o => o.kind === 'protect'), hvuId = prot ? prot.unitIds[0] : null;
  // transit of the convoy guide
  let transit = null;
  if (hvuId) {
    const h = byId(hvuId), t = s.transit || {}, sp0 = h ? (Number.isFinite(h.order && h.order.speed) ? h.order.speed : h.speed) : 0;
    transit = { courseDeg: Math.round(pcuNorm(pcuFin(t.courseDeg, h ? pcuUnitCourse(h) : 0))), speedKn: pcuClampN(t.speedKn, 2, 30, Math.max(4, Math.round((sp0 || 0) / DYN_KN) || 12)) };
  }
  const subCls = [...new Set(P.filter(q => q.side === 'red' && q.kind === 'submarine').map(q => q.cls).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine'))];
  const threats = [], T0 = Array.isArray(s.threats) ? s.threats : [];
  if (T0.length > 3) w.push('more than 3 threats; only the first 3 are used');
  T0.slice(0, 3).forEach((t0, k) => {
    const t = t0 && typeof t0 === 'object' ? t0 : {}, tag = `Threat ${k + 1}`, st0 = t.start && typeof t.start === 'object' ? t.start : { kind: 'area' }, b0 = t.behaviour && typeof t.behaviour === 'object' ? t.behaviour : { kind: hvuId ? 'attack' : 'loiter' };
    let classes = (Array.isArray(t.classes) ? t.classes : []).filter(c => PLATFORM_CLASSES[c] && PLATFORM_CLASSES[c].kind === 'submarine');
    if (!classes.length) { if (Array.isArray(t.classes) && t.classes.length) w.push(`${tag}: classes not recognised; using the scenario's submarine classes`); classes = subCls.length ? subCls : ['submarineDiesel']; }
    const shipOk = id => { const q = byId(id); return !state || (q && q.side === 'blue' && q.kind === 'surface'); };
    let start = null;
    if (!PCU_STARTS.includes(st0.kind)) w.push(`${tag}: unknown start "${st0.kind}"; anywhere in the area used`);
    if (st0.kind === 'box') { const box = pcuBoxN(st0.box); if (box) start = { kind: 'box', box }; else errors.push(`${tag}: start box needs two corners`); }
    else if (st0.kind === 'sector' || st0.kind === 'track') {
      const unitId = st0.unitId ? String(st0.unitId) : hvuId;
      if (!unitId || !shipOk(unitId)) errors.push(`${tag}: start relative to a unit needs a blue ship (got "${unitId || ''}")`);
      else if (st0.kind === 'sector') start = { kind: 'sector', unitId, fromDeg: Math.round(pcuWrap(pcuFin(st0.fromDeg, -45))), toDeg: Math.round(pcuWrap(pcuFin(st0.toDeg, 45))), rangeNm: pcuRange2(st0.rangeNm, 1, 60, [10, 20]) };
      else start = { kind: 'track', unitId, lateralNm: pcuClampN(st0.lateralNm, 1, 30, 12) };
    } else if (st0.kind === 'line') { const j = M(st0.obj ?? (firstOf('holdLine') !== null ? raw.findIndex(o => o && o.kind === 'holdLine') : null)); if (j === null || objectives[j].kind !== 'holdLine') errors.push(`${tag}: "start before a line" must name a hold-line objective`); else start = { kind: 'line', obj: j, startNm: pcuClampN(st0.startNm, 2, 40, PBR_START_NM) }; }
    else if (st0.kind === 'datum') { const j = M(st0.obj ?? raw.findIndex(o => o && o.kind === 'datum')); if (j === null || objectives[j].kind !== 'datum') errors.push(`${tag}: "start at a datum" must name a datum objective`); else start = { kind: 'datum', obj: j }; }
    if (!start) start = { kind: 'area' };
    let behaviour = null;
    const rawIdx = kind => raw.findIndex(o => o && o.kind === kind);
    if (!PCU_BEHAVIOURS.includes(b0.kind)) { w.push(`${tag}: unknown behaviour "${b0.kind}"`); }
    if (b0.kind === 'attack') {
      if (!hvuId) errors.push(`${tag}: "attack" needs a protect objective (the unit it attacks)`);
      else { if (b0.unitId && String(b0.unitId) !== hvuId) w.push(`${tag}: attacks the convoy guide ${nameOf(hvuId)} (the red doctrine targets the main protected unit)`); behaviour = { kind: 'attack', unitId: hvuId }; }
    } else if (b0.kind === 'transit') {
      const g = pcuPt(b0.goal), j = b0.obj !== undefined && b0.obj !== null ? M(b0.obj) : g ? null : M(rawIdx('holdLine'));
      if (j !== null && objectives[j].kind === 'holdLine') behaviour = { kind: 'transit', obj: j };
      else if (g) behaviour = { kind: 'transit', goal: g };
      else errors.push(`${tag}: "transit" needs a hold-line objective or a goal point`);
    } else if (b0.kind === 'cross' || b0.kind === 'either') {
      const j = M(b0.obj ?? rawIdx('searchArea'));
      if (j === null || objectives[j].kind !== 'searchArea') errors.push(`${tag}: "${b0.kind}" must name a search-area objective`); else behaviour = { kind: b0.kind, obj: j };
    } else if (b0.kind === 'evade') {
      const j = M(b0.obj ?? rawIdx('datum'));
      if (j === null || objectives[j].kind !== 'datum') errors.push(`${tag}: "evade" must name a datum objective`);
      else behaviour = { kind: 'evade', obj: j, attackShare: hvuId ? pcuClampN(b0.attackShare, 0, 1, 0) : 0 };
    }
    if (!behaviour && (b0.kind === 'loiter' || !PCU_BEHAVIOURS.includes(b0.kind))) {
      const sa = objectives.find(o => o.kind === 'searchArea'), box = pcuBoxN(b0.box) || (start.kind === 'box' ? start.box : null) || (sa ? sa.box : null);
      if (box) behaviour = { kind: 'loiter', box }; else errors.push(`${tag}: "loiter" needs a box (its own, the start box or a search-area objective)`);
    }
    if (!behaviour) behaviour = { kind: 'loiter', box: { x0: -ENG_NM, y0: -ENG_NM, x1: ENG_NM, y1: ENG_NM } };
    const th = { classes, start, behaviour, speedKn: pcuRange2(t.speedKn, 1, 30, [3, 8]), depthM: pcuRange2(t.depthM, 20, 500, [50, 250]) };
    if (['quiet', 'deep', 'fast', 'mixed'].includes(t.evasion)) th.evasion = t.evasion;
    if (t.id) th.id = String(t.id).slice(0, 24);
    threats.push(th);
  });
  if (!threats.length) errors.push('No threat: add at least one submarine (start and behaviour).');
  const c = s.constraints || {}, u = s.uncertainty || {};
  const constraints = {
    emcon: c.emcon === 'passive' ? 'passive' : 'active-allowed', minSepNm: pcuClampN(c.minSepNm, 0.2, 10, 1.5), maxStationNm: pcuClampN(c.maxStationNm, 1, 30, 8), torpedoDefenceNm: pcuClampN(c.torpedoDefenceNm, 0.5, 15, 3), maxOffNm: pcuClampN(c.maxOffNm, 0, 20, 5),
    helo: { available: !(c.helo && c.helo.available === false), maxAirborne: Math.round(pcuClampN(c.helo && c.helo.maxAirborne, 0, 8, 1)) },
    buoys: { available: !(c.buoys && c.buoys.available === false), max: Math.round(pcuClampN(c.buoys && c.buoys.max, 0, 16, 8)) },
    weapons: { ships: !(c.weapons && c.weapons.ships === false), helos: !(c.weapons && c.weapons.helos === false) },
    attack: ['planner', 'probable', 'certain'].includes(c.attack) ? c.attack : 'planner',
  };
  if (constraints.maxStationNm < constraints.minSepNm) { constraints.maxStationNm = constraints.minSepNm; w.push('maxStationNm raised to minSepNm'); }
  let forceIds = Array.isArray(s.forceIds) ? s.forceIds.map(String) : pcuForceOf(P).map(q => q.id);
  if (state) {
    const okF = new Set(pcuForceOf(P).map(q => q.id)), bad = forceIds.filter(id => !okF.has(id));
    if (bad.length) { w.push(`force units ignored (not blue warships or aircraft): ${bad.join(', ')}`); forceIds = forceIds.filter(id => okF.has(id)); }
    if (!forceIds.some(id => { const q = byId(id); return q && q.kind === 'surface'; })) errors.push('No blue warship in the force: add at least one.');
  }
  // task locks { unitId: kind } or { unitId: { kind, obj } } (obj = objective index of that kind); kept only for force units and kinds the objectives allow
  const tasks = {}, famOk = { screen: 'protect', patrol: 'holdLine', search: 'searchArea', prosecute: 'datum' };
  for (const [id, v0] of Object.entries(s.tasks && typeof s.tasks === 'object' ? s.tasks : {})) {
    const v = typeof v0 === 'string' ? { kind: v0 } : v0 && typeof v0 === 'object' ? v0 : {}, kind = v.kind;
    if (!PCU_TASKS.includes(kind)) { w.push(`task lock for ${id}: unknown task "${kind}"; ignored`); continue; }
    if (!forceIds.includes(String(id))) { w.push(`task lock for ${id}: not a unit of the force; ignored`); continue; }
    if (famOk[kind] && !objectives.some(o => o.kind === famOk[kind])) { w.push(`task lock for ${nameOf(id)}: "${kind}" needs a ${famOk[kind]} objective; ignored`); continue; }
    const j = v.obj !== undefined && v.obj !== null ? M(v.obj) : null;
    if (j !== null && famOk[kind] && objectives[j].kind === famOk[kind] && kind !== 'screen') tasks[String(id)] = { kind, obj: j };
    else { if (v.obj !== undefined && v.obj !== null) w.push(`task lock for ${nameOf(id)}: objective ${+v.obj + 1} is not a ${famOk[kind] || kind} objective; any of that kind allowed`); tasks[String(id)] = kind; }
  }
  const out = {
    mission: 'custom', name: typeof s.name === 'string' ? s.name.slice(0, 60) : 'Custom mission', forceIds, transit, objectives, threats, window, constraints,
    uncertainty: { layerDepthM: pcuClampN(u.layerDepthM, 0, 200, 20), frontNm: pcuClampN(u.frontNm, 0, 30, 3), seaState: Math.round(pcuClampN(u.seaState, 0, 3, 1)) },
    effort: PCU_EFFORT[s.effort] ? s.effort : 'balanced', seed: Math.round(pcuFin(s.seed, 1)) >>> 0,
  };
  if (Object.keys(tasks).length) out.tasks = tasks;
  if (s.template && typeof s.template === 'object' && ['screen', 'barrier', 'area', 'prosecute'].includes(s.template.kind) && s.template.base && typeof s.template.sig === 'string') out.template = s.template;
  if (objectives.length && threats.length) pcuRelevant(out).forEach((ks, j) => {
    const o = objectives[j];
    if (!ks.length && o.kind === 'holdLine') errors.push(`Objective ${j + 1} (${pcuLabel(o)}): no threat crosses it; set a threat to transit it or to start before it`);
    if (!ks.length && o.kind === 'searchArea') errors.push(`Objective ${j + 1} (${pcuLabel(o)}): no threat enters the box; set a threat to loiter in it, cross it or start in it`);
    if (!ks.length && o.kind === 'datum') errors.push(`Objective ${j + 1} (${pcuLabel(o)}): no threat starts at this datum; set a threat to start there or evade from it`);
  });
  return { problem: out, warnings: w, errors };
}

// ---------------- templates ----------------
const PCU_TPL_NAME = { screen: 'Screen an HVU in transit', barrier: 'Barrier: stop a submarine crossing a line', area: 'Area search', prosecute: 'Prosecute a datum' };
/** Custom problem equivalent to one of today's four missions (base: an existing classic problem of that kind, else its default). */
export function pscTemplate(kind, state, base0 = null) {
  if (!PCU_TPL_NAME[kind]) throw new Error(`pscTemplate: unknown kind "${kind}"`);
  const base = pscValidateProblem(base0 ? { ...base0, mission: kind } : pscDefaultProblem(state, kind), state).problem, C = base.constraints, T = base.threat;
  const out = { mission: 'custom', name: PCU_TPL_NAME[kind], forceIds: base.forceIds.slice(), objectives: [], threats: [], window: { durationH: 4 },
    constraints: { emcon: C.emcon, minSepNm: C.minSepNm, helo: { ...C.helo }, buoys: { available: C.buoys.available, max: C.buoys.max ?? 8 } }, uncertainty: { layerDepthM: base.uncertainty.layerDepthM, frontNm: base.uncertainty.frontNm, seaState: base.uncertainty.seaState }, effort: base.effort, seed: base.seed };
  const n = Math.max(1, T.count || 1);
  if (kind === 'screen') {
    out.forceIds = base.forceIds.slice(); out.transit = { courseDeg: base.transit.courseDeg, speedKn: base.transit.speedKn }; out.window.durationH = base.transit.durationH;
    Object.assign(out.constraints, { maxStationNm: C.maxStationNm, torpedoDefenceNm: C.torpedoDefenceNm });
    out.objectives = [{ kind: 'protect', unitIds: [base.hvuId], label: 'HVU survives' }, { kind: 'ownLosses', label: 'Escort losses', weights: { [base.hvuId]: 0 } }];
    for (let k = 0; k < n; k++) out.threats.push({ classes: T.classes.slice(), start: T.from && T.from.sectorDeg ? { kind: 'sector', unitId: base.hvuId, fromDeg: T.from.sectorDeg[0], toDeg: T.from.sectorDeg[1], rangeNm: [10, 20] } : { kind: 'track', unitId: base.hvuId, lateralNm: base.uncertainty.threatStartSpread === 'narrow' ? 6 : 12 }, behaviour: { kind: 'attack', unitId: base.hvuId }, speedKn: [4, 4], depthM: [50, 280] });
  } else if (kind === 'barrier') {
    out.window.durationH = base.durationH; out.constraints.maxOffNm = C.maxOffNm;
    out.objectives = [{ kind: 'holdLine', a: { ...base.line.a }, b: { ...base.line.b }, side: T.from === 'either' ? 'either' : T.from }, { kind: 'kill' }, { kind: 'ownLosses', label: 'Escort losses' }];
    for (let k = 0; k < n; k++) out.threats.push({ classes: T.classes.slice(), start: { kind: 'line', obj: 0, startNm: PBR_START_NM }, behaviour: { kind: 'transit', obj: 0 }, speedKn: T.speedKn.slice(), depthM: T.depthM.slice() });
  } else if (kind === 'area') {
    out.window.durationH = base.durationH;
    const box = { x0: base.area.x0, y0: base.area.y0, x1: base.area.x1, y1: base.area.y1 };
    out.objectives = [{ kind: 'searchArea', box, timeH: base.durationH }, { kind: 'ownLosses', label: 'Escort losses' }];
    for (let k = 0; k < n; k++) out.threats.push({ classes: T.classes.slice(), start: { kind: 'box', box: { ...box } }, behaviour: T.behaviour === 'loiter' ? { kind: 'loiter', box: { ...box } } : T.behaviour === 'transit' ? { kind: 'cross', obj: 0 } : { kind: 'either', obj: 0 }, speedKn: T.speedKn.slice(), depthM: T.depthM.slice() });
  } else {
    const D = base.datum; out.window.durationH = base.timeLimitH;
    Object.assign(out.constraints, { minSepNm: C.minSepNm, weapons: { ...C.weapons }, attack: C.attack });
    out.objectives = [{ kind: 'kill' }, { kind: 'datum', pos: { x: D.x, y: D.y }, timeLateMin: D.timeLateMin, errNm: D.errorNm, courseDeg: D.courseDeg, regainMin: base.reacqMin, escapeNm: T.escapeNm }, { kind: 'ownLosses', label: 'Ships lost (HVU counts double)', weights: base.hvuId ? { [base.hvuId]: 2 } : {} }];
    if (base.hvuId) { out.objectives.push({ kind: 'protect', unitIds: [base.hvuId], label: 'HVU survives' }); const h = (state.platforms || []).find(q => q.id === base.hvuId); if (h) out.transit = { courseDeg: pcuUnitCourse(h), speedKn: Math.max(4, Math.round((h.speed || 0) / DYN_KN) || 10) }; }
    const pr = T.evasion === 'mixed' ? ['quiet', 'deep', 'fast'] : [T.evasion];
    out.threats.push({ classes: T.classes.slice(), start: { kind: 'datum', obj: 1 }, behaviour: { kind: 'evade', obj: 1, attackShare: !base.hvuId ? 0 : T.intent === 'attack' ? 1 : T.intent === 'mixed' ? 0.5 : 0 }, evasion: T.evasion,
      speedKn: [Math.min(...pr.map(k => PPR_PROFILE[k].kn[0])), Math.max(...pr.map(k => PPR_PROFILE[k].kn[1]))], depthM: [Math.min(...pr.map(k => PPR_PROFILE[k].depthM[0])), Math.max(...pr.map(k => PPR_PROFILE[k].depthM[1]))] });
  }
  const v = pcuValidateProblem(out, state);
  if (v.errors.length) throw new Error('pscTemplate: ' + v.errors.join('; '));
  v.problem.template = { kind, base, sig: pcuSig(v.problem) };
  return v.problem;
}
/** Default custom problem: the screen template when the scenario has a merchant (an HVU), else the area template. */
export function pcuDefaultProblem(state) {
  const P = (state && state.platforms) || [];
  return pscTemplate(P.some(p => p.side === 'blue' && p.kind === 'surface' && p.cls === 'merchant') ? 'screen' : 'area', state);
}

// ---------------- context and plans ----------------
// Geometry per objective from the problem alone (pure): line {G, K}, box {G}, datum {D}.
export function pcuGeo(problem) {
  return problem.objectives.map(o => (o.kind === 'holdLine' ? (G => ({ G, K: pbrSegments(G) }))(pbrGeom(o)) : o.kind === 'searchArea' ? { G: parGeom(o.box) } : o.kind === 'datum' ? { D: { x: o.pos.x, y: o.pos.y, timeLateMin: o.timeLateMin, errorNm: o.errNm, courseDeg: o.courseDeg }, R: pcuFurthestNm(o) } : null));
}
/** Context: base engagement scenario (force + protected units + threats), geometry, relevance, layer, sea state, loss weights, current plan. */
export function pcuContext(state, problem) {
  const P0 = state.platforms || [], prot = problem.objectives.filter(o => o.kind === 'protect'), hvuId = prot.length ? prot[0].unitIds[0] : null;
  const protIds = [...new Set(prot.flatMap(o => o.unitIds))], keep = new Set([...problem.forceIds, ...protIds]);
  const st = { ...state, planner: { ...(state.planner && typeof state.planner === 'object' ? state.planner : {}), hvuId, barrier: null, area: null, prosecute: null } };
  st.platforms = P0.filter(p => (p.side !== 'blue' || keep.has(p.id) || (p.kind === 'buoy' && !p.areaBuoy && !p.barrierBuoy && !p.prosecuteBuoy && !p.pcuField)) && !(p.side === 'blue' && p.cls === 'merchant' && !protIds.includes(p.id)));
  if (!st.platforms.some(p => p.side === 'red' && p.kind === 'submarine')) st.platforms.push({ id: 'pcu_sub', name: 'Submarine', side: 'red', kind: 'submarine', cls: problem.threats[0].classes[0], x: 0, y: 0, z: 100, course: 0, speed: 2 });
  const r = efsScenarioFromState(st, { name: 'Custom mission trial', noThreats: true });
  if (r.errors.length) throw new Error('planner: the scenario cannot be played out: ' + r.errors.join('; '));
  const base = r.scenario, escorts = base.platforms.filter(p => p.side === 'blue' && p.role === 'escort'), helos = base.platforms.filter(p => p.side === 'blue' && p.role === 'helo');
  if (!escorts.length) throw new Error('planner: the custom mission needs at least one blue warship in the force');
  const O = state.ocean || {}, layer0 = Number.isFinite(O.mixedLayerDepth) && O.mixedLayerDepth > 0 ? O.mixedLayerDepth : 60;
  const wind0 = state.noise && Number.isFinite(state.noise.wind) ? state.noise.wind : 6;
  let ss0 = 0; PSC_SEA_WIND.forEach((v, i) => { if (Math.abs(v - wind0) < Math.abs(PSC_SEA_WIND[ss0] - wind0)) ss0 = i; });
  const geo = pcuGeo(problem), src = Object.fromEntries(P0.map(p => [p.id, p]));
  // problem region (start 'area'): every objective's geometry, the protected units and the force, plus 10 nm
  const xs = [], ys = [];
  problem.objectives.forEach((o, j) => { if (o.kind === 'holdLine') { xs.push(o.a.x, o.b.x); ys.push(o.a.y, o.b.y); } if (o.kind === 'searchArea') { xs.push(o.box.x0, o.box.x1); ys.push(o.box.y0, o.box.y1); } if (o.kind === 'datum') { xs.push(o.pos.x - o.escapeNm * ENG_NM, o.pos.x + o.escapeNm * ENG_NM); ys.push(o.pos.y - o.escapeNm * ENG_NM, o.pos.y + o.escapeNm * ENG_NM); } });
  for (const id of keep) if (src[id]) { xs.push(src[id].x); ys.push(src[id].y); }
  if (!xs.length) { xs.push(0); ys.push(0); }
  const pad = 10 * ENG_NM, region = { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
  const OL = problem.objectives.find(o => o.kind === 'ownLosses'), lw = {};
  for (const o of prot) for (const id of o.unitIds) lw[id] = Math.max(lw[id] || 0, o.weight);
  if (OL) Object.assign(lw, OL.weights || {});
  const keys = problem.objectives.slice();
  if (!keys.some(o => o.kind === 'ownLosses')) keys.push({ kind: 'ownLosses', label: null, mustMeet: null, tie: true });
  if (!keys.some(o => o.kind === 'kill')) keys.push({ kind: 'kill', label: null, mustMeet: null, tie: true });
  const ctx = { state: st, problem, base, warnings: r.warnings.filter(t => !/high-value unit/.test(t)), hvuId: base.platforms.some(p => p.role === 'hvu' && p.id === hvuId) ? hvuId : null, protIds, escorts, helos, layer0, ss0, geo, region, rel: pcuRelevant(problem), keys,
    lossW: id => (lw[id] !== undefined ? lw[id] : 1), names: Object.fromEntries(base.platforms.map(p => [p.id, p.name])), src,
    /* v67: protected ships other than the convoy guide that a screen station can be kept on (station.ref) */
    otherProt: protIds.filter(id => id !== hvuId && base.platforms.some(p => p.id === id && p.side === 'blue' && PLATFORM_CLASSES[p.cls] && PLATFORM_CLASSES[p.cls].kind === 'surface')) };
  ctx.current = pcuPlanFromState(state, problem, ctx);
  return ctx;
}
/** True when a task is well formed for this problem (its objective index points at the right kind). */
export function pcuTaskOk(t, problem) {
  if (!t || !PCU_TASKS.includes(t.kind)) return false;
  const o = Number.isInteger(t.obj) ? problem.objectives[t.obj] : null, fin = ks => ks.every(k => Number.isFinite(t[k]));
  if (t.kind === 'hold') return true;
  if (t.kind === 'screen') return fin(['relBrgDeg', 'rangeNm']) && problem.objectives.some(q => q.kind === 'protect') && (t.ref === undefined || t.ref === null || problem.objectives.some(q => q.kind === 'protect' && q.unitIds.includes(t.ref)));
  if (t.kind === 'patrol') return !!o && o.kind === 'holdLine' && PBR_PATTERNS.includes(t.pattern) && fin(['f0', 'f1', 'offNm']);
  if (t.kind === 'search') return !!o && o.kind === 'searchArea' && PAR_PATTERNS.includes(t.pattern) && fin(['u0', 'v0', 'u1', 'v1']);
  return (t.obj === null || (!!o && o.kind === 'datum')) && ['lead', 'support'].includes(t.role) && (t.pattern === null || (t.pattern && PPR_PATTERNS.includes(t.pattern.kind) && [t.pattern.sizeNm, t.pattern.rotDeg, t.pattern.speedKn].every(Number.isFinite)));
}
const pcuHeloOk = (h, problem) => !!h && PCU_HELO_PATTERNS.includes(h.pattern) && (['reserve', 'dip-ahead', 'dip-flank', 'buoy-barrier'].includes(h.pattern) || (Number.isInteger(h.obj) && problem.objectives[h.obj] && problem.objectives[h.obj].kind === ({ 'dip-line': 'holdLine', 'dip-area': 'searchArea', 'dip-datum': 'datum', 'dip-ring': 'datum' })[h.pattern]));
/**
 * The CURRENT disposition as a custom Plan: a unit carrying a custom task recorded by a previous apply keeps it; otherwise an escort within
 * 25 nm of the convoy guide screens at its present relative position, any other escort holds its Scenario course; helicopters keep a recorded
 * pattern or stay in reserve; Planner-laid custom buoy fields come back as the plan's buoys.
 */
export function pcuPlanFromState(state, problem, ctx0 = null) {
  const ctx = ctx0 || pcuContext(state, problem), P = state.platforms || [], hvuId = ctx.hvuId, h = hvuId ? P.find(q => q.id === hvuId) : null, course = problem.transit ? problem.transit.courseDeg : 0, units = [];
  const passive = problem.constraints.emcon === 'passive', jd = problem.objectives.findIndex(o => o.kind === 'datum'), jp0 = problem.objectives.findIndex(o => o.kind === 'protect'), jp = jp0 < 0 ? Infinity : jp0;
  // the current plan of a datum ranked before protection is the doctrine prosecution (as the Prosecution mission's current plan)
  for (const e of ctx.escorts) {
    const p = P.find(q => q.id === e.id) || e;
    let task = pcuTaskOk(p.customTask, problem) ? pcuClone(p.customTask) : null;
    if (task && task.kind === 'screen' && !h) task = null;
    if (!task && h && !(jd >= 0 && jd < jp)) {
      if (p.station && Number.isFinite(p.station.relBrgDeg) && Number.isFinite(p.station.rangeNm)) task = { kind: 'screen', relBrgDeg: pcuWrap(p.station.relBrgDeg), rangeNm: p.station.rangeNm };
      else { const r = Math.hypot(p.x - h.x, p.y - h.y) / ENG_NM; if (r <= 25) task = { kind: 'screen', relBrgDeg: Math.round(pcuWrap(pcuBearing(h.x, h.y, p.x, p.y) - course)), rangeNm: pcuR1(r) }; }
    }
    if (!task && jd >= 0) { task = { kind: 'prosecute', obj: jd, role: units.some(q => q.task && q.task.kind === 'prosecute' && q.task.role === 'lead') ? 'support' : 'lead', pattern: null }; }
    if (!task) task = { kind: 'hold' };
    const mode = p.screen && p.screen.mode === 'active' && !passive ? 'active' : 'passive';
    const sensors = e.sensors.map(k => {
      const def = ENG_SENSORS[k], son = p.sonar && p.sonar.preset && ({ hullLF: 'hull', vds: 'vds', towed: 'towed' })[p.sonar.preset] === k ? p.sonar : null;
      return { kind: k, mode: pscCanActive(k) ? mode : 'passive', depthM: k === 'hull' ? def.depth : Math.round(son && Number.isFinite(son.depth) ? son.depth : def.depth), freqHz: Math.round(son && Number.isFinite(son.f) ? son.f : def.f) };
    });
    units.push({ id: e.id, name: e.name, task, sensors, helo: null });
  }
  for (const e of ctx.helos) {
    const p = P.find(q => q.id === e.id) || e;
    let helo = pcuHeloOk(p.customHelo, problem) ? pcuClone(p.customHelo) : p.heloPlan && h && ['dip-ahead', 'dip-flank', 'buoy-barrier'].includes(p.heloPlan.pattern) ? { pattern: p.heloPlan.pattern, intervalMin: pcuClampN(p.heloPlan.intervalMin, 5, 120, 20) } : { pattern: 'reserve', intervalMin: 20 };
    if (!problem.constraints.helo.available) helo = { pattern: 'reserve', intervalMin: 20 };
    units.push({ id: e.id, name: e.name, task: null, sensors: [{ kind: 'dip', mode: passive ? 'passive' : 'active', depthM: 150, freqHz: ENG_SENSORS.dip.f }], helo });
  }
  const specs = [...new Set(P.filter(q => q.kind === 'buoy' && typeof q.pcuField === 'string').map(q => q.pcuField))].map(t => { try { return JSON.parse(t); } catch { return null; } }).filter(b => b && Number.isInteger(b.obj) && problem.objectives[b.obj] && problem.objectives[b.obj].kind === ({ line: 'holdLine', field: 'searchArea', ring: 'datum' })[b.kind]);
  return { mission: 'custom', hvuId, courseDeg: problem.transit ? problem.transit.courseDeg : null, attack: problem.constraints.attack === 'probable' ? 'probable' : 'certain', units, buoys: specs, geo: problem.objectives.map(o => ({ kind: o.kind, ...(o.a ? { a: o.a, b: o.b } : {}), ...(o.box ? { box: o.box } : {}), ...(o.pos ? { pos: o.pos, errNm: o.errNm, timeLateMin: o.timeLateMin, courseDeg: o.courseDeg } : {}) })) };
}
const pcuPlanKey = plan => JSON.stringify([plan.attack, plan.units.map(u => [u.id, u.task, u.sensors.map(s => [s.mode, s.depthM, s.freqHz]), u.helo]), plan.buoys]);
const pcuStation = (rel, r) => ({ x: r * Math.sin(rel * PCU_DEG), y: r * Math.cos(rel * PCU_DEG) });
// Pattern of a prosecution task (default: an expanding square the size of the furthest-on circle).
const pcuProsPattern = (g, t) => t.pattern || { kind: 'expanding-square', sizeNm: pcuR1(g.R), rotDeg: 0, speedKn: 10 };
/** Patrol loop of a ship's task as map points {x, y, speedKn}, or null (screen / hold / prosecution of the first contact). */
export function pcuTaskPoints(geo, u) {
  const t = u.task; if (!t || !Number.isInteger(t.obj) || !geo[t.obj]) return null;
  if (t.kind === 'patrol') return pbrPatrolPoints(geo[t.obj].G, t);
  if (t.kind === 'search') return parPatrolPoints(geo[t.obj].G, t, u.id);
  if (t.kind === 'prosecute') return pprPatternPoints(geo[t.obj].D, pcuProsPattern(geo[t.obj], t));
  return null;
}
/** Dip points of a geometry-bound helicopter pattern, or null (HVU-relative patterns and reserve). */
export function pcuDipPoints(geo, h) {
  if (!h || !geo[h.obj]) return null;
  if (h.pattern === 'dip-line') return pbrDipPoints(geo[h.obj].G, h);
  if (h.pattern === 'dip-area') return parDipPoints(geo[h.obj].G, h);
  if (h.pattern === 'dip-datum' || h.pattern === 'dip-ring') return pprDipPoints(geo[h.obj].D, h);
  return null;
}
/** Sonobuoy positions of a plan's buoy field. */
export function pcuBuoyPoints(geo, b) { const g = geo[b.obj]; if (!g) return []; return b.kind === 'line' ? pbrBuoyPoints(g.G, b) : b.kind === 'field' ? parBuoyPoints(g.G, b) : pprBuoyPoints(g.D, b); }
const pcuHeloRel = h => !!h && ['dip-ahead', 'dip-flank', 'buoy-barrier'].includes(h.pattern);
// Task locks: the lock of a unit as { kind, obj | null } or null; helicopter dip patterns per task family.
const PCU_HELO_FAM = { screen: ['dip-ahead', 'dip-flank', 'buoy-barrier'], patrol: ['dip-line'], search: ['dip-area'], prosecute: ['dip-datum', 'dip-ring'], hold: ['reserve'] };
const pcuLockOf = (problem, id) => { const v = problem.tasks && problem.tasks[id]; return !v ? null : typeof v === 'string' ? { kind: v, obj: null } : { kind: v.kind, obj: Number.isInteger(v.obj) ? v.obj : null }; };
const pcuHeloFamOf = h => Object.keys(PCU_HELO_FAM).find(k => PCU_HELO_FAM[k].includes(h ? h.pattern : 'reserve'));
const pcuLockMet = (L, kind, obj) => !L || (L.kind === kind && (L.obj === null || L.obj === obj));
// Default task / dip pattern of a locked family (pure: from the problem alone).
function pcuLockDefault(problem, L, isHelo) {
  const C = problem.constraints, j = L.obj !== null ? L.obj : problem.objectives.findIndex(o => o.kind === ({ patrol: 'holdLine', search: 'searchArea', prosecute: 'datum' })[L.kind]), o = problem.objectives[j];
  if (isHelo) {
    if (L.kind === 'screen') return { pattern: 'dip-ahead', intervalMin: 20 };
    if (L.kind === 'patrol') return { pattern: 'dip-line', obj: j, f0: 0, f1: 1, intervalMin: 20 };
    if (L.kind === 'search') return { pattern: 'dip-area', obj: j, u0: 0, v0: 0, u1: 1, v1: 1, intervalMin: 20 };
    if (L.kind === 'prosecute') return { pattern: 'dip-datum', obj: j, radiusNm: pcuR1(o.errNm), intervalMin: 20 };
    return { pattern: 'reserve', intervalMin: 20 };
  }
  if (L.kind === 'screen') return { kind: 'screen', relBrgDeg: 0, rangeNm: pcuR1(Math.min(C.maxStationNm, Math.max(C.torpedoDefenceNm + 1, 0.6 * C.maxStationNm))) };
  if (L.kind === 'patrol') return { kind: 'patrol', obj: j, pattern: 'station', f0: 0.5, f1: 0.5, offNm: 0 };
  if (L.kind === 'search') return { kind: 'search', obj: j, pattern: 'sector', u0: 0, v0: 0, u1: 1, v1: 1 };
  if (L.kind === 'prosecute') return { kind: 'prosecute', obj: j, role: 'support', pattern: { kind: 'expanding-square', sizeNm: pcuR1(pcuFurthestNm(o)), rotDeg: 0, speedKn: 10 } };
  return { kind: 'hold' };
}
/** Constraint violations of a plan: [text]. */
export function pcuCheckPlan(plan, problem) {
  const C = problem.constraints, out = [], st = plan.units.filter(u => u.task && u.task.kind === 'screen'), hasH = !!plan.hvuId;
  for (const u of st) {
    if (!hasH) out.push(`${u.name || u.id}: a screen needs a protected unit`);
    if (u.task.rangeNm > C.maxStationNm + 1e-6) out.push(`${u.name || u.id} station ${pcuR1(u.task.rangeNm)} nm is beyond the ${C.maxStationNm} nm limit`);
    if (u.task.rangeNm < C.minSepNm - 1e-6) out.push(`${u.name || u.id} is closer than ${C.minSepNm} nm to the protected unit`);
  }
  for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { if ((st[i].task.ref || '') !== (st[j].task.ref || '')) continue; const a = pcuStation(st[i].task.relBrgDeg, st[i].task.rangeNm), b = pcuStation(st[j].task.relBrgDeg, st[j].task.rangeNm); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm - 1e-6) out.push(`${st[i].name || st[i].id} and ${st[j].name || st[j].id} are closer than ${C.minSepNm} nm`); }
  const gst = st.filter(u => !u.task.ref);
  if (gst.length && !gst.some(u => u.task.rangeNm <= C.torpedoDefenceNm + 1e-6)) out.push(`no escort within ${C.torpedoDefenceNm} nm of the protected unit (torpedo defence)`);
  for (const u of plan.units) if (u.task && u.task.kind === 'patrol') { if (Math.abs(u.task.offNm) > C.maxOffNm + 1e-6) out.push(`${u.name || u.id} patrols ${pcuR1(Math.abs(u.task.offNm))} nm off the line (limit ${C.maxOffNm} nm)`); if (Math.min(u.task.f0, u.task.f1) < -1e-6 || Math.max(u.task.f0, u.task.f1) > 1 + 1e-6) out.push(`${u.name || u.id} patrols beyond the ends of the line`); }
  if (C.emcon === 'passive' && (plan.units.some(u => !u.helo && u.sensors.some(s => s.mode === 'active')) || plan.buoys.some(b => b.type === 'buoyA'))) out.push('active sonar planned under passive emission control');
  if (plan.units.filter(u => u.helo && u.helo.pattern !== 'reserve').length > (C.helo.available ? C.helo.maxAirborne : 0)) out.push('more helicopters airborne than allowed');
  if (!hasH && plan.units.some(u => pcuHeloRel(u.helo))) out.push('a helicopter screens a protected unit that does not exist');
  const nb = plan.buoys.reduce((a, b) => a + b.n, 0);
  if (nb && (!C.buoys.available || nb > C.buoys.max)) out.push(C.buoys.available ? `more than ${C.buoys.max} sonobuoys` : 'sonobuoys not available');
  for (const u of plan.units) { const L = pcuLockOf(problem, u.id); if (!L) continue; const ok = u.helo ? pcuLockMet(L, pcuHeloFamOf(u.helo), Number.isInteger(u.helo.obj) ? u.helo.obj : null) : pcuLockMet(L, (u.task || { kind: 'hold' }).kind, Number.isInteger(u.task && u.task.obj) ? u.task.obj : null); if (!ok) out.push(`${u.name || u.id} is locked to the ${L.kind} task`); }
  if (C.attack !== 'planner' && plan.attack !== C.attack) out.push(`weapon release fixed at ${C.attack === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'}`);
  return out;
}
/** Nearest plan that meets the constraints. */
export function pcuRepairPlan(plan0, problem) {
  const C = problem.constraints, plan = pcuClone(plan0), hasH = !!plan.hvuId;
  for (const u of plan.units) {
    const L = pcuLockOf(problem, u.id); if (!L) continue;
    if (u.helo) { if (!pcuLockMet(L, pcuHeloFamOf(u.helo), Number.isInteger(u.helo.obj) ? u.helo.obj : null)) u.helo = pcuLockDefault(problem, L, true); }
    else if (!pcuLockMet(L, (u.task || { kind: 'hold' }).kind, Number.isInteger(u.task && u.task.obj) ? u.task.obj : null)) u.task = pcuLockDefault(problem, L, false);
  }
  for (const u of plan.units) if (u.task && u.task.kind === 'screen' && !hasH) u.task = { kind: 'hold' };
  const st = plan.units.filter(u => u.task && u.task.kind === 'screen');
  for (const u of st) u.task.rangeNm = pcuR1(Math.min(C.maxStationNm, Math.max(C.minSepNm, u.task.rangeNm)));
  const gst = st.filter(u => !u.task.ref);
  if (gst.length && !gst.some(u => u.task.rangeNm <= C.torpedoDefenceNm + 1e-6)) gst.slice().sort((a, b) => a.task.rangeNm - b.task.rangeNm)[0].task.rangeNm = Math.max(C.minSepNm, Math.min(C.torpedoDefenceNm, C.maxStationNm));
  for (let it = 0; it < 40; it++) {
    let moved = false;
    for (let i = 0; i < st.length; i++) for (let j = i + 1; j < st.length; j++) { if ((st[i].task.ref || '') !== (st[j].task.ref || '')) continue; const a = pcuStation(st[i].task.relBrgDeg, st[i].task.rangeNm), b = pcuStation(st[j].task.relBrgDeg, st[j].task.rangeNm); if (Math.hypot(a.x - b.x, a.y - b.y) < C.minSepNm - 1e-6) { const s = st[j].task, d = pcuWrap(s.relBrgDeg - st[i].task.relBrgDeg) >= 0 ? 1 : -1; s.relBrgDeg = Math.round(pcuWrap(s.relBrgDeg + 10 * d)); moved = true; } }
    if (!moved) break;
  }
  for (const u of plan.units) if (u.task && u.task.kind === 'patrol') { const q = u.task; q.offNm = pcuR1(Math.max(-C.maxOffNm, Math.min(C.maxOffNm, q.offNm))); q.f0 = pcuR2(Math.max(0, Math.min(1, q.f0))); q.f1 = pcuR2(Math.max(0, Math.min(1, q.f1))); if (q.f1 < q.f0) [q.f0, q.f1] = [q.f1, q.f0]; }
  for (const u of plan.units) if (u.task && u.task.kind === 'search') { const q = u.task; for (const k of ['u0', 'v0', 'u1', 'v1']) q[k] = pcuR2(Math.max(0, Math.min(1, q[k]))); }
  if (C.emcon === 'passive') { for (const u of plan.units) for (const s of u.sensors) s.mode = 'passive'; for (const b of plan.buoys) b.type = 'buoyP'; }
  let n = C.helo.available ? C.helo.maxAirborne : 0;
  for (const u of plan.units) if (u.helo && u.helo.pattern !== 'reserve') { if (!hasH && pcuHeloRel(u.helo)) u.helo = { pattern: 'reserve', intervalMin: u.helo.intervalMin }; else if (n > 0) n--; else u.helo = { pattern: 'reserve', intervalMin: u.helo.intervalMin }; }
  if (!C.buoys.available || C.buoys.max < 1) plan.buoys = [];
  else { let left = C.buoys.max; plan.buoys = plan.buoys.filter(b => { if (left < 2) return false; b.n = Math.max(2, Math.min(left, b.n)); left -= b.n; return true; }); }
  if (C.attack !== 'planner') plan.attack = C.attack;
  pscAssignFreqs(plan);
  return plan;
}

// ---------------- trials ----------------
function pcuUnitRef(ctx, id) {
  const P = ctx.problem, p = ctx.src[id] || ctx.base.platforms.find(q => q.id === id) || { x: 0, y: 0, course: 0, speed: 0 };
  if (id === ctx.hvuId && P.transit) return { x: p.x, y: p.y, course: P.transit.courseDeg, speedKn: P.transit.speedKn };
  return { x: p.x, y: p.y, course: pcuUnitCourse(p), speedKn: Math.max(0, (p.speed || 0) / DYN_KN) };
}
// One threat of one trial: class, speed, depth, start point, heading and behaviour (goal, loiter loop, attack), all from the trial rng.
function pcuDrawThreat(ctx, t, k, rng) {
  const P = ctx.problem, r = () => rng.next(), cls = t.classes[Math.floor(r() * t.classes.length) % t.classes.length];
  let speedKn = pcuR1(t.speedKn[0] + (t.speedKn[1] - t.speedKn[0]) * r()), depthM = Math.round(t.depthM[0] + (t.depthM[1] - t.depthM[0]) * r());
  const dB = pcuR1(6 * (r() - 0.5)), u0 = r();
  if (t.evasion && t.start.kind === 'datum') { const prof = t.evasion === 'mixed' ? ['quiet', 'deep', 'fast'][Math.min(2, Math.floor(u0 * 3))] : t.evasion, Pf = PPR_PROFILE[prof]; speedKn = pcuR1(Pf.kn[0] + (Pf.kn[1] - Pf.kn[0]) * r()); depthM = Math.round(Pf.depthM[0] + (Pf.depthM[1] - Pf.depthM[0]) * r()); }
  const st = t.start, b = t.behaviour, durS = P.window.durationH * 3600;
  let x = 0, y = 0, heading = null, lineGoal = null;
  if (st.kind === 'area' || st.kind === 'box') { const B = st.kind === 'box' ? st.box : ctx.region; x = B.x0 + (B.x1 - B.x0) * r(); y = B.y0 + (B.y1 - B.y0) * r(); }
  else if (st.kind === 'sector') { const U = pcuUnitRef(ctx, st.unitId), span = pcuNorm(st.toDeg - st.fromDeg) || 360, rel = st.fromDeg + span * r(), rn = st.rangeNm[0] + (st.rangeNm[1] - st.rangeNm[0]) * r(), q = pcuAtB(U, U.course + rel, rn); x = q.x; y = q.y; }
  else if (st.kind === 'track') {
    const U = pcuUnitRef(ctx, st.unitId), v = U.speedKn * DYN_KN, tt = Math.min(0.5 * durS, (0.6 + 0.8 * r()) * 3600), lat = (2 * r() - 1) * st.lateralNm, along = v * tt / ENG_NM + (2 * r() - 1) * 4;
    const q = pcuAtB(U, U.course + Math.atan2(lat, along) / PCU_DEG, Math.max(2, Math.hypot(lat, along))); x = q.x; y = q.y;
  } else if (st.kind === 'line') {
    const o = P.objectives[st.obj], G = ctx.geo[st.obj].G, side = o.side === 'right' ? 1 : o.side === 'left' ? -1 : (r() < 0.5 ? 1 : -1), f = 0.04 + 0.92 * r(), offDeg = (2 * r() - 1) * 25, sn = st.startNm * (0.8 + 0.4 * r());
    const cp = pbrAt(G, f, 0); heading = pcuNorm(G.nBrg + (side > 0 ? 180 : 0) + offDeg); x = cp.x - Math.sin(heading * PCU_DEG) * sn * ENG_NM; y = cp.y - Math.cos(heading * PCU_DEG) * sn * ENG_NM;
    lineGoal = pcuAtB(cp, heading, PBR_GOAL_NM);
  } else {
    const o = P.objectives[st.obj], D = ctx.geo[st.obj].D, h0 = r(); heading = Math.round(pcuNorm(o.courseDeg !== null ? o.courseDeg + (2 * h0 - 1) * 60 : 360 * h0));
    const er = Math.sqrt(r()), eb = 360 * r(), e = pcuAtB(D, eb, er * o.errNm), q = pcuAtB(e, heading, speedKn * o.timeLateMin / 60); x = q.x; y = q.y;
  }
  let beh = b.kind, goal = null, loop = null, attack = false;
  if (beh === 'either') beh = r() < 0.5 ? 'loiter' : 'cross';
  if (beh === 'evade' && b.attackShare > 0 && r() < b.attackShare) beh = 'attack';
  if (beh === 'attack') attack = true;
  else if (beh === 'transit') {
    if (b.goal) goal = { ...b.goal };
    else if (st.kind === 'line' && st.obj === b.obj) goal = lineGoal;
    else { const G = ctx.geo[b.obj].G, cp = pbrAt(G, 0.04 + 0.92 * r(), 0), hb = pcuBearing(x, y, cp.x, cp.y); goal = pcuAtB(cp, hb, PBR_GOAL_NM); }
  } else if (beh === 'cross') {
    const G = ctx.geo[b.obj].G, s0 = r() * 4, f = s0 % 1, side = Math.floor(s0), uv = side === 0 ? [f, 0] : side === 1 ? [1, f] : side === 2 ? [f, 1] : [0, f], f2 = r(), opp = (side + 2) % 4, ex = opp === 0 ? [f2, 0] : opp === 1 ? [1, f2] : opp === 2 ? [f2, 1] : [0, f2];
    const s = parAt(G, uv[0], uv[1]), e = parAt(G, ex[0], ex[1]); x = s.x; y = s.y; goal = pcuAtB(e, pcuBearing(s.x, s.y, e.x, e.y), 8);
  } else if (beh === 'loiter') {
    const B = b.box, pt = () => ({ x: B.x0 + (0.1 + 0.8 * r()) * (B.x1 - B.x0), y: B.y0 + (0.1 + 0.8 * r()) * (B.y1 - B.y0) }); loop = [pt(), pt(), pt(), pt()]; goal = loop[0];
  } else {
    const o = P.objectives[b.obj], D = ctx.geo[b.obj].D, hd = heading !== null ? heading : pcuBearing(D.x, D.y, x, y); goal = pcuAtB(D, hd, o.escapeNm + 10);
  }
  return { cls, x: Math.round(x), y: Math.round(y), depthM, speedKn, dB, heading, behaviour: beh, attack, goal: goal ? { x: Math.round(goal.x), y: Math.round(goal.y) } : null, loop: loop ? loop.map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) : null, threat: k };
}
/** Trial i of seed set `set`: environment jitters and every threat, all from the problem seed (common random numbers across plans). */
export function pcuTrialSpec(ctx, set, i) {
  const P = ctx.problem, seed = hashSeed(`${P.seed}|pcu|${set}|${i}`), rng = makeRng(seed), U = P.uncertainty;
  const layer = Math.max(10, Math.round(ctx.layer0 + (2 * rng.next() - 1) * U.layerDepthM)), frontNm = (2 * rng.next() - 1) * U.frontNm;
  const ss = Math.max(0, Math.min(PSC_SEA_WIND.length - 1, ctx.ss0 + Math.round((2 * rng.next() - 1) * U.seaState)));
  const subs = P.threats.map((t, k) => pcuDrawThreat(ctx, t, k, rng));
  return { set, i, seed, layer, frontNm, seaState: ss, windMS: PSC_SEA_WIND[ss], subs, endS: Math.round(P.window.durationH * 3600) };
}
/** Engagement scenario of one trial (exported for tests). mods: { layerDM, seaStateD, frontDNm, subKnD, subDepthD, relax, extra: [platforms] }. */
export function pcuTrialScenario(ctx, plan, spec, mods = {}) {
  const S = pcuClone(ctx.base), P = ctx.problem, C = P.constraints, byId = Object.fromEntries(plan.units.map(u => [u.id, u]));
  // v71: every protected ship is a high-value target for red (not only the convoy guide)
  for (const p of S.platforms) if (p.side === 'blue' && ctx.protIds.includes(p.id) && p.role !== 'hvu') p.hv = true;
  const layer = spec.layer + (mods.layerDM || 0), wind = PSC_SEA_WIND[Math.min(PSC_SEA_WIND.length - 1, spec.seaState + (mods.seaStateD || 0))], front = spec.frontNm + (mods.frontDNm || 0);
  const silent = C.emcon === 'passive' && mods.relax !== 'emcon', bOk = C.buoys.available || mods.relax === 'buoys', wShips = C.weapons.ships || mods.relax === 'weapons', wHelos = C.weapons.helos || mods.relax === 'weapons';
  S.durationS = spec.endS;
  if (ctx.hvuId && P.transit) { S.convoy = { ...S.convoy, baseCourse: P.transit.courseDeg, speedKn: P.transit.speedKn, zigzag: [] }; const h = S.platforms.find(p => p.id === ctx.hvuId); h.course = P.transit.courseDeg; h.speedKn = P.transit.speedKn; delete h.waypoints; }
  else S.convoy = null;
  let nPros = 0;
  for (const p of S.platforms) {
    if (p.side !== 'blue') continue;
    if (p.role === 'escort' && !wShips) p.weapons = { ...p.weapons, lwt: 0 };
    if (p.role === 'helo' && !wHelos) p.weapons = { ...p.weapons, lwt: 0 };
    const u = byId[p.id]; if (!u) continue;
    if (p.role === 'escort') {
      const sensors = {}; for (const s of u.sensors) if (p.sensors.includes(s.kind)) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
      p.plan = { sensors, active: !silent && u.sensors.some(s => s.mode === 'active'), noActive: silent };
      const t = u.task || { kind: 'hold' };
      delete p.station;
      if (t.kind === 'screen' && S.convoy) { p.station = { brgRel: t.relBrgDeg, rangeNm: t.rangeNm, ...(t.ref && t.ref !== ctx.hvuId ? { ref: t.ref } : {}) }; p.x = 0; p.y = 0; delete p.waypoints; p.course = P.transit.courseDeg; p.speedKn = P.transit.speedKn; }
      else if (t.kind === 'patrol' || t.kind === 'search') { const pts = pcuTaskPoints(ctx.geo, u); p.plan.patrol = pts; p.x = pts[0].x; p.y = pts[0].y; p.course = pcuBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y); p.speedKn = pts[pts.length - 1].speedKn; delete p.waypoints; }
      else if (t.kind === 'prosecute') { nPros++; p.plan.sau = t.role === 'support' ? 'support' : 'lead'; const pts = pcuTaskPoints(ctx.geo, u); if (pts) { p.plan.patrol = pts; delete p.waypoints; p.course = pcuBearing(p.x, p.y, pts[0].x, pts[0].y); p.speedKn = Math.max(p.speedKn || 0, 16); } }
    } else if (p.role === 'helo') {
      const h = u.helo && u.helo.pattern !== 'reserve' && (!pcuHeloRel(u.helo) || S.convoy) ? u.helo : null, pts = h ? pcuDipPoints(ctx.geo, h) : null;
      p.plan = { sensors: {}, active: false, noActive: silent, helo: !h ? null : pts ? { pattern: 'dip-line', intervalMin: h.intervalMin, points: pts } : { pattern: h.pattern, intervalMin: h.intervalMin } };
      if (silent && p.buoys) p.buoys = { ...p.buoys, buoyA: 0 };
      if (!bOk) p.buoys = {};
    }
  }
  if (!C.helo.available && mods.relax !== 'helo') S.platforms = S.platforms.filter(p => p.role !== 'helo');
  const ow = S.platforms.find(p => p.side === 'blue' && (p.role === 'helo' || p.role === 'mpa')) || S.platforms.find(p => p.side === 'blue' && p.role === 'escort'), field = (S.buoyField || []).slice();
  if (bOk) for (const b of plan.buoys) for (const q of pcuBuoyPoints(ctx.geo, b)) field.push({ type: silent ? 'buoyP' : b.type || 'buoyP', x: q.x, y: q.y, owner: ow.id });
  S.buoyField = (silent ? field.map(b => ({ ...b, type: 'buoyP' })) : field).slice(0, 64);
  for (const x of mods.extra || []) S.platforms.push(x);
  // the threats
  const subs0 = S.platforms.filter(p => p.side === 'red'); S.platforms = S.platforms.filter(p => p.side !== 'red');
  const LDB = { submarineDiesel: 110, submarineNuclear: 114 }, h = ctx.hvuId ? S.platforms.find(p => p.id === ctx.hvuId) : null;
  spec.subs.forEach((t, k) => {
    const src = subs0[k] || subs0[0], id = subs0[k] ? src.id : `pcu_sub${k + 1}`, C2 = PLATFORM_CLASSES[t.cls], kn = Math.max(1, t.speedKn + (mods.subKnD || 0));
    const wd = terrainDepth(S.area, t.x, t.y), z = Math.max(20, Math.min(t.depthM + (mods.subDepthD || 0), (C2 && C2.maxDepthM) || 300, wd - 30));
    const course = t.goal && !t.attack ? pcuBearing(t.x, t.y, t.goal.x, t.goal.y) : h ? pcuBearing(t.x, t.y, h.x, h.y) : t.heading ?? 0;
    const sub = { ...src, id, name: src.name || id, cls: t.cls, placed: true, x: t.x, y: t.y, depthM: z, course, speedKn: kn, radiatedDB: (LDB[t.cls] ?? src.radiatedDB ?? 112) + t.dB, weapons: { hwt: 6, ...(src.weapons || {}) } };
    delete sub.transit; delete sub.waypoints;
    if (t.goal && !t.attack) sub.transit = { x: t.goal.x, y: t.goal.y, speedKn: kn, depthM: z, ...(t.loop ? { loop: t.loop.map(q => ({ ...q })) } : {}) };
    S.platforms.push(sub);
  });
  // datum in blue's picture when a ship prosecutes a datum with no planned pattern (the doctrine search, as the Prosecution mission's 'doctrine')
  const dU = plan.units.find(u => u.task && u.task.kind === 'prosecute' && Number.isInteger(u.task.obj) && !u.task.pattern), dO = dU ? P.objectives[dU.task.obj] : null;
  S.script = dO ? [{ at: 0, do: 'initialDatum', x: dO.pos.x, y: dO.pos.y, ageS: Math.round(dO.timeLateMin * 60), radiusNm: dO.errNm, text: 'Reported submarine' }, { at: 0, do: 'formSAU' }] : [{ when: 'firstProbable', do: 'formSAU' }];
  S.victory = { red: S.convoy ? 'hvuSunk' : 'anyShipSunk' };
  const dB = S.doctrine && S.doctrine.blue ? S.doctrine.blue : {}, attack = C.attack !== 'planner' && mods.relax !== 'attack' ? C.attack : plan.attack;
  S.doctrine = { ...(S.doctrine || {}), blue: { ...dB, ...(nPros ? { sau: { ...(dB.sau || {}), size: Math.max(1, Math.min(4, nPros)), searchTimeS: Math.round(spec.endS + 600) } } : {}), ...(dO ? { classify: { ...(dB.classify || {}), datumMaxAgeS: Math.round(spec.endS + dO.timeLateMin * 60 + 600) } } : {}), release: { ...(dB.release || {}), classification: attack === 'probable' ? 'probable' : 'certain' } } };
  S.env = { ...(S.env || {}), windMS: wind, layerDepthM: layer };
  S.ocean = { ...(S.ocean || {}), mixedLayerDepth: layer };
  const feats = (S.area.features || []).map(f => (f.type === 'front' && front ? { ...f, x: f.x + front * ENG_NM * Math.sin(((f.bearing || 0) + 90) * PCU_DEG), y: f.y + front * ENG_NM * Math.cos(((f.bearing || 0) + 90) * PCU_DEG) } : f));
  S.area = { ...S.area, features: feats }; S.ocean.features = feats;
  return S;
}
/**
 * Run one trial: { vals (one per key: objectives, then the tie-breaks; protect/holdLine/searchArea/datum/kill 0|1, ownLosses weighted losses),
 * kill, escLost, hvuLost, attacks (screen shape), detect, lines[j], areas[j], datums[j] (the four missions' per-trial shapes), endS }.
 */
export function pcuRunTrial(ctx, plan, spec, mods = {}, physics = 'fast') {
  if (physics === 'full') spec = { ...spec, layer: ctx.layer0, frontNm: 0 };
  const S = pcuTrialScenario(ctx, plan, spec, mods), w = engCreateWorld(S, spec.seed, { physics, snapEvery: Infinity }), P = ctx.problem, O = P.objectives, layer = spec.layer + (mods.layerDM || 0);
  const course = P.transit ? P.transit.courseDeg : 0, reds = w.platforms.filter(p => p.side === 'red'), attacks = [];
  const X = reds.map((sub, k) => ({ sub, sp: spec.subs[k] || spec.subs[0], detT: null, lines: {}, areas: {} }));
  O.forEach((o, j) => { for (const k of ctx.rel[j]) { const I = X[k]; if (!I) continue; if (o.kind === 'holdLine') I.lines[j] = { side0: Math.sign(pbrCoords(ctx.geo[j].G, I.sub.x, I.sub.y).d) || 1, crossed: null, leadNm: null }; if (o.kind === 'searchArea') I.areas[j] = { detT: null, cell: -1, band: null, exp: new Map(), inside: false, left: false }; } });
  const needKill = O.some(o => o.kind === 'kill'), sprint = ENG_RED_DOCTRINE.sprintKn * DYN_KN, vH = P.transit ? P.transit.speedKn * DYN_KN : 0;
  let nShots = 0, nextS = 0, detect = null;
  const astern = (I, h) => {
    if (!h || !h.alive || w.t <= 1200 || w.torps.some(q => q.status !== 'hit' && q.status !== 'expired')) return !h || !h.alive;
    const sub = I.sub, r = Math.hypot(sub.x - h.x, sub.y - h.y), rel = Math.abs(pcuWrap(pcuBearing(h.x, h.y, sub.x, sub.y) - (w.convoyState ? w.convoyState.base : course)));
    const near = w.platforms.some(p => p.side === 'blue' && p.alive && p.kind === 'surface' && Math.hypot(p.x - sub.x, p.y - sub.y) < 8 * ENG_NM);
    return rel > 100 && !near && r - Math.max(0, sprint - vH) * (S.durationS - w.t) > (ENG_RED_DOCTRINE.fireRangeM + 12 * ENG_NM);
  };
  while (!w.outcome && w.t < S.durationS) {
    engStep(w, 30);
    const h = w.hvu;
    if (h) while (nShots < w.redShots.length) {
      const s = w.redShots[nShots++], sub = w.byId[s.sub];
      if (attacks.length && attacks[attacks.length - 1].t === s.t && attacks[attacks.length - 1].sub === s.sub) continue;
      attacks.push({ t: s.t, sub: s.sub, target: s.target, relBrgDeg: Math.round(pcuWrap(pcuBearing(h.x, h.y, sub.x, sub.y) - course)), rangeKyd: pcuR1(Math.hypot(sub.x - h.x, sub.y - h.y) / ENG_KYD), depthM: Math.round(sub.z), band: pscDepthBand(sub.z, layer) });
    }
    for (const c of w.pictures.blue.contacts) {
      if (c.state !== 'held' || (c.cls !== 'probable' && c.cls !== 'certain')) continue;
      const I = X.find(q => q.sub.id === c.truthId); if (!I || I.detT !== null) continue;
      I.detT = w.t;
      if (h && !detect) detect = { relBrgDeg: Math.round(pcuWrap(pcuBearing(h.x, h.y, I.sub.x, I.sub.y) - course)), band: pscDepthBand(I.sub.z, layer) };
      for (const j of Object.keys(I.lines)) I.lines[j].leadNm = pcuR1(pbrCoords(ctx.geo[j].G, I.sub.x, I.sub.y).d * I.lines[j].side0 / ENG_NM);
      for (const j of Object.keys(I.areas)) { const A = I.areas[j], G = ctx.geo[j].G; if (A.left || w.t > O[j].timeH * 3600) continue; const q = parUV(G, I.sub.x, I.sub.y); A.detT = w.t; A.cell = parCellOf(G, Math.max(0, Math.min(1, q.u)), Math.max(0, Math.min(1, q.v))); A.band = pscDepthBand(I.sub.z, layer); }
    }
    const sample = w.t >= nextS; if (sample) nextS = w.t + PCU_SAMPLE_S;
    let done = true;
    for (const I of X) {
      const sub = I.sub;
      let decided = true, terminal = I.sp.behaviour === 'loiter' || I.sp.behaviour === 'attack' ? false : null;
      for (const j of Object.keys(I.lines)) { const L = I.lines[j], q = pbrCoords(ctx.geo[j].G, sub.x, sub.y); if (!L.crossed && sub.alive && q.d * L.side0 < 0) L.crossed = { f: Math.max(0, Math.min(1, q.f)), band: pscDepthBand(sub.z, layer), det: I.detT !== null }; const past = !!L.crossed && -q.d * L.side0 > PBR_PAST_NM * ENG_NM; if (!past) decided = false; if (terminal !== false) terminal = past && terminal !== false; }
      for (const j of Object.keys(I.areas)) {
        const A = I.areas[j], G = ctx.geo[j].G, Th = O[j].timeH * 3600;
        if (A.detT === null && !A.left && sub.alive && w.t <= Th) {
          const q = parUV(G, sub.x, sub.y), kc = parCellOf(G, q.u, q.v), mu = ENG_NM / G.W, mv = ENG_NM / G.H;
          if (kc >= 0) A.inside = true;
          if (I.sp.behaviour === 'cross' && A.inside && (q.u < -mu || q.u > 1 + mu || q.v < -mv || q.v > 1 + mv)) A.left = true;
          else if (sample && kc >= 0) { const key = `${kc}|${pscDepthBand(sub.z, layer)}`; A.exp.set(key, (A.exp.get(key) || 0) + PCU_SAMPLE_S); }
        }
        if (!(A.detT !== null || A.left || w.t > Th)) decided = false;
        if (I.sp.behaviour === 'cross') terminal = A.left || terminal === true;
      }
      O.forEach((o, j) => {
        if (o.kind !== 'datum' || !ctx.rel[j].includes(X.indexOf(I))) return;
        const D = ctx.geo[j].D, away = Math.hypot(sub.x - D.x, sub.y - D.y) > o.escapeNm * ENG_NM;
        if (!(I.detT !== null || w.t > o.regainMin * 60 || away)) decided = false;
        if (I.sp.behaviour === 'evade') terminal = away;
      });
      if (I.sp.behaviour === 'transit' && !Object.keys(I.lines).length && I.sp.goal) terminal = Math.hypot(sub.x - I.sp.goal.x, sub.y - I.sp.goal.y) < 2 * ENG_NM;
      if (!sub.alive) continue;
      if (I.sp.attack) { if (!astern(I, h)) done = false; continue; }
      if (!decided) { done = false; continue; }
      if (needKill && !terminal) done = false;
      if (I.sp.behaviour === 'loiter' && !Object.keys(I.areas).length && !O.some((o, j) => o.kind === 'datum' && ctx.rel[j].includes(X.indexOf(I)))) done = false;
    }
    if (done) break;
  }
  const hv = w.hvu, blue = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface'), lost = blue.filter(p => !p.alive);
  const kill = reds.every(p => !p.alive) ? 1 : 0, lossW = lost.reduce((a, p) => a + ctx.lossW(p.id), 0), surv = id => { const p = w.byId[id]; return p && !p.alive ? 0 : 1; };
  for (const a of attacks) { const tg = w.byId[a.target]; a.outcome = tg && tg === hv ? (hv.alive ? 'missed' : 'hvu sunk') : tg && tg.kind === 'surface' ? (tg.alive ? 'missed' : 'escort sunk') : 'missed'; delete a.t; delete a.sub; delete a.target; }
  const lines = {}, areas = {}, datums = {};
  O.forEach((o, j) => {
    if (o.kind === 'holdLine') lines[j] = ctx.rel[j].map(k => { const I = X[k], L = I.lines[j], q = pbrCoords(ctx.geo[j].G, I.sub.x, I.sub.y), cr = L.crossed || { f: Math.max(0, Math.min(1, q.f)), band: pscDepthBand(I.sub.z, layer), det: I.detT !== null }; return { f: pcuR2(cr.f), band: cr.band, det: cr.det || (!I.sub.alive && !L.crossed) ? 1 : 0, leadNm: L.leadNm, killed: I.sub.alive ? 0 : 1, crossed: L.crossed ? 1 : 0 }; });
    if (o.kind === 'searchArea') areas[j] = ctx.rel[j].map(k => { const A = X[k].areas[j]; return { det: A.detT !== null ? 1 : 0, detT: A.detT, cell: A.cell, band: A.band, exp: [...A.exp.entries()], behaviour: X[k].sp.behaviour }; });
    if (o.kind === 'datum') { const D = ctx.geo[j].D, ks = ctx.rel[j], I = X[ks[0]], dist = Math.hypot(I.sub.x - D.x, I.sub.y - D.y), brg = pcuBearing(D.x, D.y, I.sub.x, I.sub.y);
      datums[j] = { regained: ks.every(k => X[k].detT !== null && X[k].detT <= o.regainMin * 60) ? 1 : 0, kill: ks.every(k => !X[k].sub.alive) ? 1 : 0, end: { brg: Math.round(brg), distNm: pcuR1(dist / ENG_NM), band: pscDepthBand(I.sub.z, layer), sector: pprSectorOf(brg), away: dist > o.escapeNm * ENG_NM ? 1 : 0 } }; }
  });
  const vals = ctx.keys.map((o, j) => (o.kind === 'protect' ? (o.unitIds.every(id => surv(id)) ? 1 : 0) : o.kind === 'holdLine' ? (lines[j].every(s => s.det) ? 1 : 0) : o.kind === 'searchArea' ? (areas[j].every(s => s.det) ? 1 : 0) : o.kind === 'datum' ? datums[j].regained : o.kind === 'kill' ? kill : lossW));
  return { vals, kill, escLost: lost.filter(p => p !== hv).length, hvuLost: hv && !hv.alive ? 1 : 0, lossW, attacks, detect, lines, areas, datums, endS: Math.round(w.t) };
}

// ---------------- statistics and ranking ----------------
const pcuLowerBetter = o => o.kind === 'ownLosses';
/** Mean, 95 % interval and n of key i over a trial set (Wilson for probabilities, normal for losses). */
export function pcuStat(rs, i, kind) {
  const n = rs.length, xs = rs.map(r => r.vals[i]), m = n ? xs.reduce((a, v) => a + v, 0) / n : 0;
  if (kind !== 'ownLosses') { const wi = plnWilson(Math.round(m * n), n); return { value: m, lo: wi.lo, hi: wi.hi, n }; }
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1)) : 0, h = n > 1 ? 1.96 * sd / Math.sqrt(n) : 0;
  return { value: m, lo: Math.max(0, m - h), hi: m + h, n };
}
/** Traffic light of one objective value: mustMeet when set (green: met with the interval, amber: met on the value, red: not met), else PSC_LIGHT / PCU_LOSS_LIGHT. */
export function pcuLight(o, v, lo, hi) {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'none';
  const low = pcuLowerBetter(o), mm = o.mustMeet;
  if (mm !== null && mm !== undefined) { const met = low ? v <= mm + 1e-9 : v >= mm - 1e-9; if (!met) return 'red'; const sure = low ? (hi ?? v) <= mm + 1e-9 : (lo ?? v) >= mm - 1e-9; return sure ? 'green' : 'amber'; }
  if (low) return v <= PCU_LOSS_LIGHT.green ? 'green' : v > PCU_LOSS_LIGHT.red ? 'red' : 'amber';
  return v >= PSC_LIGHT.green ? 'green' : v < PSC_LIGHT.red ? 'red' : 'amber';
}
const pcuMetV = (o, v) => (o.mustMeet === null || o.mustMeet === undefined || !Number.isFinite(v) ? null : pcuLowerBetter(o) ? v <= o.mustMeet + 1e-9 : v >= o.mustMeet - 1e-9);
/**
 * Lexicographic comparison with noise tolerance (pure). keys: [{kind, mustMeet}], A and B: trial results ({vals}) on the SAME trials (paired).
 * 1: A better, -1: B better, 0: equal. mustMeet flags first (priority order); then the first key whose paired mean difference lies outside
 * 1.96 x its standard error decides; with none significant, the first non-zero mean difference decides.
 */
export function pcuCompare(keys, A, B) { return pcuCompareInfo(keys, A, B).s; }
/**
 * pcuCompare with its reason: { s: 1 | -1 | 0, sig: true when decided by a mustMeet flag or a significant difference, by: 'mustMeet' |
 * 'significant' | 'point' | 'equal', key: index }. A lower objective only counts for a plan that is NOT WORSE in point estimate on every higher
 * objective (v61 fix: HVU survival first, a within-noise loss on objective 1 can never be bought with objective 2).
 */
export function pcuCompareInfo(keys, A, B) {
  const n = Math.min(A.length, B.length); if (!n) return { s: 0, sig: false, by: 'equal', key: -1 };
  const mean = (R, i) => R.slice(0, n).reduce((a, r) => a + r.vals[i], 0) / n;
  for (let i = 0; i < keys.length; i++) { const ma = pcuMetV(keys[i], mean(A, i)), mb = pcuMetV(keys[i], mean(B, i)); if (ma !== null && ma !== mb) return { s: ma ? 1 : -1, sig: true, by: 'mustMeet', key: i }; }
  let first = 0, firstKey = -1, worseA = false, worseB = false;
  for (let i = 0; i < keys.length; i++) {
    const sg = pcuLowerBetter(keys[i]) ? -1 : 1, d = Array.from({ length: n }, (_, t) => sg * (A[t].vals[i] - B[t].vals[i])), m = d.reduce((a, v) => a + v, 0) / n;
    if (Math.abs(m) < 1e-12) continue;
    if (!first) { first = m > 0 ? 1 : -1; firstKey = i; }
    const sd = n > 1 ? Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (n - 1)) : Infinity;
    if (Math.abs(m) > 1.96 * sd / Math.sqrt(n) + 1e-12 && !(m > 0 ? worseA : worseB)) return { s: m > 0 ? 1 : -1, sig: true, by: 'significant', key: i };
    if (m > 0) worseB = true; else worseA = true;
  }
  return { s: first, sig: false, by: first ? 'point' : 'equal', key: firstKey };
}
// Objective rows of a trial set (contract: objectives[]).
function pcuRows(ctx, rs) {
  return ctx.problem.objectives.map((o, i) => { const s = pcuStat(rs, i, o.kind); return { kind: o.kind, label: pcuLabel(o), value: s.value, lo: s.lo, hi: s.hi, light: pcuLight(o, s.value, s.lo, s.hi), mustMeet: o.mustMeet, met: pcuMetV(o, s.value), better: pcuLowerBetter(o) ? 'lower' : 'higher', unit: pcuLowerBetter(o) ? 'losses' : 'p', n: s.n }; });
}
// Trial records in the four missions' shapes, for their assessment, cluster and rate functions.
const pcuMapProt = (rs, j) => rs.map(r => ({ hvu: r.vals[j], escLost: r.escLost, subKilled: r.kill, attacks: r.attacks, detect: r.detect }));
const pcuMapLine = (rs, j) => rs.map(r => ({ det: r.vals[j], kill: r.kill, escLost: r.escLost, subs: r.lines[j] }));
const pcuMapArea = (rs, j, TOT) => rs.map(r => ({ det: r.vals[j], ttdS: r.vals[j] ? Math.max(0, ...r.areas[j].map(s => s.detT || 0)) : TOT, escLost: r.escLost, subs: r.areas[j] }));
const pcuMapDat = (rs, j, kill) => rs.map(r => ({ kill: kill ? r.kill : r.datums[j].regained, reacq: r.datums[j].regained, reacqMin: null, escLost: r.escLost, hvuLost: r.hvuLost, end: r.datums[j].end }));
const pcuDatumOf = (ctx, j) => (ctx.problem.objectives[j].kind === 'datum' ? j : ctx.problem.objectives[j].kind === 'kill' ? ctx.problem.objectives.findIndex(o => o.kind === 'datum') : -1);
function pcuPerObj(ctx, rs, j) {
  const o = ctx.problem.objectives[j];
  if ((o.kind === 'protect' || o.kind === 'ownLosses') && ctx.hvuId) { const a = pscAssessmentOf(pcuMapProt(rs, j)); return { kind: o.kind, sectors: a.sectors, depthBands: a.depthBands, attacks: a.attacks, nAttacks: a.nAttacks }; }
  if (o.kind === 'holdLine') { const g = ctx.geo[j], a = pbrAssessmentOf(pcuMapLine(rs, j), g.G, g.K); return { kind: o.kind, segments: a.segments, depthBands: a.depthBands, crossings: a.crossings, meanLeadNm: a.meanLeadNm }; }
  if (o.kind === 'searchArea') { const g = ctx.geo[j], a = parAssessmentOf(pcuMapArea(rs, j, o.timeH * 3600), g.G, o.timeH * 3600); return { kind: o.kind, nx: a.nx, ny: a.ny, cells: a.cells, depthBands: a.depthBands }; }
  const jd = pcuDatumOf(ctx, j);
  if (jd >= 0) { const a = pprAssessmentOf(pcuMapDat(rs, jd, o.kind === 'kill'), { reacqMin: ctx.problem.objectives[jd].regainMin, hvuId: null }); return { kind: o.kind, datum: jd, sectors: a.sectors, depthBands: a.depthBands }; }
  return { kind: o.kind };
}
/** Assessment of a trial set (custom shape; contract section 3). */
export function pcuAssessmentOf(ctx, rs) {
  const rows = pcuRows(ctx, rs), r0 = rows[0], n = rs.length, all0 = pcuSum(rs, r => (r.escLost ? 0 : 1)), we = plnWilson(all0, n), pi = ctx.problem.objectives.findIndex(o => o.kind === 'protect');
  return {
    mission: 'custom', objectives: rows, measure: { key: r0.kind, label: r0.label, p: r0.value, lo: r0.lo, hi: r0.hi, n }, light: r0.light,
    escorts: { pAllSurvive: n ? all0 / n : 0, expectedLost: n ? pcuSum(rs, r => r.escLost) / n : 0, lo: we.lo, hi: we.hi },
    hvu: pi >= 0 ? { pSurvive: rows[pi].value, lo: rows[pi].lo, hi: rows[pi].hi, n } : null, pSubKilled: n ? pcuSum(rs, r => r.kill) / n : 0,
    perObjective: ctx.problem.objectives.map((_, j) => pcuPerObj(ctx, rs, j)), blindspots: [],
  };
}

// ---------------- candidate generation ----------------
// Task families present (one per geometry objective; a screen when a protect objective has a convoy guide).
function pcuFamilies(ctx) {
  const F = [];
  ctx.problem.objectives.forEach((o, j) => {
    if (o.kind === 'protect' && ctx.hvuId && !F.some(f => f.kind === 'screen')) F.push({ kind: 'screen', obj: null });
    if (o.kind === 'holdLine') F.push({ kind: 'patrol', obj: j });
    if (o.kind === 'searchArea') F.push({ kind: 'search', obj: j });
    if (o.kind === 'datum') F.push({ kind: 'prosecute', obj: j });
  });
  if (!F.length && ctx.hvuId) F.push({ kind: 'screen', obj: null });
  if (!F.length) F.push({ kind: 'hold', obj: null });
  return F;
}
const pcuFamWords = (ctx, f) => (f.kind === 'screen' ? 'the screen' : f.kind === 'hold' ? 'own courses' : `${pcuLabel(ctx.problem.objectives[f.obj]).toLowerCase()} (objective ${f.obj + 1})`);
// Task of the i-th of n ships in a family (the four missions' default layouts).
function pcuTaskFor(ctx, f, i, n, opt = {}) {
  const C = ctx.problem.constraints;
  if (f.kind === 'screen') {
    const R = Math.min(C.maxStationNm, Math.max(C.torpedoDefenceNm + 1, 0.6 * C.maxStationNm)), Rt = Math.max(C.minSepNm, Math.min(C.torpedoDefenceNm, C.maxStationNm));
    const s = opt.ring ? [360 * i / n + (n % 2 ? 0 : 180 / n), Math.max(Rt, 0.5 * (R + Rt))] : [n === 1 ? 0 : -60 + 120 * i / (n - 1), i === Math.floor(n / 2) ? Rt : R];
    return { kind: 'screen', relBrgDeg: Math.round(pcuWrap(s[0])), rangeNm: pcuR1(s[1]) };
  }
  if (f.kind === 'patrol') { const a = i / n, b = (i + 1) / n, pat = opt.pat || 'station', c = pcuR2((a + b) / 2); return pat === 'station' ? { kind: 'patrol', obj: f.obj, pattern: 'station', f0: c, f1: c, offNm: 0 } : { kind: 'patrol', obj: f.obj, pattern: pat, f0: pcuR2(a + 0.1 / n), f1: pcuR2(b - 0.1 / n), offNm: 0 }; }
  if (f.kind === 'search') { const G = ctx.geo[f.obj].G, s = (G.W >= G.H ? [i / n, 0, (i + 1) / n, 1] : [0, i / n, 1, (i + 1) / n]).map(pcuR2); return { kind: 'search', obj: f.obj, pattern: opt.pat || 'sector', u0: s[0], v0: s[1], u1: s[2], v1: s[3] }; }
  if (f.kind === 'prosecute') return { kind: 'prosecute', obj: f.obj, role: i === 0 ? 'lead' : 'support', pattern: { kind: opt.pat || 'expanding-square', sizeNm: pcuR1(ctx.geo[f.obj].R), rotDeg: (90 * i) % 360, speedKn: 10 } };
  return { kind: 'hold' };
}
function pcuHeloFor(ctx, f) {
  if (f.kind === 'screen') return { pattern: 'dip-ahead', intervalMin: 20 };
  if (f.kind === 'patrol') return { pattern: 'dip-line', obj: f.obj, f0: 0, f1: 1, intervalMin: 20 };
  if (f.kind === 'search') return { pattern: 'dip-area', obj: f.obj, u0: 0, v0: 0, u1: 1, v1: 1, intervalMin: 20 };
  if (f.kind === 'prosecute') return { pattern: 'dip-datum', obj: f.obj, radiusNm: pcuR1(ctx.problem.objectives[f.obj].errNm), intervalMin: 20 };
  return { pattern: 'reserve', intervalMin: 20 };
}
function pcuBuoysFor(ctx, f) {
  const C = ctx.problem.constraints, n = Math.min(C.buoys.max, 8), air = ctx.helos.length || ctx.base.platforms.some(p => p.side === 'blue' && p.role === 'mpa');
  if (!air || !C.buoys.available || n < 2) return [];
  if (f.kind === 'patrol') { const o = ctx.problem.objectives[f.obj]; return [{ kind: 'line', obj: f.obj, n, f0: 0.05, f1: 0.95, offNm: o.side === 'either' ? 0 : (o.side === 'right' ? 1.5 : -1.5), type: 'buoyP' }]; }
  if (f.kind === 'search') return [{ kind: 'field', obj: f.obj, n, u0: 0, v0: 0, u1: 1, v1: 1, type: 'buoyP' }];
  if (f.kind === 'prosecute') return [{ kind: 'ring', obj: f.obj, n: Math.max(3, n), radiusNm: pcuR1(ctx.geo[f.obj].R), type: 'buoyP' }];
  return [];
}
// A plan from an assignment of ships (and helicopters) to families.
function pcuBuild(ctx, shipFam, heloFam, opt = {}) {
  const F = ctx.fams, plan = pcuClone(ctx.current), ships = plan.units.filter(u => !u.helo), helos = plan.units.filter(u => u.helo);
  F.forEach((f, fi) => { const mine = ships.filter((_, s) => shipFam[s] === fi); mine.forEach((u, i) => { u.task = pcuTaskFor(ctx, f, i, mine.length, opt.fam && opt.fam[fi] ? opt.fam[fi] : opt); }); });
  for (const u of ships) for (const s of u.sensors) { if (s.kind === 'vds' || s.kind === 'towed') s.depthM = pscBandDepth(opt.band || 'below', s.kind, ctx.layer0); if (pscCanActive(s.kind)) s.mode = opt.mode || 'passive'; }
  helos.forEach((u, h) => { u.helo = pcuHeloFor(ctx, F[heloFam[h] ?? 0]); });
  plan.buoys = opt.buoys === false ? [] : pcuBuoysFor(ctx, F[opt.buoyFam ?? (F.findIndex(f => f.kind !== 'screen' && f.kind !== 'hold') >= 0 ? F.findIndex(f => f.kind !== 'screen' && f.kind !== 'hold') : 0)]);
  return pcuRepairPlan(plan, ctx.problem);
}
function pcuTemplates(ctx) {
  const F = ctx.fams, nS = ctx.current.units.filter(u => !u.helo).length, nH = ctx.current.units.filter(u => u.helo).length, C = ctx.problem.constraints, act = C.emcon !== 'passive', out = [];
  const all = fi => Array(nS).fill(fi), allH = fi => Array(nH).fill(fi);
  out.push({ label: 'current (within the constraints)', plan: pcuRepairPlan(ctx.current, ctx.problem) });
  F.forEach((f, fi) => out.push({ label: `all units on ${pcuFamWords(ctx, f)}`, plan: pcuBuild(ctx, all(fi), allH(fi), { buoyFam: fi }) }));
  if (F.length >= 2) {
    const split = Array.from({ length: nS }, (_, s) => s % F.length);
    out.push({ label: 'units split between the objectives', plan: pcuBuild(ctx, split, allH(0)) });
    if (nH) out.push({ label: 'units split, helicopter on the second objective', plan: pcuBuild(ctx, split, allH(1)) });
    for (let s = 0; s < nS; s++) for (let fi = 0; fi < F.length; fi++) if (fi !== split[s]) { const a = split.slice(); a[s] = fi; out.push({ label: `split, ${ctx.current.units.filter(u => !u.helo)[s].name} on ${pcuFamWords(ctx, F[fi])}`, plan: pcuBuild(ctx, a, allH(0)) }); }
  }
  const f0 = F[0], a0 = all(0), h0 = allH(0);
  if (f0.kind === 'screen' && ctx.otherProt.length && nS >= 2) {
    const pl = pcuBuild(ctx, a0, h0), sh = pl.units.filter(u => !u.helo && u.task && u.task.kind === 'screen'), G = [null, ...ctx.otherProt];
    G.forEach((ref, g) => { const mine = sh.filter((_, k) => k % G.length === g); mine.forEach((u, i) => { u.task = { ...pcuTaskFor(ctx, f0, i, mine.length, { ring: mine.length > 2 }), ...(ref ? { ref } : {}) }; }); });
    out.push({ label: 'screen shared over the protected ships', plan: pcuRepairPlan(pl, ctx.problem) });
  }
  if (f0.kind === 'screen') { out.push({ label: 'all-round ring', plan: pcuBuild(ctx, a0, h0, { ring: true }) }); if (act) out.push({ label: 'active screen', plan: pcuBuild(ctx, a0, h0, { mode: 'active' }) }); }
  if (f0.kind === 'patrol') { out.push({ label: 'racetracks', plan: pcuBuild(ctx, a0, h0, { pat: 'racetrack', buoys: false }) }); out.push({ label: 'sprint and drift', plan: pcuBuild(ctx, a0, h0, { pat: 'sprint-drift', buoys: false }) }); }
  if (f0.kind === 'search') out.push({ label: 'creeping-line search', plan: pcuBuild(ctx, a0, h0, { pat: 'creeping' }) });
  if (f0.kind === 'prosecute') out.push({ label: 'ring searches about the datum', plan: pcuBuild(ctx, a0, h0, { pat: 'ring' }) });
  if (act && f0.kind !== 'screen') out.push({ label: 'active sonar', plan: pcuBuild(ctx, a0, h0, { mode: 'active', band: 'in' }) });
  out.push({ label: 'sonar above the layer', plan: pcuBuild(ctx, a0, h0, { band: 'above' }) });
  const seen = new Set(); return out.filter(c => { const k = pcuPlanKey(c.plan); if (seen.has(k)) return false; seen.add(k); return true; });
}
// One-element moves of an incumbent plan, round-robin over units (and the buoy fields), drawn from the four missions' move sets.
function pcuMoves(ctx, inc) {
  const P = ctx.problem, C = P.constraints, F = ctx.fams, per = [];
  for (const u of inc.units) {
    const list = [];
    if (u.helo) {
      if (!C.helo.available) { per.push([]); continue; }
      const Lh = pcuLockOf(P, u.id);
      for (const f of F) { const hp = pcuHeloFor(ctx, f); if (JSON.stringify(hp) !== JSON.stringify(u.helo) && pcuLockMet(Lh, f.kind, f.obj)) list.push({ label: `${u.name}: ${hp.pattern}${f.obj !== null ? ` on objective ${f.obj + 1}` : ''}`, f: v => { v.helo = hp; } }); }
      if (u.helo.pattern === 'dip-ahead') list.push({ label: `${u.name}: dip-flank`, f: v => { v.helo.pattern = 'dip-flank'; } });
      if (u.helo.pattern === 'dip-datum') list.push({ label: `${u.name}: dip-ring`, f: v => { v.helo.pattern = 'dip-ring'; v.helo.radiusNm = pcuR1(ctx.geo[v.helo.obj].R); } });
      if (u.helo.pattern !== 'reserve') { list.push({ label: `${u.name}: reserve`, f: v => { v.helo = { pattern: 'reserve', intervalMin: 20 }; } }); for (const iv of [10, 30]) if (iv !== u.helo.intervalMin) list.push({ label: `${u.name}: dip every ${iv} min`, f: v => { v.helo.intervalMin = iv; } }); }
    } else {
      const t = u.task || { kind: 'hold' };
      const Lk = pcuLockOf(P, u.id);
      for (const f of F) if ((f.kind !== t.kind || f.obj !== (t.obj ?? null)) && pcuLockMet(Lk, f.kind, f.obj)) list.push({ label: `${u.name}: to ${pcuFamWords(ctx, f)}`, f: v => { v.task = pcuTaskFor(ctx, f, 0, 1); } });
      if (t.kind === 'screen') for (const id of [null, ...ctx.otherProt]) if ((t.ref || null) !== id) list.push({ label: `${u.name}: screen ${id ? ctx.names[id] || id : 'the convoy guide'}`, f: v => { v.task = { kind: 'screen', relBrgDeg: 0, rangeNm: pcuR1(Math.max(C.minSepNm, Math.min(C.torpedoDefenceNm, C.maxStationNm))), ...(id ? { ref: id } : {}) }; } });
      if (t.kind === 'screen') { for (const d of [30, -30]) list.push({ label: `${u.name}: ${d > 0 ? 'right' : 'left'} 30`, f: v => { v.task.relBrgDeg = Math.round(pcuWrap(v.task.relBrgDeg + d)); } }); for (const d of [1.5, -1.5]) list.push({ label: `${u.name}: range ${d > 0 ? '+' : ''}${d}`, f: v => { v.task.rangeNm = pcuR1(v.task.rangeNm + d); } }); }
      if (t.kind === 'patrol') { for (const d of [0.1, -0.1]) list.push({ label: `${u.name}: ${d > 0 ? 'toward B' : 'toward A'}`, f: v => { v.task.f0 = pcuR2(v.task.f0 + d); v.task.f1 = pcuR2(v.task.f1 + d); } }); for (const d of [2, -2]) list.push({ label: `${u.name}: ${d} nm off the line`, f: v => { v.task.offNm = pcuR1(v.task.offNm + d); } }); for (const pt of PBR_PATTERNS) if (pt !== t.pattern) list.push({ label: `${u.name}: ${pt}`, f: v => { const c = (v.task.f0 + v.task.f1) / 2, wd = pt === 'station' ? 0 : Math.max(0.15, v.task.f1 - v.task.f0); v.task.pattern = pt; v.task.f0 = pcuR2(c - wd / 2); v.task.f1 = pcuR2(c + wd / 2); } }); }
      if (t.kind === 'search') { for (const pt of PAR_PATTERNS) if (pt !== t.pattern) list.push({ label: `${u.name}: ${pt}`, f: v => { v.task.pattern = pt; } }); if (t.u1 - t.u0 < 0.99 || t.v1 - t.v0 < 0.99) list.push({ label: `${u.name}: the whole box`, f: v => { Object.assign(v.task, { u0: 0, v0: 0, u1: 1, v1: 1 }); } }); }
      if (t.kind === 'prosecute' && t.pattern) { list.push({ label: `${u.name}: pattern turned 90`, f: v => { v.task.pattern.rotDeg = (v.task.pattern.rotDeg + 90) % 360; } }); for (const k of [1.4, 0.7]) list.push({ label: `${u.name}: pattern ${k > 1 ? 'larger' : 'smaller'}`, f: v => { v.task.pattern.sizeNm = pcuR1(Math.max(1, v.task.pattern.sizeNm * k)); } }); for (const pk of PPR_PATTERNS) if (pk !== t.pattern.kind) list.push({ label: `${u.name}: ${pk}`, f: v => { v.task.pattern.kind = pk; } }); list.push({ label: `${u.name}: doctrine prosecution of the datum`, f: v => { v.task.pattern = null; } }); }
      for (const s of u.sensors) if (s.kind === 'vds' || s.kind === 'towed') { const b = pscBandOf(s.depthM, ctx.layer0); for (const nb of PSC_BANDS) if (nb !== b) list.push({ label: `${u.name}: ${s.kind} ${nb} the layer`, f: v => { v.sensors.find(q => q.kind === s.kind).depthM = pscBandDepth(nb, s.kind, ctx.layer0); } }); }
      if (C.emcon !== 'passive' && u.sensors.some(s => pscCanActive(s.kind))) { const a = u.sensors.some(s => s.mode === 'active'); list.push({ label: `${u.name}: ${a ? 'passive' : 'active'}`, f: v => { for (const s of v.sensors) if (pscCanActive(s.kind)) s.mode = a ? 'passive' : 'active'; } }); }
    }
    per.push(list.map(m => ({ ...m, id: u.id })));
  }
  const bl = [];
  if (inc.buoys.length) bl.push({ label: 'no sonobuoys', f: v => { v.buoys = []; } });
  for (const f of F) { const b = pcuBuoysFor(ctx, f); if (b.length && JSON.stringify(b) !== JSON.stringify(inc.buoys)) bl.push({ label: `sonobuoys on objective ${f.obj + 1}`, f: v => { v.buoys = b; } }); }
  per.push(bl.map(m => ({ ...m, id: null })));
  const out = [], L = Math.max(0, ...per.map(l => l.length));
  for (let k = 0; k < L; k++) for (const l of per) if (l[k]) out.push(l[k]);
  return out.map(m => { const plan = pcuClone(inc); m.f(m.id === null ? plan : plan.units.find(z => z.id === m.id)); return { label: m.label, plan: pcuRepairPlan(plan, P) }; });
}

// ---------------- words ----------------
const PCU_HELO_WORDS = { 'dip-ahead': 'dips ahead of the protected unit', 'dip-flank': 'dips on alternate flanks', 'buoy-barrier': 'lays a passive buoy line ahead, then dips ahead', 'dip-line': 'dips along the line', 'dip-area': 'dips over the area', 'dip-datum': 'dips on the datum and around it', 'dip-ring': 'dips on a ring round the datum', reserve: 'stays on deck in reserve' };
export function pcuTaskWords(ctx, t) {
  const P = ctx.problem, ol = j => `"${pcuLabel(P.objectives[j])}"`;
  if (!t || t.kind === 'hold') return 'keeps its Scenario course';
  if (t.kind === 'screen') return `screens ${pscRelWords(t.relBrgDeg)} at ${t.rangeNm} nm${t.ref ? ` on ${(ctx.names && ctx.names[t.ref]) || t.ref}` : ''}`;
  if (t.kind === 'patrol') return `${t.pattern === 'station' ? 'holds a station' : t.pattern === 'racetrack' ? 'patrols a racetrack' : 'sprints and drifts'} on ${ol(t.obj)} (${t.pattern === 'station' ? `${Math.round(t.f0 * ctx.geo[t.obj].G.L / ENG_NM)} nm from A` : pbrSegWords(ctx.geo[t.obj].G, Math.min(t.f0, t.f1), Math.max(t.f0, t.f1))}${Math.abs(t.offNm) >= 0.5 ? `, ${pcuR1(Math.abs(t.offNm))} nm off` : ''})`;
  if (t.kind === 'search') return `searches ${ol(t.obj)} (${({ sector: 'sector patrol', creeping: 'creeping line', random: 'random walk' })[t.pattern]}, ${t.u0 <= 0.01 && t.v0 <= 0.01 && t.u1 >= 0.99 && t.v1 >= 0.99 ? 'whole box' : parPartWords((t.u0 + t.u1) / 2, (t.v0 + t.v1) / 2)})`;
  return `${t.role === 'lead' ? 'leads' : 'supports'} the prosecution${t.obj !== null ? ` of ${ol(t.obj)}` : ' of the first contact'}${t.pattern ? ` (${t.pattern.kind}, ${t.pattern.sizeNm} nm)` : ' (doctrine search)'}`;
}
const pcuHeloWords = h => `${PCU_HELO_WORDS[h.pattern] || h.pattern}${h.pattern !== 'reserve' ? ` (one dip every ${h.intervalMin} min)` : ''}`;
const pcuBuoyWords = (ctx, b) => `${b.n} ${b.type === 'buoyA' ? 'active' : 'passive'} sonobuoys as a ${b.kind} on "${pcuLabel(ctx.problem.objectives[b.obj])}"`;
const pcuValText = (o, v) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : pcuLowerBetter(o) ? v.toFixed(2) : pscPct(v));
const pcuDeltaText = (o, d) => (pcuLowerBetter(o) ? `${d >= 0 ? '-' : '+'}${Math.abs(d).toFixed(2)} losses` : pscPts(d));
// Elements where the recommended plan differs from the current one, each with the recommended plan reverted in just that element.
function pcuDiffs(ctx, cur, rec) {
  const out = [], rev = (id, f) => { const p = pcuClone(rec); f(id === null ? p : p.units.find(q => q.id === id)); return p; };
  for (const u of rec.units) {
    const c = cur.units.find(q => q.id === u.id); if (!c) continue;
    if (!u.helo && JSON.stringify(u.task) !== JSON.stringify(c.task) && !(u.task && c.task && u.task.kind === 'screen' && c.task.kind === 'screen' && Math.abs(pcuWrap(u.task.relBrgDeg - c.task.relBrgDeg)) < 10 && Math.abs(u.task.rangeNm - c.task.rangeNm) < 0.5)) out.push({ id: u.id, kind: 'task', label: 'task', from: c.task, to: u.task, name: u.name, revert: rev(u.id, v => { v.task = pcuClone(c.task); }) });
    for (const s of u.sensors) { const cs = c.sensors.find(q => q.kind === s.kind); if (cs && (s.kind === 'vds' || s.kind === 'towed') && pscBandOf(s.depthM, ctx.layer0) !== pscBandOf(cs.depthM, ctx.layer0)) out.push({ id: u.id, kind: 'sensor', label: `${s.kind} depth`, sensor: s.kind, from: cs.depthM, to: s.depthM, name: u.name, revert: rev(u.id, v => { v.sensors.find(q => q.kind === s.kind).depthM = cs.depthM; }) }); }
    const am = x => x.sensors.some(s => s.mode === 'active');
    if (!u.helo && am(u) !== am(c)) out.push({ id: u.id, kind: 'emcon', label: 'sonar mode', from: am(c) ? 'active' : 'passive', to: am(u) ? 'active' : 'passive', name: u.name, revert: rev(u.id, v => { v.sensors.forEach(s => { const q = c.sensors.find(z => z.kind === s.kind); if (q) { s.mode = q.mode; s.freqHz = q.freqHz; } }); }) });
    if (u.helo && c.helo && JSON.stringify(u.helo) !== JSON.stringify(c.helo)) out.push({ id: u.id, kind: 'helo', label: 'helicopter pattern', from: c.helo, to: u.helo, name: u.name, revert: rev(u.id, v => { v.helo = pcuClone(c.helo); }) });
  }
  if (JSON.stringify(rec.buoys) !== JSON.stringify(cur.buoys)) out.push({ id: null, kind: 'buoys', label: 'sonobuoys', from: cur.buoys, to: rec.buoys, name: 'Sonobuoys', revert: rev(null, v => { v.buoys = pcuClone(cur.buoys); }) });
  return out;
}
function pcuChangeWords(ctx, el) {
  if (el.kind === 'task') return `${el.name} ${pcuTaskWords(ctx, el.to)}`;
  if (el.kind === 'sensor') return `${el.name} ${el.sensor === 'vds' ? 'VDS' : 'towed array'} ${el.to > el.from ? 'down' : 'up'} to ${el.to} m`;
  if (el.kind === 'emcon') return `${el.name} ${el.to}`;
  if (el.kind === 'helo') return `${el.name} ${pcuHeloWords(el.to)}`;
  return el.to.length ? el.to.map(b => pcuBuoyWords(ctx, b)).join('; ') : 'no sonobuoys';
}
function pcuReasonText(ctx, el, deltas) {
  const O = ctx.problem.objectives, nums = [`${pcuLabel(O[0])} ${pcuDeltaText(O[0], deltas[0])}`].concat(O.slice(1).map((o, i) => (Math.abs(deltas[i + 1]) >= (pcuLowerBetter(o) ? 0.03 : 0.03) ? `${pcuLabel(o)} ${pcuDeltaText(o, deltas[i + 1])}` : null)).filter(Boolean)).join(', ');
  const was = el.kind === 'task' ? ` (was: ${pcuTaskWords(ctx, el.from)})` : el.kind === 'helo' ? ` (was: ${pcuHeloWords(el.from)})` : el.kind === 'sensor' ? ` (was ${el.from} m)` : el.kind === 'emcon' ? ` (was ${el.from})` : '';
  return `${pcuChangeWords(ctx, el)}${was}; ${nums}.`;
}

// ---------------- blind spots ----------------
function pcuHeloX(ctx, helo) { const passive = ctx.problem.constraints.emcon === 'passive'; return { id: 'pcu_xhelo', name: 'Extra helicopter', side: 'blue', role: 'helo', cls: 'helicopter', home: ctx.escorts[0].id, sensors: ['dip'], weapons: { lwt: 2 }, buoys: passive ? { buoyP: 8 } : { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS: 600, plan: { sensors: {}, noActive: passive, helo } }; }
function pcuEscX(ctx, deep, pos) { const passive = ctx.problem.constraints.emcon === 'passive'; return { id: 'pcu_xesc', name: 'Extra escort', side: 'blue', role: 'escort', cls: 'frigate', x: 0, y: 0, course: 0, speedKn: 5, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: 136, radiatedRefKn: 12, ...pos, plan: { sensors: { vds: { depthM: pscBandDepth(deep ? 'below' : 'above', 'vds', ctx.layer0), mode: 'passive' } }, active: false, noActive: passive, ...(pos.plan || {}) } }; }
// Kind-specific adapter: record mapper, clusters, rate, classify, asset platforms, value name.
function pcuSpotKit(ctx, j) {
  const P = ctx.problem, o = P.objectives[j];
  if ((o.kind === 'protect' || o.kind === 'ownLosses') && ctx.hvuId) {
    const map = rs => pcuMapProt(rs, j).map((r, i) => (o.kind === 'ownLosses' ? { ...r, hvu: rs[i].lossW === 0 ? 1 : 0 } : r));
    return { map, clusters: rs => pscClusters(map(rs)), rate: pscRateIn, val: rs => pcuSum(map(rs), r => r.hvu) / Math.max(1, rs.length), hit: (r, cs) => cs.some(c => r.attacks.some(a => a.band === c.depthBand && c.cells.includes(pscSectorOf(a.relBrgDeg)))),
      classify: (cs, ev) => pscClassifyBlindspots(cs, { recRate: ev.recRate, recHvu: ev.recV, alts: ev.alts.map(a => ({ ...a, hvu: a.v })), assets: ev.assets.map(a => ({ ...a, hvu: a.v, hvuBase: a.vBase })) }),
      assets: c => { const mid = pcuNorm(c.sector.fromDeg + pcuNorm(c.sector.toDeg - c.sector.fromDeg) / 2), C = P.constraints; return [['one more helicopter (dipping on that sector)', pcuHeloX(ctx, { pattern: 'dip-flank', intervalMin: 20, sectorDeg: pcuWrap(mid), rangeNm: 4 })], ['one more escort with a variable depth sonar on that sector', pcuEscX(ctx, c.depthBand !== 'above layer', { course: P.transit.courseDeg, speedKn: P.transit.speedKn, station: { brgRel: pcuWrap(mid), rangeNm: Math.min(C.maxStationNm, C.torpedoDefenceNm + 1) } })]]; } };
  }
  if (o.kind === 'holdLine') {
    const g = ctx.geo[j], map = rs => pcuMapLine(rs, j);
    return { map, clusters: rs => pbrClusters(map(rs), g.K), rate: pbrRateIn, val: rs => pcuSum(rs, r => r.vals[j]) / Math.max(1, rs.length), hit: (r, cs) => cs.some(c => r.subs.some(s => !s.det && s.band === c.depthBand && c.segs.includes(pbrSegOf(s.f, g.K)))),
      classify: (cs, ev) => pbrClassifyBlindspots(cs, { G: g.G, recRate: ev.recRate, recDet: ev.recV, alts: ev.alts.map(a => ({ ...a, det: a.v })), assets: ev.assets.map(a => ({ ...a, det: a.v, detBase: a.vBase })) }),
      assets: c => { const mid = pbrAt(g.G, (c.f0 + c.f1) / 2, 0); return [['one more helicopter dipping on that gap', pcuHeloX(ctx, { pattern: 'dip-line', intervalMin: 20, points: pbrDipPoints(g.G, { f0: c.f0, f1: c.f1 }) })], ['one more escort with a variable depth sonar on that gap', pcuEscX(ctx, c.depthBand !== 'above layer', { x: mid.x, y: mid.y, course: g.G.nBrg + 90, plan: { patrol: pbrPatrolPoints(g.G, { pattern: 'station', f0: (c.f0 + c.f1) / 2, f1: (c.f0 + c.f1) / 2, offNm: 0 }) } })]]; } };
  }
  if (o.kind === 'searchArea') {
    const g = ctx.geo[j], TOT = o.timeH * 3600, map = rs => pcuMapArea(rs, j, TOT);
    return { map, clusters: rs => parClusters(map(rs), g.G), rate: parRateIn, val: rs => pcuSum(rs, r => r.vals[j]) / Math.max(1, rs.length), hit: (r, cs) => cs.some(c => r.subs.some(s => !s.det && s.exp.some(([k]) => { const [ci, b] = k.split('|'); return b === c.depthBand && c.cells.includes(+ci); }))),
      classify: (cs, ev) => parClassifyBlindspots(cs, { G: g.G, recRate: ev.recRate, recDet: ev.recV, alts: ev.alts.map(a => ({ ...a, det: a.v })), assets: ev.assets.map(a => ({ ...a, det: a.v, detBase: a.vBase })) }),
      assets: c => { const q = { ...c.box }, pts = parPatrolPoints(g.G, { pattern: 'sector', ...q }); return [['one more helicopter dipping in that part', pcuHeloX(ctx, { pattern: 'dip-line', intervalMin: 20, points: parDipPoints(g.G, q) })], ['one more escort with a variable depth sonar in that part', pcuEscX(ctx, c.depthBand !== 'above layer', { x: pts[0].x, y: pts[0].y, course: pcuBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y), speedKn: 10, plan: { patrol: pts } })]]; } };
  }
  const jd = pcuDatumOf(ctx, j);
  if (jd < 0) return null;
  const g = ctx.geo[jd], kill = o.kind === 'kill', map = rs => pcuMapDat(rs, jd, kill);
  return { map, clusters: rs => pprClusters(map(rs)), rate: pprRateIn, val: rs => pcuSum(map(rs), r => r.kill) / Math.max(1, rs.length), hit: (r, cs) => cs.some(c => !r.kill && r.end.band === c.depthBand && c.sectors.includes(r.end.sector)),
    classify: (cs, ev) => pprClassifyBlindspots(cs, { recRate: ev.recRate, recKill: ev.recV, alts: ev.alts.map(a => ({ ...a, kill: a.v })), assets: ev.assets.map(a => ({ ...a, kill: a.v, killBase: a.vBase })) }),
    assets: c => { const pts = pprPatternPoints(g.D, { kind: 'ring', sizeNm: g.R, rotDeg: 0, speedKn: 10 }); return [['one more helicopter dipping round the datum', pcuHeloX(ctx, { pattern: 'dip-line', intervalMin: 20, points: pprDipPoints(g.D, { pattern: 'dip-ring', radiusNm: g.R }) })], ['one more escort with a variable depth sonar on the datum', pcuEscX(ctx, c.depthBand !== 'above layer', { x: pts[0].x, y: pts[0].y, speedKn: 10, plan: { patrol: pts } })]]; } };
}

// ---------------- the run ----------------
function* pcuEvalGen(ctx, plan, set, n, cache, mods, physics = 'fast', idxs = null) {
  const key = pcuPlanKey(plan) + '|' + set + '|' + JSON.stringify(mods || {}) + '|' + physics, have = cache.get(key) || [], list = idxs || Array.from({ length: n }, (_, i) => i);
  cache.set(key, have);
  for (const i of list) if (!have[i]) { have[i] = pcuRunTrial(ctx, plan, pcuTrialSpec(ctx, set, i), mods || {}, physics); yield 1; }
  return list.map(i => have[i]);
}
// Objective rows of a classic (template-engine) assessment.
function pcuClassicRows(kind, problem, a) {
  return problem.objectives.map(o => {
    let v = null, lo = null, hi = null;
    const take = q => { if (q) { v = q.p ?? q.pSurvive; lo = q.lo; hi = q.hi; } };
    if (o.kind === 'protect') take(a.hvu);
    else if (o.kind === 'holdLine' || o.kind === 'searchArea') take(a.measure);
    else if (o.kind === 'datum') take(a.second);
    else if (o.kind === 'kill') { if (kind === 'barrier') take(a.second); else if (kind === 'prosecute') take(a.measure); else if (kind === 'screen' && Number.isFinite(a.pSubKilled)) { const n = a.hvu ? a.hvu.n : 0, wi = plnWilson(Math.round(a.pSubKilled * n), n); v = a.pSubKilled; lo = wi.lo; hi = wi.hi; } }
    else { v = a.escorts.expectedLost + (kind === 'prosecute' && a.hvu ? 2 * (1 - a.hvu.pSurvive) : 0); }
    return { kind: o.kind, label: pcuLabel(o), value: v, lo, hi, light: pcuLight(o, v, lo, hi), mustMeet: o.mustMeet, met: pcuMetV(o, v), better: pcuLowerBetter(o) ? 'lower' : 'higher', unit: pcuLowerBetter(o) ? 'losses' : 'p', n: a.measure ? a.measure.n : a.hvu ? a.hvu.n : null };
  });
}
const pcuJoinRows = (cr, rr) => rr.map((r, i) => ({ ...r, current: { value: cr[i].value, lo: cr[i].lo, hi: cr[i].hi, light: cr[i].light, met: cr[i].met }, recommended: { value: r.value, lo: r.lo, hi: r.hi, light: r.light, met: r.met } }));
const pcuMustNote = (problem, rows) => { const miss = rows.filter(r => r.met === false); return miss.length ? `Not met: ${miss.map(r => `"${r.label}" ${r.better === 'lower' ? '<=' : '>='} ${r.unit === 'p' ? pscPct(r.mustMeet) : r.mustMeet}`).join(', ')}; the best tested plan is shown.` : null; };
/** Assessment (opts.assessOnly) or optimisation of a custom problem as a step generator. opts.forceComposite: never use a template engine. */
export function* pcuRunGen(state, problem0, opts = {}) {
  const vp = pcuValidateProblem(problem0, state);
  if (vp.errors.length) throw new Error('planner: ' + vp.errors.join('; '));
  const problem = vp.problem, tp = problem.template;
  if (tp && !opts.forceComposite && pcuSig(problem) === tp.sig) {
    const cp = { ...tp.base, effort: problem.effort, seed: problem.seed }, r = yield* pscRunGen(state, cp, opts);
    if (opts.assessOnly) { const rows = pcuClassicRows(tp.kind, problem, r); return { ...r, objectives: rows, headlineObjective: 0, engine: `template:${tp.kind}`, customProblem: problem }; }
    const cr = pcuClassicRows(tp.kind, problem, r.current), rr = pcuClassicRows(tp.kind, problem, r.recommended.assessment);
    return { ...r, mission: 'custom', classic: tp.kind, classicProblem: r.problem, problem, engine: `template:${tp.kind}`, headlineObjective: 0, objectives: pcuJoinRows(cr, rr), mustMeetNote: pcuMustNote(problem, rr), warnings: vp.warnings.concat(r.warnings || []) };
  }
  return yield* pcuCompositeGen(state, problem, vp, opts);
}
function* pcuCompositeGen(state, problem, vp, opts) {
  const t0 = pcuNow(), E = { ...PCU_EFFORT[problem.effort], ...(opts.trials || {}) }, ctx = pcuContext(state, problem), cache = new Map(), prog = opts.onProgress || (() => {}), stop = opts.shouldStop || (() => false);
  ctx.fams = pcuFamilies(ctx);
  let done = 0, total = E.confirm, phase = 'current', best = null;
  const tick = () => { done++; if (done % 2 === 0 || done === total) prog({ phase, done, total, best }); };
  function* ev(plan, set, n, mods, physics, idxs) { const g = pcuEvalGen(ctx, plan, set, n, cache, mods, physics, idxs); let r = g.next(); while (!r.done) { tick(); yield 1; r = g.next(); } return r.value; }
  const mean0 = rs => pcuSum(rs, r => r.vals[0]) / Math.max(1, rs.length), A = rs => pcuAssessmentOf(ctx, rs), K = ctx.keys, O = problem.objectives, cmp = (a, b) => pcuCompare(K, a, b), m0 = rs => pcuSum(rs, r => r.vals[0]) / Math.max(1, rs.length);
  const curRs = yield* ev(ctx.current, 'confirm', E.confirm), current = A(curRs);
  if (opts.assessOnly) return { ...current, engine: 'composite', headlineObjective: 0, warnings: vp.warnings.concat(ctx.warnings), violations: pcuCheckPlan(ctx.current, problem), trials: E.confirm, runtimeMs: Math.round(pcuNow() - t0) };
  total = E.confirm + E.searchBudget + E.finalists * E.confirm + E.reasons * E.ablate + (5 + E.sens) * E.extra;
  phase = 'search';
  const tested = [], used0 = done;
  const tryPlan = function* (label, plan) { const rs = yield* ev(plan, 'search', E.search); const c = { label, plan, rs }; tested.push(c); return c; };
  let inc = null;
  for (const t of pcuTemplates(ctx)) { const c = yield* tryPlan(t.label, t.plan); if (!inc || (!pcuCheckPlan(c.plan, problem).length && (pcuCheckPlan(inc.plan, problem).length || cmp(c.rs, inc.rs) > 0))) inc = c; best = m0(inc.rs); if (stop() || done - used0 >= E.searchBudget) break; }
  let improved = true;
  while (improved && !stop() && done - used0 < E.searchBudget) {
    improved = false;
    for (const m of pcuMoves(ctx, inc.plan)) {
      if (stop() || done - used0 >= E.searchBudget) break;
      if (tested.some(c => pcuPlanKey(c.plan) === pcuPlanKey(m.plan))) continue;
      const c = yield* tryPlan(`${inc.label}; ${m.label}`, m.plan);
      if (!pcuCheckPlan(c.plan, problem).length && cmp(c.rs, inc.rs) > 0) { inc = c; best = m0(inc.rs); improved = true; break; }
    }
  }
  const order = (a, b) => -cmp(a.rs, b.rs) || 0;
  const feas = tested.filter(c => !pcuCheckPlan(c.plan, problem).length).sort(order);
  const base = { mission: 'custom', engine: 'composite', headlineObjective: 0, problem, disclaimer: PSC_DISCLAIMER, currentPlan: ctx.current, warnings: vp.warnings.concat(ctx.warnings) };
  if (stop()) {
    const pick = feas[0] || { plan: pcuRepairPlan(ctx.current, problem), rs: curRs }, ra = A(pick.rs);
    return { ...base, current, recommended: { plan: pick.plan, assessment: ra }, alternatives: [], objectives: pcuJoinRows(current.objectives, ra.objectives), mustMeetNote: pcuMustNote(problem, ra.objectives),
      headline: `Stopped early: best plan so far (search trials only, not confirmed): ${pcuLabel(O[0])} ${pcuValText(O[0], ra.objectives[0].value)} vs current ${pcuValText(O[0], current.objectives[0].value)}.`, reasons: [], residual: [], constraintCosts: [], sensitivity: [],
      confidence: `Stopped after ${tested.length} candidates: the figures come from ${pick.rs.length} search trials (biased upward); run again to confirm.`, trials: { search: E.search, confirm: E.confirm, ablate: 0, extra: 0, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pcuNow() - t0), keptCurrent: false, stopped: true };
  }
  phase = 'confirm';
  const finals = [];
  for (const c of feas) { if (finals.length >= E.finalists) break; if (!finals.some(f => pcuPlanKey(f.plan) === pcuPlanKey(c.plan))) finals.push(c); }
  for (const f of finals) f.crs = yield* ev(f.plan, 'confirm', E.confirm);
  finals.sort((a, b) => -cmp(a.crs, b.crs) || 0);
  let rec = finals[0], kept = false;
  const curFeasible = !pcuCheckPlan(ctx.current, problem).length;
  // status-quo guard (v61 fix): the choice replaces the current disposition (or its nearest feasible version) only when it wins on the
  // confirmation trials by a mustMeet flag or a significant difference, and never with a lower point estimate on objective 1 unless a mustMeet
  // flag decided (a trade the user asked for); too few trials to separate them -> keep the current one and say so
  let keptWhy = null;
  if (rec) {
    const bPlan = curFeasible ? ctx.current : pcuRepairPlan(ctx.current, problem), bRs = curFeasible ? curRs : yield* ev(bPlan, 'confirm', E.confirm);
    if (pcuPlanKey(bPlan) !== pcuPlanKey(rec.plan)) {
      const info = pcuCompareInfo(K, rec.crs, bRs), s0 = pcuLowerBetter(O[0]) ? -1 : 1, lower1 = s0 * (mean0(rec.crs) - mean0(bRs)) < -1e-9 && info.by !== 'mustMeet';
      if (info.s <= 0 || !info.sig || lower1) {
        keptWhy = info.s <= 0 ? 'no tested change did better' : lower1 ? `the best tested change (${rec.label}) lowers ${pcuLabel(O[0])}` : `the best tested change (${rec.label}) does not separate from it on ${E.confirm} confirmation trials (difference within sampling noise)`;
        rec = { label: curFeasible ? 'current' : 'current (within the constraints)', plan: bPlan, crs: bRs, rs: yield* ev(bPlan, 'search', E.search) }; kept = true;
      }
    }
  }
  if (!rec) rec = { label: 'current', plan: pcuRepairPlan(ctx.current, problem), rs: [] };
  if (!rec.crs) rec.crs = yield* ev(rec.plan, 'confirm', E.confirm);
  const recA = A(rec.crs);
  // ablation reasons: every element reverted alone, deltas on every objective (+ = the change helps)
  phase = 'reasons';
  const elems = pcuDiffs(ctx, ctx.current, rec.plan), recAb = rec.crs.slice(0, E.ablate), reasons = [], mean = (rs, i) => pcuSum(rs, r => r.vals[i]) / Math.max(1, rs.length);
  for (const el of elems.slice(0, E.reasons)) {
    const rs = yield* ev(el.revert, 'confirm', E.ablate), deltas = O.map((o, i) => (pcuLowerBetter(o) ? -1 : 1) * (mean(recAb, i) - mean(rs, i)));
    const pi = O.findIndex(o => o.kind === 'protect');
    reasons.push({ text: pcuReasonText(ctx, el, deltas), deltas, delta: deltas[0], deltaHvu: pi >= 0 ? deltas[pi] : deltas[0], unitIds: el.id ? [el.id] : [], kind: el.kind, element: el.label });
  }
  reasons.sort((a, b) => { for (let i = 0; i < O.length; i++) if (Math.abs(b.deltas[i] - a.deltas[i]) > 1e-9) return b.deltas[i] - a.deltas[i]; return 0; });
  const shown = reasons.filter((r, i) => i < 3 || (i < 6 && r.deltas.some(d => d > 0)));
  // blind spots: from the first objective that is not green (objective 1 when all are green)
  phase = 'blind spots';
  const recX = yield* ev(rec.plan, 'extra', E.extra);
  let jb = recA.objectives.findIndex(r => r.light !== 'green'); if (jb < 0) jb = 0;
  let kit = pcuSpotKit(ctx, jb);
  if (!kit) { const j2 = O.findIndex((o, j) => j !== jb && pcuSpotKit(ctx, j)); if (j2 >= 0) { jb = j2; kit = pcuSpotKit(ctx, j2); } }
  let residual = [];
  if (kit) {
    const clusters = kit.clusters(rec.crs), mapped = kit.map(rec.crs), hitIdx = mapped.map((r, i) => (kit.hit(r, clusters) ? i : -1)).filter(i => i >= 0).slice(0, Math.max(2, E.extra)), recHit = hitIdx.map(i => rec.crs[i]), assets = [];
    if (clusters.length && hitIdx.length) for (const [label, x] of kit.assets(clusters[0])) {
      const rs = yield* ev(rec.plan, 'confirm', 0, { extra: [x] }, 'fast', hitIdx);
      assets.push({ label, v: kit.val(rs), vBase: kit.val(recHit), rate: c => kit.rate(kit.map(rs), c), recRateExtra: c => kit.rate(kit.map(recHit), c), n: rs.length });
    }
    const recSearch = rec.rs && rec.rs.length ? rec.rs : yield* ev(rec.plan, 'search', E.search);
    const alts = tested.filter(c => c.plan !== rec.plan && !pcuCheckPlan(c.plan, problem).length).map(c => ({ label: pcuDiffs(ctx, rec.plan, c.plan).slice(0, 2).map(el => pcuChangeWords(ctx, el)).join(', ') || c.label, rate: q => kit.rate(kit.map(c.rs), q), v: kit.val(c.rs) }));
    residual = kit.classify(clusters, { recRate: c => kit.rate(kit.map(recSearch), c), recV: kit.val(recSearch), alts, assets }).map(b => ({ ...b, objective: jb, objectiveLabel: pcuLabel(O[jb]) }));
    residual.sort((a, b) => (a.kind === 'environment' ? 0 : 1) - (b.kind === 'environment' ? 0 : 1) || b.share - a.share);
  }
  // constraint costs and sensitivity on objective 1: paired changes on the extra trials, applied to the recommended confirmation figure
  phase = 'constraints';
  const o1 = O[0], s1 = pcuLowerBetter(o1) ? -1 : 1, hX = mean(recX, 0), recV = recA.objectives[0].value, onRec = h => (pcuLowerBetter(o1) ? Math.max(0, recV + (h - hX)) : Math.max(0, Math.min(1, recV + (h - hX)))), constraintCosts = [];
  const C = problem.constraints, relax = [];
  if (C.emcon === 'passive' && rec.plan.units.some(u => !u.helo && u.sensors.some(s => pscCanActive(s.kind)))) { const p = pcuClone(rec.plan); for (const u of p.units) if (!u.helo) for (const s of u.sensors) if (pscCanActive(s.kind)) s.mode = 'active'; relax.push({ constraint: 'emcon', words: 'Allowing active sonar', plan: pscAssignFreqs(p) }); }
  const hel = rec.plan.units.filter(u => u.helo);
  if (C.helo.available && hel.length > C.helo.maxAirborne) { const p = pcuClone(rec.plan); for (const u of p.units) if (u.helo && u.helo.pattern === 'reserve') u.helo = pcuHeloFor(ctx, ctx.fams[0].kind === 'hold' ? ctx.fams[0] : ctx.fams[0]); relax.push({ constraint: 'helo.maxAirborne', words: `Allowing ${hel.length} helicopters airborne`, plan: p }); }
  for (const v of relax) { const rs = yield* ev(v.plan, 'extra', E.extra, { relax: v.constraint === 'emcon' ? 'emcon' : 'helo' }), h = mean(rs, 0), gain = s1 * (h - hX); constraintCosts.push({ constraint: v.constraint, text: gain > 0 ? `${v.words}: ${pcuLabel(o1)} ${pcuValText(o1, recV)} -> ${pcuValText(o1, onRec(h))} (change measured on ${E.extra} paired trials)` : `${v.words}: no gain found in ${E.extra} paired trials (${pcuLabel(o1)} stays ${pcuValText(o1, recV)})`, delta: Math.max(0, gain), deltaHvu: Math.max(0, gain), base: recV, n: E.extra }); }
  phase = 'sensitivity';
  const sensitivity = [], hasFront = (ctx.base.area.features || []).some(f => f.type === 'front');
  for (const [assumption, mods, words] of [['layer +20 m', { layerDM: 20 }, 'Layer 20 m deeper'], ['submarine +2 kn', { subKnD: 2 }, 'Submarine 2 kn faster'], ['sea state +1', { seaStateD: 1 }, 'Sea state one higher'], ['submarine +60 m', { subDepthD: 60 }, 'Submarine 60 m deeper'], ['front +3 nm', { frontDNm: 3 }, 'Front 3 nm further along its normal'], ['layer -20 m', { layerDM: -20 }, 'Layer 20 m shallower']]) {
    if (sensitivity.length >= E.sens || (/front/.test(assumption) && !hasFront)) continue;
    const rs = yield* ev(rec.plan, 'extra', E.extra, mods), h = mean(rs, 0);
    sensitivity.push({ assumption, text: `${words}: ${pcuLabel(o1)} ${pcuValText(o1, recV)} -> ${pcuValText(o1, onRec(h))} (change measured on ${E.extra} paired trials)`, value: onRec(h), hvu: onRec(h), base: recV, delta: h - hX, n: E.extra });
  }
  const alternatives = finals.filter(f => f !== rec && f.crs && pcuPlanKey(f.plan) !== pcuPlanKey(rec.plan)).slice(0, 2).map(f => ({ label: f.label, plan: f.plan, assessment: A(f.crs) }));
  if (!alternatives.length) { const kR = pcuPlanKey(rec.plan), kC = pcuPlanKey(ctx.current), pick = feas.find(f => pcuPlanKey(f.plan) !== kR && pcuPlanKey(f.plan) !== kC && f.rs && f.rs.length); if (pick) alternatives.push({ label: `Runner-up: ${pick.label} (search trials only)`, plan: pick.plan, assessment: A(pick.rs), searchOnly: true }); }
  const rows = pcuJoinRows(current.objectives, recA.objectives), r0 = rows[0];
  const eff = el => { const r = reasons.find(q => q.element === el.label && (q.unitIds[0] || null) === el.id); return r ? r.deltas[0] : -1; };
  const others = rows.slice(1).map(r => `${r.label} ${pcuValText(O[rows.indexOf(r)], r.current.value)} -> ${pcuValText(O[rows.indexOf(r)], r.value)}`).join('; ');
  const headline = kept || !elems.length ? `Keep the current disposition${elems.length ? ' (moved within the constraints)' : ''}: ${keptWhy || 'no tested change did better on fresh trials'} (${r0.label} ${pcuValText(O[0], r0.value)}).`
    : `Recommended: ${elems.slice().sort((a, b) => eff(b) - eff(a)).slice(0, 3).map(el => pcuChangeWords(ctx, el)).join('; ')}${elems.length > 3 ? ` (+${elems.length - 3} more changes)` : ''}. ${r0.label} ${pcuValText(O[0], r0.current.value)} -> ${pcuValText(O[0], r0.value)}${others ? `; ${others}` : ''}.`;
  const n = E.confirm, sig = cmp(rec.crs, curRs);
  const confidence = `${n} confirmation trials per plan (fresh seeds, not those the choice was made on); ${r0.label} ${pcuValText(O[0], r0.value)} (95 % ${pcuValText(O[0], r0.lo)}-${pcuValText(O[0], r0.hi)}) vs current ${pcuValText(O[0], r0.current.value)}. Plans are ranked objective by objective: a difference within paired sampling noise passes to the next objective only when the plan is not worse on the higher ones. ${kept ? (keptWhy && /noise/.test(keptWhy) ? `Too few confirmation trials to separate the best tested change from the current disposition, so the current one is kept: run Balanced or Thorough to separate them.` : '') : sig > 0 ? 'The recommended plan wins on the confirmation trials.' : ''} Fast analytic acoustics.`.replace(/\s+/g, ' ').trim();
  return { ...base, current, recommended: { plan: rec.plan, assessment: { ...recA, blindspots: residual } }, alternatives, objectives: rows, mustMeetNote: pcuMustNote(problem, recA.objectives), headline, reasons: shown, residual, constraintCosts, sensitivity, confidence,
    trials: { search: E.search, confirm: E.confirm, ablate: E.ablate, extra: E.extra, full: 0, candidates: tested.length, total: done }, runtimeMs: Math.round(pcuNow() - t0), keptCurrent: kept, blindspotObjective: kit ? jb : null,
    reasonsCheck: { totalDelta: mean(recAb, 0) - mean(curRs.slice(0, E.ablate), 0), sumDelta: reasons.reduce((a, r) => a + r.delta, 0), n: E.ablate }, stopped: !!stop() };
}

// ---------------- apply and brief ----------------
/**
 * Apply a custom plan to the Scenario units (pure: new objects). Screen tasks are placed on station relative to the convoy guide; patrol, search
 * and prosecution tasks start at their pattern and record the loop (areaPlan.patrol, read by "Play it out") with waypoints; every tasked unit
 * records customTask / customHelo, so the next run reads the plan back; buoy fields become buoy units (pcuField). Returns { platforms, orders, notes }.
 */
export function pcuApplyPlan(state, plan) {
  let P = (state.platforms || []).filter(p => !p.pcuField).map(p => pcuClone(p));
  const notes = [], orders = [], fake = { objectives: (plan.geo || []).map(g => (g.kind === 'holdLine' ? { kind: g.kind, a: g.a, b: g.b } : g.kind === 'searchArea' ? { kind: g.kind, box: g.box } : g.kind === 'datum' ? { kind: g.kind, pos: g.pos, errNm: g.errNm, timeLateMin: g.timeLateMin, courseDeg: g.courseDeg } : { kind: g.kind })) };
  const geo = pcuGeo(fake), ctx = { problem: { objectives: fake.objectives.map(o => ({ ...o, label: null })) }, geo };
  const h = plan.hvuId ? P.find(p => p.id === plan.hvuId) : null, course = Number.isFinite(plan.courseDeg) ? plan.courseDeg : h ? pcuUnitCourse(h) : 0, speed = h ? (Number.isFinite(h.order && h.order.speed) ? h.order.speed : h.speed) : 0;
  const pm = { vds: 'vds', towed: 'towed', hull: 'hullLF', dip: 'dipping' };
  for (const u of plan.units) {
    const p = P.find(q => q.id === u.id); if (!p) { notes.push(`${u.name || u.id}: not in the scenario; skipped`); continue; }
    for (const s of u.sensors) if (p.sonar && p.sonar.preset === pm[s.kind]) { if (s.kind !== 'hull' && s.kind !== 'dip') p.sonar.depth = s.depthM; p.sonar.f = s.freqHz; }
    if (u.helo) {
      p.customHelo = pcuClone(u.helo);
      const pts = pcuDipPoints(geo, u.helo);
      p.heloPlan = { pattern: u.helo.pattern, intervalMin: u.helo.intervalMin, ...(pts ? { points: pts.map(q => ({ x: Math.round(q.x), y: Math.round(q.y) })) } : {}) };
      notes.push(`${p.name || p.id}: ${pcuHeloWords(u.helo)}`); continue;
    }
    const mode = u.sensors.some(s => s.mode === 'active') ? 'active' : 'passive'; p.screen = { mode }; p.customTask = pcuClone(u.task);
    delete p.areaPlan; delete p.barrierPlan;
    const t = u.task || { kind: 'hold' };
    const rf = t.kind === 'screen' && t.ref ? P.find(q => q.id === t.ref) : null;
    if (t.kind === 'screen' && rf) {
      const c2 = pcuUnitCourse(rf), s2 = Number.isFinite(rf.order && rf.order.speed) ? rf.order.speed : rf.speed || 0, q = pcuAtB(rf, c2 + t.relBrgDeg, t.rangeNm); p.x = q.x; p.y = q.y; p.course = c2; p.speed = s2; if (p.order) p.order = { ...p.order, course: c2, speed: s2 };
      p.station = { relBrgDeg: t.relBrgDeg, rangeNm: t.rangeNm, ref: t.ref }; delete p.waypoints; orders.push({ id: p.id, course: c2, speed: s2, station: p.station });
    } else if (t.kind === 'screen' && h) {
      const q = pcuAtB(h, course + t.relBrgDeg, t.rangeNm); p.x = q.x; p.y = q.y; p.course = course; p.speed = speed; if (p.order) p.order = { ...p.order, course, speed };
      p.station = { relBrgDeg: t.relBrgDeg, rangeNm: t.rangeNm }; delete p.waypoints; orders.push({ id: p.id, course, speed, station: p.station });
    } else {
      delete p.station;
      const pts0 = pcuTaskPoints(geo, u);
      if (pts0) {
        const pts = pts0.map(q => ({ x: Math.round(q.x), y: Math.round(q.y), speedKn: q.speedKn })), kn = pts[pts.length - 1].speedKn * DYN_KN, c2 = Math.round(pcuBearing(pts[0].x, pts[0].y, pts[1].x, pts[1].y));
        p.x = pts[0].x; p.y = pts[0].y; p.course = c2; p.speed = kn; if (p.order) p.order = { ...p.order, course: c2, speed: kn };
        const wps = []; for (let k = 1; wps.length < 32; k++) { const q = pts[k % pts.length]; wps.push({ x: q.x, y: q.y, speed: q.speedKn * DYN_KN }); }
        p.waypoints = wps; const sensors = {}; for (const s of u.sensors) sensors[s.kind] = { depthM: s.depthM, freqHz: s.freqHz, mode: s.mode };
        p.areaPlan = { spec: null, patrol: pts, sensors, active: mode === 'active' }; orders.push({ id: p.id, course: c2, speed: kn, patrol: t.kind });
      }
    }
    notes.push(`${p.name || p.id}: ${pcuTaskWords(ctx, t)}`);
  }
  (plan.buoys || []).forEach((b, bi) => {
    const son = sonarFromPreset(b.type === 'buoyA' ? 'buoyActive' : 'buoy'), spec = JSON.stringify(b);
    pcuBuoyPoints(geo, b).forEach((q, i) => P.push({ id: `pcu_b${bi + 1}_${i + 1}`, name: `Planned buoy ${bi + 1}.${i + 1}`, side: 'blue', kind: 'buoy', cls: 'sonobuoy', field: true, pcuField: spec, x: Math.round(q.x), y: Math.round(q.y), z: 90, course: 0, speed: 0, sonar: son ? pcuClone(son) : undefined }));
    notes.push(pcuBuoyWords(ctx, b));
  });
  return { platforms: P, orders, notes };
}
/** Concise Markdown brief of a custom Result: all objectives first, then the plan, why, residual risks, constraints, sensitivity, assumptions. */
export function pcuBriefText(res) {
  const P = res.problem || {}, O = P.objectives || [], rows = res.objectives || [], L = [];
  const objLines = rows.map((r, i) => `| ${i + 1} | ${r.label} | ${pcuValText(O[i] || r, r.current ? r.current.value : null)} | ${pcuValText(O[i] || r, r.value)}${r.lo !== null && r.lo !== undefined ? ` (95 % ${pcuValText(O[i] || r, r.lo)}-${pcuValText(O[i] || r, r.hi)})` : ''} | ${String(r.light).toUpperCase()} | ${r.mustMeet === null || r.mustMeet === undefined ? '–' : `${r.better === 'lower' ? '<=' : '>='} ${r.unit === 'p' ? pscPct(r.mustMeet) : r.mustMeet} ${r.met ? '(met)' : '(NOT met)'}`} |`);
  const head = ['## Objectives (priority order; objective 1 is the headline)', '', '| # | Objective | Current | Recommended | Light | Must meet |', '|---|---|---|---|---|---|', ...objLines, ''];
  if (res.mustMeetNote) head.push(`**${res.mustMeetNote}**`, '');
  if (res.classic) { const t = pscBriefText({ ...res, problem: res.classicProblem }).split('\n'); return [`# ${P.name || 'Custom mission'} brief (from the ${res.classic} template)`, '', ...head, ...t.slice(1)].join('\n'); }
  const ctx = { problem: P, geo: pcuGeo(P) };
  L.push(`# ${P.name || 'Custom mission'} brief`, '', '## BLUF', '', res.headline, '', ...head);
  L.push('## Recommended disposition', '', '| Unit | Task | Sensors | Why |', '|---|---|---|---|');
  for (const u of res.recommended.plan.units) { const why = (res.reasons || []).filter(q => q.unitIds.includes(u.id)).map(q => `${q.kind} ${pcuDeltaText(O[0], q.delta)}`).join('; ') || 'unchanged or effect not separated'; L.push(`| ${u.name || u.id} | ${u.helo ? pcuHeloWords(u.helo) : pcuTaskWords(ctx, u.task)} | ${u.sensors.map(s => `${s.kind} ${s.mode}${s.kind === 'hull' || s.kind === 'dip' ? '' : ` ${s.depthM} m`}`).join(', ')} | ${why} |`); }
  for (const b of res.recommended.plan.buoys || []) L.push(`| Sonobuoys | ${pcuBuoyWords(ctx, b)} | | |`);
  L.push('', '## Why (each change reverted alone; deltas per objective)', ''); for (const q of res.reasons || []) L.push(`- ${q.text}`);
  L.push('', `## Residual risks${res.blindspotObjective !== null && res.blindspotObjective !== undefined ? ` (objective ${res.blindspotObjective + 1}: ${pcuLabel(O[res.blindspotObjective])})` : ''}`, '');
  if (!(res.residual || []).length) L.push('- No concentrated blind spot in the confirmation trials.');
  for (const b of res.residual || []) L.push(`- ${b.kind === 'environment' ? '**UNMITIGABLE** ' : b.kind === 'needs-assets' ? '**Needs assets** ' : '**Closable** '}${b.detail || b.text}${b.fix ? ` Fix: ${b.fix}.` : ''}${b.evidence ? ` Evidence: ${b.evidence}` : ''}`);
  L.push('', "## Constraints' cost", ''); if (!(res.constraintCosts || []).length) L.push('- No binding constraint tested.'); for (const q of res.constraintCosts || []) L.push(`- ${q.text}`);
  L.push('', '## Sensitivity', ''); for (const q of res.sensitivity || []) L.push(`- ${q.text}`);
  L.push('', '## Assumptions', '', `- Window ${(P.window || {}).durationH} h; ${(P.threats || []).length} threat(s): ${(P.threats || []).map((t, k) => `${k + 1}: ${t.classes.join('/')} starting ${t.start.kind}, ${t.behaviour.kind}, ${t.speedKn[0]}-${t.speedKn[1]} kn, ${t.depthM[0]}-${t.depthM[1]} m`).join('; ')}.`,
    `- Per trial: layer depth +-${(P.uncertainty || {}).layerDepthM} m, front +-${(P.uncertainty || {}).frontNm} nm, sea state +-${(P.uncertainty || {}).seaState}; the Engagement doctrine (SAU on POSSUB HIGH, helicopter prosecution, evasion).`,
    `- ${res.confidence}`, `- Trials: ${res.trials.search} per candidate in the search (${res.trials.candidates} candidates), ${res.trials.confirm} per plan in confirmation; ${Math.round(res.runtimeMs / 1000)} s.`);
  L.push('', '## Disclaimer', '', res.disclaimer || PSC_DISCLAIMER, '');
  return L.join('\n');
}
PSC_MISSIONS.custom = { defaultProblem: pcuDefaultProblem, validateProblem: pcuValidateProblem, planFromState: pcuPlanFromState, runGen: pcuRunGen, applyPlan: pcuApplyPlan, briefText: pcuBriefText };
