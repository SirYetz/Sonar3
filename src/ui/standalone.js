import { GD_CHAPTERS } from './guidecontent.js';
import { GD_TOURS } from './guidetours.js';
import { SCHEMA } from './controls.js';
import { createNcImport } from './ncimport.js';
import { createWorldMap } from './worldmap.js';
import { pairRangeBearing, latLonOf } from '../sim/area.js';
import { unitFactor, unitLabel, toDisp } from '../common/units.js';
// Section-only standalone page (v62, `node build.mjs --section` -> dist/sonar-tda-section.html). This module is bundled ONLY in that build, before
// ui/app.js. It stands in for the left-out Scenario map, Engagement and Section-from-engagement modules (ui/app.js picks sstPlanStub,
// sstEngStub and sstEngSecStub when createPlanView etc. are not defined), adds a compact sensor/target set-up and the NetCDF import to the
// left rail, and trims the guide to the chapters this page has.

// Guide: only what the Section page offers (evaluated once, before ui/app.js creates the guide).
{
  const keep = { start: ['overview', 'files', 'reset', 'privacy'], section: null, scenario: ['terrain', 'realpos', 'worldmap', 'netcdf', 'realdata', 'features', 'view3d'], display: null, physics: null, units: null, keys: null, glossary: null, faq: ['netcdf4', 'downloads', 'stuck'] };
  const drop = { section: ['fromeng'], physics: ['engphys', 'dynamics'] };
  for (let i = GD_CHAPTERS.length - 1; i >= 0; i--) {
    const ch = GD_CHAPTERS[i];
    if (!Object.prototype.hasOwnProperty.call(keep, ch.id)) { GD_CHAPTERS.splice(i, 1); continue; }
    if (keep[ch.id]) ch.sections = ch.sections.filter(s => keep[ch.id].includes(s.id));
    if (drop[ch.id]) ch.sections = ch.sections.filter(s => !drop[ch.id].includes(s.id));
    if (ch.id === 'scenario') ch.title = 'Ocean, seabed and real data';
  }
  GD_TOURS.splice(0, GD_TOURS.length);
}
// Left-rail wording that pointed at the Scenario view.
for (const sec of SCHEMA) for (const it of sec.items) {
  if (it.k === 'area.sizeM') it.hint = 'Size of the square area the section runs across (the seabed below is shared with full-app scenario files).';
  if (it.id === 'terrainGrid') { const t = it.text; it.text = s => String(t(s)).replace('Scenario view, Ocean tab, Import NetCDF or GeoTIFF…, or the World map', 'Real-world data group, Import NetCDF or GeoTIFF…'); }
}

export function sstEngStub() { return { hide() {}, show() {}, loadSection() {}, playMine() {}, loadDemo() {}, resumeAt() {}, info: () => ({ frames: 0 }), tab() {} }; }
export function sstEngSecStub() { return { active: () => false, exit() {}, drop() {}, enter() {}, savedUser: () => ({}) }; }

// Stand-in for the Scenario/Planner view: the sensor and target set-up and the NetCDF import live in the left rail.
export function sstPlanStub(ctx) {
  const { state, $, cssv, onRoles, onEnvImported } = ctx;
  const app = () => window.__sonarTDA;
  let nci = null, ready = false, typing = '', wmap = null;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const sensor = () => state.platforms.find(p => p.id === state.sensorId) || state.platforms[0];
  const target = () => (state.targetId ? state.platforms.find(p => p.id === state.targetId && p.id !== state.sensorId) || null : null);
  function setup() {
    if (ready || !$('controls')) return; ready = true;
    const geo = document.createElement('details'); geo.className = 'sec'; geo.open = true; geo.id = 'sstGeo';
    geo.innerHTML = `<summary>Sensor and target</summary><div class="secbody">
      <div class="hint">The section runs from the sensor unit toward the target unit. Sonar depth and settings: Sonar / receiver; target depth, noise and strength: Target.</div>
      <div class="ppGrid"><label>Sensor unit <select id="sstSensor"></select></label><label>Target unit <select id="sstTarget"></select></label>
      <label>Bearing <span class="ofin"><input type="number" id="sstBrg" min="0" max="359.9" step="1"> ° true</span></label>
      <label>Target range <span class="ofin"><input type="number" id="sstRng" min="0" step="0.5"> <span id="sstRngU">kyd</span></span></label></div>
      <div class="ppRow"><button type="button" id="sstWorld" title="Place the area and the units on a world map (Japan to Australia), see the Section line, and cut the seabed from the built-in grid">World map…</button></div>
      <div id="sstNote" class="hint" aria-live="polite"></div></div>`;
    const data = document.createElement('details'); data.className = 'sec'; data.id = 'sstData';
    data.innerHTML = '<summary>Real-world data (NetCDF)</summary><div class="secbody"><div class="tabpanel" data-t="ocean"></div></div>';
    const scn = $('controls').querySelector('details.sec'); if (scn) scn.after(geo, data); else $('controls').prepend(geo, data);
    $('sstSensor').addEventListener('change', e => onRoles('sensor', e.target.value));
    $('sstTarget').addEventListener('change', e => onRoles('target', e.target.value || null));
    const place = () => {
      const b = parseFloat($('sstBrg').value), rd = parseFloat($('sstRng').value), R = rd * unitFactor('underwater');
      if (!Number.isFinite(b)) return;
      const o = sensor(), t = target(), br = ((b % 360) + 360) % 360 * Math.PI / 180;
      if (!t) { state._secBearing = ((b % 360) + 360) % 360; app().recompute(); sync(); return; }
      if (!(R > 0)) return;
      const half = state.area.sizeM / 2; let x = o.x + R * Math.sin(br), y = o.y + R * Math.cos(br), note = '';
      const k = Math.min(1, ...[[x, o.x], [y, o.y]].map(([v, v0]) => (Math.abs(v) > half ? (Math.sign(v) * half - v0) / (v - v0) : 1)));
      if (k < 1) { x = o.x + (x - o.x) * k; y = o.y + (y - o.y) * k; note = 'The target was kept inside the area: increase Area size (Terrain & map area) for a longer range.'; }
      t.x = x; t.y = y; state._secBearing = null;
      const pr = pairRangeBearing(state.area, o, t);
      state.target.marker = pr.range > 0 && pr.range <= state.view.rmax ? { r: pr.range, z: state.target.depth } : null;
      if (pr.range > state.view.rmax) note = (note ? note + ' ' : '') + 'The target is beyond the maximum range (Display & numerics).';
      app().recompute(); sync(); $('sstNote').textContent = note;
    };
    for (const id of ['sstBrg', 'sstRng']) { $(id).addEventListener('input', () => { typing = id; }); $(id).addEventListener('change', () => { if (typing !== id) return; typing = ''; place(); }); }
    nci = createNcImport({ state, $, cssv, changed: what => { if (onEnvImported) onEnvImported(what); app().recompute(); } });
    nci.setup();
    /* v79 World map in the Section-only page too */
    wmap = createWorldMap({ state, changed: what => { if (what === 'areas') return; if (onEnvImported) onEnvImported(what); app().recompute(); sync(); },
      sectionLine: () => { const o = sensor(), q = latLonOf(state.area, o); return { lat: q.lat, lon: q.lon, brg: app().secBearing ? app().secBearing() : 0, rangeM: state.view.rmax }; } });
    $('sstWorld').addEventListener('click', () => wmap.open()); app().world = wmap;
    sync();
  }
  function sync() {
    if (!ready) return;
    const P = state.platforms, o = sensor(), t = target();
    $('sstSensor').innerHTML = P.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.sonar ? '' : ' (no sonar yet)'}</option>`).join(''); $('sstSensor').value = o.id;
    $('sstTarget').innerHTML = '<option value="">None (choose a bearing)</option>' + P.filter(p => p.id !== o.id).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); $('sstTarget').value = t ? t.id : '';
    const pr = t ? pairRangeBearing(state.area, o, t) : null, b = state._secBearing != null ? state._secBearing : pr ? pr.bearing : 0;
    if (typing !== 'sstBrg') $('sstBrg').value = (Math.round(b * 10) / 10).toString();
    $('sstRng').disabled = !t; $('sstRngU').textContent = unitLabel('underwater');
    if (typing !== 'sstRng') $('sstRng').value = pr ? (Math.round(toDisp('underwater', pr.range) * 10) / 10).toString() : '';
    if (nci) nci.sync();
  }
  setTimeout(setup, 0);
  return { redraw() {}, schedule() {}, show() {}, hide() {}, roleUI: sync, resetDet() {}, syncOcean: () => { if (nci) nci.sync(); }, syncControls: sync, standalone: true };
}
