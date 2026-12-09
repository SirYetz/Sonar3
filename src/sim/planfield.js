// Plan-view detection field from a radial fan: at one target depth, interpolate each radial's transmission loss in range and azimuth onto a
// Cartesian grid centred on the sensor, then convert to probability of detection with the same detection chain as the section view.
// LIMITS (documented, not hidden): (1) 2-way PD includes reverberation (from each radial's own field, same model as the section view) when the field carries it, else noise only;
// (2) TL is interpolated in dB between neighbouring radials, which blurs sharp azimuthal features; (3) cells shallower than the seabed
// (target below the bottom) are marked invalid; (4) plan geometry is the flat plane about the sensor (error < 0.1 % inside 60 km).
import { sampleTL } from '../physics/tl.js';
import { snrPassive, activeSE, firstDrop, intervals } from '../physics/detection.js';
import { terrainProfile, RADIAL_STEP_M } from './radial.js';

// TL (omni and beam-limited) along one radial at depth zt, at range-bin centres (j + 0.5) * dr, and the seabed-valid mask.
export function sliceAtDepth(field, zt, bottom) {
  const nr = field.nr, TL = new Float32Array(nr), TLb = new Float32Array(nr), ok = new Uint8Array(nr);
  for (let j = 0; j < nr; j++) {
    const r = (j + 0.5) * field.dr;
    const bd = bottom ? bottom[Math.min(bottom.length - 1, Math.round(r / RADIAL_STEP_M))] : Infinity;
    ok[j] = zt < bd - 1 ? 1 : 0;
    TL[j] = sampleTL(field, r, zt); TLb[j] = sampleTL(field, r, zt, 'TLb');
  }
  return { nr, dr: field.dr, TL, TLb, ok, RL0: field.rev ? field.rev.RL : null };
}
// Reverberation level at bin j (dB): the field stores it for source level 0, so add this sensor's source level. undefined = none.
export const rl = (s, j, cfg) => s.RL0 ? s.RL0[j] + cfg.sourceLevel : undefined;
// Per-radial detection ranges (m) at one target depth: first range where PD drops below the threshold, and the outermost range with PD >= threshold.
export function radialRanges(slice, cfg, pdCurve, nl, threshold = 0.5) {
  const r = Array.from({ length: slice.nr }, (_, j) => (j + 0.5) * slice.dr), p1 = [], p2 = [], DT = pdCurve.DT50;
  for (let j = 0; j < slice.nr; j++) {
    const v = slice.ok[j];
    p1.push(v ? pdCurve(snrPassive(cfg, nl, slice.TL[j])) : 0);
    p2.push(v ? pdCurve(DT + activeSE(cfg, nl, pdCurve, slice.TLb[j], rl(slice, j, cfg)).se) : 0);
  }
  const iv1 = intervals(r, p1, threshold), iv2 = intervals(r, p2, threshold);
  return { first1: firstDrop(r, p1, threshold), first2: firstDrop(r, p2, threshold), max1: iv1.length ? iv1[iv1.length - 1][1] : 0, max2: iv2.length ? iv2[iv2.length - 1][1] : 0, p1, p2, r };
}
/**
 * fan: result of computeFan (radials: [{bearing, result: field}], uniform).  opts: { zt, area, platform, rmax, cfg, pdCurve, nl, n (cells per side, odd), extent (m, half-width) }.
 * Returns { n, extent, cell, x0, TL, pd1, pd2, valid (Uint8), slices, ranges } with grids row-major, row 0 = southern edge (y increasing northward).
 */
export function planField(fan, opts) {
  const { zt, area, platform, rmax, cfg, pdCurve, nl } = opts, n = opts.n || 121, extent = opts.extent || rmax, cell = 2 * extent / n;
  const N = fan.radials.length, bottoms = new Map();
  const slices = fan.radials.map((rad, k) => {
    const key = fan.uniform ? 0 : k;
    if (!bottoms.has(key)) bottoms.set(key, terrainProfile(area, platform.x, platform.y, rad.bearing, rmax));
    return rad.result._slice && rad.result._sliceZt === zt ? rad.result._slice : sliceAtDepth(rad.result, zt, bottoms.get(key));
  });
  const ranges = slices.map(s => radialRanges(s, cfg, pdCurve, nl, opts.threshold ?? 0.5));
  const TL = new Float32Array(n * n), pd1 = new Float32Array(n * n), pd2 = new Float32Array(n * n), valid = new Uint8Array(n * n);
  const lerpR = (arr, r, dr) => { const x = Math.min(arr.length - 1.0001, Math.max(0, r / dr - 0.5)), j = Math.floor(x), t = x - j; return arr[j] * (1 - t) + arr[j + 1] * t; };
  const dr = slices[0].dr, nrr = slices[0].nr;
  // Exact value at a point (x, y metres east/north of the sensor): same interpolation as the grid, but without the grid's cell-size blur (convergence-zone bands can be narrower than a cell).
  const at = (x, y) => {
    const r = Math.hypot(x, y); if (r >= nrr * dr - dr * 0.5 || r < 0.5 * dr) return { inRange: false, valid: false, TL: NaN, pd1: 0, pd2: 0 };
    let b = Math.atan2(x, y) * 180 / Math.PI; if (b < 0) b += 360;
    let tl, tlb, ok, rl0;
    if (fan.uniform) { const s = slices[0]; rl0 = s.RL0 ? lerpR(s.RL0, r, dr) : undefined; tl = lerpR(s.TL, r, dr); tlb = lerpR(s.TLb, r, dr); ok = s.ok[Math.min(nrr - 1, Math.floor(r / dr))]; }
    else {
      const f = b / (360 / N), k0 = Math.floor(f) % N, k1 = (k0 + 1) % N, w = f - Math.floor(f), s0 = slices[k0], s1 = slices[k1];
      tl = lerpR(s0.TL, r, dr) * (1 - w) + lerpR(s1.TL, r, dr) * w; rl0 = s0.RL0 && s1.RL0 ? lerpR(s0.RL0, r, dr) * (1 - w) + lerpR(s1.RL0, r, dr) * w : undefined; tlb = lerpR(s0.TLb, r, dr) * (1 - w) + lerpR(s1.TLb, r, dr) * w;
      const j = Math.min(nrr - 1, Math.floor(r / dr)); ok = (w < 0.5 ? s0.ok[j] : s1.ok[j]);
    }
    return { inRange: true, valid: !!ok, TL: tl, pd1: ok ? pdCurve(snrPassive(cfg, nl, tl)) : 0, pd2: ok ? pdCurve(pdCurve.DT50 + activeSE(cfg, nl, pdCurve, tlb, rl0 === undefined ? undefined : rl0 + cfg.sourceLevel).se) : 0 };
  };
  for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
    const x = -extent + (ix + 0.5) * cell, y = -extent + (iy + 0.5) * cell, c = iy * n + ix, v = at(x, y);
    if (!v.inRange) { TL[c] = NaN; continue; }
    TL[c] = v.TL; valid[c] = v.valid ? 1 : 0; pd1[c] = v.pd1; pd2[c] = v.pd2;
  }
  return { at, n, extent, cell, TL, pd1, pd2, valid, slices, ranges, uniform: fan.uniform, reverbIncluded: !!slices[0].RL0 };
}
