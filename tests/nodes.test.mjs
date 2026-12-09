import { makeNodeProfile, nodesFromParams, buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY, tempAt } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const nodes = [{ z: 0, T: 20, S: 35 }, { z: 100, T: 18, S: 35 }, { z: 200, T: 8, S: 34.8 }, { z: 1000, T: 4, S: 34.8 }];
const p = makeNodeProfile(nodes);
ok('passes through nodes', nodes.every(n => Math.abs(p.T(n.z) - n.T) < 1e-9));
let mono = true, over = false;
for (let z = 0; z < 1000; z += 1) { if (p.T(z + 1) > p.T(z) + 1e-9) mono = false; if (p.T(z) > 20 + 1e-9 || p.T(z) < 4 - 1e-9) over = true; }
ok('monotone data stays monotone, no overshoot', mono && !over);
ok('constant beyond ends', p.T(-5) === 20 && p.T(5000) === 4);
// round trip: parametric -> nodes -> env should reproduce the sound speed closely
const P = { ...DEFAULT_OCEAN, surfaceTemp: 22, mixedLayerDepth: 30, thermoclineThickness: 350, deepTemp: 5 };
const bathy = { ...DEFAULT_BATHY, depth: 3000 };
const a = buildEnvironment({ ocean: P, bathy, rmax: 10000 });
const nd = nodesFromParams(P, a.maxDepth);
const b = buildEnvironment({ ocean: { ...P, mode: 'points', nodes: nd }, bathy, rmax: 10000 });
let maxd = 0; for (let z = 0; z < 3000; z++) maxd = Math.max(maxd, Math.abs(a.profile.c[z] - b.profile.c[z]));
console.log('INFO nodes:', nd.length, ' max |dc| round trip:', maxd.toFixed(2), 'm/s');
ok('Round-trip sound speed within 1.5 m/s', maxd < 1.5);
ok('first node at 0 m, last at seabed', nd[0].z === 0 && nd[nd.length - 1].z === Math.round(a.maxDepth));
console.log(fails ? fails + ' FAILED' : 'All node tests passed'); process.exit(fails ? 1 : 0);
