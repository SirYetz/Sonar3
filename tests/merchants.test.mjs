// v95: neutral merchant traffic in the Engagement: validation, beam rejection and masking, merchant contacts in blue's surface picture,
// umpire statistics, determinism, and no effect at all without traffic.
import { engValidateScenario, engBuiltinScenarios, ENG_SENSORS, ENG_NM } from '../src/sim/engageScenarios.js';
import { engCreateWorld, engStep, runEngagement } from '../src/sim/engage.js';
import { esBeamRejectDB, esMaskDB, esInterferers, esSensorUnits, esPairSE, esHalfBeamDeg, ES_SIDELOBE_DB } from '../src/sim/engageSense.js';
import { isHostileTarget } from '../src/sim/torpfield.js';
import { laneUnits, cleanLane } from '../src/sim/traffic.js';
import { efsScenarioFromState } from '../src/sim/engageFromScenario.js';
let fails = 0, n = 0; const ok = (name, c, d) => { n++; console.log((c ? 'PASS ' : 'FAIL ') + name + (c ? '' : ' :: ' + (d ?? ''))); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o));
const merchant = (id, x, y, course, speedKn, extra = {}) => ({ id, name: 'Merchant ' + id, side: 'neutral', cls: 'merchant', x, y, course, speedKn, ...extra });

// ---- validation ----
{
  const s = clone(engBuiltinScenarios().convoy);
  s.platforms.push(merchant('m1', 0, 10 * ENG_NM, 90, 12, { sensors: ['hull'], weapons: { lwt: 2 }, decoys: 3 }));
  s.platforms.push({ id: 'nsub', name: 'Neutral sub', side: 'neutral', cls: 'submarineDiesel', x: 0, y: 0 });
  const v = engValidateScenario(s), m = v.scenario.platforms.find(p => p.id === 'm1');
  ok('neutral merchant kept, side neutral, role traffic', v.errors.length === 0 && m && m.side === 'neutral' && m.role === 'traffic', JSON.stringify(v.errors));
  ok('neutral traffic carries no sensors, weapons or decoys (warning given)', m.sensors.length === 0 && Object.keys(m.weapons).length === 0 && m.decoys === 0 && v.warnings.some(w => /m1: neutral traffic carries no sensors/.test(w)));
  ok('a neutral submarine is left out with a warning', !v.scenario.platforms.some(p => p.id === 'nsub') && v.warnings.some(w => /nsub: only surface ships can be neutral/.test(w)));
  const s2 = clone(s); s2.platforms.find(p => p.id === 'm1').role = 'hvu'; s2.convoy.hvu = 'm1';
  const v2 = engValidateScenario(s2); ok('a neutral ship is never the HVU (the blue HVU is kept)', v2.scenario.convoy && v2.scenario.convoy.hvu === 'hvu', JSON.stringify(v2.scenario.convoy));
  ok('torpedoes never home on neutral traffic (torpfield)', !isHostileTarget({ kind: 'surface', side: 'neutral' }, 'red') && !isHostileTarget({ kind: 'surface', side: 'neutral' }, 'blue'));
}

// ---- beam rejection and masking ----
{
  const tw = ENG_SENSORS.towed, hull = ENG_SENSORS.hull, buoy = ENG_SENSORS.buoyP;
  ok('half beam from DI: towed (DI 15) about 32 deg, hull (DI 22) about 14 deg', Math.abs(esHalfBeamDeg(tw) - 32) < 1 && Math.abs(esHalfBeamDeg(hull) - 14.3) < 0.5, `${esHalfBeamDeg(tw)} ${esHalfBeamDeg(hull)}`);
  ok('interferer on the target bearing: no rejection', esBeamRejectDB(hull, 0, 45, 45) === 0);
  ok('interferer well off the beam: DI + sidelobe rejection (hull 32 dB)', esBeamRejectDB(hull, 0, 45, 200) === hull.DI + ES_SIDELOBE_DB);
  ok('rejection grows with the offset', esBeamRejectDB(hull, 0, 45, 50) < esBeamRejectDB(hull, 0, 45, 55) && esBeamRejectDB(hull, 0, 45, 55) <= esBeamRejectDB(hull, 0, 45, 70));
  ok('towed array: the mirror bearing about its heading is in the beam (left/right ambiguity)', esBeamRejectDB(tw, 0, 60, 300) === 0 && esBeamRejectDB(hull, 0, 60, 300) === hull.DI + ES_SIDELOBE_DB);
  ok('near-omni buoy (DI 3) rejects at most its DI', esBeamRejectDB(buoy, 0, 0, 180) <= buoy.DI + 1e-9);
  const inter = [{ id: 'a', brg: 45, inr: 10 }, { id: 'b', brg: 200, inr: 10 }];
  const mIn = esMaskDB(hull, 0, 45, inter, 'x'), mOut = esMaskDB(hull, 0, 120, inter, 'x');
  ok('masking: about 10.4 dB with a 10 dB interferer in the beam', Math.abs(mIn - 10.41) < 0.05, mIn);
  ok('masking: small with both interferers outside the beam', mOut < 0.1, mOut);
  ok('a target never masks itself', esMaskDB(hull, 0, 45, inter, 'a') < 0.1);
  ok('no interferers, no masking', esMaskDB(hull, 0, 45, [], 'x') === 0);
}

// ---- a world with traffic near the convoy (fast acoustics) ----
const withTraffic = () => {
  const s = clone(engBuiltinScenarios().convoy);
  // a lane crossing ahead of the convoy, two ships each way, 12-14 kn
  s.platforms.push(merchant('m1', -18 * ENG_NM, 14 * ENG_NM, 90, 12), merchant('m2', -6 * ENG_NM, 14.5 * ENG_NM, 90, 13), merchant('m3', 16 * ENG_NM, 16 * ENG_NM, 270, 14), merchant('m4', 4 * ENG_NM, 15.5 * ENG_NM, 270, 12));
  return s;
};
{
  const S = withTraffic(), W = engCreateWorld(S, 3, { physics: 'fast', snapEvery: Infinity });
  engStep(W, 600);
  const m1 = W.byId.m1;
  ok('merchant steers its course at its speed (10 min at 12 kn: about 2 nm east)', Math.abs((m1.x - -18 * ENG_NM) / ENG_NM - 2) < 0.2 && Math.abs(m1.y - 14 * ENG_NM) < 50, `${(m1.x / ENG_NM).toFixed(2)} ${(m1.y / ENG_NM).toFixed(2)}`);
  // masking at a blue escort's towed array from the traffic
  const u = esSensorUnits(W, 'blue').find(q => q.key === 'towed'), neutral = W.platforms.filter(p => p.side === 'neutral').map(p => ({ id: p.id, x: p.x, y: p.y, z: 0, speed: p.speed, course: p.course, cls: p.cls }));
  const inter = esInterferers(W, u, neutral);
  ok('every merchant within reach is an interferer with a finite level', inter.length === 4 && inter.every(it => Number.isFinite(it.inr)), JSON.stringify(inter.map(it => [it.id, Math.round(it.inr)])));
  // m4 (about 10 nm, off the bow) and m1 (about 18 nm, on the beam) both make 12 kn; m2 sits on the array's forward endfire, where it is deaf
  const I = id => inter.find(it => it.id === id), near = I('m4');
  ok('of two 12 kn merchants clear of endfire, the nearer is the louder interferer', I('m4').inr > I('m1').inr && I('m4').r < I('m1').r, `${I('m4').inr} ${I('m1').inr}`);
  ok('a merchant on the towed array\'s forward endfire is heard much less (endfire loss)', I('m2').inr < I('m4').inr - 5, `${I('m2').inr} ${I('m4').inr}`);
  const onBeam = esMaskDB(u.def, u.plat.course, near.brg, inter, 'none'), offBeam = esMaskDB(u.def, u.plat.course, near.brg + 90, inter.filter(it => Math.abs(((it.brg - near.brg - 90) % 360 + 540) % 360 - 180) > 40), 'none');
  ok('a target on a merchant\'s bearing is masked more than one 90 deg away', onBeam > offBeam && onBeam > 1, `${onBeam.toFixed(1)} ${offBeam.toFixed(1)}`);
  // the mask lowers the pair's signal excess by exactly its value
  const sub = { id: 'sub1', x: u.x + 3000, y: u.y + 3000, z: 120, speed: 2, course: 0, cls: 'submarineDiesel', radiatedDB: 110 };
  const q0 = esPairSE(W, u.plat, u.def, u.zs, u.x, u.y, sub, 'passive'), q1 = esPairSE(W, u.plat, u.def, u.zs, u.x, u.y, sub, 'passive', 6);
  ok('signal excess falls by the masking (6 dB)', q0 && q1 && Math.abs(q0.se - q1.se - 6) < 1e-9, `${q0 && q0.se} ${q1 && q1.se}`);
}
{
  const S = withTraffic(), r1 = runEngagement(S, 7, { physics: 'fast', keepWorld: true }), r2 = runEngagement(S, 7, { physics: 'fast' });
  ok('same scenario and seed with traffic: identical events and outcome', r1.events.length === r2.events.length && r1.events.every((e, i) => e.text === r2.events[i].text) && r1.outcome.winner === r2.outcome.winner);
  const W = r1.world, merchEv = r1.events.filter(e => e.side === 'blue' && /classified MERCHANT/.test(e.text));
  ok('blue classifies merchants (MERCHANT events)', merchEv.length >= 1, merchEv.length);
  const surf = W.pictures.blue.surface || [], cont = W.pictures.blue.contacts;
  ok('classified merchants live only in blue\'s surface picture', cont.every(c => c.cls !== 'merchant' && c.state !== 'surface') && [...surf].every(c => c.state === 'surface' && c.cls === 'merchant'));
  ok('no submarine-picture contact carries a merchant signature', cont.every(c => c.hint !== 'merchant'));
  const firstReal = r1.events.find(e => e.side === 'blue' && e.kind === 'contact' && W.pictures.blue.contacts.concat(surf).some(c => c.id === (e.contact) && W.byId[c.truthId] && W.byId[c.truthId].side === 'red'));
  ok('umpire first-contact statistic ignores merchant contacts', W.stats.blue.firstContactT === null || !firstReal || W.stats.blue.firstContactT <= firstReal.t);
  ok('no blue torpedo is fired at a merchant (umpire record)', (W.umpireShots || []).filter(sh => sh.side === 'blue').every(sh => !(W.byId[sh.truthId] && W.byId[sh.truthId].side === 'neutral')), JSON.stringify((W.umpireShots || []).filter(sh => sh.side === 'blue')));
  const fr = W.snapshots[W.snapshots.length - 1];
  ok('frames carry the merchants (side neutral) for the plot', fr.platforms.filter(p => p.side === 'neutral').length === 4);
}
{
  // without traffic nothing changes: a scenario with merchants placed far outside every sensor's reach (300 nm) matches the plain run
  const plain = runEngagement('convoy', 5, { physics: 'fast' }), s = clone(engBuiltinScenarios().convoy);
  s.platforms.push(merchant('far', 300 * ENG_NM, 300 * ENG_NM, 0, 0));
  const far = runEngagement(s, 5, { physics: 'fast' });
  ok('traffic far beyond reach changes nothing (same events and outcome)', plain.events.length === far.events.length - 0 && plain.events.every((e, i) => e.text.replace(/\d+ blue and/, '') === far.events[i].text.replace(/\d+ blue and/, '')) && plain.outcome.winner === far.outcome.winner, `${plain.events.length} ${far.events.length}`);
}

// ---- shipping lanes (sim/traffic.js) ----
{
  const base = [{ id: 'p1', name: 'Surface ship 1', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0 }];
  const R = laneUnits(base, { name: 'Lane A', headingDeg: 90, offsetNm: 10, n: 4, spacingNm: 6, speedKn: 12 });
  ok('lane: 4 neutral merchants, named Lane A 1-4, course 090', R.placed === 4 && R.units.every((p, k) => p.side === 'neutral' && p.cls === 'merchant' && p.kind === 'surface' && p.name === `Lane A ${k + 1}` && p.course === 90 && p.lane === 'Lane A'));
  ok('lane: offset 10 nm to the right of 090 puts it 10 nm south of the centre', R.units.every(p => Math.abs(p.y / ENG_NM + 10) < 0.01), R.units.map(p => (p.y / ENG_NM).toFixed(2)).join());
  const xs = R.units.map(p => p.x / ENG_NM); ok('lane: ships spaced about 6 nm along it (+-15 %), in order', xs.every((x, i) => i === 0 || (x - xs[i - 1] > 4.2 && x - xs[i - 1] < 7.8)), xs.map(v => v.toFixed(1)).join());
  ok('lane: speeds within 1 kn of 12, as orders', R.units.every(p => Math.abs(p.speed / 0.514444 - 12) <= 1 + 1e-9 && p.order.speed === p.speed && p.order.course === p.course));
  ok('lane: unique ids', new Set(base.concat(R.units).map(p => p.id)).size === 5);
  const R2 = laneUnits(base, { name: 'B', headingDeg: 0, offsetNm: 0, n: 4, spacingNm: 5, speedKn: 10, twoWay: true });
  ok('two-way lane: alternate ships on the reciprocal, 1 nm apart across the lane', R2.units.map(p => p.course).join() === '0,180,0,180' && Math.abs(R2.units[0].x - R2.units[1].x - ENG_NM) < 1, R2.units.map(p => [p.course, Math.round(p.x)]).join(' '));
  const again = laneUnits(base, { name: 'B', headingDeg: 0, offsetNm: 0, n: 4, spacingNm: 5, speedKn: 10, twoWay: true });
  ok('lane: the same settings give the same ships', JSON.stringify(again.units) === JSON.stringify(R2.units));
  const big = Array.from({ length: 62 }, (_, i) => ({ id: 'q' + i, name: 'U' + i, side: 'blue', kind: 'surface', x: 0, y: 0 }));
  const R3 = laneUnits(big, { name: 'C', n: 8 }); ok('lane: stops at the 64-unit limit', R3.placed === 2 && R3.wanted === 8);
  const L = cleanLane({ name: '', headingDeg: -90, n: 99, spacingNm: 0, speedKn: 40 }); ok('lane settings clamped', L.name === 'Lane' && L.headingDeg === 270 && L.n === 12 && L.spacingNm === 1 && L.speedKn === 20, JSON.stringify(L));
  const R4 = laneUnits(base, { name: 'Far', offsetNm: 90, n: 2 }, 40 * ENG_NM); ok('lane: ships starting outside the map box are counted', R4.outside === 2);
  // Play it out takes them as neutral traffic
  const st = { platforms: [{ id: 'esc', name: 'Escort', side: 'blue', kind: 'surface', cls: 'frigate', x: 0, y: 0, z: 0, course: 0, speed: 6 }, { id: 'ss', name: 'Sub', side: 'red', kind: 'submarine', x: 0, y: 30000, z: 100, course: 180, speed: 2 }, ...R.units], noise: { wind: 6, shipping: 0.5 } };
  const E = efsScenarioFromState(st), v = engValidateScenario(E.scenario);
  ok('Play it out: lane ships become neutral traffic with their course and speed', v.errors.length === 0 && v.scenario.platforms.filter(p => p.side === 'neutral').length === 4 && v.scenario.platforms.filter(p => p.side === 'neutral').every(p => p.course === 90 && Math.abs(p.speedKn - 12) <= 1.05), JSON.stringify(v.errors));
  ok('Play it out: description counts the merchants', /4 neutral merchants/.test(E.scenario.description));
}
console.log(`${n - fails} pass, ${fails} fail`);
process.exit(fails ? 1 : 0);
