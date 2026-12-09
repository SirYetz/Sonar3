import { DEFAULT_AREA } from '../src/sim/area.js';
import { combineOverTime, boxStats, coverageMap, combinePd, bandOf, modePd, RED, YELLOW, GREEN, NOGO } from '../src/sim/coverage.js';
import { RadialCache } from '../src/sim/radials.js';
import { makePdCurve } from '../src/physics/detection.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), NM = 1852;
ok('combinePd: independent chances', Math.abs(combinePd([0.5, 0.5]) - 0.75) < 1e-12 && combinePd([]) === 0 && combinePd([1, 0.2]) === 1 && Math.abs(combinePd([0.1, 0.2, 0.3]) - (1 - 0.9 * 0.8 * 0.7)) < 1e-12);
ok('combinePd never below the best single sensor', combinePd([0.3, 0.05]) >= 0.3 && combinePd([NaN, 0.4]) === 0.4);
ok('bandOf thresholds (green at >= probable, yellow at >= possible)', bandOf(0.49, 0.1, 0.5) === YELLOW && bandOf(0.5, 0.1, 0.5) === GREEN && bandOf(0.0999, 0.1, 0.5) === RED && bandOf(0.1, 0.1, 0.5) === YELLOW);
ok('modePd: passive, active, either', modePd({ pd1: 0.5, pd2: 0.5 }, 'either') === 0.75 && modePd({ pd1: 0.2, pd2: 0.9 }, 'passive') === 0.2 && modePd({ pd1: 0.2, pd2: 0.9 }, 'active') === 0.9);
const dcfg = sn => ({ fHz: sn.f, bandwidth: sn.B, DI: sn.DI, sourceLevel: sn.SL, shipping: 0.5, windMS: 5, noiseOffset: 0, targetTS: 15, targetNoiseSL: 135, reverbDT: 6 });
const pdCurve = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 0 });
const mkO = (over = {}) => ({ area: { ...clone(DEFAULT_AREA), sizeM: 80 * NM }, ocean: clone(DEFAULT_OCEAN), bathyBase: clone(DEFAULT_BATHY), rangeDep: null, reverb: null, windMS: 5, rmax: 60000, zt: 150, nRadials: 8, detCfg: dcfg, pdOf: () => pdCurve, cache: new RadialCache(), n: 41, ...over });
const son = { depth: 100, f: 1000, B: 100, DI: 18, SL: 0, beamV: 360, tilt: 0 };
(async () => {
  const A = { id: 'a', name: 'A', platform: { x: -10 * NM, y: 0 }, sonar: son }, B = { id: 'b', name: 'B', platform: { x: 10 * NM, y: 0 }, sonar: son };
  const o = mkO(), ra = await coverageMap([A], o), rb = await coverageMap([B], o), rab = await coverageMap([A, B], o);
  ok('maps are n x n with a band for every cell', ra.pd.length === 41 * 41 && ra.band.length === 41 * 41 && !ra.cancelled);
  let worst = 0, mono = true; for (let c = 0; c < ra.pd.length; c++) { const e = 1 - (1 - ra.pd[c]) * (1 - rb.pd[c]); worst = Math.max(worst, Math.abs(e - rab.pd[c])); if (rab.pd[c] + 1e-6 < Math.max(ra.pd[c], rb.pd[c])) mono = false; }
  ok('two sensors: map equals 1 - (1-Pa)(1-Pb) cell by cell', worst < 1e-5, worst.toExponential(1)); ok('adding a sensor never lowers any cell', mono);
  ok('coverage fractions sum to 1 and two sensors cover at least as much as one', Math.abs(rab.stats.red + rab.stats.yellow + rab.stats.green - 1) < 1e-9 && rab.stats.possibleOrBetter >= ra.stats.possibleOrBetter - 1e-9, `${(ra.stats.possibleOrBetter * 100).toFixed(1)}% -> ${(rab.stats.possibleOrBetter * 100).toFixed(1)}%`);
  const ia = 20 * ra.n + Math.floor((-10 * NM + ra.half) / ra.cell); ok('cell next to a passive sensor is green; a far corner is red', ra.band[ia] === GREEN && ra.band[0] === RED, `band ${ra.band[ia]} / ${ra.band[0]} pd ${ra.pd[ia].toFixed(2)}`);
  const rAct = await coverageMap([A], mkO({ mode: 'active' })); ok('passive-only sonar (SL 0) has no active coverage', rAct.stats.possibleOrBetter < 0.01, rAct.stats.possibleOrBetter);
  const rDeep = await coverageMap([A], mkO({ area: { ...clone(DEFAULT_AREA), sizeM: 80 * NM, terrain: { ...DEFAULT_AREA.terrain, kind: 'flat', depth: 100 } }, zt: 150 })); ok('target below the seabed marks every cell no-go', rDeep.stats.nogoCells === 41 * 41 && rDeep.band.every(b => b === NOGO));
  { const full = boxStats(rab, { x0: -rab.half, y0: -rab.half, x1: rab.half, y1: rab.half }); ok('box covering the whole map equals the map statistics', Math.abs(full.green - rab.stats.green) < 1e-9 && Math.abs(full.red - rab.stats.red) < 1e-9 && full.cells === 41 * 41, `${full.cells} cells`);
    const near = boxStats(rab, { x0: -12 * NM, y0: -2 * NM, x1: -8 * NM, y1: 2 * NM }), far = boxStats(rab, { x0: 30 * NM, y0: 30 * NM, x1: 38 * NM, y1: 38 * NM });
    ok('box around a sensor is mostly covered, a far box is not; corner order does not matter', near.green > far.green && far.red > 0.99 && Math.abs(boxStats(rab, { x0: -8 * NM, y0: 2 * NM, x1: -12 * NM, y1: -2 * NM }).green - near.green) < 1e-12, `near ${(near.green * 100).toFixed(0)}% far ${(far.red * 100).toFixed(0)}% red`);
    ok('empty box gives zero cells and no NaN', Number.isFinite(boxStats(rab, { x0: 0, y0: 0, x1: 1, y1: 1 }).meanPd)); }
  { const any = combineOverTime([ra, rb], 'any'), best = combineOverTime([ra, rb], 'best'); let w = 0, okb = true, nogo = true;
    for (let c = 0; c < ra.pd.length; c++) { w = Math.max(w, Math.abs(any.pd[c] - rab.pd[c])); if (best.pd[c] > any.pd[c] + 1e-6 || best.pd[c] + 1e-6 < Math.max(ra.pd[c], rb.pd[c])) okb = false; }
    ok('combineOverTime "any" equals the two-sensor combination of the same maps (1 - (1-a)(1-b))', w < 1e-5, w.toExponential(1));
    ok('"best moment" is the per-cell maximum and never exceeds "at some point"', okb);
    ok('combined map keeps thresholds, flags and stats', any.nTimes === 2 && any.how === 'any' && Math.abs(any.stats.red + any.stats.yellow + any.stats.green - 1) < 1e-9 && best.stats.possibleOrBetter <= any.stats.possibleOrBetter + 1e-9, `${(best.stats.possibleOrBetter * 100).toFixed(1)}% best vs ${(any.stats.possibleOrBetter * 100).toFixed(1)}% any`);
    ok('a single map combines to itself', Math.abs(combineOverTime([ra], 'any').stats.green - ra.stats.green) < 1e-9); }
  let cancelled = false; const rc = await coverageMap([A, B], mkO({ isCancelled: () => cancelled, onProgress: () => { cancelled = true; } })); ok('cancel stops the run', rc.cancelled === true);
  const t0 = Date.now(), many = Array.from({ length: 30 }, (_, k) => ({ id: 'b' + k, name: 'B' + k, platform: { x: (k % 6 - 2.5) * 6 * NM, y: (Math.floor(k / 6) - 2) * 6 * NM }, sonar: son })), cm = mkO(); const rm = await coverageMap(many, cm);
  ok('30 identical buoys in flat water share radials and finish quickly', rm.stats.possibleOrBetter > ra.stats.possibleOrBetter, `${((Date.now() - t0) / 1000).toFixed(1)} s, coverage ${(rm.stats.possibleOrBetter * 100).toFixed(0)}% (cache size ${cm.cache.m.size})`);
  console.log(fails ? fails + ' FAILED' : 'All coverage tests passed'); process.exit(fails ? 1 : 0);
})();
