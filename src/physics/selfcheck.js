import { soundSpeed, absorptionFG } from './seawater.js';
import { marchRay } from './raytrace.js';
import { computeTL, sampleTL } from './tl.js';

// Startup model self-check (v63): a few milliseconds of fixed, deterministic reference cases run when the page loads, so a browser that computes
// differently (a field laptop with an unusual JavaScript engine, a broken build) is caught before anyone trusts a range. Pure, DOM-free.
// The full reference validation set is tests/reference.test.mjs (report: docs/VALIDATION_REPORT.md); this is only a smoke test of the same code.
//  1. Mackenzie (1981) published check value: c(25 degC, 35 ppt, 1000 m) = 1550.744 m/s.
//  2. Francois-Garrison absorption at 1 kHz, 4 degC, 35 ppt, 0 m, pH 8 against the value this code gives in Node 22 (relative 1e-9).
//  3. One ray in a linear sound-speed gradient c = 1500 + 0.05 z: a circle, so a ray launched 10 deg down from 500 m returns to 500 m after
//     exactly 2 c(500) tan(10 deg) / 0.05 = 10 755 m (closed form; tolerance 0.2 %).
//  4. Isovelocity water (1000 m, source 500 m, rays within 10 deg so no boundary path reaches 3 km): a small transmission-loss field gives spherical spreading 20 log10(r) at 3 km (tolerance 0.3 dB).
export const MSC_ABS_1K = 0.0631112305874;
const mscEnv = (cfun, depth) => ({
  bathyParams: { bottomType: 'silt', bottomExtraLoss: 0 }, maxDepth: depth, rangeDep: null,
  sample(r, z, o) { const s = cfun(z); o.c = s[0]; o.cz = s[1]; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; },
  cAt: z => cfun(z)[0], alphaAt: () => 0, rhoAt: () => 1000, bottomDepth: () => depth, bottomSlope: () => 0,
});
export function modelSelfCheck() {
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const t0 = now(), checks = [];
  const add = (name, got, want, tol) => checks.push({ name, got, want, tol, ok: Number.isFinite(got) && Math.abs(got - want) <= tol });
  try {
    add('Mackenzie sound speed (published check value)', soundSpeed(25, 35, 1000), 1550.744, 0.001);
    add('Francois-Garrison absorption, 1 kHz', absorptionFG(1, 4, 35, 0), MSC_ABS_1K, MSC_ABS_1K * 1e-9);
    const g = 0.05, zs = 500, a0 = 10 * Math.PI / 180, envG = mscEnv(z => [1500 + g * z, g], 5000);
    let back = NaN, prev = zs;
    marchRay(envG, a0, { rmax: 12000, ds: 20, zs, fHz: 1000, windMS: 0 }, s => { if (s.r0 > 100 && prev > zs && s.z1 <= zs) { back = s.r0 + (s.r1 - s.r0) * (prev - zs) / (prev - s.z1); return false; } prev = s.z1; return true; });
    const want = 2 * (1500 + g * zs) * Math.tan(a0) / g;
    add('Ray in a linear gradient returns to its depth (m)', back, want, want * 0.002);
    const envI = mscEnv(() => [1500, 0], 1000);
    const F = computeTL(envI, { rmax: 4000, zs: 500, fHz: 1000, windMS: 0, nr: 80, nz: 80, nRays: 41, maxAngleDeg: 10, ds: 50, zmax: 1000, shadowFloorDB: 60, lloyd: false });
    add('Free-field spreading loss at 3 km (dB)', sampleTL(F, 3000, 500), 20 * Math.log10(3000), 0.3);
  } catch (e) { checks.push({ name: 'self-check ran without error', got: NaN, want: 0, tol: 0, ok: false, error: String(e && e.message || e) }); }
  return { ok: checks.every(c => c.ok), checks, ms: now() - t0 };
}
