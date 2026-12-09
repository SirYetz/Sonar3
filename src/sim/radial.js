// Radial extraction for the 2.5-D workspace: turn the map terrain into the 2-D range-depth slice along a great-circle radial.
import { destination } from '../common/geo.js';
import { terrainDepth, latLonOf, localOf } from './area.js';
import { featuresUniformAbout, radialRangeDep, activeFeatures } from './oceanfeatures.js';
import { activeOceanGrid } from './oceangrid.js';
export const RADIAL_STEP_M = 100;
// Water depth (m) at range 0, step, 2*step, ... rmax along the bearing from map point (x0, y0).
export function terrainProfile(area, x0, y0, bearingDeg, rmax, step = RADIAL_STEP_M) {
  const o = latLonOf(area, { x: x0, y: y0 }), n = Math.ceil(rmax / step) + 2, d = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const q = k === 0 ? { lat: o.lat, lon: o.lon } : destination(o.lat, o.lon, bearingDeg, k * step), l = localOf(area, q.lat, q.lon);
    d[k] = terrainDepth(area, l.x, l.y);
  }
  return d;
}
// Bathymetry parameters for the 2-D engine: the user's bottom settings (type, extra loss, ...) with the sampled radial profile.
export function radialBathy(area, baseBathy, x0, y0, bearingDeg, rmax) {
  const prof = terrainProfile(area, x0, y0, bearingDeg, rmax);
  let mx = 0; for (const v of prof) if (v > mx) mx = v;
  return { ...baseBathy, type: 'sampled', profile: Array.from(prof, v => Math.round(v * 10) / 10), profileStep: RADIAL_STEP_M, depth: mx };
}
// True when the terrain AND the water seen from (x0, y0) are the same on every bearing, so one radial can serve all (exact for flat terrain and for a
// seamount centred on the platform; deliberately conservative otherwise). Map fronts/eddies (area.features): false when any reaches weight 1e-3
// within rmax of the point, except eddies centred on it (oceanfeatures.js featuresUniformAbout). rmax omitted = infinite (conservative).
export function azimuthallyUniform(area, x0, y0, rmax) {
  if (!featuresUniformAbout(area, x0, y0, rmax)) return false;
  const T = area.terrain;
  if (T.type === 'flat') return true;
  if (T.type === 'seamount') return Math.hypot(x0 - T.smX, y0 - T.smY) < 1;
  return false;
}
// Cache key for a radial's terrain slice: the same 100 m profile the engine uses (radialBathy), depths rounded to 1 m, so tiny platform moves that leave
// the slice unchanged reuse the result. (Sampling every 500 m here let a sharp shelf break move by up to 400 m without changing the key: review 2026-11-19.)
export function radialSignature(area, x0, y0, bearingDeg, rmax) {
  const prof = terrainProfile(area, x0, y0, bearingDeg, rmax, RADIAL_STEP_M); let h = 2166136261;
  for (const v of prof) { h ^= Math.round(v); h = Math.imul(h, 16777619) >>> 0; }
  // Map fronts/eddies: the radial's weight samples (rounded to 1e-3, exactly what the engine gets) and which features they belong to. The feature
  // waters themselves depend on the features and the main ocean, which envHash covers. No features: the key is unchanged from before.
  if (activeFeatures(area).length || activeOceanGrid(area)) {
    const rd = radialRangeDep(area, x0, y0, bearingDeg, rmax);
    const s = rd ? rd.ids.join(',') + ':' + rd.step + ':' + rd.w.map(r => r.join(',')).join(';') : 'none';
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  }
  return h.toString(16);
}
// The water along a radial for the 2-D engine: the map fronts/eddies as a 'sampled' rangeDep (null when none reaches the radial).
export const radialWater = (area, ocean, x0, y0, bearingDeg, rmax) => radialRangeDep(area, x0, y0, bearingDeg, rmax, undefined, ocean);
