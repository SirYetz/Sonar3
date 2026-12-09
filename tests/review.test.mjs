// Regression tests for defects found in the independent code review of 2026-11-19 (one block per finding).
import { computeFan, computeRadial, RadialCache, syncRunner } from '../src/sim/radials.js';
import { radialSignature } from '../src/sim/radial.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { makeWorkerPool } from '../src/sim/pool.js';
import { launchTorpedo, stepTorpedo, closestApproach } from '../src/sim/torpedo.js';
import { launchFrom, MAX_TORPEDOES } from '../src/sim/torpfield.js';
import { drawMeasurements } from '../src/sim/trackfeed.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o));
const cfgFor = area => ({ area, platform: { x: 0, y: 0 }, ocean: clone(DEFAULT_OCEAN), bathyBase: { ...DEFAULT_BATHY }, rangeDep: null, sonar: { depth: 50, f: 1000, beamV: 30, tilt: 0 }, windMS: 5, rmax: 10000, nRadials: 8, shadowFloor: 30 });

// 1. Uniform terrain must be in the cache key (flat 3000 m then flat 200 m used to reuse the 3000 m field).
{ const cache = new RadialCache(), a1 = clone(DEFAULT_AREA), a2 = clone(DEFAULT_AREA); a2.terrain.depth = 200;
  const f1 = await computeFan(cfgFor(a1), 'draft', { cache }), f2 = await computeFan(cfgFor(a2), 'draft', { cache });
  ok('uniform fan: changing the flat depth recomputes', f2.computed === 1 && f2.cached === 0, `computed ${f2.computed} cached ${f2.cached}`);
  const r = await computeRadial(cfgFor(a2), 45, 'draft', { cache }); ok('uniform single radial after a depth change is not a stale hit', !r.cached || f2.computed === 1);
  const a3 = clone(DEFAULT_AREA); a3.terrain.type = 'seamount'; a3.terrain.smX = 0; a3.terrain.smY = 0;
  const f3 = await computeFan(cfgFor(a3), 'draft', { cache }); ok('uniform: flat -> centred seamount recomputes', f3.computed === 1); }

// 2. Worker that fails after starting: jobs must finish through the fallback, not hang or reject as cancelled.
{ let spawned = 0; const spawn = () => { spawned++; const w = { postMessage() { setTimeout(() => w.onerror && w.onerror(new Error('blocked')), 0); }, terminate() {} }; return w; };
  const pool = makeWorkerPool(spawn, 3, p => ({ fallback: true, v: p.v }));
  const res = await Promise.allSettled([0, 1, 2, 3, 4].map(v => pool.run({ v })));
  ok('failing workers: every job resolves through the fallback', res.every(r => r.status === 'fulfilled' && r.value.fallback), JSON.stringify(res.map(r => r.status)));
  const later = await pool.run({ v: 9 }); ok('after a failure, later jobs use the fallback and no workers respawn', later.fallback && spawned === 3, `spawned ${spawned}`); }

// 3. Torpedo must not pass through a fast head-on target between 1 s steps.
{ let hits = 0; const N = 20;
  for (let k = 0; k < N; k++) {
    let tp = launchTorpedo('t1', 0, 0, 0, 0, { pattern: 'straight', runOutDist: 0 }, 100); tp.status = 'homing'; tp.speed = tp.p.speedAttack; tp.targetId = 'x';
    let tg = { id: 'x', x: 0, y: 2000 + k * 1.7, z: 100, vx: 0, vy: -15 };
    for (let t = 0; t < 200 && tp.status !== 'hit'; t++) { tg = { ...tg, y: tg.y + tg.vy }; tp.lastDet = { t: tp.t + 1, bearing: 0, z: 100 }; tp = stepTorpedo(tp, 1, [tg], () => 1, 1); if (tg.y < tp.y - 100) break; }
    if (tp.status === 'hit') hits++;
  }
  ok('head-on target at 15 m/s is hit from every starting offset', hits === N, `${hits}/${N}`);
  ok('closestApproach finds the mid-step pass', Math.abs(closestApproach({ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 5, y: 0, vx: 0, vy: -20 }, 1) - 5) < 1e-9); }

// 4. Finished torpedoes do not count towards the at-once limit.
{ const own = { id: 'own', name: 'Own', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0 };
  const dead = Array.from({ length: MAX_TORPEDOES }, (_, i) => ({ id: 't' + (i + 1), status: i % 2 ? 'hit' : 'expired' }));
  const r = launchFrom(dead, own, 0, 0, {}); ok('launch allowed when all earlier torpedoes have ended', !!r.torp && r.torp.id === 't' + (MAX_TORPEDOES + 1), r.error || '');
  const live = Array.from({ length: MAX_TORPEDOES }, (_, i) => ({ id: 't' + (i + 1), status: 'search' }));
  ok('launch still refused with 8 live torpedoes', !!launchFrom(live, own, 0, 0, {}).error); }

// 5. Measurements use the map-plane bearing (the tracker's frame), not the great-circle bearing.
{ const sx = 50 * 1852, sy = 50 * 1852, tx = 60 * 1852, ty = 50 * 1852; let sum = 0, n = 0;
  for (let t = 0; t < 4000; t += 1) { const m = drawMeasurements(t, [{ pairId: 'a>b', contactId: 'b', sensorId: 'a', sx, sy, tx, ty, range: 18520, bearing: 90.593, pd1: 1, pd2: 0, valid: true, inRange: true, DI: 20, SL: 0 }], 7); if (m.length) { sum += m[0].bearing * 180 / Math.PI; n++; } }
  ok('mean measured bearing equals the plane bearing (090.0), not the great-circle 090.6', Math.abs(sum / n - 90) < 0.1, (sum / n).toFixed(3)); }

// 6. Radial cache key must see a sharp shelf break moving by less than 500 m.
{ const a = clone(DEFAULT_AREA); Object.assign(a.terrain, { type: 'slope', bearing: 90, start: 5556, end: 5556, shallowDepth: 200, depth: 3000 });
  const sigs = [0, -100, -200, -300, -400].map(x => radialSignature(a, x, 0, 90, 20000)); ok('signature changes as the platform moves 100 m toward a step', new Set(sigs).size === sigs.length, sigs.join(' ')); }

// 7. Physics review: wide beams stay Gaussian below 360 deg; buoy preset is omni; f = 0 is finite; empty reverberation bins are far below -150 dB.
{ const { computeFieldJob } = await import('../src/physics/job.js'); const { SONAR_PRESETS } = await import('../src/physics/presets.js');
  const { validityWarnings } = await import('../src/physics/validity.js'); const { bottomLossDB, BOTTOM_TYPES } = await import('../src/physics/boundary.js');
  const job = bw => computeFieldJob({ ocean: clone(DEFAULT_OCEAN), bathy: { ...DEFAULT_BATHY }, rmax: 3000, fHz: 3000, windMS: 0, zs: 1000, q: { nRays: 600, nr: 60, nz: 60 }, beamV: bw, tilt: 60, shadowFloor: 30, rays: false }).field;
  const a = job(179), b = job(180), c = job(360); let dAB = 0, dBC = 0; for (let k = 0; k < a.TLb.length; k++) { if (Number.isFinite(a.TLb[k]) && Number.isFinite(b.TLb[k])) dAB = Math.max(dAB, Math.abs(a.TLb[k] - b.TLb[k])); if (Number.isFinite(b.TLb[k]) && Number.isFinite(c.TLb[k])) dBC = Math.max(dBC, Math.abs(b.TLb[k] - c.TLb[k])); }
  ok('beamwidth 179 -> 180 deg changes TLb smoothly (no switch to omni)', dAB < 0.5 && dBC > 1, `179/180 ${dAB.toFixed(2)} dB, 180/360 ${dBC.toFixed(2)} dB`);
  const P = SONAR_PRESETS.buoy, w = validityWarnings({ fHz: P.f, minDepth: 3000, zs: P.depth, sigmaDB: 6, DI: P.DI, beamV: P.beamV ?? 30 });
  ok('omni buoy preset raises no directivity warning', !w.some(x => /Directivity/.test(x.text)));
  ok('seabed loss at 0 Hz is finite', Number.isFinite(bottomLossDB(0.3, 0, 1500, 1027, BOTTOM_TYPES.silt)));
  const { computeReverb } = await import('../src/physics/reverb.js'); const { buildEnvironment } = await import('../src/physics/environment.js');
  const env = buildEnvironment({ ocean: clone(DEFAULT_OCEAN), bathy: { ...DEFAULT_BATHY }, rmax: 3000, fHz: 1000, windMS: 5 });
  const nr = 4, nz = 4, F = { nr, nz, dr: 750, dz: 750, TLb: new Float32Array(nr * nz).fill(Infinity), bnd: { surfI: new Float32Array(nr), surfIS: new Float32Array(nr), botI: new Float32Array(nr), botIS: new Float32Array(nr) } };
  const R = computeReverb(env, F, { sourceLevel: 0, zs: 50 }, { pulse: 0.1, beamH: 20, Sv: -75 }); ok('empty reverberation bins are -400 dB (below the -150 dB test after adding 250 dB SL)', Array.from(R.RL).every(v => v === -400), R.RL[0]); }

// 8. SSP parser review fixes.
{ const { parseSSP, parseAngle, toNodes } = await import('../src/data/ssp.js');
  const P = t => parseSSP(t).profiles[0];
  const a = P('depth sal temp\n0 35.1 20.5\n100 35.0 15.0\n200 34.9 10.0\n');
  ok('space-separated header names are used (sal is S, temp is T)', a.points[0].S === 35.1 && a.points[0].T === 20.5, JSON.stringify(a.points[0]));
  const b = P('Depth (m) Temp (C)\n0 20\n50 18\n100 12\n');
  ok('whitespace header with bracketed units', b.points.length === 3 && b.points[1].T === 18, JSON.stringify(b.points[1]));
  const big = 'depth,c\n' + Array.from({ length: 300000 }, (_, i) => `${i * 0.01},${1500 + i * 1e-5}`).join('\n');
  let okBig = true; try { P(big); } catch (e) { okBig = false; } ok('300k-row file parses without a stack overflow', okBig);
  const d = P('depth,c\n0,1500\n5000,1520\n10500,1560\n'); ok('trench depths above 9990 m are kept', d.points.some(q => q.z === 10500));
  const e = P('# station 1, North Sea\ndepth;temp;sal\n0;12,5;35,1\n10;12,0;35,2\n20;11,0;35,3\n'); ok('semicolon file with decimal commas', e.points.length === 3 && e.points[0].T === 12.5, JSON.stringify(e.points[0]));
  const f = parseSSP('Section 2024-001 10:00:00 35:00:00 -40:00:00\n0 1.5e3\n100 1.49e3\n200 1.488e3\n').profiles[0]; ok('Caris SVP rows in scientific notation', f.points.length === 3 && f.points[0].c === 1500);
  ok('plain-number angle out of range rejected', parseAngle('400') === null && parseAngle('-35.5') === -35.5);
  const g = toNodes({ points: [{ z: 0.01, T: 20, S: 35 }, { z: 0.04, T: 19.9, S: 35 }, { z: 100, T: 10, S: 35 }] }); ok('toNodes never returns two nodes at the same depth', g.nodes.every((n, i) => i === 0 || n.z > g.nodes[i - 1].z), JSON.stringify(g.nodes.map(n => n.z))); }

console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
