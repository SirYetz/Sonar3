// Validation checks that go beyond analytic cases: numerical convergence and reciprocity of the ray-based TL field.
// Thresholds are set from measured behaviour (see LOG.md, Session 7) so a regression in accuracy fails the test.
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const mk = key => { const o = JSON.parse(JSON.stringify(DEFAULT_OCEAN)); Object.assign(o, OCEAN_PRESETS[key].p); return buildEnvironment({ ocean: o, bathy: { ...DEFAULT_BATHY, bottomType: 'silt', bottomExtraLoss: 2 }, rmax: 60000, fHz: 1000, windMS: 5 }); };
const stat = a => { const s = a.slice().sort((x, y) => x - y); return { med: s[Math.floor(s.length / 2)], p90: s[Math.floor(s.length * 0.9)], max: s[s.length - 1] }; };
const fmt = s => `median ${s.med.toFixed(2)}, p90 ${s.p90.toFixed(2)}, max ${s.max.toFixed(2)} dB`;

for (const key of ['midlatSummer', 'midlatWinter']) {
  const env = mk(key);
  const run = (zs, nRays, nr = 500, nz = 220) => computeTL(env, { rmax: 60000, zs, fHz: 1000, windMS: 5, nr, nz, nRays, maxAngleDeg: 80, zmax: env.maxDepth, shadowFloorDB: 30 });
  const pts = []; for (const r of [4000, 9000, 14000, 20000, 27000, 33000, 40000, 48000, 55000]) for (const z of [30, 100, 300, 800, 1500]) pts.push([r, z]);
  const ref = run(100, 10000, 800, 320);
  const dev = f => stat(pts.map(([r, z]) => Math.abs(sampleTL(f, r, z) - sampleTL(ref, r, z))));
  const std = dev(run(100, 1500)), fine = dev(run(100, 3200)), dense = dev(run(100, 6000));
  console.log(`INFO ${key}: Standard (1500 rays) ${fmt(std)} | Fine (3200) ${fmt(fine)} | 6000 rays ${fmt(dense)}`);
  ok(`${key}: Standard ray count median error < 0.6 dB`, std.med < 0.6);
  ok(`${key}: Fine is no worse than Standard at the 90th percentile`, fine.p90 <= std.p90 + 0.3);
  ok(`${key}: 6000 rays within 0.2 dB median, 1.5 dB p90 of the 10000-ray reference`, dense.med < 0.2 && dense.p90 < 1.5);
  const gA = run(100, 6000, 300, 150), gB = run(100, 6000, 800, 320);
  const g = stat(pts.map(([r, z]) => Math.abs(sampleTL(gA, r, z) - sampleTL(gB, r, z))));
  console.log(`INFO ${key}: grid 300x150 vs 800x320 at 6000 rays ${fmt(g)}`);
  ok(`${key}: result is insensitive to grid resolution (median < 0.2 dB)`, g.med < 0.2);
  const A = run(100, 6000), B = run(300, 6000), d = [];
  for (let r = 4000; r < 58000; r += 2000) d.push(Math.abs(sampleTL(A, r, 300) - sampleTL(B, r, 100)));
  const rc = stat(d);
  console.log(`INFO ${key}: reciprocity |TL(100->300) - TL(300->100)| ${fmt(rc)}`);
  ok(`${key}: reciprocity median < 1 dB and p90 < 3 dB`, rc.med < 1 && rc.p90 < 3);
}

// Absorption must add exactly alpha * path length in an isovelocity ocean.
{
  const env = buildEnvironment({ bathy: { ...DEFAULT_BATHY, depth: 20000 }, rmax: 12000, fHz: 1000, windMS: 0 });
  env.sample = (r, z, o) => { o.c = 1500; o.cz = 0; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; }; env.cAt = () => 1500; env.rhoAt = () => 1030;
  const base = { rmax: 10000, zs: 100, fHz: 1000, windMS: 0, nr: 200, nz: 100, nRays: 2500, maxAngleDeg: 85, zmax: 1000, shadowFloorDB: 200 };
  env.alphaAt = () => 0; const f0 = computeTL(env, base);
  env.alphaAt = () => 0.5; const f1 = computeTL(env, base);
  for (const r of [3025, 8025]) {
    const added = sampleTL(f1, r, 100) - sampleTL(f0, r, 100), exp = 0.5 * Math.hypot(r, 0) / 1000;
    ok(`Absorption adds alpha*r at r=${r} m`, Math.abs(added - exp) < 0.08, `added ${added.toFixed(3)} dB, expected ${exp.toFixed(3)} dB`);
  }
}
console.log(fails ? fails + ' FAILED' : 'All validation tests passed'); process.exit(fails ? 1 : 0);
