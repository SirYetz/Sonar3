import { soundSpeed, absorptionFG, absorptionThorp } from '../src/physics/seawater.js';
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { marchRay } from '../src/physics/raytrace.js';
import { computeTL, sampleTL } from '../src/physics/tl.js';
import { makePdCurve, Qinv, Qfunc } from '../src/physics/detection.js';
import { bottomLossDB, BOTTOM_TYPES, surfaceLossDB } from '../src/physics/boundary.js';
import { ambientNoiseSpectrum } from '../src/physics/noise.js';

let fails = 0;
const ok = (name, cond, info = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!cond) fails++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// 1. sound speed
const c0 = soundSpeed(10, 35, 0);
ok('Mackenzie c(10C,35ppt,0m) ~1489.8', near(c0, 1489.8, 0.5), c0.toFixed(2));
ok('Mackenzie c(4C,35,4000m) ~1534 (deep ocean)', near(soundSpeed(4, 35, 4000), 1531.6, 4), soundSpeed(4, 35, 4000).toFixed(1));

// 2. absorption vs Thorp
for (const f of [0.5, 1, 5, 10, 50]) {
  const fg = absorptionFG(f, 4, 35, 1000), th = absorptionThorp(f);
  ok(`Absorption FG vs Thorp @${f} kHz within x2`, fg / th > 0.5 && fg / th < 2, `FG=${fg.toFixed(3)} Thorp=${th.toFixed(3)} dB/km`);
}

// helper: constant-speed environment, no absorption
function makeIso(depth = 20000) {
  const env = buildEnvironment({ bathy: { ...DEFAULT_BATHY, depth }, rmax: 12000, fHz: 1000, windMS: 0 });
  env.sample = (r, z, o) => { o.c = 1500; o.cz = 0; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; };
  env.alphaAt = () => 0; env.cAt = () => 1500; env.rhoAt = () => 1030;
  return env;
}
// 3. isovelocity: direct + surface-image incoherent sum
{
  const env = makeIso();
  const zs = 100, rmax = 10000;
  const f = computeTL(env, { rmax, zs, fHz: 1000, windMS: 0, nr: 200, nz: 200, nRays: 2500, maxAngleDeg: 85, zmax: 1000, shadowFloorDB: 200, lloyd: false });
  for (const [r, z] of [[2025, 100], [5025, 250], [8025, 60]]) {
    const rd = Math.hypot(r, z - zs), rs = Math.hypot(r, z + zs);
    const exp = -10 * Math.log10(1 / rd ** 2 + 1 / rs ** 2);
    const got = sampleTL(f, r, z);
    ok(`Isovelocity TL at r=${r} z=${z}`, near(got, exp, 1.0), `got ${got.toFixed(2)} dB expected ${exp.toFixed(2)} dB`);
  }
}
// 4. linear gradient: turning depth
{
  const env = makeIso();
  const g = 0.05, c00 = 1500;
  env.sample = (r, z, o) => { o.c = c00 + g * z; o.cz = g; o.czz = 0; o.cr = 0; o.crr = 0; o.crz = 0; };
  const zs = 500, a0 = 10 * Math.PI / 180;
  const cs = c00 + g * zs, cTurn = cs / Math.cos(a0), zTurn = (cTurn - c00) / g;
  let zmax = 0, rAtMax = 0;
  marchRay(env, a0, { rmax: 12000, ds: 10, zs, fHz: 1000, windMS: 0 }, s => { if (s.z1 > zmax) { zmax = s.z1; rAtMax = s.r1; } return true; });
  ok('Linear-gradient ray turning depth', near(zmax, zTurn, 3), `got ${zmax.toFixed(1)} expected ${zTurn.toFixed(1)}`);
  // radius of curvature R = c/(g cos a)-> horizontal distance to apex = R (sin a0 + ...) ; arc: r_apex = R(sin(0)-sin(-a0)) with turning at horizontal
  const R = cs / (g * Math.cos(a0));
  ok('Linear-gradient apex range', near(rAtMax, R * Math.sin(a0), 40), `got ${rAtMax.toFixed(0)} expected ${(R * Math.sin(a0)).toFixed(0)}`);
}
// 5. detection statistics
{
  ok('Qinv(1e-4)=3.719', near(Qinv(1e-4), 3.719, 0.01), Qinv(1e-4).toFixed(3));
  ok('Q(Qinv(0.3))=0.3', near(Qfunc(Qinv(0.3)), 0.3, 1e-4));
  const pd = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 0 });
  const exp = -9.13; // exact chi-square detector (Gaussian deflection approximation gave -9.30)
  ok('DT50 theory (BT=1000, Pfa=1e-4)', near(pd.DT50, exp, 0.05), `got ${pd.DT50.toFixed(2)} dB expected ${exp.toFixed(2)} dB`);
  let mono = true; for (let s = -60; s < 40; s += 0.5) if (pd(s + 0.5) < pd(s) - 1e-6) mono = false;
  ok('Pd monotonic in SNR', mono);
  const pdf = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 100, integrationTime: 10, sigmaDB: 8 });
  ok('Fluctuation flattens the Pd curve', pdf(pdf.DT50 + 10) < pd(pd.DT50 + 10) && pdf(pdf.DT50 - 10) > pd(pd.DT50 - 10));
  const pm = makePdCurve({ mode: 'manual', manualDT: 12, detSpreadDB: 2, sigmaDB: 0 });
  ok('Manual DT gives Pd=0.5 at DT', near(pm(12), 0.5, 0.01), pm(12).toFixed(3));
}
// 6. boundaries
{
  const row = [1, 5, 10, 20, 30, 60, 90].map(d => bottomLossDB(d * Math.PI / 180, 1000, 1500, 1027, BOTTOM_TYPES.fineSand).toFixed(2));
  console.log('INFO fine sand bottom loss at grazing 1,5,10,20,30,60,90 deg:', row.join(' '));
  const rk = [1, 5, 10, 30, 90].map(d => bottomLossDB(d * Math.PI / 180, 1000, 1500, 1027, BOTTOM_TYPES.rock).toFixed(2));
  console.log('INFO rock bottom loss:', rk.join(' '));
  const cl = [1, 5, 10, 30, 90].map(d => bottomLossDB(d * Math.PI / 180, 1000, 1500, 1027, BOTTOM_TYPES.clay).toFixed(2));
  console.log('INFO clay bottom loss:', cl.join(' '));
  ok('Normal-incidence sand loss ~ Rayleigh', near(bottomLossDB(Math.PI / 2, 1000, 1500, 1027, { ...BOTTOM_TYPES.fineSand, attDBperLambda: 0 }), -20 * Math.log10(Math.abs((BOTTOM_TYPES.fineSand.rho * 1500 * BOTTOM_TYPES.fineSand.cRatio - 1027 * 1500) / (BOTTOM_TYPES.fineSand.rho * 1500 * BOTTOM_TYPES.fineSand.cRatio + 1027 * 1500))), 0.05));
  console.log('INFO surface loss 1 kHz wind 10 at 5,20 deg:', surfaceLossDB(5 * Math.PI / 180, 1000, 10).toFixed(2), surfaceLossDB(20 * Math.PI / 180, 1000, 10).toFixed(2));
  const n = ambientNoiseSpectrum(1000, 0.5, 5);
  console.log('INFO ambient noise 1 kHz, shipping .5, wind 5:', n.total.toFixed(1), 'dB re uPa^2/Hz (Wenz ~ 60-65 expected)');
  ok('Ambient noise plausible @1kHz', n.total > 50 && n.total < 75);
}
// 7. full environment smoke + energy sanity (winter duct)
{
  const env = buildEnvironment({ ocean: { ...DEFAULT_OCEAN, surfaceTemp: 12, mixedLayerDepth: 150, thermoclineThickness: 300, deepTemp: 5 }, rmax: 40000, fHz: 1000, windMS: 5 });
  const t0 = Date.now();
  const f = computeTL(env, { rmax: 40000, zs: 50, fHz: 1000, windMS: 5, nr: 400, nz: 200, nRays: 1500 });
  console.log('INFO TL grid time ms', Date.now() - t0);
  const pt = [[5000, 50], [20000, 50], [40000 - 100, 50], [10000, 800]].map(([r, z]) => `${r / 1000}km@${z}m: ${sampleTL(f, r, z).toFixed(1)}`);
  console.log('INFO TL winter duct, source 50 m:', pt.join(' | '));
  ok('TL within a duct beats spherical spreading at long range', sampleTL(f, 20000, 50) < 20 * Math.log10(20000) + 0.001 * 20);
}
console.log(fails ? `\n${fails} FAILED` : '\nAll tests passed');
process.exit(fails ? 1 : 0);
