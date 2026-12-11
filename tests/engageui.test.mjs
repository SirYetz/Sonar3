// Engagement playback helpers (src/ui/engageui.js): event filters and key events, summary and 'What decided it' text, jump = re-simulation from
// T+0, batch rows = replays, the shared job functions, the engage worker bundle (dist/engage-worker.js: run `node build.mjs` first), scenario
// file section, camera boxes and the recorded demonstration seeds (they must keep telling the story they were chosen for).
import fs from 'node:fs';
import vm from 'node:vm';
import { euRecorder, euSimulateTo, euRunSeed, euBatchSummary, euFilterEvents, euIsKey, euKeyKind, euSummary, euFacts, euDecided, euStoryFacts, euCleanSection, euDefaultSection,
  euScenarioOf, euFinal, euPlayJob, euBatchJob, euFollowBox, euWholeBox, euEventText, euClock, euEnvText, EU_SLICE_S, EU_BRIEFS, EU_DEFAULT_SEED } from '../src/ui/engageui.js';
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { ENGAGE_DEMOS } from '../src/ui/demos.js';
import { ENG_SCENARIO_IDS, engBuiltinScenarios, engValidateScenario } from '../src/sim/engageScenarios.js';
import { serializeScenario, parseScenario, SCENARIO_VERSION } from '../src/ui/scenario.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const full = (id, seed) => fullP(id, seed, 'full');
const fullP = (id, seed, physics) => { const R = euRecorder(id, seed, physics); while (!R.done) R.step(50); return R; };
const J = o => JSON.stringify(o);
const DS = id => ENGAGE_DEMOS.find(d => d.id === id).seed;

// ---- demonstration seeds (recorded in ui/demos.js): each still tells its story ----
const NEED = {
  convoy: ['sau', 'helo', 'buoys', 'possible', 'classified', 'lost', 'regained', 'redFired', 'blueFired', 'evaded', 'decoys', 'outcome'],
  barrier: ['sau', 'helo', 'buoys', 'classified', 'lost', 'regained', 'redFired', 'blueFired', 'evaded', 'outcome'],
  datum: ['sau', 'helo', 'buoys', 'classified', 'lost', 'redFired', 'blueFired', 'outcome'],
  twoSubs: ['sau', 'helo', 'buoys', 'classified', 'lost', 'regained', 'redFired', 'blueFired'],   // v89: a draw (HVU unharmed, one submarine at large)
};
const runs = {};
ok('a demonstration seed is recorded for every built-in engagement', ENG_SCENARIO_IDS.every(id => ENGAGE_DEMOS.some(d => d.id === id && Number.isInteger(d.seed) && d.line && d.story)), J(ENGAGE_DEMOS.map(d => [d.id, d.seed])));
for (const d of ENGAGE_DEMOS) {
  const R = full(d.id, d.seed); runs[d.id] = R;
  const sf = euStoryFacts(R.events, R.world.outcome), miss = NEED[d.id].filter(k => !sf[k]);
  ok(`demo ${d.id} seed ${d.seed} tells the whole story`, miss.length === 0, `missing: ${miss.join(', ') || 'none'}; ${R.world.outcome.winner} ${R.world.outcome.cause} at ${euClock(R.world.t)}`);
}
ok('demo outcomes as described (full physics, v89 seeds): convoy blue, barrier blue, datum red, two submarines a draw with the HVU unharmed and Submarine A killed', runs.convoy.world.outcome.winner === 'blue' && runs.barrier.world.outcome.winner === 'blue' && runs.datum.world.outcome.winner === 'red' && runs.twoSubs.world.outcome.winner === 'draw' && /HVU transited unharmed/.test(runs.twoSubs.world.outcome.cause) && runs.twoSubs.events.some(e => /Submarine A KILLED/.test(e.text || '')));
ok('every built-in has a briefing paragraph', ENG_SCENARIO_IDS.every(id => (EU_BRIEFS[id] || '').length > 150));

// ---- jump = re-simulate deterministically from T+0 ----
{ const R = runs.convoy, n = R.frames.length;
  ok('recorder: one frame per 10 s slice, last frame at the outcome', R.frames.every((f, i) => i === n - 1 || Math.abs(f.t - i * EU_SLICE_S) < 1e-6) && R.frames[n - 1].t === R.world.t, `${n} frames`);
  const ts = [0, 1234, 3600, 5995, R.world.t - 5, R.world.t + 500];
  ok('jump: re-simulating from the start to any time gives exactly the recorded frame', ts.every(t => J(euSimulateTo('convoy', DS('convoy'), t)) === J(R.frames[Math.min(n - 1, Math.floor(t / EU_SLICE_S))])));
  ok('frames carry event counts that never decrease and match the log', R.frames.every((f, i) => i === 0 || f.ev >= R.frames[i - 1].ev) && R.frames[n - 1].ev === R.events.length && R.events.slice(0, R.frames[200].ev).every(e => e.t <= R.frames[200].t + 1e-6));
  ok('frames carry buoy age, the HVU zig-zag plan and both pictures', R.frames.some(f => f.buoys.length && f.buoys.every(b => b.age >= 0 && b.life > 0)) && R.frames[5].hvuWp && R.frames[5].hvuWp.length >= 2 && R.frames.every(f => Array.isArray(f.blue) && Array.isArray(f.red))); }

// ---- batch rows are the replays ----
// (v60 speed: the full-physics row is the demo seed, whose fields are already computed; seeds 3, 9 and 30 use the fast acoustics, row and replay alike)
{ const rows = [euRunSeed('convoy', DS('convoy')), ...[3, 9, 30].map(s => euRunSeed('convoy', s, 'fast'))];
  ok('a batch row has the same outcome and end time as the replay of that seed', rows.every(r => { const R = r.physics === 'full' ? runs.convoy : fullP('convoy', r.seed, r.physics); return R.world.outcome.winner === r.winner && R.world.t === r.endTime && R.world.outcome.cause === r.cause && R.world.physics === r.physics; }) && rows[0].physics === 'full', J(rows.map(r => [r.seed, r.physics, r.winner, r.endTime])));
  const S = euBatchSummary([...rows, { seed: 99, winner: 'draw', cause: 'the HVU transited unharmed', endTime: 18000 }], 18000, 1800);
  ok('batch summary: rates sum to one, seeds listed per outcome, histogram counts every run', Math.abs(S.rates.blue + S.rates.red + S.rates.draw - 1) < 1e-12 && S.seeds.draw.includes(99) && S.hist.reduce((a, b) => a + b.blue + b.red + b.draw, 0) === rows.length + 1 && S.hist.length === 10 && S.hist[9].draw === 1 + rows.filter(r => r.winner === 'draw' && r.endTime > 16200).length); }

// ---- the shared job functions (page fallback path) give the recorder's frames ----
{ const out = [], ctl = { budgetMs: 3, yield: () => Promise.resolve(), cancelled: () => false };
  await euPlayJob({ id: 1, scenario: engBuiltinScenarios().datum, seed: DS('datum') }, m => out.push(structuredClone(m)), ctl);
  const frames = out.filter(m => m.type === 'chunk').flatMap(m => m.frames), events = out.filter(m => m.type === 'chunk').flatMap(m => m.events), last = out[out.length - 1];
  ok('play job: chunks concatenate to the recorder frames and events, final result last', out[0].type === 'started' && J(frames) === J(runs.datum.frames) && J(events) === J(runs.datum.events) && last.done && last.final.outcome.winner === 'red', `${out.length} messages`);
  const bseeds = [DS('datum'), 5], bo = []; await euBatchJob({ id: 2, scenario: 'datum', seeds: bseeds, physics: 'full' }, m => bo.push(m), ctl);
  const done = bo.find(m => m.type === 'batchDone');
  ok('batch job: one progress per seed and rows equal euRunSeed', bo.filter(m => m.type === 'progress').length === 2 && done && done.runs.every(r => r.physics === 'full') && done.runs.map(r => r.winner + r.endTime).join() === bseeds.map(s => { const r = euRunSeed('datum', s); return r.winner + r.endTime; }).join());
  let n = 0; const cancelOut = []; await euBatchJob({ id: 3, scenario: 'convoy', seeds: [1, 2, 3] }, m => cancelOut.push(m), { budgetMs: 2, yield: () => Promise.resolve(), cancelled: () => ++n > 3 });
  ok('batch job: cancel stops it without a result', !cancelOut.some(m => m.type === 'batchDone')); }

// ---- engage worker bundle: tests/engageui2.test.mjs (v60 split) ----

// ---- events: filters and key events ----
{ const ev = runs.convoy.events;
  const b = euFilterEvents(ev, { blue: true, red: false, umpire: false }), k = euFilterEvents(ev, { keyOnly: true });
  ok('filter by side keeps only that side, plus public umpire events', b.length > 0 && b.every(e => e.side === 'blue' || (e.side === 'umpire' && ['start', 'hit', 'kill', 'outcome'].includes(e.kind))) && euFilterEvents(ev, {}).length === ev.length);
  ok('kills and the outcome show with the umpire filter off; truth events do not', b.some(e => e.kind === 'outcome') && !b.some(e => e.side === 'umpire' && (e.kind === 'intercept' || e.kind === 'weapon' || e.kind === 'script')));
  ok('key-events filter keeps only key events and drops the intercept chatter', k.length > 8 && k.length < ev.length / 2 && k.every(euIsKey) && !k.some(e => e.kind === 'intercept'), `${k.length} of ${ev.length}`);
  const kinds = new Set(k.map(euKeyKind));
  ok('key events of the convoy demo include classification, SAU, helo launch, buoys, weapons, alarm, kill, outcome, loss and regain', ['class', 'sau', 'helo', 'buoy', 'weapon', 'alarm', 'kill', 'outcome', 'lost', 'regain'].every(x => kinds.has(x)), [...kinds].join(','));
  // v73b: the two-submarine demo (seed 36) has no damaging hit; fast seed 2 of the same built-in has one
  ok('key events include a damaging hit (twoSubs seed 2, fast acoustics)', fullP('twoSubs', 2, 'fast').events.filter(euIsKey).some(e => euKeyKind(e) === 'hit'));
  ok('event text loses its engine stamp', euEventText({ text: 'T+01:37 Submarine fires' }) === 'Submarine fires'); }

// ---- summary and 'What decided it' ----
const bad = s => /NaN|undefined|null|Infinity|\[object/.test(s);
{ const S = euSummary(runs.convoy.events, euFinal(runs.convoy));
  ok('summary (blue win): headline, cause, time and statistics', S.head === 'BLUE WINS' && S.cause === 'submarine killed' && /^T\+02:08:\d\d$/.test(S.time) && S.rows.length >= 10 && S.rows.every(([a, v]) => a && v && !bad(v)), J(S.rows));
  ok('decided (blue win) names the killer, the torpedo datum, the regains and the force kept afloat (v89: seed 17, Helo 2 kills at the second torpedo datum)', /^Submarine was killed at T\+02:08 \(Submarine killed by lightweight torpedo t3 from Helo 2\)/.test(S.decided) && /the torpedo datum told the escorts where to look/.test(S.decided) && /lost 4 times and regained 5 times/.test(S.decided) && /1 of them dropped by helicopter/.test(S.decided) && /got 2 torpedoes away; \d+ evasion orders and 5 decoys kept the force afloat/.test(S.decided) && !bad(S.decided), S.decided);
  const D = euSummary(runs.datum.events, euFinal(runs.datum));
  ok('decided (red win) names the sinking, the salvo and blue\'s picture of that submarine at the time', D.head === 'RED WINS' && /^Escort 1 was sunk by a heavyweight torpedo/.test(D.decided) && /first fired at T\+00:52 \(counter-fire at a prosecuting escort\); it fired 1 torpedo in all/.test(D.decided) && /At that first salvo blue already held that submarine as POSSUB HIGH/.test(D.decided) && /decoys did not defeat the attack/.test(D.decided) && !/HVU/.test(D.decided) && !bad(D.decided), D.decided);
  const draw = fullP('convoy', 10, 'fast'), W = euSummary(draw.events, euFinal(draw));
  ok('decided (draw) says time ran out and whether the submarine fired', W.head === 'DRAW' && /Time ran out/.test(W.decided) && /never reached a firing position|fired \d+ torpedo/.test(W.decided) && !bad(W.decided), W.decided);
  ok('summary needs an outcome', euSummary([], { outcome: null }) === null);
  const F = euFacts(runs.convoy.events, runs.convoy.world.outcome, runs.convoy.world.stats);
  ok('facts trace to events: salvo count, blue shots, decoys', F.redTorps === runs.convoy.world.stats.red.fired && F.blueShots.length === runs.convoy.world.stats.blue.fired && F.decoys.blue === runs.convoy.world.stats.blue.decoys, J([F.redTorps, F.blueShots.length, F.decoys]));
  ok('every demo summary is free of NaN / undefined', ENGAGE_DEMOS.every(d => { const s = euSummary(runs[d.id].events, euFinal(runs[d.id])); return s && !bad(s.decided) && s.rows.every(r => !bad(r[1])); })); }

// ---- scenario file section ----
{ const d = euDefaultSection();
  ok('default section: convoy, its demo seed, follow on, truth off, umpire log off', d.id === 'convoy' && d.seed === ENGAGE_DEMOS[0].seed && EU_DEFAULT_SEED === DS('convoy') && d.view.follow && !d.view.truth && d.view.umpire === false);
  ok('section: the umpire log filter follows Show truth unless set explicitly', euCleanSection({ view: { truth: true } }).engagement.view.umpire === true && euCleanSection({ view: { truth: false } }).engagement.view.umpire === false && euCleanSection({ view: { truth: false, umpire: true } }).engagement.view.umpire === true);
  const h = euCleanSection({ id: 'nukes', seed: -4, view: { truth: 'yes', speed: 9999, follow: false }, custom: { platforms: [] } });
  ok('hostile section: unknown id, bad seed, wrong types and an invalid custom scenario are rejected with warnings', h.engagement.id === 'convoy' && h.engagement.seed === EU_DEFAULT_SEED && h.engagement.view.truth === false && h.engagement.view.speed === 60 && h.engagement.view.follow === false && h.engagement.custom === null && h.warnings.length >= 3, J(h.warnings));
  const cus = engBuiltinScenarios().datum; cus.name = 'My datum'; cus.durationS = 3600;
  const c = euCleanSection({ id: 'custom', custom: cus, seed: 5 });
  ok('custom scenario passes through engValidateScenario and runs', c.engagement.id === 'custom' && c.engagement.custom.name === 'My datum' && full(euScenarioOf(c.engagement), 5).world.outcome);
  ok('not an object: default with a warning', euCleanSection('x').warnings.length === 1 && euCleanSection(null).warnings.length === 0);
  const defaults = { engagement: euDefaultSection(), sonar: { depth: 100 } }, st = { ...defaults, engagement: { ...c.engagement, view: { ...c.engagement.view, truth: true, speed: 300 } } };
  const r = parseScenario(serializeScenario(st, 'eng'), defaults);
  ok(`scenario file v${SCENARIO_VERSION}: engagement section round trip (custom scenario, seed, view)`, SCENARIO_VERSION >= 8 && r.state.engagement.id === 'custom' && r.state.engagement.seed === 5 && r.state.engagement.view.truth === true && r.state.engagement.view.speed === 300 && J(r.state.engagement.custom) === J(c.engagement.custom) && r.warnings.length === 0, J(r.warnings));
  const ph = euCleanSection({ physics: 'fast', batchPhysics: 'full' }), phBad = euCleanSection({ physics: 'quantum', batchPhysics: 3 });
  ok('section: acoustics for playback (default full) and batch (default fast) are validated', d.physics === 'full' && d.batchPhysics === 'fast' && ph.engagement.physics === 'fast' && ph.engagement.batchPhysics === 'full' && phBad.engagement.physics === 'full' && phBad.engagement.batchPhysics === 'fast' && phBad.warnings.length === 2);
  ok('briefing environment line names the water, terrain and fronts', ENG_SCENARIO_IDS.every(id => { const t = euEnvText(engValidateScenario(engBuiltinScenarios()[id]).scenario); return /mixed layer \d+ m/.test(t) && !/NaN|undefined/.test(t); }) && /Boundary-current front/.test(euEnvText(engValidateScenario(engBuiltinScenarios().convoy).scenario)) && /seamount/.test(euEnvText(engValidateScenario(engBuiltinScenarios().datum).scenario)));
  const old = parseScenario(J({ format: 'sonar-tda-scenario', version: 7, state: {} }), defaults);
  ok('a v7 file loads with the default engagement and no warnings', old.state.engagement.id === 'convoy' && old.warnings.length === 0); }

// ---- camera boxes ----
{ const f = runs.convoy.frames[Math.min(600, runs.convoy.frames.length - 1)], b = euFollowBox(f, { truth: true }), hv = f.platforms.find(p => p.role === 'hvu'), sub = f.platforms.find(p => p.side === 'red');
  const inside = p => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  ok('follow box keeps the HVU, the SAU and (with truth) the submarine in view, square and at least 8 nm wide', inside(hv) && (!f.sau || f.sau.ids.every(id => inside(f.platforms.find(p => p.id === id)))) && (!sub || inside(sub)) && Math.abs((b.x1 - b.x0) - (b.y1 - b.y0)) < 1 && b.x1 - b.x0 >= 8 * 1852);
  const w = euWholeBox(runs.convoy.frames); ok('whole-map box contains every platform of the run', runs.convoy.frames.filter((_, i) => i % 6 === 0).every(fr => fr.platforms.every(p => p.x >= w.x0 && p.x <= w.x1 && p.y >= w.y0 && p.y <= w.y1))); }

// ================= review 3 regressions =================
// 4. sonobuoy counts in the summary come from the counter, not from the planned pattern sizes
{ const F = euFacts(runs.datum.events, runs.datum.world.outcome, runs.datum.world.stats), S = euSummary(runs.datum.events, euFinal(runs.datum));
  const fake = [{ t: 0, side: 'blue', kind: 'buoy', text: 'T+00:00 Helo 1 begins laying a sonobuoy pattern of 9 around C1: 6 passive in a 4.0 nm ring, 3 active inside', pattern: 'begin' }, { t: 60, side: 'blue', kind: 'buoy', text: 'T+00:01 Helo 1 sonobuoy pattern abandoned after 2 of 9 (returning to deck)', pattern: 'end', laid: 2 }];
  const F2 = euFacts(fake, { winner: 'draw', cause: 'x', detail: 'y', t: 100 }, { blue: { ...runs.datum.world.stats.blue, buoysLaid: 2 } });
  ok('buoys: the summary reports buoys laid from the counter (a pattern of 9 abandoned after 2 counts 2)', F.buoysLaid === runs.datum.world.stats.blue.buoysLaid && S.rows.find(r => r[0] === 'Sonobuoys laid')[1].startsWith(String(runs.datum.world.stats.blue.buoysLaid)) && F2.buoysLaid === 2 && F2.buoyPatterns === 1 && F2.buoysAbandoned === 1, J([F.buoysLaid, F2.buoysLaid])); }

// 6. 'What decided it' never contradicts the run: tests/engageui2.test.mjs (v60 split)
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
