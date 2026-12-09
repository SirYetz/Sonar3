import { validityWarnings } from '../src/physics/validity.js';
let fails = 0; const ok = (n, c) => { console.log((c ? 'PASS ' : 'FAIL ') + n); if (!c) fails++; };
const has = (w, lvl) => w.some(x => x.level === lvl);
const base = { fHz: 1000, minDepth: 3000, zs: 10, bathyType: 'flat', sigmaDB: 6 };
let w = validityWarnings(base); ok('deep flat 1 kHz sigma 6: only the info note', w.length === 1 && w[0].level === 'info');
w = validityWarnings({ ...base, minDepth: 100, fHz: 200 }); ok('100 m at 200 Hz (13 wavelengths): caution', has(w, 'caution') && !has(w, 'warn'));
w = validityWarnings({ ...base, minDepth: 30, fHz: 500 }); ok('30 m at 500 Hz (10 wavelengths): caution not warn; 20 m: warn', has(w, 'caution') && has(validityWarnings({ ...base, minDepth: 20, fHz: 500 }), 'warn'));
w = validityWarnings({ ...base, fHz: 50 }); ok('50 Hz: low-frequency caution', w.some(x => /100 Hz/.test(x.text)));
w = validityWarnings({ ...base, bathyType: 'seamount' }); ok('seamount: untested caution', w.some(x => x.basis === 'untested' && /seamount/.test(x.text)));
w = validityWarnings({ ...base, sigmaDB: 1 }); ok('sigma 1 dB: measured caution', w.some(x => x.basis === 'measured' && x.level === 'caution'));
w = validityWarnings({ ...base, fHz: 100, zs: 10 }); ok('10 m source at 100 Hz (0.7 wavelengths): near-surface caution', w.some(x => /Lloyd/.test(x.text)));
ok('10 m source at 1 kHz (6.7 wavelengths): no near-surface caution', !validityWarnings(base).some(x => /Lloyd/.test(x.text)));
ok('wind 12 m/s at 3.5 kHz: wind formula caution', validityWarnings({ ...base, fHz: 3500, windMS: 12 }).some(x => /Wind/.test(x.text)));
ok('wind 12 m/s at 200 Hz: no wind caution', !validityWarnings({ ...base, fHz: 200, windMS: 12 }).some(x => /Wind/.test(x.text)));
w = validityWarnings({ ...base, reverb: true, fHz: 200, windMS: 5 }); ok('Reverb on at 200 Hz: band-edge caution', w.some(x => /400-6400/.test(x.text)));
ok('Reverb on at 1 kHz: no band caution, but the 40-degree/constants caution is always shown', (x => !x.some(y => /400-6400/.test(y.text)) && x.some(y => /40 degrees/.test(y.text)))(validityWarnings({ ...base, reverb: true, windMS: 5 })));
ok('Reverb off: no reverberation lines', !validityWarnings({ ...base, fHz: 200 }).some(x => /everberation/.test(x.text)));
ok('Reverb on at 0 m/s wind: calm-sea caution', validityWarnings({ ...base, reverb: true, windMS: 0 }).some(x => /floored at 1 knot/.test(x.text)));
w = validityWarnings({ ...base, minDepth: 100, fHz: 100, cRatio: 1.03 }); ok('Mode-count rule: 100 m, 100 Hz, c ratio 1.03 (about 3 modes): measured warn', w.some(x => x.level === 'warn' && x.basis === 'measured'));
ok('Mode-count rule: 300 m, 1 kHz (many modes): no mode-count message', !validityWarnings({ ...base, minDepth: 300, fHz: 1000, cRatio: 1.03 }).some(x => /trapped modes/.test(x.text)));
// v69: the far-field image fall-off is modelled at both ends; the remaining rule is a target above the sonar inside the top grid row
import { gridRowImageErrorDB } from '../src/physics/validity.js';
const gq = gridRowImageErrorDB(2, 100, 3000 / 220, 1500);
ok('top-row image error: 20 log10(row centre / depth) = 10.65 dB for 2 m in 13.6 m rows (reference case b measured 10.6)', gq && Math.abs(gq.db - 10.65) < 0.05 && gq.fromM > 0);
ok('top-row image error: none when the target is below the sonar, below the row centre, or at 0 m', !gridRowImageErrorDB(120, 100, 13.6) && !gridRowImageErrorDB(8, 100, 13.6) && !gridRowImageErrorDB(0, 100, 13.6));
const lf = { fHz: 1500, minDepth: 3000, zs: 100, zt: 2, rmax: 20.8 * 914.4, bathyType: 'flat', sigmaDB: 6, rowM: 3000 / 220 };
const wq = validityWarnings(lf).find(x => /^Target \(2 m\) is shallower than the sonar and inside the top row/.test(x.text));
ok('top-row image error: caution (measured) naming the row, the error and what to do', wq && wq.basis === 'measured' && /11 dB too loud/.test(wq.text) && /Fine resolution/.test(wq.text));
ok('top-row image error: silent with thin rows (200 m plot) and for a 2 m sonar above a 100 m target (now modelled)', !validityWarnings({ ...lf, rowM: 200 / 220 }).some(x => /top row/.test(x.text)) && !validityWarnings({ ...lf, zs: 2, zt: 100 }).some(x => /top row|Near-surface source and target/.test(x.text)));
// v67 model-limit map and shadow-zone rule
{
  const { modelLimitMask, limitSpansAt, VL_SHADOW, VL_IMAGE } = await import('../src/physics/validity.js');
  const { computeTL } = await import('../src/physics/tl.js');
  const { sfValidityTags } = await import('../src/ui/secfield.js');
  // synthetic 10 x 4 field: TL = floor (30 dB + 20 log r) in columns 5-7 of row 1, 20 dB louder elsewhere
  const nr = 10, nz = 4, dr = 1000, dz = 25, TL = new Float32Array(nr * nz);
  for (let i = 0; i < nz; i++) for (let j = 0; j < nr; j++) { const r = (j + 0.5) * dr, fl = 30 + 20 * Math.log10(r); TL[i * nr + j] = i === 1 && j >= 5 && j <= 7 ? fl : fl - 50; }
  const lim = modelLimitMask({ nr, nz, dr, dz, TL }, { shadowFloorDB: 30, zs: 50, fHz: 1000 });
  ok('limit mask: floor cells flagged as shadow, others not', lim.nShadow === 3 && lim.mask[1 * nr + 6] === VL_SHADOW && lim.mask[1 * nr + 4] === 0 && lim.mask[0] === 0);
  const sp = limitSpansAt(lim, 30);
  ok('limit spans at the shadow row: one span 5-8 km', sp.length === 1 && sp[0][0] === 5000 && sp[0][1] === 8000);
  ok('limit spans: none on a clear row, minimum length respected', limitSpansAt(lim, 80).length === 0 && limitSpansAt(lim, 30, VL_SHADOW, 4).length === 0);
  ok('limit mask: below the seabed not counted', modelLimitMask({ nr, nz, dr, dz, TL }, { shadowFloorDB: 30, zs: 50, fHz: 1000, bottomDepth: () => 20 }).nShadow === 0);
  ok('limit mask: no surface-image cells any more (v69 models the far-field image)', modelLimitMask({ nr, nz, dr, dz, TL: new Float32Array(nr * nz) }, { shadowFloorDB: 30, zs: 2, fHz: 1500, sld: 60 }).nImage === 0 && VL_IMAGE === 2);
  // real field: downward-refracting water (c falls 0.1 m/s per m), 50 m source, rays within 20 deg: a surface shadow far out, none near the source
  const env = { bathyParams: { bottomType: 'clay', bottomExtraLoss: 0 }, maxDepth: 2000, rangeDep: null,
    sample(r, z, o) { o.c = 1520 - 0.1 * z; o.cz = -0.1; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; }, cAt: z => 1520 - 0.1 * z, alphaAt: () => 0, rhoAt: () => 1000, bottomDepth: () => 2000, bottomSlope: () => 0 };
  const F = computeTL(env, { rmax: 10000, zs: 50, fHz: 1000, windMS: 0, nr: 100, nz: 80, nRays: 301, maxAngleDeg: 20, zmax: 2000 });
  const L = modelLimitMask(F, { shadowFloorDB: 30, zs: 50, fHz: 1000, bottomDepth: env.bottomDepth });
  const at = (r, z) => L.mask[Math.floor(z / F.dz) * F.nr + Math.floor(r / F.dr)];
  ok('real field: surface shadow at 5 km / 5 m (2.8-7.6 km before the bottom bounce re-lights it), lit at 1 km / 50 m and at 9 km / 5 m', at(5000, 5) === VL_SHADOW && at(1000, 50) === 0 && at(9000, 5) === 0);
  // the rule
  const sw = { ...base, zt: 10, rmax: 20000, shadowSpans: [[8000, 12000]], shadowFloorDB: 30, detEdges: [0, 8050, 15000], cellM: 100 };
  const wS = validityWarnings(sw).find(x => /^Shadow zone at the target depth/.test(x.text));
  ok('shadow rule: caution, measured, names the span, reciprocity and the edge on its boundary', wS && wS.level === 'caution' && wS.basis === 'measured' && /8\.7-13\.1 kyd/.test(wS.text) && /27 dB/.test(wS.text) && /8\.8 kyd fall on a shadow boundary/.test(wS.text) && !/16\.4/.test(wS.text));
  ok('shadow rule: silent for a sliver (< 2 % of the range) and with no spans', !validityWarnings({ ...sw, shadowSpans: [[8000, 8200]] }).some(x => /^Shadow zone/.test(x.text)) && !validityWarnings({ ...sw, shadowSpans: [] }).some(x => /^Shadow zone/.test(x.text)));
  ok('shadow rule: assumptions tag', sfValidityTags([wS]).includes('shadow zone at target depth (level assumed, not reciprocal)'));
}
if (fails) process.exit(1);
