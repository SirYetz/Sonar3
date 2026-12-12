// Living engagements: geo-aware FULL-PHYSICS detection curves (pure, DOM-free; runs in Node, the engage worker and the page).
//
// WHAT. A provider with the planner's curve contract (plannerCurves.js: signal excess vs range at the reference target level, zTab, refLevel,
// rmax) whose curves come from the project's transmission-loss engine (physics/job.js computeFieldJob: Mackenzie sound speed, Francois-Garrison
// absorption, ray-traced TL with boundary losses and the Lloyd mirror, seabed loss, reverberation) on the ENGAGEMENT SCENARIO'S OWN ocean, terrain
// and map fronts/eddies: the radial starts at the sensor's position and runs along the bearing to the target, with the range-dependent water of
// radial.js radialWater and the terrain profile of radial.js terrainProfile, exactly as the Plan view's radial fans build their radials
// (radials.js fanJobParams). So the Section view of that radial and the engagement agree on propagation.
//
// KEY AND CACHE. A curve is a pure function of a QUANTISED key, never of the exact position, so results cannot depend on evaluation order, time
// slicing (engStep ticks, world.owed) or on which runs shared the cache:
//   key = (position cell ix, iy of EP_CELL_M, bearing sector of EP_SECTOR_DEG, frequency, sensor-depth bucket, vertical beam, active-capable).
// The radial is computed from the CELL CENTRE along the SECTOR CENTRE bearing. Level 2: the key maps to a CONTENT hash of everything the field
// depends on (frequency, source depth, beam, range, the 100 m terrain profile in whole metres, the feature weight samples of radialWater), so
// cells and sectors that see identical water and terrain (flat seabed, no front within range) share one field. One field serves every target
// depth: plannerCurves.js-style slices (planfield.js sliceAtDepth) are taken lazily per 25 m target-depth bucket (plnDepthBucket).
//
// CELL SIZE EP_CELL_M = 2 nm (3.7 km), justified against how fast the environment varies in the built-ins and the feature presets: the radial
// start is at most 1 nm (1.85 km) from the true position along each axis. The steepest feature transition is a shelf-slope front (15 km wide:
// weight slope at most pi / 2 / 15 km, so <= 0.19 of the front's contrast across 1.85 km); a boundary-current front (40 km) or a ring (60-75 km
// e-folding) change by <= 0.07. The steepest terrain is the barrier's shelf break (about 120 m per nm). 2 nm is also 10 min of steaming at 12 kn,
// so a ship crosses about 6 cells an hour. EP_SECTOR_DEG = 10: the radial is at most 5 deg off the true bearing, a cross-track offset of 0.087 r
// (1.6 km at 10 nm), the same order as the cell offset; a front crossed obliquely or a seamount flank seen off-axis is resolved at that scale.
// QUALITY EP_QUALITY: the 'draft' fan quality (600 rays, 300 x 150 grid) with a 75 m ray step. Measured against 'standard' quality (1500 rays,
// 25 m step) in summer deep water, a winter shelf and a tropical profile: 0.6-1.0 dB rms in 2 km energy-averaged TL at 12-200 m (max 2.6 dB), at
// 70-230 ms per 75 km field in Node (shallow water 20-70 ms). Ray step 75 m vs 25 m changes the TL by < 0.05 dB rms.
// RANGE: EP_RMAX_LF_M = 75 km for f <= EP_LF_MAX_HZ (passive LF arrays: first convergence zone and bottom bounce), EP_RMAX_HF_M = 40 km above
// (3-7 kHz hull, dipping, buoy and bow sonars: absorption 0.2-0.45 dB/km leaves nothing to detect beyond).
//
// WHAT IS NOT PROPAGATION stays with engageSense.js (target level vs speed and cavitation, spectrum slope, processing gain, self-noise, baffles,
// detector and glimpse model); the crude sonic-layer penalty of the fast model is OFF (the field contains the layer). The active noise-limited
// threshold keeps the fast model's EP_ACTIVE_DT_EXTRA (pulse-length integration and processing losses of an energy detector set for 10 s; a
// detector property, not propagation); the reverberation-limited margin uses the field's reverberation (EP_REVERB, the app's default settings).
import { DEFAULT_OCEAN, DEFAULT_BATHY, buildEnvironment } from '../physics/environment.js';
import { computeTL } from '../physics/tl.js';
import { computeReverb } from '../physics/reverb.js';
import { BOTTOM_TYPES } from '../physics/boundary.js';
import { OCEAN_PRESETS } from '../physics/presets.js';
import { snrPassive, activeSE, noiseLevels } from '../physics/detection.js';
import { sampleTL } from '../physics/tl.js';
import { absorptionThorp } from '../physics/seawater.js';
import { DEFAULT_AREA, terrainDepth } from './area.js';
import { tgClean } from './terraingrid.js';
import { ogClean } from './oceangrid.js';
import { terrainProfile, radialWater, RADIAL_STEP_M } from './radial.js';
import { featureOceanAt, cleanFeatures, activeFeatures } from './oceanfeatures.js';
import { sliceAtDepth } from './planfield.js';
import { plnDetector, plnZTable, plnFinishCurve, plnDepthBucket, plnSonarKey, PLN_REF_RADIATED, PLN_REF_TS, PLN_SE_LO, PLN_SE_STEP, PLN_Z_CUT } from './plannerCurves.js';
import { ENG_SENSORS, ENG_NM } from './engageScenarios.js';

export const EP_CELL_M = 2 * 1852;
// Range levels: a pair at range r uses cells of EP_CELL_M x 2^level, level = the first i with r < EP_LEVEL_R_M[i] (else the last).
export const EP_LEVEL_R_M = [15000, 35000];
export const EP_SECTOR_DEG = 10;
export const EP_RMAX_LF_M = 75000, EP_RMAX_HF_M = 30000, EP_LF_MAX_HZ = 1500;
// Field quality: near-surface sources (hull arrays, < 30 m) keep the draft fan's 600 rays (the summer near-surface shadow needs them); deeper
// sources 400 rays. Grid 300 range bins, EP_NZ rows over the top EP_KEEP_Z_M only (targets are never deeper; the rays still see the whole water).
export const EP_QUALITY = { shallowSrc: { nRays: 600, ds: 75 }, deepSrc: { nRays: 400, ds: 100 }, nr: 300 };
export const EP_NZ = 64;
// Reverberation settings of active fields [placeholder]: the app's default (ui/app.js state.reverb).
export const EP_REVERB = { enabled: true, pulse: 0.1, beamH: 20, Sv: -75, dslEnabled: false, dslDepth: 400, dslThickness: 150, dslSv: -65, DTrev: 6 };
export const EP_ACTIVE_DT_EXTRA = 15;
// Field rows kept for slicing (target depths deeper than this use the deepest kept row) and the byte budget of the shared cache.
export const EP_KEEP_Z_M = 620, EP_CACHE_BYTES = 160e6;
// Sensor-depth buckets: 2 m near the surface (hull arrays, the Lloyd mirror matters), 25 m below 30 m (towed, VDS, dipping, submarine depths).
// Below 100 m the source depth matters less (the source is under the layer and away from the surface image): 50 m buckets there.
export const epDepthBucket = z => (z < 30 ? Math.max(2, Math.round(z / 2) * 2) : z < 112.5 ? Math.round(z / 25) * 25 : Math.round(z / 50) * 50);
export const epRmaxOf = fHz => (fHz <= EP_LF_MAX_HZ ? EP_RMAX_LF_M : EP_RMAX_HF_M);
/** Field range (m) of a range level: just beyond the level's largest pair range (the last level: the sensor's full range). */
export const epRmaxAt = (fHz, level) => Math.min(epRmaxOf(fHz), level < EP_LEVEL_R_M.length ? EP_LEVEL_R_M[level] + 1000 : Infinity);
const epNorm = b => ((b % 360) + 360) % 360;
/** Cell indices and centre (m) of map point (x, y). */
export const epLevelOf = r => { let i = 0; while (i < EP_LEVEL_R_M.length && !(r < EP_LEVEL_R_M[i])) i++; return i; };
export const epCellOf = (x, y, level = 0) => { const C = EP_CELL_M * (1 << level), ix = Math.floor(x / C), iy = Math.floor(y / C); return { ix, iy, cx: (ix + 0.5) * C, cy: (iy + 0.5) * C, level }; };
/** Sector index and centre bearing (deg) of a bearing. */
export const epSectorOf = brg => { const n = Math.round(360 / EP_SECTOR_DEG), k = Math.round(epNorm(brg) / EP_SECTOR_DEG) % n; return { k, b: k * EP_SECTOR_DEG }; };
// Two independent 32-bit FNV-1a hashes = a 64-bit content key (collision chance ~1e-11 for 1e4 fields).
function epHash(s) {
  let a = 2166136261, b = 0x811c9dc5 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a ^= c; a = Math.imul(a, 16777619) >>> 0; b ^= c; b = Math.imul(b, 0x01000193) >>> 0; b ^= b >>> 13; }
  return a.toString(16) + '.' + b.toString(16);
}

// ---------------- environment of an engagement scenario ----------------
/** Default engagement water when a scenario gives none: the app's default ocean with a 60 m mixed layer (the fast model's sonic layer depth). */
export const EP_DEFAULT_OCEAN_KEY = 'engageDefault';
export const epDefaultOcean = () => ({ ...JSON.parse(JSON.stringify(DEFAULT_OCEAN)), mixedLayerDepth: 60 });
export const EP_DEFAULT_TERRAIN = { type: 'flat', depth: 4000 };
const EP_OCEAN_LIM = { surfaceTemp: [-2, 35], mixedLayerDepth: [0, 3000], mlGradient: [-10, 10], thermoclineThickness: [10, 3000], deepTemp: [-2, 30], deepGradient: [-10, 10], surfaceSalinity: [0, 42], deepSalinity: [0, 42], pH: [7, 8.5] };
/**
 * Validate the optional environment of an engagement scenario: { ocean, oceanPreset, area: { sizeM, lat0, lon0, terrain, features }, bottom: { type,
 * extraLoss } }. ocean: a parametric ocean object (as OCEAN_PRESETS[k].p or the app's state.ocean), or absent with oceanPreset naming an
 * OCEAN_PRESETS key; absent both = epDefaultOcean. area: as the main scenario's area (sizes in m); absent = flat 4000 m, no features.
 * Returns { ocean, oceanPreset, area, bottom, warnings }.
 */
export function epCleanEnvironment(src) {
  const warnings = [], s = src && typeof src === 'object' ? src : {};
  let ocean, oceanPreset = null;
  const key = typeof s.oceanPreset === 'string' ? s.oceanPreset : null;
  if (s.ocean && typeof s.ocean === 'object' && !Array.isArray(s.ocean)) {
    ocean = { ...epDefaultOcean(), ...(key && OCEAN_PRESETS[key] ? OCEAN_PRESETS[key].p : {}) };
    for (const [k, [lo, hi]] of Object.entries(EP_OCEAN_LIM)) if (k in s.ocean) { const v = +s.ocean[k]; if (Number.isFinite(v)) ocean[k] = Math.min(hi, Math.max(lo, v)); else warnings.push(`ocean.${k}: not a number; ignored`); }
    ocean.mode = 'parametric'; ocean.nodes = [];
    if (Array.isArray(s.ocean.features)) ocean.features = s.ocean.features.filter(f => f && typeof f === 'object').slice(0, 3).map(f => ({ enabled: !!f.enabled, depth: Math.min(6000, Math.max(0, +f.depth || 0)), thickness: Math.min(3000, Math.max(1, +f.thickness || 50)), dT: Math.min(10, Math.max(-10, +f.dT || 0)), dS: Math.min(5, Math.max(-5, +f.dS || 0)) }));
    oceanPreset = key && OCEAN_PRESETS[key] ? key : 'custom';
  } else if (key && OCEAN_PRESETS[key]) {
    ocean = { ...epDefaultOcean(), ...JSON.parse(JSON.stringify(OCEAN_PRESETS[key].p)), mode: 'parametric', nodes: [] };
    if (OCEAN_PRESETS[key].features) ocean.features = JSON.parse(JSON.stringify(OCEAN_PRESETS[key].features));
    oceanPreset = key;
  } else {
    if (key) warnings.push(`unknown ocean preset "${key.slice(0, 24)}"; using the default ocean`);
    ocean = epDefaultOcean(); oceanPreset = EP_DEFAULT_OCEAN_KEY;
  }
  const A = s.area && typeof s.area === 'object' ? s.area : {}, T0 = A.terrain && typeof A.terrain === 'object' ? A.terrain : {};
  const fin = (v, d, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, +v)) : d);
  // a gridded seabed (sim/terraingrid.js, imported bathymetry) passes when its grid validates; otherwise flat
  let grid = null;
  if (T0.type === 'grid') { const g = tgClean(T0.grid); grid = g.grid; warnings.push(...g.warnings.map(w => 'area.terrain: ' + w)); }
  const type = ['flat', 'slope', 'shelf', 'seamount'].includes(T0.type) || (T0.type === 'grid' && grid) ? T0.type : 'flat';
  if (T0.type !== undefined && T0.type !== type) warnings.push(`area.terrain.type "${String(T0.type).slice(0, 16)}" unknown; flat used`);
  const D = DEFAULT_AREA.terrain, sizeM = fin(A.sizeM, 200 * ENG_NM, 20 * ENG_NM, 600 * ENG_NM);
  const terrain = { type, depth: fin(T0.depth, EP_DEFAULT_TERRAIN.depth, 10, 11000), shallowDepth: fin(T0.shallowDepth, D.shallowDepth, 5, 11000), bearing: fin(T0.bearing, D.bearing, -360, 720),
    start: fin(T0.start, D.start, -sizeM, sizeM), end: fin(T0.end, D.end, -sizeM, sizeM), smX: fin(T0.smX, 0, -sizeM, sizeM), smY: fin(T0.smY, 0, -sizeM, sizeM), smHeight: fin(T0.smHeight, D.smHeight, 0, 11000), smWidth: fin(T0.smWidth, D.smWidth, 100, 200000), ...(grid ? { grid } : {}) };
  const fr = cleanFeatures(A.features, sizeM); warnings.push(...fr.warnings.map(w => 'area: ' + w));
  /* gridded ocean (sim/oceangrid.js): kept when it validates; it then gives the water along every radial (its hash is in the field keys) */
  let oceanGrid = null; if (A.oceanGrid !== undefined && A.oceanGrid !== null) { const r = ogClean(A.oceanGrid); oceanGrid = r.grid; warnings.push(...r.warnings.map(w => 'area: ' + w)); }
  const area = { lat0: fin(A.lat0, DEFAULT_AREA.lat0, -89, 89), lon0: fin(A.lon0, DEFAULT_AREA.lon0, -180, 180), sizeM, terrain, features: fr.features, ...(oceanGrid ? { oceanGrid } : {}) };
  const B = s.bottom && typeof s.bottom === 'object' ? s.bottom : {};
  const bottom = { type: BOTTOM_TYPES[B.type] ? B.type : DEFAULT_BATHY.bottomType, extraLoss: fin(B.extraLoss, DEFAULT_BATHY.bottomExtraLoss, 0, 20) };
  if (B.type !== undefined && !BOTTOM_TYPES[B.type]) warnings.push(`bottom.type "${String(B.type).slice(0, 16)}" unknown; ${bottom.type} used`);
  return { ocean, oceanPreset, area, bottom, warnings };
}
/** Physics environment of a validated engagement scenario (what the provider and the Section hook need). */
export function epEnvOf(S) {
  return { ocean: S.ocean, area: S.area, bathyBase: { ...DEFAULT_BATHY, bottomType: S.bottom.type, bottomExtraLoss: S.bottom.extraLoss }, windMS: S.env.windMS, shipping: S.env.shipping, reverb: EP_REVERB, det: { sigma: 3 } };
}

// ---------------- the provider ----------------
/**
 * Conservative LOWER bound on one-way transmission loss (dB) at range r (m), f (Hz), used only to skip hopeless pairs: spherical spreading to
 * EP_BOUND_R0_M then cylindrical (a perfect duct or waveguide trapping all energy from 100 m out; real ducts and shallow water start trapping at
 * 0.5-2 km and leak), minus EP_BOUND_MARGIN_DB (coherent surface image +3 dB, convergence-zone focusing, ray-sampling noise), plus half the Thorp
 * absorption (Francois-Garrison in warm water is lower than Thorp, never by half at these frequencies).
 */
export const EP_BOUND_R0_M = 100, EP_BOUND_MARGIN_DB = 6;
export function epTLLowerBound(r, fHz) {
  const R = Math.max(1, r), sp = R <= EP_BOUND_R0_M ? 20 * Math.log10(R) : 20 * Math.log10(EP_BOUND_R0_M) + 10 * Math.log10(R / EP_BOUND_R0_M);
  return Math.max(0, sp - EP_BOUND_MARGIN_DB + 0.5 * absorptionThorp(fHz / 1000) * R / 1000);
}
/** One synchronous field (the job of physics/job.js computeFieldJob, with the engagement grid): TL and beam TL over the top EP_KEEP_Z_M, reverberation for active sensors. */
export function epComputeField(env, bathy, rmax, fHz, zs, beamV, rangeDep, act) {
  const E = buildEnvironment({ ocean: env.ocean, bathy, rmax, fHz, windMS: env.windMS, rangeDep }), Q = zs < 30 ? EP_QUALITY.shallowSrc : EP_QUALITY.deepSrc;
  const field = computeTL(E, { rmax, zs, fHz, windMS: env.windMS, nRays: Q.nRays, ds: Q.ds, nr: EP_QUALITY.nr, nz: EP_NZ, maxAngleDeg: 80, beamWidthDeg: beamV, tiltDeg: 0, zmax: Math.min(E.maxDepth, EP_KEEP_Z_M), shadowFloorDB: 30 });
  delete field.I; delete field.Ib;
  if (act && env.reverb && env.reverb.enabled) { field.rev = computeReverb(E, field, { sourceLevel: 0, zs }, env.reverb); const a = field.rev.RL; for (let j = 0; j < a.length; j++) if (!(a[j] > -400)) a[j] = -400; }
  return field;
}
/**
 * Geo-aware provider. env = epEnvOf(scenario). getAt(sonar, zt, x, y, brg) -> curve (computed on first use, synchronously); sonar = { mode, f, B,
 * DI, SL, depth (bucketed with epDepthBucket), beamV, act (sensor has an active mode: its field carries reverberation) }. tlAt(spec, x, y, brg, r,
 * zr) -> one-way beam TL (dB) from an emitter { f, depth, beamV } to a receiver at range r and depth zr (counter-detection). stats: fields
 * computed, compute ms, curve and field hits. depthBucket: the sensor-depth bucketing the caller must use.
 */
export function epProvider(env) {
  const keyMemo = new Map(), fields = new Map(), stats = { fields: 0, ms: 0, fieldHits: 0, curves: 0, curveHits: 0, bytes: 0, byKind: {} };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // key -> { H, cx, cy, b, rmax, profile, rangeDep }
  function keyInfo(f, depth, beamV, act, x, y, brg, r) {
    const c = epCellOf(x, y, epLevelOf(r)), s = epSectorOf(brg), k = `${c.level}|${c.ix}|${c.iy}|${s.k}|${f}|${depth}|${beamV}|${act ? 1 : 0}`;
    let q = keyMemo.get(k);
    if (!q) {
      const rmax = epRmaxAt(f, c.level), prof = terrainProfile(env.area, c.cx, c.cy, s.b, rmax, RADIAL_STEP_M), profile = Array.from(prof, v => Math.round(v));
      const rangeDep = radialWater(env.area, env.ocean, c.cx, c.cy, s.b, rmax);
      const H = epHash(JSON.stringify([f, depth, beamV, act ? 1 : 0, rmax, profile, rangeDep ? [rangeDep.ids, rangeDep.step, rangeDep.w] : null]));
      q = { H, cx: c.cx, cy: c.cy, b: s.b, rmax, profile, rangeDep };
      if (keyMemo.size > 200000) keyMemo.clear();
      keyMemo.set(k, q);
    }
    return q;
  }
  function fieldOf(f, depth, beamV, act, q) {
    let e = fields.get(q.H);
    if (e) { fields.delete(q.H); fields.set(q.H, e); stats.fieldHits++; return e; }
    const t0 = now(), mx = q.profile.reduce((a, v) => Math.max(a, v), 0);
    const bathy = { ...env.bathyBase, type: 'sampled', profile: q.profile, profileStep: RADIAL_STEP_M, depth: mx };
    const F = epComputeField(env, bathy, q.rmax, f, Math.min(depth, Math.max(1, q.profile[0] - 1)), beamV, q.rangeDep, act), n = F.nz * F.nr;
    const fld = { nr: F.nr, nz: F.nz, dr: F.dr, dz: F.dz, rmax: F.rmax, TL: F.TL, TLb: F.TLb, rev: F.rev ? { RL: F.rev.RL } : null };
    e = { fld, profile: q.profile, slices: new Map(), curves: new Map(), bytes: n * 8 + F.nr * 4 + 4000 };
    stats.fields++; stats.ms += now() - t0; stats.bytes += e.bytes; { const bk = `L${Math.round(q.rmax / 1000)}km`, ms = now() - t0; stats.byKind[bk] = stats.byKind[bk] || { n: 0, ms: 0 }; stats.byKind[bk].n++; stats.byKind[bk].ms += Math.round(ms); }
    fields.set(q.H, e);
    while (stats.bytes > EP_CACHE_BYTES && fields.size > 1) { const k0 = fields.keys().next().value, e0 = fields.get(k0); stats.bytes -= e0.bytes; fields.delete(k0); }
    return e;
  }
  const sliceOf = (e, zb) => { let s = e.slices.get(zb); if (!s) { s = sliceAtDepth(e.fld, Math.min(zb, EP_KEEP_Z_M - 20), e.profile); e.slices.set(zb, s); e.bytes += s.nr * 9; stats.bytes += s.nr * 9; } return s; };
  function getAt(sonar, zt, x, y, brg, r = 0) {
    const act = !!sonar.act, q = keyInfo(sonar.f, sonar.depth, sonar.beamV ?? 30, act, x, y, brg, r), e = fieldOf(sonar.f, sonar.depth, sonar.beamV ?? 30, act, q);
    const zb = plnDepthBucket(Math.max(0, zt)), ck = plnSonarKey(sonar) + '|' + zb;
    let c = e.curves.get(ck); if (c) { stats.curveHits++; return c; }
    const s = sliceOf(e, zb), mode = sonar.mode === 'active' ? 'active' : 'passive', pd = plnDetector(sonar, env.det);
    const dcfg = { fHz: sonar.f, bandwidth: sonar.B, DI: sonar.DI || 0, sourceLevel: sonar.SL || 0, shipping: env.shipping, windMS: env.windMS, noiseOffset: 0, targetTS: PLN_REF_TS, targetNoiseSL: PLN_REF_RADIATED, reverbDT: env.reverb.DTrev ?? 6 };
    const nl = noiseLevels(dcfg), nlA = { NL: nl.NL, NLeff: nl.NLeff + EP_ACTIVE_DT_EXTRA }, se = new Float32Array(s.nr);
    for (let j = 0; j < s.nr; j++) {
      if (!s.ok[j]) { se[j] = -99; continue; }
      se[j] = mode === 'active' ? activeSE(dcfg, nlA, pd, s.TLb[j], s.RL0 ? s.RL0[j] + dcfg.sourceLevel : undefined).se : snrPassive(dcfg, nl, s.TL[j]) - pd.DT50;
    }
    c = plnFinishCurve({ key: ck, mode, dr: s.dr, se, zTab: plnZTable(v => pd(pd.DT50 + v)), dt50: pd.DT50, refLevel: mode === 'active' ? PLN_REF_TS : PLN_REF_RADIATED, rmax: q.rmax, cell: [q.cx, q.cy], sectorDeg: q.b });
    e.curves.set(ck, c); stats.curves++;
    return c;
  }
  function tlAt(spec, x, y, brg, r, zr) {
    const q = keyInfo(spec.f, spec.depth, spec.beamV ?? 30, true, x, y, brg, r), e = fieldOf(spec.f, spec.depth, spec.beamV ?? 30, true, q);
    const zb = plnDepthBucket(Math.max(0, zr)), s = sliceOf(e, zb), rr = Math.min(r, q.rmax - s.dr);
    const j = Math.max(0, Math.min(s.nr - 1, Math.floor(rr / s.dr)));
    // beyond the field: cylindrical spreading and absorption continue from its edge
    const T = s.ok[j] ? sampleTL(e.fld, Math.max(s.dr / 2, rr), Math.min(zb, EP_KEEP_Z_M - 20), 'TLb') : Infinity;
    return r > rr ? T + 10 * Math.log10(r / rr) + absorptionThorp(spec.f / 1000) * (r - rr) / 1000 : T;
  }
  // The transmission loss a curve was built from at range r and target depth zt (the slice values, interpolated between bin centres exactly as
  // plannerCurves.plnSeAt interpolates signal excess), with the quantised geometry of its field: what the Section view is checked against.
  function tlUsed(sonar, zt, x, y, brg, r) {
    const act = !!sonar.act, q = keyInfo(sonar.f, sonar.depth, sonar.beamV ?? 30, act, x, y, brg, r), e = fieldOf(sonar.f, sonar.depth, sonar.beamV ?? 30, act, q);
    const s = sliceOf(e, plnDepthBucket(Math.max(0, zt))), xx = r / s.dr - 0.5, j = Math.max(0, Math.min(s.nr - 2, Math.floor(xx))), w = Math.max(0, Math.min(1, xx - j));
    const at = a => a[j] * (1 - w) + a[j + 1] * w;
    return { TL: at(s.TL), TLb: at(s.TLb), ok: !!(s.ok[j] && s.ok[j + 1]), cx: q.cx, cy: q.cy, sectorDeg: q.b, rmax: q.rmax, depth: sonar.depth, zBucket: plnDepthBucket(Math.max(0, zt)), dr: s.dr };
  }
  const get = () => { throw new Error('epProvider: use getAt (curves depend on position and bearing)'); };
  // PRUNING BOUND. seUpper(sonar, r): signal excess at the reference level with a transmission loss no field can beat, epTLLowerBound; a pair
  // whose seUpper plus its level and noise terms stays below seCutOf (the SE whose detection deviate is PLN_Z_CUT: no look can succeed there)
  // is skipped without computing a field. Exact: the skipped pair could not have produced a detection or a random draw (engageSense esLook).
  const cutMemo = new Map(), nlMemo = new Map();
  function sonarConsts(sonar) {
    const k = plnSonarKey(sonar); let c = nlMemo.get(k);
    if (!c) {
      const pd = plnDetector(sonar, env.det), nl = noiseLevels({ fHz: sonar.f, bandwidth: sonar.B, DI: sonar.DI || 0, shipping: env.shipping, windMS: env.windMS, noiseOffset: 0 });
      const zTab = plnZTable(v => pd(pd.DT50 + v)); let seCut = 1e9;
      for (let i = 0; i < zTab.length; i++) if (zTab[i] >= PLN_Z_CUT) { seCut = PLN_SE_LO + (i - 1) * PLN_SE_STEP; break; }
      c = { pd, nl, seCut }; nlMemo.set(k, c);
    }
    return c;
  }
  function seUpper(sonar, r) {
    const c = sonarConsts(sonar), T = epTLLowerBound(r, sonar.f);
    return sonar.mode === 'active' ? (sonar.SL || 0) - 2 * T + PLN_REF_TS - c.nl.NLeff - EP_ACTIVE_DT_EXTRA - c.pd.DT50 : PLN_REF_RADIATED - T - c.nl.NLeff - c.pd.DT50;
  }
  const seCutOf = sonar => sonarConsts(sonar).seCut;
  return { name: 'geo', get, getAt, tlAt, tlUsed, seUpper, seCutOf, rmaxOf: sonar => epRmaxOf(sonar.f), depthBucket: epDepthBucket, stats, cacheSize: () => fields.size, env };
}
// One provider per distinct environment, shared by every world built on it (playback, jumps and batches reuse the fields). Pure function of
// the key, so sharing never changes results. At most EP_SHARED_MAX environments are kept.
const epShared = new Map();
const EP_SHARED_MAX = 4;
export function epSharedProvider(env) {
  const k = epHash(JSON.stringify([env.ocean, env.area, env.bathyBase, env.windMS, env.shipping, env.reverb, env.det]));
  let p = epShared.get(k);
  if (p) { epShared.delete(k); epShared.set(k, p); return p; }
  p = epProvider(env); epShared.set(k, p);
  while (epShared.size > EP_SHARED_MAX) epShared.delete(epShared.keys().next().value);
  return p;
}

// ---------------- Section view hook ----------------
/**
 * What the Section view needs to show what a unit's sensors see from where it is at world.t, along bearingDeg (pure; does not change the world).
 * opts: { contactId } (a contact of the unit's side whose depth estimate gives the target depth), rmax (m, default per sensor frequency).
 * Returns null for an unknown unit, else { t, unit, x, y, bearingDeg, waterDepthM, ownDepthM, area (copy), ocean (main water), oceanHere (the water
 * at the unit, features blended; null when a control-point ocean is in use), oceanPreset, bottom, rangeDep (map features along the bearing, or null),
 * terrainProfile ({ step, depths } along the bearing to rmax), noise { windMS, shipping }, reverb, det, sensors: [{ key, label, modes, f, B, DI, SL,
 * depth (m, as used: towed/VDS/buoy depths are kept 15 m above the seabed), beamV, rmax }], targetDepthM, targetDepthFrom ('contact' | 'doctrine' | null), contact }.
 */
export function engSectionSetup(world, unitId, bearingDeg, opts = {}) {
  // a sonobuoy (world.buoys, alive) is a sensor unit of its own: its hydrophone at the buoy's working depth
  let p = world.byId[unitId];
  if (!p) { const b = (world.buoys || []).find(q => q.id === unitId && q.alive !== false); if (!b) return null; const ow = world.byId[b.owner]; p = { id: b.id, name: `${ow ? ow.name + ' ' : ''}buoy ${b.id}`, side: ow ? ow.side : 'blue', kind: 'buoy', cls: 'sonobuoy', x: b.x, y: b.y, z: 0, course: 0, speed: 0, sensors: [b.type] }; }
  const S = world.scenario, env = epEnvOf(S), x = p.x, y = p.y, b = epNorm(bearingDeg), water = terrainDepth(S.area, x, y);
  const here = featureOceanAt(S.area, S.ocean, x, y), rmaxAll = opts.rmax || EP_RMAX_LF_M;
  const sensors = [];
  const ownDepth = p.kind === 'submarine' ? p.z : p.kind === 'helicopter' ? Math.max(0, p.dipM || 0) : p.kind === 'buoy' && ENG_SENSORS[p.sensors[0]] ? epSensorDepth(ENG_SENSORS[p.sensors[0]], water) : 0;
  for (const k of p.sensors || []) {
    const def = ENG_SENSORS[k]; if (!def) continue;
    const depth = k === 'dip' ? Math.max(10, Math.min(p.dipM > 10 ? p.dipM : S.doctrine.blue.helo.dipDepthM, water - 15)) : p.kind === 'submarine' ? Math.max(5, p.z) : epSensorDepth(def, water);
    sensors.push({ key: k, label: def.label, modes: [def.passive ? 'passive' : null, def.active ? 'active' : null].filter(Boolean), f: def.f, B: def.B, DI: def.DI, SL: def.SL || 0, depth, beamV: def.beamV, rmax: opts.rmax || epRmaxOf(def.f) });
  }
  let contact = null, targetDepthM = null, targetDepthFrom = null;
  const P = world.pictures && world.pictures[p.side];
  if (P && opts.contactId) contact = P.contacts.find(c => c.id === opts.contactId) || null;
  if (contact) {
    if (Number.isFinite(contact.depthEst)) { targetDepthM = contact.depthEst; targetDepthFrom = 'contact'; }
    else { targetDepthM = p.side === 'blue' ? S.doctrine.blue.release.searchDepthM : 12.5; targetDepthFrom = 'doctrine'; }
  }
  const prof = terrainProfile(S.area, x, y, b, rmaxAll, RADIAL_STEP_M);
  return { t: world.t, unit: { id: p.id, name: p.name, side: p.side, kind: p.kind, cls: p.cls, course: p.course, speedKn: p.speed / (ENG_NM / 3600) }, x, y, bearingDeg: b,
    waterDepthM: water, ownDepthM: ownDepth, area: JSON.parse(JSON.stringify(S.area)), ocean: JSON.parse(JSON.stringify(S.ocean)), oceanHere: here.ocean, oceanPreset: S.oceanPreset, bottom: { ...S.bottom },
    bathyBase: env.bathyBase, rangeDep: radialWater(S.area, S.ocean, x, y, b, rmaxAll), terrainProfile: { step: RADIAL_STEP_M, depths: Array.from(prof, v => Math.round(v * 10) / 10) },
    features: activeFeatures(S.area).map(f => ({ id: f.id, name: f.name, type: f.type })), noise: { windMS: S.env.windMS, shipping: S.env.shipping }, reverb: { ...EP_REVERB }, det: { ...env.det },
    sensors, targetDepthM, targetDepthFrom, contact: contact ? { id: contact.id, cls: contact.cls } : null, physics: world.physics };
}
/** Depth (m) a fixed-depth sensor works at over water of depth `water` (towed, VDS, buoy hydrophones are kept 15 m above the seabed). */
export const epSensorDepth = (def, water) => Math.max(2, Math.min(def.depth, water - 15));
