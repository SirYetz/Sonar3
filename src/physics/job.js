import { buildEnvironment } from './environment.js';
import { traceDisplayRays } from './raytrace.js';
import { computeTLGen } from './tl.js';
import { computeReverb } from './reverb.js';

// One self-contained field computation. Runs unchanged in a Web Worker, in Node, or on the main thread.
// p: { ocean, bathy, rmax, fHz, windMS, zs, q:{nRays,nr,nz}, beamV, tilt, shadowFloor, rays:boolean, nRays, maxAngle }
export function computeFieldJob(p) {
  const g = computeFieldJobGen(p); let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}
/** v68: computeFieldJob as a generator (yields progress 0-1 every few dozen rays) for main-thread callers that must stay responsive. */
export function* computeFieldJobGen(p) {
  const env = buildEnvironment({ ocean: p.ocean, bathy: p.bathy, rmax: p.rmax, fHz: p.fHz, windMS: p.windMS, rangeDep: p.rangeDep });
  const field = yield* computeTLGen(env, { rmax: p.rmax, zs: p.zs, fHz: p.fHz, windMS: p.windMS, ...p.q, maxAngleDeg: 80, beamWidthDeg: p.beamV, tiltDeg: p.tilt, zmax: env.maxDepth, shadowFloorDB: p.shadowFloor });
  delete field.I; delete field.Ib; // intensity grids are not needed after TL is formed
  // Reverberation level relative to source level 0 dB (add the source level later): needs the environment, so it is formed here, next to the TL field. p.rv = reverb settings or null.
  if (p.rv && p.rv.enabled) { field.rev = computeReverb(env, field, { sourceLevel: 0, zs: p.zs }, p.rv); const a = field.rev.RL; for (let j = 0; j < a.length; j++) if (!(a[j] > -400)) a[j] = -400; }   // empty bins are already -400 (reverb.js); this also catches NaN so interpolation stays finite
  const rays = p.rays ? traceDisplayRays(env, { rmax: p.rmax, zs: p.zs, fHz: p.fHz, windMS: p.windMS, nRays: p.nRays, maxAngleDeg: p.maxAngle }) : null;
  return { field, rays };
}
