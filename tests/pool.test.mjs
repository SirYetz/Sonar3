import { makeWorkerPool } from '../src/sim/pool.js';
import { computeFan } from '../src/sim/radials.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { computeFieldJob } from '../src/physics/job.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o));
// fake worker: replies asynchronously using the real job function
const made = []; const fake = (delay = 1) => { const w = { jobs: 0, terminated: false, postMessage(m) { w.jobs++; setTimeout(() => { if (w.terminated) return; try { if (m.params.boom) throw new Error('boom'); w.onmessage({ data: { id: m.id, ...computeFieldJob(m.params) } }); } catch (e) { w.onmessage({ data: { id: m.id, error: String(e) } }); } }, delay); }, terminate() { w.terminated = true; } }; made.push(w); return w; };
const cfg = (t = {}) => ({ area: { ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, type: 'slope', bearing: 90, start: 3000, end: 25000, shallowDepth: 300, depth: 3000, ...t } }, platform: { x: 0, y: 0 }, ocean: clone(DEFAULT_OCEAN), bathyBase: clone(DEFAULT_BATHY), rangeDep: null, sonar: { depth: 100, f: 1000, beamV: 360, tilt: 0 }, windMS: 5, rmax: 20000, nRadials: 8 });
(async () => {
  { const pool = makeWorkerPool(() => fake(), 3, computeFieldJob), fan = await computeFan(cfg(), 'draft', { run: pool.run, maxInFlight: 8 });
    ok('Pool: 8 radials computed through 3 workers, all returned', fan.computed === 8 && fan.radials.every(r => r.result && r.result.nr === 300));
    ok('Pool: work was spread over all 3 workers', made.length === 3 && made.every(w => w.jobs >= 1) && made.reduce((s, w) => s + w.jobs, 0) === 8, made.map(w => w.jobs).join('/')); }
  { const direct = await computeFan(cfg(), 'draft', {}), pool = makeWorkerPool(() => fake(), 2, computeFieldJob), viaPool = await computeFan(cfg(), 'draft', { run: pool.run, maxInFlight: 4 });
    ok('Pool results identical to the synchronous runner', direct.radials.every((r, i) => { const a = r.result.TL, b = viaPool.radials[i].result.TL; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false; return true; })); }
  { const pool = makeWorkerPool(() => null, 3, computeFieldJob), fan = await computeFan(cfg(), 'draft', { run: pool.run, maxInFlight: 4 });
    ok('No workers available: falls back to synchronous jobs and still completes', pool.broken && fan.computed === 8); }
  { const pool = makeWorkerPool(() => { throw new Error('no Worker'); }, 2, computeFieldJob), r = await pool.run({ ocean: clone(DEFAULT_OCEAN), bathy: clone(DEFAULT_BATHY), rmax: 10000, fHz: 1000, windMS: 5, zs: 50, q: { nRays: 200, nr: 50, nz: 40 }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false });
    ok('spawn() throwing is treated as unavailable (fallback used)', r.field.nr === 50); }
  { const pool = makeWorkerPool(() => fake(20), 1, computeFieldJob), p = [1, 2, 3].map(() => pool.run({ ocean: clone(DEFAULT_OCEAN), bathy: clone(DEFAULT_BATHY), rmax: 10000, fHz: 1000, windMS: 5, zs: 50, q: { nRays: 200, nr: 50, nz: 40 }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false }).then(() => 'ok', e => e.message));
    pool.cancel(); const res = await Promise.all(p); ok('cancel() rejects queued and running jobs with "cancelled"', res.every(x => x === 'cancelled'), res.join(',')); }
  { const pool = makeWorkerPool(() => fake(1), 1, computeFieldJob), bad = await pool.run({ boom: true }).then(() => 'resolved', e => 'rejected'); ok('A job error rejects the promise', bad === 'rejected'); }
  console.log(fails ? fails + ' FAILED' : 'All pool tests passed'); process.exit(fails ? 1 : 0);
})();
