// Regression test for the dynamic-ray jump at boundary reflections (Porter & Bucker), found via Bellhop comparison 2026-10-16.
// Independent check: q from the dynamic equations must equal the normal separation of two finite-difference neighbour rays.
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { marchRay, reflectionJumpP } from '../src/physics/raytrace.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const rmax = 30000, fHz = 1000, zs = 50;
const trace = (env, a, opt) => { const segs = []; marchRay(env, a, { rmax, ds: 4, zs, fHz, windMS: 0, ...opt }, s => { segs.push([s.r0, s.z0, s.r1, s.z1, s.q0, s.q1]); return true; }); return segs; };
const at = (segs, R) => { for (const g of segs) if (g[0] <= R && R < g[2]) { const t = (R - g[0]) / (g[2] - g[0]); return { z: g[1] + t * (g[3] - g[1]), cos: Math.cos(Math.atan2(g[3] - g[1], g[2] - g[0])), q: g[4] + t * (g[5] - g[4]) }; } return null; };
const oceanOf = k => Object.assign(JSON.parse(JSON.stringify(DEFAULT_OCEAN)), OCEAN_PRESETS[k].p);
for (const [name, preset, D, deg] of [['summer 100 m, 10 deg', 'midlatSummer', 100, 10], ['summer 100 m, 2 deg', 'midlatSummer', 100, 2], ['winter 100 m, 2 deg', 'midlatWinter', 100, 2], ['summer 3000 m, 2 deg', 'midlatSummer', 3000, 2]]) {
  const env = buildEnvironment({ ocean: oceanOf(preset), bathy: { ...DEFAULT_BATHY, type: 'flat', depth: D, bottomType: 'rock', bottomExtraLoss: 0 }, rmax, fHz, windMS: 0 });
  const a = deg * Math.PI / 180, da = 2e-6, c0 = trace(env, a, {}), cp = trace(env, a + da, {}), cm = trace(env, a - da, {});
  let worst = 0; for (const R of [8000, 16000, 24000]) { const m = at(c0, R), p = at(cp, R), n = at(cm, R); worst = Math.max(worst, Math.abs(Math.abs(m.q) / (Math.abs(p.z - n.z) * m.cos / (2 * da)) - 1)); }
  ok(`q matches finite-difference neighbour rays, ${name}`, worst < 0.08, `worst error ${(worst * 100).toFixed(1)}%`);
}
ok('jump is zero when the gradient at the boundary is zero', reflectionJumpP(1e4, 1500, 0, 0.1) === 0);
ok('jump has the sign of q*gN (focusing for gN<0)', reflectionJumpP(1e4, 1500, -0.016, 0.1) < 0 && reflectionJumpP(1e4, 1500, 0.016, 0.1) > 0);
if (fails) process.exit(1);
