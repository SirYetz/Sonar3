// Section view FROM AN ENGAGEMENT (2026-11-21): a temporary mode in which the Section view shows what one engagement sensor sees from where its
// unit is at a paused playback time, in the engagement's own environment (sim/engageInspect.js eiSectionPatch: the engagement's ocean, terrain,
// map fronts/eddies, bottom, noise, reverberation, detector; the sensor at its actual depth; the contact's estimated range and depth).
// The user's own scenario is NOT touched: entering saves every section the patch changes (deep copies), leaving restores them exactly (the
// scenario file before and after is byte-identical: tools/engage_menu_check.mjs). Edits made meanwhile are temporary and discarded on leaving.
// While the mode is on, scenario saving (Copy JSON, Download, browser slots) saves the saved USER state (ui/app.js savedState).
// Leaving: the banner's Back button (returns to the Engagement at the same time, paused), or any other view tab; loading a scenario or Reset
// drops the mode without restoring (the user replaced the scenario).

// The app-state sections the patch writes (and the mode saves and restores), plus the Section's chosen bearing.
export const ENGSEC_KEYS = ['sonar', 'target', 'noise', 'reverb', 'det', 'ocean', 'bathy', 'view', 'rangeDep', 'area', 'platforms', 'sensorId', 'targetId'];
const engsecCopy = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/** The app state with an eiSectionPatch applied (pure: returns new section objects; `state` is only read). */
export function engsecPatchedSections(state, patch) {
  const o = {};
  const ocean = { ...engsecCopy(state.ocean), ...engsecCopy(patch.ocean) };
  // keep the app's layer-feature slots (controls bind ocean.features[i]); slots the engagement does not use are switched off
  const base = Array.isArray(state.ocean.features) ? engsecCopy(state.ocean.features) : [], pf = Array.isArray(patch.ocean.features) ? patch.ocean.features : [];
  ocean.features = base.length ? base.map((f, i) => (pf[i] ? { ...f, ...engsecCopy(pf[i]) } : { ...f, enabled: false })) : engsecCopy(pf);
  ocean.mode = 'parametric'; ocean.nodes = [];
  o.ocean = ocean;
  o.area = { ...engsecCopy(state.area), ...engsecCopy(patch.area) };
  o.bathy = { ...engsecCopy(state.bathy), ...patch.bathy };
  o.noise = { ...engsecCopy(state.noise), ...patch.noise };
  o.reverb = { ...engsecCopy(state.reverb), ...patch.reverb };
  o.det = { ...engsecCopy(state.det), ...patch.det };
  o.target = { ...engsecCopy(state.target), ...engsecCopy(patch.target) };
  o.view = { ...engsecCopy(state.view), rmax: patch.rmax, ...(patch.zPlot ? { zPlot: patch.zPlot } : {}) };
  o.rangeDep = { ...engsecCopy(state.rangeDep), enabled: false };
  o.platforms = engsecCopy(patch.platforms);
  o.sensorId = patch.sensorId; o.targetId = patch.targetId;
  o.sonar = o.platforms.find(p => p.id === patch.sensorId).sonar;
  return o;
}

/**
 * deps: { state, $, onEnter() (state patched: re-alias the sonar, clear caches, show the Section), onRestore(back) (state restored: refresh;
 * back = true: return to the Engagement), resumeEngagement(t) }. Returns { active(), enter(res), exit(back), drop(), savedUser(), info() }.
 */
export function createEngSectionMode(deps) {
  const { state, $ } = deps;
  let saved = null, cur = null;
  if (!document.getElementById('engSecCss')) {
    const st = document.createElement('style'); st.id = 'engSecCss';
    st.textContent = `#engSecBanner{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:0 0 8px;padding:8px 12px;border:1px solid var(--sonar);border-left:5px solid var(--sonar);border-radius:8px;background:var(--panel);font-size:13px;line-height:1.4}
#engSecBanner[hidden]{display:none}#engSecBanner .ebTx{flex:1 1 380px}#engSecBanner .ebTx b{color:var(--sonar)}#engSecBanner .ebTx small{display:block;color:var(--muted);font-size:11px}#engSecBanner button{white-space:nowrap}`;
    document.head.appendChild(st);
  }
  const banner = () => {
    let b = document.getElementById('engSecBanner');
    if (!b) { const ref = $('secBanner'); b = document.createElement('div'); b.id = 'engSecBanner'; b.setAttribute('role', 'status'); b.hidden = true; if (ref && ref.parentNode) ref.parentNode.insertBefore(b, ref); else document.body.prepend(b); b.addEventListener('click', e => { if (e.target.closest('#engSecBack')) exit(true); }); }
    return b;
  };
  function enter(res) {
    if (!res || !res.patch) return false;
    if (!saved) { saved = {}; for (const k of ENGSEC_KEYS) saved[k] = engsecCopy(state[k]); saved._secBearing = state._secBearing ?? null; }
    const o = engsecPatchedSections(saved, res.patch);
    for (const k of ENGSEC_KEYS) state[k] = o[k];
    state._secBearing = res.patch.secBearing;
    cur = { returnT: res.returnT, text: res.bannerText, frameT: res.frameT, setup: res.setup ? { x: res.setup.x, y: res.setup.y, bearingDeg: res.setup.bearingDeg } : null, sensor: res.sensor ? { key: res.sensor.key, depth: res.sensor.depth } : null, patch: res.patch, terms: res.terms || null, check: res.check || null };
    const b = banner();
    const T = res.terms, f1 = v => (Math.round(v * 10) / 10).toFixed(1), lv = T ? `Levels as the engagement uses them (${engsecEsc(T.levelFrom)}): radiated ${f1(res.patch.target.radiated)} dB, TS ${f1(res.patch.target.TS)} dB, passive processing gain ${f1(T.procGain)} dB, own self-noise +${f1(T.selfNoise)} dB${T.activeLoss ? `, active processing loss ${f1(T.activeLoss)} dB` : ''}${T.layer ? `, layer ${f1(T.layer)} dB` : ''}.` : '';
    b.innerHTML = `<div class="ebTx"><b>${engsecEsc(res.bannerText)}</b>. Engagement environment: the same water, seabed, fronts/eddies, noise and detector the engagement used. ${lv}<small>PD here is for ONE look. The engagement takes a look every few seconds with correlated fluctuation, so a single-look PD of 10–30 % usually gives a detection within a few minutes. Temporary view: your own scenario is set aside and comes back unchanged; edits made here are discarded when you leave.</small></div><button type="button" id="engSecBack" class="engPrimary">Back to engagement</button>`;
    b.hidden = false;
    deps.onEnter();
    return true;
  }
  function restoreState() {
    for (const k of ENGSEC_KEYS) state[k] = saved[k];
    state._secBearing = saved._secBearing; saved = null;
    const b = document.getElementById('engSecBanner'); if (b) b.hidden = true;
  }
  function exit(back) {
    if (!saved) return;
    const t = cur ? cur.returnT : 0; restoreState(); cur = null;
    deps.onRestore(!!back);
    if (back && deps.resumeEngagement) deps.resumeEngagement(t);
  }
  function drop() { if (!saved) return; saved = null; cur = null; const b = document.getElementById('engSecBanner'); if (b) b.hidden = true; }
  return { active: () => !!saved, enter, exit, drop, savedUser: () => (saved ? saved : null), info: () => (cur ? JSON.parse(JSON.stringify(cur)) : null) };
}
const engsecEsc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
