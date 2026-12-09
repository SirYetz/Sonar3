// Near-surface (Lloyd mirror) source: ours with/without the weight vs Bellhop coherent, range-averaged. Usage: node tools/bh_nearsurface.mjs <workdir> [out.json]
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { writeBellhopCase, runBellhop, readShd } from './bellhop.mjs';
import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/bhns', outJson = process.argv[3];
const ocean = Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS.midlatSummer.p);
const dbOf = p => -10 * Math.log10(Math.max(p, 1e-30));
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summ = a => a.length ? { n: a.length, bias: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), medAbs: +q(a.map(Math.abs), .5).toFixed(2), p90Abs: +q(a.map(Math.abs), .9).toFixed(2) } : null;
const rmax = 30000, wind = +(process.env.WIND || 0);
const depthsM = (process.env.DEPTH || '100,300').split(',').map(Number), zsList = (process.env.ZS || '3,10,25').split(',').map(Number), fList = (process.env.F || '50,100,200,500').split(',').map(Number);
const res = [];
for (const D of depthsM) for (const fHz of fList) for (const zs of zsList) {
  let env = buildEnvironment({ ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: D, bottomExtraLoss: 0 }, rmax, fHz, windMS: wind });
  { const t = {}; env.sample(0, env.maxDepth, t); env = buildEnvironment({ ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: D, bottomExtraLoss: 0, bottomSoundSpeed: t.c * 1.03 }, rmax, fHz, windMS: wind }); }
  const nr = 1500, nrd = 40, rd = Array.from({ length: nrd }, (_, i) => 10 + i * (D - 20) / (nrd - 1));
  const base = `ns_${D}_${fHz}_${zs}`;
  const root = writeBellhopCase(dir, base, { env, fHz, zs, rdepths: rd, rmax, nr, runType: 'C', nRays: 6001 }); runBellhop(root); const sh = readShd(root + '.shd'), pC = sh.p[0];
  const run = lloyd => computeTL(env, { rmax, zs, fHz, windMS: wind, nr: 500, nz: 220, nRays: 3000, lloyd });
  const f0 = run(false), f1 = run(true), d0 = [], d1 = [], W = 25;
  for (let iz = 0; iz < nrd; iz++) for (let ir = W; ir < nr - W; ir += 5) {
    const r = sh.rr[ir]; if (r < 1500) continue;
    let m = 0; for (let k = -W; k <= W; k++) m += pC[iz][2 * (ir + k)] ** 2 + pC[iz][2 * (ir + k) + 1] ** 2;
    const b = dbOf(m / (2 * W + 1)), a0 = sampleTL(f0, r, rd[iz]), a1 = sampleTL(f1, r, rd[iz]);
    if (b < 110) { d0.push(a0 - b); d1.push(a1 - b); }
  }
  const row = { D, fHz, zs, wind, lambdas: +(zs * fHz / 1500).toFixed(2), noLloyd: summ(d0), lloyd: summ(d1) };
  res.push(row); console.log(JSON.stringify(row));
}
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
