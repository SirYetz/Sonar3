import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, lloydWeight, sampleTL } from '../src/physics/tl.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const d = x => x * Math.PI / 180;
ok('Horizontal ray from a very shallow source is nulled (pressure release)', lloydWeight(0, 3, 100, 1500, 0, 0.002) < 0.02);
ok('Deep source: weight averages to 1 over angle', (() => { let m = 0, n = 0; for (let a = 1; a < 60; a += 0.01, n++) m += lloydWeight(d(a), 200, 1000, 1500, 0, d(0.1)); return Math.abs(m / n - 1) < 0.02; })());
ok('Fast-fading: unresolved oscillation gives weight ~1', Math.abs(lloydWeight(d(20), 500, 3000, 1500, 0, d(0.5)) - 1) < 0.03);
{ // a 5 m source at 100 Hz (0.33 wavelengths) is much quieter with the weight; a 100 m source at 1 kHz is unchanged
  const bathy = { ...DEFAULT_BATHY, depth: 3000 };
  const env = buildEnvironment({ ocean: DEFAULT_OCEAN, bathy, rmax: 20000, fHz: 100, windMS: 0 });
  const a = computeTL(env, { rmax: 20000, zs: 5, fHz: 100, windMS: 0, nr: 200, nz: 100, nRays: 1500, lloyd: false }), b = computeTL(env, { rmax: 20000, zs: 5, fHz: 100, windMS: 0, nr: 200, nz: 100, nRays: 1500 });
  let dm = 0, dn = 0; for (let r = 3000; r < 19000; r += 500) for (let z = 20; z < 2500; z += 100) { dm += sampleTL(b, r, z) - sampleTL(a, r, z); dn++; }
  ok('5 m source at 100 Hz (0.33 wavelengths): weight raises mean TL by >2 dB', dm / dn > 2, (dm / dn).toFixed(1) + ' dB');
  ok('...and by >12 dB at 20 m depth near 3 km (steep-angle illumination only)', sampleTL(b, 3000, 20) - sampleTL(a, 3000, 20) > 12);
  const env2 = buildEnvironment({ ocean: DEFAULT_OCEAN, bathy, rmax: 20000, fHz: 1000, windMS: 0 });
  const c = computeTL(env2, { rmax: 20000, zs: 100, fHz: 1000, windMS: 0, nr: 200, nz: 100, nRays: 1500, lloyd: false }), e = computeTL(env2, { rmax: 20000, zs: 100, fHz: 1000, windMS: 0, nr: 200, nz: 100, nRays: 1500 });
  let w = 0, n = 0; for (let r = 3000; r < 19000; r += 500) for (let z = 100; z < 2500; z += 200) { w += Math.abs(sampleTL(e, r, z) - sampleTL(c, r, z)); n++; }
  ok('100 m source at 1 kHz: weight changes TL by <0.8 dB on average', w / n < 0.8, (w / n).toFixed(2) + ' dB');
}
console.log(fails ? fails + ' FAILED' : 'All lloyd tests passed'); process.exit(fails ? 1 : 0);
