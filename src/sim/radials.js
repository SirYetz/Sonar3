// Radial fan runner for the 2.5-D workspace: plan the radials, avoid recomputation (cache), run them through any async job runner
// (a Web Worker pool in the app, a synchronous function in Node tests), progressively from draft to standard quality. DOM-free.
import { computeFieldJob } from '../physics/job.js';
import { azimuthallyUniform, radialBathy, radialSignature, radialWater } from './radial.js';
import { activeFeatures, featuresKey } from './oceanfeatures.js';
import { activeOceanGrid } from './oceangrid.js';
import { terrainKey } from './terraingrid.js';
export const FAN_QUALITY = { draft: { nRays: 600, nr: 300, nz: 150 }, standard: { nRays: 1500, nr: 500, nz: 220 }, fine: { nRays: 3200, nr: 800, nz: 320 } };
export const syncRunner = params => Promise.resolve(computeFieldJob(params));

const hashStr = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };
// Everything that changes a radial's physics except its bearing/terrain slice.
export function envHash(cfg) {
  const { ocean, bathyBase, rangeDep, sonar, windMS, rmax } = cfg, { depth, f, beamV, tilt } = sonar, rv = cfg.reverb && cfg.reverb.enabled ? { ...cfg.reverb, DTrev: 0 } : null;   // the reverb detection threshold is applied later, not in the field
  const bb = { ...bathyBase }; delete bb.profile;
  const fk = cfg.area ? featuresKey(cfg.area) : '';   // map fronts/eddies (their waters are offsets of the main ocean); '' keeps the old key
  return hashStr(JSON.stringify(fk ? [ocean, bb, rangeDep, depth, f, beamV, tilt, windMS, rmax, cfg.shadowFloor ?? 30, rv, fk] : [ocean, bb, rangeDep, depth, f, beamV, tilt, windMS, rmax, cfg.shadowFloor ?? 30, rv]));
}
// Key part for the terrain when one radial serves every bearing (flat, or a seamount centred on the platform): the terrain itself must be in the key,
// because envHash covers only the seabed type settings, not the map terrain (found in review 2026-11-19: changing the flat depth reused the old field).
// Map features are included too (only an eddy centred on the platform can be part of a uniform fan; its position relative to the platform matters).
export const uniformTerrainKey = (area, platform) => 'U' + hashStr(terrainKey(area.terrain) + (activeFeatures(area).length ? featuresKey(area) + JSON.stringify(platform ? [platform.x, platform.y] : null) : ''));
// The radials to compute: one (flagged uniform) when the terrain looks the same on every bearing, otherwise nRadials evenly spaced.
export function planFan(cfg) {
  const { area, platform, nRadials = 72 } = cfg;
  const uniform = azimuthallyUniform(area, platform.x, platform.y, cfg.rmax);
  const bearings = uniform ? [0] : Array.from({ length: nRadials }, (_, k) => k * 360 / nRadials);
  return { uniform, bearings, nOut: nRadials };
}
// LRU cache bounded by entry count and (estimated) bytes: a standard-quality radial field is about 0.9 MB, so 72 of them are about 65 MB.
export class RadialCache {
  constructor(maxEntries = 4000, maxBytes = 400e6) { this.m = new Map(); this.max = maxEntries; this.maxBytes = maxBytes; this.bytes = 0; }
  static size(v) { return v && v.TL ? v.TL.byteLength + (v.TLb ? v.TLb.byteLength : 0) : 1000; }
  get(k) { const e = this.m.get(k); if (e !== undefined) { this.m.delete(k); this.m.set(k, e); return e.v; } return undefined; }   // refresh recency
  set(k, v) {
    const old = this.m.get(k); if (old) this.bytes -= old.n;
    const n = RadialCache.size(v); this.m.set(k, { v, n }); this.bytes += n;
    while ((this.m.size > this.max || this.bytes > this.maxBytes) && this.m.size > 1) { const f = this.m.keys().next().value, e = this.m.get(f); this.bytes -= e.n; this.m.delete(f); }
  }
  get size() { return this.m.size; }
  clear() { this.m.clear(); this.bytes = 0; }
}
// Range dependence of a radial: map fronts/eddies (area.features) when the area has any - they take precedence over the old section-only rangeDep,
// which is then ignored (null when no feature reaches this radial) - otherwise the old rangeDep, applied the same on every bearing, as before.
export function radialRangeDepFor(cfg, bearing) {
  const { area, platform, ocean, rangeDep, rmax } = cfg;
  if (area && (activeFeatures(area).length || activeOceanGrid(area))) return radialWater(area, ocean, platform.x, platform.y, bearing, rmax);
  return rangeDep && rangeDep.enabled ? rangeDep : null;
}
export function fanJobParams(cfg, bearing, quality) {
  const { area, platform, ocean, bathyBase, sonar, windMS, rmax } = cfg;
  return { ocean, bathy: radialBathy(area, bathyBase, platform.x, platform.y, bearing, rmax), rmax, fHz: sonar.f, windMS, zs: sonar.depth, q: FAN_QUALITY[quality], beamV: sonar.beamV, tilt: sonar.tilt, shadowFloor: cfg.shadowFloor ?? 30, rays: false, rangeDep: radialRangeDepFor(cfg, bearing), rv: cfg.reverb && cfg.reverb.enabled ? cfg.reverb : null };
}
/**
 * Compute a fan at one quality. cfg: { area, platform:{x,y}, ocean, bathyBase, rangeDep, sonar:{depth,f,beamV,tilt}, windMS, rmax, nRadials, shadowFloor }.
 * opts: { run (async job runner), cache, maxInFlight (default 4), reduce(field) (applied before caching, default identity), isCancelled() }.
 * Returns { quality, uniform, bearings, radials: [{bearing, result}] (length nRadials, shared objects when uniform), computed, cached, cancelled }.
 */
export async function computeFan(cfg, quality, opts = {}) {
  const run = opts.run || syncRunner, cache = opts.cache || new RadialCache(), reduce = opts.reduce || (f => f), maxInFlight = opts.maxInFlight || 4;
  const plan = planFan(cfg), eh = envHash(cfg), out = new Array(plan.bearings.length);
  let computed = 0, cached = 0, cancelled = false, next = 0;
  const key = b => [quality, eh, plan.uniform ? uniformTerrainKey(cfg.area, cfg.platform) : b.toFixed(4), plan.uniform ? '' : radialSignature(cfg.area, cfg.platform.x, cfg.platform.y, b, cfg.rmax)].join('|');
  const todo = [];
  plan.bearings.forEach((b, i) => { const k = key(b), hit = cache.get(k); if (hit !== undefined) { out[i] = hit; cached++; } else todo.push({ i, b, k }); });
  async function worker() {
    while (next < todo.length) {
      if (opts.isCancelled && opts.isCancelled()) { cancelled = true; return; }
       const t = todo[next++], res = await run(fanJobParams(cfg, t.b, quality));  const v = reduce(res.field, t.b);
      cache.set(t.k, v); out[t.i] = v; computed++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(maxInFlight, todo.length) }, worker));
  const radials = Array.from({ length: plan.nOut }, (_, k) => {
    const b = k * 360 / plan.nOut;
    return { bearing: b, result: plan.uniform ? out[0] : out[Math.round(k * plan.bearings.length / plan.nOut)] };
  });
  return { quality, uniform: plan.uniform, bearings: plan.bearings, radials, computed, cached, cancelled };
}
// Draft first, then refine: onStage(fanResult) after each quality level (stops early when cancelled). Returns the last fan.
export async function computeFanProgressive(cfg, opts = {}, stages = ['draft', 'standard'], onStage = () => {}) {
  let last = null;
  for (const q of stages) { last = await computeFan(cfg, q, opts); onStage(last); if (last.cancelled) break; }
  return last;
}

// One radial at an arbitrary bearing (for the detection-over-time log). The bearing is rounded to 0.1 deg so near-identical bearings share the cache.
export async function computeRadial(cfg, bearing, quality, opts = {}) {
  const run = opts.run || syncRunner, cache = opts.cache, b = Math.round(((bearing % 360) + 360) % 360 * 10) / 10, uni = azimuthallyUniform(cfg.area, cfg.platform.x, cfg.platform.y, cfg.rmax);
  const key = [quality, envHash(cfg), uni ? uniformTerrainKey(cfg.area, cfg.platform) : b.toFixed(1), uni ? '' : radialSignature(cfg.area, cfg.platform.x, cfg.platform.y, b, cfg.rmax)].join('|');
  const hit = cache && cache.get(key); if (hit !== undefined) return { field: hit, bearing: b, cached: true };
  const res = await run(fanJobParams(cfg, uni ? 0 : b, quality)); if (cache) cache.set(key, res.field);
  return { field: res.field, bearing: b, cached: false };
}
