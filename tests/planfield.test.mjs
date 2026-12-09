import { DEFAULT_AREA, NM_M } from '../src/sim/area.js';
import { computeFan } from '../src/sim/radials.js';
import { planField, sliceAtDepth, radialRanges } from '../src/sim/planfield.js';
import { makePdCurve, noiseLevels, analyseRow, fomPassive, snrPassive } from '../src/physics/detection.js';
import { sampleTL } from '../src/physics/tl.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const mk = (terrain = {}, over = {}) => ({ area: { ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, ...terrain } }, platform: { x: 0, y: 0 }, ocean: clone(DEFAULT_OCEAN), bathyBase: clone(DEFAULT_BATHY), rangeDep: null,
  sonar: { depth: 100, f: 1000, beamV: 360, tilt: 0 }, windMS: 5, rmax: 30000, nRadials: 8, shadowFloor: 30, ...over });
const dcfg = { fHz: 1000, bandwidth: 100, DI: 18, sourceLevel: 215, shipping: 0.5, windMS: 5, noiseOffset: 0, targetTS: 15, targetNoiseSL: 125, reverbDT: 6 };
const pd = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 0 }), nl = noiseLevels(dcfg);
const synth = TLv => ({ nr: 100, nz: 10, dr: 300, dz: 100, rmax: 30000, zmax: 1000, TL: new Float32Array(1000).fill(TLv), TLb: new Float32Array(1000).fill(TLv) });
(async () => {
  const cfg = mk(), fan = await computeFan(cfg, 'draft', {}), zt = 150, n = 61;
  const P = planField(fan, { zt, area: cfg.area, platform: cfg.platform, rmax: cfg.rmax, cfg: dcfg, pdCurve: pd, nl, n });
  { let worst = 0; for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) { const a = P.TL[iy * n + ix], b = P.TL[(n - 1 - iy) * n + ix]; if (Number.isNaN(a) !== Number.isNaN(b)) worst = 99; else if (!Number.isNaN(a)) worst = Math.max(worst, Math.abs(P.pd1[iy * n + ix] - P.pd1[ix * n + (n - 1 - iy)]), Math.abs(a - b) / 100); }
    ok('Uniform area: PD and TL maps are exactly rotation/mirror symmetric', worst < 1e-5, worst.toExponential(1)); }
  { const field = fan.radials[0].result, row = analyseRow(field, dcfg, pd, nl, zt, 0.5), R = P.ranges[0];
    ok('Plan-view radial ranges equal the section view (analyseRow) first/max ranges (passive and active)', near(R.first1, row.firstRange1, 1e-6) && near(R.first2, row.firstRange2, 1e-6) && near(R.max1, row.maxRange1, 1e-6) && near(R.max2, row.maxRange2, 1e-6), `first1 ${R.first1.toFixed(0)} vs ${row.firstRange1.toFixed(0)}, max2 ${R.max2.toFixed(0)} vs ${row.maxRange2.toFixed(0)}`); }
  { const c = 40 * n + 45, x = -P.extent + 45.5 * P.cell, y = -P.extent + 40.5 * P.cell, v = P.at(x, y); ok('Point query equals the grid value at a cell centre and is finite elsewhere', near(v.TL, P.TL[c], 1e-4) && near(v.pd1, P.pd1[c], 1e-6) && Number.isFinite(P.at(1234, 5678).TL) && !P.at(1e6, 0).inRange); }
  { const mid = Math.floor(n / 2), cell = P.cell; let rEdge = null; for (let ix = mid + 1; ix < n; ix++) { if (P.pd1[mid * n + ix] < 0.5) { rEdge = (ix - mid) * cell; break; } }
    ok('The 50% contour along the +x axis on the map matches the radial first-drop range within 1.5 cells', rEdge !== null && near(rEdge, P.ranges[0].first1, 1.5 * cell), `map ${rEdge} vs radial ${P.ranges[0].first1.toFixed(0)}`); }
  { const r1 = P.ranges[0].first1, TLat = sampleTL(fan.radials[0].result, r1, zt), fom = fomPassive(dcfg, nl, pd);
    ok('Closed form: at the passive detection range TL equals the figure of merit (sigma 0) within 0.3 dB', near(TLat, fom, 0.3), `TL ${TLat.toFixed(2)} FOM ${fom.toFixed(2)}`); }
  { // azimuth interpolation with synthetic radials: 4 radials 0/90/180/270 deg with TL 60/80/60/80
    const f4 = { uniform: false, radials: [0, 90, 180, 270].map((b, i) => ({ bearing: b, result: synth(i % 2 ? 80 : 60) })) };
    const area = clone(DEFAULT_AREA), Q = planField(f4, { zt: 500, area, platform: { x: 0, y: 0 }, rmax: 30000, cfg: dcfg, pdCurve: pd, nl, n: 41, extent: 15000 }), m = 41;
    const at = (ix, iy) => Q.TL[iy * m + ix], c = (m - 1) / 2;
    ok('Azimuth blend: bearing 045 (x=y) is the dB mean of the 0 and 90 radials (70 dB)', near(at(c + 5, c + 5), 70, 0.01), at(c + 5, c + 5).toFixed(3));
    ok('Azimuth blend: bearing 135 (x=-y... south-east) is 70 dB, 225 is 70 dB, 315 is 70 dB (wrap-around uses radial 270 and 0)', near(at(c + 5, c - 5), 70, 0.01) && near(at(c - 5, c - 5), 70, 0.01) && near(at(c - 5, c + 5), 70, 0.01));
    ok('Azimuth blend: cells near the 0 deg axis are close to 60, near 90 deg close to 80', at(c, c + 10) < 63 && at(c + 10, c) > 77, `${at(c, c + 10).toFixed(2)} / ${at(c + 10, c).toFixed(2)}`); }
  { // seabed validity: slope area, shallow water to the west; target at 800 m is underground there
    const sl = { type: 'slope', bearing: 90, start: 0, end: 20000, shallowDepth: 300, depth: 3000 }, c2 = mk(sl, { rmax: 20000 }), f2 = await computeFan(c2, 'draft', {});
    const Q = planField(f2, { zt: 800, area: c2.area, platform: { x: 0, y: 0 }, rmax: 20000, cfg: dcfg, pdCurve: pd, nl, n: 41 }), m = 41, c = 20;
    ok('Target below the seabed is invalid with PD 0 (west, 300 m water); valid in deep water to the east', Q.valid[c * m + 3] === 0 && Q.pd1[c * m + 3] === 0 && Q.pd2[c * m + 3] === 0 && Q.valid[c * m + 38] === 1);
    const lo = sliceAtDepth(f2.radials[0].result, 100, null); ok('sliceAtDepth without a seabed profile treats everything as valid', lo.ok.every(v => v === 1)); }
  { const sm = { type: 'seamount', smX: 12000, smY: 0, smHeight: 2700, smWidth: 3000 }, c3 = mk(sm, { nRadials: 36 }), f3 = await computeFan(c3, 'draft', {});
    const Q = planField(f3, { zt: 150, area: c3.area, platform: { x: 0, y: 0 }, rmax: c3.rmax, cfg: dcfg, pdCurve: pd, nl, n: 61 });
    ok('Off-centre seamount: not uniform, 36 radials, map is NOT symmetric', !Q.uniform && f3.radials.length === 36 && Math.abs(Q.pd1[30 * 61 + 50] - Q.pd1[30 * 61 + 10]) > 0.001 || Q.ranges[9].first1 !== Q.ranges[27].first1);
    ok('Plan view carries the explicit "reverberation not included" flag', Q.reverbIncluded === false); }
  // Reverberation in the plan view: a radial's 2-way ranges equal the section view's analyseRow with an independently computed reverb (same env, same SL).
  { const rv = { enabled: true, pulse: 0.1, beamH: 20, Sv: -75, dslEnabled: false, dslDepth: 400, dslThickness: 150, dslSv: -65, DTrev: 6 };
    const cfgR = mk({}, { reverb: rv, nRadials: 4 }), fanR = await computeFan(cfgR, 'draft', {}), PR = planField(fanR, { zt, area: cfgR.area, platform: cfgR.platform, rmax: cfgR.rmax, cfg: dcfg, pdCurve: pd, nl, n });
    const { fanJobParams } = await import('../src/sim/radials.js'), { computeFieldJob } = await import('../src/physics/job.js'), { buildEnvironment } = await import('../src/physics/environment.js'), { computeTL } = await import('../src/physics/tl.js'), { computeReverb } = await import('../src/physics/reverb.js');
    const jp = fanJobParams(cfgR, fanR.radials[0].bearing, 'draft'), env = buildEnvironment({ ocean: jp.ocean, bathy: jp.bathy, rmax: jp.rmax, fHz: jp.fHz, windMS: jp.windMS, rangeDep: jp.rangeDep });
    const full = computeTL(env, { rmax: jp.rmax, zs: jp.zs, fHz: jp.fHz, windMS: jp.windMS, ...jp.q, maxAngleDeg: 80, beamWidthDeg: jp.beamV, tiltDeg: jp.tilt, zmax: env.maxDepth, shadowFloorDB: jp.shadowFloor });
    const rev = computeReverb(env, full, { sourceLevel: dcfg.sourceLevel, zs: jp.zs }, rv), row = analyseRow(fanR.radials[0].result, dcfg, pd, nl, zt, 0.5, rev), R = PR.ranges[0];
    let worst = 0; for (let j = 0; j < rev.RL.length; j++) if (rev.RL[j] > -300) worst = Math.max(worst, Math.abs(rev.RL[j] - (fanR.radials[0].result.rev.RL[j] + dcfg.sourceLevel)));
    ok('Reverb carried by the radial equals an independent computeReverb (RL, dB)', worst < 1e-3, worst.toExponential(1));
    ok('Plan-view active ranges with reverb equal analyseRow with reverb', near(R.first2, row.firstRange2, 1e-6) && near(R.max2, row.maxRange2, 1e-6), `first2 ${R.first2.toFixed(0)} vs ${row.firstRange2.toFixed(0)}, max2 ${R.max2.toFixed(0)} vs ${row.maxRange2.toFixed(0)}`);
    ok('Reverb flag set, and active range not larger than noise-only', PR.reverbIncluded === true && R.max2 <= P.ranges[0].max2 + 1e-6, `reverb ${R.max2.toFixed(0)} noise-only ${P.ranges[0].max2.toFixed(0)}`);
    const pt = PR.at(5000, 0), pn = P.at(5000, 0); ok('Point PD with reverb is finite and <= noise-only', Number.isFinite(pt.pd2) && pt.pd2 <= pn.pd2 + 1e-9, `${pt.pd2.toFixed(3)} vs ${pn.pd2.toFixed(3)}`); }
  console.log(fails ? fails + ' FAILED' : 'All planfield tests passed'); process.exit(fails ? 1 : 0);
})();
