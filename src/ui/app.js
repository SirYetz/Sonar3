import { DEFAULT_OCEAN, DEFAULT_BATHY, buildEnvironment, buildBathymetry, profileDiagnostics, nodesFromParams } from '../physics/environment.js';
import { traceDisplayRays } from '../physics/raytrace.js';
import { computeTL, sampleTL } from '../physics/tl.js';
import { makePdCurve, noiseLevels, computePdFields, analyseRow, rangeByDepth, snrPassive, activeSE, fomPassive, fomActive } from '../physics/detection.js';
import { serializeScenario, parseScenario, SECTIONS } from './scenario.js';
import { computeFieldJob, computeFieldJobGen } from '../physics/job.js';
import { computeReverb } from '../physics/reverb.js';
import { validityWarnings, modelLimitMask, limitSpansAt } from '../physics/validity.js';
import { reciprocityCheck } from '../physics/reciprocity.js';
import { TARGET_PRESETS, SONAR_PRESETS, OCEAN_PRESETS } from '../physics/presets.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, DEFAULT_ROLES, pairRangeBearing, terrainDepth, terrainIsLand } from '../sim/area.js';
import { resolveRoles, sonarFromPreset, SENSOR_PRESET_FOR_KIND, unitSonars, sonarSelOf, useUnitSonar, sonarName } from '../sim/sensors.js';
import { radialBathy, radialWater } from '../sim/radial.js';
import { terrainKey } from '../sim/terraingrid.js';
import { activeOceanGrid, ogStats } from '../sim/oceangrid.js';
import { nciOceanLabel, nciSeabedLabel } from './ncimport.js';
import { createCastImport } from './castimport.js';
import { createFieldLog } from './fieldlog.js';
import { activeFeatures, featuresKey, cleanFeatures, MAX_FEATURES } from '../sim/oceanfeatures.js';
import { ambientNoiseSpectrum } from '../physics/noise.js';
import { soundSpeed } from '../physics/seawater.js';
import { SCHEMA, buildControls, getPath, setPath } from './controls.js';
import { createPlanView } from './plan.js';
import { DEMO_SCENARIOS, demoScenario, ENGAGE_DEMOS } from './demos.js';
import { createEngageUI, euDefaultSection } from './engageui.js';
import { createEngSectionMode } from './engsection.js';
import { saveGeneratedFile } from './save.js';
import { createGuide } from './guide.js';
import { createManual } from './manual.js';
import { createView3D } from './view3d.js';
import { createSecFan, sfnBearings } from './secfan.js';
import { mcSection, mcMerge } from '../sim/manualcalc.js';
import { M, LAYERS, fitCanvas, drawMain, drawProfiles, drawPD, drawLevels, drawRangeVsDepth, drawColorbar, featureTone, drawRangeVsFreq } from './draw.js';
import { FQ_DEFAULT, FQ_MAX, fqResolve, fqClean, fqBandField, fqCentre, fqBest, fqLabel } from '../physics/freqset.js';
import { createThemeToggle } from './theme.js';
import { CLSB_DEFAULT, clsbClean, clsbLoad, clsbSave, clsbStampFile, createClassBar } from './classbar.js';
import { createSplash } from './splash.js';
import { modelSelfCheck } from '../physics/selfcheck.js';
import { saveSetStamp } from './save.js';
import { createWorking, wkCompute } from './working.js';
import { createCheckModel } from './checkmodel.js';
import { setupHeaderMenus } from './hdrmenus.js';
import { SF_LABELS_DEFAULT, sfLabelsClean, sfDtg, sfDtgClean, sfSspAuto, sfFooterParts, sfInputWarnings, sfValidityTags, sfAssumptions, SF_LAYER_DZ, SF_FOM_DB, sfTargetDz, sfPerturbOcean, sfSpread, sfSpreadText, sfCombos, sfSnapshot, sfDiffInputs, sfDiffField, SF_PRINT_DASH, sfBarPrintText } from './secfield.js';
import { drawSetPalette, drawPalette, layerColor } from './draw.js';
const QUALITY = { draft: { nRays: 600, nr: 300, nz: 150 }, standard: { nRays: 1500, nr: 500, nz: 220 }, fine: { nRays: 3200, nr: 800, nz: 320 } };

// The Section-only build (build.mjs --section) leaves out the Scenario map, Planner and Engagement modules; ui/standalone.js then provides
// stand-ins (sstPlanStub, sstEngStub, sstEngSecStub) and the compact sensor/target set-up. Every reference to a left-out module is guarded here.
const APP_FULL = typeof createPlanView === 'function';
const appLS = () => { try { return window.localStorage; } catch (e) { return null; } };
function freshState() {
  const s = {
    lab: typeof defaultLab === 'function' ? defaultLab() : null,
    planner: null,
    planner2: null,
    engageOrders: [], engageBranches: null,
    engagement: typeof euDefaultSection === 'function' ? euDefaultSection() : null,
    freq: { ...FQ_DEFAULT },
    classification: clsbLoad(appLS()),
    /* v87: the scenario's own briefing (Scenario panel), shown on the Engagement Briefing tab for My scenario; saved in the scenario file */
    briefing: { text: '' },
    exportLabels: { ...SF_LABELS_DEFAULT },
    sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 },
    target: { preset: 'nuclearSub', depth: 150, TS: 15, radiated: 125, marker: null },
    reverb: { enabled: true, pulse: 0.1, beamH: 20, Sv: -75, dslEnabled: false, dslDepth: 400, dslThickness: 150, dslSv: -65, DTrev: 6 },
    noise: { shipping: 0.5, wind: 5, offset: 0 },
    det: { mode: 'theory', pfaExp: 4, T: 10, manualDT: 10, sigma: 6, threshold: 50, procGain: 0, activeLoss: 0 },
    ocean: JSON.parse(JSON.stringify(DEFAULT_OCEAN)),
    bathy: { ...DEFAULT_BATHY },
    rangeDep: { enabled: false, mode: 'front', center: 30 * 914.4, width: 8 * 914.4, far: freshFar() },
    units: { underwater: 'kyd' },
    area: JSON.parse(JSON.stringify(DEFAULT_AREA)),
    platforms: JSON.parse(JSON.stringify(DEFAULT_PLATFORMS)),
    sensorId: DEFAULT_ROLES.sensorId, targetId: DEFAULT_ROLES.targetId,
    view: { side: 'profiles', sspBig: false, zPlot: 6000, rmax: 65 * 914.4, quality: 'standard', planN: 72, planLayer: 'pd1', planOcean: 'none', planBathy: true, planRings: true, milSymbols: false, layer: 'tl', showRays: true, showFeatures: true, showLimits: true, nRays: 41, maxAngle: 30, shadowFloor: 30 },
  };
  s.ocean.preset = 'midlatSummer';
  applyOceanPreset(s, 'midlatSummer');
  s.sonar = s.platforms.find(p => p.id === s.sensorId).sonar;
  return s;
}
// No unit is special. The sensor unit (state.sensorId) owns the sonar the Section view, the left Sonar group and the coverage overlay use: state.sonar
// IS that unit's sonar object (one object, so an edit anywhere is an edit of the unit). The target unit (state.targetId, may be null) is where the
// Section looks; a submarine target's depth is the Target depth setting.
const secSensor = () => state.platforms.find(p => p.id === state.sensorId) || state.platforms[0];
const secTarget = () => (state.targetId ? state.platforms.find(p => p.id === state.targetId && p.id !== state.sensorId) || null : null);
function aliasSonar() {
  const r = resolveRoles(state.platforms, state.sensorId, state.targetId, state.sonar); state.sensorId = r.sensorId; state.targetId = r.targetId;
  const u = secSensor(); if (u && u.sonar) state.sonar = u.sonar;
  const t = secTarget(); if (t && t.kind === 'submarine') t.z = state.target.depth;
  return r.notes;
}
function applyPresetTo(ocean, key) {
  const P = OCEAN_PRESETS[key]; if (!P) return;
  Object.assign(ocean, P.p);
  ocean.features.forEach(f => (f.enabled = false));
  (P.features || []).forEach((f, i) => Object.assign(ocean.features[i], f));
  ocean.preset = key;
}
function applyOceanPreset(s, key) { applyPresetTo(s.ocean, key); }
function freshFar() { const f = JSON.parse(JSON.stringify(DEFAULT_OCEAN)); applyPresetTo(f, 'midlatWinter'); return f; }

const state = freshState();
let viewMode = 'section';
const $ = id => document.getElementById(id);
let cache = {};      // physics cache keyed by signature
let engSec = null;   // Section-from-engagement mode (ui/engsection.js), created after the Engagement view
let result = null;   // last full result
let timer = null;

// Section view terrain: ONE terrain for the whole app, the map's (area.terrain). The section is the radial from the sensor unit toward the target unit
// (or toward an explicitly chosen bearing), re-sampled whenever the ships or the terrain change. Flat terrain keeps the plain 'flat' engine path.
let _sbKey = '', _sbVal = null;
function secBearing() { if (state._secBearing != null) return state._secBearing; const o = secSensor(), t = secTarget(); return t ? pairRangeBearing(state.area, o, t).bearing : 0; }
function secBathy() {
  const o = secSensor(), T = state.area.terrain, b = Math.round(secBearing() * 10) / 10;
  const key = JSON.stringify([terrainKey(T), state.area.sizeM, state.area.lat0, state.area.lon0, T.type === 'flat' ? 0 : [Math.round(o.x), Math.round(o.y), b], state.view.rmax, state.bathy]);
  if (key !== _sbKey) { _sbKey = key; _sbVal = T.type === 'flat' ? { ...state.bathy, type: 'flat', depth: T.depth } : radialBathy(state.area, state.bathy, o.x, o.y, b, state.view.rmax); }
  return _sbVal;
}
// Section water: with map fronts/eddies (area.features) the section samples them along the same radial as the plan view (sim/radial.js radialWater), so the
// section through the map matches the plan radial on that bearing; the old section-only rangeDep is then ignored. Without map features: the old rangeDep.
let _srKey = '', _srVal = null;
function secRangeDep() {
  if (!activeFeatures(state.area).length && !activeOceanGrid(state.area)) return state.rangeDep;
  const o = secSensor(), b = Math.round(secBearing() * 10) / 10;
  const key = JSON.stringify([featuresKey(state.area), state.ocean, state.area.sizeM, state.area.lat0, state.area.lon0, Math.round(o.x), Math.round(o.y), b, state.view.rmax]);
  if (key !== _srKey) { _srKey = key; _srVal = radialWater(state.area, state.ocean, o.x, o.y, b, state.view.rmax); }
  return _srVal;
}
// Range spans along the section where a map feature's water weight exceeds one half (or, for a feature that only grazes the section, where it is at least
// half of its own peak, marked weak), for shading and labelling on the section plot and the readout.
function featureSpans(rd, rmax) {
  if (!rd || rd.mode !== 'sampled' || !rd.ids) return [];
  const out = [], n = 400, F = activeFeatures(state.area);
  rd.ids.forEach((id, j) => {
    const f = F.find(q => q.id === id); if (!f) return;
    const w = k => { const x = Math.min(rd.w.length - 1, (k * rmax / n) / rd.step), i = Math.min(rd.w.length - 2, Math.floor(x)), t = rd.w.length > 1 ? x - i : 0; return rd.w.length > 1 ? rd.w[i][j] * (1 - t) + rd.w[i + 1][j] * t : rd.w[0][j]; };
    let peak = 0; for (let k = 0; k <= n; k++) peak = Math.max(peak, w(k));
    if (peak < 0.05) return;
    const weak = peak <= 0.5, thr = weak ? peak / 2 : 0.5;
    let a = null;
    for (let k = 0; k <= n + 1; k++) {
      const on = k <= n && w(k) > thr;
      if (on && a === null) a = k;
      if (!on && a !== null) { out.push({ id, a: a * rmax / n, b: Math.min(k - 1, n) * rmax / n, label: f.name || id, tone: featureTone(f, state.ocean), weak, peak, type: f.type }); a = null; }
    }
  });
  return out;
}
// Every front or eddy span on this section (v62): map features, the old section-only front/eddy (Range dependence group), and for an imported
// gridded ocean the ranges where the horizontal sound speed gradient is strong ("Front (from data)"). Labels say what the feature is.
const FQ_FRONT_GRAD = 0.4 / 1000;   /* [placeholder] display threshold: depth-mean |dc/dr| of 0.4 m/s per km over the upper 300 m marks a front from data */
function spanKind(type, tone) { return type === 'eddy' ? (tone === 'cold' ? 'Cold eddy' : 'Warm eddy') : 'Front'; }
function secSpans(env) {
  const rmax = state.view.rmax, out = featureSpans(secRangeDep(), rmax).map(q => { const k = spanKind(q.type, q.tone), n = String(q.label || ''); return { ...q, label: !n || n === q.id ? k : n.toLowerCase().startsWith(k.toLowerCase()) ? n : `${k}: ${n}` }; });
  const rd = env && env.rangeDep;
  if (rd && rd.mode !== 'sampled' && (rd.mode === 'front' || rd.mode === 'eddy')) {
    const far = state.rangeDep.far, tone = far && Number.isFinite(far.surfaceTemp) && far.surfaceTemp < state.ocean.surfaceTemp ? 'cold' : 'warm';
    out.push({ id: 'rangeDep', a: Math.max(0, rd.center - rd.width / 2), b: Math.min(rmax, rd.center + rd.width / 2), label: spanKind(rd.mode, tone), tone, type: rd.mode, weak: false, peak: 1 });
  }
  if (env && activeOceanGrid(state.area)) out.push(...secDataFronts(env, rmax));
  return out;
}
function secDataFronts(env, rmax) {
  const n = 240, dr = rmax / n, g = new Float64Array(n + 1), o = {}, zTop = 5;
  for (let k = 0; k <= n; k++) {
    const r = k * dr, zb = Math.min(300, env.bottomDepth(r) - 5); let sum = 0, m = 0;
    for (let z = zTop; z <= zb; z += 25) { env.sample(r, z, o); sum += o.c; m++; }
    g[k] = m ? sum / m : NaN;
  }
  const w = Math.max(1, Math.round(2000 / dr)), grad = k => { const a = Math.max(0, k - w), b = Math.min(n, k + w); return Number.isFinite(g[a]) && Number.isFinite(g[b]) && b > a ? (g[b] - g[a]) / ((b - a) * dr) : 0; };
  const out = []; let a0 = null;
  for (let k = 0; k <= n + 1; k++) {
    const on = k <= n && Math.abs(grad(k)) > FQ_FRONT_GRAD;
    if (on && a0 === null) a0 = k;
    if (!on && a0 !== null) { if ((k - a0) * dr >= 1000) out.push({ id: 'data' + out.length, a: a0 * dr, b: Math.min(k - 1, n) * dr, label: 'Front (from data)', tone: 'data', type: 'front', weak: false, peak: 1 }); a0 = null; }
  }
  return out.slice(0, 6);
}
// Section readout for a gridded ocean: the file, and how much the sound speed at 100 m varies along this section (the range-varying profile).
function secGridText(env) {
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'), g = activeOceanGrid(state.area), src = g.source && g.source.file ? g.source.file : 'an imported file', st = ogStats(g), o = {};
  let lo = Infinity, hi = -Infinity; const z = Math.min(100, Math.max(1, env.maxDepth - 5));
  for (let k = 0; k <= 40; k++) { env.sample(k * state.view.rmax / 40, z, o); lo = Math.min(lo, o.c); hi = Math.max(hi, o.c); }
  return `${esc(src)}${g.source && g.source.timeLabel ? ', ' + esc(g.source.timeLabel) : ''} · ${g.nx} × ${g.ny} nodes, ${st.levels} levels · c at ${Math.round(z)} m ${lo.toFixed(1)}–${hi.toFixed(1)} m/s along this section`;
}
// Frequency modes (v62, physics/freqset.js): single (the sonar frequency, exactly as before), a sweep or a list. secF() is the frequency the
// Section shows; every frequency of the set has its own cached field (fqCache), computed in the background by a second worker.
let _fqKey = '', _fqVal = null;
function fqSet() { const k = JSON.stringify([state.freq, state.sonar.f]); if (k !== _fqKey) { _fqKey = k; _fqVal = fqResolve(state.freq, state.sonar.f); } return _fqVal; }
const fqActive = () => !!state.freq && state.freq.mode !== 'single';
const fqList = () => fqSet().freqs;
const fqSelIndex = () => Math.max(0, Math.min(fqList().length - 1, state.freq.sel | 0));
const secF = () => (fqActive() ? fqList()[fqSelIndex()] : state.sonar.f);
const physSigF = f => JSON.stringify([state.ocean, secBathy(), secRangeDep(), featuresKey(state.area), state.sonar.depth, f, state.sonar.beamV, state.sonar.tilt, state.noise.wind, state.view.rmax, state.view.quality, state.view.shadowFloor, state.view.nRays, state.view.maxAngle]);
const physSig = () => physSigF(secF());

function syncBounds() {
  const b = buildBathymetry(secBathy(), state.view.rmax);
  state._bottom0 = b.depth(0); state._bottomMax = b.maxDepth;
  const asked = state.sonar.depth;
  state.sonar.depth = Math.min(state.sonar.depth, Math.floor(state._bottom0) - 1);
  /* v64: remember a sonar depth that had to be lifted off the seabed, for the gentle input warning (ui/secfield.js sfInputWarnings) */
  if (state.sonar.depth < asked) sfxClamp = { asked, bottom: state._bottom0, to: state.sonar.depth };
  state.target.depth = Math.min(state.target.depth, Math.floor(state._bottomMax) - 1);
}

function makeConfig(sn = state.sonar, f = undefined) {
  return {
    fHz: f === undefined ? sn.f : f, bandwidth: sn.B, DI: sn.DI, sourceLevel: sn.SL,
    shipping: state.noise.shipping, windMS: state.noise.wind, noiseOffset: state.noise.offset,
    targetTS: state.target.TS, targetNoiseSL: state.target.radiated, reverbDT: state.reverb.DTrev,
    procGainDB: state.det.procGain || 0, activeLossDB: state.det.activeLoss || 0,
  };
}
function makePd(sn = state.sonar) {
  const d = state.det;
  return makePdCurve({ mode: d.mode, pfa: Math.pow(10, -d.pfaExp), bandwidth: sn.B, integrationTime: d.T, manualDT: d.manualDT, sigmaDB: d.sigma, detSpreadDB: 2 });
}

// ---------- full compute ----------
// ---------- background compute (Web Worker with synchronous fallback) ----------
const APP_WORKER_READY_MS = 3000, APP_SLICE_MS = 40, APP_SLOW_DRAFT_MS = 2500;   /* [placeholder] a Draft slower than this = slow machine */
function makeRunner() {
  // One Blob URL for the whole session (it used to be re-created, and never released, on every settings change: review 2026-11-19).
  const r = { w: null, pending: new Map(), seq: 0, broken: false };
  let url = null;
  // Main-thread fallback (no worker): v68 runs the job in slices of APP_SLICE_MS between which the page can paint, take input and cancel; same result.
  const local = (id, params) => {
    let g = null;
    const step = () => {
      const p = r.pending.get(id); if (!p) return;
      try {
        if (!g) g = computeFieldJobGen({ ...params });
        const t = performance.now(); let x;
        do { x = g.next(); } while (!x.done && performance.now() - t < APP_SLICE_MS);
        if (!x.done) { setTimeout(step, 0); return; }
        r.pending.delete(id); p.resolve(x.value);
      } catch (e) { r.pending.delete(id); p.reject(e); }
    };
    setTimeout(step, 15);
  };
  r.mainThread = () => r.broken || !r.w;
  const spawn = () => {
    try {
      if (!url) url = URL.createObjectURL(new Blob([document.getElementById('worker-src').textContent], { type: 'text/javascript' }));
      const w = new Worker(url);
      // v68: a worker that never says it is ready within APP_WORKER_READY_MS (blocked without an error event) is treated like a failed one
      const dog = setTimeout(() => { if (r.w === w && !w.ready) w.onerror(); }, APP_WORKER_READY_MS);
      w.onmessage = e => { if (e.data && e.data.ready) { w.ready = true; clearTimeout(dog); return; } const p = r.pending.get(e.data.id); if (!p) return; r.pending.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data); };
      // A worker that fails after starting (e.g. blocked by policy on a locked-down machine): stop using workers for good and finish the waiting
      // jobs on the main thread, instead of rejecting them as 'cancelled' (which left the app stuck on "Computing...").
      w.onerror = () => { r.broken = true; try { w.terminate(); } catch (e) { /* ignore */ } if (r.w === w) r.w = null; r.pending.forEach((p, id) => local(id, p.params)); };
      return w;
    } catch (err) { r.broken = true; return null; }
  };
  r.cancel = () => { if (r.w) { r.w.terminate(); r.w = null; } r.pending.forEach(p => p.reject(new Error('cancelled'))); r.pending.clear(); };
  r.run = params => new Promise((resolve, reject) => {
    const id = ++r.seq;
    if (!r.broken && !r.w) r.w = spawn();
    r.pending.set(id, { resolve, reject, params });
    if (r.w) r.w.postMessage({ id, params }); else local(id, params);
  });
  return r;
}
const fieldRunner = makeRunner(), sweepRunner = makeRunner(), freqRunner = makeRunner();
let reqId = 0, inflight = null;
const setStatus = (t, busy) => { $('status').textContent = t; $('status').title = t; $('status').dataset.busy = busy ? '1' : ''; document.body.classList.toggle('busy', !!busy); };
const envArgs = (rmax = state.view.rmax, f = secF()) => ({ ocean: state.ocean, bathy: secBathy(), rmax, fHz: f, windMS: state.noise.wind, rangeDep: secRangeDep() });
function jobParams(q, rays, zs = state.sonar.depth, f = secF()) {
  return { ocean: state.ocean, bathy: secBathy(), rangeDep: secRangeDep(), rmax: state.view.rmax, fHz: f, windMS: state.noise.wind, zs, q, beamV: state.sonar.beamV, tilt: state.sonar.tilt,
    shadowFloor: state.view.shadowFloor, rays, nRays: state.view.nRays, maxAngle: state.view.maxAngle };
}
function recompute() {
  syncBounds(); controls.refresh();
  if (viewMode === 'scenario' || viewMode === 'planner') { plan.redraw(); plan.schedule(); return; }
  const sig = physSig();
  if (fqActive()) {
    fqSyncBase();
    if (state.freq.show === 'band') { const B = fqBandEntry(); if (B) { cache = B; result = analyse(); render(); setStatus(`Band average of ${fqList().length} frequencies, ${fqLabel(fqList()[0])}–${fqLabel(fqList()[fqList().length - 1])} (incoherent)`, false); return; } }
    const hit = fqCache.get(sig); if (hit) { inflight = null; reqId++; cache = hit; result = analyse(); render(); setStatus(`${fqLabel(hit.fHz)} · from the frequency cache`, false); fqKick(); return; }
  }
  if (cache.sig === sig && cache.stage === 'final') { result = analyse(); render(); setStatus(`Updated · ${cache.ms.toFixed(0)} ms`, false); return; }
  if (inflight && inflight.sig === sig) { if (cache.field) { result = analyse(); render(); } return; }   // already computing this scene
  const my = ++reqId; inflight = { sig }; fieldRunner.cancel();
  setStatus('Computing…', true);
  const env = buildEnvironment(envArgs()), spans = secSpans(env), fNow = fqActive() ? secF() : undefined;
  const stages = state.view.quality === 'draft' ? ['draft'] : ['draft', state.view.quality];
  (async () => { try {
    for (let k = 0; k < stages.length; k++) {
      const last = k === stages.length - 1, t0 = performance.now();
      let res; try { res = await fieldRunner.run(jobParams(QUALITY[stages[k]], true)); } catch (e) { if (e.message !== 'cancelled') setStatus('Compute error: ' + e.message, false); return; }
      if (my !== reqId) return;
      cache = { sig: last ? sig : null, stage: last ? 'final' : 'draft', env, spans, field: res.field, rays: res.rays, diag: profileDiagnostics(env), ms: performance.now() - t0, fHz: fNow };
      // v68 slow machine: the first Draft of the session decides. With no background worker, or a Draft slower than APP_SLOW_DRAFT_MS, the Section
      // switches to Draft (unless "always use the higher resolution" was chosen on this machine) and keeps this picture as the final one.
      if (!last && !appSlowDone && fNow === undefined && appSlowCheck(cache.ms)) { cache.sig = physSig(); cache.stage = 'final'; result = analyse(); render(); setStatus(`Updated · ${cache.ms.toFixed(0)} ms (draft, slow machine)`, false); return; }
      if (last && fNow !== undefined) fqCache.set(sig, cache);
      result = analyse(); render();
      if (last && fNow !== undefined) fqKick();
      setStatus(last ? `Updated · ${cache.ms.toFixed(0)} ms (${stages[k]})` : 'Draft shown · refining…', !last);
    }
  } finally { if (my === reqId) inflight = null; } })();   // always cleared, also after an error, so the same settings can be retried
}

// ---------- v69: two-direction check (physics/reciprocity.js) ----------
// On demand: the field from a source at the target depth, so each leg uses its physical direction. Keyed to the scene and target depth; any change
// hides the result until it is run again.
const rcRunner = makeRunner();
let rcState = null;
const rcKey = () => `${physSig()}|${state.target.depth}`;
function rcRun() {
  if (!cache.field || fqActive()) return;
  const key = rcKey(), q = QUALITY[state.view.quality] || QUALITY.standard, t0 = performance.now();
  rcRunner.cancel(); rcState = { key, status: 'running' }; render();
  rcRunner.run(jobParams(q, false, state.target.depth)).then(res => {
    if (!rcState || rcState.key !== key || rcKey() !== key || !result) return;
    const R = result, aS = cache.env.alphaAt(state.sonar.depth) / 1000;
    rcState = { key, status: 'done', ms: performance.now() - t0, res: reciprocityCheck({ row: R.row, fwd: cache.field, revField: res.field, zs: state.sonar.depth, zt: state.target.depth, cfg: R.cfg, pd: R.pd, nl: R.nl, rev: R.rev, threshold: state.det.threshold / 100, floorDB: state.view.shadowFloor, aS }) };
    render();
  }).catch(e => { if (e.message !== 'cancelled' && rcState && rcState.key === key) { rcState = { key, status: 'error', msg: e.message }; render(); } });
}
function rcCard() {
  if (!cache.field || cache.stage !== 'final') return '';
  if (fqActive()) return '';
  const head = '<section class="card rc"><h3>Both directions</h3>';
  const btn = t => `<button type="button" data-sfx="rcRun">${t}</button>`;
  const intro = '<p class="hint">The picture is computed from the sonar and used both ways. This check computes it from the target too, so the passive leg runs target → sonar and the echo comes back the right way; ray results are not exactly reciprocal, mostly in shadow zones.</p>';
  if (!rcState || rcState.key !== rcKey()) return `${head}${intro}${btn('Check both directions')}</section>`;
  if (rcState.status === 'running') return `${head}<p>Computing the field from the target (${Math.round(state.target.depth)} m)…</p></section>`;
  if (rcState.status === 'error') return `${head}<p>Could not compute: ${rcState.msg.replace(/</g, '&lt;')}</p>${btn('Try again')}</section>`;
  const r = rcState.res, k = m => (m > 0 ? km(m) : 'none'), dd = (a, b) => { const d = b - a; return Math.abs(d) < 0.005 * state.view.rmax ? '' : ` <small>(${d > 0 ? '+' : '−'}${km(Math.abs(d))})</small>`; };
  const row = (lab, a, b) => `<tr><th>${lab}</th><td>${k(a)}</td><td>${k(b)}${dd(a, b)}</td></tr>`;
  const big = r.maxRangeChange > 0.05 * state.view.rmax;
  return `${head}<p>Loss sonar → target against target → sonar: median ${r.lit.med.toFixed(1)} dB, max ${r.lit.max.toFixed(1)} dB where rays reach${r.shadow.n ? `; in shadow zones median ${r.shadow.med.toFixed(1)}, max ${r.shadow.max.toFixed(1)} dB` : ''}.</p>
<table class="rcT"><thead><tr><th>${UL()}</th><th>One direction (shown)</th><th>Both directions</th></tr></thead><tbody>
${row('1-way first zone', r.fwd.firstRange1, r.firstRange1)}${row('1-way furthest', r.fwd.maxRange1, r.maxRange1)}${row('2-way first zone', r.fwd.firstRange2, r.firstRange2)}${row('2-way furthest', r.fwd.maxRange2, r.maxRange2)}</tbody></table>
<p class="${big ? 'warnTxt' : 'hint'}">${big ? 'The ranges move by more than 5 % of the plotted range: treat the ranges shown as uncertain by about that much.' : 'The ranges hardly move: reciprocity is not an issue for this picture.'} <small>(${(rcState.ms / 1000).toFixed(1)} s; the reverse field has no beam pattern, so the sonar's vertical beam is applied from the forward field)</small></p>${btn('Run again')}</section>`;
}

// ---------- v68: slow-machine default ----------
let appSlowDone = false;
const APP_SLOW_KEY = 'sonarTDA.slowOk';
function appSlowCheck(ms) {
  appSlowDone = true;
  const main = fieldRunner.mainThread(), slow = main || ms > APP_SLOW_DRAFT_MS;
  let ok = null; try { ok = appLS() && appLS().getItem(APP_SLOW_KEY); } catch (e) { ok = null; }
  if (!slow || ok === '1' || state.view.quality === 'draft') return false;
  const was = state.view.quality; state.view.quality = 'draft'; controls.refresh();
  appSlowShow(was, main ? 'this browser runs no background worker, so the computing shares the page' : `the first draft picture took ${(ms / 1000).toFixed(1)} s`);
  return true;
}
function appSlowShow(was, why) {
  const el = $('slowHint'); if (!el) return;
  const W = was === 'fine' ? 'Fine' : 'Standard';
  el.innerHTML = `<span><b>Slow machine:</b> ${why}. Switched to Draft resolution; the ranges still use the full model, on a coarser grid.</span><button type="button" data-q="once">Use ${W}</button><button type="button" data-q="always">Always use ${W} on this machine</button><button type="button" data-q="x" aria-label="Dismiss">×</button>`;
  el.hidden = false;
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; el.hidden = true;
    if (b.dataset.q === 'always') { try { const L = appLS(); if (L) L.setItem(APP_SLOW_KEY, '1'); } catch (err) { /* storage disabled */ } }
    if (b.dataset.q !== 'x') { state.view.quality = was; controls.refresh(); recompute(); } };
}
function analyse(field = cache.field, zs = state.sonar.depth, f = cache.fHz, env = cache.env) {
  const cfg = makeConfig(state.sonar, f), nl = noiseLevels(cfg), pd = makePd();
  const rev = state.reverb.enabled ? computeReverb(env, field, { sourceLevel: cfg.sourceLevel, zs }, state.reverb) : null;
  const fields = computePdFields(field, cfg, pd, nl, rev);
  const row = analyseRow(field, cfg, pd, nl, state.target.depth, state.det.threshold / 100, rev);
  return { cfg, nl, pd, fields, row, rev, fom1: fomPassive(cfg, nl, pd), fom2: fomActive(cfg, nl, pd) };
}

// ---------- rendering ----------
/* c(r,z) and c(r,z) - c(0,z) on the TL grid, cached per computed scene (v64: for any scene C, so the pinned A of a compare can use it too) */
function soundSpeedFields(C = cache) {
  if (C.csField) { sfxCsScale(); return C; }
  const f = C.field, env = C.env, a = new Float32Array(f.nr * f.nz), d = new Float32Array(f.nr * f.nz), o = {}, o0 = {};
  let lo = Infinity, hi = -Infinity, m = 0;
  for (let i = 0; i < f.nz; i++) {
    const z = (i + 0.5) * f.dz; env.sample(0, z, o0);
    for (let j = 0; j < f.nr; j++) {
      const r = (j + 0.5) * f.dr; env.sample(r, z, o); a[i * f.nr + j] = o.c; d[i * f.nr + j] = o.c - o0.c;
      if (z <= env.bottomDepth(r)) { if (o.c < lo) lo = o.c; if (o.c > hi) hi = o.c; m = Math.max(m, Math.abs(o.c - o0.c)); }
    }
  }
  C.csLo = Math.floor(lo); C.csHi = Math.ceil(hi); C.dcsM = Math.max(0.5, Math.ceil(m * 2) / 2);
  C.csField = a; C.dcsField = d; sfxCsScale(); return C;
}
/* one colour scale for the sound speed layers over the picture and, in compare mode, the pinned A */
function sfxCsScale() {
  const S = [cache, cmpA && cmpA.cache].filter(C => C && C.csField);
  if (!S.length) return;
  LAYERS.cs.lo = Math.min(...S.map(C => C.csLo)); LAYERS.cs.hi = Math.max(Math.max(...S.map(C => C.csHi)), LAYERS.cs.lo + 1);
  const m = Math.max(...S.map(C => C.dcsM)); LAYERS.dcs.lo = -m; LAYERS.dcs.hi = m;
}
function layerData(C = cache, R = result) {
  const k = state.view.layer;
  return k === 'tl' ? C.field.TL : k === 'cs' ? soundSpeedFields(C).csField : k === 'dcs' ? soundSpeedFields(C).dcsField : R.fields[k];
}
function contours(R = result) {
  const k = state.view.layer, c1 = cssv('--c1'), c2 = cssv('--c2'), d2 = drawPalette() === 'print' ? SF_PRINT_DASH.c2 : undefined;
  if (k === 'cs' || k === 'dcs') return [];
  if (k === 'tl') return [{ level: R.fom1, color: c1, label: `1-way FOM ${R.fom1.toFixed(0)} dB` }, { level: R.fom2, color: c2, dash: d2, label: `2-way FOM ${R.fom2.toFixed(0)} dB/way` }];
  if (k === 'pd1') return [{ level: state.det.threshold, color: c1, label: `PD = ${state.det.threshold}%` }];
  if (k === 'pd2') return [{ level: state.det.threshold, color: c2, dash: d2, label: `PD = ${state.det.threshold}%` }];
  return [{ level: 0, color: k === 'se1' ? c1 : c2, dash: k === 'se1' ? undefined : d2, label: 'signal excess = 0 dB' }];
}
const cssv = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();

// v67 model-limit map (physics/validity.js modelLimitMask: shadow-zone floor cells and far-field surface-image cells), memoised per cache entry.
function secLimits(C = cache) {
  if (!C || !C.field || !C.env) return null;
  const f = C.fHz === undefined ? state.sonar.f : C.fHz, key = [state.sonar.depth, f, state.view.shadowFloor].join();
  if (C._lim && C._limKey === key) return C._lim;
  C._lim = modelLimitMask(C.field, { aS: C.env.alphaAt(state.sonar.depth) / 1000, shadowFloorDB: state.view.shadowFloor, zs: state.sonar.depth, fHz: f, sld: C.diag ? C.diag.sonicLayerDepth : 0, bottomDepth: r => C.env.bottomDepth(r) });
  C._limKey = key; return C._lim;
}
const secLimitsShown = () => (state.view.showLimits !== false ? secLimits() : null);
function render() {
  if (!cache.env || !result) return;
  const { env, field, rays } = cache, zmax = plotZ(env);
  drawMain($('main'), { field, data: layerData(), layer: state.view.layer, env, rmax: state.view.rmax, zmax, zs: state.sonar.depth,
    target: state.target.marker, rays: state.view.showRays ? rays : null, contours: contours(), targetDepth: state.target.depth, rd: null, spans: cache.spans || [], showFeatures: state.view.showFeatures !== false, limits: secLimitsShown() });
  drawColorbar($('cbar'), state.view.layer);
  drawSide(zmax);
  drawLevels($('lvl'), result.row, { rmax: state.view.rmax, hasRev: !!result.rev });
  drawPD($('pd'), result.row, { rmax: state.view.rmax, threshold: state.det.threshold / 100 /* drawPD's Y() takes a fraction; the percent value drew the line off the canvas */, targetR: state.target.marker ? state.target.marker.r : null });
  sfxDrawCompare(); renderReadout(); fqRender(); sfxSpreadKick();
}
let sspLayout = null, drag = null;
const plan = (APP_FULL ? createPlanView : sstPlanStub)({ state, $, makeConfig, makePd, cssv, onStatus: setStatus, onOpenSection: (bearing, marker) => openSection(bearing, marker), onRoles: setRole, onView: v => setView(v),
  onSonarEdited: () => { cache = {}; sweep = null; syncBounds(); controls.refresh(); syncBanner(); if (viewMode === 'scenario') { plan.redraw(); plan.schedule(); } },
  /* NetCDF import or area position changed (ui/ncimport.js): the Section view and the controls follow */
  onEnvImported: () => { cache = {}; sweep = null; syncBounds(); syncMode(); controls.refresh(); syncBanner(); } });
// Change the sensor unit, the target unit, or repair both after units were deleted or reordered ('units'); 'targetDepth': the target unit's depth was edited.
function setRole(kind, id) {
  const P = state.platforms; let txt = '';
  if (kind === 'sensor') { const u = P.find(p => p.id === id); if (!u) return; if (!u.sonar) { u.sonar = sonarFromPreset(SENSOR_PRESET_FOR_KIND[u.kind]); txt = ` It was given a default ${u.kind === 'helicopter' ? 'dipping sonar' : 'sonar'}; edit it in the Units tab or the Sonar group.`; } state.sensorId = u.id; if (state.targetId === u.id) state.targetId = null; txt = `Sensor unit: ${u.name}.` + txt; }
  else if (kind === 'sonar') { const u = secSensor(); if (!u || unitSonars(u).length < 2) return; useUnitSonar(u, +id); state.sonar = u.sonar; sfxClamp = null; txt = `${u.name} now uses its ${sonarName(u.sonar)} in the Section and the Sonar group.`; }
  else if (kind === 'target') { state.targetId = id && id !== state.sensorId && P.some(p => p.id === id) ? id : null; const t = secTarget(); if (t && t.kind === 'submarine') state.target.depth = Math.max(1, Math.round(t.z)); if (t) state._secBearing = null; txt = t ? `Target unit: ${t.name}.` : 'No target unit: the Section uses a chosen bearing.'; }
  if (kind !== 'targetDepth') { const notes = aliasSonar(); if (notes.length) txt = (txt ? txt + ' ' : '') + notes.join('; ') + '.'; }
  cache = {}; sweep = null; syncBounds(); syncBanner(); controls.refresh(); plan.roleUI();
  if (kind !== 'targetDepth') plan.resetDet();
  if (txt) setStatus(txt, false); recompute();
}
// Engagement view: living demonstrations played back on their own full-width map (ui/engageui.js).
const eng = (typeof createEngageUI === 'function' ? createEngageUI : sstEngStub)({ state, $, cssv, onStatus: setStatus, demos: typeof ENGAGE_DEMOS !== 'undefined' ? ENGAGE_DEMOS : [], onOpenSection: res => engSec.enter(res) });
/* v82: Ocean data view (both builds) */
const ovw = typeof createOceanView === 'function' ? createOceanView({ state, $, cssv, changed: () => { cache = {}; sweep = null; syncBounds(); syncMode(); controls.refresh(); syncBanner(); if (plan.syncControls) plan.syncControls(); if (plan.syncOcean) plan.syncOcean(); recompute(); },
  openSection: () => setView('section'), open3d: (fn, opts) => { if (!view3d) return false; view3d.open(fn, opts || {}); return true; } }) : null;
// Section view from an engagement (right-click a unit in the Engagement view, paused): the user's scenario is set aside and restored exactly on leaving.
// restoring re-links state.sonar to the sensor unit's own sonar object without any other repair, so the restored scenario is exactly the saved one
const engSecRefresh = restoring => { if (restoring) { const u = secSensor(); if (u && u.sonar) state.sonar = u.sonar; } else aliasSonar(); cache = {}; sweep = null; inflight = null; reqId++; fieldRunner.cancel(); syncBounds(); controls.refresh(); plan.roleUI(); try { if (plan.syncOcean) plan.syncOcean(); } catch (e) { console.warn('ocean panel sync failed:', e); } syncBanner(); };
engSec = (typeof createEngSectionMode === 'function' ? createEngSectionMode : sstEngSecStub)({ state, $, onEnter: () => { engSecRefresh(); setView('section'); setStatus('Section from the engagement: Back returns to the paused playback.', false); },
  onRestore: back => { engSecRefresh(true); if (back) setView('engage'); }, resumeEngagement: t => eng.resumeAt(t) });
document.addEventListener('sonar:playMine', () => { setView('engage'); eng.playMine(); });
// Open the Section view along a bearing from the own ship, using the plan-view terrain sampled along that radial.
function openSection(bearing, markerRange) {
  state._secBearing = bearing == null ? null : bearing;
  state.target.marker = markerRange > 0 && markerRange <= state.view.rmax ? { r: markerRange, z: state.target.depth } : null;
  cache = {}; sweep = null; setView('section');
}
function clearSection() { state._secBearing = null; cache = {}; sweep = null; syncBanner(); recompute(); }
function syncBanner() {
  const el = $('secBanner'); if (!el) return; el.hidden = !!(engSec && engSec.active());
  const fixed = state._secBearing != null, tg = secTarget(), o = secSensor();
  const nf = activeFeatures(state.area).length;
  $('secBannerText').innerHTML = `<b>Sensor</b> ${appEsc(o.name)} (${appEsc((SONAR_PRESETS[state.sonar.preset] || { label: state.sonar.preset }).label)}, ${Math.round(state.sonar.depth)} m) · <b>looking</b> ${Math.round(secBearing())}° true${fixed ? ' (chosen bearing)' : tg ? ' toward <b>target</b> ' + appEsc(tg.name) : ''}. Change either in Scenario &gt; Units, or right-click a unit on the map. The terrain is the map terrain${nciSeabedLabel(state) ? ' (' + appEsc(nciSeabedLabel(state).replace(/^Seabed: g/, 'g')) + ')' : ''}${nciOceanLabel(state) ? `. <b>${appEsc(nciOceanLabel(state))}</b>` : ''}${nf ? `; the water follows the ${nf} front${nf > 1 ? 's/eddies' : '/eddy'} on the map (Scenario, Ocean tab)` : ''}.`;
  if (!APP_FULL) { $('secBannerText').innerHTML = $('secBannerText').innerHTML.replace('Change either in Scenario &gt; Units, or right-click a unit on the map.', 'Change either in Sensor and target (left).').replace(/ on the map \(Scenario, Ocean tab\)/, ' (from the scenario file)'); $('secToPlan').hidden = true; }
  $('secBack').hidden = !fixed || !tg; $('secBack').textContent = tg ? `Look toward ${tg.name} again` : 'Follow the target again';
  const so = $('sonarOwner'), L = unitSonars(o);
  if (so) so.innerHTML = `The sonar of the <b>sensor unit, ${appEsc(o.name)}</b>${L.length > 1 ? `, which carries ${L.length}: choose which one below` : ''}. Every unit has its own sonar${APP_FULL ? 's' : ''}: choose the sensor unit in ${APP_FULL ? 'Scenario &gt; Units' : 'Sensor and target'}.`;
  /* v92: a unit with several sonars (hull and towed array, say): the one the Section uses */
  const row = $('secSonarRow'), sel = $('secSonarSel');
  if (row && sel) { row.hidden = L.length < 2; const sig = L.map(sonarName).join('\u0001'); if (sel.dataset.sig !== sig) { sel.innerHTML = L.map((x, i) => `<option value="${i}">${appEsc(sonarName(x))}</option>`).join(''); sel.dataset.sig = sig; } sel.value = String(sonarSelOf(o)); }
}
const appEsc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const VIEW_HINTS = { ocean: 'Ocean data: look into an ocean file: fields by depth and time, the water column at any point, ship and submarine for a section.', section: 'Section: range-depth view of what the sensor unit\'s sonar hears toward the target unit.', scenario: 'Scenario: build the situation: units, sensors, ocean, coverage. Right-click a unit for more.', planner: 'Planner: let the solver propose plans for your forces, then apply one to the scenario.', engage: 'Engagement: watch a living engagement play out.' };
function setView(v) {
  if (v === 'plan') v = 'scenario';
  if (engSec && engSec.active() && v !== 'section') engSec.exit(false);
  const prev = viewMode, mapView = v === 'scenario' || v === 'planner'; viewMode = v; document.querySelector('.center').classList.toggle('plan', mapView); if ($('planView')) $('planView').hidden = !mapView;
  if ($('viewHint')) $('viewHint').textContent = VIEW_HINTS[v] || '';
  document.querySelector('.center').classList.toggle('eng', v === 'engage'); document.body.classList.toggle('engMode', v === 'engage'); if ($('engView')) $('engView').hidden = v !== 'engage';
  document.querySelector('.center').classList.toggle('ovw', v === 'ocean'); document.body.classList.toggle('ovwMode', v === 'ocean'); if (ovw) { if (v === 'ocean') ovw.show(); else ovw.hide(); }
  document.querySelectorAll('#viewSwitch button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  // v90: each view shows the left-column groups it uses (template CSS: secMode / scnMode / plnMode)
  document.body.classList.toggle('secMode', v === 'section'); document.body.classList.toggle('scnMode', v === 'scenario'); document.body.classList.toggle('plnMode', v === 'planner');
  if (v === 'planner') plnEnvChip();
  syncBanner();
  if (v !== 'engage') eng.hide();
  if (v === 'ocean') { plan.hide(); return; }
  if (v === 'engage') { plan.hide(); eng.show(); } else if (mapView) { syncBounds(); plan.show(v); } else {
    plan.hide();
    const tg = secTarget(); if ((prev === 'scenario' || prev === 'planner') && state._secBearing == null && tg) { const r = pairRangeBearing(state.area, secSensor(), tg).range; state.target.marker = r > 0 && r <= state.view.rmax ? { r, z: tg.kind === 'submarine' ? state.target.depth : Math.max(5, tg.z) } : null; }
    recompute();
  }
}
// v90: the Planner has no left column; this chip names the shared environment and links to where it is set
function plnEnvChip() { const c = $('plnEnv'); if (!c) return; let t = ''; try { t = [sfxSspNow(), sfxBottomText(), sfxBathyText()].filter(Boolean).join(' · '); } catch (e) { t = ''; } $('plnEnvText').textContent = t || 'shared with the Scenario'; c.hidden = false; }
$('secBack').addEventListener('click', clearSection); if ($('plnEnvGo')) $('plnEnvGo').addEventListener('click', e => { e.preventDefault(); setView('scenario'); }); $('secToPlan').addEventListener('click', () => setView('scenario'));
// v88: with an imported gridded ocean the water at the sensor comes from the grid, not from the editable profile points (they are only the
// fallback profile), so the points are not drawn over it
const pointsMode = () => state.ocean.mode === 'points' && !activeOceanGrid(state.area);
let sspHover = null;
function profileOpts(zmax, diag) {
  const o = { zmax, zs: state.sonar.depth, targetDepth: state.target.depth, diag, far: farLabel(), hover: drag ? null : sspHover };
  if (state.ocean.mode === 'points' && activeOceanGrid(state.area)) o.note = 'water at the sensor: imported ocean grid';
  if (pointsMode()) {
    o.nodes = state.ocean.nodes.map(n => ({ ...n, c: soundSpeed(n.T, n.S, n.z) }));
    if (drag) o.fixed = drag.fixed;
  }
  return o;
}
// solve temperature giving sound speed c at salinity S, depth z (bisection, monotone in T over -2..35 C)
function tempForSpeed(c, S, z) {
  let lo = -2, hi = 35;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (soundSpeed(m, S, z) < c) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
function nodeHit(x, y) {
  if (!sspLayout || !pointsMode()) return null;
  const L = sspLayout, nodes = state.ocean.nodes;
  let best = null, bd = 11;
  for (const P of L.panels) for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], v = P.key === 'c' ? soundSpeed(n.T, n.S, n.z) : n[P.key];
    const px = P.x0 + (v - P.lo) / (P.hi - P.lo) * (P.x1 - P.x0), py = L.y0 + n.z / L.zmax * L.ph;
    const dd = Math.hypot(px - x, py - y); if (dd < bd) { bd = dd; best = { idx: i, panel: P }; }
  }
  return best;
}
function panelAt(x) { return sspLayout && sspLayout.panels.find(P => x >= P.x0 && x <= P.x1); }
function setupNodeEditing() {
  const cv = $('ssp');
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => {
    if (state.view.side !== 'profiles' || !pointsMode()) return;
    const [x, y] = pos(e), hit = nodeHit(x, y); if (!hit) return;
    drag = { ...hit, fixed: Object.fromEntries(sspLayout.panels.map(P => [P.key, [P.lo, P.hi, P.pad]])) };
    cv.setPointerCapture(e.pointerId); e.preventDefault();
  });
  // v88: hold the pointer still over the profiles for a moment to read the values at that depth
  let hoverT = 0;
  const hoverAt = y => { if (state.view.side !== 'profiles' || !sspLayout || !cache.env) return; const L = sspLayout, z = (y - L.y0) / L.ph * L.zmax; const nz = z >= 0 && z <= L.zmax ? { z } : null; if (JSON.stringify(nz) === JSON.stringify(sspHover)) return; sspHover = nz; sspLayout = drawProfiles(cv, cache.env, profileOpts(L.zmax, cache.diag)); };
  cv.addEventListener('pointerleave', () => { clearTimeout(hoverT); if (sspHover) { sspHover = null; if (state.view.side === 'profiles' && cache.env && sspLayout) sspLayout = drawProfiles(cv, cache.env, profileOpts(sspLayout.zmax, cache.diag)); } });
  cv.addEventListener('pointermove', e => {
    const [x, y] = pos(e);
    if (!drag) { cv.style.cursor = nodeHit(x, y) ? 'grab' : 'default'; clearTimeout(hoverT); if (sspHover) hoverAt(y); else hoverT = setTimeout(() => hoverAt(y), 350); return; }
    cv.style.cursor = 'grabbing';
    const nodes = state.ocean.nodes, n = nodes[drag.idx], P = drag.panel, L = sspLayout;
    const v = P.lo + (x - P.x0) / (P.x1 - P.x0) * (P.hi - P.lo);
    if (drag.idx !== 0 && drag.idx !== nodes.length - 1) {
      const z = Math.round(Math.min(L.zmax, Math.max(0, (y - L.y0) / L.ph * L.zmax)));
      n.z = Math.max(nodes[drag.idx - 1].z + 2, Math.min(nodes[drag.idx + 1].z - 2, z));
    }
    if (P.key === 'T') n.T = +Math.min(35, Math.max(-2, v)).toFixed(2);
    else if (P.key === 'S') n.S = +Math.min(42, Math.max(0, v)).toFixed(2);
    else n.T = +tempForSpeed(v, n.S, n.z).toFixed(2);
    liveProfile();
    clearTimeout(timer); timer = setTimeout(recompute, 200);
  });
  const end = () => { if (drag) { drag = null; liveProfile(); clearTimeout(timer); recompute(); } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', e => {
    if (state.view.side !== 'profiles' || !pointsMode()) return;
    const [x, y] = pos(e), nodes = state.ocean.nodes, hit = nodeHit(x, y);
    if (hit) { if (hit.idx !== 0 && hit.idx !== nodes.length - 1 && nodes.length > 3) nodes.splice(hit.idx, 1); else return; }
    else {
      const P = panelAt(x); if (!P) return;
      const z = Math.round((y - sspLayout.y0) / sspLayout.ph * sspLayout.zmax);
      if (z <= 2 || z >= nodes[nodes.length - 1].z - 2 || nodes.some(n => Math.abs(n.z - z) < 8)) return;
      const env = buildEnvironment(envArgs());
      nodes.push({ z, T: +env.profile.T[z].toFixed(2), S: +env.profile.S[z].toFixed(2) }); nodes.sort((p, q) => p.z - q.z);
    }
    liveProfile(); clearTimeout(timer); recompute();
  });
}
// The far-water profile on the Profiles panel, named after the front or eddy it comes from (v62).
function farLabel() {
  const env = cache.env, F = env && env.farProfile, sp = cache.spans || [];
  if (!F || state.view.showFeatures === false || !sp.length) return null;
  const r = Number.isFinite(F.range) ? F.range : null, q = (r !== null ? sp.find(t => r >= t.a - 1 && r <= t.b + 1) : null) || sp.find(t => t.id === 'rangeDep') || sp[0];
  return { label: `${q.label}${r !== null ? ` at ${km(r)} ${UL()}` : ` beyond ${km(q.a)} ${UL()}`}`, tone: q.tone };
}
function syncMode() { $('ssp').style.touchAction = pointsMode() && state.view.side === 'profiles' ? 'none' : ''; }
function resampleNodes() { state.ocean.nodes = nodesFromParams(state.ocean, state._bottomMax || secBathy().depth); }
const sweepSig = () => JSON.stringify([state.ocean, secBathy(), secRangeDep(), featuresKey(state.area), { ...state.sonar, depth: 0 }, state.target, state.noise, state.det, state.reverb, state.view.rmax, state.view.shadowFloor]);
let sweep = null;
function drawSide(zmax) {
  const cv = $('ssp'), s = state.view.side, rmax = state.view.rmax;
  if (s === 'profiles') { sspLayout = drawProfiles(cv, cache.env, profileOpts(zmax, cache.diag)); return; }
  const thr = state.det.threshold;
  const L1 = cssv('--c1'), L2 = cssv('--c2');
  const legend = [{ label: '1-way first', color: L1 }, { label: '1-way furthest', color: L1, dash: [4, 3] }, { label: '2-way first', color: L2 }, { label: '2-way furthest', color: L2, dash: [4, 3] }];
  if (s === 'rangedepth') {
    const D = rangeByDepth(cache.field, result.fields.pd1, result.fields.pd2, cache.env, thr / 100);
    drawRangeVsDepth(cv, { ys: D.z, rmax, zmax, markers: [{ z: state.sonar.depth, color: cssv('--sonar') }, { z: state.target.depth, color: cssv('--tgt') }], legend,
      series: [{ vals: D.first1, color: L1 }, { vals: D.far1, color: L1, dash: [4, 3] }, { vals: D.first2, color: L2 }, { vals: D.far2, color: L2, dash: [4, 3] }] });
  } else {
    const fresh = sweep && sweep.sig === sweepSig() && sweep.rmax === rmax;
    drawRangeVsDepth(cv, { ys: fresh ? sweep.depths : [], rmax, zmax, markers: [{ z: state.sonar.depth, color: cssv('--sonar') }], legend,
      message: fresh ? '' : (sweep ? 'Settings changed since the last sweep.\nPress Run sweep to refresh.' : 'Detection range at the target depth\nfor sonar depths from the surface down.\nPress Run sweep.'),
      series: fresh ? [{ vals: sweep.first1, color: L1, dots: true }, { vals: sweep.far1, color: L1, dash: [4, 3] }, { vals: sweep.first2, color: L2, dots: true }, { vals: sweep.far2, color: L2, dash: [4, 3] }] : [] });
  }
}
async function runSweep() {
  if (!cache.env) return;
  const btn = $('runSweep'); btn.disabled = true;
  const maxD = Math.max(20, Math.min(state._bottom0 - 5, 1500)), n = 16, depths = [];
  for (let i = 0; i < n; i++) depths.push(Math.round(3 + (maxD - 3) * Math.pow(i / (n - 1), 1.6)));
  const q = QUALITY.draft, rmax = state.view.rmax;
  const S = { sig: sweepSig(), rmax, depths, first1: [], far1: [], first2: [], far2: [] };
  const thr = state.det.threshold / 100;
  for (let i = 0; i < n; i++) {
    $('status').textContent = `Sweeping sonar depth ${i + 1}/${n} (${depths[i]} m)…`; $('status').dataset.busy = '1';
    let res; try { res = await sweepRunner.run(jobParams(q, false, depths[i])); } catch (e) { btn.disabled = false; return; }
    const field = res.field;
    const R = analyse(field, depths[i]);
    const D = R.row;
    const nan = v => (v > 0 ? v : NaN);
    S.first1.push(nan(firstZoneEnd(D.intervals1))); S.far1.push(nan(D.maxRange1)); S.first2.push(nan(firstZoneEnd(D.intervals2))); S.far2.push(nan(D.maxRange2));
  }
  const best = a => { let bi = -1, bv = 0; a.forEach((v, i) => { if (v > bv) { bv = v; bi = i; } }); return bi < 0 ? null : { depth: depths[bi], range: bv }; };
  S.best = { first1: best(S.first1), far1: best(S.far1), first2: best(S.first2), far2: best(S.far2) };
  sweep = S; btn.disabled = false;
  $('status').textContent = 'Sweep complete (draft resolution)'; $('status').dataset.busy = '';
  if (result) render();
}
const firstZoneEnd = iv => (iv.length ? iv[0][1] : 0);
// fast path while dragging an ocean slider: redraw profiles only
function liveProfile() {
  if (state.view.side !== 'profiles') return;
  const rmax = state.view.rmax;
  const env = buildEnvironment(envArgs(rmax));
  sspLayout = drawProfiles($('ssp'), env, profileOpts(plotZ(env), profileDiagnostics(env)));
}

const plotZ = env => Math.min(env.maxDepth, state.view.zPlot);
const km = m => fmtVal('underwater', m);          // distance in the preferred underwater unit (name kept for brevity)
const UL = () => unitLabel('underwater');
const lead = iv => iv.length > 0 && iv[0][0] > 0.01 * state.view.rmax;
function intervalText(iv) { if (!iv.length) return 'none'; const sh = iv.slice(0, 3).map(([a, b]) => `${km(a)}–${km(b)}`).join(', ') + ' ' + UL(); return iv.length > 3 ? sh + ` (+${iv.length - 3} more)` : sh; }

function sweepCard() {
  if (!(sweep && sweep.sig === sweepSig() && sweep.rmax === state.view.rmax)) return '';
  const b = sweep.best, f = x => (x ? `${x.depth} m · ${km(x.range)} ${UL()}` : 'no detection');
  return `<section class="card"><h3>Best sonar depth</h3><p class="sub">at target depth ${Math.round(state.target.depth)} m, PD ≥ ${state.det.threshold}%</p><dl>
    <dt>1-way, first zone</dt><dd>${f(b.first1)}</dd><dt>1-way, furthest</dt><dd>${f(b.far1)}</dd>
    <dt>2-way, first zone</dt><dd>${f(b.first2)}</dd><dt>2-way, furthest</dt><dd>${f(b.far2)}</dd></dl></section>`;
}
// v73 ENGAGEMENT CHECK (Section opened from an engagement toward a contact): the single-look PD at the contact's estimated position and the best
// single-look PD within 0.5-1.5x the estimated range (passive bearings give a weak range) at the target depth, set against what the engagement
// reported, with the likely explanations when they disagree. With Show truth, a false contact is named as such (umpire).
function engCheckFieldMax(arr, r, z) {
  const F = cache.field; if (!arr || !F) return 0;
  const iz = Math.max(0, Math.min(F.nz - 1, Math.round(z / F.dz))), j0 = Math.max(0, Math.floor(0.5 * r / F.dr)), j1 = Math.min(F.nr - 1, Math.ceil(1.5 * r / F.dr));
  let mx = 0; for (let j = j0; j <= j1; j++) mx = Math.max(mx, arr[iz * F.nr + j]); return mx;
}
function engCheckCard(mPd) {
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const I = engSec && engSec.active() ? engSec.info() : null, C = I && I.check; if (!C || !mPd || !result) return '';
  const pct = v => `${Math.round(v * 100)}%`, f = result.fields, w1 = engCheckFieldMax(f.pd1, mPd.r, mPd.z), w2 = state.sonar.SL > 0 ? engCheckFieldMax(f.pd2, mPd.r, mPd.z) : null;
  const act = state.sonar.SL > 0, rep = C.reported ? `This sensor reported ${C.contactId}${C.reportedMode ? ` (${C.reportedMode})` : ''} ${C.agoS < 60 ? 'just now' : `${Math.round(C.agoS / 60)} min ago`}.` : `This sensor has not reported ${C.contactId} in the last 5 min.`;
  const low = C.reported && Math.max(mPd.p1, w1, act ? Math.max(mPd.p2, w2) : 0) < 0.05;
  const why = C.isFalse === true ? '<p class="lab"><b>Umpire (Show truth): this is a FALSE contact</b>: clutter the sensor reported, with no submarine there. The low PD for a real submarine is the clue.</p>'
    : low ? `<p class="lab">A real submarine at this estimated position should rarely be heard here. The likely explanations are: a false contact (clutter); a target nearer or shallower than estimated (a passive bearing's range is weak); or a louder target than the assessed threat level. Try the target depth and range, or turn on Show truth in the engagement (umpire).</p>` : '';
  return `<section class="card marker"><h3>Engagement check</h3><p class="sub">${esc(C.contactId)}${C.cls ? ` · ${esc(C.cls)}` : ''}${C.datum ? ' · datum' : ''} · single look</p><dl>
    <dt>At estimated position</dt><dd>passive PD ${pct(mPd.p1)}${act ? ` · active PD ${pct(mPd.p2)}` : ' · passive only'}</dd>
    <dt>Best at 0.5–1.5× range</dt><dd>passive ${pct(w1)}${act ? ` · active ${pct(w2)}` : ''}</dd></dl><p class="lab">${rep}</p>${why}</section>`;
}
function renderReadout() {
  const R = result, thr = state.det.threshold, row = R.row;
  const card = (cls, title, sub, first, max, iv, fom, extra, more = '') => `
    <section class="card ${cls}">
      <h3>${title}</h3><p class="sub">${sub}</p>
      <div class="big"><span>${lead(iv) ? '—' : first > 0 ? km(first) : '0'}</span><small>${lead(iv) ? '' : UL()}</small></div>
      <p class="lab">${lead(iv) ? `no detection inside ${km(iv[0][0])} ${UL()} (first zone starts there)` : iv.length ? `range to first PD &lt; ${thr}% at target depth` : `PD never reaches ${thr}% at target depth`}</p>
      ${sfxSpreadHtml(cls)}<dl>
        <dt>Furthest detection</dt><dd>${max > 0 ? km(max) + ' ' + UL() : '—'}</dd>
        <dt>Detection zones</dt><dd>${intervalText(iv)}</dd>
        <dt>Figure of merit</dt><dd>${fom.toFixed(1)} dB ${extra}</dd>${more}
      </dl>
    </section>`;
  const fShown = cache.fHz === undefined ? state.sonar.f : cache.fHz, spec = ambientNoiseSpectrum(fShown, state.noise.shipping, state.noise.wind);
  const fb = fqActive() ? fqBestText() : null, bestRow = k => (fb ? `<dt>Best frequency</dt><dd class="fqBest">${fb[k]}</dd>` : '');
  let marker = '', mPd = null;
  if (state.target.marker) {
    const m = state.target.marker, TL = sampleTL(cache.field, m.r, m.z), TLb = sampleTL(cache.field, m.r, m.z, 'TLb'), s1 = snrPassive(R.cfg, R.nl, TL), a2 = activeSE(R.cfg, R.nl, R.pd, TLb, R.rev ? R.rev.RL[Math.min(cache.field.nr - 1, Math.floor(m.r / cache.field.dr))] : undefined), s2 = a2.se + R.pd.DT50;
    mPd = { p1: R.pd(s1), p2: R.pd(s2), r: m.r, z: m.z };
    marker = `<section class="card marker"><h3>At marker</h3><p class="sub">${km(m.r)} ${UL()}, ${Math.round(m.z)} m</p><dl>
      <dt>Transmission loss</dt><dd>${TL.toFixed(1)} dB</dd>
      <dt>1-way</dt><dd>PD ${(R.pd(s1) * 100).toFixed(0)}% · SE ${(s1 - R.pd.DT50).toFixed(1)} dB</dd>
      <dt>2-way</dt><dd>PD ${(R.pd(s2) * 100).toFixed(0)}% · SE ${a2.se.toFixed(1)} dB</dd>${R.rev ? `<dt>Echo vs reverb</dt><dd>${(a2.echo - R.rev.RL[Math.min(cache.field.nr - 1, Math.floor(m.r / cache.field.dr))]).toFixed(1)} dB</dd>` : ''}</dl></section>`;
  }
  let minD = Infinity; for (let i = 0; i <= 60; i++) minD = Math.min(minD, cache.env.bottomDepth(state.view.rmax * i / 60));
  const lim = secLimits(), vw = validityWarnings({ shadowSpans: limitSpansAt(lim, state.target.depth), shadowFloorDB: state.view.shadowFloor, detEdges: [...row.intervals1, ...row.intervals2].flat(), cellM: cache.field.dr, rowM: cache.field.dz, fHz: fShown, minDepth: minD, zs: state.sonar.depth, zt: state.target.depth, rmax: state.view.rmax, bathyType: secBathy().type === 'sampled' ? 'sloping/irregular (plan-view section)' : secBathy().type, sigmaDB: state.det.sigma, windMS: state.noise.wind, beamV: state.sonar.beamV, DI: state.sonar.DI, reverb: state.reverb.enabled, cRatio: (BOTTOM_TYPES[state.bathy.bottomType] || {}).cRatio || 0, sld: cache.diag ? cache.diag.sonicLayerDepth : 0 });
  sfxLastVw = vw;
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const validity = `<section class="card validity"><h3>Model validity</h3><ul class="vw">${vw.map(w => `<li class="${w.level}"><b>${w.level === 'warn' ? 'Warning' : w.level === 'caution' ? 'Caution' : 'Note'}</b> ${esc(w.text)} <small>[${w.basis}]</small></li>`).join('')}</ul></section>`;
  $('readout').innerHTML =
    card('c1', '1-way · passive', 'Target radiated noise to sonar' + (fqActive() ? ` · ${cache.band ? 'band average' : fqLabel(fShown)}` : ''), row.firstRange1, row.maxRange1, row.intervals1, R.fom1, '(max TL)', bestRow(0)) +
    card('c2', '2-way · active', 'Ping out, echo back' + (fqActive() ? ` · ${cache.band ? 'band average' : fqLabel(fShown)}` : ''), row.firstRange2, row.maxRange2, row.intervals2, R.fom2, '(noise-only, max TL per way)', (R.rev ? `<dt>Interference</dt><dd>${row.reverbLimitedFrom === null ? 'noise-limited throughout' : 'reverb-limited from ' + km(row.reverbLimitedFrom) + ' ' + UL()}</dd>` : '<dt>Interference</dt><dd>noise only (reverb off)</dd>') + bestRow(1)) +
    marker + engCheckCard(mPd) + sfxCmpCard() + sweepCard() +
    `<section class="card env"><h3>Noise and channel</h3><dl>
      <dt>Ambient spectrum</dt><dd>${spec.total.toFixed(1)} dB re 1 µPa²/Hz</dd>
      <dt>Noise at sonar</dt><dd>${R.nl.NL.toFixed(1)} dB in band, ${R.nl.NLeff.toFixed(1)} after DI</dd>
      <dt>Threshold DT (50% PD)</dt><dd>${R.pd.DT50.toFixed(1)} dB · B·T ${R.pd.BT.toFixed(0)}</dd>
      <dt>Sonic layer depth</dt><dd>${cache.diag.sonicLayerDepth > 0 ? Math.round(cache.diag.sonicLayerDepth) + ' m' : 'none'}</dd>
      <dt>Sound channel axis</dt><dd>${Math.round(cache.diag.axisDepth)} m · ${cache.diag.axisSpeed.toFixed(1)} m/s</dd>
      ${activeOceanGrid(state.area) ? `<dt>Gridded ocean</dt><dd>${secGridText(cache.env)}</dd>` : cache.spans && cache.spans.length ? `<dt>Map fronts / eddies</dt><dd>${cache.spans.map(q => `${esc(q.label)} ${km(q.a)}–${km(q.b)} ${UL()}${q.weak ? ` (edge, ${Math.round(q.peak * 100)} %)` : ''}`).join('<br>')}</dd>` : activeFeatures(state.area).length ? '<dt>Map fronts / eddies</dt><dd>none reach this section</dd>' : cache.env.rangeDep ? `<dt>Range dependence</dt><dd>${cache.env.rangeDep.mode === 'eddy' ? 'eddy' : 'front'} at ${km(cache.env.rangeDep.center)} ${UL()}</dd>` : ''}
      <dt>Absorption at sonar</dt><dd>${(cache.env.alphaAt(state.sonar.depth) * unitFactor('underwater') / 1000).toFixed(3)} dB/${UL()}</dd></dl></section>` + validity + rcCard();
  sfxRenderChecks();
}

// ---------- frequency sweep / list (v62) ----------
// fqCache: physSig of one frequency -> the same entry the main pipeline keeps in `cache` (env, field, rays, spans, diag, fHz). Cleared whenever
// anything but the frequency changes. The background queue runs on its own worker (freqRunner) so the frequency shown stays responsive.
const fqCache = new Map();
let fqBase = '', fqJob = null, fqStopped = false, fqBandMemo = null, fqLastErr = '';
function fqSyncBase() { const b = physSigF(0); if (b !== fqBase) { fqBase = b; fqCache.clear(); fqBandMemo = null; fqStopped = false; if (fqJob) { fqJob = null; freqRunner.cancel(); } } }
function fqEntry(f, res, key) { const env = buildEnvironment(envArgs(state.view.rmax, f)); return { sig: key, stage: 'final', env, spans: secSpans(env), field: res.field, rays: res.rays, diag: profileDiagnostics(env), ms: 0, fHz: f }; }
const fqDone = () => fqList().filter(f => fqCache.has(physSigF(f))).length;
function fqKick() {
  if (!fqActive() || fqJob || fqStopped) { fqRender(); return; }
  fqSyncBase();
  const base = fqBase, missing = fqList().filter(f => !fqCache.has(physSigF(f)) && f !== secF());
  if (!missing.length) { fqRender(); return; }
  const tok = fqJob = { base };
  (async () => {
    for (const f of missing) {
      if (fqJob !== tok || physSigF(0) !== base) return;
      const key = physSigF(f); if (fqCache.has(key)) continue;
      fqRender(`Computing ${fqLabel(f)} (${fqDone() + 1} of ${fqList().length})…`);
      let res; try { res = await freqRunner.run(jobParams(QUALITY[state.view.quality], true, state.sonar.depth, f)); } catch (e) { if (e.message !== 'cancelled') fqLastErr = e.message; if (fqJob === tok) fqJob = null; fqRender(); return; }
      if (fqJob !== tok || physSigF(0) !== base) return;
      fqCache.set(key, fqEntry(f, res, key));
      if (result && viewMode === 'section') { fqRender(); renderReadout(); }
    }
    if (fqJob === tok) fqJob = null;
    if (viewMode === 'section') { if (state.freq.show === 'band') recompute(); else if (result) { renderReadout(); fqRender(); } }
  })();
}
function fqBandEntry() {
  const L = fqList(), es = L.map(f => fqCache.get(physSigF(f)));
  if (L.length < 2 || es.some(e => !e)) return null;
  const key = fqBase + '|' + L.join(',');
  if (fqBandMemo && fqBandMemo.key === key) return fqBandMemo.entry;
  const fc = fqCentre(L), env = buildEnvironment(envArgs(state.view.rmax, fc)), sel = es[fqSelIndex()];
  const entry = { sig: 'band', stage: 'final', env, spans: sel.spans, field: fqBandField(es.map(e => e.field)), rays: sel.rays, diag: profileDiagnostics(env), ms: 0, fHz: fc, band: true };
  fqBandMemo = { key, entry }; return entry;
}
// Detection range (or TL at the marker) for every computed frequency, memoised on the entry per detection setting.
function fqRows() {
  const aSig = JSON.stringify([state.target, state.det, state.noise, state.reverb, state.sonar.B, state.sonar.DI, state.sonar.SL, state.sonar.depth]), thr = state.det.threshold / 100;
  return fqList().map(f => {
    const e = fqCache.get(physSigF(f)); if (!e) return { f, row: null };
    if (e.rowSig !== aSig) {
      const cfg = makeConfig(state.sonar, f), nl = noiseLevels(cfg), pd = makePd();
      const rev = state.reverb.enabled ? computeReverb(e.env, e.field, { sourceLevel: cfg.sourceLevel, zs: state.sonar.depth }, state.reverb) : null;
      e.row = analyseRow(e.field, cfg, pd, nl, state.target.depth, thr, rev); e.rowSig = aSig;
    }
    const m = state.target.marker;
    return { f, row: e.row, tl: m ? sampleTL(e.field, m.r, m.z) : NaN };
  });
}
function fqSeries() {
  const rows = fqRows(), met = state.freq.metric, L1 = cssv('--c1'), L2 = cssv('--c2');
  if (met === 'tl') { const vals = rows.map(q => q.tl), best = fqBest(rows.map((q, i) => ({ f: q.f, value: vals[i] })), true); if (best) best.text = `${fqLabel(best.f)} · ${best.value.toFixed(1)} dB`;
    return { rows, lowerIsBetter: true, yLabel: 'TL at the marker (dB)', series: [{ vals, color: cssv('--tgt'), label: 'TL (1-way)', best }] }; }
  const k1 = met === 'first' ? 'firstRange1' : 'maxRange1', k2 = met === 'first' ? 'firstRange2' : 'maxRange2';
  const mk = (k, color, label) => { const vals = rows.map(q => (q.row ? q.row[k] : NaN)), best = fqBest(rows.map((q, i) => ({ f: q.f, value: vals[i] }))); if (best) best.text = `${fqLabel(best.f)} · ${km(best.value)} ${UL()}`; return { vals, color, label, best }; };
  return { rows, lowerIsBetter: false, yLabel: `${met === 'first' ? 'First-zone range' : 'Furthest detection'} (${UL()})`, series: [mk(k1, L1, '1-way'), mk(k2, L2, '2-way')] };
}
function fqBestText() {
  const S = fqSeries(), t = s => (s && s.best ? s.best.text : 'no detection yet');
  if (S.lowerIsBetter) return [t(S.series[0]) + ' (lowest TL)', t(S.series[0]) + ' (lowest TL)'];
  return [t(S.series[0]), t(S.series[1])];
}
let fqPlotLayout = null;
function fqRender(msg) {
  const bar = $('fqBar'), cv = $('fqPlot'); if (!bar || !cv) return;
  const on = fqActive() && viewMode === 'section'; bar.hidden = !on; cv.hidden = !on; if (!on) return;
  const L = fqList(), i = fqSelIndex(), n = fqDone(), busy = !!fqJob, W = fqSet().warnings;
  if (!bar.dataset.built) {
    bar.dataset.built = '1';
    bar.innerHTML = `<span class="clkLab">Frequency</span><button type="button" id="fqPrev" aria-label="Previous frequency">◀</button><input type="range" id="fqSel" min="0" step="1" aria-label="Frequency shown"><button type="button" id="fqNext" aria-label="Next frequency">▶</button><b id="fqNow"></b><span id="fqOf" class="hint"></span>
      <label title="Incoherent (power) average of transmission loss over every frequency of the set; noise and absorption at the band centre (geometric mean)"><input type="checkbox" id="fqBand"> Band average</label>
      <span id="fqProg" class="hint" aria-live="polite"></span><button type="button" id="fqCancel">Cancel</button><button type="button" id="fqResume">Resume</button><button type="button" id="fqUse" title="Set the sensor unit's sonar frequency to the best 1-way frequency of the set">Use best as sonar frequency</button>`;
    const go = k => { state.freq.sel = Math.max(0, Math.min(fqList().length - 1, k)); state.freq.show = 'sel'; recompute(); };
    $('fqPrev').addEventListener('click', () => go(fqSelIndex() - 1)); $('fqNext').addEventListener('click', () => go(fqSelIndex() + 1));
    $('fqSel').addEventListener('input', e => go(+e.target.value));
    $('fqBand').addEventListener('change', e => { state.freq.show = e.target.checked ? 'band' : 'sel'; recompute(); fqRender(); });
    $('fqCancel').addEventListener('click', () => { fqStopped = true; fqJob = null; freqRunner.cancel(); fqRender(); });
    $('fqResume').addEventListener('click', () => { fqStopped = false; fqKick(); });
    $('fqUse').addEventListener('click', () => { const S = fqSeries(), b = S.series[0].best; if (!b) return; onChange('sonar.f', b.f, false, true); setStatus(`Sonar frequency set to ${fqLabel(b.f)}.`, false); });
  }
  $('fqSel').max = String(L.length - 1); $('fqSel').value = String(i); $('fqPrev').disabled = i <= 0; $('fqNext').disabled = i >= L.length - 1;
  const band = state.freq.show === 'band';
  $('fqNow').textContent = band ? (cache.band ? 'band avg' : fqLabel(L[i])) : fqLabel(L[i]); $('fqOf').textContent = `${i + 1} of ${L.length}${L.length >= FQ_MAX ? ' (limit)' : ''}`;
  $('fqBand').checked = band; $('fqBand').disabled = L.length < 2;
  $('fqProg').textContent = msg || (fqLastErr ? 'Error: ' + fqLastErr : n >= L.length ? `all ${L.length} computed` : fqStopped ? `stopped: ${n} of ${L.length} computed` : busy ? `${n} of ${L.length} computed…` : `${n} of ${L.length} computed`) + (band && !cache.band && n < L.length ? ' · the band average shows when all are done' : '') + (W.length ? ' · ' + W[0] : '');
  $('fqCancel').hidden = !busy; $('fqResume').hidden = !(fqStopped && n < L.length);
  const S = fqSeries(); $('fqUse').disabled = !S.series[0].best || S.lowerIsBetter || S.series[0].best.f === state.sonar.f;
  const msgTxt = state.freq.metric === 'tl' && !state.target.marker ? 'Click the range-depth plot to place a marker:\nthis plot then shows TL there against frequency.' : n ? '' : 'Computing the first frequency…';
  fqPlotLayout = drawRangeVsFreq(cv, { freqs: L, series: S.series, sel: band ? null : L[i], log: state.freq.mode === 'sweep' ? state.freq.scale !== 'lin' : true, yLabel: S.yLabel, lowerIsBetter: S.lowerIsBetter, message: msgTxt,
    title: `${S.lowerIsBetter ? 'TL at the marker' : 'Detection range'} vs frequency · target ${Math.round(state.target.depth)} m, PD ≥ ${state.det.threshold}%`,
    toDisp: S.lowerIsBetter ? null : v => toDisp('underwater', v), fromDisp: S.lowerIsBetter ? null : v => v * unitFactor('underwater') });
}
// Frequency mode inputs in the Sonar group (under the Frequency slider).
function setupFreqBox() {
  const fr = $('c_sonar_f'), row = fr && fr.closest('.row'); if (!row || $('fqBox')) return;
  const box = document.createElement('div'); box.id = 'fqBox';
  box.innerHTML = `<label>Frequency mode <select id="fqMode"><option value="single">Single frequency (above)</option><option value="sweep">Sweep / band</option><option value="list">List of frequencies</option></select></label>
    <div id="fqSweepIn" class="fqGrid"><label>Start <span class="ofin"><input type="number" id="fqStart" min="20" max="20000" step="10"> Hz</span></label><label>Stop <span class="ofin"><input type="number" id="fqStop" min="20" max="20000" step="10"> Hz</span></label>
      <label>Points <span class="ofin"><input type="number" id="fqN" min="1" max="${FQ_MAX}" step="1"></span></label><label>or step <span class="ofin"><input type="number" id="fqStep" min="0" max="20000" step="10"> Hz</span></label>
      <label>Spacing <select id="fqScale"><option value="log">Logarithmic</option><option value="lin">Linear</option></select></label></div>
    <div id="fqListIn"><label>Frequencies (Hz, comma separated; 7.5k is allowed) <input type="text" id="fqList" maxlength="400" spellcheck="false" placeholder="3500, 5000, 7500"></label></div>
    <label id="fqMetricRow">Range vs frequency plot shows <select id="fqMetric"><option value="far">Furthest detection</option><option value="first">First-zone range</option><option value="tl">TL at the marker</option></select></label>
    <div id="fqWarn" class="fqWarn" hidden></div>
    <div class="hint" id="fqHint">Each frequency is a full computation (about 1–2 s at Standard resolution; Draft is quicker for wide sweeps). At most ${FQ_MAX} frequencies. Step 0 = use Points.</div>`;
  row.after(box);
  const num = (id, k) => $(id).addEventListener('change', e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) { state.freq[k] = v; state.freq = fqClean(state.freq); state.freq.sel = 0; fqChanged(); } });
  $('fqMode').addEventListener('change', e => { state.freq.mode = e.target.value; state.freq.sel = 0; state.freq.show = 'sel'; fqChanged(); });
  num('fqStart', 'start'); num('fqStop', 'stop'); num('fqN', 'n'); num('fqStep', 'step');
  $('fqScale').addEventListener('change', e => { state.freq.scale = e.target.value; state.freq.sel = 0; fqChanged(); });
  $('fqList').addEventListener('change', e => { state.freq.list = String(e.target.value).slice(0, 400); state.freq.sel = 0; fqChanged(); });
  $('fqMetric').addEventListener('change', e => { state.freq.metric = e.target.value; fqRender(); renderReadout(); });
  fqSyncBox();
}
function fqSyncBox() {
  if (!$('fqBox')) return;
  const F = state.freq, W = fqSet().warnings;
  $('fqMode').value = F.mode; $('fqStart').value = F.start; $('fqStop').value = F.stop; $('fqN').value = F.n; $('fqStep').value = F.step; $('fqScale').value = F.scale;
  if (document.activeElement !== $('fqList')) $('fqList').value = F.list; $('fqMetric').value = F.metric;
  $('fqSweepIn').hidden = F.mode !== 'sweep'; $('fqListIn').hidden = F.mode !== 'list'; $('fqMetricRow').hidden = F.mode === 'single'; $('fqHint').hidden = F.mode === 'single';
  $('fqWarn').hidden = !(F.mode !== 'single' && W.length); $('fqWarn').textContent = W.join('. ');
  if (F.mode !== 'single') $('fqHint').textContent = `${fqList().length} frequenc${fqList().length === 1 ? 'y' : 'ies'}: ${fqList().map(fqLabel).join(', ')}. Each is a full computation (about 1–2 s at Standard; Draft is quicker). At most ${FQ_MAX}.`;
}
function fqChanged() { fqSyncBox(); fqLastErr = ''; fqStopped = false; if (fqJob) { fqJob = null; freqRunner.cancel(); } fqBandMemo = null; recompute(); fqRender(); }

// ---------- Section exports (v62): picture, brief, print; the classification bar is added by the save stamp (ui/save.js saveSetStamp) ----------
// v64: a footer on every export (assumptions, A/B differences, DTG / position / SSP source / note), the A/B compare and the difference plot, and the
// print palette (light, red-light safe) for Print, the Brief and, by default, the Picture.
let sfxLastFooter = [];
function sfxWrapText(g, text, w) { const out = []; let line = ''; for (const word of String(text).split(' ')) { const t = line ? line + ' ' + word : word; if (line && g.measureText(t).width > w) { out.push(line); line = word; } else line = t; } if (line) out.push(line); return out; }
function sfxFooterLines() { return [sfxAssumeText(), ...(cmpA ? [sfxCmpText()] : []), sfxLabelsText()]; }
function secComposite() {
  const dpr = window.devicePixelRatio || 1, pad = Math.round(10 * dpr), bg = cssv('--bg'), fg = cssv('--fg'), mu = cssv('--muted');
  const vis = id => { const c = $(id); return c && !c.hidden && c.offsetParent !== null && c.width > 0 ? c : null; };
  const main = vis('main'), mainA = cmpA ? vis('mainA') : null, ssp = mainA ? null : vis('ssp'), diff = mainA && cmpDiff ? vis('diff') : null, cbD = diff ? vis('cbarD') : null;
  const row2 = ['fqPlot', 'pd', 'lvl'].map(vis).filter(Boolean), cb = vis('cbar');
  const W = Math.max(mainA ? mainA.width + pad + main.width : main.width + (ssp ? ssp.width + pad : 0), 900 * dpr), head = Math.round(46 * dpr);
  const r2w = row2.length ? Math.floor((W - pad * (row2.length - 1)) / row2.length) : 0, r2h = row2.length ? Math.max(...row2.map(c => c.height * r2w / c.width)) : 0;
  const topH = mainA ? Math.max(mainA.height, main.height) : Math.max(main.height, ssp ? ssp.height * (main.height / ssp.height) : 0);
  const diffH = diff ? diff.height * Math.min(1, W / diff.width) : 0;
  const meas = document.createElement('canvas').getContext('2d'), fpx = Math.round(11 * dpr), lh = Math.round(15 * dpr);
  meas.font = `${fpx}px ${cssv('--body')}`;
  const foot = sfxFooterLines().flatMap(t => sfxWrapText(meas, t, W));
  const H = head + topH + pad + (diff ? diffH + pad + (cbD ? cbD.height + pad : 0) : 0) + (cb ? cb.height + pad : 0) + (row2.length ? r2h + pad : 0) + foot.length * lh + pad * 2;
  const out = document.createElement('canvas'); out.width = W + pad * 2; out.height = Math.ceil(H); const g = out.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, out.width, out.height);
  g.fillStyle = fg; g.font = `600 ${Math.round(15 * dpr)}px ${cssv('--body')}`; g.textBaseline = 'top';
  const name = ($('scnName') && $('scnName').value.trim()) || 'Section';
  g.fillText(`${name} · ${LAYERS[state.view.layer].label}${fqActive() ? ' · ' + (cache.band ? 'band average' : fqLabel(secF())) : ''}${mainA ? ' · compare A / B' : ''}`, pad, pad);
  g.fillStyle = mu; g.font = `${Math.round(11.5 * dpr)}px ${cssv('--body')}`;
  const o = secSensor(), tg = secTarget();
  g.fillText(`Sensor ${o.name}, sonar ${Math.round(state.sonar.depth)} m, ${fqLabel(cache.fHz === undefined ? state.sonar.f : cache.fHz)} · looking ${Math.round(secBearing())}° true${tg ? ' toward ' + tg.name : ''} · target ${Math.round(state.target.depth)} m · generated ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC · model estimates with generic placeholder numbers`, pad, pad + 20 * dpr, W);
  let y = head;
  if (mainA) { g.drawImage(mainA, pad, y); g.drawImage(main, pad + mainA.width + pad, y); }
  else { g.drawImage(main, pad, y); if (ssp) g.drawImage(ssp, pad + main.width + pad, y, ssp.width * main.height / ssp.height, main.height); }
  y += topH + pad;
  if (diff) { g.drawImage(diff, pad, y, diff.width * diffH / diff.height, diffH); y += diffH + pad; if (cbD) { g.drawImage(cbD, pad, y); y += cbD.height + pad; } }
  if (cb) { g.drawImage(cb, pad, y); y += cb.height + pad; }
  let x = pad; for (const c of row2) { const h = c.height * r2w / c.width; g.drawImage(c, x, y, r2w, h); x += r2w + pad; }
  if (row2.length) y += r2h + pad;
  g.fillStyle = fg; g.font = `${fpx}px ${cssv('--body')}`; g.textBaseline = 'top';
  g.strokeStyle = cssv('--line'); g.lineWidth = 1; g.beginPath(); g.moveTo(pad, y - pad / 2); g.lineTo(pad + W, y - pad / 2); g.stroke();
  foot.forEach((t, i) => g.fillText(t, pad, y + i * lh));
  sfxLastFooter = foot;
  return out;
}
/* Render with the print palette (light, red-light safe), run fn, then restore the screen colours. */
function sfxWithPrint(fn) {
  const de = document.documentElement, had = de.dataset.palette;
  de.dataset.palette = 'print'; drawSetPalette('print');
  try { if (result) render(); return fn(); }
  finally { if (had) de.dataset.palette = had; else delete de.dataset.palette; drawSetPalette('screen'); if (result) render(); }
}
let sfxStampPrint = false;
async function secExport(kind) {
  if (!result) return;
  $('secExport').open = false;
  if (kind === 'print') { window.print(); return; }
  const safe = kind === 'brief' || !$('sfPrintSafe') || $('sfPrintSafe').checked;
  const cv = safe ? sfxWithPrint(secComposite) : secComposite();
  if (kind === 'png') {
    const b = await new Promise(res => cv.toBlob(res, 'image/png'));
    if (b) { sfxStampPrint = safe; let r; try { r = await saveGeneratedFile('sonar-tda-section.png', b, 'image/png'); } finally { sfxStampPrint = false; } setStatus(r === 'unavailable' ? 'Saving files is not available here.' : `Section picture saved (${safe ? 'print-safe colours, ' : ''}with the classification bar and export details).`, false); }
    return;
  }
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const ro = safe ? sfxWithPrint(() => $('readout').innerHTML) : $('readout').innerHTML, barTc = sfBarPrintText(state.classification.color);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Section brief</title><style>body{font:14px/1.45 system-ui,sans-serif;margin:0;color:#14262c;background:#fff}main{padding:16px 22px}img{max-width:100%;border:1px solid #ccc}
    .card{border:1px solid #cfdce1;border-radius:8px;padding:10px 12px;margin:8px 0;break-inside:avoid}.card h3{margin:0;font-size:15px;text-transform:uppercase;letter-spacing:.05em}dl{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12px}dd{margin:0;text-align:right;font-family:monospace}.big{font:600 30px monospace}.sub,.lab,.hint{color:#3c4a4f;font-size:12px}#rd{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px}
    .sfSpread{font:12px monospace;margin:2px 0}.sfSpreadWhy{font-size:11px;color:#3c4a4f;margin:0 0 4px}.sfSpread button{display:none}.sfFoot{font-size:12px;border-top:1px solid #999;margin-top:10px;padding-top:6px;color:#000}.vw li.warn b,.vw li.caution b{color:#000}
    @media print{.clsbStamp{color:${barTc} !important}}</style></head>
    <body><main><h1 style="font-size:20px;margin:6px 0">Section brief: ${esc(($('scnName') && $('scnName').value.trim()) || 'scenario')}</h1><p class="hint">Generated ${esc(new Date().toISOString().replace('T', ' ').slice(0, 16))} UTC. ${esc($('secBannerText') ? $('secBannerText').textContent : '')}</p>
    <img alt="Section plots" src="${cv.toDataURL('image/png')}"><div id="rd">${ro}</div><div class="sfFoot">${sfxFooterLines().map(t => `<div>${esc(t)}</div>`).join('')}</div><p class="hint">Model estimates with generic placeholder platforms, sonars and noise: for study and experiment, not operational predictions.</p></main></body></html>`;
  const r = await saveGeneratedFile('sonar-tda-section-brief.html', html, 'text/html');
  setStatus(r === 'unavailable' ? 'Saving files is not available here.' : 'Section brief saved (with the classification bar and export details).', false);
}

// ---------- v64: export labels, assumptions line, input checks ----------
let sfxClamp = null, sfxLastVw = [];
// v89: "Show the working" at the target marker, and the "Check the model" page (not a black box)
function workingNow() {
  const p = state.target.marker; if (!result || !cache.field || !p) return null;
  return wkCompute({ field: cache.field, env: cache.env, R: result, st: state, p, fHz: cache.fHz ?? state.sonar.f, fmtR: r => `${km(r)} ${UL()}`, warnings: sfxLastVw });
}
const working = createWorking({ $, getWorking: workingNow, openCheck: () => checkModel.open() });
const checkModel = createCheckModel({ $, openWorking: () => working.open(), version: BRAND.version });
const sfxSspNow = () => sfSspAuto({ ocean: state.ocean, importLabel: typeof nciOceanLabel === 'function' ? nciOceanLabel(state) : '', presets: OCEAN_PRESETS });
const sfxLabelsText = () => sfFooterParts(state.exportLabels, { sspAuto: sfxSspNow() }).join(' · ');
const sfxBottomText = () => (BOTTOM_TYPES[state.bathy.bottomType] || { label: state.bathy.bottomType }).label;
function sfxBathyText() { const b = secBathy(); return b.type === 'sampled' || b.type === 'grid' ? 'seabed from the map' : b.type === 'flat' ? `flat ${Math.round(b.depth)} m` : `${b.type} ${Math.round(b.shallowDepth ?? b.depth)}–${Math.round(b.depth)} m`; }
const sfxFText = () => (fqActive() ? (cache.band ? `${fqLabel(fqList()[0])}–${fqLabel(fqList()[fqList().length - 1])}` : fqLabel(secF())) : fqLabel(state.sonar.f));
function sfxAssumeText() {
  const spans = cache.spans && cache.spans.length && state.view.showFeatures !== false ? ` + ${cache.spans.map(q => q.label.toLowerCase()).join(', ')}` : '';
  return sfAssumptions({ quality: cache.stage === 'final' ? state.view.quality : 'draft', nRays: (QUALITY[cache.stage === 'final' ? state.view.quality : 'draft'] || {}).nRays, fText: sfxFText(), band: !!cache.band,
    tags: sfValidityTags(sfxLastVw), ssp: (state.exportLabels.ssp || sfxSspNow()) + spans, bottom: sfxBottomText(), bathy: sfxBathyText() });
}
function sfxTargetRange() {
  if (state.target.marker) return state.target.marker.r;
  const t = secTarget(); if (!t || state._secBearing != null) return null;
  try { return pairRangeBearing(state.area, secSensor(), t).range; } catch (e) { return null; }
}
function sfxChecksNow() {
  const env = cache.env, rmax = state.view.rmax;
  const bottomAt = r => { if (env && r <= rmax) return env.bottomDepth(r); try { return buildBathymetry(secBathy(), r * 1.02).depth(r); } catch (e) { return Infinity; } };
  const P = SONAR_PRESETS[state.sonar.preset], fl = fqActive() ? fqList() : [state.sonar.f];
  if (sfxClamp && (state.sonar.depth !== sfxClamp.to || sfxClamp.asked < state._bottom0 - 1)) sfxClamp = null;
  return sfInputWarnings({ sonarDepth: state.sonar.depth, sonarClamp: sfxClamp, targetDepth: state.target.depth, targetRange: sfxTargetRange(), bottomAt, rmax, bottomMax: state._bottomMax,
    nodes: state.ocean.mode === 'points' ? state.ocean.nodes : null, ocean: state.ocean, f: state.sonar.f, fMin: Math.min(...fl), fMax: Math.max(...fl), preset: P ? { label: P.label, f: P.f } : null,
    sweep: fqActive() ? { n: fl.length, quality: state.view.quality, msPer: cache.stage === 'final' && cache.ms > 0 && !cache.band ? cache.ms : 0 } : null, R: m => `${km(m)} ${UL()}` });
}
const SFX_FIELD_EL = { 'sonar.depth': 'c_sonar_depth', 'target.depth': 'c_target_depth', 'view.rmax': 'c_view_rmax', 'ocean.preset': 'c_ocean_preset', 'sonar.f': 'c_sonar_f', 'ocean.surfaceTemp': 'c_ocean_surfaceTemp', freq: 'fqBox' };
function sfxRenderChecks() {
  const ws = sfxChecksNow(), esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'), nv = sfxLastVw.filter(w => w.level === 'warn').length;
  const box = $('sfChecks'); if (!box) return;
  const items = ws.map(w => `<li class="${w.level}" data-id="${w.id}">${esc(w.text)}</li>`);
  if (nv) items.push(`<li class="warn" data-id="validity">Model validity: ${nv} warning${nv === 1 ? '' : 's'} for this frequency and geometry (see the Model validity card).</li>`);
  box.hidden = !items.length; box.innerHTML = items.length ? `<b>Check inputs</b><ul>${items.join('')}</ul>` : '';
  document.querySelectorAll('.sfWarn').forEach(e => e.remove());
  const seen = new Set();
  for (const w of ws) {
    const id = SFX_FIELD_EL[w.field], el = id && $(id); if (!el || seen.has(w.id)) continue; seen.add(w.id);
    const row = el.id === 'fqBox' ? el : el.closest('.row') || el, d = document.createElement('div'); d.className = 'sfWarn'; d.dataset.id = w.id; d.setAttribute('role', 'note'); d.textContent = w.text;
    if (el.id === 'fqBox') row.appendChild(d); else row.after(d);
  }
  const a = $('sfAssume'); if (a) a.textContent = sfxAssumeText();
  const pf = $('printFoot'); if (pf) pf.innerHTML = sfxFooterLines().map(t => `<div>${esc(t)}</div>`).join('');
}
function sfxSyncLabels() {
  const L = state.exportLabels || SF_LABELS_DEFAULT;
  if (!$('sfDtg')) return;
  $('sfDtg').value = L.dtg; $('sfPlace').value = L.place; $('sfSsp').value = L.ssp; $('sfNote').value = L.note; $('sfSsp').placeholder = sfxSspNow() || 'automatic';
  $('sfDtg').classList.toggle('bad', !sfDtgClean(L.dtg).ok); $('sfDtg').title = sfDtgClean(L.dtg).ok ? 'Date-time group, UTC (DDHHMMZ MON YY); empty = time of export' : 'Not in the DDHHMMZ MON YY form (kept as typed)';
}
function sfxSetupLabels() {
  const put = () => { state.exportLabels = sfLabelsClean({ dtg: $('sfDtg').value, place: $('sfPlace').value, ssp: $('sfSsp').value, note: $('sfNote').value }); $('sfDtg').classList.toggle('bad', !sfDtgClean(state.exportLabels.dtg).ok); if (result) sfxRenderChecks(); };
  for (const id of ['sfDtg', 'sfPlace', 'sfSsp', 'sfNote']) { $(id).addEventListener('input', put); $(id).addEventListener('change', () => { put(); sfxSyncLabels(); }); }
  $('sfDtgNow').addEventListener('click', () => { $('sfDtg').value = sfDtg(new Date()); put(); sfxSyncLabels(); });
  $('secExport').addEventListener('toggle', () => { if ($('secExport').open) sfxSyncLabels(); });
  sfxSyncLabels();
}
/* Printing: always the light, red-light safe palette, whatever the screen theme; the classification bar text black or white for reading under red light. */
let sfxPrintSaved = null;
function sfxBeforePrint() {
  if (sfxPrintSaved) return;
  sfxPrintSaved = { pal: document.documentElement.dataset.palette, bars: [...document.querySelectorAll('.clsbBar')].map(b => [b, b.style.color]) };
  document.documentElement.dataset.palette = 'print'; drawSetPalette('print');
  for (const [b] of sfxPrintSaved.bars) b.style.color = sfBarPrintText(state.classification.color);
  if (result && viewMode === 'section') render();
}
function sfxAfterPrint() {
  const S = sfxPrintSaved; if (!S) return; sfxPrintSaved = null;
  if (S.pal) document.documentElement.dataset.palette = S.pal; else delete document.documentElement.dataset.palette;
  drawSetPalette('screen'); for (const [b, c] of S.bars) b.style.color = c;
  if (result && viewMode === 'section') render();
}

// ---------- v64: "how sure is this" (range spread from small perturbations, computed after the picture on its own worker) ----------
const spreadRunner = makeRunner();
let sfxSp = { key: '', state: 'idle', fields: [], my: 0, memoKey: '', memo: null, note: '' }, sfxSpSeq = 0;
function sfxSpreadOceans() {
  if (activeOceanGrid(state.area)) return { oceans: [], note: 'layer not varied (gridded ocean)' };
  const L = state.ocean.mode === 'points' ? (cache.diag ? cache.diag.sonicLayerDepth : 0) : state.ocean.mixedLayerDepth;
  const oceans = [-SF_LAYER_DZ, SF_LAYER_DZ].map(dz => sfPerturbOcean(state.ocean, dz, L)).filter(Boolean);
  return { oceans, note: oceans.length ? '' : 'layer not varied (no layer in this profile)' };
}
function sfxSpreadKick() {
  if (fqActive() || !cache.field || !result) return;
  if (cache.stage !== 'final') { if (sfxSp.state === 'running') { spreadRunner.cancel(); sfxSp = { ...sfxSp, state: 'idle', key: '' }; } return; }
  const key = cache.sig;
  if (sfxSp.key === key && sfxSp.state !== 'idle') return;
  spreadRunner.cancel();
  const { oceans, note } = sfxSpreadOceans(), my = ++sfxSpSeq, q = QUALITY[state.view.quality], env0 = envArgs();
  sfxSp = { key, state: 'running', fields: [], my, memoKey: '', memo: null, note, t0: performance.now() };
  (async () => {
    const out = [];
    for (const oc of oceans) {
      let res; try { res = await spreadRunner.run({ ...jobParams(q, false), ocean: oc }); } catch (e) { return; }
      if (sfxSp.my !== my) return;
      out.push({ field: res.field, env: buildEnvironment({ ...env0, ocean: oc }) });
    }
    if (sfxSp.my !== my) return;
    sfxSp.fields = out; sfxSp.state = 'done'; sfxSp.ms = performance.now() - sfxSp.t0;
    if (result && cache.sig === key) renderReadout();
  })();
  renderReadout();
}
function sfxSpreadCancel() { spreadRunner.cancel(); sfxSpSeq++; sfxSp = { ...sfxSp, state: 'cancelled', my: sfxSpSeq }; if (result) renderReadout(); }
function sfxSpreadRestart() { sfxSp = { ...sfxSp, state: 'idle', key: '' }; sfxSpreadKick(); }
const sfxRangeOf = (iv, first) => (lead(iv) ? 0 : first > 0 ? first : 0);
/* Ranges for every combination (layer field x target depth x FOM), memoised per scene and per target/detection settings. */
function sfxSpreadCalc() {
  if (sfxSp.state !== 'done' || sfxSp.key !== cache.sig || !result) return null;
  const k2 = JSON.stringify([state.target, state.det, state.noise, state.reverb, state.sonar, sfxSp.my]);
  if (sfxSp.memoKey === k2) return sfxSp.memo;
  const F = [{ field: cache.field, env: cache.env }, ...sfxSp.fields], pd = makePd(), zt = state.target.depth, dzt = sfTargetDz(zt);
  const revs = F.map(f => (state.reverb.enabled ? computeReverb(f.env, f.field, { sourceLevel: state.sonar.SL, zs: state.sonar.depth }, state.reverb) : null));
  const v1 = [], v2 = [];
  for (const c of sfCombos(F.length, zt, dzt, Math.floor(state._bottomMax) - 1)) {
    const cfg = { ...makeConfig(state.sonar, cache.fHz), noiseOffset: state.noise.offset - c.dFom }, row = analyseRow(F[c.l].field, cfg, pd, noiseLevels(cfg), c.z, state.det.threshold / 100, revs[c.l]);
    v1.push(sfxRangeOf(row.intervals1, row.firstRange1)); v2.push(sfxRangeOf(row.intervals2, row.firstRange2));
  }
  const row = result.row, memo = { c1: sfSpread(sfxRangeOf(row.intervals1, row.firstRange1), v1), c2: sfSpread(sfxRangeOf(row.intervals2, row.firstRange2), v2), dzt, nLayers: F.length - 1 };
  sfxSp.memoKey = k2; sfxSp.memo = memo; return memo;
}
function sfxSpreadHtml(cls) {
  if (fqActive()) return '';
  if (sfxSp.key !== cache.sig || sfxSp.state === 'idle' || sfxSp.state === 'running') return cache.stage === 'final' ? `<p class="sfSpread">range spread: computing… <button type="button" data-sfx="spCancel">Cancel</button></p>` : '';
  if (sfxSp.state === 'cancelled') return `<p class="sfSpread">range spread cancelled <button type="button" data-sfx="spRun">Compute</button></p>`;
  const M = sfxSpreadCalc(); if (!M) return '';
  const S = cls === 'c1' ? M.c1 : M.c2, iv = cls === 'c1' ? result.row.intervals1 : result.row.intervals2;
  return `<p class="sfSpread" title="Best and worst case over the combinations shown below; the big number is the likely value">${lead(iv) ? `spread ${km(S.lo)}–${km(S.hi)} ${UL()} (first zone starts away from the sonar)` : sfSpreadText(S, km, UL())}</p><p class="sfSpreadWhy">Spread over ${M.nLayers ? `layer depth ±${SF_LAYER_DZ} m, ` : ''}target depth ±${M.dzt} m and FOM ±${SF_FOM_DB} dB${sfxSp.note ? ` (${sfxSp.note})` : ''}.</p>`;
}

// ---------- v64: compare A / B ----------
let cmpA = null, cmpDiff = false;
const sfxSnapNow = () => sfSnapshot(state, { ssp: state.exportLabels.ssp || sfxSspNow(), bottom: sfxBottomText(), bathy: sfxBathyText(), fText: cache.band ? 'band ' + sfxFText() : sfxFText(), bearing: Math.round(secBearing()) });
const sfxSnapLine = s => `sonar ${s.sonarDepth} m · ${s.f} · target ${s.targetDepth} m · ${s.ssp} · ${s.bottom}`;
function sfxPinA() {
  if (!result || !cache.field) return;
  cmpA = { cache: { ...cache }, result, snap: sfxSnapNow(), rmax: state.view.rmax, layerShown: state.view.layer };
  setStatus('Pinned as A. Change anything (cast, sonar depth, frequency) to compare B with it.', false); render();
}
function sfxClearA() { cmpA = null; cmpDiff = false; sfxCsScale(); render(); }
const sfxCmpDiffs = () => (cmpA ? sfDiffInputs(cmpA.snap, sfxSnapNow(), m => `${km(m)} ${UL()}`) : []);
function sfxCmpText() { const d = sfxCmpDiffs(); return `A: ${sfxSnapLine(cmpA.snap)} | B: ${sfxSnapLine(sfxSnapNow())} | B differs from A: ${d.length ? d.join('; ') : 'no input changed'}`; }
const SFX_DIFF_SPAN = { tl: 20, se1: 20, se2: 20, pd1: 100, pd2: 100, cs: 10, dcs: 10 };
function sfxDiffLayer() { const k = state.view.layer, L0 = LAYERS[k], m = SFX_DIFF_SPAN[k] || 20; return { label: `B − A, ${L0.label}`, unit: L0.unit, lo: -m, hi: m, map: 'div', scale: L0.scale }; }
function sfxDrawCompare() {
  const row = $('plotRow'), on = !!cmpA;
  row.classList.toggle('cmp', on); row.classList.toggle('cmpD', on && cmpDiff);
  $('pinA').textContent = on ? 'Pin as A again' : 'Pin as A';
  if (!on) return;
  const A = cmpA.cache, dA = layerData(A, cmpA.result), dB = layerData();
  sfxCsScale();
  drawMain($('mainA'), { field: A.field, data: dA, layer: state.view.layer, env: A.env, rmax: cmpA.rmax, zmax: plotZ(A.env), zs: cmpA.snap.sonarDepth, target: null, rays: state.view.showRays ? A.rays : null,
    contours: contours(cmpA.result), targetDepth: cmpA.snap.targetDepth, rd: null, spans: A.spans || [], showFeatures: state.view.showFeatures !== false, tag: 'A (pinned)' });
  drawMain($('main'), { field: cache.field, data: dB, layer: state.view.layer, env: cache.env, rmax: state.view.rmax, zmax: plotZ(cache.env), zs: state.sonar.depth, target: state.target.marker, rays: state.view.showRays ? cache.rays : null,
    contours: contours(), targetDepth: state.target.depth, rd: null, spans: cache.spans || [], showFeatures: state.view.showFeatures !== false, limits: secLimitsShown(), tag: 'B (current)' });
  if (cmpDiff) {
    const L = sfxDiffLayer();
    drawMain($('diff'), { field: cache.field, data: sfDiffField(A.field, cache.field, dA, dB), layer: state.view.layer, L, env: cache.env, rmax: state.view.rmax, zmax: plotZ(cache.env), zs: state.sonar.depth, target: null, rays: null, contours: [], targetDepth: state.target.depth, rd: null, spans: [], tag: 'B − A' });
    drawColorbar($('cbarD'), state.view.layer, L);
  }
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'), d = sfxCmpDiffs();
  $('cmpInfo').innerHTML = `<div class="cmpAB"><div><b>A:</b> ${esc(sfxSnapLine(cmpA.snap))}</div><div><b>B:</b> ${esc(sfxSnapLine(sfxSnapNow()))}</div><div class="cmpDiff">${d.length ? 'B differs: ' + esc(d.join('; ')) : 'B has the same inputs as A'}</div></div>
    <label><input type="checkbox" data-sfx="cmpDiff"${cmpDiff ? ' checked' : ''}> Difference B − A</label><button type="button" data-sfx="cmpClear">Clear A</button>`;
}
function sfxCmpCard() {
  if (!cmpA) return '';
  const a = cmpA.result.row, b = result.row, f = v => (v > 0 ? km(v) : '0'), r = (x, y) => `${f(x)} → ${f(y)} ${UL()}`;
  const M = sfxSpreadCalc(), sp = M ? `<dt>B likely (spread)</dt><dd>1-way ${f(M.c1.likely)} (${f(M.c1.lo)}–${f(M.c1.hi)}) · 2-way ${f(M.c2.likely)} (${f(M.c2.lo)}–${f(M.c2.hi)})</dd>` : '';
  return `<section class="card cmpCard"><h3>A vs B</h3><p class="sub">A pinned · B current · PD ≥ ${state.det.threshold}% at target depth</p><dl>
    <dt>1-way, first zone</dt><dd>${r(sfxRangeOf(a.intervals1, a.firstRange1), sfxRangeOf(b.intervals1, b.firstRange1))}</dd><dt>1-way, furthest</dt><dd>${r(a.maxRange1, b.maxRange1)}</dd>
    <dt>2-way, first zone</dt><dd>${r(sfxRangeOf(a.intervals2, a.firstRange2), sfxRangeOf(b.intervals2, b.firstRange2))}</dd><dt>2-way, furthest</dt><dd>${r(a.maxRange2, b.maxRange2)}</dd>${sp}</dl></section>`;
}

// ---------- interaction ----------
function plotCoords(ev) {
  const cv = $('main'), rect = cv.getBoundingClientRect();
  const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
  const pw = rect.width - M.l - M.r, ph = rect.height - M.t - M.b;
  const fx = (x - M.l) / pw, fy = (y - M.t) / ph;
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null;
  return { r: fx * state.view.rmax, z: fy * plotZ(cache.env) };
}
function hoverText(p) {
  if (!p || !result) return 'Click the plot to place a target marker and read TL, signal excess and PD there.';
  if (p.z > cache.env.bottomDepth(p.r)) return `${km(p.r)} ${UL()} · ${Math.round(p.z)} m · below seabed`;
  const TL = sampleTL(cache.field, p.r, p.z), TLb = sampleTL(cache.field, p.r, p.z, 'TLb'), s1 = snrPassive(result.cfg, result.nl, TL), a2 = activeSE(result.cfg, result.nl, result.pd, TLb, result.rev ? result.rev.RL[Math.min(cache.field.nr - 1, Math.floor(p.r / cache.field.dr))] : undefined);
  const so = {}; cache.env.sample(p.r, p.z, so);
  return `${km(p.r)} ${UL()} · ${Math.round(p.z)} m · c ${so.c.toFixed(1)} m/s · TL ${TL.toFixed(1)} dB · PD 1-way ${(result.pd(s1) * 100).toFixed(0)}% · 2-way ${(result.pd(result.pd.DT50 + a2.se) * 100).toFixed(0)}%`;
}

function onChange(k, v, live, commit) {
  if (v !== null) {
    const cur = getPath(state, k);
    setPath(state, k, typeof cur === 'number' ? Number(v) : v);
  }
  if (k === 'sonar.depth' || k === 'sonar.preset') sfxClamp = null;
  if (k === 'sonar.preset') { const P = SONAR_PRESETS[v]; if (P) Object.assign(state.sonar, { f: P.f, B: P.B, DI: P.DI, depth: P.depth, beamV: P.beamV ?? 30, ...(P.SL ? { SL: P.SL } : {}) }); }
  if (k === 'target.preset') { const P = TARGET_PRESETS[v]; if (P && v !== 'custom') { state.target.TS = P.TS; state.target.radiated = P.radiated; } }
  if (k === 'target.TS' || k === 'target.radiated') state.target.preset = 'custom';
  if (k === 'ocean.preset') { applyOceanPreset(state, v); state.area.oceanSource = null; if (state.area.oceanGrid) state.area.oceanGrid.enabled = false; if (plan.syncOcean) plan.syncOcean(); syncBanner(); if (pointsMode()) resampleNodes(); }
  if (k === 'rangeDep.far.preset') applyPresetTo(state.rangeDep.far, v);
  if (k === 'ocean.mode') { if (!state.ocean.nodes.length) resampleNodes(); syncMode(); }
  else if (k.startsWith('ocean.') && k !== 'ocean.preset') state.ocean.preset = state.ocean.preset; // keep label
  if (k === 'units.underwater') { setUnits(state.units); controls.refresh(); if (result) render(); if (viewMode === 'scenario' || viewMode === 'planner') plan.redraw(); return; }
  if (k === 'view.zPlot') { clearTimeout(timer); render(); controls.refresh(); return; }
  if (k === 'area.sizeM') clampPlatformsToArea();
  if (k === 'target.depth' && state.target.marker) state.target.marker.z = state.target.depth;
  if (k === 'target.depth') { const t = secTarget(); if (t && t.kind === 'submarine') t.z = state.target.depth; }
  if (k.startsWith('sonar.')) syncBanner();
  if ((k.startsWith('ocean.') && k !== 'ocean.preset' || k.startsWith('rangeDep.')) && live) { liveProfile(); }
  clearTimeout(timer);
  if (live && !commit) { timer = setTimeout(recompute, 200); } else recompute();
  if (v === null || !live) controls.refresh();
}

// Convert the old section-only front/eddy into a map feature placed along the current section bearing (the section then looks the same, but every plan
// radial sees it too). Front: the line crosses the section at the front range, square to it, with the far water beyond. Eddy: Gaussian e-folding radius
// R = sqrt(2) * sigma = 0.6006 * full width at half strength. The far water is carried over as replacement water. The old setting is switched off.
function migrateRangeDep() {
  const rd = state.rangeDep, A = state.area; if (!rd.enabled) return;
  if ((A.features || []).length >= MAX_FEATURES) { setStatus(`The map already holds ${MAX_FEATURES} fronts/eddies; remove one in the Scenario view (Ocean tab) first.`, false); return; }
  const o = secSensor(), b = secBearing(), br = b * Math.PI / 180, half = A.sizeM / 2, cl = v => Math.max(-half, Math.min(half, Math.round(v)));
  const ids = new Set((A.features || []).map(f => f.id)); let k = (A.features || []).length + 1; while (ids.has('f' + k)) k++;
  const far = JSON.parse(JSON.stringify(rd.far)), base = { id: 'f' + k, name: (rd.mode === 'eddy' ? 'Eddy' : 'Front') + ' (from section)', x: cl(o.x + rd.center * Math.sin(br)), y: cl(o.y + rd.center * Math.cos(br)), strength: 1, ocean: far };
  const f = rd.mode === 'eddy' ? { ...base, type: 'eddy', radius: 0.6006 * rd.width, kind: far.surfaceTemp >= state.ocean.surfaceTemp ? 'warm' : 'cold' } : { ...base, type: 'front', bearing: ((b - 90) % 360 + 360) % 360, width: rd.width };
  const r = cleanFeatures([...(A.features || []), f], half); A.features = r.features; rd.enabled = false;
  setStatus(`Moved the ${rd.mode === 'eddy' ? 'eddy' : 'front'} to the map at ${Math.round(b)}° from ${o.name}. Edit it in the Scenario view, Ocean tab.`, false);
  cache = {}; sweep = null; syncBanner(); controls.refresh(); recompute(); if (plan.syncOcean) plan.syncOcean();
}
const controls = buildControls($('controls'), state, onChange, action => { if (action === 'resampleNodes') { resampleNodes(); recompute(); } if (action === 'migrateRangeDep') migrateRangeDep(); });
const castImp = createCastImport({ state, $, getMaxDepth: () => state._bottomMax || secBathy().depth, onApplied: () => { cache = {}; sweep = null; syncBounds(); syncMode(); controls.refresh(); syncBanner(); recompute(); }, onStatus: setStatus }); castImp.setup();
// v68 field log: the prediction of the current (final) picture, for comparing with what is observed at sea
function appFlSnapshot() {
  if (!result || !cache.field || cache.stage !== 'final') return null;
  const row = result.row, sp = fqActive() ? null : sfxSpreadCalc(), P = SONAR_PRESETS[state.sonar.preset], first = (iv, f) => (lead(iv) ? 0 : f > 0 ? f : 0), L = state.exportLabels || SF_LABELS_DEFAULT;
  return { dtg: L.dtg || sfDtg(), place: L.place, ssp: L.ssp || sfxSspNow(), sonar: P ? P.label : String(state.sonar.preset || ''), zs: Math.round(state.sonar.depth), zt: Math.round(state.target.depth),
    f: Math.round(cache.fHz === undefined ? state.sonar.f : cache.fHz), quality: state.view.quality, thr: state.det.threshold, note: L.note, outcome: '', obs: {},
    pred: { f1: first(row.intervals1, row.firstRange1), m1: row.maxRange1, f2: first(row.intervals2, row.firstRange2), m2: row.maxRange2, lo1: sp ? sp.c1.lo : null, hi1: sp ? sp.c1.hi : null, lo2: sp ? sp.c2.lo : null, hi2: sp ? sp.c2.hi : null } };
}
const fieldLog = createFieldLog({ $, storage: appLS, km, UL, unitM: () => unitFactor('underwater'), save: saveGeneratedFile, onStatus: t => setStatus(t, false), snapshot: appFlSnapshot }); fieldLog.setup();

// ---------- scenario save / load ----------
function sanitizeState() {
  const def = freshState();
  // pass 1: selects and fixed-range numbers (bathymetry needs sane values before bounds can be computed);
  // pass 2: numbers whose limit depends on the seabed (sonar and target depth)
  for (const pass of [1, 2]) {
    if (pass === 2) syncBounds();
    for (const sec of SCHEMA) for (const it of sec.items) {
      if (!it.k) continue; // buttons and other non-bound items
      const v = getPath(state, it.k), dyn = typeof it.max === 'function';
      if (it.type === 'select') { if (pass === 1 && !it.options.some(o => String(o[0]) === String(v))) setPath(state, it.k, getPath(def, it.k)); }
      else if (it.type !== 'check' && typeof v === 'number' && dyn === (pass === 2)) setPath(state, it.k, Math.min(dyn ? it.max(state) : it.max, Math.max(it.min, v)));
    }
  }
  // View settings that are not in SCHEMA but drive drawing: a bad value from a scenario file used to crash rendering (review 2026-11-19).
  const V = state.view, D = def.view, pick = (k, ok) => { if (!ok(V[k])) V[k] = D[k]; };
  pick('layer', v => Object.prototype.hasOwnProperty.call(LAYERS, v)); pick('side', v => ['profiles', 'rangedepth', 'sweep'].includes(v));
  pick('planLayer', v => ['pd1', 'pd2', 'tl', 'cover', 'none'].includes(v)); pick('planN', v => v === 36 || v === 72);
  pick('quality', v => ['draft', 'standard', 'fine'].includes(v)); pick('planOcean', v => ['none', 'sst', 'sld'].includes(v)); pick('planBathy', v => typeof v === 'boolean'); pick('planRings', v => typeof v === 'boolean'); pick('milSymbols', v => typeof v === 'boolean'); pick('showFeatures', v => typeof v === 'boolean'); pick('showLimits', v => typeof v === 'boolean');
  state.freq = fqClean(state.freq); state.classification = clsbClean(state.classification); state.exportLabels = sfLabelsClean(state.exportLabels);
  clampPlatformsToArea();
}
// Keep platforms and their waypoints on the map when the area shrinks (they were left off the chart and could not be picked: review 2026-11-19).
function clampPlatformsToArea() {
  const half = state.area.sizeM / 2, cl = v => Math.max(-half, Math.min(half, v));
  for (const p of state.platforms) { p.x = cl(p.x); p.y = cl(p.y); if (p.waypoints) p.waypoints.forEach(w => { w.x = cl(w.x); w.y = cl(w.y); }); }
}
const APP_DEMOS = typeof DEMO_SCENARIOS !== 'undefined' ? DEMO_SCENARIOS : [], APP_ENG_DEMOS = typeof ENGAGE_DEMOS !== 'undefined' ? ENGAGE_DEMOS : [];
function setupScenarioPanel(syncTabs, syncSide) {
  const KEY = 'sonarTDA.scenarios', DEMO_SCENARIOS = APP_DEMOS, ENGAGE_DEMOS = APP_ENG_DEMOS;
  const root = document.createElement('details'); root.className = 'sec';
  root.innerHTML = `<summary>Scenario</summary><div class="secbody">
    <div class="btnrow scnNewRow"><button type="button" id="scnNew" title="Start again from a clean scenario: the default water and seabed, one blue ship and one red submarine; the name, briefing, plans and orders are cleared. Display units, view settings and the classification are kept. Asks you to confirm.">New scenario</button><span class="hint" id="scnNewHint"></span></div>
    <div class="row"><label for="scnName">Name</label><input id="scnName" type="text" maxlength="60" placeholder="e.g. Winter duct, VDS at 100 m"></div>
    <div class="row"><label for="scnBrief">Briefing notes</label><textarea id="scnBrief" rows="4" maxlength="4000" placeholder="Situation, mission, threat, rules of engagement… shown on the Engagement Briefing tab and saved with the scenario"></textarea></div>
    <div class="btnrow"><button type="button" id="scnCopy">Copy JSON</button><button type="button" id="scnDl">Download file</button><button type="button" id="scnSave">Save in this browser</button></div>
    <div id="scnSlots"></div>
    <div class="row"><label for="scnText">Paste scenario JSON</label><textarea id="scnText" rows="4" spellcheck="false"></textarea></div>
    <div class="btnrow"><button type="button" id="scnLoad">Load pasted</button><button type="button" id="scnOpen">Open file…</button><input type="file" id="scnFile" accept=".json,application/json" hidden></div>
    <div id="scnMsg" class="hint" role="status"></div></div>`;
  $('controls').prepend(root); root.dataset.rail = 'files';
  { const n = document.createElement('div'); n.id = 'railNote'; n.innerHTML = '<b>Shared by every view:</b> the area, water, seabed, noise and detection settings. Each unit\'s own sonar is set on the right, under Units.'; $('controls').prepend(n); }
  root.querySelector('summary').textContent = 'Scenario name and notes';
  // v90: the file actions live in the header File menu (same buttons, same ids), above Reset; the panel keeps the name, the briefing notes,
  // the scenarios saved in this browser and the paste box. A note on screen echoes each file message, since the panel is not shown in every view.
  { const fm = $('fileMenuBody'), rs = $('reset'), mv = (id, label, sub) => { const b = $(id); if (!b) return; b.setAttribute('role', 'menuitem'); b.innerHTML = `<b>${label}</b><small>${sub}</small>`; fm.insertBefore(b, rs); };
    mv('scnNew', 'New scenario', 'default water and seabed, one ship, one submarine (asks first)'); mv('scnOpen', 'Open file…', 'a scenario saved as a file'); fm.insertBefore($('scnFile'), rs);
    mv('scnDl', 'Save to file', 'download the scenario as a file'); mv('scnSave', 'Save in this browser', 'listed under Scenario name and notes'); mv('scnCopy', 'Copy as text', 'the scenario as JSON, to paste elsewhere');
    fm.insertBefore(document.createElement('hr'), rs);
    const nr = root.querySelector('.scnNewRow'); if (nr && !nr.querySelector('button')) nr.remove(); }
  let toastT = 0;
  const msg = t => { $('scnMsg').textContent = t; const n = $('fileToast'); if (n && t) { n.textContent = t; n.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { n.hidden = true; }, 5000); } };
  // Demonstrations menu: the living engagements first (they open the Engagement view ready to play), then the Planner set-ups (new Planner missions).
  const loadPlannerDemo = key => { const doc = typeof demoScenario === 'function' ? demoScenario(key) : null; if (!doc) return; if (apply(JSON.stringify(doc))) { $('scnName').value = doc.name; setView('planner'); } };
  if (!DEMO_SCENARIOS.length) root.querySelectorAll('#demoSel, #demoBlurb, #demoLoad').forEach(e => { const row = e.closest('.row, .btnrow') || e; row.hidden = true; });
  if ($('demoBtn')) {
  const menu = document.createElement('div'); menu.id = 'demoMenu'; menu.setAttribute('role', 'menu'); menu.hidden = true;
  menu.innerHTML = `<div class="dmHead">Living engagements <span>watch them play out</span></div>${ENGAGE_DEMOS.map(d => `<button type="button" role="menuitem" data-eng="${d.id}"><b>${d.label}</b><span>${d.line}</span></button>`).join('')}
    <div class="dmHead">Planner set-ups <span>open the Planner on a mission</span></div>${DEMO_SCENARIOS.map(d => `<button type="button" role="menuitem" data-pln="${d.key}"><b>${d.label}</b></button>`).join('')}`;
  document.body.appendChild(menu);
  const closeMenu = () => { menu.hidden = true; $('demoBtn').setAttribute('aria-expanded', 'false'); };
  const openMenu = () => { const r = $('demoBtn').getBoundingClientRect(); menu.hidden = false; const w = menu.offsetWidth; menu.style.top = (window.scrollY + r.bottom + 6) + 'px'; menu.style.left = Math.max(8, Math.min(window.scrollX + r.right - w, window.scrollX + document.documentElement.clientWidth - w - 8)) + 'px'; $('demoBtn').setAttribute('aria-expanded', 'true'); const b = menu.querySelector('button'); if (b) b.focus(); };
  $('demoBtn').setAttribute('aria-haspopup', 'menu'); $('demoBtn').setAttribute('aria-expanded', 'false');
  $('demoBtn').addEventListener('click', e => { e.stopPropagation(); if (menu.hidden) openMenu(); else closeMenu(); });
  menu.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; closeMenu(); if (b.dataset.eng) { setView('engage'); eng.loadDemo(b.dataset.eng); } else if (b.dataset.pln) loadPlannerDemo(b.dataset.pln); });
  menu.addEventListener('keydown', e => { const bs = [...menu.querySelectorAll('button')], i = bs.indexOf(document.activeElement); if (e.key === 'Escape') { closeMenu(); $('demoBtn').focus(); } else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); } });
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== $('demoBtn')) closeMenu(); });
  }
  /* v87: briefing notes (saved in state.briefing) and New scenario (two-step confirm, no browser dialog) */
  $('scnBrief').addEventListener('input', () => { state.briefing = { text: $('scnBrief').value.slice(0, 4000) }; if (eng && eng.briefChanged) eng.briefChanged(); });
  $('scnName').addEventListener('input', () => { state._scnName = $('scnName').value.trim(); if (eng && eng.briefChanged) eng.briefChanged(); });
  let newArmed = 0;
  $('scnNew').addEventListener('click', () => {
    const B = $('scnNew'), lab = '<b>New scenario</b><small>default water and seabed, one ship, one submarine (asks first)</small>';
    if (Date.now() - newArmed > 5000) { newArmed = Date.now(); B.classList.add('armed'); B.innerHTML = '<b>Confirm: start a new scenario</b><small>replaces what is on screen; save it first to keep it</small>'; setTimeout(() => { if (Date.now() - newArmed >= 4900) { B.classList.remove('armed'); B.innerHTML = lab; } }, 5000); return; }
    newArmed = 0; B.classList.remove('armed'); B.innerHTML = lab;
    const f = freshState(), keep = { view: state.view, units: state.units, classification: state.classification, exportLabels: state.exportLabels };
    const doc = JSON.parse(serializeScenario({ ...f, ...keep }, '')); if (apply(JSON.stringify(doc))) { $('scnName').value = ''; $('scnBrief').value = ''; state._scnName = ''; msg('New scenario: the default water and seabed, one blue ship and one red submarine. Name it, add a briefing, place units.'); }
  });
  // While the clock has moved the platforms, scenarios are saved with the START positions (the clock itself is not saved).
  const savedState = () => { const s0 = engSec && engSec.active() ? { ...state, ...engSec.savedUser() } : state; return s0._clockStart ? { ...s0, platforms: s0._clockStart } : s0; };
  const nameOf = () => ($('scnName').value.trim() || 'scenario');
  const slots = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } };
  const putSlots = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { return false; } };
  function apply(text) {
    const r = parseScenario(text, freshState());
    if (r.error) { msg(r.error); return false; }
    if (engSec) engSec.drop();
    for (const k of SECTIONS) state[k] = r.state[k];
    state._secBearing = null; state._clock = null; state._trails = null; state._clockStart = null; state._det = null; plan.resetDet && plan.resetDet(); syncBanner();
    state.target.marker = null;
    sanitizeState(); aliasSonar(); setUnits(state.units); syncBounds();
    if (state.ocean.mode === 'points' && (!state.ocean.nodes || state.ocean.nodes.length < 3)) resampleNodes();
    sweep = null; cache = {}; inflight = null; reqId++; fieldRunner.cancel();
    $('scnName').value = r.name || ''; state._scnName = r.name || ''; $('scnBrief').value = (state.briefing && state.briefing.text) || '';
    $('showRays').checked = !!state.view.showRays; $('showFeat').checked = state.view.showFeatures !== false; $('showLim').checked = state.view.showLimits !== false; syncTabs(); syncSide(); syncMode();
    plan.labToUI && plan.labToUI(); plan.syncControls && plan.syncControls(); plan.syncOcean && plan.syncOcean(); plan.loadPlanner && plan.loadPlanner(state.planner); plan.roleUI(); syncBanner(); eng.loadSection(state.engagement); controls.refresh(); if (viewMode !== 'engage') recompute();
    clsbSave(appLS(), state.classification); if (classBar) classBar.sync(); fqSyncBox(); fqRender(); sfxSyncLabels();
    msg(r.warnings.length ? `Loaded with ${r.warnings.length} warning(s): ${r.warnings.slice(0, 3).join('; ')}${r.warnings.length > 3 ? '…' : ''}` : 'Scenario loaded.');
    return true;
  }
  function renderSlots() {
    const box = $('scnSlots'), s = slots(); box.textContent = '';
    const names = Object.keys(s);
    if (!names.length) { box.innerHTML = '<div class="hint">No scenarios saved in this browser yet.</div>'; return; }
    names.forEach(n => {
      const row = document.createElement('div'); row.className = 'slot';
      const lab = document.createElement('span'); lab.textContent = n;
      const load = document.createElement('button'); load.type = 'button'; load.textContent = 'Load'; load.addEventListener('click', () => { $('scnName').value = n; apply(s[n]); });
      const del = document.createElement('button'); del.type = 'button'; del.textContent = 'Delete'; del.setAttribute('aria-label', 'Delete ' + n);
      del.addEventListener('click', () => { const o = slots(); delete o[n]; putSlots(o); renderSlots(); msg(`Deleted "${n}".`); });
      row.append(lab, load, del); box.appendChild(row);
    });
  }
  $('scnCopy').addEventListener('click', () => {
    const text = serializeScenario(savedState(), nameOf());
    const fallback = () => { $('scnText').value = text; $('scnText').focus(); $('scnText').select(); msg('Clipboard is blocked here. The JSON is in the box below; press Ctrl+C (or Cmd+C).'); };
    try { navigator.clipboard.writeText(text).then(() => msg('Scenario copied to the clipboard.'), fallback); } catch (e) { fallback(); }
  });
  $('scnDl').addEventListener('click', () => {
    try {
      saveGeneratedFile(nameOf().replace(/[^\w.-]+/g, '_') + '.json', serializeScenario(savedState(), nameOf()), 'application/json')
        .then(r => msg(r === 'saved' ? 'Scenario file saved.' : r === 'declined' ? 'Save cancelled.' : r === 'unavailable' ? 'Saving files is not available here: use File > Copy as text instead.' : 'Download started. If nothing happens, use Copy JSON instead.'));
    } catch (e) { msg('Download is not available here. Use File > Copy as text.'); }
  });
  $('scnSave').addEventListener('click', () => {
    const o = slots(); o[nameOf()] = serializeScenario(savedState(), nameOf());
    msg(putSlots(o) ? `Saved "${nameOf()}" in this browser.` : 'This browser blocked local storage. Use File > Copy as text instead.'); renderSlots();
  });
  $('scnLoad').addEventListener('click', () => { if ($('scnText').value.trim()) apply($('scnText').value); else msg('Paste scenario JSON into the box first.'); });
  $('scnOpen').addEventListener('click', () => $('scnFile').click());
  $('scnFile').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const rd = new FileReader(); rd.onload = () => apply(String(rd.result)); rd.onerror = () => msg('Could not read that file.'); rd.readAsText(f); e.target.value = '';
  });
  if (window.claude) $('scnDl').hidden = true; // the artifact viewer blocks downloads; Copy JSON and slots still work
  renderSlots();
  window.__sonarTDA.applyScenario = apply;
}
let classBar = null, splash = null, selfCheck = null;
// v63: show the startup model self-check (physics/selfcheck.js): a small tick after the status line and a line in the About box when it passes,
// a visible warning in the header when it fails (a browser that computes differently must not be trusted silently).
function mscShow(r) {
  const fmt = v => (Number.isFinite(v) ? String(+v.toPrecision(7)) : 'no result');
  const tip = r.checks.map(c => `${c.ok ? '✓' : '✗'} ${c.name}: ${c.error || fmt(c.got)} (expected ${fmt(c.want)} ± ${+c.tol.toPrecision(2)})`).join('\n') + `\n${r.ms.toFixed(1)} ms. Full reference set: docs/VALIDATION_REPORT.md`;
  const el = document.createElement('span'); el.id = 'selfCheck'; el.className = r.ok ? 'ok' : 'bad'; el.title = tip;
  el.textContent = r.ok ? '✓' : '⚠ Model self-check FAILED: results on this computer may be wrong (hover for details)';
  if (r.ok) el.title = 'Model self-check passed\n' + tip;
  el.setAttribute('aria-label', r.ok ? 'Model self-check passed' : 'Model self-check failed');
  const st = $('status'); if (st && st.parentNode) st.parentNode.insertBefore(el, st.nextSibling);
  const ver = document.querySelector('#splash .splVer');
  if (ver) { const q = document.createElement('p'); q.className = 'splVer'; q.id = 'splCheck'; q.title = tip; q.textContent = (r.ok ? '✓ Model self-check passed' : '⚠ Model self-check FAILED') + ` (${r.ms.toFixed(0)} ms)`; if (!r.ok) q.style.color = 'var(--tgt)'; ver.after(q); }
  if (!r.ok) console.warn('Model self-check failed', r.checks.filter(c => !c.ok));
}
function init() {
  setUnits(state.units); syncBounds(); controls.refresh();
  // v62: classification bar (top, optionally bottom; stamped on every saved file), theme switch, opening splash and About
  state.classification = clsbClean(state.classification);
  classBar = createClassBar({ get: () => state.classification, set: o => { state.classification = o; clsbSave(appLS(), o); } });
  /* v64: the export details (DTG, position, SSP source, note) go on Planner briefs too (HTML and Markdown; the Section exports carry their own footer) */
  saveSetStamp((fn, data, mime) => {
    if (typeof data === 'string' && !/guide/i.test(fn) && !data.includes('class="sfFoot"')) {
      const t = sfFooterParts(state.exportLabels, { sspAuto: sfxSspNow() }).join(' · '), e = t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      if (/html/.test(mime || '') && /<\/body>/i.test(data)) data = data.replace(/<\/body>/i, `<div class="sfFoot" style="font:12px system-ui,sans-serif;border-top:1px solid #999;margin:10px 22px;padding-top:6px;color:#000">${e}</div></body>`);
      else if (/markdown/.test(mime || '') || /\.md$/i.test(fn)) data = `${data}\n\n---\n${t}\n`;
    }
    const cls = sfxStampPrint ? { ...state.classification, textColor: sfBarPrintText(state.classification.color) } : state.classification;
    return clsbStampFile(fn, data, mime, cls);
  });
  if (!document.querySelector('#viewSwitch [data-v="scenario"]')) document.body.classList.add('secOnly');
  document.body.classList.toggle('secMode', viewMode === 'section');
  // v90: one file check, in the Ocean data tab; the import panel's button goes there (the panel's own report stays for drag-in files and tests)
  if ($('nciCheck') && $('ovwCheck')) $('nciCheck').addEventListener('click', e => { e.stopImmediatePropagation(); e.preventDefault(); setView('ocean'); setTimeout(() => $('ovwCheck').click(), 60); }, true);
  setupHeaderMenus({ $, openGuide: l => window.__sonarTDA.guide.open(l), classBar: { open: () => classBar && classBar.open() }, getUnits: () => (state.units && state.units.underwater) || 'kyd', setUnits: v => { const s = $('c_units_underwater'); if (s) { s.value = v; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); } } });
  createThemeToggle($('themeHost'), () => { if (result && viewMode === 'section') render(); if (viewMode === 'scenario' || viewMode === 'planner') plan.redraw(); });
  splash = createSplash({ edition: APP_FULL ? '' : 'Section edition' });
  if ($('aboutBtn')) $('aboutBtn').addEventListener('click', () => splash.show(false));
  // v68: the self-check runs once the page is idle (at most 1 s later), off the path to the first picture; window.__sonarTDA.selfCheck is null until then
  const mscRun = () => { if (selfCheck) return; selfCheck = modelSelfCheck(); mscShow(selfCheck); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(mscRun, { timeout: 1000 }); else setTimeout(mscRun, 300);
  $('showFeat').checked = state.view.showFeatures !== false;
  $('showFeat').addEventListener('change', e => { state.view.showFeatures = e.target.checked; if (result) render(); });
  $('showLim').checked = state.view.showLimits !== false;
  $('showLim').addEventListener('change', e => { state.view.showLimits = e.target.checked; if (result) render(); });
  sfxSetupLabels();
  $('pinA').addEventListener('click', sfxPinA);
  $('plotRow').addEventListener('click', e => { const b = e.target.closest('[data-sfx]'); if (!b || b.tagName === 'INPUT') return; if (b.dataset.sfx === 'cmpClear') sfxClearA(); });
  $('plotRow').addEventListener('change', e => { if (e.target.dataset && e.target.dataset.sfx === 'cmpDiff') { cmpDiff = e.target.checked; render(); } });
  $('readout').addEventListener('click', e => { const b = e.target.closest('[data-sfx]'); if (!b) return; if (b.dataset.sfx === 'spCancel') sfxSpreadCancel(); else if (b.dataset.sfx === 'spRun') sfxSpreadRestart(); else if (b.dataset.sfx === 'rcRun') rcRun(); });
  window.addEventListener('beforeprint', sfxBeforePrint); window.addEventListener('afterprint', sfxAfterPrint);
  $('secDiag').addEventListener('click', () => secDiagnostic()); $('secPng').addEventListener('click', () => secExport('png')); $('secBrief').addEventListener('click', () => secExport('brief')); $('secPrint').addEventListener('click', () => secExport('print'));
  // layer tabs
  const tabs = $('tabs');
  Object.entries(LAYERS).forEach(([k, L]) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = L.short || L.label; b.title = L.label; b.setAttribute('aria-label', L.label); b.dataset.k = k;
    b.addEventListener('click', () => { state.view.layer = k; syncTabs(); if (result) render(); });
    tabs.appendChild(b);
  });
  const syncBig = () => { $('plotRow').classList.toggle('big', !!state.view.sspBig); $('sspBig').setAttribute('aria-pressed', String(!!state.view.sspBig)); };
  const syncSide = () => { syncBig(); document.querySelectorAll('#rtabs button[data-s]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.s === state.view.side))); $('runSweep').hidden = state.view.side !== 'sweep'; };
  $('sspBig').addEventListener('click', () => { state.view.sspBig = !state.view.sspBig; syncBig(); if (result) render(); });
  document.querySelectorAll('#rtabs button[data-s]').forEach(b => b.addEventListener('click', () => { state.view.side = b.dataset.s; syncSide(); syncMode(); if (result) render(); }));
  $('runSweep').addEventListener('click', runSweep);
  syncSide(); syncMode(); setupNodeEditing();
  $('showRays').addEventListener('change', e => { state.view.showRays = e.target.checked; if (result) render(); });
  const syncTabs = () => tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === state.view.layer)));
  syncTabs();
  let resetArmed = 0; const resetLab = '<b>Reset to defaults</b><small>everything, display settings too (asks first)</small>';
  $('reset').addEventListener('click', e => {
    const B = $('reset'); if (Date.now() - resetArmed > 5000) { resetArmed = Date.now(); B.classList.add('armed'); B.innerHTML = '<b>Confirm: reset everything</b><small>scenario, settings and display go back to the defaults</small>'; e.stopImmediatePropagation(); setTimeout(() => { if (Date.now() - resetArmed >= 4900) { B.classList.remove('armed'); B.innerHTML = resetLab; } }, 5000); }
    else { resetArmed = 0; B.classList.remove('armed'); B.innerHTML = resetLab; }
  });
  $('reset').addEventListener('click', () => { if (engSec) engSec.drop(); Object.assign(state, freshState()); sfxClamp = null; sfxSyncLabels(); $('showFeat').checked = true; $('showLim').checked = true; fqSyncBox(); plan.roleUI(); state._secBearing = null; state._clock = null; state._trails = null; state._clockStart = null; state._det = null; plan.resetDet && plan.resetDet(); syncBanner(); setUnits(state.units); cache = {}; sweep = null; syncSide(); syncMode(); state.target.marker = null; $('showRays').checked = true; syncTabs(); plan.labToUI && plan.labToUI(); plan.syncControls && plan.syncControls(); plan.syncOcean && plan.syncOcean(); plan.loadPlanner && plan.loadPlanner(null); eng.loadSection(state.engagement); if (viewMode !== 'engage') recompute(); });
  document.querySelectorAll('#viewSwitch button').forEach(b => b.addEventListener('click', () => setView(b.dataset.v)));
  const main = $('main');
  main.addEventListener('mousemove', e => { if (result) $('hover').textContent = hoverText(plotCoords(e)); });
  main.addEventListener('mouseleave', () => { $('hover').textContent = hoverText(null); });
  main.addEventListener('click', e => {
    const p = plotCoords(e); if (!p || !result || p.z > cache.env.bottomDepth(p.r)) return;
    state.target.marker = p; state.target.depth = Math.round(p.z); result = analyse(); controls.refresh(); render(); working.refresh();
  });
  { const w = $('wkBtn'); if (w) w.addEventListener('click', () => (working.isOpen() ? working.close() : working.open())); }
  { const c = $('ckBtn'); if (c) { c.setAttribute('aria-haspopup', 'dialog'); c.addEventListener('click', () => checkModel.open()); } }
  let rz; new ResizeObserver(() => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => result && render()); }).observe(document.querySelector('.plotrow'));
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => result && render());
  $('hover').textContent = hoverText(null);
  setupScenarioPanel(syncTabs, syncSide);
  { const b = $('c_sonar_preset'), body = b && b.closest('.secbody'); if (body) { const d = document.createElement('div'); d.id = 'sonarOwner'; d.className = 'hint'; body.prepend(d);
    const r = document.createElement('label'); r.id = 'secSonarRow'; r.hidden = true; r.title = 'This unit carries more than one sonar: the Section, the Sonar group and the coverage of the unit in use follow this choice. Add or remove sonars in Scenario > Units.';
    r.innerHTML = '<span>Sonar in use</span> <select id="secSonarSel" aria-label="Sonar of the sensor unit in use"></select>'; d.after(r); $('secSonarSel').addEventListener('change', e => setRole('sonar', e.target.value)); } }
  setupFreqBox();
  syncBanner(); if ($('viewHint')) $('viewHint').textContent = VIEW_HINTS.section;
  recompute();
}
window.__sonarTDA = { state, plan, eng, engSec, ovw, working: { open: () => working.open(), close: () => working.close(), isOpen: () => working.isOpen(), data: () => workingNow() }, checkModel, fieldRunner, fieldLog, appFull: APP_FULL, get classBar() { return classBar; }, get splash() { return splash; }, get selfCheck() { return selfCheck; }, secComposite, secExport, recompute,
  fq: { list: () => fqList(), done: () => fqDone(), busy: () => !!fqJob, rows: () => fqRows().map(q => ({ f: q.f, far1: q.row ? q.row.maxRange1 : null, far2: q.row ? q.row.maxRange2 : null, tl: q.tl })), band: () => !!cache.band, shownHz: () => cache.fHz, cacheSize: () => fqCache.size, layout: () => fqPlotLayout }, serialize: () => serializeScenario(engSec && engSec.active() ? { ...state, ...engSec.savedUser() } : state, ''), setView, setRole, secBathy, secBearing, secRangeDep, get spans() { return cache.spans || []; },
  sfx: { checks: () => sfxChecksNow(), assume: () => sfxAssumeText(), labels: () => sfxLabelsText(), footer: () => sfxLastFooter.slice(), withPrint: fn => sfxWithPrint(fn), composite: () => secComposite(), spread: () => ({ state: sfxSp.state, calc: sfxSpreadCalc(), key: sfxSp.key === cache.sig }),
    pinA: () => sfxPinA(), clearA: () => sfxClearA(), cmp: () => (cmpA ? { diffs: sfxCmpDiffs(), text: sfxCmpText() } : null), setDiff: on => { cmpDiff = !!on; render(); }, before: () => sfxBeforePrint(), after: () => sfxAfterPrint() }, get field() { return cache.field; }, get layout() { return sspLayout; } }; // test hook
init();
// Embedded user guide, context help and tours (ui/guide.js); created after init so the left rail and the view bars exist.
window.__sonarTDA.guide = createGuide({ app: window.__sonarTDA, getView: () => viewMode });
// v76 training manual (ui/manual.js): exercises are built on a FRESH state plus the exercise's patch, at Draft resolution, so the model answers
// (sim/manualcalc.js on the same state) match what the loaded exercise shows. Loading keeps the user's scenario (memory and this browser) until
// Restore my scenario puts it back.
const MN_BACKUP_KEY = 'sonarTDA.manualBackup';
let mnBackup = null;
try { const L = appLS(); mnBackup = L ? L.getItem(MN_BACKUP_KEY) : null; } catch (e) { mnBackup = null; }
function appManualState(run) {
  const s = freshState();
  if (run.ocean) applyOceanPreset(s, run.ocean);
  mcMerge(s, run.patch || {});
  s.view.quality = 'draft';
  if (s.area && s.area.terrain && s.area.terrain.type === 'flat') s.bathy.depth = s.area.terrain.depth;
  return s;
}
window.__sonarTDA.manual = createManual({
  calc: run => mcSection(appManualState(run)),
  engage: spec => {
    if (typeof engCreateWorld !== 'function' || typeof engStep !== 'function') return null;
    const w = engCreateWorld(spec.scenario, spec.seed, { snapEvery: Infinity, physics: spec.physics || 'fast', tactics: spec.tactics || undefined });
    engStep(w, w.scenario.durationS + 1); return w;
  },
  starters: typeof ET_STARTERS !== 'undefined' ? ET_STARTERS : [],
  load: (run, name) => {
    if (!mnBackup) { mnBackup = serializeScenario(state, $('scnName') ? $('scnName').value || 'My scenario' : 'My scenario'); try { const L = appLS(); if (L) L.setItem(MN_BACKUP_KEY, mnBackup); } catch (e) { /* storage disabled: memory only */ } }
    if (run.engage || run.batch) {
      const sp = run.engage || run.batch;
      setView('engage');
      if (eng && eng.loadRun) eng.loadRun(sp.scenario, sp.seed || 1, sp.physics || 'fast');
      return `Loaded exercise ${name}: ${sp.scenario}, seed ${sp.seed || 1}, ${sp.physics || 'fast'} acoustics.`;
    }
    window.__sonarTDA.applyScenario(serializeScenario(appManualState(run), `Exercise ${name}`));
    /* the Section-only build has one view: no switching there */
    if (APP_FULL) { if (run.patch && run.patch.sonar && run.patch.sonar.preset === 'buoyActive') setView('scenario'); else setView('section'); }
    return `Loaded exercise ${name}. Your own scenario is kept: Restore my scenario puts it back.`;
  },
  restore: () => {
    if (!mnBackup) return 'Nothing to restore.';
    const ok = window.__sonarTDA.applyScenario(mnBackup);
    if (ok) { mnBackup = null; try { const L = appLS(); if (L) L.removeItem(MN_BACKUP_KEY); } catch (e) { /* ignore */ } }
    return ok ? 'Your scenario is back.' : 'Could not restore your scenario.';
  },
  hasBackup: () => !!mnBackup,
  save: (n, d, m) => saveGeneratedFile(n, d, m),
  classification: () => (state.classification && state.classification.text) || '',
  version: BRAND.version,
  openGuide: link => window.__sonarTDA.guide.open(link),
  full: APP_FULL,
});
// ---------------- v77 3D view (full app only) ----------------
const V3_SIDE_OF = s => (s === 'blue' || s === 'own' || s === 'friendly' ? 'blue' : s === 'red' || s === 'hostile' ? 'red' : 'other');
let v3CurImg = null, v3CurKey = '';
/* the Section picture (current layer) as a texture: columns = range, rows = depth, cells below the seabed transparent */
/* v79: a section picture (current layer) as an image: columns = range, rows = depth, cells below the seabed transparent. C: { field, env }, R: analyse(). */
function secLayerImage(C, R) {
  const k = state.view.layer, F = C.field, D = layerData(C, R), L = LAYERS[k], sc = (L && L.scale) || 1, nr = F.nr, nz = F.nz, c = document.createElement('canvas'); c.width = nr; c.height = nz;
  const g = c.getContext('2d'), im = g.createImageData(nr, nz);
  for (let j = 0; j < nr; j++) { const bz = C.env.bottomDepth((j + 0.5) * F.dr); for (let i = 0; i < nz; i++) { const o = (i * nr + j) * 4, v = D[i * nr + j]; if ((i + 0.5) * F.dz > bz || !Number.isFinite(v)) continue; const col = layerColor(k, v * sc); im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 255; } }
  g.putImageData(im, 0, 0); return c;
}
// ---------------- v79 cross-sections on every bearing ----------------
/* v83: a small pool of workers (up to 4, one fewer than the processor cores) so several bearings are worked out at once */
const fanPool = [];
function fanRunners() { const k = Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1)); while (fanPool.length < k) fanPool.push(makeRunner()); return fanPool; }
const fanCancel = () => fanPool.forEach(r => r.cancel());
let fanCache = { sig: '', map: new Map() }, lastFan = null;
function fanSig() {
  const o = secSensor(), og = activeOceanGrid(state.area);
  return JSON.stringify([state.ocean, state.bathy, terrainKey(state.area.terrain), state.area.sizeM, state.area.lat0, state.area.lon0, featuresKey(state.area), og ? og.hash || 'og' : '', Math.round(o.x), Math.round(o.y), state.sonar, state.noise, state.target.depth, state.target.TS, state.target.radiated, state.det, state.reverb, state.view.nRays, state.view.maxAngle, state.view.rmax, state.view.shadowFloor, state.view.maxAngle, state.view.nRays, state.rangeDep, secF()]);
}
/** v83: display rays kept with each bearing, thinned to at most 300 points each: [{ pts Float32Array [r, z, ...] m, cls 0 direct / 1 surface / 2 bottom / 3 both, loss }] */
function fanThinRays(rays) {
  return (rays || []).map(r => { const n = r.pts.length / 2, k = Math.max(1, Math.ceil(n / 300)), out = []; for (let i = 0; i < n; i += k) out.push(r.pts[2 * i], r.pts[2 * i + 1]); if ((n - 1) % k) out.push(r.pts[2 * n - 2], r.pts[2 * n - 1]);
    return { pts: Float32Array.from(out), cls: (r.nSurf > 0 ? 1 : 0) + (r.nBot > 0 ? 2 : 0), loss: r.loss }; });
}
/** The Section on the given bearings round the sensor (draft resolution) with its display rays, each through its own seabed and water, several at once; cached by bearing. */
async function fanMany(brgs, onProgress = () => {}) {
  const sig = fanSig(); if (sig !== fanCache.sig) fanCache = { sig, map: new Map() };
  const o = secSensor(), T = state.area.terrain, uniform = T.type === 'flat' && !activeFeatures(state.area).length && !activeOceanGrid(state.area);
  const keyOf = b => (uniform ? 'U' : b), todo = [...new Set(brgs.map(keyOf))].filter(k => !fanCache.map.has(k)), base = JSON.stringify(jobParams(QUALITY.draft, true));
  let next = 0, done = 0;
  const one = async (R, k) => {
    const b = k === 'U' ? brgs[0] : k;
    const bathy = T.type === 'flat' ? { ...state.bathy, type: 'flat', depth: T.depth } : radialBathy(state.area, state.bathy, o.x, o.y, b, state.view.rmax);
    const rangeDep = !activeFeatures(state.area).length && !activeOceanGrid(state.area) ? state.rangeDep : radialWater(state.area, state.ocean, o.x, o.y, b, state.view.rmax);
    const res = await R.run({ ...JSON.parse(base), bathy, rangeDep });
    const env = buildEnvironment({ ...envArgs(), bathy, rangeDep }), Ra = analyse(res.field, state.sonar.depth, secF(), env);
    if (fanCache.sig === sig) fanCache.map.set(k, { field: res.field, env, R: Ra, far1: Ra.row.maxRange1, far2: Ra.row.maxRange2, rays: fanThinRays(res.rays) });
  };
  await Promise.all(fanRunners().map(async R => { while (next < todo.length) { const k = todo[next++]; await one(R, k); onProgress(++done, todo.length); } }));
  if (fanCache.sig !== sig) throw new Error('cancelled');
  return brgs.map(b => ({ ...fanCache.map.get(keyOf(b)), brg: b, note: uniform ? 'Flat seabed and one water column: the same on every bearing.' : '' }));
}
/** The Section on n bearings round the sensor (draft resolution), each through its own seabed and water. [{ brg, far1, far2 (m), img, note, field, env, R }] */
async function fanCompute(n, onProgress = () => {}) {
  const out = await fanMany(sfnBearings(secBearing(), n), onProgress);
  for (const e of out) e.img = secLayerImage({ field: e.field, env: e.env }, e.R);
  lastFan = out; return out;
}
const secFan = createSecFan({
  compute: fanCompute, cancel: fanCancel, bearing: () => secBearing(), rmax: () => state.view.rmax,
  setBearing: b => { state._secBearing = b; const t = secTarget(), o = secSensor(); if (t) { const pr = pairRangeBearing(state.area, o, t); if (Math.abs(((pr.bearing - b + 540) % 360) - 180) < 0.05) state._secBearing = null; } recompute(); if (plan && plan.roleUI) plan.roleUI(); },
  fmtRange: m => (m > 0 ? `${toDisp('underwater', m).toFixed(1)} ${unitLabel('underwater')}` : 'none'), layerLabel: () => (LAYERS[state.view.layer] || {}).label || state.view.layer,
  open3d: typeof createView3D === 'function' ? list => { v3Fan = list; window.__sonarTDA.open3d('scenario', { view: 'oblique', from: 'section' }); } : null,
});
window.__sonarTDA.secFan = secFan; window.__sonarTDA.fanCompute = fanCompute;
/* v86 Diagnostic data (Section Export menu; the user's idea after the 2-way SE line had to be found from screenshots): one JSON file with the
   scenario as saved (imported water / seabed included), the Section's inputs as the engine saw them (seabed and water along the bearing), the
   computed numbers (TL / beam TL fields thinned to <= 260 x 140, every per-range result at the target depth, reverberation by component, the
   sound-speed diagnostics), the checks and notes shown, the 3D view state and recent page errors. Numbers are rounded to 0.1. */
const diagErrors = []; window.addEventListener('error', e => { diagErrors.push({ t: new Date().toISOString(), msg: String(e.message || e).slice(0, 300), at: `${e.filename || ''}:${e.lineno || ''}` }); if (diagErrors.length > 20) diagErrors.shift(); });
window.addEventListener('unhandledrejection', e => { diagErrors.push({ t: new Date().toISOString(), msg: String(e.reason && e.reason.message || e.reason).slice(0, 300) }); if (diagErrors.length > 20) diagErrors.shift(); });
function secDiagData() {
  const r1 = x => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null), arr = A => (A ? Array.from(A, r1) : null), F = cache.field;
  const thin = (A, nr, nz, mr = 260, mz = 140) => { if (!A) return null; const sr = Math.max(1, Math.ceil(nr / mr)), sz = Math.max(1, Math.ceil(nz / mz)), rows = []; for (let i = 0; i < nz; i += sz) { const row = []; for (let j = 0; j < nr; j += sr) row.push(r1(A[i * nr + j])); rows.push(row); } return { stepR: sr, stepZ: sz, rows }; };
  let res = null; try { res = F && cache.env ? analyse() : null; } catch (e) { res = { error: String(e.message || e) }; }
  const row = res && res.row ? Object.fromEntries(Object.entries(res.row).map(([k, v]) => [k, ArrayBuffer.isView(v) ? arr(v) : Array.isArray(v) ? v.slice(0, 2000) : v])) : null;
  const rd = secRangeDep(), bt = secBathy(), env = cache.env, o = secSensor();
  let scenario = null; try { scenario = JSON.parse(window.__sonarTDA.serialize()); } catch (e) { scenario = { error: String(e.message || e) }; }
  return {
    kind: 'sonar-tda-diagnostic', format: 1, app: BRAND.version, build: APP_FULL ? 'full' : 'section', generated: new Date().toISOString(), view: viewMode, userAgent: navigator.userAgent,
    section: { bearingDeg: r1(secBearing()), sensor: { x: Math.round(o.x), y: Math.round(o.y), depth: state.sonar.depth }, target: { ...state.target }, fHz: cache.fHz ?? secF(), quality: state.view.quality, rmaxM: state.view.rmax, layer: state.view.layer, sig: cache.sig, stage: cache.stage, ms: Math.round(cache.ms || 0) },
    inputs: {
      bathy: bt ? { ...bt, profile: bt.profile ? Array.from(bt.profile, r1) : undefined } : null,
      seabedAlongM: env ? Array.from({ length: Math.min(800, Math.ceil(state.view.rmax / 100) + 1) }, (_, k) => r1(env.bottomDepth(k * state.view.rmax / Math.min(799, Math.ceil(state.view.rmax / 100))))) : null,
      water: rd ? { mode: rd.mode, step: rd.step, rows: rd.w ? rd.w.length : 0, profiles: (rd.fars || []).slice(0, 80).map(f => (f.nodes ? f.nodes.map(n => [r1(n.z), r1(n.T), r1(n.S)]) : { parametric: true })) } : { single: state.ocean },
      soundSpeedAtSensor: env ? Array.from({ length: 120 }, (_, k) => { const z = k * env.maxDepth / 119; return [r1(z), r1(env.cAt(z))]; }) : null,
      diagnostics: cache.diag || null,
    },
    results: F ? {
      grid: { nr: F.nr, nz: F.nz, dr: r1(F.dr), dz: r1(F.dz) },
      TL: thin(F.TL, F.nr, F.nz), TLbeam: thin(F.TLb, F.nr, F.nz),
      atTargetDepth: row, reverbRel: F.rev ? { note: 'relative to source level 0 dB', RL: arr(F.rev.RL), surface: arr(F.rev.RLs), bottom: arr(F.rev.RLb), volume: arr(F.rev.RLv) } : res && res.rev ? { RL: arr(res.rev.RL), surface: arr(res.rev.RLs), bottom: arr(res.rev.RLb), volume: arr(res.rev.RLv) } : null,
      fom: res ? { passive: r1(res.fom1), active: r1(res.fom2) } : null, noise: res && res.nl ? res.nl : null,
      raysShown: cache.rays ? cache.rays.length : 0,
    } : null,
    shown: { checks: (() => { try { return sfxChecksNow(); } catch { return null; } })(), assumptions: (() => { try { return sfxAssumeText(); } catch { return null; } })(), footer: (() => { try { return sfxLastFooter.slice(); } catch { return null; } })(), status: $('status').textContent },
    view3d: (() => { try { return view3d ? view3d.info() : null; } catch { return null; } })(),
    errors: diagErrors.slice(),
    scenario,
  };
}
async function secDiagnostic() {
  try { const d = secDiagData(), txt = JSON.stringify(d), name = `sonar-tda-diagnostic-${BRAND.version}-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.json`;
    await saveGeneratedFile(name, new Blob([txt], { type: 'application/json' }), 'application/json'); setStatus(`Diagnostic data saved (${(txt.length / 1024).toFixed(0)} KB): send it with a picture when something looks wrong`, false); }
  catch (e) { setStatus('Diagnostic data: ' + e.message, false); }
}
window.__sonarTDA.diagData = () => secDiagData();
/** Diagnostics: the main Section's field (TL, dB) and its grid, or null. */
window.__sonarTDA.secField = () => (cache.field ? { nr: cache.field.nr, nz: cache.field.nz, dr: cache.field.dr, dz: cache.field.dz, TL: Array.from(cache.field.TL), sig: cache.sig } : null);
/** v83: ray paths on several bearings round the sensor (each through its own seabed and water): [{ brg, rays [{ angleDeg, pts (range, depth pairs) m, nSurf, nBot, loss }], bottom [m per 200 m] }] */
window.__sonarTDA.fanRays = async (brgs, nRays = 40) => {
  const o = secSensor(), T = state.area.terrain, R = fanRunners()[0], out = [];
  for (const b of brgs) {
    const bathy = T.type === 'flat' ? { ...state.bathy, type: 'flat', depth: T.depth } : radialBathy(state.area, state.bathy, o.x, o.y, b, state.view.rmax);
    const rangeDep = !activeFeatures(state.area).length && !activeOceanGrid(state.area) ? state.rangeDep : radialWater(state.area, state.ocean, o.x, o.y, b, state.view.rmax);
    const res = await R.run({ ...jobParams(QUALITY.draft, true), bathy, rangeDep, nRays }), env = buildEnvironment({ ...envArgs(), bathy, rangeDep });
    out.push({ brg: b, rays: (res.rays || []).map(r => ({ angleDeg: r.angleDeg, pts: Array.from(r.pts), nSurf: r.nSurf, nBot: r.nBot, loss: r.loss })), bottom: Array.from({ length: Math.ceil(state.view.rmax / 200) + 1 }, (_, k) => env.bottomDepth(k * 200)) });
  }
  return out;
};
{ const b = $('secFanBtn'); if (b) b.addEventListener('click', () => secFan.open()); }
{ const b = $('sec3d'); if (b && typeof createView3D !== 'function') b.hidden = true; }
let v3Fan = null;
/* v83: the cutaway block: the Section on 8, then 16, then 32 bearings, drawn in the 3D view as a solid block round the sensor with a wedge cut out
   (lid = the current layer at one depth all round, cut faces = Sections, outer wall = the layer at the last range; sim/scene3d.js, ui/view3d.js) */
let v3Vol = null, v3VolBusy = false, v3VolTok = 0, v3VolStatus = '', v3VolSeq = 0;
/* v86: each bearing's Section is worked out to ITS deepest water, so the depth grids differ (0.7 m towards a 100 m coast, 30 m out to sea).
   The volume takes one common grid: as fine as the finest bearing, at most 600 rows, down to the deepest bearing; each bearing is copied in by
   depth (empty below its own grid). Using the first bearing's grid for all stretched shallow bearings about 40 times (user: "the 3D view doesn't
   like to work in depths less than about 100 m"). */
function v3CommonGrid(list) {
  const zmax = Math.max(...list.map(e => e.field.nz * e.field.dz)), dz = Math.max(Math.min(...list.map(e => e.field.dz)), zmax / 600), nz = Math.ceil(zmax / dz);
  return { nz, dz, resample: (A, F) => { const nr = F.nr, out = new Float32Array(nz * nr).fill(NaN); for (let i = 0; i < nz; i++) { const src = Math.floor((i + 0.5) * dz / F.dz); if (src >= F.nz) break; out.set(A.subarray(src * nr, src * nr + nr), i * nr); } return out; } };
}
function v3VolumeFrom(list, refined = false) {
  const e0 = list[0], F = e0.field, k = state.view.layer, L = LAYERS[k], sc = (L && L.scale) || 1, G = v3CommonGrid(list);
  return { o: { ...secSensor() }, brgs: list.map(e => e.brg), nr: F.nr, nz: G.nz, dr: F.dr, dz: G.dz, zmax: G.nz * G.dz, sig: fanCache.sig, layer: k, refined,
    fields: { lay: list.map(e => G.resample(layerData({ field: e.field, env: e.env }, e.R), e.field)) }, rays: list.map(e => e.rays || null),
    bottom: list.map(e => Float32Array.from({ length: F.nr }, (_, j) => e.env.bottomDepth((j + 0.5) * F.dr))),
    colour: v => (Number.isFinite(v) ? layerColor(k, v * sc) : null), sliceDepth: Math.round(state.target.depth || 100), key: 'vol' + (++v3VolSeq),
    label: `Cutaway block: ${(L && L.label) || k} from ${list.length} bearings (lid = that depth all round, cut faces = Sections)` };
}
/* v86: the two cut faces at the Section's own quality (the user asked for the full calculation there; the lid and wall stay draft: they are
   blended between 32 bearings). Asked for by the 3D view for the faces it shows; worked out half a second after the wedge stops moving, one
   bearing at a time on its own worker, kept per bearing until the scenario changes. */
const v3FaceRunner = makeRunner();
let v3Full = { sig: '', map: new Map(), want: [], wantKey: '', busy: false, timer: 0, status: '' };
const v3FullKey = b => (Math.round(b * 1000) / 1000).toFixed(3);
function v3FaceWant(brgs) {
  if (state.view.quality === 'draft') return;
  const sig = fanSig() + '|' + state.view.quality; if (v3Full.sig !== sig) { clearTimeout(v3Full.timer); v3Full = { sig, map: new Map(), want: [], wantKey: '', busy: false, timer: 0, status: '' }; }
  const need = brgs.filter(b => !v3Full.map.has(v3FullKey(b))), key = need.map(v3FullKey).join(',');
  if (!need.length || key === v3Full.wantKey) return;
  v3Full.want = need; v3Full.wantKey = key; clearTimeout(v3Full.timer); v3Full.timer = setTimeout(v3FaceRun, 450);
}
async function v3FaceRun() {
  if (v3Full.busy) { v3Full.again = true; return; }
  const Vf = v3Full, sig = Vf.sig, o = secSensor(), T = state.area.terrain, q = QUALITY[state.view.quality] || QUALITY.standard; Vf.busy = true;
  try {
    while (Vf.want.length && v3Full === Vf) {
      const b = Vf.want.shift(), kk = v3FullKey(b); if (Vf.map.has(kk)) continue;
      Vf.status = `cut faces: working out the ${state.view.quality} Section on ${String(Math.round(b) % 360).padStart(3, '0')}°…`; if (view3d) view3d.refresh();
      const bathy = T.type === 'flat' ? { ...state.bathy, type: 'flat', depth: T.depth } : radialBathy(state.area, state.bathy, o.x, o.y, b, state.view.rmax);
      const rangeDep = !activeFeatures(state.area).length && !activeOceanGrid(state.area) ? state.rangeDep : radialWater(state.area, state.ocean, o.x, o.y, b, state.view.rmax);
      let res; try { res = await v3FaceRunner.run({ ...jobParams(q, false), bathy, rangeDep }); } catch { break; }
      if (v3Full !== Vf || fanSig() + '|' + state.view.quality !== sig) break;
      const env = buildEnvironment({ ...envArgs(), bathy, rangeDep }), Ra = analyse(res.field, state.sonar.depth, secF(), env);
      Vf.map.set(kk, { field: res.field, env, R: Ra, lays: {}, bottom: Float32Array.from({ length: res.field.nr }, (_, j) => env.bottomDepth((j + 0.5) * res.field.dr)) });
      if (view3d) view3d.refresh();
    }
  } finally { Vf.busy = false; Vf.status = ''; Vf.wantKey = ''; if (view3d) view3d.refresh(); if (Vf.again && v3Full === Vf) { Vf.again = false; v3FaceRun(); } }
}
/** A cut face at full quality for bearing b in the current layer: { nr, nz, dr, dz, lay, bottom, quality } or null (not worked out yet / draft quality). */
function v3FaceFull(b) {
  if (state.view.quality === 'draft' || v3Full.sig !== fanSig() + '|' + state.view.quality) return null;
  const e = v3Full.map.get(v3FullKey(b)); if (!e) return null; const k = state.view.layer;
  if (!e.lays[k]) e.lays[k] = layerData({ field: e.field, env: e.env }, e.R);
  return { nr: e.field.nr, nz: e.field.nz, dr: e.field.dr, dz: e.field.dz, lay: e.lays[k], bottom: e.bottom, quality: state.view.quality };
}
async function v3VolumeRun() {
  if (v3VolBusy) return; v3VolBusy = true; const tok = ++v3VolTok, b0 = secBearing();
  try {
    for (const n of [8, 16, 32]) {
      v3VolStatus = `working out ${n} bearings…`; if (view3d) view3d.refresh();
      const list = await fanMany(sfnBearings(b0, n), (k, m) => { if (tok === v3VolTok) { v3VolStatus = `working out bearing ${k} of ${m} (${n} round)…`; if (view3d) view3d.refresh(); } });
      if (tok !== v3VolTok) return;
      v3Vol = v3VolumeFrom(list, n === 32); if (view3d) view3d.refresh();
    }
    v3VolStatus = '';
  } catch (e) { v3VolStatus = e && e.message === 'cancelled' ? 'stopped: the scenario changed' : 'could not work out the volume: ' + (e.message || e); }
  finally { if (tok === v3VolTok) v3VolBusy = false; if (view3d) view3d.refresh(); }
}
function v3VolumeSpec() {
  if (!v3Vol) return null;
  const sig = fanSig(); if (v3Vol.sig !== sig) return null;
  if (v3Vol.layer !== state.view.layer) { const list = v3Vol.brgs.map(b => ({ ...(fanCache.map.get(b) || fanCache.map.get('U') || {}), brg: b })); if (list.every(e => e.field)) v3Vol = v3VolumeFrom(list, v3Vol.refined); }
  return { ...v3Vol, busy: v3VolBusy, status: v3VolStatus ? 'Cutaway: ' + v3VolStatus : v3Full.status, faceFull: v3FaceFull, faceWant: v3FaceWant, quality: state.view.quality };
}
function v3CurtainImage() {
  if (!cache.field || !cache.env || !result) return null;
  const k = state.view.layer, key = [cache.sig, k, cache.stage, state.det.threshold].join('|');
  if (key === v3CurKey && v3CurImg) return v3CurImg;
  const F = cache.field, D = layerData(), L = LAYERS[k], sc = (L && L.scale) || 1, nr = F.nr, nz = F.nz, c = document.createElement('canvas'); c.width = nr; c.height = nz;
  const g = c.getContext('2d'), im = g.createImageData(nr, nz);
  for (let j = 0; j < nr; j++) { const bz = cache.env.bottomDepth((j + 0.5) * F.dr); for (let i = 0; i < nz; i++) { const o = (i * nr + j) * 4, v = D[i * nr + j]; if ((i + 0.5) * F.dz > bz || !Number.isFinite(v)) continue; const col = layerColor(k, v * sc); im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 255; } }
  g.putImageData(im, 0, 0); v3CurImg = c; v3CurKey = key; return c;
}
function v3ScenarioSpec() {
  const A = state.area, h = A.sizeM / 2, o = secSensor(), t = secTarget(), units = [], lines = [];
  for (const p of state.platforms) {
    units.push({ id: p.id, name: p.name, x: p.x, y: p.y, z: p.z || 0, side: V3_SIDE_OF(p.side), kind: p.kind, note: p.id === state.sensorId ? 'Section sensor' : t && p.id === t.id ? 'Section target' : '' });
    if (p.waypoints && p.waypoints.length) { const c = V3_SIDE_OF(p.side) === 'red' ? [1, 0.45, 0.4, 0.8] : [0.5, 0.75, 1, 0.8]; lines.push({ pts: [[p.x, p.y, 0], ...p.waypoints.map(w => [w.x, w.y, 0])], rgba: c }); }
  }
  const img = v3CurtainImage(), F = cache.field, brg = secBearing();
  const curtain = img && o ? { o: { x: o.x, y: o.y }, brg, rmax: F.nr * F.dr, zmax: F.nz * F.dz, img, key: v3CurKey + '|' + Math.round(o.x) + ',' + Math.round(o.y) + ',' + brg.toFixed(1), label: `Section: ${(LAYERS[state.view.layer] || {}).label || state.view.layer} along ${Math.round(brg)}°` } : null;
  if (curtain && state.view.showRays && cache.rays) {
    const b = brg * Math.PI / 180, sx = Math.sin(b), sy = Math.cos(b);
    for (const ray of cache.rays.filter((r, i) => i % 2 === 0).slice(0, 30)) { const pts = []; for (let k = 0; k < ray.pts.length; k += 6) pts.push([o.x + sx * ray.pts[k], o.y + sy * ray.pts[k], ray.pts[k + 1]]); if (pts.length > 1) lines.push({ pts, rgba: [1, 1, 1, 0.12], curtainRay: true }); }
  }
  /* v79: the fan of sections from "Every bearing", when it was shown in 3D and still matches the scene */
  const curtains = v3Fan && fanCache.sig === fanSig() && o ? v3Fan.map(e => ({ o: { x: o.x, y: o.y }, brg: e.brg, rmax: e.field.nr * e.field.dr, zmax: e.field.nz * e.field.dz, img: e.img, key: 'fan' + e.brg + '|' + fanCache.sig.length + '|' + state.view.layer, label: '' })) : [];
  const cv = plan && plan.cover3d ? plan.cover3d() : null;
  const sheet = cv && cv.img ? { d: cv.d, img: cv.img, key: 'cov' + cv.d, label: `Coverage at ${cv.d} m${cv.fresh ? '' : ' (out of date)'}` } : null;
  return { title: v3FromSection || typeof SONAR_BUILD_TARGET !== 'undefined' ? '3D · Section' : '3D · Scenario', key: terrainKey(A.terrain) + '|' + A.sizeM, bounds: { x0: -h, y0: -h, x1: h, y1: h }, depthAt: (x, y) => terrainDepth(A, x, y), land: (x, y) => terrainIsLand(A, x, y),
    units, lines, rings: [], buoys: [], torps: [], curtain, curtains, fanLabel: curtains.length ? `${curtains.length} sections round the sensor (Every bearing)` : '', sheet, focus: o ? { x: o.x, y: o.y, z: o.z || 0, brg } : null, live: false,
    volume: o ? v3VolumeSpec() : null, volumeAction: o ? () => { v3VolumeRun(); } : null, volumeBusy: v3VolBusy, volumeStatus: v3VolStatus ? 'Cutaway: ' + v3VolStatus : v3Full.status };
}
function v3EngageSpec() {
  const d = eng && eng.view3d ? eng.view3d() : null; if (!d) return null;
  const A = d.area, f = d.frame, units = [], lines = [];
  for (const p of f.platforms) {
    if (p.side === 'red' && !d.truth) continue;
    units.push({ id: p.id, name: p.name, x: p.x, y: p.y, z: p.kind === 'helicopter' && p.dipM ? 0 : p.z || 0, side: V3_SIDE_OF(p.side), kind: p.kind, alive: p.alive, note: p.state || '' });
    const tr = d.trail(p.id, 20); if (tr.length > 1) lines.push({ pts: tr.map(q => [q[0], q[1], Math.max(0, q[2])]), rgba: p.side === 'red' ? [1, 0.45, 0.4, 0.55] : [0.5, 0.75, 1, 0.55] });
    if (p.kind === 'helicopter' && p.dipM) lines.push({ pts: [[p.x, p.y, 0], [p.x, p.y, p.dipM]], rgba: [1, 0.82, 0.4, 0.9] });
  }
  for (const c of f.blue || []) units.push({ id: 'c' + c.id, name: `Contact ${c.id}${c.label ? ' ' + c.label : ''}`, x: c.x, y: c.y, z: Number.isFinite(c.depthEst) ? c.depthEst : 0, side: 'other', kind: 'contact', note: '' });
  const b = d.box;
  return { title: '3D · Engagement', key: 'eng|' + terrainKey(A.terrain) + '|' + A.sizeM + '|' + [b.x0, b.y0, b.x1, b.y1].map(Math.round).join(), bounds: b, depthAt: (x, y) => terrainDepth(A, x, y), land: (x, y) => terrainIsLand(A, x, y),
    units, lines, rings: [], buoys: f.buoys.map(q => ({ x: q.x, y: q.y, name: `Sonobuoy ${q.type || ''}`.trim() })), torps: f.torps.map(q => ({ x: q.x, y: q.y, z: q.z, side: q.side })), curtain: null, sheet: null,
    focus: null, clock: d.clock + (d.truth ? '' : ' · submarine hidden (Show truth to see it)'), live: true };
}
const view3d = typeof createView3D === 'function' ? createView3D({ $, cssv, saveFile: (n, d, m) => saveGeneratedFile(n, d, m) }) : null;
window.__sonarTDA.view3d = view3d;
let v3FromSection = false;
window.__sonarTDA.open3d = (which, opts) => { if (!view3d) return false; v3FromSection = !!(opts && opts.from === 'section'); view3d.open(which === 'engage' ? v3EngageSpec : v3ScenarioSpec, opts || {}); return true; };
document.addEventListener('click', e => { const b = e.target && e.target.closest ? e.target.closest('#pv3d,#eng3d,#sec3d') : null; if (b) window.__sonarTDA.open3d(b.id === 'eng3d' ? 'engage' : 'scenario', b.id === 'sec3d' ? { view: 'oblique', from: 'section' } : undefined); });
{ const b = $('mnBtn'); if (b) { b.setAttribute('aria-haspopup', 'dialog'); b.addEventListener('click', () => window.__sonarTDA.manual.open()); } }

