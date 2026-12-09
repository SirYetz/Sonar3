// Paused interventions in an engagement (v57): blue's orders given by the user while the replay is paused. Pure, DOM-free, deterministic.
// An order is a plain object { t (s), unitId, kind, ...params }; eoValidateOrders cleans a list against a validated scenario (red units, unknown
// kinds and bad parameters are rejected with a reason); engCreateWorld(…, { orders }) keeps the clean list and engTick calls eoApplyOrders after
// both doctrines on every tick, so an order takes effect at the first tick that ends at or after its time (ticks end on their own 2 / 5 / 10 s
// grid, and replay frames sit on the 10 s grid, so an order given at a frame time starts exactly there). While an order is active it overrides
// blue doctrine for that unit's movement until it completes or is cancelled; torpedo evasion still comes first, and fuel / bingo still apply.
// Orders draw no random numbers, so the same scenario + seed + orders gives the same branch, and an empty list gives exactly the run without
// orders. Orders see only blue's own picture: prosecute names a contact of blue's picture and is refused unless blue holds it at that time.
// Kinds (speeds in kn, distances nm, depths m in the order objects, as the user enters them; SI inside):
//   course { course (deg), speedKn }              steer and keep it until cancelled
//   goto { x, y (m, map plane), speedKn }         go to a point; done on arrival, then doctrine resumes
//   station { brgRel (deg from the HVU's base course), rangeNm }   hold station on the HVU (ships) until cancelled
//   depth { sensor 'vds' | 'towed', depthM }      set a towed body depth (kept until cancelled)
//   mode { mode 'active' | 'passive' | 'silent' } sonar mode: active pings; passive never transmits; silent (EMCON) never transmits and holds
//                                                 this unit's weapon release by doctrine (kept until cancelled)
//   heloDip { x, y }                              helicopter: launch if on deck, fly to the point and dip once; then doctrine resumes
//   heloReturn {}                                 helicopter: return to deck now
//   prosecute { contactId }                       close the held contact and release a weapon when blue doctrine's release rule allows it;
//                                                 the unit is the contact's designated attacker (other units do not fire at it meanwhile)
//   cancel {}                                     drop this unit's orders: doctrine resumes, sensor settings revert
// Patrol aircraft (fixed wing, v58; altitudes in ft in the order objects, display only: aircraft height enters no acoustic calculation):
//   patrol { x, y, boxNm (0 = orbit the point), altFt }   fly there and orbit the point, or fly the square box of side boxNm around it, until
//                                                 cancelled or bingo fuel
//   buoys { x, y, pattern 'line'|'circle'|'grid', type, n, spacingNm, orient (deg), altFt }   lay a sonobuoy pattern centred on the point (the
//                                                 doctrine's own pattern logic, edLayBuoys); done when the pattern ends
//   mpaReturn {}                                  leave for base now (buoy monitoring handed to the nearest blue ship, as at bingo)
// Option (eoInitWorld opts.anyFire): false (default) = a unit prosecuting on order is the contact's only shooter; true = other units may also fire.
import { DYN_KN, PLATFORM_CLASSES } from './dynamics.js';
import { ENG_NM, ENG_SENSORS, ENG_WEAPONS } from './engageScenarios.js';
import { esEvent, esBearing, esBrgTxt, esRef, esNorm360, esFmtT } from './engageSense.js';
import { edOrder, edAbortDip, edBusyDip, edEst, edIntercept, edReleaseOk, edShipFire, edHeloDrop, edShotPending, edLayBuoys, edEndPattern, edMpaBase } from './engageDoctrine.js';

export const EO_KINDS = ['course', 'goto', 'station', 'depth', 'mode', 'heloDip', 'heloReturn', 'prosecute', 'cancel', 'patrol', 'buoys', 'mpaReturn'];
/** Order kinds a patrol aircraft takes (plus cancel). */
export const EO_MPA_KINDS = ['patrol', 'buoys', 'mpaReturn'];
export const EO_PATTERNS = ['line', 'circle', 'grid'];
/* aircraft altitude limits of an order (ft) [placeholder]; climb / descent rate (m/s) [placeholder] */
export const EO_ALT_FT = [200, 30000];
const EO_CLIMB_MPS = 10, EO_FT = 0.3048;
export const EO_MODES = ['active', 'passive', 'silent'];
export const EO_DEPTH_SENSORS = ['vds', 'towed'];
export const EO_MAX_ORDERS = 64;
const EO_MOVE = new Set(['course', 'goto', 'station', 'heloDip', 'prosecute']);
const EO_DEG = Math.PI / 180;
const eoFin = v => typeof v === 'number' && Number.isFinite(v);
const eoDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Clean a list of orders against a validated engagement scenario S. Returns { orders (sorted by time, stable), errors: [] }. */
export function eoValidateOrders(list, S) {
  const out = [], errors = [];
  if (list === undefined || list === null) return { orders: out, errors };
  if (!Array.isArray(list)) return { orders: out, errors: ['orders: not a list'] };
  const byId = new Map((S && S.platforms || []).map(p => [p.id, p])), dur = S && S.durationS || 24 * 3600, hasHvu = !!(S && S.convoy);
  for (const [i, o] of list.slice(0, EO_MAX_ORDERS).entries()) {
    const bad = m => errors.push(`order ${i + 1}: ${m}`);
    if (!o || typeof o !== 'object') { bad('not an object'); continue; }
    if (!eoFin(o.t) || o.t < 0 || o.t > dur) { bad('time outside the engagement'); continue; }
    const p = byId.get(o.unitId);
    if (!p) { bad(`unknown unit "${String(o.unitId).slice(0, 24)}"`); continue; }
    if (p.side !== 'blue') { bad(`${p.name}: red units cannot be ordered (blue's planning tool)`); continue; }
    if (!EO_KINDS.includes(o.kind)) { bad(`unknown order "${String(o.kind).slice(0, 24)}"`); continue; }
    const C = PLATFORM_CLASSES[p.cls], ship = p.kind === 'surface', helo = p.kind === 'helicopter', k = o.kind, c = { t: o.t, unitId: p.id, kind: k };
    const air = p.kind === 'fixedwing', mk = EO_MPA_KINDS.includes(k);
    if (!ship && !helo && !air && k !== 'cancel') { bad(`${p.name}: only ships, helicopters and patrol aircraft take orders`); continue; }
    if (air && !mk && k !== 'cancel') { bad(`${p.name}: a patrol aircraft takes patrol, buoy pattern and return orders`); continue; }
    if (!air && mk) { bad('patrol, buoy pattern and return orders are for patrol aircraft'); continue; }
    if (mk && k !== 'mpaReturn') {
      if (!(eoFin(o.x) && eoFin(o.y) && Math.abs(o.x) < 2e6 && Math.abs(o.y) < 2e6)) { bad('needs a point'); continue; }
      if (o.altFt !== undefined && !(eoFin(o.altFt) && o.altFt >= EO_ALT_FT[0] && o.altFt <= EO_ALT_FT[1])) { bad(`altitude must be ${EO_ALT_FT[0]}-${EO_ALT_FT[1]} ft`); continue; }
      c.x = o.x; c.y = o.y; if (o.altFt !== undefined) c.altFt = o.altFt;
      if (k === 'patrol') {
        const b = o.boxNm === undefined ? 0 : o.boxNm;
        if (!eoFin(b) || b < 0 || b > 60) { bad('patrol box side must be 0-60 nm (0 = orbit the point)'); continue; }
        c.boxNm = b;
      } else {
        if (!EO_PATTERNS.includes(o.pattern)) { bad('pattern must be line, circle or grid'); continue; }
        if (typeof o.type !== 'string' || !(p.buoys && p.buoys[o.type] > 0)) { bad(`${p.name} carries no ${String(o.type).slice(0, 12)} buoys`); continue; }
        if (!Number.isInteger(o.n) || o.n < 1 || o.n > 32) { bad('number of buoys must be 1-32'); continue; }
        if (!eoFin(o.spacingNm) || o.spacingNm < 0.5 || o.spacingNm > 10) { bad('buoy spacing must be 0.5-10 nm'); continue; }
        if (!eoFin(o.orient)) { bad('pattern orientation needs a number'); continue; }
        Object.assign(c, { pattern: o.pattern, type: o.type, n: o.n, spacingNm: o.spacingNm, orient: esNorm360(o.orient) });
      }
      out.push({ c, i }); continue;
    }
    if (k === 'mpaReturn') { out.push({ c, i }); continue; }
    if (k === 'course' || k === 'goto') {
      if (k === 'course' && !eoFin(o.course)) { bad('course needs a number'); continue; }
      if (k === 'goto' && !(eoFin(o.x) && eoFin(o.y) && Math.abs(o.x) < 2e6 && Math.abs(o.y) < 2e6)) { bad('go to needs a point'); continue; }
      if (!eoFin(o.speedKn) || o.speedKn < 0 || o.speedKn > C.maxSpeedKn + 1e-9) { bad(`speed must be 0-${C.maxSpeedKn} kn`); continue; }
      if (k === 'course') c.course = esNorm360(o.course); else { c.x = o.x; c.y = o.y; }
      c.speedKn = o.speedKn;
    } else if (k === 'station') {
      if (!ship) { bad('station keeping is for ships'); continue; }
      if (!hasHvu || S.convoy.hvu === p.id) { bad(p.id === (S.convoy && S.convoy.hvu) ? 'the HVU cannot keep station on itself' : 'no HVU to keep station on'); continue; }
      if (!eoFin(o.brgRel) || !eoFin(o.rangeNm) || o.rangeNm < 0.3 || o.rangeNm > 30) { bad('station needs a relative bearing and a range of 0.3-30 nm'); continue; }
      c.brgRel = esNorm360(o.brgRel); c.rangeNm = o.rangeNm;
    } else if (k === 'depth') {
      if (!EO_DEPTH_SENSORS.includes(o.sensor) || !p.sensors.includes(o.sensor)) { bad(`${p.name} has no ${String(o.sensor).slice(0, 12)} to set`); continue; }
      if (!eoFin(o.depthM) || o.depthM < 5 || o.depthM > 600) { bad('depth must be 5-600 m'); continue; }
      c.sensor = o.sensor; c.depthM = o.depthM;
    } else if (k === 'mode') {
      if (!EO_MODES.includes(o.mode)) { bad('mode must be active, passive or silent'); continue; }
      if (o.mode === 'active' && !p.sensors.some(s => ENG_SENSORS[s] && ENG_SENSORS[s].active)) { bad(`${p.name} has no active sonar`); continue; }
      c.mode = o.mode;
    } else if (k === 'heloDip' || k === 'heloReturn') {
      if (!helo) { bad('helicopter orders are for helicopters'); continue; }
      if (k === 'heloDip') { if (!p.sensors.includes('dip')) { bad(`${p.name} has no dipping sonar`); continue; } if (!(eoFin(o.x) && eoFin(o.y))) { bad('dip needs a point'); continue; } c.x = o.x; c.y = o.y; }
    } else if (k === 'prosecute') {
      if (typeof o.contactId !== 'string' || !/^C\d{1,5}$/.test(o.contactId)) { bad('prosecute needs a contact of blue\'s picture'); continue; }
      if (!(p.weapons && p.weapons.lwt > 0)) { bad(`${p.name} carries no torpedoes`); continue; }
      c.contactId = o.contactId;
    }
    out.push({ c, i });
  }
  out.sort((a, b) => a.c.t - b.c.t || a.i - b.i);
  return { orders: out.map(e => e.c), errors };
}

/** Short plain-English label of an order (for the orders list and events). */
export function eoLabel(o, unitName = '') {
  const kn = v => `${Math.round(v)} kn`, who = unitName ? unitName + ': ' : '';
  const s = o.kind === 'course' ? `course ${esBrgTxt(o.course)}, ${kn(o.speedKn)}` : o.kind === 'goto' ? `go to point at ${kn(o.speedKn)}` : o.kind === 'station' ? `station on the HVU ${esBrgTxt(o.brgRel)} relative, ${o.rangeNm.toFixed(1)} nm`
    : o.kind === 'depth' ? `${ENG_SENSORS[o.sensor].label} to ${Math.round(o.depthM)} m` : o.kind === 'mode' ? (o.mode === 'silent' ? 'EMCON silent (no transmissions, hold fire)' : `sonar ${o.mode}`)
    : o.kind === 'heloDip' ? 'dip at point' : o.kind === 'heloReturn' ? 'return to deck' : o.kind === 'prosecute' ? `prosecute ${o.contactId}`
    : o.kind === 'patrol' ? `${o.boxNm > 0 ? `patrol a ${o.boxNm} nm box` : 'orbit a point'}${o.altFt ? `, ${Math.round(o.altFt)} ft` : ''}`
    : o.kind === 'buoys' ? `lay a ${o.pattern} of ${o.n} ${ENG_SENSORS[o.type] ? ENG_SENSORS[o.type].label : o.type}s, ${o.spacingNm} nm apart${o.altFt ? `, ${Math.round(o.altFt)} ft` : ''}`
    : o.kind === 'mpaReturn' ? 'return to base' : 'cancel orders';
  return `${esFmtT(o.t)} ${who}${s}`;
}

// ---- runtime (engCreateWorld sets world.orders; engTick calls eoApplyOrders) ----
/** Initial order state of a world (engCreateWorld). */
export function eoInitWorld(world, list, opts) {
  const v = eoValidateOrders(list, world.scenario);
  world.ordAnyFire = !!(opts && opts.anyFire);
  world.orders = v.orders; world.orderNext = 0; world.ordActive = new Map(); world.ordMode = new Map();
  world.orderLog = v.orders.map((o, i) => ({ i, t: o.t, unitId: o.unitId, kind: o.kind, status: 'pending', note: '', endT: null }));
  if (v.errors.length) world.warnings = world.warnings.concat(v.errors.map(e => 'orders: ' + e));
  return v;
}
function eoSay(world, p, o, text) { esEvent(world, 'blue', 'order', `${p.name}: ${text} (your order)`, { unit: p.id, order: world.orders.indexOf(o) }); }
function eoLog(world, o, status, note) { const L = world.orderLog[world.orders.indexOf(o)]; if (L) { L.status = status; L.note = note || ''; if (status !== 'active') L.endT = world.t; } }
// working copy of the unit's planner overlay (so sensor orders never touch the scenario object); cancel puts the original back
function eoPlan(p) {
  if (!p.ordPlan) { p.ordPlan = { orig: p.plan }; p.plan = p.plan ? { ...p.plan, sensors: { ...p.plan.sensors } } : { sensors: {}, active: false, noActive: false, helo: null }; }
  return p.plan;
}
function eoRestorePlan(p) { if (p.ordPlan) { p.plan = p.ordPlan.orig; p.ordPlan = undefined; p.planDefs = undefined; } p.holdFire = undefined; }
function eoEnd(world, p, status, note) {
  const a = world.ordActive.get(p.id); if (!a) return;
  world.ordActive.delete(p.id); p.orderCtl = undefined; p.ordKind = undefined;
  if (p.kind === 'helicopter' && p.doc && p.doc.state === 'ordered') p.doc.state = p.airborne ? 'transit' : 'deck';
  eoLog(world, a.o, status, note);
  eoSay(world, p, a.o, `${eoLabel(a.o).replace(/^T\+\S+ /, '')} - ${note}`);
}
// a helicopter on deck launches for its order as soon as doctrine would allow it (ready time, turnaround, fuel); true while airborne
function eoLaunch(world, p, o) {
  if (p.airborne) return true;
  const st = p.doc, D = world.scenario.doctrine.blue.helo;
  if (st.state !== 'launching' && world.t >= (p.readyAtS || 0) && world.t >= (st.until || 0) && p.fuel >= 0.9 * p.enduranceS) {
    st.state = 'launching'; st.until = world.t + D.launchDelayS; eoSay(world, p, o, 'ordered to launch');
  }
  return false;
}
function eoActivate(world, o) {
  const p = world.byId[o.unitId];
  if (!p || !p.alive || !p.inPlay) { eoLog(world, o, 'rejected', 'unit not in play'); return; }
  const prev = world.ordActive.get(p.id);
  if (o.kind === 'cancel') {
    if (prev) eoEnd(world, p, 'cancelled', 'cancelled');
    const hadSet = world.ordMode.has(p.id) || !!p.ordPlan;
    world.ordMode.delete(p.id); eoRestorePlan(p);
    eoLog(world, o, 'done', prev || hadSet ? 'doctrine resumes' : 'nothing to cancel'); eoSay(world, p, o, 'orders cancelled, doctrine resumes');
    return;
  }
  if (o.kind === 'depth') {
    const P = eoPlan(p); P.sensors[o.sensor] = { ...(P.sensors[o.sensor] || {}), depthM: o.depthM }; p.planDefs = undefined;
    eoLog(world, o, 'done', 'set'); eoSay(world, p, o, `${ENG_SENSORS[o.sensor].label} to ${Math.round(o.depthM)} m`);
    return;
  }
  if (o.kind === 'mode') {
    world.ordMode.set(p.id, o.mode); const P = eoPlan(p); P.noActive = o.mode !== 'active'; p.holdFire = o.mode === 'silent' ? true : undefined;
    eoLog(world, o, 'done', 'set'); eoSay(world, p, o, o.mode === 'silent' ? 'EMCON silent: no transmissions, weapon release held' : `sonar ${o.mode}`);
    return;
  }
  if (o.kind === 'heloReturn') {
    if (prev) eoEnd(world, p, 'cancelled', 'replaced');
    if (!p.airborne) { if (p.doc.state === 'launching') p.doc.state = 'deck'; eoLog(world, o, 'done', 'on deck'); eoSay(world, p, o, 'stays on deck'); return; }
    edAbortDip(p); p.doc.state = 'rtb'; eoLog(world, o, 'done', 'returning'); eoSay(world, p, o, 'returning to deck');
    return;
  }
  if (p.kind === 'fixedwing' && EO_MPA_KINDS.includes(o.kind)) { eoMpaActivate(world, p, o, prev); return; }
  if (o.kind === 'prosecute') {
    const c = world.pictures.blue.contacts.find(q => q.id === o.contactId);
    if (!c || c.state !== 'held') { eoLog(world, o, 'rejected', `blue holds no contact ${o.contactId}`); eoSay(world, p, o, `prosecute ${o.contactId} refused: no such contact held`); return; }
    if (!(p.weaponsLeft.lwt > 0)) { eoLog(world, o, 'rejected', 'no torpedoes left'); eoSay(world, p, o, 'prosecute refused: no torpedoes left'); return; }
  }
  if (prev) eoEnd(world, p, 'cancelled', 'replaced');
  if (p.kind === 'helicopter' && p.airborne) { edAbortDip(p); p.doc.state = 'ordered'; }
  world.ordActive.set(p.id, { o, phase: 'go', sawHold: false });
  p.ordKind = o.kind;
  if (p.kind === 'helicopter') p.orderCtl = true;
  eoLog(world, o, 'active', '');
  eoSay(world, p, o, o.kind === 'goto' ? `proceeds to ${esRef(world, 'blue', o.x, o.y)} at ${Math.round(o.speedKn)} kn` : o.kind === 'heloDip' ? `to dip at ${esRef(world, 'blue', o.x, o.y)}` : eoLabel(o).replace(/^T\+\S+ /, ''));
}
// ---- patrol aircraft ----
function eoMpaActivate(world, p, o, prev) {
  const st = p.doc;
  if (!p.airborne) { eoLog(world, o, 'rejected', 'aircraft not airborne'); return; }
  if (st.state === 'depart') { eoLog(world, o, 'rejected', 'already departed for base'); eoSay(world, p, o, `${eoLabel(o).replace(/^T\+\S+ /, '')} refused: already departed`); return; }
  if (prev) eoEnd(world, p, 'cancelled', 'replaced');
  const alt = () => { if (Number.isFinite(o.altFt)) { p.altOrdZ = -o.altFt * EO_FT; p.altT = world.t; } };
  if (o.kind === 'mpaReturn') {
    edEndPattern(world, p, 'ordered home');
    st.state = 'depart';
    const relay = world.platforms.filter(q => q.side === 'blue' && q.kind === 'surface' && q.alive && q.inPlay).sort((a, b) => eoDist(a, p) - eoDist(b, p))[0];
    for (const b of world.buoys) if (b.owner === p.id && relay) b.owner = relay.id;
    const base = edMpaBase(p); edOrder(p, esBearing(p.x, p.y, base.x, base.y), PLATFORM_CLASSES[p.cls].cruiseKn || 230);
    eoLog(world, o, 'done', 'departs for base'); eoSay(world, p, o, `departs for base; buoy monitoring handed to ${relay ? relay.name : 'nobody'}`);
    return;
  }
  if (o.kind === 'buoys') {
    const n = Math.min(o.n, p.buoysLeft[o.type] || 0);
    if (n < 1) { eoLog(world, o, 'rejected', `no ${ENG_SENSORS[o.type].label}s left`); eoSay(world, p, o, `buoy pattern refused: no ${ENG_SENSORS[o.type].label}s left`); return; }
    alt(); world.ordActive.set(p.id, { o, phase: 'lay' }); p.ordKind = o.kind;
    eoLog(world, o, 'active', ''); eoSay(world, p, o, `to lay ${n} ${ENG_SENSORS[o.type].label}s ${esRef(world, 'blue', o.x, o.y)}`);
    edLayBuoys(world, p, { pattern: o.pattern, cx: o.x, cy: o.y, n, spacing: o.spacingNm * ENG_NM, orient: o.orient, type: o.type });
    return;
  }
  /* patrol: the doctrine orbit moves to the point (a doctrine pattern in progress is reported abandoned, 'retasked'); a box is flown corner to corner */
  alt(); edEndPattern(world, p, 'retasked'); st.state = 'orbit'; st.orbit = { x: o.x, y: o.y };
  world.ordActive.set(p.id, { o, phase: 'go', leg: 0 }); p.ordKind = o.kind;
  eoLog(world, o, 'active', ''); eoSay(world, p, o, `to ${o.boxNm > 0 ? `patrol a ${o.boxNm} nm box` : 'orbit'} ${esRef(world, 'blue', o.x, o.y)}`);
}
/** Corners of a patrol box (square of side boxNm about the point, map axes), clockwise from north-west. */
export function eoBoxCorners(o) { const h = o.boxNm * ENG_NM / 2; return [{ x: o.x - h, y: o.y + h }, { x: o.x + h, y: o.y + h }, { x: o.x + h, y: o.y - h }, { x: o.x - h, y: o.y - h }]; }
function eoMpaDrive(world, p, a) {
  const o = a.o, st = p.doc;
  if (!p.alive || !p.airborne) { eoEnd(world, p, 'done', 'aircraft lost'); return; }
  if (st.state === 'depart') { eoEnd(world, p, 'done', 'bingo fuel, departs'); return; }
  if (o.kind === 'buoys') {
    if (st.state !== 'buoys') eoEnd(world, p, 'done', `pattern ended, ${st.planLaid || 0} of ${st.planN || 0} laid`);
    return;
  }
  if (!(o.boxNm > 0)) return;
  const K = eoBoxCorners(o), kn = PLATFORM_CLASSES[p.cls].patrolKn || 200;
  if (a.phase === 'go') { a.leg = K.reduce((b, q, i) => (eoDist(p, q) < eoDist(p, K[b]) ? i : b), 0); a.phase = 'box'; }
  if (eoDist(p, K[a.leg]) < 1500) a.leg = (a.leg + 1) % 4;
  edOrder(p, esBearing(p.x, p.y, K[a.leg].x, K[a.leg].y), kn);
}
// ordered altitude (display only): climb / descend at EO_CLIMB_MPS
function eoAltitude(world) {
  for (const p of world.platforms) {
    if (p.altOrdZ === undefined) continue;
    const dz = EO_CLIMB_MPS * Math.max(0, world.t - p.altT); p.altT = world.t;
    p.z = p.z < p.altOrdZ ? Math.min(p.altOrdZ, p.z + dz) : Math.max(p.altOrdZ, p.z - dz);
  }
}
// one active movement order, after doctrine
function eoDrive(world, p, a) {
  const o = a.o, D = world.scenario.doctrine.blue, helo = p.kind === 'helicopter';
  if (p.kind === 'fixedwing') { eoMpaDrive(world, p, a); return; }
  if (!p.alive) { eoEnd(world, p, 'done', 'unit lost'); return; }
  if (!helo && p.evadeUntil > world.t) return;
  if (helo) {
    if (p.airborne && p.doc.state === 'rtb') { eoEnd(world, p, 'done', 'bingo fuel, returning to deck'); return; }
    if (!eoLaunch(world, p, o)) return;
    if (p.doc.state !== 'ordered') p.doc.state = 'ordered';
  }
  if (o.kind === 'course') { edOrder(p, o.course, o.speedKn); return; }
  if (o.kind === 'goto') {
    if (eoDist(p, o) < (helo ? 250 : 400)) { eoEnd(world, p, 'done', 'arrived'); return; }
    edOrder(p, esBearing(p.x, p.y, o.x, o.y), o.speedKn); return;
  }
  if (o.kind === 'station') {
    const h = world.hvu; if (!h || !h.alive) { eoEnd(world, p, 'done', 'HVU lost'); return; }
    const base = world.convoyState ? world.convoyState.base : h.course, b = (base + o.brgRel) * EO_DEG, R = o.rangeNm * ENG_NM;
    const sx = h.x + R * Math.sin(b), sy = h.y + R * Math.cos(b), vx = h.speed * Math.sin(h.course * EO_DEG), vy = h.speed * Math.cos(h.course * EO_DEG), d = Math.hypot(sx - p.x, sy - p.y);
    if (d < 300) edOrder(p, h.course, h.speed / DYN_KN);
    else edOrder(p, esBearing(p.x, p.y, sx + vx * 120, sy + vy * 120), Math.min(PLATFORM_CLASSES[p.cls].maxSpeedKn, h.speed / DYN_KN + d / ENG_NM * 5));
    return;
  }
  if (o.kind === 'heloDip') {
    if (a.phase === 'go') {
      if (edBusyDip(p)) return;
      p.waypoints = [{ x: o.x, y: o.y, dip: D.helo.dipDepthM, hold: D.helo.dipTimeS }]; p.order = { ...(p.order || {}), speed: D.helo.transitKn * DYN_KN }; a.phase = 'dip';
      return;
    }
    if (edBusyDip(p)) { a.sawHold = true; return; }
    if (a.sawHold || !(p.waypoints && p.waypoints.length)) eoEnd(world, p, 'done', 'dip complete');
    return;
  }
  if (o.kind === 'prosecute') {
    const c = world.pictures.blue.contacts.find(q => q.id === o.contactId);
    if (!c || c.state !== 'held') { eoEnd(world, p, 'done', `contact ${o.contactId} lost`); return; }
    if (!(p.weaponsLeft.lwt > 0)) { eoEnd(world, p, 'done', 'no torpedoes left'); return; }
    const e = edEst(c), fresh = world.t - c.lastT <= 120, ready = fresh && edReleaseOk(world, c) && !edShotPending(world, c)
      && !world.platforms.some(h => h !== p && h.kind === 'helicopter' && h.doc && h.doc.state === 'attack' && h.doc.contactId === c.id);
    if (!helo) {
      const W = ENG_WEAPONS.lwt, d = eoDist(p, e);
      if (d <= W.maxLaunchRangeM && ready) { const tp = edShipFire(world, p, c, ' (your order)'); if (tp) { eoEnd(world, p, 'done', `weapon released (${tp.id})`); return; } }
      if (d > W.maxLaunchRangeM) { const ix = edIntercept(p.x, p.y, D.sau.transitKn * DYN_KN, e.x, e.y, e.vx, e.vy); edOrder(p, ix ? ix.course : esBearing(p.x, p.y, e.x, e.y), D.sau.transitKn); }
      else if (d > 1.2 * ENG_NM) edOrder(p, esBearing(p.x, p.y, e.x, e.y), D.sau.prosecuteKn);
      else edOrder(p, esBearing(e.x, e.y, p.x, p.y) + 90, 6);
      return;
    }
    if (edBusyDip(p)) return;
    const ix = edIntercept(p.x, p.y, D.helo.transitKn * DYN_KN, e.x, e.y, e.vx, e.vy), aim = ix ? { x: e.x + e.vx * ix.tau, y: e.y + e.vy * ix.tau } : e, d = eoDist(p, aim);
    if (d <= ENG_WEAPONS.lwt.dropRangeM && ready) { const tp = edHeloDrop(world, p, c, aim); if (tp) { eoEnd(world, p, 'done', `weapon released (${tp.id})`); return; } }
    if (d <= ENG_WEAPONS.lwt.dropRangeM) edOrder(p, esBearing(aim.x, aim.y, p.x, p.y) + 90, 60);
    else edOrder(p, esBearing(p.x, p.y, aim.x, aim.y), d < 2000 ? 60 : D.helo.transitKn);
  }
}
/** Apply the user's orders at the end of a tick (after doctrine): activate those now due, then drive the active ones and the sonar modes. */
export function eoApplyOrders(world) {
  if (!world.orders || !world.orders.length) return;
  while (world.orderNext < world.orders.length && world.orders[world.orderNext].t <= world.t + 1e-9) eoActivate(world, world.orders[world.orderNext++]);
  for (const [id, a] of [...world.ordActive]) eoDrive(world, world.byId[id], a);
  world.ordTargets = new Set(world.ordAnyFire ? [] : [...world.ordActive.values()].filter(a => a.o.kind === 'prosecute').map(a => a.o.contactId));
  eoAltitude(world);
  for (const [id, mode] of world.ordMode) { const p = world.byId[id]; if (p && p.alive && p.kind === 'surface') p.activeOn = mode === 'active'; }
}

// ---- outcome comparison line (UI) ----
const eoHM = t => { const s = Math.max(0, Math.round(t)); return `T+${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`; };
/** Plain words for one run's outcome { winner, cause, t } with or without an HVU. */
export function eoOutcomeWords(o, endTime, hasHvu = true) {
  if (!o) return 'still running';
  const at = eoHM(Number.isFinite(endTime) ? endTime : o.t);
  if (o.winner === 'red') return `${/HVU/.test(o.cause) ? 'HVU sunk' : 'ship sunk'} at ${at}`;
  if (o.winner === 'blue') return `${hasHvu ? 'HVU survives, ' : ''}${o.cause} at ${at}`;
  return hasHvu ? 'HVU survives (time limit)' : 'draw at the time limit';
}
/** One line comparing the branch with orders against the run without them. */
export function eoCompareLine(withF, baseF, hasHvu = true) {
  const a = withF && withF.outcome ? eoOutcomeWords(withF.outcome, withF.endTime, hasHvu) : 'simulating…';
  if (!baseF || !baseF.outcome) return `With your orders: ${a}`;
  const b = eoOutcomeWords(baseF.outcome, baseF.endTime, hasHvu), same = withF && withF.outcome && withF.outcome.winner === baseF.outcome.winner && Math.abs(withF.endTime - baseF.endTime) < 1;
  return `With your orders: ${a} (${same ? 'same as without orders' : 'was ' + b})`;
}
