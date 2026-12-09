// Chunk B smoke test: (1) free-space calibration of Bellhop TL reference, (2) default summer scenario, ours vs Bellhop (incoherent).
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { writeBellhopCase, runBellhop, bellhopTL } from './bellhop.mjs';
const dir = process.argv[2] || '/tmp/bhcase';
// (1) calibration: deep isovelocity, no absorption, absorber bottom
{
  const env = buildEnvironment({ bathy: { ...DEFAULT_BATHY, depth: 12000 }, rmax: 6000, fHz: 1000, windMS: 0 });
  env.sample = (r, z, o) => { o.c = 1500; o.cz = 0; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; };
  env.alphaAt = () => 0;
  const root = writeBellhopCase(dir, 'free', { env, fHz: 1000, zs: 6000, rdepths: [6000], rmax: 6000, nr: 61, runType: 'I', absorption: false, bottom: 'absorber' });
  const t = runBellhop(root); const B = bellhopTL(root + '.shd');
  for (const r of [1000, 2000, 4000, 6000]) { const i = B.rr.findIndex(x => Math.abs(x - r) < 1); console.log(`free space r=${r} m: Bellhop TL ${B.TL[0][i].toFixed(2)}  20log r ${(20 * Math.log10(r)).toFixed(2)}  offset ${(B.TL[0][i] - 20 * Math.log10(r)).toFixed(2)} dB`); }
  console.log('run', t.seconds, 's');
}

// (2) default summer scenario, range independent, matched boundaries: vacuum-ish surface (wind 0), our bottom with no extra loss
function stat(a) { const s = Float64Array.from(a).sort(); const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))]; return { n: s.length, bias: a.reduce((x, y) => x + y, 0) / a.length, med: q(0.5), p90: q(0.9), max: s[s.length - 1] }; }
const fmt = s => `n=${s.n} bias ${s.bias.toFixed(2)} | |diff| median ${s.med.toFixed(2)} p90 ${s.p90.toFixed(2)} max ${s.max.toFixed(1)} dB`;
for (const { fHz, zs } of [{ fHz: 1000, zs: 10 }, { fHz: 1000, zs: 150 }, { fHz: 3500, zs: 10 }]) {
  const rmax = 50000, bathy = { ...DEFAULT_BATHY, bottomExtraLoss: 0 };
  const env = buildEnvironment({ ocean: DEFAULT_OCEAN, bathy, rmax, fHz, windMS: 0 });
  const rd = Array.from({ length: 100 }, (_, i) => 15 + i * 29.5), nr = 200;
  const root = writeBellhopCase(dir, `def_${fHz}_${zs}`, { env, fHz, zs, rdepths: rd, rmax, nr, runType: 'I', nRays: 4001 });
  const t = runBellhop(root), B = bellhopTL(root + '.shd');
  const field = computeTL(env, { rmax, zs, fHz, windMS: 0, nr: 500, nz: 220, nRays: 3000 });
  const d = [], dBoth = [], sg = [];
  for (let iz = 0; iz < B.rd.length; iz++) for (let ir = 0; ir < B.rr.length; ir++) {
    const r = B.rr[ir]; if (r < 1000) continue;
    const a = sampleTL(field, r, B.rd[iz]), b = B.TL[iz][ir];
    if (a < 110 && b < 110) { d.push(a - b); dBoth.push(Math.abs(a - b)); }
  }
  console.log(`default summer ${fHz} Hz, source ${zs} m (Bellhop ${t.seconds.toFixed(1)} s):  ours - Bellhop  ${fmt({ ...stat(dBoth), bias: d.reduce((x, y) => x + y, 0) / d.length })}`);
}
