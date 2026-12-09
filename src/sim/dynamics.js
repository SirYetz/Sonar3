// Platform dynamics and speed-dependent acoustics (pure, DOM-free; runs in Node, a Worker and the page).
// Manoeuvring: first-order turn / speed / depth model per generic platform class. A ship turns at omega = v / R with R = tactical diameter / 2
// (tactical diameter is roughly speed independent for displacement ships), the rate building up over the rudder delay; speed changes at a
// limited rate; submarines change depth at a limited rate. Aircraft turn at a bank-angle limited rate omega = g tan(bank) / v, capped.
// Acoustics: own-ship self noise (machinery + flow), target radiated noise vs speed with cavitation inception, and the stern baffles.
// Every class number below is GENERIC and tagged [placeholder]: open-literature orders of magnitude, never a real named platform.
// Units: SI inside (m, s, m/s, deg true for courses); class tables are in knots and kn/min because that is how they are quoted.
import { movePlatform, MAX_SUBSTEP_S } from './clock.js';
import { inArea, terrainDepth } from './area.js';
import { ambientNoiseSpectrum } from '../physics/noise.js';

export const DYN_KN = 1852 / 3600;
export const DYN_MAX_SUBSTEP_S = 1;
const DYN_G = 9.80665;

// Acoustic fields (all [placeholder]):
//   selfMachDB / selfFlowDB: own machinery and flow self-noise spectrum levels at the hull sonar, dB re 1 uPa^2/Hz at 1 kHz and 10 kn.
//   selfMachSlope / selfFlowSlope: dB per decade of speed (machinery ~20, flow ~60: turbulent boundary-layer pressure ~ v^5..v^6, Urick ch. 11).
//   selfFreqSlope: dB per decade of frequency (self noise falls ~6 dB/octave = -20 dB/decade, Urick ch. 11).
//   radRefKn, radBaseDB: reference speed and in-band radiated level there (used when the caller gives no base level).
//   radFloorRelDB: speed-independent machinery floor relative to the level at radRefKn. radSlope: dB per decade (Ross: 50-60 log v).
//   cavInceptionKn: propeller cavitation inception speed at zero depth; grows as sqrt(1 + z/10) with propeller depth z (Ross ch. 4).
//   cavJumpDB: broadband increase at inception (at high frequency). propDepthM: propeller depth of a surface ship.
//   arrayType: hull | towed | omni. baffleHalfDeg: half-width of the blind arc (astern for hull, ahead for towed). baffleLossDB: loss deep inside it.
export const PLATFORM_CLASSES = {
  // ~130 m hull, gas-turbine/diesel; TD ~4.5 lengths; 0-20 kn in ~4 min. [placeholder]
  frigate: { label: 'Frigate (generic)', kind: 'surface', lengthM: 130, maxSpeedKn: 29, cruiseKn: 16, accelKnPerMin: 5, decelKnPerMin: 4, tacticalDiameterM: 600, rudderDelayS: 12,
    selfMachDB: 58, selfFlowDB: 52, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 16, radBaseDB: 150, radFloorRelDB: -20, radSlope: 55, cavInceptionKn: 10, cavJumpDB: 8, propDepthM: 5,
    arrayType: 'hull', baffleHalfDeg: 30, baffleLossDB: 20 },
  // ~155 m hull; larger and slightly slower to respond than the frigate; TD ~5 lengths. [placeholder]
  destroyer: { label: 'Destroyer (generic)', kind: 'surface', lengthM: 155, maxSpeedKn: 30, cruiseKn: 18, accelKnPerMin: 4, decelKnPerMin: 3, tacticalDiameterM: 750, rudderDelayS: 15,
    selfMachDB: 58, selfFlowDB: 52, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 18, radBaseDB: 153, radFloorRelDB: -20, radSlope: 55, cavInceptionKn: 10, cavJumpDB: 8, propDepthM: 6,
    arrayType: 'hull', baffleHalfDeg: 30, baffleLossDB: 20 },
  // ~60 m hull, high power-to-weight; TD ~4 lengths; noisier, shallow propellers. [placeholder]
  patrolVessel: { label: 'Patrol vessel (generic)', kind: 'surface', lengthM: 60, maxSpeedKn: 24, cruiseKn: 14, accelKnPerMin: 8, decelKnPerMin: 6, tacticalDiameterM: 240, rudderDelayS: 6,
    selfMachDB: 62, selfFlowDB: 55, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 14, radBaseDB: 150, radFloorRelDB: -18, radSlope: 55, cavInceptionKn: 7, cavJumpDB: 8, propDepthM: 3,
    arrayType: 'hull', baffleHalfDeg: 35, baffleLossDB: 20 },
  // ~250 m bulk/container hull, slow-revving diesel: very slow speed changes, TD ~5 lengths; cavitating at service speed (Ross, merchant SL ~170-180 dB). [placeholder]
  merchant: { label: 'Large merchant (generic)', kind: 'surface', lengthM: 250, maxSpeedKn: 20, cruiseKn: 14, accelKnPerMin: 0.6, decelKnPerMin: 0.4, tacticalDiameterM: 1200, rudderDelayS: 30,
    selfMachDB: 66, selfFlowDB: 55, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 14, radBaseDB: 170, radFloorRelDB: -15, radSlope: 50, cavInceptionKn: 6, cavJumpDB: 6, propDepthM: 7,
    arrayType: 'omni', baffleHalfDeg: 0, baffleLossDB: 0 },
  // ~70 m conventional boat; battery-limited sprint; TD ~5 lengths; depth rate ~1 m/s. [placeholder]
  submarineDiesel: { label: 'Diesel-electric submarine (generic)', kind: 'submarine', lengthM: 70, maxSpeedKn: 20, cruiseKn: 6, accelKnPerMin: 2, decelKnPerMin: 2, tacticalDiameterM: 350, rudderDelayS: 10, maxDepthM: 300, depthRateMps: 1.0,
    selfMachDB: 45, selfFlowDB: 45, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 6, radBaseDB: 110, radFloorRelDB: -25, radSlope: 60, cavInceptionKn: 4, cavJumpDB: 12,
    arrayType: 'hull', baffleHalfDeg: 30, baffleLossDB: 20 },
  // ~110 m nuclear boat; sustained high speed; TD ~5 lengths; depth rate ~1.5 m/s. [placeholder]
  submarineNuclear: { label: 'Nuclear submarine (generic)', kind: 'submarine', lengthM: 110, maxSpeedKn: 30, cruiseKn: 12, accelKnPerMin: 2.5, decelKnPerMin: 2, tacticalDiameterM: 550, rudderDelayS: 15, maxDepthM: 450, depthRateMps: 1.5,
    selfMachDB: 48, selfFlowDB: 44, selfMachSlope: 20, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 12, radBaseDB: 125, radFloorRelDB: -25, radSlope: 57.5, cavInceptionKn: 5, cavJumpDB: 12,
    arrayType: 'hull', baffleHalfDeg: 30, baffleLossDB: 20 },
  // Medium ASW helicopter: ~120 kn transit, 30 deg bank turns, hovers and pedal-turns; dip cycle ~10 min, dome to ~300 m on a ~4 m/s winch. [placeholder]
  helicopter: { label: 'ASW helicopter, dipping (generic)', kind: 'helicopter', maxSpeedKn: 140, cruiseKn: 120, accelKnPerMin: 40, decelKnPerMin: 40, rudderDelayS: 3, bankDeg: 30, maxTurnDps: 20, canHover: true,
    dipTimeS: 600, maxDipDepthM: 300, cableRateMps: 4,
    selfMachDB: 45, selfFlowDB: 30, selfMachSlope: 0, selfFlowSlope: 60, selfFreqSlope: -20, radRefKn: 0, radBaseDB: 0, radFloorRelDB: 0, radSlope: 0, cavInceptionKn: Infinity, cavJumpDB: 0,
    arrayType: 'omni', baffleHalfDeg: 0, baffleLossDB: 0 },
  // Maritime patrol aircraft: ~350 kn dash, ~200 kn on station, 30 deg bank, cannot hover (stall). Sensors are its buoys. [placeholder]
  mpa: { label: 'Maritime patrol aircraft (generic)', kind: 'fixedwing', maxSpeedKn: 350, cruiseKn: 230, patrolKn: 200, minSpeedKn: 150, accelKnPerMin: 30, decelKnPerMin: 30, rudderDelayS: 4, bankDeg: 30, maxTurnDps: 6, canHover: false,
    selfMachDB: 30, selfFlowDB: 20, selfMachSlope: 0, selfFlowSlope: 0, selfFreqSlope: -20, radRefKn: 0, radBaseDB: 0, radFloorRelDB: 0, radSlope: 0, cavInceptionKn: Infinity, cavJumpDB: 0,
    arrayType: 'omni', baffleHalfDeg: 0, baffleLossDB: 0 },
  // Passive omni sonobuoy: does not move under its own power (drift not modelled); hydrophone self noise only. [placeholder]
  sonobuoy: { label: 'Sonobuoy (generic)', kind: 'buoy', maxSpeedKn: 0, cruiseKn: 0, accelKnPerMin: 0, decelKnPerMin: 0, rudderDelayS: 1,
    selfMachDB: 30, selfFlowDB: 20, selfMachSlope: 0, selfFlowSlope: 0, selfFreqSlope: -20, radRefKn: 0, radBaseDB: 0, radFloorRelDB: 0, radSlope: 0, cavInceptionKn: Infinity, cavJumpDB: 0,
    arrayType: 'omni', baffleHalfDeg: 0, baffleLossDB: 0 },
};
// Self-noise coupling per sonar preset relative to a hull array (dB): a towed or variable-depth body is far from the machinery. [placeholder]
export const SELF_NOISE_COUPLING_DB = { hullLF: 0, subBow: 0, vds: -10, towed: -12, dipping: 0, buoy: 0 };

// Class object from a key or an object; null when unknown.
export const dynClassOf = c => (typeof c === 'string' ? PLATFORM_CLASSES[c] || null : (c && typeof c === 'object' ? c : null));
const dynWrap180 = a => { let d = ((a + 180) % 360 + 360) % 360 - 180; if (d === -180) d = 180; return d; };
const dynNorm360 = a => ((a % 360) + 360) % 360;
const dynClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dynBearing = (dx, dy) => dynNorm360(Math.atan2(dx, dy) * 180 / Math.PI);
const dynIsAir = C => C.kind === 'helicopter' || C.kind === 'fixedwing';

// Maximum turn rate (deg/s) at speed v (m/s). Ships: v / R with R = TD/2 (zero when stopped). Aircraft: g tan(bank) / v, capped; a hovering helicopter pedal-turns at the cap.
export function turnRateDps(cls, v) {
  const C = dynClassOf(cls); if (!C) return 0;
  if (dynIsAir(C)) {
    if (v < 1) return C.canHover ? C.maxTurnDps : 0;
    return Math.min(C.maxTurnDps, DYN_G * Math.tan(C.bankDeg * Math.PI / 180) / v * 180 / Math.PI);
  }
  if (!(C.tacticalDiameterM > 0)) return 0;
  return v / (C.tacticalDiameterM / 2) * 180 / Math.PI;
}
// Steady turn radius (m) at speed v (m/s).
export function turnRadiusM(cls, v) {
  const C = dynClassOf(cls); if (!C) return 0;
  if (!dynIsAir(C)) return (C.tacticalDiameterM || 0) / 2;
  const w = turnRateDps(C, v) * Math.PI / 180; return w > 0 ? v / w : 0;
}
// An aircraft that cannot hover (fixed wing) must keep at least its minimum speed (stall); ships, submarines and helicopters may stop.
const dynMustFly = C => dynIsAir(C) && !C.canHover;
// Speed limits of a class (m/s): ordered speeds are clamped into [minMs, maxMs]; 0 (stop / hover / parked) is allowed except for a class that
// cannot hover, whose every order (0 included) is raised to minSpeedKn.
const dynSpeedTarget = (C, v) => { if (!(v > 0) && !dynMustFly(C)) return 0; return dynClamp(v > 0 ? v : 0, (C.minSpeedKn || 0) * DYN_KN, C.maxSpeedKn * DYN_KN); };

// One integration sub-step h (<= 1 s) of a platform with class C. Mutates q (a private copy).
function dynSubStep(q, C, h) {
  const order = q.order || {};
  let desC = Number.isFinite(order.course) ? order.course : q.course;
  let desV = Number.isFinite(order.speed) ? order.speed : q.speed;
  const decel = C.decelKnPerMin * DYN_KN / 60, rudS = Math.max(0.1, C.rudderDelayS || 1);
  // ---- hold / dip at a waypoint: stop, lower the dome (helicopter), dwell, raise, then continue ----
  if (q.hold) {
    const H = q.hold; desV = 0;
    if (H.phase === 'stop' && q.speed <= 1e-6) H.phase = H.dipM > 0 ? 'lower' : 'dwell';
    if (H.phase === 'lower') { q.dipM = Math.min(H.dipM, (q.dipM || 0) + (C.cableRateMps || 4) * h); if (q.dipM >= H.dipM - 1e-9) H.phase = 'dwell'; }
    else if (H.phase === 'dwell') { H.left -= h; if (H.left <= 0) H.phase = H.dipM > 0 ? 'raise' : 'done'; }
    else if (H.phase === 'raise') { q.dipM = Math.max(0, (q.dipM || 0) - (C.cableRateMps || 4) * h); if (q.dipM <= 1e-9) { q.dipM = 0; H.phase = 'done'; } }
    if (H.phase === 'done') { q.hold = undefined; if (Number.isFinite(H.resumeSpeed)) q.order = { ...q.order, speed: H.resumeSpeed }; desV = q.order && Number.isFinite(q.order.speed) ? q.order.speed : 0; }
  }
  // ---- waypoint guidance (lead turn, anti-orbit, optional hold/dip arrival) ----
  if (!q.hold && q.waypoints && q.waypoints.length) {
    for (let guard = 0; guard < 4 && q.waypoints.length; guard++) {
      const w = q.waypoints[0], dx = w.x - q.x, dy = w.y - q.y, d = Math.hypot(dx, dy), brg = d > 1e-6 ? dynBearing(dx, dy) : q.course;
      const vRef = Math.max(q.speed, 0.5), R = turnRadiusM(C, vRef), rel = Math.abs(dynWrap180(brg - q.course)), cap = Math.max(20, 0.05 * R);
      const holds = (w.hold > 0 || w.dip > 0) && (C.canHover || !dynIsAir(C));
      const abaft = d < R && rel > 90;
      if (holds) {
        if (d <= cap || abaft) {
          q.waypoints.shift(); q.wpFrom = { x: w.x, y: w.y }; const hold = w.hold > 0 ? w.hold : (C.dipTimeS || 0), dipM = w.dip > 0 && C.maxDipDepthM ? Math.min(w.dip, C.maxDipDepthM) : 0;
          q.hold = { phase: 'stop', left: hold, dipM, resumeSpeed: Number.isFinite(w.speed) ? w.speed : (Number.isFinite(order.speed) ? order.speed : q.speed) };
          q.order = { ...q.order, course: q.course }; desC = q.course; desV = 0; break;
        }
        desC = brg; desV = Math.min(desV > 0 ? desV : C.cruiseKn * DYN_KN, Math.sqrt(2 * decel * Math.max(0, d - cap)) + 0.2); break;
      }
      const nx = q.waypoints[1];
      let lead = 0;
      if (nx) { const turn = Math.abs(dynWrap180(dynBearing(nx.x - w.x, nx.y - w.y) - brg)); lead = R * Math.tan(Math.min(turn, 120) * Math.PI / 360) + vRef * rudS / 2; }
      // + half a step of travel: the pass is decided at the step start, so this centres the timing error (keeps results step-size independent)
      if (d <= Math.max(lead, cap) + 0.5 * q.speed * h || abaft) {
        q.waypoints.shift();
        if (Number.isFinite(w.speed) && w.speed >= 0) { q.order = { ...q.order, speed: w.speed }; desV = w.speed; }
        if (!q.waypoints.length) {
          const from = q.wpFrom, legC = from && Math.hypot(w.x - from.x, w.y - from.y) > 1 ? dynBearing(w.x - from.x, w.y - from.y) : brg;
          q.order = { ...q.order, course: legC }; desC = legC;
        }
        q.wpFrom = { x: w.x, y: w.y };
        continue;
      }
      desC = brg; break;
    }
  }
  // ---- speed ----
  const vT = dynSpeedTarget(C, desV), v0 = q.speed, acc = C.accelKnPerMin * DYN_KN / 60;
  const v1 = vT > v0 ? Math.min(vT, v0 + acc * h) : Math.max(vT, v0 - decel * h);
  // ---- heading: rudder fraction ramps over rudderDelayS; the rudder is commanded so that taking it off at full rate (heading gained 0.5 r^2 wMax rudderDelayS)
  // ends the turn on the ordered course: finite-time steadying without overshoot ----
  const vm = 0.5 * (v0 + v1), wMax = turnRateDps(C, vm), err = dynWrap180(desC - q.course);
  const cmd = Math.sign(err) * Math.min(1, Math.sqrt(2 * Math.abs(err) / Math.max(1e-9, wMax * rudS))), rud0 = q.rudder || 0, rud = rud0 + dynClamp(cmd - rud0, -h / rudS, h / rudS);
  let dpsi = 0.5 * (rud0 + rud) * wMax * h;
  if (Math.sign(dpsi) === Math.sign(err) && Math.abs(dpsi) > Math.abs(err)) dpsi = err;
  if (Math.abs(err) < 1e-9) dpsi = 0;
  const cm = (q.course + dpsi / 2) * Math.PI / 180;
  q.x += vm * h * Math.sin(cm); q.y += vm * h * Math.cos(cm);
  q.course = dynNorm360(q.course + dpsi); q.speed = v1; q.rudder = Math.abs(rud) < 1e-12 ? 0 : rud;
  // ---- depth (submarines only) ----
  if (C.kind === 'submarine') {
    const zT = dynClamp(Number.isFinite(order.depth) ? order.depth : q.z, 0, C.maxDepthM ?? 300), dz = (C.depthRateMps || 1) * h;
    q.z = dynClamp(zT > q.z ? Math.min(zT, q.z + dz) : Math.max(zT, q.z - dz), 0, C.maxDepthM ?? 300);
  }
}

/** Advance one platform with a class (p.cls) by dt seconds; returns a NEW object (input not mutated). Without a known class: clock.movePlatform. */
export function stepDynamics(p, dt) {
  const C = dynClassOf(p.cls);
  if (!C) return movePlatform(p, Math.max(0, dt));
  const q = { ...p };
  if (p.waypoints) q.waypoints = p.waypoints.map(w => ({ ...w }));
  if (p.order) q.order = { ...p.order };
  if (p.hold) q.hold = { ...p.hold };
  if (!(dt > 0) || C.kind === 'buoy') return q;
  const n = Math.ceil(dt / DYN_MAX_SUBSTEP_S - 1e-9), h = dt / n;
  for (let i = 0; i < n; i++) dynSubStep(q, C, h);
  return q;
}

/**
 * Same signature and result as clock.stepPlatforms: platforms with a class use stepDynamics, the others clock.movePlatform (identical results to
 * stepPlatforms for them). A platform that would leave the area stops at the edge (speed 0, ordered speed 0) and is reported in `left`; an aircraft
 * that cannot hover (fixed wing) cannot stop: it is held on the edge at its speed, its waypoints outside the area are dropped and it is ordered
 * to turn back toward the area centre (at its turn rate, so it flies a turn along the edge back inside). With an area,
 * a submarine is kept at least 10 m above the local seabed [placeholder keel clearance].
 */
export function stepPlatformsDynamic(platforms, dt, area) {
  let ps = platforms.map(p => ({ ...p })); const left = [];
  for (let rem = Math.max(0, dt); rem > 1e-9;) {
    const h = Math.min(rem, MAX_SUBSTEP_S); rem -= h;
    ps = ps.map(p => {
      const C = dynClassOf(p.cls);
      if (!C && !(p.speed > 0)) return p;
      let n = C ? stepDynamics(p, h) : movePlatform(p, h);
      if (C && C.kind === 'submarine' && area) { const floor = terrainDepth(area, n.x, n.y) - 10; if (n.z > floor) n = { ...n, z: Math.max(0, floor) }; }
      if (!area || inArea(area, n.x, n.y)) return n;
      const half = area.sizeM / 2; if (!left.includes(p.id)) left.push(p.id);
      const out = { ...n, x: Math.max(-half, Math.min(half, n.x)), y: Math.max(-half, Math.min(half, n.y)), speed: 0 };
      if (C && dynMustFly(C)) {
        out.speed = n.speed; out.order = { ...(n.order || {}), course: dynBearing(-out.x, -out.y) };
        if (n.waypoints) { const w = n.waypoints.filter(q => inArea(area, q.x, q.y)); if (w.length) out.waypoints = w; else delete out.waypoints; }
        return out;
      }
      if (C) { out.order = { ...(n.order || {}), speed: 0 }; out.rudder = 0; }
      return out;
    });
  }
  return { platforms: ps, left };
}

/** Validated dynamics fields of a platform from a scenario file: { cls?, order?, waypoints? } (only the fields that are valid), plus warnings. */
export function cleanPlatformDynamics(p) {
  const out = {}, warnings = [];
  if (p.cls !== undefined) {
    const C = typeof p.cls === 'string' ? PLATFORM_CLASSES[p.cls] : null;
    if (!C) warnings.push(`unknown platform class "${String(p.cls).slice(0, 24)}" ignored`);
    else if (C.kind !== p.kind) warnings.push(`class ${p.cls} is a ${C.kind}, platform is a ${p.kind}: class ignored`);
    else out.cls = p.cls;
  }
  const C = out.cls ? PLATFORM_CLASSES[out.cls] : null;
  if (p.order !== undefined) {
    const o = p.order, r = {};
    if (o && typeof o === 'object') {
      if (Number.isFinite(o.course)) r.course = dynNorm360(o.course);
      if (Number.isFinite(o.speed)) r.speed = dynClamp(o.speed, 0, C ? C.maxSpeedKn * DYN_KN : 400);
      if (Number.isFinite(o.depth)) r.depth = dynClamp(o.depth, 0, C && C.maxDepthM ? C.maxDepthM : 6000);
    }
    if (Object.keys(r).length) out.order = r; else warnings.push('order ignored (needs a finite course, speed or depth)');
  }
  if (Array.isArray(p.waypoints)) out.waypoints = p.waypoints.filter(w => w && Number.isFinite(w.x) && Number.isFinite(w.y)).slice(0, 32).map(w => ({ x: w.x, y: w.y,
    ...(Number.isFinite(w.speed) && w.speed >= 0 ? { speed: Math.min(400, w.speed) } : {}),
    ...(Number.isFinite(w.hold) && w.hold > 0 ? { hold: Math.min(7200, w.hold) } : {}),
    ...(Number.isFinite(w.dip) && w.dip > 0 ? { dip: Math.min(C && C.maxDipDepthM ? C.maxDipDepthM : 500, w.dip) } : {}) }));
  return { ...out, warnings };
}

// ---------------- acoustics ----------------
/** Power sum of levels in dB: 10 log10(sum 10^(L/10)). Non-finite or missing levels are skipped; no levels -> -Infinity. */
export function combineNoiseDB(...levels) {
  // v67: no .flat() copy (hot in engagements); same one-level flattening and summation order
  let s = 0;
  for (const L of levels) { if (Array.isArray(L)) { for (const x of L) if (Number.isFinite(x)) s += Math.pow(10, x / 10); } else if (Number.isFinite(L)) s += Math.pow(10, L / 10); }
  return s > 0 ? 10 * Math.log10(s) : -Infinity;
}
/**
 * Own-ship self-noise spectrum level at the sonar, dB re 1 uPa^2/Hz (power-sum it with the ambient spectrum level before adding 10 log B).
 * Urick (Principles of Underwater Sound, self-noise chapter): at low speed machinery dominates and rises slowly with speed; above ~10-15 kn
 * flow noise over the dome takes over, rising ~50-60 log v; the spectrum falls ~6 dB/octave. Machinery is floored at 3 kn (auxiliaries run at rest).
 * opts.sonarPreset applies SELF_NOISE_COUPLING_DB (towed / VDS bodies are far from the machinery).
 */
export function selfNoiseDB(cls, speedKn, fHz, opts = {}) {
  const C = dynClassOf(cls); if (!C) return -Infinity;
  const v = Math.max(0, speedKn || 0), fT = (C.selfFreqSlope ?? -20) * Math.log10(Math.max(fHz, 1) / 1000);
  const mach = C.selfMachDB + (C.selfMachSlope || 0) * Math.log10(Math.max(v, 3) / 10) + fT;
  const flow = v > 0 && C.selfFlowSlope ? C.selfFlowDB + C.selfFlowSlope * Math.log10(v / 10) + fT : -Infinity;
  return combineNoiseDB(mach, flow) + (SELF_NOISE_COUPLING_DB[opts.sonarPreset] || 0);
}
/** Cavitation inception speed (kn) at propeller depth z (m): v_i = v_i0 sqrt(1 + z/10) (cavitation number ~ static head / v^2; 10 m of water ~ 1 atm; Ross). */
export function cavitationInceptionKn(cls, depthM) {
  const C = dynClassOf(cls); if (!C) return Infinity;
  const z = C.kind === 'surface' ? (C.propDepthM || 5) : Math.max(0, depthM || 0);
  return C.cavInceptionKn * Math.sqrt(1 + z / 10);
}
/**
 * Target radiated source level in the sonar band (dB re 1 uPa @ 1 m), speed dependent (Ross, Mechanics of Underwater Noise; Urick ch. 10):
 * a speed-independent machinery floor power-summed with a propeller/flow term rising radSlope log10(v / v_ref) (~50-60 dB/decade), normalised
 * so the non-cavitating level at v_ref equals baseDB (the scenario's radiated level; class radBaseDB if omitted). Above the inception speed
 * (cavitationInceptionKn, grows with depth) a broadband cavitation component cavJumpDB higher is added (abrupt onset, weaker below ~300 Hz).
 */
export function radiatedNoiseDB(cls, speedKn, depthM, fHz, baseDB) {
  const C = dynClassOf(cls), base = Number.isFinite(baseDB) ? baseDB : (C ? C.radBaseDB : NaN);
  if (!C || !(C.radSlope > 0) || !(C.radRefKn > 0)) return base;
  const v = Math.max(0, speedKn || 0), floor = Math.pow(10, C.radFloorRelDB / 10), prop = v > 0 ? Math.pow(v / C.radRefKn, C.radSlope / 10) : 0;
  let p = (floor + prop) / (floor + 1);
  if (v > cavitationInceptionKn(C, depthM)) p += prop * Math.pow(10, C.cavJumpDB * (1 / (1 + Math.pow(300 / Math.max(fHz, 1), 2))) / 10);
  return base + 10 * Math.log10(p);
}
/**
 * Baffle loss (dB, >= 0) toward a target at true bearing bearingToTargetDeg from a sensor on course sensorPlatform.course.
 * Hull arrays are blind in a stern arc of +-baffleHalfDeg (own wake and machinery, dome shadow); a towed array is weak at FORWARD endfire
 * (own-ship noise along the tow axis, poor endfire resolution). Partial attenuation, not hard blanking: full loss inside the arc, a raised-cosine
 * taper over the 10 deg outside it (beam edges are not sharp in practice). opts.arrayType overrides the class array.
 */
export function baffleLossDB(sensorPlatform, sensorCls, bearingToTargetDeg, opts = {}) {
  const C = dynClassOf(sensorCls); if (!C || !(C.baffleHalfDeg > 0)) return 0;
  const type = opts.arrayType || C.arrayType, half = type === 'towed' ? 20 : C.baffleHalfDeg, loss = type === 'towed' ? 10 : C.baffleLossDB, taper = 10;
  if (type !== 'hull' && type !== 'towed') return 0;
  const rel = Math.abs(dynWrap180(bearingToTargetDeg - sensorPlatform.course)), off = type === 'towed' ? rel : 180 - rel;
  if (off <= half) return loss;
  if (off >= half + taper) return 0;
  return loss * 0.5 * (1 + Math.cos(Math.PI * (off - half) / taper));
}
/** True when the target lies in the sensor's blind arc (the full-loss core of baffleLossDB). */
export function inBaffles(sensorPlatform, sensorCls, bearingToTargetDeg, opts = {}) {
  const C = dynClassOf(sensorCls); if (!C) return false;
  const L = baffleLossDB(sensorPlatform, C, bearingToTargetDeg, opts), full = (opts.arrayType || C.arrayType) === 'towed' ? 10 : C.baffleLossDB;
  return full > 0 && L >= full - 1e-9;
}
/**
 * Detection config for one sensor-contact pair with speed effects (pure; cfg as produced by makeConfig): self noise power-summed into the noise
 * offset, contact radiated level from its speed/depth, baffle loss on passive signal and on both active legs. Returns { cfg, selfDB, ambientDB, radDB, baffleDB }.
 * sensor/contact: platforms ({course, speed m/s, z, cls?}); bearingDeg: true bearing sensor -> contact; opts.sonarPreset, opts.arrayType.
 */
export function speedAdjustedConfig(cfg, sensor, contact, bearingDeg, opts = {}) {
  const out = { ...cfg }, amb = ambientNoiseSpectrum(cfg.fHz, cfg.shipping, cfg.windMS).total + (cfg.noiseOffset || 0);
  let selfDB = -Infinity, radDB = cfg.targetNoiseSL, baffleDB = 0;
  if (sensor && dynClassOf(sensor.cls)) {
    selfDB = selfNoiseDB(sensor.cls, sensor.speed / DYN_KN, cfg.fHz, opts);
    out.noiseOffset = (cfg.noiseOffset || 0) + combineNoiseDB(amb, selfDB) - amb;
    baffleDB = baffleLossDB(sensor, sensor.cls, bearingDeg, opts);
  }
  if (contact && dynClassOf(contact.cls)) radDB = radiatedNoiseDB(contact.cls, contact.speed / DYN_KN, Math.max(0, contact.z || 0), cfg.fHz, cfg.targetNoiseSL);
  out.targetNoiseSL = radDB - baffleDB;
  if (baffleDB > 0) { out.sourceLevel = cfg.sourceLevel - baffleDB; out.targetTS = cfg.targetTS - baffleDB; }
  return { cfg: out, selfDB, ambientDB: amb, radDB, baffleDB };
}
