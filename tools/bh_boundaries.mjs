// Boundary checks vs Bellhop (C++ port): (A) angle convention of the reflection-coefficient file, (B) seabed types, (C) wind-roughened surface.
// NOTE (C) tests that our ray tracer applies our own roughness-loss formula consistently; it does NOT validate the formula itself.
// Usage: node tools/bh_boundaries.mjs <workdir> [out.json]
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { writeBellhopCase, runBellhop, readShd } from './bellhop.mjs';
import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/bhbd', outJson = process.argv[3];
const ocean = Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS.midlatSummer.p);
const dbOf = p => -10 * Math.log10(Math.max(p, 1e-30));
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summ = a => ({ n: a.length, bias: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), medAbs: +q(a.map(Math.abs), .5).toFixed(2), p90Abs: +q(a.map(Math.abs), .9).toFixed(2), maxAbs: +Math.max(...a.map(Math.abs)).toFixed(1) });
const rmax = 50000, res = [];
function compare(label, bathy, fHz, zs, windMS, trc) {
  let env = buildEnvironment({ ocean, bathy, rmax, fHz, windMS });
  { const t = {}; env.sample(0, env.maxDepth, t); env = buildEnvironment({ ocean, bathy: { ...bathy, bottomSoundSpeed: t.c * (bathy.cRatioOverride || 1) * 0 + (t.c * (({ rock: 3.0, gravel: 1.30, coarseSand: 1.20, fineSand: 1.12, silt: 1.03, clay: 0.99 })[bathy.bottomType])) }, rmax, fHz, windMS }); }
  const nr = 1500, nrd = 60, rd = Array.from({ length: nrd }, (_, i) => 4 + i * (Math.min(env.maxDepth, 3000) - 8) / (nrd - 1));
  const root = writeBellhopCase(dir, label.replace(/\W+/g, '_'), { env, fHz, zs, rdepths: rd, rmax, nr, runType: 'I', nRays: 6001, surfaceTRC: trc });
  runBellhop(root); const s = readShd(root + '.shd'), f = computeTL(env, { rmax, zs, fHz, windMS, nr: 500, nz: 220, nRays: 3000 }), d = [];
  for (let iz = 0; iz < nrd; iz++) for (let ir = 0; ir < nr; ir += 4) { const r = s.rr[ir]; if (r < 1000) continue; const b = dbOf(s.p[0][iz][2 * ir] ** 2 + s.p[0][iz][2 * ir + 1] ** 2), a = sampleTL(f, r, rd[iz]); if (a < 110 && b < 110) d.push(a - b); }
  const row = { label, fHz, zs, windMS, 'ours-BellhopIncoh': summ(d) }; res.push(row); console.log(JSON.stringify(row)); return row;
}
// (A) convention check: |R| = 1 below 10 deg grazing, 0.05 above. If theta in the file is GRAZING angle, shallow-angle energy survives and we match; if it were measured from the normal we would not.
{ const tab = Array.from({ length: 91 }, (_, i) => [i, i < 10 ? 1 : 0.05, 180]); const B = { ...DEFAULT_BATHY, type: 'flat', depth: 100, bottomType: 'rock', bottomExtraLoss: 0 };
  // ours: emulate with a huge surface loss above 10 deg is not available, so compare Bellhop with and without the table to see the effect size, and check ours-vs-Bellhop with the table disabled
  const env = buildEnvironment({ ocean, bathy: B, rmax, fHz: 1000, windMS: 0 });
  const rd = [20, 50, 80], nr = 300;
  const run = (nm, trc) => { const root = writeBellhopCase(dir, nm, { env, fHz: 1000, zs: 50, rdepths: rd, rmax, nr, runType: 'I', nRays: 6001, surfaceTRC: trc }); runBellhop(root); const s = readShd(root + '.shd'); let m = 0, n = 0; for (let iz = 0; iz < 3; iz++) for (let ir = 200; ir < 300; ir++) { m += s.p[0][iz][2 * ir] ** 2 + s.p[0][iz][2 * ir + 1] ** 2; n++; } return dbOf(m / n); };
  const base = run('conv_base', undefined), tabbed = run('conv_tab', tab);
  console.log(`convention test (100 m rock bottom, 33-50 km): TL no table ${base.toFixed(1)} dB, with |R|=0.05 above 10 deg ${tabbed.toFixed(1)} dB (diff ${(tabbed - base).toFixed(1)} dB; a small diff means energy at shallow GRAZING angles dominates, i.e. file angle is grazing)`);
  res.push({ label: 'convention', base, tabbed }); }
// (B) seabed types, flat 100 m and 3000 m
for (const bt of ['rock', 'gravel', 'coarseSand', 'fineSand', 'silt', 'clay']) { compare(`bottom ${bt} 100 m`, { ...DEFAULT_BATHY, type: 'flat', depth: 100, bottomType: bt, bottomExtraLoss: 0 }, 1000, 50, 0); }
for (const bt of ['rock', 'fineSand', 'clay']) { compare(`bottom ${bt} 3000 m`, { ...DEFAULT_BATHY, type: 'flat', depth: 3000, bottomType: bt, bottomExtraLoss: 0 }, 1000, 150, 0); }
// (C) wind-roughened surface
for (const w of [5, 10, 15]) for (const f of [1000, 3500]) compare(`wind ${w} m/s ${f} Hz 100 m`, { ...DEFAULT_BATHY, type: 'flat', depth: 100, bottomType: 'silt', bottomExtraLoss: 0 }, f, 10, w, { windMS: w });
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
