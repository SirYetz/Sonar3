import { DEFAULT_AREA, DEFAULT_PLATFORMS, NM_M } from '../src/sim/area.js';
import { computeFan, computeRadial } from '../src/sim/radials.js';
import { planField } from '../src/sim/planfield.js';
import { sampleContact, summariseSeries, contactList, seriesFor, csvOf } from '../src/sim/detlog.js';
import { makePdCurve, noiseLevels } from '../src/physics/detection.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const mk = (terrain = {}) => ({ area: { ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, ...terrain } }, platform: { x: 0, y: 0 }, ocean: clone(DEFAULT_OCEAN), bathyBase: clone(DEFAULT_BATHY), rangeDep: null, sonar: { depth: 100, f: 1000, beamV: 360, tilt: 0 }, windMS: 5, rmax: 30000, nRadials: 8, shadowFloor: 30 });
const dcfg = { fHz: 1000, bandwidth: 100, DI: 18, sourceLevel: 215, shipping: 0.5, windMS: 5, noiseOffset: 0, targetTS: 15, targetNoiseSL: 125, reverbDT: 6 };
const pd = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 0 }), nl = noiseLevels(dcfg);
(async () => {
  const cfg = mk(), cache = new Map(), zt = 150, base = { zt, area: cfg.area, platform: cfg.platform, rmax: cfg.rmax, cfg: dcfg, pdCurve: pd, nl };
  const r1 = await computeRadial(cfg, 123.04, 'draft', { cache: { get: k => cache.get(k), set: (k, v) => cache.set(k, v) } }), r2 = await computeRadial(cfg, 123.0, 'draft', { cache: { get: k => cache.get(k), set: (k, v) => cache.set(k, v) } });
  ok('Bearings are rounded to 0.1 deg and share the cache (uniform terrain: one radial for all)', r1.bearing === 123 && r2.cached === true);
  const fan = await computeFan(cfg, 'draft', {}), P = planField(fan, { ...base, n: 61 });
  { let worst = 0, k = 0; const n = 61, mid = 30, cell = P.cell;
    for (let ix = mid + 3; ix < n - 2; ix += 4) { const r = (ix - mid + 0.5) * cell, a = sampleContact(r1.field, r, { ...base, bearing: 90 }), c = P.pd1[mid * n + ix]; if (a.valid) { worst = Math.max(worst, Math.abs(a.pd1 - c)); k++; } }
    ok('Single-radial sample agrees with the plan-view map along the same radial (PD within 0.12)', k > 3 && worst < 0.12, `${k} pts, worst ${worst.toFixed(3)}`); }
  { const a = sampleContact(r1.field, 3000, { ...base, bearing: 90 }), b = sampleContact(r1.field, 25000, { ...base, bearing: 90 });
    ok('Close contact has lower TL and higher passive PD than a far one', a.TL < b.TL && a.pd1 >= b.pd1, `${a.TL.toFixed(1)} dB/${a.pd1.toFixed(2)} vs ${b.TL.toFixed(1)} dB/${b.pd1.toFixed(2)}`); }
  ok('Beyond the radial range is reported as out of range with PD 0', (q => !q.inRange && q.pd1 === 0)(sampleContact(r1.field, 40000, { ...base, bearing: 90 })));
  { const sh = sampleContact(r1.field, 3000, { ...base, zt: 5000, bearing: 90 }); ok('Contact below the seabed is invalid with PD 0', !sh.valid && sh.pd1 === 0 && sh.pd2 === 0); }
  { const S = [{ t: 0, pd1: 0.1, pd2: 0, range: 20000 }, { t: 60, pd1: 0.4, pd2: 0.6, range: 15000 }, { t: 120, pd1: 0.7, pd2: 0.9, range: 10000 }, { t: 180, pd1: 0.2, pd2: 0.9, range: 12000 }], R = summariseSeries(S, 0.5);
    ok('Series summary: first detection time/range and fraction of time', R.passive.first === 120 && R.passive.firstRange === 10000 && R.active.first === 60 && near(R.passive.fraction, 0.25, 1e-9) && near(R.active.fraction, 0.75, 1e-9));
    ok('Series that never reaches the threshold has no first detection', summariseSeries([{ t: 0, pd1: 0.1, pd2: 0.1, range: 1 }], 0.5).passive.first === null); }
  { const mkp = (id, side, kind) => ({ id, name: id, side, kind, x: 0, y: 0, z: 0, course: 0, speed: 0 }), L = [mkp('own', 'blue', 'surface'), mkp('c1', 'red', 'submarine'), mkp('f', 'blue', 'surface'), mkp('r2', 'red', 'surface'), mkp('h', 'red', 'helicopter'), mkp('n', 'neutral', 'submarine'), mkp('b', 'red', 'buoy')];
    ok('Contacts of the sensor unit: the target unit always, plus hostile (other-side) surface ships and submarines; not friendlies, aircraft or buoys', JSON.stringify(contactList(L, 'own', 'c1').map(c => c.id)) === JSON.stringify(['c1', 'r2', 'n']));
    ok('The target unit is included even if it is on the sensor\'s side', contactList([L[0], mkp('x', 'blue', 'surface')], 'own', 'x').length === 1 && contactList([L[0], mkp('x', 'blue', 'surface')], 'own', null).length === 0);
    ok('Any unit can be the sensor: from the red submarine, the blue ships are contacts and it never lists itself', JSON.stringify(contactList(L, 'c1', null).map(c => c.id)) === JSON.stringify(['own', 'f', 'n'])); }
  { const rows = [{ t: 0, c: { a: { range: 9144, bearing: 45, TL: 80, pd1: 0.1, pd2: 0.9 }, b: { range: 18288, bearing: 90, TL: NaN, pd1: 0, pd2: 0 } } }, { t: 60, c: { a: { range: 4572, bearing: 46, TL: 70, pd1: 0.6, pd2: 1 } } }];
    ok('seriesFor picks one contact and skips rows where it is missing', seriesFor(rows, 'a').length === 2 && seriesFor(rows, 'b').length === 1 && seriesFor(rows, 'b')[0].range === 18288);
    const csv = csvOf(rows, [{ id: 'a', name: 'Contact "A"' }, { id: 'b', name: 'B' }]).split('\n');
    ok('CSV: header quotes names (and doubles quotes), one line per sample, range in kyd, PD in %, blanks for missing', csv[0].startsWith('time_s,"Contact ""A"" range_kyd"') && csv[1].startsWith('0,10.000,45.0,80.0,10.0,90.0,20.000,90.0,,0.0,0.0') && csv[2].startsWith('60,5.000,46.0,70.0,60.0,100.0,,,,,') && csv.length === 4, csv[1] + ' | ' + csv[2]); }
  console.log(fails ? fails + ' FAILED' : 'All detlog tests passed'); process.exit(fails ? 1 : 0);
})();
