// Living engagement engine: determinism, variety, sensing sanity, doctrine rules, weapons, decoys, counter-detection, picture ladder, events, runtime.
import { runEngagement as engRunRaw, runEngagementStep, batchEngagement as engBatchRaw, engCreateWorld as engWorldRaw, engStep, engCurveRequests, engFrame } from '../src/sim/engage.js';
import { engValidateScenario, engBuiltinScenarios, ENG_SCENARIO_IDS, ENG_SENSORS, ENG_NM, ENG_KYD } from '../src/sim/engageScenarios.js';
import { esPictureUpdate, esPictureDecay, esInterceptExcess, esPairSE, esDepthEstimate, esMeasPoint, ES_DEPTH_VSIGMA_DEG, ES_RAD_F0 } from '../src/sim/engageSense.js';
import { edApplyHit, edMpaBingoS } from '../src/sim/engageDoctrine.js';
import { plnAnalyticProvider } from '../src/sim/plannerCurves.js';
import { fixCov } from '../src/sim/track.js';
import { makeRng } from '../src/common/rng.js';
import { DYN_KN } from '../src/sim/dynamics.js';
import fs from 'node:fs';
// The engine's logic tests run with the FAST acoustics (an explicit physics option; the engine's own default is 'full'); the full-physics
// section at the end checks determinism, slicing independence and that every built-in plays out with the real propagation.
const FAST = o => ({ physics: 'fast', ...(o || {}) });
const runEngagement = (s, seed, o) => engRunRaw(s, seed, FAST(o));
const batchEngagement = (s, seeds, o) => engBatchRaw(s, seeds, FAST(o));
const engCreateWorld = (s, seed, o) => engWorldRaw(s, seed, FAST(o));
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const B = () => engBuiltinScenarios();
const clone = o => JSON.parse(JSON.stringify(o));
const trueContacts = (w, side) => w.pictures[side].contacts.filter(c => !c.isFalse && !/^(torpdatum|reported)/.test(c.truthId));

// ---- validation and built-ins ----
for (const id of ENG_SCENARIO_IDS) { const v = engValidateScenario(B()[id]); ok(`built-in ${id} validates without errors`, v.errors.length === 0, v.errors.join('; ')); }
{ const v = engValidateScenario({ platforms: [{ id: 'a', cls: 'frigate', buoys: { buoyP: 4 } }, { id: 'a', cls: 'frigate' }, { id: 'x', cls: 'warpDrive' }] });
  ok('validation: duplicate id, unknown class and missing red are errors', v.errors.some(e => /duplicate/.test(e)) && v.errors.some(e => /unknown class/.test(e)) && v.errors.some(e => /no red/.test(e)));
  ok('validation: a ship cannot carry sonobuoys (warning, removed)', v.warnings.some(w => /only aircraft carry sonobuoys/.test(w)) && Object.keys(v.scenario.platforms[0].buoys).length === 0); }

// ---- determinism ----
{ const a = runEngagement('convoy', 7), b = runEngagement('convoy', 7);
  ok('determinism: same seed gives identical events and outcome', JSON.stringify(a.events) === JSON.stringify(b.events) && JSON.stringify(a.outcome) === JSON.stringify(b.outcome), `${a.events.length} events`);
  const c = runEngagement('convoy', 8); ok('a different seed gives a different story', JSON.stringify(c.events) !== JSON.stringify(a.events));
  ok('timeline snapshots every 30 s with both pictures', a.timeline.length >= Math.floor(a.endTime / 30) && a.timeline.every(f => Array.isArray(f.blue) && Array.isArray(f.red) && Array.isArray(f.platforms)), `${a.timeline.length} frames`); }

// ---- variety and batch (runtime budget inside) ----
{ const seeds = Array.from({ length: 30 }, (_, i) => i + 1), t0 = now(), b = batchEngagement('convoy', seeds), dt = now() - t0;
  const kinds = Object.entries(b.rates).filter(([, r]) => r > 0).map(([k]) => k);
  ok('convoy batch of 30 seeds shows at least two outcome types', kinds.length >= 2, JSON.stringify(b.rates) + ' ' + JSON.stringify(b.causes));
  ok('batch: rates sum to 1 and causes count every run', Math.abs(b.rates.blue + b.rates.red + b.rates.draw - 1) < 1e-9 && Object.values(b.causes).reduce((x, y) => x + y, 0) === 30);
  const worst = Math.max(...b.runs.map(r => r.runtimeMs));
  ok('runtime: a 5 h convoy run takes well under 5 s (worst of 30)', worst < 4000, `mean ${b.meanRuntimeMs.toFixed(0)} ms, worst ${worst.toFixed(0)} ms, batch ${(dt / 1000).toFixed(1)} s`);
  ok('batch end-time distribution present for each outcome seen', kinds.every(k => b.endTimes[k].n > 0 && b.endTimes[k].p50 !== null)); }

// ---- sensing sanity ----
{ const s = clone(B().convoy);
  for (const p of s.platforms) if (p.side === 'blue') { p.sensors = []; p.buoys = {}; }
  s.sense = { falseRatePerHour: 0 };
  const r = runEngagement(s, 3, { keepWorld: true });
  ok('blue cannot see the submarine with all sensors removed', trueContacts(r.world, 'blue').length === 0 && r.stats.blue.fired === 0 && r.stats.blue.firstContactT === null, `${trueContacts(r.world, 'blue').length} true contacts`); }
{ const s = clone(B().convoy);
  for (const p of s.platforms) if (p.side === 'blue') { p.sensors = []; p.buoys = {}; p.radiatedDB = -60; }
  s.sense = { falseRatePerHour: 0, redFalseRatePerHour: 0 };
  const r = runEngagement(s, 3, { keepWorld: true });
  ok('red cannot attack what it never detects (silent blue force)', trueContacts(r.world, 'red').length === 0 && r.stats.red.fired === 0 && r.outcome.winner === 'draw', r.outcome.cause); }
{ const zero = { name: 'blind', get: (sonar) => ({ mode: sonar.mode, dr: 100, se: new Float32Array(600).fill(-99), zTab: new Float32Array(481).fill(-9), refLevel: 120, rmax: 60000 }), prepare: async () => {}, cache: new Map(), ready: () => true };
  const r = runEngagement('convoy', 2, { provider: zero, keepWorld: true });
  ok('the injected curve provider is what sensing uses (a blind provider gives no true detections)', trueContacts(r.world, 'blue').length === 0 && trueContacts(r.world, 'red').filter(c => !c.intercept).length === 0); }
{ const w = engCreateWorld('convoy', 1, { snapEvery: Infinity }), sub = { id: 's', cls: 'submarineDiesel', speed: 5 * 0.5144, course: 90, z: 150, radiatedDB: 120, tsDB: 10 }, slow = { cls: 'frigate', speed: 10 * 0.5144, course: 90 }, fast = { ...slow, speed: 26 * 0.5144 };
  const at = (pl, s, r) => esPairSE(w, pl, ENG_SENSORS.towed, 150, 0, 0, { ...s, x: 0, y: r }, 'passive').se;
  ok('speed effects: a faster submarine is louder (higher SE) and own speed raises self noise (lower SE)', at(slow, { ...sub, speed: 12 * 0.5144 }, 8000) > at(slow, sub, 8000) + 10 && at(fast, sub, 8000) < at(slow, sub, 8000));
  ok('baffles: a hull array is deaf astern', esPairSE(w, slow, ENG_SENSORS.hull, 6, 0, 0, { ...sub, x: -3000, y: 0 }, 'passive').se < esPairSE(w, slow, ENG_SENSORS.hull, 6, 0, 0, { ...sub, x: 3000, y: 0 }, 'passive').se - 15);
  ok('sonic layer (analytic provider): a target below the layer is harder for a hull array than one above it', esPairSE(w, slow, ENG_SENSORS.hull, 6, 0, 0, { ...sub, x: 0, y: 3000 }, 'active').se < esPairSE(w, slow, ENG_SENSORS.hull, 6, 0, 0, { ...sub, x: 0, z: 30, y: 3000 }, 'active').se - 10); }

// ---- counter-detection ----
{ const s = { name: 'Ping test', durationS: 1800, sense: { falseRatePerHour: 0, redFalseRatePerHour: 0 }, victory: { red: 'anyShipSunk' },
    platforms: [{ id: 'esc1', name: 'Escort 1', side: 'blue', role: 'escort', cls: 'frigate', x: 0, y: 0, course: 90, speedKn: 10, sensors: ['hull'] },
      { id: 'sub1', name: 'Submarine', side: 'red', role: 'sub', cls: 'submarineDiesel', x: 0, y: 25000, course: 270, speedKn: 3, depthM: 150, sensors: ['intercept'], weapons: {} }] };
  const w = engCreateWorld(s, 4, { snapEvery: Infinity }); w.byId.esc1.activeOn = true; engStep(w, 900);
  const icpt = w.events.filter(e => e.kind === 'intercept');
  ok('counter-detection: the submarine intercepts active pings at 25 km (27 kyd) where the pinger cannot detect it', icpt.length > 0 && trueContacts(w, 'blue').length === 0 && w.stats.red.intercepts > 0, icpt[0] ? icpt[0].text : 'no intercept');
  const tx = { SL: 215, f: 3000, z: 6 }, s1 = w.byId.sub1, x1 = esInterceptExcess(w, tx, s1, 20000), x2 = esInterceptExcess(w, tx, s1, 60000);
  const act = esPairSE(w, w.byId.esc1, ENG_SENSORS.hull, 6, 0, 0, { ...s1, x: 0, y: 20000 }, 'active').se;
  ok('intercept excess falls with range and exceeds the active signal excess at the same range', x1 > x2 && x1 > 0 && act < 0, `icpt ${x1.toFixed(1)} dB vs active ${act.toFixed(1)} dB at 20 km`);
  const quiet = engCreateWorld(s, 4, { snapEvery: Infinity }); engStep(quiet, 900);
  ok('no pinging, no intercept', quiet.stats.red.intercepts === 0); }

// ---- contact picture ladder and decay ----
{ const w = engCreateWorld('convoy', 1, { snapEvery: Infinity }); w.events.length = 0;
  const mk = (t, kind, sensorId) => { const sx = sensorId === 'b' ? 3000 : 0, sy = 0, tx = 1000, ty = 6000 + 2 * t, r = Math.hypot(tx - sx, ty - sy), b = Math.atan2(tx - sx, ty - sy);
    return kind === 'fix' ? { t, kind: 'fix', mode: 'active', truthId: 'sub1', sensorId: sensorId + ':hull', sensorName: 'Escort ' + sensorId, sensorLabel: 'hull array', sx, sy, bearing: b, sb: 0.02, range: r, sr: 50, z: { x: tx, y: ty }, R: fixCov(r, b, 50, 0.02), rGuess: r, depthEst: 150 }
      : { t, kind: 'bearing', mode: 'passive', truthId: 'sub1', sensorId: sensorId + ':towed', sensorName: 'Escort ' + sensorId, sensorLabel: 'towed array', sx, sy, bearing: b, sb: 0.05, rGuess: r, rSd: 0.25 * r }; };
  w.t = 100; esPictureUpdate(w, 'blue', [mk(100, 'bearing', 'a')]);
  const c = w.pictures.blue.contacts[0]; ok('picture: a single passive bearing makes a POSSUB LOW', c && c.cls === 'possible' && /gains POSSUB LOW C1 bearing \d{3} \(passive towed array\)/.test(w.events[0].text), w.events[0] && w.events[0].text);
  w.t = 110; esPictureUpdate(w, 'blue', [mk(110, 'bearing', 'b')]);
  ok('picture: a second sensor position makes it POSSUB HIGH', c.cls === 'probable');
  for (let t = 120; t <= 200; t += 20) { w.t = t; esPictureUpdate(w, 'blue', [mk(t, 'fix', 'a')]); }
  ok('picture: active fixes over less than the evidence span (certainSpanS) are not yet PROBSUB', c.cls === 'probable', c.cls);
  for (let t = 220; t <= 440; t += 20) { w.t = t; esPictureUpdate(w, 'blue', [mk(t, 'fix', 'a')]); }
  ok('picture: repeated active fixes of a moving target over several minutes make it PROBSUB', c.cls === 'certain', c.cls);
  const steps = []; for (let t = 460; t <= 440 + 3600 * 2; t += 20) { w.t = t; esPictureDecay(w, 'blue'); if (!steps.length || steps[steps.length - 1] !== c.state + c.cls) steps.push(c.state + c.cls); }
  ok('picture: decay certain -> probable -> possible -> lost (datum) -> dropped', JSON.stringify(steps) === JSON.stringify(['heldcertain', 'heldprobable', 'heldpossible', 'lostlost', 'droppedlost']), JSON.stringify(steps));
  ok('picture: the loss is logged with a datum in plain English', w.events.some(e => /Contact C1 lost; datum established [\d.]+ nm \d{3} from HVU/.test(e.text)) && w.events.some(e => /Datum of C1 expired/.test(e.text))); }

// ---- false contacts ----
{ let created = 0, dropped = 0, chased = 0;
  for (let s = 1; s <= 8; s++) { const r = runEngagement('convoy', s, { keepWorld: true, snapEvery: Infinity }); created += r.stats.blue.falseCreated; dropped += r.stats.blue.falseDropped; chased += r.world.pictures.blue.contacts.filter(c => c.isFalse && c.everProbable).length; }
  ok('false contacts appear and are dropped', created > 0 && dropped > 0, `${created} created, ${dropped} dropped`);
  ok('some false contacts reach POSSUB HIGH and are chased before being dropped', chased > 0, `${chased}`); }

// ---- doctrine: SAU, helos, buoys ----
{ let formed = 0, okOrder = true, recovered = 0, bingo = 0, maxSortie = 0, minFuel = Infinity;
  // 20 seeds: with the submarine placed 16-26 nm ahead many runs end before a helicopter is due back on deck
  for (let s = 1; s <= 20; s++) {
    const w = engCreateWorld('convoy', s, { snapEvery: Infinity }), air = {};
    while (!w.outcome) { engStep(w, 30); for (const p of w.platforms) if (p.kind === 'helicopter') { minFuel = Math.min(minFuel, p.fuel); if (p.airborne) { air[p.id] = (air[p.id] || 0) + 30; maxSortie = Math.max(maxSortie, air[p.id] / p.enduranceS); } else air[p.id] = 0; } }
    const ev = w.events, sau = ev.find(e => e.kind === 'sau' && /detach/.test(e.text)), prob = ev.find(e => (e.side === 'blue' && e.kind === 'class' && /POSSUB HIGH|PROBSUB/.test(e.text)) || e.kind === 'alarm');
    if (sau) { formed++; if (!prob || prob.t > sau.t) okOrder = false; }
    recovered += ev.filter(e => /recovered on/.test(e.text)).length; bingo += ev.filter(e => /bingo fuel/.test(e.text)).length;
  }
  ok('SAU forms only after a probable contact (or a torpedo attack, whose datum counts as probable) (20 seeds)', formed > 0 && okOrder, `${formed} formed`);
  ok('helicopters respect endurance: fuel never negative, no sortie longer than the endurance', minFuel >= -1 && maxSortie <= 1.0001, `min fuel ${minFuel.toFixed(0)} s, longest sortie ${(maxSortie * 100).toFixed(0)} % of endurance`);
  ok('helicopters return and are recovered (bingo fuel or end of task)', recovered > 0, `${recovered} recoveries, ${bingo} bingo calls`); }
{ const s = clone(B().barrier); s.durationS = 6 * 3600; s.script = s.script.map(e => e.do === 'placeThreat' ? { ...e, region: { ref: 'hvu', rangeNm: [150, 160], relBrgDeg: [170, 180], depthM: [200, 200] } } : e);
  const w = engCreateWorld(s, 5, { snapEvery: Infinity }); engStep(w, s.durationS + 1);
  const kinds = new Set(w.buoys.map(b => w.byId[b.laidBy].kind));
  ok('sonobuoys are laid only by aircraft', w.buoys.length > 0 && [...kinds].every(k => k === 'helicopter' || k === 'fixedwing'), [...kinds].join(','));
  ok('sonobuoys expire at end of life', w.buoys.some(b => !b.alive && Math.abs(b.expiredT - b.laidT - b.life) <= 10) && w.buoys.every(b => b.alive === (w.t - b.laidT < b.life)), `${w.buoys.filter(b => !b.alive).length}/${w.buoys.length} expired`); }

// ---- weapons and decoys ----
{ const w = engCreateWorld('convoy', 1, { snapEvery: Infinity }), sub = w.byId.sub1; let kills = 0, dmg = 0;
  for (let k = 0; k < 40; k++) { const t = { ...sub, alive: true, damaged: false, speedCapMs: undefined }; edApplyHit(w, { id: 'tz' + k, weapon: 'lwt', launcherId: 'helo1', side: 'blue' }, t); if (!t.alive) kills++; else if (t.damaged) dmg++; }
  ok('torpedo hits kill (probability pk) or damage', kills > 20 && dmg > 0 && kills + dmg === 40, `${kills} kills, ${dmg} damaged of 40`);
  const t2 = { ...sub, alive: true, damaged: true }; edApplyHit(w, { id: 'tz99', weapon: 'lwt', launcherId: 'helo1', side: 'blue' }, t2);
  ok('a damaged platform dies on the next hit, and damage caps speed', !t2.alive && (() => { const t3 = { ...w.hvu, alive: true, damaged: false }; for (let k = 0; k < 50 && t3.alive && !t3.damaged; k++) edApplyHit(w, { id: 'ty' + k, weapon: 'hwt', launcherId: 'sub1', side: 'red' }, t3); return !t3.alive || t3.speedCapMs > 0; })()); }
{ const mk = decoy => { const s = { name: 'Decoy trial', durationS: 3600, sense: { falseRatePerHour: 0, redFalseRatePerHour: 0 }, doctrine: { blue: { evasion: { decoy } }, red: { salvo: 1 } },
    platforms: [{ id: 'hvu', name: 'HVU', side: 'blue', role: 'hvu', cls: 'merchant', x: 0, y: 0, course: 0, speedKn: 12, sensors: ['hull'], decoys: 6 },
      { id: 'sub1', name: 'Submarine', side: 'red', role: 'sub', cls: 'submarineDiesel', x: 0, y: 9000, course: 180, speedKn: 4, depthM: 120, sensors: ['subBow', 'subFlank'], weapons: { hwt: 6 } }],
    convoy: { hvu: 'hvu', baseCourse: 0, speedKn: 12, zigzag: [] } }; return s; };
  const seeds = Array.from({ length: 40 }, (_, i) => i + 1), a = batchEngagement(mk(false), seeds), b = batchEngagement(mk(true), seeds);
  ok('decoys reduce the hit rate in a controlled trial (same seeds, decoys on vs off)', b.rates.red < a.rates.red && a.rates.red > 0.2, `HVU sunk ${(a.rates.red * 100).toFixed(0)} % without decoys, ${(b.rates.red * 100).toFixed(0)} % with`); }

// ---- events in plain English with units ----
{ const r = runEngagement('convoy', 2), txt = r.events.map(e => e.text);
  ok('every event starts with a T+hh:mm clock and contains no NaN / undefined', txt.every(t => /^T\+\d\d:\d\d /.test(t) && !/NaN|undefined|Infinity|\[object/.test(t)), txt.find(t => !/^T\+\d\d:\d\d /.test(t) || /NaN|undefined|Infinity|\[object/.test(t)) || '');
  const all = txt.join('\n');
  ok('events use kyd for underwater ranges, nm for surface distances, kn for speed and m for depth', / kyd\b/.test(all) && / nm\b/.test(all) && / kn\b/.test(all) && /\d+ m\b/.test(all) && !/\d km\b/.test(all));
  ok('events tell the story: contact, classification, SAU, helicopter, outcome', /gains POSSUB LOW/.test(all) && /classified (POSSUB HIGH|PROBSUB)/.test(all) && /search and attack unit/.test(all) && /Helo \d (airborne|ordered)/.test(all) && /END: /.test(all)); }

// ---- incremental stepping and frames ----
{ const w = engCreateWorld('convoy', 3), n0 = w.events.length; let n = 0, last = null, evs = 0;
  while (!w.outcome && n < 2000) { const r = runEngagementStep(w, 60); evs += r.events.length; last = r; n++; }
  ok('runEngagementStep advances to an outcome and hands back new events and a frame each call', last.done && last.outcome && evs === w.events.length - n0 && last.frame.t === w.t, `${n} steps`);
  const f = engFrame(w); ok('frame has platforms, buoys, torpedoes, decoys and contact symbology labels', ['platforms', 'buoys', 'torps', 'decoys', 'blue', 'red'].every(k => Array.isArray(f[k])) && f.blue.every(c => ['POSSUB LOW', 'POSSUB HIGH', 'PROBSUB', 'LOST'].includes(c.label))); }
{ const q = engCurveRequests('convoy'); ok('curve requests for an async (chain) provider cover every sensor', q.length > 10 && q.every(x => x.sonar && Number.isFinite(x.zt)), `${q.length} requests`); }
{ for (const id of ['barrier', 'datum', 'twoSubs']) { const r = runEngagement(id, 1); ok(`scenario ${id} runs to an outcome`, !!r.outcome && r.events.length > 5, `${r.outcome.winner}: ${r.outcome.cause} at ${(r.endTime / 60).toFixed(0)} min, ${r.runtimeMs.toFixed(0)} ms`); } }
{ const r = runEngagement('datum', 3); ok('datum scenario starts from a reported datum and searches it', r.events.some(e => /datum C1/.test(e.text)) && r.events.some(e => /sonobuoy pattern|dips at/.test(e.text))); }
// ================= review 3 regressions =================
// 1. slicing invariance: 1 s, 10 s, 60 s and one-shot stepping give IDENTICAL events and outcomes (ticks end on their own grid, time is carried)
{ const run = (id, seed, slice) => { const w = engCreateWorld(id, seed, { snapEvery: Infinity }); if (slice === Infinity) engStep(w, w.scenario.durationS + 1); else while (!w.outcome) engStep(w, slice); return w; };
  const sig = w => JSON.stringify([w.events, w.outcome, w.t]);
  let same = 0, n = 0; const bad = [];
  for (const id of ENG_SCENARIO_IDS) for (const seed of [2, 4, 11]) {
    const ref = sig(run(id, seed, Infinity));
    for (const sl of [1, 10, 60]) { n++; if (sig(run(id, seed, sl)) === ref) same++; else bad.push(`${id}/${seed}/${sl}s`); }
  }
  ok('slicing: 1 s, 10 s, 60 s and one-shot stepping give identical events and outcomes (every scenario, 3 seeds each)', same === n, `${same}/${n} identical${bad.length ? '; differ: ' + bad.join(', ') : ''}`);
  const w = engCreateWorld('convoy', 4, { snapEvery: 1e-6 }); engStep(w, 1e9);
  const offGrid = w.snapshots.slice(1).filter((f, i) => { const h = f.t - w.snapshots[i].t; return !(h > 0) || Math.abs(f.t / h - Math.round(f.t / h)) > 1e-6 && Math.abs(f.t - Math.round(f.t)) > 1e-6; }).length;
  ok('slicing: every tick ends on an integer second and on a multiple of its own length (or realigns to it)', offGrid === 0 && w.snapshots.every(f => Math.abs(f.t - Math.round(f.t)) < 1e-6), `${offGrid} off-grid ticks of ${w.snapshots.length}`); }

// 2. active depth estimates carry a realistic, range-dependent error; passive sensors and omni active buoys give none
{ const rng = makeRng(77), stats = r => { const e = []; for (let k = 0; k < 4000; k++) e.push(esDepthEstimate(ENG_SENSORS.hull, r, 250, rng).z - 250); const m = e.reduce((a, x) => a + x, 0) / e.length, sd = Math.sqrt(e.reduce((a, x) => a + (x - m) ** 2, 0) / e.length); return { m, sd }; };
  const near = stats(1000), far = stats(2000), want = r => r * Math.tan(ES_DEPTH_VSIGMA_DEG * Math.PI / 180);
  ok('depth: hull-sonar depth error is unbiased with sd = r tan(3 deg), growing with range', Math.abs(near.m) < 0.1 * near.sd && Math.abs(near.sd / want(1000) - 1) < 0.08 && Math.abs(far.sd / want(2000) - 1) < 0.1 && far.sd > 1.8 * near.sd, `1 km: mean ${near.m.toFixed(1)} m sd ${near.sd.toFixed(0)} m; 2 km: sd ${far.sd.toFixed(0)} m (target at 250 m)`);
  ok('depth: passive sensors and the omni active sonobuoy give no depth estimate', esDepthEstimate(ENG_SENSORS.towed, 1000, 200, rng) === null && esDepthEstimate(ENG_SENSORS.buoyP, 1000, 200, rng) === null && esDepthEstimate(ENG_SENSORS.buoyA, 1000, 200, rng) === null && esDepthEstimate(ENG_SENSORS.dip, 1000, 200, rng) !== null);
  let exact = 0, est = 0;
  for (const seed of [1, 2]) { const w = engCreateWorld('datum', seed, { snapEvery: Infinity }); while (!w.outcome && w.t < 6000) { engStep(w, 10); for (const c of w.pictures.blue.contacts) if (Number.isFinite(c.depthEst) && c.depthT === w.t && w.byId[c.truthId]) { est++; if (Math.abs(c.depthEst - w.byId[c.truthId].z) < 1e-6) exact++; } } }
  ok('depth: no contact ever carries the true submarine depth', est > 10 && exact === 0, `${est} fresh estimates, ${exact} exact`); }

// 5 + 9. false clutter rarely reaches a firing solution; doctrine never reads truth
{ let shots = 0, falseShots = 0, falseCert = 0, falseTot = 0;
  for (const id of ['convoy', 'barrier', 'twoSubs']) for (let seed = 1; seed <= 12; seed++) {
    const w = engCreateWorld(id, seed, { snapEvery: Infinity }); engStep(w, 1e9);
    for (const u of (w.umpireShots || []).filter(q => q.side === 'blue')) { shots++; if (u.falseTarget) falseShots++; }
    for (const c of w.pictures.blue.contacts) if (/^false/.test(c.truthId) || c.isFalse) { falseTot++; }
    falseCert += w.events.filter(e => e.side === 'blue' && e.kind === 'class' && e.cls === 'certain').filter(e => { const c = w.pictures.blue.contacts.find(q => q.id === e.contact); return c && c.isFalse; }).length;
  }
  const rate = falseShots / Math.max(1, shots);
  ok('false contacts: well under 10 % of blue torpedoes are fired at clutter (motion > 2 sigma and several minutes of evidence for PROBSUB)', shots > 30 && rate < 0.08, `${falseShots} of ${shots} blue torpedoes at false contacts (${(100 * rate).toFixed(1)} %), ${falseCert} PROBSUB classifications of false contacts among ${falseTot} false contacts (36 runs)`); }
{ const src = fs.readFileSync(new URL('../src/sim/engageDoctrine.js', import.meta.url), 'utf8');
  ok('doctrine never reads a contact\'s hidden identity (.isFalse / .truthId)', !/\.(isFalse|truthId)\b/.test(src) && !/aw\.truthId/.test(src)); }
{ const w = engCreateWorld('convoy', 1, { snapEvery: Infinity }); w.events.length = 0; const P = w.pictures.blue;
  const fix = (t, x, y, truthId) => { const r = Math.hypot(x, y), b = Math.atan2(x, y); return { t, kind: 'fix', mode: 'active', truthId, sensorId: 'esc1:hull', sensorName: 'Escort 1', sensorLabel: 'hull array', sx: 0, sy: 0, bearing: b, sb: 0.01, range: r, sr: 40, z: { x, y }, R: fixCov(r, b, 40, 0.01), rGuess: r }; };
  P.contacts.push({ id: 'C1', side: 'blue', truthId: 'sub1', isFalse: false, cls: 'lost', state: 'lost', track: null, born: 0, lastT: 0, recent: [], hint: null, datum: { x: 5000, y: 5000, t: 0, r0: 1000 }, everProbable: true, intercept: false, lastActiveT: -1e9, holders: {}, nMeas: 0 }); P.seq = 1;
  w.t = 60; esPictureUpdate(w, 'blue', [fix(60, 30000, -20000, 'sub1')]);
  ok('association: the true source far outside the datum circle does NOT regain the lost contact (new contact instead)', P.contacts[0].state === 'lost' && P.contacts.length === 2 && P.contacts[1].id === 'C2' && !w.events.some(e => e.kind === 'regain'), w.events.map(e => e.text).join(' | '));
  w.t = 70; esPictureUpdate(w, 'blue', [fix(70, 5400, 5200, 'false9')]);
  ok('association: any measurement inside the datum circle regains the datum (blue cannot tell what it hears)', P.contacts[0].state === 'held' && w.events.some(e => e.kind === 'regain' && /C1/.test(e.text)));
  w.t = 80; esPictureUpdate(w, 'blue', [fix(80, -25000, 30000, 'false9')]);
  ok('association: a held contact is not jumped to a measurement far outside its track gate (new contact)', Math.hypot(P.contacts[0].track.x[0] - 5400, P.contacts[0].track.x[1] - 5200) < 500 && P.contacts.length === 3);
  const mp = esMeasPoint({ kind: 'bearing', sx: 0, sy: 0, bearing: 0, sb: 0.02, rGuess: 10000, rSd: 2500 });
  ok('association: a passive bearing gates at its range estimate with the range spread', Math.abs(mp.y - 10000) < 1e-6 && mp.sd === 2500); }

// 8. pings on the unit's own clock (dip 15 s stays 15 s with 10 s ticks; several pings per tick when the interval is shorter than the tick)
{ const times = new Map();
  for (const seed of [1, 2, 3]) { const w = engCreateWorld('datum', seed, { snapEvery: Infinity }); let lastT = -1;
    while (!w.outcome && w.t < 3 * 3600) { engStep(w, 1); if (w.t !== lastT) { lastT = w.t; for (const tx of w.tx) { const k = seed + '|' + tx.emitterUnit; if (!times.has(k)) times.set(k, { label: tx.label, t: [] }); times.get(k).t.push(tx.tPing); } } } }
  const gaps = {}; for (const { label, t } of times.values()) for (let i = 1; i < t.length; i++) { const d = t[i] - t[i - 1]; if (d < 60) (gaps[label] = gaps[label] || []).push(d); }
  const want = { 'dipping sonar': 15, 'hull array': 20, 'variable depth sonar': 24, 'active sonobuoy': 30 };
  ok('pings: transmissions are exactly pingS apart within an active spell (dip 15 s, hull 20 s, VDS 24 s, buoy 30 s)', Object.entries(want).every(([k, v]) => gaps[k] && gaps[k].length > 3 && gaps[k].every(d => Math.abs(d - v) < 1e-6)), JSON.stringify(Object.fromEntries(Object.entries(gaps).map(([k, a]) => [k, [...new Set(a)]])))); }
{ const s = { name: 'Fast ping', durationS: 600, sense: { falseRatePerHour: 0, redFalseRatePerHour: 0 }, victory: { red: 'anyShipSunk' },
    platforms: [{ id: 'esc1', name: 'Escort 1', side: 'blue', role: 'escort', cls: 'frigate', x: 0, y: 0, course: 90, speedKn: 10, sensors: ['hull'] },
      { id: 'sub1', name: 'Submarine', side: 'red', role: 'sub', cls: 'submarineDiesel', x: 0, y: 40000, course: 270, speedKn: 3, depthM: 150, sensors: [], weapons: {} }] };
  const keep = ENG_SENSORS.hull.pingS; ENG_SENSORS.hull.pingS = 4;
  try { const w = engCreateWorld(s, 1, { snapEvery: Infinity }); w.byId.esc1.activeOn = true; let maxPerTick = 0, last = -1;
    while (!w.outcome && w.t < 500) { engStep(w, 1); if (w.t !== last) { last = w.t; maxPerTick = Math.max(maxPerTick, w.tx.length); } }
    ok('pings: an interval shorter than the tick gives several pings per tick and the right total', maxPerTick >= 2 && Math.abs(w.stats.blue.pings - 500 / 4) <= 2, `${w.stats.blue.pings} pings in 500 s, up to ${maxPerTick} per tick`); } finally { ENG_SENSORS.hull.pingS = keep; } }

// 10. event text: no doubled mode words; red intercept events carry no truth (true range, emitter name), the umpire record does
{ let red = 0, ump = 0, leak = [], dbl = 0;
  for (const [id, seed] of [['convoy', 22], ['datum', 27], ['barrier', 28]]) { const r = runEngagement(id, seed, { keepWorld: true });
    const names = r.world.platforms.filter(p => p.side === 'blue').map(p => p.name);
    for (const e of r.events) { if (/active active|passive passive/.test(e.text)) dbl++;
      if (e.side !== 'umpire' && /true range|\(truth\)/.test(e.text)) leak.push(e.text);
      if (e.side === 'red' && e.kind === 'intercept') { red++; if (names.some(n => e.text.includes(n)) || e.range !== undefined) leak.push(e.text); }
      if (e.side === 'umpire' && e.kind === 'intercept') ump++; } }
  ok('events: intercepts read "intercepts active sonobuoy" (no doubled mode word)', dbl === 0);
  ok('events: red intercept events hold only what the receiver knows; truth (true range, emitter) is in umpire events only', red > 5 && ump === red && leak.length === 0, `${red} red, ${ump} umpire${leak.length ? '; leak: ' + leak[0] : ''}`); }

// 11. maritime patrol aircraft departs at bingo with the transit fuel home in hand
{ let departs = 0, minLeft = Infinity, minAtBingo = Infinity, neg = 0;
  for (const seed of [1, 2, 3]) { const s = clone(B().barrier); s.script = s.script.map(e => e.do === 'placeThreat' ? { ...e, region: { ref: 'hvu', rangeNm: [150, 160], relBrgDeg: [170, 180], depthM: [200, 200] } } : e);
    const w = engCreateWorld(s, seed, { snapEvery: Infinity }), mpa = w.byId.mpa1; let was = mpa.doc.state;
    while (!w.outcome) { engStep(w, 10); if (mpa.inPlay && mpa.fuel < 0) neg++; if (mpa.doc.state === 'depart' && was !== 'depart') { departs++; minAtBingo = Math.min(minAtBingo, mpa.fuel - edMpaBingoS(mpa) + 1200); } was = mpa.doc.state; }
    if (mpa.doc.departFuel !== undefined) minLeft = Math.min(minLeft, mpa.doc.departFuel); }
  ok('MPA: departs at bingo (fuel = transit home + reserve) and leaves the area with fuel left, never at zero', departs === 3 && neg === 0 && minLeft > 0 && minAtBingo > 1000, `${departs} departures, fuel on leaving >= ${Math.round(minLeft / 60)} min`); }

// 4. buoy patterns: begun with a plan, ended complete or 'abandoned after k of n'; the k reported equals the buoys really laid
{ let pats = 0, ends = 0, ab = 0, bad = 0, sumBad = 0, claims = 0;
  for (const [id, seeds] of [['datum', [1, 2, 3, 4, 5, 6]], ['barrier', [1, 2]], ['convoy', [22, 3]]]) for (const seed of seeds) {
    const w = engCreateWorld(id, seed, { snapEvery: Infinity }); engStep(w, 1e9);
    const b = w.events.filter(e => e.pattern === 'begin'), en = w.events.filter(e => e.pattern === 'end'); pats += b.length; ends += en.length;
    if (w.events.some(e => /lays a sonobuoy pattern|tasked to lay/.test(e.text))) claims++;
    for (const e of en) { const start = b.filter(x => x.by === e.by && x.t <= e.t).pop(); const laid = w.buoys.filter(q => q.laidBy === e.by && q.laidT >= start.t && q.laidT <= e.t).length; if (laid !== e.laid) bad++; if (/abandoned after \d+ of \d+/.test(e.text)) ab++; }
    const open = w.platforms.filter(p => p.doc && p.doc.planOpen).reduce((a, p) => a + (p.doc.planLaid || 0), 0);
    if (en.reduce((a, e) => a + e.laid, 0) + open !== w.stats.blue.buoysLaid) sumBad++; }
  ok('buoys: patterns say "begins laying", report "abandoned after k of n" when interrupted, and every count is the number really laid', pats >= 6 && ab > 0 && bad === 0 && sumBad === 0 && claims === 0, `${pats} patterns, ${ab} abandoned, ${bad} count mismatches`); }

// 7. passive ranges of the generic placeholder table (50 % single look, analytic provider, medium conditions; see ES_RANGE_TABLE)
{ const w = engCreateWorld('barrier', 1, { snapEvery: Infinity }), kyd = (key, plat, zs, tg) => { let last = 0; for (let r = 100; r <= 59900; r += 100) { const q = esPairSE(w, plat, ENG_SENSORS[key], zs, 0, 0, { ...tg, x: r, y: 0 }, 'passive'); if (q && q.se >= 0) last = r; } return last / ENG_KYD; };
  const sub = (cls, kn, db) => ({ id: 's', z: 150, speed: kn * DYN_KN, course: 0, cls, radiatedDB: db, tsDB: 10 }), esc = { cls: 'frigate', speed: 12 * DYN_KN, course: 0 }, buoy = { cls: 'sonobuoy', speed: 0, course: 0 }, boat = { cls: 'submarineDiesel', speed: 4 * DYN_KN, course: 90 };
  const ship = (cls, kn, db) => ({ id: 'h', z: 0, speed: kn * DYN_KN, course: 0, cls, tsDB: 25, radiatedDB: db, radiatedRefKn: db ? 12 : undefined });
  const R = { towSSK4: kyd('towed', esc, 150, sub('submarineDiesel', 4, 110)), towSSK5: kyd('towed', esc, 150, sub('submarineDiesel', 5, 110)), towSSN5: kyd('towed', esc, 150, sub('submarineNuclear', 5, 114)), buoySSK4: kyd('buoyP', buoy, 90, sub('submarineDiesel', 4, 110)), buoySSN5: kyd('buoyP', buoy, 90, sub('submarineNuclear', 5, 114)),
    towSprint: kyd('towed', esc, 150, sub('submarineDiesel', 14, 110)), hullSSK4: kyd('hull', esc, 6, sub('submarineDiesel', 4, 110)), subMerchant: kyd('subFlank', boat, 150, ship('merchant', 12)), subFrigate12: kyd('subFlank', boat, 150, ship('frigate', 12, 136)), subFrigate24: kyd('subFlank', boat, 150, ship('frigate', 24, 136)) };
  const fmt = Object.entries(R).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ');
  ok('passive ranges (kyd): towed array vs creeping SSK / SSN a few kyd, buoys 1-3 kyd, a sprinting boat heard far off, hull array deaf at low frequency', R.towSSK4 >= 1 && R.towSSK4 <= 4 && R.towSSK5 > R.towSSK4 && R.towSSN5 >= 2.5 && R.towSSN5 <= 8 && R.buoySSK4 >= 0.7 && R.buoySSN5 <= 4 && R.towSprint > 30 && R.hullSSK4 < 0.5, fmt);
  ok('passive ranges (kyd): the submarine hears a merchant far off, a quiet frigate at 12 kn at 10-35 kyd, the same frigate at 24 kn much further', R.subMerchant > 50 && R.subFrigate12 >= 10 && R.subFrigate12 <= 35 && R.subFrigate24 > 2 * R.subFrigate12, fmt);
  ok('radiated levels: a submarine scenario level is its level at the red patrol speed (4 kn)', Math.abs(esPairSE(w, esc, ENG_SENSORS.towed, 150, 0, 0, { ...sub('submarineDiesel', 4, 110), x: 0, y: 5000 }, 'passive').se - esPairSE(w, esc, ENG_SENSORS.towed, 150, 0, 0, { ...sub('submarineDiesel', 4, 100), radiatedRefKn: 4, x: 0, y: 5000 }, 'passive').se - 10) < 1e-9 && ES_RAD_F0 === 300); }
// ================= full physics (sim/engagePhysics.js): the engine default =================
{ const t0 = now(), run = (id, seed, slice) => { const w = engWorldRaw(id, seed, { snapEvery: Infinity }); if (slice === Infinity) engStep(w, w.scenario.durationS + 1); else while (!w.outcome) engStep(w, slice); return w; };
  const sig = w => JSON.stringify([w.events, w.outcome, w.t]);
  const w0 = engWorldRaw('datum', 1, { snapEvery: Infinity });
  ok('full physics: the engine default uses the geo-aware transmission-loss provider', w0.physics === 'full' && w0.provider.name === 'geo' && typeof w0.provider.getAt === 'function');
  let same = 0, n = 0; const bad = [], outs = [];
  for (const [id, seed] of [['convoy', 1], ['datum', 2]]) {
    const refW = run(id, seed, Infinity), ref = sig(refW); outs.push(`${id}/${seed}: ${refW.outcome.winner} (${refW.outcome.cause}) at ${(refW.t / 60).toFixed(0)} min`);
    for (const sl of [1, 10, 60]) { n++; if (sig(run(id, seed, sl)) === ref) same++; else bad.push(`${id}/${seed}/${sl}s`); }
  }
  ok('full physics: 1 s, 10 s, 60 s and one-shot stepping give identical events and outcomes (convoy and datum)', same === n, `${same}/${n} identical${bad.length ? '; differ: ' + bad.join(', ') : ''}; ${outs.join('; ')}`);
  let detected = 0; const rows = [];
  for (const id of ['barrier', 'twoSubs']) { const r = engRunRaw(id, 1); if (r.stats.blue.firstContactT !== null) detected++; rows.push(`${id}: ${r.outcome.winner} at ${(r.endTime / 60).toFixed(0)} min, ${r.runtimeMs.toFixed(0)} ms`); }
  ok('full physics: every other built-in runs to an outcome', rows.length === 2, rows.join('; '));
  const w = engWorldRaw('convoy', 1, { snapEvery: Infinity }); w.env.layerLossDB = 500;
  const sub = { id: 's', cls: 'submarineDiesel', speed: 5 * 0.5144, course: 0, radiatedDB: 120, tsDB: 10 }, esc = { cls: 'frigate', speed: 10 * 0.5144, course: 0 };
  const deep = esPairSE(w, esc, ENG_SENSORS.hull, 6, 0, 0, { ...sub, x: 0, y: 3000, z: 150 }, 'active');
  ok('full physics: the fast model\'s crude layer penalty is off (the field contains the layer)', deep && deep.se > -100, deep ? deep.se.toFixed(1) : 'null');
  ok('full physics: whole section within 6 min', now() - t0 < 360000, `${((now() - t0) / 1000).toFixed(0)} s, ${w.provider.stats.fields} fields computed in this process`); }
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
