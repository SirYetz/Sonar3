// Step 7 of the 2.5-D design: a plan-view radial (off-axis seamount, ship off-centre, great-circle sampled terrain) vs Bellhop on the SAME sampled bottom.
// Usage: node tools/bh_radial.mjs <workdir> [out.json]
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { DEFAULT_AREA, NM_M } from '../src/sim/area.js';
import { radialBathy } from '../src/sim/radial.js';
import { writeBellhopCase, runBellhop, readShd } from './bellhop.mjs';
import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/bhrad', outJson = process.argv[3];
const ocean = Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS.midlatSummer.p);
const dbOf = p => -10 * Math.log10(Math.max(p, 1e-30));
const q = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summ = a => ({ n: a.length, bias: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), medAbs: +q(a.map(Math.abs), .5).toFixed(2), p90Abs: +q(a.map(Math.abs), .9).toFixed(2) });
const area = JSON.parse(JSON.stringify(DEFAULT_AREA)); Object.assign(area.terrain, { type: 'seamount', depth: 3000, smHeight: 2500, smX: 10 * NM_M, smY: 8 * NM_M, smWidth: 3 * NM_M });
const ship = { x: -5 * NM_M, y: -4 * NM_M }, rmax = 40000, res = [];
for (const bearing of [51, 75, 120]) for (const { fHz, zs } of [{ fHz: 1000, zs: 100 }, { fHz: 300, zs: 50 }]) {
  const bathy = radialBathy(area, { ...DEFAULT_BATHY, bottomExtraLoss: 0 }, ship.x, ship.y, bearing, rmax);
  const env = buildEnvironment({ ocean, bathy, rmax, fHz, windMS: 0 }), nr = 2000, nrd = 50, rd = Array.from({ length: nrd }, (_, i) => 15 + i * (bathy.depth - 40) / (nrd - 1));
  const base = `rad_${bearing}_${fHz}`, root = writeBellhopCase(dir, base, { env, fHz, zs, rdepths: rd, rmax, nr, runType: 'C', nRays: 4001 }); runBellhop(root);
  const rootI = writeBellhopCase(dir, base + 'I', { env, fHz, zs, rdepths: rd, rmax, nr, runType: 'I', nRays: 4001 }); runBellhop(rootI);
  const sh = readShd(root + '.shd'), shI = readShd(rootI + '.shd'), pC = sh.p[0], pI = shI.p[0];
  const field = computeTL(env, { rmax, zs, fHz, windMS: 0, nr: 500, nz: 220, nRays: 3000 }), dI = [], dC = [], W = 20;
  for (let iz = 0; iz < nrd; iz++) for (let ir = W; ir < nr - W; ir += 7) {
    const r = sh.rr[ir]; if (r < 1000 || rd[iz] > env.bottomDepth(r) - 15) continue;
    let m = 0; for (let k = -W; k <= W; k++) m += pC[iz][2 * (ir + k)] ** 2 + pC[iz][2 * (ir + k) + 1] ** 2;
    const bC = dbOf(m / (2 * W + 1)), bI = dbOf(pI[iz][2 * ir] ** 2 + pI[iz][2 * ir + 1] ** 2), a = sampleTL(field, r, rd[iz]);
    if (a < 110 && bC < 110) dC.push(a - bC); if (a < 110 && bI < 110) dI.push(a - bI);
  }
  const minD = Math.round(Math.min(...bathy.profile)), row = { bearing, fHz, zs, minDepthAlongRadial: minD, vsIncoherent: summ(dI), vsCoherentSmoothed: summ(dC) };
  res.push(row); console.log(JSON.stringify(row));
}
if (outJson) fs.writeFileSync(outJson, JSON.stringify(res, null, 1));
