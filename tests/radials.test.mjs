import { DEFAULT_AREA, NM_M } from '../src/sim/area.js';
import { computeFan, computeFanProgressive, planFan, envHash, RadialCache, FAN_QUALITY, syncRunner } from '../src/sim/radials.js';
import { radialBathy } from '../src/sim/radial.js';
import { computeFieldJob } from '../src/physics/job.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o));
const mk = (terrain = {}, over = {}) => ({ area: { ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, ...terrain } }, platform: { x: 0, y: 0 }, ocean: clone(DEFAULT_OCEAN), bathyBase: clone(DEFAULT_BATHY), rangeDep: null,
  sonar: { depth: 100, f: 1000, beamV: 360, tilt: 0 }, windMS: 5, rmax: 30000, nRadials: 12, shadowFloor: 30, ...over });
const counting = () => { const r = { calls: 0, inflight: 0, maxInflight: 0, run: async p => { r.calls++; r.inflight++; r.maxInflight = Math.max(r.maxInflight, r.inflight); await new Promise(res => setTimeout(res, 1)); const out = computeFieldJob(p); r.inflight--; return out; } }; return r; };
const same = (a, b) => { if (a.TL.length !== b.TL.length) return false; for (let i = 0; i < a.TL.length; i++) if (a.TL[i] !== b.TL[i]) return false; return true; };
const slope = { type: 'slope', bearing: 90, start: 3000, end: 25000, shallowDepth: 300, depth: 3000 };
(async () => {
  { const c = counting(), cache = new RadialCache(), fan = await computeFan(mk(), 'draft', { run: c.run, cache });
    ok('Flat area: ONE job serves all 12 radials (uniform shortcut)', c.calls === 1 && fan.uniform && fan.radials.length === 12 && fan.radials.every(r => r.result === fan.radials[0].result), `jobs ${c.calls}`);
    const fan2 = await computeFan(mk(), 'draft', { run: c.run, cache }); ok('Second identical call: 0 jobs, 1 cache hit', c.calls === 1 && fan2.computed === 0 && fan2.cached === 1); }
  { // shortcut equals an explicit full computation on an arbitrary bearing
    const cfg = mk(), fan = await computeFan(cfg, 'draft', {}), direct = computeFieldJob({ ocean: cfg.ocean, bathy: radialBathy(cfg.area, cfg.bathyBase, 0, 0, 137, cfg.rmax), rmax: cfg.rmax, fHz: 1000, windMS: 5, zs: 100, q: FAN_QUALITY.draft, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: null }).field;
    ok('Uniform shortcut TL is identical to computing bearing 137 explicitly', same(fan.radials[0].result, direct)); }
  { const c = counting(), cache = new RadialCache(), cfg = mk(slope), fan = await computeFan(cfg, 'draft', { run: c.run, cache, maxInFlight: 3 });
    ok('Sloping area: 12 jobs, not uniform, never more than 3 in flight', c.calls === 12 && !fan.uniform && c.maxInflight <= 3 && c.maxInflight >= 2, `calls ${c.calls} max in flight ${c.maxInflight}`);
    const before = c.calls; await computeFan(cfg, 'draft', { run: c.run, cache }); ok('Repeat: fully cached (0 new jobs)', c.calls === before);
    await computeFan(mk(slope, { sonar: { depth: 150, f: 1000, beamV: 360, tilt: 0 } }), 'draft', { run: c.run, cache }); ok('Changing sonar depth recomputes all 12', c.calls === before + 12);
    await computeFan(mk(slope, { sonar: { depth: 100, f: 2000, beamV: 360, tilt: 0 } }), 'draft', { run: c.run, cache }); ok('Changing frequency recomputes all 12', c.calls === before + 24);
    const o2 = clone(DEFAULT_OCEAN); o2.surfaceTemp += 3; await computeFan(mk(slope, { ocean: o2 }), 'draft', { run: c.run, cache }); ok('Changing the ocean recomputes all 12', c.calls === before + 36);
    const b2 = clone(DEFAULT_BATHY); b2.bottomType = 'clay'; await computeFan(mk(slope, { bathyBase: b2 }), 'draft', { run: c.run, cache }); ok('Changing the seabed type recomputes all 12', c.calls === before + 48);
    await computeFan(mk(slope, { platform: { x: 0.2, y: 0 } }), 'draft', { run: c.run, cache });   // 0.2 m move: terrain slice rounds to the same signature
    const extra = c.calls - before - 48; ok('A 0.2 m platform move reuses most of the cache (at most half of 12 recomputed: depths near a 1 m rounding boundary flip; the signature samples every 100 m since 2026-11-19)', extra <= 6, `${extra} of 12 recomputed`);
    await computeFan(mk(slope, { platform: { x: 4000, y: 0 } }), 'draft', { run: c.run, cache }); ok('A 4 km move on a slope changes the terrain slices: recomputes', c.calls > before + 48 + extra + 6); }
  { const cfg = mk(slope), a = await computeFan(cfg, 'draft', { maxInFlight: 1 }), b = await computeFan(cfg, 'draft', { maxInFlight: 5, cache: new RadialCache() });
    ok('Deterministic: results identical regardless of concurrency', a.radials.every((r, i) => same(r.result, b.radials[i].result))); }
  { const c = counting(), cache = new RadialCache(), stages = []; const last = await computeFanProgressive(mk(slope), { run: c.run, cache }, ['draft', 'standard'], f => stages.push([f.quality, f.computed, f.radials[0].result.nr]));
    ok('Progressive: draft stage then standard stage, standard grids finer', stages.length === 2 && stages[0][0] === 'draft' && stages[1][0] === 'standard' && stages[0][2] === 300 && stages[1][2] === 500, JSON.stringify(stages));
    const n = c.calls; await computeFanProgressive(mk(slope), { run: c.run, cache }); ok('Re-running both stages recomputes nothing', c.calls === n); }
  { let allow = 3; const c = counting(), fan = await computeFan(mk(slope), 'draft', { run: c.run, maxInFlight: 1, isCancelled: () => allow-- <= 0 });
    ok('Cancellation stops launching new jobs', fan.cancelled && c.calls === 3, `calls ${c.calls}`); }
  { const cache = new RadialCache(2); cache.set('a', 1); cache.set('b', 2); cache.get('a'); cache.set('c', 3); ok('Cache evicts least recently used', cache.get('b') === undefined && cache.get('a') === 1 && cache.get('c') === 3); }
  { const big = n => ({ TL: new Float32Array(n), TLb: new Float32Array(n) }), cache = new RadialCache(100, 1000); cache.set('a', big(100)); cache.set('b', big(100)); cache.set('c', big(100));
    ok('Cache byte limit: evicts oldest entries once estimated bytes exceed the cap (1000 B holds 1 of 3 entries of 800 B)', cache.size === 1 && cache.bytes === 800 && cache.get('c') !== undefined && cache.get('a') === undefined, `size ${cache.size} bytes ${cache.bytes}`); }
  { const c = counting(), cfg = mk({ type: 'seamount', smX: 0, smY: 0, smHeight: 2000, smWidth: 5000 }); const fan = await computeFan(cfg, 'draft', { run: c.run });
    ok('Seamount centred on the platform: uniform, 1 job', fan.uniform && c.calls === 1);
    const off = await computeFan(mk({ type: 'seamount', smX: 9000, smY: 0, smHeight: 2000, smWidth: 5000 }), 'draft', { run: c.run });
    ok('Seamount off to one side: not uniform; radial toward it differs from radial away', !off.uniform && !same(off.radials[3].result, off.radials[9].result)); }
  { const r = mk(); const reduced = await computeFan(r, 'draft', { reduce: f => ({ nr: f.nr }) }); ok('reduce() hook applied before caching', reduced.radials[0].result.nr === 300 && !('TL' in reduced.radials[0].result)); }
  ok('envHash ignores bearing-specific bathymetry but changes with wind', envHash(mk()) === envHash(mk()) && envHash(mk()) !== envHash(mk({}, { windMS: 9 })));
  { // plan <-> section consistency: a section opened along a fan bearing reproduces the fan's radial field exactly
    const cfg = mk({ type: 'seamount', smX: 8000, smY: 6000, smHeight: 2500, smWidth: 3000 }, { nRadials: 36 }), fan = await computeFan(cfg, 'draft', {}), k = 10;   // bearing 100 deg
    const sec = computeFieldJob({ ocean: cfg.ocean, bathy: radialBathy(cfg.area, cfg.bathyBase, 0, 0, fan.radials[k].bearing, cfg.rmax), rmax: cfg.rmax, fHz: 1000, windMS: 5, zs: 100, q: FAN_QUALITY.draft, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: null }).field;
    ok('Section along a fan bearing reproduces the plan radial exactly', fan.radials[k].bearing === 100 && same(fan.radials[k].result, sec)); }
  console.log(fails ? fails + ' FAILED' : 'All radials tests passed'); process.exit(fails ? 1 : 0);
})();
