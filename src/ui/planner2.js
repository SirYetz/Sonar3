// Planner v2 (screen an HVU in transit): the six-step flow in the Planner tab (Mission, Forces & constraints, Assess, Optimise, Compare, Decide),
// the Command card (readable in ten seconds: HVU survival with its interval and a traffic light, escorts second, the current setup beside it, the
// headline, three reasons, the one residual risk) and the clean command map (units, a move arrow per unit to its station with a label, ONE risk rose
// around the HVU), plus the Operator detail below the map (sectors, units, blind spots, constraint costs, sensitivity, alternatives, trials).
// The engine is sim/plannerScreen.js (docs/PLANNER_V2_CONTRACT.md: pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan,
// pscBriefText), run in the planner worker when that worker carries it, otherwise on the page. Until the engine is in the build a dev-only stand-in
// (tools/planner2_mock.js, injected by browser checks as globalThis.__pscDevEngine) can drive the UI; the shipped page never contains it.
// Second mission (v58): BARRIER (sim/plannerBarrier.js through the same psc* entry points, Problem.mission 'barrier'): line A-B picked on
// the map, patrol pattern per ship, the same Command card with "Detected before crossing" as the headline figure, the line shaded by detection
// per segment with hatched gaps, move arrows to patrols. Third mission (v59): AREA SEARCH (sim/plannerArea.js, Problem.mission 'area'): a box
// picked by two corners on the map, a search pattern per ship (sector / creeping line / random-walk station), "Detected in the area" as the
// headline figure with the mean time to first detection second, the box shaded per cell by detection (hatched cells stay blind), each ship's
// pattern drawn with a move arrow, dip points and the buoy field. Fourth mission (v59): PROSECUTION from a datum (sim/plannerProsecute.js,
// Problem.mission 'prosecute'; docs/PLANNER_V2_PROSECUTE_UI.md): datum picked on the map with time late and error radius, a role per ship,
// "Submarine killed in time" as the headline figure with "Regained within N min" second, the datum with its error, furthest-on and escape
// circles and an escape-sector rose (hatched where the risk stays), search patterns with move arrows, dips and the buoy ring.
// The pure helpers at the top run in Node for tests. Display units: underwater ranges kyd, surface distances nm, depth m, altitude ft, speed kn.
import { saveGeneratedFile } from './save.js';

const P2_NM = 1852, P2_KN = 0.514444;
/** Effort choices shown in step 2 (the engine decides the trial counts). */
export const P2_EFFORT = { quick: 'Quick (about 25 s): a first look', balanced: 'Balanced (about 2 min): the default', thorough: 'Thorough (5–6 min): most trials, tightest intervals' };
/** Reasons smaller than this (HVU survival, absolute) are hidden in the Command view: within the noise at Quick and Balanced effort. */
export const P2_REASON_MIN = 0.03;
export const P2_STEPS = ['Mission', 'Forces', 'Assess', 'Optimise', 'Compare', 'Decide'];
const p2Esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2Wrap = a => ((a % 360) + 360) % 360;
const p2Clone = o => JSON.parse(JSON.stringify(o));

/** Percent text: 0.913 -> '91 %'; null -> '–'. */
export const p2Pct = p => (Number.isFinite(p) ? `${Math.round(p * 100)} %` : '–');
/** Interval text: '86–94 %'. */
export const p2Range = (lo, hi) => (Number.isFinite(lo) && Number.isFinite(hi) ? `${Math.round(lo * 100)}–${Math.round(hi * 100)} %` : '');
/** Signed change in percentage points: 0.09 -> '+9 pts'. */
export const p2Pts = d => (Number.isFinite(d) ? `${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d * 100))} pt${Math.abs(Math.round(d * 100)) === 1 ? '' : 's'}` : '');
/** Words for a bearing relative to the HVU's course (0 = ahead, clockwise). */
export function p2RelWords(deg) {
  const d = p2Wrap(deg);
  if (d < 15 || d >= 345) return 'ahead'; if (d < 60) return 'starboard bow'; if (d < 120) return 'starboard beam'; if (d < 165) return 'starboard quarter';
  if (d < 195) return 'astern'; if (d < 240) return 'port quarter'; if (d < 300) return 'port beam'; return 'port bow';
}
/** Station text: '160° 4.0 nm'. */
export const p2StationText = s => (s ? `${String(Math.round(p2Wrap(s.relBrgDeg))).padStart(3, '0')}° ${(+s.rangeNm).toFixed(1)} nm` : '');
/** Sector text: '120–150° (starboard quarter)'. */
/** Middle bearing of a sector, also across north (345-15 -> 0). */
export const p2Mid = s => p2Wrap(s.fromDeg + p2Wrap(s.toDeg - s.fromDeg) / 2);
export const p2SectorText = s => `${Math.round(p2Wrap(s.fromDeg))}–${Math.round(p2Wrap(s.toDeg)) || 360}° (${p2RelWords(p2Mid(s))})`;
/** Short line for one blind spot: 'Port bow 315–345°, deep: 60 % of attacks'. */
export const p2BlindShort = b => { const w = p2RelWords(p2Mid(b.sector)); return `${w[0].toUpperCase()}${w.slice(1)} ${Math.round(p2Wrap(b.sector.fromDeg))}–${Math.round(p2Wrap(b.sector.toDeg)) || 360}°${b.depthBand ? ', ' + b.depthBand : ''}${Number.isFinite(b.share) ? `: ${p2Pct(b.share)} of attacks` : ''}`; };
/** Map position of a station relative to the HVU (x east, y north, metres). */
export function p2StationXY(hvu, courseDeg, st) {
  const b = (courseDeg + st.relBrgDeg) * Math.PI / 180, r = st.rangeNm * P2_NM;
  return { x: hvu.x + r * Math.sin(b), y: hvu.y + r * Math.cos(b) };
}
/** The present station of a unit relative to the HVU (bearing relative to the HVU's course, range nm). */
export function p2CurrentStation(u, hvu, courseDeg) {
  const dx = u.x - hvu.x, dy = u.y - hvu.y, r = Math.hypot(dx, dy);
  return { relBrgDeg: p2Wrap(Math.atan2(dx, dy) * 180 / Math.PI - courseDeg), rangeNm: r / P2_NM };
}
const P2_SENSOR = { hull: 'hull sonar', towed: 'towed array', vds: 'variable-depth sonar', dip: 'dipping sonar', buoy: 'sonobuoys', subBow: 'bow sonar' };
const P2_HELO = { 'dip-ahead': 'dips ahead', 'dip-flank': 'dips on the flanks', 'buoy-barrier': 'lays a buoy barrier', reserve: 'held in reserve', 'dip-line': 'dips along the barrier line', 'dip-area': 'dips over the search area', 'dip-datum': 'dips on and around the datum', 'dip-ring': 'dips on a ring round the datum' };
/** One sensor in plain words: 'variable-depth sonar active 120 m 3.0 kHz'. */
export const p2SensorText = s => `${P2_SENSOR[s.kind] || s.kind} ${s.mode}${Number.isFinite(s.depthM) ? ` ${Math.round(s.depthM)} m` : ''}${Number.isFinite(s.freqHz) ? ` ${(s.freqHz / 1000).toFixed(1)} kHz` : ''}`;
export const p2HeloText = h => (h ? `${P2_HELO[h.pattern] || h.pattern}${Number.isFinite(h.intervalMin) ? ` every ${Math.round(h.intervalMin)} min` : ''}` : '');
/** One-line differences of a plan from a reference plan (or from the present stations when ref is null): at most `max` changes. */
export function p2PlanDiff(plan, ref, names, max = 3, G = null) {
  if (!plan) return 'Keep the units where they are';
  const out = [], R = new Map(((ref && ref.units) || []).map(u => [u.id, u]));
  const AG = G && G.nx ? G : null;
  if (G && JSON.stringify(plan.buoys || null) !== JSON.stringify((ref && ref.buoys) || null)) out.push(plan.buoys ? (AG ? `${plan.buoys.n} buoys as a field` : `${plan.buoys.n} buoys along ${p2SegText(G, plan.buoys.f0, plan.buoys.f1)}`) : 'no buoys');
  for (const u of plan.units || []) {
    const r = R.get(u.id), n = names(u.id), bits = [];
    if (G && u.patrol !== undefined && !u.helo && JSON.stringify(u.patrol) !== JSON.stringify(r ? r.patrol : null)) bits.push(u.patrol ? (AG ? p2AreaPatrolText(u.patrol, AG) : p2PatrolText(u.patrol, G)) : 'own course');
    if (u.station && (!r || !r.station || Math.abs(((u.station.relBrgDeg - r.station.relBrgDeg + 540) % 360) - 180) > 12 || Math.abs(u.station.rangeNm - r.station.rangeNm) > 0.5)) bits.push(p2StationText(u.station));
    /* v87: every sensor, not only the first (a change to a unit's second sensor, e.g. its variable-depth sonar going active, was reported as
       "Same as the reference" while the headline named it: a tester saw the figure rise 20 % with "no adjustment") */
    const SS = u.sensors || [], RS = (r && r.sensors) || [], many = SS.length > 1;
    SS.forEach((s, k) => { const rs = RS[k]; if (s && (!rs || s.mode !== rs.mode || Math.abs((s.depthM || 0) - (rs.depthM || 0)) > 10)) bits.push(`${many ? (P2_SENSOR[s.kind] || s.kind) + ' ' : ''}${rs && rs.mode !== s.mode ? `${rs.mode} → ${s.mode}` : s.mode}${Number.isFinite(s.depthM) && s.depthM > 15 ? ' ' + Math.round(s.depthM) + ' m' : ''}`); });
    if (u.helo && (!r || !r.helo || r.helo.pattern !== u.helo.pattern || (G && (r.helo.f0 !== u.helo.f0 || r.helo.f1 !== u.helo.f1 || r.helo.u0 !== u.helo.u0 || r.helo.v1 !== u.helo.v1)))) bits.push(p2HeloText(u.helo));
    if (bits.length) out.push(`${n} ${bits.join(', ')}`);
  }
  if (!out.length) return ref ? 'No change from the reference' : 'Keep the units where they are';
  return out.slice(0, max).join('; ') + (out.length > max ? `; +${out.length - max} more` : '');
}
/** The present disposition as a contract-shaped plan (stations from positions, sensors from each unit's sonar), for comparison and tables. */
export function p2PlanFromUnits(platforms, hvuId, forceIds, courseDeg) {
  const hvu = platforms.find(p => p.id === hvuId); if (!hvu) return { units: [], phases: [] };
  const kindOf = pre => ({ hullLF: 'hull', towed: 'towed', vds: 'vds', dipping: 'dip', buoy: 'buoy', buoyActive: 'buoy' }[pre] || pre || 'hull');
  return { units: forceIds.map(id => platforms.find(p => p.id === id)).filter(Boolean).map(u => ({ id: u.id, station: u.kind === 'helicopter' ? null : p2CurrentStation(u, hvu, courseDeg),
    sensors: u.sonar ? [{ kind: kindOf(u.sonar.preset), mode: (u.sonar.SL || 0) > 0 ? 'active' : 'passive', depthM: u.sonar.depth, freqHz: u.sonar.f }] : [], helo: null })), phases: [] };
}
/** Markdown-ish brief -> a printable standalone HTML page (headings, bullets, paragraphs; everything escaped). */
export function p2BriefHtml(md, title = 'Screen brief') {
  const lines = String(md || '').split('\n'), out = []; let list = false;
  const inl = s => p2Esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  for (const l of lines) {
    const h = /^(#{1,4})\s+(.*)$/.exec(l), li = /^\s*[-*]\s+(.*)$/.exec(l);
    if (!li && list) { out.push('</ul>'); list = false; }
    if (h) out.push(`<h${h[1].length}>${inl(h[2])}</h${h[1].length}>`);
    else if (li) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inl(li[1])}</li>`); }
    else if (l.trim()) out.push(`<p>${inl(l)}</p>`);
  }
  if (list) out.push('</ul>');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${p2Esc(title)}</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff}h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:1.4rem;border-bottom:1px solid #ccc}ul{padding-left:1.2rem}@media print{body{margin:0}}</style></head><body>${out.join('\n')}</body></html>`;
}
// ---------- barrier mission helpers ----------
/** Mission of a problem: 'barrier' | 'area' | 'screen'. */
export const p2Mission = prob => (prob && ['barrier', 'area', 'prosecute', 'custom'].includes(prob.mission) ? prob.mission : 'screen');
/** Headline figure of an assessment: screen = HVU survival, barrier = detection before crossing (assessment.measure). */
export const p2Measure = a => (a && a.measure ? { p: a.measure.p, lo: a.measure.lo, hi: a.measure.hi, n: a.measure.n, label: a.measure.label || 'Detected before crossing' } : a && a.hvu ? { p: a.hvu.pSurvive, lo: a.hvu.lo, hi: a.hvu.hi, n: a.hvu.n, label: 'HVU survives' } : { p: NaN, lo: NaN, hi: NaN, n: 0, label: '' });
/** Size of a reason or constraint cost in headline points (barrier: delta, screen: deltaHvu). */
export const p2Delta = r => (r ? (Number.isFinite(r.delta) ? r.delta : r.deltaHvu || 0) : 0);
/** Barrier line geometry (as sim/plannerBarrier.js pbrGeom): length L (m), unit vector A->B, right-hand normal and its bearing. */
export function p2LineGeom(line) {
  const dx = line.b.x - line.a.x, dy = line.b.y - line.a.y, L = Math.max(1, Math.hypot(dx, dy)), ux = dx / L, uy = dy / L;
  return { a: line.a, b: line.b, L, ux, uy, nx: uy, ny: -ux, nBrg: p2Wrap(Math.atan2(uy, -ux) * 180 / Math.PI) };
}
/** Map point at fraction f along the line, offset off metres along its normal. */
export const p2LineAt = (G, f, off = 0) => ({ x: G.a.x + f * G.L * G.ux + off * G.nx, y: G.a.y + f * G.L * G.uy + off * G.ny });
const P2_COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const p2Compass = b => P2_COMPASS[Math.round(p2Wrap(b) / 45) % 8];
/** Part of the line: '8–12 nm from A'. */
export const p2SegText = (G, f0, f1) => `${Math.round(f0 * G.L / P2_NM)}–${Math.round(f1 * G.L / P2_NM)} nm from A`;
/** Short line for one barrier gap: 'Gap 8–12 nm from A, below layer: 20 % of transits undetected'. */
export const p2GapShort = (b, G) => `Gap ${b.segment ? p2SegText(G, b.segment.f0, b.segment.f1) : ''}${b.depthBand ? ', ' + b.depthBand : ''}${Number.isFinite(b.share) ? `: ${p2Pct(b.share)} of transits undetected` : ''}`;
/** Patrol of a unit: 'station 10 nm from A', 'racetrack 4–12 nm from A', 'sprint and drift 4–12 nm from A' (+ offset off the line). */
export const p2PatrolText = (q, G) => (!q ? '' : (q.pattern === 'station' ? `station ${Math.round((q.f0 + q.f1) / 2 * G.L / P2_NM)} nm from A` : `${q.pattern === 'racetrack' ? 'racetrack' : 'sprint and drift'} ${p2SegText(G, q.f0, q.f1)}`)
  + (Math.abs(q.offNm) >= 0.5 ? `, ${Math.abs(q.offNm).toFixed(1)} nm ${p2Compass(G.nBrg + (q.offNm > 0 ? 0 : 180))}` : ''));
/** Map position (nm east / north of the area centre) in words. */
export const p2XYText = q => `${(Math.abs(q.x) / P2_NM).toFixed(1)} nm ${q.x >= 0 ? 'E' : 'W'}, ${(Math.abs(q.y) / P2_NM).toFixed(1)} nm ${q.y >= 0 ? 'N' : 'S'}`;
/** Colour of a detection probability on the map: the traffic-light colours of the card (green >= 0.9, red < 0.7, amber between; grey: no data). */
// Display figure of an area cell: its own estimate, else the neighbour-pooled one (low data), else null (older saved results have no pPool).
export const p2CellP = c => (c.pStay !== null && c.pStay !== undefined ? c.pStay : Number.isFinite(c.pPool) ? c.pPool : null);
export const p2DetTone = p => (!Number.isFinite(p) ? '#7d8f98' : p >= 0.9 ? '#1f9d55' : p < 0.7 ? '#d23c3c' : '#d99a06');

// ---------- area search helpers ----------
/** Area box geometry (as sim/plannerArea.js parGeom): corners, width W and height H (m), cells nx x ny (about 7 nm, 2-5 a side). */
export function p2AreaGeom(area) {
  const x0 = Math.min(area.x0, area.x1), x1 = Math.max(area.x0, area.x1), y0 = Math.min(area.y0, area.y1), y1 = Math.max(area.y0, area.y1), W = Math.max(1, x1 - x0), H = Math.max(1, y1 - y0);
  return { x0, y0, x1, y1, W, H, nx: Math.max(2, Math.min(5, Math.round(W / (7 * P2_NM)))), ny: Math.max(2, Math.min(5, Math.round(H / (7 * P2_NM)))) };
}
/** Map point at box fractions (u east, v north). */
export const p2AreaAt = (G, u, v) => ({ x: G.x0 + u * G.W, y: G.y0 + v * G.H });
const P2_PART = [['south-west', 'south', 'south-east'], ['west', 'centre', 'east'], ['north-west', 'north', 'north-east']];
/** Part of the box in words: 'north-east part', 'centre'. */
export const p2PartWords = (u, v) => { const w = P2_PART[v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2][u < 1 / 3 ? 0 : u < 2 / 3 ? 1 : 2]; return w === 'centre' ? 'centre' : `${w} part`; };
/** Sub-box in nm from the south-west corner: 'x 0–15, y 7–14 nm'. */
export const p2BoxText = (G, q) => `x ${Math.round(q.u0 * G.W / P2_NM)}–${Math.round(q.u1 * G.W / P2_NM)}, y ${Math.round(q.v0 * G.H / P2_NM)}–${Math.round(q.v1 * G.H / P2_NM)} nm`;
const p2Whole = q => q.u0 <= 0.01 && q.v0 <= 0.01 && q.u1 >= 0.99 && q.v1 >= 0.99;
/** Hours in words: 0.75 -> '45 min', 1.6 -> '1.6 h'. */
export const p2Hours = h => (!Number.isFinite(h) ? '–' : h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h * 10) / 10} h`);
/** Short line for one area blind spot: 'North part, below layer: 45 % of a never-found submarine's time'. */
export const p2AreaShort = b => { const q = b.box || { u0: 0, v0: 0, u1: 1, v1: 1 }, w = p2PartWords((q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2); return `${w[0].toUpperCase()}${w.slice(1)}${b.depthBand ? ', ' + b.depthBand : ''}${Number.isFinite(b.missShare ?? b.share) ? `: ${p2Pct(b.missShare ?? b.share)} of a never-found submarine's time` : ''}`; };
const P2_PAT = { sector: 'sector patrol', creeping: 'creeping line', random: 'random-walk station' };
/** Search pattern of a unit: 'creeping line, west part (x 0–15, y 0–20 nm), 12 kn'. */
export const p2AreaPatrolText = (q, G) => (!q ? '' : `${P2_PAT[q.pattern] || q.pattern}, ${p2Whole(q) ? 'whole area' : `${p2PartWords((q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2)} (${p2BoxText(G, q)})`}${Number.isFinite(q.speedKn) ? `, ${q.speedKn} kn` : ''}`);

// ---------- prosecution helpers ----------
const P2_COMPASS16 = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const p2B3 = b => String(Math.round(p2Wrap(b)) % 360).padStart(3, '0');
/** Short line for one escape route: 'Escapes north-west to north (293–023), below layer: 15 % of runs get away'. */
export const p2EscapeShort = b => { const s = b.sector || { fromDeg: 0, toDeg: 45 }, w0 = P2_COMPASS16[Math.round(p2Wrap(s.fromDeg + 22.5) / 45) % 8], w1 = P2_COMPASS16[Math.round(p2Wrap(s.toDeg - 22.5) / 45) % 8];
  return `Escapes ${w0 === w1 ? `to the ${w0}` : `${w0} to ${w1}`} (${p2B3(s.fromDeg)}–${p2B3(s.toDeg)})${b.depthBand ? ', ' + b.depthBand : ''}${Number.isFinite(b.share) ? `: ${p2Pct(b.share)} of runs get away` : ''}`; };
/** Furthest-on radius (nm) of a datum for a speed (kn): error radius + speed x time late (as sim/plannerProsecute.js pprFurthestOn). */
export const p2FurthestOn = (D, kn) => (+D.errorNm || 0) + kn * (+D.timeLateMin || 0) / 60;
/** Map point at a true bearing and range (nm) from a point. */
export const p2PolarXY = (c, brgDeg, nm) => ({ x: c.x + nm * P2_NM * Math.sin(brgDeg * Math.PI / 180), y: c.y + nm * P2_NM * Math.cos(brgDeg * Math.PI / 180) });
/** Helicopter dip points of a prosecution pattern (engine geometry: dip-datum = datum and N/E/S/W at radiusNm; dip-ring = 6 points). */
export const p2ProsDips = (D, h) => (h.pattern === 'dip-ring' ? Array.from({ length: 6 }, (_, k) => p2PolarXY(D, k * 60, h.radiusNm)) : h.pattern === 'dip-datum' ? [{ x: D.x, y: D.y }, ...[0, 90, 180, 270].map(b => p2PolarXY(D, b, h.radiusNm))] : []);
const P2_ROLE = { lead: 'search lead', support: 'search support', screen: 'screens the HVU' };
/** Role and pattern of a prosecution unit: 'search lead: expanding square 4 nm, 10 kn'. */
export const p2RoleText = (u, search) => (!u ? '' : u.role === 'screen' ? 'screens the HVU' + (u.station ? ` (${p2StationText(u.station)})` : '') : `${P2_ROLE[u.role] || u.role}${search === 'planned' && u.pattern ? `: ${u.pattern.kind === 'ring' ? 'ring' : u.pattern.kind === 'sector' ? 'sector search' : 'expanding square'} ${Math.round(u.pattern.sizeNm * 10) / 10} nm, ${u.pattern.speedKn} kn` : ' (doctrine search)'}`);

/** Commander's one-line fix: a fix that still carries its numbers (older results, or an engine that puts the evidence in it) is cut at its
 * first colon, 'Add ' dropped: 'Add one more helicopter dipping 0–8 nm from A: re-running ... 40 -> 10 ...' -> 'one more helicopter dipping 0–8 nm from A'. */
export const p2FixShort = f => { const t = String(f || ''); if (!/->|→/.test(t)) return t; const i = t.indexOf(': '); return (i > 0 ? t.slice(0, i) : t).replace(/^Add /, ''); };
/** The evidence behind a fix: the blind spot's own evidence field, or the numbers cut from a long fix. */
export const p2FixEvidence = b => (b && b.evidence ? b.evidence : b && b.fix && /->|→/.test(b.fix) ? b.fix : '');

/** Phase name from the engine's progress -> words. */
export const p2PhaseText = ph => ({ search: 'Searching dispositions', confirm: 'Confirming the best ones with more runs', reasons: 'Measuring why each change matters', ablation: 'Measuring why each change matters',
  blindspots: 'Finding blind spots', residual: 'Finding blind spots', sensitivity: 'Testing the assumptions', constraints: 'Costing the constraints', alternatives: 'Building alternatives' }[ph] || (ph ? String(ph) : 'Working'));

// ---------- custom mission helpers (v61, docs/PLANNER_V2_CUSTOM.md) ----------
/** Templates offered on step 1: [kind, title, one-line explanation]. 'blank' = an empty custom problem. */
export const P2_TEMPLATES = [
  ['screen', 'Screen an HVU', 'Keep a high-value unit alive on passage; escorts second.'],
  ['barrier', 'Barrier', 'Detect (and kill) a submarine before it crosses a line.'],
  ['area', 'Area search', 'Find a submarine in a box within a time on task.'],
  ['prosecute', 'Prosecute a datum', 'Regain and kill a submarine reported some time ago.'],
  ['blank', 'Blank', 'Start empty and add your own objectives and threats.'],
];
/** Objective kinds: [title, one-line explanation]. */
export const P2_OBJ = {
  protect: ['Protect units', 'The chosen ships all survive the window.'],
  holdLine: ['Hold a line', 'Every submarine crossing the line is held (POSSUB HIGH) before it crosses.'],
  searchArea: ['Search an area', 'Every submarine in or through the box is held within the time on task.'],
  datum: ['Regain a datum', 'The datum\'s submarine is held again within the regain window.'],
  kill: ['Kill the submarine', 'Every submarine is killed within the window.'],
  ownLosses: ['Limit own losses', 'Expected blue ships lost per run (lower is better).'],
};
/** Threat start kinds and behaviours shown in the threat rows. */
export const P2_START = { area: 'anywhere in the region', box: 'in a box (pick on the map)', sector: 'in a sector of a unit', track: 'near a unit\'s track', line: 'before a line objective', datum: 'at a datum objective' };
export const P2_BEHAVE = { attack: 'attacks a protected unit', transit: 'transits a line', loiter: 'loiters in a box', evade: 'evades from a datum' };
/** Default label of an objective: 'Protect Merchant HVU', 'Hold line 1', 'Search area 2' ... (names: id -> unit name). */
export function p2ObjLabel(o, i, names = id => id) {
  if (!o) return '';
  if (o.label) return String(o.label);
  if (o.kind === 'protect') return `Protect ${(o.unitIds || []).map(names).join(', ') || 'units'}`;
  if (o.kind === 'holdLine') return `Hold line ${i + 1}`;
  if (o.kind === 'searchArea') return `Search area ${i + 1}`;
  if (o.kind === 'datum') return 'Regain the datum';
  if (o.kind === 'kill') return 'Kill the submarine';
  if (o.kind === 'ownLosses') return 'Own ships lost';
  return String(o.kind || '');
}
/** Value of an objective row in words: probabilities as '91 %', losses as '0.3 lost'. */
export const p2ObjValue = r => (!r || !Number.isFinite(r.value) ? '–' : r.unit === 'losses' || r.kind === 'ownLosses' ? `${(Math.round(r.value * 10) / 10).toFixed(1)} lost` : p2Pct(r.value));
/** "Must reach" text: '≥ 90 %', or '≤ 0.3 lost' for losses; '' when none. */
export const p2MustText = (r) => (!r || r.mustMeet === null || r.mustMeet === undefined || !Number.isFinite(+r.mustMeet) ? '' : r.unit === 'losses' || r.kind === 'ownLosses' ? `≤ ${(+r.mustMeet).toFixed(1)} lost` : `≥ ${Math.round(r.mustMeet * 100)} %`);
/** Is the must-reach met? true / false, or null when none is set (uses the engine's met flag when present). */
export function p2MustMet(r) {
  if (!r || r.mustMeet === null || r.mustMeet === undefined || !Number.isFinite(+r.mustMeet)) return null;
  if (typeof r.met === 'boolean') return r.met;
  if (!Number.isFinite(r.value)) return null;
  return r.unit === 'losses' || r.kind === 'ownLosses' ? r.value <= r.mustMeet : r.value >= r.mustMeet;
}
/** Light of an objective row: the engine's, else green >= 0.9 / red < 0.7 (losses: green <= 0.1, red > 0.3) [placeholder policy]. */
export function p2ObjLight(r) {
  if (!r) return 'amber'; if (r.light) return r.light; const v = r.value; if (!Number.isFinite(v)) return 'amber';
  return r.unit === 'losses' || r.kind === 'ownLosses' ? (v <= 0.1 ? 'green' : v > 0.3 ? 'red' : 'amber') : (v >= 0.9 ? 'green' : v < 0.7 ? 'red' : 'amber');
}
/**
 * Objective rows for one option: the assessment's own rows (composite engine), else the Result's per-objective current / recommended figures, else
 * one row from the headline measure. prob = the custom problem (labels and must-reach as set by the user win). Returns [{ kind, label, value, lo, hi,
 * light, mustMeet, met, unit }].
 */
export function p2ObjRows(R, a, key, prob, names = id => id) {
  const objs = (prob && prob.objectives) || [];
  const fix = (r, i) => { const o = objs[i] || {}; const kind = r.kind || o.kind, row = { ...r, kind, label: o.label || r.label || p2ObjLabel(o.kind ? o : { kind }, i, names), mustMeet: o.mustMeet !== undefined ? o.mustMeet : r.mustMeet, unit: r.unit || (kind === 'ownLosses' ? 'losses' : 'p') };
    if (o.mustMeet !== undefined && r.mustMeet !== o.mustMeet) delete row.met; row.light = p2ObjLight(row); return row; };
  if (a && Array.isArray(a.objectives) && a.objectives.length) return a.objectives.map(fix);
  if (R && Array.isArray(R.objectives) && R.objectives.length && (key === 'cur' || key === 'rec')) return R.objectives.map((o, i) => { const v = o[key === 'cur' ? 'current' : 'recommended'] || {}; return fix({ kind: o.kind, label: o.label, mustMeet: o.mustMeet, unit: o.unit, ...v }, i); });
  const m = p2Measure(a); return Number.isFinite(m.p) ? [fix({ kind: objs[0] ? objs[0].kind : '', value: m.p, lo: m.lo, hi: m.hi, light: a && a.light }, 0)] : [];
}
/** A plan in the custom shape (units carry `task`)? */
export const p2PlanIsCustom = plan => !!(plan && Array.isArray(plan.units) && plan.units.some(u => u && u.task));
/**
 * The part of a custom plan that serves objective i, in the classic shape its map drawing knows: protect -> { units: [{ id, station, sensors, helo }] },
 * holdLine -> { units: [{ id, patrol, helo }], buoys }, searchArea -> { units: [{ id, patrol, helo }], buoys }, datum -> { search, units: [{ id, role,
 * pattern, helo }], buoys }. Units with other tasks are left out. A classic plan (template engine) is returned as it is.
 */
export function p2PlanForObjective(plan, i, kind) {
  if (!plan) return null; if (!p2PlanIsCustom(plan)) return plan;
  const units = [], helo = (h, k) => (h && (h.obj === i || (k === 'protect' && ['dip-ahead', 'dip-flank', 'buoy-barrier'].includes(h.pattern))) ? h : null);
  for (const u of plan.units || []) {
    const t = u.task || {}, h = helo(u.helo, kind);
    if (kind === 'protect' && t.kind === 'screen') units.push({ id: u.id, station: { relBrgDeg: t.relBrgDeg, rangeNm: t.rangeNm, ...(t.ref ? { ref: t.ref } : {}) }, sensors: u.sensors || [], helo: null });
    else if (kind === 'holdLine' && t.kind === 'patrol' && t.obj === i) units.push({ id: u.id, patrol: { pattern: t.pattern, f0: t.f0, f1: t.f1, offNm: t.offNm || 0, speedKn: t.speedKn }, sensors: u.sensors || [], helo: null });
    else if (kind === 'searchArea' && t.kind === 'search' && t.obj === i) units.push({ id: u.id, patrol: { pattern: t.pattern, u0: t.u0, v0: t.v0, u1: t.u1, v1: t.v1, speedKn: t.speedKn, seed: t.seed }, sensors: u.sensors || [], helo: null });
    else if (kind === 'datum' && t.kind === 'prosecute' && (t.obj === i || t.obj === null || t.obj === undefined)) units.push({ id: u.id, role: t.role, pattern: t.pattern || null, sensors: u.sensors || [], helo: null });
    if (h) units.push({ id: u.id, patrol: null, station: null, sensors: [], helo: h.pattern === 'dip-line' || h.pattern === 'dip-area' ? { ...h } : { ...h } });
  }
  const B = (plan.buoys || []).find(b => b && b.obj === i) || null;
  const out = { mission: { protect: 'screen', holdLine: 'barrier', searchArea: 'area', datum: 'prosecute' }[kind] || null, units, buoys: B };
  if (kind === 'datum') out.search = units.some(u => u.pattern) ? 'planned' : 'doctrine';
  return out;
}
/** Short words for a unit's task in a custom plan: 'screen 160° 4.0 nm', 'racetrack on Hold line 2', 'creeping line in Search area 1' ... */
export function p2TaskText(u, labels = []) {
  const t = u && u.task; if (!t) return u && u.helo ? p2HeloText(u.helo) : '';
  const on = k => labels[t.obj] || `objective ${(t.obj || 0) + 1}`;
  if (t.kind === 'screen') return `screen ${p2StationText(t)}${t.ref ? ` on ${t.ref}` : ''}`;
  if (t.kind === 'patrol') return `${t.pattern === 'station' ? 'station' : t.pattern === 'racetrack' ? 'racetrack' : 'sprint and drift'} on ${on()}`;
  if (t.kind === 'search') return `${P2_PAT[t.pattern] || t.pattern} in ${on()}`;
  if (t.kind === 'prosecute') return `${t.role === 'support' ? 'search support' : 'search lead'}${t.pattern ? ` (${t.pattern.kind === 'ring' ? 'ring' : t.pattern.kind === 'sector' ? 'sector search' : 'expanding square'})` : ' (doctrine)'}${t.obj !== null && t.obj !== undefined ? ` on ${on()}` : ''}`;
  if (t.kind === 'hold') return 'holds its own course';
  return t.kind;
}

// ---------- scenario file (section 'planner2', SCENARIO_VERSION 11) ----------
/** Largest planner2 section accepted from a file (JSON characters). A saved convoy result is about 10-15 KB. */
export const P2_SAVE_MAX = 200000;
/** 32-bit FNV-1a of a string as 8 hex digits (input signature of a saved result). */
export function p2Hash(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
/** An Assessment without the bulky per-attack (screen) or per-crossing (barrier) sample (kept: figures, light, sectors or segments, depth bands, blind spots). */
export function p2CompactAssessment(a) {
  if (!a || !(a.hvu || a.measure)) return null;
  const { attacks, crossings, detections, warnings, violations, ...rest } = a;
  const out = p2Clone(rest);
  /* composite engine: the per-objective breakdowns lose their per-trial samples too */
  if (Array.isArray(out.perObjective)) out.perObjective = out.perObjective.map(q => { if (!q || typeof q !== 'object') return q; const { attacks: x1, crossings: x2, detections: x3, ...r } = q; return r; });
  return out;
}
/** The Result as saved in the scenario file: everything the Command card, Compare, Decide and Operator detail show, without per-trial data. */
export function p2CompactResult(r) {
  if (!r || !r.recommended) return null;
  const pick = (o, ks) => { const q = {}; for (const k of ks) if (o[k] !== undefined) q[k] = o[k]; return q; };
  return p2Clone({ current: p2CompactAssessment(r.current), recommended: { plan: r.recommended.plan, assessment: p2CompactAssessment(r.recommended.assessment) },
    alternatives: (r.alternatives || []).map(x => ({ ...pick(x, ['label', 'plan', 'searchOnly']), assessment: p2CompactAssessment(x.assessment) })),
    ...pick(r, ['mission', 'engine', 'objectives', 'headlineObjective', 'mustMeetNote', 'headline', 'reasons', 'residual', 'constraintCosts', 'sensitivity', 'confidence', 'trials', 'runtimeMs', 'disclaimer', 'currentPlan', 'keptCurrent', 'stopped']) });
}
const p2OkA = a => { const m = a && typeof a === 'object' ? (a.measure && a.measure.key === 'ownLosses' ? [0, 0, 0] : a.measure ? [a.measure.p, a.measure.lo, a.measure.hi] : a.hvu ? [a.hvu.pSurvive, a.hvu.lo, a.hvu.hi] : null) : null; return !!(m && m.every(v => Number.isFinite(v) && v >= 0 && v <= 1) && a.escorts && typeof a.escorts === 'object'); };
const p2OkPlan = p => !!(p && typeof p === 'object' && Array.isArray(p.units) && p.units.length <= 64 && p.units.every(u => u && typeof u.id === 'string'));
/**
 * Validate a 'planner2' section from a scenario file: { v, step, problem, sig, assess, result, choice }. The problem is checked again by the
 * engine (pscValidateProblem) when the Planner restores it; here only types and sizes. Returns { planner2 (or null), warnings }.
 */
export function p2CleanSection(o) {
  const warnings = [];
  if (o === null || o === undefined) return { planner2: null, warnings };
  if (typeof o !== 'object' || Array.isArray(o)) return { planner2: null, warnings: ['Planner: saved planner state is not an object; ignored'] };
  let size = 0; try { size = JSON.stringify(o).length; } catch (e) { size = Infinity; }
  if (size > P2_SAVE_MAX) return { planner2: null, warnings: [`Planner: saved planner state too large (${size} characters); ignored`] };
  const mis = o.problem && o.problem.mission, pt = q => !!(q && Number.isFinite(q.x) && Number.isFinite(q.y)), box = a => !!(a && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(a[k])));
  const geoOk = mis === 'custom' ? Array.isArray(o.problem.objectives) && o.problem.objectives.length <= 6 && Array.isArray(o.problem.threats) && o.problem.threats.length <= 3 : mis === 'barrier' ? !!(o.problem.line && pt(o.problem.line.a) && pt(o.problem.line.b)) : mis === 'area' ? box(o.problem.area) : mis === 'prosecute' ? pt(o.problem.datum) && (o.problem.hvuId === null || o.problem.hvuId === undefined || typeof o.problem.hvuId === 'string') : typeof (o.problem && o.problem.hvuId) === 'string';
  if (!o.problem || typeof o.problem !== 'object' || Array.isArray(o.problem) || !geoOk || !Array.isArray(o.problem.forceIds)) return { planner2: null, warnings: ['Planner: saved planner problem invalid; ignored'] };
  const out = { v: 1, step: Number.isInteger(o.step) && o.step >= 1 && o.step <= 6 ? o.step : 1, problem: p2Clone(o.problem), sig: typeof o.sig === 'string' ? o.sig.slice(0, 16) : '', assess: null, result: null, choice: 'rec' };
  if (o.assess != null) { if (p2OkA(o.assess)) out.assess = p2Clone(o.assess); else warnings.push('Planner: saved assessment invalid; ignored'); }
  const r = o.result;
  if (r != null) {
    const ok = r && typeof r === 'object' && p2OkA(r.current) && r.recommended && p2OkPlan(r.recommended.plan) && p2OkA(r.recommended.assessment) && typeof r.headline === 'string'
      && ['reasons', 'residual'].every(k => r[k] === undefined || Array.isArray(r[k])) && (r.alternatives === undefined || (Array.isArray(r.alternatives) && r.alternatives.every(x => x && p2OkPlan(x.plan) && p2OkA(x.assessment))));
    if (ok) { out.result = p2Clone(r); out.result.alternatives = out.result.alternatives || []; out.result.reasons = out.result.reasons || []; out.result.residual = out.result.residual || []; }
    else warnings.push('Planner: saved result invalid; ignored');
  }
  const ch = typeof o.choice === 'string' ? /^(cur|rec)$|^alt(\d)$/.exec(o.choice) : null;
  if (ch && out.result && (ch[1] || +ch[2] < out.result.alternatives.length)) out.choice = o.choice;
  if (out.step >= 5 && !out.result) out.step = out.assess ? 3 : 2;
  return { planner2: out, warnings };
}

/**
 * The 'planner' scenario section since v61: only the link the Planner leaves for "Play it out" (efsScenarioFromState reads hvuId, barrier, area,
 * prosecute). A classic-planner problem (v7-v60 files) and anything else in it is dropped without a warning. Returns the link or null.
 */
/**
 * v67: the custom mission's threats as engageFromScenario reads them for Play it out (state.planner.threats, sim/engageFromScenario.js efsThreatGoal):
 * one entry per threat, in order (red submarine k of the Scenario plays threat k; a threat with no submarine gets one at `start`). prob: a
 * validated custom Problem; platforms: the Scenario units. Pure. 'either' is played as loiter; 'evade' with attackShare >= 0.5 as attack.
 */
/**
 * v71 Command card, the 10-second read: split a recommendation headline "Recommended: <changes>. <figures with ->>." into the figures first
 * ({ lead: 'HVU survival 30 % → 80 %, …', rest: '<changes>' }); anything else comes back as { lead: '', rest: text }. Pure.
 */
export function p2LeadSplit(text) {
  const t = String(text || '').trim(), m = t.match(/^(?:Recommended:\s*)?([\s\S]*?)\.\s+([^.]*->[\s\S]*?)\.?$/);
  if (!m || !/->/.test(m[2])) return { lead: '', rest: t };
  // consecutive changes to the same unit read as one: "Escort 2 to the starboard bow at 3 nm; Escort 2 active" -> "Escort 2 to the starboard bow at 3 nm, active"
  const items = m[1].trim().split(/;\s+/), nameOf = x => { const k = x.match(/^((?:[A-Z0-9][\w-]*\s)+)(?=[a-z(])/); return k ? k[1].trim() : null; }, out = [];
  for (const it of items) { const n = nameOf(it), prev = out[out.length - 1]; if (n && prev && prev.name === n) prev.text += ', ' + it.slice(n.length).trim(); else out.push({ name: n, text: it }); }
  return { lead: m[2].replace(/\s*->\s*/g, ' → ').trim(), rest: out.map(o => o.text).join('; ') };
}
/** One-line verdict for the confidence paragraph (the paragraph itself goes behind it). Pure. */
export function p2ConfVerdict(text) {
  const t = String(text || '');
  if (/within (?:paired )?sampling noise|Too few confirmation trials|does not separate/i.test(t)) return { ok: false, text: 'Not separated yet on fresh trials: run Balanced or Thorough for a firmer answer' };
  if (/beyond sampling noise|wins on the confirmation trials/i.test(t)) return { ok: true, text: 'Holds on fresh trials (beyond sampling noise)' };
  return { ok: null, text: 'How sure is this?' };
}
export function p2ThreatLink(prob, platforms) {
  const O = (prob && prob.objectives) || [], P = platforms || [], byId = id => P.find(q => q.id === id), mid = (r, d) => (Array.isArray(r) && r.length === 2 ? (r[0] + r[1]) / 2 : d);
  const at = (q, brg, nm) => ({ x: q.x + nm * P2_NM * Math.sin(brg * Math.PI / 180), y: q.y + nm * P2_NM * Math.cos(brg * Math.PI / 180) });
  const crs = u => { const w = Array.isArray(u.waypoints) && u.waypoints.length ? u.waypoints[u.waypoints.length - 1] : null; return w ? Math.atan2(w.x - u.x, w.y - u.y) * 180 / Math.PI : Number.isFinite(u.order && u.order.course) ? u.order.course : u.course || 0; };
  const kn = u => (Number.isFinite(u.order && u.order.speed) ? u.order.speed : u.speed || 0) / P2_KN;
  const centre = () => { const xs = [], ys = []; for (const o of O) { if (o.kind === 'holdLine') { xs.push(o.a.x, o.b.x); ys.push(o.a.y, o.b.y); } if (o.kind === 'searchArea') { xs.push(o.box.x0, o.box.x1); ys.push(o.box.y0, o.box.y1); } if (o.kind === 'datum') { xs.push(o.pos.x); ys.push(o.pos.y); } }
    if (xs.length) return { x: xs.reduce((a, b) => a + b) / xs.length, y: ys.reduce((a, b) => a + b) / ys.length };
    const pr = O.find(o => o.kind === 'protect'), h = pr ? byId(pr.unitIds[0]) : null; return h ? at(h, crs(h), 15) : null; };
  return ((prob && prob.threats) || []).slice(0, 3).map(t => {
    const st = t.start || { kind: 'area' }, b = t.behaviour || { kind: 'attack' }, so = Number.isInteger(st.obj) ? O[st.obj] : null, bo = Number.isInteger(b.obj) ? O[b.obj] : null;
    let start = null;
    if (st.kind === 'box' && st.box) start = { x: (st.box.x0 + st.box.x1) / 2, y: (st.box.y0 + st.box.y1) / 2 };
    else if ((st.kind === 'sector' || st.kind === 'track') && byId(st.unitId)) { const u = byId(st.unitId); start = st.kind === 'sector' ? at(u, crs(u) + (st.fromDeg + p2Wrap(st.toDeg - st.fromDeg || 360) / 2), mid(st.rangeNm, 15)) : at(u, crs(u), Math.max(5, kn(u))); }
    else if (st.kind === 'line' && so && so.kind === 'holdLine') { const dx = so.b.x - so.a.x, dy = so.b.y - so.a.y, L = Math.hypot(dx, dy) || 1, sg = so.side === 'left' ? -1 : 1, n = (st.startNm || 15) * P2_NM; start = { x: (so.a.x + so.b.x) / 2 + sg * n * dy / L, y: (so.a.y + so.b.y) / 2 - sg * n * dx / L }; }
    else if (st.kind === 'datum' && so && so.kind === 'datum') start = { x: so.pos.x, y: so.pos.y };
    else start = centre();
    const base = { cls: (t.classes || [])[0] || null, speedKn: Math.round(mid(t.speedKn, 6) * 10) / 10, depthM: Math.round(mid(t.depthM, 120)), ...(start ? { start: { x: Math.round(start.x), y: Math.round(start.y) } } : {}) };
    let kind = b.kind === 'either' ? 'loiter' : b.kind === 'evade' && (b.attackShare || 0) >= 0.5 ? 'attack' : b.kind;
    if (kind === 'transit' && bo && bo.kind === 'holdLine') return { ...base, kind: 'barrier', a: { ...bo.a }, b: { ...bo.b }, goalNm: 8 };
    if (kind === 'transit' && b.goal) return { ...base, kind: 'goal', x: b.goal.x, y: b.goal.y };
    if (kind === 'cross' && bo && bo.kind === 'searchArea') return { ...base, kind: 'area', box: { ...bo.box }, behaviour: 'transit' };
    if (kind === 'loiter') { const box = b.box || (bo && bo.kind === 'searchArea' ? bo.box : null) || (st.kind === 'box' ? st.box : null) || (O.find(o => o.kind === 'searchArea') || {}).box; if (box) return { ...base, kind: 'area', box: { ...box }, behaviour: 'loiter' }; }
    if (kind === 'evade' && bo && bo.kind === 'datum') return { ...base, kind: 'escape', datum: { x: bo.pos.x, y: bo.pos.y }, courseDeg: Number.isFinite(bo.courseDeg) ? bo.courseDeg : null, escapeNm: bo.escapeNm || 15 };
    return { ...base, kind: 'attack' };
  });
}
export function p2CleanPlannerLink(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const pt = q => !!(q && Number.isFinite(q.x) && Number.isFinite(q.y)), small = q => { try { return JSON.stringify(q).length <= 8000; } catch (e) { return false; } };
  const out = { hvuId: typeof o.hvuId === 'string' ? o.hvuId.slice(0, 24) : null, barrier: null, area: null, prosecute: null };
  if (o.barrier && pt(o.barrier.a) && pt(o.barrier.b) && small(o.barrier)) out.barrier = p2Clone(o.barrier);
  if (o.area && ['x0', 'y0', 'x1', 'y1'].every(k => Number.isFinite(o.area[k])) && small(o.area)) out.area = p2Clone(o.area);
  if (o.prosecute && pt(o.prosecute.datum) && small(o.prosecute)) out.prosecute = p2Clone(o.prosecute);
  if (Array.isArray(o.protectedIds) && o.protectedIds.length) { const ids = o.protectedIds.filter(x => typeof x === 'string' && x.length <= 40).slice(0, 12); if (ids.length) out.protectedIds = ids; }
  if (Array.isArray(o.threats) && o.threats.length && small(o.threats)) { const T = o.threats.slice(0, 3).filter(t => t && typeof t === 'object' && ['attack', 'barrier', 'goal', 'area', 'escape'].includes(t.kind)); if (T.length) out.threats = p2Clone(T); }
  return out.hvuId || out.barrier || out.area || out.prosecute || out.threats || out.protectedIds ? out : null;
}

/**
 * Engine access: the bundled sim/plannerScreen.js when present, else the dev stand-in (tests and tools only). null when neither exists.
 */
export function p2Engine() {
  /* global pscAssess, pscOptimise, pscDefaultProblem, pscValidateProblem, pscApplyPlan, pscBriefText, pscRunGen, pscPlanFromState, pscTemplate */
  const real = typeof pscAssess === 'function' && typeof pscOptimise === 'function'
    ? { pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, pscRunGen: typeof pscRunGen === 'function' ? pscRunGen : null, pscPlanFromState: typeof pscPlanFromState === 'function' ? pscPlanFromState : null, pscTemplate: typeof pscTemplate === 'function' ? pscTemplate : null, mock: false } : null;
  const dev = typeof globalThis !== 'undefined' ? globalThis.__pscDevEngine : null;
  return dev && (dev.force || !real) ? dev : real;
}

/**
 * Worker client for the engine in the planner worker (protocol of src/worker/plannerglue.js, PLANNER V2):
 *   in { type: 'psc-start', id, kind: 'assess' | 'optimise', state, problem, opts }, in { type: 'psc-cancel', id }
 *   out { type: 'psc-started', id }, { type: 'psc-progress', id, progress: { phase, done, total, best } }, { type: 'psc-result', id, result }, { type: 'psc-error', id, error }
 * A worker that does not answer 'psc-started' within startMs is marked broken and the page path is used.
 */
export function p2MakeWorker(srcId = 'planner-worker-src', startMs = 5000) {
  const W = { url: null, w: null, broken: false, seq: 0, job: null, hard: 0 };
  const kill = () => { if (W.w) { try { W.w.terminate(); } catch (e) { /* ignore */ } W.w = null; } };
  W.available = () => { if (W.broken || typeof document === 'undefined' || typeof Worker !== 'function') return false; const el = document.getElementById(srcId); return !!(el && el.textContent.includes('psc-start')); };
  const spawn = () => {
    try {
      const el = document.getElementById(srcId); if (!W.url) W.url = URL.createObjectURL(new Blob([el.textContent], { type: 'text/javascript' }));
      const w = new Worker(W.url);
      w.onmessage = e => { const j = W.job, d = e.data; if (j && d && d.id === j.id) j.onMsg(d); };
      w.onerror = ev => { if (ev && ev.preventDefault) ev.preventDefault(); W.broken = true; if (W.w === w) W.w = null; try { w.terminate(); } catch (e) { /* ignore */ } if (W.job) W.job.fail('planner worker error'); };
      return w;
    } catch (err) { W.broken = true; return null; }
  };
  const fb = m => Object.assign(new Error(m), { fallback: true });
  W.run = (op, state, problem, opts, onProgress) => new Promise((resolve, reject) => {
    if (!W.available()) { reject(fb('no engine in the worker')); return; }
    if (!W.w) W.w = spawn(); if (!W.w) { reject(fb('worker did not start')); return; }
    const id = ++W.seq; let done = false, dog = 0;
    const end = () => { done = true; clearTimeout(dog); clearTimeout(W.hard); if (W.job === j) W.job = null; };
    const j = { id, fail: m => { if (!done) { end(); reject(fb(m)); } }, cancelled: () => { if (!done) { end(); reject(new Error('cancelled')); } },
      onMsg: d => { if (done) return; if (d.type === 'psc-started') clearTimeout(dog); else if (d.type === 'psc-progress') { if (onProgress) onProgress(d.progress || {}); }
        else if (d.type === 'psc-result') { end(); resolve(d.result); } else if (d.type === 'psc-error') { end(); reject(fb(d.error)); } } };
    W.job = j;
    dog = setTimeout(() => { if (!done) { W.broken = true; kill(); j.fail('worker did not answer'); } }, startMs);
    try { W.w.postMessage({ type: 'psc-start', id, kind: op, state, problem, opts }); } catch (e) { j.fail('worker: ' + (e && e.message)); }
  });
  W.cancel = (graceMs = 4000) => { const j = W.job; if (!j || !W.w) return; try { W.w.postMessage({ type: 'psc-cancel', id: j.id }); } catch (e) { /* ignore */ } clearTimeout(W.hard); W.hard = setTimeout(() => { if (W.job === j) { kill(); j.cancelled(); } }, graceMs); };
  return W;
}

/**
 * ctx: { state, $, cssv, toPx, layout(), redraw(), shown() (new planner visible), onStatus(text, busy), clockT(), resetClock(), afterApply(),
 * planPlatforms() (start positions when the clock has run), fitTo(x0, y0, x1, y1), openClassic(), side() }.
 */
export function createPlanner2UI(ctx) {
  const { state, $, cssv, toPx, onStatus } = ctx;
  const U = { step: 1, prob: null, warn: [], assess: null, res: null, choice: 'rec', operator: false, opTab: 'sectors', layers: { attacks: false, coverage: false },
    busy: null, prog: null, stop: false, sig: '', staleA: false, staleR: false, undo: null, applied: null, msg: '', fitted: false, partial: false,
    touched: false, restored: false, gen: 0, saveA: null, saveR: null, pick: null, pendA: null, undoPlanner: null, err: [], viewOn: false, viewS: null, noLegend: false };
  const W = p2MakeWorker();
  const eng = () => p2Engine();
  const planState = () => ({ ...state, platforms: ctx.planPlatforms() });
  const unit = id => ctx.planPlatforms().find(p => p.id === id) || null;
  const names = id => (unit(id) || { name: id }).name;
  const hvu = () => (U.prob && U.prob.hvuId ? unit(U.prob.hvuId) : null);
  const course = () => (U.prob && U.prob.transit ? U.prob.transit.courseDeg : 0);
  const bar = () => p2Mission(U.prob) === 'barrier';
  const isArea = () => p2Mission(U.prob) === 'area';
  const isPros = () => p2Mission(U.prob) === 'prosecute';
  const isCust = () => p2Mission(U.prob) === 'custom';
  const datum = () => (U.prob && U.prob.datum && Number.isFinite(U.prob.datum.x) ? U.prob.datum : null);
  const geom = () => (U.prob && U.prob.line && U.prob.line.a && U.prob.line.b ? p2LineGeom(U.prob.line) : null);
  const ageom = () => (U.prob && U.prob.area && Number.isFinite(U.prob.area.x0) ? p2AreaGeom(U.prob.area) : null);
  const lineLenNm = () => { const G = geom(); return G ? G.L / P2_NM : 0; };
  // the present disposition as a plan: the engine's own reading when it has one (it knows recorded stations and screen modes)
  const curPlan = () => { const E = eng(); if (E && E.pscPlanFromState) { try { return E.pscPlanFromState(planState(), U.prob); } catch (e) { /* fall through */ } } return bar() || isArea() || isPros() || isCust() ? { units: [], buoys: null } : p2PlanFromUnits(ctx.planPlatforms(), U.prob.hvuId, U.prob.forceIds, course()); };
  const unitSig = () => JSON.stringify(ctx.planPlatforms().map(p => [p.id, p.side, p.kind, Math.round(p.x), Math.round(p.y), Math.round(p.course || 0), p.sonar ? [p.sonar.preset, (p.sonar.SL || 0) > 0, p.sonar.depth] : 0]));
  // signature of the inputs a result depends on: the units (start positions, sonar) and the water, seabed, noise and map features
  const envSig = () => { const A = state.area || {}, T = A.terrain || {}; return JSON.stringify([state.ocean, state.noise, state.rangeDep, { ...A, terrain: { ...T, grid: T.grid ? T.grid.hash || 'grid' : null }, oceanSource: null }]); };
  const fullSig = () => p2Hash(unitSig() + '|' + envSig());
  // the live 'planner2' scenario section (null until the user works in the Planner); written on every render and change
  function persist() {
    state.planner2 = U.touched && U.prob ? { v: 1, step: U.step, problem: p2Clone(U.prob), sig: U.sig, assess: U.res ? null : U.saveA, result: U.saveR, choice: U.choice } : null;
  }
  const hvuChoices = () => ctx.planPlatforms().filter(p => p.side === 'blue' && p.kind === 'surface');
  const forceChoices = () => ctx.planPlatforms().filter(p => p.side === 'blue' && U.prob && (bar() || isArea() || isPros() || isCust() ? ((p.kind === 'surface' && p.cls !== 'merchant') || p.kind === 'helicopter' || p.kind === 'fixedwing') && !p.barrierBuoy && !p.areaBuoy && !p.prosecuteBuoy && p.id !== U.prob.hvuId : p.id !== U.prob.hvuId && p.kind !== 'submarine'));

  // ---------- problem ----------
  function transitFrom(h) { const c = Number.isFinite(h.order && h.order.course) ? h.order.course : h.course, s = Number.isFinite(h.order && h.order.speed) ? h.order.speed : h.speed; return { courseDeg: Math.round(p2Wrap(c || 0)), speedKn: Math.round((s || 0) / P2_KN * 10) / 10 }; }
  function ensureProblem(force) {
    const E = eng(); if (!E) return false;
    /* a new problem is a custom one from the screen template (a blank custom problem when the scenario has no ship to protect) */
    if (!U.prob && typeof E.pscTemplate === 'function') { try { U.prob = E.pscTemplate('screen', planState()); } catch (e) { U.prob = null; } if (!U.prob || !U.prob.objectives || !U.prob.objectives.length) { try { U.prob = E.pscDefaultProblem(planState(), 'custom'); } catch (e) { U.prob = null; } } if (U.prob) U.prob.effort = 'balanced'; }
    if (U.prob && !force && isCust()) { U.prob.forceIds = (U.prob.forceIds || []).filter(id => unit(id)); U.prob.objectives = U.prob.objectives || []; U.prob.threats = U.prob.threats || []; validate(); return true; }
    if (!U.prob || force || (!bar() && !isArea() && !isPros() && !unit(U.prob.hvuId))) { const keep = U.prob; U.prob = E.pscDefaultProblem(planState(), p2Mission(keep)); if (!keep) U.prob.effort = 'balanced'; if (keep && !force) { U.prob.effort = keep.effort; U.prob.seed = keep.seed; U.prob.uncertainty = keep.uncertainty; U.prob.constraints = keep.constraints; } }
    if (isPros()) { if (!datum()) { const d = E.pscDefaultProblem(planState(), 'prosecute'); U.prob = { ...d, ...U.prob, datum: d.datum }; } if (U.prob.hvuId && !unit(U.prob.hvuId)) U.prob.hvuId = null; }
    else if (isArea()) { if (!ageom()) { const d = E.pscDefaultProblem(planState(), 'area'); U.prob = { ...d, ...U.prob, area: d.area }; } }
    else if (!bar()) { const h = hvu(); if (h) U.prob.transit = { ...U.prob.transit, ...transitFrom(h) }; }
    else if (!U.prob.line) { const d = E.pscDefaultProblem(planState(), 'barrier'); U.prob = { ...d, ...U.prob, line: d.line }; }
    U.prob.forceIds = U.prob.forceIds.filter(id => unit(id) && id !== U.prob.hvuId);
    validate(); return true;
  }
  // Mission switch (step 1): a fresh problem of that mission from the scenario (effort and seed kept); results of the other mission are dropped.
  function setMission(m) {
    const E = eng(); if (!E || m === p2Mission(U.prob) || U.busy) return;
    const keep = U.prob; U.prob = E.pscDefaultProblem(planState(), m); if (keep) { U.prob.effort = keep.effort; U.prob.seed = keep.seed; }
    U.assess = null; U.res = null; U.saveA = null; U.saveR = null; U.staleA = false; U.staleR = false; U.choice = 'rec'; U.applied = null; U.fitted = false; U.pick = null; U.msg = '';
    changed(); render(); ctx.redraw();
  }
  function validate() { const E = eng(); if (!E || !U.prob) return; try { const v = E.pscValidateProblem(U.prob, planState()); U.warn = v.warnings || []; U.err = v.errors || []; if (isCust() && U.lockOk === undefined) { try { const fid = (U.prob.forceIds || [])[0]; const t = fid ? E.pscValidateProblem({ ...U.prob, tasks: { [fid]: 'hold' } }, planState()).problem : null; U.lockOk = !!(t && t.tasks && t.tasks[fid]); } catch (e2) { U.lockOk = false; } } } catch (e) { U.warn = [String(e.message || e)]; U.err = []; } }
  function changed() { U.touched = true; if (U.assess) U.staleA = true; if (U.res) U.staleR = true; validate(); persist(); }

  // ---------- engine runs ----------
  async function runOp(op) {
    const E = eng(); if (!E || U.busy) return; ensureProblem(false);
    const gen = U.gen; U.touched = true;
    U.busy = op; U.stop = false; U.prog = { phase: op === 'assess' ? 'search' : 'search', done: 0, total: 1, best: null }; render();
    onStatus(op === 'assess' ? 'Planner: assessing the current disposition…' : 'Planner: finding the best disposition…', true);
    const st = planState(), prob = p2Clone(U.prob), t0 = Date.now();
    const onProgress = pr => { if (gen !== U.gen) return; U.prog = pr || U.prog; syncProgress(); };
    let out = null, err = null;
    try {
      if (!E.mock && W.available()) {
        const clean = {}; for (const [k, v] of Object.entries(st)) if (!k.startsWith('_')) clean[k] = v;
        try { out = await W.run(op, clean, prob, { effort: prob.effort }, onProgress); }
        catch (e) { if (!e.fallback) throw e; out = null; }
      }
      if (!out) {
        await new Promise(r => setTimeout(r, 30));
        const o = { onProgress, shouldStop: () => U.stop || gen !== U.gen };
        if (E.pscRunGen) { const g = E.pscRunGen(st, prob, { ...o, assessOnly: op === 'assess' }); let r = g.next(), t = Date.now(); while (!r.done) { if (Date.now() - t > 40) { if (gen === U.gen) syncProgress(); await new Promise(res => setTimeout(res, 0)); t = Date.now(); } r = g.next(); } out = r.value; }
        else out = op === 'assess' ? await E.pscAssess(st, prob, o) : await E.pscOptimise(st, prob, o);
      }
    } catch (e) { err = e; }
    /* the Planner was reset (a scenario loaded, a tour ended) while this ran: drop the outcome */
    if (gen !== U.gen) return;
    U.busy = null; U.prog = null;
    if (err) { const m = err.message === 'cancelled' ? 'Stopped: no result.' : `The planner engine failed: ${err.message || err}`; U.msg = m; onStatus(m, false); if (err.message !== 'cancelled') console.error(err); render(); return; }
    U.partial = U.stop || !!(out && out.stopped); U.sig = fullSig(); U.restored = false;
    if (op === 'assess') { U.assess = out; U.saveA = p2CompactAssessment(out); U.staleA = false; U.msg = ''; onStatus(`Planner: current disposition assessed (${((Date.now() - t0) / 1000).toFixed(1)} s).`, false); }
    else { U.res = out; U.saveR = p2CompactResult(out); U.saveA = null; U.assess = out.current || U.assess; U.staleR = false; U.staleA = false; U.choice = 'rec'; U.applied = null; U.msg = U.stop ? 'Stopped early: the figures come from fewer trials than asked.' : ''; onStatus(`Planner: recommendation ready (${((Date.now() - t0) / 1000).toFixed(1)} s).`, false); }
    if (!U.fitted) { U.fitted = true; fitForce(); }
    render(); ctx.redraw();
  }
  function cancel() { if (!U.busy) return; U.stop = true; W.cancel(); syncProgress(); }

  // ---------- options (compare / decide) ----------
  function options() {
    const R = U.res; if (!R) return [];
    const cur = { key: 'cur', label: 'Current setup', plan: null, a: R.current };
    return [cur, { key: 'rec', label: 'Recommended', plan: R.recommended.plan, a: R.recommended.assessment }, ...(R.alternatives || []).map((x, i) => ({ key: 'alt' + i, label: x.label, plan: x.plan, a: x.assessment }))];
  }
  const chosen = () => options().find(o => o.key === U.choice) || null;
  // What the map and the card show: the chosen option after Optimise, else the current assessment.
  function shown() {
    if (U.viewOn) return U.viewS;
    if (U.res && U.step >= 4) { const o = chosen() || options()[1]; return { plan: o.plan, a: o.a, label: o.label, key: o.key }; }
    if (U.assess && U.step >= 3) return { plan: null, a: U.assess, label: 'Current setup', key: 'cur' };
    return null;
  }

  // ---------- rendering: step body ----------
  const lightWord = l => ({ green: 'Green', amber: 'Amber', red: 'Red' }[l] || '–');
  function lightOf(a) { const p = p2Measure(a).p; return a.light || (p >= 0.9 ? 'green' : p < 0.7 ? 'red' : 'amber'); }
  // Order: figures, headline, why, main remaining risk, then the confidence note (the risk line stays on screen at 1366x768).
  function cardHtml(o) {
    if (isCust()) return cardCustom(o);
    const R = U.res, a = o.a, cur = R ? R.current : null, isRec = o.key === 'rec', L = lightOf(a), M = p2Measure(a), B = bar() && !!a.measure, G = geom(), AR = isArea() && !!a.measure, AG = ageom(), PR = isPros() && !!a.measure;
    const head = isRec ? R.headline : o.key === 'cur' ? currentHeadline(a) : `${o.label}: ${p2PlanDiff(o.plan, R && R.recommended.plan, names, 3, B ? G : AR ? AG : null)}.`;
    const big = isRec && R.reasons ? R.reasons.filter(r => p2Delta(r) >= P2_REASON_MIN) : [], hiddenN = isRec && R.reasons ? R.reasons.length - big.length : 0;
    const why = isRec && big.length ? big.slice(0, 3).map(r => `<li><span class="p2Delta${p2Delta(r) < 0 ? ' p2Neg' : ''}" title="Change in ${p2Esc(M.label.toLowerCase())} this reason is worth">${p2Pts(p2Delta(r))}</span><span>${p2Esc(r.text)}</span></li>`).join('')
        : isRec ? '' : PR ? (a.sectors || []).filter(q => q.escapeShare > 0).sort((x, y) => y.escapeShare - x.escapeShare).slice(0, 3).map(q => `<li><span class="p2Delta">${p2Pct(q.escapeShare)}</span><span>of runs get away to the ${P2_COMPASS16[Math.round(p2Wrap(q.fromDeg + 22.5) / 45) % 8]} (${p2B3(q.fromDeg)}–${p2B3(q.toDeg)})</span></li>`).join('')
        : AR ? (a.cells || []).filter(c => c.missShare > 0).sort((x, y) => y.missShare - x.missShare).slice(0, 3).map(c => `<li><span class="p2Delta">${p2Pct(c.missShare)}</span><span>of the time it stays hidden is in the ${p2PartWords((c.u0 + c.u1) / 2, (c.v0 + c.v1) / 2)} (${p2BoxText(AG, c)})</span></li>`).join('')
        : B ? (a.segments || []).filter(s => s.missShare > 0).sort((x, y) => y.missShare - x.missShare).slice(0, 3).map(s => `<li><span class="p2Delta">${p2Pct(s.missShare)}</span><span>of transits slip through ${p2SegText(G, s.f0, s.f1)} undetected</span></li>`).join('')
        : (a.sectors || []).slice().sort((x, y) => y.attackShare - x.attackShare).slice(0, 3).map(s => `<li><span class="p2Delta">${p2Pct(s.attackShare)}</span><span>of attacks come from ${p2SectorText(s)}${s.text ? ': ' + p2Esc(s.text) : ''}</span></li>`).join('');
    const risks = (isRec && R.residual && R.residual.length ? R.residual : (a.blindspots || [])).slice().sort((x, y) => (y.share || 0) - (x.share || 0)), top = risks[0];
    const fix = top ? (top.kind === 'environment' ? (PR ? '<b>Cannot be closed</b>: accept the risk, add other assets (for example MPA) or start sooner.' : '<b>Cannot be closed</b>: the environment causes it.') : top.fix ? `Fix: ${p2Esc(p2FixShort(top.fix))}${top.kind === 'needs-assets' ? ' (needs more assets)' : ''}` : '<b>Cannot be closed with these assets.</b>') : '';
    const cmp = cur && o.key !== 'cur' ? `<div class="p2Cmp"><span>Current setup</span><span class="p2Nw"><span class="p2Lt p2Lt-${lightOf(cur)}" role="img" aria-label="${lightWord(lightOf(cur))}"></span> <b>${p2Pct(p2Measure(cur).p)}</b></span></div>` : '';
    const second = PR ? `<div class="p2Esc"><span>${p2Esc((a.second && a.second.label) || 'Regained in time').replace(/ \(POSSUB HIGH\)/, '')}</span><b>${p2Pct(a.second && a.second.p)}</b><span class="p2Sub">Escorts all survive ${p2Pct(a.escorts && a.escorts.pAllSurvive)}${a.hvu && Number.isFinite(a.hvu.pSurvive) ? ` · HVU survives ${p2Pct(a.hvu.pSurvive)}` : ''}</span></div>`
      : AR ? `<div class="p2Esc"><span>Mean time to first detection</span><b>${p2Hours(a.second && a.second.hours)}</b><span class="p2Sub">an undetected submarine counts as the full ${p2Hours(a.second && a.second.totH)}</span></div>`
      : B ? `<div class="p2Esc"><span>Submarine killed</span><b>${p2Pct(a.second && a.second.p)}</b>${Number.isFinite(a.escorts && a.escorts.expectedLost) ? `<span class="p2Sub">${a.escorts.expectedLost.toFixed(1)} escorts lost on average</span>` : ''}</div>`
      : `<div class="p2Esc"><span>Escorts all survive</span><b>${p2Pct(a.escorts.pAllSurvive)}</b>${Number.isFinite(a.escorts.expectedLost) ? `<span class="p2Sub">${a.escorts.expectedLost.toFixed(1)} escorts lost on average</span>` : ''}</div>`;
    return `<article class="p2Card" aria-label="Command card: ${p2Esc(o.label)}">
      <div class="p2CardHd"><span class="p2Tag">${p2Esc(o.label)}</span>${(U.staleA && o.key === 'cur' && !R) || (U.staleR && R) ? '<span class="p2Stale">Inputs changed: run again</span>' : ''}</div>
      <div class="p2Figs" id="p2Figs"><div class="p2Main"><div class="p2Lbl">${p2Esc(M.label)}</div><div class="p2Big">${Math.round(M.p * 100)}<small>%</small></div><div class="p2Ci">${p2Range(M.lo, M.hi)} likely range${M.n ? ` · ${M.n} trials (seed ${U.prob.seed || 1})` : ''}</div></div>
        <div class="p2Side"><div class="p2Light p2Lt-${L}"><span class="p2Lt p2Lt-${L}"></span>${lightWord(L)}</div>${cmp}
        ${second}</div></div>
      <p class="p2Head" id="p2HeadL">${p2Esc(head)}</p>
      ${why ? `<h4>${isRec ? 'Why' : PR ? 'Where it gets away' : AR ? 'Where it stays hidden' : B ? 'Where it slips through' : 'Where the risk comes from'}</h4><ol class="p2Why">${why}</ol>` : ''}
      ${top ? `<div id="p2RiskL" class="p2RiskBox"><h4>Main remaining risk</h4><div class="p2Risk p2Risk-${top.kind}"><p><b>${p2Esc(PR && top.sector ? p2EscapeShort(top) : AR && top.box ? p2AreaShort(top) : B && top.segment ? p2GapShort(top, G) : p2BlindShort(top))}</b>${top.provisional ? ' <span class="p2Where">(provisional: from the assessment only; Optimise tests whether it can be closed)</span>' : ''}</p><p>${fix}</p></div></div>` : ''}
      ${isRec && (hiddenN || !big.length) && R.confidence ? `<p class="p2Conf">${big.length ? `${hiddenN} other change${hiddenN === 1 ? '' : 's'} not listed (under ${Math.round(P2_REASON_MIN * 100)} points on their own, or only useful together with the others; see Operator detail). ` : (R.keptCurrent ? '' : 'No single change explains the gain on its own: the changes work together. Operator detail shows each one. ')}${p2Esc(R.confidence)}</p>` : ''}
      <p class="p2Disc">${p2Esc((R && R.disclaimer) || 'All platform, sensor and weapon numbers are generic placeholders: the result shows the method, not real-world tactical advice.')}</p>
    </article>`;
  }
  function currentHeadline(a) { if (isPros() && a.measure) return `As set up now (the doctrine search on the datum), the submarine is killed within the ${p2Hours(U.prob.timeLimitH)} limit in ${p2Pct(a.measure.p)} of simulated runs (${lightWord(lightOf(a)).toLowerCase()}). Optimise to see what would raise it.`; if (isArea() && a.measure) return `As set up now, a submarine in the area is detected within the ${p2Hours(U.prob.durationH)} on task in ${p2Pct(a.measure.p)} of simulated trials (${lightWord(lightOf(a)).toLowerCase()}). Optimise to see what would raise it.`; if (bar() && a.measure) return `As set up now, the submarine is detected before it crosses the line in ${p2Pct(a.measure.p)} of simulated transits (${lightWord(lightOf(a)).toLowerCase()}). Optimise to see what would raise it.`; return `As set up now, the HVU survives ${p2Pct(a.hvu.pSurvive)} of simulated transits (${lightWord(lightOf(a)).toLowerCase()}). Optimise to see what would raise it.`; }
  function stepper() {
    return `<ol class="p2Steps" aria-label="Planner steps">${P2_STEPS.map((s, i) => { const n = i + 1, ok = canGo(n);
      return `<li><button type="button" data-step="${n}" ${n === U.step ? 'aria-current="step"' : ''} ${ok ? '' : 'disabled'} class="${n < U.step ? 'done' : ''}"><span>${n}</span>${n === 2 && isCust() ? 'Objectives' : s}</button></li>`; }).join('')}</ol>`;
  }
  function canGo(n) { if (n <= 2) return true; if (U.prob && isCust() && !(objs().length && (U.prob.threats || []).length && U.prob.forceIds.length && !U.err.length)) return false; if (!U.prob || isCust() ? !U.prob : (isPros() ? !(datum() && U.prob.forceIds.length) : isArea() ? !(ageom() && U.prob.forceIds.length) : bar() ? !(geom() && U.prob.forceIds.length) : !hvu())) return false; if (n <= 4) return true; return !!U.res; }
  const num = (k, label, val, unitTxt, step, min, max, hint) => `<label class="p2F">${label} <span class="ofin"><input type="number" data-k="${k}" value="${val}" step="${step}" min="${min}" max="${max}" aria-label="${p2Esc(label)} (${unitTxt})"> ${unitTxt}</span>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
  function body1() {
    const tk = isCust() ? tplKind() : null, legacy = U.prob && !isCust() ? p2Mission(U.prob) : null, TT = { screen: 'Screen an HVU', barrier: 'Barrier', area: 'Area search', prosecute: 'Prosecute a datum' };
    return `<p class="p2Intro">The Planner takes the scenario you built and recommends what each unit should do and how its sonar should be set, for <b>your objectives in your order</b>: protect the HVU first, hold a line, search a box, regain a datum, kill, limit losses. It shows <b>why</b>, and the blind spots that stay.</p>
      <fieldset class="p2Mis"><legend>Start from a template</legend><div class="p2Tpls">
        ${P2_TEMPLATES.map(([k, t, h]) => `<button type="button" class="p2Tpl" data-tpl="${k}" aria-pressed="${isCust() && (k === 'blank' ? !tk : tk === k)}"><b>${t}</b><span class="hint">${h}</span></button>`).join('')}</div>
        <p class="hint">A template only fills in the objectives and the threat: change anything in step 2 and it stays your own mission. Several objectives and up to three submarines can be combined.</p>
        ${isCust() ? `<p class="p2Now" id="p2Now">Now: <b>${p2Esc(U.prob.name || (tk ? `Custom (from ${TT[tk] || tk})` : 'Custom'))}</b> · ${objs().length} objective${objs().length === 1 ? '' : 's'}, ${(U.prob.threats || []).length} threat${(U.prob.threats || []).length === 1 ? '' : 's'}</p>` : legacy ? `<p class="p2Now">Saved with the older <b>${TT[legacy]}</b> mission: it still runs as saved. Pick a template to edit it as objectives.</p>` : ''}
      </fieldset>
      <p class="hint"><button type="button" class="p2Link" id="p2Tour">Take the "Plan a screen" tour</button> (about 3 minutes; works on a copy of your scenario).</p>`;
  }
  const effortHtml = P => `<div class="p2Grp"><h4>Effort</h4><div class="p2Radio" role="radiogroup" aria-label="Effort">${Object.entries(P2_EFFORT).map(([k, v]) => `<label><input type="radio" name="p2Effort" value="${k}" ${P.effort === k ? 'checked' : ''}> ${v}</label>`).join('')}</div>
        <div class="p2SeedRow"><label class="p2F">Seed <input type="number" data-k="seed" value="${P.seed || 1}" step="1" min="1" aria-label="Random seed"></label><button type="button" id="p2Seed" title="Another set of random draws: shows how much the result varies">New seed</button></div></div>`;
  const slider = (k, label, v, min, max, step, u, plain) => `<label class="p2Sl">${label} <span class="p2SlRow"><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${p2Esc(label)}"><output>± ${v} ${u}</output></span><span class="hint">${plain}</span></label>`;
  function body2Barrier() {
    const P = U.prob, C = P.constraints, Q = P.uncertainty || {}, T = P.threat || {}, G = geom(), kindW = { surface: 'ship', helicopter: 'helicopter', fixedwing: 'aircraft' };
    const patSel = p => `<select data-pat="${p2Esc(p.id)}" aria-label="Patrol pattern for ${p2Esc(p.name)}"><option value="">patrol: planner chooses</option>${[['station', 'station on the line'], ['racetrack', 'racetrack along a segment'], ['sprint-drift', 'sprint and drift']].map(([k, t]) => `<option value="${k}" ${(P.patterns || {})[p.id] === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const force = forceChoices().map(p => `<div class="p2Unit"><label><input type="checkbox" data-force="${p2Esc(p.id)}" ${P.forceIds.includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)} <span class="hint">${kindW[p.kind] || p.kind}${p.sonar ? ', has sonar' : ''}</span></label>${p.kind === 'surface' && P.forceIds.includes(p.id) ? ' ' + patSel(p) : ''}</div>`).join('') || '<div class="hint">No blue warships or aircraft: add them in the Scenario tab.</div>';
    const pickTxt = U.pick === 'a' ? 'Click point A on the map…' : U.pick === 'b' ? 'Now click point B…' : 'Pick the line on the map';
    const sideOpt = (v, t) => `<option value="${v}" ${T.from === v ? 'selected' : ''}>${t}</option>`;
    return `<div class="p2Grp"><h4>Barrier line</h4>
        ${G ? `<div class="hint" id="p2LineTxt">A <b>${p2XYText(G.a)}</b> to B <b>${p2XYText(G.b)}</b>: <b>${(G.L / P2_NM).toFixed(1)} nm</b> long${P.line.source === 'map' ? ' (the water gap between the land on the map)' : P.line.source === 'auto' ? ' (proposed from the scenario: across the force, square to the submarine)' : ''}.</div>` : ''}
        <div class="btnrow"><button type="button" id="p2PickLine" aria-pressed="${!!U.pick}" title="Click two points on the map: A, then B">${pickTxt}</button><button type="button" id="p2LineAuto" title="Propose a line from the scenario: across the force, square to the submarine; clipped to a gap between land when the seabed shows one">From the scenario</button></div></div>
      <div class="p2Grp"><h4>Who</h4><div class="p2Force" role="group" aria-label="Force units">${force}</div>
        <div class="hint">Each ship gets a patrol on the line: a station, a racetrack along a segment, or sprint and drift (fast, deaf legs and slow, listening drifts). Leave "planner chooses" to let the Planner pick.</div></div>
      <div class="p2Grp"><h4>Threat</h4>
        <label class="p2F">Coming from <select data-sel="threat.from">${G ? sideOpt('right', `the ${p2Compass(G.nBrg)} side`) + sideOpt('left', `the ${p2Compass(G.nBrg + 180)} side`) : ''}${sideOpt('either', 'either side')}</select></label>
        <div class="ofGrid">${num('threat.speedKn.0', 'Speed from', T.speedKn[0], 'kn', 1, 1, 20)}${num('threat.speedKn.1', 'to', T.speedKn[1], 'kn', 1, 1, 20)}${num('threat.depthM.0', 'Depth from', T.depthM[0], 'm', 10, 20, 400)}${num('threat.depthM.1', 'to', T.depthM[1], 'm', 10, 20, 400)}</div>
        <div class="hint">${p2Esc((T.classes || []).map(c => /Nuclear/.test(c) ? 'nuclear' : /Diesel/.test(c) ? 'diesel-electric' : 'generic').join(', '))} submarine from the scenario's red units; each simulated transit draws its speed, depth and crossing point within these ranges.</div></div>
      <div class="p2Grp"><h4>Constraints</h4>
        <div class="p2Radio" role="radiogroup" aria-label="Emission control"><label><input type="radio" name="p2Emcon" value="active-allowed" ${C.emcon !== 'passive' ? 'checked' : ''}> Active sonar allowed</label><label><input type="radio" name="p2Emcon" value="passive" ${C.emcon === 'passive' ? 'checked' : ''}> Passive only (EMCON)</label></div>
        <div class="ofGrid">${num('constraints.minSepNm', 'Min separation', C.minSepNm, 'nm', 0.5, 0.5, 15)}${num('constraints.maxOffNm', 'Max off the line', C.maxOffNm, 'nm', 1, 0, 20)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.helo.available" ${C.helo && C.helo.available ? 'checked' : ''}> Helicopters available</label>
        ${num('constraints.helo.maxAirborne', 'Airborne at once', (C.helo && C.helo.maxAirborne) || 0, '', 1, 0, 4)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.buoys.available" ${C.buoys && C.buoys.available ? 'checked' : ''}> Sonobuoys available</label>
        ${num('constraints.buoys.max', 'Buoys at most', (C.buoys && C.buoys.max) || 0, '', 1, 0, 16)}</div></div>
      <div class="p2Grp"><h4>How sure are we?</h4><div class="hint">Every simulated transit draws these at random within the range you set, so the result includes the risk you cannot control.</div>
        ${slider('uncertainty.layerDepthM', 'Layer depth', Q.layerDepthM || 0, 0, 60, 5, 'm', 'How far the sonic layer may be above or below the forecast.')}
        ${slider('uncertainty.frontNm', 'Front position', Q.frontNm || 0, 0, 10, 1, 'nm', 'How far a front or eddy may be from where the map shows it.')}
        ${slider('uncertainty.seaState', 'Sea state', Q.seaState || 0, 0, 3, 1, '', 'Rougher sea is noisier and hides the submarine.')}
        <label class="p2F">Where it crosses <select data-sel="uncertainty.crossSpread"><option value="narrow" ${Q.crossSpread === 'narrow' ? 'selected' : ''}>Middle half of the line</option><option value="wide" ${Q.crossSpread !== 'narrow' ? 'selected' : ''}>Anywhere along the line</option></select></label></div>
      ${effortHtml(P)}
      ${U.warn.length ? `<div class="p2Warn">${U.warn.map(p2Esc).join('<br>')}</div>` : ''}`;
  }
  function body2Area() {
    const P = U.prob, C = P.constraints, Q = P.uncertainty || {}, T = P.threat || {}, G = ageom(), kindW = { surface: 'ship', helicopter: 'helicopter', fixedwing: 'aircraft' };
    const patSel = p => `<select data-pat="${p2Esc(p.id)}" aria-label="Search pattern for ${p2Esc(p.name)}"><option value="">pattern: planner chooses</option>${[['sector', 'sector patrol'], ['creeping', 'creeping line'], ['random', 'random-walk station']].map(([k, t]) => `<option value="${k}" ${(P.patterns || {})[p.id] === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const force = forceChoices().map(p => `<div class="p2Unit"><label><input type="checkbox" data-force="${p2Esc(p.id)}" ${P.forceIds.includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)} <span class="hint">${kindW[p.kind] || p.kind}${p.sonar ? ', has sonar' : ''}</span></label>${p.kind === 'surface' && P.forceIds.includes(p.id) ? ' ' + patSel(p) : ''}</div>`).join('') || '<div class="hint">No blue warships or aircraft: add them in the Scenario tab.</div>';
    const pickTxt = U.pick === 'a' ? 'Click one corner on the map…' : U.pick === 'b' ? 'Now click the opposite corner…' : 'Pick the box on the map';
    const behOpt = (v, t) => `<option value="${v}" ${T.behaviour === v ? 'selected' : ''}>${t}</option>`;
    return `<div class="p2Grp"><h4>Search area</h4>
        ${G ? `<div class="hint" id="p2AreaTxt">Box <b>${(G.W / P2_NM).toFixed(1)} × ${(G.H / P2_NM).toFixed(1)} nm</b>, south-west corner <b>${p2XYText({ x: G.x0, y: G.y0 })}</b>${P.area.source === 'auto' ? ' (proposed from the scenario: around the force and the submarine)' : ''}; ${G.nx} × ${G.ny} cells for the blind-spot map.</div>` : ''}
        <div class="btnrow"><button type="button" id="p2PickArea" aria-pressed="${!!U.pick}" title="Click two opposite corners of the box on the map">${pickTxt}</button><button type="button" id="p2AreaAuto" title="Propose a box from the scenario: around the force and the submarine">From the scenario</button></div>
        ${num('durationH', 'Time on task', P.durationH, 'h', 0.5, 1, 12, 'how long the force searches; the figure is detection within this time')}</div>
      <div class="p2Grp"><h4>Who</h4><div class="p2Force" role="group" aria-label="Force units">${force}</div>
        <div class="hint">Each ship gets a search pattern in its part of the area: a sector patrol (a loop round its sub-area), a creeping line (parallel legs across it) or a random-walk station (slow, quiet, unpredictable). Leave "planner chooses" to let the Planner pick.</div></div>
      <div class="p2Grp"><h4>Threat</h4>
        <label class="p2F">What it does <select data-sel="threat.behaviour">${behOpt('loiter', 'Loiters in the area')}${behOpt('transit', 'Transits through the area')}${behOpt('either', 'Either (half each)')}</select></label>
        <div class="ofGrid">${num('threat.speedKn.0', 'Speed from', T.speedKn[0], 'kn', 1, 1, 20)}${num('threat.speedKn.1', 'to', T.speedKn[1], 'kn', 1, 1, 20)}${num('threat.depthM.0', 'Depth from', T.depthM[0], 'm', 10, 20, 400)}${num('threat.depthM.1', 'to', T.depthM[1], 'm', 10, 20, 400)}</div>
        <div class="hint">${p2Esc((T.classes || []).map(c => /Nuclear/.test(c) ? 'nuclear' : /Diesel/.test(c) ? 'diesel-electric' : 'generic').join(', '))} submarine from the scenario's red units; each simulated trial draws where it is, its speed and its depth within these ranges.</div></div>
      <div class="p2Grp"><h4>Constraints</h4>
        <div class="p2Radio" role="radiogroup" aria-label="Emission control"><label><input type="radio" name="p2Emcon" value="active-allowed" ${C.emcon !== 'passive' ? 'checked' : ''}> Active sonar allowed</label><label><input type="radio" name="p2Emcon" value="passive" ${C.emcon === 'passive' ? 'checked' : ''}> Passive only (EMCON)</label></div>
        <div class="ofGrid">${num('constraints.minSepNm', 'Min separation', C.minSepNm, 'nm', 0.5, 0.5, 20)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.helo.available" ${C.helo && C.helo.available ? 'checked' : ''}> Helicopters available</label>
        ${num('constraints.helo.maxAirborne', 'Airborne at once', (C.helo && C.helo.maxAirborne) || 0, '', 1, 0, 4)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.buoys.available" ${C.buoys && C.buoys.available ? 'checked' : ''}> Sonobuoys available</label>
        ${num('constraints.buoys.max', 'Buoys at most', (C.buoys && C.buoys.max) || 0, '', 1, 0, 32)}</div></div>
      <div class="p2Grp"><h4>How sure are we?</h4><div class="hint">Every simulated trial draws these at random within the range you set, so the result includes the risk you cannot control.</div>
        ${slider('uncertainty.layerDepthM', 'Layer depth', Q.layerDepthM || 0, 0, 60, 5, 'm', 'How far the sonic layer may be above or below the forecast.')}
        ${slider('uncertainty.frontNm', 'Front position', Q.frontNm || 0, 0, 10, 1, 'nm', 'How far a front or eddy may be from where the map shows it.')}
        ${slider('uncertainty.seaState', 'Sea state', Q.seaState || 0, 0, 3, 1, '', 'Rougher sea is noisier and hides the submarine.')}</div>
      ${effortHtml(P)}
      ${U.warn.length ? `<div class="p2Warn">${U.warn.map(p2Esc).join('<br>')}</div>` : ''}`;
  }
  function body2Pros() {
    const P = U.prob, C = P.constraints, Q = P.uncertainty || {}, T = P.threat || {}, D = datum(), kindW = { surface: 'ship', helicopter: 'helicopter', fixedwing: 'aircraft' }, hv = P.hvuId;
    const roleSel = p => `<select data-role="${p2Esc(p.id)}" aria-label="Role for ${p2Esc(p.name)}"><option value="">role: planner chooses</option>${[['lead', 'search lead'], ['support', 'search support'], ...(hv ? [['screen', 'screen the HVU']] : [])].map(([k, t]) => `<option value="${k}" ${(P.roles || {})[p.id] === k ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const force = forceChoices().map(p => `<div class="p2Unit"><label><input type="checkbox" data-force="${p2Esc(p.id)}" ${P.forceIds.includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)} <span class="hint">${kindW[p.kind] || p.kind}${p.sonar ? ', has sonar' : ''}</span></label>${p.kind === 'surface' && P.forceIds.includes(p.id) ? ' ' + roleSel(p) : ''}</div>`).join('') || '<div class="hint">No blue warships or aircraft: add them in the Scenario tab.</div>';
    const hvOpts = `<option value="" ${hv ? '' : 'selected'}>None</option>` + hvuChoices().map(p => `<option value="${p2Esc(p.id)}" ${p.id === hv ? 'selected' : ''}>${p2Esc(p.name)}</option>`).join('');
    const opt = (path, cur, list) => `<select data-sel="${path}">${list.map(([v, t]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    return `<div class="p2Grp"><h4>Datum</h4>
        ${D ? `<div class="hint" id="p2DatumTxt">Datum <b>${p2XYText(D)}</b>${D.source === 'scenario' ? ' (the red submarine in the Scenario)' : ''}; furthest-on at 6 kn <b>${p2FurthestOn(D, 6).toFixed(1)} nm</b>.</div>` : ''}
        <div class="btnrow"><button type="button" id="p2PickDatum" aria-pressed="${!!U.pick}" title="Click the datum on the map">${U.pick ? 'Click the datum on the map…' : 'Pick the datum on the map'}</button><button type="button" id="p2DatumAuto" title="Put the datum on the red submarine of the scenario">From the scenario</button></div>
        <div class="ofGrid">${num('datum.timeLateMin', 'Time late', D ? D.timeLateMin : 30, 'min', 5, 0, 720)}${num('datum.errorNm', 'Error radius', D ? D.errorNm : 3, 'nm', 0.5, 0.2, 30)}
        <label class="p2F">Last known course <span class="ofin"><input type="number" data-k="datum.courseDeg" value="${D && Number.isFinite(D.courseDeg) ? D.courseDeg : ''}" step="5" min="0" max="359" placeholder="unknown" aria-label="Last known course (degrees, blank = unknown)"> °</span><span class="hint">blank = unknown</span></label></div></div>
      <div class="p2Grp"><h4>Who</h4>
        <label class="p2F">HVU (optional) <select id="p2PrHvu">${hvOpts}</select></label>
        <div class="p2Force" role="group" aria-label="Force units">${force}</div>
        <div class="hint">Each ship gets a role: search lead, search support${hv ? ' or screen the HVU' : ''}. Leave "planner chooses" to let the Planner pick.</div>
        <div class="ofGrid">${num('timeLimitH', 'Time limit', P.timeLimitH, 'h', 0.5, 0.5, 12)}${num('reacqMin', 'Regain within', P.reacqMin, 'min', 10, 10, 600)}</div></div>
      <div class="p2Grp"><h4>Threat</h4>
        <label class="p2F">Likely evasion ${opt('threat.evasion', T.evasion, [['mixed', 'Any (mixed)'], ['quiet', 'Quiet (3–5 kn, 80–150 m)'], ['deep', 'Deep (5–8 kn, 200–280 m)'], ['fast', 'Fast (10–14 kn, 60–120 m)']])}</label>
        <label class="p2F">Threat aims to ${opt('threat.intent', T.intent, [['escape', 'Escape'], ...(hv ? [['attack', 'Attack the HVU']] : []), ['mixed', 'Either']])}</label>
        ${num('threat.escapeNm', 'Escape ring', T.escapeNm, 'nm', 1, 3, 60, 'a run ends when the boat is outside it')}
        <div class="hint">${p2Esc((T.classes || []).map(c => /Nuclear/.test(c) ? 'nuclear' : /Diesel/.test(c) ? 'diesel-electric' : 'generic').join(', '))} submarine from the scenario's red units.</div></div>
      <div class="p2Grp"><h4>Constraints</h4>
        <div class="p2Radio" role="radiogroup" aria-label="Emission control"><label><input type="radio" name="p2Emcon" value="active-allowed" ${C.emcon !== 'passive' ? 'checked' : ''}> Active sonar allowed</label><label><input type="radio" name="p2Emcon" value="passive" ${C.emcon === 'passive' ? 'checked' : ''}> Passive only (EMCON)</label></div>
        <div class="ofGrid"><label class="p2Chk"><input type="checkbox" data-b="constraints.helo.available" ${C.helo && C.helo.available ? 'checked' : ''}> Helicopters available</label>
        ${num('constraints.helo.maxAirborne', 'Airborne at once', (C.helo && C.helo.maxAirborne) || 0, '', 1, 0, 4)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.buoys.available" ${C.buoys && C.buoys.available ? 'checked' : ''}> Sonobuoys available</label>
        ${num('constraints.buoys.max', 'Buoys at most', (C.buoys && C.buoys.max) || 0, '', 1, 0, 32)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.weapons.ships" ${C.weapons && C.weapons.ships ? 'checked' : ''}> Ship torpedoes</label>
        <label class="p2Chk"><input type="checkbox" data-b="constraints.weapons.helos" ${C.weapons && C.weapons.helos ? 'checked' : ''}> Helicopter torpedoes</label>
        ${num('constraints.minSepNm', 'Min separation', C.minSepNm, 'nm', 0.5, 0.2, 10)}${hv ? num('constraints.minStandoffNm', 'HVU standoff', C.minStandoffNm, 'nm', 1, 0, 40) : ''}</div>
        <label class="p2F">Weapon release ${opt('constraints.attack', C.attack, [['planner', 'Planner chooses'], ['probable', 'at POSSUB HIGH'], ['certain', 'at PROBSUB']])}</label></div>
      <div class="p2Grp"><h4>How sure are we?</h4><div class="hint">Every simulated run draws these at random within the range you set, so the result includes the risk you cannot control.</div>
        ${slider('uncertainty.layerDepthM', 'Layer depth', Q.layerDepthM || 0, 0, 60, 5, 'm', 'How far the sonic layer may be above or below the forecast.')}
        ${slider('uncertainty.frontNm', 'Front position', Q.frontNm || 0, 0, 10, 1, 'nm', 'How far a front or eddy may be from where the map shows it.')}
        ${slider('uncertainty.seaState', 'Sea state', Q.seaState || 0, 0, 3, 1, '', 'Rougher sea is noisier and hides the submarine.')}
        <label class="p2F">Escape heading ${opt('uncertainty.spread', Q.spread, [['wide', 'Wide spread'], ['narrow', 'Narrow spread']])}</label></div>
      ${effortHtml(P)}
      ${U.warn.length ? `<div class="p2Warn">${U.warn.map(p2Esc).join('<br>')}</div>` : ''}`;
  }
  function body2() {
    if (isCust()) return body2Custom();
    if (isPros()) return body2Pros();
    if (isArea()) return body2Area();
    if (bar()) return body2Barrier();
    const P = U.prob, h = hvu(), C = P.constraints, Q = P.uncertainty || {};
    const hv = hvuChoices().map(p => `<option value="${p2Esc(p.id)}" ${p.id === P.hvuId ? 'selected' : ''}>${p2Esc(p.name)}</option>`).join('');
    const kindW = { surface: 'ship', helicopter: 'helicopter', buoy: 'buoy', fixedwing: 'aircraft' };
    const force = forceChoices().map(p => `<label class="p2Unit"><input type="checkbox" data-force="${p2Esc(p.id)}" ${P.forceIds.includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)} <span class="hint">${kindW[p.kind] || p.kind}${p.sonar ? ', has sonar' : ''}</span></label>`).join('') || '<div class="hint">No other blue units: add escorts in the Scenario tab.</div>';
    const T = P.threat || {}, thr = `${T.count || 1} submarine${(T.count || 1) === 1 ? '' : 's'} (${(T.classes || []).map(c => /Nuclear/.test(c) ? 'nuclear' : /Diesel/.test(c) ? 'diesel-electric' : 'generic').join(', ')}), from ${T.from === 'any' || !T.from ? 'any direction' : `${T.from.sectorDeg[0]}–${T.from.sectorDeg[1]}° relative`}`;
    const sl = (k, label, v, min, max, step, u, plain) => `<label class="p2Sl">${label} <span class="p2SlRow"><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}" aria-label="${p2Esc(label)}"><output>± ${v} ${u}</output></span><span class="hint">${plain}</span></label>`;
    return `<div class="p2Grp"><h4>Who</h4>
        ${hv ? `<label class="p2F">High-value unit (HVU) <select id="p2Hvu">${hv}</select></label>` : '<div class="p2Warn">No blue surface ship to protect: add one in the Scenario tab.</div>'}
        ${h ? `<div class="hint">Transit read from ${p2Esc(h.name)}: course <b>${String(P.transit.courseDeg).padStart(3, '0')}°</b>, speed <b>${P.transit.speedKn} kn</b> (change them in the Scenario tab).</div>` : ''}
        ${num('transit.durationH', 'Transit to plan', P.transit.durationH, 'h', 0.5, 1, 12)}
        <div class="p2Force" role="group" aria-label="Force units">${force}</div>
        <div class="hint">Threat (from the scenario's red units): ${p2Esc(thr)}.</div></div>
      <div class="p2Grp"><h4>Constraints</h4>
        <div class="p2Radio" role="radiogroup" aria-label="Emission control"><label><input type="radio" name="p2Emcon" value="active-allowed" ${C.emcon !== 'passive' ? 'checked' : ''}> Active sonar allowed</label><label><input type="radio" name="p2Emcon" value="passive" ${C.emcon === 'passive' ? 'checked' : ''}> Passive only (EMCON)</label></div>
        <div class="ofGrid">${num('constraints.minSepNm', 'Min separation', C.minSepNm, 'nm', 0.5, 0.5, 10)}${num('constraints.maxStationNm', 'Max station', C.maxStationNm, 'nm', 1, 2, 30)}${num('constraints.torpedoDefenceNm', 'Mutual support within', C.torpedoDefenceNm, 'nm', 0.5, 0.5, 10)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.helo.available" ${C.helo && C.helo.available ? 'checked' : ''}> Helicopters available</label>
        ${num('constraints.helo.maxAirborne', 'Airborne at once', (C.helo && C.helo.maxAirborne) || 1, '', 1, 0, 4)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.buoys.available" ${C.buoys && C.buoys.available ? 'checked' : ''}> Sonobuoys available</label></div></div>
      <div class="p2Grp"><h4>How sure are we?</h4><div class="hint">Every simulated transit draws these at random within the range you set, so the result includes the risk you cannot control.</div>
        ${sl('uncertainty.layerDepthM', 'Layer depth', Q.layerDepthM || 0, 0, 60, 5, 'm', 'How far the sonic layer may be above or below the forecast.')}
        ${sl('uncertainty.frontNm', 'Front position', Q.frontNm || 0, 0, 10, 1, 'nm', 'How far a front or eddy may be from where the map shows it.')}
        ${sl('uncertainty.seaState', 'Sea state', Q.seaState || 0, 0, 3, 1, '', 'Rougher sea is noisier and hides the submarine.')}
        <label class="p2F">Where the submarine starts <select data-sel="uncertainty.threatStartSpread"><option value="narrow" ${Q.threatStartSpread === 'narrow' ? 'selected' : ''}>Near the expected position</option><option value="wide" ${Q.threatStartSpread !== 'narrow' ? 'selected' : ''}>Anywhere around the route</option></select></label></div>
      <div class="p2Grp"><h4>Effort</h4><div class="p2Radio" role="radiogroup" aria-label="Effort">${Object.entries(P2_EFFORT).map(([k, v]) => `<label><input type="radio" name="p2Effort" value="${k}" ${P.effort === k ? 'checked' : ''}> ${v}</label>`).join('')}</div>
        <div class="p2SeedRow"><label class="p2F">Seed <input type="number" data-k="seed" value="${P.seed || 1}" step="1" min="1" aria-label="Random seed"></label><button type="button" id="p2Seed" title="Another set of random draws: shows how much the result varies">New seed</button></div></div>
      ${U.warn.length ? `<div class="p2Warn">${U.warn.map(p2Esc).join('<br>')}</div>` : ''}`;
  }
  function progressHtml() {
    const g = U.prog || {}, f = g.total ? Math.min(1, (g.done || 0) / g.total) : 0, best = Number.isFinite(g.best) ? g.best : g.best && Number.isFinite(g.best.pSurvive) ? g.best.pSurvive : null;
    return `<div class="p2Prog" role="status"><div class="plnTrack"><div class="plnFill" id="p2Fill" style="width:${(f * 100).toFixed(0)}%"></div></div>
      <div class="p2Stage" id="p2Stage">${p2Esc(p2PhaseText(g.phase))}${g.total ? ` · ${g.done || 0} / ${g.total}` : ''}${best !== null ? ` · best so far ${p2Pct(best)}` : ''}${U.stop ? ' · stopping…' : ''}</div>
      <button type="button" id="p2Cancel" ${U.stop ? 'disabled' : ''}>Cancel</button></div>`;
  }
  function body3() {
    if (U.busy === 'assess' && isCust()) return `<p>Running the current setup through many simulated runs against your threats…</p>${progressHtml()}`;
    if (U.busy === 'assess') return `<p>Running the current ${isPros() ? 'prosecution' : isArea() ? 'search' : bar() ? 'barrier' : 'disposition'} through many simulated ${isArea() ? 'trials' : 'transits'}…</p>${progressHtml()}`;
    const btn = `<button type="button" id="p2Assess" class="${U.assess ? '' : 'plnPrimary'}">${U.assess ? 'Assess again' : 'Assess current setup'}</button>`;
    if (!U.assess && isCust()) return `<p>See how the force fares <b>as you placed it</b>: a figure for each objective, in your order, and where the risk comes from.</p><div class="btnrow">${btn}</div>`;
    if (!U.assess && isPros()) return `<p>See how the force fares with <b>today's doctrine</b>: the search and attack unit and the helicopter search the datum. How often the submarine is killed in time, how often contact is regained, and which way it gets away.</p><div class="btnrow">${btn}</div>`;
    if (!U.assess && isArea()) return `<p>See how the force fares <b>as you placed it</b> in the Scenario tab: how often a submarine in the area is detected within the time on task, how long that takes, and where it stays hidden.</p><div class="btnrow">${btn}</div>`;
    if (!U.assess) return bar() ? `<p>See how the force fares <b>as you placed it</b> in the Scenario tab: how often a transiting submarine is detected before it crosses the line, where it slips through, and the gaps.</p><div class="btnrow">${btn}</div>` : `<p>See how the force fares <b>as you placed it</b> in the Scenario tab: the HVU's survival, where attacks come from, and the blind spots.</p><div class="btnrow">${btn}</div>`;
    return cardHtml({ key: 'cur', label: 'Current setup', a: U.assess }) + `<div class="btnrow">${btn}${opToggle()}</div>`;
  }
  function body4() {
    if (U.busy === 'optimise' && isCust()) return `<p>Trying tasks for each unit (screen stations, line patrols, search patterns, datum searches), sensor depths and modes, helicopter dips and buoys against your threats…</p>${progressHtml()}`;
    if (U.busy === 'optimise') return `<p>${isPros() ? 'Trying search patterns about the datum, roles, sensor depths, modes, helicopter dips, a sonobuoy ring and the release rule against many escaping submarines…' : isArea() ? 'Trying search patterns, sub-areas, sensor depths, modes, helicopter dips and a sonobuoy field against many submarines in the area…' : bar() ? 'Trying patrols, sensor depths, modes, a helicopter dip line and a buoy line against many submarine transits…' : 'Trying dispositions, sensor depths and modes against many submarine approaches…'}</p>${progressHtml()}`;
    const btn = `<button type="button" id="p2Opt" class="${U.res ? '' : 'plnPrimary'}">${U.res ? 'Optimise again' : 'Find the best disposition'}</button>`;
    if (!U.res && isCust()) return `<p>The planner gives each unit a task for one of your objectives, tries sensor depths, modes, helicopter dips and buoys within your constraints, compares plans on objective 1 first (then 2, 3…), confirms the best with more runs and measures <b>why</b> each change matters.</p><div class="btnrow">${btn}</div>`;
    if (!U.res) return `<p>The planner searches ${isPros() ? 'planned search patterns about the datum (expanding square, sector search, a ring on the furthest-on circle), roles, sensor depths and modes, the helicopter\'s dips, a sonobuoy ring and the weapon release rule' : isArea() ? 'search patterns for each ship (sector, creeping line, random-walk station) and their sub-areas, sensor depths, modes, the helicopter\'s dips and a sonobuoy field' : bar() ? 'patrols on the line (station, racetrack, sprint and drift), sensor depths, modes, the helicopter dip line and a sonobuoy line' : 'stations, sensor depths, modes and helicopter use'} within your constraints, then confirms the best with more runs and measures <b>why</b> each change matters.</p><div class="btnrow">${btn}</div>`;
    const o = options()[1];
    return cardHtml(o) + `<div class="btnrow">${btn}${opToggle()}</div>`;
  }
  function body5() {
    const O = options(), G = bar() ? geom() : isArea() ? ageom() : null, AR = isArea(), PR = isPros();
    return `<p class="hint">Pick the option to brief and apply. The map shows the one you pick.</p><div class="p2Cols" role="radiogroup" aria-label="Options">${O.map(o => { const L = lightOf(o.a), M = p2Measure(o.a);
      return `<button type="button" role="radio" class="p2Col" data-opt="${o.key}" aria-checked="${o.key === U.choice}"><span class="p2ColHd">${p2Esc(o.label)}</span>
        <span class="p2ColBig">${p2Pct(M.p)}</span><span class="p2Ci">${p2Range(M.lo, M.hi)}${M.n ? ` · ${M.n} trials` : ''}</span>
        <span class="p2Light p2Lt-${L}"><span class="p2Lt p2Lt-${L}"></span>${lightWord(L)}</span>
        <span class="p2ColEsc">${isCust() ? (() => { const r = p2ObjRows(U.res, o.a, o.key, U.prob, names); return r[1] ? `${p2Esc(r[1].label)} ${p2ObjValue(r[1])}` : ''; })() : PR ? `Regained ${p2Pct(o.a.second && o.a.second.p)}` : AR ? `First detection ${p2Hours(o.a.second && o.a.second.hours)}` : G ? `Killed ${p2Pct(o.a.second && o.a.second.p)}` : `Escorts ${p2Pct(o.a.escorts.pAllSurvive)}`}</span>
        <span class="p2ColDiff">${p2Esc(o.key === 'cur' ? 'As placed in the Scenario' : o.key === 'rec' ? 'Change: ' + p2PlanDiff(o.plan, curPlan(), names, 3, G).replace('No change from the reference', 'none, same as your setup') : p2PlanDiff(o.plan, U.res.recommended.plan, names, 2, G))}</span></button>`; }).join('')}</div>${opToggle()}`;
  }
  function body6() {
    const o = chosen() || options()[1], can = !!o.plan, M = p2Measure(o.a);
    return `<div class="p2Decide"><div class="p2Sum"><span class="p2Tag">${p2Esc(o.label)}</span> ${isCust() ? p2ObjRows(U.res, o.a, o.key, U.prob, names).map((r, i) => `${i + 1}. ${p2Esc(r.label)} <b>${p2ObjValue(r)}</b>`).join(' · ') : `${isPros() ? 'Killed in time' : isArea() ? 'Detected' : bar() ? 'Detected first' : 'HVU'} <b>${p2Pct(M.p)}</b> <span class="p2Ci">${p2Range(M.lo, M.hi)}</span> · ${isPros() ? `regained <b>${p2Pct(o.a.second && o.a.second.p)}</b>` : isArea() ? `first detection <b>${p2Hours(o.a.second && o.a.second.hours)}</b> on average` : bar() ? `killed <b>${p2Pct(o.a.second && o.a.second.p)}</b>` : `escorts <b>${p2Pct(o.a.escorts.pAllSurvive)}</b>`}`}</div>
      <div class="p2Act"><button type="button" id="p2Apply" class="plnPrimary" ${can && !U.applied ? '' : 'disabled'} title="${isPros() ? 'Put the ships on their search patterns, set their sonars, plan the helicopter and lay the buoy ring in the Scenario (undoable)' : isArea() ? 'Put the ships on their search patterns, set their sonars, plan the helicopter\'s dips and lay the buoy field in the Scenario (undoable)' : bar() ? 'Put the ships on their patrols, set their sonars, plan the helicopter and lay the buoys in the Scenario (undoable)' : 'Move the units to their stations and set their sonars in the Scenario (undoable)'}">Apply to scenario</button><button type="button" id="p2Undo" ${U.undo ? '' : 'disabled'}>Undo apply</button></div>
      ${can ? '' : '<div class="hint">Nothing to apply: this keeps the units as they are.</div>'}
      <div class="p2Act"><button type="button" id="p2Play" title="Run the scenario as a living engagement with this option applied (applies it first if you have not)">Play it out in Engagement</button></div>
      <div class="p2Act"><button type="button" id="p2BriefMd" title="The brief as a Markdown text file">Export brief (.md)</button><button type="button" id="p2BriefHtml" title="The brief as a page to print or save as PDF">Printable brief (.html)</button></div>
      ${U.applied ? `<div class="p2Ok" role="status">${p2Esc(U.applied)}</div>` : ''}</div>`;
  }
  const opToggle = () => `<button type="button" id="p2Op" aria-pressed="${U.operator}" title="Tables of sectors, units, blind spots, constraint costs, sensitivity, alternatives and trials below the map">Operator detail</button>`;
  function render() {
    const box = $('p2Panel'); if (!box) return;
    const E = eng();
    if (!E) { box.innerHTML = `${stepper()}<div class="p2Warn">The planner engine is not in this build.</div>`; renderDetail(); return; }
    ensureProblem(false);
    const bodies = [body1, body2, body3, body4, body5, body6], n = U.step;
    box.innerHTML = `${stepper()}<div class="p2Body" id="p2Body"><h3 class="p2H">${n}. ${['Mission', isCust() ? 'Objectives & threat' : isPros() ? 'Datum, forces & constraints' : isArea() ? 'Area, forces & constraints' : bar() ? 'Barrier, forces & constraints' : 'Forces & constraints', 'Assess current setup', 'Optimise', 'Compare', 'Decide'][n - 1]}</h3>${bodies[n - 1]()}${U.msg ? `<div class="p2Note" role="status">${p2Esc(U.msg)}</div>` : ''}</div>
      <div class="p2Nav"><button type="button" id="p2Back" ${n === 1 ? 'disabled' : ''}>Back</button><button type="button" id="p2Next" class="plnPrimary" ${n === 6 || !canGo(n + 1) || U.busy ? 'disabled' : ''}>Next</button></div>`;
    renderDetail(); persist();
  }
  function syncProgress() {
    const g = U.prog || {}, f = g.total ? Math.min(1, (g.done || 0) / g.total) : 0, el = $('p2Fill'), st = $('p2Stage'); if (!el) return;
    el.style.width = (f * 100).toFixed(0) + '%'; const best = Number.isFinite(g.best) ? g.best : g.best && Number.isFinite(g.best.pSurvive) ? g.best.pSurvive : null;
    st.textContent = `${p2PhaseText(g.phase)}${g.total ? ` · ${g.done || 0} / ${g.total}` : ''}${best !== null ? ` · best so far ${p2Pct(best)}` : ''}${U.stop ? ' · stopping…' : ''}`;
    if (U.stop && $('p2Cancel')) $('p2Cancel').disabled = true;
  }

  // ---------- operator detail (below the map) ----------
  const OP_TABS = [['sectors', 'Sectors & depths'], ['units', 'Units'], ['blind', 'Blind spots'], ['cost', "Constraints' cost"], ['sens', 'Sensitivity'], ['alts', 'Alternatives'], ['trials', 'Trials & confidence']];
  function renderDetail() {
    const sec = $('p2Detail'); if (!sec) return; const S = shown();
    sec.hidden = !(U.operator && S); if (sec.hidden) { sec.innerHTML = ''; return; }
    const R = U.res, a = S.a, PR = isPros() && !!a.measure, AR = isArea() && !!a.measure, B = bar() && !!a.measure, G = geom(), M = p2Measure(a), AG = ageom();
    const barW = v => `<span class="p2Bar"><span style="width:${Math.round(Math.min(1, v || 0) * 100)}%"></span></span>`;
    let h = '';
    const CU = isCust(), oTabs = CU ? objs().map((o, i) => ['o' + i, `${i + 1}. ${objLabels()[i]}`]) : [];
    if (CU && U.opTab === 'sectors') U.opTab = oTabs.length ? 'o0' : 'units';
    if (CU && /^o\d+$/.test(U.opTab) && +U.opTab.slice(1) >= oTabs.length) U.opTab = 'o0';
    if (CU && (/^o\d+$/.test(U.opTab) || ['units', 'blind'].includes(U.opTab))) h = customDetail(S, a, barW);
    else if (PR && ['sectors', 'units', 'blind'].includes(U.opTab)) h = prosDetail(S, a, barW);
    else if (AR && ['sectors', 'units', 'blind'].includes(U.opTab)) h = areaDetail(S, a, AG, barW);
    else if (U.opTab === 'sectors' && B) {
      h = `<table class="p2T"><caption>Detection along the barrier line, A to B (${(G.L / P2_NM).toFixed(1)} nm): where the simulated submarines crossed and how many were held at POSSUB HIGH or better before they crossed. The map colours the line the same way.</caption><thead><tr><th>Part of the line</th><th>Crossings</th><th>Detected first</th><th>Slipped through</th></tr></thead><tbody>${(a.segments || []).map(s => `<tr><td>${p2SegText(G, s.f0, s.f1)}</td><td>${s.crossings}</td><td>${s.pDetect === null ? '–' : barW(s.pDetect) + ' ' + p2Pct(s.pDetect)}</td><td>${p2Pct(s.missShare)} of transits</td></tr>`).join('')}</tbody></table>
        <table class="p2T"><caption>By submarine depth at the crossing</caption><thead><tr><th>Depth band</th><th>Crossings</th><th>Detected first</th><th>Slipped through</th></tr></thead><tbody>${(a.depthBands || []).map(d => `<tr><td>${p2Esc(d.band)}</td><td>${d.crossings}</td><td>${d.pDetect === null ? '–' : barW(d.pDetect) + ' ' + p2Pct(d.pDetect)}</td><td>${p2Pct(d.missShare)}</td></tr>`).join('')}</tbody></table>
        ${Number.isFinite(a.meanLeadNm) ? `<p class="hint">Detected on average ${a.meanLeadNm} nm before the line.</p>` : ''}
        <div class="p2Legend"><span class="p2Sw p2SwRisk"></span> line colour = detection before crossing (green at or above 90 %, red below 70 %) · <span class="p2Sw p2SwHatch"></span> hatched = gap that stays · <span class="p2Sw p2SwArrow"></span> arrow = move to the patrol</div>`;
    } else if (U.opTab === 'sectors') {
      h = `<table class="p2T"><caption>Attack and detection by sector, relative to the HVU's course (0° = ahead). The risk rose on the map shades each sector by its share of attacks.</caption><thead><tr><th>Sector</th><th>Attacks</th><th>Detected first</th><th>Note</th></tr></thead><tbody>${(a.sectors || []).map(s => `<tr><td>${p2SectorText(s)}</td><td>${barW(s.attackShare)} ${p2Pct(s.attackShare)}</td><td>${p2Pct(s.detectShare)}</td><td>${p2Esc(s.text || '')}</td></tr>`).join('')}</tbody></table>
        <table class="p2T"><caption>Attacks by submarine depth</caption><thead><tr><th>Depth band</th><th>Attacks</th></tr></thead><tbody>${(a.depthBands || []).map(d => `<tr><td>${p2Esc(d.band)}</td><td>${barW(d.attackShare)} ${p2Pct(d.attackShare)}</td></tr>`).join('')}</tbody></table>
        <div class="p2Legend"><span class="p2Sw p2SwRisk"></span> darker sector = more attacks from that side · <span class="p2Sw p2SwHatch"></span> hatched = blind spot that stays · <span class="p2Sw p2SwArrow"></span> arrow = move to the recommended station</div>`;
    } else if (U.opTab === 'units' && B) {
      const plan = S.plan || curPlan(), why = id => ((R && S.key === 'rec' && R.reasons) || []).filter(r => (r.unitIds || []).includes(id)).map(r => p2Esc(r.text)).join('; '), curP = curPlan(), curOf = id => (curP.units || []).find(u => u.id === id);
      h = `<table class="p2T"><caption>${p2Esc(S.label)}: each unit's patrol on the barrier line (distances from end A, nm) and sensor settings</caption><thead><tr><th>Unit</th><th>Patrol</th><th>Now</th><th>Sensors</th><th>Helicopter</th><th>Reason</th></tr></thead><tbody>${plan.units.map(u => { const c = curOf(u.id);
        return `<tr><td>${p2Esc(names(u.id))}</td><td>${u.helo ? '–' : p2Esc(p2PatrolText(u.patrol, G) || 'own course and speed')}</td><td>${c && !c.helo ? p2Esc(p2PatrolText(c.patrol, G) || 'own course and speed') : '–'}</td><td>${u.helo ? '–' : (u.sensors || []).map(p2SensorText).map(p2Esc).join('<br>') || '–'}</td><td>${u.helo ? p2Esc(p2HeloText(u.helo) + (u.helo.pattern === 'dip-line' ? ' (' + p2SegText(G, u.helo.f0, u.helo.f1) + ')' : '')) : '–'}</td><td>${why(u.id) || '<span class="hint">–</span>'}</td></tr>`; }).join('')}</tbody></table>
        <p class="hint">Sonobuoys: ${plan.buoys ? `${plan.buoys.n} ${plan.buoys.type === 'buoyA' ? 'active' : 'passive'} buoys along ${p2SegText(G, plan.buoys.f0, plan.buoys.f1)}${Math.abs(plan.buoys.offNm) >= 0.5 ? `, ${Math.abs(plan.buoys.offNm).toFixed(1)} nm ${p2Compass(G.nBrg + (plan.buoys.offNm > 0 ? 0 : 180))} of the line` : ''} (laid before the window opens)` : 'none planned'}.</p>`;
    } else if (U.opTab === 'units') {
      const plan = S.plan || curPlan(), why = id => ((R && S.key === 'rec' && R.reasons) || []).filter(r => (r.unitIds || []).includes(id)).map(r => p2Esc(r.text)).join('; ');
      const curP = curPlan(), curOf = id => curP.units.find(u => u.id === id);
      h = `<table class="p2T"><caption>${p2Esc(S.label)}: each unit's station (bearing relative to the HVU's course, range in nm) and sensor settings</caption><thead><tr><th>Unit</th><th>Station</th><th>Now</th><th>Sensors</th><th>Helicopter</th><th>Reason</th></tr></thead><tbody>${plan.units.map(u => { const c = curOf(u.id);
        return `<tr><td>${p2Esc(names(u.id))}</td><td>${u.station ? `${p2StationText(u.station)} <span class="hint">${p2RelWords(u.station.relBrgDeg)}</span>` : '–'}</td><td>${c && c.station ? p2StationText(c.station) : '–'}</td><td>${(u.sensors || []).map(p2SensorText).map(p2Esc).join('<br>') || '–'}</td><td>${p2Esc(p2HeloText(u.helo)) || '–'}</td><td>${why(u.id) || '<span class="hint">–</span>'}</td></tr>`; }).join('')}</tbody></table>`;
    } else if (U.opTab === 'blind') {
      const all = a.blindspots || [], res = new Set(((R && S.key === 'rec' && R.residual) || []).map(b => b.text));
      const grp = (k, t, d) => { const L = all.filter(b => b.kind === k); return `<h4>${t} <span class="hint">${d}</span></h4>${L.length ? `<ul class="p2BL">${L.map(b => `<li class="p2Risk-${k}"><b>${p2SectorText(b.sector)}${b.depthBand ? ', ' + p2Esc(b.depthBand) : ''}</b> · ${p2Pct(b.share)} of attacks${res.has(b.text) ? ' · <i>remains after the recommendation</i>' : ''}<br>${p2Esc(b.detail || b.text)}${b.fix ? `<br>Fix: ${p2Esc(p2FixShort(b.fix))}` : k === 'environment' ? '<br>Cannot be closed: caused by the environment.' : ''}${p2FixEvidence(b) ? `<br><span class="hint">Evidence: ${p2Esc(p2FixEvidence(b))}</span>` : ''}</li>`).join('')}</ul>` : '<p class="hint">None.</p>'}`; };
      if (B) { const gl = (k, t, d) => { const L = all.filter(b => b.kind === k); return `<h4>${t} <span class="hint">${d}</span></h4>${L.length ? `<ul class="p2BL">${L.map(b => `<li class="p2Risk-${k}"><b>${b.segment ? p2SegText(G, b.segment.f0, b.segment.f1) : ''}${b.depthBand ? ', ' + p2Esc(b.depthBand) : ''}</b> · ${p2Pct(b.share)} of transits undetected${res.has(b.text) ? ' · <i>remains after the recommendation</i>' : ''}<br>${p2Esc(b.detail || b.text)}${b.fix ? `<br>Fix: ${p2Esc(p2FixShort(b.fix))}` : k === 'environment' ? '<br>Cannot be closed: caused by the environment.' : ''}${p2FixEvidence(b) ? `<br><span class="hint">Evidence: ${p2Esc(p2FixEvidence(b))}</span>` : ''}</li>`).join('')}</ul>` : '<p class="hint">None.</p>'}`; };
        h = gl('closable', 'Closable', 'with these assets, by moving or resetting them') + gl('needs-assets', 'Needs assets', 'closed only with another unit or helicopter') + gl('environment', 'Environment', 'cannot be closed: command must accept or avoid the risk'); }
      else h = grp('closable', 'Closable', 'with these assets, by moving or resetting them') + grp('needs-assets', 'Needs assets', 'closed only with another unit or helicopter') + grp('environment', 'Environment', 'cannot be closed: command must accept or avoid the risk');
    } else if (U.opTab === 'cost') h = R && R.constraintCosts && R.constraintCosts.length ? `<ul class="p2L">${R.constraintCosts.map(c => `<li><b>${p2Pts(p2Delta(c))}</b> ${p2Esc(c.text)}</li>`).join('')}</ul><p class="hint">What each constraint you set costs ${PR ? 'in kills in time' : AR ? 'in detection in the area' : B ? 'in detection before crossing' : 'the HVU'} (measured by re-running without it).</p>` : '<p class="hint">Run Optimise to cost the constraints.</p>';
    else if (U.opTab === 'sens') h = R && R.sensitivity && R.sensitivity.length ? `<ul class="p2L">${R.sensitivity.map(c => `<li>${p2Esc(c.text)} <span class="hint">(${PR ? 'kill' : B || AR ? 'detection' : 'HVU'} ${p2Pct(Number.isFinite(c.value) ? c.value : c.hvu)})</span></li>`).join('')}</ul><p class="hint">How the recommended option holds up if an assumption is wrong.</p>` : '<p class="hint">Run Optimise to test the assumptions.</p>';
    else if (U.opTab === 'alts') { const DG = B ? G : AR ? AG : null; h = R ? `<table class="p2T"><thead><tr><th>Option</th><th>${PR ? 'Killed in time' : AR ? 'Detected' : B ? 'Detected first' : 'HVU'}</th><th>${PR ? 'Regained' : AR ? 'Mean time to detect' : B ? 'Killed' : 'Escorts'}</th><th>Differences</th></tr></thead><tbody>${options().map(o => { const m = p2Measure(o.a); return `<tr><td>${p2Esc(o.label)}</td><td>${p2Pct(m.p)} <span class="hint">${p2Range(m.lo, m.hi)}</span></td><td>${PR ? p2Pct(o.a.second && o.a.second.p) : AR ? p2Hours(o.a.second && o.a.second.hours) : p2Pct(B ? o.a.second && o.a.second.p : o.a.escorts.pAllSurvive)}</td><td>${p2Esc(o.key === 'rec' || o.key === 'cur' ? p2PlanDiff(o.plan, curPlan(), names, 6, DG) : p2PlanDiff(o.plan, R.recommended.plan, names, 6, DG))}</td></tr>`; }).join('')}</tbody></table>` : '<p class="hint">Run Optimise for alternatives.</p>'; }
    else if (U.opTab === 'trials') h = `<dl class="p2DL"><dt>${PR ? 'Runs' : AR ? 'Trials' : B ? 'Transits' : 'HVU runs'} behind the figure</dt><dd>${M.n || '–'}</dd>${R ? `<dt>Search trials</dt><dd>${R.trials ? R.trials.search : '–'}</dd><dt>Confirmation trials</dt><dd>${R.trials ? R.trials.confirm : '–'}</dd><dt>Run time</dt><dd>${Number.isFinite(R.runtimeMs) ? (R.runtimeMs / 1000).toFixed(1) + ' s' : '–'}</dd><dt>Confidence</dt><dd>${p2Esc(R.confidence || '–')}</dd>` : ''}<dt>Seed</dt><dd>${U.prob.seed}</dd><dt>Effort</dt><dd>${p2Esc(U.prob.effort)}</dd>${U.partial ? '<dt>Note</dt><dd>Stopped early</dd>' : ''}${U.restored ? '<dt>Source</dt><dd>Restored from the scenario file (per-trial data such as attack positions is not saved)</dd>' : ''}<dt>Engine</dt><dd>${eng() && eng().mock ? 'development stand-in (not real results)' : isCust() ? `plannerCustom (${p2Esc(engineOf() || 'not run yet')})` : PR ? 'plannerProsecute' : AR ? 'plannerArea' : B ? 'plannerBarrier' : 'plannerScreen'}</dd>${AR ? `<dt>Second measure</dt><dd>Mean time to first detection (an undetected submarine counts as the full time on task): to clear or hold an area the boat must be found early, and the time separates plans with the same detection figure. The kill depends mostly on the prosecution after detection, so a trial ends at the first POSSUB HIGH.</dd>` : ''}</dl>
      <p class="hint">Intervals are 95 % Wilson intervals on the number of runs. A new seed draws a fresh set of submarine approaches and environments: if the figure moves more than the interval, raise the effort.</p>`;
    const hasCov = !!(S.plan && S.plan.units.some(u => (u.sensors || []).some(s => Number.isFinite(s.rangeKyd))));
    sec.innerHTML = `<div class="p2DHd"><h3>Operator detail <span class="hint">${p2Esc(S.label)}</span></h3><div class="p2Layers" role="group" aria-label="Extra map layers"><span class="hint">Extra map layers:</span>
        <label><input type="checkbox" data-layer="attacks" ${U.layers.attacks ? 'checked' : ''} ${AR || PR ? 'disabled title="Not kept for this mission"' : ''}> ${PR ? 'Run end points' : AR ? 'Detection points' : B ? 'Crossing points' : 'Attack positions'}</label><label title="${hasCov ? 'Detection range of each sensor' : 'The engine does not report sensor ranges yet'}"><input type="checkbox" data-layer="coverage" ${U.layers.coverage ? 'checked' : ''} ${hasCov ? '' : 'disabled'}> Sensor coverage</label></div></div>
      <div class="tabs p2Tabs" role="tablist">${(CU ? oTabs.concat(OP_TABS.filter(t => t[0] !== 'sectors')) : OP_TABS).map(([k, t]) => `<button type="button" role="tab" data-op="${k}" aria-selected="${U.opTab === k}">${PR && k === 'sectors' ? 'Datum & sectors' : PR && k === 'blind' ? 'Escape routes' : AR && k === 'sectors' ? 'Cells & depths' : B && k === 'sectors' ? 'Line & depths' : B && k === 'blind' ? 'Gaps' : t}</button>`).join('')}</div><div class="p2DBody" role="tabpanel">${h}</div>`;
  }

  // Operator detail of an area search: cells and depth bands, units (pattern, sensors, why), blind spots by class.
  function areaDetail(S, a, G, barW) {
    const R = U.res, Th = (a.second && a.second.totH) || U.prob.durationH;
    if (U.opTab === 'sectors') return `<table class="p2T"><caption>Detection by cell of the search area (${(G.W / P2_NM).toFixed(0)} × ${(G.H / P2_NM).toFixed(0)} nm, distances from the south-west corner): how long the simulated submarines stayed hidden there, the detections there, and the chance that a submarine staying in the cell for the whole ${p2Hours(Th)} on task is detected (a constant-rate estimate). The map shades the cells the same way.</caption><thead><tr><th>Cell</th><th>Hidden per trial</th><th>Detections</th><th>Detected if it stays there</th></tr></thead><tbody>${(a.cells || []).map(c => `<tr><td>${p2Esc(p2PartWords((c.u0 + c.u1) / 2, (c.v0 + c.v1) / 2))} <span class="hint">${p2BoxText(G, c)}</span></td><td>${barW(c.missShare)} ${p2Hours(c.hours)}</td><td>${c.dets}</td><td>${c.pStay !== null ? p2Pct(c.pStay) : p2CellP(c) !== null ? `~${p2Pct(p2CellP(c))} <span class="hint">low data: pooled with ${c.poolN - 1} neighbouring cells</span>` : '<span class="hint">too little data</span>'}</td></tr>`).join('')}</tbody></table>
        <table class="p2T"><caption>By submarine depth</caption><thead><tr><th>Depth band</th><th>Hidden per trial</th><th>Detections</th><th>Detected if it stays there</th></tr></thead><tbody>${(a.depthBands || []).map(d => `<tr><td>${p2Esc(d.band)}</td><td>${barW(d.missShare)} ${p2Hours(d.hours)}</td><td>${d.dets}</td><td>${d.pStay === null ? '–' : p2Pct(d.pStay)}</td></tr>`).join('')}</tbody></table>
        ${a.second && Number.isFinite(a.second.meanDetectedH) ? `<p class="hint">Mean time to first detection ${p2Hours(a.second.hours)} (95 % ${p2Hours(a.second.lo)}–${p2Hours(a.second.hi)}), counting an undetected submarine as the full ${p2Hours(Th)}; ${p2Hours(a.second.meanDetectedH)} on average among those detected.</p>` : ''}
        <div class="p2Legend"><span class="p2Sw p2SwRisk"></span> cell colour = detected if it stays there (green at or above 90 %, red below 70 %; faint with a dashed edge and "~": low data, estimate pooled with the neighbouring cells; grey: no data) · <span class="p2Sw p2SwHatch"></span> hatched = blind spot that stays · <span class="p2Sw p2SwArrow"></span> arrow = move to the search pattern</div>`;
    if (U.opTab === 'units') {
      const plan = S.plan || curPlan(), why = id => ((R && S.key === 'rec' && R.reasons) || []).filter(r => (r.unitIds || []).includes(id)).map(r => p2Esc(r.text)).join('; '), curP = curPlan(), curOf = id => (curP.units || []).find(u => u.id === id);
      return `<table class="p2T"><caption>${p2Esc(S.label)}: each unit's search pattern (sub-area in nm from the south-west corner) and sensor settings</caption><thead><tr><th>Unit</th><th>Pattern</th><th>Now</th><th>Sensors</th><th>Helicopter</th><th>Reason</th></tr></thead><tbody>${plan.units.map(u => { const c = curOf(u.id);
        return `<tr><td>${p2Esc(names(u.id))}</td><td>${u.helo ? '–' : p2Esc(p2AreaPatrolText(u.patrol, G) || 'own course and speed')}</td><td>${c && !c.helo ? p2Esc(p2AreaPatrolText(c.patrol, G) || 'own course and speed') : '–'}</td><td>${u.helo ? '–' : (u.sensors || []).map(p2SensorText).map(p2Esc).join('<br>') || '–'}</td><td>${u.helo ? p2Esc(p2HeloText(u.helo) + (u.helo.pattern === 'dip-area' && !p2Whole(u.helo) ? ` (${p2BoxText(G, u.helo)})` : '')) : '–'}</td><td>${why(u.id) || '<span class="hint">–</span>'}</td></tr>`; }).join('')}</tbody></table>
        <p class="hint">Sonobuoys: ${plan.buoys ? `${plan.buoys.n} ${plan.buoys.type === 'buoyA' ? 'active' : 'passive'} buoys as a field over ${p2Whole(plan.buoys) ? 'the whole area' : `the ${p2PartWords((plan.buoys.u0 + plan.buoys.u1) / 2, (plan.buoys.v0 + plan.buoys.v1) / 2)} (${p2BoxText(G, plan.buoys)})`} (in the water at the start)` : 'none planned'}.</p>`;
    }
    const all = a.blindspots || [], res = new Set(((R && S.key === 'rec' && R.residual) || []).map(b => b.text));
    const gl = (k, t, d) => { const L = all.filter(b => b.kind === k); return `<h4>${t} <span class="hint">${d}</span></h4>${L.length ? `<ul class="p2BL">${L.map(b => `<li class="p2Risk-${k}"><b>${p2Esc(p2AreaShort(b))}</b>${b.box ? ` <span class="hint">${p2BoxText(G, b.box)}</span>` : ''}${res.has(b.text) ? ' · <i>remains after the recommendation</i>' : ''}<br>${p2Esc(b.detail || b.text)}${b.fix ? `<br>Fix: ${p2Esc(p2FixShort(b.fix))}` : k === 'environment' ? '<br>Cannot be closed: caused by the environment.' : ''}${p2FixEvidence(b) ? `<br><span class="hint">Evidence: ${p2Esc(p2FixEvidence(b))}</span>` : ''}</li>`).join('')}</ul>` : '<p class="hint">None.</p>'}`; };
    return gl('closable', 'Closable', 'with these assets, by moving or resetting them') + gl('needs-assets', 'Needs assets', 'closed only with another unit or helicopter') + gl('environment', 'Environment', 'cannot be closed: command must accept or avoid the risk');
  }

  // Operator detail of a prosecution: datum and escape sectors, units (role, pattern, sensors, why), escape routes by class.
  /* global pprRoleWords */
  function prosDetail(S, a, barW) {
    const R = U.res, D = datum() || {};
    if (U.opTab === 'sectors') return `<p class="hint">Datum ${p2XYText(D)}, ${D.timeLateMin} min late, error ${D.errorNm} nm; furthest-on at 6 kn ${p2FurthestOn(D, 6).toFixed(1)} nm; escape ring ${U.prob.threat.escapeNm} nm; time limit ${p2Hours(U.prob.timeLimitH)}.</p>
        <table class="p2T"><caption>Escape sectors (true bearing from the datum): runs that ended in each, killed and got away. The map shades the wedges the same way.</caption><thead><tr><th>Sector</th><th>Runs</th><th>Killed</th><th>Got away</th></tr></thead><tbody>${(a.sectors || []).map(q => `<tr><td>${P2_COMPASS16[Math.round(p2Wrap(q.fromDeg + 22.5) / 45) % 8]} <span class="hint">${p2B3(q.fromDeg)}–${p2B3(q.toDeg)}</span></td><td>${q.trials}</td><td>${q.killed}</td><td>${barW(q.escapeShare)} ${p2Pct(q.escapeShare)}</td></tr>`).join('')}</tbody></table>
        <table class="p2T"><caption>By submarine depth</caption><thead><tr><th>Depth band</th><th>Runs</th><th>Killed in time</th><th>Got away</th></tr></thead><tbody>${(a.depthBands || []).map(d => `<tr><td>${p2Esc(d.band)}</td><td>${d.trials}</td><td>${d.pKill === null || d.pKill === undefined ? '–' : p2Pct(d.pKill)}</td><td>${p2Pct(d.escapeShare)}</td></tr>`).join('')}</tbody></table>
        ${Number.isFinite(a.meanReacqMin) ? `<p class="hint">Contact regained on average ${Math.round(a.meanReacqMin)} min after the start (runs that regained it).</p>` : ''}
        <div class="p2Legend"><span class="p2Sw p2SwRisk"></span> darker wedge = more runs got away that way · <span class="p2Sw p2SwHatch"></span> hatched = escape route that stays · <span class="p2Sw p2SwArrow"></span> arrow = move to the search pattern</div>`;
    if (U.opTab === 'units') {
      const plan = S.plan || curPlan(), why = id => ((R && S.key === 'rec' && R.reasons) || []).filter(r => (r.unitIds || []).includes(id)).map(r => p2Esc(r.text)).join('; ');
      const words = u => (typeof pprRoleWords === 'function' && !u.helo ? pprRoleWords(u, plan.search) : u.helo ? p2HeloText(u.helo) : p2RoleText(u, plan.search));
      return `<p class="hint">${p2Esc(S.label)}: ${plan.search === 'planned' ? 'planned search patterns about the datum' : 'doctrine search (the search and attack unit and the helicopter on the datum)'}; weapons released at ${plan.attack === 'probable' ? 'POSSUB HIGH' : 'PROBSUB'}${plan.hvu ? `; the HVU ${plan.hvu.open ? 'opens the datum' : 'holds its course'}` : ''}.</p>
        <table class="p2T"><thead><tr><th>Unit</th><th>Role and pattern</th><th>Sensors</th><th>Reason</th></tr></thead><tbody>${(plan.units || []).map(u => `<tr><td>${p2Esc(names(u.id))}</td><td>${p2Esc(words(u))}</td><td>${u.helo ? 'dipping sonar' : (u.sensors || []).map(p2SensorText).map(p2Esc).join('<br>') || '–'}</td><td>${why(u.id) || '<span class="hint">–</span>'}</td></tr>`).join('')}</tbody></table>
        <p class="hint">Sonobuoys: ${plan.buoys ? `${plan.buoys.n} ${plan.buoys.type === 'buoyA' ? 'active' : 'passive'} buoys in a ${plan.buoys.radiusNm} nm ring round the datum (in the water at the start)` : 'none planned (the helicopter lays a pattern by doctrine)'}.</p>`;
    }
    const all = a.blindspots || [], res = new Set(((R && S.key === 'rec' && R.residual) || []).map(b => b.text));
    const gl = (k, t, d) => { const L = all.filter(b => b.kind === k); return `<h4>${t} <span class="hint">${d}</span></h4>${L.length ? `<ul class="p2BL">${L.map(b => `<li class="p2Risk-${k}"><b>${p2Esc(p2EscapeShort(b))}</b>${res.has(b.text) ? ' · <i>remains after the recommendation</i>' : ''}<br>${p2Esc(b.detail || b.text)}${b.fix ? `<br>Fix: ${p2Esc(p2FixShort(b.fix))}` : k === 'environment' ? '<br>Cannot be closed: accept the risk, add other assets (for example MPA) or start sooner.' : ''}${p2FixEvidence(b) ? `<br><span class="hint">Evidence: ${p2Esc(p2FixEvidence(b))}</span>` : ''}</li>`).join('')}</ul>` : '<p class="hint">None.</p>'}`; };
    return gl('closable', 'Closable', 'with these assets, by another plan') + gl('needs-assets', 'Needs assets', 'closed only with another unit or helicopter') + gl('environment', 'Environment', 'cannot be closed with the tested options');
  }

  // ---------- custom mission (v61): objectives, threats, tasks ----------
  const objs = () => (U.prob && U.prob.objectives) || [];
  const objLabels = () => objs().map((o, i) => p2ObjLabel(o, i, names));
  const tplKind = () => (U.prob && U.prob.template && U.prob.template.kind) || null;
  // the engine that produced the result on show: 'template:<kind>' (classic engine, identical to the old mission) or 'composite'
  const engineOf = () => (U.res && U.res.engine) || (U.assess && U.assess.engine) || null;
  function startTemplate(kind) {
    const E = eng(); if (!E || U.busy) return;
    const keep = U.prob;
    try { U.prob = kind === 'blank' || typeof E.pscTemplate !== 'function' ? E.pscDefaultProblem(planState(), 'custom') : E.pscTemplate(kind, planState()); }
    catch (e) { U.msg = `Template failed: ${e.message || e}`; render(); return; }
    if (kind === 'blank') { U.prob.name = 'Custom mission'; U.prob.objectives = []; U.prob.threats = U.prob.threats && U.prob.threats.length ? U.prob.threats.slice(0, 1) : []; delete U.prob.template; }
    if (keep) { U.prob.effort = keep.effort || U.prob.effort; if (keep.seed) U.prob.seed = keep.seed; }
    U.assess = null; U.res = null; U.saveA = null; U.saveR = null; U.staleA = false; U.staleR = false; U.choice = 'rec'; U.applied = null; U.fitted = false; U.pick = null; U.msg = '';
    changed(); render(); fitForce(); ctx.redraw();
  }
  // default objective / threat rows added by the user, from the scenario
  function newObjective(kind) { const o = newObjective0(kind); o.label = p2ObjLabel({ kind: o.kind, unitIds: o.unitIds }, objs().filter(q => q.kind === o.kind).length, names); return o; }
  function newObjective0(kind) {
    const P = ctx.planPlatforms(), blueS = P.filter(p => p.side === 'blue' && p.kind === 'surface'), merch = blueS.find(p => p.cls === 'merchant') || blueS[0];
    const red = P.find(p => p.side === 'red' && p.kind === 'submarine'), c = red || merch || { x: 0, y: 0 };
    if (kind === 'protect') return { kind, unitIds: merch ? [merch.id] : [], mode: 'all' };
    if (kind === 'holdLine') return { kind, a: { x: Math.round(c.x - 8 * P2_NM), y: Math.round(c.y + 6 * P2_NM) }, b: { x: Math.round(c.x + 8 * P2_NM), y: Math.round(c.y + 6 * P2_NM) }, side: 'either' };
    if (kind === 'searchArea') return { kind, box: { x0: Math.round(c.x - 10 * P2_NM), y0: Math.round(c.y - 8 * P2_NM), x1: Math.round(c.x + 10 * P2_NM), y1: Math.round(c.y + 8 * P2_NM) }, timeH: Math.min(4, (U.prob.window && U.prob.window.durationH) || 4) };
    if (kind === 'datum') return { kind, pos: { x: Math.round(c.x), y: Math.round(c.y) }, timeLateMin: 30, errNm: 3, courseDeg: null, regainMin: 60, escapeNm: 15 };
    return { kind };
  }
  function newThreat() {
    const red = ctx.planPlatforms().find(p => p.side === 'red' && p.kind === 'submarine'), O = objs();
    const li = O.findIndex(o => o.kind === 'holdLine'), di = O.findIndex(o => o.kind === 'datum'), ai = O.findIndex(o => o.kind === 'searchArea'), pi = O.findIndex(o => o.kind === 'protect');
    const start = di >= 0 ? { kind: 'datum', obj: di } : li >= 0 ? { kind: 'line', obj: li, startNm: 10 } : pi >= 0 ? { kind: 'track', unitId: O[pi].unitIds[0], lateralNm: 12 } : { kind: 'area' };
    const behaviour = di >= 0 ? { kind: 'evade', obj: di } : li >= 0 ? { kind: 'transit', obj: li } : pi >= 0 ? { kind: 'attack', unitId: O[pi].unitIds[0] } : ai >= 0 ? { kind: 'loiter' } : { kind: 'loiter' };
    return { classes: [red && red.cls === 'submarineNuclear' ? 'submarineNuclear' : 'submarineDiesel'], start, behaviour, speedKn: [3, 8], depthM: [60, 250] };
  }
  function objAct(act, i) {
    const O = objs();
    if (act === 'up' && i > 0) [O[i - 1], O[i]] = [O[i], O[i - 1]];
    else if (act === 'down' && i < O.length - 1) [O[i + 1], O[i]] = [O[i], O[i + 1]];
    else if (act === 'del') { O.splice(i, 1); for (const T of U.prob.threats || []) for (const k of ['start', 'behaviour']) { const q = T[k]; if (q && Number.isInteger(q.obj)) { if (q.obj === i) T[k] = k === 'start' ? { kind: 'area' } : { kind: 'loiter' }; else if (q.obj > i) q.obj--; } } }
    else return;
    if (act !== 'del') { const a = act === 'up' ? i - 1 : i + 1, b = i; if (a >= 0 && a < O.length) for (const T of U.prob.threats || []) for (const k of ['start', 'behaviour']) { const q = T[k]; if (q && Number.isInteger(q.obj)) q.obj = q.obj === a ? b : q.obj === b ? a : q.obj; } }
    changed(); render(); ctx.redraw();
  }
  const kindW = { surface: 'ship', helicopter: 'helicopter', fixedwing: 'aircraft' };
  const unitOpts = (sel, list) => list.map(p => `<option value="${p2Esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${p2Esc(p.name)}</option>`).join('');
  const sel = (path, cur, list, aria) => `<select data-sel="${path}" aria-label="${p2Esc(aria || path)}">${list.map(([v, t]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${p2Esc(t)}</option>`).join('')}</select>`;
  function objRow(o, i, n) {
    const L = objLabels(), K = P2_OBJ[o.kind] || [o.kind, ''], pk = U.pick && U.pick.obj === i ? U.pick.what : null, base = `objectives.${i}`;
    const must = o.kind === 'ownLosses' ? `<label class="p2F p2Must">Must stay under <span class="ofin"><input type="number" data-must="${i}" value="${o.mustMeet ?? ''}" step="0.1" min="0" max="5" placeholder="–" aria-label="Must stay under (expected ships lost)"> lost</span></label>`
      : `<label class="p2F p2Must">Must reach <span class="ofin"><input type="number" data-must="${i}" value="${Number.isFinite(o.mustMeet) ? Math.round(o.mustMeet * 100) : ''}" step="5" min="0" max="100" placeholder="–" aria-label="Must reach (%)"> %</span></label>`;
    let inp = '';
    if (o.kind === 'protect') inp = `<div class="p2Chips" role="group" aria-label="Units to protect">${hvuChoices().map(p => `<label class="p2Chip"><input type="checkbox" data-prot="${i}" value="${p2Esc(p.id)}" ${(o.unitIds || []).includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)}</label>`).join('') || '<span class="hint">No blue ships.</span>'}</div>`;
    else if (o.kind === 'holdLine') inp = `<div class="btnrow"><button type="button" data-pick="${i}:a" aria-pressed="${!!pk}">${pk === 'a' ? 'Click A on the map…' : pk === 'b' ? 'Now click B…' : 'Pick the line'}</button>${sel(base + '.side', o.side || 'either', [['either', 'threat from either side'], ['right', `threat from the ${o.a && o.b ? p2Compass(p2LineGeom(o).nBrg) : 'right'} side`], ['left', `threat from the ${o.a && o.b ? p2Compass(p2LineGeom(o).nBrg + 180) : 'left'} side`]], 'Threat side')}</div>${o.a && o.b ? `<span class="hint">${(p2LineGeom(o).L / P2_NM).toFixed(1)} nm long</span>` : ''}`;
    else if (o.kind === 'searchArea') inp = `<div class="btnrow"><button type="button" data-pick="${i}:a" aria-pressed="${!!pk}">${pk === 'a' ? 'Click a corner…' : pk === 'b' ? 'Now the opposite corner…' : 'Pick the box'}</button>${num(base + '.timeH', 'Time on task', o.timeH, 'h', 0.5, 0.5, 24)}</div>${o.box ? `<span class="hint">${(Math.abs(o.box.x1 - o.box.x0) / P2_NM).toFixed(0)} × ${(Math.abs(o.box.y1 - o.box.y0) / P2_NM).toFixed(0)} nm</span>` : ''}`;
    else if (o.kind === 'datum') inp = `<div class="btnrow"><button type="button" data-pick="${i}:p" aria-pressed="${!!pk}">${pk ? 'Click the datum…' : 'Pick the datum'}</button></div><div class="ofGrid">${num(base + '.timeLateMin', 'Time late', o.timeLateMin, 'min', 5, 0, 720)}${num(base + '.errNm', 'Error', o.errNm, 'nm', 0.5, 0.2, 30)}${num(base + '.regainMin', 'Regain within', o.regainMin ?? 60, 'min', 10, 10, 600)}${num(base + '.escapeNm', 'Escape ring', o.escapeNm ?? 15, 'nm', 1, 3, 60)}</div>`;
    return `<li class="p2Obj" data-obj="${i}"><div class="p2ObjHd"><span class="p2ObjN" title="Priority">${i + 1}</span><b>${p2Esc(L[i])}</b><span class="p2ObjBtns"><button type="button" class="p2Ic" data-oact="up:${i}" ${i ? '' : 'disabled'} aria-label="Move up" title="Higher priority">↑</button><button type="button" class="p2Ic" data-oact="down:${i}" ${i < n - 1 ? '' : 'disabled'} aria-label="Move down" title="Lower priority">↓</button><button type="button" class="p2Ic" data-oact="del:${i}" aria-label="Remove objective ${i + 1}" title="Remove">×</button></span></div>
      <div class="hint">${p2Esc(K[1])}</div>${inp}${must}</li>`;
  }
  function thrRow(T, i, n) {
    const O = objs(), L = objLabels(), base = `threats.${i}`, st = T.start || { kind: 'area' }, bh = T.behaviour || { kind: 'loiter' }, pk = U.pick && U.pick.thr === i ? U.pick.what : null;
    const objOf = k => O.map((o, j) => [j, o]).filter(([, o]) => o.kind === k);
    const startOpts = Object.entries(P2_START).filter(([k]) => (k !== 'line' || objOf('holdLine').length) && (k !== 'datum' || objOf('datum').length) && (k !== 'sector' && k !== 'track' || hvuChoices().length)).map(([k, t]) => [k, t]);
    const behOpts = Object.entries(P2_BEHAVE).filter(([k]) => (k !== 'transit' || objOf('holdLine').length) && (k !== 'evade' || objOf('datum').length) && (k !== 'attack' || hvuChoices().length));
    let extra = '';
    if (st.kind === 'box') extra += `<button type="button" data-tpick="${i}:a" aria-pressed="${!!pk}">${pk === 'a' ? 'Click a corner…' : pk === 'b' ? 'Opposite corner…' : 'Pick start box'}</button>`;
    if (st.kind === 'sector' || st.kind === 'track') extra += `<select data-sel="${base}.start.unitId" aria-label="Unit">${unitOpts(st.unitId, hvuChoices())}</select>`;
    if (st.kind === 'sector') extra += num(base + '.start.fromDeg', 'from', st.fromDeg ?? 0, '°', 15, 0, 359) + num(base + '.start.toDeg', 'to', st.toDeg ?? 90, '°', 15, 0, 360) + num(base + '.start.rangeNm.0', 'range', (st.rangeNm || [5, 15])[0], 'nm', 1, 0, 60) + num(base + '.start.rangeNm.1', 'to', (st.rangeNm || [5, 15])[1], 'nm', 1, 1, 80);
    if (st.kind === 'line' || st.kind === 'datum') extra += `<select data-ithr="${i}:start" aria-label="Objective">${objOf(st.kind === 'line' ? 'holdLine' : 'datum').map(([j]) => `<option value="${j}" ${st.obj === j ? 'selected' : ''}>${p2Esc(L[j])}</option>`).join('')}</select>`;
    let bx = '';
    if (bh.kind === 'attack') bx = `<select data-sel="${base}.behaviour.unitId" aria-label="Target unit"><option value="">first protected unit</option>${unitOpts(bh.unitId, hvuChoices())}</select>`;
    if (bh.kind === 'transit' || bh.kind === 'evade') bx = `<select data-ithr="${i}:behaviour" aria-label="Objective">${objOf(bh.kind === 'transit' ? 'holdLine' : 'datum').map(([j]) => `<option value="${j}" ${bh.obj === j ? 'selected' : ''}>${p2Esc(L[j])}</option>`).join('')}</select>`;
    const cls = (T.classes || [])[0] || 'submarineDiesel';
    return `<li class="p2Thr"><div class="p2ObjHd"><span class="p2ObjN p2ThrN">T${i + 1}</span>${sel(base + '.classes.0', cls, [['submarineDiesel', 'Diesel-electric submarine'], ['submarineNuclear', 'Nuclear submarine']], 'Threat class')}<span class="p2ObjBtns"><button type="button" class="p2Ic" data-tact="del:${i}" ${n > 1 ? '' : 'disabled'} aria-label="Remove threat ${i + 1}" title="Remove">×</button></span></div>
      <div class="p2TRow"><span>Starts</span><select data-tstart="${i}" aria-label="Where it starts">${startOpts.map(([k, t]) => `<option value="${k}" ${st.kind === k ? 'selected' : ''}>${p2Esc(t)}</option>`).join('')}</select>${extra}</div>
      <div class="p2TRow"><span>Then</span><select data-tbeh="${i}" aria-label="What it does">${behOpts.map(([k, t]) => `<option value="${k}" ${bh.kind === k ? 'selected' : ''}>${p2Esc(t)}</option>`).join('')}</select>${bx}</div>
      <div class="ofGrid">${num(base + '.speedKn.0', 'Speed', T.speedKn[0], 'kn', 1, 1, 25)}${num(base + '.speedKn.1', 'to', T.speedKn[1], 'kn', 1, 1, 25)}${num(base + '.depthM.0', 'Depth', T.depthM[0], 'm', 10, 20, 500)}${num(base + '.depthM.1', 'to', T.depthM[1], 'm', 10, 20, 500)}</div></li>`;
  }
  const P2_TASKS = [['', 'planner chooses'], ['screen', 'screen a protected unit'], ['patrol', 'patrol a line'], ['search', 'search an area'], ['prosecute', 'prosecute'], ['hold', 'hold its own course']];
  function body2Custom() {
    const P = U.prob, C = P.constraints || {}, Q = P.uncertainty || {}, O = objs(), T = P.threats || [], tk = P.tasks || {};
    const has = k => O.some(o => o.kind === k), taskOpts = P2_TASKS.filter(([k]) => !k || k === 'hold' || (k === 'screen' && has('protect')) || (k === 'patrol' && has('holdLine')) || (k === 'search' && has('searchArea')) || (k === 'prosecute' && (has('datum') || has('kill'))));
    const force = forceChoices().map(p => `<div class="p2Unit"><label><input type="checkbox" data-force="${p2Esc(p.id)}" ${P.forceIds.includes(p.id) ? 'checked' : ''}> ${p2Esc(p.name)} <span class="hint">${kindW[p.kind] || p.kind}${p.sonar ? ', sonar' : ''}</span></label>${p.kind === 'surface' && P.forceIds.includes(p.id) && U.lockOk ? ` <select data-task="${p2Esc(p.id)}" aria-label="Task for ${p2Esc(p.name)}">${taskOpts.map(([k, t]) => `<option value="${k}" ${(tk[p.id] || '') === k ? 'selected' : ''}>${t}</option>`).join('')}</select>` : ''}</div>`).join('') || '<div class="hint">No blue warships or aircraft: add them in the Scenario tab.</div>';
    const addable = Object.entries(P2_OBJ).filter(([k]) => !((k === 'kill' || k === 'ownLosses') && has(k)));
    return `<div class="p2Grp"><h4>Objectives <span class="hint">in priority order: 1 is the headline</span></h4>
        ${O.length ? `<ol class="p2Objs">${O.map((o, i) => objRow(o, i, O.length)).join('')}</ol>` : '<p class="hint">No objective yet: add one below (for example Protect units).</p>'}
        ${O.length < 6 ? `<div class="btnrow"><select id="p2AddObjK" aria-label="Objective to add">${addable.map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select><button type="button" id="p2AddObj">Add objective</button></div>` : ''}</div>
      <div class="p2Grp"><h4>Threat <span class="hint">1 to 3 submarines</span></h4>
        <ol class="p2Objs">${T.map((t, i) => thrRow(t, i, T.length)).join('')}</ol>
        ${T.length < 3 ? '<div class="btnrow"><button type="button" id="p2AddThr">Add a submarine</button></div>' : ''}</div>
      <div class="p2Grp"><h4>Forces <span class="hint">tick the units the planner may task</span></h4><div class="p2Force" role="group" aria-label="Force units">${force}</div>
        <div class="hint">${U.lockOk ? 'Leave a ship on <b>planner chooses</b>, or lock its task.' : 'The planner chooses each unit\'s task (screen, patrol a line, search, prosecute).'}</div>
        ${num('window.durationH', 'Time window', (P.window && P.window.durationH) || 4, 'h', 0.5, 0.5, 24, 'every simulated run lasts at most this long')}</div>
      <div class="p2Grp"><h4>Constraints</h4>
        <div class="p2Radio" role="radiogroup" aria-label="Emission control"><label><input type="radio" name="p2Emcon" value="active-allowed" ${C.emcon !== 'passive' ? 'checked' : ''}> Active sonar allowed</label><label><input type="radio" name="p2Emcon" value="passive" ${C.emcon === 'passive' ? 'checked' : ''}> Passive only (EMCON)</label></div>
        <div class="ofGrid">${num('constraints.minSepNm', 'Min separation', C.minSepNm ?? 1.5, 'nm', 0.5, 0.2, 15)}${has('protect') ? num('constraints.maxStationNm', 'Max station', C.maxStationNm ?? 8, 'nm', 1, 2, 30) : ''}${has('holdLine') ? num('constraints.maxOffNm', 'Max off a line', C.maxOffNm ?? 6, 'nm', 1, 0, 20) : ''}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.helo.available" ${C.helo && C.helo.available ? 'checked' : ''}> Helicopters</label>${num('constraints.helo.maxAirborne', 'Airborne at once', (C.helo && C.helo.maxAirborne) || 0, '', 1, 0, 4)}
        <label class="p2Chk"><input type="checkbox" data-b="constraints.buoys.available" ${C.buoys && C.buoys.available ? 'checked' : ''}> Sonobuoys</label>${num('constraints.buoys.max', 'Buoys at most', (C.buoys && C.buoys.max) || 0, '', 1, 0, 32)}</div></div>
      <div class="p2Grp"><h4>How sure are we?</h4><div class="hint">Every run draws these at random within the range you set, so the result includes the risk you cannot control.</div>
        ${slider('uncertainty.layerDepthM', 'Layer depth', Q.layerDepthM || 0, 0, 60, 5, 'm', 'How far the sonic layer may be from the forecast.')}
        ${slider('uncertainty.frontNm', 'Front position', Q.frontNm || 0, 0, 10, 1, 'nm', 'How far a front or eddy may be from where the map shows it.')}
        ${slider('uncertainty.seaState', 'Sea state', Q.seaState || 0, 0, 3, 1, '', 'Rougher sea is noisier and hides the submarine.')}</div>
      ${effortHtml(P)}
      ${U.err.length ? `<div class="p2Warn p2Err" role="alert">${U.err.map(p2Esc).join('<br>')}</div>` : ''}${U.warn.length ? `<div class="p2Warn">${U.warn.map(p2Esc).join('<br>')}</div>` : ''}`;
  }
  // custom inputs that are not plain paths (onInput calls this first; true = handled)
  function onCustomInput(t, commit) {
    if (!isCust()) return false;
    if (t.dataset.must !== undefined) { if (!commit) return true; const o = objs()[+t.dataset.must]; if (!o) return true; const v = t.value === '' ? null : +t.value; if (v === null || !Number.isFinite(v)) delete o.mustMeet; else o.mustMeet = o.kind === 'ownLosses' ? Math.max(0, v) : Math.max(0, Math.min(1, v / 100)); changed(); return true; }
    if (!commit) return false;
    if (t.dataset.prot !== undefined) { const o = objs()[+t.dataset.prot]; const s = new Set(o.unitIds || []); if (t.checked) s.add(t.value); else s.delete(t.value); o.unitIds = [...s]; U.prob.forceIds = U.prob.forceIds.filter(id => !o.unitIds.includes(id) || unit(id).cls !== 'merchant'); changed(); render(); ctx.redraw(); return true; }
    if (t.dataset.task !== undefined) { const tk = U.prob.tasks || (U.prob.tasks = {}); if (t.value) tk[t.dataset.task] = t.value; else delete tk[t.dataset.task]; if (!Object.keys(tk).length) delete U.prob.tasks; changed(); return true; }
    if (t.dataset.tstart !== undefined) { const T = U.prob.threats[+t.dataset.tstart], k = t.value, O = objs(), red = ctx.planPlatforms().find(p => p.side === 'red' && p.kind === 'submarine'), c = red || { x: 0, y: 0 }, h = hvuChoices()[0];
      T.start = k === 'box' ? { kind: 'box', box: { x0: c.x - 5 * P2_NM, y0: c.y - 5 * P2_NM, x1: c.x + 5 * P2_NM, y1: c.y + 5 * P2_NM } } : k === 'sector' ? { kind: 'sector', unitId: h && h.id, fromDeg: 0, toDeg: 90, rangeNm: [5, 15] } : k === 'track' ? { kind: 'track', unitId: h && h.id, lateralNm: 12 } : k === 'line' ? { kind: 'line', obj: O.findIndex(o => o.kind === 'holdLine'), startNm: 10 } : k === 'datum' ? { kind: 'datum', obj: O.findIndex(o => o.kind === 'datum') } : { kind: 'area' };
      changed(); render(); ctx.redraw(); return true; }
    if (t.dataset.tbeh !== undefined) { const T = U.prob.threats[+t.dataset.tbeh], k = t.value, O = objs(); T.behaviour = k === 'transit' ? { kind: 'transit', obj: O.findIndex(o => o.kind === 'holdLine') } : k === 'evade' ? { kind: 'evade', obj: O.findIndex(o => o.kind === 'datum') } : k === 'attack' ? { kind: 'attack' } : { kind: 'loiter' }; changed(); render(); ctx.redraw(); return true; }
    if (t.dataset.ithr !== undefined) { const [i, k] = t.dataset.ithr.split(':'); U.prob.threats[+i][k].obj = +t.value; changed(); return true; }
    if (t.dataset.sel && /\.unitId$/.test(t.dataset.sel) && !t.value) { const ks = t.dataset.sel.split('.'); delete U.prob[ks[0]][+ks[1]][ks[2]].unitId; changed(); return true; }
    return false;
  }
  function onCustomClick(b) {
    if (!isCust()) return false;
    if (b.dataset.oact) { const [a, i] = b.dataset.oact.split(':'); objAct(a, +i); return true; }
    if (b.dataset.tact) { const i = +b.dataset.tact.split(':')[1]; U.prob.threats.splice(i, 1); changed(); render(); ctx.redraw(); return true; }
    if (b.id === 'p2AddObj') { const k = $('p2AddObjK').value; U.prob.objectives = objs().concat([newObjective(k)]); changed(); render(); ctx.redraw(); return true; }
    if (b.id === 'p2AddThr') { U.prob.threats = (U.prob.threats || []).concat([newThreat()]); changed(); render(); ctx.redraw(); return true; }
    if (b.dataset.pick) { const [i, w] = b.dataset.pick.split(':'); U.pick = U.pick && U.pick.obj === +i ? null : { obj: +i, what: w }; U.pendA = null; render(); ctx.redraw(); return true; }
    if (b.dataset.tpick) { const i = +b.dataset.tpick.split(':')[0]; U.pick = U.pick && U.pick.thr === i ? null : { thr: i, what: 'a' }; U.pendA = null; render(); ctx.redraw(); return true; }
    return false;
  }
  // map picks for custom objectives and threat boxes; true = handled
  function downCustom(q) {
    const pk = U.pick; if (!pk) return false; const O = objs();
    if (pk.thr !== undefined) { if (pk.what === 'a') { U.pendA = q; pk.what = 'b'; } else { const a = U.pendA || q; if (Math.abs(q.x - a.x) < P2_NM || Math.abs(q.y - a.y) < P2_NM) { U.msg = 'The box must be at least 1 nm a side.'; render(); return true; } U.prob.threats[pk.thr].start = { kind: 'box', box: { x0: Math.min(a.x, q.x), y0: Math.min(a.y, q.y), x1: Math.max(a.x, q.x), y1: Math.max(a.y, q.y) } }; U.pick = null; U.pendA = null; U.msg = ''; changed(); } render(); ctx.redraw(); return true; }
    const o = O[pk.obj]; if (!o) { U.pick = null; return true; }
    if (o.kind === 'datum') { o.pos = q; U.pick = null; U.msg = ''; changed(); }
    else if (pk.what === 'a') { U.pendA = q; pk.what = 'b'; }
    else if (o.kind === 'holdLine') { const a = U.pendA || q; if (Math.hypot(q.x - a.x, q.y - a.y) < P2_NM) { U.msg = 'The line must be at least 1 nm long.'; render(); return true; } o.a = a; o.b = q; U.pick = null; U.pendA = null; U.msg = ''; changed(); }
    else if (o.kind === 'searchArea') { const a = U.pendA || q; if (Math.abs(q.x - a.x) < P2_NM || Math.abs(q.y - a.y) < P2_NM) { U.msg = 'The box must be at least 1 nm a side.'; render(); return true; } o.box = { x0: Math.min(a.x, q.x), y0: Math.min(a.y, q.y), x1: Math.max(a.x, q.x), y1: Math.max(a.y, q.y) }; U.pick = null; U.pendA = null; U.msg = ''; changed(); }
    render(); ctx.redraw(); return true;
  }
  // Command card of a custom problem: the big figure is objective 1, a compact row per further objective, the headline, up to three reasons
  // (each naming the objective it helps), the main remaining risk (naming its objective) and the must-reach note.
  function cardCustom(o) {
    const R = U.res, a = o.a, isRec = o.key === 'rec', rows = p2ObjRows(R, a, o.key, U.prob, names), L = objLabels(), h0 = rows[0] || { value: NaN, label: L[0] || '' };
    const curRows = R && o.key !== 'cur' ? p2ObjRows(R, R.current, 'cur', U.prob, names) : [];
    const tick = r => { const m = p2MustMet(r); return m === null ? '' : `<span class="p2Mm ${m ? 'p2MmOk' : 'p2MmNo'}" title="Must ${r.kind === 'ownLosses' ? 'stay' : 'reach'} ${p2Esc(p2MustText(r))}" aria-label="${m ? 'meets' : 'misses'} ${p2Esc(p2MustText(r))}">${m ? '✓' : '✗'} ${p2Esc(p2MustText(r))}</span>`; };
    const Lh = p2ObjLight(h0), big = h0.unit === 'losses' || h0.kind === 'ownLosses' ? `${(Math.round(h0.value * 10) / 10).toFixed(1)}<small> lost</small>` : `${Math.round(h0.value * 100)}<small>%</small>`;
    const head = isRec ? R.headline : o.key === 'cur' ? `As set up now: ${p2Esc(h0.label).toLowerCase()} ${p2ObjValue(h0)} (${lightWord(Lh).toLowerCase()}). Optimise to see what would raise it.` : `${o.label}: ${p2PlanDiff(o.plan, R && R.recommended.plan, names, 3, null)}.`;
    const objOfR = r => { const d = Array.isArray(r.deltas) ? r.deltas : null; if (!d) return 0; let k = 0; for (let i = 0; i < d.length; i++) if ((d[i] || 0) > (d[k] || 0) + 1e-9 && i > 0 && (d[0] || 0) < P2_REASON_MIN) k = i; return d[0] >= P2_REASON_MIN ? 0 : k; };
    const rsn = isRec && R.reasons ? R.reasons.filter(r => (Array.isArray(r.deltas) ? Math.max(...r.deltas.map((v, i) => (rows[i] && (rows[i].unit === 'losses' || rows[i].kind === 'ownLosses') ? v : v) || 0)) : p2Delta(r)) >= P2_REASON_MIN).slice(0, 3) : [];
    const why = rsn.map(r => { const k = objOfR(r), d = Array.isArray(r.deltas) ? r.deltas[k] : p2Delta(r); return `<li><span class="p2Delta">${rows[k] && (rows[k].unit === 'losses' || rows[k].kind === 'ownLosses') ? `−${Math.abs(d).toFixed(1)}` : p2Pts(d)}</span><span>${p2Esc(r.text)} <span class="p2ObjTag">helps ${k + 1}. ${p2Esc(L[k] || '')}</span></span></li>`; }).join('');
    const risks = (isRec && R.residual && R.residual.length ? R.residual : (a.blindspots || [])).slice().sort((x, y) => (y.share || 0) - (x.share || 0)), top = risks[0];
    const fix = top ? (top.kind === 'environment' ? '<b>Cannot be closed</b>: the environment causes it; command must accept or avoid the risk.' : top.fix ? `Fix: ${p2Esc(p2FixShort(top.fix))}${top.kind === 'needs-assets' ? ' (needs more assets)' : ''}` : '<b>Cannot be closed with these assets.</b>') : '';
    const rObj = top ? (Number.isInteger(top.objective) ? top.objective : 0) : 0;
    const more = rows.slice(1).map((r, j) => { const c = curRows[j + 1]; return `<li class="p2ORow"><span class="p2Lt p2Lt-${p2ObjLight(r)}" role="img" aria-label="${lightWord(p2ObjLight(r))}"></span><span class="p2OLbl">${j + 2}. ${p2Esc(r.label)}</span><b>${p2ObjValue(r)}</b>${c ? `<span class="p2Was">was ${p2ObjValue(c)}</span>` : ''}${tick(r)}</li>`; }).join('');
    const tpl = engineOf();
    return `<article class="p2Card" aria-label="Command card: ${p2Esc(o.label)}">
      <div class="p2CardHd"><span class="p2Tag">${p2Esc(o.label)}</span>${(U.staleA && o.key === 'cur' && !R) || (U.staleR && R) ? '<span class="p2Stale">Inputs changed: run again</span>' : ''}</div>
      <div class="p2Figs" id="p2Figs"><div class="p2Main"><div class="p2Lbl">1. ${p2Esc(h0.label)}</div><div class="p2Big">${Number.isFinite(h0.value) ? big : '–'}</div><div class="p2Ci">${h0.unit === 'losses' || h0.kind === 'ownLosses' ? '' : p2Range(h0.lo, h0.hi) + ' likely range'}</div></div>
        <div class="p2Side"><div class="p2Light p2Lt-${Lh}"><span class="p2Lt p2Lt-${Lh}"></span>${lightWord(Lh)}</div>${tick(h0)}${curRows[0] ? `<div class="p2Cmp"><span>Current setup</span><span class="p2Nw"><span class="p2Lt p2Lt-${p2ObjLight(curRows[0])}"></span> <b>${p2ObjValue(curRows[0])}</b></span></div>` : ''}</div></div>
      ${more ? `<ul class="p2ORows" aria-label="Further objectives">${more}</ul>` : ''}
      ${R && R.mustMeetNote ? `<p class="p2MmNote" role="status">${p2Esc(R.mustMeetNote)}</p>` : ''}
      ${(() => { const sp = isRec ? p2LeadSplit(head) : { lead: '', rest: head }; return sp.lead ? `<div class="p2Head" id="p2HeadL"><p class="p2Lead">${p2Esc(sp.lead)}</p><p class="p2Chg"><span>Changes:</span> ${p2Esc(sp.rest)}</p></div>` : `<p class="p2Head" id="p2HeadL">${p2Esc(head)}</p>`; })()}
      ${why ? `<h4>Why</h4><ol class="p2Why">${why}</ol>` : ''}
      ${top ? `<div id="p2RiskL" class="p2RiskBox"><h4>Main remaining risk <span class="p2ObjTag">(objective ${rObj + 1}: ${p2Esc(L[rObj] || '')})</span></h4><div class="p2Risk p2Risk-${top.kind}"><p><b>${p2Esc(riskShort(top, rObj))}</b></p><p>${fix}</p></div></div>` : ''}
      ${isRec && R.confidence ? (() => { const v = p2ConfVerdict(R.confidence); return `<details class="p2ConfD"><summary><span class="p2CfMk" aria-hidden="true">${v.ok === true ? '✓' : v.ok === false ? '!' : '?'}</span> ${p2Esc(v.text)}</summary><p class="p2Conf">${!rsn.length && !R.keptCurrent ? 'No single change explains the gain on its own: the changes work together (Operator detail shows each one). ' : ''}${p2Esc(R.confidence)}${tpl ? ` <span class="hint">${/^template:/.test(tpl) ? 'Same engine as the template: figures identical to the original mission.' : 'Composite engine.'}</span>` : ''}</p></details>`; })() : ''}
      <p class="p2Disc">${p2Esc((R && R.disclaimer) || 'All platform, sensor and weapon numbers are generic placeholders: the result shows the method, not real-world tactical advice.')}</p>
    </article>`;
  }
  // one line for a blind spot of objective i, in that objective's geometry
  function riskShort(b, i) {
    const o = objs()[i] || {};
    try {
      if (b.segment && o.kind === 'holdLine') return p2GapShort(b, p2LineGeom(o));
      if (b.box) return p2AreaShort(b);
      if (b.sector && (o.kind === 'datum' || o.kind === 'kill')) return p2EscapeShort(b);
      if (b.sector) return p2BlindShort(b);
    } catch (e) { /* fall through */ }
    return b.text || '';
  }
  // classic-shaped views of objective i for the map and the detail tables: { prob (classic problem fields), a (shading data or null), plan }
  function objView(i, S) {
    const o = objs()[i]; if (!o) return null; const T0 = (U.prob.threats || [])[0] || {};
    const hd = headObj(), a = S && S.a ? (S.a.perObjective ? (S.a.perObjective[i] || null) : i === hd ? S.a : null) : null;
    const shade = i === hd ? (S && S.a && S.a.perObjective ? (S.a.perObjective[i] && Object.keys(S.a.perObjective[i]).length ? S.a.perObjective[i] : S.a.perObjective[0]) : a) : null;
    const plan = S && S.plan ? p2PlanForObjective(S.plan, i, o.kind) : null;
    const C = U.prob.constraints || {};
    if (o.kind === 'protect') { const h = unit((o.unitIds || [])[0]); return h ? { kind: 'screen', ids: (o.unitIds || []).slice(), prob: { mission: 'screen', hvuId: h.id, transit: U.prob.transit || transitFrom(h), constraints: { maxStationNm: C.maxStationNm || 8 }, threat: {}, forceIds: U.prob.forceIds }, a: shade, plan } : null; }
    if (o.kind === 'holdLine' && o.a && o.b) return { kind: 'barrier', prob: { mission: 'barrier', line: { a: o.a, b: o.b }, threat: { from: o.side || 'either' }, constraints: C, forceIds: U.prob.forceIds }, a: shade, plan };
    if (o.kind === 'searchArea' && o.box) return { kind: 'area', prob: { mission: 'area', area: o.box, durationH: o.timeH || 4, threat: {}, constraints: C, forceIds: U.prob.forceIds }, a: shade, plan };
    if (o.kind === 'datum' && o.pos) return { kind: 'prosecute', prob: { mission: 'prosecute', datum: { x: o.pos.x, y: o.pos.y, timeLateMin: o.timeLateMin || 0, errorNm: o.errNm || 1, courseDeg: o.courseDeg ?? null }, threat: { escapeNm: o.escapeNm || 15 }, timeLimitH: (U.prob.window && U.prob.window.durationH) || 4, hvuId: null, constraints: C, forceIds: U.prob.forceIds }, a: shade, plan };
    return null;
  }
  // the objective whose geometry carries the headline shading: objective 1, or (kill / own losses first) the first objective with geometry
  function headObj() { const O = objs(); if (!O.length) return -1; if (!['kill', 'ownLosses'].includes(O[0].kind)) return 0; const j = O.findIndex(o => o.kind === 'datum'); return j >= 0 ? j : O.findIndex(o => !['kill', 'ownLosses'].includes(o.kind)); }
  // draw a classic mission view with a stand-in problem and option (the four missions' map code, unchanged)
  function withView(v, S, fn) { const keep = U.prob, keepS = U.viewS, keepL = U.noLegend, keepOn = U.viewOn; U.prob = v.prob; U.viewS = S; U.viewOn = true; try { fn(); } finally { U.prob = keep; U.viewS = keepS; U.noLegend = keepL; U.viewOn = keepOn; } }
  function drawCustom(g, L) {
    const S = shown(), O = objs(), hd = headObj(), tpl = engineOf() && /^template:/.test(engineOf()) ? engineOf().slice(9) : null;
    const order = O.map((o, i) => i).filter(i => i !== hd).concat(hd >= 0 ? [hd] : []);
    for (const i of order) {
      const v = objView(i, S); if (!v) continue;
      const isH = i === hd, plan = v.plan && (p2PlanIsCustom(S && S.plan) || (tpl && v.kind === tpl)) ? v.plan : null;
      const fake = S ? { plan, a: isH && v.a ? v.a : {}, label: S.label, key: S.key } : null;
      U.noLegend = !isH || !S;
      withView(v, fake && (fake.plan || isH) ? fake : (fake ? { ...fake, a: {} } : null), () => { if (v.kind === 'barrier') drawBarrier(g, L); else if (v.kind === 'area') drawArea(g, L); else if (v.kind === 'prosecute') drawProsecute(g, L); else drawScreenRing(g, L, v, fake); });
      U.noLegend = false;
    }
    if (U.pick && U.pick.thr === undefined && U.pick.what === 'b' && U.pendA) { const [x, y] = toPx(L, U.pendA.x, U.pendA.y); g.save(); g.strokeStyle = cssv('--accent'); g.lineWidth = 2; g.beginPath(); g.arc(x, y, 8, 0, 7); g.stroke(); g.restore(); }
    drawThreats(g, L);
  }
  // protect objective: a ring on each protected unit; the risk rose and station arrows through the screen map code when this is the headline
  function drawScreenRing(g, L, v, fake) {
    const o = { unitIds: v.ids || [] };
    g.save(); g.strokeStyle = cssv('--accent'); g.lineWidth = 1.6; g.setLineDash([4, 3]);
    for (const id of o.unitIds || []) { const p = unit(id); if (!p) continue; const [x, y] = toPx(L, p.x, p.y); g.beginPath(); g.arc(x, y, 15, 0, 7); g.stroke(); }
    g.restore();
    if (fake && (fake.plan || (fake.a && fake.a.sectors))) draw(g, L, true);
  }
  // threat start areas: a dashed red box, a sector wedge from its unit; T1, T2 labels
  function drawThreats(g, L) {
    const red = cssv('--tgt'); g.save(); g.font = '600 11px ' + cssv('--body'); g.textAlign = 'center';
    (U.prob.threats || []).forEach((T, i) => { const s = T.start || {};
      if (s.kind === 'box' && s.box) { const [x0, y0] = toPx(L, s.box.x0, s.box.y1), [x1, y1] = toPx(L, s.box.x1, s.box.y0); g.globalAlpha = 0.08; g.fillStyle = red; g.fillRect(x0, y0, x1 - x0, y1 - y0); g.globalAlpha = 0.9; g.strokeStyle = red; g.lineWidth = 1.4; g.setLineDash([6, 4]); g.strokeRect(x0, y0, x1 - x0, y1 - y0); g.setLineDash([]); g.fillStyle = red; g.fillText(`T${i + 1} start`, (x0 + x1) / 2, y0 - 4); }
      else if (s.kind === 'sector') { const p = unit(s.unitId); if (!p) return; const c = Number.isFinite(p.order && p.order.course) ? p.order.course : p.course || 0, r = (s.rangeNm || [5, 15]).map(n => n * P2_NM * L.k), [px, py] = toPx(L, p.x, p.y), a0 = (c + (s.fromDeg || 0) - 90) * Math.PI / 180, a1 = (c + (s.toDeg ?? 90) - 90) * Math.PI / 180;
        g.globalAlpha = 0.1; g.fillStyle = red; g.beginPath(); g.arc(px, py, r[1], a0, a1); g.arc(px, py, r[0], a1, a0, true); g.closePath(); g.fill(); g.globalAlpha = 0.9; g.strokeStyle = red; g.lineWidth = 1.2; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]);
        const m = (a0 + a1) / 2; g.fillStyle = red; g.fillText(`T${i + 1}`, px + (r[1] + 10) * Math.cos(m), py + (r[1] + 10) * Math.sin(m)); }
    });
    if (U.pick && U.pick.thr !== undefined && U.pendA) { const [x, y] = toPx(L, U.pendA.x, U.pendA.y); g.strokeStyle = red; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 8, 0, 7); g.stroke(); }
    g.restore();
  }
  // Operator detail of a custom problem: one tab per objective (that objective's tables through the four missions' detail code), units with
  // their tasks, reasons with a delta column per objective, blind spots, then the shared tabs.
  function customDetail(S, a, barW) {
    const R = U.res, L = objLabels(), O = objs(), tab = U.opTab;
    if (/^o\d+$/.test(tab)) {
      const i = +tab.slice(1), o = O[i], rows = p2ObjRows(R, a, S.key, U.prob, names), r = rows[i];
      const head = `<p class="hint"><b>${i + 1}. ${p2Esc(L[i] || '')}</b>: ${p2Esc((P2_OBJ[o && o.kind] || ['', ''])[1])}${r ? ` Value <b>${p2ObjValue(r)}</b>${r.unit === 'losses' || r.kind === 'ownLosses' ? '' : ` (${p2Range(r.lo, r.hi)})`}${p2MustText(r) ? `, must ${r.kind === 'ownLosses' ? 'stay' : 'reach'} ${p2MustText(r)}: ${p2MustMet(r) ? 'met' : 'not met'}` : ''}.` : ''}</p>`;
      const v = objView(i, S); if (!v || !v.a || !Object.keys(v.a).length) return head + '<p class="hint">No per-area breakdown for this objective in this result.</p>';
      let h = ''; const keepTab = U.opTab; U.opTab = 'sectors';
      withView(v, { plan: v.plan, a: v.a, label: S.label, key: S.key }, () => { h = v.kind === 'area' ? areaDetail(U.viewS, v.a, ageom(), barW) : v.kind === 'prosecute' ? prosDetail(U.viewS, v.a, barW) : v.kind === 'barrier' ? barrierSectors(v.a, barW) : screenSectors(v.a, barW); });
      U.opTab = keepTab; return head + h;
    }
    if (tab === 'units') {
      const plan = S.plan; if (!plan) return '<p class="hint">The current setup: each unit on its Scenario course. Optimise for a plan.</p>';
      const why = id => ((R && S.key === 'rec' && R.reasons) || []).filter(r => (r.unitIds || []).includes(id)).map(r => p2Esc(r.text)).join('; ');
      const rs = R && S.key === 'rec' && (R.reasons || []).length ? `<table class="p2T"><caption>Why: each change undone in turn, measured on the same runs (points per objective; losses in ships)</caption><thead><tr><th>Change</th>${O.map((o, i) => `<th>${i + 1}</th>`).join('')}</tr></thead><tbody>${R.reasons.map(r => `<tr><td>${p2Esc(r.text)}</td>${O.map((o, i) => { const d = Array.isArray(r.deltas) ? r.deltas[i] : i === 0 ? p2Delta(r) : null; return `<td>${Number.isFinite(d) ? (o.kind === 'ownLosses' ? (d >= 0 ? '−' : '+') + Math.abs(d).toFixed(2) : p2Pts(d)) : '–'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>` : '';
      return `<table class="p2T"><caption>${p2Esc(S.label)}: each unit's task and sensors</caption><thead><tr><th>Unit</th><th>Task</th><th>Sensors</th><th>Reason</th></tr></thead><tbody>${(plan.units || []).map(u => `<tr><td>${p2Esc(names(u.id))}</td><td>${p2Esc(p2PlanIsCustom(plan) ? p2TaskText(u, L) : u.station ? 'screen ' + p2StationText(u.station) : u.patrol ? 'patrol' : u.helo ? p2HeloText(u.helo) : u.role || '–')}</td><td>${(u.sensors || []).map(p2SensorText).map(p2Esc).join('<br>') || '–'}</td><td>${why(u.id) || '<span class="hint">–</span>'}</td></tr>`).join('')}</tbody></table>
        <p class="hint">Sonobuoys: ${Array.isArray(plan.buoys) && plan.buoys.length ? plan.buoys.map(b => `${b.n} ${b.type === 'buoyA' ? 'active' : 'passive'} as a ${b.kind} for ${p2Esc(L[b.obj] || '')}`).join('; ') : plan.buoys && plan.buoys.n ? `${plan.buoys.n} buoys` : 'none planned'}.</p>${rs}`;
    }
    const all = a.blindspots || [], res = new Set(((R && S.key === 'rec' && R.residual) || []).map(b => b.text));
    const gl = (k, t, d) => { const B = all.filter(b => b.kind === k); return `<h4>${t} <span class="hint">${d}</span></h4>${B.length ? `<ul class="p2BL">${B.map(b => { const oi = Number.isInteger(b.objective) ? b.objective : 0; return `<li class="p2Risk-${k}"><b>${p2Esc(riskShort(b, oi))}</b> <span class="p2ObjTag">${oi + 1}. ${p2Esc(L[oi] || '')}</span>${res.has(b.text) ? ' · <i>remains after the recommendation</i>' : ''}<br>${p2Esc(b.detail || b.text)}${b.fix ? `<br>Fix: ${p2Esc(p2FixShort(b.fix))}` : k === 'environment' ? '<br>Cannot be closed: caused by the environment.' : ''}${p2FixEvidence(b) ? `<br><span class="hint">Evidence: ${p2Esc(p2FixEvidence(b))}</span>` : ''}</li>`; }).join('')}</ul>` : '<p class="hint">None.</p>'}`; };
    return gl('closable', 'Closable', 'with these assets, by another plan') + gl('needs-assets', 'Needs assets', 'closed only with another unit or helicopter') + gl('environment', 'Environment', 'cannot be closed: command must accept or avoid the risk');
  }
  function barrierSectors(a, barW) {
    const G = geom(); if (!G) return '';
    return `<table class="p2T"><caption>Detection along the line A to B (${(G.L / P2_NM).toFixed(1)} nm)</caption><thead><tr><th>Part of the line</th><th>Crossings</th><th>Detected first</th><th>Slipped through</th></tr></thead><tbody>${(a.segments || []).map(s => `<tr><td>${p2SegText(G, s.f0, s.f1)}</td><td>${s.crossings}</td><td>${s.pDetect === null ? '–' : barW(s.pDetect) + ' ' + p2Pct(s.pDetect)}</td><td>${p2Pct(s.missShare)}</td></tr>`).join('')}</tbody></table>`;
  }
  function screenSectors(a, barW) {
    return `<table class="p2T"><caption>Attacks by sector, relative to the protected unit's course (0° = ahead)</caption><thead><tr><th>Sector</th><th>Attacks</th><th>Detected first</th></tr></thead><tbody>${(a.sectors || []).map(s => `<tr><td>${p2SectorText(s)}</td><td>${barW(s.attackShare)} ${p2Pct(s.attackShare)}</td><td>${p2Pct(s.detectShare)}</td></tr>`).join('')}</tbody></table>
      <table class="p2T"><caption>Attacks by submarine depth</caption><thead><tr><th>Depth band</th><th>Attacks</th></tr></thead><tbody>${(a.depthBands || []).map(d => `<tr><td>${p2Esc(d.band)}</td><td>${barW(d.attackShare)} ${p2Pct(d.attackShare)}</td></tr>`).join('')}</tbody></table>`;
  }
  // bounds of every objective's geometry, the threat boxes and the force
  function fitCustom() {
    if (!ctx.fitTo) return; const xs = [], ys = [], add = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); } };
    for (const o of objs()) { if (o.a) add(o.a.x, o.a.y); if (o.b) add(o.b.x, o.b.y); if (o.box) { add(o.box.x0, o.box.y0); add(o.box.x1, o.box.y1); } if (o.pos) { const r = (o.escapeNm || 15) * P2_NM; add(o.pos.x - r, o.pos.y - r); add(o.pos.x + r, o.pos.y + r); }
      if (o.kind === 'protect') for (const id of o.unitIds || []) { const u = unit(id); if (u) { const r = ((U.prob.constraints && U.prob.constraints.maxStationNm) || 8) * P2_NM; add(u.x - r, u.y - r); add(u.x + r, u.y + r); } } }
    for (const T of U.prob.threats || []) if (T.start && T.start.box) { add(T.start.box.x0, T.start.box.y0); add(T.start.box.x1, T.start.box.y1); }
    for (const id of U.prob.forceIds) { const u = unit(id); if (u) add(u.x, u.y); }
    if (!xs.length) return; const m = 2 * P2_NM; ctx.fitTo(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m);
  }
  // ---------- map (command view) ----------
  function roseRadiusM(S) {
    let r = (U.prob.constraints.maxStationNm || 8) * P2_NM;
    if (S.plan) for (const u of S.plan.units) if (u.station) r = Math.max(r, u.station.rangeNm * P2_NM * 1.15);
    const h = hvu(); if (h) for (const id of U.prob.forceIds) { const u = unit(id); if (u && u.kind !== 'helicopter') r = Math.max(r, Math.hypot(u.x - h.x, u.y - h.y) * 1.1); }
    return Math.min(r, 25 * P2_NM);
  }
  // Barrier map: the line A-B shaded per segment by detection before crossing (green / amber / red as the light), hatched gaps that stay, a
  // threat-side arrow, each ship's patrol (station dot or segment) with a move arrow from where it is now, helicopter dip points, buoys.
  function drawBarrier(g, L) {
    const G = geom(); if (!G) return;
    const S = shown(), fg = cssv('--fg'), panel = cssv('--legendbg') || cssv('--panel'), acc = cssv('--accent'), px = q => toPx(L, q.x, q.y);
    const [ax, ay] = px(G.a), [bx, by] = px(G.b), len = Math.hypot(bx - ax, by - ay) || 1, tx = (bx - ax) / len, ty = (by - ay) / len, nx = -ty, ny = tx;
    /* screen normal of +n (map y is up, canvas y is down): +n map (nx, ny) maps to canvas (nx, -ny) */
    const nmx = G.nx, nmy = -G.ny;
    g.save();
    const segs = S && S.a.segments ? S.a.segments : [], blind = S ? (S.key === 'rec' && U.res && U.res.residual ? U.res.residual : S.a.blindspots || []) : [];
    g.lineCap = 'butt';
    if (segs.length) { g.globalAlpha = 1; g.strokeStyle = panel; g.lineWidth = 15; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
    if (segs.length) for (const sg of segs) { const [x0, y0] = px(p2LineAt(G, sg.f0)), [x1, y1] = px(p2LineAt(G, sg.f1)); g.globalAlpha = sg.pDetect === null ? 0.45 : 1; g.strokeStyle = p2DetTone(sg.pDetect); g.lineWidth = 9; g.setLineDash(sg.pDetect === null ? [4, 4] : []); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
    else { g.globalAlpha = 0.8; g.strokeStyle = fg; g.lineWidth = 2; g.setLineDash([8, 5]); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
    g.setLineDash([]);
    // gaps that stay: a hatched band across the line
    for (const b of blind) { if (!b.segment) continue; const [x0, y0] = px(p2LineAt(G, b.segment.f0)), [x1, y1] = px(p2LineAt(G, b.segment.f1)), w = 16;
      g.save(); g.beginPath(); g.moveTo(x0 + nx * w, y0 + ny * w); g.lineTo(x1 + nx * w, y1 + ny * w); g.lineTo(x1 - nx * w, y1 - ny * w); g.lineTo(x0 - nx * w, y0 - ny * w); g.closePath();
      g.globalAlpha = 1; g.strokeStyle = fg; g.lineWidth = 1.6; g.setLineDash(b.kind === 'environment' ? [] : [5, 3]); g.stroke(); g.clip(); g.globalAlpha = 0.55; g.lineWidth = 1; g.setLineDash([]);
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.hypot(x1 - x0, y1 - y0) + 2 * w; g.beginPath(); for (let d = -R; d < R; d += 7) { g.moveTo(cx + d - R, cy - R); g.lineTo(cx + d + R, cy + R); } g.stroke(); g.restore(); }
    // ends and per-segment figures
    g.font = '700 12px ' + cssv('--body'); g.textAlign = 'center'; g.globalAlpha = 1;
    for (const [x, y, t] of [[ax, ay, 'A'], [bx, by, 'B']]) { g.fillStyle = panel; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.strokeStyle = fg; g.lineWidth = 1.5; g.stroke(); g.fillStyle = fg; g.fillText(t, x, y + 4); }
    g.font = '700 11px ' + cssv('--mono');
    for (const sg of segs) if (sg.pDetect !== null) { const [x, y] = px(p2LineAt(G, (sg.f0 + sg.f1) / 2)), lx = x + nx * 24, ly = y + ny * 24; g.lineWidth = 3; g.strokeStyle = panel; g.strokeText(p2Pct(sg.pDetect), lx, ly + 4); g.fillStyle = fg; g.fillText(p2Pct(sg.pDetect), lx, ly + 4); }
    // threat side: an arrow toward the line from the threat side
    const from = U.prob.threat && U.prob.threat.from;
    if (from === 'right' || from === 'left') { const sg = from === 'right' ? 1 : -1, [mx, my] = px(p2LineAt(G, 0.5)), sx = mx + sg * nmx * 70, sy = my + sg * nmy * 70, ex = mx + sg * nmx * 28, ey = my + sg * nmy * 28, a = Math.atan2(ey - sy, ex - sx);
      g.strokeStyle = cssv('--tgt'); g.fillStyle = cssv('--tgt'); g.lineWidth = 2; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke(); g.setLineDash([]);
      g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex - 10 * Math.cos(a - 0.45), ey - 10 * Math.sin(a - 0.45)); g.lineTo(ex - 10 * Math.cos(a + 0.45), ey - 10 * Math.sin(a + 0.45)); g.closePath(); g.fill();
      g.font = '600 11px ' + cssv('--body'); g.fillText('threat', sx + sg * nmx * 12, sy + sg * nmy * 12 + 4); }
    if (U.pick === 'b' && U.pendA) { const [x, y] = px(U.pendA); g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 8, 0, 7); g.stroke(); g.fillStyle = acc; g.fillText('A', x, y - 12); }
    // patrols and move arrows
    const labels = [], plan = S && S.plan;
    if (plan) {
      for (const u of plan.units) {
        const p = unit(u.id); if (!p) continue; const [ux, uy] = px(p);
        if (u.patrol) {
          const q = u.patrol, off = q.offNm * P2_NM, c = p2LineAt(G, (q.f0 + q.f1) / 2, off), [cx, cy] = px(c), d = Math.hypot(cx - ux, cy - uy);
          g.globalAlpha = 1; g.strokeStyle = acc; g.fillStyle = acc; g.lineWidth = 2;
          if (q.pattern !== 'station') { const [x0, y0] = px(p2LineAt(G, q.f0, off)), [x1, y1] = px(p2LineAt(G, q.f1, off)); g.lineWidth = 4; g.setLineDash(q.pattern === 'sprint-drift' ? [10, 4, 3, 4] : []); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]); g.lineWidth = 2; }
          if (d > 14) { const a = Math.atan2(cy - uy, cx - ux), ex = cx - 7 * Math.cos(a), ey = cy - 7 * Math.sin(a); g.beginPath(); g.moveTo(ux + 9 * Math.cos(a), uy + 9 * Math.sin(a)); g.lineTo(ex, ey); g.stroke();
            g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx - 11 * Math.cos(a - 0.4), cy - 11 * Math.sin(a - 0.4)); g.lineTo(cx - 11 * Math.cos(a + 0.4), cy - 11 * Math.sin(a + 0.4)); g.closePath(); g.fill(); }
          g.beginPath(); g.arc(cx, cy, 5, 0, 7); g.stroke();
          labels.push({ x: cx, y: cy, t: `${p.name}: ${p2PatrolText(q, G)}` });
        } else if (u.helo) {
          if (u.helo.pattern === 'dip-line') { const n = Math.max(2, Math.min(6, Math.round((u.helo.f1 - u.helo.f0) * G.L / (4 * P2_NM)) + 1)); g.strokeStyle = cssv('--sonar'); g.lineWidth = 1.6; for (let i = 0; i < n; i++) { const [x, y] = px(p2LineAt(G, u.helo.f0 + (u.helo.f1 - u.helo.f0) * i / (n - 1))); g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 6, y); g.lineTo(x, y + 6); g.lineTo(x - 6, y); g.closePath(); g.stroke(); } }
          labels.push({ x: ux, y: uy + 34, t: `${p.name}: ${p2HeloText(u.helo)}` });
        }
      }
      if (plan.buoys) { const b = plan.buoys; g.fillStyle = cssv('--sonar'); for (let i = 0; i < b.n; i++) { const [x, y] = px(p2LineAt(G, b.f0 + (b.f1 - b.f0) * (b.n === 1 ? 0.5 : i / (b.n - 1)), b.offNm * P2_NM)); g.globalAlpha = 0.9; g.beginPath(); g.arc(x, y, 3.2, 0, 7); g.fill(); } }
    }
    g.font = '600 12px ' + cssv('--body'); g.textAlign = 'left'; const placed = [];
    for (const l of labels) { const w = g.measureText(l.t).width + 10; let x = l.x + 9, y = l.y - 20; if (x + w > L.x0 + L.side) x = l.x - 9 - w; x = Math.max(L.x0 + 2, Math.min(x, L.x0 + L.side - w - 2)); y = Math.max(L.y0 + 2, y);
      for (let k = 0; k < 8 && placed.some(q => x < q.x + q.w && x + w > q.x && y < q.y + 18 && y + 18 > q.y); k++) y += 19;
      placed.push({ x, y, w }); g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(x, y, w, 18); g.globalAlpha = 1; g.strokeStyle = acc; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, 17); g.fillStyle = fg; g.fillText(l.t, x + 5, y + 13); }
    if (S && !U.noLegend) {
      const items = [['line', 'Line colour: detection before crossing (green ≥ 90 %, red < 70 %)'], ['hatch', 'Hatched: gap that stays']]; if (plan) items.push(['arrow', `Arrow: move to patrol (${S.label})`]);
      g.font = '11px ' + cssv('--body'); const lw = Math.max(...items.map(i => g.measureText(i[1]).width)) + 34, lx = L.x0 + 6, ly = L.y0 + L.side - 8 - items.length * 17 - 6;
      g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(lx, ly, lw, items.length * 17 + 8); g.globalAlpha = 1; g.strokeStyle = cssv('--line'); g.strokeRect(lx + 0.5, ly + 0.5, lw - 1, items.length * 17 + 7);
      items.forEach(([k, t], i) => { const y = ly + 6 + i * 17; if (k === 'line') { for (const [j, c] of [[0, 0], [1, 0.8], [2, 1]]) { g.fillStyle = p2DetTone(c); g.fillRect(lx + 6 + j * 5.5, y + 4, 5, 6); } } else if (k === 'hatch') { g.strokeStyle = fg; g.strokeRect(lx + 6.5, y + 2.5, 15, 9); g.beginPath(); for (let d = 0; d < 16; d += 4) { g.moveTo(lx + 6 + d, y + 2); g.lineTo(lx + 6 + d + 6, y + 11); } g.globalAlpha = 0.6; g.stroke(); } else { g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.moveTo(lx + 6, y + 7); g.lineTo(lx + 20, y + 7); g.stroke(); g.lineWidth = 1; }
        g.globalAlpha = 1; g.fillStyle = fg; g.fillText(t, lx + 28, y + 11); });
    }
    g.restore();
  }
  // Area map: the box shaded per cell by "detected if it stays there" (traffic-light colours), the cells' figures, hatched blind spots that stay,
  // each ship's search pattern (sub-area outline and track) with a move arrow from where it is now, helicopter dip points and the buoy field.
  /* global parPatrolPoints, parDipPoints, parBuoyPoints */
  function drawArea(g, L) {
    const G = ageom(); if (!G) return;
    const S = shown(), fg = cssv('--fg'), panel = cssv('--legendbg') || cssv('--panel'), acc = cssv('--accent'), px = q => toPx(L, q.x, q.y);
    const rect = q => { const [x0, y0] = px(p2AreaAt(G, q.u0, q.v1)), [x1, y1] = px(p2AreaAt(G, q.u1, q.v0)); return [x0, y0, x1 - x0, y1 - y0]; };
    g.save();
    const cells = S && S.a.cells ? S.a.cells : [], blind = S ? (S.key === 'rec' && U.res && U.res.residual ? U.res.residual : S.a.blindspots || []) : [];
    // a low-data cell (pStay null) shows its neighbour-pooled estimate (pPool, v60) faintly with a dashed inner outline; grey only when even that is missing
    for (const c of cells) { const [x, y, w, h] = rect(c), low = c.pStay === null, pv = low ? p2CellP(c) : c.pStay; g.globalAlpha = low ? (pv === null ? 0.1 : 0.16) : 0.3; g.fillStyle = p2DetTone(pv); g.fillRect(x, y, w, h);
      if (low && pv !== null) { g.globalAlpha = 0.8; g.strokeStyle = p2DetTone(pv); g.lineWidth = 1.5; g.setLineDash([4, 4]); g.strokeRect(x + 3, y + 3, w - 6, h - 6); g.setLineDash([]); } }
    g.globalAlpha = 0.35; g.strokeStyle = fg; g.lineWidth = 0.6;
    for (let i = 1; i < G.nx; i++) { const [x, y0] = px(p2AreaAt(G, i / G.nx, 1)), [, y1] = px(p2AreaAt(G, i / G.nx, 0)); g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); }
    for (let j = 1; j < G.ny; j++) { const [x0, y] = px(p2AreaAt(G, 0, j / G.ny)), [x1] = px(p2AreaAt(G, 1, j / G.ny)); g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
    { const [x, y, w, h] = rect({ u0: 0, v0: 0, u1: 1, v1: 1 }); g.globalAlpha = 0.9; g.lineWidth = 2; g.setLineDash(cells.length ? [] : [8, 5]); g.strokeRect(x, y, w, h); g.setLineDash([]); }
    // blind spots that stay: hatched
    for (const b of blind) { if (!b.box) continue; const [x, y, w, h] = rect(b.box); g.save(); g.beginPath(); g.rect(x, y, w, h); g.globalAlpha = 1; g.strokeStyle = fg; g.lineWidth = 1.6; g.setLineDash(b.kind === 'environment' ? [] : [5, 3]); g.stroke(); g.clip(); g.globalAlpha = 0.5; g.lineWidth = 1; g.setLineDash([]);
      g.beginPath(); for (let d = -h; d < w + h; d += 8) { g.moveTo(x + d, y); g.lineTo(x + d + h, y + h); } g.stroke(); g.restore(); }
    g.font = '700 11px ' + cssv('--mono'); g.textAlign = 'center'; g.globalAlpha = 1;
    for (const c of cells) { const low = c.pStay === null, pv = low ? p2CellP(c) : c.pStay; if (pv === null) continue; const [x, y] = px(p2AreaAt(G, (c.u0 + c.u1) / 2, (c.v0 + c.v1) / 2)), t = low ? '~' + p2Pct(pv) : p2Pct(pv);
      g.font = (low ? 'italic 400 11px ' : '700 11px ') + cssv('--mono'); g.globalAlpha = low ? 0.85 : 1; g.lineWidth = low ? 2 : 3; g.strokeStyle = panel; g.strokeText(t, x, y + 4); g.fillStyle = fg; g.fillText(t, x, y + 4);
      if (low) { g.font = '400 9px ' + cssv('--mono'); g.lineWidth = 1.5; g.strokeText('low data', x, y + 16); g.fillText('low data', x, y + 16); } }
    g.globalAlpha = 1; g.font = '700 11px ' + cssv('--mono');
    if (U.pick === 'b' && U.pendA) { const [x, y] = px(U.pendA); g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 8, 0, 7); g.stroke(); }
    // search patterns and move arrows
    const labels = [], plan = S && S.plan;
    if (plan) {
      for (const u of plan.units) {
        const p = unit(u.id); if (!p) continue; const [ux, uy] = px(p);
        if (u.patrol) {
          const q = u.patrol, pts = typeof parPatrolPoints === 'function' ? parPatrolPoints(G, q, u.id) : null, [bx, by, bw, bh] = rect(q);
          g.globalAlpha = 0.7; g.strokeStyle = acc; g.lineWidth = 1; g.setLineDash([3, 3]); g.strokeRect(bx, by, bw, bh); g.setLineDash([]); g.globalAlpha = 1; g.lineWidth = 2;
          if (pts && pts.length) { g.beginPath(); pts.forEach((m, i) => { const [x, y] = px(m); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.setLineDash(q.pattern === 'random' ? [6, 4] : []); g.stroke(); g.setLineDash([]); }
          const st = pts && pts.length ? pts[0] : p2AreaAt(G, (q.u0 + q.u1) / 2, (q.v0 + q.v1) / 2), [cx, cy] = px(st), d = Math.hypot(cx - ux, cy - uy);
          g.fillStyle = acc;
          if (d > 14) { const a = Math.atan2(cy - uy, cx - ux), ex = cx - 7 * Math.cos(a), ey = cy - 7 * Math.sin(a); g.beginPath(); g.moveTo(ux + 9 * Math.cos(a), uy + 9 * Math.sin(a)); g.lineTo(ex, ey); g.stroke();
            g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx - 11 * Math.cos(a - 0.4), cy - 11 * Math.sin(a - 0.4)); g.lineTo(cx - 11 * Math.cos(a + 0.4), cy - 11 * Math.sin(a + 0.4)); g.closePath(); g.fill(); }
          g.beginPath(); g.arc(cx, cy, 5, 0, 7); g.stroke();
          labels.push({ x: bx + bw / 2, y: by + 14, t: `${p.name}: ${P2_PAT[q.pattern] || q.pattern}` });
        } else if (u.helo) {
          if (u.helo.pattern === 'dip-area' && typeof parDipPoints === 'function') { g.strokeStyle = cssv('--sonar'); g.lineWidth = 1.6; g.globalAlpha = 1; for (const m of parDipPoints(G, u.helo)) { const [x, y] = px(m); g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 6, y); g.lineTo(x, y + 6); g.lineTo(x - 6, y); g.closePath(); g.stroke(); } }
          labels.push({ x: ux, y: uy + 34, t: `${p.name}: ${p2HeloText(u.helo)}` });
        }
      }
      if (plan.buoys && typeof parBuoyPoints === 'function') { g.fillStyle = cssv('--sonar'); g.globalAlpha = 0.9; for (const m of parBuoyPoints(G, plan.buoys)) { const [x, y] = px(m); g.beginPath(); g.arc(x, y, 3.2, 0, 7); g.fill(); } }
    }
    g.font = '600 12px ' + cssv('--body'); g.textAlign = 'left'; const placed = [];
    for (const l of labels) { const w = g.measureText(l.t).width + 10; let x = l.x - w / 2, y = l.y - 20; x = Math.max(L.x0 + 2, Math.min(x, L.x0 + L.side - w - 2)); y = Math.max(L.y0 + 2, y);
      for (let k = 0; k < 8 && placed.some(q => x < q.x + q.w && x + w > q.x && y < q.y + 18 && y + 18 > q.y); k++) y += 19;
      placed.push({ x, y, w }); g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(x, y, w, 18); g.globalAlpha = 1; g.strokeStyle = acc; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, 17); g.fillStyle = fg; g.fillText(l.t, x + 5, y + 13); }
    if (S && !U.noLegend) {
      const items = [['line', `Cell colour: detected if it stays there ${p2Hours((S.a.second && S.a.second.totH) || U.prob.durationH)} (green ≥ 90 %, red < 70 %)`], ['hatch', 'Hatched: blind spot that stays']]; if (cells.some(c => c.pStay === null && p2CellP(c) !== null)) items.push(['low', '~ faint, dashed: low data, pooled with neighbouring cells']); if (plan) items.push(['arrow', `Arrow and track: search pattern (${S.label})`]);
      g.font = '11px ' + cssv('--body'); const lw = Math.max(...items.map(i => g.measureText(i[1]).width)) + 34, lx = L.x0 + 6, ly = L.y0 + L.side - 8 - items.length * 17 - 6;
      g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(lx, ly, lw, items.length * 17 + 8); g.globalAlpha = 1; g.strokeStyle = cssv('--line'); g.strokeRect(lx + 0.5, ly + 0.5, lw - 1, items.length * 17 + 7);
      items.forEach(([k, t], i) => { const y = ly + 6 + i * 17; if (k === 'line') { for (const [j, c] of [[0, 0], [1, 0.8], [2, 1]]) { g.fillStyle = p2DetTone(c); g.globalAlpha = 0.6; g.fillRect(lx + 6 + j * 5.5, y + 2, 5, 10); } g.globalAlpha = 1; } else if (k === 'low') { g.strokeStyle = fg; g.lineWidth = 1.2; g.setLineDash([3, 2]); g.strokeRect(lx + 6.5, y + 2.5, 15, 9); g.setLineDash([]); g.lineWidth = 1; } else if (k === 'hatch') { g.strokeStyle = fg; g.strokeRect(lx + 6.5, y + 2.5, 15, 9); g.beginPath(); for (let d = 0; d < 16; d += 4) { g.moveTo(lx + 6 + d, y + 2); g.lineTo(lx + 6 + d + 6, y + 11); } g.globalAlpha = 0.6; g.stroke(); } else { g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.moveTo(lx + 6, y + 7); g.lineTo(lx + 20, y + 7); g.stroke(); g.lineWidth = 1; }
        g.globalAlpha = 1; g.fillStyle = fg; g.fillText(t, lx + 28, y + 11); });
    }
    g.restore();
  }
  // Prosecution map: datum cross and error circle (course arrow when known), furthest-on circle (6 kn), escape ring, the 8-wedge escape rose
  // (shaded by the share of runs that got away, hatched where the risk stays), buoy ring, search patterns with move arrows, screen stations,
  // dip points, the HVU's opening arrow; in doctrine mode a caption instead of patterns.
  /* global pprPatternPoints */
  function drawProsecute(g, L) {
    const D = datum(); if (!D) return;
    const S = shown(), fg = cssv('--fg'), red = cssv('--tgt'), panel = cssv('--legendbg') || cssv('--panel'), acc = cssv('--accent'), px = q => toPx(L, q.x, q.y), [dx, dy] = px(D);
    const rFo = p2FurthestOn(D, 6) * P2_NM * L.k, rEs = (U.prob.threat.escapeNm || 15) * P2_NM * L.k, rEr = D.errorNm * P2_NM * L.k, ang = b => (b - 90) * Math.PI / 180;
    g.save();
    const sectors = S && S.a.sectors ? S.a.sectors : [], mx = Math.max(1e-6, ...sectors.map(q => q.escapeShare || 0)), blind = S ? (S.key === 'rec' && U.res && U.res.residual ? U.res.residual : S.a.blindspots || []) : [];
    const wedge = (a0, a1) => { g.beginPath(); g.arc(dx, dy, rEs, ang(a0), ang(a1)); g.arc(dx, dy, Math.min(rFo, rEs - 4), ang(a1), ang(a0), true); g.closePath(); };
    for (const q of sectors) { if (!(q.escapeShare > 0)) continue; wedge(q.fromDeg, q.fromDeg + p2Wrap(q.toDeg - q.fromDeg || 360)); g.fillStyle = red; g.globalAlpha = 0.55 * Math.pow(q.escapeShare / mx, 1.2); g.fill(); }
    for (const b of blind) { if (!b.sector) continue; const a0 = b.sector.fromDeg, a1 = a0 + (p2Wrap(b.sector.toDeg - a0) || 360); g.save(); wedge(a0, a1); g.globalAlpha = 1; g.strokeStyle = fg; g.lineWidth = 1.6; g.setLineDash(b.kind === 'environment' ? [] : [5, 3]); g.stroke(); g.clip(); g.globalAlpha = 0.5; g.lineWidth = 1; g.setLineDash([]);
      g.beginPath(); for (let d = -2 * rEs; d < 2 * rEs; d += 8) { g.moveTo(dx + d - rEs, dy - rEs); g.lineTo(dx + d + rEs, dy + rEs); } g.stroke(); g.restore();
      const m = ang((a0 + a1) / 2), lx = dx + (rEs + 14) * Math.cos(m), ly = dy + (rEs + 14) * Math.sin(m); g.font = '600 11px ' + cssv('--body'); g.textAlign = 'center'; g.globalAlpha = 1; g.lineWidth = 3; g.strokeStyle = panel; const t = b.kind === 'environment' ? 'UNMITIGABLE' : b.kind === 'needs-assets' ? 'Needs assets' : 'Closable'; g.strokeText(t, lx, ly + 4); g.fillStyle = fg; g.fillText(t, lx, ly + 4); }
    g.globalAlpha = 0.9; g.strokeStyle = fg; g.lineWidth = 1; g.beginPath(); g.arc(dx, dy, rEr, 0, 7); g.stroke();
    g.setLineDash([7, 5]); g.beginPath(); g.arc(dx, dy, rFo, 0, 7); g.stroke(); g.setLineDash([2, 4]); g.globalAlpha = 0.55; g.beginPath(); g.arc(dx, dy, rEs, 0, 7); g.stroke(); g.setLineDash([]);
    g.globalAlpha = 1; g.strokeStyle = red; g.lineWidth = 2.4; g.beginPath(); g.moveTo(dx - 8, dy - 8); g.lineTo(dx + 8, dy + 8); g.moveTo(dx + 8, dy - 8); g.lineTo(dx - 8, dy + 8); g.stroke();
    if (Number.isFinite(D.courseDeg)) { const e = px(p2PolarXY(D, D.courseDeg, Math.max(1.5, D.errorNm))); g.strokeStyle = red; g.lineWidth = 2; g.beginPath(); g.moveTo(dx, dy); g.lineTo(e[0], e[1]); g.stroke(); }
    g.font = '600 11px ' + cssv('--body'); g.textAlign = 'left'; g.fillStyle = fg; g.lineWidth = 3; g.strokeStyle = panel;
    for (const [t, x, y] of [[`Datum, ${D.timeLateMin} min late`, dx + 11, dy - 10], [`Furthest-on (6 kn)`, dx + rFo * 0.71 + 4, dy - rFo * 0.71 - 4]]) { g.strokeText(t, x, y); g.fillText(t, x, y); }
    if (U.pick === 'd') { g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.arc(dx, dy, 12, 0, 7); g.stroke(); }
    const labels = [], plan = S && S.plan;
    if (plan) {
      if (plan.buoys) { g.globalAlpha = 1; g.strokeStyle = cssv('--sonar'); g.fillStyle = cssv('--sonar'); g.lineWidth = 1.5; for (let i = 0; i < plan.buoys.n; i++) { const [x, y] = px(p2PolarXY(D, i * 360 / plan.buoys.n, plan.buoys.radiusNm)); g.beginPath(); g.arc(x, y, 3.4, 0, 7); if (plan.buoys.type === 'buoyA') g.fill(); else g.stroke(); } }
      const h = hvu();
      for (const u of plan.units || []) {
        const p = unit(u.id); if (!p) continue; const [ux, uy] = px(p);
        let tgt = null;
        if (u.role === 'screen' && u.station && h) tgt = p2StationXY(h, Number.isFinite(h.course) ? h.course : 0, u.station);
        else if (plan.search === 'planned' && u.pattern && !u.helo) {
          const pts = typeof pprPatternPoints === 'function' ? pprPatternPoints(D, u.pattern) : null;
          if (pts && pts.length) { g.globalAlpha = 0.85; g.strokeStyle = acc; g.lineWidth = 1.4; g.beginPath(); pts.forEach((m, i) => { const [x, y] = px(m); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.stroke(); tgt = pts[0]; }
        }
        if (u.helo && plan.search === 'planned' && u.helo.pattern !== 'reserve') { const pts = p2ProsDips(D, u.helo); g.strokeStyle = cssv('--sonar'); g.lineWidth = 1.6; g.globalAlpha = 0.4; g.beginPath(); pts.forEach((m, i) => { const [x, y] = px(m); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.globalAlpha = 1; for (const m of pts) { const [x, y] = px(m); g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 6, y); g.lineTo(x, y + 6); g.lineTo(x - 6, y); g.closePath(); g.stroke(); } labels.push({ x: ux, y: uy + 34, t: `${p.name}: ${p2HeloText(u.helo)}` }); }
        if (tgt) { const [cx, cy] = px(tgt), d = Math.hypot(cx - ux, cy - uy); g.globalAlpha = 1; g.strokeStyle = acc; g.fillStyle = acc; g.lineWidth = 2;
          if (d > 14) { const a = Math.atan2(cy - uy, cx - ux), ex = cx - 7 * Math.cos(a), ey = cy - 7 * Math.sin(a); g.beginPath(); g.moveTo(ux + 9 * Math.cos(a), uy + 9 * Math.sin(a)); g.lineTo(ex, ey); g.stroke(); g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx - 11 * Math.cos(a - 0.4), cy - 11 * Math.sin(a - 0.4)); g.lineTo(cx - 11 * Math.cos(a + 0.4), cy - 11 * Math.sin(a + 0.4)); g.closePath(); g.fill(); }
          labels.push({ x: (ux + cx) / 2, y: (uy + cy) / 2, t: `${p.name}: ${p2RoleText(u, plan.search)}` }); }
      }
      if (plan.hvu && plan.hvu.open && h) { const b = Math.atan2(h.x - D.x, h.y - D.y) * 180 / Math.PI, e = px(p2PolarXY(h, b, 4)), [hx, hy] = px(h); g.strokeStyle = acc; g.lineWidth = 2; g.setLineDash([6, 3]); g.beginPath(); g.moveTo(hx, hy); g.lineTo(e[0], e[1]); g.stroke(); g.setLineDash([]); labels.push({ x: e[0], y: e[1], t: `${h.name}: opens the datum` }); }
      if (plan.search !== 'planned') { g.font = '600 12px ' + cssv('--body'); g.textAlign = 'center'; g.globalAlpha = 1; g.lineWidth = 3; g.strokeStyle = panel; const t = 'Doctrine search: the SAU and helicopter search the datum'; g.strokeText(t, dx, dy + rFo + 18); g.fillStyle = fg; g.fillText(t, dx, dy + rFo + 18); }
    }
    g.font = '600 12px ' + cssv('--body'); g.textAlign = 'left'; const placed = [];
    for (const l of labels) { const w = g.measureText(l.t).width + 10; let x = l.x + 9, y = l.y - 20; if (x + w > L.x0 + L.side) x = l.x - 9 - w; x = Math.max(L.x0 + 2, Math.min(x, L.x0 + L.side - w - 2)); y = Math.max(L.y0 + 2, y);
      for (let k = 0; k < 8 && placed.some(q => x < q.x + q.w && x + w > q.x && y < q.y + 18 && y + 18 > q.y); k++) y += 19;
      placed.push({ x, y, w }); g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(x, y, w, 18); g.globalAlpha = 1; g.strokeStyle = acc; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, 17); g.fillStyle = fg; g.fillText(l.t, x + 5, y + 13); }
    if (S && !U.noLegend) {
      const items = [['risk', 'Wedges: which way the runs got away (darker = more)'], ['hatch', 'Hatched: escape route that stays']]; if (plan && plan.search === 'planned') items.push(['arrow', `Arrow and track: search pattern (${S.label})`]);
      g.font = '11px ' + cssv('--body'); const lw = Math.max(...items.map(i => g.measureText(i[1]).width)) + 34, lx = L.x0 + 6, ly = L.y0 + L.side - 8 - items.length * 17 - 6;
      g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(lx, ly, lw, items.length * 17 + 8); g.globalAlpha = 1; g.strokeStyle = cssv('--line'); g.strokeRect(lx + 0.5, ly + 0.5, lw - 1, items.length * 17 + 7);
      items.forEach(([k, t], i) => { const y = ly + 6 + i * 17; if (k === 'risk') { g.fillStyle = red; g.globalAlpha = 0.5; g.fillRect(lx + 6, y + 2, 16, 10); } else if (k === 'hatch') { g.strokeStyle = fg; g.strokeRect(lx + 6.5, y + 2.5, 15, 9); g.beginPath(); for (let d = 0; d < 16; d += 4) { g.moveTo(lx + 6 + d, y + 2); g.lineTo(lx + 6 + d + 6, y + 11); } g.globalAlpha = 0.6; g.stroke(); } else { g.strokeStyle = acc; g.lineWidth = 2; g.beginPath(); g.moveTo(lx + 6, y + 7); g.lineTo(lx + 20, y + 7); g.stroke(); g.lineWidth = 1; }
        g.globalAlpha = 1; g.fillStyle = fg; g.fillText(t, lx + 28, y + 11); });
    }
    g.restore();
  }
  function draw(g, L) {
    if (isCust()) { drawCustom(g, L); return; }
    if (isPros()) { drawProsecute(g, L); return; }
    if (isArea()) { drawArea(g, L); return; }
    if (bar()) { drawBarrier(g, L); return; }
    const S = shown(), h = hvu(); if (!S || !h) return;
    const [hx, hy] = toPx(L, h.x, h.y), c0 = course(), rPx = Math.max(60, Math.min(L.side * 0.42, roseRadiusM(S) * L.k));
    const sectors = S.a.sectors || [], mx = Math.max(1e-6, ...sectors.map(s => s.attackShare || 0)), red = cssv('--tgt'), fg = cssv('--fg'), panel = cssv('--legendbg') || cssv('--panel');
    const blind = (S.key === 'rec' && U.res && U.res.residual ? U.res.residual : S.a.blindspots || []);
    const ang = rel => (c0 + rel - 90) * Math.PI / 180;
    const sectorPath = (a0, a1, r0) => { g.beginPath(); g.moveTo(hx + r0 * Math.cos(ang(a0)), hy + r0 * Math.sin(ang(a0))); g.arc(hx, hy, rPx, ang(a0), ang(a1)); g.arc(hx, hy, r0, ang(a1), ang(a0), true); g.closePath(); };
    g.save();
    // risk rose: 12 sectors relative to the HVU's course, shaded by their share of attacks
    for (const s of sectors) { sectorPath(s.fromDeg, s.toDeg, 12); g.fillStyle = red; g.globalAlpha = 0.6 * Math.pow((s.attackShare || 0) / mx, 1.3); g.fill(); }
    g.globalAlpha = 0.5; g.strokeStyle = red; g.lineWidth = 1; g.beginPath(); g.arc(hx, hy, rPx, 0, 7); g.stroke();
    // blind spots that stay: outlined with hatching
    for (const b of blind) { if (!b.sector) continue; g.save(); sectorPath(b.sector.fromDeg, b.sector.toDeg, 12); g.globalAlpha = 1; g.strokeStyle = fg; g.lineWidth = 1.6; g.setLineDash(b.kind === 'environment' ? [] : [5, 3]); g.stroke(); g.clip(); g.globalAlpha = 0.55; g.lineWidth = 1; g.setLineDash([]);
      g.beginPath(); for (let d = -rPx * 2; d < rPx * 2; d += 7) { g.moveTo(hx + d - rPx, hy - rPx); g.lineTo(hx + d + rPx, hy + rPx); } g.stroke(); g.restore(); }
    // ahead tick and the share of the worst sector
    g.globalAlpha = 0.9; g.strokeStyle = fg; g.lineWidth = 1.4; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(hx + 14 * Math.cos(ang(0)), hy + 14 * Math.sin(ang(0))); g.lineTo(hx + (rPx + 10) * Math.cos(ang(0)), hy + (rPx + 10) * Math.sin(ang(0))); g.stroke(); g.setLineDash([]);
    g.font = '600 11px ' + cssv('--body'); g.fillStyle = fg; g.textAlign = 'center'; g.fillText('ahead', hx + (rPx + 20) * Math.cos(ang(0)), hy + (rPx + 20) * Math.sin(ang(0)) + 4);
    const worst = sectors.slice().sort((x, y) => y.attackShare - x.attackShare)[0];
    // v71: the share label goes where it is clearest of the units' own markers and names (it used to sit on a unit at the ring)
    const unitPx = state.platforms.filter(q => q.side === 'blue').map(q => toPx(L, q.x, q.y)), roseLbl = [];
    if (worst) { const m = p2Mid(worst), cand = [0.86, 0.68, 0.52, 0.95].map(k => { const tx = hx + rPx * k * Math.cos(ang(m)), ty = hy + rPx * k * Math.sin(ang(m)); return { tx, ty, d: Math.min(Infinity, ...unitPx.flatMap(([x, y]) => [Math.hypot(x - tx, (y - ty) * 1.6), Math.hypot(x + 45 - tx, (y - 6 - ty) * 1.6)])) }; });   /* marker and its name label (drawn to its right) */
      const best = cand.find(c => c.d > 52) || cand.slice().sort((a, b) => b.d - a.d)[0], tx = best.tx, ty = best.ty;
      g.font = '700 12px ' + cssv('--mono'); g.lineWidth = 3; g.strokeStyle = panel; g.strokeText(p2Pct(worst.attackShare), tx, ty + 4); g.fillStyle = fg; g.fillText(p2Pct(worst.attackShare), tx, ty + 4);
      const w = g.measureText(p2Pct(worst.attackShare)).width + 6; roseLbl.push({ x: tx - w / 2, y: ty - 9, w }); }
    // optional layers (operator view)
    if (U.operator && U.layers.attacks) for (const q of S.a.attacks || []) { const b = (c0 + q.relBrgDeg) * Math.PI / 180, r = q.rangeKyd * 914.4, [x, y] = toPx(L, h.x + r * Math.sin(b), h.y + r * Math.cos(b)); g.globalAlpha = 0.8; g.strokeStyle = q.outcome === 'hit' ? red : cssv('--muted'); g.lineWidth = 1.4; g.beginPath(); g.moveTo(x - 3, y - 3); g.lineTo(x + 3, y + 3); g.moveTo(x + 3, y - 3); g.lineTo(x - 3, y + 3); g.stroke(); }
    // v67: a station kept on another protected ship (station.ref) is drawn relative to that ship and its course
    const stXY = st => { const r = st.ref ? unit(st.ref) : null; return r ? p2StationXY(r, Number.isFinite(r.order && r.order.course) ? r.order.course : r.course || 0, st) : p2StationXY(h, c0, st); };
    if (U.operator && U.layers.coverage && S.plan) for (const u of S.plan.units) { const p = u.station ? stXY(u.station) : unit(u.id); if (!p) continue; for (const s of u.sensors || []) if (Number.isFinite(s.rangeKyd)) { const [x, y] = toPx(L, p.x, p.y); g.globalAlpha = 0.5; g.strokeStyle = cssv('--sonar'); g.setLineDash([4, 3]); g.beginPath(); g.arc(x, y, s.rangeKyd * 914.4 * L.k, 0, 7); g.stroke(); g.setLineDash([]); } }
    // move arrows and station labels
    const labels = [];
    /* v87: sensor changes are written on the map too (a recommendation that only switches a sonar to active showed no arrow and looked like "no change") */
    let CUR = new Map(); try { CUR = new Map((curPlan().units || []).map(q => [q.id, q])); } catch { /* no current plan */ }
    const sensWords = u => { const r = CUR.get(u.id), SS = u.sensors || [], RS = (r && r.sensors) || [], out = []; SS.forEach((s, k) => { const q = RS[k]; if (q && (q.mode !== s.mode || Math.abs((s.depthM || 0) - (q.depthM || 0)) > 10)) out.push(`${P2_SENSOR[s.kind] || s.kind} ${q.mode !== s.mode ? q.mode + ' → ' + s.mode.toUpperCase() : ''}${Math.abs((s.depthM || 0) - (q.depthM || 0)) > 10 ? ' ' + Math.round(s.depthM) + ' m' : ''}`); }); return out.join(', '); };
    if (S.plan) for (const u of S.plan.units) {
      const p = unit(u.id); if (!p) continue; const [ux, uy] = toPx(L, p.x, p.y), sw = sensWords(u);
      if (sw && !u.station && !u.helo) labels.push({ x: ux, y: uy, t: `${p.name}: ${sw}` });
      if (u.station) {
        const s = stXY(u.station), [sx, sy] = toPx(L, s.x, s.y), d = Math.hypot(sx - ux, sy - uy), col = cssv('--accent');
        g.globalAlpha = 1; g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2;
        if (d > 14) { const a = Math.atan2(sy - uy, sx - ux), ex = sx - 7 * Math.cos(a), ey = sy - 7 * Math.sin(a); g.beginPath(); g.moveTo(ux + 9 * Math.cos(a), uy + 9 * Math.sin(a)); g.lineTo(ex, ey); g.stroke();
          g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx - 11 * Math.cos(a - 0.4), sy - 11 * Math.sin(a - 0.4)); g.lineTo(sx - 11 * Math.cos(a + 0.4), sy - 11 * Math.sin(a + 0.4)); g.closePath(); g.fill(); }
        g.beginPath(); g.arc(sx, sy, 5, 0, 7); g.lineWidth = 2; g.stroke();
        labels.push({ x: sx, y: sy, t: `${p.name}: ${p2StationText(u.station)}${u.station.ref && unit(u.station.ref) ? ` on ${unit(u.station.ref).name}` : ''}${sw ? '; ' + sw : ''}` });
      } else if (u.helo) labels.push({ x: ux, y: uy + 34, t: `${p.name}: ${p2HeloText(u.helo)}` });
    }
    g.font = '600 12px ' + cssv('--body'); g.textAlign = 'left'; const placed = roseLbl.slice();
    for (const l of labels) { const w = g.measureText(l.t).width + 10; let x = l.x + 9, y = l.y - 20; if (x + w > L.x0 + L.side) x = l.x - 9 - w; x = Math.max(L.x0 + 2, Math.min(x, L.x0 + L.side - w - 2)); y = Math.max(L.y0 + 2, y);
      for (let k = 0; k < 8 && placed.some(q => x < q.x + q.w && x + w > q.x && y < q.y + 18 && y + 18 > q.y); k++) y += 19;
      placed.push({ x, y, w }); g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(x, y, w, 18); g.globalAlpha = 1; g.strokeStyle = cssv('--accent'); g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, 17); g.fillStyle = fg; g.fillText(l.t, x + 5, y + 13); }
    // legend: three items only
    if (U.noLegend) { g.restore(); return; }
    const items = [['risk', 'Risk rose: darker = more attacks from that side'], ['hatch', 'Hatched: blind spot that stays']]; if (S.plan) items.push(['arrow', `Arrow: move to station (${S.label})`]);
    g.font = '11px ' + cssv('--body'); const lw = Math.max(...items.map(i => g.measureText(i[1]).width)) + 34, lx = L.x0 + 6, ly = L.y0 + L.side - 8 - items.length * 17 - 6;
    g.globalAlpha = 0.92; g.fillStyle = panel; g.fillRect(lx, ly, lw, items.length * 17 + 8); g.globalAlpha = 1; g.strokeStyle = cssv('--line'); g.strokeRect(lx + 0.5, ly + 0.5, lw - 1, items.length * 17 + 7);
    items.forEach(([k, t], i) => { const y = ly + 6 + i * 17; if (k === 'risk') { g.fillStyle = red; g.globalAlpha = 0.5; g.fillRect(lx + 6, y + 2, 16, 10); } else if (k === 'hatch') { g.strokeStyle = fg; g.strokeRect(lx + 6.5, y + 2.5, 15, 9); g.beginPath(); for (let d = 0; d < 16; d += 4) { g.moveTo(lx + 6 + d, y + 2); g.lineTo(lx + 6 + d + 6, y + 11); } g.globalAlpha = 0.6; g.stroke(); } else { g.strokeStyle = cssv('--accent'); g.lineWidth = 2; g.beginPath(); g.moveTo(lx + 6, y + 7); g.lineTo(lx + 20, y + 7); g.stroke(); g.lineWidth = 1; }
      g.globalAlpha = 1; g.fillStyle = fg; g.fillText(t, lx + 28, y + 11); });
    g.restore();
  }
  function fitForce() {
    if (isCust()) { fitCustom(); return; }
    if (isPros()) { const D = datum(); if (!D || !ctx.fitTo) return; const r = Math.max(p2FurthestOn(D, 6), U.prob.threat.escapeNm || 15) * P2_NM, xs = [D.x - r, D.x + r], ys = [D.y - r, D.y + r]; for (const id of U.prob.forceIds.concat(U.prob.hvuId ? [U.prob.hvuId] : [])) { const u = unit(id); if (u) { xs.push(u.x); ys.push(u.y); } } const m = 2 * P2_NM; ctx.fitTo(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m); return; }
    if (isArea()) { const G = ageom(); if (!G || !ctx.fitTo) return; const xs = [G.x0, G.x1], ys = [G.y0, G.y1]; for (const id of U.prob.forceIds) { const u = unit(id); if (u) { xs.push(u.x); ys.push(u.y); } } const m = 3 * P2_NM; ctx.fitTo(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m); return; }
    if (bar()) { const G = geom(); if (!G || !ctx.fitTo) return; const xs = [G.a.x, G.b.x], ys = [G.a.y, G.b.y]; for (const id of U.prob.forceIds) { const u = unit(id); if (u) { xs.push(u.x); ys.push(u.y); } } const m = 3 * P2_NM; ctx.fitTo(Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m); return; }
    const h = hvu(); if (!h || !ctx.fitTo) return; const S = shown(); const r = S ? roseRadiusM(S) : (U.prob.constraints.maxStationNm || 8) * P2_NM;
    ctx.fitTo(h.x - r * 1.15, h.y - r * 1.15, h.x + r * 1.15, h.y + r * 1.15);
  }

  // ---------- decide ----------
  function apply() {
    const E = eng(), o = chosen(); if (!E || !o || !o.plan || U.applied) return false;
    if (ctx.clockT() > 0) ctx.resetClock();
    const before = p2Clone(state.platforms), r = E.pscApplyPlan({ ...state, platforms: state.platforms }, o.plan);
    U.undo = before; U.undoPlanner = state.planner ? p2Clone(state.planner) : null; U.touched = true; state.platforms.splice(0, state.platforms.length, ...r.platforms);
    state.planner = isCust() ? custLink(o.plan, r) : isPros() ? { ...(state.planner || {}), hvuId: U.prob.hvuId || null, barrier: null, area: null, prosecute: { ...(r.prosecute || prosRef()), escapeNm: U.prob.threat.escapeNm } } : isArea() ? { ...(state.planner || {}), hvuId: null, barrier: null, area: r.area || areaRef() } : bar() ? { ...(state.planner || {}), hvuId: null, barrier: r.barrier || barrierRef(), area: null } : { ...(state.planner || {}), hvuId: U.prob.hvuId };
    U.applied = isCust() ? `${o.label} applied: ${(o.plan.units || []).filter(u => (u.task && u.task.kind !== 'hold') || u.station || u.patrol || u.pattern).length} units on their tasks, sonars set${Array.isArray(o.plan.buoys) && o.plan.buoys.length ? `, ${o.plan.buoys.reduce((n, b) => n + (b.n || 0), 0)} buoys laid` : o.plan.buoys && o.plan.buoys.n ? `, ${o.plan.buoys.n} buoys laid` : ''}.${r.notes && r.notes.length ? ' ' + r.notes.join('; ') + '.' : ''} Undo puts them back.`
      : isPros() ? `${o.label} applied: ${o.plan.search === 'planned' ? `${o.plan.units.filter(u => u.pattern).length} ships on their search patterns` : 'doctrine search on the datum'}, sonars set${o.plan.buoys ? `, ${o.plan.buoys.n} buoys laid` : ''}.${r.notes && r.notes.length ? ' ' + r.notes.join('; ') + '.' : ''} Undo puts them back.`
      : isArea() ? `${o.label} applied: ${o.plan.units.filter(u => u.patrol).length} ships on their search patterns, sonars set${o.plan.buoys ? `, ${o.plan.buoys.n} buoys laid` : ''}.${r.notes && r.notes.length ? ' ' + r.notes.join('; ') + '.' : ''} Undo puts them back.`
      : bar() ? `${o.label} applied: ${o.plan.units.filter(u => u.patrol).length} ships on their patrols, sonars set${o.plan.buoys ? `, ${o.plan.buoys.n} buoys laid` : ''}.${r.notes && r.notes.length ? ' ' + r.notes.join('; ') + '.' : ''} Undo puts them back.`
      : `${o.label} applied: ${o.plan.units.filter(u => u.station).length} units moved to their stations and sonars set.${r.notes && r.notes.length ? ' ' + r.notes.join('; ') + '.' : ''} Undo puts them back.`;
    U.sig = fullSig(); ctx.afterApply(); onStatus(U.applied, false); render(); ctx.redraw(); return true;
  }
  function undo() {
    if (!U.undo) return; if (ctx.clockT() > 0) ctx.resetClock(); state.platforms.splice(0, state.platforms.length, ...U.undo); U.undo = null; U.applied = null; U.sig = fullSig();
    if (bar() || isArea() || isPros() || isCust()) { state.planner = U.undoPlanner; U.undoPlanner = null; }
    ctx.afterApply(); onStatus('Apply undone: the units are as they were.', false); render(); ctx.redraw();
  }
  // the barrier as Engagement's red transit doctrine reads it (sim/engageFromScenario.js efsBarrierGoal)
  function barrierRef() { const T = U.prob.threat; return { a: { ...U.prob.line.a }, b: { ...U.prob.line.b }, speedKn: (T.speedKn[0] + T.speedKn[1]) / 2, depthM: Math.round((T.depthM[0] + T.depthM[1]) / 2), goalNm: 8 }; }
  // the area as Engagement's red doctrine reads it (sim/engageFromScenario.js efsAreaGoal)
  function areaRef() { const T = U.prob.threat, G = ageom(); return { x0: G.x0, y0: G.y0, x1: G.x1, y1: G.y1, behaviour: T.behaviour === 'transit' ? 'transit' : 'loiter', speedKn: (T.speedKn[0] + T.speedKn[1]) / 2, depthM: Math.round((T.depthM[0] + T.depthM[1]) / 2) }; }
  // the link a custom plan leaves for Play it out (engageFromScenario): the protected unit, and the first line / box / datum objective the
  // threats act on, unless the engine's apply returned its own barrier / area / prosecute
  function custLink(plan, r) {
    let vp = U.prob; try { const E = eng(); if (E && E.pscValidateProblem) vp = E.pscValidateProblem(U.prob, planState()).problem || U.prob; } catch (e) { vp = U.prob; }
    const threats = p2ThreatLink(vp, state.platforms);
    const O = objs(), T = (U.prob.threats || [])[0] || { speedKn: [4, 8], depthM: [60, 200] }, sp = (T.speedKn[0] + T.speedKn[1]) / 2, dp = Math.round((T.depthM[0] + T.depthM[1]) / 2);
    const pr = O.find(o => o.kind === 'protect'), bh = (U.prob.threats || []).map(t => t.behaviour || {});
    const li = bh.find(b => b.kind === 'transit' && O[b.obj] && O[b.obj].kind === 'holdLine'), lo = li ? O[li.obj] : null;
    const ar = bh.some(b => b.kind === 'loiter') ? O.find(o => o.kind === 'searchArea') : null, dt = bh.find(b => b.kind === 'evade' && O[b.obj] && O[b.obj].kind === 'datum'), dO = dt ? O[dt.obj] : null;
    return { threats, protectedIds: [...new Set(O.filter(o => o.kind === 'protect').flatMap(o => o.unitIds || []))].slice(0, 12), hvuId: (plan && plan.hvuId) || (pr && pr.unitIds[0]) || null,
      barrier: (r && r.barrier) || (lo ? { a: { ...lo.a }, b: { ...lo.b }, speedKn: sp, depthM: dp, goalNm: 8 } : null),
      area: (r && r.area) || (!lo && ar ? { ...ar.box, behaviour: 'loiter', speedKn: sp, depthM: dp } : null),
      prosecute: (r && r.prosecute) || (!lo && !ar && dO ? { datum: { x: dO.pos.x, y: dO.pos.y, timeLateMin: dO.timeLateMin, errorNm: dO.errNm, courseDeg: dO.courseDeg ?? null }, search: plan && (plan.units || []).some(u => u.task && u.task.kind === 'prosecute' && u.task.pattern) ? 'planned' : 'doctrine', attack: (plan && plan.attack) || 'certain', escapeNm: dO.escapeNm || 15 } : null) };
  }
  // the prosecution as engageFromScenario reads it (state.planner.prosecute)
  function prosRef() { const o = chosen(), pl = o && o.plan; return { datum: { ...U.prob.datum }, search: pl && pl.search ? pl.search : 'doctrine', attack: pl && pl.attack ? pl.attack : U.prob.constraints.attack === 'probable' ? 'probable' : 'certain', escapeNm: U.prob.threat.escapeNm }; }
  function play() { const o = chosen(); if (o && o.plan && !U.applied) apply(); state.planner = isCust() ? (U.applied && state.planner ? state.planner : custLink(o && o.plan, {})) : isPros() ? { ...(state.planner || {}), hvuId: U.prob.hvuId || null, barrier: null, area: null, prosecute: (state.planner && state.planner.prosecute) || prosRef() } : isArea() ? { ...(state.planner || {}), hvuId: null, barrier: null, area: (state.planner && state.planner.area) || areaRef() } : bar() ? { ...(state.planner || {}), hvuId: null, barrier: (state.planner && state.planner.barrier) || barrierRef() } : { ...(state.planner || {}), hvuId: U.prob.hvuId }; document.dispatchEvent(new CustomEvent('sonar:playMine')); }
  async function exportBrief(kind) {
    const E = eng(); if (!E || !U.res) return; let md = '';
    try { md = E.pscBriefText({ ...U.res, problem: U.res.problem || U.prob }); } catch (e) { onStatus('Brief failed: ' + e.message, false); return; }
    const o = chosen(), B = bar(), AR = isArea(), PR = isPros(); if (isCust() && o && o.key !== 'rec') md = `> Option chosen for this brief: ${o.label} (${p2ObjRows(U.res, o.a, o.key, U.prob, names).map((r, i) => `${i + 1}. ${r.label} ${p2ObjValue(r)}`).join('; ')}). The brief below describes the recommended option.\n\n` + md; else if (o && o.key !== 'rec') md = `> Option chosen for this brief: ${o.label} (${PR ? `killed in time ${p2Pct(p2Measure(o.a).p)}, regained ${p2Pct(o.a.second && o.a.second.p)}` : AR ? `detected in the area ${p2Pct(p2Measure(o.a).p)}, mean time to first detection ${p2Hours(o.a.second && o.a.second.hours)}` : B ? `detected before crossing ${p2Pct(p2Measure(o.a).p)}, killed ${p2Pct(o.a.second && o.a.second.p)}` : `HVU ${p2Pct(o.a.hvu.pSurvive)}, escorts ${p2Pct(o.a.escorts.pAllSurvive)}`}). The brief below describes the recommended option.\n\n` + md;
    const stamp = new Date().toISOString().slice(0, 10), name = `${isCust() ? 'mission' : PR ? 'prosecution' : AR ? 'area' : B ? 'barrier' : 'screen'}-brief-${stamp}.${kind}`;
    const r = await saveGeneratedFile(name, kind === 'md' ? md : p2BriefHtml(md, (isCust() ? 'Mission brief ' : PR ? 'Prosecution brief ' : AR ? 'Area search brief ' : B ? 'Barrier brief ' : 'Screen brief ') + stamp), kind === 'md' ? 'text/markdown' : 'text/html');
    onStatus(r === 'declined' ? 'Brief not saved.' : `Brief saved as ${name}.`, false);
  }

  // ---------- events ----------
  function go(n) { if (n < 1 || n > 6 || !canGo(n) || U.busy) return; U.touched = true; U.step = n; U.msg = ''; render(); ctx.redraw(); if (n === 3 && (!U.assess || U.staleA)) runOp('assess'); const b = $('p2Body'); if (b && b.scrollIntoView && document.activeElement && document.activeElement.closest && document.activeElement.closest('#p2Panel')) { const h = b.querySelector('h3'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } } }
  function setPath(o, path, v) { const ks = path.split('.'), last = ks.pop(); let t = o; for (const k of ks) { if (!t[k] || typeof t[k] !== 'object') t[k] = {}; t = t[k]; } t[last] = v; }
  function onInput(e, commit) {
    const t = e.target; if (!U.prob) return;
    if (onCustomInput(t, commit)) return;
    if (t.dataset.k === 'datum.courseDeg' && t.value === '') { U.prob.datum.courseDeg = null; changed(); return; }
    if (t.dataset.k) { const v = +t.value; if (!Number.isFinite(v)) return; setPath(U.prob, t.dataset.k, v); const out = t.parentNode.querySelector('output'); if (out) out.textContent = `± ${v} ${t.dataset.k === 'uncertainty.layerDepthM' ? 'm' : t.dataset.k === 'uncertainty.frontNm' ? 'nm' : ''}`; changed(); return; }
    if (!commit) return;
    if (t.dataset.b) { setPath(U.prob, t.dataset.b, t.checked); changed(); render(); }
    else if (t.dataset.sel) { setPath(U.prob, t.dataset.sel, t.value); changed(); }
    else if (t.dataset.role !== undefined) { const r = U.prob.roles || (U.prob.roles = {}); if (t.value) r[t.dataset.role] = t.value; else delete r[t.dataset.role]; changed(); }
    else if (t.id === 'p2PrHvu') { const old = U.prob.hvuId; U.prob.hvuId = t.value || null; if (old && !U.prob.forceIds.includes(old) && unit(old) && unit(old).cls !== 'merchant') U.prob.forceIds.push(old); U.prob.forceIds = U.prob.forceIds.filter(x => x !== U.prob.hvuId); if (!U.prob.hvuId && U.prob.roles) for (const k of Object.keys(U.prob.roles)) if (U.prob.roles[k] === 'screen') delete U.prob.roles[k]; changed(); render(); ctx.redraw(); }
    else if (t.dataset.pat !== undefined) { const pt = U.prob.patterns || (U.prob.patterns = {}); if (t.value) pt[t.dataset.pat] = t.value; else delete pt[t.dataset.pat]; changed(); }
    else if (t.name === 'p2Mission') { setMission(t.value); }
    else if (t.dataset.force) { const id = t.dataset.force, F = U.prob.forceIds; if (t.checked && !F.includes(id)) F.push(id); if (!t.checked) U.prob.forceIds = F.filter(x => x !== id); changed(); render(); }
    else if (t.id === 'p2Hvu') { const old = U.prob.hvuId; U.prob.hvuId = t.value; if (!U.prob.forceIds.includes(old) && old) U.prob.forceIds.push(old); U.prob.forceIds = U.prob.forceIds.filter(x => x !== t.value); ensureProblem(false); changed(); render(); ctx.redraw(); }
    else if (t.name === 'p2Emcon') { U.prob.constraints.emcon = t.value; changed(); }
    else if (t.name === 'p2Effort') { U.prob.effort = t.value; U.touched = true; persist(); }
  }
  function setup() {
    const box = $('p2Panel'), det = $('p2Detail'); if (!box) return;
    box.addEventListener('input', e => onInput(e, false)); box.addEventListener('change', e => onInput(e, true));
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      if (b.dataset.step) go(+b.dataset.step); else if (b.id === 'p2Back') go(U.step - 1); else if (b.id === 'p2Next') go(U.step + 1);
      else if (b.dataset.tpl) startTemplate(b.dataset.tpl);
      else if (onCustomClick(b)) { /* handled */ }
      else if (b.id === 'p2Tour') document.dispatchEvent(new CustomEvent('sonar:tour', { detail: { id: 'plan' } }));
      else if (b.id === 'p2PickDatum') { U.pick = U.pick ? null : 'd'; render(); ctx.redraw(); }
      else if (b.id === 'p2DatumAuto') { const E = eng(); if (E) { const d = E.pscDefaultProblem(planState(), 'prosecute').datum; U.prob.datum = { ...U.prob.datum, x: d.x, y: d.y, source: d.source }; U.pick = null; changed(); render(); fitForce(); ctx.redraw(); } }
      else if (b.id === 'p2PickArea') { U.pick = U.pick ? null : 'a'; U.pendA = null; render(); ctx.redraw(); }
      else if (b.id === 'p2AreaAuto') { const E = eng(); if (E) { U.prob.area = E.pscDefaultProblem(planState(), 'area').area; U.pick = null; changed(); render(); fitForce(); ctx.redraw(); } }
      else if (b.id === 'p2PickLine') { U.pick = U.pick ? null : 'a'; U.pendA = null; render(); ctx.redraw(); }
      else if (b.id === 'p2LineAuto') { const E = eng(); if (E) { U.prob.line = E.pscDefaultProblem(planState(), 'barrier').line; U.pick = null; changed(); render(); fitForce(); ctx.redraw(); } }
      else if (b.id === 'p2Assess') runOp('assess'); else if (b.id === 'p2Opt') runOp('optimise'); else if (b.id === 'p2Cancel') cancel();
      else if (b.id === 'p2Seed') { U.prob.seed = 1 + Math.floor(Math.random() * 99999); changed(); render(); }
      else if (b.id === 'p2Op') { U.operator = !U.operator; render(); ctx.redraw(); if (U.operator && det && det.scrollIntoView) det.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      else if (b.dataset.opt) { U.choice = b.dataset.opt; U.applied = null; render(); ctx.redraw(); }
      else if (b.id === 'p2Apply') apply(); else if (b.id === 'p2Undo') undo(); else if (b.id === 'p2Play') play(); else if (b.id === 'p2BriefMd') exportBrief('md'); else if (b.id === 'p2BriefHtml') exportBrief('html');
    });
    box.addEventListener('keydown', e => { const c = e.target.closest && e.target.closest('.p2Col'); if (!c) return; const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const O = options(), k = (O.findIndex(o => o.key === U.choice) + d + O.length) % O.length; U.choice = O[k].key; U.applied = null; render(); ctx.redraw(); const n = box.querySelector(`.p2Col[data-opt="${O[k].key}"]`); if (n) n.focus(); });
    const opTabs = () => (isCust() ? objs().map((o, i) => ['o' + i]).concat(OP_TABS.filter(t => t[0] !== 'sectors')) : OP_TABS);
    if (det) {
      det.addEventListener('click', e => { const b = e.target.closest('button[data-op]'); if (b) { U.opTab = b.dataset.op; renderDetail(); const n = det.querySelector(`button[data-op="${U.opTab}"]`); if (n) n.focus(); } });
      det.addEventListener('keydown', e => { const b = e.target.closest && e.target.closest('button[data-op]'); if (!b) return; const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const T = opTabs(), k = (T.findIndex(t => t[0] === U.opTab) + d + T.length) % T.length; U.opTab = T[k][0]; renderDetail(); det.querySelector(`button[data-op="${U.opTab}"]`).focus(); });
      det.addEventListener('change', e => { const t = e.target; if (t.dataset.layer) { U.layers[t.dataset.layer] = t.checked; ctx.redraw(); } });
    }
    render();
  }
  // map picking of the barrier line (plan.js passes canvas pointer-downs here first): A, then B
  function down(px, py) {
    if (!U.pick || !(bar() || isArea() || isPros() || isCust()) || !ctx.shown() || !ctx.fromPx || !ctx.layout || !ctx.layout()) return false;
    const [x, y] = ctx.fromPx(ctx.layout(), px, py), q = { x: Math.round(x / 10) * 10, y: Math.round(y / 10) * 10 };
    if (isCust()) return downCustom(q);
    if (isPros()) { U.prob.datum = { ...U.prob.datum, x: q.x, y: q.y, source: 'map' }; U.pick = null; U.msg = ''; changed(); render(); ctx.redraw(); return true; }
    if (U.pick === 'a') { U.pendA = q; U.pick = 'b'; }
    else if (isArea()) { const a = U.pendA || q; if (Math.abs(q.x - a.x) < 4 * P2_NM || Math.abs(q.y - a.y) < 4 * P2_NM) { U.msg = 'The box must be at least 4 nm a side: click the opposite corner further away.'; render(); return true; } U.prob.area = { x0: Math.min(a.x, q.x), y0: Math.min(a.y, q.y), x1: Math.max(a.x, q.x), y1: Math.max(a.y, q.y), source: 'user' }; U.pick = null; U.pendA = null; U.msg = ''; changed(); }
    else { const a = U.pendA || q; if (Math.hypot(q.x - a.x, q.y - a.y) < 2 * P2_NM) { U.msg = 'The line must be at least 2 nm long: click B further from A.'; render(); return true; } U.prob.line = { a, b: q, source: 'user' }; U.pick = null; U.pendA = null; U.msg = ''; changed(); }
    render(); ctx.redraw(); return true;
  }
  const cursorAt = () => (U.pick && (bar() || isArea() || isPros() || isCust()) && ctx.shown() ? 'crosshair' : null);
  function onShow() {
    if (!ctx.shown() || U.busy) return; ensureProblem(false);
    const sig = fullSig(); if (U.sig && sig !== U.sig) { if (U.assess) U.staleA = true; if (U.res) U.staleR = true; const h = hvu(); if (h) U.prob.transit = { ...U.prob.transit, ...transitFrom(h) }; }
    render();
  }
  function reset() {
    if (U.busy) { cancel(); U.busy = null; U.prog = null; }
    U.gen++; U.prob = null; U.assess = null; U.res = null; U.saveA = null; U.saveR = null; U.undo = null; U.applied = null; U.step = 1; U.fitted = false; U.sig = ''; U.choice = 'rec'; U.msg = ''; U.touched = false; U.restored = false; U.staleA = false; U.staleR = false; U.partial = false;
    state.planner2 = null; render();
  }
  // Restore a saved 'planner2' section (cleaned by p2CleanSection): problem, step, the last assessment and Result; stale if the inputs changed since.
  function load(sec) {
    reset(); if (!sec || !sec.problem) return;
    U.prob = p2Clone(sec.problem); U.touched = true; U.restored = true;
    { const E = eng(); if (E && p2Mission(U.prob) !== 'screen') { try { U.prob = E.pscValidateProblem(U.prob, null).problem; } catch (e) { /* keep as saved */ } } }
    /* a v58-v60 problem of one of the four missions with nothing run yet becomes the same custom problem through its template (identical results while
       unedited); one with a saved assessment or result keeps running as saved */
    { const E = eng(), m = p2Mission(U.prob); if (E && m !== 'custom' && !sec.result && !sec.assess && typeof E.pscTemplate === 'function') { try { const t = E.pscTemplate(m, planState(), U.prob); t.effort = U.prob.effort || t.effort; if (U.prob.seed) t.seed = U.prob.seed; U.prob = t; } catch (e) { /* keep as saved */ } } }
    if (sec.result) { U.res = p2Clone(sec.result); U.saveR = p2Clone(sec.result); U.assess = U.res.current; U.choice = sec.choice || 'rec'; }
    else if (sec.assess) { U.assess = p2Clone(sec.assess); U.saveA = p2Clone(sec.assess); }
    U.sig = sec.sig || ''; ensureProblem(false);
    const fresh = fullSig(); if (U.sig !== fresh) { if (U.assess) U.staleA = true; if (U.res) U.staleR = true; }
    U.step = sec.step || 1; while (U.step > 1 && !canGo(U.step)) U.step--;
    render();
  }
  return {
    setup, draw, onShow, reset, load, render, go, apply, undo, play, cancel, fit: fitForce, down, cursorAt, setMission,
    pickLine: (a, b) => { if (!U.prob || !bar()) return false; U.prob.line = { a: { ...a }, b: { ...b }, source: 'user' }; U.pick = null; changed(); render(); ctx.redraw(); return true; },
    pickDatum: q => { if (!U.prob || !isPros()) return false; U.prob.datum = { ...U.prob.datum, x: q.x, y: q.y, source: 'map' }; U.pick = null; changed(); render(); ctx.redraw(); return true; },
    pickArea: (a, b) => { if (!U.prob || !isArea()) return false; U.prob.area = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y), source: 'user' }; U.pick = null; changed(); render(); ctx.redraw(); return true; },
    get mission() { return p2Mission(U.prob); }, get picking() { return U.pick; }, template: startTemplate, get engine() { return engineOf(); }, get errors() { return U.err.slice(); },
    assess: () => runOp('assess'), optimise: () => runOp('optimise'), exportBrief,
    get step() { return U.step; }, get busy() { return U.busy; }, get problem() { return U.prob; }, get assessment() { return U.assess; }, get result() { return U.res; },
    get choice() { return U.choice; }, set choice(k) { U.choice = k; render(); ctx.redraw(); }, get operator() { return U.operator; }, get layers() { return { ...U.layers }; }, get hasUndo() { return !!U.undo; }, get stale() { return { assess: U.staleA, result: U.staleR }; }, get restored() { return U.restored; },
    get shown() { const S = shown(); return S ? { key: S.key, label: S.label, arrows: S.plan ? S.plan.units.filter(u => u.station || u.patrol).length : 0, rose: (S.a.sectors || []).length, segments: (S.a.segments || []).length, cells: (S.a.cells || []).length, objectives: isCust() ? p2ObjRows(U.res, S.a, S.key, U.prob, names).length : 0 } : null; },
    get engineName() { const E = eng(); return E ? (E.mock ? 'mock' : 'real') : null; },
  };
}
