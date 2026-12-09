// Chunk C: ours vs Bellhop incoherent AND coherent, for summer, winter surface duct, and a summer->winter front.
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { writeBellhopCase, runBellhop, readShd } from './bellhop.mjs';
import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/bhcmp', outJson = process.argv[3];
const oceanOf = k => Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS[k].p);
const dbOf = p => -10 * Math.log10(Math.max(p, 1e-30));
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summ = a => ({ n: a.length, bias: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), medAbs: +q(a.map(Math.abs), .5).toFixed(2), p90Abs: +q(a.map(Math.abs), .9).toFixed(2), maxAbs: +Math.max(...a.map(Math.abs)).toFixed(1) });
const rmax = 50000, bathy = { ...DEFAULT_BATHY, bottomExtraLoss: 0 };
const only = process.argv[4]; const cases = [
  { name: 'summer', ocean: oceanOf('midlatSummer') },
  { name: 'winter-duct', ocean: oceanOf('midlatWinter') },
  { name: 'front', ocean: oceanOf('midlatSummer'), rangeDep: { enabled: true, mode: 'front', center: 30000, width: 8000, far: oceanOf('midlatWinter') } },
];
const res = [];
for (const C of cases.filter(c => !only || c.name === only)) for (const { fHz, zs } of [{ fHz: 1000, zs: 10 }, { fHz: 1000, zs: 150 }, { fHz: 200, zs: 50 }]) {
  const env = buildEnvironment({ ocean: C.ocean, bathy, rmax, fHz, windMS: 0, rangeDep: C.rangeDep || null });
  const nr = 2000, rd = Array.from({ length: 60 }, (_, i) => 15 + i * 49);
  const base = `${C.name}_${fHz}_${zs}`;
  const run = t => { const root = writeBellhopCase(dir, base + '_' + t, { env, fHz, zs, rdepths: rd, rmax, nr, runType: t, nRays: 4001 }); runBellhop(root); return readShd(root + '.shd').p[0]; };
  const pI = run('I'), pC = run('C');
  const field = computeTL(env, { rmax, zs, fHz, windMS: 0, nr: 500, nz: 220, nRays: 3000 });
  const rr = Array.from({ length: nr }, (_, i) => i * rmax / (nr - 1)); // Bellhop ranges (m); check below
  const oursI = [], oursCraw = [], oursCsm = [], cohSpread = [];
  const W = 20; // +/-20 range samples (+/-~250 m) intensity average of coherent field = smoothing of interference fringes
  for (let iz = 0; iz < rd.length; iz++) {
    const Ii = pI[iz], Ic = pC[iz];
    const pw = a => i => a[2 * i] ** 2 + a[2 * i + 1] ** 2;
    const wi = pw(Ii), wc = pw(Ic);
    for (let ir = W; ir < nr - W; ir += 7) {
      const r = rr[ir]; if (r < 1000) continue;
      const bI = dbOf(wi(ir)); let m = 0; for (let k = -W; k <= W; k++) m += wc(ir + k); const bCs = dbOf(m / (2 * W + 1)), bC = dbOf(wc(ir));
      const a = sampleTL(field, r, rd[iz]);
      if (a < 110 && bI < 110) oursI.push(a - bI);
      if (a < 110 && bCs < 110) { oursCsm.push(a - bCs); cohSpread.push(bC - bCs); }
      if (a < 110 && bC < 110) oursCraw.push(a - bC);
    }
  }
  const row = { case: C.name, fHz, zs, 'ours-BellhopIncoh': summ(oursI), 'ours-BellhopCoh(smoothed)': summ(oursCsm), 'ours-BellhopCoh(raw)': summ(oursCraw), 'cohRaw-cohSmoothed (fringe depth)': summ(cohSpread) };
  res.push(row); console.log(JSON.stringify(row));
}
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
