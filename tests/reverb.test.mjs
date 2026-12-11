
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeTL } from '../src/physics/tl.js';
import { computeReverb, surfaceScatteringDB, bottomScatteringDB } from '../src/physics/reverb.js';
let fails = 0; const ok = (n, c, i='') => { console.log((c?'PASS ':'FAIL ')+n+'  '+i); if(!c) fails++; };
const d = x => x*Math.PI/180;
console.log('INFO surface Ss 1kHz, 10 m/s: 10deg', surfaceScatteringDB(d(10),1000,10).toFixed(1), ' 30deg', surfaceScatteringDB(d(30),1000,10).toFixed(1));
ok('Surface Ss rises with wind', surfaceScatteringDB(d(20),1000,15) > surfaceScatteringDB(d(20),1000,5));
ok('Surface Ss plausible (-60..-20 dB)', surfaceScatteringDB(d(20),1000,10) > -60 && surfaceScatteringDB(d(20),1000,10) < -20);
ok('Lambert: 90deg = mu', Math.abs(bottomScatteringDB(Math.PI/2,'fineSand') - -27) < 1e-6);
// isovelocity, perfect surface, volume only: RL_vol analytic = SL + Sv + 10log(c tau/2 * r * Theta * integral I^2 dz)
const env = buildEnvironment({ bathy: {...DEFAULT_BATHY, depth: 1000, bottomExtraLoss: 60}, rmax: 10000, fHz: 1000, windMS: 0 });
env.sample = (r,z,o)=>{o.c=1500;o.cz=0;o.czz=0;o.cr=0;o.crr=0;o.crz=0}; env.alphaAt=()=>0; env.cAt=()=>1500; env.rhoAt=()=>1030;
const field = computeTL(env,{rmax:10000,zs:100,fHz:1000,windMS:0,nr:100,nz:100,nRays:2500,maxAngleDeg:85,zmax:1000,shadowFloorDB:200});
const cfg = { sourceLevel: 200, zs: 100 };
const rv = { pulse: 0.1, beamH: 30, Sv: -70, dslEnabled:false };
const R = computeReverb(env, field, cfg, rv);
// analytic volume reverb at r=5000 using direct + surface image paths for I
const j = 49, r = (j+0.5)*field.dr; let integ = 0;
for (let i=0;i<100;i++){ const z=(i+0.5)*10; const rd=Math.hypot(r,z-100), rs=Math.hypot(r,z+100); const I=1/rd**2+1/rs**2; integ += Math.pow(10,-70/10)*I*I*10; }
const exp = 200 + 10*Math.log10(75*r*(30*Math.PI/180)*integ);
ok('Volume reverb matches analytic (direct+image paths)', Math.abs(R.RLv[j]-exp) < 2.5, `got ${R.RLv[j].toFixed(1)} exp ${exp.toFixed(1)}`);
const r2 = [1000,3000,6000,9000].map(x=>R.RLv[Math.floor(x/field.dr)].toFixed(0));
console.log('INFO RL vol vs range (1,3,6,9 km):', r2.join(' '), ' RL surf:', [1000,3000,6000,9000].map(x=>R.RLs[Math.floor(x/field.dr)].toFixed(0)).join(' '), ' RL bot:', [1000,3000,6000,9000].map(x=>R.RLb[Math.floor(x/field.dr)].toFixed(0)).join(' '));
ok('Reverb finite and decreasing with range', R.RLv[10] > R.RLv[90]);
{ // narrow beam must reduce reverberation and the on-axis TL must be unchanged
  const fb = computeTL(env,{rmax:10000,zs:100,fHz:1000,windMS:0,nr:100,nz:100,nRays:2500,maxAngleDeg:85,zmax:1000,shadowFloorDB:200,beamWidthDeg:20,tiltDeg:0});
  const Rb = computeReverb(env, fb, cfg, rv);
  ok('Narrow beam lowers volume reverb', Rb.RLv[49] < R.RLv[49] - 1, `${Rb.RLv[49].toFixed(1)} vs ${R.RLv[49].toFixed(1)}`);
  const i = Math.floor(100/10)*100 + 49; // z=100..., on-axis cell
  ok('Beam-limited TL equals full TL near the beam axis', Math.abs(fb.TLb[10*100+49] - fb.TL[10*100+49]) < 1.5, `${fb.TLb[10*100+49].toFixed(1)} vs ${fb.TL[10*100+49].toFixed(1)}`);
}
// v86 (user field test 2026-12-11): deep water off a slope, VDS 1 kHz at 100 m, 30 deg vertical beam, silt. The last in-beam rays of the first
// bottom-bounce family land at about 14.4 kyd; counting only ray centre lines made bottom reverberation drop about 31 dB in ONE range cell there,
// which drew a vertical line through the whole 2-way SE / PD picture. Now each landing is spread over its first Fresnel zone (triangle, same
// energy) and the boundary is never darker than the field next to it: a fade over about 2 kyd.
{
  const KYD = 914.4, rmax = 65 * KYD;
  const water = { mode: 'points', nodes: [[0, 21], [16, 21], [50, 19], [100, 17.5], [200, 14], [400, 9], [600, 6], [883, 4.5], [1200, 3.6], [2000, 2.6], [3000, 2], [4300, 1.6]].map(([z, T]) => ({ z, T, S: z < 200 ? 35.6 : 34.6 })) };
  const knots = [[0, 1350], [15 * KYD, 2150], [23 * KYD, 2400], [65 * KYD, 4250]];
  const depthAt = r => { for (let k = 1; k < knots.length; k++) if (r <= knots[k][0]) { const [r0, d0] = knots[k - 1], [r1, d1] = knots[k]; return d0 + (d1 - d0) * (r - r0) / (r1 - r0); } return 4250; };
  const profile = Array.from({ length: Math.ceil(rmax * 1.05 / 100) + 2 }, (_, k) => depthAt(k * 100));
  const envS = buildEnvironment({ ocean: water, bathy: { type: 'sampled', profile, profileStep: 100, depth: 4250, bottomType: 'silt' }, rmax, fHz: 1000, windMS: 5 });
  const o = { rmax, zs: 100, fHz: 1000, windMS: 5, nr: 500, nz: 220, nRays: 1500, maxAngleDeg: 80, beamWidthDeg: 30, tiltDeg: 0, zmax: envS.maxDepth, shadowFloorDB: 30 };
  const rvS = { enabled: true, pulse: 0.1, beamH: 20, Sv: -75, dslEnabled: false }, cfgS = { sourceLevel: 215, zs: 100 };
  const Fn = computeTL(envS, o), Rn = computeReverb(envS, Fn, cfgS, rvS);
  const Fo = computeTL(envS, { ...o, fresnelSpread: false, boundaryFloor: false }), Ro = computeReverb(envS, Fo, cfgS, rvS);
  const maxStep = (A, k0, k1) => { let m = 0, at = 0; for (let j = Math.round(k0 * KYD / Fn.dr); j < Math.round(k1 * KYD / Fn.dr); j++) { const d = Math.abs(A[j + 1] - A[j]); if (A[j] > -300 && A[j + 1] > -300 && d > m) { m = d; at = (j + 1) * Fn.dr / KYD; } } return [m, at]; };
  const [so, ao] = maxStep(Ro.RLb, 5, 40), [sn, an] = maxStep(Rn.RLb, 5, 40), [tn] = maxStep(Rn.RL, 5, 40);
  ok('slope case: the old model had the bottom-reverberation cliff (> 20 dB in one cell) at the end of the first bounce zone', so > 20 && ao > 13 && ao < 16, `${so.toFixed(1)} dB at ${ao.toFixed(2)} kyd`);
  ok('slope case: now no step over 9 dB per cell in bottom reverberation, none over 1.5 dB in the total', sn < 9 && tn < 1.5, `bottom ${sn.toFixed(1)} dB at ${an.toFixed(2)} kyd, total ${tn.toFixed(2)} dB`);
  const sum = A => A.reduce((a, b) => a + b, 0), eNew = sum(Array.from(Fn.bnd.botI).slice(0, 400)), eOld = sum(Array.from(Fo.bnd.botI).slice(0, 400));
  ok('slope case: the Fresnel spread keeps the energy landing on the seabed (within 1.5 dB over 0-52 kyd)', Math.abs(10 * Math.log10(eNew / eOld)) < 1.5, `${(10 * Math.log10(eNew / eOld)).toFixed(2)} dB`);
  const mean = (A, k0, k1) => { let s = 0, n = 0; for (let j = Math.round(k0 * KYD / Fn.dr); j < Math.round(k1 * KYD / Fn.dr); j++) { s += A[j]; n++; } return s / n; };
  ok('slope case: well inside the first bounce zone bottom reverberation is about the same as before (within 2 dB, 5-12 kyd)', Math.abs(mean(Rn.RLb, 5, 12) - mean(Ro.RLb, 5, 12)) < 2, `${mean(Rn.RLb, 5, 12).toFixed(1)} vs ${mean(Ro.RLb, 5, 12).toFixed(1)}`);
}
console.log(fails? fails+' FAILED':'All reverb tests passed'); process.exit(fails?1:0);
