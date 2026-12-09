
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
console.log(fails? fails+' FAILED':'All reverb tests passed'); process.exit(fails?1:0);
