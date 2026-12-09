// Tests for range-dependent sound speed (front / eddy): analytic ray check, grid correctness, no-op equivalence, causality.
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY, rangeWeight } from '../src/physics/environment.js';
import { marchRay } from '../src/physics/raytrace.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { soundSpeed } from '../src/physics/seawater.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;
const oceanOf = key => { const o = JSON.parse(JSON.stringify(DEFAULT_OCEAN)); Object.assign(o, OCEAN_PRESETS[key].p); return o; };
const stat = a => { const s = a.slice().sort((x, y) => x - y); return { med: s[Math.floor(s.length / 2)], p90: s[Math.floor(s.length * 0.9)], max: s[s.length - 1] }; };

// 1. weight function shape
{
  const f = { enabled: true, mode: 'front', center: 30000, width: 8000 }, e = { enabled: true, mode: 'eddy', center: 30000, width: 10000 };
  ok('Front weight: 0 / 0.5 / 1 across the transition', near(rangeWeight(f, 26000), 0, 1e-9) && near(rangeWeight(f, 30000), 0.5, 1e-9) && near(rangeWeight(f, 34000), 1, 1e-9));
  ok('Eddy weight: 1 at centre, 0.5 at +/- half the full width at half maximum', near(rangeWeight(e, 30000), 1, 1e-9) && near(rangeWeight(e, 35000), 0.5, 2e-3) && near(rangeWeight(e, 25000), 0.5, 2e-3));
  ok('Disabled -> zero weight', rangeWeight({ ...f, enabled: false }, 40000) === 0);
}

// 2. analytic: c = c0 + g r (horizontal gradient only). Snell invariant: sin(a)/c is constant, so sin a(r) = sin a0 c(r)/c0.
{
  const env = buildEnvironment({ bathy: { ...DEFAULT_BATHY, depth: 20000 }, rmax: 60000, fHz: 1000, windMS: 0 });
  const c0 = 1500, g = 0.002;
  env.sample = (r, z, o) => { o.c = c0 + g * r; o.cz = 0; o.czz = 0; o.cr = g; o.crr = 0; o.crz = 0; };
  env.alphaAt = () => 0; env.rhoAt = () => 1030; env.cAt = () => c0;
  const a0 = 10 * Math.PI / 180, zs = 1000, s0 = Math.sin(a0);
  const aAt = r => Math.asin(s0 * (c0 + g * r) / c0);
  const zExact = r => { const n = 6000, h = r / n; let sum = Math.tan(aAt(0)) + Math.tan(aAt(r)); for (let i = 1; i < n; i++) sum += (i % 2 ? 4 : 2) * Math.tan(aAt(i * h)); return zs + sum * h / 3; };
  const pts = { 15000: null, 30000: null, 45000: null }; let last = null;
  marchRay(env, a0, { rmax: 46000, ds: 10, zs, fHz: 1000, windMS: 0 }, seg => {
    for (const r of Object.keys(pts)) if (pts[r] === null && seg.r1 >= +r) pts[r] = { z: seg.z1, r: seg.r1 };
    return true;
  });
  for (const r of Object.keys(pts)) { const q = pts[r]; const ex = zExact(q.r); ok(`Horizontal gradient: ray depth at r=${(q.r / 1000).toFixed(1)} km`, near(q.z, ex, 1.5), `got ${q.z.toFixed(1)} m, exact ${ex.toFixed(1)} m`); }
}

// 3. grid builder: blended columns reproduce Mackenzie on blended T/S; derivatives are consistent
const main = oceanOf('midlatSummer'), farO = oceanOf('midlatWinter');
const rd = { enabled: true, mode: 'front', center: 30000, width: 8000, far: farO };
const envRD = buildEnvironment({ ocean: main, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: rd });
{
  const o = {}, zs = [0, 20, 60, 100, 200, 400, 1000, 2500];
  const A = envRD.profile, B = envRD.farProfile;
  let eA = 0, eB = 0, eM = 0;
  for (const z of zs) {
    envRD.sample(8000, z, o); eA = Math.max(eA, Math.abs(o.c - A.c[z]));
    envRD.sample(52000, z, o); eB = Math.max(eB, Math.abs(o.c - B.c[z]));
    envRD.sample(30000, z, o);
    const tA = A.T[z], sA = A.S[z], tB = B.T[z], sB = B.S[z];
    eM = Math.max(eM, Math.abs(o.c - soundSpeed(0.5 * (tA + tB), 0.5 * (sA + sB), z)));
  }
  ok('Before the front the grid equals the main profile', eA < 0.05, `max difference ${eA.toFixed(3)} m/s`);
  ok('Beyond the front the grid equals the far profile', eB < 0.05, `max difference ${eB.toFixed(3)} m/s`);
  ok('At the front centre the grid equals Mackenzie of the 50/50 blend', eM < 0.05, `max difference ${eM.toFixed(3)} m/s`);
  const o1 = {}, o2 = {}; envRD.sample(28100, 60, o1); envRD.sample(27900, 60, o2); envRD.sample(28000, 60, o);
  const fd = (o1.c - o2.c) / 200;
  ok('Horizontal gradient c_r matches a finite difference of c (10 %)', Math.abs(o.cr - fd) < 0.1 * Math.abs(fd) + 1e-6, `c_r ${o.cr.toExponential(3)} vs finite difference ${fd.toExponential(3)}`);
  ok('Absorption and density vary smoothly with range', Number.isFinite(envRD.alphaAt(100, 31000)) && Number.isFinite(envRD.rhoAt(100, 31000)) && envRD.alphaAt(100, 40000) > 0);
  ok('Far profile is exposed and differs from the main profile', Math.abs(envRD.farProfile.c[0] - envRD.profile.c[0]) > 3, `surface c ${envRD.profile.c[0].toFixed(1)} vs ${envRD.farProfile.c[0].toFixed(1)} m/s`);
}

// 4. no-op equivalence and causality
{
  const q = { rmax: 60000, zs: 100, fHz: 1000, windMS: 5, nr: 500, nz: 220, nRays: 1500, maxAngleDeg: 80, shadowFloorDB: 30 };
  const envA = buildEnvironment({ ocean: main, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5 });
  const fA = computeTL(envA, { ...q, zmax: envA.maxDepth });
  const pts = []; for (const r of [4000, 9000, 14000, 20000, 27000, 33000, 40000, 48000, 55000]) for (const z of [30, 100, 300, 800, 1500]) pts.push([r, z]);
  // 4a. enabled, but far == main: must reproduce the range-independent field
  const same = buildEnvironment({ ocean: main, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: { ...rd, far: JSON.parse(JSON.stringify(main)) } });
  const fS = computeTL(same, { ...q, zmax: same.maxDepth });
  const dS = stat(pts.map(([r, z]) => Math.abs(sampleTL(fS, r, z) - sampleTL(fA, r, z))));
  console.log(`INFO no-op (far == main) vs range-independent: median ${dS.med.toFixed(3)}, p90 ${dS.p90.toFixed(2)}, max ${dS.max.toFixed(2)} dB`);
  ok("No-op front reproduces the range-independent field (median < 0.02 dB, p90 < 0.3 dB)", dS.med < 0.02 && dS.p90 < 0.3);
  // 4b. real front: before it the field must not change (ray tracing has no back-scatter), beyond it must
  const fR = computeTL(envRD, { ...q, zmax: envRD.maxDepth });
  const before = pts.filter(([r]) => r <= 20000), after = pts.filter(([r]) => r >= 40000);
  const dB4 = stat(before.map(([r, z]) => Math.abs(sampleTL(fR, r, z) - sampleTL(fA, r, z))));
  const dA4 = stat(after.map(([r, z]) => Math.abs(sampleTL(fR, r, z) - sampleTL(fA, r, z))));
  console.log(`INFO summer->winter front at 30 km (8 km wide): TL change before the front median ${dB4.med.toFixed(3)}, p90 ${dB4.p90.toFixed(2)} dB; beyond it median ${dA4.med.toFixed(2)}, p90 ${dA4.p90.toFixed(2)}, max ${dA4.max.toFixed(1)} dB`);
  ok('Causality: nothing changes before the front (median < 0.1 dB)', dB4.med < 0.1);
  ok('The front changes the field beyond it (p90 change > 3 dB)', dA4.p90 > 3);
}
// 5. numerical convergence with the front present (Standard 1500 rays vs a 6000-ray reference)
{
  const q = { rmax: 60000, zs: 100, fHz: 1000, windMS: 5, nr: 500, nz: 220, maxAngleDeg: 80, shadowFloorDB: 30, zmax: envRD.maxDepth };
  const pts = []; for (const r of [4000, 9000, 14000, 20000, 27000, 33000, 40000, 48000, 55000]) for (const z of [30, 100, 300, 800, 1500]) pts.push([r, z]);
  const ref = computeTL(envRD, { ...q, nRays: 6000 }), std = computeTL(envRD, { ...q, nRays: 1500 });
  const d = stat(pts.map(([r, z]) => Math.abs(sampleTL(std, r, z) - sampleTL(ref, r, z))));
  console.log(`INFO front present, 1500 rays vs 6000-ray reference: median ${d.med.toFixed(2)}, p90 ${d.p90.toFixed(2)}, max ${d.max.toFixed(1)} dB`);
  ok('Convergence with a front: Standard median error < 0.6 dB', d.med < 0.6);
}
console.log(fails ? fails + ' FAILED' : 'All range-dependence tests passed'); process.exit(fails ? 1 : 0);
