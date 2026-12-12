// Plan-view workspace (2.5-D): chart of the area with platforms, seabed shading, range rings and a PD/TL overlay computed from a fan of radials.
import { toDisp, unitLabel } from '../common/units.js';
import { noiseLevels } from '../physics/detection.js';
import { computeFieldJob } from '../physics/job.js';
import { LOAD_FIELDS, loadFieldsFor, cleanLoadout, cleanBasing, heloDecks } from '../sim/loadout.js';
import { efsDefaultLoad } from '../sim/engageFromScenario.js';
import { terrainDepth, terrainIsLand, pairRangeBearing, latLonOf, localOf, NM_M, FT_M, MAX_PLATFORMS, newPlatform, canRemove, canAdd, withKind, platformProblems, moveUnit } from '../sim/area.js';
import { recordTrails, fmtClock, freshClock } from '../sim/clock.js';
import { saveGeneratedFile } from './save.js';
import { stepPlatformsDynamic, stepDynamics, speedAdjustedConfig, PLATFORM_CLASSES, DYN_KN, turnRadiusM } from '../sim/dynamics.js';
import { computeFanProgressive, computeRadial, envHash, RadialCache } from '../sim/radials.js';
import { sampleContact, summariseSeries, seriesFor, csvOf } from '../sim/detlog.js';
import { coverageMap, rebandMap, boxStats, combineOverTime, rankPlacements, candidateGrid, COVER_DEFAULTS, RED, YELLOW, GREEN, NOGO } from '../sim/coverage.js';
import { adviseManoeuvre } from '../sim/tma.js';
import { drawMeasurements, newStore, feedTracks } from '../sim/trackfeed.js';
import { launchFrom, stepTorpedoes, MAX_TORPEDOES, isHostileTarget, SEEKER_SONAR, SEEKER_LIMITS, SEEKER_DEFAULT, cleanSeeker, SEEKER_CURVE_RMAX, SEEKER_CURVE_DR, curveHalfRange } from '../sim/torpfield.js';
import { curveSpec, buildCurve } from '../sim/seekercurve.js';
import { applyEvasion, cleanEvasion } from '../sim/evasion.js';
import { runLab, summariseRuns, defaultLab, LAB_LIMITS, SWEEP_PARAMS, sweepValues, labVariant, labWithEvasion, labRankCompare, labCleanCompare, labCompareDefault, LAB_COMPARE_MAX } from '../sim/labrun.js';
import { deployDecoy, decoyActive, evasionOrder, cleanDecoy, DECOY_DEFAULTS } from '../sim/countermeasure.js';
import { layPattern, BUOY_PATTERNS, MAX_BUOYS } from '../sim/buoys.js';
import { BFD_PURPOSES, bfdLookup, bfdRanges, bfdRuleSpacing, bfdSweep, bfdDropPlan, bfdDropWords, bfdGeoFromBox, bfdGeoAbout, bfdLayout } from '../sim/buoyfield.js';
import { laneUnits, cleanLane } from '../sim/traffic.js';
import { pairList, sensorList, sonarFromPreset, cleanSonar, SONAR_LIMITS, userSide, SENSOR_PRESET_FOR_KIND, unitSonars, sonarSelOf, useUnitSonar, addUnitSonar, removeUnitSonar, sonarName, syncUnitSonars, UNIT_MAX_SONARS } from '../sim/sensors.js';
import { contactList } from '../sim/detlog.js';
import { SONAR_PRESETS } from '../physics/presets.js';
import { planField } from '../sim/planfield.js';
import { terrainKey } from '../sim/terraingrid.js';
import { makeWorkerPool } from '../sim/pool.js';
import { fitCanvas, layerColor, LAYERS } from './draw.js';
import { createOceanMap } from './oceanmap.js';
import { createWorldMap, wmParse, wmFmt } from './worldmap.js';
import { createNcImport } from './ncimport.js';
import { createPlanner2UI } from './planner2.js';
import { drawMilSymbol, drawMilLegend, milsymAffil, milsymCode, milsymDim, milsymSize } from './milsym.js';

// HTML-escape any text placed with innerHTML (platform names and ids come from user scenario files: review 2026-11-19 found script injection).
const htmlEsc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Two modes share this map: 'scenario' (build the situation: units, sensors, ocean, coverage, weapons, clock) and 'planner' (the fleet force planner's
// own clean layer set: mission geometry, forces, threat region and results). No unit is special: the SENSOR UNIT (state.sensorId) carries the sonar of
// the coverage overlay and the Section view, the TARGET UNIT (state.targetId, may be null) is where the Section looks. onRoles(kind, id) asks the app
// to change them ('sensor', 'target', or 'units' after a delete/reorder); onSonarEdited() tells it the sensor unit's sonar was edited here.
const PLN_AREA_COL = { exercise: '#c81e3c', danger: '#dc5a00', submarine: '#781ea0', restricted: '#a01414', other: '#3c3c3c' };
export function createPlanView({ state, $, makeConfig, makePd, cssv, onStatus, onOpenSection, onRoles, onSonarEdited, onView, onEnvImported }) {
  const P = { mode: 'scenario', recQ: [], active: false, token: 0, cache: new RadialCache(), pool: null, fan: null, field: null, timer: null, sel: 0, drag: null, layout: null, img: null, info: null, ms: 0 };
  const nW = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 3) - 1));
  const pool = () => P.pool || (P.pool = makeWorkerPool(() => { const url = URL.createObjectURL(new Blob([document.getElementById('worker-src').textContent], { type: 'text/javascript' })); return new Worker(url); }, nW, computeFieldJob));
  const own = () => state.platforms.find(p => p.id === state.sensorId) || state.platforms[0], tgt = () => (state.targetId ? state.platforms.find(p => p.id === state.targetId) || null : null);
  const side = () => userSide(state.platforms, state.sensorId), plnOn = () => P.mode === 'planner';
  const surf = m => toDisp('surface', m).toFixed(1) + ' ' + unitLabel('surface');
  const under = m => toDisp('underwater', m).toFixed(1) + ' ' + unitLabel('underwater');

  function fanCfg() {
    return { area: state.area, platform: own(), ocean: state.ocean, bathyBase: state.bathy, rangeDep: state.rangeDep, sonar: { depth: state.sonar.depth, f: state.sonar.f, beamV: state.sonar.beamV, tilt: state.sonar.tilt },
      windMS: state.noise.wind, rmax: state.view.rmax, nRadials: state.view.planN, shadowFloor: state.view.shadowFloor, reverb: state.reverb };
  }
  function buildField() {
    if (!P.fan) return;
    const t0 = performance.now(), dcfg = makeConfig(), pd = makePd(), nl = noiseLevels(dcfg);
    P.field = planField(P.fan, { zt: state.target.depth, area: state.area, platform: P.origin || own(), rmax: state.view.rmax, cfg: dcfg, pdCurve: pd, nl, n: 101, threshold: state.det.threshold / 100 });
    P.img = null; P.fieldMs = performance.now() - t0;
  }
  async function recompute() {
    if (!P.active) return;
    const my = ++P.token, t0 = performance.now(), T = tgt(); if (T && T.kind === 'submarine') T.z = state.target.depth; P.computing = true;
    const cfg0 = fanCfg(); cfg0.platform = { x: own().x, y: own().y };                    // the fan is anchored at the own-ship position it was computed for
    onStatus(`Plan: computing ${state.view.planN} radials…`, true);
    const stages = state.view.quality === 'draft' ? ['draft'] : ['draft', state.view.quality === 'fine' ? 'fine' : 'standard'];
    
    try {
      await computeFanProgressive(cfg0, { run: pool().run, cache: P.cache, maxInFlight: nW, isCancelled: () => my !== P.token }, stages, fan => {
        
        if (my !== P.token) return;
        P.fan = fan; P.origin = cfg0.platform; buildField(); P.ms = performance.now() - t0; draw();
        onStatus(`Plan: ${fan.quality}${fan.uniform ? ', one radial (area uniform)' : ', ' + fan.radials.length + ' radials'} · ${fan.computed} computed, ${fan.cached} cached · ${(P.ms / 1000).toFixed(1)} s`, fan.quality !== stages[stages.length - 1]);
      });
    } catch (e) { console.error('plan recompute failed:', e && e.message, e && e.stack); if (e.message !== 'cancelled') onStatus('Plan compute error: ' + e.message, false); }
    finally { if (my === P.token) P.computing = false; }
  }
  const schedule = () => { if (!P.active) return; clearTimeout(P.timer); P.timer = setTimeout(recompute, 120); };

  // ---------- force coverage (briefing map) ----------
  P.cov = { res: null, sig: '', img: null, token: 0, busy: false, done: 0, total: 0 }; P.covCache = new RadialCache();
  const fullRect = L => toPx(L, -L.half, L.half);
  const COVER_RGB = [[214, 64, 64, 150], [238, 196, 40, 170], [52, 168, 84, 170], [20, 20, 20, 150]], COVER_NAME = ['Not detectable', 'Possible', 'Probable'];
  const covParams = () => { const g = id => +$(id).value, lo = Math.min(97, Math.max(1, g('cvLo') || 10)) / 100, hi = Math.min(99, Math.max(lo * 100 + 1, g('cvHi') || 50)) / 100; return { mode: $('cvMode').value, lo, hi }; };
  const coverSensors = (plats = state.platforms) => sensorList(plats, state.sensorId).filter(s => s.unitId === state.sensorId || s.platform.side === userSide(plats, state.sensorId));
  const coverSig = () => JSON.stringify([envHash(fanCfg()), terrainKey(state.area.terrain), state.area.sizeM, { ...state.target, marker: null }, state.noise, state.det, state.reverb, state.view.rmax, covParams().mode, +$('cvSpan').value, coverSensors().map(s => [s.id, Math.round(s.platform.x), Math.round(s.platform.y), s.sonar])]);
  function coverImage() {
    const R = P.cov.res; if (!R) return null; const n = R.n, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) im.data.set(COVER_RGB[R.band[(n - 1 - j) * n + i]], (j * n + i) * 4);
    g.putImageData(im, 0, 0); return c;
  }
  const pct = v => (v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0) + '%';
  function showTab(t) {
    if (t === 'pln') { if (onView) onView('planner'); else setMode('planner'); return; }
    P.allTabs = t === 'all'; if (t !== 'all') P.tab = t; if (om) { om.hideTip(); if (P.active) draw(); } document.querySelectorAll('#planTabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.t === t)));
    document.querySelectorAll('#planSide .tabpanel').forEach(d => { d.hidden = P.mode === 'planner' ? d.dataset.t !== 'pln' : d.dataset.t === 'pln' || (t !== 'all' && d.dataset.t !== t); }); pu2.onShow(); }
  // Scenario or Planner: the same map with a different layer set, toolbar and side panel (the app's top tabs call this through show(mode)).
  function setMode(m) {
    const prev = P.mode; P.mode = m === 'planner' ? 'planner' : 'scenario'; const v = $('planView'); if (v) v.classList.toggle('planner', P.mode === 'planner');
    if (P.mode === 'planner' && P.ready) { closeUnitMenu(); P.wpMode = false; P.boxMode = false; const c = C(); if (c.running) setRunning(false); }
    if (P.ready) showTab(P.allTabs ? 'all' : P.tab || 'plat'); if (prev !== P.mode) { const sd = $('planSide'); if (sd) { sd.scrollTop = 0; requestAnimationFrame(() => { sd.scrollTop = 0; }); } } if (prev !== P.mode && P.active) { P.img = null; draw(); }
  }
  function syncCoverUI() {
    const on = state.view.planLayer === 'cover' && !plnOn(); $('planCover').hidden = !on; $('planRank').hidden = !on; $('cvTabHint').hidden = on; if (!on) return;
    const C = P.cov, R = C.res; let t;
    $('cvHowL').hidden = +$('cvSpan').value === 0;
    if (C.busy) t = `Computing ${C.nT > 1 ? 'time ' + Math.min(C.tDone + 1, C.nT) + ' of ' + C.nT + ', ' : ''}sensor ${Math.min(C.done + 1, C.total)} of ${C.total}…`;
    else if (!R) t = 'Not computed yet.';
    else { const st = R.stats, bx = P.box && boxStats(R, P.box), stale = C.sig !== coverSig(); t = `Probable ${pct(st.green)} · possible ${pct(st.yellow)} · not detectable ${pct(st.red)} of the water where a ${state.target.depth} m target fits${st.nogoCells ? ` (${st.nogoCells} shallow cells excluded)` : ''}. ${R.sensors.length} sensor${R.sensors.length === 1 ? '' : 's'}.${bx ? ` Search box (${bx.areaNm2.toFixed(0)} nm²): probable ${pct(bx.green)}, possible ${pct(bx.yellow)}, not detectable ${pct(bx.red)}, average chance ${pct(bx.meanPd)}.` : ''}${stale ? ' OUT OF DATE: positions or settings changed, press Update coverage.' : ''}`; }
    $('cvBox').setAttribute('aria-pressed', String(!!P.boxMode)); $('cvBox').textContent = P.boxMode ? 'Drag on the map…' : 'Draw search box';
    $('cvStat').textContent = t;
  }
  // Time steps for the sweep: now, then 8 equal steps up to the chosen span (sensors move on their courses and speeds; targets are treated as stationary points).
  const sweepTimes = span => span > 0 ? Array.from({ length: 9 }, (_, k) => k * span / 8) : [0];
  async function computeCover() {
    const C = P.cov, my = ++C.token, sig = coverSig(), cp = covParams(), span = +$('cvSpan').value, times = sweepTimes(span); C.busy = true; C.done = 0; C.tDone = 0; C.nT = times.length; C.total = coverSensors().length; syncCoverUI();
    try {
      const maps = [];
      for (const t of times) {
        const plats = t > 0 ? stepPlatformsDynamic(state.platforms, t, state.area).platforms : state.platforms, sensors = coverSensors(plats); C.done = 0; C.total = sensors.length;
        const res = await coverageMap(sensors.map(s => ({ id: s.id, name: s.name, platform: { x: s.platform.x, y: s.platform.y }, sonar: s.sonar })), { area: state.area, ocean: state.ocean, bathyBase: state.bathy, rangeDep: state.rangeDep, reverb: state.reverb, windMS: state.noise.wind,
          rmax: state.view.rmax, zt: state.target.depth, nRadials: 24, shadowFloor: state.view.shadowFloor, detCfg: makeConfig, pdOf: makePd, run: pool().run, cache: P.covCache, maxInFlight: nW, mode: cp.mode, possible: cp.lo, probable: cp.hi, n: 241,
          isCancelled: () => my !== C.token, onProgress: (d, tt) => { if (my === C.token) { C.done = d; syncCoverUI(); } } });
        if (my !== C.token || res.cancelled) return; maps.push(res); C.tDone++;
      }
      C.maps = maps; C.span = span; C.res = maps.length > 1 ? combineOverTime(maps, $('cvHow').value) : maps[0]; C.sig = sig; C.img = null; C.mode = cp.mode;
    } catch (e) { if (my === C.token) onStatus('Coverage error: ' + e.message, false); console.error(e); }
    finally { if (my === C.token) { C.busy = false; syncCoverUI(); draw(); } }
  }
  function drawCoverLegend(ctx, L) {
    const R = P.cov.res, x = L.x0 + 8; let y = L.y0 + 8; const fg = cssv('--fg'), cp = covParams(), c = state._clock;
    const lines = [`Force detection coverage · ${{ either: 'passive or active', passive: 'passive', active: 'active' }[R ? R.mode : cp.mode]} · target ${state.target.depth} m · ${fmtClock(c ? c.t : 0)}${R && R.nTimes > 1 ? ` + next ${Math.round(P.cov.span / 60)} min, ${R.how === 'best' ? 'best single moment' : 'detected at some point'}` : ''}`];
    ctx.font = 'bold 12px ' + cssv('--body'); const tw = Math.max(ctx.measureText(lines[0]).width, 190) + 16, h = 20 + 3 * 18 + 6;
    ctx.fillStyle = cssv('--plotbg'); ctx.globalAlpha = 0.9; ctx.fillRect(x - 4, y - 4, tw, h); ctx.globalAlpha = 1; ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.fillText(lines[0], x + 2, y + 10); if (R && P.cov.sig !== coverSig()) { ctx.fillStyle = '#c0392b'; ctx.fillText('OUT OF DATE - press Update coverage', x + 2, y + 10 + 62 + 4); ctx.fillStyle = fg; } y += 22;
    ctx.font = '12px ' + cssv('--body');
    [[GREEN, `Probable  (${Math.round((R ? R.probable : cp.hi) * 100)}% or more)`], [YELLOW, `Possible  (${Math.round((R ? R.possible : cp.lo) * 100)}% to ${Math.round((R ? R.probable : cp.hi) * 100)}%)`], [RED, `Not detectable  (under ${Math.round((R ? R.possible : cp.lo) * 100)}%)`]].forEach(([b, t]) => {
      ctx.fillStyle = `rgb(${COVER_RGB[b][0]},${COVER_RGB[b][1]},${COVER_RGB[b][2]})`; ctx.fillRect(x + 2, y, 14, 12); ctx.fillStyle = fg; ctx.fillText(t + (R ? '   ' + pct(R.stats[['red', 'yellow', 'green'][b]]) : ''), x + 22, y + 11); y += 18;
    });
  }
  function drawBox(ctx, L) {
    const b = P.box; if (!b) return; const [ax, ay] = toPx(L, Math.min(b.x0, b.x1), Math.max(b.y0, b.y1)), [bx, by] = toPx(L, Math.max(b.x0, b.x1), Math.min(b.y0, b.y1));
    ctx.save(); ctx.strokeStyle = cssv('--fg'); ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.strokeRect(ax, ay, bx - ax, by - ay); ctx.setLineDash([]);
    const R = P.cov.res; if (R) { const s = boxStats(R, b), t = `Search box: ${pct(s.green)} probable · ${pct(s.yellow)} possible · ${pct(s.red)} not detectable`; ctx.font = 'bold 12px ' + cssv('--body'); const w = ctx.measureText(t).width + 10, ty = Math.min(L.y0 + L.side - 20, by + 4);
      ctx.fillStyle = cssv('--plotbg'); ctx.globalAlpha = 0.9; ctx.fillRect(ax, ty, w, 18); ctx.globalAlpha = 1; ctx.fillStyle = cssv('--fg'); ctx.textAlign = 'left'; ctx.fillText(t, ax + 5, ty + 13); }
    ctx.restore();
  }
  function savePicture() { const cv = $('plan'); cv.toBlob(b => { if (b) saveGeneratedFile('sonar-tda-coverage.png', b, 'image/png'); }, 'image/png'); }

  // ---------- placement ranking: where would one more sensor help most? ----------
  const RK_N = 61;                                                                  // coarse grid (2 nm cells on a 120 nm map): one candidate map each
  const nmTxt = m => (m / NM_M).toFixed(1);
  function drawRank(ctx, L) {
    const R = P.rank && P.rank.res; if (!R || R.sig !== coverSig()) return; ctx.save(); ctx.font = 'bold 12px ' + cssv('--body'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    R.top.forEach((q, i) => { const [x, y] = toPx(L, q.x, q.y); ctx.strokeStyle = cssv('--fg'); ctx.fillStyle = cssv('--plotbg'); ctx.globalAlpha = 0.92; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 11, 0, 7); ctx.fill(); ctx.globalAlpha = 1; ctx.stroke(); ctx.fillStyle = cssv('--fg'); ctx.fillText(String(i + 1), x, y + 1); });
    ctx.restore();
  }
  function rankOut() {
    const R = P.rank && P.rank.res, out = $('rkOut'); if (!R) return; const stale = R.sig !== coverSig();
    out.innerHTML = (stale ? '<b style="color:#c0392b">OUT OF DATE</b> - the force or the settings changed since this ranking. ' : '') + `Tried ${R.nCand} positions ${R.region ? 'inside the search box' : 'over the whole map'} with ${esc(R.label)} at ${R.depth} m, on a coarse ${RK_N}×${RK_N} grid (${(R.cellM / NM_M).toFixed(1)} nm cells). Now: probable ${pct(R.base.green)}, mean detection chance ${pct(R.base.meanPd)} of the area counted.<br>` +
      R.top.map((q, i) => `<b>${i + 1}.</b> E ${nmTxt(q.x)} nm, N ${nmTxt(q.y)} nm: probable ${pct(q.green)} (${q.greenGain >= 0 ? '+' : ''}${(q.greenGain * 100).toFixed(1)} points), mean chance ${q.meanGain >= 0 ? '+' : ''}${(q.meanGain * 100).toFixed(1)} points <button type="button" data-rk="${i}">Lay buoy here</button>`).join('<br>') +
      `<br><span>Each position is scored alone, on top of the present force (independent chances). Two buoys placed together will overlap, so rank again after laying one. Passive buoy presets only hear what the target radiates; changing the target or noise changes the answer.</span>`;
    out.querySelectorAll('button[data-rk]').forEach(b => b.addEventListener('click', () => layRanked(+b.dataset.rk)));
  }
  function layRanked(i) {
    const R = P.rank && P.rank.res, q = R && R.top[i]; if (!q) return; if (C().t > 0) { onStatus('Press Reset time before adding, removing or routing platforms.', false); return; } if (!canAdd(state.platforms)) { onStatus('The scenario is at its platform limit.', false); return; }
    const b = newPlatform(state.platforms, 'buoy'); Object.assign(b, { x: Math.round(q.x), y: Math.round(q.y), z: R.depth, side: side(), field: true, sonar: { ...R.sonar } }); b.name = 'Buoy ' + b.id.slice(1);
    state.platforms.push(b); P.sel = state.platforms.length - 1; syncClockUI(); draw(); drawDet(); rankOut(); syncCoverUI();
  }
  async function rankNow() {
    const K = P.rank = P.rank || { token: 0 }; if (K.busy) return; const my = ++K.token, out = $('rkOut');
    const preset = $('rkPreset').value === 'own' || SONAR_PRESETS[$('rkPreset').value] ? $('rkPreset').value : 'own', sonarOf = d => preset === 'own' ? { ...cleanSonar(state.sonar), depth: d } : { ...sonarFromPreset(preset), depth: d }, depth = Math.max(0, Math.min(6000, Math.round(+$('rkDepth').value) || 30)), g = Math.max(2, Math.min(7, Math.round(+$('rkGrid').value) || 5)), cp = covParams();
    K.busy = true; $('rkRun').disabled = true; $('rkStop').hidden = false; out.textContent = 'Working out the present coverage…';
    const sig = coverSig(), region = P.box ? { ...P.box } : null, cancelled = () => my !== K.token;
    const common = { area: state.area, ocean: state.ocean, bathyBase: state.bathy, rangeDep: state.rangeDep, reverb: state.reverb, windMS: state.noise.wind, rmax: state.view.rmax, zt: state.target.depth, nRadials: 24, shadowFloor: state.view.shadowFloor, detCfg: makeConfig, pdOf: makePd, run: pool().run, cache: P.covCache, maxInFlight: nW, mode: cp.mode, possible: cp.lo, probable: cp.hi, n: RK_N, isCancelled: cancelled };
    try {
      const base = await coverageMap(coverSensors().map(s => ({ id: s.id, name: s.name, platform: { x: s.platform.x, y: s.platform.y }, sonar: s.sonar })), common); if (base.cancelled) return;
      const sn = sonarOf(depth), spots = candidateGrid(state.area, region, g).filter(c => terrainDepth(state.area, c.x, c.y) > depth + 1), cands = [];
      if (!spots.length) { out.textContent = 'No candidate position has water deep enough for that sensor depth.'; return; }
      for (let k = 0; k < spots.length; k++) {
        out.textContent = `Trying position ${k + 1} of ${spots.length}…`; const r = await coverageMap([{ id: 'cand', name: 'candidate', platform: { x: spots[k].x, y: spots[k].y }, sonar: sn }], common); if (r.cancelled) return;
        cands.push({ x: spots[k].x, y: spots[k].y, pd: r.pd });
      }
      const ranked = rankPlacements(base, cands, region), cells = ranked.length ? ranked[0].validCells : 0, bs = (() => { let s = 0, gr = 0, m = 0; const xa = region ? Math.min(region.x0, region.x1) : -Infinity, xb = region ? Math.max(region.x0, region.x1) : Infinity, ya = region ? Math.min(region.y0, region.y1) : -Infinity, yb = region ? Math.max(region.y0, region.y1) : Infinity;
        for (let iy = 0; iy < base.n; iy++) { const y = -base.half + (iy + 0.5) * base.cell; if (y < ya || y > yb) continue; for (let ix = 0; ix < base.n; ix++) { const x = -base.half + (ix + 0.5) * base.cell; if (x < xa || x > xb) continue; const c = iy * base.n + ix; if (base.band[c] === NOGO) continue; m++; s += base.pd[c]; if (base.pd[c] >= base.probable) gr++; } } return { green: m ? gr / m : 0, meanPd: m ? s / m : 0 }; })();
      if (cancelled()) return; K.res = { top: ranked.slice(0, 5), nCand: spots.length, region: !!region, preset, label: preset === 'own' ? `a copy of ${own().name}'s sonar` : SONAR_PRESETS[preset].label, sonar: sn, depth, cellM: base.cell, base: bs, sig, cells }; rankOut(); draw();
    } catch (e) { console.error('ranking failed:', e); out.textContent = 'The ranking failed: ' + (e && e.message ? e.message : e); }
    finally { if (my === K.token) { K.busy = false; $('rkRun').disabled = false; $('rkStop').hidden = true; } }
  }

  // ---------- drawing ----------
  const nice = (span, target) => { const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };
  function layoutFor(w, h) {
    const m = { l: 46, r: 14, t: 14, b: 34 }, side = Math.max(120, Math.min(w - m.l - m.r, h - m.t - m.b)), half = state.area.sizeM / 2;
    const z = Math.max(1, Math.min(MAX_ZOOM, P.zoom || 1)), vh = half / z, lim = half - vh, cx = Math.max(-lim, Math.min(lim, P.cx || 0)), cy = Math.max(-lim, Math.min(lim, P.cy || 0)); P.zoom = z; P.cx = cx; P.cy = cy;
    return { m, side, x0: m.l + (w - m.l - m.r - side) / 2, y0: m.t, half, vh, cx, cy, z, k: side / (2 * vh) };
  }
  const toPx = (L, x, y) => [L.x0 + (x - L.cx + L.vh) * L.k, L.y0 + (L.cy + L.vh - y) * L.k];
  const fromPx = (L, px, py) => [(px - L.x0) / L.k - L.vh + L.cx, L.cy + L.vh - (py - L.y0) / L.k];
  // Zoom the plan view (1x = whole map) about a pixel, keeping the map point under it fixed.
  const MAX_ZOOM = 16;
  function setZoom(z, px, py) {
    const L = P.layout; if (!L) return; z = Math.max(1, Math.min(MAX_ZOOM, z)); const [wx, wy] = fromPx(L, px, py), vh = L.half / z;
    P.zoom = z; P.cx = wx - (px - L.x0) * 2 * vh / L.side + vh; P.cy = wy - vh + (py - L.y0) * 2 * vh / L.side; draw();
  }
  // Map fronts and eddies: drawing, Ocean tab and drag handles (ui/oceanmap.js). An edit redraws at once and recomputes the fan after a short pause.
  const om = createOceanMap({ state, $, cssv, toPx, fromPx, layout: () => P.layout, redraw: () => draw(), editing: () => P.active && (P.tab === 'ocean' || !!P.allTabs),
    changed: live => { draw(); clearTimeout(P.ofTimer); P.ofTimer = setTimeout(() => { if (P.cov) syncCoverUI(); schedule(); }, live ? 300 : 30); } });
  // Real-world data (Ocean tab): area position and NetCDF import (ui/ncimport.js). what: 'ocean' | 'seabed' | 'geo'.
  const nciChanged = what => { P.img = null; P.sea = null; if (what === 'geo' && P.ready) syncPlatUI(); om.syncUI(); if (onEnvImported) onEnvImported(what); if (P.cov) syncCoverUI(); draw(); schedule(); };
  const nci = createNcImport({ state, $, cssv, changed: nciChanged });
  // v78 World map (ui/worldmap.js): place the area on the real world, units at real positions, built-in seabed.
  const wmap = createWorldMap({ state, changed: what => { if (what === 'areas') { draw(); return; } nciChanged(what); nci.sync(); }, sectionLine: () => { const o = state.platforms.find(p => p.id === state.sensorId) || state.platforms[0], q = latLonOf(state.area, o), b = window.__sonarTDA && window.__sonarTDA.secBearing ? window.__sonarTDA.secBearing() : 0; return { lat: q.lat, lon: q.lon, brg: b, rangeM: state.view.rmax }; } });
  // Planner (ui/planner2.js): the six-step mission planner.
  const startPlatforms2 = () => (C().t > 0 && state._clockStart) ? state._clockStart : state.platforms;
  const pu2 = createPlanner2UI({ state, $, cssv, toPx, fromPx, layout: () => P.layout, redraw: () => draw(), shown: () => P.active && P.mode === 'planner', onStatus, side,
    clockT: () => C().t, resetClock: () => $('clkReset').click(), planPlatforms: startPlatforms2,
    fitTo: (x0, y0, x1, y1) => { const half = state.area.sizeM / 2, span = Math.max(x1 - x0, y1 - y0, 4 * NM_M) * 1.08 / 2; P.zoom = Math.max(1, Math.min(MAX_ZOOM, half / span)); P.cx = (x0 + x1) / 2; P.cy = (y0 + y1) / 2; draw(); },
    afterApply: () => { clearDet(); P.sel = 0; P.img = null; if (P.ready) syncPlatUI(); syncClockUI(); schedule(); draw(); drawDet(); } });
  const zoomCentre = f => { const L = P.layout; if (L) setZoom((P.zoom || 1) * f, L.x0 + L.side / 2, L.y0 + L.side / 2); };
  // Terrain is static in map coordinates: this image depends only on area.terrain/sizeM and the theme, never on the platforms.
  const depthGrid = (n) => { const A = state.area, d = new Float32Array(n * n); let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = terrainDepth(A, -A.sizeM / 2 + (i + 0.5) * A.sizeM / n, A.sizeM / 2 - (j + 0.5) * A.sizeM / n); d[j * n + i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return { d, lo, hi }; };
  const contourStep = (lo, hi) => { const r = hi - lo; return r < 1 ? 0 : nice(r, 6); };
  // A gridded (imported) seabed gets a finer image and its land drawn in a sand colour (sim/terraingrid.js).
  function seabedImage(n = state.area.terrain.type === 'grid' ? 240 : 120) {
    const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n), { d, lo, hi } = depthGrid(n), A = state.area, grid = A.terrain.type === 'grid' && A.terrain.grid;
    const th = document.documentElement.dataset.theme, dark = th === 'dark' || (th !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    for (let q = 0; q < n * n; q++) {
      if (grid && terrainIsLand(A, -A.sizeM / 2 + ((q % n) + 0.5) * A.sizeM / n, A.sizeM / 2 - (Math.floor(q / n) + 0.5) * A.sizeM / n)) { im.data.set(dark ? [92, 84, 64, 255] : [222, 208, 172, 255], q * 4); continue; }
      const t = hi > lo ? (d[q] - lo) / (hi - lo) : 0.5, v = dark ? 20 + 110 * (1 - t) : 250 - 150 * t; im.data.set([v * 0.78, v * 0.9, v, 255], q * 4); }
    g.putImageData(im, 0, 0); c.lo = lo; c.hi = hi; return c;
  }
  // Depth contours as a transparent image drawn above the PD overlay, so the terrain stays readable under it.
  function contourImage(n = 360) {
    const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n), { d, lo, hi } = depthGrid(n), st = contourStep(lo, hi);
    if (st > 0) { const band = q => Math.floor((d[q] + 1) / st);   /* +1 m: a plateau exactly on a contour level (an imported 3000 m floor) must not draw a staircase along its edge */
      for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i, b = band(q); if (b !== band(q + 1) || b !== band(q + n)) { const major = (Math.max(b, band(q + 1), band(q + n))) % 2 === 0; im.data.set([20, 40, 60, major ? 200 : 120], q * 4); } } }
    g.putImageData(im, 0, 0); c.step = st; return c;
  }
  function overlayImage() {
    /* v87: 'cover' (Force coverage) has its own image; in the Planner it is not drawn, and was crashing here (no colour scale), blanking the map */
    const F = P.field, L = state.view.planLayer; if (!F || L === 'none' || L === 'cover') return null;
    const n = F.n, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = (n - 1 - j) * n + i, o = (j * n + i) * 4;                       // flip: row 0 of the field is the southern edge
      if (Number.isNaN(F.TL[q])) { im.data[o + 3] = 0; continue; }
      if (!F.valid[q]) { im.data.set([20, 20, 20, 150], o); continue; }       // target depth below the seabed here
      const v = L === 'tl' ? F.TL[q] : (L === 'pd1' ? F.pd1[q] : F.pd2[q]) * 100, col = layerColor(L, v);
      im.data.set([col[0], col[1], col[2], L === 'tl' ? 190 : (v < 1 ? 0 : 60 + 150 * Math.min(1, v / 100))], o);
    }
    g.putImageData(im, 0, 0); return c;
  }
  function draw() {
    const cv = $('plan'); if (!cv || !P.active) return;
    const { ctx, w, h } = fitCanvas(cv), L = P.layout = layoutFor(w, h), A = state.area, o = own();
    ctx.clearRect(0, 0, w, h); ctx.fillStyle = cssv('--plotbg'); ctx.fillRect(L.x0, L.y0, L.side, L.side);
    ctx.save(); ctx.beginPath(); ctx.rect(L.x0, L.y0, L.side, L.side); ctx.clip();
    if (state.view.planBathy) { if (!P.sea || P.seaKey !== terrainKey(A.terrain) + A.sizeM + document.documentElement.dataset.theme) { P.sea = seabedImage(); P.cont = contourImage(); P.seaKey = terrainKey(A.terrain) + A.sizeM + document.documentElement.dataset.theme; } ctx.imageSmoothingEnabled = true; ctx.globalAlpha = 1; ctx.drawImage(P.sea, ...fullRect(L), A.sizeM * L.k, A.sizeM * L.k); ctx.globalAlpha = 1; }
    if (!plnOn()) om.drawBackground(ctx, L);
    cv.style.touchAction = (P.zoom || 1) > 1 ? 'none' : ''; if ($('zmTxt')) $('zmTxt').textContent = (P.zoom || 1) > 1.01 ? `${P.zoom.toFixed(1)}×` : 'whole map';
    const pln = plnOn(), p2m = pln, cover = state.view.planLayer === 'cover' && !pln;
    if (cover) { if (P.cov.res && !P.cov.img) P.cov.img = coverImage(); if (P.cov.img) { ctx.imageSmoothingEnabled = false; ctx.drawImage(P.cov.img, ...fullRect(L), A.sizeM * L.k, A.sizeM * L.k); } }
    if (!cover && !P.img) P.img = overlayImage();
    if (!cover && !pln && P.img && P.field) { const E = P.field.extent, [ax, ay] = toPx(L, (P.origin || o).x - E, (P.origin || o).y + E); ctx.imageSmoothingEnabled = true; ctx.drawImage(P.img, ax, ay, 2 * E * L.k, 2 * E * L.k); }
    if (state.view.planBathy && P.cont) { ctx.imageSmoothingEnabled = true; ctx.drawImage(P.cont, ...fullRect(L), A.sizeM * L.k, A.sizeM * L.k); }
    // grid (surface distance in the chosen unit, shown as nautical miles by default)
    const step = nice(2 * L.vh / surfUnitM(), 8) * surfUnitM(), gv = (c) => { const a = []; for (let v = Math.ceil((c - L.vh) / step) * step; v <= c + L.vh + 1; v += step) a.push(v); return a; };
    ctx.strokeStyle = cssv('--grid'); ctx.fillStyle = cssv('--muted'); ctx.lineWidth = 1; ctx.font = '11px ' + cssv('--mono');
    for (const v of gv(L.cx)) { const [px] = toPx(L, v, 0); ctx.beginPath(); ctx.moveTo(px, L.y0); ctx.lineTo(px, L.y0 + L.side); ctx.stroke(); }
    for (const v of gv(L.cy)) { const [, py] = toPx(L, 0, v); ctx.beginPath(); ctx.moveTo(L.x0, py); ctx.lineTo(L.x0 + L.side, py); ctx.stroke(); }
    // detection outlines per radial
    if (!cover && !pln && P.field && P.field.ranges && state.view.planLayer !== 'none') {
      const R = P.field.ranges, N = R.length, mk = (key, colour, dash) => {
        ctx.beginPath(); ctx.setLineDash(dash); ctx.strokeStyle = colour; ctx.lineWidth = 1.6;
        for (let k = 0; k <= N; k++) { const r = R[k % N][key], b = (k % N) * 2 * Math.PI / N, [px, py] = toPx(L, (P.origin || o).x + r * Math.sin(b), (P.origin || o).y + r * Math.cos(b)); k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
        ctx.stroke(); ctx.setLineDash([]);
      };
      mk('first1', cssv('--c1'), [6, 4]); mk('first2', cssv('--c2'), []);
    }
    // range rings around the sensor unit in the underwater distance unit (subtle: they are a scale, not a result)
    if (state.view.planRings && !pln) {
      const unitM = 1 / toDisp('underwater', 1), stepR = nice(state.view.rmax / unitM, 5) * unitM; const [cx, cy] = toPx(L, o.x, o.y);
      ctx.save(); ctx.strokeStyle = cssv('--axis'); ctx.globalAlpha = 0.55; ctx.setLineDash([2, 5]); ctx.lineWidth = 1; ctx.font = '10px ' + cssv('--mono'); ctx.textAlign = 'left';
      for (let r = stepR; r <= state.view.rmax + 1; r += stepR) { ctx.beginPath(); ctx.arc(cx, cy, r * L.k, 0, 7); ctx.stroke(); ctx.fillStyle = cssv('--muted'); ctx.fillText((r / unitM).toFixed(0) + (r + stepR > state.view.rmax + 1 ? ' ' + unitLabel('underwater') : ''), cx + r * L.k * 0.7071 + 2, cy - r * L.k * 0.7071 - 2); }
      ctx.restore();
    }
    ctx.restore();
    if (!p2m) om.drawFeatures(ctx, L);
    /* v79: the user's map areas (World map, My areas) on the Scenario map, when the area has a real position */
    if (state.area.geo && (state.area.mapAreas || []).length) {
      ctx.save(); ctx.beginPath(); ctx.rect(L.x0, L.y0, L.side, L.side); ctx.clip(); ctx.font = 'bold 11px sans-serif';
      for (const ar of state.area.mapAreas) {
        const pts = ar.pts.map(([la, lo]) => { const q = localOf(state.area, la, lo); return toPx(L, q.x, q.y); }), col = PLN_AREA_COL[ar.kind] || PLN_AREA_COL.other;
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([7, 4]); ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (!ar.line) ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
        const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length; ctx.fillStyle = col; ctx.fillText(ar.name, cx - ctx.measureText(ar.name).width / 2, cy);
      }
      ctx.restore();
    }
    if (cover) { drawCoverLegend(ctx, L); drawBox(ctx, L); syncCoverUI(); }
    if (state.view.planBathy && P.sea && !pln) { const lo = Math.round(P.sea.lo), hi = Math.round(P.sea.hi), st = P.cont && P.cont.step, txt = hi - lo < 1 ? `Seabed: flat, ${hi} m` : `Seabed ${lo}–${hi} m (light = shallow), contours every ${Math.round(st)} m`;
      ctx.font = '11px ' + cssv('--mono'); const tw = ctx.measureText(txt).width + 10; ctx.fillStyle = cssv('--plotbg'); ctx.globalAlpha = 0.85; ctx.fillRect(L.x0 + 4, L.y0 + L.side - 22, tw, 18); ctx.globalAlpha = 1; ctx.fillStyle = cssv('--fg'); ctx.textAlign = 'left'; ctx.fillText(txt, L.x0 + 9, L.y0 + L.side - 9); }
    if (!pln) om.drawLegend(ctx, L);
    ctx.strokeStyle = cssv('--axis'); ctx.lineWidth = 1; ctx.strokeRect(L.x0, L.y0, L.side, L.side);
    ctx.fillStyle = cssv('--muted'); ctx.font = '11px ' + cssv('--mono'); ctx.textAlign = 'center';
    for (const v of gv(L.cx)) { const [px] = toPx(L, v, 0); if (px >= L.x0 - 1 && px <= L.x0 + L.side + 1) ctx.fillText(toDisp('surface', v).toFixed(0), px, L.y0 + L.side + 14); }
    ctx.textAlign = 'right'; for (const v of gv(L.cy)) { const [, py] = toPx(L, 0, v); if (py >= L.y0 - 1 && py <= L.y0 + L.side + 1) ctx.fillText(toDisp('surface', v).toFixed(0), L.x0 - 5, py + 4); } ctx.textAlign = 'center';
    ctx.fillText(`East (${unitLabel('surface')})`, L.x0 + L.side / 2, L.y0 + L.side + 28); ctx.save(); ctx.translate(12, L.y0 + L.side / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(`North (${unitLabel('surface')})`, 0, 0); ctx.restore();
    // waypoints: dotted path from the platform through its remaining waypoints
    if (!pln) for (const p of state.platforms) { const w = p.waypoints; if (!w || !w.length) continue; const c = p.side === 'red' ? cssv('--tgt') : p.side === 'blue' ? cssv('--sonar') : cssv('--fg2'); ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 1.2; ctx.setLineDash([1, 4]); ctx.beginPath(); ctx.moveTo(...toPx(L, p.x, p.y)); w.forEach(q => ctx.lineTo(...toPx(L, q.x, q.y))); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = '10px ' + cssv('--mono'); ctx.textAlign = 'left'; w.forEach((q, k) => { const [x, y] = toPx(L, q.x, q.y); ctx.fillRect(x - 3, y - 3, 6, 6); ctx.fillText(String(k + 1), x + 5, y - 4); }); }
    // trails (positions at recorded times)
    if (!pln) { drawTracks(ctx, L); drawTorps(ctx, L); drawRank(ctx, L); drawBfd(ctx, L); }
    if (state._trails && !pln) for (const p of state.platforms) { const a = state._trails[p.id]; if (!a || a.length < 2) continue; ctx.strokeStyle = p.side === 'red' ? cssv('--tgt') : cssv('--sonar'); ctx.globalAlpha = 0.55; ctx.lineWidth = 1.2; ctx.setLineDash([2, 3]); ctx.beginPath(); a.forEach((q, k) => { const [x, y] = toPx(L, q[1], q[2]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); const [x, y] = toPx(L, p.x, p.y); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    // predicted turns (classed platforms not yet on their ordered course)
    if (!pln) for (const p of state.platforms) { const pts = predictedTrack(p); if (!pts) continue; const c = p.side === 'red' ? cssv('--tgt') : p.side === 'blue' ? cssv('--sonar') : cssv('--fg2');
      ctx.save(); ctx.strokeStyle = c; ctx.globalAlpha = 0.85; ctx.lineWidth = 1.6; ctx.setLineDash([5, 3]); ctx.beginPath(); pts.forEach((q, k) => { const [x, y] = toPx(L, q[0], q[1]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]);
      const [ex, ey] = toPx(L, pts[pts.length - 1][0], pts[pts.length - 1][1]); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(ex, ey, 2.5, 0, 7); ctx.fill(); ctx.restore(); }
    // units (faded under the planner overlay, except the units the mission is tied to); labels are placed afterwards so co-located units stack them
    const bound = p2m ? state.platforms.map(q => q.id) : [], labels = [], sid = state.sensorId, tid = state.targetId, affSide = side();
    state.platforms.forEach((p, i) => {
      ctx.globalAlpha = pln && !bound.includes(p.id) ? 0.45 : 1;
      const [px, py] = toPx(L, p.x, p.y), c = p.side === 'red' ? cssv('--tgt') : p.side === 'blue' ? cssv('--sonar') : cssv('--fg2');
      const cr = p.course * Math.PI / 180, len = Math.min(p2m ? 22 : Infinity, Math.max(0, p.speed) * 1800 * L.k);           // course vector = 30 minutes of travel
      if (len > 2) { ctx.strokeStyle = c; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + len * Math.sin(cr), py - len * Math.cos(cr)); ctx.stroke(); }
      let symR = 8;
      if (state.view.milSymbols) {
        /* APP-6A frame: affiliation from the side relative to the user's side (the sensor unit's; blue by default); the course vector above is the direction-of-movement leader */
        const buoy = p.kind === 'buoy', sz = buoy ? 14 : milsymSize(L.k * 1000);
        symR = drawMilSymbol(ctx, px, py, { affil: milsymAffil(p.side, affSide), dim: milsymDim(p.kind), code: buoy ? '' : milsymCode(p.cls, p.kind), size: sz }) + 2;
      } else symR = drawUnitShape(ctx, p, px, py, c);
      if (p.id === sid && !pln) { ctx.strokeStyle = cssv('--c1'); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, symR + 3, 0, 7); ctx.stroke(); }
      if (p.id === tid && !pln) { ctx.strokeStyle = cssv('--tgt'); ctx.lineWidth = 1.2; ctx.setLineDash([3, 2]); ctx.beginPath(); ctx.arc(px, py, symR + 3, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      if (i === P.sel && !pln) { ctx.strokeStyle = cssv('--accent'); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(px, py, symR + 6, 0, 7); ctx.stroke(); }
      if ((!p.field || i === P.sel) && (!pln || p2m)) labels.push({ px, py, r: symR, a: ctx.globalAlpha, t: p.name + (pln ? '' : p.id === sid ? ' · sensor' : p.id === tid ? ' · target' : ''), sel: i === P.sel });
    });
    ctx.globalAlpha = 1; drawLabels(ctx, L, labels);
    if (state.view.milSymbols) drawMilLegend(ctx, L.x0 + L.side - 156, L.y0 + 6, { bg: cssv('--legendbg'), line: cssv('--line'), fg: cssv('--fg') });
    if (p2m) pu2.draw(ctx, L);
    // line sensor -> target
    const tg = tgt(); if (!pln && tg) { const [a, b] = [toPx(L, o.x, o.y), toPx(L, tg.x, tg.y)]; ctx.strokeStyle = cssv('--fg2'); ctx.globalAlpha = 0.5; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    info();
  }
  // Plain unit symbols by kind (filled in the side colour): surface triangle, submarine diamond, helicopter circle, fixed-wing cross, buoy small circle.
  // Returns the symbol radius in pixels.
  function drawUnitShape(ctx, p, px, py, c) {
    ctx.fillStyle = c; ctx.strokeStyle = cssv('--bg'); ctx.lineWidth = 1.5; ctx.beginPath();
    if (p.kind === 'buoy') { ctx.arc(px, py, 4, 0, 7); ctx.fill(); ctx.stroke(); return 5; }
    if (p.kind === 'helicopter') { ctx.arc(px, py, 6, 0, 7); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(px - 9, py - 7); ctx.lineTo(px + 9, py - 7); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.stroke(); return 8; }
    if (p.kind === 'fixedwing') { ctx.moveTo(px, py - 8); ctx.lineTo(px + 2.5, py - 2); ctx.lineTo(px + 9, py); ctx.lineTo(px + 2.5, py + 2); ctx.lineTo(px, py + 8); ctx.lineTo(px - 2.5, py + 2); ctx.lineTo(px - 9, py); ctx.lineTo(px - 2.5, py - 2); ctx.closePath(); ctx.fill(); ctx.stroke(); return 9; }
    if (p.kind === 'submarine') { ctx.moveTo(px, py - 8); ctx.lineTo(px + 8, py); ctx.lineTo(px, py + 8); ctx.lineTo(px - 8, py); ctx.closePath(); ctx.fill(); ctx.stroke(); return 8; }
    ctx.moveTo(px, py - 8); ctx.lineTo(px + 7, py + 6); ctx.lineTo(px - 7, py + 6); ctx.closePath(); ctx.fill(); ctx.stroke(); return 8;
  }
  // Unit labels: to the upper right of the symbol; a label that would overlap one already placed (units on top of each other, e.g. a helicopter on its
  // ship) moves down a line, then to the left side, so every name stays readable. A short leader joins a displaced label to its unit.
  function drawLabels(ctx, L, labels) {
    ctx.save(); ctx.font = '12px ' + cssv('--body'); ctx.textBaseline = 'alphabetic'; const placed = [], lh = 14, hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    labels.sort((a, b) => (b.sel - a.sel));
    for (const q of labels) {
      const w = ctx.measureText(q.t).width + 6, y0 = q.py - Math.max(10, q.r * 0.8); let best = null;
      for (let k = 0; k < 16 && !best; k++) { const right = k < 8, row = k % 8, x = right ? q.px + q.r + 4 : q.px - q.r - 4 - w, y = y0 + row * lh - 10, R = { x, y, w, h: lh - 1 };
        if (!placed.some(o => hit(o, R))) best = { ...R, row, right }; }
      if (!best) best = { x: q.px + q.r + 4, y: y0 - 10, w, h: lh - 1, row: 0, right: true };
      placed.push(best); ctx.globalAlpha = q.a;
      if (best.row > 0) { ctx.strokeStyle = cssv('--muted'); ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(q.px, q.py); ctx.lineTo(best.right ? best.x : best.x + best.w, best.y + lh / 2); ctx.stroke(); }
      ctx.fillStyle = cssv('--legendbg'); ctx.globalAlpha = q.a * 0.75; ctx.fillRect(best.x, best.y, best.w, best.h); ctx.globalAlpha = q.a;
      ctx.fillStyle = cssv('--fg'); ctx.textAlign = 'left'; ctx.fillText(q.t, best.x + 3, best.y + lh - 4);
    }
    ctx.restore();
  }
  const surfUnitM = () => 1 / toDisp('surface', 1);   // metres per displayed surface-distance unit
  function info() {
    const A = state.area, o = own(), t = tgt(), F = P.field, el = $('planInfo'); if (!el) return;
    if (!t) { el.innerHTML = `<h3>Sensor unit: ${esc(o.name)}</h3><p class="hint">No target unit is chosen: the Section view looks along a chosen bearing (double-click the map). Pick a target unit in the Units tab, or right-click a unit.</p>`; return; }
    const pr = pairRangeBearing(A, o, t); let line = '';
    if (F) {
      const og = P.origin || o, v = F.at(t.x - og.x, t.y - og.y);
      if (v.inRange) {
        const k = Math.round(pairRangeBearing(A, og, t).bearing / (360 / F.ranges.length)) % F.ranges.length, R = F.ranges[F.uniform ? 0 : k];
        line = v.valid ? `<dt>Transmission loss</dt><dd>${v.TL.toFixed(1)} dB</dd><dt>1-way PD (passive)</dt><dd>${(v.pd1 * 100).toFixed(0)} %</dd><dt>2-way PD (active)</dt><dd>${(v.pd2 * 100).toFixed(0)} %</dd>
          <dt>Passive detection range, this bearing</dt><dd>${under(R.first1)}</dd><dt>Active detection range, this bearing</dt><dd>${under(R.first2)}</dd>` : '<dt>Contact depth</dt><dd>below the seabed here</dd>';
      } else line = '<dt>Contact</dt><dd>beyond the computed range</dd>';
    } else line = '<dt>Detection</dt><dd>computing…</dd>';
    el.innerHTML = `<h3>${esc(t.name)} from ${esc(o.name)}</h3><dl><dt>Range (surface)</dt><dd>${surf(pr.range)}</dd><dt>Range (underwater units)</dt><dd>${under(pr.range)}</dd><dt>Bearing (true)</dt><dd>${pr.bearing.toFixed(0)}°</dd>
      <dt>Sonar / target depth</dt><dd>${state.sonar.depth} m / ${t.kind === 'submarine' ? state.target.depth : Math.max(5, Math.round(t.z))} m</dd>${line}</dl>
      <p class="hint">Values above are read exactly at the contact; the colour overlay is gridded (about 1 km cells) and can blur narrow convergence-zone bands. Plan-view 2-way PD includes reverberation when it is switched on (noise only when off). Terrain here is the same map terrain the Section view uses. Radial approximation: no sideways refraction or diffraction.</p>`;
  }


  // ---------- simulation clock ----------
  const KN = NM_M / 3600, C = () => state._clock || (state._clock = freshClock());
  function syncClockUI() {
    const c = C(); $('clkTime').textContent = fmtClock(c.t); $('clkPlay').innerHTML = c.running ? '&#10074;&#10074; Pause' : '&#9654; Run'; $('clkPlay').setAttribute('aria-pressed', String(c.running)); $('clkRate').value = String(c.rate);
    const p = state.platforms[P.sel] || state.platforms[0];
    syncPlatUI(); syncWpn();
    if (document.activeElement !== $('pfCourse')) $('pfCourse').value = Math.round(p.course); if (document.activeElement !== $('pfSpeed')) $('pfSpeed').value = Math.round(p.speed / KN * 10) / 10;
  }
  function advanceBy(dt) {
    const c = C(); if (c.t === 0 && !state._clockStart) state._clockStart = JSON.parse(JSON.stringify(state.platforms)); if (!state._trails) { state._trails = {}; recordTrails(state._trails, state.platforms, c.t); }
    if (!state._det || !state._det.length && !P.recQ.length) queueSample();
    let ownMoved = false, left = []; const si = Math.max(0, state.platforms.indexOf(own()));
    for (let rem = dt; rem > 1e-9;) {                                                     // sub-steps no longer than REC_EVERY so samples stay evenly spaced at fast clock rates
      const h = Math.min(rem, REC_EVERY, Math.max(1e-3, (c.recNext || 0) - c.t)); rem -= h; const r = stepPlatformsDynamic(state.platforms, h, state.area);
      if (r.platforms[si].x !== state.platforms[si].x || r.platforms[si].y !== state.platforms[si].y) ownMoved = true;
      state.platforms.forEach((p, i) => Object.assign(p, r.platforms[i])); c.t += h; recordTrails(state._trails, state.platforms, c.t); stepWeapons(h); if (c.t >= (c.recNext || 0) - 1e-6) queueSample();
      if (r.left.length) { left = r.left; break; }
    }
    const r = { left };
    if (r.left.length) { c.running = false; onStatus('Stopped at the edge of the area: ' + r.left.join(', '), false); }
    return ownMoved;
  }
  let lastFrame = 0, lastField = 0, lastRecomp = 0;
  function frame(ts) {
    const c = C(); if (!c.running || !P.active) { lastFrame = 0; return; }
    const dtReal = lastFrame ? Math.min(0.25, (ts - lastFrame) / 1000) : 0; lastFrame = ts;
    const moved = advanceBy(dtReal * c.rate);
    if (ts - lastField > 250) { lastField = ts; buildField(); }
    if (moved && !P.computing && ts - lastRecomp > 3000) { lastRecomp = ts; P.img = null; recompute(); }
    syncClockUI(); draw(); requestAnimationFrame(frame);
  }
  function setRunning(on) { const c = C(); c.running = on; syncClockUI(); if (on) { lastFrame = 0; requestAnimationFrame(frame); } else { P.img = null; schedule(); } }
  function setupClock() {
    $('clkPlay').addEventListener('click', () => setRunning(!C().running));
    $('clkStep').addEventListener('click', () => { if (C().running) return; advanceBy(60); buildField(); syncClockUI(); draw(); schedule(); });
    $('clkReset').addEventListener('click', () => { const c = C(); c.running = false; c.t = 0; if (state._clockStart) { state._clockStart.forEach((q, i) => Object.assign(state.platforms[i], q)); } state._clockStart = null; state._trails = null; state._torps = []; state._torpTrail = {}; state._wpnEvents = []; state._decoys = []; state._evading = {}; clearDet(); syncClockUI(); P.img = null; draw(); schedule(); });
    $('clkRate').addEventListener('change', e => { C().rate = +e.target.value; });
    const edit = () => { const p = state.platforms[P.sel] || state.platforms[0], cs = $('pfCourse').value, vs = $('pfSpeed').value, c = cs === '' ? NaN : +cs, v = vs === '' ? NaN : +vs; if (p.cls && PLATFORM_CLASSES[p.cls]) { const C = PLATFORM_CLASSES[p.cls], o = p.order || (p.order = {}); if (Number.isFinite(c)) o.course = ((c % 360) + 360) % 360; if (Number.isFinite(v)) o.speed = Math.max(0, Math.min(C.maxSpeedKn, v)) * KN; if (C.minSpeedKn && o.speed < C.minSpeedKn * KN) o.speed = C.minSpeedKn * KN; if ((state._clock ? state._clock.t : 0) === 0) { if (Number.isFinite(c)) p.course = o.course; if (Number.isFinite(v)) p.speed = o.speed; } } else { if (Number.isFinite(c)) p.course = ((c % 360) + 360) % 360; if (Number.isFinite(v)) p.speed = Math.max(0, Math.min(700, v)) * KN; } draw(); };   /* with a class the edit is an ORDER (the ship turns and accelerates to it while the clock runs); at T+0 it also sets the start state */
    $('pfCourse').addEventListener('input', edit); $('pfSpeed').addEventListener('input', edit);
  }


  // ---------- detection over time ----------
  // A sample is taken about every REC_EVERY simulated seconds while the clock runs (and at the start): one draft-quality radial from the own ship's position at that
  // instant toward the contact's position, converted to PD by the same chain as the plan. Samples queue and are computed one by one, so fast clock rates never skip them.
  const REC_EVERY = 60, REC_QMAX = 400, PALETTE = ['#c0392b', '#2b7bb9', '#8e44ad', '#d68910', '#16a085', '#7f8c8d'];
  const pairs = () => pairList(state.platforms, state.sensorId, state.targetId), depthOf = p => Math.max(5, p.id === state.targetId && p.kind === 'submarine' ? state.target.depth : p.z), sonarCfg = sn => ({ depth: sn.depth, f: sn.f, beamV: sn.beamV, tilt: sn.tilt });      // surface ships radiate near 5 m, not 0
  const detSig = () => JSON.stringify([envHash(fanCfg()), terrainKey(state.area.terrain), state.area.lat0, state.area.lon0, { ...state.target, marker: null }, state.det, state.noise, state.reverb, state.sonar.DI, state.sonar.SL, $('trkSeed') ? $('trkSeed').value : 1, pairs().map(c => [c.id, depthOf(state.platforms[c.contactIndex])]), sensorList(state.platforms, state.sensorId).map(x => [x.id, x.sonar])]);
  function queueSample() {
    const c = C(); if (state._det === undefined || state._det === null) { state._det = []; P.recQ = []; }
    if (P.recQ.length >= REC_QMAX) { P.recDropped = (P.recDropped || 0) + 1; return; }
    const o = own(); P.recQ.push({ t: c.t, ox: o.x, oy: o.y, cs: pairs().map(k => { const p = state.platforms[k.contactIndex], sp = state.platforms[k.sensorIndex], sn = k.sonar || sp.sonar; return { id: k.id, sx: sp.x, sy: sp.y, sonar: { ...sn }, x: p.x, y: p.y, z: depthOf(p), sp: { course: sp.course, speed: sp.speed, cls: sp.cls, z: sp.z }, cp: { course: p.course, speed: p.speed, cls: p.cls, z: depthOf(p) } }; }), sig: detSig() }); c.recNext = c.t + REC_EVERY; processQueue();
  }
  async function processQueue() {
    if (P.recBusy) return; P.recBusy = true; let again = false;
    try {
      while (P.recQ.length && state._det) {
        const q = P.recQ, it = q[0], live = () => P.recQ === q && q[0] === it && state._det;            // false once the record was cleared while we were computing
        if (P.detSig !== it.sig) { state._det.length = 0; P.detSig = it.sig; P.trk = newStore(); P.meas = []; }
        const row = { t: it.t, c: {} }; let failed = false;
        for (const k of it.cs) {
          const plat = { x: k.sx, y: k.sy };
          const pr = pairRangeBearing(state.area, plat, { x: k.x, y: k.y }), res = { range: pr.range, bearing: pr.bearing, inRange: false, valid: false, TL: NaN, pd1: 0, pd2: 0 };
          if (pr.range < state.view.rmax) {
            try {
              const r = await computeRadial({ ...fanCfg(), platform: plat, sonar: sonarCfg(k.sonar) }, pr.bearing, 'draft', { run: pool().run, cache: P.cache });
              if (!live()) { again = true; break; }
              const dcfg = speedAdjustedConfig(makeConfig(k.sonar), k.sp, k.cp, pr.bearing, { sonarPreset: k.sonar.preset }).cfg; /* own-speed flow noise, contact radiated level vs speed, baffles */ Object.assign(res, sampleContact(r.field, pr.range, { zt: k.z, area: state.area, platform: plat, bearing: r.bearing, rmax: state.view.rmax, cfg: dcfg, pdCurve: makePd(k.sonar), nl: noiseLevels(dcfg) }));
            } catch (e) { console.error('detection sample failed:', e && e.message); if (!live()) { again = true; break; } failed = true; break; }
          }
          row.c[k.id] = res;
        }
        if (again) break;
        if (!live()) { again = true; break; }
        q.shift(); if (failed) P.recFailed = (P.recFailed || 0) + 1; else { state._det.push(row); feedRow(it, row); draw(); }   // a failed sample is dropped and counted, never plotted as 'not detected'
        drawDet();
      }
    } finally { P.recBusy = false; }
    if (again && P.recQ.length) processQueue();                                           // items queued after a clear while the old loop was still waiting
    drawDet();
  }
  // Tracker: draw detections at random from this sample's probabilities (seeded) and update one track per contact. Perfect association; see sim/trackfeed.js.
  function feedRow(it, row) {
    if (!P.trk) { P.trk = newStore(); P.meas = []; }
    const entries = [], truth = {};
    for (const k of it.cs) { const r = row.c[k.id]; if (!r) continue; const [sid, cid] = k.id.split('>'); truth[cid] = { x: k.x, y: k.y };
      entries.push({ pairId: k.id, contactId: cid, sensorId: sid, sx: k.sx, sy: k.sy, tx: k.x, ty: k.y, range: r.range, bearing: r.bearing, pd1: r.pd1, pd2: r.pd2, valid: r.valid, inRange: r.inRange, DI: k.sonar.DI, SL: k.sonar.SL }); }
    const ms = drawMeasurements(it.t, entries, +($('trkSeed') ? $('trkSeed').value : 1) || 0); P.meas.push(...ms); if (P.meas.length > 400) P.meas.splice(0, P.meas.length - 400);
    feedTracks(P.trk, it.t, ms, truth);
  }
  const nameOf = id => { const p = state.platforms.find(q => q.id === id); return p ? p.name : id; };
  const s2 = m => toDisp('surface', m).toFixed(2) + ' ' + unitLabel('surface');
  // Observer manoeuvre advice for a track whose position is still uncertain by more than 1 nm (95 % major axis): the sensor unit is the observer.
  const TMA_H = 2400, TMA_MIN_MAJOR = 1852;
  function tmaFor(id, rec) {
    const last = rec.hist[rec.hist.length - 1]; if (!last || last.brk || last.status === 'lost' || last.major < TMA_MIN_MAJOR) return null;
    const o = own(), stopped = !(o.speed > 0.3), sp = stopped ? 10 * 0.514444 : o.speed, key = [id, rec.hist.length, Math.round(o.x), Math.round(o.y), Math.round(o.course), Math.round(sp * 10)].join('|');
    P.tma = P.tma || {}; if (P.tma[id] && P.tma[id].key === key) return P.tma[id];
    const a = adviseManoeuvre(rec.trk, { x: o.x, y: o.y, course: o.course, speed: sp }, { horizon: TMA_H, sb: 2 * Math.PI / 180 }); return (P.tma[id] = { key, a, stopped, sp });
  }
  function tmaLine(id, rec) {
    const t = tmaFor(id, rec); if (!t) return ''; const a = t.a, kn = t.sp / 0.514444;
    return `<b>TMA advice, ${esc(nameOf(id))}</b>: ` + (t.stopped ? `${esc(own().name)} is stopped, so there is no baseline; at ${kn.toFixed(0)} kn ` : '') + (a.keepCourse ? `hold course ${a.current.course.toFixed(0)}° (no clearly better course within ${TMA_H / 60} min).` : `steer ${a.best.course.toFixed(0)}° at ${kn.toFixed(0)} kn for ${TMA_H / 60} min: position-and-velocity uncertainty shrinks about ${a.gain.toFixed(1)}× per dimension compared with ${t.stopped ? 'staying put' : 'holding ' + a.current.course.toFixed(0) + '°'}; 95 % position ellipse now ${s2(rec.hist[rec.hist.length - 1].major)}, predicted ${s2(a.best.major)} after the leg (${t.stopped ? 'staying put' : 'holding course'}: ${s2(a.current.major)}). Worst course: ${a.candidates[a.candidates.length - 1].course.toFixed(0)}°.`);
  }
  function trackText() {
    if (!$('trkShow').checked) return ''; const T = P.trk; if (!T || !Object.keys(T.tracks).length) return '<br><b>Tracker</b>: no detections yet, so no tracks. Detections are drawn at random from the probabilities above (seed ' + (+$('trkSeed').value || 0) + ').';
    const out = Object.entries(T.tracks).map(([id, rec]) => { const h = rec.hist[rec.hist.length - 1]; if (!h || h.brk) return ''; return `<b>Track ${esc(nameOf(id))}</b>: ${h.status} · ${rec.nMeas} measurement${rec.nMeas === 1 ? '' : 's'} (${rec.nAcc} accepted) · position error ${Number.isFinite(h.err) ? s2(h.err) : 'n/a'} · 95 % ellipse ${s2(h.major)} × ${s2(h.minor)} · estimate ${(h.speed * 1.943844).toFixed(0)} kn on ${h.course.toFixed(0)}°`; });
    const adv = Object.entries(T.tracks).map(([id, rec]) => tmaLine(id, rec)).filter(Boolean);
    return '<br>' + out.filter(Boolean).join('<br>') + (adv.length ? '<br>' + adv.join('<br>') : '') + '<br><span>Detections are random draws; measurements carry errors (bearing 1.5–8° by array gain, range 1 %); every measurement is attributed to the right contact (no false alarms or confusion).</span>';
  }
  // ---- weapons (Weapons tab): torpedoes launched from a platform, stepped with the clock
  // Acoustic seeker: a detection curve (probability versus range, 0..8 km) per seeker depth, target depth and (on sloping seabeds) place, built from the same transmission-loss
  // chain as the sensors with a PLACEHOLDER active seeker. Built in the background; until a curve is ready the simple range curve is used and the look is counted.
  P.skr = P.skr || new Map(); P.skrBusy = P.skrBusy || new Set(); P.skrStat = P.skrStat || { miss: 0, hit: 0 };
  const skrOn = () => $('wpSeek').value === 'acoustic';
  const seekerEnv = () => ({ area: state.area, fanCfg, makeConfig, makePd, target: state.target, det: state.det, noise: state.noise, reverb: state.reverb });
  const skrSpec = (tp, tg) => curveSpec(seekerEnv(), tp, tg);
  async function buildSeekerCurve(sp, tp) {
    P.skrBusy.add(sp.key);
    try { const c = await buildCurve(seekerEnv(), sp, tp, { run: pool().run, cache: P.cache }); P.skrLast = c; P.skr.set(sp.key, c); if (P.skr.size > 200) P.skr.delete(P.skr.keys().next().value); }
    catch (e) { console.error('seeker curve failed:', e && e.message); P.skr.set(sp.key, null); }
    finally { P.skrBusy.delete(sp.key); }
    syncWpn(); draw();
  }
  function seekerLookup(tp, tg) {
    const sp = skrSpec(tp, tg), c = P.skr.get(sp.key);
    if (c) { P.skrStat.hit++; return c; }
    P.skrStat.miss++; if (c === undefined && !P.skrBusy.has(sp.key)) buildSeekerCurve(sp, { x: tp.x, y: tp.y }); return null;      // null (failed build) is remembered so it is not retried every look
  }
  function prefetchSeeker(q) { if (!skrOn()) return; for (const p of state.platforms) if (isHostileTarget(p, q.side)) seekerLookup({ x: q.x, y: q.y, z: q.p.searchDepth, p: q.p, seeker: q.seeker }, p); for (const d of state._decoys || []) if (d.side !== q.side) seekerLookup({ x: q.x, y: q.y, z: q.p.searchDepth, p: q.p, seeker: q.seeker }, { x: d.x, y: d.y, z: d.z, decoy: true, ts: d.TS }); P.skrStat.miss = 0; }
  const SK_IDS = { f: 'skF', B: 'skB', DI: 'skDI', SL: 'skSL', beamH: 'skBH', beamV: 'skBV' };
  const seekerSettings = () => { const o = {}; for (const k of Object.keys(SK_IDS)) o[k] = $(SK_IDS[k]).value; return cleanSeeker(o); };
  function setSeekerUI(sk) { for (const k of Object.keys(SK_IDS)) $(SK_IDS[k]).value = sk[k]; }
  // ---- lab: the saved setup (state.lab: seeker, decoy, evasion rule, run settings, recorded script) and the headless run
  const labBox = () => document.querySelector('#planSide .tabpanel[data-t="wpn"]');
  function labFromUI() { const base = state.lab || defaultLab(); return { seeker: seekerSettings(), decoy: cleanDecoy({ TS: $('cmTS').value, life: $('cmLife').value }), evasion: evasionRule(), seeds: Math.min(LAB_LIMITS.seeds[1], Math.max(1, Math.round(+$('labSeeds').value) || 20)), tEnd: Math.min(LAB_LIMITS.tEnd[1], Math.max(LAB_LIMITS.tEnd[0], Math.round(+$('labEnd').value) || 3600)), script: base.script, compare: labCleanCompare(base.compare) }; }
  // Plan-bar controls from state (also after loading a scenario or Reset while the plan is open: review 2026-11-19).
  function syncPlanControls() { $('planLayer').value = state.view.planLayer; $('planN').value = String(state.view.planN); $('planBathy').checked = state.view.planBathy; $('planRings').checked = state.view.planRings; $('planMilSym').checked = !!state.view.milSymbols; }
  function labToUI(lab) {
    lab = lab || state.lab || defaultLab(); setSeekerUI(lab.seeker); $('cmTS').value = lab.decoy.TS; $('cmLife').value = lab.decoy.life; const e = lab.evasion;
    $('wpEvade').checked = e.name !== 'none'; if (e.name !== 'none') $('wpEvRule').value = e.name; $('wpEvadeKn').value = e.kn; $('wpEvOff').value = e.offDeg; $('wpEvLeg').value = e.legSec; $('wpEvDrift').value = e.driftKn; $('wpAutoDecoy').checked = !!e.auto; $('labSeeds').value = lab.seeds; $('labEnd').value = lab.tEnd; syncLabText(); if ($('cmpRows')) cmpRender();
  }
  function syncLab() { state.lab = labFromUI(); syncLabText(); }
  function syncLabText() { const n = (state.lab || defaultLab()).script.length; $('labScript').textContent = n ? `${n} recorded action${n === 1 ? '' : 's'}: ` + state.lab.script.slice(0, 6).map(a => `${a.kind === 'torp' ? 'torpedo' : 'decoy'} from ${String((state.platforms.find(p => p.id === a.from) || { name: a.from }).name).replace(/[<>&"]/g, '')} at ${fmtClock(a.t)}`).join('; ') + (n > 6 ? '; …' : '') : 'No actions recorded yet: your launches and decoy drops are recorded here.'; }
  function record(a) { state.lab = state.lab || defaultLab(); if (state.lab.script.length >= LAB_LIMITS.script) { onStatus(`The lab script holds at most ${LAB_LIMITS.script} actions.`, false); return; } state.lab.script.push(a); syncLabText(); }
  const startPlatforms = () => (C().t > 0 && state._clockStart) ? state._clockStart : state.platforms;
  // Run one lab setup over all its seeds (building any missing seeker curves first). Returns { outs, first, incomplete } or null if cancelled.
  async function runSeeds(lab, onSeed) {
    const outs = [], spec0 = { platforms: JSON.parse(JSON.stringify(startPlatforms())), area: state.area, script: lab.script, evasion: lab.evasion, decoy: lab.decoy, seeker: lab.seeker, seekerRangeM: wpRangeM(), tEnd: lab.tEnd };
    let first = null, incomplete = 0;
    for (let seed = 1; seed <= lab.seeds; seed++) {
      let res, tries = 0, misses;
      for (;;) {
        misses = new Map(); const lookup = skrOn() ? (tp, tg) => { const sp = skrSpec(tp, tg), c = P.skr.get(sp.key); if (c) return c; if (c === undefined) misses.set(sp.key, { sp, pos: { x: tp.x, y: tp.y } }); return null; } : null;
        res = runLab({ ...spec0, seed }, { lookup }); if (!misses.size || ++tries > 6) break;
        await Promise.all([...misses.values()].slice(0, 6).map(m => buildSeekerCurve(m.sp, m.pos)));          // build what was missing, then repeat this seed so the final run used real curves
      }
      if (misses.size) incomplete++; outs.push(res.outcome); if (seed === 1) first = res; if (onSeed) onSeed(seed); await new Promise(r => setTimeout(r, 0));
    }
    return { outs, first, incomplete };
  }
  async function runLabNow() {
    if (P.labBusy) return; syncLab(); const lab = state.lab, out = $('labOut');
    if (!lab.script.length) { out.textContent = 'Nothing to run: launch a torpedo (and drop decoys if you like) first; the lab replays what you did.'; return; }
    P.labBusy = true; $('labRun').disabled = true; $('swRun').disabled = true; const t0 = performance.now();
    try {
      const { outs, first, incomplete } = await runSeeds(lab, seed => { out.textContent = `Running… seed ${seed} of ${lab.seeds}`; });
      const sm = summariseRuns(outs), pc = v => Math.round(v * 100) + ' %', ci = ` (95 %: ${Math.round(sm.hitCI.lo * 100)}-${Math.round(sm.hitCI.hi * 100)} %)`, mt = sm.meanTimeToHit === null ? 'no hits' : fmtClock(Math.round(sm.meanTimeToHit)).replace('T+', ''), rule = lab.evasion.name === 'none' ? 'no evasion' : `${({ turn: 'steady-turn', zigzag: 'zig-zag', toward: 'turn-toward', sprintDrift: 'sprint-and-drift' })[lab.evasion.name] || lab.evasion.name} evasion at ${lab.evasion.kn} kn${lab.evasion.auto ? ' with automatic decoy' : ''}`;
      state._labLast = { sm, n: outs.length }; out.innerHTML = `<b>${sm.runs} runs</b> (${rule}; ${lab.script.length} scripted action${lab.script.length === 1 ? '' : 's'}; ${skrOn() ? 'acoustic seeker' : 'simple seeker curve'}): <b>hit ${pc(sm.hitRate)}</b>${ci}, mean time to hit ${mt}, spent on a decoy ${pc(sm.decoyedRate)}, gave up ${pc(sm.gaveUpRate)}, mean decoys dropped ${sm.meanDecoys.toFixed(1)}.` + (incomplete ? ` ${incomplete} run${incomplete === 1 ? '' : 's'} used the simple curve for some looks (curves did not finish).` : '') + `<br>Seed 1: ` + first.events.slice(0, 8).map(e => `${fmtClock(Math.round(e.t))} ${String(e.id).replace(/[<>&"]/g, '')} ${String(e.ev).replace(/[<>&"]/g, '')}`).join('; ') + `<br><span>${((performance.now() - t0) / 1000).toFixed(1)} s. Runs are repeatable: same script, settings and seeds give the same summary.</span>`;
    } catch (e) { console.error('lab run failed:', e); out.textContent = 'The lab run failed: ' + (e && e.message ? e.message : e); }
    finally { P.labBusy = false; $('labRun').disabled = false; $('swRun').disabled = false; }
  }
  // Sweep: one setting over a range of values, the same seeds for each value, one row per value.
  function swDefaults() { const d = SWEEP_PARAMS[$('swParam').value]; $('swFrom').value = d.lo; $('swTo').value = d.hi; $('swUnit').textContent = d.unit; }
  async function runSweepNow() {
    if (P.labBusy) return; syncLab(); const lab = state.lab, out = $('swOut'), key = $('swParam').value, def = SWEEP_PARAMS[key];
    if (!lab.script.length) { out.textContent = 'Nothing to sweep: launch a torpedo (and drop decoys if you like) first; the sweep varies one setting of that script.'; return; }
    const vals = sweepValues(+$('swFrom').value, +$('swTo').value, +$('swSteps').value), budget = vals.length * lab.seeds;
    if (budget > 1000) { out.textContent = `${vals.length} values x ${lab.seeds} seeds = ${budget} runs; the limit is 1000. Reduce the seeds or the number of values.`; return; }
    if ((key === 'evasion.offDeg' || key === 'evasion.kn' || key === 'evasion.legSec') && lab.evasion.name === 'none') { out.textContent = 'Evasion is switched off, so this setting changes nothing. Tick "Hostiles evade a homing torpedo" first.'; return; }
    if (key === 'evasion.legSec' && lab.evasion.name !== 'zigzag') { out.textContent = 'Leg time only matters for the zig-zag rule; choose Zig-zag first.'; return; }
    P.labBusy = true; $('labRun').disabled = true; $('swRun').disabled = true; const t0 = performance.now(), rows = [];
    try {
      for (let k = 0; k < vals.length; k++) {
        const v = vals[k], lab2 = labVariant(lab, key, v), { outs, incomplete } = await runSeeds(lab2, seed => { out.textContent = `Sweeping ${def.label}: value ${k + 1} of ${vals.length} (${v} ${def.unit}), seed ${seed} of ${lab.seeds}`; });
        rows.push({ v, sm: summariseRuns(outs), incomplete });
      }
      state._sweepLast = { key, rows };
      const pc = x => Math.round(x * 100), mt = x => x === null ? '-' : fmtClock(Math.round(x)).replace('T+', ''), best = rows.reduce((a, r) => r.sm.hitRate < a.sm.hitRate ? r : a, rows[0]);
      out.innerHTML = `<b>${def.label}</b> swept over ${vals.length} values, ${lab.seeds} seeds each (everything else as set above; lower hit rate = better for the evading side):<table class="swt"><tr><th>${def.unit}</th><th colspan="2">Hit</th><th>95 % bounds</th><th>Mean time to hit</th><th>On a decoy</th><th>Gave up</th></tr>` +
        rows.map(r => `<tr${r === best ? ' class="swbest"' : ''}><td>${r.v}</td><td>${pc(r.sm.hitRate)} %</td><td><span class="swbar" style="width:${Math.max(1, pc(r.sm.hitRate))}px"></span></td><td class="ci">${pc(r.sm.hitCI.lo)}-${pc(r.sm.hitCI.hi)} %</td><td>${mt(r.sm.meanTimeToHit)}</td><td>${pc(r.sm.decoyedRate)} %</td><td>${pc(r.sm.gaveUpRate)} %</td></tr>`).join('') + `</table>` +
        `Lowest hit rate at ${best.v} ${def.unit} (${pc(best.sm.hitRate)} %). With ${lab.seeds} seeds each, differences under about ${Math.round(100 / Math.sqrt(lab.seeds))} percentage points are within the noise of the random draws (rows whose 95 % bounds overlap are not separated).` + (rows.some(r => r.incomplete) ? ' Some runs used the simple curve for some looks.' : '') + ` <span>${((performance.now() - t0) / 1000).toFixed(1)} s.</span>`;
    } catch (e) { console.error('sweep failed:', e); out.textContent = 'The sweep failed: ' + (e && e.message ? e.message : e); }
    finally { P.labBusy = false; $('labRun').disabled = false; $('swRun').disabled = false; }
  }
  // v72 compare manoeuvres: up to four evasion rules over the same script and seeds (sim/labrun.js labWithEvasion, labRankCompare)
  const CMP_RULES = [['none', 'No evasion'], ['turn', 'Steady turn away'], ['zigzag', 'Zig-zag'], ['toward', 'Turn toward'], ['sprintDrift', 'Sprint and drift']];
  const cmpList = () => { state.lab = state.lab || defaultLab(); state.lab.compare = labCleanCompare(state.lab.compare); return state.lab.compare; };
  function cmpRender() {
    const L = cmpList(), box = $('cmpRows'); if (!box) return;
    box.innerHTML = L.map((e, i) => `<div class="cmpR" data-i="${i}"><b>${'ABCD'[i]}</b><select data-k="name" aria-label="Manoeuvre ${'ABCD'[i]}">${CMP_RULES.map(([v, t]) => `<option value="${v}"${v === e.name ? ' selected' : ''}>${t}</option>`).join('')}</select>`
      + (e.name === 'none' ? '' : `<label>Speed <input type="number" data-k="kn" min="1" max="60" value="${e.kn}"> kn</label><label>Angle <input type="number" data-k="offDeg" min="10" max="90" value="${e.offDeg}"> °</label>`
        + (e.name === 'zigzag' || e.name === 'sprintDrift' ? `<label>Leg <input type="number" data-k="legSec" min="10" max="600" step="10" value="${e.legSec}"> s</label>` : '')
        + (e.name === 'sprintDrift' ? `<label>Drift <input type="number" data-k="driftKn" min="0" max="15" value="${e.driftKn}"> kn</label>` : '')
        + `<label><input type="checkbox" data-k="auto"${e.auto ? ' checked' : ''}> decoy</label>`)
      + (L.length > 1 ? `<button type="button" data-x="${i}" aria-label="Remove manoeuvre ${'ABCD'[i]}">×</button>` : '') + '</div>').join('');
    $('cmpAdd').disabled = L.length >= LAB_COMPARE_MAX;
  }
  function labCmpSetup() {
    if (!$('cmpRows')) return; cmpRender();
    $('cmpRows').addEventListener('change', ev => { const r = ev.target.closest('.cmpR'), k = ev.target.dataset.k; if (!r || !k) return; const L = cmpList(), e = { ...L[+r.dataset.i] };
      e[k] = k === 'auto' ? ev.target.checked : k === 'name' ? ev.target.value : +ev.target.value; L[+r.dataset.i] = labCleanCompare([e])[0]; if (k === 'name') cmpRender(); });
    $('cmpRows').addEventListener('click', ev => { const b = ev.target.closest('button[data-x]'); if (!b) return; cmpList().splice(+b.dataset.x, 1); cmpRender(); });
    $('cmpAdd').addEventListener('click', () => { const L = cmpList(); if (L.length < LAB_COMPARE_MAX) { L.push(labCleanCompare([{ name: 'turn' }])[0]); cmpRender(); } });
    $('cmpDefaults').addEventListener('click', () => { cmpList(); state.lab.compare = labCompareDefault(); cmpRender(); });
    $('cmpRun').addEventListener('click', runCompareNow);
  }
  async function runCompareNow() {
    if (P.labBusy) return; const keep = cmpList(); syncLab(); state.lab.compare = keep; const lab = state.lab, out = $('cmpOut'), L = keep;
    if (!lab.script.length) { out.textContent = 'Nothing to compare: launch a torpedo (and drop decoys if you like) first; each manoeuvre replays that script.'; return; }
    if (L.length * lab.seeds > 1000) { out.textContent = `${L.length} manoeuvres x ${lab.seeds} seeds = ${L.length * lab.seeds} runs; the limit is 1000. Reduce the seeds.`; return; }
    P.labBusy = true; ['labRun', 'swRun', 'cmpRun'].forEach(id => { $(id).disabled = true; }); const t0 = performance.now(), rows = [];
    const words = e => e.name === 'none' ? 'no evasion' : `${CMP_RULES.find(r => r[0] === e.name)[1].toLowerCase()} at ${e.kn} kn, ${e.offDeg}°${e.name === 'zigzag' || e.name === 'sprintDrift' ? `, ${e.legSec} s legs` : ''}${e.name === 'sprintDrift' ? `, drift ${e.driftKn} kn` : ''}${e.auto ? ', decoy' : ''}`;
    try {
      for (let i = 0; i < L.length; i++) { const { outs, incomplete } = await runSeeds(labWithEvasion(lab, L[i]), seed => { out.textContent = `Comparing: manoeuvre ${'ABCD'[i]} of ${L.length}, seed ${seed} of ${lab.seeds}`; }); rows.push({ i, ev: L[i], sm: summariseRuns(outs), incomplete }); }
      const R = labRankCompare(rows), pc = x => Math.round(x * 100), mt = x => x === null ? '-' : fmtClock(Math.round(x)).replace('T+', ''), best = R.find(r => r.verdict === 'best');
      state._cmpLast = R;
      out.innerHTML = `<b>${L.length} manoeuvres</b>, ${lab.seeds} seeds each, same script (${lab.script.length} action${lab.script.length === 1 ? '' : 's'}); lower hit rate = better for the evading ship:<table class="swt"><tr><th></th><th style="text-align:left">Manoeuvre</th><th colspan="2">Hit</th><th>95 % bounds</th><th>Mean time to hit</th><th>On a decoy</th><th></th></tr>`
        + R.map(r => `<tr class="${r.verdict === 'best' ? 'swbest' : r.verdict === 'worse' ? 'cmpWorse' : ''}"><td>${'ABCD'[r.i]}</td><td style="text-align:left">${htmlEsc(words(r.ev))}</td><td>${pc(r.sm.hitRate)} %</td><td><span class="swbar" style="width:${Math.max(1, pc(r.sm.hitRate))}px"></span></td><td class="ci">${pc(r.sm.hitCI.lo)}-${pc(r.sm.hitCI.hi)} %</td><td>${mt(r.sm.meanTimeToHit)}</td><td>${pc(r.sm.decoyedRate)} %</td><td>${r.verdict === 'best' ? 'best' : r.verdict === 'worse' ? 'clearly worse' : 'not separated'}</td></tr>`).join('') + '</table>'
        + `Best: ${'ABCD'[best.i]} (${pc(best.sm.hitRate)} %). "Clearly worse" = its 95 % bounds lie wholly above the best's; "not separated" = the bounds overlap, so ${lab.seeds} seeds cannot tell them apart (more seeds narrow the bounds).`
        + (R.some(r => r.incomplete) ? ' Some runs used the simple curve for some looks.' : '') + ` <span class="hint">(${((performance.now() - t0) / 1000).toFixed(1)} s)</span>`;
    } catch (e) { console.error('compare failed:', e); out.textContent = 'The comparison failed: ' + (e && e.message ? e.message : e); }
    finally { P.labBusy = false; ['labRun', 'swRun', 'cmpRun'].forEach(id => { $(id).disabled = false; }); }
  }
  const wpRangeM = () => Math.max(0.5, Math.min(10, +$('wpRng').value || 2)) * 914.4;
  const KNW = NM_M / 3600;
  function deployFrom(pl, auto) {
    const c = C(), r = deployDecoy(state._decoys, pl, c.t, cleanDecoy({ TS: $('cmTS').value, life: $('cmLife').value })); if (r.error) { if (!auto) onStatus(r.error, false); return false; }
    state._decoys.push(r.decoy); if (!auto) record({ t: c.t, kind: 'decoy', from: pl.id, TS: r.decoy.TS, life: r.decoy.life }); for (const q of state._torps) prefetchSeeker(q); state._wpnEvents.push({ t: c.t, id: r.decoy.id, ev: `decoy deployed from ${r.decoy.from}${auto ? ' (automatic)' : ''}` }); return true;
  }
  const evasionRule = () => cleanEvasion({ name: $('wpEvade').checked ? $('wpEvRule').value : 'none', kn: $('wpEvadeKn').value, offDeg: $('wpEvOff').value, legSec: $('wpEvLeg').value, driftKn: $('wpEvDrift').value, auto: $('wpAutoDecoy').checked });
  function evade() { const rule = evasionRule(); if (rule.name === 'none') return; applyEvasion({ rule, platforms: state.platforms, torps: state._torps, decoys: state._decoys, evading: state._evading, t: C().t, deploy: (pl, auto) => deployFrom(pl, auto), events: state._wpnEvents }); }
  function stepWeapons(h) {
    if (!state._torps || !state._torps.length) return;
    const dk = state._decoys || [], r = stepTorpedoes(state._torps, h, state.platforms, { seed: +$('trkSeed').value || 1, seekerRangeM: wpRangeM(), lookup: skrOn() ? seekerLookup : null, decoys: dk }); state._torps = r.torps;
    for (const q of r.torps) { const tr = (state._torpTrail[q.id] = state._torpTrail[q.id] || []), l = tr[tr.length - 1]; if (!l || Math.hypot(q.x - l[0], q.y - l[1]) >= 150) tr.push([q.x, q.y]); }
    for (const e of r.events) state._wpnEvents.push(e);
    evade(h);
  }
  const launchers = () => state.platforms.filter(p => p.kind !== 'buoy');
  function nearestHostile(from) { let b = null, bd = 1e18; for (const p of state.platforms) if (isHostileTarget(p, from.side)) { const d = Math.hypot(p.x - from.x, p.y - from.y); if (d < bd) { bd = d; b = p; } } return b; }
  function syncWpn() {
    if (!state._torps) { state._torps = []; state._torpTrail = {}; state._wpnEvents = []; state._decoys = []; state._evading = {}; } if (!state._decoys) { state._decoys = []; state._evading = {}; }
    const L = launchers(), sig = L.map(p => p.id + p.name).join('|'), sel = $('wpLauncher');
    if (sel.dataset.sig !== sig) { const keep = sel.value; sel.innerHTML = L.map(p => `<option value="${htmlEsc(p.id)}">${htmlEsc(p.name)}</option>`).join(''); if (L.some(p => p.id === keep)) sel.value = keep; sel.dataset.sig = sig; }
    const st = { runout: 'run-out', search: 'searching', homing: 'homing', hit: 'HIT', expired: 'expired' }, last = state._wpnEvents.slice(-1)[0];
    $('clkEvents').textContent = last ? `${last.id}: ${last.ev} (${fmtClock(last.t)})` : '';
    const cs = [...P.skr.values()].filter(Boolean), sk = !skrOn() ? 'Seeker: simple range curve.' : `Seeker: acoustic (active sonar as set below). ${cs.length} curve${cs.length === 1 ? '' : 's'} built${P.skrBusy.size ? ', ' + P.skrBusy.size + ' building' : ''}` + (P.skrLast ? `; latest 50 % range ${(P.skrLast.half / 914.4).toFixed(1)} kyd (seeker at ${P.skrLast.zs} m, target at ${P.skrLast.zt} m, ${P.skrLast.f / 1000} kHz, ${P.skrLast.SL} dB)` : '') + (P.skrStat.miss ? `; ${P.skrStat.miss} look${P.skrStat.miss === 1 ? '' : 's'} used the simple curve while waiting` : '') + '.';
    $('wpSkrInfo').textContent = sk; const tNow = C().t, ds = state._decoys.filter(d => decoyActive(d, tNow));
    $('wpList').innerHTML = state._torps.map(q => `<b>${htmlEsc(q.id)}</b> from ${htmlEsc(q.from)}: ${st[q.status] || q.status}, ${(q.travelled / 914.4).toFixed(1)} kyd run`).join('<br>') + (ds.length ? '<br>' + ds.map(d => `<b>${htmlEsc(d.id)}</b> decoy from ${htmlEsc(d.from)}: ${Math.max(0, Math.round(d.t0 + d.life - tNow))} s left`).join('<br>') : '') + (state._wpnEvents.length ? '<br><br>' + state._wpnEvents.slice(-8).map(e => `${fmtClock(e.t)} ${htmlEsc(e.id)} ${htmlEsc(e.ev)}`).join('<br>') : '');
  }
  function launchNow() {
    const lp = state.platforms.find(p => p.id === $('wpLauncher').value); if (!lp) return; const c = C(), brg = ((+$('wpBrg').value || 0) % 360 + 360) % 360;
    const r = launchFrom(state._torps, lp, brg, c.t, { pattern: $('wpPat').value, seeker: seekerSettings() }); if (r.error) { onStatus(r.error, false); return; }
    state._torps.push(r.torp); record({ t: c.t, kind: 'torp', from: lp.id, bearing: brg, pattern: $('wpPat').value }); state._torpTrail[r.torp.id] = [[r.torp.x, r.torp.y]]; prefetchSeeker(r.torp); state._wpnEvents.push({ t: c.t, id: r.torp.id, ev: r.torp.log[0].ev }); syncWpn(); draw();
  }
  function drawDecoys(ctx, L) {
    const c = state._clock, now = c ? c.t : 0; ctx.save(); ctx.font = '11px sans-serif';
    for (const d of state._decoys || []) { if (!decoyActive(d, now)) continue; const [x, y] = toPx(L, d.x, d.y); ctx.strokeStyle = '#e0a800'; ctx.fillStyle = '#e0a800'; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.4 + 0.6 * Math.min(1, (d.t0 + d.life - now) / 120); ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 5); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.stroke(); ctx.fillText(d.id, x + 7, y + 4); }
    ctx.globalAlpha = 1; ctx.setLineDash([3, 3]); ctx.strokeStyle = cssv('--tgt'); for (const id of Object.keys(state._evading || {})) { const p = state.platforms.find(q => q.id === id); if (!p) continue; const [x, y] = toPx(L, p.x, p.y); ctx.beginPath(); ctx.arc(x, y, 12, 0, 7); ctx.stroke(); ctx.fillStyle = cssv('--tgt'); ctx.fillText('evading', x + 14, y + 14); }
    ctx.restore();
  }
  function drawTorps(ctx, L) {
    drawDecoys(ctx, L); if (!state._torps || !state._torps.length) return; ctx.save(); const rm = wpRangeM();
    for (const q of state._torps) {
      const col = q.status === 'hit' ? '#d11f45' : q.status === 'homing' ? '#ff7b54' : q.status === 'expired' ? '#7f98a1' : '#e0a800', tr = state._torpTrail[q.id] || [];
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); tr.forEach((pt, i) => { const [x, y] = toPx(L, pt[0], pt[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); const [qx, qy] = toPx(L, q.x, q.y); ctx.lineTo(qx, qy); ctx.stroke();
      if (q.status === 'search' || q.status === 'homing') { const a0 = (q.course - q.p.beamH / 2) * Math.PI / 180, a1 = (q.course + q.p.beamH / 2) * Math.PI / 180, rp = rm * L.k; ctx.globalAlpha = 0.18; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(qx, qy); ctx.arc(qx, qy, rp, a0 - Math.PI / 2, a1 - Math.PI / 2); ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1; }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(qx, qy, 4, 0, 7); ctx.fill(); ctx.font = '11px sans-serif'; ctx.fillText(q.id + (q.status === 'hit' ? ' HIT' : ''), qx + 6, qy - 6);
    }
    ctx.restore();
  }
  function drawTracks(ctx, L) {
    if (!$('trkShow').checked || !P.trk) return; const c = state._clock, now = c ? c.t : 0, col = cssv('--tgt');
    ctx.save();
    for (const m of P.meas || []) { if (now - m.t > 900) continue; const [sx, sy] = toPx(L, m.sx, m.sy); ctx.globalAlpha = 0.65 * (1 - (now - m.t) / 900) + 0.1; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      if (m.kind === 'fix') { const [x, y] = toPx(L, m.z.x, m.z.y); ctx.beginPath(); ctx.arc(x, y, 2.5, 0, 7); ctx.fill(); } else { const rec = P.trk.tracks[m.contactId], d = rec ? Math.hypot(rec.trk.x[0] - m.sx, rec.trk.x[1] - m.sy) : 20 * 1852, ex = m.sx + d * 1.15 * Math.sin(m.bearing), ey = m.sy + d * 1.15 * Math.cos(m.bearing), [x, y] = toPx(L, ex, ey); ctx.setLineDash([1, 4]); ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]); } }
    ctx.globalAlpha = 1;
    for (const rec of Object.values(P.trk.tracks)) {
      const h = rec.hist, last = h[h.length - 1]; if (!last || last.brk) continue; const col2 = last.status === 'lost' ? cssv('--muted') : col;
      let seg = []; for (let i = h.length - 1; i >= 0 && !h[i].brk; i--) seg.unshift(h[i]);
      ctx.strokeStyle = col2; ctx.lineWidth = 2; ctx.setLineDash(last.status === 'tentative' ? [3, 3] : []); ctx.beginPath(); seg.forEach((q, i) => { const [x, y] = toPx(L, q.x, q.y); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
      const [x, y] = toPx(L, last.x, last.y), el = Math.max(2, last.major * L.k), el2 = Math.max(2, last.minor * L.k); ctx.beginPath(); ctx.ellipse(x, y, el, el2, (last.brg - 90) * Math.PI / 180, 0, 7); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x, y, 4, 0, 7); ctx.fillStyle = cssv('--plotbg'); ctx.fill(); ctx.stroke();
      const tm = tmaFor(Object.keys(P.trk.tracks).find(k => P.trk.tracks[k] === rec), rec); if (tm && !tm.a.keepCourse) { const o = own(), th = tm.a.best.course * Math.PI / 180, [ox, oy] = toPx(L, o.x, o.y), [ex, ey] = toPx(L, o.x + tm.sp * TMA_H * Math.sin(th), o.y + tm.sp * TMA_H * Math.cos(th)); ctx.save(); ctx.strokeStyle = cssv('--accent'); ctx.lineWidth = 2.5; ctx.setLineDash([8, 5]); ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]); const ang = Math.atan2(ey - oy, ex - ox); ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - 10 * Math.cos(ang - 0.4), ey - 10 * Math.sin(ang - 0.4)); ctx.lineTo(ex - 10 * Math.cos(ang + 0.4), ey - 10 * Math.sin(ang + 0.4)); ctx.closePath(); ctx.fillStyle = cssv('--accent'); ctx.fill(); ctx.restore(); }
      const vx = Math.sin(last.course * Math.PI / 180) * last.speed * 600, vy = Math.cos(last.course * Math.PI / 180) * last.speed * 600, [x2, y2] = toPx(L, last.x + vx, last.y + vy); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.restore();
  }
  function clearDet() { P.trk = null; P.meas = []; state._det = null; P.recQ = []; P.recDropped = 0; P.recFailed = 0; P.detSig = null; const c = state._clock; if (c) c.recNext = 0; drawDet(); }
  function drawDet() {
    const cv = $('detChart'); if (!cv) return; const { ctx, w, h } = fitCanvas(cv), D = state._det || [], th = state.det.threshold / 100, allP = pairs(), ss = sensorList(state.platforms, state.sensorId), mode = $('detMode') ? $('detMode').value : 'both'; ctx.clearRect(0, 0, w, h);
    { const sel = $('detSensor'), sig = ss.map(x => x.id + x.name).join('|'); if (sel.dataset.sig !== sig) { const cur = sel.value; sel.innerHTML = ss.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join(''); sel.dataset.sig = sig; sel.value = ss.some(x => x.id === cur) ? cur : ss.length ? ss[0].id : ''; } sel.parentElement.hidden = ss.length < 2; }
    const chosen = allP.filter(k => ss.length < 2 || k.sensorId === $('detSensor').value), cl = allP;
    const m = { l: 40, r: 10, t: 8, b: 22 }, tmax = Math.max(600, D.length ? D[D.length - 1].t : 0, (state._clock || {}).t || 0), X = t => m.l + (w - m.l - m.r) * t / tmax, Y = v => m.t + (h - m.t - m.b) * (1 - v);
    ctx.strokeStyle = cssv('--grid'); ctx.fillStyle = cssv('--muted'); ctx.font = '10px ' + cssv('--mono'); ctx.lineWidth = 1; ctx.textAlign = 'right';
    for (const v of [0, 0.25, 0.5, 0.75, 1]) { ctx.beginPath(); ctx.moveTo(m.l, Y(v)); ctx.lineTo(w - m.r, Y(v)); ctx.stroke(); ctx.fillText(Math.round(v * 100) + '%', m.l - 4, Y(v) + 3); }
    ctx.textAlign = 'center'; const stepT = nice(tmax, 6); for (let t = 0; t <= tmax; t += stepT) ctx.fillText(t >= 3600 ? (t / 3600).toFixed(1) + ' h' : Math.round(t / 60) + ' min', X(t), h - 6);
    ctx.strokeStyle = cssv('--fg2'); ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(m.l, Y(th)); ctx.lineTo(w - m.r, Y(th)); ctx.stroke(); ctx.setLineDash([]);
    const lines = [], sw = i => `<span style="display:inline-block;width:10px;height:10px;background:${PALETTE[i]};border-radius:2px;margin-right:4px"></span>`, tf = t => t == null ? 'not yet' : fmtClock(t);
    cl.forEach(k => {
      const i = chosen.indexOf(k), ser = seriesFor(D, k.id); if (!ser.length) return; const draw = (key, dash) => { if (i < 0 || i >= PALETTE.length) return; ctx.strokeStyle = PALETTE[i]; ctx.lineWidth = 1.8; ctx.setLineDash(dash); ctx.beginPath(); ser.forEach((q, j) => { const x = X(q.t), y = Y(q[key]); j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke(); ctx.setLineDash([]); };
      if (mode !== 'active') draw('pd1', [6, 4]); if (mode !== 'passive') draw('pd2', []);
      const S = summariseSeries(ser, th), rg = q => q.first == null ? '' : ` at ${under(q.firstRange)}`;
      lines.push(`${i >= 0 && i < PALETTE.length ? sw(i) : '<span style="display:inline-block;width:10px"></span> '}<b>${esc(k.name)}</b>: passive first detection ${tf(S.passive.first)}${rg(S.passive)} (${(S.passive.fraction * 100).toFixed(0)} % of samples); active ${tf(S.active.first)}${rg(S.active)} (${(S.active.fraction * 100).toFixed(0)} %)`);
    });
    const pend = P.recQ ? P.recQ.length : 0, foot = `${D.length} samples about every ${REC_EVERY} s of simulated time${pend ? ', ' + pend + ' waiting to compute' : ''}${P.recDropped ? ', ' + P.recDropped + ' skipped (queue full)' : ''}${P.recFailed ? ', ' + P.recFailed + ' failed to compute' : ''}. Dashed = passive, solid = active. Draft-quality radials; active PD includes reverberation when switched on; every contact uses the Target group's source/echo settings and its own depth (surface ships at 5 m). Changing the sonar, target, noise or terrain restarts the record.`;
    $('detText').innerHTML = D.length ? lines.join('<br>') + '<br>' + foot + trackText() : 'Press Run or +1 min to start recording. A sample is taken about every minute of simulated time for every sensor against every other-side surface ship or submarine (the target unit is always included).';
    $('detCsv').disabled = !D.length;
  }
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function downloadCsv() {
    saveGeneratedFile('sonar-tda-detection.csv', csvOf(state._det || [], pairs()), 'text/csv');
  }

  // ---------- platform list editor ----------
  const isAir = p => p.kind === 'helicopter' || p.kind === 'fixedwing';
  function syncPlatUI() {
    syncRoleUI(); const L = state.platforms, sel = $('pfList'), want = L.map((p, i) => `${i + 1} ${p.name}`).join('\u0001');
    if (sel.dataset.sig !== want) { sel.innerHTML = ''; L.forEach((p, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${i + 1}. ${p.name}`; sel.appendChild(o); }); sel.dataset.sig = want; }
    if (P.sel >= L.length) P.sel = 0; const p = L[P.sel]; sel.value = String(P.sel);
    if (document.activeElement !== $('pfName')) $('pfName').value = p.name; $('pfSide').value = p.side; $('pfKind').value = p.kind;
    { const cs = $('pfCls'), opts = [['', 'None (instant)'], ...Object.entries(PLATFORM_CLASSES).filter(([, C]) => C.kind === p.kind).map(([k, C]) => [k, C.label || k])], sig = p.kind; if (cs.dataset.sig !== sig) { cs.innerHTML = ''; for (const [v, l] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = l; cs.appendChild(o); } cs.dataset.sig = sig; } cs.value = p.cls && PLATFORM_CLASSES[p.cls] && PLATFORM_CLASSES[p.cls].kind === p.kind ? p.cls : ''; }
    const air = isAir(p), isT = p.id === state.targetId && p.kind === 'submarine';
    $('pfZLabel').textContent = air ? 'Altitude' : 'Depth'; $('pfZUnit').textContent = air ? 'ft' : 'm';
    if (isT) p.z = state.target.depth; if (document.activeElement !== $('pfZ')) $('pfZ').value = air ? Math.round(-p.z / FT_M) : Math.round(p.z);
    $('pfZ').disabled = false; $('pfZ').title = isT ? 'Target unit: its depth is also the Target depth of the Section view' : '';
    /* v78 real position of the unit (only when the area has one) */
    { const geo = !!state.area.geo; $('pfPosL').hidden = !geo; if (geo) { const q = latLonOf(state.area, p); if (document.activeElement !== $('pfLat')) $('pfLat').value = wmFmt(q.lat, true); if (document.activeElement !== $('pfLon')) $('pfLon').value = wmFmt(q.lon, false); } }
    $('pfDel').disabled = !canRemove(L, P.sel); $('pfAdd').disabled = !canAdd(L); $('pfUp').disabled = P.sel <= 0; $('pfDown').disabled = P.sel >= L.length - 1;
    syncSensorUI(); syncLoadUI();
    const probs = platformProblems(state.area, p), nw = (p.waypoints || []).length; $('pfWp').setAttribute('aria-pressed', String(!!P.wpMode)); $('pfWp').textContent = P.wpMode ? 'Done adding' : 'Add waypoints'; $('plan').style.cursor = P.wpMode ? 'copy' : 'crosshair';
    $('pfNote').textContent = classNote(p) + (P.wpMode ? 'Click the map to add waypoints for ' + p.name + '. ' : '') + (nw ? nw + ' waypoint' + (nw > 1 ? 's' : '') + ' left. ' : '') + (probs.length ? 'Check: ' + probs.join('; ') : (p.id === state.sensorId ? 'Sensor unit: the Section view and the coverage overlay use its sonar.' : contactList(state.platforms, state.sensorId, state.targetId).some(k => k.index === P.sel) ? (p.id === state.targetId ? 'Target unit: the Section view looks toward it; ' : '') + 'recorded in the detection chart as a contact (uses the Target group settings).' : 'Not a detection contact of the sensor unit (only the target unit and other-side surface ships or submarines are).'));
  }
  // Class summary for the platform note: turning circle radius (surface distance, nm; aircraft at cruise speed) and speed limits (generic placeholders).
  function classNote(p) {
    const Cl = p.cls && PLATFORM_CLASSES[p.cls]; if (!Cl) return 'No class: moves and turns instantly as ordered. ';
    if (Cl.kind === 'buoy') return `${Cl.label}: drifts in place, no propulsion. `;
    const air = Cl.kind === 'helicopter' || Cl.kind === 'fixedwing', v = (air ? Cl.cruiseKn : Math.min(Cl.cruiseKn, Cl.maxSpeedKn)) * KN, R = turnRadiusM(Cl, v);
    const rTxt = R > 0 ? `${(R / NM_M).toFixed(2)} nm (${Math.round(R)} m)${air ? ` at ${Cl.cruiseKn} kn` : ''}` : 'turns on the spot';
    return `${Cl.label}: turning circle radius ${rTxt}, max speed ${Cl.maxSpeedKn} kn${Cl.minSpeedKn ? `, min ${Cl.minSpeedKn} kn` : ''}${Cl.maxDepthM ? `, max depth ${Cl.maxDepthM} m` : ''}. `;
  }
  // Predicted track of a classed platform still turning toward (or accelerating to) its ordered course and speed: the dynamics stepped ahead on a copy.
  function predictedTrack(p) {
    const Cl = p.cls && PLATFORM_CLASSES[p.cls], o = p.order; if (!Cl || !o || Cl.kind === 'buoy' || !(p.speed > 0.2)) return null;
    const dc = Number.isFinite(o.course) ? Math.abs(((o.course - p.course + 540) % 360) - 180) : 0; if (dc < 2 && !(p.waypoints && p.waypoints.length && Math.abs(p.rudder || 0) > 0.05)) return null;
    let q = { ...p }; const pts = [[q.x, q.y]], dt = 5;
    for (let t = 0; t < 600; t += dt) { q = stepDynamics(q, dt); pts.push([q.x, q.y]); const e = Number.isFinite(o.course) ? Math.abs(((o.course - q.course + 540) % 360) - 180) : 0; if (e < 1 && t > 30 && Math.abs(q.rudder || 0) < 0.02) { for (let k = 0; k < 24; k++) { q = stepDynamics(q, dt); pts.push([q.x, q.y]); } break; } }
    return pts;
  }
  const SF = [['psDepth', 'depth'], ['psF', 'f'], ['psB', 'B'], ['psDI', 'DI'], ['psSL', 'SL'], ['psBeamV', 'beamV'], ['psTilt', 'tilt']], DEFAULT_SENSOR = SENSOR_PRESET_FOR_KIND;
  // Sensor unit / target unit selects at the top of the Units tab.
  function syncRoleUI() {
    const L = state.platforms, sig = L.map(p => p.id + '\u0002' + p.name + (p.sonar ? '+' : '')).join('\u0001') + '|' + state.sensorId + '|' + state.targetId, rs = $('roleSensor'), rt = $('roleTarget'); if (!rs) return;
    if (rs.dataset.sig !== sig) {
      rs.innerHTML = L.map(p => `<option value="${htmlEsc(p.id)}">${htmlEsc(p.name)}${p.sonar ? '' : ' (no sonar yet)'}</option>`).join('');
      rt.innerHTML = '<option value="">None: a chosen bearing</option>' + L.filter(p => p.id !== state.sensorId).map(p => `<option value="${htmlEsc(p.id)}">${htmlEsc(p.name)}</option>`).join(''); rs.dataset.sig = sig; }
    rs.value = state.sensorId || ''; rt.value = state.targetId || '';
  }
  // v93: the unit's load and (helicopters) the ship it is based on, for Play it out (sim/loadout.js); empty fields = the class default
  const loadDefault = (p, k) => { const D = efsDefaultLoad(p); if (!D) return ''; if (k === 'lwt' || k === 'hwt') return (D.weapons || {})[k] || 0; if (k === 'decoys') return D.decoys || 0; if (k === 'buoyP' || k === 'buoyA') return (D.buoys || {})[k] || 0; if (k === 'enduranceH') return D.enduranceS ? D.enduranceS / 3600 : ''; return ''; };
  function syncLoadUI() {
    const p = state.platforms[P.sel], box = $('planLoads'); if (!p || !box) return;
    if (p.loadout) { const c = cleanLoadout(p.loadout, p.kind, p.cls); if (c) p.loadout = c; else delete p.loadout; } cleanBasing(p); /* after a kind or class change */
    const F = loadFieldsFor(p.kind, p.cls); box.hidden = !F.length || p.side === 'neutral'; if (box.hidden) return;
    const g = $('plGrid'), sig = p.id + '|' + p.kind + '|' + (p.cls || '') + '|' + F.join();
    if (g.dataset.sig !== sig) { g.innerHTML = F.map(k => { const L = LOAD_FIELDS[k]; return `<label title="${esc(L.label)}: empty = the class default">${esc(L.short)} <span class="ofin"><input type="number" data-load="${k}" min="${L.min}" max="${L.max}" step="${L.step}" style="width:60px">${L.unit ? ' ' + L.unit : ''}</span></label>`; }).join(''); g.dataset.sig = sig; }
    for (const inp of g.querySelectorAll('input[data-load]')) { const k = inp.dataset.load, v = p.loadout && p.loadout[k]; inp.placeholder = String(loadDefault(p, k)); if (document.activeElement !== inp) inp.value = v === undefined ? '' : v; }
    const D = efsDefaultLoad(p); $('plDefault').textContent = D ? `(class default: ${(PLATFORM_CLASSES[D.cls] || {}).label || D.cls})` : ''; $('plReset').hidden = !p.loadout;
    const helo = p.kind === 'helicopter'; $('plHeloRow').hidden = !helo;
    if (helo) {
      const decks = heloDecks(state.platforms, p.side), hs = $('plHome'), hsig = decks.map(q => q.id + q.name).join('|') + '|' + p.side;
      if (hs.dataset.sig !== hsig) { hs.innerHTML = '<option value="">Nearest warship</option>' + decks.map(q => `<option value="${esc(q.id)}">${esc(q.name)}</option>`).join(''); hs.dataset.sig = hsig; }
      hs.value = p.home && decks.some(q => q.id === p.home) ? p.home : ''; if (document.activeElement !== $('plReady')) $('plReady').value = Number.isFinite(p.readyMin) ? p.readyMin : '';
    }
    const ship = p.kind === 'surface' && p.cls !== 'merchant'; $('plShipRow').hidden = !ship;
    if (ship) { const hs = state.platforms.filter(q => q.kind === 'helicopter' && q.side === p.side && q.home === p.id); $('plHelos').textContent = hs.length ? `Helicopters based here: ${hs.map(q => q.name + (Number.isFinite(q.readyMin) ? ` (ready ${q.readyMin} min)` : '')).join(', ')}.` : 'No helicopter is set to this ship (a helicopter with "Nearest warship" may still use it).'; $('plAddHelo').disabled = !canAdd(state.platforms); }
  }
  function setupLoads(lock) {
    $('plGrid').addEventListener('input', e => { const k = e.target.dataset && e.target.dataset.load, p = state.platforms[P.sel]; if (!k || !p) return; const lo = { ...(p.loadout || {}) }; if (e.target.value === '') delete lo[k]; else if (Number.isFinite(+e.target.value)) lo[k] = +e.target.value; else return; const c = cleanLoadout(lo, p.kind, p.cls); if (c) p.loadout = c; else delete p.loadout; $('plReset').hidden = !p.loadout; });
    $('plGrid').addEventListener('change', () => syncLoadUI());
    $('plReset').addEventListener('click', () => { const p = state.platforms[P.sel]; if (p) delete p.loadout; syncLoadUI(); });
    $('plHome').addEventListener('change', e => { const p = state.platforms[P.sel]; if (!p) return; if (e.target.value) p.home = e.target.value; else delete p.home; cleanBasing(p); syncLoadUI(); });
    $('plReady').addEventListener('input', e => { const p = state.platforms[P.sel]; if (!p) return; if (e.target.value === '') delete p.readyMin; else p.readyMin = +e.target.value; cleanBasing(p); });
    $('plAddHelo').addEventListener('click', () => { const s = state.platforms[P.sel]; if (!s || lock() || !canAdd(state.platforms)) return; const h = newPlatform(state.platforms, 'helicopter'); const n = state.platforms.filter(q => q.kind === 'helicopter' && q.home === s.id).length;
      Object.assign(h, { side: s.side, x: s.x, y: s.y, course: s.course, speed: 0, home: s.id, name: `${s.name} helo${n ? ' ' + (n + 1) : ''}`.slice(0, 40) }); state.platforms.push(h); P.sel = state.platforms.length - 1; syncClockUI(); draw(); onStatus(`${h.name} added, based on ${s.name}. Set its load and ready time below.`, false); });
  }
  // v92: the sonar shown in the editor (P.sonEdit, an index into unitSonars) is not necessarily the one in use (sonarSelOf)
  const edSonar = p => { const L = unitSonars(p); if (!L.length) return null; if (!(P.sonEditOf === p.id && P.sonEdit < L.length)) { P.sonEditOf = p.id; P.sonEdit = sonarSelOf(p); } return L[P.sonEdit]; };
  function syncSensorUI() {
    const p = state.platforms[P.sel], own0 = p.id === state.sensorId, is = !!p.sonar;
    $('pfIsSensor').checked = is; $('pfIsSensor').disabled = own0; $('pfIsSensor').title = own0 ? 'This is the sensor unit: choose another sensor unit before removing its sonar' : '';
    $('planSensor').hidden = !is; if (!is) return;
    const L = unitSonars(p), sn = edSonar(p), inUse = sonarSelOf(p), sig = p.id + '|' + inUse + '|' + L.map(sonarName).join('\u0001'), ls = $('psList');
    if (ls.dataset.sig !== sig) { ls.innerHTML = L.map((x, i) => `<option value="${i}">${i + 1} ${esc(sonarName(x))}${L.length > 1 && i === inUse ? ' (in use)' : ''}</option>`).join(''); ls.dataset.sig = sig; }
    ls.value = String(P.sonEdit); $('psAdd').disabled = L.length >= UNIT_MAX_SONARS; $('psDel').hidden = L.length < 2; $('psUse').hidden = L.length < 2; $('psUse').disabled = P.sonEdit === inUse;
    $('psPreset').value = SONAR_PRESETS[sn.preset] ? sn.preset : '';
    if (document.activeElement !== $('psName')) { $('psName').value = sn.name || ''; $('psName').placeholder = SONAR_PRESETS[sn.preset] ? SONAR_PRESETS[sn.preset].label : 'name'; }
    for (const [id, k] of SF) if (document.activeElement !== $(id)) $(id).value = Math.round(sn[k] * 10) / 10;
    $('psHint').textContent = 'Source level 0 = passive only.' + (L.length > 1 ? ` Each sonar detects on its own: the coverage map and the detection log count all ${L.length}; the Section shows the one in use${own0 ? '' : ' when this unit is the sensor unit'}. A towed array or dipping sonar sets its own depth here.` : '');
  }
  // ---------- sonobuoy field design (v75, sim/buoyfield.js): spacing, number, depth and drop plan from the physics ----------
  // One buoy's draft radial fan at the field centre (same chain as the coverage map), moved to every buoy position; each candidate depth is compared.
  async function bfdField(sonar, at, cancelled) {
    const cfg = { area: state.area, platform: { x: at.x, y: at.y }, ocean: state.ocean, bathyBase: state.bathy, rangeDep: state.rangeDep, reverb: state.reverb,
      sonar: { depth: sonar.depth, f: sonar.f, beamV: sonar.beamV, tilt: sonar.tilt }, windMS: state.noise.wind, rmax: state.view.rmax, nRadials: 24, shadowFloor: state.view.shadowFloor ?? 30 };
    const fan = await computeFanProgressive(cfg, { run: pool().run, cache: P.covCache, maxInFlight: nW, isCancelled: cancelled }, ['draft']);
    if (!fan || fan.cancelled) return null;
    const dcfg = makeConfig(sonar), pdCurve = makePd(sonar), nl = noiseLevels(dcfg);
    return planField(fan, { zt: state.target.depth, area: state.area, platform: cfg.platform, rmax: state.view.rmax, cfg: dcfg, pdCurve, nl, n: 121 });
  }
  const bfdNum = (id, lo, hi, d) => { const v = +$(id).value; return Number.isFinite(v) && $(id).value !== '' ? Math.min(hi, Math.max(lo, v)) : d; };
  function bfdGeo(purpose) {
    if (P.box) return { geo: bfdGeoFromBox(purpose, P.box), from: 'the search box' };
    const c = state.platforms[P.sel] || state.platforms[0];
    return { geo: bfdGeoAbout(purpose, { x: c.x, y: c.y }, bfdNum('bfdSize', 1, 120, 20), bfdNum('bfdBrg', 0, 359, 90)), from: c.name };
  }
  const bfdCentre = (purpose, geo) => (purpose === 'barrier' ? { x: (geo.a.x + geo.b.x) / 2, y: (geo.a.y + geo.b.y) / 2 } : purpose === 'ring' ? geo.c : { x: (geo.box.x0 + geo.box.x1) / 2, y: (geo.box.y0 + geo.box.y1) / 2 });
  const bfdKyd = m => (m / 914.4).toFixed(1);
  async function bfdRunNow() {
    const D = P.bfd = { token: ((P.bfd && P.bfd.token) || 0) + 1, busy: true, res: null }, my = D.token, cancelled = () => !P.bfd || P.bfd.token !== my, out = $('bfdOut');
    $('bfdRun').disabled = true; $('bfdStop').hidden = false; $('bfdLay').disabled = true;
    try {
      const purpose = BFD_PURPOSES[$('bfdPurpose').value] ? $('bfdPurpose').value : 'barrier', { geo, from } = bfdGeo(purpose), ctr = bfdCentre(purpose, geo), cp = covParams();
      const preset = SONAR_PRESETS[$('bfdPreset').value] ? $('bfdPreset').value : 'buoy', mode = $('bfdMode').value, water = terrainDepth(state.area, ctr.x, ctr.y);
      const depths = [...new Set(String($('bfdDepths').value).split(/[ ,;]+/).map(Number).filter(v => Number.isFinite(v) && v >= 2 && v <= 6000).map(Math.round))].slice(0, 6), ok = depths.filter(z => z < water - 1);
      if (!ok.length) { out.textContent = `No listed depth fits the water at the field centre (${Math.round(water)} m).`; return; }
      const opt = { purpose, geo, possible: cp.lo, probable: cp.hi, speedKn: bfdNum('bfdKn', 1, 30, 6), goal: bfdNum('bfdGoal', 10, 100, 80) / 100, nMin: purpose === 'ring' ? 3 : 2, nMax: bfdNum('bfdMax', 2, 40, 20) };
      const tried = [];
      for (const [k, z] of ok.entries()) {
        out.textContent = `Computing one buoy at ${z} m (${k + 1} of ${ok.length})…`;
        const sonar = { ...sonarFromPreset(preset), depth: z }, F = await bfdField(sonar, ctr, cancelled); if (cancelled()) return; if (!F) continue;
        const g = bfdLookup(F, mode), rg = bfdRanges(g, cp.hi);
        if (!(rg.median > 0)) { tried.push({ depth: z, sonar, rg, sw: null }); continue; }
        await new Promise(r => setTimeout(r, 0)); if (cancelled()) return;
        tried.push({ depth: z, sonar, rg, g, sw: bfdSweep({ ...opt, g }) });
      }
      const live = tried.filter(t => t.sw);
      if (!live.length) { D.res = { purpose, geo, from, tried, none: true }; return; }
      const meets = t => t.sw.pick.why === 'goal';
      live.sort((a, b) => (meets(b) - meets(a)) || (meets(a) ? a.sw.pick.n - b.sw.pick.n : 0) || b.sw.pick.row.metric - a.sw.pick.row.metric || a.depth - b.depth);
      const best = live[0];
      D.res = { purpose, geo, from, ctr, tried, best, mode, preset, chosen: best.sw.pick.row, opt };
    } catch (e) { out.textContent = 'Design failed: ' + e.message; console.error(e); }
    finally { if (P.bfd && P.bfd.token === my) { P.bfd.busy = false; $('bfdRun').disabled = false; $('bfdStop').hidden = true; bfdShow(); draw(); } }
  }
  function bfdAircraft() {
    const sd = side(), air = state.platforms.filter(p => (p.kind === 'helicopter' || p.kind === 'fixedwing') && p.side === sd);
    return air[0] || null;
  }
  function bfdShow() {
    const out = $('bfdOut'), R = P.bfd && P.bfd.res; $('bfdClear').disabled = !R; $('bfdLay').disabled = !(R && R.chosen);
    if (!R) return;
    const unit = { barrier: 'crossings held', ring: 'escapes held', area: 'of the area probable' }[R.purpose];
    const depthRows = R.tried.map(t => `<tr${t === R.best ? ' class="on"' : ''}><td>${t.depth} m</td><td>${t.rg.median > 0 ? bfdKyd(t.rg.median) : '–'}</td><td>${t.rg.worst > 0 ? bfdKyd(t.rg.worst) : '–'}</td><td>${t.rg.furthest > 0 ? bfdKyd(t.rg.furthest) : '–'}</td><td>${t.sw ? t.sw.pick.n : '–'}</td><td>${t.sw ? pct(t.sw.pick.row.metric) : '–'}</td></tr>`).join('');
    const head = `<b>One buoy</b> (${esc(SONAR_PRESETS[R.preset || 'buoy'] ? SONAR_PRESETS[R.preset || 'buoy'].label : 'buoy')}, ${R.mode || 'passive'}, target ${state.target.depth} m, probable at ${Math.round(covParams().hi * 100)} %):<div class="bfdT"><table><tr><th>Depth</th><th>Range, median</th><th>worst bearing</th><th>furthest</th><th>Buoys</th><th>${unit}</th></tr>${depthRows}</table></div><span>Ranges in kyd: the first zone (where the chance first drops under probable) and the furthest range above it.</span>`;
    if (R.none) { out.innerHTML = head + '<br><b>No listed depth reaches the probable threshold for this target.</b> Try another sensor, active listening, or lower the probable threshold (Coverage tab).'; return; }
    const B = R.best, rows = B.sw.rows, moving = R.purpose !== 'area';
    const tbl = `<div class="bfdT"><table><tr><th>Buoys</th><th>Spacing</th>${moving ? '<th>Best moment</th><th>Looks</th><th>Held</th><th>Gaps</th>' : '<th>Probable</th><th>Possible</th><th>Mean</th>'}</tr>${rows.map(r => `<tr data-n="${r.count}"${r === R.chosen ? ' class="on"' : ''}><td>${r.count}</td><td>${(r.spacing / NM_M).toFixed(1)} nm</td>${moving ? `<td>${pct(r.best)}</td><td>${pct(r.looks)}</td><td>${pct(r.heldBest)}</td><td>${r.gaps.length ? r.gaps.length : '–'}</td>` : `<td>${pct(r.green)}</td><td>${pct(r.yellow)}</td><td>${pct(r.mean)}</td>`}</tr>`).join('')}</table></div>`;
    const pick = B.sw.pick, rule = bfdRuleSpacing(R.purpose, B.rg.median);
    const g100 = `${Math.round(R.opt.goal * 100)} %`, why = pick.why === 'goal' ? `the fewest that meet your ${g100} goal` : pick.why === 'knee' ? `the ${g100} goal is out of reach: the best is ${pct(pick.top)}, and more than this adds under 3 points` : `the ${g100} goal is not met with up to ${pick.n}${pick.needed ? `; roughly ${pick.needed} would be needed (a straight-line guess)` : ''}, or a longer-range sensor`;
    const ac = bfdAircraft(), dp = bfdDropPlan(R.chosen.pts, ac ? { x: ac.x, y: ac.y } : null, bfdNum('bfdAc', 60, 400, 120), bfdNum('bfdLife', 0.5, 24, 4));
    P.bfd.drop = dp;
    out.innerHTML = head + `<br><b>${pick.why === 'goal' ? 'Recommended' : 'Best found'}: ${pick.n} buoys at ${B.depth} m, ${(pick.row.spacing / NM_M).toFixed(1)} nm apart</b> (${why}; rule of thumb from the median range: ${(rule / NM_M).toFixed(1)} nm). Field from ${esc(R.from)}. Click a row to choose another number; the map shows the chosen field.` + tbl +
      (moving ? `<span>Tracks at ${R.opt.speedKn} kn${R.purpose === 'barrier' ? ' cross the line square-on and 30° either side' : ' run out from the datum in every direction'}. <i>Best moment</i>: the best single-look chance along the track (a floor). <i>Looks</i>: independent looks every 5 min of track (a ceiling). <i>Held</i>: tracks whose best moment reaches probable. <i>Gaps</i>: places where it stays under possible.</span>` : '<span>Single-look coverage of the box for a submarine that stays put.</span>') +
      `<br><b>Drop plan${ac ? ` for ${esc(ac.name)}` : ''}</b>: ${esc(bfdDropWords(dp, R.chosen.pts.length))}<br><span>One buoy's field is computed at the centre and moved to every position (same water assumed across the field); after laying, Force coverage recomputes every buoy where it is.</span>`;
    out.querySelectorAll('tr[data-n]').forEach(tr => tr.addEventListener('click', () => { const r = R.best.sw.rows.find(q => q.count === +tr.dataset.n); if (r) { R.chosen = r; bfdShow(); draw(); } }));
  }
  function drawBfd(ctx, L) {
    const R = P.bfd && P.bfd.res; if (!R || !R.chosen) return;
    ctx.save(); ctx.strokeStyle = cssv('--fg'); ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]);
    if (R.purpose === 'barrier') { const [ax, ay] = toPx(L, R.geo.a.x, R.geo.a.y), [bx, by] = toPx(L, R.geo.b.x, R.geo.b.y); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
    else if (R.purpose === 'ring') { const [cx, cy] = toPx(L, R.geo.c.x, R.geo.c.y); ctx.beginPath(); ctx.arc(cx, cy, R.geo.radius * L.k, 0, 7); ctx.stroke(); }
    else { const b = R.geo.box, [ax, ay] = toPx(L, b.x0, b.y1), [bx, by] = toPx(L, b.x1, b.y0); ctx.strokeRect(ax, ay, bx - ax, by - ay); }
    ctx.setLineDash([]);
    const rr = R.best.rg.median * L.k, dp = P.bfd.drop, order = dp ? dp.order : R.chosen.pts.map((_, i) => i);
    ctx.globalAlpha = 0.18; ctx.fillStyle = cssv('--c1');
    for (const q of R.chosen.pts) { const [x, y] = toPx(L, q.x, q.y); ctx.beginPath(); ctx.arc(x, y, Math.max(2, rr), 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1; ctx.font = '10px ' + cssv('--body'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    order.forEach((i, k) => { const q = R.chosen.pts[i], [x, y] = toPx(L, q.x, q.y); ctx.fillStyle = cssv('--plotbg'); ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = cssv('--fg'); ctx.fillText(String(k + 1), x, y + 0.5); });
    ctx.restore();
  }
  function bfdLayNow() {
    const R = P.bfd && P.bfd.res; if (!R || !R.chosen) return;
    if (C().t > 0) { onStatus('Press Reset time before adding, removing or routing platforms.', false); return; }
    const room = MAX_PLATFORMS - state.platforms.length, dp = P.bfd.drop, order = dp ? dp.order : R.chosen.pts.map((_, i) => i), sd = side() === 'red' ? 'red' : 'blue';
    let n = 0;
    for (const i of order) { if (n >= room) break; const q = R.chosen.pts[i], b = newPlatform(state.platforms, 'buoy'); Object.assign(b, { x: Math.round(q.x), y: Math.round(q.y), z: R.best.depth, side: sd, field: true, sonar: { ...R.best.sonar } }); b.name = 'Buoy ' + b.id.slice(1); state.platforms.push(b); n++; }
    $('bfdOut').insertAdjacentHTML('afterbegin', `<b>${n} buoys laid${n < order.length ? ` (stopped at the platform limit of ${MAX_PLATFORMS})` : ''}, numbered in drop order.</b> Force coverage now shows the real field.<br>`);
    P.bfd.res = null; $('bfdLay').disabled = true; P.sel = state.platforms.length - 1; syncClockUI(); draw(); drawDet(); syncCoverUI();
  }
  function setupBfd() {
    $('bfdPurpose').innerHTML = Object.entries(BFD_PURPOSES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    $('bfdPreset').innerHTML = Object.entries(SONAR_PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join(''); $('bfdPreset').value = 'buoy';
    $('bfdRun').addEventListener('click', bfdRunNow);
    $('bfdStop').addEventListener('click', () => { if (P.bfd) { P.bfd.token++; P.bfd.busy = false; } $('bfdRun').disabled = false; $('bfdStop').hidden = true; $('bfdOut').textContent = 'Stopped.'; });
    $('bfdLay').addEventListener('click', bfdLayNow);
    $('bfdClear').addEventListener('click', () => { if (P.bfd) P.bfd.res = null; $('bfdOut').textContent = ''; $('bfdClear').disabled = true; $('bfdLay').disabled = true; draw(); });
  }
  function setupSensor(lock) {
    $('psPreset').innerHTML = Object.entries(SONAR_PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
    $('pfIsSensor').addEventListener('change', e => { const p = state.platforms[P.sel]; if (p.id === state.sensorId || lock()) { syncSensorUI(); return; } if (e.target.checked) p.sonar = sonarFromPreset(DEFAULT_SENSOR[p.kind]); else delete p.sonar; syncUnitSonars(p); syncClockUI(); draw(); drawDet(); });
    /* v92: several sonars per unit */
    $('psList').addEventListener('change', e => { const p = state.platforms[P.sel]; P.sonEditOf = p.id; P.sonEdit = +e.target.value; syncSensorUI(); });
    $('psAdd').addEventListener('click', () => { const p = state.platforms[P.sel]; if (!p.sonar || lock()) return; const k = addUnitSonar(p, p.kind === 'surface' || p.kind === 'submarine' ? 'towed' : DEFAULT_SENSOR[p.kind]); if (k < 0) return; P.sonEditOf = p.id; P.sonEdit = k; sonarEdited(p); syncSensorUI(); syncClockUI(); draw(); drawDet(); onStatus(`${p.name} now carries ${unitSonars(p).length} sonars. The new one is shown below; set its type and depth.`, false); });
    $('psDel').addEventListener('click', () => { const p = state.platforms[P.sel], i = P.sonEdit, wasUse = i === sonarSelOf(p), nm = sonarName(unitSonars(p)[i]); if (lock() || !removeUnitSonar(p, i)) return; P.sonEdit = sonarSelOf(p); if (wasUse && p.id === state.sensorId && onRoles) onRoles('sensor', p.id); else sonarEdited(p); syncSensorUI(); syncClockUI(); draw(); drawDet(); onStatus(`Removed the ${nm} from ${p.name}.`, false); });
    $('psUse').addEventListener('click', () => { const p = state.platforms[P.sel], i = P.sonEdit; if (p.id === state.sensorId && onRoles) onRoles('sonar', i); else useUnitSonar(p, i); syncSensorUI(); draw(); });
    $('psName').addEventListener('input', e => { const p = state.platforms[P.sel], sn = edSonar(p); if (!sn) return; const v = e.target.value.trim().slice(0, 32); if (v) sn.name = v; else delete sn.name; syncSensorUI(); syncClockUI(); sonarEdited(p); });
    /* the sensor unit's sonar object IS the live Section sonar (app.js keeps them as one object), so it is edited in place, never replaced */
    const sonarEdited = p => { if (p.id === state.sensorId && onSonarEdited) onSonarEdited(); };
    const edInUse = p => P.sonEdit === sonarSelOf(p);
    $('psPreset').addEventListener('change', e => { const p = state.platforms[P.sel], sn = p.sonar && edSonar(p); if (!sn || lock()) { syncSensorUI(); return; } const nm = sn.name; Object.assign(sn, sonarFromPreset(e.target.value)); if (nm) sn.name = nm; syncSensorUI(); if (edInUse(p)) sonarEdited(p); draw(); drawDet(); });
    for (const [id, k] of SF) $(id).addEventListener('input', e => { const p = state.platforms[P.sel], sn = p.sonar && edSonar(p); if (!sn || e.target.value === '' || !Number.isFinite(+e.target.value)) return; if (lock()) { syncSensorUI(); return; } sn[k] = Math.min(SONAR_LIMITS[k][1], Math.max(SONAR_LIMITS[k][0], +e.target.value)); if (edInUse(p)) sonarEdited(p); drawDet(); });
  }
  function setupPlat() {
    const lock = () => { if (C().t > 0) { onStatus('Press Reset time before adding, removing or routing platforms.', false); return true; } return false; };
    setupSensor(lock); setupLoads(lock);
    $('pfWp').addEventListener('click', () => { if (!P.wpMode && lock()) return; P.wpMode = !P.wpMode; syncPlatUI(); });
    $('pfWpUndo').addEventListener('click', () => { if (lock()) return; const p = state.platforms[P.sel]; if (p.waypoints && p.waypoints.length) { p.waypoints.pop(); if (!p.waypoints.length) delete p.waypoints; } syncPlatUI(); draw(); });
    $('pfWpClear').addEventListener('click', () => { if (lock()) return; delete state.platforms[P.sel].waypoints; syncPlatUI(); draw(); });
    $('pfList').addEventListener('change', e => { P.sel = +e.target.value; syncClockUI(); draw(); });
    for (const [k, v] of Object.entries(BUOY_PATTERNS)) $('bfKind').add(new Option(v, k));
    $('bfLay').addEventListener('click', () => {
      if (lock()) return; const c = state.platforms[P.sel], room = MAX_PLATFORMS - state.platforms.length, num = (id, lo, hi, d) => { const v = +$(id).value; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
      const n = Math.min(Math.round(num('bfN', 1, MAX_BUOYS, 8)), room); if (n < 1) { $('bfNote').textContent = 'No room: the scenario is at its platform limit.'; return; }
      const pos = layPattern($('bfKind').value, { cx: c.x, cy: c.y, n, spacing: num('bfSp', 0.1, 30, 3) * NM_M, orient: num('bfOr', 0, 359, 90) }), z = num('bfZ', 10, 400, 30);
      for (const q of pos) { const b = newPlatform(state.platforms, 'buoy'); Object.assign(b, { x: Math.round(q.x), y: Math.round(q.y), z, side: c.side === 'neutral' ? 'blue' : c.side, field: true, sonar: { ...sonarFromPreset('buoy'), depth: z } }); b.name = 'Buoy ' + b.id.slice(1); state.platforms.push(b); }
      $('bfNote').textContent = `${pos.length} buoys laid${pos.length < Math.round(num('bfN', 1, MAX_BUOYS, 8)) ? ' (stopped at the platform limit)' : ''}.`; P.sel = state.platforms.length - 1; syncClockUI(); draw(); drawDet();
    });
    $('bfClear').addEventListener('click', () => { if (lock()) return; const before = state.platforms.length; for (let i = state.platforms.length - 1; i >= 0 && state.platforms.length > 1; i--) if (state.platforms[i].field) state.platforms.splice(i, 1); P.sel = Math.min(P.sel, state.platforms.length - 1); $('bfNote').textContent = `${before - state.platforms.length} removed.`; if (onRoles) onRoles('units'); syncClockUI(); draw(); drawDet(); });
    $('pfAdd').addEventListener('click', () => { if (lock() || !canAdd(state.platforms)) return; state.platforms.push(newPlatform(state.platforms)); P.sel = state.platforms.length - 1; syncClockUI(); draw(); });
    /* v95: a merchant shipping lane (sim/traffic.js): neutral merchants for Play it out's traffic */
    const trfLane = () => ({ name: $('trfName').value, headingDeg: +$('trfHdg').value, offsetNm: +$('trfOff').value, n: +$('trfN').value, spacingNm: +$('trfSp').value, speedKn: +$('trfKn').value, twoWay: $('trfTwo').checked });
    $('trfAdd').addEventListener('click', () => {
      if (lock()) return;
      const R = laneUnits(state.platforms, trfLane(), state.area.sizeM / 2);
      if (!R.placed) { $('trfNote').textContent = `No room: a scenario holds at most ${MAX_PLATFORMS} units.`; return; }
      state.platforms.push(...R.units); P.sel = state.platforms.length - 1;
      $('trfNote').textContent = `${R.placed} merchant${R.placed > 1 ? 's' : ''} added on ${R.lane.name}${R.placed < R.wanted ? ` (stopped at the limit of ${MAX_PLATFORMS} units)` : ''}${R.outside ? `; ${R.outside} start${R.outside > 1 ? '' : 's'} outside the map box` : ''}.`;
      if (onRoles) onRoles('units'); syncClockUI(); draw(); drawDet();
    });
    $('trfDel').addEventListener('click', () => {
      if (lock()) return;
      const nm = cleanLane(trfLane()).name, before = state.platforms.length;
      for (let i = state.platforms.length - 1; i >= 0 && state.platforms.length > 1; i--) if (state.platforms[i].lane === nm && state.platforms[i].side === 'neutral') state.platforms.splice(i, 1);
      P.sel = Math.min(P.sel, state.platforms.length - 1);
      $('trfNote').textContent = before === state.platforms.length ? `No ships of ${nm} to remove.` : `${before - state.platforms.length} ship${before - state.platforms.length > 1 ? 's' : ''} of ${nm} removed.`;
      if (onRoles) onRoles('units'); syncClockUI(); draw(); drawDet();
    });
    $('pfDel').addEventListener('click', () => deleteUnit(P.sel));
    $('pfUp').addEventListener('click', () => { if (lock()) return; P.sel = moveUnit(state.platforms, P.sel, -1); syncClockUI(); draw(); });
    $('pfDown').addEventListener('click', () => { if (lock()) return; P.sel = moveUnit(state.platforms, P.sel, 1); syncClockUI(); draw(); });
    $('roleSensor').addEventListener('change', e => { if (onRoles) onRoles('sensor', e.target.value); });
    $('roleTarget').addEventListener('change', e => { if (onRoles) onRoles('target', e.target.value || null); });
    $('pfName').addEventListener('input', e => { const v = e.target.value.slice(0, 40); if (v.trim()) { state.platforms[P.sel].name = v; syncClockUI(); draw(); info(); } });
    $('pfSide').addEventListener('change', e => { state.platforms[P.sel].side = e.target.value; draw(); });
    $('pfKind').addEventListener('change', e => { const i = P.sel, q = withKind(state.platforms[i], e.target.value); Object.assign(state.platforms[i], q); if (state.platforms[i].cls && (!PLATFORM_CLASSES[state.platforms[i].cls] || PLATFORM_CLASSES[state.platforms[i].cls].kind !== state.platforms[i].kind)) { delete state.platforms[i].cls; delete state.platforms[i].order; } syncClockUI(); draw(); });
    $('pfCls').addEventListener('change', e => { const p = state.platforms[P.sel]; if (!p) return; if (e.target.value && PLATFORM_CLASSES[e.target.value]) { p.cls = e.target.value; const C = PLATFORM_CLASSES[p.cls]; if (p.speed > C.maxSpeedKn * KN) p.speed = C.maxSpeedKn * KN; } else { delete p.cls; delete p.order; } syncClockUI(); draw(); });
    { const setPos = () => { const p = state.platforms[P.sel], la = wmParse($('pfLat').value, true), lo = wmParse($('pfLon').value, false); if (!p || !Number.isFinite(la) || !Number.isFinite(lo)) { onStatus && onStatus('Position not understood: type e.g. 35 07.4 S and 151 48.2 E'); return; }
        const q = localOf(state.area, la, lo), h = state.area.sizeM / 2; if (Math.abs(q.x) > h || Math.abs(q.y) > h) { onStatus && onStatus(`${p.name}: that position is outside the area (World map moves the area)`); syncPlatUI(); return; }
        p.x = q.x; p.y = q.y; $('pfLat').blur(); $('pfLon').blur(); syncPlatUI(); draw(); schedule(); };
      for (const id of ['pfLat', 'pfLon']) { $(id).addEventListener('keydown', e => { if (e.key === 'Enter') setPos(); }); $(id).addEventListener('change', setPos); } }
    $('pfZ').addEventListener('input', e => { const p = state.platforms[P.sel], v = +e.target.value; if (!Number.isFinite(v) || e.target.value === '') return; p.z = isAir(p) ? -Math.max(0, v) * FT_M : Math.max(0, Math.min(10000, v)); if (p.id === state.targetId && p.kind === 'submarine' && onRoles) { state.target.depth = Math.round(p.z); onRoles('targetDepth'); } syncPlatUI(); });
  }
  // Delete any unit (one is always kept); the app repairs the sensor/target choices.
  function deleteUnit(i) {
    if (C().t > 0) { onStatus('Press Reset time before adding, removing or routing platforms.', false); return; } if (!canRemove(state.platforms, i)) { onStatus('The scenario needs at least one unit.', false); return; }
    const id = state.platforms[i].id, name = state.platforms[i].name; state.platforms.splice(i, 1); if (state._trails) delete state._trails[id]; P.sel = Math.min(P.sel, state.platforms.length - 1);
    if (onRoles) onRoles('units'); onStatus(`Removed ${name}.`, false); syncClockUI(); P.img = null; draw(); drawDet(); schedule();
  }
  // ---------- right-click menu on a unit (Scenario map) ----------
  let unitMenu = null;
  function closeUnitMenu() { if (unitMenu) unitMenu.hidden = true; }
  function openUnitMenu(i, cx, cy) {
    const p = state.platforms[i]; if (!p) return;
    if (!unitMenu) { unitMenu = document.createElement('div'); unitMenu.id = 'unitMenu'; unitMenu.setAttribute('role', 'menu'); document.body.appendChild(unitMenu);
      unitMenu.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.disabled) return; const q = state.platforms.findIndex(u => u.id === unitMenu.dataset.id); closeUnitMenu(); if (q < 0) return; const u = state.platforms[q];
        if (b.dataset.a === 'sensor') onRoles('sensor', u.id); else if (b.dataset.a === 'target') onRoles('target', u.id);
        else if (b.dataset.a === 'section') { onRoles('sensor', u.id); const t = tgt(); onOpenSection(t ? null : (state._secBearing ?? null), t ? pairRangeBearing(state.area, own(), t).range : 0); }
        else if (b.dataset.a === 'edit') { P.sel = q; showTab('plat'); syncClockUI(); draw(); const f = $('pfName'); if (f) f.focus(); }
        else if (b.dataset.a === 'delete') deleteUnit(q); });
      unitMenu.addEventListener('keydown', e => { const bs = [...unitMenu.querySelectorAll('button:not([disabled])')], k = bs.indexOf(document.activeElement); if (e.key === 'Escape') { closeUnitMenu(); $('plan').focus(); } else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(k + 1) % bs.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(k - 1 + bs.length) % bs.length].focus(); } });
      document.addEventListener('pointerdown', e => { if (unitMenu && !unitMenu.hidden && !unitMenu.contains(e.target)) closeUnitMenu(); }); }
    const isS = p.id === state.sensorId, isT = p.id === state.targetId, item = (a, label, sub, dis) => `<button type="button" role="menuitem" data-a="${a}" ${dis ? 'disabled' : ''}><b>${label}</b>${sub ? `<span>${sub}</span>` : ''}</button>`;
    unitMenu.dataset.id = p.id;
    unitMenu.innerHTML = `<div class="dmHead">${htmlEsc(p.name)}</div>` + item('sensor', isS ? 'Sensor unit (now)' : 'Use as sensor', p.sonar ? 'Section and coverage use its sonar' : 'gives it a default sonar for its kind', isS)
      + item('target', isT ? 'Target unit (now)' : 'Use as target', 'the Section looks toward it', isT || isS) + item('section', 'Open section from here', p.sonar ? 'range-depth view from this unit' : 'gives it a default sonar first', false)
      + item('edit', 'Edit', 'course, speed, depth, class, sonar', false) + item('delete', 'Delete', state.platforms.length > 1 ? '' : 'the scenario needs one unit', !canRemove(state.platforms, i));
    unitMenu.hidden = false; const w = unitMenu.offsetWidth, h = unitMenu.offsetHeight;
    unitMenu.style.left = Math.max(8, Math.min(window.scrollX + cx, window.scrollX + document.documentElement.clientWidth - w - 8)) + 'px'; unitMenu.style.top = Math.max(8, Math.min(window.scrollY + cy, window.scrollY + window.innerHeight - h - 8)) + 'px';
    const f = unitMenu.querySelector('button:not([disabled])'); if (f) f.focus();
  }

  // ---------- interaction ----------
  const pick = (e) => { const cv = $('plan'), r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; let best = -1, bd = 18; state.platforms.forEach((p, i) => { const [x, y] = toPx(P.layout, p.x, p.y), d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = i; } }); return { best, px, py }; };
  const clampXY = (v) => Math.max(-state.area.sizeM / 2, Math.min(state.area.sizeM / 2, v));
  function setup() {
    const cv = $('plan'); setupClock(); setupPlat(); setupBfd(); om.setup(); nci.setup(); pu2.setup(); labCmpSetup(); document.querySelectorAll('#planTabs button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.t))); $('wpLaunch').addEventListener('click', launchNow); $('wpSeek').addEventListener('change', () => syncWpn()); $('cmDeploy').addEventListener('click', () => { const pl = state.platforms.find(p => p.id === $('wpLauncher').value); if (pl && deployFrom(pl, false)) { syncWpn(); draw(); } }); for (const id of ['cmTS', 'cmLife']) $(id).addEventListener('change', () => { const c = cleanDecoy({ TS: $('cmTS').value, life: $('cmLife').value }); $('cmTS').value = c.TS; $('cmLife').value = c.life; }); setSeekerUI(SEEKER_DEFAULT); for (const k of Object.keys(SK_IDS)) $(SK_IDS[k]).addEventListener('change', () => { setSeekerUI(seekerSettings()); }); $('skReset').addEventListener('click', () => { setSeekerUI(SEEKER_DEFAULT); syncLab(); }); labBox().addEventListener('change', () => syncLab()); $('labClear').addEventListener('click', () => { state.lab = { ...labFromUI(), script: [] }; syncLabText(); $('labOut').textContent = ''; }); $('labRun').addEventListener('click', runLabNow); $('rkPreset').innerHTML = '<option value="own">Same as own ship sonar settings</option>' + Object.entries(SONAR_PRESETS).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join(''); $('rkPreset').value = 'own'; $('rkRun').addEventListener('click', rankNow); $('rkStop').addEventListener('click', () => { if (P.rank) { P.rank.token++; P.rank.busy = false; } $('rkRun').disabled = false; $('rkStop').hidden = true; $('rkOut').textContent = 'Stopped.'; }); $('swRun').addEventListener('click', runSweepNow); $('swParam').innerHTML = Object.entries(SWEEP_PARAMS).map(([k, d]) => `<option value="${k}">${d.label}</option>`).join(''); $('swParam').addEventListener('change', swDefaults); swDefaults(); labToUI(); $('wpClear').addEventListener('click', () => { state._torps = []; state._torpTrail = {}; state._wpnEvents = []; state._decoys = []; state._evading = {}; syncWpn(); draw(); }); $('wpToTgt').addEventListener('click', () => { const lp = state.platforms.find(p => p.id === $('wpLauncher').value), t = lp && nearestHostile(lp); if (!t) { onStatus('No hostile surface ship or submarine to aim at.', false); return; } $('wpBrg').value = Math.round(((Math.atan2(t.x - lp.x, t.y - lp.y) * 180 / Math.PI) % 360 + 360) % 360); });
    cv.addEventListener('pointerdown', e => { if (!P.layout) return;
      if (P.boxMode && state.view.planLayer === 'cover') { const r = cv.getBoundingClientRect(), [x, y] = fromPx(P.layout, e.clientX - r.left, e.clientY - r.top), h = state.area.sizeM / 2, k = v => Math.max(-h, Math.min(h, v)); P.box = { x0: k(x), y0: k(y), x1: k(x), y1: k(y) }; P.boxDrag = true; cv.setPointerCapture && cv.setPointerCapture(e.pointerId); draw(); e.preventDefault(); return; }
      { const r = cv.getBoundingClientRect(); if (!P.wpMode && (pu2.down(e.clientX - r.left, e.clientY - r.top) || om.down(e.clientX - r.left, e.clientY - r.top))) { cv.setPointerCapture && cv.setPointerCapture(e.pointerId); e.preventDefault(); return; } }
      if (P.wpMode) { if (C().t > 0) { onStatus('Press Reset time before editing waypoints.', false); return; } const r = cv.getBoundingClientRect(), [x, y] = fromPx(P.layout, e.clientX - r.left, e.clientY - r.top), p = state.platforms[P.sel]; (p.waypoints || (p.waypoints = [])).push({ x: clampXY(x), y: clampXY(y) }); syncPlatUI(); draw(); e.preventDefault(); return; } const { best } = pick(e); if (best >= 0) { P.sel = best; syncClockUI(); P.drag = best; cv.setPointerCapture(e.pointerId); draw(); } else if ((P.zoom || 1) > 1) { P.pan = { px: e.clientX, py: e.clientY, cx: P.cx, cy: P.cy }; cv.setPointerCapture(e.pointerId); } });
    cv.addEventListener('pointermove', e => {
      if (P.pan && P.layout) { P.cx = P.pan.cx - (e.clientX - P.pan.px) / P.layout.k; P.cy = P.pan.cy + (e.clientY - P.pan.py) / P.layout.k; draw(); return; }
      if (P.boxDrag && P.layout) { const r = cv.getBoundingClientRect(), [x, y] = fromPx(P.layout, e.clientX - r.left, e.clientY - r.top), h = state.area.sizeM / 2, k = v => Math.max(-h, Math.min(h, v)); P.box.x1 = k(x); P.box.y1 = k(y); draw(); return; }
      { const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; if (om.move(px, py)) return; if (P.drag === null && P.layout) { om.hover(px, py); cv.style.cursor = pu2.cursorAt() || om.cursorAt(px, py) || (P.wpMode ? 'copy' : 'crosshair'); } }
      if (P.drag === null || !P.layout) return; const r = cv.getBoundingClientRect(), [x, y] = fromPx(P.layout, e.clientX - r.left, e.clientY - r.top), p = state.platforms[P.drag]; p.x = clampXY(x); p.y = clampXY(y);
      if (p === own()) { schedule(); P.img = null; } else { buildField(); } draw();
    });
    const end = () => { P.pan = null; if (om.up()) return; if (P.boxDrag) { P.boxDrag = false; P.boxMode = false; if (P.box && (Math.abs(P.box.x1 - P.box.x0) < 500 || Math.abs(P.box.y1 - P.box.y0) < 500)) P.box = null; syncCoverUI(); draw(); return; } if (P.drag !== null && state.platforms[P.drag] === own()) schedule(); P.drag = null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end); cv.addEventListener('pointerleave', () => om.hideTip());
    cv.addEventListener('keydown', e => { if (om.key(e)) return; const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (e.key === 'Tab') return; if (e.key === ' ' || e.key === 'Enter') { P.sel = (P.sel + 1) % state.platforms.length; syncClockUI(); draw(); e.preventDefault(); return; }
      if (!d) return; e.preventDefault(); const p = state.platforms[P.sel], s = (e.shiftKey ? 5 : 1) * NM_M * 0.5; p.x = clampXY(p.x + d[0] * s); p.y = clampXY(p.y + d[1] * s); if (p === own()) { schedule(); P.img = null; } else buildField(); draw(); });
    $('detCsv').addEventListener('click', downloadCsv); $('detMode').addEventListener('change', drawDet); $('detSensor').addEventListener('change', drawDet);
    $('planOpenSec').addEventListener('click', () => { const t = tgt(); if (t) onOpenSection(null, pairRangeBearing(state.area, own(), t).range); else onOpenSection(state._secBearing ?? 0, 0); });
    cv.addEventListener('dblclick', e => { if (!P.layout || plnOn()) return; const r = cv.getBoundingClientRect(), [x, y] = fromPx(P.layout, e.clientX - r.left, e.clientY - r.top), dx = x - own().x, dy = y - own().y; if (Math.hypot(dx, dy) < 200) return;
      let b = Math.atan2(dx, dy) * 180 / Math.PI; if (b < 0) b += 360; const t = tgt(), pr = t ? pairRangeBearing(state.area, own(), t) : null, d = pr ? Math.abs(((pr.bearing - b + 540) % 360) - 180) : 99; onOpenSection(d < 2 ? null : b, d < 2 ? pr.range : 0); });
    cv.addEventListener('contextmenu', e => { if (!P.layout || plnOn()) return; const { best } = pick(e); if (best < 0) return; e.preventDefault(); P.sel = best; syncClockUI(); draw(); openUnitMenu(best, e.clientX, e.clientY); });
    $('planLayer').addEventListener('change', e => { state.view.planLayer = e.target.value; P.img = null; syncCoverUI(); if (e.target.value === 'cover' && !P.allTabs) showTab('cov'); if (e.target.value !== 'cover' && e.target.value !== 'none') schedule(); if (e.target.value === 'cover' && (!P.cov.res || P.cov.sig !== coverSig()) && !P.cov.busy) computeCover(); draw(); });
    cv.addEventListener('wheel', e => { if (!P.layout) return; e.preventDefault(); const r = cv.getBoundingClientRect(); setZoom((P.zoom || 1) * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    $('pvWorld').addEventListener('click', () => wmap.open()); { const nb = $('nciBox'), row = nb && nb.querySelector('.nciRow:nth-of-type(2)'); if (row && !$('nciWorld')) { const b = document.createElement('button'); b.type = 'button'; b.id = 'nciWorld'; b.textContent = 'World map…'; b.title = 'Place the area on a world map and cut the seabed from the built-in grid (Japan to Australia)'; b.addEventListener('click', () => wmap.open()); row.insertBefore(b, row.children[1]); } } $('zmIn').addEventListener('click', () => zoomCentre(1.5)); $('zmOut').addEventListener('click', () => zoomCentre(1 / 1.5)); $('zmFit').addEventListener('click', () => { P.zoom = 1; P.cx = 0; P.cy = 0; draw(); });
    $('trkShow').addEventListener('change', () => { drawDet(); draw(); }); $('trkSeed').addEventListener('change', () => { clearDet(); if (state._clock && state._clock.t > 0) { /* record restarts from the next sample */ } draw(); });
    $('cvBox').addEventListener('click', () => { P.boxMode = !P.boxMode; syncCoverUI(); });
    $('cvBoxClear').addEventListener('click', () => { P.box = null; P.boxMode = false; syncCoverUI(); draw(); });
    $('cvUpdate').addEventListener('click', () => computeCover());
    $('cvSpan').addEventListener('change', () => { syncCoverUI(); draw(); });
    $('cvHow').addEventListener('change', () => { const C = P.cov; if (C.maps && C.maps.length > 1 && !C.busy) { C.res = combineOverTime(C.maps, $('cvHow').value); const cp = covParams(); C.res = rebandMap(C.res, cp.lo, cp.hi); C.img = null; } syncCoverUI(); draw(); }); $('cvPng').addEventListener('click', savePicture);
    $('cvMode').addEventListener('change', () => { if (P.cov.res) computeCover(); });
    for (const id of ['cvLo', 'cvHi']) $(id).addEventListener('input', () => { const cp = covParams(); if (P.cov.res && !P.cov.busy) { P.cov.res = rebandMap(P.cov.res, cp.lo, cp.hi); if (P.cov.maps) P.cov.maps = P.cov.maps.map(m => rebandMap(m, cp.lo, cp.hi)); P.cov.img = null; } syncCoverUI(); draw(); });
    $('planN').addEventListener('change', e => { state.view.planN = +e.target.value; schedule(); });
    $('planBathy').addEventListener('change', e => { state.view.planBathy = e.target.checked; draw(); });
    $('planRings').addEventListener('change', e => { state.view.planRings = e.target.checked; draw(); });
    $('planMilSym').addEventListener('change', e => { state.view.milSymbols = e.target.checked; const o = document.getElementById('engMilSym'); if (o) o.checked = state.view.milSymbols; draw(); });
  }
  let ro; return {
    get active() { return P.active; },
    tab: showTab, setBox: b => { P.box = b; draw(); }, designField: bfdRunNow, get bfd() { const R = P.bfd && P.bfd.res; return R ? { purpose: R.purpose, none: !!R.none, depth: R.best && R.best.depth, n: R.chosen && R.chosen.count, spacing: R.chosen && R.chosen.spacing, metric: R.chosen && R.chosen.metric, tried: R.tried.map(t => ({ depth: t.depth, median: t.rg.median, worst: t.rg.worst, n: t.sw ? t.sw.pick.n : null })), drop: P.bfd.drop ? { layS: P.bfd.drop.layS, windowS: P.bfd.drop.windowS } : null } : null; }, get bfdBusy() { return !!(P.bfd && P.bfd.busy); }, bfdLay: bfdLayNow, get rank() { return P.rank && P.rank.res; }, labToUI, runLab: runLabNow, runSweep: runSweepNow, runCompare: runCompareNow, get compareLast() { return state._cmpLast || null; }, get zoom() { return P.zoom || 1; }, get cx() { return P.cx || 0; }, get cy() { return P.cy || 0; }, get layout() { return P.layout; }, fromPx: (px, py) => fromPx(P.layout, px, py),   // test hooks
    get fieldRanges() { return P.field && P.field.ranges; }, get fanUniform() { return P.fan ? P.fan.uniform : null; }, syncControls: syncPlanControls, syncOcean: () => { om.syncUI(); nci.sync(); if (P.active) draw(); }, ncImport: nci, ocean: om, planner2: pu2, loadPlanner: () => { pu2.load(state.planner2); },
    get mode() { return P.mode; }, setMode, roleUI: () => { if (P.ready) { syncPlatUI(); info(); } }, openUnitMenu: (i, x, y) => openUnitMenu(i, x, y), deleteUnit: i => deleteUnit(i),
    show(mode) { P.active = true; const want = mode ? (mode === 'planner' ? 'planner' : 'scenario') : P.mode; if (!P.ready) { P.mode = want; const v = $('planView'); if (v) v.classList.toggle('planner', P.mode === 'planner'); } syncPlanControls();
      if (!P.ready) { setup(); P.ready = true; ro = new ResizeObserver(() => P.active && draw()); ro.observe($('plan')); } setMode(want); om.syncUI(); syncClockUI(); drawDet(); recompute(); syncCoverUI(); if (state.view.planLayer === 'cover' && !P.cov.res && P.mode === 'scenario') computeCover(); },
    hide() { P.active = false; closeUnitMenu(); if (P.rank) { P.rank.token++; P.rank.busy = false; } P.cov.token++; P.cov.busy = false; P.wpMode = false; P.token++; P.computing = false; if (state._clock) state._clock.running = false; },
    resetDet() { clearDet(); },
    schedule, redraw() { P.img = null; P.sea = null; buildField(); syncClockUI(); draw(); },
    layers: LAYERS,
    /* v77 3D view: the force coverage picture (north up, whole area; only possible and probable cells, so the sheet does not hide the seabed) and whether it matches the current scene */
    world: wmap,
    cover3d: () => { const R = P.cov && P.cov.res; if (!R) return null; if (P.cov.img3dOf !== R) { const n = R.n, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = R.band[(n - 1 - j) * n + i]; if (k === 1 || k === 2) im.data.set([...COVER_RGB[k].slice(0, 3), 230], (j * n + i) * 4); } g.putImageData(im, 0, 0); P.cov.img3d = c; P.cov.img3dOf = R; } return { img: P.cov.img3d, fresh: P.cov.sig === coverSig(), d: state.target.depth }; },
  };
}
