// Area (the map the plan view shows): geographic origin, size, terrain placed in MAP coordinates, and platforms. DOM-free.
// Local plane: x east, y north, metres, azimuthal-equidistant about (lat0, lon0) (see common/geo.js). Depth z is metres, positive down;
// z < 0 means above the sea surface (aircraft altitude in metres; shown to the user in feet). Speed is m/s internally (shown in knots).
import { toLocal, fromLocal, distanceBearing, normBearing } from '../common/geo.js';
import { tgDepthAt, tgIsLand } from './terraingrid.js';
export const NM_M = 1852;
export const DEFAULT_AREA = {
  lat0: 35, lon0: -40,                 // centre of the area (illustrative mid-Atlantic point; no real data attached)
  sizeM: 120 * NM_M,                   // width = height (square), 120 nm
  terrain: {
    type: 'flat',                      // flat | slope | shelf | seamount | grid (imported seabed: terrain.grid, see sim/terraingrid.js; absent = flat)
    depth: 3000,                       // flat depth / deep end of a slope / base depth of a seamount (m)
    shallowDepth: 200,                 // shallow end of a slope or shelf (m)
    bearing: 90,                       // slope: direction toward the DEEP end, degrees true
    start: -10 * NM_M, end: 10 * NM_M, // slope: distances along that bearing from the area centre where shallow ends / deep begins (m)
    smX: 0, smY: 0, smHeight: 2000, smWidth: 3 * NM_M,   // seamount: centre (m east/north of the area centre), height, Gaussian std dev (m)
  },
  features: [],                        // map-placed fronts and eddies (sim/oceanfeatures.js), at most 4
  mapAreas: [],                        // v79: the user's map areas (exercise, danger, submarine areas) in lat/lon, data/mapfeatures.js
  geo: null,                           // real-world anchor { lat, lon } of the area centre (scenario v10); null = lat0/lon0 are illustrative only.
                                       // When set, lat0/lon0 equal it (the map plane is about the real point) and the map shows latitude/longitude.
  oceanSource: null,                   // provenance of an imported ocean profile (ui/ncimport.js), null = preset or hand-edited water
  oceanGrid: null,                     // imported gridded T/S (sim/oceangrid.js, optional since v60, no version change); null = the one ocean profile everywhere
};
export const PLATFORM_KINDS = ['surface', 'submarine', 'helicopter', 'fixedwing', 'buoy'];
export const SIDES = ['blue', 'red', 'neutral'];
export const DEFAULT_PLATFORMS = [
  { id: 'own', name: 'Blue frigate', side: 'blue', kind: 'surface', cls: 'frigate', x: 0, y: 0, z: 0, course: 0, speed: 10 * NM_M / 3600, sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 } },
  { id: 'tgt1', name: 'Red submarine', side: 'red', kind: 'submarine', cls: 'submarineDiesel', x: 15 * NM_M, y: 10 * NM_M, z: 150, course: 270, speed: 5 * NM_M / 3600 },
];
// Default sensor unit (its sonar drives the Section view and the coverage overlay) and target unit (the Section looks toward it). No unit is special:
// both are plain choices stored in state.sensorId / state.targetId (scenario v9).
export const DEFAULT_ROLES = { sensorId: 'own', targetId: 'tgt1' };

// Water depth (m) at map position (x, y) for the area's parametric terrain. Same shapes as the 2-D radial engine, but placed on the map.
export function terrainDepth(area, x, y) {
  const T = area.terrain;
  let v = T.depth;
  if (T.type === 'slope' || T.type === 'shelf') {
    const b = T.bearing * Math.PI / 180, s = x * Math.sin(b) + y * Math.cos(b);
    const t = Math.min(1, Math.max(0, (s - T.start) / Math.max(1, T.end - T.start)));
    v = T.shallowDepth + (T.depth - T.shallowDepth) * t;
  } else if (T.type === 'grid' && T.grid) {
    const g = tgDepthAt(T.grid, x, y);
    v = g > 0 ? g : 0;
  } else if (T.type === 'seamount') {
    const d2 = (x - T.smX) ** 2 + (y - T.smY) ** 2;
    v = T.depth - T.smHeight * Math.exp(-0.5 * d2 / (T.smWidth * T.smWidth));
  }
  return Math.max(5, v);
}
// True on land: only a gridded seabed has land (its nearest node is land); parametric terrains are all water.
export const terrainIsLand = (area, x, y) => !!(area.terrain.type === 'grid' && area.terrain.grid && tgIsLand(area.terrain.grid, x, y));
export const latLonOf = (area, p) => fromLocal(area.lat0, area.lon0, p.x, p.y);
export const localOf = (area, lat, lon) => toLocal(area.lat0, area.lon0, lat, lon);
export const inArea = (area, x, y) => Math.abs(x) <= area.sizeM / 2 && Math.abs(y) <= area.sizeM / 2;
// Great-circle range (m) and true bearing (deg) from platform a to platform b (exact, unlike plane distance away from the origin).
export function pairRangeBearing(area, a, b) {
  const A = latLonOf(area, a), B = latLonOf(area, b), r = distanceBearing(A.lat, A.lon, B.lat, B.lon);
  return { range: r.dist, bearing: r.bearing, back: r.backBearing };
}
// Platform position after dt seconds on its course and speed (plane geometry; fine for the short steps a simulation clock uses).
export function advance(p, dt) {
  const c = p.course * Math.PI / 180;
  return { ...p, x: p.x + p.speed * dt * Math.sin(c), y: p.y + p.speed * dt * Math.cos(c) };
}
// Is the platform physically sensible for its kind and the local water depth?
export function platformProblems(area, p) {
  const out = [], water = terrainDepth(area, p.x, p.y);
  if ((p.kind === 'helicopter' || p.kind === 'fixedwing') && p.z >= 0) out.push('aircraft must be above the surface (z < 0)');
  if ((p.kind === 'submarine' || p.kind === 'buoy') && p.z < 0) out.push('submarine/buoy must be below the surface');
  if (p.kind !== 'helicopter' && p.kind !== 'fixedwing' && terrainIsLand(area, p.x, p.y)) out.push('on land (gridded seabed)');
  else if (p.z > water) out.push(`deeper (${p.z.toFixed(0)} m) than the seabed here (${water.toFixed(0)} m)`);
  if (!inArea(area, p.x, p.y)) out.push('outside the area');
  return out;
}

// ---- platform list editing (pure; the UI calls these) ----
export const MAX_PLATFORMS = 64, FT_M = 0.3048;
// Typical depth (m, positive down) or altitude (negative = above the surface) when a platform changes kind.
export const defaultZ = kind => ({ surface: 0, submarine: 100, buoy: 50, helicopter: -150, fixedwing: -1500 }[kind] ?? 0);
export const KIND_LABEL = { surface: 'Surface ship', submarine: 'Submarine', helicopter: 'Helicopter', fixedwing: 'Fixed-wing aircraft', buoy: 'Sonobuoy' };
// A new neutral, stationary platform near the area centre with an unused id and name.
export function newPlatform(platforms, kind = 'surface') {
  const ids = new Set(platforms.map(p => p.id)); let n = platforms.length + 1; while (ids.has('p' + n)) n++;
  const k = platforms.length, ang = k * 0.9;
  return { id: 'p' + n, name: `${KIND_LABEL[kind] || 'Platform'} ${n}`, side: 'neutral', kind, x: Math.round(5 * NM_M * Math.sin(ang)), y: Math.round(5 * NM_M * Math.cos(ang)), z: defaultZ(kind), course: 0, speed: 0 };
}
// Any unit can be removed as long as one unit is left (the sensor and target choices are repaired by sim/sensors.js resolveRoles).
export const canRemove = (platforms, i) => i >= 0 && i < platforms.length && platforms.length > 1;
// Move unit i one place up (dir -1) or down (+1) in the list; returns the new index (unchanged at either end).
export function moveUnit(platforms, i, dir) { const j = i + dir; if (i < 0 || i >= platforms.length || j < 0 || j >= platforms.length) return i; const [p] = platforms.splice(i, 1); platforms.splice(j, 0, p); return j; }
export const canAdd = platforms => platforms.length < MAX_PLATFORMS;
// Change a platform's kind; z is reset to that kind's typical value (aircraft above the surface, submarines and buoys below it).
export const withKind = (p, kind) => ({ ...p, kind, z: defaultZ(kind) });
