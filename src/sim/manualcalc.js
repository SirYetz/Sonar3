// Model answers for the training manual (v76): the Section view's calculation chain run on an exercise's own settings, never on the user's
// scenario. Pure (no DOM): one field computation (physics/job.js), the same detector, noise and reverberation as the app (ui/app.js makeConfig,
// makePd, analyse), and the target-depth row (physics/detection.js analyseRow). Prefix mc.
// An exercise state `s` has the shape of the app's state (only these parts are read): ocean, bathy, area.terrain (flat), rangeDep, sonar, target,
// reverb, noise, det, view (rmax, shadowFloor). The app builds it from its own fresh state plus the exercise's patch (ui/manual.js), so a loaded
// exercise shows on screen what the answers were computed from. Exercises run at Draft resolution for that reason.
import { DEFAULT_OCEAN, DEFAULT_BATHY, buildEnvironment } from '../physics/environment.js';
import { OCEAN_PRESETS } from '../physics/presets.js';
import { computeFieldJob } from '../physics/job.js';
import { computeReverb } from '../physics/reverb.js';
import { makePdCurve, noiseLevels, analyseRow, fomPassive, fomActive } from '../physics/detection.js';
import { sampleTL } from '../physics/tl.js';

export const MC_DRAFT = { nRays: 600, nr: 300, nz: 150 };
export const MC_KYD = 914.4;
/** Deep merge of an exercise patch into a state (objects merged, arrays and values replaced). */
export function mcMerge(t, p) {
  for (const [k, v] of Object.entries(p || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && t[k] && typeof t[k] === 'object' && !Array.isArray(t[k])) mcMerge(t[k], v);
    else t[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  return t;
}
/** Set an ocean preset on an ocean object (as the app's applyPresetTo). */
export function mcOceanPreset(ocean, key) {
  const P = OCEAN_PRESETS[key]; if (!P) return ocean;
  Object.assign(ocean, P.p);
  (ocean.features || []).forEach(f => (f.enabled = false));
  (P.features || []).forEach((f, i) => { if (ocean.features && ocean.features[i]) Object.assign(ocean.features[i], f); });
  ocean.preset = key;
  return ocean;
}
/** A minimal exercise state for Node (the app passes its own fresh state instead). */
export function mcBaseState() {
  const s = {
    ocean: JSON.parse(JSON.stringify(DEFAULT_OCEAN)), bathy: { ...DEFAULT_BATHY }, area: { terrain: { type: 'flat', depth: 3000 } },
    rangeDep: { enabled: false },
    sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 },
    target: { preset: 'nuclearSub', depth: 150, TS: 15, radiated: 125 },
    reverb: { enabled: true, pulse: 0.1, beamH: 20, Sv: -75, dslEnabled: false, dslDepth: 400, dslThickness: 150, dslSv: -65, DTrev: 6 },
    noise: { shipping: 0.5, wind: 5, offset: 0 },
    det: { mode: 'theory', pfaExp: 4, T: 10, manualDT: 10, sigma: 6, threshold: 50, procGain: 0, activeLoss: 0 },
    view: { rmax: 65 * MC_KYD, shadowFloor: 30 },
  };
  mcOceanPreset(s.ocean, 'midlatSummer');
  return s;
}
export const mcConfig = s => ({ fHz: s.sonar.f, bandwidth: s.sonar.B, DI: s.sonar.DI, sourceLevel: s.sonar.SL, shipping: s.noise.shipping, windMS: s.noise.wind, noiseOffset: s.noise.offset,
  targetTS: s.target.TS, targetNoiseSL: s.target.radiated, reverbDT: s.reverb.DTrev, procGainDB: s.det.procGain || 0, activeLossDB: s.det.activeLoss || 0 });
export const mcPd = s => makePdCurve({ mode: s.det.mode, pfa: Math.pow(10, -s.det.pfaExp), bandwidth: s.sonar.B, integrationTime: s.det.T, manualDT: s.det.manualDT, sigmaDB: s.det.sigma, detSpreadDB: 2 });
/**
 * Run one exercise state. Returns { row (target-depth row: r, TL, pd1, pd2, intervals1/2, firstRange1/2, maxRange1/2, reverbLimitedFrom), cfg, nl,
 * pd (detector curve), fom1, fom2 (dB), ssp: [{ z, c }] at the sonar, layer (sonic layer depth, m: depth of the near-surface speed maximum, 0 if none),
 * bottom (m), tlAt(r, z), s }.
 */
export function mcSection(s, q = MC_DRAFT) {
  const bathy = s.area && s.area.terrain && s.area.terrain.type === 'flat' ? { ...s.bathy, type: 'flat', depth: s.area.terrain.depth } : s.bathy;
  const rangeDep = s.rangeDep && s.rangeDep.enabled ? s.rangeDep : null, fHz = s.sonar.f;
  const env = buildEnvironment({ ocean: s.ocean, bathy, rmax: s.view.rmax, fHz, windMS: s.noise.wind, rangeDep });
  const zs = Math.min(s.sonar.depth, Math.floor(env.bottomDepth(0)) - 1), zt = Math.min(s.target.depth, Math.floor(env.maxDepth) - 1);
  const { field } = computeFieldJob({ ocean: s.ocean, bathy, rangeDep, rmax: s.view.rmax, fHz, windMS: s.noise.wind, zs, q, beamV: s.sonar.beamV ?? 30, tilt: s.sonar.tilt || 0, shadowFloor: s.view.shadowFloor ?? 30, rays: false });
  const cfg = mcConfig(s), nl = noiseLevels(cfg), pd = mcPd(s);
  const rev = s.reverb.enabled ? computeReverb(env, field, { sourceLevel: cfg.sourceLevel, zs }, s.reverb) : null;
  const row = analyseRow(field, cfg, pd, nl, zt, s.det.threshold / 100, rev);
  const ssp = [], o = {};
  for (let z = 0; z <= Math.min(env.bottomDepth(0), 3000); z += z < 400 ? 5 : 25) { env.sample(0, z, o); ssp.push({ z, c: o.c }); }
  let layer = 0, cmax = -Infinity;
  for (const p of ssp) { if (p.z > 600) break; if (p.c > cmax + 1e-6) { cmax = p.c; layer = p.z; } }
  return { s, row, cfg, nl, pd, fom1: fomPassive(cfg, nl, pd), fom2: fomActive(cfg, nl, pd), ssp, layer, bottom: env.bottomDepth(0), zs, zt, tlAt: (r, z) => sampleTL(field, r, z) };
}
/** PD (0-1) of a row at range r (m), passive (1) or active (2). */
export function mcPdAt(R, r, way = 1) { const row = R.row, a = way === 1 ? row.pd1 : row.pd2; let j = 0; while (j < row.r.length - 1 && row.r[j + 1] <= r) j++; return a[j]; }
/** TL (dB) at range r (m) on the target-depth row. */
export function mcTLAt(R, r) { const row = R.row; let j = 0; while (j < row.r.length - 1 && row.r[j + 1] <= r) j++; return row.TL[j]; }
/** Detection zones (passive 1 or active 2) in kyd: [[from, to]]. */
export const mcZones = (R, way = 1) => (way === 1 ? R.row.intervals1 : R.row.intervals2).map(([a, b]) => [a / MC_KYD, b / MC_KYD]);
/** Format kiloyards. */
export const mcK = m => `${(m / MC_KYD).toFixed(1)} kyd`;
