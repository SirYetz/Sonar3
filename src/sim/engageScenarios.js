// Living engagements: scenario schema, validation, generic sensor / weapon / doctrine placeholder tables and the built-in scripted scenarios.
// Pure, DOM-free. Units SI inside (m, s, m/s, dB); scenario files may give speeds in knots (fields ending Kn) and distances in nm (fields ending Nm).
// EVERY number in the tables below is a GENERIC PLACEHOLDER [placeholder]: open-literature orders of magnitude, never a real platform, sonar or weapon.
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';
import { epCleanEnvironment } from './engagePhysics.js';

export const ENG_NM = 1852;
export const ENG_KYD = 914.4;

// Sensors. mode flags say which processing the sensor offers; pingS is the active transmission interval (s); bearingSigmaDeg overrides the
// DI-based bearing error (DIFAR buoys); procGainDB is extra passive narrowband (tonal / long-integration) processing gain over the energy detector; preset is the sonar preset key used for self-noise coupling (dynamics.SELF_NOISE_COUPLING_DB). [placeholder]
export const ENG_SENSORS = {
  hull: { label: 'hull array', preset: 'hullLF', f: 3000, B: 300, DI: 22, SL: 215, depth: 6, beamV: 30, passive: true, active: true, pingS: 20, arrayType: 'hull' },
  towed: { label: 'towed array', preset: 'towed', f: 200, B: 20, DI: 15, SL: 0, depth: 150, beamV: 30, procGainDB: 12, passive: true, active: false, arrayType: 'towed' },
  vds: { label: 'variable depth sonar', preset: 'vds', f: 1000, B: 100, DI: 18, SL: 215, depth: 100, beamV: 30, passive: true, active: true, pingS: 24, arrayType: 'omni' },
  dip: { label: 'dipping sonar', preset: 'dipping', f: 5000, B: 500, DI: 15, SL: 205, depth: 150, beamV: 30, passive: true, active: true, pingS: 15, arrayType: 'omni' },
  buoyP: { label: 'passive sonobuoy', preset: 'buoy', f: 300, B: 30, DI: 3, SL: 0, depth: 90, beamV: 360, procGainDB: 20, passive: true, active: false, arrayType: 'omni', bearingSigmaDeg: 8, lifeS: 4 * 3600 },
  buoyA: { label: 'active sonobuoy', preset: 'buoyActive', f: 7000, B: 200, DI: 3, SL: 200, depth: 90, beamV: 360, passive: false, active: true, pingS: 30, arrayType: 'omni', bearingSigmaDeg: 10, lifeS: 1.5 * 3600 },
  subBow: { label: 'bow array', preset: 'subBow', f: 3000, B: 300, DI: 25, SL: 0, depth: 150, beamV: 30, passive: true, active: false, arrayType: 'hull' },
  subFlank: { label: 'flank array', preset: 'towed', f: 400, B: 40, DI: 18, SL: 0, depth: 150, beamV: 30, procGainDB: 6, passive: true, active: false, arrayType: 'omni' },
};
// Intercept (counter-detection) receivers: wide band, low gain, detects a transmission when SL - TL - (NL in its band - DI) exceeds thresholdDB. [placeholder]
export const ENG_INTERCEPT = { B: 4000, DI: 3, thresholdDB: 12, bearingSigmaDeg: 4, maxRangeM: 120000 };
// Weapons for torpedo.js (launch params) plus engagement data: launch range limits, seeker 50 % range, kill probability on a hit by target size,
// salvo spread. lwt: lightweight, ship tube or helicopter drop; hwt: heavyweight, submarine tube. [placeholder]
export const ENG_WEAPONS = {
  lwt: { label: 'lightweight torpedo (generic)', torp: { speedSearch: 15.4, speedAttack: 23.1, maxRange: 11000, runOutDist: 300, turnRate: 12, depthRate: 5, pattern: 'circle', circleRate: 6, lethalRadius: 12, lethalDepth: 25, confirmN: 2, lossTime: 15, maxReattacks: 2 },
    seekerRangeM: 1400, maxLaunchRangeM: 5500, dropRangeM: 500, pk: { submarine: 0.85, surface: 0.6, large: 0.4 } },
  hwt: { label: 'heavyweight torpedo (generic)', torp: { speedSearch: 15.4, speedAttack: 23.1, maxRange: 40000, runOutDist: 1500, turnRate: 6, depthRate: 3, pattern: 'snake', runDepth: 40, searchDepth: 12, lethalRadius: 15, lethalDepth: 30, confirmN: 2, lossTime: 20, maxReattacks: 2 },
    seekerRangeM: 4500, maxLaunchRangeM: 20000, pk: { submarine: 0.9, surface: 0.85, large: 0.8 } },
};
// rejectP: chance that a torpedo's processing classifies a given decoy as false and ignores it (seeded per torpedo-decoy pair). [placeholder]
export const ENG_DECOY = { TS: 30, life: 600, rejectP: 0.4 };
// Radiated in-band level (dB re 1 uPa @ 1 m) of a running torpedo, heard by ships and submarines (torpedo alarm). [placeholder]
export const ENG_TORPEDO_NOISE_DB = 128;
// Damage points: a hit that does not kill (1 - pk) leaves the platform damaged (speed capped at damagedSpeedFrac of its maximum); a second hit kills. [placeholder]
export const ENG_DAMAGED_SPEED_FRAC = 0.5;

// Blue doctrine (parameterised state machines; engageDoctrine.js). [placeholder]
export const ENG_BLUE_DOCTRINE = {
  screenActive: false,
  hvuThreatKn: 16, turnAwayMaxDeg: 90, resumeAfterS: 1800,
  sau: { size: 2, auto: true, searchActive: true, confirmS: 300, unconfirmedSearchS: 1200, transitKn: 24, searchKn: 12, prosecuteKn: 10, searchStartNm: 5, searchTimeS: 5400, patternLegNm: 2.5, standoffNm: 2.5 },
  helo: { launchDelayS: 300, transitKn: 110, dipDepthM: 150, dipTimeS: 300, reserveS: 900, recoveryS: 180, turnaroundS: 1500, buoysPerPattern: 6, activeBuoysPerPattern: 3, dropSpacingNm: 1.5, searchDepthM: 150 },
  // searchDepthM: torpedo search depth when the contact has no fresh depth estimate (passive tracks, omni active buoys). [placeholder]
  release: { classification: 'certain', ellipseM: 1200, urgentEllipseM: 2500, reattackDelayS: 120, searchDepthM: 150 },
  evasion: { rule: { name: 'zigzag', kn: 26, offDeg: 50, legSec: 90, auto: true }, decoy: true, decoyRangeM: 3000 },
  classify: { windowS: 600, probableN: 4, probableSpanS: 240, probableSensors: 2, certainActive: 3, certainEllipseM: 2500, certainMinKn: 0.8, certainSpeedSigmas: 2, certainSpanS: 240, certainPassiveSensors: 3, certainPassiveN: 10, decayCertainS: 240, decayProbableS: 600, lostAfterS: 900, datumMaxAgeS: 3600, datumSpeedKn: 8 },
};
export const ENG_RED_DOCTRINE = {
  patrolKn: 4, approachKn: 5, sprintKn: 16, evadeKn: 14, quietKn: 4,
  patrolDepthM: 80, quietDepthM: 150, evadeDepthM: 250, useLayer: true, // v94 useLayer: choose depths from the water (edRedDepths); false = these fixed depths
  fireRangeM: 12000, idealFireM: 7000, fireEllipseM: 4500, sprintDriftS: 600, sprintSafeM: 35000, salvo: 2, spreadDeg: 6, reserveForHvu: 2,
  counterFire: true, counterFireRangeM: 6500, counterFireEllipseM: 2500,
  evadeSprintS: 300, evadeS: 1200, tmaLegS: 420, tmaLegDeg: 35, reattack: true, decoy: true, decoyRangeM: 3000,
  classify: { windowS: 900, probableN: 3, probableSpanS: 0, probableSensors: 2, certainActive: 99, certainEllipseM: 3000, certainMinKn: 0, certainSpeedSigmas: 0, certainSpanS: 0, certainPassiveSensors: 2, certainPassiveN: 8, decayCertainS: 300, decayProbableS: 900, lostAfterS: 1200, datumMaxAgeS: 3600, datumSpeedKn: 20 },
};
export const ENG_SENSE_DEFAULTS = { tCorr: 300, slowFrac: 0.3, falseRatePerHour: 0.35, redFalseRatePerHour: 0.1, radioRangeNm: 40, hintSE: 6 };
export const ENG_ENV_DEFAULTS = { shipping: 0.5, windMS: 6, layerDepthM: 60, layerLossDB: 8 };
export const ENG_SCRIPT_ACTIONS = ['placeThreat', 'formSAU', 'heloReady', 'setEmcon', 'message', 'initialDatum', 'layBuoys'];
export const ENG_SCRIPT_CONDITIONS = ['firstContact', 'firstProbable', 'firstCertain', 'firstTorpedo', 'sauFormed'];

const ecFin = (v, d) => (Number.isFinite(v) ? v : d);
const ecClamp = (v, lo, hi, d) => Math.min(hi, Math.max(lo, ecFin(+v, d)));
const ecMerge = (base, o) => { const out = { ...base }; if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (!(k in base)) continue; const b = base[k]; out[k] = b && typeof b === 'object' && !Array.isArray(b) ? ecMerge(b, o[k]) : (typeof b === typeof o[k] ? o[k] : b); } return out; };

// Planner overlay of one platform (sim/plannerScreen.js; absent on every built-in, so their stories are unchanged): per-sensor depth (m),
// centre frequency (Hz) and screen mode, a whole-ship screen mode (active: pings while on station; passive: the default doctrine), noActive
// (emission control: never transmits, also when prosecuting), and a helicopter screening pattern flown while no threat is held.
// Area planner (sim/plannerArea.js) addition, present only when that planner sets it: transit.loop (a submarine's closed loop of map points
// {x, y}, steered round in turn: the loitering boat of an area search).
// Barrier planner (sim/plannerBarrier.js) additions, present only when that planner sets them: patrol (a ship's closed loop of map points
// {x, y, speedKn}, flown again and again while not in the SAU) and helo.points (absolute dip points of the 'dip-line' pattern, cycled).
export const ENG_HELO_PATTERNS = ['dip-ahead', 'dip-flank', 'buoy-barrier', 'reserve', 'dip-line'];
const ecPts = (a, n) => (Array.isArray(a) ? a.filter(q => q && Number.isFinite(+q.x) && Number.isFinite(+q.y)).slice(0, n).map(q => ({ x: +q.x, y: +q.y, ...(Number.isFinite(+q.speedKn) ? { speedKn: ecClamp(q.speedKn, 0, 40, 10) } : {}) })) : []);
function ecPlanOverlay(o) {
  if (!o || typeof o !== 'object') return null;
  const sensors = {};
  for (const [k, v] of Object.entries(o.sensors && typeof o.sensors === 'object' ? o.sensors : {})) {
    if (!ENG_SENSORS[k] || !v || typeof v !== 'object') continue;
    sensors[k] = { ...(Number.isFinite(+v.depthM) ? { depthM: ecClamp(v.depthM, 2, 600, 100) } : {}), ...(Number.isFinite(+v.freqHz) ? { freqHz: ecClamp(v.freqHz, 50, 20000, ENG_SENSORS[k].f) } : {}), mode: v.mode === 'active' ? 'active' : 'passive' };
  }
  const hp = o.helo ? ecPts(o.helo.points, 16) : [], pp = ecPts(o.patrol, 32);
  const h = o.helo && typeof o.helo === 'object' && ENG_HELO_PATTERNS.includes(o.helo.pattern) ? { pattern: o.helo.pattern, intervalMin: ecClamp(o.helo.intervalMin, 5, 120, 20), ...(Number.isFinite(+o.helo.sectorDeg) ? { sectorDeg: +o.helo.sectorDeg, rangeNm: ecClamp(o.helo.rangeNm, 1, 20, 5) } : {}), ...(hp.length ? { points: hp } : {}) } : null;
  return { sensors, active: o.active === true, noActive: o.noActive === true, helo: h, ...(pp.length >= 2 ? { patrol: pp } : {}), ...(o.sau === 'lead' || o.sau === 'support' ? { sau: o.sau } : {}) };
}
/**
 * Validate and normalise a scenario. Returns { scenario, errors: [], warnings: [] }. Unknown classes, sensors and weapons are dropped with a warning;
 * missing doctrine / environment fields come from the defaults. Errors (no HVU-like target and no blue ship, duplicate ids, no red platform) make the
 * scenario unusable.
 */
export function engValidateScenario(src) {
  const errors = [], warnings = [], s = src && typeof src === 'object' ? src : {}, ids = new Set(), plats = [];
  if (!Array.isArray(s.platforms) || !s.platforms.length) errors.push('platforms: none given');
  for (const [i, p0] of (Array.isArray(s.platforms) ? s.platforms : []).entries()) {
    if (!p0 || typeof p0 !== 'object') { warnings.push(`platforms[${i}] ignored (not an object)`); continue; }
    const id = String(p0.id || `p${i + 1}`).slice(0, 24);
    if (ids.has(id)) { errors.push(`duplicate platform id "${id}"`); continue; }
    ids.add(id);
    const C = PLATFORM_CLASSES[p0.cls];
    if (!C) { errors.push(`platform ${id}: unknown class "${String(p0.cls).slice(0, 24)}"`); continue; }
    /* v95: neutral merchant shipping (side 'neutral', surface only): no doctrine, sensors or weapons; it steers its course or waypoints, makes noise
       that masks both sides' sonars and is a contact both sides must classify (sim/engageSense.js) */
    if (p0.side === 'neutral' && C.kind !== 'surface') { warnings.push(`platform ${id}: only surface ships can be neutral traffic; left out`); continue; }
    const side = p0.side === 'red' ? 'red' : p0.side === 'neutral' ? 'neutral' : 'blue', role = side === 'neutral' ? 'traffic' : ['hvu', 'escort', 'helo', 'mpa', 'sub'].includes(p0.role) ? p0.role : (C.kind === 'submarine' ? 'sub' : C.kind === 'helicopter' ? 'helo' : C.kind === 'fixedwing' ? 'mpa' : 'escort');
    if (side === 'neutral' && ((Array.isArray(p0.sensors) && p0.sensors.length) || Object.keys(p0.weapons || {}).length)) warnings.push(`platform ${id}: neutral traffic carries no sensors or weapons; removed`);
    const sensors = (side === 'neutral' ? [] : Array.isArray(p0.sensors) ? p0.sensors : []).filter(k => { const ok = !!ENG_SENSORS[k] || k === 'intercept'; if (!ok) warnings.push(`platform ${id}: unknown sensor "${String(k).slice(0, 24)}" ignored`); return ok; });
    const weapons = {}; for (const [k, n] of Object.entries(side === 'neutral' ? {} : p0.weapons || {})) { if (!ENG_WEAPONS[k]) { warnings.push(`platform ${id}: unknown weapon "${k}" ignored`); continue; } weapons[k] = Math.round(ecClamp(n, 0, 40, 0)); }
    const buoys = {}; for (const [k, n] of Object.entries(p0.buoys || {})) { if (!ENG_SENSORS[k] || !/^buoy/.test(k)) { warnings.push(`platform ${id}: unknown buoy type "${k}" ignored`); continue; } buoys[k] = Math.round(ecClamp(n, 0, 64, 0)); }
    if (Object.keys(buoys).length && C.kind !== 'helicopter' && C.kind !== 'fixedwing') { warnings.push(`platform ${id}: only aircraft carry sonobuoys; buoys removed`); for (const k of Object.keys(buoys)) delete buoys[k]; }
    const p = { id, name: String(p0.name || id).slice(0, 32), side, role, cls: p0.cls, kind: C.kind, x: ecFin(+p0.x, 0), y: ecFin(+p0.y, 0), course: ((ecFin(+p0.course, 0) % 360) + 360) % 360,
      speedKn: ecClamp(p0.speedKn, 0, C.maxSpeedKn, C.kind === 'submarine' ? 4 : 0), depthM: C.kind === 'submarine' ? ecClamp(p0.depthM, 0, C.maxDepthM || 300, 100) : 0,
      sensors, weapons, buoys, decoys: side === 'neutral' ? 0 : Math.round(ecClamp(p0.decoys, 0, 20, 0)), radiatedDB: Number.isFinite(p0.radiatedDB) ? p0.radiatedDB : null, radiatedRefKn: Number.isFinite(p0.radiatedRefKn) ? ecClamp(p0.radiatedRefKn, 0.5, C.maxSpeedKn, 4) : null, tsDB: ecClamp(p0.tsDB, -30, 40, C.kind === 'submarine' ? 10 : 25),
      home: p0.home ? String(p0.home) : null, enduranceS: ecClamp(p0.enduranceS, 600, 12 * 3600, C.kind === 'helicopter' ? 3 * 3600 : 8 * 3600), readyAtS: ecClamp(p0.readyAtS, 0, 48 * 3600, 0),
      // v71: a ship the Planner or Scenario marks as protected; red recognises it as a high-value target (like a merchant)
      ...(p0.hv === true ? { hv: true } : {}),
      station: p0.station && typeof p0.station === 'object' ? { brgRel: ecFin(+p0.station.brgRel, 0), rangeNm: ecClamp(p0.station.rangeNm, 0, 30, 3), ...(typeof p0.station.ref === 'string' && p0.station.ref ? { ref: p0.station.ref.slice(0, 32) } : {}) } : null,
      placed: p0.placed !== false, waypoints: Array.isArray(p0.waypoints) ? p0.waypoints.filter(w => w && Number.isFinite(w.x) && Number.isFinite(w.y)).slice(0, 32).map(w => ({ x: w.x, y: w.y, ...(Number.isFinite(w.speedKn) ? { speed: w.speedKn * DYN_KN } : Number.isFinite(w.speed) ? { speed: w.speed } : {}) })) : null,
      plan: ecPlanOverlay(p0.plan), ...(C.kind === 'submarine' && p0.transit && Number.isFinite(+p0.transit.x) && Number.isFinite(+p0.transit.y) ? { transit: { x: +p0.transit.x, y: +p0.transit.y, speedKn: ecClamp(p0.transit.speedKn, 1, C.maxSpeedKn, 6), depthM: ecClamp(p0.transit.depthM, 20, C.maxDepthM || 300, 100), ...(ecPts(p0.transit.loop, 16).length >= 2 ? { loop: ecPts(p0.transit.loop, 16).map(q => ({ x: q.x, y: q.y })) } : {}) } } : {}), hp: ecClamp(p0.hp, 0.1, 10, 1), base: C.kind === 'fixedwing' && p0.base && Number.isFinite(+p0.base.x) && Number.isFinite(+p0.base.y) ? { x: +p0.base.x, y: +p0.base.y } : null };
    plats.push(p);
  }
  for (const p of plats) if (p.home && !plats.some(q => q.id === p.home && q.kind === 'surface' && q.side === p.side)) { warnings.push(`platform ${p.id}: home ship "${p.home}" not found; it flies from its start point`); p.home = null; }
  if (!plats.some(p => p.side === 'red')) errors.push('no red platform');
  if (!plats.some(p => p.side === 'blue' && p.kind === 'surface')) errors.push('no blue ship');
  const cv = s.convoy && typeof s.convoy === 'object' ? s.convoy : {}, hvu = plats.find(p => p.id === cv.hvu && p.side === 'blue') || plats.find(p => p.role === 'hvu' && p.side === 'blue') || null;
  const zig = (Array.isArray(cv.zigzag) ? cv.zigzag : []).filter(z => z && Number.isFinite(z.deg) && z.min > 0).slice(0, 16).map(z => ({ deg: ecClamp(z.deg, -90, 90, 0), min: ecClamp(z.min, 1, 120, 10) }));
  const convoy = hvu ? { hvu: hvu.id, baseCourse: ((ecFin(+cv.baseCourse, hvu.course) % 360) + 360) % 360, speedKn: ecClamp(cv.speedKn, 0, 30, hvu.speedKn || 10), zigzag: zig } : null;
  const script = [];
  for (const [i, e] of (Array.isArray(s.script) ? s.script : []).entries()) {
    if (!e || !ENG_SCRIPT_ACTIONS.includes(e.do)) { warnings.push(`script[${i}] ignored (unknown action)`); continue; }
    if (!(Number.isFinite(e.at) && e.at >= 0) && !ENG_SCRIPT_CONDITIONS.includes(e.when)) { warnings.push(`script[${i}] ignored (needs at >= 0 or a known when)`); continue; }
    script.push({ ...e, at: Number.isFinite(e.at) ? e.at : null, when: Number.isFinite(e.at) ? null : e.when });
  }
  // sonobuoys already in the water at T+0 (a planned field; ui adapter sim/engageFromScenario.js): { type buoyP | buoyA, x, y (m), owner (a blue
  // platform id: reports relay through it, as for buoys an aircraft lays) }; at most 64, life from T+0
  const buoyField = [];
  for (const [i, b] of (Array.isArray(s.buoyField) ? s.buoyField : []).slice(0, 64).entries()) {
    if (!b || !/^buoy[PA]$/.test(b.type) || !Number.isFinite(+b.x) || !Number.isFinite(+b.y)) { warnings.push(`buoyField[${i}] ignored (needs type buoyP or buoyA and a position)`); continue; }
    const ow = plats.find(p => p.id === b.owner && p.side === 'blue') || plats.find(p => p.side === 'blue' && (p.kind === 'fixedwing' || p.kind === 'helicopter')) || plats.find(p => p.side === 'blue' && p.kind === 'surface');
    if (ow) buoyField.push({ type: b.type, x: +b.x, y: +b.y, owner: ow.id });
  }
  // environment (optional; absent = epDefaultOcean over a flat 4000 m seabed, no fronts or eddies): ocean, oceanPreset, area { terrain, features }, bottom
  const ev = epCleanEnvironment(s); warnings.push(...ev.warnings);
  const vic = s.victory && typeof s.victory === 'object' ? s.victory : {};
  const scenario = { format: 'sonar-tda-engagement', version: 1, id: String(s.id || 'custom').slice(0, 32), name: String(s.name || 'Custom engagement').slice(0, 80), description: String(s.description || '').slice(0, 600),
    durationS: ecClamp(s.durationS, 600, 24 * 3600, 4 * 3600), env: ecMerge(ENG_ENV_DEFAULTS, s.env), sense: ecMerge(ENG_SENSE_DEFAULTS, s.sense),
    ocean: ev.ocean, oceanPreset: ev.oceanPreset, area: ev.area, bottom: ev.bottom,
    platforms: plats, convoy, script, buoyField, doctrine: { blue: ecMerge(ENG_BLUE_DOCTRINE, s.doctrine && s.doctrine.blue), red: ecMerge(ENG_RED_DOCTRINE, s.doctrine && s.doctrine.red) },
    victory: { red: ['hvuSunk', 'anyShipSunk'].includes(vic.red) ? vic.red : (hvu ? 'hvuSunk' : 'anyShipSunk') } };
  if (scenario.victory.red === 'hvuSunk' && !hvu) errors.push('victory.red is hvuSunk but there is no HVU');
  return { scenario, errors, warnings };
}

// ---------------- built-in scenarios ----------------
const ecNm = v => v * ENG_NM;
// Escorts are quieted ASW ships: radiatedDB is their level at radiatedRefKn (12 kn); a submarine's radiatedDB is its level at the red patrol speed
// (4 kn, the default reference for submarines). [placeholder] Target passive ranges these give are tabulated in engageSense.js (ES_RANGE_TABLE).
const EC_ESCORT_DB = { frigate: 136, destroyer: 138 };
const ecEscort = (id, name, cls, brgRel, rangeNm, extra = {}) => ({ id, name, side: 'blue', role: 'escort', cls, x: 0, y: 0, course: 0, speedKn: 12, sensors: ['hull', 'towed'], weapons: { lwt: 6 }, decoys: 4, station: { brgRel, rangeNm }, radiatedDB: EC_ESCORT_DB[cls], radiatedRefKn: 12, ...extra });
const ecHelo = (id, name, home, readyAtS, extra = {}) => ({ id, name, side: 'blue', role: 'helo', cls: 'helicopter', home, sensors: ['dip'], weapons: { lwt: 2 }, buoys: { buoyP: 8, buoyA: 4 }, enduranceS: 2.5 * 3600, readyAtS, ...extra });
const ecSub = (id, name, cls, extra = {}) => ({ id, name, side: 'red', role: 'sub', cls, x: 0, y: 0, course: 180, speedKn: 4, depthM: 120, radiatedDB: cls === 'submarineNuclear' ? 114 : 110, tsDB: 10, sensors: ['subBow', 'subFlank', 'intercept'], weapons: { hwt: 6 }, decoys: 4, placed: false, ...extra });

// Map fronts and eddies of the built-ins (sim/oceanfeatures.js schema; x, y in m about the area centre). [placeholder] generic features, no real place.
const ecFront = (id, name, preset, xNm, yNm, bearing, width) => ({ id, type: 'front', name, preset, x: ecNm(xNm), y: ecNm(yNm), bearing, width, strength: 1 });
const ecEddy = (id, name, preset, kind, xNm, yNm, radiusKm) => ({ id, type: 'eddy', name, preset, kind, x: ecNm(xNm), y: ecNm(yNm), radius: radiusKm * 1000, strength: 1 });
/**
 * Built-in scripted scenarios (fresh objects each call): convoy (the reference story), barrier, datum, twoSubs. Each carries its own water
 * (oceanPreset of physics/presets.js), terrain and fronts/eddies (area), used by the full-physics acoustics (engagePhysics.js):
 *   convoy  - summer deep water (4500 m); a boundary-current front runs 070 across the track 15 nm ahead: the convoy starts on the warm side and
 *             the submarine waits in the colder water beyond it.
 *   barrier - winter water (150 m surface duct) over a shelf break: shelf at 250 m in the west, the slope from 24 to 6 nm west of the centre
 *             down to 3000 m, and a shelf-slope front along it (shelf water to the west). The force starts on the shelf; the submarine patrols the
 *             deep water off the slope; the buoy line lies on the slope.
 *   datum   - tropical deep water (4200 m, strong shallow thermocline) with a seamount rising to about 1400 m just north-east of the datum.
 *   twoSubs - summer deep water with a warm-core ring east of the track, where the flank submarine closes.
 */
export function engBuiltinScenarios() {
  const convoy = {
    id: 'convoy', name: 'Convoy zig-zag under submarine threat',
    description: 'A slow convoy (one high-value unit, four escorts in a screen, two helicopters) zig-zags along its base course. A diesel-electric submarine is placed ahead at T+20 min. Detection, the search and attack unit, helicopter and sonobuoy work, the submarine attack, evasion and the result all come from the simulation.',
    durationS: 5 * 3600,
    platforms: [
      { id: 'hvu', name: 'HVU', side: 'blue', role: 'hvu', cls: 'merchant', x: 0, y: 0, course: 0, speedKn: 12, sensors: [], decoys: 1 },
      ecEscort('esc1', 'Escort 1', 'frigate', 0, 4),
      ecEscort('esc2', 'Escort 2', 'destroyer', 50, 3.5, { sensors: ['hull', 'vds'] }),
      ecEscort('esc3', 'Escort 3', 'frigate', -50, 3.5),
      ecEscort('esc4', 'Escort 4', 'frigate', 180, 3, { sensors: ['hull'] }),
      ecHelo('helo1', 'Helo 1', 'esc1', 600),
      ecHelo('helo2', 'Helo 2', 'esc2', 1800),
      ecSub('sub1', 'Submarine', 'submarineDiesel'),
    ],
    convoy: { hvu: 'hvu', baseCourse: 0, speedKn: 12, zigzag: [{ deg: 25, min: 8 }, { deg: -25, min: 8 }, { deg: 0, min: 6 }, { deg: -25, min: 8 }, { deg: 25, min: 8 }] },
    oceanPreset: 'midlatSummer', bottom: { type: 'silt' },
    area: { sizeM: ecNm(160), terrain: { type: 'flat', depth: 4500 }, features: [ecFront('bcf', 'Boundary-current front', 'wbcFront', 0, 15, 70, 40000)] },
    script: [
      { at: 0, do: 'message', text: 'Convoy on base course 000 at 12 kn, zig-zag plan in force; Helo 1 ready at T+00:10, Helo 2 at T+00:30.' },
      // placed 16-26 nm ahead within 30 deg of the base course: the convoy meets it in most draws [placeholder geometry]
      { at: 1200, do: 'placeThreat', id: 'sub1', region: { ref: 'hvu', rangeNm: [16, 26], relBrgDeg: [-30, 30], depthM: [80, 180] } },
      { when: 'firstProbable', do: 'formSAU' },
    ],
  };
  const barrier = {
    id: 'barrier', name: 'Transit through a submarine barrier',
    description: 'A high-value unit with two escorts and one helicopter transits east through a patrol line held by a nuclear submarine. A maritime patrol aircraft lays a passive sonobuoy line ahead of the force at the start.',
    durationS: 4.5 * 3600,
    platforms: [
      { id: 'hvu', name: 'HVU', side: 'blue', role: 'hvu', cls: 'merchant', x: ecNm(-30), y: 0, course: 90, speedKn: 14, sensors: [], decoys: 2 },
      ecEscort('esc1', 'Escort 1', 'destroyer', 0, 3.5, { x: ecNm(-26.5), sensors: ['hull', 'vds'] }),
      ecEscort('esc2', 'Escort 2', 'frigate', 90, 3, { x: ecNm(-30), y: ecNm(-3) }),
      ecHelo('helo1', 'Helo 1', 'esc1', 900),
      { id: 'mpa1', name: 'MPA 1', side: 'blue', role: 'mpa', cls: 'mpa', x: ecNm(-30), y: ecNm(-10), course: 90, speedKn: 200, sensors: [], buoys: { buoyP: 10 }, enduranceS: 3 * 3600 },
      ecSub('sub1', 'Submarine', 'submarineNuclear', { weapons: { hwt: 8 } }),
    ],
    convoy: { hvu: 'hvu', baseCourse: 90, speedKn: 14, zigzag: [{ deg: 20, min: 10 }, { deg: -20, min: 10 }] },
    oceanPreset: 'midlatWinter', bottom: { type: 'fineSand' },
    area: { sizeM: ecNm(160), terrain: { type: 'slope', bearing: 90, start: ecNm(-24), end: ecNm(-6), shallowDepth: 250, depth: 3000 }, features: [ecFront('ssf', 'Shelf-slope front', 'shelfSlope', -15, 0, 180, 15000)] },
    script: [
      { at: 0, do: 'message', text: 'Transit force on 090 at 14 kn. MPA 1 to lay a passive barrier 12 nm ahead of the force.' },
      { at: 0, do: 'layBuoys', by: 'mpa1', pattern: 'line', type: 'buoyP', n: 10, ref: 'hvu', aheadNm: 14, spacingNm: 2.5 },
      { at: 0, do: 'placeThreat', id: 'sub1', region: { ref: 'hvu', rangeNm: [22, 34], relBrgDeg: [-25, 25], depthM: [180, 280] } },
      { when: 'firstProbable', do: 'formSAU' },
    ],
    // the submarine commander keeps below the 150 m winter surface duct the buoys and hull arrays listen in (rising only to sprint) [placeholder]
    doctrine: { red: { patrolDepthM: 200, quietDepthM: 220 } },
  };
  const datum = {
    id: 'datum', name: 'Datum prosecution with a lost contact',
    description: 'A search and attack unit of two escorts and a helicopter starts at a 30-minute-old possible-submarine datum. The submarine tries to slip away; contact is gained, lost and perhaps regained. Red wins by sinking a ship; time out means the submarine escaped.',
    durationS: 4 * 3600,
    platforms: [
      { id: 'esc1', name: 'Escort 1', side: 'blue', role: 'escort', cls: 'frigate', x: ecNm(-12), y: ecNm(-4), course: 70, speedKn: 18, sensors: ['hull', 'towed'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: EC_ESCORT_DB.frigate, radiatedRefKn: 12 },
      { id: 'esc2', name: 'Escort 2', side: 'blue', role: 'escort', cls: 'destroyer', x: ecNm(-12), y: ecNm(4), course: 100, speedKn: 18, sensors: ['hull', 'vds'], weapons: { lwt: 6 }, decoys: 4, radiatedDB: EC_ESCORT_DB.destroyer, radiatedRefKn: 12 },
      ecHelo('helo1', 'Helo 1', 'esc1', 0),
      ecSub('sub1', 'Submarine', 'submarineDiesel', { weapons: { hwt: 4 } }),
    ],
    convoy: null,
    victory: { red: 'anyShipSunk' },
    oceanPreset: 'tropical', bottom: { type: 'clay' },
    area: { sizeM: ecNm(120), terrain: { type: 'seamount', depth: 4200, smX: ecNm(5), smY: ecNm(3), smHeight: 2800, smWidth: ecNm(2.5) }, features: [] },
    script: [
      { at: 0, do: 'placeThreat', id: 'sub1', region: { ref: 'abs', x: 0, y: 0, radiusNm: 4, depthM: [60, 200] } },
      { at: 0, do: 'initialDatum', x: 0, y: 0, ageS: 1800, radiusNm: 5, text: 'Possible submarine reported by a passing aircraft 30 min ago' },
      { at: 0, do: 'formSAU' },
    ],
    doctrine: { blue: { sau: { size: 2, searchTimeS: 4 * 3600 }, classify: { datumMaxAgeS: 3 * 3600 } }, red: { fireRangeM: 7000 } },
  };
  const twoSubs = {
    id: 'twoSubs', name: 'Two-submarine stress case',
    description: 'A convoy with three escorts and two helicopters meets two submarines, one ahead and one on the flank. The screen thins as the search and attack unit detaches.',
    durationS: 5 * 3600,
    platforms: [
      { id: 'hvu', name: 'HVU', side: 'blue', role: 'hvu', cls: 'merchant', x: 0, y: 0, course: 0, speedKn: 12, sensors: [], decoys: 2 },
      ecEscort('esc1', 'Escort 1', 'destroyer', 0, 4, { sensors: ['hull', 'vds'] }),
      ecEscort('esc2', 'Escort 2', 'frigate', 60, 3.5),
      ecEscort('esc3', 'Escort 3', 'frigate', -60, 3.5),
      ecHelo('helo1', 'Helo 1', 'esc1', 600),
      ecHelo('helo2', 'Helo 2', 'esc2', 1200),
      ecSub('sub1', 'Submarine A', 'submarineDiesel'),
      ecSub('sub2', 'Submarine B', 'submarineNuclear', { weapons: { hwt: 6 } }),
    ],
    convoy: { hvu: 'hvu', baseCourse: 0, speedKn: 12, zigzag: [{ deg: 30, min: 10 }, { deg: -30, min: 10 }] },
    oceanPreset: 'midlatSummer', bottom: { type: 'silt' },
    area: { sizeM: ecNm(160), terrain: { type: 'flat', depth: 4000 }, features: [ecEddy('wcr', 'Warm-core ring', 'warmRing', 'warm', 24, 28, 60)] },
    script: [
      { at: 900, do: 'placeThreat', id: 'sub1', region: { ref: 'hvu', rangeNm: [18, 26], relBrgDeg: [-30, 30], depthM: [80, 160] } },
      { at: 2400, do: 'placeThreat', id: 'sub2', region: { ref: 'hvu', rangeNm: [14, 22], relBrgDeg: [60, 110], depthM: [100, 250] } },
      { when: 'firstProbable', do: 'formSAU' },
    ],
    doctrine: { blue: { sau: { size: 1 } } },
  };
  return { convoy, barrier, datum, twoSubs };
}
export const ENG_SCENARIO_IDS = ['convoy', 'barrier', 'datum', 'twoSubs'];
