import { marchRay, defaultStep } from './raytrace.js';
import { surfaceScatteringDB, bottomScatteringDB } from './reverb.js';
import { surfaceLossDB, bottomLossDB, BOTTOM_TYPES } from './boundary.js';
export const LLOYD_SMOOTH_RAD = 0.1;   // angular averaging of the image interference (rad, ~5.7 deg) for a source well below the surface
// v69 near-surface regime. The fixed 0.1 rad average filled in the near-horizontal null (the first interference lobe, phase 2 k z sin a < pi, which
// for a source within a few wavelengths of the surface is wider than 0.1 rad), so the far field kept 20 log r instead of the coherent 40 log r:
// 9-15 dB too loud at 11-21 kyd for a 2 m source at 1.5 kHz (docs/VALIDATION_REPORT.md case b, v63-v68). Now the averaging window is
// LLOYD_REL |a| inside the first lobe (the null survives: the window phase is a quarter of the lobe phase) and widens by (phase - pi) / (k z) beyond
// it, reaching the old 0.1 rad within a few lobes; never below the ray spacing. A deep source keeps the old behaviour except for the first lobe
// itself (angles below about pi / (2 k zs), i.e. thousandths of a radian).
export const LLOYD_REL = 0.5;
// Weight (1 + R^2 - 2 R cos(phi) sinc) / (1 + R^2) with phi = 2 x sin|a| (x = k z of the end near the surface), R the coherent surface reflection amplitude.
export function lloydWeightR(aAbs, x, R, da, v68 = false) {
  const phi = 2 * x * Math.sin(aAbs), win = v68 ? Math.max(da, LLOYD_SMOOTH_RAD) : Math.max(da, Math.min(LLOYD_SMOOTH_RAD, LLOYD_REL * aAbs + (x > 0 ? Math.max(0, phi - Math.PI) / x : 0)));
  const arg = x * Math.cos(aAbs) * win;   // physical smoothing angle (never the ray count, except as a floor)
  const sinc = Math.abs(arg) < 1e-6 ? 1 : Math.sin(arg) / arg;
  return Math.max(0, (1 + R * R - 2 * R * Math.cos(phi) * sinc) / (1 + R * R));
}
// Lloyd-mirror weight for a ray launched at angle a0 (rad, + = downward) from depth zs; see computeTL.
export function lloydWeight(a0, zs, fHz, c, windMS, da, v68 = false) {
  const k = 2 * Math.PI * fHz / c, R = Math.pow(10, -surfaceLossDB(Math.abs(a0), fHz, windMS, c) / 20);
  return lloydWeightR(Math.abs(a0), k * zs, R, da, v68);
}

/**
 * Transmission-loss field from a source at depth zs via incoherent hat-beam superposition of dynamic rays.
 * Intensity of a beam at field point (r, z):  I = cos(a0) * da / (r * W) * 10^(-L/10) * hat(n/W)
 * with W = max(|q| da, grid_floor) the beam width and L the accumulated absorption + boundary loss.
 * TL is relative to 1 m from the source (so spherical spreading gives 20 log r).
 */
export function computeTL(env, opts) {
  const g = computeTLGen(env, opts); let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}
/** v68: the same computation as a generator that yields after every opts.yieldEvery rays (default 64), so a main-thread caller (no Web Worker on
 *  a locked-down machine) can keep the page responsive and cancel. computeTL drains it: identical results. */
export function* computeTLGen(env, opts) {
  const {
    rmax, zs, fHz, windMS,
    nr = 500, nz = 220, nRays = 1500, maxAngleDeg = 80,
    zmax = env.maxDepth, shadowFloorDB = 30, maxLossDB = 130,
    beamWidthDeg = 360, tiltDeg = 0,
  } = opts;
  const dr = rmax / nr, dzc = zmax / nz;
  const I = new Float32Array(nr * nz);          // I[iz*nr + ir]: omnidirectional source
  const Ib = new Float32Array(nr * nz);         // same, but only rays inside the vertical beam (active transmit/receive)
  const halfBeam = beamWidthDeg / 2;
  const da = (2 * maxAngleDeg * Math.PI / 180) / Math.max(1, nRays - 1);
  const ds = opts.ds || defaultStep(rmax);
  // boundary illumination for reverberation: sum of incident intensity and Ss-weighted intensity per range bin
  const bnd = { surfI: new Float32Array(nr), surfIS: new Float32Array(nr), botI: new Float32Array(nr), botIS: new Float32Array(nr) };
  const bottomType = env.bathyParams.bottomType, bScatOff = env.bathyParams.bottomScatterOffset || 0;

  const c0Src = env.cAt(zs), kW = 2 * Math.PI * fHz / c0Src; const lamB = c0Src / fHz;   // wavelength at the source (m), for the boundary footprint
  const fold = opts.foldBeams !== false, bottomF = { ...(BOTTOM_TYPES[bottomType] || BOTTOM_TYPES.fineSand), extraLossDB: env.bathyParams.bottomExtraLoss || 0 };
  const yieldEvery = Math.max(1, opts.yieldEvery || 64);
  for (let k = 0; k < nRays; k++) {
    if (k && k % yieldEvery === 0) yield k / nRays;
    const a0 = (-maxAngleDeg + (2 * maxAngleDeg * k) / Math.max(1, nRays - 1)) * Math.PI / 180;
    const cosA0 = Math.cos(a0);
    // beam weight: Gaussian POWER pattern, -3 dB at +/- half the stated vertical beamwidth (cut at -40 dB). Replaced the earlier flat-window-with-taper
    // (2026-10-17): that was 1.2-3 dB too lossy on average and up to ~10 dB at p90 for narrow beams vs a Gaussian or line-array sinc^2 pattern.
    const off = Math.abs(a0 * 180 / Math.PI - tiltDeg);
    const gw = off0 => { const g = Math.exp(-0.5 * (off0 / (halfBeam / 1.17741)) ** 2); return g < 1e-4 ? 0 : g; };
    const bw = opts.beamWeight ? opts.beamWeight(a0 * 180 / Math.PI - tiltDeg, halfBeam) : beamWidthDeg >= 360 ? 1 : gw(off);   // opts.beamWeight(offDeg, halfBeamDeg) overrides the pattern (validation studies). Only 360 means omni: a 180-359 deg setting is a wide Gaussian (review 2026-11-19: >= 180 used to switch the beam and tilt off).
    // Source-side Lloyd-mirror weight (opts.lloyd !== false). A ray launched at +a and its surface-reflected partner launched at -a arrive together
    // with path difference 2 zs sin(a) and a pi phase flip, so coherently |1 - R e^{i phi}|^2 instead of the incoherent 1 + R^2 (R = coherent surface reflection
    // amplitude from the wind roughness, phi = 2 k zs sin a). The cosine term is averaged over a fixed 0.1 rad of launch angle (sinc; not the ray spacing, which made results depend on ray count), so it fades to 1 once the
    // oscillation is unresolved (zs >> wavelength). Source side only: a receiver near the surface has its own image and is NOT corrected.
    // opts.lloydV68 === true restores the v63-v68 weight (fixed 0.1 rad window, no receiver side) for recordings made before v69
    const lm = opts.lloyd === false ? 1 : lloydWeight(a0, zs, fHz, c0Src, windMS, da, opts.lloydV68 === true);
    // v69 receiver side: a cell ABOVE the source sees the image interference from its own end (reciprocity: the phase of the direct / surface-
    // reflected pair is 2 k zs zr / r, carried by the shallower end), so it takes the weight of the ray's angle at the cell instead of the launch
    // angle. Only resolvable where grid rows are thinner than the lobes; a cell's centre depth stands for the whole row.
    const zRx = opts.lloyd !== false && opts.lloydRx !== false && opts.lloydV68 !== true ? zs : 0;
    const onBoundary = (type, r, graz, L, q) => {
      if (r <= 0 || r >= rmax || bw <= 0) return;
      const sinG = Math.max(Math.sin(graz), 0.02);
      // v86: never narrower than the first Fresnel zone, sqrt(lambda r): a beam cannot be sharper than diffraction allows, and the hat-beam width
      // alone (tens of metres at 1500 rays) made the end of a bounce family's illumination a cliff one range cell wide. The intensity falls as the
      // width grows (it is divided by W), so the energy landing on the boundary is unchanged; it is only spread over a realistic footprint.
      const W = Math.max(Math.abs(q) * da, dr * sinG, opts.fresnelSpread === false ? 0 : Math.sqrt(lamB * Math.max(r, 1)));   // beam width normal to ray
      const Iinc = lm * (cosA0 * da / (Math.max(r, 1) * W)) * Math.pow(10, -L / 10);
      const F = W / sinG;                                       // footprint along the boundary
      const ss = Math.pow(10, (type === 1 ? surfaceScatteringDB(graz, fHz, windMS) : bottomScatteringDB(graz, bottomType) + bScatOff) / 10);
      // v86: the footprint is a triangle of half-width F centred on the hit (same area as the old flat F-wide block), so the illumination of
      // the last rays of a bounce family fades out instead of ending at a block edge.
      const tri = opts.fresnelSpread !== false, a = tri ? r - F : r - F / 2, b = tri ? r + F : r + F / 2;
      const j0 = Math.max(0, Math.floor(a / dr)), j1 = Math.min(nr - 1, Math.floor(b / dr));
      const I = type === 1 ? bnd.surfI : bnd.botI, IS = type === 1 ? bnd.surfIS : bnd.botIS;
      for (let j = j0; j <= j1; j++) {
        const lo = Math.max(a, j * dr), hi = Math.min(b, (j + 1) * dr), ov = hi - lo;
        if (ov <= 0) continue;
        const v = Iinc * ov / dr * bw * (tri ? Math.max(0, 1 - Math.abs((lo + hi) / 2 - r) / F) : 1);
        I[j] += v; IS[j] += v * ss;
      }
    };
    marchRay(env, a0, { rmax, ds, zs, fHz, windMS, maxLossDB, onBoundary }, seg => {
      const dR = seg.r1 - seg.r0;
      if (dR <= 1e-9) return true;
      const dZ = seg.z1 - seg.z0;
      const cosT = dR / Math.hypot(dR, dZ);
      let rs2 = -1, rb2 = -1, Rr = -1;
      const aR = Math.acos(Math.min(1, cosT));
      const wAt = zc => { if (Rr < 0) Rr = Math.pow(10, -surfaceLossDB(aR, fHz, windMS, c0Src) / 20); return lloydWeightR(aR, kW * zc, Rr, da); };
      let j0 = Math.ceil(seg.r0 / dr - 0.5), j1 = Math.floor(seg.r1 / dr - 0.5);
      if (j0 < 0) j0 = 0; if (j1 >= nr) j1 = nr - 1;
      for (let j = j0; j <= j1; j++) {
        const rj = (j + 0.5) * dr;
        const t = (rj - seg.r0) / dR;
        if (t < 0 || t > 1) continue;
        const z = seg.z0 + t * dZ;
        const q = Math.abs(seg.q0 + t * (seg.q1 - seg.q0));
        const L = seg.L0 + t * (seg.L1 - seg.L0);
        const W = Math.max(q * da, dzc * cosT);      // beam width (m, normal to ray)
        const Wz = W / cosT;                          // half-width in depth
        const amp0 = (cosA0 * da / (Math.max(rj, 1) * W)) * Math.pow(10, -L / 10), amp = lm * amp0;
        const i0 = Math.max(0, Math.ceil((z - Wz) / dzc - 0.5)), i1 = Math.min(nz - 1, Math.floor((z + Wz) / dzc - 0.5));
        for (let i = i0; i <= i1; i++) {
          const zc = (i + 0.5) * dzc;
          const w = 1 - Math.abs(zc - z) / Wz;
          if (w > 0) { const a = zc < zRx ? amp0 * wAt(zc) : amp; I[i * nr + j] += a * w; if (bw > 0) Ib[i * nr + j] += a * w * bw; }
        }
        // v63: fold the part of the beam that sticks out above the surface or below the seabed back into the water (method of images for the
        // beam tail), times that boundary's reflection loss at the ray's grazing angle. Without it a beam wider than its distance to a boundary
        // lost that energy: in 100 m water TL drifted too high with range (exact Pekeris modes: +1.1 dB at 20 km Standard, +2.2 dB Draft;
        // docs/VALIDATION_REPORT.md case c). opts.foldBeams === false restores the old deposit.
        if (fold && z - Wz < 0) {
          if (rs2 < 0) rs2 = Math.pow(10, -surfaceLossDB(Math.acos(Math.min(1, cosT)), fHz, windMS, c0Src) / 10);
          const ia = Math.min(nz - 1, Math.floor((Wz - z) / dzc - 0.5));
          for (let i = 0; i <= ia; i++) { const w = 1 - Math.abs((i + 0.5) * dzc + z) / Wz, zc = (i + 0.5) * dzc; if (w > 0) { const a = zc < zRx ? amp0 * wAt(zc) : amp; I[i * nr + j] += a * w * rs2; if (bw > 0) Ib[i * nr + j] += a * w * bw * rs2; } }
        }
        if (fold) {
          const zb = env.bottomDepth(rj);
          if (z + Wz > zb) {
            if (rb2 < 0) { const gr = Math.abs(Math.atan2(dZ, dR) - Math.atan(env.bottomSlope(rj))), cb = env.cAt(zb), bUse = env.bathyParams.bottomSoundSpeed > 0 ? { ...bottomF, cRatio: env.bathyParams.bottomSoundSpeed / cb } : bottomF; rb2 = Math.pow(10, -bottomLossDB(Math.min(gr, Math.PI / 2), fHz, cb, env.rhoAt(zb, rj), bUse) / 10); }
            const zi = 2 * zb - z, ib0 = Math.max(0, Math.ceil((zi - Wz) / dzc - 0.5)), ib1 = Math.min(nz - 1, Math.floor(zb / dzc - 0.5));
            for (let i = ib0; i <= ib1; i++) { const w = 1 - Math.abs((i + 0.5) * dzc - zi) / Wz; if (w > 0) { I[i * nr + j] += amp * w * rb2; if (bw > 0) Ib[i * nr + j] += amp * w * bw * rb2; } }
          }
        }
        // ----------------------------------------------
      }
      return true;
    });
  }
  // v86 boundary illumination for reverberation, kept consistent with the field. Counting only rays whose centre line reaches the seabed
  // (or surface) leaves the boundary dark from the range where the last in-beam ray of a bounce family lands, while the field next to it
  // stays moderate (beam tails, the diffraction floor). In deep water off a slope the end of the first bottom-bounce zone then cut bottom
  // reverberation by about 31 dB in one range cell, which showed as a vertical line through the whole 2-way signal excess / PD picture at that
  // range (user field test, 2026-12-11). Now the incident intensity is never below half the beam-weighted field intensity in the cells
  // next to the boundary (half: up- and down-going energy there), with the scattering strength of the nearest bins that rays did reach
  // (or the boundary's value at 5 degrees grazing if none). Where rays land, the ray-hit value stays (it is normally the larger).
  if (opts.boundaryFloor !== false) {
    const g5 = 5 * Math.PI / 180, ssSurf0 = Math.pow(10, surfaceScatteringDB(g5, fHz, windMS) / 10), ssBot0 = Math.pow(10, (bottomScatteringDB(g5, bottomType) + bScatOff) / 10);
    const meanSs = (I, IS, s0) => { const m = new Float64Array(nr).fill(NaN); for (let j = 0; j < nr; j++) if (I[j] > 0) m[j] = IS[j] / I[j];
      let last = NaN; const fwd = Array.from(m, v => (Number.isFinite(v) ? (last = v) : last)); last = NaN; const bwd = new Array(nr); for (let j = nr - 1; j >= 0; j--) bwd[j] = Number.isFinite(m[j]) ? (last = m[j]) : last;
      return fwd.map((v, j) => (Number.isFinite(m[j]) ? m[j] : Number.isFinite(v) && Number.isFinite(bwd[j]) ? Math.sqrt(v * bwd[j]) : Number.isFinite(v) ? v : Number.isFinite(bwd[j]) ? bwd[j] : s0)); };
    const sB = meanSs(bnd.botI, bnd.botIS, ssBot0), sS = meanSs(bnd.surfI, bnd.surfIS, ssSurf0);
    for (let j = 0; j < nr; j++) {
      const zb = env.bottomDepth((j + 0.5) * dr), ib = Math.min(nz - 1, Math.floor(zb / dzc - 0.5));
      if (ib >= 0) { const near = ib > 0 ? 0.5 * (Ib[ib * nr + j] + Ib[(ib - 1) * nr + j]) : Ib[ib * nr + j], f = 0.5 * near; if (f > bnd.botI[j]) { bnd.botI[j] = f; bnd.botIS[j] = f * sB[j]; } }
      const fs = 0.5 * (nz > 1 ? 0.5 * (Ib[j] + Ib[nr + j]) : Ib[j]); if (fs > bnd.surfI[j]) { bnd.surfI[j] = fs; bnd.surfIS[j] = fs * sS[j]; }
    }
  }
  // Convert to TL with a diffraction/scattering floor (ray theory alone gives infinite TL in shadow zones).
  const TL = new Float32Array(nr * nz), TLb = new Float32Array(nr * nz);
  const aS = env.alphaAt(zs) / 1000;
  const floorLin = Math.pow(10, -shadowFloorDB / 10);
  for (let j = 0; j < nr; j++) {
    const rj = (j + 0.5) * dr;
    const Ifloor = floorLin * Math.pow(10, -(aS * rj) / 10) / (rj * rj);
    for (let i = 0; i < nz; i++) {
      TL[i * nr + j] = Math.max(0, -10 * Math.log10(I[i * nr + j] + Ifloor));
      TLb[i * nr + j] = Math.max(0, -10 * Math.log10(Ib[i * nr + j] + Ifloor));
    }
  }
  return { nr, nz, dr, dz: dzc, rmax, zmax, TL, TLb, I, Ib, bnd };
}

// Bilinear sample of the TL grid at (r, z).
export function sampleTL(field, r, z, which = 'TL') {
  const { nr, nz, dr, dz } = field, TL = field[which];
  const x = Math.min(nr - 1.001, Math.max(0, r / dr - 0.5)), y = Math.min(nz - 1.001, Math.max(0, z / dz - 0.5));
  const i = Math.floor(y), j = Math.floor(x), tx = x - j, ty = y - i;
  const a = TL[i * nr + j], b = TL[i * nr + j + 1], c = TL[(i + 1) * nr + j], d = TL[(i + 1) * nr + j + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

