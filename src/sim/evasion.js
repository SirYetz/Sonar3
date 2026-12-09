// Evasion rules (pure, swappable). A rule is { name, kn, offDeg, legSec, auto }: name 'none' (do nothing), 'turn' (steady turn away) or 'zigzag' (turn away, switching
// side every legSec); kn is the speed to run at (knots, never slows a faster ship); offDeg the angle off the torpedo's direct-away bearing; auto drops a decoy when the
// torpedo homing on the ship is inside AUTO_DECOY_RANGE_M (at most one per ship per AUTO_DECOY_GAP_S). GENERIC PLACEHOLDER tactics, not real doctrine.
import { evasionOrder } from './countermeasure.js';
// v72 adds 'toward' (turn to put the torpedo fine on the bow, offDeg off it: closes fast, so the seeker has less time and a wider angle to turn) and
// 'sprintDrift' (alternate legSec at kn away from the torpedo with legSec drifting at driftKn: less self-noise for a passive seeker, at the cost of
// distance). Generic tactics for experiment, not doctrine.
export const EVASION_RULES = ['none', 'turn', 'zigzag', 'toward', 'sprintDrift'];
export const EVASION_LABELS = { none: 'no evasion', turn: 'steady turn away', zigzag: 'zig-zag away', toward: 'turn toward', sprintDrift: 'sprint and drift' };
export const EVASION_DEFAULT = { name: 'none', kn: 25, offDeg: 45, legSec: 60, driftKn: 5, auto: false };
export const EVASION_LIMITS = { kn: [1, 60], offDeg: [10, 90], legSec: [10, 600], driftKn: [0, 15] };
export const AUTO_DECOY_RANGE_M = 3000, AUTO_DECOY_GAP_S = 120, EVASION_REORDER_S = 10;
const KN = 1852 / 3600;
export function cleanEvasion(o) {
  const out = { name: o && EVASION_RULES.includes(o.name) ? o.name : EVASION_DEFAULT.name, auto: !!(o && o.auto) };
  for (const k of Object.keys(EVASION_LIMITS)) { const [lo, hi] = EVASION_LIMITS[k], v = o && o[k] !== '' && o[k] !== null && Number.isFinite(+o[k]) ? +o[k] : EVASION_DEFAULT[k]; out[k] = Math.min(hi, Math.max(lo, v)); }
  return out;
}
/** The order a rule gives a ship that torpedo q is homing on, at time t. rec is the ship's evasion record ({ t0 } of its first order) or undefined. Returns { course, speed } (m/s) or null. */
export function ruleOrder(rule, pl, q, rec, t) {
  if (rule.name === 'none') return null;
  if (rule.name === 'toward') {                                          // bow towards the torpedo, offDeg off it (on the side the ship already favours)
    const to = Math.atan2(q.x - pl.x, q.y - pl.y) * 180 / Math.PI, rel = ((((pl.course || 0) - to) % 360) + 540) % 360 - 180, sg = rel >= 0 ? 1 : -1;
    return { course: (((to + sg * rule.offDeg) % 360) + 360) % 360, speed: rule.kn * KN };
  }
  if (rule.name === 'sprintDrift') {                                     // away from the torpedo, alternating sprint and drift legs from the first order
    const leg = Math.floor((t - (rec ? rec.t0 : t)) / rule.legSec), o = evasionOrder(pl, q, { speed: rule.kn * KN, offDeg: rule.offDeg });
    return { course: o.course, speed: (leg % 2 === 0 ? rule.kn : rule.driftKn) * KN };
  }
  let side = 0;                                                         // 0: nearer side (steady turn)
  if (rule.name === 'zigzag') { const leg = Math.floor((t - (rec ? rec.t0 : t)) / rule.legSec); side = leg % 2 === 0 ? 1 : -1; }
  const o = evasionOrder(pl, q, { speed: rule.kn * KN, offDeg: rule.offDeg });
  if (side === 0) return o;
  const away = Math.atan2(pl.x - q.x, pl.y - q.y) * 180 / Math.PI;       // direct-away bearing from the torpedo
  return { course: (((away + side * rule.offDeg) % 360) + 360) % 360, speed: o.speed };
}
/** Apply a rule for one moment. ctx: { rule, platforms, torps, decoys, evading, t, deploy(platform, auto) -> bool, events (array to push { t, id, ev }) }. Mutates platforms and evading. */
export function applyEvasion(ctx) {
  const { rule, platforms, torps, decoys, evading, t, deploy, events } = ctx; if (!rule || rule.name === 'none') return;
  for (const q of torps) {
    if (q.status !== 'homing') continue; const pl = platforms.find(p => p.id === q.targetId); if (!pl || pl.side === q.side) continue;
    const rec = evading[pl.id];
    if (!rec || t - rec.t >= EVASION_REORDER_S) {
      const o = ruleOrder(rule, pl, q, rec, t);
      if (o) { if (pl.cls) pl.order = { ...(pl.order || {}), course: o.course, speed: o.speed }; else { pl.course = o.course; pl.speed = o.speed; } pl.waypoints = [];   /* a platform with a class turns and accelerates realistically (sim/dynamics.js) */ evading[pl.id] = { t, t0: rec ? rec.t0 : t, torp: q.id }; if (!rec) events.push({ t, id: pl.name, ev: `evading ${q.id}: course ${Math.round(o.course)}, ${Math.round(o.speed / KN)} kn` }); }
    }
    if (rule.auto && Math.hypot(pl.x - q.x, pl.y - q.y) < AUTO_DECOY_RANGE_M && !decoys.some(d => d.fromId === pl.id && t - d.t0 < AUTO_DECOY_GAP_S)) deploy(pl, true);
  }
}
