// Living engagements: sensing and per-side contact pictures (pure, DOM-free, seeded).
// SENSING. Every sensor-target pair goes through a PD-vs-range curve from an injected provider (plannerCurves.js: analytic by default, or the
// transmission-loss chain). Signal excess SE = se(r) + (L - Lref) - self-noise penalty - baffle loss - layer loss, where L is the target's radiated
// level at its CURRENT speed, depth and cavitation state (passive; dynamics.radiatedNoiseDB) or its target strength (active), and the self-noise and
// baffle terms come from dynamics.speedAdjustedConfig (sensor platform's speed and course). The single-look deviate m = PhiInv(Pd(SE)) feeds the
// correlated lambda-sigma glimpse model (plnGlimpse: slow part fixed per pair, fast part an OU process with correlation time tCorr), so repeated looks
// are NOT independent coin flips. With the analytic provider a crude sonic-layer model adds layerLossDB per crossing of the layer (one-way) when sensor
// and target are on opposite sides of env.layerDepthM [placeholder]; the chain provider already contains the layer physics.
// COUNTER-DETECTION. Every active transmission is a source the other side may intercept: excess = SL - TL(one way) - (NL(f, B_intercept) - DI) - threshold.
// PICTURE. Measurements (passive bearings, active fixes) feed one track.js Kalman track per contact. Association is GATED (ES_GATE_K): a held
// contact takes measurements of the source that fed it only inside its statistical track gate; a lost contact is regained by any measurement
// inside its datum circle; anything else starts a new contact. Classification ladder with evidence over a window:
// possible -> probable -> certain, decaying one rung per quiet period to lost (datum kept, then dropped). Truth (the source's identity, isFalse)
// rides on contacts and measurements for the umpire only; doctrine never reads it (tests/engage.test.mjs checks engageDoctrine.js).
//
// ES_RANGE_TABLE [placeholder]: generic target passive ranges (50 % single look, kyd; analytic provider, shipping 0.5, wind 6 m/s, sonic layer
// at 60 m) that the scenario levels (engageScenarios.js: SSK 110 dB and SSN 114 dB at 4 kn, quiet escorts 136-138 dB at 12 kn) and sensor gains
// were set for. Repeated looks (correlated glimpse model) stretch cumulative detection beyond these.
//   towed array (escort 12 kn) vs SSK 4 kn ... 1-2      SSK 5 kn ... 3-4     SSN 5 kn ... 4-5     sprinting boat (14 kn) ... beyond 60
//   passive sonobuoy vs SSK 4 kn ............ about 1    SSN 5 kn ... 2-3     hull / VDS / dipping passive vs a creeping boat ... under 0.5
//   active hull (12 kn) / dipping vs a boat at 150 m ... about 4                  active sonobuoy ... about 2
//   submarine flank array vs merchant at 12 kn ... beyond 60     vs quiet frigate at 12 kn ... about 20     vs the frigate at 18-24 kn ... beyond 60
import { makeRng, hashSeed } from '../common/rng.js';
import { plnSeAt, plnZOf, plnGlimpse, plnDepthBucket, PLN_Z_CUT, PLN_REF_TS, PLN_REF_RADIATED } from './plannerCurves.js';
import { speedAdjustedConfig, radiatedNoiseDB, DYN_KN, PLATFORM_CLASSES } from './dynamics.js';
import { initFromFix, initFromBearing, fixCov, predict, updateFix, updateBearing, ellipse, estimate } from './track.js';
import { bearingSigmaDeg, rangeSigmaM } from './trackfeed.js';
import { absorptionThorp } from '../physics/seawater.js';
import { bandNoise } from '../physics/noise.js';
import { Phi } from '../physics/detection.js';
import { ENG_SENSORS, ENG_INTERCEPT, ENG_TORPEDO_NOISE_DB, ENG_KYD, ENG_NM } from './engageScenarios.js';
import { epSensorDepth } from './engagePhysics.js';
import { terrainDepth } from './area.js';

const ES_DEG = Math.PI / 180;
export const esNorm360 = a => ((a % 360) + 360) % 360;
export const esBearing = (x0, y0, x1, y1) => esNorm360(Math.atan2(x1 - x0, y1 - y0) / ES_DEG);
export const esFmtT = t => { const s = Math.max(0, Math.round(t)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `T+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
export const esKyd = m => `${(m / ENG_KYD).toFixed(1)} kyd`;
export const esNmTxt = m => `${(m / ENG_NM).toFixed(1)} nm`;
export const esBrgTxt = b => String(Math.round(esNorm360(b)) % 360).padStart(3, '0');
export const ES_CLASS_LABEL = { possible: 'POSSUB LOW', probable: 'POSSUB HIGH', certain: 'PROBSUB', lost: 'LOST', merchant: 'MERCHANT' };
// "passive towed array", "active dipping sonar", "passive sonobuoy" (no doubled mode word), "intercept receiver".
const esModeLabel = m => (m.mode === 'intercept' || m.sensorLabel.startsWith(m.mode) ? m.sensorLabel : `${m.mode} ${m.sensorLabel}`);
const ES_RECENT_MAX = 120;
const ES_RANK = { lost: 0, possible: 1, probable: 2, certain: 3 };
export const esRank = c => ES_RANK[c] ?? -1;

/** Event push: { t, side ('blue' | 'red' | 'umpire'), kind, text } with the clock prefix in the text. */
export function esEvent(world, side, kind, text, extra = {}) {
  const e = { t: world.t, side, kind, text: `${esFmtT(world.t)} ${text}`, ...extra };
  world.events.push(e);
  return e;
}

// Provider sonar object for a sensor definition at a depth (bucketed so the curve cache stays small: 25 m for the fast model, the provider's own
// buckets for full physics, finer near the surface); memoised per world. act: the sensor has an active mode (its full-physics field carries reverberation).
export function esSonar(world, def, depth, mode) {
  // keyed by the acoustic parameters, not the preset alone: two sensors may share a self-noise preset (towed array and submarine flank array)
  const zb = world.provider.depthBucket ? world.provider.depthBucket(depth) : plnDepthBucket(depth), k = `${def.preset}|${def.f}|${def.B}|${def.DI}|${def.SL || 0}|${def.beamV}|${zb}|${mode}|${def.active ? 1 : 0}`;
  let s = world.sonarMemo.get(k);
  if (!s) { s = { preset: def.preset, mode, f: def.f, B: def.B, DI: def.DI, SL: mode === 'active' ? def.SL : 0, depth: zb, beamV: def.beamV, act: !!def.active }; world.sonarMemo.set(k, s); }
  return s;
}
/** Water depth (m) at map point (x, y) of the scenario's terrain. */
export const esWaterAt = (world, x, y) => terrainDepth(world.scenario.area, x, y);
// One-way transmission loss (dB) of the analytic model: spherical to r0 then cylindrical, plus Thorp absorption (same law as plnAnalyticProvider).
export function esTLOneWay(r, fHz, r0 = 2000) {
  const R = Math.max(1, r), a = absorptionThorp(fHz / 1000) * R / 1000;
  return (R <= r0 ? 20 * Math.log10(R) : 20 * Math.log10(r0) + 10 * Math.log10(R / r0)) + a;
}
// Crude layer penalty of the FAST model only (full physics: the transmission-loss field contains the layer).
const esCrosses = (world, z1, z2) => { const L = world.env.layerDepthM; return world.provider.name === 'analytic' && L > 0 && (z1 < L) !== (z2 < L); };

// RADIATED LEVEL DEFINITION. A scenario's radiatedDB is the target's in-band level at its REFERENCE speed radiatedRefKn (default: a submarine's
// doctrine patrol speed, the speed at which the level is quoted; a ship's class reference speed). dynamics.radiatedNoiseDB normalises at the
// class reference speed radRefKn, so the scenario level is converted once: base = radiatedDB - (level at radiatedRefKn relative to radRefKn,
// non-cavitating). Speed, depth and cavitation then change the level from there.
// SPECTRUM [placeholder]: radiated levels are quoted for the band around ES_RAD_F0 Hz; machinery and propeller broadband falls ES_RAD_FSLOPE_DB per
// decade above it (Ross: about -6 dB/octave), so a 3 kHz hull sonar hears a platform 20 dB fainter than a 300 Hz towed array band does.
export const ES_RAD_F0 = 300, ES_RAD_FSLOPE_DB = 20;
export const esRadSpectrumDB = fHz => ES_RAD_FSLOPE_DB * Math.log10(Math.max(fHz, ES_RAD_F0) / ES_RAD_F0);
const esRelMemo = new Map();
export function esRadiatedBase(world, target) {
  if (!Number.isFinite(target.radiatedDB)) return NaN;
  const C = target.cls ? PLATFORM_CLASSES[target.cls] : null;
  const refKn = Number.isFinite(target.radiatedRefKn) ? target.radiatedRefKn : C && C.kind === 'submarine' ? world.scenario.doctrine.red.patrolKn : null;
  if (!C || !(refKn > 0) || !(C.radRefKn > 0)) return target.radiatedDB;
  const k = target.cls + '|' + refKn; let rel = esRelMemo.get(k);
  if (rel === undefined) { rel = radiatedNoiseDB(target.cls, refKn, 5000, 1000, 0); esRelMemo.set(k, rel); }
  return target.radiatedDB - rel;
}
/**
 * Signal excess (dB re 50 % single look) of one sensor against one target. sensorPlat: { cls, speed (m/s), course } (may be a buoy / helicopter);
 * def: ENG_SENSORS entry; zs: sensor depth (m); target: { x, y, z, speed, course, cls, radiatedDB, tsDB }; mode 'passive' | 'active'.
 * Returns { se, m (detection deviate), r, brg, curve } or null beyond the table.
 */
/**
 * v73: the non-propagation terms of a pair, shared by esPairSE and the Section view opened from the engagement (engageInspect eiSectionPatch), so the
 * Section's levels are the engagement's own: { r, brg, sonar, TS (dB, after aspect / speed), SL (dB), radiated (dB at the sensor's frequency after
 * speed, cavitation and spectrum; NaN when unknown), procGain (dB, passive), selfNoise (dB added to the noise: own speed, flow, baffles), layer (dB
 * one way; fast model only) }.
 */
export function esPairTerms(world, sensorPlat, def, zs, sx, sy, target, mode) {
  const r = Math.hypot(target.x - sx, target.y - sy), brg = esBearing(sx, sy, target.x, target.y), sonar = esSonar(world, def, zs, mode);
  const cfg = { fHz: def.f, shipping: world.env.shipping, windMS: world.env.windMS, noiseOffset: 0, targetNoiseSL: esRadiatedBase(world, target), sourceLevel: def.SL || 0, targetTS: target.tsDB ?? 10 };
  const sp = { ...sensorPlat, speed: sensorPlat.speed || 0, course: sensorPlat.course || 0 };
  const adj = speedAdjustedConfig(cfg, sp, target.cls ? target : null, brg, { sonarPreset: def.preset, arrayType: def.arrayType });
  return { r, brg, sonar, TS: adj.cfg.targetTS, SL: adj.cfg.sourceLevel, radiated: adj.cfg.targetNoiseSL - (target.cls ? esRadSpectrumDB(def.f) : 0), procGain: def.procGainDB || 0,
    selfNoise: adj.cfg.noiseOffset, layer: esCrosses(world, zs, target.z || 0) ? world.env.layerLossDB : 0 };
}
export function esPairSE(world, sensorPlat, def, zs, sx, sy, target, mode, maskDB = 0) {
  const T = esPairTerms(world, sensorPlat, def, zs, sx, sy, target, mode), { r, brg, sonar } = T, P = world.provider;
  // the non-propagation terms first (target level vs speed / cavitation / spectrum, processing gain, self-noise, baffles; fast model: layer)
  const pen = T.selfNoise, layer = T.layer;
  let delta;
  if (mode === 'active') delta = (T.TS - PLN_REF_TS) + (T.SL - (def.SL || 0)) - pen - 2 * layer;
  else { const L = T.radiated; if (!Number.isFinite(L)) return null; delta = (L - PLN_REF_RADIATED) + T.procGain - pen - layer; }
  /* v95: masking by merchant traffic (esMaskDB): the extra noise in the beam pointed at this target */
  if (maskDB > 0) delta -= maskDB;
  // full physics: a pair that cannot reach the detection cut-off even with a conservative lower bound on the transmission loss needs no field (the
  // result is the same: esLook makes no draw below the cut-off); otherwise the curve of the radial from the sensor's cell along the bearing to the
  // target (engagePhysics.js). Fast: one curve everywhere.
  if (P.seUpper && (r >= P.rmaxOf(sonar) || P.seUpper(sonar, r) + delta < P.seCutOf(sonar))) return null;
  const curve = P.getAt ? P.getAt(sonar, Math.max(0, target.z || 0), sx, sy, brg, r) : P.get(sonar, Math.max(0, target.z || 0), null);
  if (r >= curve.rmax) return null;
  const base = plnSeAt(curve, r); if (base <= -98) return null;
  const se = base + delta;
  return { se, m: plnZOf(curve.zTab, se), r, brg, curve };
}
// Correlated glimpse for a pair key (state and its own random stream live in world.glimpse; order independent).
function esPair(world, key) {
  let g = world.glimpse.get(key);
  if (!g) { g = { st: {}, rng: makeRng(hashSeed(`${world.seed}|pair|${key}`)) }; world.glimpse.set(key, g); }
  return g;
}
export function esLook(world, key, m) {
  if (m < PLN_Z_CUT) return { hit: false, g: null };
  const g = esPair(world, key), s = world.scenario.sense;
  return { hit: plnGlimpse(g.st, g.rng, m, world.t, s.tCorr, s.slowFrac), g };
}

// Target view of a platform for sensing (submarine radiated level from its class, speed, depth; scenario base level).
const esTargetOf = p => ({ id: p.id, x: p.x, y: p.y, z: p.z || 0, speed: p.speed, course: p.course, cls: p.cls, radiatedDB: p.radiatedDB ?? undefined, radiatedRefKn: p.radiatedRefKn ?? undefined, tsDB: p.tsDB });

// Active depth estimation [placeholder]: a directional active sonar (hull, VDS, dipping) measures the echo's vertical arrival angle with an error of
// ES_DEPTH_VSIGMA_DEG (1 sigma; beam splitting in the vertical, refraction and multipath), so the depth error grows with range:
// sigma_z = max(ES_DEPTH_MIN_SD_M, r * tan(sigma_v)) (about 50 m at 1 kyd, 160 m at 3 kyd). The estimate is clamped to 10-450 m. An omni active
// sonobuoy (no vertical aperture) and every passive sensor give NO depth: doctrine then uses its default search depth.
export const ES_DEPTH_VSIGMA_DEG = 3, ES_DEPTH_MIN_SD_M = 15;
/** Depth estimate { z, sd } of an active fix at slant-ignoring range r (m) of a target at true depth tz, or null when the sensor gives none. */
export function esDepthEstimate(def, r, tz, rng) {
  if (!def || !def.active || def.preset === 'buoyActive' || def.DI < 6 || !Number.isFinite(tz)) return null;
  const sd = Math.max(ES_DEPTH_MIN_SD_M, r * Math.tan(ES_DEPTH_VSIGMA_DEG * ES_DEG));
  return { z: Math.min(450, Math.max(10, tz + rng.normal(0, sd))), sd };
}
// v70: which sensor feeds a contact. c.feeds[sensorId] = { t (last report), name (platform or buoy), label (sensor type), key (sensor key), plat (platform
// or buoy id, for the Section view and the map's detection lines), mode (active | passive | intercept) }.
function esFeed(world, c, m) {
  if (!c.feeds) c.feeds = {};
  c.feeds[m.sensorId] = { t: world.t, name: m.sensorName, label: m.sensorLabel, key: m.sensorKey || null, plat: m.platId || null, mode: m.mode };
}
// Make a measurement from a detection.
function esMeasure(world, g, o) {
  const sbDeg = o.def.bearingSigmaDeg || bearingSigmaDeg(o.def.DI), sb = sbDeg * ES_DEG, bTrue = Math.atan2(o.tx - o.sx, o.ty - o.sy), rTrue = Math.hypot(o.tx - o.sx, o.ty - o.sy);
  // Passive range estimate (multipath / level ranging) [placeholder]: lognormal error with a bias fixed per sensor-target pair (sd 0.25) plus
  // look-to-look noise (sd 0.1). The bias does not average out, which is why esTrackError floors the error of passive-only tracks.
  const rng = g.rng;
  if (g.bias === undefined) g.bias = 0.25 * rng.normal();
  const rGuess = rTrue * Math.exp(g.bias + 0.1 * rng.normal());
  if (o.mode === 'active') {
    const sr = rangeSigmaM(rTrue), r = Math.max(10, rTrue + rng.normal(0, sr)), b = bTrue + rng.normal(0, sb), dz = esDepthEstimate(o.def, rTrue, o.tz, rng);
    return { mask: o.mask || 0, t: world.t, kind: 'fix', mode: 'active', truthId: o.truthId, sensorId: o.sensorId, sensorName: o.sensorName, sensorLabel: o.def.label, sensorKey: o.sensorKey || null, platId: o.platId || null, sx: o.sx, sy: o.sy, bearing: b, sb, range: r, sr, z: { x: o.sx + r * Math.sin(b), y: o.sy + r * Math.cos(b) }, R: fixCov(r, b, sr, sb), rGuess: r, se: o.se, hint: o.hint || null, depthEst: dz ? dz.z : null, depthSd: dz ? dz.sd : null };
  }
  const b = bTrue + rng.normal(0, sb);
  return { mask: o.mask || 0, t: world.t, kind: 'bearing', mode: 'passive', truthId: o.truthId, sensorId: o.sensorId, sensorName: o.sensorName, sensorLabel: o.def.label, sensorKey: o.sensorKey || null, platId: o.platId || null, sx: o.sx, sy: o.sy, bearing: b, sb, rGuess, rSd: 0.25 * rGuess, se: o.se, hint: o.hint || null };
}

// Sensor definition of a platform's sensor k: the ENG_SENSORS entry, or (planner overlay p.plan.sensors[k]) a copy with the planned depth and
// centre frequency, made once per platform and sensor.
export function esPlanDef(p, k) {
  const def = ENG_SENSORS[k], ov = def && p.plan && p.plan.sensors && p.plan.sensors[k];
  if (!ov || (!Number.isFinite(ov.depthM) && !Number.isFinite(ov.freqHz))) return def;
  const memo = p.planDefs || (p.planDefs = {});
  return memo[k] || (memo[k] = { ...def, depth: Number.isFinite(ov.depthM) ? ov.depthM : def.depth, f: Number.isFinite(ov.freqHz) ? ov.freqHz : def.f });
}
// Sensor units that are working now: [{ id, name, owner (platform id that receives the reports), plat (noise / course source), def, key, zs, x, y, side, canPing }].
export function esSensorUnits(world, side) {
  const out = [];
  for (const p of world.platforms) {
    if (p.side !== side || !p.alive || !p.inPlay) continue;
    if (p.kind === 'helicopter') {
      if (!p.airborne || !p.sensors.includes('dip')) continue;
      const dipped = p.hold && p.hold.phase === 'dwell' && (p.dipM || 0) > 10;
      if (!dipped) continue;
      out.push({ id: p.id + ':dip', name: p.name, owner: p.id, plat: { cls: p.cls, speed: 0, course: p.course }, def: esPlanDef(p, 'dip'), key: 'dip', zs: Math.max(10, Math.min(p.dipM, esWaterAt(world, p.x, p.y) - 15)), x: p.x, y: p.y, side, canPing: !(p.plan && p.plan.noActive), platId: p.id });
      continue;
    }
    if (p.kind !== 'surface' && p.kind !== 'submarine') continue;
    for (const k of p.sensors) {
      const def = esPlanDef(p, k); if (!def) continue;
      // towed array, VDS and hull depths are kept 15 m above the seabed over shallow water (epSensorDepth)
      const zs = p.kind === 'submarine' ? Math.max(5, p.z) : epSensorDepth(def, esWaterAt(world, p.x, p.y));
      out.push({ id: p.id + ':' + k, name: p.name, owner: p.id, plat: p, def, key: k, zs, x: p.x, y: p.y, side, canPing: def.active && !!p.activeOn && !(p.plan && p.plan.noActive), platId: p.id });
    }
  }
  if (side === 'blue') for (const b of world.buoys) {
    if (!b.alive) continue;
    const owner = world.byId[b.owner], relay = owner && owner.alive ? (owner.airborne || !owner.home ? owner : world.byId[owner.home]) : null;
    if (!relay || !relay.alive || Math.hypot(relay.x - b.x, relay.y - b.y) > world.scenario.sense.radioRangeNm * ENG_NM) continue;
    const def = ENG_SENSORS[b.type];
    out.push({ id: b.id, name: `${owner.name} buoy ${b.id}`, owner: b.owner, plat: { cls: 'sonobuoy', speed: 0, course: 0 }, def, key: b.type, zs: b.zs ?? (b.zs = epSensorDepth(def, esWaterAt(world, b.x, b.y))), x: b.x, y: b.y, side, canPing: def.active, buoy: b });
  }
  return out;
}

// ---- v95: merchant shipping masks the sonars of both sides ----
// A merchant is a loud broadband source. Its noise reaches a sensor along the same propagation path as any target's (the pair's own curve:
// se = Lref - TL - NLeff - DT50, so the interference-to-noise ratio after the beamformer is INR = se_passive - processing gain + DT50, with the
// merchant's level at its speed, the sensor's self-noise and baffles included). The beam steered at a target passes an interferer near that
// bearing in full and rejects one outside the main lobe: rejection = min(cap, 12 (off / halfBeam)^2) dB, halfBeam = 180 / 10^(DI/20) deg
// (a DI 15 towed array about 32 deg, DI 22 hull about 14 deg), cap = DI + ES_SIDELOBE_DB (sidelobes below the isotropic average) for a directional
// array, falling to DI for a near-omni sensor (DI <= 3). A towed line array cannot tell left from right: an interferer mirrored about its heading
// counts as in the beam. Masking = 10 log10(1 + sum 10^((INR_i - rejection_i) / 10)) dB, subtracted from the target's signal excess (passive and,
// treating the echo as noise-limited, active: an upper bound where reverberation dominates). A target never masks itself. [placeholder: the
// sidelobe and beam-shape numbers are generic]. Pairs the full model prunes (too weak to detect) fall back to spherical-cylindrical spreading +
// absorption to estimate the interference.
export const ES_SIDELOBE_DB = 10;
export const esHalfBeamDeg = def => Math.min(180, 180 / Math.pow(10, (def.DI || 0) / 20));
const esAbsOff = a => Math.abs((((a % 360) + 540) % 360) - 180);
/** Beam rejection (dB >= 0) of an interferer at bearing bi by a sensor def steered at bearing brg, platform heading course (towed arrays: mirror). */
export function esBeamRejectDB(def, course, brg, bi) {
  let off = esAbsOff(bi - brg);
  if (def.arrayType === 'towed') off = Math.min(off, esAbsOff(2 * course - bi - brg));
  const DI = def.DI || 0, cap = DI + ES_SIDELOBE_DB * Math.min(1, Math.max(0, (DI - 3) / 7)), hb = esHalfBeamDeg(def);
  return Math.min(cap, 12 * (off / hb) * (off / hb));
}
// The interference level changes slowly (a merchant moves about 0.2 nm a minute): each sensor's levels are worked out again every ES_INTER_S of
// engagement time (and when its depth changes), the bearings every tick. Keyed by time, so the result does not depend on how a run is sliced.
export const ES_INTER_S = 60;
/** Interferers at sensor unit u: [{ id, brg, inr (dB re the sensor's noise after the beamformer, before beam rejection), r }]. */
export function esInterferers(world, u, neutral) {
  if (!world.interMemo) world.interMemo = new Map();
  const slot = Math.floor(world.t / ES_INTER_S + 1e-9), zk = Math.round(u.zs), memo = world.interMemo.get(u.id);
  if (memo && memo.slot === slot && memo.zk === zk && memo.n === neutral.length) {
    const out = [];
    for (const it of memo.list) { const tg = neutral.find(q => q.id === it.id); if (tg) out.push({ id: it.id, inr: it.inr, brg: esBearing(u.x, u.y, tg.x, tg.y), r: Math.hypot(tg.x - u.x, tg.y - u.y) }); }
    return out;
  }
  const list = esInterferersNow(world, u, neutral);
  world.interMemo.set(u.id, { slot, zk, n: neutral.length, list });
  return list;
}
function esInterferersNow(world, u, neutral) {
  const out = [];
  for (const tg of neutral) {
    const q = esPairSE(world, u.plat, u.def, u.zs, u.x, u.y, tg, 'passive'), brg = esBearing(u.x, u.y, tg.x, tg.y), r = Math.hypot(tg.x - u.x, tg.y - u.y);
    let inr;
    if (q) inr = q.se - (u.def.procGainDB || 0) + (Number.isFinite(q.curve.dt50) ? q.curve.dt50 : 0);
    else {
      if (r > 120000) continue;
      const T = esPairTerms(world, u.plat, u.def, u.zs, u.x, u.y, tg, 'passive'); if (!Number.isFinite(T.radiated)) continue;
      inr = T.radiated - esTLOneWay(r, u.def.f) - T.layer - (bandNoise(u.def.f, u.def.B, world.env.shipping, world.env.windMS, 0) - (u.def.DI || 0)) - T.selfNoise;
    }
    if (inr > -30) out.push({ id: tg.id, brg, inr, r });
  }
  return out;
}
/** Masking (dB >= 0) of a target at bearing brg by the interferers (excluding the target itself, exclId). */
export function esMaskDB(def, course, brg, inter, exclId) {
  let sum = 0;
  for (const it of inter) { if (it.id === exclId) continue; sum += Math.pow(10, (it.inr - esBeamRejectDB(def, course, brg, it.brg)) / 10); }
  return sum > 0 ? 10 * Math.log10(1 + sum) : 0;
}

/**
 * One sensing tick at world.t (dt = time since the last tick). Returns { blue: measurements[], red: measurements[] }; also fills world.tx (active
 * transmissions this tick) and world.alarms (torpedo hydrophone effect).
 */
export function esSenseTick(world, dt) {
  const meas = { blue: [], red: [] }; world.tx = [];
  /* v95: neutral merchant traffic: a target for both sides and a noise source that masks both sides' sonars */
  const neutral = world.platforms.filter(p => p.side === 'neutral' && p.alive && p.inPlay).map(esTargetOf);
  for (const side of ['blue', 'red']) {
    const units = esSensorUnits(world, side), enemy = world.platforms.filter(p => p.side !== side && p.alive && p.inPlay && (p.kind === 'surface' || p.kind === 'submarine')).map(esTargetOf);
    const torps = world.torps.filter(q => q.side !== side && q.status !== 'hit' && q.status !== 'expired');
    for (const u of units) {
      // ping schedule: transmissions every pingS on the unit's own clock (nextPing += pingS), independent of the tick length; every transmission
      // falling due in this tick is made (several when pingS < tick) and each is a separate interceptable source. A unit that was not pinging
      // during the previous tick starts its schedule now.
      let np = u.canPing ? world.nextPing.get(u.id) : undefined, nPing = 0;
      if (u.canPing && (np === undefined || np < world.t - dt - 1e-9)) np = world.t;
      while (u.canPing && np <= world.t + 1e-9) {
        world.tx.push({ emitterId: u.platId || u.id, emitterUnit: u.id, emitterName: u.name, label: u.def.label, kind: u.buoy ? 'buoy' : u.key === 'dip' ? 'dip' : 'ship', x: u.x, y: u.y, z: u.zs, SL: u.def.SL, f: u.def.f, beamV: u.def.beamV, side, tPing: np, k: nPing });
        world.stats[side].pings++; nPing++; np += u.def.pingS || 20;
      }
      if (u.canPing) world.nextPing.set(u.id, np);
      const pingNow = nPing > 0, inter = neutral.length ? esInterferers(world, u, neutral) : null, hintSE = world.scenario.sense.hintSE;
      for (const tg of enemy) {
        const mask = inter ? esMaskDB(u.def, u.plat.course || 0, esBearing(u.x, u.y, tg.x, tg.y), inter, tg.id) : 0, isN = world.byId[tg.id].side === 'neutral';
        if (u.def.passive) {
          const q = esPairSE(world, u.plat, u.def, u.zs, u.x, u.y, tg, 'passive', mask);
          /* a strong contact shows its type: red tells merchants, protected ships and warships apart; blue tells a merchant (v95) from a possible submarine */
          if (q) { const L = esLook(world, `${u.id}>${tg.id}>p`, q.m); if (L.hit) meas[side].push(esMeasure(world, L.g, { mode: 'passive', def: u.def, sx: u.x, sy: u.y, tx: tg.x, ty: tg.y, truthId: tg.id, sensorId: u.id, sensorName: u.name, sensorKey: u.key, platId: u.platId || (u.buoy ? u.buoy.id : null), se: q.se, mask, hint: q.se > hintSE ? (side === 'red' ? (world.byId[tg.id].cls === 'merchant' ? 'merchant' : world.byId[tg.id].hv ? 'high-value' : 'warship') : isN ? 'merchant' : null) : null })); }
        }
        if (pingNow) {
          const q = esPairSE(world, u.plat, u.def, u.zs, u.x, u.y, tg, 'active', mask);
          if (q) { const L = esLook(world, `${u.id}>${tg.id}>a`, q.m); if (L.hit) meas[side].push(esMeasure(world, L.g, { mode: 'active', def: u.def, sx: u.x, sy: u.y, tx: tg.x, ty: tg.y, tz: tg.z, truthId: tg.id, sensorId: u.id, sensorName: u.name, sensorKey: u.key, platId: u.platId || (u.buoy ? u.buoy.id : null), se: q.se, mask, hint: side === 'blue' && isN && q.se > hintSE ? 'merchant' : null })); }
        }
      }
      if (u.def.passive && !u.buoy) for (const tp of torps) {
        const tg = { id: tp.id, x: tp.x, y: tp.y, z: tp.z, speed: tp.speed, course: tp.course, cls: null, radiatedDB: ENG_TORPEDO_NOISE_DB };
        const q = esPairSE(world, u.plat, u.def, u.zs, u.x, u.y, tg, 'passive'); if (!q) continue;
        const L = esLook(world, `${u.id}>${tp.id}>t`, q.m); if (!L.hit) continue;
        esTorpedoAlarm(world, side, u, tp, q.r, L.g.rng);
      }
    }
    if (side === 'blue') esFalseContacts(world, 'blue', units, meas.blue, dt);
    else esFalseContacts(world, 'red', units, meas.red, dt);
  }
  esIntercepts(world, meas.red, 'red');
  esIntercepts(world, meas.blue, 'blue');
  return meas;
}

// Torpedo hydrophone effect: shared alarm per side and torpedo with an estimated position (bearing exact to the sensor's sigma, range +-25 %).
function esTorpedoAlarm(world, side, u, tp, r, rng) {
  const sb = (u.def.bearingSigmaDeg || bearingSigmaDeg(u.def.DI)) * ES_DEG, b = Math.atan2(tp.x - u.x, tp.y - u.y) + rng.normal(0, sb), re = r * Math.exp(0.25 * rng.normal());
  const est = { x: u.x + re * Math.sin(b), y: u.y + re * Math.cos(b), t: world.t };
  const A = world.alarms[side];
  let a = A.get(tp.id);
  if (!a) {
    a = { torpId: tp.id, first: est, last: est, hist: [est], heardBy: u.name, t0: world.t };
    A.set(tp.id, a);
    world.stats[side].torpAlarms++;
    if (side === 'blue') esEvent(world, 'blue', 'alarm', `${u.name} TORPEDO ALARM: hydrophone effect bearing ${esBrgTxt(b / ES_DEG)}, est. ${esKyd(re)} (${u.def.label})`);
    else esEvent(world, 'red', 'alarm', `${u.name} hears a torpedo bearing ${esBrgTxt(b / ES_DEG)}, est. ${esKyd(re)}`);
  } else { a.last = est; a.hist.push(est); if (a.hist.length > 12) a.hist.shift(); }
  a.lastT = world.t;
}

// Counter-detection: the other side's intercept receivers against this tick's transmissions.
function esIntercepts(world, out, side) {
  const subs = world.platforms.filter(p => p.side === side && p.alive && p.inPlay && p.sensors.includes('intercept'));
  for (const s of subs) for (const tx of world.tx) {
    if (tx.side === side) continue;
    const r = Math.hypot(tx.x - s.x, tx.y - s.y); if (r > ENG_INTERCEPT.maxRangeM) continue;
    const ex = esInterceptExcess(world, tx, s, r), rng = makeRng(hashSeed(`${world.seed}|icpt|${s.id}|${tx.emitterUnit}|${Math.round(world.t)}|${tx.k || 0}`));
    if (!(rng.next() < Phi(ex / 2))) continue;
    const sb = ENG_INTERCEPT.bearingSigmaDeg * ES_DEG, b = Math.atan2(tx.x - s.x, tx.y - s.y) + rng.normal(0, sb), re = r * Math.exp(0.3 * rng.normal());
    const truthId = tx.kind === 'ship' ? tx.emitterId : `${tx.kind}:${tx.emitterUnit}`, hint = tx.kind === 'ship' ? 'warship' : tx.kind === 'dip' ? 'dipping sonar' : 'active buoy';
    out.push({ t: world.t, kind: 'bearing', mode: 'intercept', truthId, sensorId: s.id + ':intercept', sensorName: s.name, sensorLabel: 'intercept receiver', sensorKey: 'intercept', platId: s.id, sx: s.x, sy: s.y, bearing: b, sb, rGuess: re, rSd: 1.0 * re, se: ex, hint, intercept: { kind: tx.kind, estRange: re } });
    // what the submarine knows: bearing, a rough range from the received level and the emitter type (hull sonar / dipping sonar / buoy); never its identity
    const fresh = !world.aware.has(s.id) || world.aware.get(s.id).lastT !== world.t, aw = world.aware.get(s.id) || {};
    if (fresh || re < aw.estRange) { aw.bearing = b / ES_DEG; aw.estRange = re; aw.kind = tx.kind; }
    aw.lastT = world.t; world.aware.set(s.id, aw);
    world.stats[side].intercepts++;
    const key = s.id + '|' + tx.emitterUnit, last = world.icptLog.get(key);
    if (last === undefined || world.t - last >= 1200) {
      world.icptLog.set(key, world.t);
      if (world.stats[side].firstInterceptT === null) world.stats[side].firstInterceptT = world.t;
      const lbl = /^active\b/.test(tx.label) ? tx.label : `active ${tx.label}`;
      esEvent(world, side, 'intercept', `${s.name} intercepts ${lbl} transmission bearing ${esBrgTxt(b / ES_DEG)}, est. ${esKyd(re)} (${hint})`);
      esEvent(world, 'umpire', 'intercept', `${s.name} counter-detects ${tx.emitterName}'s ${tx.label} at true range ${esKyd(r)}`, { range: r });
    }
  }
}
/**
 * Intercept excess (dB) of a transmission tx = { SL, f, z, beamV, x, y } at receiver s (platform) and range r: SL - TL - (band noise - DI + self
 * noise) - threshold. Full physics: TL is the one-way beam TL of the emitter's own active field toward the receiver (engagePhysics tlAt; the same
 * radial its echoes use); fast: the analytic spreading law plus the crude layer penalty.
 */
export function esInterceptExcess(world, tx, s, r) {
  const NL = bandNoise(tx.f, ENG_INTERCEPT.B, world.env.shipping, world.env.windMS, 0) - ENG_INTERCEPT.DI;
  const adj = speedAdjustedConfig({ fHz: tx.f, shipping: world.env.shipping, windMS: world.env.windMS, noiseOffset: 0, targetNoiseSL: 0, sourceLevel: 0, targetTS: 0 }, s, null, 0, {});
  let TL;
  if (world.provider.tlAt && Number.isFinite(tx.x)) TL = world.provider.tlAt({ f: tx.f, depth: world.provider.depthBucket(tx.z), beamV: tx.beamV ?? 30 }, tx.x, tx.y, esBearing(tx.x, tx.y, s.x, s.y), r, Math.max(0, s.z || 0));
  else TL = esTLOneWay(r, tx.f) + (world.env.layerDepthM > 0 && (tx.z < world.env.layerDepthM) !== ((s.z || 0) < world.env.layerDepthM) ? world.env.layerLossDB : 0);
  return tx.SL - TL - NL - adj.cfg.noiseOffset - ENG_INTERCEPT.thresholdDB;
}

// False contacts: each sensor unit raises spurious detections at falseRatePerHour (a sonobuoy at 0.3 of it) (Poisson, seeded per unit and tick). A false contact is a fixed
// clutter point (biologics, wreck, own-force noise) that may repeat a few times (geometric, mean ~2) before it fades; active sensors give fixes.
function esFalseContacts(world, side, units, out, dt) {
  const rate = side === 'blue' ? world.scenario.sense.falseRatePerHour : world.scenario.sense.redFalseRatePerHour;
  if (rate > 0) for (const u of units) {
    if (u.key === 'intercept') continue;
    const rng = makeRng(hashSeed(`${world.seed}|false|${u.id}|${Math.round(world.t)}`));
    if (!(rng.next() < rate * (u.buoy ? 0.3 : 1) * dt / 3600)) continue;
    const r = (0.3 + 0.7 * rng.next()) * (u.def.active ? 6000 : 9000), b = rng.next() * 360, active = u.def.active && u.canPing && (rng.next() < 0.5 || !u.def.passive);
    const id = `false${++world.falseSeq}`, f = { id, side, unit: u.id, x: u.x + r * Math.sin(b * ES_DEG), y: u.y + r * Math.cos(b * ES_DEG), z: 50, left: Math.floor(-Math.log(Math.max(1e-9, 1 - rng.next())) * 2.2), next: world.t, active, rng };
    world.falseTargets.push(f); world.stats[side].falseCreated++;
  }
  for (const f of world.falseTargets) {
    if (f.side !== side || f.next > world.t + 1e-9 || f.left < 0) continue;
    const u = units.find(v => v.id === f.unit); if (!u) { f.left = -1; continue; }
    const m = esMeasure(world, f, { mode: f.active ? 'active' : 'passive', def: u.def, sx: u.x, sy: u.y, tx: f.x, ty: f.y, tz: f.z, truthId: f.id, sensorId: u.id, sensorName: u.name, sensorKey: u.key, platId: u.platId || (u.buoy ? u.buoy.id : null), se: 1 });
    m.isFalse = true; out.push(m);
    f.left--; f.next = world.t + 30 + 60 * f.rng.next();
  }
}

// ---------------- contact picture ----------------
export const esNewPicture = side => ({ side, contacts: [], seq: 0 });
const esPrefix = side => (side === 'blue' ? 'C' : 'S');
// Kalman update: an active fix, or a passive bearing with its weak range estimate as a pseudo-fix (linear in position: no bearing-only range collapse).
function esUpdate(trk, m) {
  if (m.kind === 'fix') return updateFix(trk, m.z, m.R);
  // the range sd scales with the PREDICTED range (not the measured one: weighting short draws more would bias the estimate low)
  if (m.rGuess > 0 && m.rSd > 0) { const rp = Math.max(200, Math.hypot(trk.x[0] - m.sx, trk.x[1] - m.sy)); return updateFix(trk, { x: m.sx + m.rGuess * Math.sin(m.bearing), y: m.sy + m.rGuess * Math.cos(m.bearing) }, fixCov(rp, m.bearing, m.rSd / m.rGuess * rp, m.sb)); }
  return updateBearing(trk, m.sx, m.sy, m.bearing, m.sb);
}
function esInitTrack(m) {
  if (m.kind === 'fix') return initFromFix(m.t, m.z, m.R, 4);
  const r0 = Math.max(500, m.rGuess || 8000);
  return initFromBearing(m.t, m.sx, m.sy, m.bearing, m.sb, r0, 0.6 * r0, 4);
}
/** Datum radius (m) of a contact at time t: track uncertainty at loss plus the assumed maximum target speed times the time since. */
export const esDatumRadius = (c, t, kn) => (c.datum ? c.datum.r0 + kn * DYN_KN * Math.max(0, t - c.datum.t) : 0);

// ASSOCIATION GATES [placeholder]. A measurement is reduced to a point and an isotropic 1-sigma spread: an active fix at its position (range and
// cross-range error), a passive bearing at its weak range estimate (range sd, or bearing error x range when larger). It updates a HELD contact fed by
// the same source only when it lies within ES_GATE_K sigma (track error and measurement spread combined, plus ES_GATE_PAD_M) of the track predicted to
// now; it REGAINS a lost contact (any source: blue cannot tell which submarine it hears) only when it lies inside that contact's datum circle (grown at
// the doctrine datum speed) plus ES_GATE_K measurement sigma. Anything else starts a new contact. The true identity of the source groups the
// measurements of one tick (each detection knows which echo or noise it came from) and is kept on the contact only for the umpire.
export const ES_GATE_K = 3, ES_GATE_PAD_M = 300;
export function esMeasPoint(m) {
  if (m.kind === 'fix') return { x: m.z.x, y: m.z.y, sd: Math.max(m.sr || 0, (m.range || 0) * (m.sb || 0)) };
  const r = m.rGuess > 0 ? m.rGuess : 8000;
  return { x: m.sx + r * Math.sin(m.bearing), y: m.sy + r * Math.cos(m.bearing), sd: Math.max(m.rSd > 0 ? m.rSd : 0.6 * r, r * (m.sb || 0)) };
}
/** Distance (m) of a measurement point from a held contact's track predicted to world.t, and the gate size (m) it must lie inside. */
export function esTrackGate(world, c, mp) {
  const dt = Math.max(0, world.t - c.track.t), px = c.track.x[0] + c.track.x[2] * dt, py = c.track.x[1] + c.track.x[3] * dt;
  const st = esTrackError(world, c) / 2.45;
  return { d: Math.hypot(mp.x - px, mp.y - py), gate: ES_GATE_K * Math.hypot(st, mp.sd) + ES_GATE_PAD_M };
}
/** Distance (m) of a measurement point from a lost contact's datum and the gate (datum radius now + ES_GATE_K measurement sigma). */
// v73: a PASSIVE BEARING is gated on its bearing LINE, not on its weak range guess: the distance from the datum to the line (or to the sensor when the
// datum lies behind it) against the datum radius plus ES_GATE_K bearing sigmas at the datum's range. Before v73 the range-guess spread (0.6 x range)
// let a towed-array bearing 45 kyd away regain a torpedo datum it did not pass near, and the contact restarted far from the firing point.
// `along` (m, bearings only): range from the sensor along the bearing to the point nearest the datum, where a regained contact restarts.
export function esDatumGate(world, c, mp, kn, m) {
  const R = esDatumRadius(c, world.t, kn);
  if (m && m.kind !== 'fix' && Number.isFinite(m.bearing)) {
    const dx = c.datum.x - m.sx, dy = c.datum.y - m.sy, sb = Math.sin(m.bearing), cb = Math.cos(m.bearing), along = dx * sb + dy * cb;
    const d = along > 0 ? Math.abs(dx * cb - dy * sb) : Math.hypot(dx, dy);
    return { d, gate: R + ES_GATE_K * (m.sb || 0) * Math.max(0, along) + ES_GATE_PAD_M, along: Math.max(0, along) };
  }
  return { d: Math.hypot(mp.x - c.datum.x, mp.y - c.datum.y), gate: R + ES_GATE_K * mp.sd };
}
// Depth estimate of a contact from active fixes: inverse-variance fusion, the previous estimate's variance growing with the target's possible depth
// change since (ES_DEPTH_RATE_MPS) so a manoeuvring submarine is followed. Doctrine uses it only while fresh (edDepthOf).
const ES_DEPTH_RATE_MPS = 1;
function esFuseDepth(world, c, m) {
  if (!Number.isFinite(m.depthEst) || !(m.depthSd > 0)) return;
  if (!Number.isFinite(c.depthEst)) { c.depthEst = m.depthEst; c.depthSd = m.depthSd; c.depthT = world.t; return; }
  const v0 = c.depthSd * c.depthSd + Math.pow(ES_DEPTH_RATE_MPS * Math.max(0, world.t - c.depthT), 2), v1 = m.depthSd * m.depthSd;
  c.depthEst = (c.depthEst * v1 + m.depthEst * v0) / (v0 + v1); c.depthSd = Math.sqrt(v0 * v1 / (v0 + v1)); c.depthT = world.t;
}
// v95: umpire truth: a contact fed by neutral traffic (statistics of "real" contacts leave it out; doctrine never reads this)
export const esNeutralTruth = (world, id) => !!(world.byId[id] && world.byId[id].side === 'neutral');
// v95: blue's surface picture (P.surface). A blue contact whose reports carry a merchant signature (a report above the hint level from a merchant)
// leaves the submarine picture (P.contacts, the only list doctrine, tactics and orders read) and is kept as a MERCHANT surface contact: tracked,
// shown on the plot, and dropped after the classification quiet time. Weaker merchant reports stay in the submarine picture as POSSUB clutter.
function esToSurface(world, P, c, m) {
  const i = P.contacts.indexOf(c); if (i >= 0) P.contacts.splice(i, 1);
  c.state = 'surface'; c.cls = 'merchant'; c.classT = world.t; P.surface.push(c);
  esEvent(world, 'blue', 'class', `${c.id} classified MERCHANT (surface ship signature on ${m.sensorName}'s ${m.sensorLabel}); off the submarine picture`, { contact: c.id, cls: 'merchant' });
}
function esSurfaceUpdate(world, c, list) {
  predict(c.track, world.t, 1e-4);
  for (const m of list) {
    const r = esUpdate(c.track, m);
    if (!r.accepted && (m.kind === 'fix' || c.track.misses >= 3)) c.track = esInitTrack(m);
    c.recent.push({ t: world.t, s: m.sensorId, a: m.kind === 'fix', x: m.sx, y: m.sy, rg: m.rGuess }); c.nMeas++; c.holders[m.sensorName] = world.t; esFeed(world, c, m);
  }
  c.recent = c.recent.filter(e => world.t - e.t <= 600).slice(-ES_RECENT_MAX);
  c.lastT = world.t; c.lastSensor = list[0].sensorName; c.lastLabel = list[0].sensorLabel;
}
/** Apply this tick's measurements to a side's picture: gated association (see ES_GATE_K), track update, events for new / regained contacts. */
export function esPictureUpdate(world, side, ms) {
  const P = world.pictures[side], cl = world.scenario.doctrine[side].classify;
  if (!P.surface) P.surface = [];
  const groups = new Map(); let bestG = null;
  for (const m of ms) { if (!groups.has(m.truthId)) groups.set(m.truthId, []); groups.get(m.truthId).push(m); }
  for (const [truthId, list] of groups) {
    list.sort((a, b) => (a.kind === 'fix' ? 0 : 1) - (b.kind === 'fix' ? 0 : 1));
    const first = list[0], mp = esMeasPoint(first);
    /* v95: a merchant already classified (blue's surface picture) takes its own reports and never re-enters the submarine picture */
    const sc = P.surface.find(q => q.truthId === truthId && q.track && (() => { const g = esTrackGate(world, q, mp); return g.d <= g.gate; })());
    if (sc) { esSurfaceUpdate(world, sc, list); continue; }
    let c = P.contacts.filter(q => q.state === 'held' && q.truthId === truthId && q.track).sort((a, b) => b.lastT - a.lastT).find(q => { const g = esTrackGate(world, q, mp); return g.d <= g.gate; }) || null;
    if (!c) {
      let best = null, bs = Infinity; bestG = null;
      for (const q of P.contacts) { if (q.state !== 'lost' || !q.datum) continue; const g = esDatumGate(world, q, mp, cl.datumSpeedKn, first); if (g.d <= g.gate && g.d / g.gate < bs) { bs = g.d / g.gate; best = q; bestG = g; } }
      if (best) { c = best; c.truthId = truthId; c.isFalse = !!first.isFalse || /^false/.test(truthId); }
    }
    if (!c) {
      c = { id: esPrefix(side) + (++P.seq), side, truthId, isFalse: !!first.isFalse || /^false/.test(truthId), cls: 'possible', state: 'held', track: esInitTrack(first), born: world.t, lastT: world.t, recent: [], hint: null, datum: null, everProbable: false, intercept: first.mode === 'intercept', lastActiveT: -1e9, holders: {}, nMeas: 0 };
      P.contacts.push(c);
      world.stats[side].contacts++;
      if (!c.isFalse && !esNeutralTruth(world, truthId) && world.stats[side].firstContactT === null) world.stats[side].firstContactT = world.t;
      const sideTxt = side === 'blue' ? `gains POSSUB LOW ${c.id}` : `gains contact ${c.id}`;
      const extra = first.kind === 'fix' ? `, ${esKyd(first.range)}` : '';
      esEvent(world, side, 'contact', `${first.sensorName} ${sideTxt} bearing ${esBrgTxt(first.bearing / ES_DEG)}${extra} (${esModeLabel(first)})${first.hint && side === 'red' ? `, ${first.hint}-type` : ''}`, { contact: c.id });
      list.shift();
      c.recent.push({ t: world.t, s: first.sensorId, a: first.kind === 'fix', x: first.sx, y: first.sy, rg: first.rGuess }); c.nMeas++; c.holders[first.sensorName] = world.t; esFeed(world, c, first);
      if (first.hint) c.hint = first.hint;
    } else if (c.state === 'lost') {
      // v73: a bearing regain restarts the track where its line passes nearest the datum (range sd: the datum radius), not at the range guess
      const rg = bestG && bestG.along > 0 ? Math.max(500, bestG.along) : 0, rr = esDatumRadius(c, world.t, cl.datumSpeedKn);
      c.state = 'held'; c.cls = 'possible'; c.track = rg ? initFromBearing(first.t, first.sx, first.sy, first.bearing, first.sb, rg, Math.max(500, Math.min(0.6 * rg, rr)), 4) : esInitTrack(first); list.shift();
      c.recent = [{ t: world.t, s: first.sensorId, a: first.kind === 'fix', x: first.sx, y: first.sy, rg: first.rGuess }]; c.nMeas++; c.holders[first.sensorName] = world.t; esFeed(world, c, first);
      esEvent(world, side, 'regain', `${first.sensorName} regains ${side === 'blue' ? 'contact ' : ''}${c.id} bearing ${esBrgTxt(first.bearing / ES_DEG)} (${esModeLabel(first)}), ${bestG && first.kind !== 'fix' ? `line passes ${esKyd(bestG.d)} from the datum` : `${esKyd(bestG ? bestG.d : Math.hypot(c.datum.x - first.sx, c.datum.y - first.sy))} from the datum`}`, { contact: c.id });
      world.stats[side].regains++;
    }
    // umpire statistic: first time a real platform's own emissions (not clutter, not a reported or torpedo datum) entered the picture
    if (!first.isFalse && world.byId[truthId] && !esNeutralTruth(world, truthId) && world.stats[side].firstContactT === null) world.stats[side].firstContactT = world.t;
    predict(c.track, world.t, side === 'red' ? 4e-4 : 1e-4);
    for (const m of list) {
      const r = esUpdate(c.track, m);
      if (!r.accepted && (m.kind === 'fix' || c.track.misses >= 3)) { c.track = esInitTrack(m); }
      c.recent.push({ t: world.t, s: m.sensorId, a: m.kind === 'fix', x: m.sx, y: m.sy, rg: m.rGuess }); c.nMeas++; c.holders[m.sensorName] = world.t; esFeed(world, c, m);
      if (m.hint) c.hint = m.hint;
      if (m.mode === 'intercept') c.intercept = true;
    }
    for (const m of [first]) if (m.hint) c.hint = c.hint || m.hint;
    if (list.some(m => m.kind === 'fix') || first.kind === 'fix') { c.lastActiveT = world.t; for (const m of [first, ...list]) if (m.kind === 'fix') esFuseDepth(world, c, m); }
    c.lastT = world.t; c.lastSensor = first.sensorName; c.lastLabel = first.sensorLabel;
    if (side === 'blue' && c.hint === 'merchant' && c.state === 'held') { esToSurface(world, P, c, first); continue; }
    esClassify(world, side, c, cl);
  }
}

// Distinct sensor sites (platforms / buoys) in a window: co-located arrays of one platform count once.
const esSites = rec => { const u = new Set(); for (const e of rec) { const k = e.s.indexOf(':'); u.add(k < 0 ? e.s : e.s.slice(0, k)); } return u.size; };
/**
 * Track position error (m, 95 % major semi-axis) used by classification and fire control. A bearing-only extended Kalman filter is known to become
 * over-confident in range when the geometry gives no range information (stationary or non-manoeuvring observer). Without an active fix in the window
 * the reported error is floored by TMA observability: range x 0.05 / (angular spread of the observer positions seen from the estimate, rad, >= 0.01),
 * capped at the range [placeholder heuristic: 0.05 ~ a few degrees of bearing error integrated over the window].
 */
export function esTrackError(world, c) {
  if (!c.track) return c.datum ? c.datum.r0 : Infinity;
  if (c.errT === world.t && c.errN === c.nMeas) return c.err;
  c.errT = world.t; c.errN = c.nMeas; c.err = esTrackErrorRaw(world, c);
  return c.err;
}
// v67: one pass, no intermediate arrays (this ran every tick per contact: ~20 % of a planner trial); results identical to the v66 form
// (same entry order for the sums and the bearing spread, the same median of the sorted ranges).
const esRgBuf = new Float64Array(ES_RECENT_MAX + 8);
function esTrackErrorRaw(world, c) {
  const el = ellipse(c.track), win = world.scenario.doctrine[c.side].classify.windowS, R = c.recent, t = world.t;
  let n = 0, last = null;
  for (let i = 0; i < R.length; i++) { const e = R[i]; if (t - e.t > win) continue; if (e.a) return el.major; n++; last = e; }
  if (!n) return Math.max(el.major, 1000);
  // passive only: the per-pair ranging bias (sd ~0.3) remains unless the observers' geometry (cross-fix / TMA baseline) resolves range
  const ex = c.track.x[0], ey = c.track.x[1];
  let lo = Infinity, hi = -Infinity, ref = null, sx = 0, sy = 0, m = 0;
  let buf = esRgBuf.length >= R.length ? esRgBuf : new Float64Array(R.length);
  for (let i = 0; i < R.length; i++) {
    const e = R[i]; if (t - e.t > win) continue;
    const b = Math.atan2(e.x - ex, e.y - ey); if (ref === null) ref = b;
    let d = b - ref; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    lo = Math.min(lo, d); hi = Math.max(hi, d); sx += e.x; sy += e.y;
    if (t - e.t <= 300 && e.rg > 0) buf[m++] = e.rg;
  }
  const range = Math.hypot(sx / n - ex, sy / n - ey), spread = Math.max(0.01, hi - lo);
  // consistency check: the track's range from the latest observer against the median passive range estimate of the last 5 min (a solution that
  // disagrees with its own ranging, e.g. after a target manoeuvre, is not trusted)
  let incons = 0;
  if (m) { const v = buf.subarray(0, m); v.sort(); incons = Math.abs(Math.hypot(last.x - ex, last.y - ey) - v[m >> 1]); }
  return Math.max(el.major, incons, range * Math.max(0.1, Math.min(0.3, 0.05 / spread)));
}
/** True when the track's speed exceeds k standard deviations of its velocity estimate along the estimated course (k <= 0: always true). */
export function esMotionSignificant(trk, k) {
  if (!(k > 0)) return true;
  const vx = trk.x[2], vy = trk.x[3], s = Math.hypot(vx, vy); if (!(s > 0)) return false;
  const ux = vx / s, uy = vy / s, P = trk.P, v = ux * ux * P[2][2] + 2 * ux * uy * P[2][3] + uy * uy * P[3][3];
  return s > k * Math.sqrt(Math.max(0, v));
}
// Evidence ladder (upgrades only; decay in esPictureDecay).
function esClassify(world, side, c, cl) {
  // evidence window, capped at the newest ES_RECENT_MAX entries (bounded cost; all thresholds are far below the cap)
  c.recent = c.recent.filter(e => world.t - e.t <= cl.windowS);
  if (c.recent.length > ES_RECENT_MAX) c.recent = c.recent.slice(-ES_RECENT_MAX);
  // v67: the ladder only climbs, so a contact already at the top has nothing to decide (skipping the evidence counts and the track error here
  // changes no result: esTrackError is cached per tick and recomputed by any caller that needs it)
  if (c.cls === 'certain') return;
  const n = c.recent.length, sites = esSites(c.recent);
  let act = 0; for (const e of c.recent) if (e.a) act++;
  let want = 'possible';
  // v73b: POSSUB HIGH on the count of reports from ONE platform also needs those reports to span probableSpanS (blue 240 s): clutter repeats a few
  // times over 1-4 min and fades, a submarine keeps being heard. Two platforms, or an active fix plus one more report, still suffice at once.
  const repSpan = n ? c.recent[n - 1].t - c.recent[0].t : 0;
  if ((n >= cl.probableN && repSpan >= (cl.probableSpanS || 0)) || sites >= cl.probableSensors || (act >= 1 && n >= 2)) want = 'probable';
  if (want === 'possible' && esRank(c.cls) >= esRank(want)) return;
  const sensors = new Set(c.recent.map(e => e.s)).size, el = { major: esTrackError(world, c) }, est = estimate(c.track);
  // PROBSUB on active evidence needs a MOVING target: speed above certainMinKn AND above certainSpeedSigmas x the track's velocity sigma along the
  // estimated course (stationary clutter shows only fix-noise speed), with the active fixes spanning at least certainSpanS (several minutes).
  const actT = c.recent.filter(e => e.a).map(e => e.t), span = actT.length ? actT[actT.length - 1] - actT[0] : 0;
  const activeOk = act >= cl.certainActive && el.major <= cl.certainEllipseM && est.speed >= cl.certainMinKn * DYN_KN && span >= (cl.certainSpanS || 0) && esMotionSignificant(c.track, cl.certainSpeedSigmas || 0);
  const passiveOk = sites >= (cl.certainPassiveSensors || 99) && n >= (cl.certainPassiveN || 99) && el.major <= cl.certainEllipseM;
  if (want === 'probable' && (activeOk || passiveOk)) want = 'certain';
  if (esRank(want) > esRank(c.cls)) {
    const was = c.cls; c.cls = want; c.classT = world.t;
    if (esRank(was) < 2 && esRank(want) >= 2) c.probT = world.t;
    if (want !== 'possible') c.everProbable = true;
    const why = want === 'certain' ? (activeOk ? `${act} active fixes, track error ${esKyd(el.major)}` : `${sites} sensor positions, track error ${esKyd(el.major)}`) : `${n} detections, ${sensors} sensor${sensors > 1 ? 's' : ''}`;
    const lbl = side === 'blue' ? ES_CLASS_LABEL[want] : want;
    esEvent(world, side, 'class', `${c.id} classified ${lbl} (${why})${side === 'red' && c.hint ? `, ${c.hint}-type` : ''}${was === 'possible' ? '' : ` from ${side === 'blue' ? ES_CLASS_LABEL[was] : was}`}`, { contact: c.id, cls: want });
    const st = world.stats[side];
    const real = !c.isFalse && !esNeutralTruth(world, c.truthId);
    if (real && want === 'probable' && st.firstProbableT === null) st.firstProbableT = world.t;
    if (real && want === 'certain' && st.firstCertainT === null) st.firstCertainT = world.t;
    if (want !== 'possible') world.flags[side].probable = true;
    if (want === 'certain') world.flags[side].certain = true;
  }
}

/** Decay: certain -> probable -> possible -> lost (datum) -> dropped, one rung per quiet period. Also predicts held tracks not updated for 30 s to world.t. */
export function esPictureDecay(world, side) {
  const P = world.pictures[side], cl = world.scenario.doctrine[side].classify;
  if (P.surface && P.surface.length) for (const c of P.surface.slice()) {
    if (world.t - c.track.t >= 30) predict(c.track, world.t, 1e-4);
    if (world.t - c.lastT >= cl.lostAfterS) { c.state = 'dropped'; P.surface.splice(P.surface.indexOf(c), 1); esEvent(world, side, 'drop', `MERCHANT ${c.id} not heard for ${Math.round((world.t - c.lastT) / 60)} min; dropped`, { contact: c.id }); }
  }
  for (const c of P.contacts) {
    if (c.state === 'dropped') continue;
    const quiet = world.t - c.lastT;
    if (c.state === 'held') {
      if (world.t - c.track.t >= 30) predict(c.track, world.t, side === 'red' ? 4e-4 : 1e-4);
      const lbl = k => (side === 'blue' ? ES_CLASS_LABEL[k] : k);
      if (c.cls === 'certain' && quiet >= cl.decayCertainS) { c.cls = 'probable'; c.lastDecayT = world.t; esEvent(world, side, 'decay', `${c.id} downgraded to ${lbl('probable')} (no update for ${Math.round(quiet / 60)} min)`, { contact: c.id }); }
      else if (c.cls === 'probable' && quiet >= cl.decayProbableS) { c.cls = 'possible'; esEvent(world, side, 'decay', `${c.id} downgraded to ${lbl('possible')} (no update for ${Math.round(quiet / 60)} min)`, { contact: c.id }); }
      else if (c.cls === 'possible' && quiet >= cl.lostAfterS) {
        if (c.everProbable) {
          const e = estimate(c.track), el = ellipse(c.track);
          c.state = 'lost'; c.cls = 'lost'; c.datum = { x: e.x, y: e.y, t: c.lastT, r0: Math.min(el.major, 8000) };
          world.stats[side].lost++;
          esEvent(world, side, 'lost', `Contact ${c.id} lost; datum established ${esRef(world, side, e.x, e.y)}`, { contact: c.id });
        } else {
          c.state = 'dropped';
          if (c.isFalse) world.stats[side].falseDropped++;
          esEvent(world, side, 'drop', `${c.id} faded (POSSUB LOW contact not regained); dropped`, { contact: c.id });
        }
      }
    } else if (c.state === 'lost' && world.t - c.datum.t >= cl.datumMaxAgeS) {
      c.state = 'dropped';
      if (c.isFalse) world.stats[side].falseDropped++;
      esEvent(world, side, 'drop', `Datum of ${c.id} expired after ${Math.round((world.t - c.datum.t) / 60)} min; dropped`, { contact: c.id });
    }
  }
}
/** Umpire record of every torpedo fired at a contact (world.umpireShots): what the contact really was at the moment of firing (truth, tests). */
export function esUmpireShot(world, tp) {
  const c = world.pictures[tp.side].contacts.find(q => q.id === tp.contactId);
  (world.umpireShots || (world.umpireShots = [])).push({ t: world.t, torp: tp.id, side: tp.side, contactId: tp.contactId, cls: c ? c.cls : null, truthId: c ? c.truthId : null, falseTarget: !c || !!c.isFalse || !world.byId[c.truthId] || world.byId[c.truthId].side === tp.side });
}
/**
 * Umpire record of a red salvo (truth lives only here and in other umpire events): the real target, true range, and blue's picture of THAT
 * submarine at the moment of firing (best held contact fed by it: class and the time it last became POSSUB HIGH or better) for the summary card.
 */
export function esUmpireSalvo(world, sub, c, tps) {
  const tgt = world.byId[c.truthId] || null;
  for (const tp of tps) world.redShots.push({ torp: tp.id, sub: sub.id, target: c.truthId, t: world.t });
  const held = world.pictures.blue.contacts.filter(q => q.state === 'held' && q.truthId === sub.id).sort((a, b) => esRank(b.cls) - esRank(a.cls))[0] || null;
  const blueCls = held ? held.cls : null, blueSince = held && esRank(held.cls) >= 2 ? (held.probT ?? held.classT ?? null) : null;
  esEvent(world, 'umpire', 'weapon', `TORPEDOES IN THE WATER: ${sub.name} fired ${tps.length} at ${tgt ? tgt.name : 'a false target'}, true range ${esKyd(tgt ? Math.hypot(tgt.x - sub.x, tgt.y - sub.y) : 0)}; blue ${held ? `holds it as ${ES_CLASS_LABEL[held.cls]} ${held.id}` : 'holds no contact on it'}`,
    { sub: sub.id, subName: sub.name, target: tgt ? tgt.id : null, n: tps.length, blueCls, blueSince });
}
// Position in words relative to the side's reference unit (HVU, else the first live ship).
export function esRef(world, side, x, y) {
  const ref = side === 'blue' ? (world.hvu && world.hvu.alive ? world.hvu : world.platforms.find(p => p.side === 'blue' && p.alive && p.kind === 'surface')) : world.platforms.find(p => p.side === 'red' && p.alive && p.inPlay);
  if (!ref) return `at (${esNmTxt(x)} E, ${esNmTxt(y)} N)`;
  return `${esNmTxt(Math.hypot(x - ref.x, y - ref.y))} ${esBrgTxt(esBearing(ref.x, ref.y, x, y))} from ${ref.name}`;
}
/** Picture snapshot for replay / UI: [{ id, cls, label, state, x, y, major, minor, ellBrg, course, speed (m/s), datum: { x, y, r } | null, hint, isFalse (umpire) }]. */
export function esPictureView(world, side) {
  const kn = world.scenario.doctrine[side].classify.datumSpeedKn;
  return world.pictures[side].contacts.filter(c => c.state !== 'dropped').concat(world.pictures[side].surface || []).map(c => {
    const e = c.track ? estimate(c.track) : { x: c.datum.x, y: c.datum.y, course: 0, speed: 0 }, el = c.track ? ellipse(c.track) : { major: c.datum.r0, minor: c.datum.r0, bearingDeg: 0 };
    return { id: c.id, cls: c.cls, label: side === 'blue' ? (c.cls === 'merchant' ? 'MERCHANT' : ES_CLASS_LABEL[c.cls]) : c.cls, state: c.state, x: e.x, y: e.y, major: c.track ? esTrackError(world, c) : el.major, minor: el.minor, ellBrg: el.bearingDeg, course: e.course, speed: e.speed, datum: c.datum ? { x: c.datum.x, y: c.datum.y, r: esDatumRadius(c, world.t, kn) } : null, hint: c.hint, isFalse: c.isFalse, truthId: c.truthId };
  });
}
