// Engagement playback: the living demonstrations of sim/engage.js on their own full-width map, with a time bar, event log, end-of-run summary
// and a Monte Carlo batch. The top half of this file is PURE (no DOM: Node tests and the engage worker use it); createEngageUI at the bottom
// builds the view and touches the DOM only when called.
// STEPPING. The engine's result does not depend on how time is sliced (sim/engage.js engStep: ticks end on their own grid, leftover time is
// carried), so a batch row, a one-shot runEngagement and the playback of the same seed tell the same story. The recorder still steps in
// EU_SLICE_S slices only because playback keeps one frame per slice.
import { engCreateWorld, engStep, engFrame } from '../sim/engage.js';
import { engBuiltinScenarios, engValidateScenario, ENG_SCENARIO_IDS, ENG_SENSORS, ENG_NM } from '../sim/engageScenarios.js';
import { epCleanEnvironment } from '../sim/engagePhysics.js';
import { OCEAN_PRESETS } from '../physics/presets.js';
import { eiUnitCard, eiContactCard, eiBuoyCard, eiSectionOptions, eiSectionPatch, eiBrg, eiKyd, eiMin } from '../sim/engageInspect.js';
import { efsScenarioFromState } from '../sim/engageFromScenario.js';
import { PLATFORM_CLASSES } from '../sim/dynamics.js';
import { eoValidateOrders, eoLabel, eoCompareLine, eoBoxCorners, EO_DEPTH_SENSORS, EO_PATTERNS } from '../sim/engageOrders.js';
import { ebClean, ebFork, ebDelete, ebKey, ebSummary, ebBatchStats, EB_MAX } from './engbranch.js';
import { etuMount, etuClean, etuSummary, etuSideAt } from './engtactics.js';
import { drawMilSymbol, milsymAffil, milsymPictureAffil, milsymCode, milsymDim, milsymSize, MILSYM_LEGEND } from './milsym.js';

export const EU_SLICE_S = 10;
// Default seed of a fresh engagement section: the convoy demonstration seed (ui/demos.js ENGAGE_DEMOS; tests check they agree).
export const EU_DEFAULT_SEED = 17;
export const EU_SPEEDS = [1, 5, 15, 30, 60, 120, 300, 600];
const EU_FT = 0.3048;
const EU_KN = 1852 / 3600;
const euNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** One-paragraph briefings for the built-in engagements (what to watch for; the outcome is never scripted). */
export const EU_BRIEFS = {
  convoy: 'A slow convoy - one high-value unit (HVU) screened by four escorts with two helicopters - zig-zags north at 12 kn. Twenty minutes in, a diesel-electric submarine is placed somewhere ahead. Watch the screen listen passively; when a contact firms up to POSSUB HIGH two escorts break off as a search and attack unit (SAU), the main body turns away and the helicopters launch to dip and lay sonobuoys. The submarine stalks the HVU, fires when its solution is good enough and then evades deep; ships evade torpedoes and stream decoys; helicopters and escorts counter-attack. Every detection, loss and hit is computed, so each seed tells a different story.',
  barrier: 'A high-value unit with two escorts and one helicopter must transit east through a patrol line held by a nuclear submarine. A maritime patrol aircraft lays a line of ten passive sonobuoys across the track ahead at the start. Watch whether the barrier buoys hear the submarine before it hears the force, whether the SAU can hold contact, and whether the submarine reaches a firing position on the HVU.',
  datum: 'A possible submarine was reported by a passing aircraft 30 minutes ago. A search and attack unit of two escorts and a helicopter starts from that datum as its circle of uncertainty grows at the submarine\'s best speed. Contact is gained, lost and perhaps regained; the submarine fights back at the escorts that hunt it. Blue wins by a kill; red wins by sinking an escort; time out means the submarine slipped away.',
  twoSubs: 'A convoy with three escorts and two helicopters meets two submarines: one ahead, one closing on the flank forty minutes later. The SAU detaches against the first contact and the screen thins - watch whether the second submarine exploits the gap.',
};
const EU_SHORT = { convoy: 'Convoy zig-zag', barrier: 'Barrier transit', datum: 'Datum prosecution', twoSubs: 'Two submarines', mine: 'My scenario (Scenario tab)' };
const EU_PICK_KINDS = new Set(['goto', 'heloDip', 'patrol', 'buoys']);
const EU_DRAW_KINDS = new Set(['course', 'goto', 'station', 'heloDip', 'prosecute', 'patrol', 'buoys']);
const EU_CLS = { frigate: 'frigate', destroyer: 'destroyer', patrolVessel: 'patrol vessel', merchant: 'merchant', submarineDiesel: 'SSK', submarineNuclear: 'SSN', helicopter: 'helicopter', mpa: 'MPA' };

export const euClock = t => { const s = Math.max(0, Math.round(t)); return `T+${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
export const euHM = t => { const s = Math.max(0, Math.floor(t)); return `T+${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`; };
/** Event text without the engine's leading "T+hh:mm " stamp (the log shows its own clickable stamp). */
/** One-line description of a validated scenario's environment (water, seabed, fronts and eddies). */
export function euEnvText(S) {
  const T = S.area.terrain, nm = m => (m / ENG_NM).toFixed(0), o = S.ocean;
  const water = `${S.oceanPreset && OCEAN_PRESETS[S.oceanPreset] ? OCEAN_PRESETS[S.oceanPreset].label : S.oceanPreset === 'custom' ? 'Custom water' : 'Default water'} (surface ${o.surfaceTemp.toFixed(0)} °C, mixed layer ${Math.round(o.mixedLayerDepth)} m)`;
  const ter = T.type === 'grid' && T.grid ? `gridded seabed (imported${T.grid.source && T.grid.source.file ? ', ' + T.grid.source.file : ''}, ${T.grid.nx} x ${T.grid.ny} nodes)` : T.type === 'flat' ? `flat seabed at ${Math.round(T.depth)} m` : T.type === 'seamount' ? `${Math.round(T.depth)} m deep with a seamount rising to ${Math.round(T.depth - T.smHeight)} m` : `${T.type} from ${Math.round(T.shallowDepth)} m to ${Math.round(T.depth)} m (toward ${String(Math.round(((T.bearing % 360) + 360) % 360)).padStart(3, '0')}, ${nm(T.start)} to ${nm(T.end)} nm from the centre)`;
  const F = (S.area.features || []).map(f => f.name || f.id);
  return `${water}; ${ter}, ${S.bottom.type} bottom${F.length ? '; ' + F.join(', ') : ''}.`;
}
export const euEventText = e => String(e.text || '').replace(/^T\+\d+:\d\d\s+/, '');

// ---------------- scenario section (scenario files, v8) ----------------
// The umpire's events are the only place truth appears in the log, so the umpire filter follows 'Show truth' (off by default) unless set explicitly.
// physics: acoustics of playback ('full' = transmission loss on the scenario's ocean, terrain and fronts; 'fast' = simplified); batchPhysics: of the
// 50-seed batch (default 'fast': a full-physics batch takes minutes). A batch seed replayed from the Batch tab plays with the batch's acoustics.
export const EU_PHYSICS = { full: 'Full physics', fast: 'Fast (simplified)' };
// v70: sensors feeding a contact (engine frame c.feeds, newest first) that reported within EU_FEED_FRESH_S of time t, and their short name.
export const EU_FEED_FRESH_S = 300;
export function euFreshFeeds(c, t) { return (c && Array.isArray(c.feeds) ? c.feeds : []).filter(fd => t - fd.t <= EU_FEED_FRESH_S); }
export function euFeedName(fd) { return `${fd.name} ${(fd.label || fd.key || '').replace(/^.*?:\s*/, '')}`.trim(); }
const euMinAgo = dt => (dt < 60 ? 'now' : `${Math.round(dt / 60)} min ago`);
export function euDefaultSection() { return { id: 'convoy', custom: null, seed: EU_DEFAULT_SEED, physics: 'full', batchPhysics: 'fast', view: { truth: false, redPic: false, follow: true, speed: 60, blue: true, red: true, umpire: false, keyOnly: false, detLines: true } }; }
/** Validate the scenario file's 'engagement' section: a built-in id or a custom scenario (through engValidateScenario), a seed and view toggles. */
export function euCleanSection(o) {
  const warnings = [], d = euDefaultSection();
  if (o === null || o === undefined) return { engagement: d, warnings };
  if (typeof o !== 'object' || Array.isArray(o)) return { engagement: d, warnings: ['Engagement: section is not an object; ignored'] };
  if (typeof o.id === 'string' && (ENG_SCENARIO_IDS.includes(o.id) || o.id === 'custom' || o.id === 'mine')) d.id = o.id;
  else if (o.id !== undefined) warnings.push(`Engagement: unknown scenario "${String(o.id).slice(0, 24)}"; using the convoy`);
  if (o.custom && typeof o.custom === 'object') {
    let v = null; try { v = engValidateScenario(o.custom); } catch (e) { v = { errors: [String(e && e.message || e)], warnings: [] }; }
    if (v.errors.length) warnings.push('Engagement: custom scenario ignored (' + v.errors.slice(0, 3).join('; ') + ')');
    else { d.custom = v.scenario; warnings.push(...v.warnings.slice(0, 5).map(w => 'Engagement: ' + w)); }
  }
  if (d.id === 'custom' && !d.custom) d.id = 'convoy';
  for (const k of ['physics', 'batchPhysics']) if (o[k] !== undefined) { if (EU_PHYSICS[o[k]]) d[k] = o[k]; else warnings.push(`Engagement: unknown ${k} "${String(o[k]).slice(0, 16)}"; using ${d[k]}`); }
  if (o.seed !== undefined) { const s = Math.round(+o.seed); if (Number.isFinite(s) && s >= 0 && s <= 0x7fffffff) d.seed = s; else warnings.push(`Engagement: bad seed; using ${EU_DEFAULT_SEED}`); }
  if (o.view && typeof o.view === 'object') {
    for (const k of ['truth', 'redPic', 'follow', 'blue', 'red', 'umpire', 'keyOnly', 'detLines']) if (typeof o.view[k] === 'boolean') d.view[k] = o.view[k];
    if (typeof o.view.umpire !== 'boolean') d.view.umpire = d.view.truth;
    if (EU_SPEEDS.includes(o.view.speed)) d.view.speed = o.view.speed;
  }
  return { engagement: d, warnings };
}
/** The scenario object a section names (fresh copy of a built-in, the custom one, or 'mine': the app state's own units through engageFromScenario). */
export function euScenarioOf(sec, appState = null) {
  if (sec && sec.id === 'mine' && appState) return efsScenarioFromState(appState).scenario;
  return sec && sec.id === 'custom' && sec.custom ? JSON.parse(JSON.stringify(sec.custom)) : engBuiltinScenarios()[sec && ENG_SCENARIO_IDS.includes(sec.id) ? sec.id : 'convoy'];
}

// ---------------- recording, jumping, batch ----------------
/** Replay frame: engFrame plus what the map needs and the engine frame leaves out (buoy age, the HVU's planned zig-zag, the event count so far). */
export function euFrame(world) {
  const f = engFrame(world), byId = new Map(world.buoys.map(b => [b.id, b]));
  f.buoys = f.buoys.map(b => { const w = byId.get(b.id); return { ...b, age: w ? world.t - w.laidT : 0, life: w ? w.life : 3600 }; });
  f.hvuWp = world.hvu && world.hvu.alive && world.hvu.waypoints ? world.hvu.waypoints.map(w => ({ x: w.x, y: w.y })) : null;
  f.ev = world.events.length;
  return f;
}
/** The two order behaviour choices (state.engageOrdersOpts, saved with the scenario): attack 'ordered' (the ordered unit is the contact's only
 * shooter, default) | 'any' (other units may also fire); after 'pause' (stay paused after giving an order, default) | 'play' (play on). */
export function euCleanOrderOpts(o) {
  const v = o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  return { attack: v.attack === 'any' ? 'any' : 'ordered', after: v.after === 'play' ? 'play' : 'pause' };
}
/** A run recorded slice by slice: frames[i] is the world at T = i * EU_SLICE_S (the last frame at the outcome time). */
export function euRecorder(scenario, seed, physics = 'full', orders = undefined, orderOpts = undefined) {
  const world = engCreateWorld(scenario, seed, { snapEvery: Infinity, physics, orders, orderOpts });
  const R = { world, frames: [euFrame(world)], events: world.events, done: false };
  R.step = (n = 1) => { for (let k = 0; k < n && !world.outcome; k++) { engStep(world, EU_SLICE_S); R.frames.push(euFrame(world)); } R.done = !!world.outcome; return R.done; };
  return R;
}
export const euFinal = R => ({ outcome: R.world.outcome, endTime: R.world.t, stats: JSON.parse(JSON.stringify(R.world.stats)), buoysUsed: R.world.buoys.length, warnings: R.world.warnings.slice(), physics: R.world.physics, ...(R.world.orders && R.world.orders.length ? { orderLog: R.world.orderLog.map(o => ({ ...o })) } : {}) });
/** Acoustics progress of a world: { physics, fields (full-physics radials computed so far by the shared provider), ms }. */
export const euAcoustics = w => ({ physics: w.physics, fields: w.provider.stats ? w.provider.stats.fields : 0, ms: w.provider.stats ? Math.round(w.provider.stats.ms) : 0 });
/** Re-simulate from T+0 to time t (whole slices) and return the frame there: a jump is exactly what playback reached at that time. */
export function euSimulateTo(scenario, seed, t, physics = 'full', orders = undefined, orderOpts = undefined) {
  const R = euRecorder(scenario, seed, physics, orders, orderOpts), n = Math.max(0, Math.floor(t / EU_SLICE_S));
  while (!R.done && R.frames.length <= n) R.step(1);
  return R.frames[Math.min(n, R.frames.length - 1)];
}
/** One seed to its outcome (the batch row). */
export function euRunSeed(scenario, seed, physics = 'full') {
  const t0 = euNow(), w = engCreateWorld(scenario, seed, { snapEvery: Infinity, physics });
  engStep(w, w.scenario.durationS + 1);
  return euRunRow(w, seed, euNow() - t0);
}
const euRunRow = (w, seed, ms) => ({ seed, winner: w.outcome.winner, cause: w.outcome.cause, detail: w.outcome.detail, endTime: w.t, hvuSunk: w.hvu ? !w.hvu.alive : null, blueLost: w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && !p.alive && p !== w.hvu).length, firstDetectT: w.stats.blue.firstContactT, redFired: w.stats.red.fired, blueFired: w.stats.blue.fired, runtimeMs: ms, physics: w.physics });
const euPct = (a, q) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]; };
/** Aggregate batch rows: rates, causes, end-time percentiles, seeds per outcome and an end-time histogram (binS wide, stacked by winner). */
export function euBatchSummary(runs, durationS = 5 * 3600, binS = 1800) {
  const n = runs.length || 1, by = { blue: [], red: [], draw: [] }, causes = {}, seeds = { blue: [], red: [], draw: [] };
  for (const r of runs) { by[r.winner].push(r.endTime); seeds[r.winner].push(r.seed); const k = r.winner + '|' + r.cause; causes[k] = (causes[k] || 0) + 1; }
  const nb = Math.max(1, Math.ceil(durationS / binS)), hist = Array.from({ length: nb }, (_, i) => ({ t0: i * binS, t1: (i + 1) * binS, blue: 0, red: 0, draw: 0 }));
  for (const r of runs) hist[Math.min(nb - 1, Math.floor(Math.max(0, r.endTime - 1e-6) / binS))][r.winner]++;
  const dist = a => ({ n: a.length, p10: euPct(a, 0.1), p50: euPct(a, 0.5), p90: euPct(a, 0.9) });
  return { n: runs.length, rates: { blue: by.blue.length / n, red: by.red.length / n, draw: by.draw.length / n }, causes, seeds, hist, endTimes: { blue: dist(by.blue), red: dist(by.red), draw: dist(by.draw) } };
}

// Jobs shared by the worker (src/worker/engageglue.js) and the page fallback: same code, so the same frames. ctl = { budgetMs, yield(), cancelled() }.
// post receives { type: 'started' | 'chunk' | 'progress' | 'batchDone' | 'error', id, ... } (structured-clone friendly).
export async function euPlayJob(msg, post, ctl) {
  const id = msg.id;
  try {
    const R = euRecorder(msg.scenario, msg.seed, msg.physics || 'full', msg.orders, msg.orderOpts); let sentE = 0;
    post({ type: 'started', id });
    for (;;) {
      const t0 = euNow();
      do R.step(1); while (!R.done && euNow() - t0 < ctl.budgetMs);
      const frames = R.frames.splice(0, R.frames.length), events = R.events.slice(sentE); sentE = R.events.length;
      post({ type: 'chunk', id, frames, events, done: R.done, final: R.done ? euFinal(R) : null, acoustics: euAcoustics(R.world) });
      if (R.done) return;
      await ctl.yield(); if (ctl.cancelled()) return;
    }
  } catch (err) { post({ type: 'error', id, error: String((err && err.stack) || err) }); }
}
export async function euBatchJob(msg, post, ctl) {
  const id = msg.id, runs = [];
  try {
    post({ type: 'started', id });
    for (const seed of msg.seeds) {
      const t0 = euNow(), w = engCreateWorld(msg.scenario, seed, { snapEvery: Infinity, physics: msg.physics || 'fast', ...(Array.isArray(msg.orders) && msg.orders.length ? { orders: msg.orders, orderOpts: msg.orderOpts } : {}) });
      let ms = 0;
      while (!w.outcome) {
        const a = euNow();
        do engStep(w, EU_SLICE_S); while (!w.outcome && euNow() - a < ctl.budgetMs);
        ms += euNow() - a;
        if (!w.outcome) { await ctl.yield(); if (ctl.cancelled()) return; }
      }
      const row = euRunRow(w, seed, ms || euNow() - t0); runs.push(row);
      post({ type: 'progress', id, count: runs.length, n: msg.seeds.length, row });
      await ctl.yield(); if (ctl.cancelled()) return;
    }
    post({ type: 'batchDone', id, runs });
  } catch (err) { post({ type: 'error', id, error: String((err && err.stack) || err) }); }
}

// ---------------- events: filters, key events, facts, summary ----------------
const EU_KEY = [
  ['class', e => e.side === 'blue' && e.kind === 'class' && /POSSUB HIGH|PROBSUB/.test(e.text)],
  ['sau', e => e.kind === 'sau' && /detach/.test(e.text)],
  ['helo', e => e.kind === 'helo' && /airborne/.test(e.text)],
  ['buoy', e => e.kind === 'buoy' && (e.pattern === 'begin' || /begins laying/.test(e.text))],
  ['weapon', e => e.kind === 'weapon' && e.side !== 'umpire' && /\b(fires|drops)\b/.test(e.text)],
  ['weapon', e => e.kind === 'weapon' && e.side === 'umpire' && /TORPEDOES IN THE WATER|seduced/.test(e.text)],
  ['alarm', e => e.kind === 'alarm'],
  ['hit', e => e.kind === 'hit'],
  ['kill', e => e.kind === 'kill'],
  ['outcome', e => e.kind === 'outcome'],
  ['lost', e => e.side === 'blue' && e.kind === 'lost'],
  ['regain', e => e.side === 'blue' && e.kind === 'regain'],
  ['tactic', e => e.kind === 'tactic' && e.side !== 'umpire'],
];
/** Key-event category ('class', 'sau', 'helo', 'buoy', 'weapon', 'alarm', 'hit', 'kill', 'outcome', 'lost', 'regain') or null. */
export function euKeyKind(e) { for (const [k, f] of EU_KEY) if (f(e)) return k; return null; }
export const euIsKey = e => euKeyKind(e) !== null;
/** Umpire events that carry no hidden truth (no true ranges or positions): the start line, hits, kills and the result. They tell the story, so they always show. */
export const EU_PUBLIC_UMPIRE = new Set(['start', 'hit', 'kill', 'outcome']);
/** Filter events by side toggles { blue, red, umpire } and keyOnly; public umpire events (EU_PUBLIC_UMPIRE) pass even with the umpire filter off. */
export function euFilterEvents(events, f = {}) { return events.filter(e => (f[e.side] !== false || (e.side === 'umpire' && EU_PUBLIC_UMPIRE.has(e.kind))) && (!f.keyOnly || euIsKey(e))); }

/** Facts read from the event log and the run statistics: the raw material of the summary card (every number traces to an event or a counter). */
export function euFacts(events, outcome, stats = null) {
  const F = { enterT: null, firstPossT: null, firstProb: null, firstCert: null, sau: null, sauCount: 0, heloLaunches: 0, buoyPatterns: 0, buoysAbandoned: 0, buoysLaid: null, lost: 0, torpDatums: 0, torpDatumTs: [], regains: [],
    redSalvos: [], redTorps: 0, blueShots: [], seduced: { blue: 0, red: 0 }, decoys: { blue: 0, red: 0 }, evades: { blue: 0, red: 0 }, hits: [], kills: [], shipsSunk: [], subsKilled: [], alarms: 0, firstIntercept: null,
    hasHvu: true, nSubs: 1, outcome: outcome || null };
  const blueTorps = new Set();
  for (const e of events) {
    const tx = e.text || '';
    if (e.side === 'umpire' && e.kind === 'start') { if (typeof e.hasHvu === 'boolean') F.hasHvu = e.hasHvu; if (Number.isFinite(e.nSubs)) F.nSubs = e.nSubs; }
    if (e.side === 'umpire' && e.kind === 'script' && /enters the scenario/.test(tx) && F.enterT === null) F.enterT = e.t;
    if (e.side === 'blue' && e.kind === 'contact' && F.firstPossT === null) F.firstPossT = e.t;
    if (e.side === 'blue' && e.kind === 'class' && /POSSUB HIGH|PROBSUB/.test(tx) && !F.firstProb) F.firstProb = { t: e.t, text: euEventText(e) };
    if (e.side === 'blue' && e.kind === 'class' && /PROBSUB/.test(tx) && !F.firstCert) F.firstCert = { t: e.t, text: euEventText(e) };
    if (e.kind === 'sau' && /detach/.test(tx)) { F.sauCount++; if (!F.sau) F.sau = { t: e.t, text: euEventText(e) }; }
    if (e.kind === 'helo' && /airborne/.test(tx)) F.heloLaunches++;
    // buoy patterns are counted when begun; how many buoys went into the water comes from the counter, never from the planned numbers
    if (e.kind === 'buoy' && (e.pattern === 'begin' || /begins laying/.test(tx))) F.buoyPatterns++;
    if (e.kind === 'buoy' && /abandoned after/.test(tx)) F.buoysAbandoned++;
    if (e.side === 'blue' && e.kind === 'lost') { if (/Torpedo datum/.test(tx)) { F.torpDatums++; F.torpDatumTs.push(e.t); } else if (/lost/.test(tx)) F.lost++; }
    if (e.side === 'blue' && e.kind === 'regain') F.regains.push({ t: e.t, text: euEventText(e), buoy: /buoy/.test(tx) });
    if (e.side === 'red' && e.kind === 'weapon' && /fires (\d+)/.test(tx)) { const n = +tx.match(/fires (\d+)/)[1]; F.redSalvos.push({ t: e.t, n, text: euEventText(e), atHvu: /high-value/.test(tx), counter: /counter-fire/.test(tx), sub: tx.replace(/^T\+\S+\s+/, '').split(' fires ')[0], blueCls: undefined, blueSince: null }); F.redTorps += n; }
    // the umpire's salvo record says what blue held on THAT submarine at the moment it fired
    if (e.side === 'umpire' && e.kind === 'weapon' && /TORPEDOES IN THE WATER/.test(tx)) { const s = F.redSalvos[F.redSalvos.length - 1]; if (s && s.blueCls === undefined && s.t === e.t) { s.blueCls = e.blueCls ?? null; s.blueSince = e.blueSince ?? null; } }
    if (e.side === 'blue' && e.kind === 'weapon' && /\b(fires|drops)\b/.test(tx)) { const m = tx.match(/torpedo (t\d+)/); if (m) blueTorps.add(m[1]); F.blueShots.push({ t: e.t, by: tx.split(/ (fires|drops) /)[0].replace(/^T\+\S+\s+/, ''), heli: /^(T\+\S+\s+)?Helo/.test(tx), text: euEventText(e) }); }
    if (e.side === 'umpire' && e.kind === 'weapon' && /seduced/.test(tx)) { const m = tx.match(/(t\d+) seduced/); if (m) F.seduced[blueTorps.has(m[1]) ? 'blue' : 'red']++; }
    if (e.kind === 'decoy') F.decoys[e.side === 'red' ? 'red' : 'blue']++;
    if (e.kind === 'evade') F.evades[e.side === 'red' ? 'red' : 'blue']++;
    if (e.kind === 'hit') F.hits.push({ t: e.t, text: euEventText(e), name: euEventText(e).replace(/ HIT .*/, ''), onSub: / by lightweight /.test(tx) });
    if (e.kind === 'kill') { const k = { t: e.t, text: euEventText(e), name: euEventText(e).replace(/ (KILLED|SUNK) by .*/, '') }; F.kills.push(k); (/ SUNK by /.test(tx) ? F.shipsSunk : F.subsKilled).push(k); }
    if (e.kind === 'alarm' && e.side === 'blue') F.alarms++;
    if (e.side === 'red' && e.kind === 'intercept' && F.firstIntercept === null) F.firstIntercept = e.t;
  }
  F.trueDetectT = stats ? stats.blue.firstContactT : null;
  F.trueProbT = stats ? stats.blue.firstProbableT : null;
  F.buoysLaid = stats ? stats.blue.buoysLaid : null;
  return F;
}
const euMin = s => `${Math.round(s / 60)} min`;
const euThe = n => (/^(HVU|SAU)\b/.test(n) ? 'the ' + n : n);
const euAnd = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const euPl = (n, w, ws = w + 's') => `${n} ${n === 1 ? w : ws}`;
const EU_CLS_TXT = { possible: 'POSSUB LOW', probable: 'POSSUB HIGH', certain: 'PROBSUB' };
/**
 * 'What decided it': a template paragraph built only from facts (euFacts). Each claim is checked against the record: ships sunk come from the kill
 * events, blue's hold on the submarine at the first salvo from the umpire's salvo record for THAT submarine, the HVU wording from the scenario
 * (start event), and the torpedo-datum remark only when a torpedo datum was really laid between the salvo and the first true detection.
 */
export function euDecided(F) {
  const o = F.outcome; if (!o) return '';
  const out = [], salvo = F.redSalvos[0] || null, seduced = F.seduced.blue, lastKill = F.subsKilled[F.subsKilled.length - 1], many = F.nSubs > 1;
  const subWord = many ? 'a submarine' : 'the submarine', sunkNames = F.shipsSunk.map(k => euThe(k.name));
  // ships hit by red torpedoes and still afloat (hits on a submarine by blue lightweight torpedoes are not damage to the force)
  const damaged = [...new Set(F.hits.filter(h => !h.onSub).map(h => euThe(h.name)))].filter(n => !sunkNames.includes(n));
  const contactLine = () => {
    if (F.trueDetectT === null) return `Blue never detected ${many ? 'either submarine' : 'the submarine'} itself; every contact it chased was false or a datum.`;
    const rel = F.enterT !== null && F.trueDetectT >= F.enterT ? `, ${euMin(F.trueDetectT - F.enterT)} after it entered the area` : '';
    let when = '';
    if (salvo) {
      if (F.trueDetectT < salvo.t) when = `, ${euMin(salvo.t - F.trueDetectT)} before the first enemy salvo`;
      else { const guided = F.torpDatumTs.some(t => t >= salvo.t && t <= F.trueDetectT); when = `, ${euMin(F.trueDetectT - salvo.t)} after the first enemy salvo${guided ? ' - the torpedo datum told the escorts where to look' : ''}`; }
    }
    return `Blue's first true detection of ${subWord} came at ${euHM(F.trueDetectT)}${rel}${when}.`;
  };
  const lostLine = () => (F.lost || F.regains.length ? `Contact was lost ${euPl(F.lost, 'time')}${F.regains.length ? ` and regained ${euPl(F.regains.length, 'time')}${F.regains.some(r => r.buoy) ? ' (a sonobuoy put it back on the plot)' : ''}` : ''}.` : '');
  const heldLine = s => {
    const c = s.blueCls;
    if (c === 'probable' || c === 'certain') return `blue already held that submarine as ${EU_CLS_TXT[c]}${Number.isFinite(s.blueSince) ? ` (since ${euHM(s.blueSince)})` : ''} but had not killed it`;
    if (c === 'possible') return 'blue held only a POSSUB LOW contact on that submarine';
    return 'blue had no contact on that submarine';
  };
  const lossLine = () => (sunkNames.length ? `${euAnd(sunkNames)} ${sunkNames.length === 1 ? 'was' : 'were'} sunk` : '');
  if (o.winner === 'blue') {
    out.push(`${lastKill ? euThe(lastKill.name) + ' was killed' : 'The submarine was killed'} at ${euHM(o.t)} (${o.detail.replace(/ \(generic\)/, '')}).`);
    out.push(contactLine());
    const ll = lostLine(); if (ll) out.push(ll);
    if (F.blueShots.length) out.push(`Blue expended ${euPl(F.blueShots.length, 'torpedo', 'torpedoes')}${seduced ? `; ${seduced} ${seduced === 1 ? 'was' : 'were'} seduced by submarine decoys` : ''}${F.blueShots.some(s => s.heli) ? `, ${F.blueShots.filter(s => s.heli).length} of them dropped by helicopter` : ''}.`);
    if (salvo) {
      const hurt = [damaged.length ? `hit and damaged ${euAnd(damaged)}` : '', lossLine()].filter(Boolean).join('; ');
      out.push(`${many ? 'The submarines' : 'The submarine'} got ${euPl(F.redTorps, 'torpedo', 'torpedoes')} away${hurt ? `: ${hurt}` : ''}; ${euPl(F.evades.blue, 'evasion order')} and ${euPl(F.decoys.blue, 'decoy')} ${sunkNames.length ? 'saved the rest of the force' : 'kept the force afloat'}.`);
    } else out.push(`${many ? 'No submarine fired' : 'The submarine never fired'}: ${many ? 'they were' : 'it was'} found and killed before reaching a firing position.`);
  } else if (o.winner === 'red') {
    const victim = o.detail.replace(/ sunk by .*/, ''), earlier = F.shipsSunk.filter(k => k.name !== victim).map(k => euThe(k.name));
    out.push(`${euThe(o.detail.replace(/ sunk by (heavyweight|lightweight) torpedo \(generic\)/, ' was sunk by a $1 torpedo'))} at ${euHM(o.t)}${earlier.length ? `; ${euAnd(earlier)} had been sunk earlier` : ''}.`);
    if (salvo) out.push(`${many ? `${salvo.sub} fired first` : 'The submarine first fired'} at ${euHM(salvo.t)}${salvo.atHvu ? ' at the high-value unit' : salvo.counter ? ' (counter-fire at a prosecuting escort)' : ''}; ${many ? 'red' : 'it'} fired ${euPl(F.redTorps, 'torpedo', 'torpedoes')} in all. At that first salvo ${heldLine(salvo)}.`);
    if (F.firstIntercept !== null && salvo && F.firstIntercept < salvo.t) out.push(`Red had been counter-detecting blue's active sonar since ${euHM(F.firstIntercept)}, ${euMin(salvo.t - F.firstIntercept)} before the first salvo.`);
    out.push(contactLine());
    if (F.blueShots.length) out.push(`Blue fired ${euPl(F.blueShots.length, 'torpedo', 'torpedoes')}${F.subsKilled.length ? ` and killed ${euAnd(F.subsKilled.map(k => k.name))}` : ' without a kill'}${seduced ? ` (${seduced} seduced by decoys)` : ''}.`);
    out.push(`${euPl(F.evades.blue, 'evasion order')} and ${euPl(F.decoys.blue, 'decoy')} did not defeat the attack.`);
  } else {
    out.push(`Time ran out at ${euHM(o.t)} (${o.detail}).`);
    out.push(contactLine());
    const ll = lostLine(); if (ll) out.push(ll);
    if (salvo) {
      const res = sunkNames.length ? `${lossLine()}${F.hasHvu ? ', but the HVU survived' : ''}` : 'sank nothing';
      out.push(`${many ? 'The submarines' : 'The submarine'} fired ${euPl(F.redTorps, 'torpedo', 'torpedoes')}: ${res}${damaged.length ? ` (${euAnd(damaged)} damaged)` : ''}. At the first salvo ${heldLine(salvo)}.`);
    } else out.push(F.hasHvu ? (many ? 'No submarine reached a firing position on the HVU.' : 'The submarine never reached a firing position on the HVU.') : (many ? 'No submarine fired.' : 'The submarine never fired.'));
    if (F.blueShots.length) out.push(`Blue fired ${euPl(F.blueShots.length, 'torpedo', 'torpedoes')}${F.subsKilled.length ? ` and killed ${euAnd(F.subsKilled.map(k => k.name))}` : ' without a kill'}${seduced ? ` (${seduced} seduced by decoys)` : ''}.`);
  }
  return out.join(' ');
}
/** Summary card content: headline, cause, time, key statistics (label, value pairs) and the 'What decided it' paragraph. */
export function euSummary(events, final) {
  const o = final && final.outcome; if (!o) return null;
  const st = final.stats, F = euFacts(events, o, st), T = v => (v === null || v === undefined ? 'never' : euHM(v));
  const head = o.winner === 'draw' ? 'DRAW' : o.winner === 'blue' ? 'BLUE WINS' : 'RED WINS';
  const rows = [
    ['First true detection', T(st.blue.firstContactT)],
    ['First POSSUB HIGH (true)', T(st.blue.firstProbableT)],
    ['SAU formed', T(st.blue.sauFormedT)],
    ['Helicopter sorties', String(st.blue.sorties)],
    ['Sonobuoys laid', `${st.blue.buoysLaid}${F.buoysAbandoned ? ` (${F.buoysAbandoned} pattern${F.buoysAbandoned > 1 ? 's' : ''} abandoned)` : ''}`],
    ['Blue torpedoes fired', String(st.blue.fired)],
    ['Red torpedoes fired', String(st.red.fired)],
    ['Decoys (blue / red)', `${st.blue.decoys} / ${st.red.decoys}`],
    ['Contacts lost / regained', `${st.blue.lost} / ${st.blue.regains}`],
    ['False contacts', `${st.blue.falseCreated} (${st.blue.falseDropped} dropped)`],
    ['Counter-detections', st.red.intercepts ? `${st.red.intercepts} pings heard, first ${euHM(st.red.firstInterceptT)}` : 'none'],
  ];
  return { winner: o.winner, head, cause: o.cause, detail: o.detail, t: o.t, time: euClock(o.t), rows, decided: euDecided(F), facts: F };
}
/** Story ingredients of a run (demo seed choice): which beats of the user's story appear. */
export function euStoryFacts(events, outcome) {
  const F = euFacts(events, outcome);
  return { sau: F.sauCount > 0, helo: F.heloLaunches > 0, buoys: F.buoyPatterns > 0, possible: F.firstPossT !== null, classified: !!F.firstProb,
    lost: F.lost > 0, regained: F.regains.length > 0, redFired: F.redTorps > 0, blueFired: F.blueShots.length > 0, evaded: F.evades.blue > 0, decoys: F.decoys.blue + F.decoys.red > 0, outcome: !!outcome && outcome.winner !== 'draw' };
}

// ---------------- camera ----------------
/** Box that keeps the action in view: HVU (or the blue ships), SAU members, airborne aircraft near the force, live torpedoes, held contacts and
 *  datums of blue's picture, and the true submarine(s) when truth is shown. Returns { x0, y0, x1, y1 } in metres. */
export function euFollowBox(f, opts = {}) {
  const pts = [], add = (x, y, r = 0) => { if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x - r, y - r], [x + r, y + r]); };
  const hvu = f.platforms.find(p => p.role === 'hvu' && p.alive) || null, ships = f.platforms.filter(p => p.side === 'blue' && p.kind === 'surface');
  if (hvu) add(hvu.x, hvu.y); else ships.forEach(p => add(p.x, p.y));
  // the screen around the HVU (ships within 10 nm: a user's own scenario may station escorts further out than the built-ins' 3-4 nm)
  if (hvu) for (const p of ships) if (p.alive && Math.hypot(p.x - hvu.x, p.y - hvu.y) < 10 * ENG_NM) add(p.x, p.y);
  const ref = hvu || ships[0];
  if (f.sau) for (const id of f.sau.ids) { const p = f.platforms.find(q => q.id === id); if (p) add(p.x, p.y); }
  for (const p of f.platforms) if ((p.kind === 'helicopter' || p.kind === 'fixedwing') && p.airborne && ref && Math.hypot(p.x - ref.x, p.y - ref.y) < 40 * ENG_NM) add(p.x, p.y);
  for (const q of f.torps) add(q.x, q.y);
  // held POSSUB HIGH / PROBSUB contacts, and only the newest datum (old datums grow to tens of miles and would zoom the view out to nothing)
  for (const c of f.blue) if (c.state === 'held' && c.cls !== 'possible' && Number.isFinite(c.x)) add(c.x, c.y, Math.min(c.major || 0, 2000));
  const newest = f.blue.filter(c => c.datum && c.cls === 'lost').reduce((a, c) => (!a || c.datum.r < a.datum.r ? c : a), null);
  if (newest) add(newest.datum.x, newest.datum.y, Math.min(newest.datum.r, 3000));
  if (opts.truth) for (const p of f.platforms) if (p.side === 'red' && p.alive) add(p.x, p.y);
  if (!pts.length) for (const p of f.platforms) add(p.x, p.y);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, half = Math.max((x1 - x0) / 2, (y1 - y0) / 2, 4 * ENG_NM) * 1.18;
  return { x0: cx - half, y0: cy - half, x1: cx + half, y1: cy + half };
}
/** Box around every platform seen in the whole recorded run (whole-map view). */
export function euWholeBox(frames) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < frames.length; i += 6) for (const p of frames[i].platforms) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  if (!(x1 > x0)) return { x0: -10 * ENG_NM, y0: -10 * ENG_NM, x1: 10 * ENG_NM, y1: 10 * ENG_NM };
  const px = Math.max(2 * ENG_NM, 0.06 * (x1 - x0)), py = Math.max(2 * ENG_NM, 0.06 * (y1 - y0));
  return { x0: x0 - px, y0: y0 - py, x1: x1 + px, y1: y1 + py };
}

// ---------------- engage worker manager (page only) ----------------
/**
 * Web Worker for playback precompute and batches (src/worker/engageglue.js embedded as <script id="engage-worker-src">). start(msg, onMsg)
 * returns a job handle { cancel() }; when the worker is unavailable (no Worker, blocked Blob URL, error, no 'started' within startMs) the SAME job
 * functions run on the page in short slices (budgetMs 8 ms, then yield), so the UI never waits on a broken worker and never blocks.
 */
export function euMakeWorker(srcId = 'engage-worker-src', startMs = 4000) {
  const W = { url: null, w: null, broken: false, seq: 0, jobs: new Map(), forceLocal: false, lastPath: null };
  const spawn = () => {
    try {
      const el = typeof document !== 'undefined' ? document.getElementById(srcId) : null;
      if (!el || typeof Worker !== 'function' || typeof Blob !== 'function') { W.broken = true; return null; }
      if (!W.url) W.url = URL.createObjectURL(new Blob([el.textContent], { type: 'text/javascript' }));
      const w = new Worker(W.url);
      w.onmessage = e => { const d = e.data, j = d && W.jobs.get(d.id); if (j) j.onMsg(d); };
      w.onerror = ev => { if (ev && ev.preventDefault) ev.preventDefault(); W.broken = true; W.w = null; try { w.terminate(); } catch (e) { /* ignore */ } for (const j of [...W.jobs.values()]) j.fail(); };
      return w;
    } catch (err) { W.broken = true; return null; }
  };
  const local = (msg, onMsg) => {
    const j = { cancelled: false, cancel: () => { j.cancelled = true; } };
    const ctl = { budgetMs: 8, yield: () => new Promise(r => setTimeout(r, 0)), cancelled: () => j.cancelled };
    W.lastPath = 'page';
    setTimeout(() => { if (!j.cancelled) (msg.type === 'batch' ? euBatchJob : euPlayJob)(msg, d => { if (!j.cancelled) onMsg(d); }, ctl); }, 0);
    return j;
  };
  W.start = (msg0, onMsg) => {
    if (W.forceLocal || W.broken) return local({ ...msg0, id: ++W.seq }, onMsg);
    if (!W.w) W.w = spawn();
    if (!W.w) return local({ ...msg0, id: ++W.seq }, onMsg);
    const id = ++W.seq, msg = { ...msg0, id };
    let started = false, dog = 0, sub = null;
    const h = { cancel: () => { W.jobs.delete(id); clearTimeout(dog); if (sub) sub.cancel(); else try { W.w && W.w.postMessage({ type: 'cancel', id }); } catch (e) { /* ignore */ } } };
    const j = {
      onMsg: d => { if (d.type === 'started') { started = true; clearTimeout(dog); } if (d.type === 'error') { j.fail(); return; } if ((d.type === 'chunk' && d.done) || d.type === 'batchDone') W.jobs.delete(id); onMsg(d); },
      // the worker failed: rerun the whole job on the page from the start (the page copy restarts the frames and rows, so nothing is duplicated)
      fail: () => { if (!W.jobs.has(id)) return; W.jobs.delete(id); clearTimeout(dog); onMsg({ type: 'restart', id }); sub = local(msg, onMsg); },
    };
    W.jobs.set(id, j); W.lastPath = 'worker';
    dog = setTimeout(() => { if (!started && W.jobs.has(id)) { W.broken = true; try { W.w.terminate(); } catch (e) { /* ignore */ } W.w = null; j.fail(); } }, startMs);
    try { W.w.postMessage(msg); } catch (e) { j.fail(); }
    return h;
  };
  return W;
}

// ---------------- the view (page only) ----------------
const euEsc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euLerpAng = (a, b, f) => { const d = ((b - a + 540) % 360) - 180; return a + d * f; };
const EU_KEY_ICON = { class: '◆', sau: '⇉', helo: '✈', buoy: '◌', weapon: '➶', alarm: '!', hit: '✸', kill: '✖', outcome: '■', lost: '○', regain: '●' };

/**
 * ctx: { state, $, cssv, onStatus(text, busy), demos (ENGAGE_DEMOS of ui/demos.js) }. Returns { show, hide, shown, loadSection, loadDemo, ... }.
 */
export function createEngageUI(ctx) {
  const { state, $, cssv } = ctx;
  const demos = ctx.demos || [];
  const root = $('engView');
  if (!state.engagement) state.engagement = euDefaultSection();
  if (!Array.isArray(state.engageOrders)) state.engageOrders = [];
  /* v74: the active branch's tactics (ui/engtactics.js); read without writing back, so an untouched saved file stays as it was */
  const tacState = () => etuClean(state.engageTactics);
  const E = {
    sec: state.engagement, scn: null, frames: [], events: [], final: null, simDone: false, job: null, gen: 0,
    t: 0, revealed: 0, playing: false, lastTs: 0, shown: false, cam: null, camT: null, manual: false, dirty: true, raf: 0,
    logN: 0, logSig: '', toast: null, batch: null, batchJob: null, summaryShown: false, hover: null, drag: null, worker: euMakeWorker(), gaps: [], lastSeekT: 0,
  };
  root.innerHTML = `
  <div id="engTop">
    <div class="bar" id="engBar">
      <label>Scenario <select id="engScn"></select></label>
      <label>Seed <input type="number" id="engSeed" min="0" max="2147483647" step="1" style="width:96px"></label>
      <button type="button" id="engNewSeed" title="Pick a new random seed (a different story)">New seed</button>
      <label title="Full physics: detections use ray-traced transmission loss on this scenario's own ocean, terrain and fronts/eddies, from each sensor's position toward each target (the same engine as the Section view). Fast: simplified spreading law with a crude layer penalty (for quick looks and big batches). The same seed can end differently in the two modes.">Acoustics <select id="engPhys">${Object.entries(EU_PHYSICS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <span class="engSep"></span>
      <button type="button" id="engPlay" class="engPrimary" aria-pressed="false" title="Play / pause (space)">&#9654; Play</button>
      <button type="button" id="engBack" title="Back one minute (left arrow; shift: ten minutes)" aria-label="Back one minute">&#9664;&#9664;</button>
      <button type="button" id="engStep" title="Forward one minute (right arrow; shift: ten minutes)" aria-label="Forward one minute">&#9654;&#9654;</button>
      <button type="button" id="engRestart" title="Back to T+0 (same seed, same story)">Restart</button>
      <label>Speed <select id="engSpeed">${EU_SPEEDS.map(s => `<option value="${s}">${s}×</option>`).join('')}</select></label>
      <span id="engClock" class="mono" aria-live="off">T+00:00:00</span>
    </div>
    <div class="bar" id="engBar2">
      <label title="Keep the HVU, the search and attack unit, aircraft, torpedoes and contacts in view"><input type="checkbox" id="engFollow"> Follow</label>
      <button type="button" id="engFit" title="Whole engagement area">Whole map</button>
      <button type="button" id="eng3d" title="See the engagement in 3D at the clock time: seabed, units at depth, torpedoes, buoys, routes">3D</button>
      <label title="True submarine position and track (umpire view, red)"><input type="checkbox" id="engTruth"> Show truth</label>
      <label title="What the submarine believes: its own contact picture"><input type="checkbox" id="engRedPic"> Show red's picture</label>
      <label title="Lines from each sensor that reported a contact in the last 5 minutes to the contact (dashed passive, solid active, dotted intercept); the contact's label names the newest one"><input type="checkbox" id="engDetLines" checked> Detection lines</label>
      <label title="Draw units and contacts as APP-6A / NATO military symbols; with truth off, contacts take their affiliation from blue's classification (POSSUB LOW unknown, POSSUB HIGH / PROBSUB hostile)"><input type="checkbox" id="engMilSym"> Mil symbols</label>
      <button type="button" id="engRail" aria-pressed="false" title="Show the shared environment beside the map: terrain, water column, seabed, noise, XBT cast">Environment</button>
      <span id="engSim" class="hint" role="status"></span>
    </div>
    <div id="engTimeWrap"><canvas id="engTime" aria-label="Time bar: click or drag to jump; ticks are events (taller ticks are key events)"></canvas><div id="engTimeTip" role="tooltip" hidden></div></div>
  </div>
  <div id="engMain">
    <div id="engMapWrap">
      <canvas id="engMap" tabindex="0" aria-label="Engagement map. Space plays or pauses, arrow keys step. Drag to pan, wheel to zoom."></canvas>
      <div id="engBanner" hidden></div>
      <div id="engToast" aria-live="polite" hidden></div>
      <div id="engTip" role="tooltip" hidden></div>
    </div>
    <aside id="engSide" aria-label="Engagement panels">
      <section id="engOrd" hidden aria-label="Your orders"><div class="eoHd"><button type="button" class="eoTg" data-a="toggle" aria-expanded="true" aria-controls="engOrdBody" title="Collapse or expand your orders"><span class="eoCh" aria-hidden="true">▾</span><b>Your orders</b><span id="engOrdSum"></span></button><button type="button" data-a="clear">Clear all</button></div>
        <div id="engOrdBody"><div id="engBr" aria-label="Branches"></div><div id="engOrdLine" role="status"></div><ol id="engOrdList"></ol>
          <div class="eoOpts"><label title="Prosecute orders: the ordered unit is the contact's only shooter, or other units may also fire at it under doctrine">Attack order <select id="engOrdAtk"><option value="ordered">ordered unit only</option><option value="any">any unit may also fire</option></select></label><label title="After you give an order the run is recomputed from T+0; then stay paused at the order time, or play on from there">After an order <select id="engOrdAfter"><option value="pause">stay paused</option><option value="play">play on</option></select></label></div>
          <div id="engOrdHint" class="hint"></div></div></section>
      <div class="tabs" role="tablist" id="engTabs"><button type="button" role="tab" data-t="brief" aria-selected="true">Briefing</button><button type="button" role="tab" data-t="log" aria-selected="false">Event log</button><button type="button" role="tab" data-t="sum" aria-selected="false">Summary</button><button type="button" role="tab" data-t="batch" aria-selected="false">Batch</button><button type="button" role="tab" data-t="tac" aria-selected="false" title="Objective priorities, your own rules (When / If / Then) and the default doctrine, for blue and red">Tactics</button></div>
      <div class="tabpanel" data-t="tac" hidden><div id="engTacBox"></div></div>
      <div class="tabpanel" data-t="brief"><div id="engBrief"></div></div>
      <div class="tabpanel" data-t="log" hidden>
        <div class="bar engFilters"><label class="engF b"><input type="checkbox" id="engFBlue"> Blue</label><label class="engF r"><input type="checkbox" id="engFRed"> Red</label><label class="engF u"><input type="checkbox" id="engFUmp"> Umpire</label><label><input type="checkbox" id="engFKey"> Key events only</label></div>
        <ol id="engLog" aria-label="Event log"></ol>
      </div>
      <div class="tabpanel" data-t="sum" hidden><div id="engSum"><p class="hint">The summary appears when the playback reaches the end of the engagement. Click the right end of the time bar to jump there.</p></div></div>
      <div class="tabpanel" data-t="batch" hidden>
        <p class="hint" style="margin:0 0 8px">Run this scenario for seeds 1-50 (same scenario, different random draws) to see how often each side wins and why. Runs in the background.</p>
        <p class="hint" style="margin:0 0 8px" id="engBatchPhysNote">Batches use the Fast (simplified) acoustics by default: a full-physics batch computes hundreds of transmission-loss radials per run and takes several minutes. Rates differ between the two modes; a seed replayed from here plays with the batch's acoustics.</p>
        <div class="bar"><label>Acoustics <select id="engBatchPhys">${Object.entries(EU_PHYSICS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><button type="button" id="engBatchRun" class="engPrimary">Run 50 seeds</button><button type="button" id="engBatchStop" hidden>Stop</button></div>
        <div id="engBatchProg" hidden><div class="plnTrack"><div class="plnFill" id="engBatchFill"></div></div><div class="hint mono" id="engBatchTxt"></div></div>
        <div id="engBatchRes"></div>
      </div>
    </aside>
  </div>
  <details id="engLegend"><summary>Map key</summary><div id="engLegendBody"></div></details>`;
  const cv = $('engMap'), tcv = $('engTime');
  // ----- controls -----
  const scnSel = $('engScn');
  const fillScn = () => { scnSel.innerHTML = ENG_SCENARIO_IDS.map(id => `<option value="${id}">${euEsc(EU_SHORT[id] || id)}</option>`).join('') + (E.sec.custom ? `<option value="custom">${euEsc(E.sec.custom.name || 'Custom')}</option>` : '') + `<option value="mine">${EU_SHORT.mine}</option>`; scnSel.value = E.sec.id; };
  const syncControls = () => {
    fillScn(); $('engSeed').value = E.sec.seed; $('engSpeed').value = String(E.sec.view.speed); $('engPhys').value = E.sec.physics || 'full'; $('engBatchPhys').value = E.sec.batchPhysics || 'fast';
    $('engFollow').checked = E.sec.view.follow; $('engTruth').checked = E.sec.view.truth; $('engRedPic').checked = E.sec.view.redPic; $('engDetLines').checked = E.sec.view.detLines !== false; $('engMilSym').checked = !!(state.view && state.view.milSymbols); syncMilKey();
    $('engFBlue').checked = E.sec.view.blue; $('engFRed').checked = E.sec.view.red; $('engFUmp').checked = E.sec.view.umpire; $('engFKey').checked = E.sec.view.keyOnly;
  };
  const setPlaying = on => { E.playing = !!on && !(E.simDone && E.t >= endT()); $('engPlay').innerHTML = E.playing ? '&#10073;&#10073; Pause' : '&#9654; Play'; $('engPlay').setAttribute('aria-pressed', String(E.playing)); E.lastTs = 0; if (E.menu && E.menu.mode !== 'main' && E.playing) E.menu.mode = 'main'; if (E.playing && E.pick) endPick(); if (E.menu && document.getElementById('engMenu') && !document.getElementById('engMenu').hidden) renderMenu(); kick(); };
  const endT = () => (E.simDone && E.final ? E.final.endTime : E.frames.length ? E.frames[E.frames.length - 1].t : 0);
  const headT = () => (E.frames.length ? E.frames[E.frames.length - 1].t : 0);
  scnSel.addEventListener('change', () => { dropOrders(); E.sec.id = scnSel.value; const d = demos.find(q => q.id === E.sec.id); if (d) E.sec.seed = d.seed; $('engSeed').value = E.sec.seed; restartSim(); });
  $('engPhys').addEventListener('change', () => { E.sec.physics = EU_PHYSICS[$('engPhys').value] ? $('engPhys').value : 'full'; restartSim(); });
  $('engBatchPhys').addEventListener('change', () => { E.sec.batchPhysics = EU_PHYSICS[$('engBatchPhys').value] ? $('engBatchPhys').value : 'fast'; });
  $('engSeed').addEventListener('change', () => { const s = Math.round(+$('engSeed').value); if (Number.isFinite(s) && s >= 0 && s <= 0x7fffffff) { if (s !== E.sec.seed) dropOrders(); E.sec.seed = s; restartSim(); } else $('engSeed').value = E.sec.seed; });
  // the clock is used ONLY to pick a seed number here; the simulation itself is fully seeded
  $('engNewSeed').addEventListener('click', () => { dropOrders(); E.sec.seed = 1 + (Date.now() % 99991); $('engSeed').value = E.sec.seed; restartSim(); });
  $('engPlay').addEventListener('click', () => { if (E.simDone && E.t >= endT()) seek(0); setPlaying(!E.playing); });
  $('engStep').addEventListener('click', () => step(60));
  $('engBack').addEventListener('click', () => step(-60));
  $('engRestart').addEventListener('click', () => { seek(0); setPlaying(false); });
  $('engSpeed').addEventListener('change', () => { E.sec.view.speed = +$('engSpeed').value; });
  $('engFollow').addEventListener('change', () => { E.sec.view.follow = $('engFollow').checked; E.manual = false; E.dirty = true; kick(); });
  $('engFit').addEventListener('click', () => { E.sec.view.follow = false; $('engFollow').checked = false; E.manual = true; E.camT = null; E.cam = camFor(euWholeBox(E.frames)); E.dirty = true; kick(); });
  // truth on the map and the umpire's (truth) events in the log go together; the log filter can still be changed by hand afterwards
  $('engTruth').addEventListener('change', () => { E.sec.view.truth = $('engTruth').checked; E.sec.view.umpire = E.sec.view.truth; $('engFUmp').checked = E.sec.view.umpire; renderLog(true); E.dirty = true; kick(); });
  $('engRedPic').addEventListener('change', () => { E.sec.view.redPic = $('engRedPic').checked; E.dirty = true; kick(); });
  $('engDetLines').addEventListener('change', () => { E.sec.view.detLines = $('engDetLines').checked; E.dirty = true; kick(); });
  // one shared setting (state.view.milSymbols, saved with the scenario's view section) drives this map and the Plan view
  $('engMilSym').addEventListener('change', () => { if (state.view) state.view.milSymbols = $('engMilSym').checked; const o = document.getElementById('planMilSym'); if (o) o.checked = $('engMilSym').checked; syncMilKey(); E.dirty = true; kick(); });
  $('engRail').addEventListener('click', () => { const on = !document.body.classList.contains('engRail'); document.body.classList.toggle('engRail', on); $('engRail').setAttribute('aria-pressed', String(on)); E.dirty = true; kick(); });
  for (const [id, k] of [['engFBlue', 'blue'], ['engFRed', 'red'], ['engFUmp', 'umpire'], ['engFKey', 'keyOnly']]) $(id).addEventListener('change', () => { E.sec.view[k] = $(id).checked; renderLog(true); });
  const tabs = [...root.querySelectorAll('#engTabs [role=tab]')];
  const tab = t => { tabs.forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === t))); root.querySelectorAll('#engSide .tabpanel').forEach(p => { p.hidden = p.dataset.t !== t; }); if (t === 'log') renderLog(true); };
  tabs.forEach(b => b.addEventListener('click', () => tab(b.dataset.t)));
  $('engLog').addEventListener('click', e => { const b = e.target.closest('button[data-t]'); if (b) { seek(+b.dataset.t); setPlaying(false); } });

  // ----- simulation (worker or page) -----
  function restartSim(keepT = false) {
    if (E.job) E.job.cancel();
    E.gen++; const gen = E.gen;
    E.mine = null;
    if (E.sec.id === 'mine') { const r = efsScenarioFromState(state, { name: (state._scnName || '').trim() || 'My scenario' }); E.mine = r; if (r.errors.length) { E.scn = null; E.frames = []; E.events = []; E.final = null; E.simDone = false; E.t = 0; renderBrief(); $('engSim').textContent = 'My scenario cannot run: ' + r.errors.join('; ') + '. Add a blue ship and a red submarine in the Scenario tab.'; E.dirty = true; kick(); return; } E.scn = r.scenario; }
    else { try { E.scn = euScenarioOf(E.sec); } catch (e) { E.sec.id = 'convoy'; E.scn = euScenarioOf(E.sec); } }
    /* v74: the active branch's tactics ride on the scenario object, so every run of it (play, base, batch) uses them; none = exactly the old run */
    { const tac = tacState(); E.scn = { ...E.scn, tactics: tac || null }; }
    E.S = null; closeMenu(); closeCard();
    E.frames = []; E.events = []; E.final = null; E.simDone = false; E.summaryShown = false;
    if (!keepT) { E.t = 0; E.revealed = 0; }
    E.logN = 0; E.logSig = ''; E.toast = null; $('engToast').hidden = true; $('engBanner').hidden = true; E.cam = null; E.manual = false;
    $('engSum').innerHTML = '<p class="hint">The summary appears when the playback reaches the end of the engagement. Click the right end of the time bar to jump there.</p>';
    renderBrief(); renderLog(true); $('engSim').textContent = E.sec.physics === 'fast' ? 'Simulating… (fast acoustics)' : 'Simulating… preparing acoustics';
    try { E.area = epCleanEnvironment(E.scn).area; } catch (e) { E.area = null; }
    const t0 = euNow(), phys = E.sec.physics === 'fast' ? 'fast' : 'full', orders = curOrders(), key = runKey();
    if (E.baseJob && E.baseKey !== key) { E.baseJob.cancel(); E.baseJob = null; }
    renderOrders();
    E.job = E.worker.start({ type: 'play', scenario: E.scn, seed: E.sec.seed, physics: phys, ...(orders.length ? { orders, orderOpts: ordEngineOpts() } : {}) }, d => {
      if (gen !== E.gen) return;
      if (d.type === 'restart') { E.frames = []; E.events = []; return; }
      if (d.type === 'error') { $('engSim').textContent = 'Simulation error: ' + String(d.error).split('\n')[0]; return; }
      if (d.type !== 'chunk') return;
      for (const f of d.frames) E.frames.push(f);
      for (const e of d.events) E.events.push(e);
      // never show how long the run lasts: the end time is the outcome's first spoiler (revealed only when playback reaches it)
      const ac = d.acoustics && d.acoustics.physics === 'full' ? `full-physics acoustics, ${d.acoustics.fields} transmission-loss radials` : 'fast acoustics';
      if (d.done) { E.simDone = true; E.final = d.final; if (!orders.length) E.base = { key, final: d.final }; else needBase(key); renderOrders(); $('engSim').textContent = `Simulation ready (${((euNow() - t0) / 1000).toFixed(1)} s, ${E.worker.lastPath === 'worker' ? 'background worker' : 'on the page'}, ${ac}); playback replays the recorded run.`; }
      else $('engSim').textContent = orders.length ? `Recomputing the run with your ${orders.length} order${orders.length > 1 ? 's' : ''}…` : phys === 'full' ? `Simulating… preparing acoustics (${d.acoustics ? d.acoustics.fields : 0} radials so far; playback waits for the simulation)` : 'Simulating…';
      E.dirty = true; kick();
    });
  }
  // ----- playback -----
  function seek(t) { E.toast = null; $('engToast').hidden = true; E.t = Math.max(0, Math.min(t, endT())); E.lastSeekT = E.t; E.dirty = true; E.revealed = Math.max(E.revealed, E.t); renderLog(false); kick(); }
  function step(dt) { setPlaying(false); seek(E.t + dt); }
  const frameIdx = t => Math.max(0, Math.min(E.frames.length - 1, Math.floor(t / EU_SLICE_S + 1e-9)));
  function frameAt(t) {
    if (!E.frames.length) return null;
    const i = frameIdx(t), a = E.frames[i], b = E.frames[i + 1];
    if (!b || t <= a.t) return a;
    const f = Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-6, b.t - a.t)));
    if (f < 1e-3) return a;
    const pb = new Map(b.platforms.map(p => [p.id, p])), tb = new Map(b.torps.map(q => [q.id, q]));
    return { ...a, t, platforms: a.platforms.map(p => { const q = pb.get(p.id); return q && p.alive ? { ...p, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f, course: euLerpAng(p.course, q.course, f) } : p; }),
      torps: a.torps.map(p => { const q = tb.get(p.id); return q ? { ...p, x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f } : p; }) };
  }
  const kick = () => { if (!E.raf && E.shown) E.raf = requestAnimationFrame(loop); };
  function loop(ts) {
    E.raf = 0; if (!E.shown) return;
    if (E.lastTs) { const g = ts - E.lastTs; E.gaps.push(g); E.maxGap = Math.max(E.maxGap || 0, g); if (E.gaps.length > 600) E.gaps.shift(); }
    const dt = E.lastTs ? Math.min(0.1, (ts - E.lastTs) / 1000) : 0; E.lastTs = ts;
    if (E.playing) {
      const lim = E.simDone ? endT() : headT();
      E.t = Math.min(lim, E.t + dt * E.sec.view.speed); E.revealed = Math.max(E.revealed, E.t); E.dirty = true;
      if (E.simDone && E.t >= endT() - 1e-9) setPlaying(false);
    }
    const anim = hasAnim();
    if (E.dirty || anim || E.playing) { draw(dt); drawTime(); renderLog(false); updateClock(); E.dirty = false; }
    if (E.simDone && E.t >= endT() - 1e-9 && !E.summaryShown && E.final) showSummary();
    if (E.playing || anim || E.dirty || !E.simDone || E.camT) E.raf = requestAnimationFrame(loop);
    else E.lastTs = 0;
  }
  const hasAnim = () => { const f = E.frames.length ? E.frames[frameIdx(E.t)] : null; return !!(f && (f.platforms.some(p => p.active && p.alive) || f.torps.length)) || !!(E.toast && euNow() < E.toast.until + 400); };
  function updateClock() { $('engClock').textContent = euClock(E.t); }

  // ----- camera -----
  const size = () => ({ w: Math.max(50, cv.clientWidth), h: Math.max(50, cv.clientHeight) });
  function camFor(b) { const { w, h } = size(); return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, s: Math.min(w / Math.max(1, b.x1 - b.x0), h / Math.max(1, b.y1 - b.y0)) }; }
  const toPx = (x, y) => { const { w, h } = size(); return [w / 2 + (x - E.cam.cx) * E.cam.s, h / 2 - (y - E.cam.cy) * E.cam.s]; };
  const fromPx = (px, py) => { const { w, h } = size(); return [E.cam.cx + (px - w / 2) / E.cam.s, E.cam.cy - (py - h / 2) / E.cam.s]; };
  function updateCam(f, dt) {
    if (!f) return;
    if (!E.cam) E.cam = camFor(E.sec.view.follow ? euFollowBox(f, { truth: E.sec.view.truth }) : euWholeBox(E.frames));
    if (E.sec.view.follow && !E.manual) {
      const T = camFor(euFollowBox(f, { truth: E.sec.view.truth })), k = dt > 0 ? 1 - Math.exp(-dt / 0.45) : 1;
      const jumped = Math.abs(E.lastSeekT - E.t) < 1e-6 && !E.playing;
      const a = jumped ? 1 : k;
      E.cam.cx += (T.cx - E.cam.cx) * a; E.cam.cy += (T.cy - E.cam.cy) * a; E.cam.s = Math.exp(Math.log(E.cam.s) + (Math.log(T.s) - Math.log(E.cam.s)) * a);
      E.camT = Math.abs(T.s / E.cam.s - 1) > 0.01 || Math.hypot(T.cx - E.cam.cx, T.cy - E.cam.cy) * E.cam.s > 0.5 ? T : null;
    } else E.camT = null;
  }
  cv.addEventListener('wheel', e => { if (!E.cam) return; e.preventDefault(); const r = cv.getBoundingClientRect(), [mx, my] = fromPx(e.clientX - r.left, e.clientY - r.top), k = Math.exp(-e.deltaY * 0.0015);
    E.cam.s = Math.min(0.5, Math.max(1e-4, E.cam.s * k)); const [nx, ny] = fromPx(e.clientX - r.left, e.clientY - r.top); E.cam.cx += mx - nx; E.cam.cy += my - ny; manualCam(); }, { passive: false });
  cv.addEventListener('pointerdown', e => {
    if (!E.cam || e.button === 2) return; E.drag = { x: e.clientX, y: e.clientY, cx: E.cam.cx, cy: E.cam.cy, moved: false }; cv.setPointerCapture(e.pointerId);
    // long press on touch (550 ms without moving) opens the unit menu, as a right-click does
    clearTimeout(E.lp); if (e.pointerType === 'touch' || e.pointerType === 'pen') { const cx = e.clientX, cy = e.clientY; E.lp = setTimeout(() => { if (E.drag && !E.drag.moved) { E.drag = null; openMenuAt(cx, cy); } }, 550); }
  });
  cv.addEventListener('contextmenu', e => { e.preventDefault(); E.drag = null; openMenuAt(e.clientX, e.clientY); });
  cv.addEventListener('pointermove', e => {
    if (E.drag) { const dx = e.clientX - E.drag.x, dy = e.clientY - E.drag.y; if (Math.hypot(dx, dy) > (e.pointerType === 'mouse' ? 3 : 8)) { E.drag.moved = true; clearTimeout(E.lp); } if (E.drag.moved) { E.cam.cx = E.drag.cx - dx / E.cam.s; E.cam.cy = E.drag.cy + dy / E.cam.s; manualCam(); } return; }
    hoverAt(e);
  });
  cv.addEventListener('pointerup', () => { E.dragMoved = !!(E.drag && E.drag.moved); E.drag = null; clearTimeout(E.lp); });
  cv.addEventListener('click', e => { if (!E.pick || E.dragMoved || !E.cam) return; const r = cv.getBoundingClientRect(), [x, y] = fromPx(e.clientX - r.left, e.clientY - r.top); finishPick(x, y); });
  cv.addEventListener('pointerleave', () => { $('engTip').hidden = true; });
  const manualCam = () => { if (E.sec.view.follow) { E.sec.view.follow = false; $('engFollow').checked = false; } E.manual = true; E.camT = null; E.dirty = true; kick(); };
  function hoverAt(e) {
    const f = E.frames.length ? frameAt(E.t) : null, tip = $('engTip'); if (!f || !E.cam) { tip.hidden = true; return; }
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top; let best = null, bd = 14;
    for (const p of f.platforms) { if (p.side === 'red' && !E.sec.view.truth) continue; if (p.kind === 'helicopter' && !p.airborne) continue; const [x, y] = toPx(p.x, p.y), d = Math.hypot(x - mx, y - my); if (d < bd) { bd = d; best = p; } }
    if (!best) { tip.hidden = true; return; }
    const p = best, alt = p.kind === 'submarine' ? `depth ${Math.round(p.z)} m` : p.kind === 'helicopter' || p.kind === 'fixedwing' ? `altitude ${Math.round(-p.z / EU_FT / 10) * 10} ft` : '';
    tip.innerHTML = `<b>${euEsc(p.name)}</b> ${euEsc(EU_CLS[p.cls] || p.cls)}<br>course ${String(Math.round(p.course) % 360).padStart(3, '0')}°, ${(p.speed / EU_KN).toFixed(0)} kn${alt ? ', ' + alt : ''}<br>${euEsc(p.alive ? (p.evading ? 'EVADING' : p.state) : 'SUNK / KILLED')}${p.dipM ? `, dome at ${Math.round(p.dipM)} m` : ''}${p.fuel !== null && p.fuel !== undefined ? `, fuel ${Math.round(p.fuel / 60)} min` : ''}${p.active ? ', active sonar' : ''}${(() => { const t = ordTipOf(p.id); return t ? `<br><span style="color:var(--c1)">your order: ${euEsc(t)}</span>` : p.ord ? ', under your order' : ''; })()}`;
    tip.hidden = false; tip.style.left = Math.min(r.width - 200, mx + 14) + 'px'; tip.style.top = (my + 12) + 'px';
  }
  // keyboard: space play/pause, arrows step (not while typing in a field)
  document.addEventListener('keydown', e => {
    if (!E.shown || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target, tag = tg && tg.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (!$('engMenu').hidden && $('engMenu').contains(tg)) return;
    if (tg === cv && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) { e.preventDefault(); menuForFocus(); return; }
    if (e.key === ' ' || e.code === 'Space') { if (tag === 'BUTTON') return; e.preventDefault(); $('engPlay').click(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(e.shiftKey ? 600 : 60); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(e.shiftKey ? -600 : -60); }
  });

  // ----- drawing -----
  const col = () => ({ bg: cssv('--plotbg') || '#0b171c', grid: cssv('--grid'), fg: cssv('--fg') || '#ddd', fg2: cssv('--fg2'), muted: cssv('--muted'), blue: cssv('--c1') || '#4cc9f0', red: cssv('--tgt') || '#ff6b81',
    amber: cssv('--sonar') || '#ffd166', orange: cssv('--c2') || '#f4a259', accent: cssv('--accent') || '#5fd3b4', halo: cssv('--plotbg') || '#000', redpic: cssv('--pa5') || '#d55181', neutral: cssv('--pa3') || '#199e70', line: cssv('--line'), axis: cssv('--axis'), wbg: cssv('--legendbg') });
  function fit() {
    const dpr = window.devicePixelRatio || 1, { w, h } = size();
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); return { g, w, h };
  }
  const alpha = (c, a) => { if (/^#([0-9a-f]{6})$/i.test(c)) { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; } if (/^#([0-9a-f]{3})$/i.test(c)) { const s = c.slice(1).split('').map(x => parseInt(x + x, 16)); return `rgba(${s[0]},${s[1]},${s[2]},${a})`; } return c; };
  function label(g, C, text, x, y, opt = {}) {
    g.font = opt.font || '600 11px "IBM Plex Sans", system-ui, sans-serif'; g.textAlign = opt.align || 'left'; g.textBaseline = opt.base || 'middle';
    g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = alpha(C.halo, 0.9); g.strokeText(text, x, y); g.fillStyle = opt.color || C.fg; g.fillText(text, x, y);
  }
  // Label placement: every map label is queued with its anchor, symbol radius and priority, then placed in priority order at the first of
  // eight candidate positions that overlaps neither a symbol nor an earlier label (falling back to the first candidate).
  function placeLabels(g, C, Lq, syms, w, h) {
    const rects = syms.map(([x, y, r]) => [x - r, y - r, x + r, y + r]), lh = 13;
    const hit = (a) => a[0] < 2 || a[1] < 2 || a[2] > w - 2 || a[3] > h - 2 || rects.some(b => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    Lq.sort((a, b) => b.pri - a.pri);
    for (const L of Lq) {
      let wd = 0; for (const ln of L.lines) { g.font = ln.font; wd = Math.max(wd, g.measureText(ln.t).width); }
      const H = lh * L.lines.length, r = L.r, x = L.x, y = L.y;
      const cand = [[x + r + 4, y - 7], [x + r + 2, y + r - 2], [x + r + 2, y - r - H + 2], [x - r - 4 - wd, y - 7], [x - r - 2 - wd, y + r - 2], [x - r - 2 - wd, y - r - H + 2], [x - wd / 2, y + r + 3], [x - wd / 2, y - r - 3 - H]];
      for (const k of [2, 3]) cand.push([x + k * r + 6, y - 7], [x - k * r - 6 - wd, y - 7], [x - wd / 2, y + k * r + 4], [x - wd / 2, y - k * r - 4 - H]);
      let pick = cand.find(([bx, by]) => !hit([bx - 1, by - 1, bx + wd + 1, by + H + 1]));
      if (!pick) { if (L.optional) continue; pick = cand[0]; }
      rects.push([pick[0] - 1, pick[1] - 1, pick[0] + wd + 1, pick[1] + H + 1]);
      L.lines.forEach((ln, k) => label(g, C, ln.t, pick[0], pick[1] + lh / 2 + k * lh, { color: ln.color, font: ln.font }));
    }
  }
  function shipPath(g, x, y, course, L) {
    const c = course * Math.PI / 180, w = 0.36 * L, P = [[0, L / 2], [w / 2, L / 6], [w / 2, -L / 2], [-w / 2, -L / 2], [-w / 2, L / 6]];
    g.beginPath(); P.forEach(([u, v], i) => { const sx = x + v * Math.sin(c) + u * Math.cos(c), sy = y - v * Math.cos(c) + u * Math.sin(c); if (i) g.lineTo(sx, sy); else g.moveTo(sx, sy); }); g.closePath();
  }
  function subPath(g, x, y, course, L) {
    const c = course * Math.PI / 180; g.save(); g.translate(x, y); g.rotate(c); g.beginPath(); g.ellipse(0, 0, L * 0.18, L / 2, 0, 0, 2 * Math.PI); g.restore();
  }
  function cross(g, x, y, r, color) { g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke(); }
  function niceNm(pxPerNm) { for (const s of [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100]) if (s * pxPerNm >= 80) return s; return 200; }
  // The scenario's environment, faintly under everything: map fronts (line, dashed transition edges, arrow to the feature water) and eddies
  // (solid ring at the strongest current 0.71 R, dashed at R), and the terrain's slope edges or seamount contours with their depths.
  function drawEnv(g, C, w, h) {
    const A = E.area; if (!A) return;
    const font = '500 10px "IBM Plex Sans", system-ui, sans-serif', far = 4 * (A.sizeM || 400000), T = A.terrain;
    g.save(); g.lineWidth = 1;
    if (T && (T.type === 'slope' || T.type === 'shelf')) {
      const b = T.bearing * Math.PI / 180, ux = Math.sin(b), uy = Math.cos(b), vx = Math.cos(b), vy = -Math.sin(b);
      for (const [d, z] of [[T.start, T.shallowDepth], [T.end, T.depth]]) {
        const cx = ux * d, cy = uy * d, [ax, ay] = toPx(cx - vx * far, cy - vy * far), [bx, by] = toPx(cx + vx * far, cy + vy * far);
        g.setLineDash([2, 6]); g.strokeStyle = alpha(C.muted, 0.55); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        const [lx, ly] = toPx(cx, cy); label(g, C, `${Math.round(z)} m`, lx + 4, ly - 4, { color: alpha(C.muted, 0.9), font });
      }
    } else if (T && T.type === 'seamount' && T.smHeight > 0) {
      const [x, y] = toPx(T.smX, T.smY);
      g.setLineDash([2, 5]); g.strokeStyle = alpha(C.muted, 0.6);
      for (const k of [1, 2]) { g.beginPath(); g.arc(x, y, Math.max(3, k * T.smWidth * E.cam.s), 0, 2 * Math.PI); g.stroke(); }
      label(g, C, `seamount, summit ${Math.round(T.depth - T.smHeight)} m`, x + 6, y - 6, { color: alpha(C.muted, 0.95), font });
    }
    for (const f of A.features || []) {
      const warm = f.type === 'eddy' ? f.kind !== 'cold' : /wbc/.test(f.preset || ''), K = warm ? C.orange : C.accent;
      if (f.type === 'front') {
        const b = f.bearing * Math.PI / 180, ux = Math.sin(b), uy = Math.cos(b), nx = Math.cos(b), ny = -Math.sin(b);
        const line = (o, dash, a) => { const cx = f.x + nx * o, cy = f.y + ny * o, [ax, ay] = toPx(cx - ux * far, cy - uy * far), [bx, by] = toPx(cx + ux * far, cy + uy * far); g.setLineDash(dash); g.strokeStyle = alpha(K, a); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); };
        line(0, [], 0.45); line(-f.width / 2, [6, 6], 0.28); line(f.width / 2, [6, 6], 0.28);
        const [x0, y0] = toPx(f.x, f.y), [x1, y1] = toPx(f.x + nx * f.width / 2, f.y + ny * f.width / 2);
        g.setLineDash([]); g.strokeStyle = alpha(K, 0.5); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        label(g, C, `${f.name || 'Front'} →`, x1 + 4, y1, { color: alpha(K, 0.85), font });
      } else {
        const [x, y] = toPx(f.x, f.y), R = f.radius * E.cam.s;
        g.setLineDash([]); g.strokeStyle = alpha(K, 0.4); g.beginPath(); g.arc(x, y, Math.max(3, 0.71 * R), 0, 2 * Math.PI); g.stroke();
        g.setLineDash([6, 6]); g.strokeStyle = alpha(K, 0.25); g.beginPath(); g.arc(x, y, Math.max(4, R), 0, 2 * Math.PI); g.stroke();
        g.fillStyle = alpha(K, 0.03); g.fill();
        label(g, C, f.name || 'Eddy', x, y - 0.71 * R - 4, { color: alpha(K, 0.85), font, align: 'center' });
      }
    }
    g.restore();
  }
  function drawGrid(g, C, w, h) {
    const pxNm = E.cam.s * ENG_NM, st = niceNm(pxNm) * ENG_NM, [xa, ya] = fromPx(0, h), [xb, yb] = fromPx(w, 0);
    g.strokeStyle = C.grid; g.lineWidth = 1; g.beginPath();
    for (let x = Math.ceil(xa / st) * st; x <= xb; x += st) { const [px] = toPx(x, 0); g.moveTo(Math.round(px) + 0.5, 0); g.lineTo(Math.round(px) + 0.5, h); }
    for (let y = Math.ceil(ya / st) * st; y <= yb; y += st) { const [, py] = toPx(0, y); g.moveTo(0, Math.round(py) + 0.5); g.lineTo(w, Math.round(py) + 0.5); }
    g.stroke();
    // scale bar and north arrow
    const sn = niceNm(pxNm), L = sn * pxNm, x0 = 14, y0 = h - 16;
    g.strokeStyle = C.fg2; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, y0 - 5); g.lineTo(x0, y0); g.lineTo(x0 + L, y0); g.lineTo(x0 + L, y0 - 5); g.stroke();
    label(g, C, `${sn} nm  (grid ${sn} nm)`, x0 + L + 8, y0 - 3, { color: C.fg2, font: '500 11px "IBM Plex Mono", monospace' });
    g.fillStyle = C.fg2; g.beginPath(); g.moveTo(w - 22, 14); g.lineTo(w - 27, 28); g.lineTo(w - 17, 28); g.closePath(); g.fill(); label(g, C, 'N', w - 22, 36, { align: 'center', color: C.fg2 });
  }
  function draw(dt) {
    const { g, w, h } = fit(), C = col(), f = frameAt(E.t);
    g.fillStyle = C.bg; g.fillRect(0, 0, w, h);
    if (!f) { label(g, C, E.scn ? 'Simulating…' : 'My scenario cannot run: see the Briefing', w / 2, h / 2, { align: 'center' }); return; }
    updateCam(f, dt);
    drawGrid(g, C, w, h); drawEnv(g, C, w, h);
    const V = E.sec.view, i0 = frameIdx(E.t), s = E.cam.s, wall = euNow() / 1000;
    const byId = new Map(f.platforms.map(p => [p.id, p])), Lq = [], syms = [];
    const want = (x, y, r, pri, lines, optional = false) => Lq.push({ x, y, r, pri, lines, optional });
    // APP-6A symbols (state.view.milSymbols): true units carry their true affiliation (shown only with truth for red); picture contacts take theirs from
    // the picture owner's classification ladder (milsymPictureAffil), false contacts exactly like real ones
    const MS = !!(state.view && state.view.milSymbols), msz = milsymSize(s * 1000); syncMilKey();
    // planned HVU zig-zag legs (faint)
    if (f.hvuWp && f.hvuWp.length) { const hv = f.platforms.find(p => p.role === 'hvu'); if (hv) { g.setLineDash([3, 5]); g.strokeStyle = alpha(C.blue, 0.35); g.lineWidth = 1.2; g.beginPath(); g.moveTo(...toPx(hv.x, hv.y)); for (const q of f.hvuWp) g.lineTo(...toPx(q.x, q.y)); g.stroke(); g.setLineDash([]); for (const q of f.hvuWp) { const [x, y] = toPx(q.x, q.y); g.fillStyle = alpha(C.blue, 0.35); g.fillRect(x - 2, y - 2, 4, 4); } } }
    // wakes (last 12 min) of ships and the true submarine track
    const trail = (id, mins, color, width, dash) => { const pts = []; for (let k = Math.max(0, i0 - mins * 6); k <= i0; k += 2) { const p = E.frames[k] && E.frames[k].platforms.find(q => q.id === id); if (p) pts.push(toPx(p.x, p.y)); } const cur = byId.get(id); if (cur) pts.push(toPx(cur.x, cur.y)); if (pts.length < 2) return; g.setLineDash(dash || []); g.strokeStyle = color; g.lineWidth = width; g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(...p) : g.moveTo(...p))); g.stroke(); g.setLineDash([]); };
    for (const p of f.platforms) if (p.side === 'blue' && p.kind === 'surface' && p.alive) trail(p.id, 12, alpha(C.blue, 0.28), 2);
    if (V.truth) for (const p of f.platforms) if (p.side === 'red') trail(p.id, 600, alpha(C.red, 0.75), 1.6, [6, 4]);
    for (const p of f.platforms) if (p.side === 'neutral' && p.alive) trail(p.id, 12, alpha(C.neutral, 0.22), 1.5);
    // datums (growing circles) and blue's contact picture
    const clsCol = c => (c.cls === 'certain' ? C.red : c.cls === 'probable' ? C.orange : c.cls === 'possible' ? C.amber : c.cls === 'merchant' ? C.neutral : C.muted);
    // v70 detection lines: from each sensor that reported a held contact in the last EU_FEED_FRESH_S to the contact's estimated position (dashed passive,
    // solid active, dotted intercept), so it is plain which ship, helicopter or buoy holds it (and which Section view to open)
    if (V.detLines !== false) for (const c of f.blue) {
      if (c.state === 'lost' || !Number.isFinite(c.x) || !Array.isArray(c.feeds)) continue;
      const [x, y] = toPx(c.x, c.y), K = clsCol(c);
      for (const fd of c.feeds) {
        if (f.t - fd.t > EU_FEED_FRESH_S) continue;
        const src = f.platforms.find(q => q.id === fd.plat) || (f.buoys || []).find(q => q.id === fd.plat); if (!src) continue;
        const [sx, sy] = toPx(src.x, src.y);
        g.setLineDash(fd.mode === 'active' ? [] : fd.mode === 'intercept' ? [1.5, 3] : [6, 4]); g.strokeStyle = alpha(K, 0.6); g.lineWidth = 1.3;
        g.beginPath(); g.moveTo(sx, sy); g.lineTo(x, y); g.stroke(); g.setLineDash([]);
      }
    }
    for (const c of f.blue) {
      if (c.datum && (c.cls === 'lost' || c.state === 'lost')) {
        const [x, y] = toPx(c.datum.x, c.datum.y), r = Math.max(4, c.datum.r * s);
        g.setLineDash([5, 4]); g.strokeStyle = alpha(C.amber, 0.85); g.lineWidth = 1.4; g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]);
        g.fillStyle = alpha(C.amber, 0.035); g.fill();
        g.strokeStyle = C.amber; g.beginPath(); g.moveTo(x - 5, y); g.lineTo(x + 5, y); g.moveTo(x, y - 5); g.lineTo(x, y + 5); g.stroke();
        syms.push([x, y, 6]); want(x, y, 6, 2, [{ t: `${c.id} DATUM ${(c.datum.r / ENG_NM).toFixed(1)} nm${V.truth && c.isFalse ? ' (false)' : ''}`, color: C.amber, font: '600 11px "IBM Plex Sans", system-ui, sans-serif' }], true);
        continue;
      }
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      const [x, y] = toPx(c.x, c.y), K = clsCol(c);
      const maj = Math.min(c.major || 0, 15000) * s, min = Math.min(c.minor || 0, 15000) * s;
      if (maj > 3) { g.save(); g.translate(x, y); g.rotate(((c.ellBrg || 0) - 90) * Math.PI / 180); g.beginPath(); g.ellipse(0, 0, Math.max(maj, 2), Math.max(min, 2), 0, 0, 2 * Math.PI); g.fillStyle = alpha(K, 0.09); g.fill(); g.strokeStyle = alpha(K, 0.75); g.lineWidth = 1.2; g.stroke(); g.restore(); }
      if (c.speed > 0.3) { const L = c.speed * 600 * s, a = c.course * Math.PI / 180, ex = x + L * Math.sin(a), ey = y - L * Math.cos(a); g.strokeStyle = K; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke(); g.beginPath(); g.arc(ex, ey, 2, 0, 2 * Math.PI); g.fillStyle = K; g.fill(); }
      // hostile subsurface symbol: an open-topped half-diamond (or the APP-6A subsurface frame, affiliation from blue's ladder)
      let cr = 8;
      /* v95: a contact blue has classified MERCHANT (surface picture): neutral surface frame or a small open square */
      if (c.state === 'surface') {
        if (MS) cr = drawMilSymbol(g, x, y, { affil: 'neutral', dim: 'surface', code: 'MER', size: msz * 0.85, stroke: K, dash: true, alpha: 0.9 }); else { g.strokeStyle = K; g.lineWidth = 1.6; g.strokeRect(x - 5, y - 5, 10, 10); cr = 7; }
        syms.push([x, y, cr]); want(x, y, cr + 1, 2, [{ t: `MERCHANT ${c.id}`, color: K, font: '600 10px "IBM Plex Mono", monospace' }], true);
        continue;
      }
      if (MS) cr = drawMilSymbol(g, x, y, { affil: milsymPictureAffil(c.cls) || 'unknown', dim: 'subsurface', size: msz });
      else { g.strokeStyle = K; g.lineWidth = 2.4; g.beginPath(); g.moveTo(x - 8, y - 3); g.lineTo(x, y + 7); g.lineTo(x + 8, y - 3); g.stroke(); }
      const fr = euFreshFeeds(c, f.t), by = fr.length ? [{ t: `↳ ${euFeedName(fr[0])}${fr.length > 1 ? ` +${fr.length - 1}` : ''}`, color: C.muted, font: '500 10px "IBM Plex Sans", system-ui, sans-serif' }] : [];
      syms.push([x, y, cr]); want(x, y, cr + 1, c.cls === 'certain' ? 7 : c.cls === 'probable' ? 6 : 4, [{ t: `${c.label} ${c.id}${V.truth && c.isFalse ? ' (false)' : ''}`, color: K, font: '700 11px "IBM Plex Mono", monospace' }, ...by]);
    }
    // red's picture
    if (V.redPic) for (const c of f.red) {
      const px = c.datum && c.state === 'lost' ? c.datum : c; if (!Number.isFinite(px.x)) continue;
      const [x, y] = toPx(px.x, px.y), maj = Math.min(c.major || 0, 15000) * s, min = Math.min(c.minor || 0, 15000) * s;
      g.setLineDash([4, 3]); g.strokeStyle = alpha(C.redpic, 0.8); g.lineWidth = 1.2;
      if (maj > 3) { g.save(); g.translate(x, y); g.rotate(((c.ellBrg || 0) - 90) * Math.PI / 180); g.beginPath(); g.ellipse(0, 0, Math.max(maj, 2), Math.max(min, 2), 0, 0, 2 * Math.PI); g.stroke(); g.restore(); }
      g.setLineDash([]); g.lineWidth = 2;
      /* red's picture holds surface contacts; affiliation from RED's ladder (seen from red, a firm contact is hostile), dashed outline = red's view */
      const ra = MS && c.state !== 'lost' ? milsymPictureAffil(c.cls) : null;
      if (ra) drawMilSymbol(g, x, y, { affil: ra, dim: 'surface', code: c.hint === 'merchant' ? 'MER' : '', size: msz * 0.85, stroke: C.redpic, dash: true, alpha: 0.9 }); else g.strokeRect(x - 5, y - 5, 10, 10);
      want(x, y, ra ? msz * 0.5 : 6, 1, [{ t: `red: ${c.id} ${c.cls}`, color: C.redpic, font: '600 10px "IBM Plex Mono", monospace' }], true);
    }
    // sonobuoys (fade with age)
    for (const b of f.buoys) {
      const [x, y] = toPx(b.x, b.y), a = Math.max(0.25, 1 - 0.75 * (b.age || 0) / (b.life || 3600)), act = !!(ENG_SENSORS[b.type] && ENG_SENSORS[b.type].active);
      g.globalAlpha = a; g.strokeStyle = C.blue; g.fillStyle = C.blue; g.lineWidth = 1.5;
      if (MS) { drawMilSymbol(g, x, y, { affil: 'friend', dim: 'subsurface', size: 13 }); if (act) { const ph = (wall * 0.6 + (b.id.length * 0.37)) % 1; g.globalAlpha = a * (1 - ph) * 0.6; g.beginPath(); g.arc(x, y, 6 + ph * 18, 0, 2 * Math.PI); g.stroke(); } }
      else if (act) { g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 5, y); g.lineTo(x, y + 5); g.lineTo(x - 5, y); g.closePath(); g.fill(); const ph = (wall * 0.6 + (b.id.length * 0.37)) % 1; g.globalAlpha = a * (1 - ph) * 0.6; g.beginPath(); g.arc(x, y, 5 + ph * 18, 0, 2 * Math.PI); g.stroke(); }
      else { g.beginPath(); g.arc(x, y, 4.5, 0, 2 * Math.PI); g.stroke(); g.beginPath(); g.arc(x, y, 1.5, 0, 2 * Math.PI); g.fill(); }
      g.globalAlpha = 1;
    }
    // torpedo tracks (last 15 min), homing highlighted
    const tPos = new Map();
    for (let k = Math.max(0, i0 - 90); k <= i0; k++) for (const q of E.frames[k].torps) { if (!tPos.has(q.id)) tPos.set(q.id, []); tPos.get(q.id).push([q.x, q.y]); }
    for (const q of f.torps) {
      const K = q.side === 'blue' ? C.accent : C.red, pts = (tPos.get(q.id) || []).concat([[q.x, q.y]]), homing = q.status === 'homing', dead = q.status === 'hit' || q.status === 'expired';
      g.strokeStyle = K; g.lineWidth = homing ? 3 : 1.6; g.globalAlpha = dead ? 0.4 : 1; if (homing) { g.shadowColor = K; g.shadowBlur = 10; }
      g.beginPath(); pts.forEach((p, k) => { const [x, y] = toPx(p[0], p[1]); if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.shadowBlur = 0;
      const [x, y] = toPx(q.x, q.y); g.fillStyle = K; g.beginPath(); g.arc(x, y, homing ? 4.5 : 3.5, 0, 2 * Math.PI); g.fill();
      if (homing && q.targetId) { const tg = byId.get(q.targetId); if (tg) { g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(...toPx(tg.x, tg.y)); g.stroke(); g.setLineDash([]); } }
      syms.push([x, y, 4]); want(x, y, 5, homing ? 9 : 3, [{ t: `${q.id}${homing ? ' HOMING' : ''}`, color: K, font: `${homing ? 700 : 500} 10px "IBM Plex Mono", monospace` }], !homing);
      g.globalAlpha = 1;
    }
    // decoys
    for (const d of f.decoys) { const [x, y] = toPx(d.x, d.y), K = d.side === 'red' ? C.red : C.blue; g.strokeStyle = K; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 5, y); g.lineTo(x, y + 5); g.lineTo(x - 5, y); g.closePath(); g.stroke(); want(x, y, 6, 0, [{ t: 'decoy', color: K, font: '500 10px "IBM Plex Sans", sans-serif' }], true); }
    // SAU link
    if (f.sau && f.sau.ids.length) {
      const m = f.sau.ids.map(id => byId.get(id)).filter(p => p && p.alive);
      if (m.length > 1) { g.setLineDash([7, 4]); g.strokeStyle = C.accent; g.lineWidth = 1.8; g.beginPath(); m.forEach((p, k) => { const [x, y] = toPx(p.x, p.y); if (k) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); g.setLineDash([]); }
      if (m.length) { const mx = m.reduce((a, p) => a + p.x, 0) / m.length, my = m.reduce((a, p) => a + p.y, 0) / m.length, [x, y] = toPx(mx, my); want(x, y, 4, 5, [{ t: `SAU · ${f.sau.state}`, color: C.accent, font: '700 12px "Saira Condensed", "Arial Narrow", sans-serif' }]); }
    }
    // the user's orders (v58): ordered point / dip point / patrol box with a dashed line from the unit, heading tick for course and speed, thin
    // ring for hold-station; drawn from the order time while the order is in force (blue's own orders only: nothing here comes from truth)
    drawOrders(g, C, f, byId, s);
    // active ping ripples (wall-clock animation: purely visual)
    for (const p of f.platforms) if (p.active && p.alive) { const [x, y] = toPx(p.x, p.y); for (let k = 0; k < 2; k++) { const ph = (wall / 1.4 + k / 2) % 1; g.strokeStyle = alpha(C.blue, 0.55 * (1 - ph)); g.lineWidth = 1.4; g.beginPath(); g.arc(x, y, 8 + ph * 34, 0, 2 * Math.PI); g.stroke(); } }
    // platforms
    const onDeck = new Map();
    for (const p of f.platforms) if (p.kind === 'helicopter' && !p.airborne && p.alive) { const hp = f.platforms.find(q => q.kind === 'surface' && q.side === p.side && Math.hypot(q.x - p.x, q.y - p.y) < 300); if (hp) onDeck.set(hp.id, (onDeck.get(hp.id) || []).concat([p])); }
    for (const p of f.platforms) {
      const [x, y] = toPx(p.x, p.y), red = p.side === 'red', neu = p.side === 'neutral';
      if (red && !V.truth) continue;
      const K = !p.alive ? C.muted : red ? C.red : neu ? C.neutral : C.blue;
      let lines = [];
      const msR = MS && !(p.kind === 'helicopter' && !p.airborne) ? drawMilSymbol(g, x, y, { affil: milsymAffil(p.side), dim: milsymDim(p.kind), code: milsymCode(p.cls, p.kind), size: p.role === 'hvu' ? msz * 1.15 : msz, course: p.alive ? p.course : null, speedKn: p.speed / EU_KN, ink: C.fg, alpha: p.alive ? 1 : 0.45 }) : 0;
      if (p.kind === 'surface') {
        const L = p.role === 'hvu' ? 22 : 16;
        if (p.evading && p.alive) { g.strokeStyle = C.orange; g.lineWidth = 2; g.beginPath(); g.arc(x, y, MS ? msR + 7 : L * 0.75, 0, 2 * Math.PI); g.stroke(); }
        if (!MS) { shipPath(g, x, y, p.course, L); g.fillStyle = p.alive ? alpha(K, p.role === 'hvu' ? 0.9 : 0.75) : alpha(C.muted, 0.35); g.fill(); g.strokeStyle = p.alive ? C.halo : C.muted; g.lineWidth = 1; g.stroke(); }
        if (p.role === 'hvu' && p.alive) { g.strokeStyle = K; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, MS ? msR + 4 : 15, 0, 2 * Math.PI); g.stroke(); }
        lines = [`${p.name}${p.role === 'hvu' ? '' : ' · ' + (EU_CLS[p.cls] || p.cls)}${neu ? ' (neutral)' : ''}`];
        const deck = onDeck.get(p.id); if (deck) lines.push(deck.map(hh => `${hh.name} ${hh.state === 'launching' ? 'launching' : 'on deck'}`).join(', '));
        if (p.evading && p.alive) lines.push('EVADING');
        if (p.damaged && p.alive) lines.push('damaged');
      } else if (p.kind === 'submarine') {
        if (!MS) { subPath(g, x, y, p.course, 18); g.fillStyle = p.alive ? alpha(C.red, 0.85) : alpha(C.muted, 0.35); g.fill(); }
        lines = [`${p.name} (truth)`, `${Math.round(p.z)} m · ${(p.speed / EU_KN).toFixed(0)} kn · ${p.state}`];
      } else if (p.kind === 'helicopter') {
        if (!p.airborne) continue;
        g.strokeStyle = K; g.fillStyle = alpha(K, 0.25); g.lineWidth = 1.6; if (!MS) { g.beginPath(); g.arc(x, y, 5.5, 0, 2 * Math.PI); g.fill(); g.stroke(); }
        const a = wall * 9; if (!MS) { g.beginPath(); for (const o of [0, Math.PI / 2]) { g.moveTo(x + 10 * Math.cos(a + o), y + 10 * Math.sin(a + o)); g.lineTo(x - 10 * Math.cos(a + o), y - 10 * Math.sin(a + o)); } g.lineWidth = 1.2; g.stroke(); }
        if (p.dipM > 0) { g.setLineDash([2, 3]); g.beginPath(); g.arc(x, y, MS ? msR + 5 : 14, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]); }
        lines = [p.name, p.dipM > 0 ? `dipping, dome ${Math.round(p.dipM)} m` : `${p.state === 'dipping' ? 'to next dip' : p.state === 'buoys' ? 'laying buoys' : p.state} · ${Math.round(-p.z / EU_FT / 50) * 50} ft`];
        if (p.fuel !== null && p.fuel !== undefined) lines.push(`fuel ${Math.round(p.fuel / 60)} min`);
      } else if (p.kind === 'fixedwing') {
        if (!MS) { const c = p.course * Math.PI / 180; g.save(); g.translate(x, y); g.rotate(c); g.strokeStyle = K; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -9); g.lineTo(0, 8); g.moveTo(-10, -1); g.lineTo(10, -1); g.moveTo(-4, 7); g.lineTo(4, 7); g.stroke(); g.restore(); }
        lines = [p.name, `${p.state} · ${Math.round(-p.z / EU_FT / 100) * 100} ft`];
      }
      if (!p.alive) { cross(g, x, y, 9, C.muted); lines = [`${p.name} · ${p.kind === 'submarine' ? 'KILLED' : 'SUNK'}`]; }
      syms.push([x, y, MS ? msR : p.kind === 'surface' ? (p.role === 'hvu' ? 15 : 9) : 7]);
      want(x, y, MS ? msR + 2 : p.kind === 'surface' ? (p.role === 'hvu' ? 15 : 9) : 8, p.role === 'hvu' ? 10 : p.kind === 'submarine' ? 9 : 8, lines.map((t, k) => ({ t, color: k === 0 ? (p.alive ? (red ? C.red : C.fg) : C.muted) : (t === 'EVADING' ? C.orange : C.fg2), font: k === 0 ? '600 11px "IBM Plex Sans", system-ui, sans-serif' : '500 10px "IBM Plex Mono", monospace' })));
    }
    syms.push([10 + 140, 22, 0]);
    placeLabels(g, C, Lq, syms, w, h);
    // phase banner (top left): live weapons and the newest key event
    const live = f.torps.filter(q => q.status !== 'hit' && q.status !== 'expired');
    if (live.length) { const red = live.some(q => q.side === 'red'), txt = `${red ? 'TORPEDO IN THE WATER' : 'WEAPON AWAY'} · ${live.length} running`, blink = 0.65 + 0.35 * Math.sin(wall * 6);
      g.font = '700 14px "Saira Condensed", "Arial Narrow", sans-serif'; const tw = g.measureText(txt).width + 18; g.fillStyle = alpha(red ? C.red : C.accent, 0.18 * blink + 0.1); g.fillRect(10, 10, tw, 24); g.strokeStyle = red ? C.red : C.accent; g.strokeRect(10.5, 10.5, tw, 24); label(g, C, txt, 19, 23, { color: red ? C.red : C.accent, font: '700 14px "Saira Condensed", "Arial Narrow", sans-serif' }); }
    updateToast();
    if (E.card) renderCard();
  }
  // orders in force at frame f: [{ o (validated order), p (frame platform) }], latest per unit; from E.final.orderLog when the run is done,
  // else from the frame's 'ord' flag
  function ordMarks(f) {
    const L = ordList(); if (!f || !L.length || !E.scn) return [];
    const key = JSON.stringify(L); if (E.ordVKey !== key || E.ordVScn !== E.scn) { E.ordVKey = key; E.ordVScn = E.scn; E.ordV = eoValidateOrders(L, scnS()).orders; }
    const log = E.simDone && E.final && E.final.orderLog ? E.final.orderLog : null, by = new Map();
    E.ordV.forEach((o, j) => {
      if (!EU_DRAW_KINDS.has(o.kind) || o.t > f.t + 1e-6) return;
      const p = f.platforms.find(q => q.id === o.unitId); if (!p || !p.alive) return;
      const st = log && log[j];
      if (st ? st.status === 'rejected' || (st.endT !== null && st.endT !== undefined && f.t > st.endT + 1e-6) : !p.ord) return;
      by.set(p.id, { o, p });
    });
    return [...by.values()];
  }
  function drawOrders(g, C, f, byId, s) {
    const M = ordMarks(f); if (!M.length) return;
    const K = alpha(C.blue, 0.75), KF = alpha(C.blue, 0.5);
    const mark = (x, y) => { g.setLineDash([]); g.strokeStyle = K; g.lineWidth = 1.3; g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 5, y); g.lineTo(x, y + 5); g.lineTo(x - 5, y); g.closePath(); g.stroke(); g.beginPath(); g.arc(x, y, 1.3, 0, 2 * Math.PI); g.fillStyle = K; g.fill(); };
    const dashTo = (a, b) => { if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 12) return; g.setLineDash([4, 4]); g.strokeStyle = KF; g.lineWidth = 1.1; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); g.setLineDash([]); };
    g.save();
    for (const { o, p } of M) {
      const u = toPx(p.x, p.y);
      if (o.kind === 'course') {
        const a = o.course * Math.PI / 180, L = 30, ex = u[0] + L * Math.sin(a), ey = u[1] - L * Math.cos(a), b = a + Math.PI;
        g.strokeStyle = K; g.lineWidth = 1.4; g.beginPath(); g.moveTo(u[0] + 12 * Math.sin(a), u[1] - 12 * Math.cos(a)); g.lineTo(ex, ey);
        g.moveTo(ex, ey); g.lineTo(ex + 6 * Math.sin(b - 0.45), ey - 6 * Math.cos(b - 0.45)); g.moveTo(ex, ey); g.lineTo(ex + 6 * Math.sin(b + 0.45), ey - 6 * Math.cos(b + 0.45)); g.stroke();
      } else if (o.kind === 'station') {
        const h = f.platforms.find(q => q.role === 'hvu' && q.alive); if (!h) continue;
        const [hx, hy] = toPx(h.x, h.y), r = o.rangeNm * ENG_NM * s, a = (h.course + o.brgRel) * Math.PI / 180;
        g.strokeStyle = alpha(C.blue, 0.4); g.lineWidth = 1; g.beginPath(); g.arc(hx, hy, r, 0, 2 * Math.PI); g.stroke();
        const sx = hx + r * Math.sin(a), sy = hy - r * Math.cos(a); mark(sx, sy); dashTo(u, [sx, sy]);
      } else if (o.kind === 'prosecute') {
        const c = f.blue.find(q => q.id === o.contactId && Number.isFinite(q.x)); if (c) dashTo(u, toPx(c.x, c.y));
      } else {
        const q = toPx(o.x, o.y);
        if (o.kind === 'patrol' && o.boxNm > 0) { g.setLineDash([5, 4]); g.strokeStyle = KF; g.lineWidth = 1.1; g.beginPath(); eoBoxCorners(o).forEach((c, k) => { const z = toPx(c.x, c.y); if (k) g.lineTo(...z); else g.moveTo(...z); }); g.closePath(); g.stroke(); g.setLineDash([]); }
        if (o.kind === 'heloDip') { g.strokeStyle = K; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.arc(q[0], q[1], 9, 0, 2 * Math.PI); g.stroke(); g.setLineDash([]); }
        if (o.kind === 'buoys') { g.strokeStyle = KF; g.lineWidth = 1; g.beginPath(); g.arc(q[0], q[1], Math.max(8, o.spacingNm * ENG_NM * s), 0, 2 * Math.PI); g.stroke(); }
        mark(q[0], q[1]); dashTo(u, q);
      }
    }
    g.restore();
  }
  const ordTipOf = id => { const m = ordMarks(curFrame()).find(q => q.p.id === id); return m ? eoLabel(m.o).replace(/^T\+\S+ /, '') + ` (from ${euClock(m.o.t)})` : ''; };
  function updateToast() {
    // newest key event at or before the playhead, shown for ~4 s of real time while playing
    const ev = E.events, f = E.frames.length ? E.frames[frameIdx(E.t)] : null, n = f ? Math.min(ev.length, f.ev) : 0, el = $('engToast');
    let k = null; for (let i = n - 1; i >= Math.max(0, n - 60); i--) if (ev[i].t <= E.t && euIsKey(ev[i]) && euFilterEvents([ev[i]], E.sec.view).length) { k = i; break; }
    if (k !== null && (!E.toast || E.toast.i !== k) && E.playing && ev[k].t >= E.t - Math.max(60, 5 * E.sec.view.speed)) { E.toast = { i: k, until: euNow() + 4200 }; const e = ev[k]; el.className = 'side-' + e.side + ' k-' + euKeyKind(e); el.innerHTML = `<b>${euHM(e.t)}</b> ${euEsc(euEventText(e))}`; el.hidden = false; }
    if (E.toast && euNow() > E.toast.until && !el.hidden) el.hidden = true;
  }
  // ----- time bar -----
  function drawTime() {
    const dpr = window.devicePixelRatio || 1, w = Math.max(50, tcv.clientWidth), h = Math.max(20, tcv.clientHeight);
    if (tcv.width !== Math.round(w * dpr) || tcv.height !== Math.round(h * dpr)) { tcv.width = Math.round(w * dpr); tcv.height = Math.round(h * dpr); }
    const g = tcv.getContext('2d'), C = col(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const D = E.scn ? E.scn.durationS || (E.final ? E.final.endTime : 18000) : 18000, X = t => 8 + (w - 16) * Math.min(1, t / D), y0 = h - 12;
    g.fillStyle = C.line; g.fillRect(8, y0 - 3, w - 16, 6);
    g.fillStyle = C.accent; g.fillRect(8, y0 - 3, X(E.t) - 8, 6);
    // ticks: events up to the furthest point played so far (no spoilers)
    const lim = Math.max(E.revealed, E.t);
    for (const e of E.events) { if (e.t > lim) break; const k = euKeyKind(e); if (!k && e.kind === 'intercept') continue; const x = Math.round(X(e.t)) + 0.5, K = e.side === 'blue' ? C.blue : e.side === 'red' ? C.red : C.fg2;
      g.strokeStyle = k ? K : alpha(K, 0.4); g.lineWidth = k ? 2 : 1; g.beginPath(); g.moveTo(x, k ? 2 : y0 - 12); g.lineTo(x, y0 - 4); g.stroke(); }
    if (E.simDone && E.final && E.revealed >= E.final.endTime - 1e-6) { const x = X(E.final.endTime); g.fillStyle = E.final.outcome.winner === 'blue' ? C.blue : E.final.outcome.winner === 'red' ? C.red : C.fg2; g.fillRect(x - 3, 1, 6, h - 6); }
    const px = X(E.t); g.fillStyle = C.fg; g.beginPath(); g.moveTo(px - 6, h - 1); g.lineTo(px + 6, h - 1); g.lineTo(px, h - 9); g.closePath(); g.fill();
    g.fillStyle = C.muted; g.font = '10px "IBM Plex Mono", monospace'; g.textBaseline = 'top';
    for (let t = 0; t <= D; t += 3600) { g.textAlign = t === 0 ? 'left' : t + 1800 > D ? 'right' : 'center'; if (t > 0) g.fillText(`${t / 3600} h`, X(t), 1); }
  }
  const tToX = () => { const w = tcv.clientWidth, D = E.scn ? E.scn.durationS : 18000; return { w, D, t: px => Math.max(0, Math.min(D, (px - 8) / Math.max(1, w - 16) * D)) }; };
  let tDrag = false;
  tcv.addEventListener('pointerdown', e => { tDrag = true; tcv.setPointerCapture(e.pointerId); const r = tcv.getBoundingClientRect(); seekNear(tToX().t(e.clientX - r.left), e.clientX - r.left); });
  tcv.addEventListener('pointermove', e => { const r = tcv.getBoundingClientRect(), px = e.clientX - r.left; if (tDrag) { seek(tToX().t(px)); return; } timeTip(px); });
  tcv.addEventListener('pointerup', () => { tDrag = false; });
  tcv.addEventListener('pointerleave', () => { $('engTimeTip').hidden = true; });
  function nearestKey(px) { const T = tToX(), lim = Math.max(E.revealed, E.t); let best = null, bd = 7; for (const e of E.events) { if (e.t > lim) break; if (!euIsKey(e)) continue; const x = 8 + (T.w - 16) * Math.min(1, e.t / T.D), d = Math.abs(x - px); if (d < bd) { bd = d; best = e; } } return best; }
  function seekNear(t, px) { const k = nearestKey(px); seek(k ? k.t : t); }
  function timeTip(px) { const k = nearestKey(px), tip = $('engTimeTip'); if (!k) { tip.hidden = true; return; } tip.innerHTML = `<b>${euHM(k.t)}</b> ${euEsc(euEventText(k))}`; tip.hidden = false; tip.style.left = Math.max(0, Math.min(tcv.clientWidth - 260, px - 120)) + 'px'; }

  // ----- event log -----
  function renderLog(full) {
    const box = $('engLog'); if (!box || $('engLog').closest('.tabpanel').hidden) { if (full) E.logSig = ''; return; }
    const f = E.frames.length ? E.frames[frameIdx(E.t)] : null, upto = f ? Math.min(E.events.length, f.ev) : 0;
    let n = upto; while (n < E.events.length && E.events[n].t <= E.t) n++;
    const V = E.sec.view, sig = [V.blue, V.red, V.umpire, V.keyOnly].join();
    // the log scrolls itself on narrow screens; on wide ones the whole side panel scrolls
    const sc = getComputedStyle(box).maxHeight === 'none' ? $('engSide') : box, atEnd = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 40;
    let rebuilt = false;
    if (full || sig !== E.logSig || n < E.logN) { box.innerHTML = ''; E.logN = 0; E.logSig = sig; rebuilt = true; }
    if (n === E.logN) return;
    const frag = document.createDocumentFragment();
    for (const e of euFilterEvents(E.events.slice(E.logN, n), V)) {
      const li = document.createElement('li'), k = euKeyKind(e); li.className = `s-${e.side}${k ? ' key k-' + k : ''}`;
      li.innerHTML = `<button type="button" data-t="${e.t}" title="Jump to ${euHM(e.t)}">${euHM(e.t)}</button><span class="ic" aria-hidden="true">${k ? EU_KEY_ICON[k] : ''}</span><span class="tx">${euEsc(euEventText(e))}</span>`;
      frag.appendChild(li);
    }
    box.appendChild(frag); E.logN = n;
    if (atEnd || rebuilt) sc.scrollTop = sc.scrollHeight;
  }
  // ----- briefing, summary -----
  function renderBrief() {
    if (!E.scn) { $('engBrief').innerHTML = `<h3 class="engH">My scenario</h3><p class="engP">${euEsc(E.mine ? E.mine.errors.join('; ') : '')}</p><p class="hint">The engagement needs at least one blue ship and one red unit (a submarine) in the Scenario tab.</p>`; return; }
    const S = engValidateScenario(E.scn).scenario, id = E.sec.id, d = demos.find(q => q.id === id);
    const rows = S.platforms.map(p => `<tr class="s-${p.side}"><td>${euEsc(p.name)}</td><td>${euEsc(EU_CLS[p.cls] || p.cls)}</td><td>${euEsc(p.sensors.map(k => k === 'intercept' ? 'intercept' : (ENG_SENSORS[k] || {}).label || k).join(', ') || '-')}</td><td>${euEsc(Object.entries(p.weapons).map(([k, n]) => `${n} ${k.toUpperCase()}`).concat(Object.entries(p.buoys).map(([k, n]) => `${n} ${k === 'buoyA' ? 'active' : 'passive'} buoys`)).join(', ') || '-')}</td></tr>`).join('');
    $('engBrief').innerHTML = `<h3 class="engH">${euEsc(id === 'mine' && (state._scnName || '').trim() ? state._scnName.trim() : S.name)}</h3>
      ${id === 'mine' && state.briefing && state.briefing.text.trim() ? `<div class="engP engMyBrief">${state.briefing.text.trim().split(/\n{2,}/).map(par => `<p>${euEsc(par).replace(/\n/g, '<br>')}</p>`).join('')}</div><p class="hint">${euEsc(S.description)}</p>` : `<p class="engP">${euEsc(EU_BRIEFS[id] || S.description)}</p>${id === 'mine' ? '<p class="hint">Add your own briefing in the Scenario panel (Briefing notes); it is saved with the scenario.</p>' : ''}`}
      ${id === 'mine' && E.mine && E.mine.warnings.length ? `<details class="engWarn" open><summary>${E.mine.warnings.length} adaptation note${E.mine.warnings.length > 1 ? 's' : ''}</summary><ul>${E.mine.warnings.map(w => `<li>${euEsc(w)}</li>`).join('')}</ul></details>` : ''}
      <p class="engP"><b>Environment.</b> ${euEsc(euEnvText(S))} <b>Acoustics:</b> ${euEsc(EU_PHYSICS[E.sec.physics] || EU_PHYSICS.full)}.</p>
      ${d && d.seed === E.sec.seed && E.sec.physics !== 'fast' ? `<p class="engStory"><b>Demonstration seed ${d.seed}.</b> ${euEsc(d.story)}</p>` : `<p class="hint">Seed ${E.sec.seed}${E.sec.physics === 'fast' ? ' with fast acoustics' : ''}: a different random draw tells a different story${d && d.seed === E.sec.seed ? ' (the demonstration story was recorded with full physics)' : ''}. Time limit ${Math.round(S.durationS / 60)} min.</p>`}
      <table class="engForces"><thead><tr><th>Unit</th><th>Class</th><th>Sensors</th><th>Load</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="hint">Press <b>Play</b> (or space). Arrow keys step a minute. The map shows blue's own contact picture; tick <b>Show truth</b> for the umpire's view. All platform, sensor and weapon numbers are generic placeholders.</p>`;
  }
  function showSummary() {
    E.summaryShown = true; const S = euSummary(E.events, E.final); if (!S) return;
    $('engSum').innerHTML = `<div class="engRes w-${S.winner}"><div class="engResHd">${euEsc(S.head)}</div><div class="engResSub">${euEsc(S.cause)} · ${euEsc(S.time)}</div><div class="hint">${euEsc(S.detail)}</div></div>
      <dl class="engStats">${S.rows.map(([a, b]) => `<dt>${euEsc(a)}</dt><dd>${euEsc(b)}</dd>`).join('')}</dl>
      <h4 class="engH4">What decided it</h4><p class="engP">${euEsc(S.decided)}</p>
      <p class="hint">Built only from this run's events and counters. Seed ${E.sec.seed}; another seed may end differently - see the Batch tab.</p>`;
    const b = $('engBanner'); b.className = 'w-' + S.winner; b.innerHTML = `<b>${euEsc(S.head)}</b> <span>${euEsc(S.cause)} · ${euEsc(euHM(S.t))}</span> <button type="button" id="engBannerMore">Summary</button>`; b.hidden = false;
    $('engBannerMore').addEventListener('click', () => tab('sum'));
    tab('sum');
  }
  // ----- batch -----
  $('engBatchRun').addEventListener('click', () => runBatch());
  $('engBatchStop').addEventListener('click', () => { if (E.batchJob) E.batchJob.cancel(); E.batchJob = null; $('engBatchStop').hidden = true; $('engBatchRun').disabled = false; $('engBatchTxt').textContent += ' (stopped)'; });
  function runBatch(n = 50) {
    if (E.batchJob) E.batchJob.cancel();
    const seeds = Array.from({ length: n }, (_, i) => i + 1), scn = E.scn, rows = [], t0 = euNow(), name = (E.sec.id === 'custom' ? scn.name : EU_SHORT[E.sec.id]) || 'scenario';
    const bphys = E.sec.batchPhysics === 'full' ? 'full' : 'fast';
    E.batch = { rows, done: false, seeds, scn: E.sec.id, path: null, physics: bphys };
    $('engBatchProg').hidden = false; $('engBatchRun').disabled = true; $('engBatchStop').hidden = false; $('engBatchFill').style.width = '0%'; $('engBatchRes').innerHTML = '';
    E.batchJob = E.worker.start({ type: 'batch', scenario: scn, seeds, physics: bphys }, d => {
      if (d.type === 'restart') { rows.length = 0; return; }
      if (d.type === 'error') { $('engBatchTxt').textContent = 'Batch error: ' + String(d.error).split('\n')[0]; return; }
      if (d.type === 'progress') { rows.push(d.row); $('engBatchFill').style.width = `${(100 * rows.length / n).toFixed(0)}%`; $('engBatchTxt').textContent = `${name} (${EU_PHYSICS[bphys]}): ${rows.length} / ${n} seeds · ${((euNow() - t0) / 1000).toFixed(1)} s`; if (rows.length % 5 === 0 || rows.length === n) renderBatch(); }
      if (d.type === 'batchDone') { E.batch.done = true; E.batch.path = E.worker.lastPath; E.batchJob = null; $('engBatchRun').disabled = false; $('engBatchStop').hidden = true; $('engBatchTxt').textContent = `${name} (${EU_PHYSICS[bphys]}): ${n} seeds in ${((euNow() - t0) / 1000).toFixed(1)} s (${E.worker.lastPath === 'worker' ? 'background worker' : 'on the page'})`; renderBatch(); }
    });
  }
  function renderBatch(open = null) {
    const B = E.batch; if (!B || !B.rows.length) return;
    const S = euBatchSummary(B.rows, E.scn.durationS || 18000, 1800), pc = v => `${Math.round(v * 100)}%`, lab = { blue: 'Blue wins', red: 'Red wins', draw: 'Draw' };
    const maxH = Math.max(1, ...S.hist.map(b => b.blue + b.red + b.draw));
    const causes = Object.entries(S.causes).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const [w, c] = k.split('|'); return `<li class="w-${w}"><span>${euEsc(lab[w])}: ${euEsc(c)}</span><b>${v}</b></li>`; }).join('');
    $('engBatchRes').innerHTML = `
      <div class="engStack" role="img" aria-label="Outcome shares">${['blue', 'red', 'draw'].map(w => S.rates[w] > 0 ? `<button type="button" class="w-${w}" data-w="${w}" style="flex:${S.rates[w]}" title="List the ${lab[w].toLowerCase()} seeds">${pc(S.rates[w])}</button>` : '').join('')}</div>
      <div class="engStackLeg">${['blue', 'red', 'draw'].map(w => `<button type="button" class="engChipW w-${w}" data-w="${w}">${lab[w]} ${S.seeds[w].length}</button>`).join('')}</div>
      <h4 class="engH4">Causes</h4><ul class="engCauses">${causes}</ul>
      <h4 class="engH4">End time <span class="hint">(30-min bins)</span></h4>
      <div class="engHist">${S.hist.map(b => `<div class="engHB" title="${euHM(b.t0)}-${euHM(b.t1)}: ${b.blue} blue, ${b.red} red, ${b.draw} draw">${['draw', 'red', 'blue'].map(w => b[w] ? `<i class="w-${w}" style="height:${(100 * b[w] / maxH).toFixed(1)}%"></i>` : '').join('')}</div>`).join('')}</div>
      <div class="engHAx"><span>0 h</span><span>${((E.scn.durationS || 18000) / 3600).toFixed(1)} h</span></div>
      <div id="engSeedList"></div>`;
    $('engBatchRes').querySelectorAll('[data-w]').forEach(b => b.addEventListener('click', () => listSeeds(b.dataset.w)));
    if (open) listSeeds(open);
  }
  function listSeeds(w) {
    const B = E.batch, rows = B.rows.filter(r => r.winner === w);
    $('engSeedList').innerHTML = `<h4 class="engH4">${w === 'blue' ? 'Blue wins' : w === 'red' ? 'Red wins' : 'Draws'}: click a seed to replay it</h4><div class="engSeeds">${rows.map(r => `<button type="button" data-seed="${r.seed}" title="${euEsc(r.cause)} at ${euHM(r.endTime)}">${r.seed}<small>${euHM(r.endTime).slice(2)}</small></button>`).join('')}</div>`;
    $('engSeedList').querySelectorAll('[data-seed]').forEach(b => b.addEventListener('click', () => { if (B.scn !== E.sec.id) { E.sec.id = B.scn; fillScn(); } E.sec.seed = +b.dataset.seed; $('engSeed').value = E.sec.seed; if (B.physics && E.sec.physics !== B.physics) { E.sec.physics = B.physics; $('engPhys').value = B.physics; } restartSim(); tab('brief'); setPlaying(true); }));
  }
  // ----- legend -----
  $('engLegendBody').innerHTML = `<ul class="engKey">
    <li><i class="k ship"></i>Blue ship (bow points along the course; HVU ringed), orange ring = evading</li>
    <li><i class="k helo"></i>Helicopter airborne (dashed ring = dipping, dome depth in m; altitude in ft)</li>
    <li><i class="k buoyp"></i>Passive sonobuoy <i class="k buoya"></i> active sonobuoy (fade with age)</li>
    <li><i class="k poss"></i>POSSUB LOW <i class="k prob"></i>POSSUB HIGH <i class="k cert"></i>PROBSUB with 95 % ellipse and 10-min vector</li>
    <li><i class="k datum"></i>Datum: last known position, circle grows at the submarine's best speed</li>
    <li><i class="k merch"></i>Neutral merchant (always shown) <i class="k merc"></i>MERCHANT: a contact blue has classified as a merchant</li>
    <li><i class="k torpb"></i>Blue torpedo <i class="k torpr"></i>red torpedo (thick and glowing = homing)</li>
    <li><i class="k sau"></i>Search and attack unit link <i class="k zz"></i>HVU zig-zag plan</li>
    <li><i class="k truth"></i>Truth (umpire view) <i class="k redpic"></i>red's picture</li>
    <li id="engMilKey" hidden style="grid-column:1 / -1"><canvas id="engMilKeyCv" width="1" height="1" style="vertical-align:middle;margin-right:6px"></canvas>Mil symbols (APP-6A): blue = friend, red = hostile, yellow = unknown; full frame = surface, bottom half = subsurface, top half = air; codes FF DD PG MER SS SSN, H helicopter, P patrol aircraft. Truth off: contacts take blue's classification (POSSUB LOW unknown, POSSUB HIGH / PROBSUB hostile); dashed outline = red's picture</li></ul>`;
  // key strip for the APP-6A symbols, drawn with the same frames as the map (shown only while the symbols are on)
  function syncMilKey() {
    const li = document.getElementById('engMilKey'), kc = document.getElementById('engMilKeyCv'); if (!li || !kc) return;
    const on = !!(state.view && state.view.milSymbols); if (li.hidden === !on && kc.dataset.done) return; li.hidden = !on; if (!on) return;
    const dpr = window.devicePixelRatio || 1, n = MILSYM_LEGEND.length, cw = 30 * n, ch = 30; kc.width = Math.round(cw * dpr); kc.height = Math.round(ch * dpr); kc.style.width = cw + 'px'; kc.style.height = ch + 'px';
    const kg = kc.getContext('2d'); kg.setTransform(dpr, 0, 0, dpr, 0, 0); kg.clearRect(0, 0, cw, ch);
    MILSYM_LEGEND.forEach(([a, d, code], k) => drawMilSymbol(kg, 15 + 30 * k, ch / 2 + (d === 'subsurface' ? -4 : d === 'air' ? 4 : 0), { affil: a, dim: d, code, size: 20 }));
    kc.dataset.done = '1';
  }

  // ----- right-click menu and properties card (2026-11-21) -----
  // Right-click (long press on touch, the context-menu key or Shift+F10 on the focused map) a blue unit, a red unit (Show truth on), a contact of
  // blue's picture (true or false: blue cannot tell), a sonobuoy, or a contact of red's picture (Show red's picture on). Properties opens a live card
  // (updates with playback). "Open in Section view" (paused only) chooses a sensor and a direction and hands the Section view the engagement's own
  // environment at that moment (sim/engageInspect.js eiSectionPatch; ui/engsection.js holds the temporary mode and the way back).
  if (!document.getElementById('engInspectCss')) {
    const st = document.createElement('style'); st.id = 'engInspectCss';
    st.textContent = `#engMenu{position:absolute;z-index:20;min-width:230px;max-width:min(360px,calc(100% - 16px));background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:5px;box-shadow:0 10px 32px rgba(0,0,0,.4);font-size:13px}
#engMenu[hidden],#engCard[hidden]{display:none}
#engMenu .emHd{padding:5px 8px 6px;border-bottom:1px solid var(--line);margin-bottom:4px}#engMenu .emHd b{display:block;font-weight:600}#engMenu .emHd span{font-size:11px;color:var(--muted)}
#engMenu button.emIt{display:flex;width:100%;justify-content:space-between;align-items:center;gap:10px;text-align:left;background:transparent;border:1px solid transparent;border-radius:6px;padding:6px 8px;color:var(--fg);font:inherit;cursor:pointer}
#engMenu button.emIt:hover:not([aria-disabled=true]),#engMenu button.emIt:focus-visible{background:var(--panel2);border-color:var(--line);outline:none}
#engMenu button.emIt[aria-disabled=true]{color:var(--muted);cursor:not-allowed}#engMenu .emHint{display:block;font-size:11px;color:var(--sonar);padding:0 8px 4px}
#engMenu fieldset{border:0;margin:0;padding:2px 4px 6px}#engMenu legend{font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent);padding:4px 4px 2px}
#engMenu label.emOpt{display:flex;gap:8px;align-items:baseline;padding:4px 6px;border-radius:5px;cursor:pointer;font-size:12px;line-height:1.3}#engMenu label.emOpt:hover{background:var(--panel2)}
#engMenu label.emOpt small{color:var(--muted);font-family:var(--mono);font-size:11px;margin-left:auto;white-space:nowrap}#engMenu .emList{max-height:190px;overflow:auto}
#engMenu .emRow{display:flex;gap:6px;justify-content:flex-end;padding:6px 4px 2px;border-top:1px solid var(--line);margin-top:2px}
#engMenu .emRow button{padding:5px 10px}
#engCard{position:absolute;z-index:15;top:10px;right:10px;width:min(340px,calc(100% - 20px));max-height:calc(100% - 20px);overflow:auto;background:var(--legendbg);backdrop-filter:blur(6px);border:1px solid var(--line);border-radius:9px;box-shadow:0 6px 24px rgba(0,0,0,.35);font-size:12px;line-height:1.4}
#engCard .ecHd{display:flex;justify-content:space-between;gap:8px;align-items:flex-start;padding:9px 11px 7px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--panel)}
#engCard .ecHd b{font:600 15px var(--body);display:block}#engCard .ecHd span{color:var(--muted);font-size:11px}#engCard .ecHd.s-blue{border-left:4px solid var(--c1)}#engCard .ecHd.s-red{border-left:4px solid var(--tgt)}
#engCard .ecX{background:transparent;border:1px solid var(--line);border-radius:5px;color:var(--fg2);width:26px;height:26px;padding:0;cursor:pointer}
#engCard .ecB{padding:6px 11px 10px}#engCard dl{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;margin:4px 0}#engCard dt{color:var(--muted)}#engCard dd{margin:0;text-align:left;font-family:var(--body)}
#engCard h5{font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent);margin:9px 0 3px}
#engCard table{width:100%;border-collapse:collapse;font-size:11px}#engCard td,#engCard th{padding:2px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}#engCard th{color:var(--muted);font-weight:500}
#engCard td.n{font-family:var(--mono);white-space:nowrap;text-align:right}#engCard .truth{color:var(--tgt)}#engCard .held{color:var(--accent)}#engCard .muted{color:var(--muted)}
#engCard .ecF{display:flex;gap:8px;align-items:center;padding:7px 11px 10px;border-top:1px solid var(--line)}#engCard .ecF .hint{font-size:11px}
.engWarn{margin:6px 0 8px;font-size:12px}.engWarn summary{cursor:pointer;color:var(--sonar)}.engWarn ul{margin:4px 0 0 16px;padding:0}`;
    document.head.appendChild(st);
  }
  {
    const wrap = $('engMapWrap'), mn = document.createElement('div'), cd = document.createElement('div');
    mn.id = 'engMenu'; mn.setAttribute('role', 'menu'); mn.hidden = true; cd.id = 'engCard'; cd.setAttribute('role', 'dialog'); cd.setAttribute('aria-label', 'Properties'); cd.hidden = true;
    wrap.append(mn, cd);
  }
  const scnS = () => E.S || (E.S = engValidateScenario(E.scn).scenario);
  // the recorded slice frame at the playhead (exact engine state; the map interpolates positions between slices)
  const curFrame = () => (E.frames.length ? E.frames[frameIdx(E.t)] : null);
  function hitAt(mx, my) {
    const f = E.frames.length ? frameAt(E.t) : null; if (!f || !E.cam) return null;
    const V = E.sec.view, c = []; let best = null, bd = 18;
    for (const p of f.platforms) { if (p.side === 'red' && !V.truth) continue; if (p.kind === 'helicopter' && !p.airborne) continue; c.push({ type: 'unit', id: p.id, side: p.side, x: p.x, y: p.y, pri: 0 }); }
    for (const q of f.blue) { const P = q.datum && (q.cls === 'lost' || q.state === 'lost') ? q.datum : q; if (Number.isFinite(P.x)) c.push({ type: 'contact', id: q.id, side: 'blue', x: P.x, y: P.y, pri: 1 }); }
    for (const b of f.buoys) c.push({ type: 'buoy', id: b.id, side: 'blue', x: b.x, y: b.y, pri: 2 });
    if (V.redPic) for (const q of f.red) { const P = q.datum && q.state === 'lost' ? q.datum : q; if (Number.isFinite(P.x)) c.push({ type: 'contact', id: q.id, side: 'red', x: P.x, y: P.y, pri: 3 }); }
    for (const h of c) { const [x, y] = toPx(h.x, h.y), d = Math.hypot(x - mx, y - my) + h.pri * 2; if (d < bd) { bd = d; best = h; } }
    return best;
  }
  const truthOpt = () => ({ truth: !!E.sec.view.truth });
  function cardOf(h, f = curFrame()) {
    if (!h || !f) return null;
    return h.type === 'unit' ? eiUnitCard(scnS(), f, h.id, truthOpt()) : h.type === 'buoy' ? eiBuoyCard(scnS(), f, h.id) : eiContactCard(scnS(), f, h.side, h.id, truthOpt());
  }
  function openMenuAt(cx, cy, hit) {
    const r = cv.getBoundingClientRect(), h = hit || hitAt(cx - r.left, cy - r.top);
    if (!h) { closeMenu(); return; }
    E.menu = { hit: h, x: cx - r.left, y: cy - r.top, mode: 'main' }; $('engTip').hidden = true; renderMenu();
  }
  function menuForFocus() {
    const f = E.frames.length ? frameAt(E.t) : null; if (!f || !E.cam) return;
    const { w, h } = size(); let best = null, bd = Infinity;
    for (const p of f.platforms) { if ((p.side === 'red' && !E.sec.view.truth) || (p.kind === 'helicopter' && !p.airborne)) continue; const [x, y] = toPx(p.x, p.y), d = Math.hypot(x - w / 2, y - h / 2); if (d < bd) { bd = d; best = { p, x, y }; } }
    if (best) { const r = cv.getBoundingClientRect(); openMenuAt(r.left + best.x, r.top + best.y, { type: 'unit', id: best.p.id, side: best.p.side }); }
  }
  function closeMenu() { const m = $('engMenu'); if (!m) return; const was = !m.hidden; m.hidden = true; m.innerHTML = ''; E.menu = null; if (was && m.contains(document.activeElement)) cv.focus(); }
  function closeCard() { const c = $('engCard'); if (!c) return; c.hidden = true; c.innerHTML = ''; E.card = null; E.cardSig = ''; }
  const sonarless = h => { if (h.type !== 'unit') return false; const f = curFrame(); return !f || !eiSectionOptions(scnS(), f, h.id, truthOpt()); };
  function renderMenu() {
    const M = E.menu, m = $('engMenu'); if (!M) return;
    const f = curFrame(), card = cardOf(M.hit, f); if (!card) { closeMenu(); return; }
    const head = `<div class="emHd"><b>${euEsc(card.title)}</b><span>${euEsc(card.sub)}</span></div>`;
    if (M.mode === 'main') {
      const noSonar = sonarless(M.hit), dis = E.playing || noSonar, lbl = M.hit.type === 'contact' ? 'Open in Section view toward it…' : 'Open in Section view…';
      // v70: a held contact's newest reporting sensor gets a one-click Section view (no guessing which ship hears it)
      let det = null;
      if (M.hit.type === 'contact' && !E.playing) { const C = sectionChoices(M.hit, f); if (C && C.sensors.length && C.sensors[0].fed !== undefined) det = C.sensors[0]; M.detChoice = det ? C : null; }
      m.innerHTML = head + `<button type="button" role="menuitem" class="emIt" data-a="props">Properties</button>`
        + (det ? `<button type="button" role="menuitem" class="emIt" data-a="secDet">Section view from ${euEsc(det.label)} (detecting)<span aria-hidden="true">▸</span></button>` : '')
        + `<button type="button" role="menuitem" class="emIt" data-a="section" aria-disabled="${dis}">${det ? 'Section view from another sensor…' : lbl}<span aria-hidden="true">▸</span></button>`
        + (noSonar ? '<span class="emHint">No sonar on this unit</span>' : E.playing ? '<span class="emHint">Pause to open the section</span>' : '')
        + (canOrder(M.hit) ? `<button type="button" role="menuitem" class="emIt" data-a="orders" aria-disabled="${E.playing || !E.simDone}">Give orders…<span aria-hidden="true">▸</span></button>${E.playing ? '<span class="emHint">Pause to give orders</span>' : !E.simDone ? '<span class="emHint">Wait for the simulation to finish</span>' : ''}` : '')
        + (E.playing ? '<button type="button" role="menuitem" class="emIt" data-a="pause">Pause here<span aria-hidden="true">❚❚</span></button>' : '')
        + (!E.playing && E.simDone && M.hit.side === 'blue' ? `<button type="button" role="menuitem" class="emIt" data-a="fork">Fork the run here (new branch)<span aria-hidden="true">⑂</span></button>` : '');
    } else if (M.mode === 'orders') {
      m.innerHTML = head + ordersForm(M, f);
    } else {
      const C = sectionChoices(M.hit, f); if (!C) { M.mode = 'main'; renderMenu(); return; }
      M.choices = C;
      const rad = (name, list, sel) => list.map((o, i) => `<label class="emOpt"><input type="radio" name="${name}" value="${i}"${i === sel ? ' checked' : ''}><span>${euEsc(o.label)}</span>${o.note ? `<small>${euEsc(o.note)}</small>` : ''}</label>`).join('');
      m.innerHTML = head + `<fieldset><legend>${M.hit.type === 'contact' ? 'From' : 'Sensor'}</legend><div class="emList">${rad('emS', C.sensors, C.sIdx)}</div></fieldset>`
        + `<fieldset><legend>Toward</legend><div class="emList">${rad('emT', C.targets, C.tIdx)}</div></fieldset>`
        + `<div class="emRow"><button type="button" data-a="back">Back</button><button type="button" data-a="open" class="engPrimary">Open section</button></div>`;
    }
    m.hidden = false;
    const W = $('engMapWrap').clientWidth, H = $('engMapWrap').clientHeight, mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(W - mw - 8, M.x + 6)) + 'px'; m.style.top = Math.max(8, Math.min(H - mh - 8, M.y + 6)) + 'px';
    const first = m.querySelector(M.mode === 'main' ? 'button.emIt' : 'input[type=radio]:checked'); if (first) first.focus();
  }
  // Section choices: a unit or buoy chooses its sensor and a direction; a contact chooses which own sensor looks at it (nearest first).
  function sectionChoices(h, f) {
    const S = scnS(), T = truthOpt();
    if (h.type === 'contact') {
      const sensors = [];
      for (const p of f.platforms) { if (p.side !== h.side || !p.alive) continue; const o = eiSectionOptions(S, f, p.id, T); if (!o) continue; const tg = o.targets.find(t => t.kind === 'contact' && t.id === h.id); if (!tg) continue; for (const s of o.sensors) sensors.push({ unitId: p.id, key: s.key, label: `${p.name}: ${s.label} (${Math.round(s.depth)} m)`, note: `${eiBrg(tg.bearing)} ${eiKyd(tg.rangeM)}`, target: tg, r: tg.rangeM }); }
      for (const b of h.side === 'blue' ? f.buoys : []) { const o = eiSectionOptions(S, f, b.id, T); const tg = o && o.targets.find(t => t.kind === 'contact' && t.id === h.id); if (tg) sensors.push({ unitId: b.id, key: o.sensors[0].key, label: `Buoy ${b.id}: ${o.sensors[0].label} (${Math.round(o.sensors[0].depth)} m)`, note: `${eiBrg(tg.bearing)} ${eiKyd(tg.rangeM)}`, target: tg, r: tg.rangeM }); }
      // v70: the sensors that actually reported this contact (newest first) lead the list, marked; the rest by range as before
      const cc = f[h.side].find(c => c.id === h.id) || {}, feeds = euFreshFeeds(cc, f.t);
      for (const sn of sensors) { const fd = feeds.find(q => q.plat === sn.unitId && (!q.key || q.key === sn.key || /^b/.test(sn.unitId) && !f.platforms.some(p => p.id === sn.unitId))); if (fd) { sn.fed = fd.t; sn.note = `detecting · ${euMinAgo(f.t - fd.t)} · ${sn.note || ''}`.replace(/ · $/, ''); } }
      sensors.sort((a, b) => (b.fed ?? -1e9) - (a.fed ?? -1e9) || a.r - b.r);
      if (!sensors.length) return null;
      const lab = cc.label || h.id;
      return { kind: 'contact', sensors, sIdx: 0, targets: [{ label: `${h.id} ${lab}`, note: 'estimated position' }], tIdx: 0 };
    }
    const o = eiSectionOptions(S, f, h.id, T); if (!o) return null;
    const sensors = o.sensors.map(s => ({ unitId: h.id, key: s.key, label: s.label, note: `${Math.round(s.depth)} m · ${s.modes.join(' + ')}` }));
    const targets = o.targets.map(t => ({ ...t, label: t.kind === 'heading' ? t.label : t.kind === 'unit' ? t.label : `${t.id} ${t.cls}`, note: t.kind === 'heading' ? '' : `${eiBrg(t.bearing)} ${t.kind === 'unit' ? '' : 'est. '}${eiKyd(t.rangeM)}` }));
    // default direction: the nearest contact the unit's side holds (not a datum), else the first contact, else the heading
    let tIdx = targets.findIndex(t => t.kind === 'contact' && !/datum/.test(t.label)); if (tIdx < 0) tIdx = 0;
    // default sensor: a passive LF array for a passive picture, the first otherwise
    let sIdx = Math.max(0, sensors.findIndex(s => s.key === 'towed')); if (!o.sensors.some(s => s.key === 'towed')) sIdx = 0;
    return { kind: 'unit', sensors, sIdx, targets, tIdx };
  }
  function openSectionFor(unitId, sensorKey, target) {
    if (E.playing || !E.scn) return false;
    const f = curFrame(); if (!f) return false;
    const res = eiSectionPatch(scnS(), f, unitId, sensorKey, target, { physics: E.sec.physics, truth: !!truthOpt().truth }); if (!res) return false;
    res.returnT = E.t; res.frameT = f.t; closeMenu();
    if (ctx.onOpenSection) ctx.onOpenSection(res);
    return true;
  }
  function chooseAndOpen() {
    const M = E.menu, m = $('engMenu'); if (!M || !M.choices) return;
    const si = +((m.querySelector('input[name=emS]:checked') || {}).value || 0), ti = +((m.querySelector('input[name=emT]:checked') || {}).value || 0), C = M.choices, s = C.sensors[si];
    if (!s) return;
    const tg = C.kind === 'contact' ? s.target : C.targets[ti];
    openSectionFor(s.unitId, s.key, tg);
  }
  $('engMenu').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !E.menu) return;
    const a = b.dataset.a;
    if (a === 'props') { E.card = { ...E.menu.hit }; E.cardSig = ''; closeMenu(); renderCard(true); const x = $('engCard').querySelector('.ecX'); if (x) x.focus(); }
    else if (a === 'section') { if (b.getAttribute('aria-disabled') === 'true') return; E.menu.mode = 'choose'; renderMenu(); }
    else if (a === 'pause') { setPlaying(false); renderMenu(); }
    else if (a === 'back') { E.menu.mode = 'main'; renderMenu(); }
    else if (a === 'open') chooseAndOpen();
    else if (a === 'secDet') { const C = E.menu.detChoice, sn = C && C.sensors[0]; if (sn) openSectionFor(sn.unitId, sn.key, sn.target); }
    else if (a === 'orders') { if (b.getAttribute('aria-disabled') === 'true') return; E.menu.mode = 'orders'; renderMenu(); }
    else if (a === 'give') giveFromForm();
  });
  $('engMenu').addEventListener('change', e => { if (E.menu && E.menu.mode === 'orders' && (e.target.id === 'emOU' || e.target.id === 'emOK')) { E.menu.ou = $('emOU') ? $('emOU').value : E.menu.ou; E.menu.ok = e.target.id === 'emOK' ? $('emOK').value : null; renderMenu(); } });
  $('engMenu').addEventListener('keydown', e => {
    const m = $('engMenu'), items = [...m.querySelectorAll('button.emIt, input[type=radio]:checked, .emRow button')];
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (E.menu && E.menu.mode !== 'main') { E.menu.mode = 'main'; renderMenu(); } else closeMenu(); return; }
    if (E.menu && E.menu.mode === 'main' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const i = items.indexOf(document.activeElement), n = items.length; items[((i < 0 ? -1 : i) + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus(); }
    if (E.menu && E.menu.mode === 'main' && e.key === 'ArrowRight' && document.activeElement && document.activeElement.dataset.a === 'section') { e.preventDefault(); document.activeElement.click(); }
    if (E.menu && E.menu.mode === 'choose' && e.key === 'Enter' && e.target.type === 'radio') { e.preventDefault(); chooseAndOpen(); }
    if (E.menu && E.menu.mode === 'orders' && e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); giveFromForm(); }
    if (e.key === ' ' || e.key.startsWith('Arrow')) e.stopPropagation();
  });
  document.addEventListener('pointerdown', e => { const m = $('engMenu'); if (m && !m.hidden && !m.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && E.pick) { endPick(); return; } if (e.key === 'Escape' && E.card && !(E.menu)) { const c = $('engCard'); if (c && c.contains(document.activeElement)) { closeCard(); cv.focus(); } } });
  function renderCard(force) {
    const C = E.card, el = $('engCard'); if (!C) return;
    const f = curFrame(), sig = `${frameIdx(E.t)}|${E.sec.view.truth}|${E.playing}|${E.frames.length ? 1 : 0}`;
    if (!force && sig === E.cardSig) return; E.cardSig = sig;
    const k = cardOf(C, f), esc = euEsc;
    if (!k) { el.innerHTML = `<div class="ecHd"><div><b>${esc(C.id)}</b><span>${C.type === 'unit' && C.side === 'red' && !E.sec.view.truth ? 'hidden: tick Show truth to inspect red units' : 'no longer on the plot at this time'}</span></div><button type="button" class="ecX" aria-label="Close properties">✕</button></div>`; el.hidden = false; return; }
    let b = `<dl>${k.rows.map(([a, v]) => `<dt>${esc(a)}</dt><dd${a === 'Truth' ? ' class="truth"' : ''}>${esc(v)}</dd>`).join('')}</dl>`;
    if (k.kind === 'unit') {
      if (k.sensors.length) b += `<h5>Sensors</h5><table><tr><th>Sensor</th><th>Mode</th><th>Depth</th><th>Now</th></tr>${k.sensors.map(s => `<tr><td>${esc(s.label)}</td><td>${esc(s.modes)}</td><td class="n">${s.depth === null ? '-' : s.depth + ' m'}</td><td>${esc(s.state)}</td></tr>`).join('')}</table>`;
      b += `<h5>Weapons and stores</h5><div>${k.stores.length ? k.stores.map(esc).join('<br>') : '<span class="muted">none</span>'}</div>`;
      b += `<h5>${k.side === 'blue' ? "Contacts (blue's picture)" : "Contacts (red's picture)"}</h5>` + (k.contacts.length ? `<table><tr><th>Contact</th><th>Brg</th><th>Est. range</th><th>Age</th></tr>${k.contacts.map(c => `<tr><td><span class="${c.held ? 'held' : ''}" title="${c.held ? 'held by this unit' : 'held by its side'}">${c.held ? '● ' : ''}</span>${esc(c.id)} ${esc(c.label)}${c.truth ? `<br><span class="truth">${esc(c.truth)}</span>` : ''}</td><td class="n">${eiBrg(c.bearing)}</td><td class="n">${eiKyd(c.rangeM)}</td><td class="n">${eiMin(c.age)}</td></tr>`).join('')}</table><div class="muted">● reported by this unit's own sensors</div>` : '<span class="muted">none held</span>');
    } else if (k.kind === 'contact' && k.from && k.from.length) {
      b += `<h5>From own units</h5><table><tr><th>Unit</th><th>Brg</th><th>Est. range</th></tr>${k.from.map(u => `<tr><td>${esc(u.name)}${u.detecting ? ' <span class="held">detecting</span>' : ''}</td><td class="n">${eiBrg(u.bearing)}</td><td class="n">${eiKyd(u.rangeM)}</td></tr>`).join('')}</table>`;
    }
    const canSec = !(C.type === 'unit' && sonarless(C));
    el.innerHTML = `<div class="ecHd s-${esc(k.side || C.side || 'blue')}"><div><b>${esc(k.title)}</b><span>${esc(k.sub)} · ${euClock(f ? f.t : E.t)}</span></div><button type="button" class="ecX" aria-label="Close properties">✕</button></div><div class="ecB">${b}</div>`
      + (canSec ? `<div class="ecF"><button type="button" class="ecSec"${E.playing ? ' disabled' : ''}>Open in Section view…</button>${E.playing ? '<span class="hint">Pause to open the section</span>' : ''}</div>` : '');
    el.hidden = false;
  }
  $('engCard').addEventListener('click', e => {
    if (e.target.closest('.ecX')) { closeCard(); cv.focus(); return; }
    const s = e.target.closest('.ecSec'); if (s && E.card && !E.playing) { const r = s.getBoundingClientRect(), w = $('engMapWrap').getBoundingClientRect(); E.menu = { hit: { ...E.card }, x: Math.max(8, r.left - w.left - 200), y: r.top - w.top - 260, mode: 'choose' }; renderMenu(); }
  });

  // ----- paused interventions (v57): blue orders, recompute from T+0, branch comparison -----
  // A blue ship or helicopter (or a helicopter on deck of the ship right-clicked) takes an order at the paused frame time; the order goes into
  // state.engageOrders (saved with the scenario), the whole run is recomputed from T+0 with every order (same worker path; the engine is
  // deterministic, so the branch equals the old run up to the first order) and playback stays paused at the same time on the new branch.
  // Choices come from blue's own picture only (prosecute lists contacts blue holds now), never from truth.
  if (!document.getElementById('engOrdCss')) {
    const st = document.createElement('style'); st.id = 'engOrdCss';
    st.textContent = `#engOrd{margin:8px 0 6px;background:var(--panel2);border:1px solid var(--line);border-left:3px solid var(--c1);border-radius:7px;padding:5px 9px 7px;font-size:12px}
#engOrd[hidden]{display:none}#engOrd .eoHd{display:flex;justify-content:space-between;align-items:center;gap:8px}#engOrd .eoHd b{font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent);flex:none}
#engOrd .eoTg{display:flex;align-items:center;gap:6px;min-width:0;flex:1;background:transparent;border:0;padding:2px 0;color:var(--fg);cursor:pointer;text-align:left}#engOrd .eoCh{color:var(--muted);font-size:11px;width:10px;flex:none}
#engOrdSum{display:none;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:12px}#engOrd.eoCol #engOrdSum{display:block}#engOrd.eoCol #engOrdBody{display:none}
#engOrdBody{margin-top:4px}#engOrd .eoOpts{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:6px;padding-top:5px;border-top:1px solid var(--line)}#engOrd .eoOpts label{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--fg2);margin:0;white-space:nowrap}#engOrd .eoOpts select{font-size:11px;padding:1px 3px}
#engOrd .eoHd button[data-a=clear],#engOrd li button{background:transparent;border:1px solid var(--line);border-radius:5px;color:var(--fg2);font-size:11px;padding:2px 7px;cursor:pointer}
#engOrdLine{font-weight:600;margin:2px 0 6px;line-height:1.35}#engOrdList{margin:0;padding:0;list-style:none}#engOrdList li{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;padding:3px 0;border-top:1px solid var(--line)}
#engOrdList li span{line-height:1.35}#engOrdList li small{display:block;color:var(--muted);font-size:11px}#engOrdList li small.rej{color:var(--sonar)}#engOrdHint{margin-top:4px;font-size:11px}
#engMenu .emF{display:grid;grid-template-columns:auto 1fr;gap:5px 8px;align-items:center;padding:4px 6px 6px;font-size:12px}#engMenu .emF input,#engMenu .emF select{width:100%;box-sizing:border-box}
#engMenu .emErr{color:var(--sonar);font-size:11px;padding:0 8px 4px}
#engBr{margin:2px 0 6px}#engBr .ebMsg{font-size:12px;margin:2px 0 4px;color:var(--fg)}#engBr .ebHd{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:4px}#engBr .ebHd b{font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent);margin-right:auto}#engBr button{background:transparent;border:1px solid var(--line);border-radius:5px;color:var(--fg2);font-size:11px;padding:2px 7px;cursor:pointer}#engBr table{width:100%;border-collapse:collapse;font-size:11px}#engBr td,#engBr th{padding:2px 4px;border-top:1px solid var(--line);text-align:left;vertical-align:top}#engBr th{color:var(--muted);font-weight:500}#engBr tr.on td{background:var(--panel)}#engBr tr.on td:first-child{box-shadow:inset 3px 0 var(--c1)}#engBr td.n{text-align:right;font-family:var(--mono);white-space:nowrap}#engBr .ebNote{font-size:11px;color:var(--muted);margin-top:3px}#engMapWrap.engPick canvas{cursor:crosshair}`;
    document.head.appendChild(st);
  }
  const ordList = () => (Array.isArray(state.engageOrders) ? state.engageOrders : (state.engageOrders = []));
  /* read without writing back: state.engageOrdersOpts is only written when the user changes a choice (a saved file stays as it was otherwise) */
  const ordOpts = () => euCleanOrderOpts(state.engageOrdersOpts);
  const ordEngineOpts = () => ({ anyFire: ordOpts().attack === 'any' });
  const curOrders = () => ordList().map(o => ({ ...o }));
  function dropOrders() { if (ordList().length) state.engageOrders = []; E.base = null; endPick(); }
  const runKey0 = () => JSON.stringify([E.sec.id, E.sec.seed, E.sec.physics === 'fast' ? 'fast' : 'full', E.sec.id === 'mine' || E.sec.id === 'custom' ? JSON.stringify({ ...E.scn, tactics: undefined }) : '']);
  const runKey = () => runKey0() + '|' + JSON.stringify(tacState());
  // the run without orders, for the comparison line (computed in the background only when the branch was loaded first)
  function needBase(key) {
    if ((E.base && E.base.key === key) || (E.baseJob && E.baseKey === key)) return;
    if (E.baseJob) E.baseJob.cancel();
    E.baseKey = key;
    E.baseJob = E.worker.start({ type: 'play', scenario: E.scn, seed: E.sec.seed, physics: E.sec.physics === 'fast' ? 'fast' : 'full' }, d => {
      if (d.type !== 'chunk' || !d.done || E.baseKey !== key) return;
      E.base = { key, final: d.final }; E.baseJob = null; renderOrders();
    });
  }
  const scnDef = id => (E.scn ? scnS().platforms.find(q => q.id === id) : null);
  function canOrder(h) { if (!h || h.type !== 'unit' || h.side !== 'blue') return false; const d = scnDef(h.id), f = curFrame(), p = f && f.platforms.find(q => q.id === h.id); return !!(d && p && p.alive && (d.kind === 'surface' || d.kind === 'helicopter' || (d.kind === 'fixedwing' && p.airborne && p.state !== 'depart'))); }
  // units the form can order: the one clicked and helicopters on its deck
  function orderUnits(h, f) { const S = scnS(), out = [h.id]; for (const d of S.platforms) { if (d.home !== h.id || d.kind !== 'helicopter') continue; const p = f.platforms.find(q => q.id === d.id); if (p && p.alive && !p.airborne) out.push(d.id); } return out; }
  function orderKinds(d) {
    if (d.kind === 'fixedwing') {
      const k = [['patrol', 'Patrol a point or box (click the map)']];
      if (Object.keys(d.buoys || {}).some(q => d.buoys[q] > 0)) k.push(['buoys', 'Drop a buoy pattern at a point (click the map)']);
      k.push(['mpaReturn', 'Return to base']);
      if (ordList().some(o => o.unitId === d.id)) k.push(['cancel', 'Cancel orders (doctrine resumes)']);
      return k;
    }
    const S = scnS(), ship = d.kind === 'surface', k = [['course', 'New course and speed'], ['goto', 'Go to a point (click the map)']];
    if (ship && S.convoy && S.convoy.hvu !== d.id) k.push(['station', 'Hold station on the HVU']);
    if (ship && d.sensors.some(x => EO_DEPTH_SENSORS.includes(x))) k.push(['depth', `${d.sensors.includes('vds') ? 'VDS' : 'Towed array'} depth`]);
    if (ship || d.sensors.includes('dip')) k.push(['mode', 'Sonar: active / passive / EMCON silent']);
    if (!ship) { if (d.sensors.includes('dip')) k.push(['heloDip', 'Dip at a point (click the map)']); k.push(['heloReturn', 'Return to deck']); }
    if (d.weapons && d.weapons.lwt > 0) k.push(['prosecute', 'Prosecute a held contact']);
    if (ordList().some(o => o.unitId === d.id)) k.push(['cancel', 'Cancel orders (doctrine resumes)']);
    return k;
  }
  const heldContacts = (f, from) => f.blue.filter(c => c.state === 'held' && Number.isFinite(c.x)).map(c => { const r = from ? Math.hypot(c.x - from.x, c.y - from.y) : 0, b = from ? Math.atan2(c.x - from.x, c.y - from.y) * 180 / Math.PI : 0; return { id: c.id, label: c.label, r, b }; }).sort((a, b) => a.r - b.r);
  function ordersForm(M, f) {
    const units = orderUnits(M.hit, f); if (!units.includes(M.ou)) M.ou = units[0];
    const d = scnDef(M.ou), p = f.platforms.find(q => q.id === M.ou), kinds = orderKinds(d); if (!kinds.some(k => k[0] === M.ok)) M.ok = kinds[0][0];
    const kn = p ? Math.round(p.speed / EU_KN) : 12, num = (id, v, min, max, step = 1) => `<input type="number" id="${id}" value="${v}" min="${min}" max="${max}" step="${step}">`;
    let fl = '';
    if (M.ok === 'course') fl = `<label for="emOC">Course °</label>${num('emOC', Math.round(p ? p.course : 0) % 360, 0, 359)}<label for="emOS">Speed kn</label>${num('emOS', kn, 0, PLATFORM_MAX_KN(d))}`;
    else if (M.ok === 'goto') fl = `<label for="emOS">Speed kn</label>${num('emOS', Math.max(kn, d.kind === 'helicopter' ? 110 : 15), 1, PLATFORM_MAX_KN(d))}`;
    else if (M.ok === 'station') {
      const h = f.platforms.find(q => q.id === scnS().convoy.hvu), rb = h && p ? Math.round(((Math.atan2(p.x - h.x, p.y - h.y) * 180 / Math.PI - h.course) % 360 + 360) % 360) : 0, rr = h && p ? Math.max(0.5, Math.hypot(p.x - h.x, p.y - h.y) / ENG_NM) : 3;
      fl = `<label for="emOB">Relative bearing °</label>${num('emOB', rb, 0, 359)}<label for="emOR">Range nm</label>${num('emOR', rr.toFixed(1), 0.3, 30, 0.1)}`;
    } else if (M.ok === 'depth') { const ss = d.sensors.filter(x => EO_DEPTH_SENSORS.includes(x)); fl = `<label for="emOD">Sensor</label><select id="emOD">${ss.map(x => `<option value="${x}">${euEsc(ENG_SENSORS[x].label)}</option>`).join('')}</select><label for="emOM">Depth m</label>${num('emOM', ENG_SENSORS[ss[0]].depth, 5, 600, 5)}`; }
    else if (M.ok === 'mode') fl = `<label for="emOV">Mode</label><select id="emOV">${d.sensors.some(x => ENG_SENSORS[x] && ENG_SENSORS[x].active) ? '<option value="active">Active (pinging)</option>' : ''}<option value="passive">Passive (no transmissions)</option><option value="silent">EMCON silent (no transmissions, hold fire)</option></select>`;
    else if (M.ok === 'patrol') fl = `<label for="emOX">Box side nm</label>${num('emOX', 0, 0, 60, 1)}<span></span><span class="hint">0 = orbit the point</span><label for="emOA">Altitude ft</label>${num('emOA', p ? Math.round(-p.z / EU_FT / 100) * 100 : 5000, 200, 30000, 100)}`;
    else if (M.ok === 'buoys') {
      const left = (p && p.bl) || d.buoys || {}, ts = Object.keys(d.buoys || {}).filter(q => d.buoys[q] > 0);
      fl = `<label for="emOY">Buoys</label><select id="emOY">${ts.map(q => `<option value="${q}">${euEsc(`${ENG_SENSORS[q].label} (${left[q] || 0} left)`)}</option>`).join('')}</select>`
        + `<label for="emOP">Pattern</label><select id="emOP">${EO_PATTERNS.map(q => `<option value="${q}">${q}</option>`).join('')}</select>`
        + `<label for="emON">Number</label>${num('emON', Math.max(1, Math.min(6, left[ts[0]] || 1)), 1, 32)}<label for="emOG">Spacing nm</label>${num('emOG', 2, 0.5, 10, 0.5)}`
        + `<label for="emOO">Orientation °</label>${num('emOO', 0, 0, 359)}<label for="emOA">Altitude ft</label>${num('emOA', 1000, 200, 30000, 100)}`;
    }
    else if (M.ok === 'prosecute') { const hc = heldContacts(f, p); fl = hc.length ? `<label for="emOT">Contact</label><select id="emOT">${hc.map(c => `<option value="${c.id}">${euEsc(`${c.id} ${c.label} ${eiBrg(c.b)} ${eiKyd(c.r)}`)}</option>`).join('')}</select>` : '<span></span><span class="hint">Blue holds no contact now: nothing to prosecute.</span>'; }
    const pick = EU_PICK_KINDS.has(M.ok), dis = M.ok === 'prosecute' && !heldContacts(f, p).length;
    return `<fieldset><legend>Orders at ${euClock(f.t)}</legend><div class="emF">${units.length > 1 ? `<label for="emOU">Unit</label><select id="emOU">${units.map(id => `<option value="${id}"${id === M.ou ? ' selected' : ''}>${euEsc(scnDef(id).name)}${id === M.hit.id ? '' : ' (on deck)'}</option>`).join('')}</select>` : ''}
      <label for="emOK">Order</label><select id="emOK">${kinds.map(([k, l]) => `<option value="${k}"${k === M.ok ? ' selected' : ''}>${euEsc(l)}</option>`).join('')}</select>${fl}</div></fieldset>`
      + (M.err ? `<div class="emErr">${euEsc(M.err)}</div>` : '') + `<div class="emRow"><button type="button" data-a="back">Back</button><button type="button" data-a="give" class="engPrimary"${dis ? ' disabled' : ''}>${pick ? 'Pick point on map' : 'Give order'}</button></div>`;
  }
  const PLATFORM_MAX_KN = d => (PLATFORM_CLASSES[d.cls] ? PLATFORM_CLASSES[d.cls].maxSpeedKn : 30);
  const val = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
  function giveFromForm() {
    const M = E.menu, f = curFrame(); if (!M || !f || E.playing) return;
    const o = { t: f.t, unitId: M.ou, kind: M.ok };
    if (o.kind === 'course') { o.course = +val('emOC'); o.speedKn = +val('emOS'); }
    else if (o.kind === 'goto') o.speedKn = +val('emOS');
    else if (o.kind === 'station') { o.brgRel = +val('emOB'); o.rangeNm = +val('emOR'); }
    else if (o.kind === 'depth') { o.sensor = val('emOD'); o.depthM = +val('emOM'); }
    else if (o.kind === 'mode') o.mode = val('emOV');
    else if (o.kind === 'prosecute') o.contactId = val('emOT');
    else if (o.kind === 'patrol') { o.boxNm = +val('emOX'); o.altFt = +val('emOA'); }
    else if (o.kind === 'buoys') { o.type = val('emOY'); o.pattern = val('emOP'); o.n = Math.round(+val('emON')); o.spacingNm = +val('emOG'); o.orient = +val('emOO'); o.altFt = +val('emOA'); }
    if (EU_PICK_KINDS.has(o.kind)) {
      const chk = eoValidateOrders([{ ...o, x: 0, y: 0 }], scnS()); if (chk.errors.length) { M.err = chk.errors[0].replace(/^order 1: /, ''); renderMenu(); return; }
      E.pick = o; closeMenu(); $('engMapWrap').classList.add('engPick'); renderOrders(); return;
    }
    addOrder(o);
  }
  function endPick() { if (!E.pick) return; E.pick = null; const w = $('engMapWrap'); if (w) w.classList.remove('engPick'); renderOrders(); }
  function finishPick(x, y) { const o = { ...E.pick, x: Math.round(x), y: Math.round(y) }; endPick(); addOrder(o); }
  /** Add one order (validated against the scenario), recompute from T+0 and stay paused at the order time on the new branch. */
  function addOrder(o) {
    const v = eoValidateOrders([o], scnS());
    if (v.errors.length) { if (E.menu) { E.menu.err = v.errors[0].replace(/^order 1: /, ''); renderMenu(); } return v.errors[0]; }
    const L = ordList(); L.push(v.orders[0]); L.sort((a, b) => a.t - b.t);
    closeMenu(); recomputeWithOrders(o.t, ordOpts().after === 'play');
    return '';
  }
  function deleteOrder(i) { const L = ordList(); if (i < 0 || i >= L.length) return; L.splice(i, 1); recomputeWithOrders(E.t); }
  function recomputeWithOrders(t, playOn = false) { const wasT = t; setPlaying(false); restartSim(true); E.t = wasT; E.revealed = Math.max(E.revealed, wasT); E.lastSeekT = wasT; E.dirty = true; if (playOn) setPlaying(true); kick(); }
  // ----- branches (v70, ui/engbranch.js): fork the paused run, keep each branch's orders, compare -----
  const brs = () => { const b = ebClean(state.engageBranches, ordList(), tacState()); state.engageBranches = b; return b; };
  // ----- tactics (v74, ui/engtactics.js): the Tactics tab edits the active branch's tactics; every change recomputes the run -----
  const tacStore = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (e) { return null; } };
  E.tacUI = $('engTacBox') ? etuMount($('engTacBox'), {
    get: tacState,
    set: v => { state.engageTactics = v; brs(); if (E.scn) recomputeWithOrders(E.t); renderOrders(); },
    scenario: () => (E.scn ? scnS() : null),
    forkT: () => { const b = brs(), q = b.list.find(x => x.id === b.active); return q ? q.forkT : 0; },
    branchId: () => brs().active,
    fired: () => (E.simDone && E.final && E.final.stats && E.final.stats.blue && E.final.stats.blue.tactics !== undefined ? { blue: E.final.stats.blue.tactics, red: E.final.stats.red.tactics || 0 } : null),
    storage: tacStore,
    save: (n, d, m) => (typeof saveGeneratedFile === 'function' ? saveGeneratedFile(n, d, m) : null),
    clock: t => euClock(t).replace(/:\d\d$/, ''),
  }) : null;
  const brTac = b => { const q = b.list.find(x => x.id === b.active); state.engageTactics = q && q.tactics ? JSON.parse(JSON.stringify(q.tactics)) : null; };
  // a short message in the orders panel's status line (where branch and order feedback is read)
  function showToast(msg) { E.brNote = { msg, until: euNow() + 10000 }; renderBranches(); }
  const brNoteHtml = () => (E.brNote && euNow() < E.brNote.until ? `<div class="ebMsg" role="status">${euEsc(E.brNote.msg)}</div>` : '');
  if (!E.brRes) E.brRes = new Map();
  if (!E.brBatch) E.brBatch = new Map();
  function forkHere() {
    if (E.playing || !E.simDone) return 'Pause the run first';
    const r = ebFork(brs(), E.t); if (r.error) { showToast(r.error); return r.error; }
    state.engageBranches = r.br; state.engageOrders = r.br.list.find(b => b.id === r.br.active).orders.map(o => ({ ...o }));
    closeMenu(); E.ordCol = false; recomputeWithOrders(E.t); showToast(`Branch ${r.br.active} forked at ${euClock(E.t)}: give it orders (right-click a blue unit)`);
    return '';
  }
  function showBranch(id) {
    const b = brs(); if (!b.list.some(q => q.id === id) || b.active === id) return;
    b.active = id; state.engageBranches = b; state.engageOrders = b.list.find(q => q.id === id).orders.map(o => ({ ...o })); brTac(b);
    recomputeWithOrders(E.t);
  }
  function deleteBranch(id) {
    const b = brs(), was = b.active, nb = ebDelete(b, id); state.engageBranches = nb;
    if (nb.active !== was) { state.engageOrders = nb.list.find(q => q.id === nb.active).orders.map(o => ({ ...o })); brTac(nb); recomputeWithOrders(E.t); } else renderOrders();
  }
  const EB_SEEDS = 20;
  function compareBranches() {
    if (!E.scn || E.brJob) return;
    const b = brs(), todo = b.list.filter(q => !E.brBatch.has(ebKey(runKey0(), q.orders, q.tactics)));
    const next = () => {
      const q = todo.shift(); if (!q) { E.brJob = null; renderOrders(); return; }
      const key = ebKey(runKey0(), q.orders, q.tactics); E.brProg = { id: q.id, n: 0 };
      E.brJob = E.worker.start({ type: 'batch', scenario: { ...E.scn, tactics: q.tactics || null }, seeds: Array.from({ length: EB_SEEDS }, (_, i) => i + 1), physics: 'fast', orders: q.orders, orderOpts: ordEngineOpts() }, d => {
        if (d.type === 'progress') { E.brProg = { id: q.id, n: d.count }; renderOrders(); }
        else if (d.type === 'batchDone') { E.brBatch.set(key, ebBatchStats(d.runs)); next(); }
        else if (d.type === 'error') { E.brJob = null; renderOrders(); }
      });
    };
    next(); renderOrders();
  }
  function renderBranches() {
    const el = $('engBr'); if (!el) return;
    const b = brs(), S = E.scn ? scnS() : null, hasHvu = !!(S && S.convoy), rk = runKey0();
    if (E.simDone && E.final) E.brRes.set(ebKey(rk, ordList(), tacState()), ebSummary(E.final));
    if (b.list.length < 2) { el.innerHTML = `<div class="ebHd"><b>Branches</b><button type="button" data-a="fork"${E.playing || !E.simDone ? ' disabled' : ''} title="Keep this run as branch A and start branch B from the paused time">Fork at ${euClock(E.t)}</button></div>${brNoteHtml()}`; return; }
    const pct = v => `${Math.round(v * 100)} %`, anyBatch = b.list.some(q => E.brBatch.has(ebKey(rk, q.orders, q.tactics)));
    const rows = b.list.map(q => {
      const k = ebKey(rk, q.orders, q.tactics), r = E.brRes.get(k), st = E.brBatch.get(k), out = r ? eoOutcomeWords({ winner: r.winner, cause: r.cause, t: r.endTime }, r.endTime, hasHvu) : q.id === b.active && !E.simDone ? 'simulating…' : 'not run yet (Show)';
      return `<tr class="${q.id === b.active ? 'on' : ''}"><td><b>${q.id}</b></td><td>${q.id === 'A' ? 'from T+0' : `fork ${euClock(q.forkT)}`}<br><span class="muted">${q.orders.length} order${q.orders.length === 1 ? '' : 's'}${q.tactics ? `; tactics: ${euEsc(etuSummary(etuSideAt(q.tactics, q.forkT, 'blue'), 'blue'))}` : ''}</span></td><td>${euEsc(out)}</td>${anyBatch ? `<td class="n">${st ? `${pct(hasHvu ? 1 - st.hvuSunk : st.blue)}<br><span class="muted">${st.blueLostMean.toFixed(1)} lost</span>` : E.brProg && E.brProg.id === q.id ? `${E.brProg.n}/${EB_SEEDS}` : '–'}</td>` : ''}<td class="n">${q.id === b.active ? '' : `<button type="button" data-br="${q.id}">Show</button>`}${q.id === 'A' ? '' : ` <button type="button" data-brdel="${q.id}" aria-label="Delete branch ${q.id}">✕</button>`}</td></tr>`;
    }).join('');
    el.innerHTML = `<div class="ebHd"><b>Branches</b><button type="button" data-a="fork"${E.playing || !E.simDone || b.list.length >= EB_MAX ? ' disabled' : ''}>Fork at ${euClock(E.t)}</button><button type="button" data-a="brcmp"${E.brJob ? ' disabled' : ''} title="Run every branch over ${EB_SEEDS} seeds with fast acoustics: how often the HVU survives and how many escorts are lost on average">${E.brJob ? 'Comparing…' : `Compare over ${EB_SEEDS} seeds`}</button></div>
<table><thead><tr><th></th><th>Start</th><th>This seed</th>${anyBatch ? `<th>${hasHvu ? 'HVU survives' : 'Blue wins'}<br>(${EB_SEEDS} seeds)</th>` : ''}<th></th></tr></thead><tbody>${rows}</tbody></table>
${brNoteHtml()}<div class="ebNote">Each branch replays the same run up to its fork, then follows its own orders. ${anyBatch ? 'Seed columns use fast acoustics; one seed is one possible engagement.' : ''}</div>`;
  }
  function renderOrders() {
    if (E.tacUI) E.tacUI.render();
    const box = $('engOrd'); if (!box) return;
    const L = ordList(), nBr = brs().list.length; if (!L.length && !E.pick && nBr < 2) { box.hidden = true; return; }
    renderBranches();
    box.hidden = false; box.classList.toggle('eoCol', !!E.ordCol && !E.pick);
    const O = ordOpts(); $('engOrdAtk').value = O.attack; $('engOrdAfter').value = O.after;
    const tg = box.querySelector('.eoTg'); tg.setAttribute('aria-expanded', String(!box.classList.contains('eoCol'))); tg.querySelector('.eoCh').textContent = box.classList.contains('eoCol') ? '▸' : '▾';
    const S = E.scn ? scnS() : null, name = id => { const d = S && S.platforms.find(q => q.id === id); return d ? d.name : id; }, log = E.simDone && E.final && E.final.orderLog ? E.final.orderLog : null;
    const v = S ? eoValidateOrders(L, S) : { orders: [], errors: [] }, used = new Set();
    $('engOrdLine').textContent = !L.length ? '' : E.simDone ? eoCompareLine(E.final, E.base && E.base.key === runKey() ? E.base.final : null, !!(S && S.convoy)) + (E.base && E.base.key === runKey() ? '' : '; comparing…') : 'Recomputing the run with your orders…';
    $('engOrdList').innerHTML = L.map((o, i) => {
      let k = -1; for (let j = 0; j < v.orders.length; j++) { const c = v.orders[j]; if (!used.has(j) && c.t === o.t && c.unitId === o.unitId && c.kind === o.kind) { k = j; used.add(j); break; } }
      const st = k < 0 ? { status: 'rejected', note: 'not valid for this scenario' } : log && log[k] ? log[k] : null;
      const sn = !st ? '' : st.status === 'rejected' ? `refused: ${st.note}` : st.status === 'active' ? 'in force' : `${st.status === 'cancelled' ? 'replaced' : st.note || 'done'}${st.endT !== null && st.endT !== undefined ? ' at ' + euClock(st.endT) : ''}`;
      return `<li><span>${euEsc(eoLabel(o, name(o.unitId)))}${sn ? `<small class="${st.status === 'rejected' ? 'rej' : ''}">${euEsc(sn)}</small>` : ''}</span><button type="button" data-i="${i}" aria-label="Delete order ${i + 1}">✕</button></li>`;
    }).join('');
    const ln = $('engOrdLine').textContent; $('engOrdSum').textContent = ln ? `· ${ln.replace(/^With your orders: /, '')}` : `· ${L.length} order${L.length === 1 ? '' : 's'}`; $('engOrdSum').title = ln;
    $('engOrdHint').textContent = E.pick ? `Click the map to choose the point for ${name(E.pick.unitId)} (Esc to cancel).` : 'Pause, right-click a blue unit and choose Give orders to add more. Each change re-runs the engagement from T+0 with the same seed.';
  }
  $('engOrd').addEventListener('change', e => {
    const O = ordOpts();
    if (e.target.id === 'engOrdAtk') { O.attack = e.target.value === 'any' ? 'any' : 'ordered'; state.engageOrdersOpts = O; if (ordList().length) recomputeWithOrders(E.t); }
    else if (e.target.id === 'engOrdAfter') { O.after = e.target.value === 'play' ? 'play' : 'pause'; state.engageOrdersOpts = O; }
  });
  $('engOrd').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.a === 'fork') { forkHere(); return; } if (b.dataset.a === 'brcmp') { compareBranches(); return; } if (b.dataset.br) { showBranch(b.dataset.br); return; } if (b.dataset.brdel) { deleteBranch(b.dataset.brdel); return; } if (b.dataset.a === 'toggle') { E.ordCol = !E.ordCol; renderOrders(); return; } if (b.dataset.a === 'clear') { state.engageOrders = []; endPick(); recomputeWithOrders(E.t); } else if (b.dataset.i !== undefined) deleteOrder(+b.dataset.i); });
  // ----- public -----
  function loadSection(sec, opts = {}) {
    const c = euCleanSection(sec); E.sec = c.engagement; state.engagement = E.sec; syncControls();
    if (E.shown) restartSim(); else { if (E.job) E.job.cancel(); E.job = null; E.gen++; E.frames = []; E.events = []; E.final = null; E.simDone = false; E.t = 0; E.revealed = 0; }
    if (opts.play) setPlaying(true); else setPlaying(false);
    tab('brief');
    return c.warnings;
  }
  function loadDemo(id) { dropOrders(); const d = demos.find(q => q.id === id); const sec = euDefaultSection(); sec.id = id; sec.seed = d ? d.seed : 1; sec.view.speed = d && d.speed ? d.speed : 60; return loadSection(sec); }
  syncControls();
  const api = {
    show() { E.shown = true; if (!E.frames.length && !E.job) restartSim(); E.dirty = true; kick(); },
    hide() { E.shown = false; setPlaying(false); closeMenu(); if (E.raf) cancelAnimationFrame(E.raf); E.raf = 0; },
    shown: () => E.shown, loadSection, loadDemo, tab, seek, step,
    /** Back from the Section view: the Engagement at time t, paused. */
    resumeAt(t) { setPlaying(false); seek(t); },
    /** Run the user's own scenario (Scenario tab units) as a living engagement and play it. */
    playMine() { dropOrders(); E.sec.id = 'mine'; fillScn(); restartSim(); tab('brief'); if (E.scn) setPlaying(true); },
    /** v87: the Scenario panel's name or briefing notes changed: redraw the Briefing tab when it shows My scenario */
    briefChanged() { if (E.sec.id === 'mine' && document.getElementById('engBrief')) renderBrief(); },
    mineInfo: () => (E.mine ? { errors: E.mine.errors.slice(), warnings: E.mine.warnings.slice() } : null),
    // test hooks: pixel of a unit or contact on the map, menu and card state, section link without the menu
    pxOf(id) { const f = E.frames.length ? frameAt(E.t) : null; if (!f || !E.cam) return null; const p = f.platforms.find(q => q.id === id) || f.blue.find(q => q.id === id) || f.buoys.find(q => q.id === id); if (!p) return null; const P = p.datum && p.state === 'lost' ? p.datum : p, r = cv.getBoundingClientRect(), [x, y] = toPx(P.x, P.y); return { x: r.left + x, y: r.top + y }; },
    menuState: () => (E.menu ? { hit: { ...E.menu.hit }, mode: E.menu.mode, html: $('engMenu').innerHTML } : null),
    cardOpen: () => !!E.card, openSectionFor, sectionChoicesFor: (id, side = 'blue') => { const f = curFrame(); return f ? sectionChoices({ type: 'contact', id, side }, f) : null; }, play: () => setPlaying(true), pause: () => setPlaying(false), runBatch,
    setSpeed: s => { E.sec.view.speed = s; $('engSpeed').value = String(s); },
    get worker() { return E.worker; },
    // paused interventions: orders list, add / delete (as the menu does), the comparison line
    orders: () => curOrders(), addOrder, deleteOrder, orderLine: () => ($('engOrdLine') || {}).textContent || '', orderLog: () => (E.final && E.final.orderLog ? E.final.orderLog.map(o => ({ ...o })) : null), picking: () => !!E.pick, baseFinal: () => (E.base ? E.base.final : null),
    // test hooks
    info: () => ({ t: E.t, playing: E.playing, simDone: E.simDone, frames: E.frames.length, events: E.events.length, outcome: E.final && E.final.outcome, endTime: E.final && E.final.endTime, revealed: E.revealed, sec: JSON.parse(JSON.stringify(E.sec)), batch: E.batch ? { n: E.batch.rows.length, done: E.batch.done, path: E.batch.path, rows: E.batch.rows, physics: E.batch.physics } : null, physics: E.sec.physics, simText: ($('engSim') || {}).textContent, summaryShown: E.summaryShown, path: E.worker.lastPath }),
    frame: t => (E.frames.length ? E.frames[frameIdx(t === undefined ? E.t : t)] : null),
    view3d: () => (E.frames.length && E.area ? { area: E.area, frame: frameAt(E.t), t: E.t, clock: euClock(E.t), truth: !!E.sec.view.truth, box: euWholeBox(E.frames), trail: (id, mins) => { const i0 = frameIdx(E.t), out = []; for (let k = Math.max(0, i0 - mins * 6); k <= i0; k += 3) { const p = E.frames[k] && E.frames[k].platforms.find(q => q.id === id); if (p) out.push([p.x, p.y, p.z || 0]); } return out; } } : null),
    gaps: () => E.gaps.slice(), maxGap: () => E.maxGap || 0, resetGaps: () => { E.gaps.length = 0; E.maxGap = 0; },
    events: () => E.events.map(e => ({ t: e.t, side: e.side, kind: e.kind, text: e.text })),
    // test hook: a fresh re-simulation from T+0 on this page (synchronous; for checks only)
    resim: t => euSimulateTo(E.scn, E.sec.seed, t, 'full', curOrders().length ? curOrders() : undefined, curOrders().length ? ordEngineOpts() : undefined),
    orderOpts: () => ({ ...ordOpts() }), setOrderOpts: o => { const was = ordOpts().attack; state.engageOrdersOpts = o === null ? undefined : euCleanOrderOpts({ ...ordOpts(), ...o }); renderOrders(); if (was !== ordOpts().attack && ordList().length) recomputeWithOrders(E.t); },
    // v70 branches: state and the panel's actions (test hooks; the panel buttons call the same functions)
    // v76 manual exercises: open a built-in scenario with a seed and acoustics (drops orders, like choosing it by hand)
    loadRun: (id, seed, physics) => { dropOrders(); E.sec.id = id; E.sec.seed = seed; E.sec.physics = physics === 'full' ? 'full' : 'fast'; fillScn(); $('engSeed').value = E.sec.seed; $('engPhys').value = E.sec.physics; restartSim(); },
    // v74 tactics: the active branch's value, set it (recomputes), the Tactics panel's own state
    tactics: () => tacState(), setTactics: v => { state.engageTactics = etuClean(v); brs(); recomputeWithOrders(E.t); renderOrders(); }, tacticsUI: () => (E.tacUI ? JSON.parse(JSON.stringify(E.tacUI.ui)) : null), tab: t => tab(t),
    branches: () => JSON.parse(JSON.stringify(brs())), forkHere, showBranch, deleteBranch, compareBranches, branchBatch: () => Object.fromEntries([...E.brBatch].map(([k, v]) => [k.split('|').slice(-2).join('|'), v])), branchBusy: () => !!E.brJob,
    ordersCollapsed: () => !!($('engOrd') && $('engOrd').classList.contains('eoCol')), orderMarks: () => ordMarks(curFrame()).map(m => ({ unitId: m.p.id, kind: m.o.kind })),
  };
  return api;
}
