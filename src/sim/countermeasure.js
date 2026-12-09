// Countermeasures and evasion (pure). GENERIC PLACEHOLDERS: nothing here describes a real decoy or a real evasion doctrine.
// A decoy is a stationary acoustic source left at the point of deployment for a limited life. To the torpedo seeker it is another echo-giving target with its own
// target strength (a placeholder number, louder than a hull); the seeker cannot tell it from a ship. Evasion: a platform that a torpedo is homing on turns away and speeds up.
export const DECOY_DEFAULTS = { TS: 30, life: 600, maxActive: 6 };   // dB equivalent target strength, s of life, decoys at once (all platforms together)
export const DECOY_LIMITS = { TS: [0, 60], life: [30, 3600] };
const CMDEG = Math.PI / 180, cmNorm360 = a => ((a % 360) + 360) % 360, cmWrap180 = a => ((a + 540) % 360) - 180;
const cmClamp = (v, [lo, hi], d) => Math.min(hi, Math.max(lo, Number.isFinite(+v) && v !== '' && v !== null ? +v : d));
export const cleanDecoy = o => ({ TS: cmClamp(o && o.TS, DECOY_LIMITS.TS, DECOY_DEFAULTS.TS), life: cmClamp(o && o.life, DECOY_LIMITS.life, DECOY_DEFAULTS.life) });
/** Deploy a decoy from a platform at time t. Returns { decoy } or { error }. Ids are d1, d2, ... (never reused within a list's lifetime). */
export function deployDecoy(decoys, platform, t, params = {}) {
  const live = decoys.filter(d => t < d.t0 + d.life); if (live.length >= DECOY_DEFAULTS.maxActive) return { error: `At most ${DECOY_DEFAULTS.maxActive} decoys at once.` };
  const n = decoys.reduce((m, d) => Math.max(m, +d.id.slice(1) || 0), 0) + 1, c = cleanDecoy(params);
  return { decoy: { id: 'd' + n, x: platform.x, y: platform.y, z: Math.max(5, platform.z || 0), side: platform.side, from: platform.name || platform.id, fromId: platform.id, t0: t, TS: c.TS, life: c.life } };
}
export const decoyActive = (d, t) => t >= d.t0 && t < d.t0 + d.life;
/** The decoys that are live at time t, as seeker targets: [{ id, x, y, z, decoy: true, ts, side }]. */
export const decoyTargets = (decoys, t) => decoys.filter(d => decoyActive(d, t)).map(d => ({ id: d.id, x: d.x, y: d.y, z: d.z, decoy: true, ts: d.TS, side: d.side }));
/** Evasion order for a target being homed on by a torpedo: steer to put the torpedo about `offDeg` off the tail (on the side that needs the smaller turn) and run at
 *  least `speed` (m/s). Returns { course, speed }. */
export function evasionOrder(target, torp, { speed = 12.9, offDeg = 45 } = {}) {
  const away = cmNorm360(Math.atan2(target.x - torp.x, target.y - torp.y) / CMDEG), cur = target.course ?? away, side = cmWrap180(cur - away) >= 0 ? 1 : -1;
  return { course: cmNorm360(away + side * offDeg), speed: Math.max(target.speed || 0, speed) };
}
