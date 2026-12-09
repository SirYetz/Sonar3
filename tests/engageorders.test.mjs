// Paused interventions (sim/engageOrders.js): validation, no-orders identity, determinism, each order kind takes effect, red / hidden truth refused.
// Fast acoustics throughout (the order logic does not depend on the propagation model); one full-physics identity check at the end.
import { engCreateWorld, engStep, runEngagement } from '../src/sim/engage.js';
import { engValidateScenario, engBuiltinScenarios, ENG_NM } from '../src/sim/engageScenarios.js';
import { esSensorUnits } from '../src/sim/engageSense.js';
import { eoValidateOrders, eoCompareLine, eoLabel, EO_KINDS } from '../src/sim/engageOrders.js';
import { DYN_KN } from '../src/sim/dynamics.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const F = o => ({ physics: 'fast', snapEvery: Infinity, ...(o || {}) });
const S = engValidateScenario(engBuiltinScenarios().convoy).scenario;
const J = o => JSON.stringify(o);
const run = (orders, seed = 17, id = 'convoy') => runEngagement(id, seed, F({ orders, keepWorld: true }));
const worldTo = (t, orders, seed = 17) => { const w = engCreateWorld('convoy', seed, F({ orders })); engStep(w, t); return w; };
const wrap = a => ((a + 540) % 360) - 180;

// ---- validation ----
{
  const v = eoValidateOrders([
    { t: 600, unitId: 'sub1', kind: 'course', course: 90, speedKn: 10 },
    { t: 600, unitId: 'esc1', kind: 'warp' },
    { t: 600, unitId: 'esc1', kind: 'course', course: 90, speedKn: 99 },
    { t: -5, unitId: 'esc1', kind: 'course', course: 90, speedKn: 10 },
    { t: 600, unitId: 'nobody', kind: 'cancel' },
    { t: 600, unitId: 'hvu', kind: 'station', brgRel: 0, rangeNm: 3 },
    { t: 600, unitId: 'esc1', kind: 'heloDip', x: 0, y: 0 },
    { t: 600, unitId: 'helo1', kind: 'depth', sensor: 'towed', depthM: 100 },
    { t: 600, unitId: 'esc1', kind: 'depth', sensor: 'towed', depthM: 900 },
    { t: 600, unitId: 'esc1', kind: 'prosecute', contactId: 'sub1' },
    { t: 600, unitId: 'esc1', kind: 'mode', mode: 'loud' },
    null,
    { t: 900, unitId: 'esc2', kind: 'course', course: 450, speedKn: 18 },
    { t: 300, unitId: 'esc1', kind: 'mode', mode: 'silent' },
  ], S);
  ok('validation: 12 bad orders rejected with reasons, 2 kept', v.errors.length === 12 && v.orders.length === 2, J(v.errors));
  ok('validation: red units cannot be ordered', v.errors.some(e => /red units cannot be ordered/.test(e)));
  ok('validation: prosecute needs a contact id of blue\'s picture (a true unit id is refused)', v.errors.some(e => /prosecute needs a contact/.test(e)));
  ok('validation: kept orders sorted by time and normalised', v.orders[0].t === 300 && v.orders[1].course === 90 && v.orders[1].speedKn === 18, J(v.orders));
  ok('validation: not a list', eoValidateOrders('x', S).errors.length === 1 && eoValidateOrders(undefined, S).orders.length === 0);
  ok('every order kind has a label', EO_KINDS.every(k => typeof eoLabel({ t: 60, kind: k, course: 0, speedKn: 10, brgRel: 0, rangeNm: 2, sensor: 'towed', depthM: 100, mode: 'active', contactId: 'C1' }, 'X') === 'string'));
}

// ---- identity and determinism ----
const base = run(undefined);
{
  const a = run([]), b = run(undefined);
  ok('no orders: [] and undefined give identical events and outcome', J(a.events) === J(b.events) && J(a.outcome) === J(b.outcome));
  const r = run([{ t: 600, unitId: 'sub1', kind: 'course', course: 0, speedKn: 4 }]);
  ok('a red order is dropped with a warning and changes nothing', J(r.events) === J(base.events) && r.warnings.some(w => /red units cannot be ordered/.test(w)));
}
const ORD = [{ t: 1200, unitId: 'esc2', kind: 'course', course: 270, speedKn: 20 }, { t: 1800, unitId: 'esc4', kind: 'mode', mode: 'active' }];
{
  const a = run(ORD), b = run(ORD.map(o => ({ ...o })));
  ok('same seed + same orders: identical branch', J(a.events) === J(b.events) && J(a.outcome) === J(b.outcome));
  ok('orders change the run', J(a.events) !== J(base.events));
  const pre = e => e.t < 1200;
  ok('the branch is identical to the run without orders before the first order', J(a.events.filter(pre)) === J(base.events.filter(pre)));
  // slicing independence still holds with orders
  const w = engCreateWorld('convoy', 17, F({ orders: ORD })); for (let t = 0; t < 7200; t += 7) engStep(w, 7);
  const w2 = worldTo(7200, ORD);
  ok('orders: 7 s slices and one call give the same world', J(w.events) === J(w2.events) && w.t === w2.t);
}

// ---- each kind takes effect ----
{
  const w = worldTo(1200 + 600, [{ t: 1200, unitId: 'esc2', kind: 'course', course: 270, speedKn: 20 }]), p = w.byId.esc2;
  ok('course: unit steers the ordered course and speed', Math.abs(wrap(p.course - 270)) < 3 && Math.abs(p.speed / DYN_KN - 20) < 1, `${p.course.toFixed(1)} ${(p.speed / DYN_KN).toFixed(1)}`);
  ok('course: log says active, event in blue log', w.orderLog[0].status === 'active' && w.events.some(e => e.side === 'blue' && e.kind === 'order' && /your order/.test(e.text)));
}
{
  const w0 = worldTo(1200), p0 = w0.byId.esc4, gx = p0.x + 4 * ENG_NM, gy = p0.y + 2 * ENG_NM;
  const w = worldTo(1200 + 3600, [{ t: 1200, unitId: 'esc4', kind: 'goto', x: gx, y: gy, speedKn: 22 }]);
  ok('goto: unit arrives and the order completes', w.orderLog[0].status === 'done' && /arrived/.test(w.orderLog[0].note), J(w.orderLog[0]));
}
{
  const w = worldTo(1200 + 2400, [{ t: 1200, unitId: 'esc2', kind: 'station', brgRel: 180, rangeNm: 3 }]), h = w.byId.hvu, p = w.byId.esc2;
  const b = (w.convoyState.base + 180) * Math.PI / 180, sx = h.x + 3 * ENG_NM * Math.sin(b), sy = h.y + 3 * ENG_NM * Math.cos(b);
  ok('station: escort holds station 180 relative, 3 nm from the HVU', Math.hypot(sx - p.x, sy - p.y) < 0.8 * ENG_NM, (Math.hypot(sx - p.x, sy - p.y) / ENG_NM).toFixed(2) + ' nm off');
}
{
  const w = worldTo(1200 + 60, [{ t: 1200, unitId: 'esc2', kind: 'depth', sensor: 'vds', depthM: 250 }]);
  const u = esSensorUnits(w, 'blue').find(q => q.id === 'esc2:vds');
  ok('depth: VDS body at the ordered depth', u && Math.abs(u.zs - 250) < 1, u && u.zs);
  ok('depth: the scenario object is not touched', !(S.platforms.find(q => q.id === 'esc2').plan) && !(w.scenario.platforms.find(q => q.id === 'esc2').plan));
  const w2 = worldTo(1200 + 120, [{ t: 1200, unitId: 'esc2', kind: 'depth', sensor: 'vds', depthM: 250 }, { t: 1260, unitId: 'esc2', kind: 'cancel' }]);
  const u2 = esSensorUnits(w2, 'blue').find(q => q.id === 'esc2:vds');
  ok('cancel: sensor depth reverts', u2 && Math.abs(u2.zs - 100) < 1, u2 && u2.zs);
}
{
  const n = (w, id) => w.events.filter(e => /esc4/.test(e.text)).length;
  const wA = worldTo(590, [{ t: 60, unitId: 'esc4', kind: 'mode', mode: 'active' }]);
  ok('mode active: the unit pings (before doctrine would)', wA.byId.esc4.activeOn === true && wA.stats.blue.pings > worldTo(590).stats.blue.pings, `${wA.stats.blue.pings} vs ${worldTo(590).stats.blue.pings}`);
  const wS = worldTo(3000, [{ t: 600, unitId: 'esc1', kind: 'mode', mode: 'silent' }]);
  ok('mode silent: no transmissions and weapon release held', wS.byId.esc1.activeOn === false && wS.byId.esc1.holdFire === true && wS.byId.esc1.plan.noActive === true);
  let pinged = false; const w = engCreateWorld('convoy', 17, F({ orders: [{ t: 600, unitId: 'esc1', kind: 'mode', mode: 'passive' }] }));
  for (let t = 0; t < 5400; t += 10) { engStep(w, 10); if (w.t > 610 && w.tx.some(x => x.emitterId === 'esc1')) pinged = true; }
  ok('mode passive: the unit never transmits (also in the SAU)', !pinged && n(w) >= 0);
}
{
  const w0 = worldTo(2400), h = w0.byId.hvu, dx = h.x + 5 * ENG_NM, dy = h.y + 6 * ENG_NM;
  const ord = [{ t: 2400, unitId: 'helo2', kind: 'heloDip', x: dx, y: dy }];
  const w = engCreateWorld('convoy', 17, F({ orders: ord })); let dipped = false;
  for (let t = 0; t < 2400 + 3600 && !w.outcome; t += 10) { engStep(w, 10); const p = w.byId.helo2; if (w.orderLog[0].status === 'active' && (p.dipM || 0) > 50 && Math.hypot(p.x - dx, p.y - dy) < 300) dipped = true; }
  ok('heloDip: helicopter flies to the point and dips there', dipped, J(w.orderLog[0]));
  ok('heloDip: completes and doctrine resumes', w.orderLog[0].status === 'done' && !w.byId.helo2.orderCtl, J(w.orderLog[0]));
}
{
  // find a time when Helo 1 is airborne in the run without orders
  const w = engCreateWorld('convoy', 17, F()); let tA = null;
  for (let t = 0; t < 7200 && !w.outcome; t += 10) { engStep(w, 10); if (w.byId.helo1.airborne && w.byId.helo1.doc.state !== 'rtb' && w.byId.helo1.doc.state !== 'launching') { tA = w.t + 60; break; } }
  if (tA === null) ok('heloReturn: an airborne helicopter found', false);
  else {
    const r = worldTo(tA + 30, [{ t: tA, unitId: 'helo1', kind: 'heloReturn' }]);
    ok('heloReturn: helicopter heads back to deck', r.byId.helo1.doc.state === 'rtb' || !r.byId.helo1.airborne, r.byId.helo1.doc.state);
  }
}
{
  // prosecute: only a contact blue holds at that moment; a made-up id is refused at its time
  const w = engCreateWorld('convoy', 17, F()); let tH = null, cid = null;
  for (let t = 0; t < 9000 && !w.outcome; t += 10) { engStep(w, 10); const c = w.pictures.blue.contacts.find(q => q.state === 'held' && !q.isFalse); if (c && w.t > 300) { tH = w.t; cid = c.id; break; } }
  ok('prosecute: blue holds a contact at some time', tH !== null);
  if (tH !== null) {
    const r = worldTo(tH + 1800, [{ t: tH, unitId: 'esc2', kind: 'prosecute', contactId: cid }]);
    ok('prosecute: accepted for a held contact', r.orderLog[0].status !== 'rejected', J(r.orderLog[0]));
    ok('prosecute: ends when blue loses the contact', /lost/.test(r.orderLog[0].note) || r.orderLog[0].status === 'active', J(r.orderLog[0]));
    const bad = worldTo(tH + 30, [{ t: tH, unitId: 'esc2', kind: 'prosecute', contactId: 'C99' }]);
    ok('prosecute: a contact blue does not hold is refused at its time', bad.orderLog[0].status === 'rejected' && /holds no contact/.test(bad.orderLog[0].note));
  }
}
{
  const w = worldTo(1200 + 600, [{ t: 1200, unitId: 'esc2', kind: 'course', course: 270, speedKn: 20 }, { t: 1500, unitId: 'esc2', kind: 'cancel' }]);
  ok('cancel: the active order ends and the unit is back under doctrine', w.orderLog[0].status === 'cancelled' && w.orderLog[1].status === 'done' && !w.byId.esc2.ordKind);
}
{
  const a = { outcome: { winner: 'red', cause: 'HVU sunk', t: 5000 }, endTime: 5000 }, b = { outcome: { winner: 'draw', cause: 'the HVU transited unharmed', t: 18000 }, endTime: 18000 };
  ok('outcome line', eoCompareLine(b, a) === 'With your orders: HVU survives (time limit) (was HVU sunk at T+1:23)', eoCompareLine(b, a));
  ok('outcome line: same result', /same as without orders/.test(eoCompareLine(a, a)));
}
{
  // seed 8: blue holds POSSUB HIGH C5 at T+1:00 (v73b: 2780 -> 3600 s; the report-span rule holds C5 at POSSUB LOW longer); Escort 3 ordered to prosecute closes and fires when the doctrine release rule allows it
  const rr = run([{ t: 3600, unitId: 'esc3', kind: 'prosecute', contactId: 'C5' }], 8), L = rr.world.orderLog[0];
  const fire = rr.events.find(e => /Escort 3 fires lightweight torpedo/.test(e.text) && /your order/.test(e.text));
  ok('prosecute: weapon released by the ordered ship, tagged as the order', L.status === 'done' && /weapon released/.test(L.note) && !!fire, J(L));
  ok('prosecute: release only once the contact meets the doctrine rule (not at the order time)', fire && fire.t > 3600 + 60, fire && fire.t);
  const rh = run([{ t: 3600, unitId: 'helo2', kind: 'prosecute', contactId: 'C5' }], 8);
  ok('prosecute: a helicopter launches, flies the attack and drops', /weapon released/.test(rh.world.orderLog[0].note) && rh.events.some(e => /Helo 2 drops/.test(e.text)), J(rh.world.orderLog[0]));
  ok('orders change the outcome line inputs (end time differs from the run without orders)', rr.endTime !== run(undefined, 8).endTime);
}
// ---- patrol aircraft (v58): patrol a point / box, buoy pattern at a point, return; altitude in ft ----
{
  const SB = engValidateScenario(engBuiltinScenarios().barrier).scenario;
  const v = eoValidateOrders([
    { t: 600, unitId: 'mpa1', kind: 'course', course: 90, speedKn: 200 },
    { t: 600, unitId: 'esc1', kind: 'patrol', x: 0, y: 0 },
    { t: 600, unitId: 'mpa1', kind: 'patrol', x: 0, y: 0, altFt: 90000 },
    { t: 600, unitId: 'mpa1', kind: 'patrol', x: 0, y: 0, boxNm: 99 },
    { t: 600, unitId: 'mpa1', kind: 'buoys', x: 0, y: 0, pattern: 'line', type: 'dip', n: 4, spacingNm: 2, orient: 0 },
    { t: 600, unitId: 'mpa1', kind: 'buoys', x: 0, y: 0, pattern: 'spiral', type: 'buoyP', n: 4, spacingNm: 2, orient: 0 },
    { t: 600, unitId: 'mpa1', kind: 'patrol', x: 1000, y: 2000, boxNm: 8, altFt: 3000 },
    { t: 700, unitId: 'mpa1', kind: 'mpaReturn' },
  ], SB);
  ok('MPA validation: ship orders, box too big, bad altitude, unknown buoy type and pattern refused; 2 kept', v.errors.length === 6 && v.orders.length === 2, J(v.errors));
  ok('MPA labels', /patrol a 8 nm box, 3000 ft/.test(eoLabel(v.orders[0])) && /return to base/.test(eoLabel(v.orders[1])) && /lay a circle of 6 passive sonobuoys/.test(eoLabel({ t: 0, kind: 'buoys', pattern: 'circle', n: 6, type: 'buoyP', spacingNm: 2 })));
  const runB = (orders, t) => { const w = engCreateWorld('barrier', 17, F({ orders })); engStep(w, t); return w; };
  const P = { t: 1800, unitId: 'mpa1', kind: 'patrol', x: 20000, y: 10000, boxNm: 10, altFt: 3000 };
  const wp = runB([P], 1800 + 3000), m = wp.byId.mpa1, h = 5 * ENG_NM;
  ok('MPA patrol box: flies inside / on the box and climbs or descends to the ordered altitude', Math.abs(m.x - P.x) < h + 2 * ENG_NM && Math.abs(m.y - P.y) < h + 2 * ENG_NM && Math.abs(-m.z / 0.3048 - 3000) < 1 && wp.orderLog[0].status === 'active', `${m.x.toFixed(0)} ${m.y.toFixed(0)} ${m.z.toFixed(0)} ${J(wp.orderLog[0])}`);
  const wo = runB([{ ...P, boxNm: 0 }], 1800 + 3000);
  ok('MPA patrol point: orbits within 5 nm of the point', Math.hypot(wo.byId.mpa1.x - P.x, wo.byId.mpa1.y - P.y) < 5 * ENG_NM, (Math.hypot(wo.byId.mpa1.x - P.x, wo.byId.mpa1.y - P.y) / ENG_NM).toFixed(1));
  const B = { t: 600, unitId: 'mpa1', kind: 'buoys', x: 30000, y: 0, pattern: 'circle', type: 'buoyP', n: 6, spacingNm: 2, orient: 0, altFt: 1000 };
  const wb = runB([B], 3600), laid = wb.buoys.filter(b => b.laidT >= 600);
  ok('MPA buoys: the pattern is laid at the point with the doctrine logic; order done', laid.length === 6 && laid.every(b => Math.hypot(b.x - B.x, b.y - B.y) < 4 * ENG_NM) && wb.orderLog[0].status === 'done' && /6 of 6/.test(wb.orderLog[0].note), J(wb.orderLog[0]));
  ok('MPA buoys: the doctrine pattern in progress is reported abandoned (retasked)', wb.events.some(e => /abandoned after \d+ of 10 \(retasked\)/.test(e.text)));
  const wn = runB([{ ...B, t: 2400 }], 2500);
  ok('MPA buoys: refused at its time when that buoy type is used up', wn.orderLog[0].status === 'rejected' && /no passive sonobuoys left/.test(wn.orderLog[0].note), J(wn.orderLog[0]));
  const wr = runB([{ t: 1800, unitId: 'mpa1', kind: 'mpaReturn' }], 1900);
  ok('MPA return: departs for base, buoys handed to a ship', wr.byId.mpa1.doc.state === 'depart' && wr.buoys.every(b => b.owner !== 'mpa1') && /departs/.test(wr.orderLog[0].note), J(wr.orderLog[0]));
  const a1 = runEngagement('barrier', 17, F({ orders: [P, B] })), a2 = runEngagement('barrier', 17, F({ orders: [B, P].map(o => ({ ...o })) }));
  ok('MPA orders: same seed + orders give the same branch', J(a1.events) === J(a2.events) && J(a1.outcome) === J(a2.outcome));
  const b0 = runEngagement('barrier', 17, F()), b1 = runEngagement('barrier', 17, F({ orders: [] }));
  ok('MPA scenario: no orders identical', J(b0.events) === J(b1.events));
}
// ---- option: attack order "any unit may also fire" ----
{
  const PR = [{ t: 3600, unitId: 'esc3', kind: 'prosecute', contactId: 'C5' }];
  const none = runEngagement('convoy', 8, F()), noneAny = runEngagement('convoy', 8, F({ orders: [], orderOpts: { anyFire: true } }));
  ok('any-unit option: without orders the run is unchanged', J(none.events) === J(noneAny.events) && J(none.outcome) === J(noneAny.outcome));
  const w0 = engCreateWorld('convoy', 8, F({ orders: PR })); engStep(w0, 3620);
  const w1 = engCreateWorld('convoy', 8, F({ orders: PR, orderOpts: { anyFire: true } })); engStep(w1, 3620);
  ok('any-unit option: default keeps the contact for the ordered unit; with the option other units may fire at it', w0.ordTargets.has('C5') && w1.ordTargets.size === 0 && w1.ordAnyFire === true && w0.ordAnyFire === false);
  const x1 = runEngagement('convoy', 8, F({ orders: PR, orderOpts: { anyFire: true } })), x2 = runEngagement('convoy', 8, F({ orders: PR, orderOpts: { anyFire: true } }));
  ok('any-unit option: deterministic (same seed, orders and option)', J(x1.events) === J(x2.events) && J(x1.outcome) === J(x2.outcome));
}
// full physics: no orders gives the default run exactly (fields shared with the other engage tests' runs)
{
  const a = runEngagement('datum', 24, { snapEvery: Infinity }), b = runEngagement('datum', 24, { snapEvery: Infinity, orders: [] });
  ok('full physics: datum demo seed identical with an empty orders list', J(a.events) === J(b.events) && J(a.outcome) === J(b.outcome));
  const t0 = Date.now(), c = runEngagement('datum', 24, { snapEvery: Infinity, orders: [{ t: 600, unitId: (a.world || b.world || engCreateWorld('datum', 24)).platforms.find(p => p.side === 'blue' && p.kind === 'surface').id, kind: 'mode', mode: 'passive' }] });
  // v73: limit 30 -> 45 s: with the stricter datum regain gate this branch runs to the time limit (4 h, a draw) instead of a kill at T+02:55, so it
  // simulates 37 % more time over new geometry (v72 19.7 s, v73 37 s on the build box)
  ok('full physics: a branch with orders recomputes in reasonable time (fields cached)', Date.now() - t0 < 45000 && !!c.outcome, (Date.now() - t0) + ' ms');
}
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
