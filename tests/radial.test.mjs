import { DEFAULT_AREA, NM_M } from '../src/sim/area.js';
import { terrainProfile, radialBathy, azimuthallyUniform, radialSignature } from '../src/sim/radial.js';
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeFieldJob } from '../src/physics/job.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
const area = (t) => ({ ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, ...t } }), RM = 60000;
{ const A = area({}), p0 = terrainProfile(A, 0, 0, 0, RM), p1 = terrainProfile(A, 5000, -3000, 137, RM);
  ok('Flat area: every radial is the constant depth', p0.every(v => v === 3000) && p1.every(v => v === 3000) && p0.length === Math.ceil(RM / 100) + 2); }
{ const A = area({ type: 'seamount', smX: 7000, smY: -2000, smHeight: 2000, smWidth: 6000 }), ref = terrainProfile(A, 7000, -2000, 0, RM);
  const worst = [30, 90, 200, 315].map(b => maxDiff(ref, terrainProfile(A, 7000, -2000, b, RM)));
  ok('Seamount centred on the platform: radials on all bearings identical (within 0.5 m)', Math.max(...worst) < 0.5, worst.map(x => x.toFixed(3)).join(' '));
  ok('...and the platform is flagged azimuthally uniform; off-centre is not', azimuthallyUniform(A, 7000, -2000) && !azimuthallyUniform(A, 0, 0)); }
{ const A = area({ type: 'slope', bearing: 90, start: -10 * NM_M, end: 10 * NM_M, shallowDepth: 200, depth: 3000 });
  const east = terrainProfile(A, -20 * NM_M, 0, 90, 40 * NM_M), grad = (3000 - 200) / (20 * NM_M);
  ok('Slope, radial along the slope direction: matches the linear formula (within 2 m)', east.every((v, k) => { const s = -20 * NM_M + k * 100; const t = Math.min(1, Math.max(0, (s + 10 * NM_M) / (20 * NM_M))); return near(v, 200 + 2800 * t, 2); }));
  const north = terrainProfile(A, 3000, -30000, 0, RM); ok('Slope, radial across the slope direction (due north): depth constant within 3 m (great-circle meridians are not straight in the area plane: 1.5 m measured over 60 km at 3 km offset)', maxDiff(north, north.map(() => north[0])) < 3);
  const diag = terrainProfile(A, -5 * NM_M, 0, 45, 5 * NM_M), mid = Math.floor(diag.length / 2);
  const expRate = grad * Math.sin(45 * Math.PI / 180);
  ok('Slope, radial at 45 degrees: rate is gradient * cos(45) (within 3%)', near((diag[mid + 20] - diag[mid - 20]) / (40 * 100), expRate, 0.03 * expRate), ((diag[mid + 20] - diag[mid - 20]) / 4000).toFixed(4) + ' vs ' + expRate.toFixed(4));
  ok('Reversed radial of a slope is the mirror: depth at far end equals depth at the near end of the reverse', near(terrainProfile(A, 0, 0, 90, 20000)[200], terrainProfile(A, 20000, 0, 270, 20000)[0], 2)); }
{ const A = area({ type: 'slope', bearing: 90, start: 0, end: 20000 }), s0 = radialSignature(A, 0, 0, 0, RM), s1 = radialSignature(A, 100, 0, 0, RM), s2 = radialSignature(A, 0, 0, 90, RM), s3 = radialSignature(A, 0, 0, 90, RM);
  ok('Signature: stable for identical radials, differs between different terrain slices', s2 === s3 && s0 !== s2); }
{ // engine integration: a sampled flat radial gives exactly the same TL as the parametric flat bathymetry; a sampled slope gives the same TL as the parametric slope
  const job = (b) => computeFieldJob({ ocean: DEFAULT_OCEAN, bathy: b, rmax: 40000, fHz: 1000, windMS: 5, zs: 100, q: { nRays: 600, nr: 200, nz: 100 }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: null }).field;
  const A = area({}), f1 = job({ ...DEFAULT_BATHY, type: 'flat', depth: 3000 }), f2 = job(radialBathy(A, DEFAULT_BATHY, 0, 0, 77, 40000));
  ok('Sampled flat radial == parametric flat (TL grids equal)', f1.nr === f2.nr && f1.nz === f2.nz && maxDiff(f1.TL, f2.TL) < 1e-3, maxDiff(f1.TL, f2.TL).toExponential(1));
  const B = { ...DEFAULT_BATHY, type: 'slope', shallowDepth: 200, depth: 3000, rStart: 10000, rEnd: 30000 }, S = area({ type: 'slope', bearing: 90, start: 10000, end: 30000, shallowDepth: 200, depth: 3000 });
  const g1 = job(B), g2 = job(radialBathy(S, DEFAULT_BATHY, 0, 0, 90, 40000)); let n = 0, tot = 0; for (let i = 0; i < g1.TL.length; i++) { tot += Math.abs(g1.TL[i] - g2.TL[i]); n++; }
  ok('Sampled slope radial matches the parametric slope (mean |dTL| < 0.1 dB)', tot / n < 0.1 && g1.zmax === g2.zmax || tot / n < 0.1, (tot / n).toFixed(3) + ' dB'); }
{ const A = area({ type: 'seamount', smX: 30000, smY: 0, smHeight: 2500, smWidth: 4000 }), R = radialBathy(A, DEFAULT_BATHY, 0, 0, 90, RM), env = buildEnvironment({ ocean: DEFAULT_OCEAN, bathy: R, rmax: RM, fHz: 1000, windMS: 5 });
  ok('Engine bathymetry from a sampled radial: peak near 500 m at 30 km, 3000 m at the sonar', near(env.bottomDepth(30000), 500, 5) && near(env.bottomDepth(0), 3000, 5) && env.maxDepth >= 2990);
  ok('radialBathy keeps the user bottom settings and is JSON-safe', radialBathy(A, { ...DEFAULT_BATHY, bottomType: 'clay' }, 0, 0, 0, 1000).bottomType === 'clay' && JSON.parse(JSON.stringify(R)).profile.length === R.profile.length); }
console.log(fails ? fails + ' FAILED' : 'All radial tests passed'); process.exit(fails ? 1 : 0);
