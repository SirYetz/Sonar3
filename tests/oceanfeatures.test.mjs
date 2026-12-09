// Map-placed fronts and eddies: parameter blending, weights, radial sampling, plan-fan integration, cache keys, and the legacy section-only front/eddy.
import { readFileSync } from 'node:fs';
import { buildEnvironment, DEFAULT_OCEAN, DEFAULT_BATHY, blendOceanParams, blendedColumn, tempAt, salinityAt, rangeWeight } from '../src/physics/environment.js';
import { computeFieldJob } from '../src/physics/job.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { destination } from '../src/common/geo.js';
import { latLonOf, localOf } from '../src/sim/area.js';
import { FEATURE_PRESETS, featureWeights, featureOcean, featureOceanAt, featureProfileAt, radialRangeDep, featuresUniformAbout, featureField, cleanFeatures, newFeature, MAX_FEATURES, featuresKey } from '../src/sim/oceanfeatures.js';
import { azimuthallyUniform, radialSignature } from '../src/sim/radial.js';
import { computeFan, computeRadial, envHash, fanJobParams, RadialCache } from '../src/sim/radials.js';
let fails = 0, passes = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (c) passes++; else fails++; };
const clone = o => JSON.parse(JSON.stringify(o)), near = (a, b, t) => Math.abs(a - b) <= t;
const oceanOf = key => { const o = clone(DEFAULT_OCEAN); Object.assign(o, OCEAN_PRESETS[key].p); (OCEAN_PRESETS[key].features || []).forEach((f, i) => Object.assign(o.features[i], f)); return o; };
const areaWith = (features = [], terrain = {}) => ({ ...clone(DEFAULT_AREA), terrain: { ...DEFAULT_AREA.terrain, ...terrain }, features });
const same = (a, b) => a.TL.length === b.TL.length && a.TL.every((v, i) => v === b.TL[i]);
const maxAbs = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
const main = oceanOf('midlatSummer');
// Count of distinct thermocline bands: depth runs where dT/dz < -thr (strong cooling), separated by weaker gradient.
const bands = (T, dz, thr) => { let n = 0, inB = false; for (let i = 1; i < T.length; i++) { const g = (T[i] - T[i - 1]) / dz; if (g < -thr && !inB) { n++; inB = true; } else if (g >= -thr * 0.5) inB = false; } return n; };

(async () => {
  // 1. parameter blending end points and single thermocline
  { const far = featureOcean({ type: 'front', preset: 'wbcFront' }, main);
    const b0 = blendOceanParams(main, [far], [0]), b1 = blendOceanParams(main, [far], [1]);
    const keys = ['surfaceTemp', 'mixedLayerDepth', 'mlGradient', 'thermoclineThickness', 'deepTemp', 'deepGradient', 'surfaceSalinity', 'deepSalinity', 'pH'];
    ok('Parameter blend at w = 0 reproduces the main ocean exactly', keys.every(k => b0[k] === main[k]) && [0, 50, 300, 900, 2500].every(z => tempAt(z, b0) === tempAt(z, main) && salinityAt(z, b0) === salinityAt(z, main)));
    ok('Parameter blend at w = 1 reproduces the feature ocean exactly', keys.every(k => b1[k] === far[k]) && [0, 50, 300, 900, 2500].every(z => tempAt(z, b1) === tempAt(z, far)));
    const w = { ...main, features: clone(main.features) }; w.features[0] = { enabled: true, depth: 200, thickness: 80, dT: -2, dS: 0 };
    const fb = { ...far, features: clone(far.features) }; const h = blendOceanParams(w, [fb], [0.5]);
    ok('Layer feature enabled only in the main ocean: half amplitude at w = 0.5, same depth', h.features[0].enabled && h.features[0].depth === 200 && near(h.features[0].dT, -1, 1e-12));
    ok('Weights summing above 1 are scaled to sum 1', near(blendOceanParams(main, [far, far], [0.8, 0.8]).surfaceTemp, far.surfaceTemp, 1e-9)); }

  // 2. a front on the map: far side = feature ocean, near side = main, midline = 50 % parameter blend with ONE thermocline
  const winterLike = { ...oceanOf('midlatWinter') };   // a replacement water with a very different thermocline depth (150 m vs 30 m mixed layer)
  const front = { id: 'f1', type: 'front', name: 'F', x: 0, y: 0, bearing: 0, width: 20000, ocean: winterLike };   // line runs north; far water to the EAST
  const A = areaWith([front]);
  { ok('Front weights: 0 well west, 0.5 on the line, 1 well east', featureWeights(A, -15000, 3000)[0] === 0 && near(featureWeights(A, 0, -7000)[0], 0.5, 1e-12) && featureWeights(A, 15000, 0)[0] === 1);
    const n = 1201, mainCol = blendedColumn(main, [], [], n, 1), farCol = blendedColumn(winterLike, [], [], n, 1);
    const pW = featureProfileAt(A, main, -20000, 0, n), pE = featureProfileAt(A, main, 20000, 0, n), pM = featureProfileAt(A, main, 0, 0, n);
    ok('Near (west) side profile equals the main ocean', maxAbs(pW.T, mainCol.T) === 0 && maxAbs(pW.S, mainCol.S) === 0);
    ok('Far (east) side profile equals the feature ocean', maxAbs(pE.T, farCol.T) < 1e-12);
    const half = blendOceanParams(main, [winterLike], [0.5]), at = featureOceanAt(A, main, 0, 0);
    ok('Midline water is the 50 % parameter blend', at.ocean && ['mixedLayerDepth', 'surfaceTemp', 'thermoclineThickness'].every(k => near(at.ocean[k], half[k], 1e-9)) && near(at.ocean.mixedLayerDepth, (main.mixedLayerDepth + winterLike.mixedLayerDepth) / 2, 1e-9));
    // Two waters whose thermoclines do not overlap (30-150 m and 300-420 m): profile blending (the old way) gives two half-strength cooling bands,
    // the parameter blend one full thermocline at 165-285 m.
    const shallowTc = { ...clone(main), mixedLayerDepth: 30, thermoclineThickness: 120 }, deepTc = { ...clone(main), mixedLayerDepth: 300, thermoclineThickness: 120 };
    const D = areaWith([{ ...front, ocean: deepTc }]), pD = featureProfileAt(D, shallowTc, 0, 0, n), sCol = blendedColumn(shallowTc, [], [], n, 1), dCol = blendedColumn(deepTc, [], [], n, 1);
    const thr = 0.012, prof = new Float64Array(n); for (let i = 0; i < n; i++) prof[i] = 0.5 * sCol.T[i] + 0.5 * dCol.T[i];
    const bP = bands(pD.T.slice(0, 900), 1, thr), bOld = bands(prof.slice(0, 900), 1, thr);
    ok('Midline of that front: mixed layer at the mean depth (165 m)', near(featureOceanAt(D, shallowTc, 0, 0).ocean.mixedLayerDepth, 165, 1e-9));
    // second derivative sign changes inside the thermocline region (0-900 m), smoothed over 5 m
    const signChanges = T => { let c = 0, last = 0; for (let i = 5; i < 895; i += 5) { const d2 = T[i + 5] - 2 * T[i] + T[i - 5]; const s = Math.abs(d2) < 1e-4 ? 0 : Math.sign(d2); if (s && last && s !== last) c++; if (s) last = s; } return c; };
    console.log(`INFO strong-gradient bands: parameter blend ${bP}, profile blend ${bOld}; d2T/dz2 sign changes ${signChanges(pD.T)} vs ${signChanges(prof)}`);
    ok('Midline has a SINGLE thermocline (1 strong-gradient band; the old profile blend has 2)', bP === 1 && bOld === 2);
    ok('Midline d2T/dz2 changes sign once (one thermocline: concave then convex); the profile blend more often', signChanges(pD.T) === 1 && signChanges(prof) > 1, `${signChanges(pD.T)} vs ${signChanges(prof)}`); }

  // 3. eddy: radially symmetric weights, radius = e-folding radius
  { const e = { id: 'e1', type: 'eddy', name: 'E', x: 12000, y: -5000, radius: 40000, kind: 'warm', preset: 'warmRing' }, B = areaWith([e]);
    const ws = [0, 45, 90, 137, 200, 290].map(a => featureWeights(B, 12000 + 30000 * Math.sin(a * Math.PI / 180), -5000 + 30000 * Math.cos(a * Math.PI / 180))[0]);
    ok('Eddy weights are radially symmetric and 1/e at the radius', ws.every(w => near(w, ws[0], 1e-12)) && near(featureWeights(B, 12000, -5000)[0], 1, 1e-12) && near(featureWeights(B, 52000, -5000)[0], Math.exp(-1), 1e-12));
    const at = featureOceanAt(B, main, 12000, -5000).ocean, P = FEATURE_PRESETS.warmRing.offset;
    ok('Warm ring centre = main ocean + preset offsets (adapts to the main ocean)', near(at.surfaceTemp, main.surfaceTemp + P.surfaceTemp, 1e-9) && near(at.mixedLayerDepth, main.mixedLayerDepth + P.mixedLayerDepth, 1e-9));
    const tro = oceanOf('tropical'), at2 = featureOceanAt(B, tro, 12000, -5000).ocean; ok('Same ring over a tropical main ocean is offset from the tropical water', near(at2.surfaceTemp, tro.surfaceTemp + P.surfaceTemp, 1e-9));
    ok('Uniformity: eddy centred on the platform is uniform; off-centre within reach is not; far away is uniform', featuresUniformAbout(B, 12000, -5000, 60000) && !featuresUniformAbout(B, 0, 0, 30000) && featuresUniformAbout(areaWith([{ ...e, x: 200000 }]), 0, 0, 30000));
    ok('azimuthallyUniform: flat + centred eddy true, flat + off-centre eddy false, flat + front within rmax false, front beyond rmax true',
      azimuthallyUniform(B, 12000, -5000, 60000) && !azimuthallyUniform(B, 0, 0, 60000) && !azimuthallyUniform(A, -10000, 0, 30000) && azimuthallyUniform(A, -60000, 0, 30000)); }

  // 4. radial sampling geometry: a front crossing at a known distance along a bearing
  { const rd = radialRangeDep(A, -30000, 0, 90, 60000, 250, main);
    const k50 = rd.w.findIndex(r => r[0] >= 0.5), r50 = (k50 - 1 + (0.5 - rd.w[k50 - 1][0]) / (rd.w[k50][0] - rd.w[k50 - 1][0])) * rd.step;
    ok('Radial due east from 30 km west of a N-S front: 50 % crossing at 30 km (within 150 m)', rd && rd.mode === 'sampled' && near(r50, 30000, 150), `crossing at ${r50.toFixed(0)} m`);
    ok('...weight 0 before the transition, 1 beyond it', rd.w[0][0] === 0 && rd.w[Math.floor(19000 / 250)][0] === 0 && rd.w[rd.w.length - 1][0] === 1);
    // great-circle geometry: the sampled point at k matches destination() + localOf
    const o = latLonOf(A, { x: -30000, y: 0 }), q = destination(o.lat, o.lon, 90, 30500), l = localOf(A, q.lat, q.lon), wq = Math.round(featureWeights(A, l.x, l.y)[0] * 1000) / 1000;
    ok('Radial samples are taken on the great circle (same geodesy as terrainProfile)', rd.w[122][0] === wq, `${rd.w[122][0]} vs ${wq}`);
    const rdN = radialRangeDep(A, -30000, 0, 0, 60000, 250, main), rdW = radialRangeDep(A, -30000, 0, 270, 60000, 250, main);
    ok('Radials that never reach the front return null (due north 30 km west of it; due west)', rdN === null && rdW === null);
    const rd45 = radialRangeDep(A, -30000, 0, 45, 60000, 250, main), k45 = rd45.w.findIndex(r => r[0] >= 0.5);
    ok('At 45 deg the crossing is at 30 km / sin 45 = 42.4 km (within 300 m)', near(k45 * 250, 30000 / Math.SQRT1_2, 300), `${k45 * 250} m`);
    ok('No features -> radialRangeDep is null', radialRangeDep(areaWith([]), 0, 0, 90, 60000, 250, main) === null); }

  // 5. engine with a sampled rangeDep: before the front = main profile, beyond = feature profile
  { const rd = radialRangeDep(A, -30000, 0, 90, 60000, 250, main), env = buildEnvironment({ ocean: main, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: rd });
    const ref = buildEnvironment({ ocean: main, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5 }), far = buildEnvironment({ ocean: winterLike, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5 });
    const o = {}; let eA = 0, eB = 0;
    for (const z of [0, 20, 60, 100, 200, 400, 1000, 2500]) { env.sample(8000, z, o); eA = Math.max(eA, Math.abs(o.c - ref.cAt(z))); env.sample(55000, z, o); eB = Math.max(eB, Math.abs(o.c - far.cAt(z))); }
    ok('Sampled engine grid: main water before the front, feature water beyond (< 0.05 m/s)', eA < 0.05 && eB < 0.05, `${eA.toFixed(3)} / ${eB.toFixed(3)} m/s`);
    const o1 = {}, o2 = {}; env.sample(30100, 60, o1); env.sample(29900, 60, o2); env.sample(30000, 60, o);
    const fd = (o1.c - o2.c) / 200; ok('Sampled grid: c_r matches a finite difference (10 %)', Math.abs(o.cr - fd) < 0.1 * Math.abs(fd) + 1e-6, `${o.cr.toExponential(3)} vs ${fd.toExponential(3)}`);
    ok('Sampled env exposes a display summary (centre beyond the crossing, far profile = feature water)', env.rangeDep.mode === 'sampled' && env.rangeDep.center > 30000 && Math.abs(env.farProfile.c[0] - far.profile.c[0]) < 0.05); }

  // 6. no features -> identical fields to today (fan, radial, job params, keys)
  const cfgOf = (area, over = {}) => ({ area, platform: { x: 0, y: 0 }, ocean: clone(main), bathyBase: clone(DEFAULT_BATHY), rangeDep: null, sonar: { depth: 100, f: 1000, beamV: 360, tilt: 0 }, windMS: 5, rmax: 30000, nRadials: 12, shadowFloor: 30, ...over });
  { const a0 = clone(DEFAULT_AREA), a1 = areaWith([]);
    ok('No features: envHash identical with area.features = [] and with no features key', envHash(cfgOf(a0)) === envHash(cfgOf(a1)));
    ok('No features: radial signature identical to the terrain-only signature', radialSignature(a0, 0, 0, 77, 30000) === radialSignature(a1, 0, 0, 77, 30000));
    const j0 = fanJobParams(cfgOf(a0), 45, 'draft'), j1 = fanJobParams(cfgOf(a1), 45, 'draft');
    ok('No features: job parameters identical (rangeDep null)', JSON.stringify(j0) === JSON.stringify(j1) && j1.rangeDep === null);
    const f0 = await computeFan(cfgOf(a0), 'draft', {}), f1 = await computeFan(cfgOf(a1), 'draft', {});
    ok('No features: fan identical to today (uniform, same TL)', f1.uniform && same(f0.radials[0].result, f1.radials[0].result));
    const old = { enabled: true, mode: 'front', center: 15000, width: 6000, far: oceanOf('midlatWinter') };
    ok('No features: the old section-only rangeDep still reaches the fan jobs', fanJobParams(cfgOf(a1, { rangeDep: old }), 45, 'draft').rangeDep === old);
  }

  // 7. fan through a front: not uniform, differs by bearing; features take precedence over the old rangeDep
  { const fr = { id: 'f1', type: 'front', name: 'F', x: 12000, y: 0, bearing: 0, width: 8000, preset: 'wbcFront' }, B = areaWith([fr]);
    const old = { enabled: true, mode: 'eddy', center: 5000, width: 4000, far: oceanOf('arctic') };
    const cfg = cfgOf(B, { rangeDep: old }), fan = await computeFan(cfg, 'draft', {});
    ok('Fan through a front is not uniform and differs by bearing (east toward it vs west away)', !fan.uniform && !same(fan.radials[3].result, fan.radials[9].result));
    const jE = fanJobParams(cfg, 90, 'draft'), jW = fanJobParams(cfg, 270, 'draft');
    ok('Map features take precedence: east radial gets the sampled front, west radial gets none (old rangeDep ignored)', jE.rangeDep && jE.rangeDep.mode === 'sampled' && jW.rangeDep === null);
    const plain = await computeFan(cfgOf(areaWith([])), 'draft', {});
    ok('West radial (front never reached) equals the no-feature field exactly', same(fan.radials[9].result, plain.radials[9].result));
    // section along a fan bearing == plan radial (computeRadial path uses the same params)
    const r = await computeRadial(cfg, 90, 'draft', {}); ok('computeRadial along 90 deg equals the fan radial', same(r.field, fan.radials[3].result));
    // centred eddy: uniform, one job, symmetric
    const E = areaWith([{ id: 'e', type: 'eddy', name: 'E', x: 0, y: 0, radius: 20000, kind: 'cold', preset: 'coldRing' }]); let calls = 0;
    const fe = await computeFan(cfgOf(E), 'draft', { run: async p => { calls++; return computeFieldJob(p); } });
    const direct = computeFieldJob(fanJobParams(cfgOf(E), 137, 'draft')).field;
    ok('Eddy centred on the platform: uniform fan, 1 job, equals an explicit radial at 137 deg', fe.uniform && calls === 1 && same(fe.radials[0].result, direct));
    ok('...and differs from the no-eddy field', !same(fe.radials[0].result, plain.radials[0].result)); }

  // 8. cache keys: moving a feature changes the key; caches never reuse a stale field
  { const fr = x => areaWith([{ id: 'f1', type: 'front', name: 'F', x, y: 0, bearing: 0, width: 8000, preset: 'wbcFront' }]);
    ok('Moving a front 1 km changes envHash and the radial signature toward it', envHash(cfgOf(fr(12000))) !== envHash(cfgOf(fr(13000))) && radialSignature(fr(12000), 0, 0, 90, 30000) !== radialSignature(fr(13000), 0, 0, 90, 30000));
    const cache = new RadialCache(); let calls = 0; const run = async p => { calls++; return computeFieldJob(p); };
    const a = await computeFan(cfgOf(fr(12000)), 'draft', { run, cache }); const n1 = calls;
    const b = await computeFan(cfgOf(fr(12000)), 'draft', { run, cache }); ok('Same front: fully cached', calls === n1 && b.cached === 12);
    const c = await computeFan(cfgOf(fr(16000)), 'draft', { run, cache }); ok('Moved front: recomputed, and the field toward it changed', calls > n1 && !same(a.radials[3].result, c.radials[3].result));
    const E = x => areaWith([{ id: 'e', type: 'eddy', name: 'E', x, y: 0, radius: 20000, kind: 'warm', preset: 'warmRing' }]);
    const cfgE = (x, px) => cfgOf(E(x), { platform: { x: px, y: 0 } });
    const u1 = await computeFan(cfgE(0, 0), 'draft', { run, cache }), n2 = calls, u2 = await computeFan(cfgE(5000, 5000), 'draft', { run, cache });
    ok('Uniform (centred-eddy) fans: moving eddy and platform together computes one new job (key includes the eddy and platform position)', u1.uniform && u2.uniform && calls === n2 + 1);
    const dfp = await computeFan(cfgOf(fr(12000), { ocean: oceanOf('tropical') }), 'draft', { run, cache }); ok('Changing the main ocean (feature waters are offsets of it) recomputes', dfp.computed === 12); }

  // 9. legacy section-only front/eddy: unchanged against values recorded BEFORE this change (tests/golden/rangedep_legacy_2026-11-19.json)
  { const G = JSON.parse(readFileSync(new URL('./golden/rangedep_legacy_2026-11-19.json', import.meta.url), 'utf8'));
    for (const k of ['front', 'eddy']) {
      const { ocean, rd } = G[k], env = buildEnvironment({ ocean, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: rd }), o = {};
      let worst = 0; for (const s of G[k].samples) { env.sample(s[0], s[1], o); const now = [o.c, o.cz, o.czz, o.cr, o.crr, o.crz, env.alphaAt(s[1], s[0]), env.rhoAt(s[1], s[0])]; now.forEach((v, j) => { worst = Math.max(worst, Math.abs(v - s[2 + j])); }); }
      let pw = 0; [0, 10, 50, 100, 300, 1000].forEach((z, i) => { const p = G[k].prof[i]; pw = Math.max(pw, Math.abs(env.profile.T[z] - p[0]), Math.abs(env.profile.S[z] - p[1]), Math.abs(env.profile.c[z] - p[2]), Math.abs(env.farProfile.c[z] - p[3])); });
      // foldBeams: false = the beam deposit as recorded (v63 folds beam tails at the boundaries, a separate, intended change checked in reference.test.mjs);
      // lloydV68: true = the surface-image weight as recorded (v69 changed it near the surface: reference case b)
      const f = computeFieldJob({ ocean, bathy: DEFAULT_BATHY, rmax: 40000, fHz: 1000, windMS: 5, zs: 100, q: { nRays: 600, nr: 200, nz: 100, foldBeams: false, lloydV68: true }, beamV: 360, tilt: 0, shadowFloor: 30, rays: false, rangeDep: rd }).field;
      let tw = 0, j = 0; for (let i = 0; i < f.TL.length; i += 97) tw = Math.max(tw, Math.abs(f.TL[i] - G[k].tl[j++]));
      ok(`Legacy ${k}: grid, profiles and TL identical to the pre-change recording`, worst === 0 && pw === 0 && tw === 0 && f.TL.length === G[k].tlLen, `max diffs ${worst} / ${pw} / ${tw}`);
    }
    // the explicit opt-in: blend 'params' on the old front gives a single moving thermocline in the middle (and still the end waters)
    const { ocean, rd } = G.front, envP = buildEnvironment({ ocean, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: { ...rd, blend: 'params' } });
    const envL = buildEnvironment({ ocean, bathy: DEFAULT_BATHY, rmax: 60000, fHz: 1000, windMS: 5, rangeDep: rd }), o = {}, q = {};
    let endDiff = 0; for (const z of [0, 50, 200, 1000]) { envP.sample(5000, z, o); envL.sample(5000, z, q); endDiff = Math.max(endDiff, Math.abs(o.c - q.c)); envP.sample(55000, z, o); envL.sample(55000, z, q); endDiff = Math.max(endDiff, Math.abs(o.c - q.c)); }
    let midDiff = 0; for (const z of [20, 60, 100, 150, 200]) { envP.sample(30000, z, o); envL.sample(30000, z, q); midDiff = Math.max(midDiff, Math.abs(o.c - q.c)); }
    ok("Old front with blend: 'params': same end waters, different (single-thermocline) middle", endDiff < 1e-3 && midDiff > 0.5, `ends ${endDiff.toExponential(1)}, middle up to ${midDiff.toFixed(2)} m/s`);
    ok('rangeWeight unchanged', near(rangeWeight({ enabled: true, mode: 'front', center: 30000, width: 8000 }, 30000), 0.5, 1e-12)); }

  // 10. control-point main ocean: profile-blend fallback
  { const pts = clone(main); pts.mode = 'points'; pts.nodes = [{ z: 0, T: 20, S: 35 }, { z: 100, T: 12, S: 35 }, { z: 3000, T: 3, S: 34.8 }];
    const at = featureOceanAt(A, pts, 0, 0), pr = featureProfileAt(A, pts, 0, 0, 200);
    ok('Control-point main ocean: falls back to the profile blend (no parameter ocean), profile at 50 % is the mean', at.ocean === null && near(pr.T[0], 0.5 * 20 + 0.5 * winterLike.surfaceTemp, 1e-9)); }

  // 11. field sampler, presets, validation
  { const B = areaWith([{ id: 'f1', type: 'front', name: 'F', x: 0, y: 0, bearing: 30, width: 30000, preset: 'wbcFront' }, { id: 'e1', type: 'eddy', name: 'E', x: -40000, y: 50000, radius: 30000, kind: 'cold', preset: 'coldRing' }]);
    let t0 = performance.now(); const sst = featureField(B, main, { n: 64, quantity: 'sst' }); const tS = performance.now() - t0;
    t0 = performance.now(); const sld = featureField(B, main, { n: 64, quantity: 'sld' }); const tL = performance.now() - t0;
    const c = featureField(B, main, { n: 32, quantity: 'c', z: 200 }), w = featureField(B, main, { n: 32, quantity: 'weight' });
    console.log(`INFO featureField n=64: sst ${tS.toFixed(1)} ms (${sst.profiles} profiles), sld ${tL.toFixed(1)} ms (${sld.profiles} profiles)`);
    ok('Field sampler: SST spans main to main+offset; SLD, c and weight finite; cheap enough (< 400 ms)', near(sst.min, main.surfaceTemp + FEATURE_PRESETS.coldRing.offset.surfaceTemp, 0.3) && near(sst.max, main.surfaceTemp + 6, 0.05) && [sld, c, w].every(f => f.v.every(Number.isFinite)) && w.max <= 1 && tS + tL < 400);
    const none = featureField(areaWith([]), main, { n: 8, quantity: 'sst' }); ok('Field sampler without features: uniform main-ocean value', none.min === none.max && near(none.min, main.surfaceTemp, 1e-12));
    ok('Every preset has a type, a size, offsets and a justification', Object.values(FEATURE_PRESETS).every(p => (p.type === 'eddy' ? p.radius > 0 : p.width > 0) && Object.keys(p.offset).length && p.why.length > 40));
    const list = [newFeature([], 'warmRing', 1000, 2000), newFeature([{ id: 'f1' }], 'polarFront', 0, 0, 45), { id: 'bad', type: 'blob' }, { id: 'x', type: 'eddy', x: 0, y: 0, radius: 10, preset: 'wbcFront' }, newFeature([], 'coldRing'), newFeature([], 'shelfSlope')];
    list[4].id = 'f9'; list[5].id = 'f10';
    const cf = cleanFeatures(list, 222240);
    ok('cleanFeatures: drops invalid, clamps radius, fixes mismatched preset, caps at 4', cf.features.length === MAX_FEATURES && cf.features[2].radius === 2000 && cf.features[2].preset === 'warmRing' && cf.warnings.length >= 3, cf.warnings.join(' | '));
    ok('cleanFeatures output is JSON-safe and usable', JSON.parse(JSON.stringify(cf.features)).length === 4 && featureWeights({ features: cf.features }, 1000, 2000)[0] === 1); }

  // Regression (review 2): renaming a front/eddy must not invalidate cached physics; moving it must
  { const L = []; L.push(newFeature(L, 'warmRing', 10000, 5000)); L.push(newFeature(L, 'wbcFront', 0, -9000, 70)); const area = { features: L }, k0 = featuresKey(area);
    const renamed = { features: L.map(f => ({ ...f, name: f.name + ' (renamed)' })) }, moved = { features: L.map((f, i) => (i ? f : { ...f, x: f.x + 100 })) };
    ok('featuresKey: renaming a feature keeps the cache key; moving it changes the key', k0 !== '' && featuresKey(renamed) === k0 && featuresKey(moved) !== k0 && !k0.includes('"name"')); }

  console.log(`${passes} pass, ${fails} fail`); process.exit(fails ? 1 : 0);
})();
