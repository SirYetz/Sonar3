// Shallow water / slope / seamount: ours vs Bellhop (C++ port), incoherent and coherent(smoothed). Usage: node tools/bh_shallow.mjs <workdir> [out.json] [caseName]
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { writeBellhopCase, runBellhop, readShd } from './bellhop.mjs';
import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/bhsh', outJson = process.argv[3], only = process.argv[4];
const ocean = Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS.midlatSummer.p);
const dbOf = p => -10 * Math.log10(Math.max(p, 1e-30));
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summ = a => a.length ? { n: a.length, bias: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), medAbs: +q(a.map(Math.abs), .5).toFixed(2), p90Abs: +q(a.map(Math.abs), .9).toFixed(2), maxAbs: +Math.max(...a.map(Math.abs)).toFixed(1) } : null;
const B0 = { ...DEFAULT_BATHY, bottomExtraLoss: 0 }, rmax = 50000;
const cases = [
  { name: 'flat100', bathy: { ...B0, type: 'flat', depth: 100 }, zs: [10, 50] },
  { name: 'flat300', bathy: { ...B0, type: 'flat', depth: 300 }, zs: [10, 100] },
  { name: 'slope-up(100->1000 m, 10-30 km, source shallow end)', key: 'slopeDown', bathy: { ...B0, type: 'slope', shallowDepth: 100, depth: 1000, rStart: 10000, rEnd: 30000 }, zs: [30] },
  { name: 'slope-down-to-shoal(1000->100 m)', key: 'slopeUp', bathy: { ...B0, type: 'slope', shallowDepth: 1000, depth: 100, rStart: 10000, rEnd: 30000 }, zs: [100] },
  { name: 'seamount(3000 m, peak 500 m at 25 km)', key: 'seamount', bathy: { ...B0, type: 'seamount', depth: 3000, seamountHeight: 2500, seamountRange: 25000, seamountWidth: 4000 }, zs: [50] },
];
const res = [];
for (const C of cases.filter(c => !only || (c.key || c.name).startsWith(only))) for (const fHz of [100, 200, 1000]) for (const zs of C.zs) {
  let env = buildEnvironment({ ocean, bathy: C.bathy, rmax, fHz, windMS: 0 });
  { const t = {}; env.sample(0, env.maxDepth, t); const cb = t.c * 1.03; env = buildEnvironment({ ocean, bathy: { ...C.bathy, bottomSoundSpeed: cb }, rmax, fHz, windMS: 0 }); }   // Bellhop has ONE seabed speed: give ours the same
  const nr = 2000, nrd = 80, rd = Array.from({ length: nrd }, (_, i) => 5 + i * (Math.min(env.maxDepth, 3000) - 10) / (nrd - 1));
  const base = `${(C.key || C.name).replace(/\W+/g, '_')}_${fHz}_${zs}`;
  const run = t => { const root = writeBellhopCase(dir, base + '_' + t, { env, fHz, zs, rdepths: rd, rmax, nr, runType: t, nRays: 6001 }); runBellhop(root); return readShd(root + '.shd'); };
  const sI = run('I'), sC = run('C'), pI = sI.p[0], pC = sC.p[0];
  const field = computeTL(env, { rmax, zs, fHz, windMS: 0, nr: 500, nz: 220, nRays: 3000 });
  const dI = [], dCs = [], dCr = [], W = 20;
  for (let iz = 0; iz < nrd; iz++) for (let ir = W; ir < nr - W; ir += 5) {
    const r = sI.rr[ir]; if (r < 1000 || rd[iz] > env.bottomDepth(r) - 3) continue;
    const bI = dbOf(pI[iz][2 * ir] ** 2 + pI[iz][2 * ir + 1] ** 2); let m = 0; for (let k = -W; k <= W; k++) m += pC[iz][2 * (ir + k)] ** 2 + pC[iz][2 * (ir + k) + 1] ** 2;
    const bCs = dbOf(m / (2 * W + 1)), bC = dbOf(pC[iz][2 * ir] ** 2 + pC[iz][2 * ir + 1] ** 2), a = sampleTL(field, r, rd[iz]);
    if (a < 110 && bI < 110) dI.push(a - bI); if (a < 110 && bCs < 110) dCs.push(a - bCs); if (a < 110 && bC < 110) dCr.push(a - bC);
  }
  const row = { case: C.key || C.name, fHz, zs, 'ours-BellhopIncoh': summ(dI), 'ours-BellhopCoh(smoothed)': summ(dCs), 'ours-BellhopCoh(raw)': summ(dCr) };
  res.push(row); console.log(JSON.stringify(row));
}
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
