// User tactics and objective priorities (v74). Pure, DOM-free, deterministic (no random numbers). The user's rules sit ON TOP of the default
// doctrine (engageDoctrine.js): anything no rule covers is left to it. Agreed with the user on the roadmap whiteboard (2026-12-05):
//   1. rules on top of default doctrine, defaults fill the gaps;  2. the red side is editable with the same editor;
//   3. rule sets live in a reusable library (ui) and are COPIED into each scenario;  4. objective and response lists as drafted.
//
// A tactics value (saved in the scenario as engageTactics, passed to engCreateWorld as scenario.tactics or opts.tactics):
//   { sets: [ { fromT (s), blue: SideSet, red: SideSet }, ... ] }   (a plain { blue, red } is one set from T+0)
//   The set in force is the last one with fromT <= t, so a branch forked at T+1:20 can run its own rules from then on (ui/engbranch.js) and
//   replays its parent exactly before that.
//   SideSet = { priorities: [objective key, ...] (ranked, first = most important), rules: [Rule], doctrine: { 'path.in.doctrine': value } }
//
// PRIORITIES set doctrine's DIALS. An objective ranked above "Protect the HVU" (blue) / "Sink the HVU" (red) moves its dials with strength
// (h - i) / h (i its rank, h the HVU objective's rank): fully when it is first. Objectives ranked below the HVU change nothing, so the default
// ranking leaves doctrine exactly as it is. Numbers are scaled from the scenario's own values (factor f at full strength); yes/no and class dials
// switch at strength >= 0.5. Explicit doctrine edits (SideSet.doctrine, the "built-in rules" numbers) are applied last and always win.
//
// RULES: { name, on, when: { ev, atMin? }, if: [Cond] (0-3, all must hold), units: 'auto' | 'all' | unit id, n (1-4, for auto), then: { act, ...},
//   holdMin (how long a sonar or movement task lasts) }. Checked in order every step; a unit takes at most one movement task and one sonar task,
//   and an earlier rule wins over a later one. The user's paused orders (engageOrders.js) still override rules for the units they name, and
//   torpedo evasion still comes first. Every action a rule causes is logged as "(your tactic: name)".
// All numbers here are generic [placeholder] values.
import { DYN_KN, PLATFORM_CLASSES } from './dynamics.js';
import { ENG_NM, ENG_SENSORS, ENG_WEAPONS, ENG_BLUE_DOCTRINE, ENG_RED_DOCTRINE } from './engageScenarios.js';
import { esEvent, esBearing, esBrgTxt, esRank, esRef, esKyd, esNorm360, esTrackError, ES_CLASS_LABEL } from './engageSense.js';
import { edOrder, edAbortDip, edBusyDip, edEst, edPoi, edIntercept, edShipFire, edHeloDrop, edShotPending, edLayBuoys, edFlyBuoys, edHvuWaypoints, edBlueShips, edBlueThreat, edRedFire, edRedEvade, edRedTarget } from './engageDoctrine.js';

const ET_KYD = 914.4;
const etDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const etFin = v => typeof v === 'number' && Number.isFinite(v);
const etClamp = (v, lo, hi, d) => (etFin(+v) ? Math.min(hi, Math.max(lo, +v)) : d);
const etWrap = a => ((a + 540) % 360) - 180;
export const ET_SIDES = ['blue', 'red'];
export const ET_MAX_RULES = 24, ET_MAX_SETS = 6;

/** Objectives per side, in the default ranking. */
export const ET_OBJECTIVES = {
  blue: [['hvu', 'Protect the HVU'], ['ships', 'Protect every ship'], ['kill', 'Kill the submarine'], ['barrier', 'Hold the barrier'], ['quiet', 'Stay quiet (limit active sonar)']],
  red: [['hvu', 'Sink the HVU'], ['survive', 'Survive'], ['anyShip', 'Sink any ship'], ['quiet', 'Stay undetected']],
};
export const etDefaultPriorities = side => ET_OBJECTIVES[side].map(o => o[0]);
export const etObjLabel = (side, k) => (ET_OBJECTIVES[side].find(o => o[0] === k) || [k, k])[1];
// Dials per objective [placeholder]: f = factor at full strength (scaled from the scenario's value), to = value set at strength >= 0.5.
export const ET_DIALS = {
  blue: {
    kill: [{ p: 'sau.confirmS', f: 0.3 }, { p: 'sau.unconfirmedSearchS', f: 2.25 }, { p: 'sau.searchTimeS', f: 4 / 3 }, { p: 'sau.size', f: 1.5, int: 1, max: 4 }, { p: 'release.classification', to: 'probable' }, { p: 'release.ellipseM', f: 1.5 }, { p: 'release.reattackDelayS', f: 0.5 }, { p: 'helo.buoysPerPattern', f: 1.34, int: 1 }],
    ships: [{ p: 'sau.confirmS', f: 2 }, { p: 'sau.standoffNm', f: 1.4 }, { p: 'evasion.decoyRangeM', f: 1.5 }, { p: 'release.urgentEllipseM', f: 1.4 }],
    barrier: [{ p: 'sau.size', f: 0.5, int: 1, min: 1 }, { p: 'sau.unconfirmedSearchS', f: 0.5 }, { p: 'sau.searchTimeS', f: 0.5 }],
    quiet: [{ p: 'screenActive', to: false }, { p: 'sau.searchActive', to: false }, { p: 'sau.searchKn', f: 0.75 }],
  },
  red: {
    anyShip: [{ p: 'reserveForHvu', f: 0, int: 1 }, { p: 'counterFireRangeM', f: 1.4 }, { p: 'counterFireEllipseM', f: 1.4 }],
    survive: [{ p: 'fireEllipseM', f: 0.75 }, { p: 'evadeS', f: 2 }, { p: 'reattack', to: false }, { p: 'sprintSafeM', f: 1.4 }, { p: 'counterFireRangeM', f: 0.75 }],
    quiet: [{ p: 'sprintSafeM', f: 1.8 }, { p: 'approachKn', f: 0.8 }, { p: 'counterFire', to: false }],
  },
};
// Plain names of the settings priorities and the built-in rules change (for the dial words).
export const ET_LABELS = {
  'sau.confirmS': 'SAU confirmation time', 'sau.unconfirmedSearchS': 'search of an unconfirmed datum', 'sau.searchTimeS': 'search of a confirmed datum', 'sau.size': 'SAU size',
  'sau.standoffNm': 'SAU stand-off', 'sau.searchKn': 'SAU search speed', 'sau.searchActive': 'SAU pings while searching', 'screenActive': 'screen pings on station',
  'release.classification': 'weapon release at', 'release.ellipseM': 'release track error', 'release.reattackDelayS': 're-attack delay', 'release.urgentEllipseM': 'release track error under torpedo attack',
  'helo.buoysPerPattern': 'passive buoys per pattern', 'evasion.decoyRangeM': 'decoy range',
  'reserveForHvu': 'torpedoes kept for the HVU', 'counterFireRangeM': 'counter-fire range', 'counterFireEllipseM': 'counter-fire solution error', 'fireEllipseM': 'firing solution error',
  'evadeS': 'evasion time', 'reattack': 're-attack after evasion', 'sprintSafeM': 'no sprinting within (warship)', 'approachKn': 'approach speed', 'counterFire': 'counter-fire',
};
const ET_LABEL_U = { 'sau.standoffNm': 'nm', 'sau.searchKn': 'kn', 'approachKn': 'kn', 'sprintSafeM': 'kyd', 'counterFireEllipseM': 'kyd', 'counterFireRangeM': 'kyd', 'fireEllipseM': 'kyd', 'evadeS': 'min', 'sau.unconfirmedSearchS': 'min', 'sau.searchTimeS': 'min', 'sau.confirmS': 'min' };
const etGet = (o, p) => p.split('.').reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o);
function etSet(o, p, v) { const ks = p.split('.'); let a = o; for (const k of ks.slice(0, -1)) { if (!a[k] || typeof a[k] !== 'object') return; a = a[k]; } a[ks[ks.length - 1]] = v; }
const etDefaults = side => (side === 'blue' ? ENG_BLUE_DOCTRINE : ENG_RED_DOCTRINE);

/** Dial strengths of a ranking: { objective: 0-1 } (only objectives ranked above the HVU objective). */
export function etStrengths(side, prio) {
  const P = etCleanPriorities(side, prio), h = P.indexOf('hvu') < 0 ? P.length : P.indexOf('hvu'), out = {};
  for (let i = 0; i < h; i++) out[P[i]] = (h - i) / h;
  return out;
}
/** Apply a ranking's dials to one side's doctrine (a copy). Returns { doctrine, changes: [{ p, from, to, by }] }. */
export function etDials(side, prio, doctrine) {
  const d = JSON.parse(JSON.stringify(doctrine)), S = etStrengths(side, prio), changes = [];
  // weakest first, so the top objective's yes/no settings are applied last
  for (const k of Object.keys(S).sort((a, b) => S[a] - S[b])) {
    const s = S[k];
    for (const D of (ET_DIALS[side][k] || [])) {
      const from = etGet(d, D.p); if (from === undefined) continue;
      let to = from;
      if ('to' in D) { if (s >= 0.5) to = D.to; }
      else if (etFin(from)) { to = from * (1 + s * (D.f - 1)); if (D.int) to = Math.round(to); if (D.min !== undefined) to = Math.max(D.min, to); if (D.max !== undefined) to = Math.min(D.max, to); }
      if (to !== from) { etSet(d, D.p, to); changes.push({ p: D.p, from, to, by: k }); }
    }
  }
  return { doctrine: d, changes };
}
/** One side's doctrine for a SideSet: scenario doctrine -> priority dials -> explicit edits. */
export function etSideDoctrine(side, base, ss) {
  const r = etDials(side, ss && ss.priorities, base);
  for (const [p, v] of Object.entries((ss && ss.doctrine) || {})) if (etGet(r.doctrine, p) !== undefined) etSet(r.doctrine, p, v);
  return r.doctrine;
}

// ---------------- the default doctrine, written as rules (read-only words with editable numbers) ----------------
// Each param: p (doctrine path), u (display unit: n, min (stored s), kyd (stored m), nm, kn, m, yes (boolean), cls (classification)), lo, hi.
export const ET_BUILTIN = {
  blue: [
    { name: 'Classification', text: 'A contact becomes POSSUB HIGH after {classify.probableN} reports spanning {classify.probableSpanS} from one platform, or reports from {classify.probableSensors} platforms.', params: [{ p: 'classify.probableN', u: 'n', lo: 2, hi: 12 }, { p: 'classify.probableSpanS', u: 'min', lo: 0, hi: 30 }, { p: 'classify.probableSensors', u: 'n', lo: 1, hi: 4 }] },
    { name: 'Search and attack unit', text: 'When a POSSUB HIGH is confirmed (two platforms, a clue, an active fix, or held {sau.confirmS}), detach {sau.size} escorts as an SAU {sau.auto}.', params: [{ p: 'sau.confirmS', u: 'min', lo: 0, hi: 30 }, { p: 'sau.size', u: 'n', lo: 1, hi: 4 }, { p: 'sau.auto', u: 'yes' }] },
    { name: 'SAU search', text: 'Search the datum of a confirmed contact for {sau.searchTimeS}, of an unconfirmed one for {sau.unconfirmedSearchS}, at {sau.searchKn}; ping while searching {sau.searchActive}.', params: [{ p: 'sau.searchTimeS', u: 'min', lo: 10, hi: 360 }, { p: 'sau.unconfirmedSearchS', u: 'min', lo: 5, hi: 180 }, { p: 'sau.searchKn', u: 'kn', lo: 4, hi: 24 }, { p: 'sau.searchActive', u: 'yes' }] },
    { name: 'Screen', text: 'Screen ships ping on station {screenActive}.', params: [{ p: 'screenActive', u: 'yes' }] },
    { name: 'Main body', text: 'When a threat is held, the main body turns away up to {turnAwayMaxDeg} at {hvuThreatKn}, and resumes {resumeAfterS} after the last threat.', params: [{ p: 'turnAwayMaxDeg', u: 'deg', lo: 0, hi: 180 }, { p: 'hvuThreatKn', u: 'kn', lo: 4, hi: 30 }, { p: 'resumeAfterS', u: 'min', lo: 5, hi: 240 }] },
    { name: 'Helicopters', text: 'When a POSSUB HIGH is held, helicopters launch, lay {helo.buoysPerPattern} passive and {helo.activeBuoysPerPattern} active buoys round the datum, then dip.', params: [{ p: 'helo.buoysPerPattern', u: 'n', lo: 0, hi: 12 }, { p: 'helo.activeBuoysPerPattern', u: 'n', lo: 0, hi: 8 }] },
    { name: 'Weapon release', text: 'Fire at {release.classification} or better with a track error under {release.ellipseM}; under torpedo attack at POSSUB HIGH under {release.urgentEllipseM}; re-attack after {release.reattackDelayS}.', params: [{ p: 'release.classification', u: 'cls' }, { p: 'release.ellipseM', u: 'kyd', lo: 0.3, hi: 6 }, { p: 'release.urgentEllipseM', u: 'kyd', lo: 0.5, hi: 8 }, { p: 'release.reattackDelayS', u: 'min', lo: 0, hi: 30 }] },
    { name: 'Torpedo defence', text: 'On a torpedo alarm, threatened ships evade at {evasion.rule.kn}; decoys inside {evasion.decoyRangeM} {evasion.decoy}. A datum is set on the reciprocal of the torpedo track and worked first for 30 min.', params: [{ p: 'evasion.rule.kn', u: 'kn', lo: 10, hi: 32 }, { p: 'evasion.decoyRangeM', u: 'kyd', lo: 0.5, hi: 8 }, { p: 'evasion.decoy', u: 'yes' }] },
  ],
  red: [
    { name: 'Approach', text: 'Begin an approach on any held ship; approach at {approachKn} at {quietDepthM}; sprint and drift when far ({sprintKn}). Read the water {useLayer}: go deeper if needed to get under the layer, keep clear of it, and in shallow water stay low near the seabed.', params: [{ p: 'approachKn', u: 'kn', lo: 2, hi: 12 }, { p: 'quietDepthM', u: 'm', lo: 30, hi: 500 }, { p: 'sprintKn', u: 'kn', lo: 8, hi: 30 }, { p: 'useLayer', u: 'yes' }] },
    { name: 'Attack', text: 'Fire {salvo} torpedoes at the HVU inside {idealFireM}, or inside {fireRangeM} at closest approach or when counter-detected, with a solution error under {fireEllipseM}; keep {reserveForHvu} for the HVU.', params: [{ p: 'salvo', u: 'n', lo: 1, hi: 6 }, { p: 'idealFireM', u: 'kyd', lo: 2, hi: 20 }, { p: 'fireRangeM', u: 'kyd', lo: 3, hi: 25 }, { p: 'fireEllipseM', u: 'kyd', lo: 0.5, hi: 10 }, { p: 'reserveForHvu', u: 'n', lo: 0, hi: 6 }] },
    { name: 'Counter-fire', text: 'Counter-fire at a pinging escort inside {counterFireRangeM} {counterFire}.', params: [{ p: 'counterFireRangeM', u: 'kyd', lo: 1, hi: 15 }, { p: 'counterFire', u: 'yes' }] },
    { name: 'Evasion', text: 'After firing or on a torpedo: sprint {sprintKn} for {evadeSprintS}, then creep at {quietKn}, deep to {evadeDepthM} (reading the water: wherever puts the layer between it and the sensor), for {evadeS}; decoys {decoy}; re-attack afterwards {reattack}.', params: [{ p: 'sprintKn', u: 'kn', lo: 8, hi: 30 }, { p: 'evadeSprintS', u: 'min', lo: 1, hi: 30 }, { p: 'quietKn', u: 'kn', lo: 1, hi: 10 }, { p: 'evadeDepthM', u: 'm', lo: 50, hi: 600 }, { p: 'evadeS', u: 'min', lo: 5, hi: 120 }, { p: 'decoy', u: 'yes' }, { p: 'reattack', u: 'yes' }] },
  ],
};
export const ET_CLS = ['possible', 'probable', 'certain'];
const etParamOf = (side, p) => { for (const b of ET_BUILTIN[side]) for (const q of b.params) if (q.p === p) return q; return null; };
/** Stored doctrine value <-> display value of a built-in param. */
export function etToDisplay(q, v) { return q.u === 'min' ? v / 60 : q.u === 'kyd' ? v / ET_KYD : v; }
export function etFromDisplay(q, v) { return q.u === 'min' ? v * 60 : q.u === 'kyd' ? v * ET_KYD : v; }
function etCleanEdits(side, o, warn) {
  const out = {}; if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const [p, v] of Object.entries(o)) {
    const q = etParamOf(side, p), def = etGet(etDefaults(side), p);
    if (!q || def === undefined) { warn(`${side} doctrine: "${String(p).slice(0, 32)}" is not an editable setting`); continue; }
    if (q.u === 'yes') { if (typeof v === 'boolean') out[p] = v; continue; }
    if (q.u === 'cls') { if (ET_CLS.includes(v)) out[p] = v; continue; }
    if (!etFin(v)) continue;
    const lo = etFromDisplay(q, q.lo), hi = etFromDisplay(q, q.hi);
    out[p] = q.u === 'n' ? Math.round(etClamp(v, lo, hi, def)) : etClamp(v, lo, hi, def);
  }
  return out;
}

// ---------------- rules: vocabulary ----------------
export const ET_EVENTS = {
  blue: [['contact', 'New contact (POSSUB LOW)'], ['possubHigh', 'A contact reaches POSSUB HIGH'], ['probsub', 'A contact reaches PROBSUB'], ['lost', 'A contact is lost'], ['buoyContact', 'A sonobuoy reports a contact'], ['torpAlarm', 'Torpedo alarm'], ['held', 'While a contact is held'], ['time', 'At a set time']],
  red: [['targetHeld', 'A target ship is first held'], ['counterDetected', 'Counter-detected (active sonar intercepted)'], ['torpAlarm', 'A torpedo is heard'], ['held', 'While a target is held'], ['time', 'At a set time']],
};
export const ET_CONDS = {
  blue: [['rangeHvu', 'Contact range from the HVU (kyd)'], ['sector', 'Contact bearing from the HVU, relative to its course (deg)'], ['cls', 'Classification at least'], ['sensors', 'Platforms reporting it, at least'], ['sau', 'SAU already formed']],
  red: [['rangeTarget', 'Range to the target (kyd)'], ['icptRange', 'Intercepted sonar range estimate (kyd)'], ['weapons', 'Torpedoes left, at least'], ['damaged', 'Damaged']],
};
// act: [key, label, category, params { key: [lo, hi, default, unit] }, default holdMin]
export const ET_ACTIONS = {
  blue: [
    ['formSau', 'Form an SAU on it', 'sau', { n: [1, 4, 2, 'ships'] }, 0],
    ['heloDip', 'Helicopter dips at it', 'move', {}, 0],
    ['heloBuoys', 'Helicopter lays a buoy ring round it', 'move', { n: [2, 12, 6, 'buoys'], radiusNm: [0.5, 5, 2, 'nm'] }, 0],
    ['attack', 'Attack it (ship or helicopter in reach)', 'move', {}, 20],
    ['close', 'Ship closes it', 'move', { kn: [4, 30, 20, 'kn'] }, 30],
    ['evade', 'Ships open from it', 'move', { kn: [4, 32, 20, 'kn'] }, 5],
    ['turnAway', 'Main body turns away', 'convoy', { deg: [10, 120, 60, 'deg'], kn: [4, 30, 18, 'kn'] }, 0],
    ['active', 'Sonar active', 'sonar', {}, 20],
    ['passive', 'Sonar passive', 'sonar', {}, 20],
    ['silent', 'EMCON silent (no transmissions, hold fire)', 'sonar', {}, 20],
    ['holdStation', 'Stay on the screen (not into the SAU)', 'sau', {}, 30],
  ],
  red: [
    ['attackTarget', 'Fire at the target', 'fire', { n: [1, 6, 2, 'torpedoes'] }, 0],
    ['counterFire', 'Counter-fire at the pinging ship', 'fire', {}, 0],
    ['evade', 'Evade (sprint, then creep deep)', 'move', {}, 0],
    ['goDeep', 'Go deep', 'depth', { m: [30, 600, 250, 'm'] }, 20],
    ['slow', 'Slow and quiet', 'speed', { kn: [1, 12, 3, 'kn'] }, 20],
    ['breakOff', 'Break off and escape', 'move', {}, 0],
  ],
};
const etAct = (side, k) => ET_ACTIONS[side].find(a => a[0] === k) || null;
const etHas = (L, k) => L.some(a => a[0] === k);
export function etCleanPriorities(side, prio) {
  const keys = etDefaultPriorities(side), out = [];
  for (const k of Array.isArray(prio) ? prio : []) if (keys.includes(k) && !out.includes(k)) out.push(k);
  for (const k of keys) if (!out.includes(k)) out.push(k);
  return out;
}
function etCleanCond(side, c) {
  if (!c || typeof c !== 'object' || !etHas(ET_CONDS[side], c.k)) return null;
  if (c.k === 'rangeHvu' || c.k === 'rangeTarget' || c.k === 'icptRange') return { k: c.k, op: c.op === '>' ? '>' : '<', v: etClamp(c.v, 0, 200, 10) };
  if (c.k === 'sector') return { k: c.k, from: esNorm360(etClamp(c.from, -360, 720, 0)), to: esNorm360(etClamp(c.to, -360, 720, 360)) };
  if (c.k === 'cls') return { k: c.k, v: ET_CLS.includes(c.v) ? c.v : 'probable' };
  if (c.k === 'sensors' || c.k === 'weapons') return { k: c.k, v: Math.round(etClamp(c.v, 1, 10, c.k === 'sensors' ? 2 : 1)) };
  return { k: c.k, v: c.v !== false };
}
/** Clean one rule; null when unusable. ids: unit ids of that side. */
export function etCleanRule(side, r, ids = null) {
  if (!r || typeof r !== 'object') return null;
  const ev = r.when && etHas(ET_EVENTS[side], r.when.ev) ? r.when.ev : null, A = r.then && etAct(side, r.then.act);
  if (!ev || !A) return null;
  const then = { act: A[0] };
  for (const [k, [lo, hi, d]] of Object.entries(A[3])) then[k] = etClamp(r.then[k], lo, hi, d);
  if (then.n !== undefined) then.n = Math.round(then.n);
  /* a named unit is kept even when the scenario lacks it (the editor flags it: the rule never acts), so a library set keeps its meaning */
  const units = r.units === 'all' ? 'all' : typeof r.units === 'string' && r.units && r.units !== 'auto' ? r.units.slice(0, 24) : 'auto';
  return { name: String(r.name || A[1]).slice(0, 48), on: r.on !== false, when: { ev, ...(ev === 'time' ? { atMin: etClamp(r.when.atMin, 0, 1440, 30) } : {}) },
    if: (Array.isArray(r.if) ? r.if : []).map(c => etCleanCond(side, c)).filter(Boolean).slice(0, 3), units, n: Math.round(etClamp(r.n, 1, 4, 1)), then, holdMin: etClamp(r.holdMin, 1, 240, A[4] || 20) };
}
/** An empty side set (default ranking, no rules, no edits). */
export const etEmptySide = side => ({ priorities: etDefaultPriorities(side), rules: [], doctrine: {} });
export const etEmptySet = () => ({ fromT: 0, blue: etEmptySide('blue'), red: etEmptySide('red') });
export function etCleanSide(side, s, ids, warn = () => {}) {
  const o = s && typeof s === 'object' ? s : {}, rules = [];
  for (const [i, r] of (Array.isArray(o.rules) ? o.rules : []).slice(0, ET_MAX_RULES).entries()) { const c = etCleanRule(side, r, ids); if (c) rules.push(c); else warn(`${side} rule ${i + 1} ignored (unknown event or action)`); }
  return { priorities: etCleanPriorities(side, o.priorities), rules, doctrine: etCleanEdits(side, o.doctrine, warn) };
}
/** Is a side set the default (no effect at all)? */
export const etSideIsDefault = (side, s) => !s || (s.rules.length === 0 && Object.keys(s.doctrine).length === 0 && Object.keys(etStrengths(side, s.priorities)).length === 0);
/**
 * Validate a tactics value against a validated engagement scenario S (or null: unit ids not checked). Returns { tactics: { sets } | null,
 * warnings }. null tactics (nothing given, or every set default) means the run is exactly the run without tactics.
 */
export function etValidate(raw, S = null) {
  const warnings = [], warn = w => warnings.push(w);
  if (raw === undefined || raw === null) return { tactics: null, warnings };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { tactics: null, warnings: ['tactics: not a group of settings'] };
  const list = Array.isArray(raw.sets) ? raw.sets : [{ fromT: 0, blue: raw.blue, red: raw.red }];
  const ids = side => (S ? S.platforms.filter(p => p.side === side).map(p => p.id) : null), sets = [];
  for (const s of list.slice(0, ET_MAX_SETS)) {
    if (!s || typeof s !== 'object') continue;
    sets.push({ fromT: etClamp(s.fromT, 0, 48 * 3600, 0), blue: etCleanSide('blue', s.blue, ids('blue'), warn), red: etCleanSide('red', s.red, ids('red'), warn) });
  }
  sets.sort((a, b) => a.fromT - b.fromT);
  if (!sets.length) return { tactics: null, warnings };
  if (sets[0].fromT > 0) sets.unshift(etEmptySet());
  if (sets.every(s => etSideIsDefault('blue', s.blue) && etSideIsDefault('red', s.red))) return { tactics: null, warnings };
  return { tactics: { sets }, warnings };
}

// ---------------- words ----------------
const etU = (u, v) => (u === 'nm' ? `${+v.toFixed(1)} nm` : u === 'kn' ? `${Math.round(v)} kn` : u === 'deg' ? `${Math.round(v)}°` : u === 'm' ? `${Math.round(v)} m` : `${Math.round(v)} ${u}`);
function etCondText(side, c) {
  if (c.k === 'rangeHvu') return `it is ${c.op === '<' ? 'within' : 'beyond'} ${c.v} kyd of the HVU`;
  if (c.k === 'rangeTarget') return `the target is ${c.op === '<' ? 'within' : 'beyond'} ${c.v} kyd`;
  if (c.k === 'icptRange') return `the intercepted sonar is ${c.op === '<' ? 'within' : 'beyond'} ${c.v} kyd`;
  if (c.k === 'sector') return `it bears ${Math.round(c.from)}-${Math.round(c.to)}° relative from the HVU`;
  if (c.k === 'cls') return `it is ${ES_CLASS_LABEL[c.v]} or better`;
  if (c.k === 'sensors') return `${c.v} or more platforms report it`;
  if (c.k === 'weapons') return `${c.v} or more torpedoes are left`;
  if (c.k === 'sau') return c.v ? 'an SAU is already formed' : 'no SAU is formed yet';
  if (c.k === 'damaged') return c.v ? 'the submarine is damaged' : 'the submarine is undamaged';
  return c.k;
}
/** Plain words for a rule: "When …, if …, then …". unitName(id) names a unit. */
export function etDescribe(side, r, unitName = id => id) {
  const ev = (ET_EVENTS[side].find(e => e[0] === r.when.ev) || [0, r.when.ev])[1], A = etAct(side, r.then.act);
  const when = r.when.ev === 'time' ? `At T+${Math.floor(r.when.atMin / 60)}:${String(Math.round(r.when.atMin % 60)).padStart(2, '0')}` : `When: ${ev.charAt(0).toLowerCase() + ev.slice(1)}`;
  const ps = A ? Object.entries(A[3]).map(([k, s]) => etU(s[3], r.then[k])).join(', ') : '';
  const who = side === 'red' ? '' : r.units === 'all' ? 'all suitable units: ' : r.units === 'auto' ? (r.n > 1 && A && (A[2] === 'move' || A[2] === 'sonar') ? `nearest ${r.n}: ` : '') : `${unitName(r.units)}: `;
  const hold = A && (A[2] === 'move' || A[2] === 'sonar' || A[2] === 'depth' || A[2] === 'speed' || r.then.act === 'holdStation') && r.then.act !== 'heloDip' && r.then.act !== 'heloBuoys' && r.then.act !== 'evade' ? ` for ${Math.round(r.holdMin)} min` : r.then.act === 'evade' && side === 'blue' ? ` for ${Math.round(r.holdMin)} min` : '';
  return `${when}${r.if.length ? `, if ${r.if.map(c => etCondText(side, c)).join(' and ')}` : ''}, then ${who}${A ? A[1].charAt(0).toLowerCase() + A[1].slice(1) : r.then.act}${ps ? ` (${ps})` : ''}${hold}.`;
}
/** What the dials of a ranking change, in words: [{ p, text }]. */
export function etDialWords(side, prio, base) {
  const r = etDials(side, prio, base || etDefaults(side));
  const fmt = (p, v) => { const q = etParamOf(side, p) || (ET_LABEL_U[p] ? { u: ET_LABEL_U[p] } : null); if (typeof v === 'boolean') return v ? 'on' : 'off'; if (typeof v === 'string') return ES_CLASS_LABEL[v] || v; if (!q) return String(+(+v).toFixed(2)); const d = etToDisplay(q, v); return q.u === 'min' ? `${d >= 10 ? Math.round(d) : +d.toFixed(1)} min` : q.u === 'kyd' ? `${+d.toFixed(1)} kyd` : q.u === 'n' ? String(Math.round(d)) : etU(q.u, d); };
  const name = p => { const l = ET_LABELS[p] || p.split('.').pop(); return l.charAt(0).toUpperCase() + l.slice(1); };
  return r.changes.map(c => ({ p: c.p, text: `${name(c.p)} ${fmt(c.p, c.from)} → ${fmt(c.p, c.to)} (${etObjLabel(side, c.by).replace(/ \(.*\)$/, '')})` }));
}

// ---------------- conflicts (shown in the editor; nothing is refused) ----------------
/** Conflicts in one side's rules: [{ i (rule index), text }]. S (optional): the validated scenario, for unit and HVU checks. */
export function etConflicts(side, ss, S = null) {
  const out = [], R = ss.rules, cat = r => { const A = etAct(side, r.then.act); return A ? A[2] : ''; };
  const same = (a, b) => a.when.ev === b.when.ev && (a.when.ev !== 'time' || a.when.atMin === b.when.atMin) && JSON.stringify(a.if) === JSON.stringify(b.if) && a.units === b.units;
  const OPP = { active: 'sonar', passive: 'sonar', silent: 'sonar' };
  for (let j = 0; j < R.length; j++) {
    const b = R[j]; if (!b.on) continue;
    for (let i = 0; i < j; i++) {
      const a = R[i]; if (!a.on) continue;
      if (same(a, b) && cat(a) === cat(b) && (cat(a) === 'move' || cat(a) === 'sonar' || cat(a) === 'depth' || cat(a) === 'speed') && a.n >= b.n) {
        out.push({ i: j, text: a.then.act === b.then.act ? `never acts: rule ${i + 1} above gives the same units the same task first` : `never acts: rule ${i + 1} above takes the same units first (${OPP[a.then.act] && OPP[b.then.act] ? 'and the sonar modes contradict' : 'different task'})` });
        break;
      }
      if (a.when.ev === b.when.ev && OPP[a.then.act] && OPP[b.then.act] && a.then.act !== b.then.act && a.units === b.units && !same(a, b)) out.push({ i: j, text: `may contradict rule ${i + 1} (sonar ${a.then.act} against ${b.then.act} on the same event); rule ${i + 1} wins where both apply` });
    }
    if (S && b.units !== 'auto' && b.units !== 'all' && !S.platforms.some(p => p.id === b.units && p.side === side)) out.push({ i: j, text: `unit "${b.units}" is not in this scenario: the rule never acts` });
    if (S && side === 'blue' && !S.convoy && (b.then.act === 'turnAway' || b.if.some(c => c.k === 'rangeHvu' || c.k === 'sector'))) out.push({ i: j, text: 'this scenario has no HVU: the rule never acts' });
    if (side === 'blue' && b.when.ev === 'held' && (b.then.act === 'formSau' || b.then.act === 'turnAway')) out.push({ i: j, text: `${b.then.act === 'formSau' ? 'forms an SAU' : 'turns the main body'} on every step a contact is held: consider "reaches POSSUB HIGH" instead` });
    if (side === 'red' && b.when.ev === 'held' && b.then.act === 'attackTarget' && !b.if.length) out.push({ i: j, text: 'fires whenever a target is held and in reach: add a range condition' });
  }
  return out;
}

// ---------------- starter sets (copied into the library / a scenario; [placeholder] tactics, not real doctrine) ----------------
export const ET_STARTERS = [
  { id: 'blueClose', side: 'blue', name: 'HVU first, close screen', note: 'Keeps the screen together: the main body turns away early, the whole screen goes active on a torpedo alarm, a helicopter dips any contact close to the HVU.',
    set: { priorities: ['hvu', 'ships', 'kill', 'barrier', 'quiet'], doctrine: {}, rules: [
      { name: 'Early turn-away', when: { ev: 'possubHigh' }, if: [{ k: 'rangeHvu', op: '<', v: 25 }], then: { act: 'turnAway', deg: 70, kn: 18 } },
      { name: 'Screen active on a torpedo', when: { ev: 'torpAlarm' }, if: [], units: 'all', then: { act: 'active' }, holdMin: 20 },
      { name: 'Dip close contacts', when: { ev: 'contact' }, if: [{ k: 'rangeHvu', op: '<', v: 20 }], then: { act: 'heloDip' } }] } },
  { id: 'blueAggressive', side: 'blue', name: 'Aggressive SAU', note: 'Kill first: a three-ship SAU leaves on a POSSUB HIGH, a helicopter lays buoys at once, and any PROBSUB is attacked by the nearest unit in reach.',
    set: { priorities: ['kill', 'hvu', 'ships', 'barrier', 'quiet'], doctrine: {}, rules: [
      { name: 'SAU at once', when: { ev: 'possubHigh' }, if: [{ k: 'sau', v: false }], then: { act: 'formSau', n: 3 } },
      { name: 'Buoys on POSSUB HIGH', when: { ev: 'possubHigh' }, if: [], then: { act: 'heloBuoys', n: 6, radiusNm: 2 } },
      { name: 'Attack PROBSUB', when: { ev: 'probsub' }, if: [], then: { act: 'attack' }, holdMin: 20 }] } },
  { id: 'blueQuiet', side: 'blue', name: 'Quiet barrier', note: 'Hold the line and stay quiet: passive everywhere, helicopters investigate, one ship goes active only when two platforms hold a contact.',
    set: { priorities: ['barrier', 'quiet', 'hvu', 'ships', 'kill'], doctrine: {}, rules: [
      { name: 'Dip new contacts', when: { ev: 'contact' }, if: [], then: { act: 'heloDip' } },
      { name: 'Ping a confirmed contact', when: { ev: 'possubHigh' }, if: [{ k: 'sensors', v: 2 }], then: { act: 'active' }, holdMin: 15 }] } },
  { id: 'redCautious', side: 'red', name: 'Cautious submarine', note: 'Survive first: evades as soon as it is counter-detected and goes deep when a target is close.',
    set: { priorities: ['survive', 'hvu', 'anyShip', 'quiet'], doctrine: {}, rules: [
      { name: 'Evade when pinged', when: { ev: 'counterDetected' }, if: [{ k: 'icptRange', op: '<', v: 12 }], then: { act: 'evade' } },
      { name: 'Deep when close', when: { ev: 'held' }, if: [{ k: 'rangeTarget', op: '<', v: 10 }], then: { act: 'goDeep', m: 250 }, holdMin: 10 }] } },
  { id: 'redAggressive', side: 'red', name: 'Aggressive submarine', note: 'Any ship will do: counter-fires at a pinging escort close aboard and fires at any held ship inside 8 kyd.',
    set: { priorities: ['anyShip', 'hvu', 'survive', 'quiet'], doctrine: {}, rules: [
      { name: 'Counter-fire close aboard', when: { ev: 'counterDetected' }, if: [{ k: 'icptRange', op: '<', v: 8 }], then: { act: 'counterFire' } },
      { name: 'Snap shot', when: { ev: 'held' }, if: [{ k: 'rangeTarget', op: '<', v: 8 }, { k: 'weapons', v: 1 }], then: { act: 'attackTarget', n: 1 } }] } },
];

// ---------------- runtime ----------------
/** Initial tactics state of a world (engCreateWorld). raw: a tactics value (see the head of this file). */
export function etInitWorld(world, raw) {
  const v = etValidate(raw, world.scenario);
  world.tactics = v.tactics;
  if (v.warnings.length) world.warnings = world.warnings.concat(v.warnings.map(w => 'tactics: ' + w));
  if (!world.tactics) return v;
  world.etBase = JSON.parse(JSON.stringify(world.scenario.doctrine)); world.etSetK = -1; world.etTasks = new Map(); world.etFired = new Map();
  world.etSeen = { blue: new Map(), red: new Map(), alarmsB: new Set(), alarmsR: new Set(), time: new Set() };
  world.stats.blue.tactics = 0; world.stats.red.tactics = 0;
  etSwitch(world);
  return v;
}
function etSwitch(world) {
  const T = world.tactics.sets; let k = 0;
  for (let i = 0; i < T.length; i++) if (T[i].fromT <= world.t + 1e-9) k = i;
  if (k === world.etSetK) return;
  for (const key of [...world.etTasks.keys()]) etEnd(world, key, null);
  world.etFired.clear(); world.etSeen.time.clear();
  const s = T[k];
  world.scenario.doctrine = { blue: etSideDoctrine('blue', world.etBase.blue, s.blue), red: etSideDoctrine('red', world.etBase.red, s.red) };
  if (world.etSetK >= 0) esEvent(world, 'umpire', 'tactic', `Branch tactics in force from here (${s.blue.rules.length} blue and ${s.red.rules.length} red rules)`);
  world.etSetK = k;
}
const etSay = (world, side, text, ri) => { esEvent(world, side, 'tactic', text, { rule: ri }); world.stats[side].tactics++; };
// contexts of one event: [{ key, c (contact of that side's picture) | null, sub (red) , pt {x, y} | null }]
function etBlueCtx(world, ev, r) {
  const P = world.pictures.blue.contacts.filter(c => c.state !== 'dropped'), seen = world.etSeen.blue, out = [];
  const ctx = c => ({ key: c.id, c, pt: edPoi(c) });
  if (ev === 'time') { if (world.t >= r.when.atMin * 60 && !world.etSeen.time.has(r)) { const th = edBlueThreat(world); out.push(th ? { ...ctx(th), key: 'time' } : { key: 'time', c: null, pt: null }); } return out; }
  if (ev === 'torpAlarm') {
    for (const [k, a] of world.alarms.blue) if (!world.etSeen.alarmsB.has(k) && world.t - a.lastT <= 60) { const th = edBlueThreat(world); out.push(th ? { ...ctx(th), key: 'alarm' + k } : { key: 'alarm' + k, c: null, pt: a.last }); }
    return out;
  }
  for (const c of P) {
    const pv = seen.get(c.id), held = c.state === 'held', rk = esRank(c.cls);
    if (ev === 'contact' && held && !pv) out.push(ctx(c));
    else if (ev === 'possubHigh' && held && rk >= 2 && (!pv || pv.rk < 2)) out.push(ctx(c));
    else if (ev === 'probsub' && held && rk >= 3 && (!pv || pv.rk < 3)) out.push(ctx(c));
    else if (ev === 'lost' && c.state === 'lost' && pv && pv.held) out.push(ctx(c));
    else if (ev === 'buoyContact' && held && etBuoyFeed(world, c) && !(pv && pv.buoy)) out.push(ctx(c));
    else if (ev === 'held' && held && world.t - c.lastT < 180) out.push(ctx(c));
  }
  return out;
}
const etBuoyFeed = (world, c) => Object.values(c.feeds || {}).some(f => f.key && /^buoy/.test(f.key) && world.t - f.t <= 60);
function etRedCtx(world, ev, r) {
  const out = [];
  for (const sub of world.platforms) {
    if (sub.side !== 'red' || sub.kind !== 'submarine' || !sub.alive || !sub.inPlay) continue;
    const T = edRedTarget(world, sub), c = T.hvu || T.all[0] || null, pv = world.etSeen.red.get(sub.id) || {}, aw = world.aware.get(sub.id) || null;
    const base = { key: sub.id, sub, c, aw, pt: c ? edEst(c) : null };
    if (ev === 'time') { if (world.t >= r.when.atMin * 60 && !world.etSeen.time.has(r)) out.push({ ...base, key: 'time' + sub.id }); continue; }
    if (ev === 'targetHeld' && T.hvu && !pv.tgt) out.push(base);
    else if (ev === 'held' && c) out.push(base);
    else if (ev === 'counterDetected' && aw && aw.lastT === world.t && world.t - (pv.awT ?? -1e9) > 300) out.push({ ...base, key: sub.id + '|aw' + Math.round(world.t) });
    else if (ev === 'torpAlarm') for (const [k, a] of world.alarms.red) if (!world.etSeen.alarmsR.has(sub.id + '|' + k) && world.t - a.lastT <= 30 && etDist(a.last, sub) < 7000) out.push({ ...base, key: sub.id + '|t' + k, pt: a.last, alarm: a });
  }
  return out;
}
function etCond(world, side, c, x) {
  if (side === 'blue') {
    const h = world.hvu && world.hvu.alive ? world.hvu : null;
    if (c.k === 'sau') return !!world.sau === c.v;
    if (!x.c && c.k !== 'rangeHvu' && c.k !== 'sector') return false;
    if (c.k === 'rangeHvu') { if (!h || !x.pt) return false; const r = etDist(h, x.pt) / ET_KYD; return c.op === '<' ? r < c.v : r > c.v; }
    if (c.k === 'sector') { if (!h || !x.pt) return false; const base = world.convoyState ? world.convoyState.base : h.course, rel = esNorm360(esBearing(h.x, h.y, x.pt.x, x.pt.y) - base); return c.from <= c.to ? rel >= c.from && rel <= c.to : rel >= c.from || rel <= c.to; }
    if (c.k === 'cls') return x.c.state === 'held' && esRank(x.c.cls) >= esRank(c.v);
    if (c.k === 'sensors') { const pl = new Set((x.c.recent || []).filter(e => world.t - e.t <= 600).map(e => { const k = e.s.indexOf(':'); return k < 0 ? e.s : e.s.slice(0, k); })); return pl.size >= c.v; }
    return false;
  }
  const s = x.sub;
  if (c.k === 'rangeTarget') { if (!x.pt) return false; const r = etDist(s, x.pt) / ET_KYD; return c.op === '<' ? r < c.v : r > c.v; }
  if (c.k === 'icptRange') { if (!x.aw || world.t - x.aw.lastT > 120) return false; const r = x.aw.estRange / ET_KYD; return c.op === '<' ? r < c.v : r > c.v; }
  if (c.k === 'weapons') return (s.weaponsLeft.hwt || 0) >= c.v;
  if (c.k === 'damaged') return !!s.damaged === c.v;
  return false;
}
// units that can take a blue action, nearest the context point first
function etBlueUnits(world, r, x) {
  const act = r.then.act, ships = edBlueShips(world).filter(p => p !== world.hvu && p.inPlay), pt = x.pt;
  const helos = world.platforms.filter(p => p.side === 'blue' && p.kind === 'helicopter' && p.alive && p.inPlay);
  let L;
  if (act === 'heloDip') L = helos.filter(p => p.sensors.includes('dip'));
  else if (act === 'heloBuoys') L = helos.filter(p => Object.values(p.buoysLeft).some(n => n > 0));
  else if (act === 'attack') L = ships.concat(helos.filter(p => p.airborne)).filter(p => p.weaponsLeft.lwt > 0);
  else if (act === 'active') L = ships.filter(p => p.sensors.some(k => ENG_SENSORS[k] && ENG_SENSORS[k].active));
  else if (act === 'passive' || act === 'silent' || act === 'evade' || act === 'close' || act === 'holdStation') L = act === 'evade' ? edBlueShips(world).filter(p => p.inPlay) : ships;
  else L = [];
  if (r.units !== 'auto' && r.units !== 'all') return L.filter(p => p.id === r.units);
  if (pt) L = L.slice().sort((a, b) => etDist(a, pt) - etDist(b, pt) || (a.id < b.id ? -1 : 1));
  if (r.units === 'all') return L;
  // helicopters: one that can fly now (airborne and not on its way home, or on deck and ready) first
  if (act === 'heloDip' || act === 'heloBuoys') L = L.filter(p => (p.airborne && p.doc.state !== 'rtb') || (!p.airborne && world.t >= (p.readyAtS || 0) && world.t >= (p.doc.until || 0) && p.fuel >= 0.9 * p.enduranceS));
  return L.slice(0, r.n);
}
const etTaskKey = (p, cat) => `${p.id}|${cat}`;
// is this unit free for rule ri in category cat (no user order, no earlier rule's task)?
function etFree(world, p, cat, ri, side) {
  if (side === 'blue' && cat !== 'sonar' && world.ordActive && world.ordActive.has(p.id)) return false;
  if (side === 'blue' && cat === 'sonar' && world.ordMode && world.ordMode.has(p.id)) return false;
  const t = world.etTasks.get(etTaskKey(p, cat));
  return !t || t.side !== side || t.ri >= ri || world.t >= t.until;
}
function etStart(world, side, p, cat, ri, r, x, extra = {}) {
  const key = etTaskKey(p, cat), old = world.etTasks.get(key), until = world.t + r.holdMin * 60;
  if (old && old.ri === ri && old.cid === (x.c ? x.c.id : null) && world.t < old.until) { old.until = Math.max(old.until, until); return false; }
  if (old) etEnd(world, key, null);
  world.etTasks.set(key, { side, ri, name: r.name, act: r.then.act, r, cid: x.c ? x.c.id : null, pt: x.pt ? { x: x.pt.x, y: x.pt.y } : null, until, phase: 'go', unit: p.id, ...extra });
  return true;
}
function etEnd(world, key, note) {
  const t = world.etTasks.get(key); if (!t) return;
  world.etTasks.delete(key);
  const p = world.byId[t.unit]; if (!p) return;
  if (t.act === 'silent' && !(world.ordMode && world.ordMode.get(p.id) === 'silent')) p.holdFire = undefined;
  if (t.act === 'holdStation') p.etNoSau = undefined;
  if (p.kind === 'helicopter' && t.helo) { p.orderCtl = undefined; if (p.doc && p.doc.state === 'tactic') p.doc.state = p.airborne ? 'transit' : 'deck'; }
  if (note) etSay(world, t.side, `${p.name}: ${note} (your tactic: ${t.name})`, t.ri);
}
const etActWords = (r, side) => { const A = etAct(side, r.then.act); return A ? A[1].charAt(0).toLowerCase() + A[1].slice(1) : r.then.act; };
function etFireBlue(world, ri, r, x) {
  const act = r.then.act, c = x.c;
  if (act === 'turnAway') {
    const h = world.hvu, cv = world.convoyState; if (!h || !h.alive || !cv || !x.pt) return;
    const away = esBearing(x.pt.x, x.pt.y, h.x, h.y), off = etWrap(away - cv.orig), lim = r.then.deg;
    cv.threat = true; cv.lastThreatT = world.t; cv.base = esNorm360(cv.orig + Math.max(-lim, Math.min(lim, off))); cv.speedKn = Math.min(r.then.kn, PLATFORM_CLASSES[h.cls].maxSpeedKn); cv.zz = 0;
    if (!(h.evadeUntil > world.t)) edHvuWaypoints(world);
    etSay(world, 'blue', `Main body turns away from ${c ? c.id : 'the threat'}: base course ${esBrgTxt(cv.base)}, ${cv.speedKn} kn (your tactic: ${r.name})`, ri);
    return;
  }
  if (act === 'formSau') {
    if (!c) return;
    if (world.sau) {
      if (world.sau.contactId === c.id) return;
      world.sau.contactId = c.id; world.sau.state = 'closing'; world.sau.patternAt = null; world.sau.lastContactT = world.t;
      etSay(world, 'blue', `SAU shifts to ${c.id} (your tactic: ${r.name})`, ri); return;
    }
    const cand = edBlueShips(world).filter(p => p.role === 'escort' && p !== world.hvu && !p.etNoSau && !(world.ordActive && world.ordActive.has(p.id)) && p.sensors.some(k => ENG_SENSORS[k] && ENG_SENSORS[k].active)).sort((a, b) => etDist(a, x.pt) - etDist(b, x.pt)).slice(0, r.then.n);
    if (!cand.length) return;
    world.sau = { ids: cand.map(p => p.id), formedT: world.t, state: 'closing', contactId: c.id, lastContactT: world.t, patternAt: null, patternN: 0 };
    for (const p of cand) { p.inSau = true; p.activeOn = false; }
    if (world.stats.blue.sauFormedT === null) world.stats.blue.sauFormedT = world.t;
    world.flags.blue.sau = true;
    esEvent(world, 'blue', 'sau', `${cand.map(p => p.name).join(' and ')} ${cand.length === 1 ? 'detaches' : 'detach'} as a search and attack unit on ${c.state === 'held' ? ES_CLASS_LABEL[c.cls] : 'datum'} ${c.id}, ${esRef(world, 'blue', x.pt.x, x.pt.y)} (your tactic: ${r.name})`, { rule: ri });
    world.stats.blue.tactics++;
    return;
  }
  const A = etAct('blue', act), cat = A[2] === 'sau' ? 'sau' : A[2], units = etBlueUnits(world, r, x).filter(p => etFree(world, p, cat, ri, 'blue')), named = [];
  if ((act === 'heloDip' || act === 'heloBuoys' || act === 'attack' || act === 'close' || act === 'evade') && !x.pt) return;
  for (const p of units) {
    const helo = p.kind === 'helicopter';
    if (etStart(world, 'blue', p, cat, ri, r, x, helo && (act === 'heloDip' || act === 'heloBuoys' || act === 'attack') ? { helo: true } : {})) {
      named.push(p.name);
      if (act === 'holdStation') { p.etNoSau = true; if (p.inSau && world.sau) { world.sau.ids = world.sau.ids.filter(id => id !== p.id); p.inSau = false; if (!world.sau.ids.length) world.sau = null; } }
      if (helo && (act === 'heloDip' || act === 'heloBuoys' || act === 'attack')) { if (p.airborne) edAbortDip(p); p.orderCtl = true; p.doc.state = 'tactic'; }
    }
  }
  if (named.length) etSay(world, 'blue', `${named.join(', ')}: ${etActWords(r, 'blue')}${c ? ` (${c.id}${c.state === 'held' ? ' ' + ES_CLASS_LABEL[c.cls] : ''}, ${esRef(world, 'blue', x.pt.x, x.pt.y)})` : ''} (your tactic: ${r.name})`, ri);
}
function etFireRed(world, ri, r, x) {
  const s = x.sub, act = r.then.act, D = world.scenario.doctrine.red;
  if (act === 'attackTarget') {
    if (!x.c || !(s.weaponsLeft.hwt > 0)) return;
    const k = edRedFire(world, s, x.c, Math.min(r.then.n, s.weaponsLeft.hwt), `your tactic: ${r.name}`);
    if (k) { world.stats.red.tactics++; edRedEvade(world, s, edEst(x.c), true, 'after firing'); }
    return;
  }
  if (act === 'counterFire') {
    const aw = x.aw; if (!aw || world.t - aw.lastT > 120 || !(s.weaponsLeft.hwt > 0)) return;
    const T = edRedTarget(world, s), off = c => Math.abs(etWrap(esBearing(s.x, s.y, edEst(c).x, edEst(c).y) - aw.bearing));
    const esc = T.all.filter(c => c !== T.hvu && off(c) <= 10).sort((a, b) => off(a) - off(b))[0];
    /* the doctrine's own limits, a little relaxed: the ship's estimate within 1.5 x the counter-fire range and solution error */
    if (!esc || etDist(s, edEst(esc)) > 1.5 * D.counterFireRangeM || esTrackError(world, esc) > 1.5 * D.counterFireEllipseM) return;
    if (edRedFire(world, s, esc, 1, `counter-fire, your tactic: ${r.name}`)) { world.stats.red.tactics++; s.doc.counterT = world.t; edRedEvade(world, s, edEst(esc), true, 'after counter-fire'); }
    return;
  }
  if (act === 'evade') {
    const from = x.alarm ? x.alarm.last : x.aw && world.t - x.aw.lastT <= 120 ? { x: s.x + x.aw.estRange * Math.sin(x.aw.bearing * Math.PI / 180), y: s.y + x.aw.estRange * Math.cos(x.aw.bearing * Math.PI / 180) } : x.pt;
    if (!from || (s.doc.state === 'evade' && world.t < s.doc.until)) return;
    edRedEvade(world, s, from, true, `your tactic: ${r.name}`); world.stats.red.tactics++;
    return;
  }
  if (act === 'breakOff') { if (s.doc.state === 'escape') return; s.doc.state = 'escape'; etSay(world, 'red', `${s.name} breaks off and escapes (your tactic: ${r.name})`, ri); return; }
  const cat = act === 'goDeep' ? 'depth' : 'speed';
  if (!etFree(world, s, cat, ri, 'red')) return;
  if (etStart(world, 'red', s, cat, ri, r, x)) etSay(world, 'red', `${s.name} ${act === 'goDeep' ? `goes deep to ${Math.round(Math.min(r.then.m, PLATFORM_CLASSES[s.cls].maxDepthM || 300))} m` : `slows to ${Math.round(r.then.kn)} kn`} for ${Math.round(r.holdMin)} min (your tactic: ${r.name})`, ri);
}
function etRule(world, side, r, ri) {
  const xs = side === 'blue' ? etBlueCtx(world, r.when.ev, r) : etRedCtx(world, r.when.ev, r);
  for (const x of xs) {
    if (!r.if.every(c => etCond(world, side, c, x))) continue;
    // one firing per event occurrence; continuous 'held' rules refresh their tasks but discrete actions (fire, SAU, turn) wait their hold time
    const fk = `${side}|${ri}|${x.key}`, last = world.etFired.get(fk);
    const discrete = (side === 'red' && (r.then.act === 'attackTarget' || r.then.act === 'counterFire' || r.then.act === 'evade' || r.then.act === 'breakOff')) || (side === 'blue' && (r.then.act === 'formSau' || r.then.act === 'turnAway'));
    if (last !== undefined && discrete && world.t - last < Math.max(600, r.holdMin * 60)) continue;
    if (last !== undefined && r.when.ev !== 'held' && !discrete && world.t - last < 1) continue;
    world.etFired.set(fk, world.t);
    if (side === 'blue') etFireBlue(world, ri, r, x); else etFireRed(world, ri, r, x);
  }
  if (r.when.ev === 'time' && world.t >= r.when.atMin * 60) world.etSeen.time.add(r);
}
// launch a helicopter on deck as doctrine would allow (ready time, turnaround, fuel); true while airborne
function etLaunch(world, p, t) {
  if (p.airborne) return true;
  const st = p.doc, D = world.scenario.doctrine.blue.helo;
  if (st.state !== 'launching' && world.t >= (p.readyAtS || 0) && world.t >= (st.until || 0) && p.fuel >= 0.9 * p.enduranceS) { st.state = 'launching'; st.until = world.t + D.launchDelayS; etSay(world, 'blue', `${p.name} ordered to launch (your tactic: ${t.name})`, t.ri); }
  return false;
}
// drive the active tasks after doctrine (each step)
function etDrive(world) {
  const Db = world.scenario.doctrine.blue;
  for (const [key, t] of [...world.etTasks]) {
    const p = world.byId[t.unit];
    if (!p || !p.alive) { etEnd(world, key, null); continue; }
    const c = t.cid ? (t.side === 'blue' ? world.pictures.blue : world.pictures.red).contacts.find(q => q.id === t.cid) : null;
    if (c && c.state !== 'dropped' && (c.track || c.datum)) { const q = edPoi(c); t.pt = { x: q.x, y: q.y }; }
    const helo = p.kind === 'helicopter';
    if (world.t >= t.until && !(helo && t.helo)) { etEnd(world, key, null); continue; }
    if (t.side === 'red') {
      if (t.act === 'goDeep') { const z = Math.min(t.r.then.m, PLATFORM_CLASSES[p.cls].maxDepthM || 300); p.order = { ...(p.order || {}), depth: z }; }
      else if (t.act === 'slow' && !(p.doc.state === 'evade' && world.t < p.doc.sprintUntil)) p.order = { ...(p.order || {}), speed: Math.min(p.order ? p.order.speed : 0, t.r.then.kn * DYN_KN) };
      continue;
    }
    if (t.act === 'active') { if (p.kind === 'surface') p.activeOn = true; continue; }
    if (t.act === 'passive' || t.act === 'silent') { if (p.kind === 'surface') p.activeOn = false; if (t.act === 'silent') p.holdFire = true; continue; }
    if (t.act === 'holdStation') continue;
    if (!helo && p.evadeUntil > world.t) continue;
    if (helo && t.helo) {
      if (world.t >= t.until + 3600) { etEnd(world, key, 'task timed out'); continue; }
      if (p.airborne && p.doc.state === 'rtb') { etEnd(world, key, null); continue; }
      if (!etLaunch(world, p, t)) continue;
      if (p.doc.state !== 'tactic' && p.doc.state !== 'buoys') p.doc.state = 'tactic';
      etHelo(world, key, t, p, c, Db);
      continue;
    }
    if (!t.pt) { etEnd(world, key, null); continue; }
    if (t.act === 'evade') { edOrder(p, esBearing(t.pt.x, t.pt.y, p.x, p.y), t.r.then.kn); continue; }
    if (t.act === 'close' || t.act === 'attack') {
      const e = c && c.state === 'held' && c.track ? edEst(c) : { ...t.pt, vx: 0, vy: 0 }, d = etDist(p, e), W = ENG_WEAPONS.lwt;
      if (t.act === 'attack') {
        if (!c || c.state !== 'held' || !(p.weaponsLeft.lwt > 0)) { etEnd(world, key, c && c.state === 'held' ? 'no torpedoes left' : `contact ${t.cid} not held`); continue; }
        if (d <= W.maxLaunchRangeM && world.t - c.lastT <= 120 && !edShotPending(world, c) && esTrackError(world, c) <= Db.release.urgentEllipseM && !p.holdFire) {
          const tp = edShipFire(world, p, c, ` (your tactic: ${t.name})`); if (tp) { etEnd(world, key, null); continue; }
        }
      }
      if (d > W.maxLaunchRangeM) { const ix = edIntercept(p.x, p.y, (t.act === 'close' ? t.r.then.kn : Db.sau.transitKn) * DYN_KN, e.x, e.y, e.vx, e.vy); edOrder(p, ix ? ix.course : esBearing(p.x, p.y, e.x, e.y), t.act === 'close' ? t.r.then.kn : Db.sau.transitKn); }
      else if (d > 1.2 * ENG_NM) edOrder(p, esBearing(p.x, p.y, e.x, e.y), Db.sau.prosecuteKn);
      else edOrder(p, esBearing(e.x, e.y, p.x, p.y) + 90, 6);
    }
  }
}
function etHelo(world, key, t, p, c, Db) {
  const D = Db.helo;
  if (!t.pt) { etEnd(world, key, null); return; }
  if (t.act === 'attack') {
    if (edBusyDip(p)) return;
    if (!c || c.state !== 'held' || !(p.weaponsLeft.lwt > 0)) { etEnd(world, key, c && c.state === 'held' ? 'no torpedoes left' : `contact ${t.cid} not held`); return; }
    const e = edEst(c), ix = edIntercept(p.x, p.y, D.transitKn * DYN_KN, e.x, e.y, e.vx, e.vy), aim = ix ? { x: e.x + e.vx * ix.tau, y: e.y + e.vy * ix.tau } : e, d = etDist(p, aim);
    if (d <= ENG_WEAPONS.lwt.dropRangeM && !edShotPending(world, c) && !p.holdFire) { const tp = edHeloDrop(world, p, c, aim); if (tp) { etEnd(world, key, null); return; } }
    edOrder(p, esBearing(p.x, p.y, aim.x, aim.y), d < 2000 ? 60 : D.transitKn);
    if (world.t >= t.until) etEnd(world, key, 'attack not possible in time');
    return;
  }
  if (t.act === 'heloDip') {
    if (t.phase === 'go') {
      if (edBusyDip(p)) return;
      p.waypoints = [{ x: t.pt.x, y: t.pt.y, dip: D.dipDepthM, hold: D.dipTimeS }]; p.order = { ...(p.order || {}), speed: D.transitKn * DYN_KN }; t.phase = 'dip';
      return;
    }
    if (edBusyDip(p)) { t.sawHold = true; return; }
    if (t.sawHold || !(p.waypoints && p.waypoints.length)) etEnd(world, key, 'dip complete');
    return;
  }
  // heloBuoys: fly to the point, then lay a passive ring there (doctrine's pattern flying), then hand back to doctrine
  if (t.phase === 'go') {
    if (edBusyDip(p)) return;
    if (etDist(p, t.pt) > 2 * ENG_NM) { edOrder(p, esBearing(p.x, p.y, t.pt.x, t.pt.y), D.transitKn); return; }
    const type = (p.buoysLeft.buoyP || 0) > 0 ? 'buoyP' : 'buoyA', n = Math.min(t.r.then.n, p.buoysLeft[type] || 0), R = t.r.then.radiusNm * ENG_NM;
    if (n < 1) { etEnd(world, key, 'no buoys left'); return; }
    t.phase = 'lay';
    edLayBuoys(world, p, { pattern: 'circle', cx: t.pt.x, cy: t.pt.y, n, spacing: 2 * R * Math.sin(Math.PI / Math.max(2, n)), type });
    return;
  }
  if (p.doc.state === 'buoys') { edFlyBuoys(world, p); return; }
  etEnd(world, key, null);
}
function etSeenUpdate(world) {
  const sb = world.etSeen.blue;
  for (const c of world.pictures.blue.contacts) { if (c.state === 'dropped') { sb.delete(c.id); continue; } const pv = sb.get(c.id); sb.set(c.id, { rk: Math.max(c.state === 'held' ? esRank(c.cls) : -1, pv && c.state === 'held' ? pv.rk : -1), held: c.state === 'held', buoy: (pv && pv.buoy) || (c.state === 'held' && etBuoyFeed(world, c)) }); }
  for (const k of world.alarms.blue.keys()) world.etSeen.alarmsB.add(k);
  for (const sub of world.platforms) {
    if (sub.side !== 'red' || sub.kind !== 'submarine') continue;
    const pv = world.etSeen.red.get(sub.id) || {}, aw = world.aware.get(sub.id);
    world.etSeen.red.set(sub.id, { tgt: pv.tgt || !!edRedTarget(world, sub).hvu, awT: aw && aw.lastT === world.t ? (world.t - (pv.awT ?? -1e9) > 300 ? world.t : pv.awT) : pv.awT });
    for (const k of world.alarms.red.keys()) world.etSeen.alarmsR.add(sub.id + '|' + k);
  }
}
/** One tactics pass (engTick, after both doctrines and before the user's orders). No tactics: nothing at all. */
export function etTick(world) {
  if (!world.tactics) return;
  etSwitch(world);
  const set = world.tactics.sets[world.etSetK];
  for (const side of ET_SIDES) for (const [i, r] of set[side].rules.entries()) if (r.on) etRule(world, side, r, i);
  etDrive(world);
  etSeenUpdate(world);
}
/** Active tactic tasks for the frame / inspector: [{ unit, side, rule, act, until }]. */
export const etTaskList = world => (world.etTasks ? [...world.etTasks.values()].map(t => ({ unit: t.unit, side: t.side, rule: t.name, act: t.act, until: t.until })) : []);
