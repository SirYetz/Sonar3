import { runLab, summariseRuns, cleanAction, LAB_LIMITS, SWEEP_PARAMS, sweepValues, labVariant, defaultLab } from '../src/sim/labrun.js';
import { cleanEvasion, ruleOrder, applyEvasion, EVASION_DEFAULT } from '../src/sim/evasion.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); c ? pass++ : fail++; };
const area = { sizeM: 120 * 1852, terrain: { type: 'flat', depth: 3000 } };
const KN = 1852 / 3600;
const plats = () => [{ id: 'own', name: 'Own ship', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0 }, { id: 'tgt1', name: 'C1', side: 'red', kind: 'submarine', x: 6000, y: 0, z: 100, course: 90, speed: 10 * KN }];
const script = [{ t: 0, kind: 'torp', from: 'own', bearing: 90, pattern: 'snake' }];
// cleaning
ok('cleanAction accepts good actions and rejects junk', cleanAction({ t: 5, kind: 'torp', from: 'own', bearing: 450 }).bearing === 90 && cleanAction({ t: -1, kind: 'torp', from: 'own', bearing: 0 }) === null && cleanAction({ t: 0, kind: 'nuke', from: 'own' }) === null && cleanAction({ t: 0, kind: 'decoy', from: 'own', TS: 999 }).TS === 60 && cleanAction({ t: 0, kind: 'torp', from: '', bearing: 0 }) === null);
ok('cleanEvasion clamps, defaults and rejects unknown rule names', (() => { const e = cleanEvasion({ name: 'bogus', kn: 500, offDeg: 'x', auto: 1 }); return e.name === 'none' && e.kn === 60 && e.offDeg === EVASION_DEFAULT.offDeg && e.auto === true; })());
// rules
const pl = { x: 0, y: 1000, course: 90, speed: 3, side: 'red' }, q = { x: 0, y: 0 };
ok('turn rule = 45 degrees off the tail on the nearer side', Math.abs(ruleOrder({ ...EVASION_DEFAULT, name: 'turn', kn: 12 }, pl, q, undefined, 0).course - 45) < 1e-9);
const zz = { ...EVASION_DEFAULT, name: 'zigzag', legSec: 60 }, rec = { t0: 0 };
const c0 = ruleOrder(zz, pl, q, rec, 10).course, c1 = ruleOrder(zz, pl, q, rec, 70).course, c2 = ruleOrder(zz, pl, q, rec, 130).course;
ok('zigzag alternates sides each leg and returns', Math.abs(c0 - 45) < 1e-9 && Math.abs(c1 - 315) < 1e-9 && Math.abs(c2 - 45) < 1e-9, [c0, c1, c2].join(','));
ok('none rule gives no order', ruleOrder(EVASION_DEFAULT, pl, q, undefined, 0) === null);
{ const P = [{ id: 'a', name: 'A', side: 'red', x: 0, y: 1000, course: 90, speed: 3, waypoints: [{ x: 1, y: 2 }] }], T = [{ id: 't1', side: 'blue', status: 'homing', targetId: 'a', x: 0, y: 0 }], ev = [], evading = {}, dec = [];
  applyEvasion({ rule: { ...EVASION_DEFAULT, name: 'turn', auto: true }, platforms: P, torps: T, decoys: dec, evading, t: 5, deploy: (p, a) => { dec.push({ fromId: p.id, t0: 5 }); return true; }, events: ev });
  ok('applyEvasion turns the ship, clears its waypoints, logs once, and drops one automatic decoy', P[0].course !== 90 && P[0].waypoints.length === 0 && ev.length === 1 && dec.length === 1);
  applyEvasion({ rule: { ...EVASION_DEFAULT, name: 'turn', auto: true }, platforms: P, torps: T, decoys: dec, evading, t: 8, deploy: () => { dec.push({}); return true; }, events: ev }); ok('no repeat order inside 10 s and no second decoy inside 2 minutes', ev.length === 1 && dec.length === 1); }
// runs
const spec = { platforms: plats(), area, script, evasion: { name: 'none' }, seed: 3, tEnd: 1800 };
const a = runLab(spec), b = runLab(spec);
ok('a run does not modify the platforms passed in', spec.platforms[1].x === 6000 && spec.platforms[0].speed === 0);
ok('same spec and seed give an identical outcome and event list', JSON.stringify(a.outcome) === JSON.stringify(b.outcome) && JSON.stringify(a.events) === JSON.stringify(b.events));
ok('a 10 kn submarine 3.2 nm off the bow is hit with no evasion', a.outcome.hit && a.outcome.tHit > 200 && a.outcome.launched === 1, JSON.stringify(a.outcome));
ok('run stops when the torpedo is finished (not at tEnd)', a.tEnd < 1800, String(a.tEnd));
const ev = runLab({ ...spec, evasion: { name: 'turn', kn: 25 } });
ok('with evasion on, the ship is ordered to run and the event is logged', ev.events.some(e => /evading t1/.test(e.ev)), JSON.stringify(ev.events.map(e => e.ev)));
const dd = runLab({ ...spec, evasion: { name: 'turn', kn: 25, auto: true } }); ok('automatic decoy is dropped in a run', dd.outcome.decoysDropped >= 1, JSON.stringify(dd.outcome));
const miss = runLab({ ...spec, platforms: [plats()[0], { ...plats()[1], x: 100000, y: 100000 }], tEnd: 1200 }); ok('a torpedo with nothing to find is not a hit and the run ends when it expires or at tEnd', !miss.outcome.hit && miss.outcome.launched === 1);
const gone = runLab({ ...spec, script: [{ t: 0, kind: 'torp', from: 'nobody', bearing: 0 }] }); ok('script action for a missing platform is skipped with a log line', gone.outcome.launched === 0 && gone.events.some(e => /skipped/.test(e.ev)));
const late = runLab({ ...spec, script: [{ t: 120, kind: 'torp', from: 'own', bearing: 90, pattern: 'snake' }] }); ok('a launch scheduled at 120 s happens at 120 s', late.torps[0] && late.torps[0].t0 === 120, late.torps[0] && String(late.torps[0].t0));
ok('tEnd is clamped to the limit', runLab({ ...spec, tEnd: 1e9, script: [] }).tEnd <= LAB_LIMITS.tEnd[1] + 1);
// many seeds
const outs = []; for (let s = 1; s <= 8; s++) outs.push(runLab({ ...spec, seed: s, evasion: { name: 'turn', kn: 25 } }).outcome);
const sm = summariseRuns(outs); ok('summary: 8 runs, rates in [0,1], mean time to hit only when there are hits', sm.runs === 8 && sm.hitRate >= 0 && sm.hitRate <= 1 && (sm.hitRate === 0 ? sm.meanTimeToHit === null : sm.meanTimeToHit > 0), JSON.stringify(sm));
ok('summary ignores runs with no launch', summariseRuns([{ launched: 0 }, { launched: 1, hit: true, tHit: 100, decoyed: 0, gaveUp: 0, decoysDropped: 0 }]).hitRate === 1);
// ---- sweeps
ok('sweepValues: n evenly spaced whole numbers, inclusive, n clamped to 2..9', JSON.stringify(sweepValues(10, 30, 5)) === '[10,15,20,25,30]' && sweepValues(0, 10, 1).length === 2 && sweepValues(0, 10, 99).length === 9);
{ const lab = { ...defaultLab(), evasion: { ...EVASION_DEFAULT, name: 'turn' }, script: [{ t: 0, kind: 'torp', from: 'own', bearing: 0, pattern: 'snake' }, { t: 5, kind: 'decoy', from: 'tgt1', TS: 30, life: 600 }] };
  const v = labVariant(lab, 'evasion.kn', 999); ok('labVariant sets and re-cleans the swept value without touching the original', v.evasion.kn === 60 && lab.evasion.kn === 25 && v.script !== lab.script);
  const d = labVariant(lab, 'decoy.TS', 40); ok('decoy sweeps also override the scripted decoy drops', d.decoy.TS === 40 && d.script[1].TS === 40 && d.script[0].kind === 'torp' && lab.script[1].TS === 30);
  ok('unknown sweep key gives null', labVariant(lab, 'evasion.name', 1) === null && labVariant(lab, '__proto__.x', 1) === null);
  ok('every sweep parameter has a label, unit and a sane range', Object.values(SWEEP_PARAMS).every(d => d.label && d.unit && d.lo < d.hi));
  const base = { platforms: plats(), area, script, seed: 3, tEnd: 1800 };
  const auto = runLab({ ...base, evasion: { name: 'turn', kn: 25, auto: true }, decoy: { TS: 44, life: 222 } }); ok('automatic decoys use the lab decoy settings', auto.decoys.length >= 1 && auto.decoys.every(d => d.TS === 44 && d.life === 222), JSON.stringify(auto.decoys.map(d => [d.TS, d.life])));
  const rows = [10, 25, 40].map(kn => summariseRuns([1, 2, 3, 4].map(sd => runLab({ ...base, seed: sd, evasion: { name: 'turn', kn } }).outcome)));
  ok('a sweep over evasion speed is repeatable', JSON.stringify(rows) === JSON.stringify([10, 25, 40].map(kn => summariseRuns([1, 2, 3, 4].map(sd => runLab({ ...base, seed: sd, evasion: { name: 'turn', kn } }).outcome)))));
  ok('hit rate does not rise when a 10 kn submarine runs at 40 kn instead of 10 kn', rows[2].hitRate <= rows[0].hitRate, JSON.stringify(rows.map(r => r.hitRate))); }
// ---- auto-decoy settings
{ const base = { platforms: plats(), area, script: [{ t: 0, kind: 'torp', from: 'own', bearing: 90, pattern: 'snake' }], evasion: { name: 'turn', kn: 25, auto: true }, seed: 3, tEnd: 1800 };
  const weak = runLab({ ...base, decoy: { TS: 0, life: 600 } }), strong = runLab({ ...base, decoy: { TS: 60, life: 3600 } });
  ok('automatic decoys use the lab decoy settings (strength and life), not the built-in defaults', weak.decoys.length >= 1 && weak.decoys[0].TS === 0 && strong.decoys[0].TS === 60 && strong.decoys[0].life === 3600, JSON.stringify([weak.decoys[0], strong.decoys[0]])); }
// ---- v72: new manoeuvres, 95 % bounds, comparison ----
{ const { labWilson, labRankCompare, labWithEvasion, labCleanCompare, labCompareDefault, cleanLab, LAB_COMPARE_MAX } = await import('../src/sim/labrun.js');
  const pl2 = { x: 0, y: 1000, course: 100, speed: 3, side: 'red' }, q2 = { x: 0, y: 0 };
  const tw = ruleOrder({ ...EVASION_DEFAULT, name: 'toward', kn: 20, offDeg: 30 }, pl2, q2, undefined, 0);
  ok('turn toward: bow on the torpedo (bearing 180), offDeg off it on the side nearer the present course (100 -> 150)', tw && Math.abs(tw.course - 150) < 1e-9 && Math.abs(tw.speed - 20 * KN) < 1e-9, JSON.stringify(tw));
  const sd = { ...EVASION_DEFAULT, name: 'sprintDrift', kn: 25, driftKn: 4, legSec: 120 }, r0 = { t0: 0 };
  const s0 = ruleOrder(sd, pl2, q2, r0, 30), s1 = ruleOrder(sd, pl2, q2, r0, 150), s2 = ruleOrder(sd, pl2, q2, r0, 250);
  ok('sprint and drift: away from the torpedo, alternating 25 kn and 4 kn legs', Math.abs(s0.speed - 25 * KN) < 1e-9 && Math.abs(s1.speed - 4 * KN) < 1e-9 && Math.abs(s2.speed - 25 * KN) < 1e-9 && s0.course === s1.course, [s0.speed, s1.speed, s2.speed].map(v => (v / KN).toFixed(1)).join(','));
  ok('cleanEvasion keeps the new rules and clamps drift speed', cleanEvasion({ name: 'sprintDrift', driftKn: 99 }).driftKn === 15 && cleanEvasion({ name: 'toward' }).name === 'toward');
  const w = labWilson(5, 20);
  ok('Wilson 95 % bounds: 5 of 20 -> 11.2-46.9 %; 0 of 20 starts at 0; n = 0 is [0, 1]', Math.abs(w.lo - 0.1119) < 0.001 && Math.abs(w.hi - 0.4687) < 0.001 && labWilson(0, 20).lo === 0 && labWilson(0, 20).hi > 0.15 && labWilson(0, 0).hi === 1, JSON.stringify(w));
  const S = (k, n, t) => ({ hitRate: k / n, hitCI: labWilson(k, n), meanTimeToHit: t });
  const R = labRankCompare([{ ev: 'a', sm: S(18, 20, 300) }, { ev: 'b', sm: S(3, 20, 500) }, { ev: 'c', sm: S(6, 20, 400) }]);
  ok('rank: lowest hit rate is best; wholly-above bounds are clearly worse; overlapping bounds are not separated', R[1].verdict === 'best' && R[0].verdict === 'worse' && R[2].verdict === 'similar', R.map(r => r.verdict).join(','));
  ok('rank: a tie on hit rate goes to the later mean time to hit', labRankCompare([{ sm: S(4, 20, 300) }, { sm: S(4, 20, 600) }])[1].verdict === 'best');
  ok('comparison list: defaults (none, turn, zig-zag, toward), capped, junk cleaned', labCompareDefault().map(e => e.name).join() === 'none,turn,zigzag,toward' && labCleanCompare(Array(9).fill({ name: 'turn' })).length === LAB_COMPARE_MAX && labCleanCompare('x').length === 4);
  ok('saved lab keeps the comparison', cleanLab({ compare: [{ name: 'sprintDrift', kn: 30 }] }).lab.compare[0].name === 'sprintDrift' && cleanLab({}).lab.compare.length === 4);
  // a real comparison: the same seeds for every manoeuvre, deterministic, evasion changes the outcome
  const base = { seeker: undefined, decoy: undefined, script, seeds: 8, tEnd: 1800, evasion: { name: 'none' }, compare: labCompareDefault() };
  const runAll = () => base.compare.map(ev => { const lab = labWithEvasion(base, ev), outs = []; for (let seed = 1; seed <= lab.seeds; seed++) outs.push(runLab({ platforms: plats(), area, script: lab.script, evasion: lab.evasion, seed, tEnd: lab.tEnd }).outcome); return { ev, sm: summariseRuns(outs) }; });
  const A = runAll(), B = runAll();
  ok('comparison is repeatable (same seeds, same results)', JSON.stringify(A.map(r => r.sm)) === JSON.stringify(B.map(r => r.sm)));
  ok('comparison: the manoeuvres give different outcomes (evasion changes the hit count or time)', new Set(A.map(r => `${r.sm.hits}|${r.sm.meanTimeToHit}`)).size > 1, A.map(r => `${r.ev.name}:${r.sm.hits}/${r.sm.withLaunch}`).join(' '));
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
