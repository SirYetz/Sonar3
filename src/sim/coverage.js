// Force coverage map (briefing picture): at every map point, the probability that AT LEAST ONE sensor of the force detects a target of the
// current Target settings at the current target depth, P = 1 - prod(1 - Pi), then three bands: red = not detectable, yellow = possible, green = probable.
// Each sensor gets its own draft radial fan (its own position, depth, frequency, source level); radials are shared through the cache where the
// terrain looks identical (flat water: one radial serves every buoy with the same sonar). Independence between sensors is ASSUMED (no common-mode
// fading, no correlation of the target's fluctuation) - optimistic when many sensors hear the same convergence zone.
import { computeFan } from './radials.js';
import { planField } from './planfield.js';
import { terrainDepth } from './area.js';
import { noiseLevels } from '../physics/detection.js';

export const COVER_DEFAULTS = { possible: 0.10, probable: 0.50, mode: 'either' };
export const RED = 0, YELLOW = 1, GREEN = 2, NOGO = 3;
export const combinePd = ps => 1 - ps.reduce((a, p) => a * (1 - Math.min(1, Math.max(0, p || 0))), 1);
export const bandOf = (p, possible, probable) => (p >= probable ? GREEN : p >= possible ? YELLOW : RED);
// One sensor's PD at a point under a mode: passive, active, or either (independent chances of the two modes).
export const modePd = (v, mode) => (mode === 'passive' ? v.pd1 : mode === 'active' ? v.pd2 : 1 - (1 - v.pd1) * (1 - v.pd2));

// Combine maps of the same grid taken at different times (sensors moving): how = 'any' -> chance of at least one detection, 1 - prod(1 - Pk), treating the
// looks as independent (optimistic: a target sitting in one place is seen again and again under almost the same conditions); 'best' -> the best single moment, max(Pk)
// (a floor on the true value). The truth lies between the two. Thresholds and no-go cells come from the first map.
export function combineOverTime(maps, how = 'any') {
  const first = maps[0], pd = new Float32Array(first.pd.length);
  for (let i = 0; i < pd.length; i++) { if (first.band[i] === NOGO) continue; if (how === 'best') { let m = 0; for (const r of maps) if (r.pd[i] > m) m = r.pd[i]; pd[i] = m; } else { let q = 1; for (const r of maps) q *= 1 - Math.min(1, Math.max(0, r.pd[i])); pd[i] = 1 - q; } }
  return rebandMap({ ...first, pd, how, nTimes: maps.length }, first.possible, first.probable);
}
// Coverage inside a rectangle box {x0, y0, x1, y1} (map metres, any corner order): fractions of the cells whose centre lies inside, NOGO excluded.
export function boxStats(res, box) {
  const xa = Math.min(box.x0, box.x1), xb = Math.max(box.x0, box.x1), ya = Math.min(box.y0, box.y1), yb = Math.max(box.y0, box.y1), c = [0, 0, 0, 0]; let sum = 0, cells = 0;
  for (let iy = 0; iy < res.n; iy++) { const y = -res.half + (iy + 0.5) * res.cell; if (y < ya || y > yb) continue;
    for (let ix = 0; ix < res.n; ix++) { const x = -res.half + (ix + 0.5) * res.cell; if (x < xa || x > xb) continue; const q = iy * res.n + ix; cells++; c[res.band[q]]++; if (res.band[q] !== NOGO) sum += res.pd[q]; } }
  const valid = c[RED] + c[YELLOW] + c[GREEN];
  return { cells, validCells: valid, nogoCells: c[NOGO], red: valid ? c[RED] / valid : 0, yellow: valid ? c[YELLOW] / valid : 0, green: valid ? c[GREEN] / valid : 0, meanPd: valid ? sum / valid : 0, areaNm2: cells * (res.cell / 1852) ** 2 };
}
// Re-band a finished map with new thresholds (no recomputation: the stored PD does not depend on them). Returns a new result; NOGO cells stay NOGO.
export function rebandMap(res, possible, probable) {
  const band = new Uint8Array(res.band.length), c = [0, 0, 0, 0];
  for (let i = 0; i < band.length; i++) { band[i] = res.band[i] === NOGO ? NOGO : bandOf(res.pd[i], possible, probable); c[band[i]]++; }
  const valid = c[RED] + c[YELLOW] + c[GREEN] || 1;
  return { ...res, band, possible, probable, stats: { red: c[RED] / valid, yellow: c[YELLOW] / valid, green: c[GREEN] / valid, possibleOrBetter: (c[YELLOW] + c[GREEN]) / valid, validCells: valid, nogoCells: c[NOGO] } };
}
/**
 * sensors: [{id, name, platform:{x,y}, sonar}]. o: { area, ocean, bathyBase, rangeDep, reverb, windMS, rmax, zt, nRadials, detCfg(sonar), pdOf(sonar),
 *   run, cache, maxInFlight, mode, n (cells per side), possible, probable, isCancelled(), onProgress(done, total) }.
 * Returns { n, half, cell, pd (Float32 n*n, row 0 = south), band (Uint8: RED/YELLOW/GREEN/NOGO), stats, perSensor, cancelled }.
 */
export async function coverageMap(sensors, o) {
  const n = o.n || 101, half = o.area.sizeM / 2, cell = 2 * half / n, mode = o.mode || COVER_DEFAULTS.mode, lo = o.possible ?? COVER_DEFAULTS.possible, hi = o.probable ?? COVER_DEFAULTS.probable;
  const fields = []; let done = 0;
  for (const s of sensors) {
    if (o.isCancelled && o.isCancelled()) return { cancelled: true };
    const sn = s.sonar, cfg = { area: o.area, platform: { x: s.platform.x, y: s.platform.y }, ocean: o.ocean, bathyBase: o.bathyBase, rangeDep: o.rangeDep, reverb: o.reverb,
      sonar: { depth: sn.depth, f: sn.f, beamV: sn.beamV, tilt: sn.tilt }, windMS: o.windMS, rmax: o.rmax, nRadials: o.nRadials || 24, shadowFloor: o.shadowFloor ?? 30 };
    const fan = await computeFan(cfg, 'draft', { run: o.run, cache: o.cache, maxInFlight: o.maxInFlight || 4, isCancelled: o.isCancelled });
    if (fan.cancelled) return { cancelled: true };
    const dcfg = o.detCfg(sn), pdCurve = o.pdOf(sn), nl = noiseLevels(dcfg);
    fields.push({ s, F: planField(fan, { zt: o.zt, area: o.area, platform: cfg.platform, rmax: o.rmax, cfg: dcfg, pdCurve, nl, n: 3 }) });
    if (o.onProgress) o.onProgress(++done, sensors.length);
  }
  const pd = new Float32Array(n * n), band = new Uint8Array(n * n), counts = [0, 0, 0, 0], perSensor = fields.map(() => 0);
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
    const x = -half + (ix + 0.5) * cell, y = -half + (iy + 0.5) * cell, c = iy * n + ix;
    if (terrainDepth(o.area, x, y) < o.zt + 1) { band[c] = NOGO; counts[NOGO]++; continue; }   // target would be below the seabed
    let q = 1;
    fields.forEach((f, k) => { const v = f.F.at(x - f.s.platform.x, y - f.s.platform.y); if (!v.inRange) return; const p = modePd(v, mode); if (p >= lo) perSensor[k]++; q *= 1 - Math.min(1, Math.max(0, p || 0)); });
    pd[c] = 1 - q; band[c] = bandOf(pd[c], lo, hi); counts[band[c]]++;
  }
  const valid = counts[RED] + counts[YELLOW] + counts[GREEN] || 1;
  return { n, half, cell, pd, band, perSensor, sensors: sensors.map(s => ({ id: s.id, name: s.name, x: s.platform.x, y: s.platform.y })), mode, possible: lo, probable: hi,
    stats: { red: counts[RED] / valid, yellow: counts[YELLOW] / valid, green: counts[GREEN] / valid, possibleOrBetter: (counts[YELLOW] + counts[GREEN]) / valid, validCells: valid, nogoCells: counts[NOGO] }, cancelled: false };
}

/**
 * Rank candidate positions for ONE extra sensor by how much it improves the force coverage. base: a finished coverage result (pd map, bands, thresholds, grid);
 * cands: [{ x, y, pd }] where pd is that candidate sensor's OWN single-sensor map on the same grid (0 on no-go cells); region: a box {x0,y0,x1,y1} or null for the
 * whole map. Cells that are no-go in the base are ignored. The combined chance is 1 - (1 - base)(1 - candidate), i.e. the same independence assumption as the map itself.
 * Returns the candidates sorted best first: { x, y, meanPd, meanGain, green, greenGain, validCells } (green = fraction of region cells at or above the probable threshold).
 */
export function rankPlacements(base, cands, region) {
  const n = base.n, cells = [];
  const xa = region ? Math.min(region.x0, region.x1) : -Infinity, xb = region ? Math.max(region.x0, region.x1) : Infinity, ya = region ? Math.min(region.y0, region.y1) : -Infinity, yb = region ? Math.max(region.y0, region.y1) : Infinity;
  for (let iy = 0; iy < n; iy++) { const y = -base.half + (iy + 0.5) * base.cell; if (y < ya || y > yb) continue;
    for (let ix = 0; ix < n; ix++) { const x = -base.half + (ix + 0.5) * base.cell; if (x < xa || x > xb) continue; const c = iy * n + ix; if (base.band[c] !== NOGO) cells.push(c); } }
  const m = cells.length || 1; let b0 = 0, g0 = 0; for (const c of cells) { b0 += base.pd[c]; if (base.pd[c] >= base.probable) g0++; }
  const out = cands.map(k => { let s = 0, g = 0; for (const c of cells) { const p = 1 - (1 - base.pd[c]) * (1 - Math.min(1, Math.max(0, k.pd[c] || 0))); s += p; if (p >= base.probable) g++; }
    return { x: k.x, y: k.y, meanPd: s / m, meanGain: (s - b0) / m, green: g / m, greenGain: (g - g0) / m, validCells: cells.length }; });
  return out.sort((a, b) => b.greenGain - a.greenGain || b.meanGain - a.meanGain);
}
/** Candidate positions: an nx by ny grid of cell centres over a box (or the whole map, inset), as [{x, y}]. */
export function candidateGrid(area, region, nx = 7, ny = nx) {
  const h = area.sizeM / 2, x0 = region ? Math.min(region.x0, region.x1) : -h, x1 = region ? Math.max(region.x0, region.x1) : h, y0 = region ? Math.min(region.y0, region.y1) : -h, y1 = region ? Math.max(region.y0, region.y1) : h, out = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push({ x: Math.round(x0 + (i + 0.5) * (x1 - x0) / nx), y: Math.round(y0 + (j + 0.5) * (y1 - y0) / ny) });
  return out;
}
