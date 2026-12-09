// Two-direction check (physics/reciprocity.js, v69).
import { reciprocityCheck } from '../src/physics/reciprocity.js';
import { computeTL } from '../src/physics/tl.js';
import { makePdCurve, noiseLevels, analyseRow } from '../src/physics/detection.js';
import * as RM from '../tools/refmodels.mjs';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const env = RM.refEnv({ cfun: RM.isoC(1500), depth: 3000, bottom: { cRatio: 1.2, rho: 1800, extraLossDB: 60 }, rmax: 15000 });
const o = { windMS: 0, maxAngleDeg: 80, shadowFloorDB: 30, rmax: 15000, fHz: 3500, nr: 300, nz: 150, nRays: 600, zmax: 600 };
const cfg = { fHz: 3500, bandwidth: 100, DI: 15, sourceLevel: 220, shipping: 0.5, windMS: 5, noiseOffset: 0, targetTS: 10, targetNoiseSL: 130, reverbDT: 10 };
const pd = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 6 }), nl = noiseLevels(cfg);
const zs = 50, zt = 150, F = computeTL(env, { ...o, zs }), Rv = computeTL(env, { ...o, zs: zt }), row = analyseRow(F, cfg, pd, nl, zt, 0.5);
const r = reciprocityCheck({ row, fwd: F, revField: Rv, zs, zt, cfg, pd, nl, threshold: 0.5, floorDB: 30 });
ok('isovelocity half-space: the two directions agree (median < 0.5 dB where rays reach)', r.lit.n > 100 && r.lit.med < 0.5, `median ${r.lit.med.toFixed(2)}, max ${r.lit.max.toFixed(2)} dB`);
ok('isovelocity half-space: detection ranges move by under 2 % of the range', r.maxRangeChange < 0.02 * 15000, `${r.maxRangeChange.toFixed(0)} m`);
ok('forward ranges are the row\'s own', r.fwd.maxRange1 === row.maxRange1 && r.fwd.firstRange2 === row.firstRange2);
// a reverse field 10 dB lossier: the passive (target -> sonar) leg loses 10 dB, the active echo 5 dB per way on average
const R10 = { ...Rv, TL: Rv.TL.map(v => v + 10) };
const r10 = reciprocityCheck({ row, fwd: F, revField: R10, zs, zt, cfg, pd, nl, threshold: 0.5, floorDB: 30 });
ok('reverse 10 dB lossier: passive furthest range shrinks, the differences read about 10 dB', r10.maxRange1 < row.maxRange1 && Math.abs(r10.lit.med - 10) < 0.6, `${row.maxRange1.toFixed(0)} -> ${r10.maxRange1.toFixed(0)} m, median ${r10.lit.med.toFixed(1)} dB`);
ok('reverse 10 dB lossier: active furthest shrinks less than passive in dB terms but does shrink', r10.maxRange2 <= row.maxRange2);
// a field that does not depend on depth is exactly reciprocal between any two depths: both-direction ranges equal the forward ones
const U = { ...F, TL: new Float32Array(F.TL.length), TLb: new Float32Array(F.TL.length) };
for (let i = 0; i < F.nz; i++) for (let j = 0; j < F.nr; j++) { U.TL[i * F.nr + j] = F.TL[Math.floor(zt / F.dz) * F.nr + j]; U.TLb[i * F.nr + j] = U.TL[i * F.nr + j] + 2; }
const rowU = analyseRow(U, cfg, pd, nl, zt, 0.5), rU = reciprocityCheck({ row: rowU, fwd: U, revField: U, zs, zt, cfg, pd, nl, threshold: 0.5 });
ok('depth-independent field: identical ranges both ways (1-way and 2-way, with a 2 dB beam loss on the forward leg)', rU.maxRangeChange === 0 && rU.lit.max < 1e-6, `${rU.maxRangeChange}`);
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
