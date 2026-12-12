// Merchant shipping lanes (v95): a quick way to lay out neutral traffic in the Scenario tab. Pure and DOM-free.
// A lane runs on a heading through a point offset from the area centre (offsetNm to the right of the heading, negative = left). Its ships are
// spaced along the lane about that point; a two-way lane puts every other ship on the reciprocal course, 1 nm to the side (each direction keeps to
// its own side of the lane). Spacing and speed vary a little ship by ship (up to +-15 % and +-1 kn), the same every time for the same lane.
// Every ship is a neutral surface unit of the generic merchant class (sim/dynamics.js) with its course and speed set as its order.
import { NM_M, newPlatform, MAX_PLATFORMS } from './area.js';
import { makeRng, hashSeed } from '../common/rng.js';

const TRF_KN = 0.514444, TRF_DEG = Math.PI / 180;
export const TRAFFIC_LIMITS = { n: [1, 12], spacingNm: [1, 30], speedKn: [0, 20], offsetNm: [-100, 100] };
const trfClamp = (v, [lo, hi], d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

/** Clean lane settings { name, headingDeg, offsetNm, n, spacingNm, speedKn, twoWay }. */
export function cleanLane(o = {}) {
  return {
    name: String(o.name || 'Lane').trim().slice(0, 20) || 'Lane',
    headingDeg: ((trfClamp(o.headingDeg, [-1e6, 1e6], 90) % 360) + 360) % 360,
    offsetNm: trfClamp(o.offsetNm, TRAFFIC_LIMITS.offsetNm, 0),
    n: Math.round(trfClamp(o.n, TRAFFIC_LIMITS.n, 4)),
    spacingNm: trfClamp(o.spacingNm, TRAFFIC_LIMITS.spacingNm, 6),
    speedKn: trfClamp(o.speedKn, TRAFFIC_LIMITS.speedKn, 12),
    twoWay: !!o.twoWay,
  };
}

/**
 * New neutral merchant units for a lane, given the scenario's current units (ids and names are kept unique; stops at the unit limit).
 * Returns { units: [platform], placed (number made), wanted, outside (number starting outside the area box of half-size halfM, if given) }.
 */
export function laneUnits(platforms, lane, halfM = Infinity) {
  const L = cleanLane(lane), h = L.headingDeg * TRF_DEG, ux = Math.sin(h), uy = Math.cos(h), rx = Math.cos(h), ry = -Math.sin(h);
  const ox = L.offsetNm * NM_M * rx, oy = L.offsetNm * NM_M * ry, rng = makeRng(hashSeed(`lane|${L.name}|${L.headingDeg}|${L.offsetNm}`));
  const all = platforms.slice(), units = [], names = new Set(platforms.map(p => p.name));
  let outside = 0;
  for (let k = 0; k < L.n; k++) {
    if (all.length >= MAX_PLATFORMS) break;
    const back = L.twoWay && k % 2 === 1, side = L.twoWay ? (back ? -0.5 : 0.5) : 0;
    const along = (k - (L.n - 1) / 2) * L.spacingNm * NM_M * (1 + 0.3 * (rng.next() - 0.5)), across = side * NM_M;
    const x = Math.round(ox + along * ux + across * rx), y = Math.round(oy + along * uy + across * ry);
    const course = back ? (L.headingDeg + 180) % 360 : L.headingDeg, kn = Math.max(0, Math.min(20, L.speedKn + 2 * (rng.next() - 0.5)));
    const p = newPlatform(all, 'surface');
    let nm = `${L.name} ${k + 1}`, j = 2; while (names.has(nm)) nm = `${L.name} ${k + 1}.${j++}`;
    names.add(nm);
    Object.assign(p, { name: nm, side: 'neutral', cls: 'merchant', x, y, z: 0, course, speed: kn * TRF_KN, order: { course, speed: kn * TRF_KN }, lane: L.name });
    if (Math.abs(x) > halfM || Math.abs(y) > halfM) outside++;
    all.push(p); units.push(p);
  }
  return { units, placed: units.length, wanted: L.n, outside, lane: L };
}
