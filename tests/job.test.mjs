import { computeFieldJob } from '../src/physics/job.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const p = { ocean: DEFAULT_OCEAN, bathy: DEFAULT_BATHY, rmax: 20000, fHz: 1000, windMS: 5, zs: 100, q: { nRays: 400, nr: 100, nz: 60 }, beamV: 30, tilt: 0, shadowFloor: 30, rays: true, nRays: 11, maxAngle: 20 };
const a = computeFieldJob(p), b = computeFieldJob(p);
ok('Job is deterministic', a.field.TL.every((v, i) => v === b.field.TL[i]));
ok('Job output is structured-clone friendly (no functions)', (() => { try { structuredClone(a); return true; } catch (e) { return false; } })());
ok('Job returns rays and drops raw intensity grids', a.rays.length === 11 && !a.field.I && !a.field.Ib);
console.log(fails ? fails + ' FAILED' : 'All job tests passed'); process.exit(fails ? 1 : 0);
