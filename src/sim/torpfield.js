// Torpedoes in the plan simulation (pure): launch from a platform, step with the platform clock, hostile targets, a PLACEHOLDER seeker detection curve.
// The seeker curve is either a tabulated acoustic detection curve supplied by the caller (built from the same transmission-loss chain as the sensors) or, when
// none is ready, a generic logistic in range (50 % at seekerRangeM). Targets are the other-side surface ships and submarines; positions inside a step are back-projected along their velocity.
import { launchTorpedo, stepTorpedo } from './torpedo.js';
import { decoyTargets } from './countermeasure.js';

export const MAX_TORPEDOES = 8;
export const SEEKER_RANGE_DEFAULT_M = 1828.8;      // 2 kyd, placeholder
const DEGR = Math.PI / 180;

// PLACEHOLDER seeker sonar for the acoustic mode (an active seeker; generic numbers, not a real weapon): source level and directivity are guesses.
export const SEEKER_SONAR = { f: 15000, B: 2000, DI: 20, SL: 200, tilt: 0 };
export const SEEKER_LIMITS = { f: [1000, 20000], B: [10, 5000], DI: [0, 35], SL: [100, 250], beamH: [10, 180], beamV: [5, 120] };
export const SEEKER_DEFAULT = { ...SEEKER_SONAR, beamH: 60, beamV: 40 };
/** A complete, validated seeker settings object: every field finite and clamped to SEEKER_LIMITS, missing fields from the placeholder defaults. */
export function cleanSeeker(o) { const out = {}; for (const k of Object.keys(SEEKER_LIMITS)) { const [lo, hi] = SEEKER_LIMITS[k], v = o && Number.isFinite(+o[k]) && o[k] !== '' && o[k] !== null ? +o[k] : SEEKER_DEFAULT[k]; out[k] = Math.min(hi, Math.max(lo, v)); } out.tilt = 0; return out; }
export const SEEKER_CURVE_RMAX = 8000, SEEKER_CURVE_DR = 50;   // m: the acoustic detection curve is tabulated to 8 km every 50 m
/** Detection probability from a tabulated curve { dr, pd: number[] } at range r (m): linear interpolation, 0 beyond the table. */
export function curveAt(c, r) { if (!c || !(r >= 0)) return 0; const x = r / c.dr, j = Math.floor(x); if (j >= c.pd.length - 1) return j === c.pd.length - 1 ? c.pd[j] : 0; const w = x - j; return c.pd[j] * (1 - w) + c.pd[j + 1] * w; }
/** Range (m) where the curve first falls below 50 % (0 if it never reaches 50 %). */
export function curveHalfRange(c) { let last = -1; for (let j = 0; j < c.pd.length; j++) { if (c.pd[j] >= 0.5) last = j; else if (last >= 0) break; } return last < 0 ? 0 : (last + 0.5) * c.dr; }
/** sense(tp, tg) for stepTorpedo: the acoustic curve from lookup(tp, tg) when one is ready, otherwise the placeholder logistic curve (50 % at rangeM). */
export const seekerSenseFor = (rangeM, lookup = null) => (tp, tg) => {
  const r = Math.hypot(tg.x - tp.x, tg.y - tp.y), c = lookup ? lookup(tp, tg) : null; if (c) return curveAt(c, r);
  const w = Math.max(1, 0.15 * rangeM); return 1 / (1 + Math.exp((r - rangeM) / w));
};
export const isHostileTarget = (p, side) => (p.kind === 'surface' || p.kind === 'submarine') && p.side !== side && p.side !== 'neutral';
export const torpedoPlatform = (p, side) => ({ id: p.id, x: p.x, y: p.y, z: p.z, vx: p.speed * Math.sin(p.course * DEGR), vy: p.speed * Math.cos(p.course * DEGR), host: isHostileTarget(p, side) });

/** Launch from a platform: returns the new torpedo (id t1, t2...). z: launcher depth if below the surface, else 20 m. */
export function launchFrom(torps, launcher, bearing, t, params = {}) {
  if (torps.filter(q => q.status !== 'hit' && q.status !== 'expired').length >= MAX_TORPEDOES) return { error: `At most ${MAX_TORPEDOES} torpedoes at once.` };
  const n = torps.reduce((m, q) => Math.max(m, +q.id.slice(1) || 0), 0) + 1;
  const sk = cleanSeeker(params.seeker), { seeker, ...rest } = params, tp = launchTorpedo('t' + n, launcher.x, launcher.y, bearing, t, { ...rest, beamH: sk.beamH, beamV: sk.beamV }, launcher.z > 0 ? launcher.z : 20); tp.seeker = sk; tp.side = launcher.side; tp.from = launcher.name || launcher.id; tp.log[0] = { t, ev: `launched from ${tp.from} on ${Math.round(((bearing % 360) + 360) % 360)}` };
  return { torp: tp };
}

/** Advance every torpedo by dt (s). platforms are at the END of the step. Returns { torps, events: [{ t, id, ev }] }. */
export function stepTorpedoes(torps, dt, platforms, opts = {}) {
  const { seed = 1, seekerRangeM = SEEKER_RANGE_DEFAULT_M, lookup = null, decoys = [] } = opts, sense = seekerSenseFor(seekerRangeM, lookup), out = [], events = [];
  for (const tp0 of torps) {
    if (tp0.status === 'hit' || tp0.status === 'expired' || dt <= 0) { out.push(tp0); continue; }
    let tp = tp0; const n0 = tp.log.length, tEnd = tp.t + dt;
    while (tp.t < tEnd - 1e-9 && tp.status !== 'hit' && tp.status !== 'expired') {
      const h = Math.min(1, tEnd - tp.t), back = tEnd - (tp.t + h);
      const tg = platforms.filter(p => isHostileTarget(p, tp.side)).map(p => { const q = torpedoPlatform(p, tp.side); return { id: p.id, x: q.x - q.vx * back, y: q.y - q.vy * back, z: p.z, vx: q.vx, vy: q.vy }; });
      const dk = decoyTargets(decoys, tp.t + h).filter(d => d.side !== tp.side); tp = stepTorpedo(tp, h, tg.concat(dk), sense, seed);
    }
    for (const e of tp.log.slice(n0)) events.push({ t: e.t, id: tp.id, ev: e.ev }); out.push(tp);
  }
  return { torps: out, events };
}
