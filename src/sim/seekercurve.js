// Acoustic seeker detection curves (shared by the live plan view and the headless lab): for a torpedo seeker at some depth and a target (or decoy) at some depth, a table of
// the active probability of detection versus range, built from one radial through the same transmission-loss chain as every other sensor.
// env: { area, fanCfg() -> radial config without platform/sonar, makeConfig(sonar) -> detection config, makePd(sonar) -> pd curve, target, det, noise, reverb }.
import { computeRadial, envHash } from './radials.js';
import { sampleContact } from './detlog.js';
import { azimuthallyUniform } from './radial.js';
import { terrainKey } from './terraingrid.js';
import { noiseLevels } from '../physics/detection.js';
import { SEEKER_DEFAULT, SEEKER_CURVE_RMAX, SEEKER_CURVE_DR, curveHalfRange } from './torpfield.js';
/** Describe the curve needed for torpedo tp (position, depth, seeker settings) against target tg: { key, ts, sk, cfg, zt, zs, brg }. Depths are bucketed (seeker 25 m, target 10 m). */
export function curveSpec(env, tp, tg) {
  const zs = Math.max(5, Math.round(tp.z / 25) * 25), zt = Math.max(5, Math.round((tg.z || 0) / 10) * 10), brg = Math.atan2(tg.x - tp.x, tg.y - tp.y) * 180 / Math.PI, uni = azimuthallyUniform(env.area, tp.x, tp.y);
  const sk = tp.seeker || SEEKER_DEFAULT, sonar = { depth: zs, f: sk.f, beamV: sk.beamV, tilt: 0 }, cfg = { ...env.fanCfg(), platform: { x: tp.x, y: tp.y }, sonar, rmax: SEEKER_CURVE_RMAX, nRadials: 1 };
  const key = [envHash(cfg), terrainKey(env.area.terrain) + JSON.stringify([env.target, env.det, env.noise, env.reverb]), zt, uni ? 'U' : [Math.round(tp.x / 1852), Math.round(tp.y / 1852), Math.round(((brg % 360) + 360) % 360 / 15)].join(',')].join('|');
  return { key: key + '|' + [sk.B, sk.DI, sk.SL, tg.decoy ? 'ts' + tg.ts : ''].join(','), ts: tg.decoy ? tg.ts : env.target.TS, sk, cfg, zt, zs, brg: ((brg % 360) + 360) % 360 };
}
/** Build the curve for a spec (async: runs the radial through opts.run / opts.cache). pos: { x, y } of the seeker when the curve was requested. */
export async function buildCurve(env, sp, pos, opts = {}) {
  const r = await computeRadial(sp.cfg, sp.brg, 'draft', { run: opts.run, cache: opts.cache }), sn = { f: sp.sk.f, B: sp.sk.B, DI: sp.sk.DI, SL: sp.sk.SL };
  const dcfg = { ...env.makeConfig(sn), targetTS: sp.ts }, pd = env.makePd(sn), nl = noiseLevels(dcfg), n = Math.round(SEEKER_CURVE_RMAX / SEEKER_CURVE_DR) + 1, arr = new Array(n);
  for (let j = 0; j < n; j++) arr[j] = sampleContact(r.field, j * SEEKER_CURVE_DR, { zt: sp.zt, area: env.area, platform: { x: pos.x, y: pos.y }, bearing: r.bearing, rmax: SEEKER_CURVE_RMAX, cfg: dcfg, pdCurve: pd, nl }).pd2 || 0;
  const c = { dr: SEEKER_CURVE_DR, pd: arr, zs: sp.zs, zt: sp.zt, f: sp.sk.f, SL: sp.sk.SL }; c.half = curveHalfRange(c); return c;
}
