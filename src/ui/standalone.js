import { GD_CHAPTERS } from './guidecontent.js';
import { GD_TOURS } from './guidetours.js';
import { SCHEMA } from './controls.js';
import { createNcImport } from './ncimport.js';
import { createWorldMap, wmApply, wmFmt, wmFmtPos, wmParse, wmCoverage } from './worldmap.js';
import { fromLocal } from '../common/geo.js';
import { NM_M } from '../sim/area.js';
import { OCL_READY, OCL_MONTH_NAMES, oclCovers } from '../data/oceanclim.js';
import { pairRangeBearing, latLonOf } from '../sim/area.js';
import { unitFactor, unitLabel, toDisp } from '../common/units.js';
// Section-only standalone page (v62, `node build.mjs --section` -> dist/sonar-tda-section.html). This module is bundled ONLY in that build, before
// ui/app.js. It stands in for the left-out Scenario map, Engagement and Section-from-engagement modules (ui/app.js picks sstPlanStub,
// sstEngStub and sstEngSecStub when createPlanView etc. are not defined), adds a compact sensor/target set-up and the NetCDF import to the
// left rail, and trims the guide to the chapters this page has.

// Guide: only what the Section page offers (evaluated once, before ui/app.js creates the guide).
{
  const keep = { start: ['overview', 'files', 'reset', 'privacy'], section: null, oceandata: null, scenario: ['terrain', 'realpos', 'worldmap', 'netcdf', 'realdata', 'features', 'view3d'], display: null, physics: null, units: null, keys: null, glossary: null, faq: ['netcdf4', 'downloads', 'stuck'] };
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
/** Quick places for the Section-only page (sensor positions in deep or shelf water, inside the built-in data). [name, lat, lon] */
export const SST_PLACES = [['East Australian exercise area (off Jervis Bay)', -35.5, 151.5], ['Tasman Sea, off Sydney', -34.5, 152.5], ['Bass Strait, eastern entrance', -38.8, 149.5],
  ['Coral Sea', -17.0, 153.0], ['Timor Sea', -11.5, 127.0], ['Lombok Strait, south', -9.2, 115.8], ['South China Sea, central', 14.5, 114.5], ['Luzon Strait', 20.5, 121.0],
  ['Philippine Sea', 18.0, 130.0], ['East China Sea, shelf', 30.0, 125.5], ['Sea of Japan', 40.5, 135.5], ['Guam, west', 13.5, 144.0]];
const SST_CSS = '#sstGeo .sstPosHead{font-weight:600;margin:10px 0 2px}#sstGeo .sstChecks{display:flex;flex-wrap:wrap;gap:4px 14px;margin:6px 0}#sstGeo .sstQuickL{display:block;margin:6px 0}#sstGeo .sstQuickL select{width:100%}#sstGeo input[type=text]{width:100%}';
export function sstPlanStub(ctx) {
  const { state, $, cssv, onRoles, onEnvImported } = ctx;
  const app = () => window.__sonarTDA;
  let nci = null, ready = false, typing = '', wmap = null, posTyped = false;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const sensor = () => state.platforms.find(p => p.id === state.sensorId) || state.platforms[0];
  const target = () => (state.targetId ? state.platforms.find(p => p.id === state.targetId && p.id !== state.sensorId) || null : null);
  function setup() {
    if (ready || !$('controls')) return; ready = true;
    if (!document.getElementById('sstCss')) { const st = document.createElement('style'); st.id = 'sstCss'; st.textContent = SST_CSS; document.head.appendChild(st); }
    const geo = document.createElement('details'); geo.className = 'sec'; geo.open = true; geo.id = 'sstGeo';
    geo.innerHTML = `<summary>Sensor and target</summary><div class="secbody">
      <div class="hint">The section runs from the sensor unit toward the target unit. Sonar depth and settings: Sonar / receiver; target depth, noise and strength: Target.</div>
      <div class="ppGrid"><label>Sensor unit <select id="sstSensor"></select></label><label>Target unit <select id="sstTarget"></select></label>
      <label>Bearing <span class="ofin"><input type="number" id="sstBrg" min="0" max="359.9" step="1"> ° true</span></label>
      <label>Target range <span class="ofin"><input type="number" id="sstRng" min="0" step="0.5"> <span id="sstRngU">kyd</span></span></label></div>
      <div class="sstPosHead">Position</div>
      <div id="sstWhere" class="hint" aria-live="polite"></div>
      <div class="ppGrid"><label>Sensor latitude <input type="text" id="sstLat" placeholder="35 30 S" spellcheck="false" title="Degrees and minutes or decimal degrees, e.g. 35 30 S, 35°30.0′S or -35.5"></label>
      <label>Sensor longitude <input type="text" id="sstLon" placeholder="153 30 E" spellcheck="false" title="Degrees and minutes or decimal degrees, e.g. 153 30 E or 153.5"></label></div>
      <label class="sstQuickL">Or a quick place <select id="sstQuick"><option value="">Choose…</option>${SST_PLACES.map((q, i) => `<option value="${i}">${q[0]}</option>`).join('')}</select></label>
      <div class="sstChecks"><label><input type="checkbox" id="sstSeabed" checked> Real seabed</label>
      <label><input type="checkbox" id="sstWater" checked> Real water for <select id="sstMonth">${OCL_MONTH_NAMES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select></label></div>
      <div class="ppRow"><button type="button" id="sstGo" class="primary" title="Move the sensor (and the area round it) to this position; the target and other units keep their range and bearing from the sensor">Move here</button>
      <button type="button" id="sstWorld" title="Place the area and the units on a world map (Japan to Australia), see the Section line, and cut the seabed from the built-in grid">Pick on world map…</button></div>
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
    $('sstMonth').value = String(new Date().getMonth() + 1);
    if (!OCL_READY) { $('sstWater').checked = false; $('sstWater').disabled = true; }
    $('sstQuick').addEventListener('change', e => { const q = SST_PLACES[+e.target.value]; if (!q) return; $('sstLat').value = wmFmt(q[1], true); $('sstLon').value = wmFmt(q[2], false); posTyped = true; $('sstNote').textContent = `${q[0]}: press Move here.`; });
    for (const id of ['sstLat', 'sstLon']) { $(id).addEventListener('input', () => { posTyped = true; }); $(id).addEventListener('keydown', e => { if (e.key === 'Enter') moveHere(); }); }
    $('sstGo').addEventListener('click', moveHere);
    nci = createNcImport({ state, $, cssv, changed: what => { if (onEnvImported) onEnvImported(what); app().recompute(); } });
    nci.setup();
    /* v79 World map in the Section-only page too */
    wmap = createWorldMap({ state, changed: what => { if (what === 'areas') return; if (onEnvImported) onEnvImported(what); app().recompute(); sync(); },
      sectionLine: () => { const o = sensor(), q = latLonOf(state.area, o); return { lat: q.lat, lon: q.lon, brg: app().secBearing ? app().secBearing() : 0, rangeM: state.view.rmax }; } });
    $('sstWorld').addEventListener('click', () => wmap.open()); app().world = wmap;
    sync();
  }
  /** Move the sensor to the typed position: the area is re-centred on it (same size), every other unit keeps its range and bearing from
   * the sensor, the seabed is cut from the built-in grid and the water set to the chosen month (each if ticked and inside the data). */
  function moveHere() {
    const lat = wmParse($('sstLat').value, true), lon = wmParse($('sstLon').value, false);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { $('sstNote').textContent = 'Type a latitude and a longitude first, e.g. 35 30 S and 153 30 E, or choose a quick place.'; return; }
    const o = sensor(), A = state.area, box = { lat, lon, sizeNm: Math.round(A.sizeM / NM_M) }, placed = {};
    for (const p of state.platforms) placed[p.id] = p === o ? { lat, lon } : fromLocal(lat, lon, p.x - o.x, p.y - o.y);
    const water = $('sstWater').checked && OCL_READY ? +$('sstMonth').value : 0;
    let r;
    try { r = wmApply(state, { box, placed, keepEarth: false, seabed: $('sstSeabed').checked, ocean: water }); }
    catch (e) { $('sstNote').textContent = 'Could not move: ' + (e.message || e); return; }
    posTyped = false; $('sstQuick').value = '';
    if (onEnvImported) onEnvImported('geo'); app().recompute(); sync();
    $('sstNote').textContent = [`Sensor now at ${wmFmtPos(lat, lon)}.`, r.seabed === 'builtin' ? 'Seabed from the built-in grid.' : '', ...r.notes].filter(Boolean).join(' ');
  }
  function whereText() {
    const A = state.area, o = sensor();
    if (!A.geo) return 'No real position yet: the seabed and water are the generic ones set below. Type a position or choose a quick place, then Move here.';
    const q = latLonOf(A, o), g = A.terrain && A.terrain.type === 'grid', og = A.oceanGrid && A.oceanGrid.source;
    return `Sensor at <b>${wmFmtPos(q.lat, q.lon)}</b> · seabed: ${g ? 'real (grid)' : 'generic (' + esc(A.terrain ? A.terrain.type : 'flat') + ')'} · water: ${og ? esc((/World Ocean Atlas|WOA/i.test(og.file || '') || /\(average\)/.test(og.timeLabel || '') ? 'World Ocean Atlas' : og.file || 'imported grid') + (og.timeLabel ? ', ' + og.timeLabel : '')) : A.oceanSource ? 'imported profile' : 'generic preset'}`;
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
    $('sstWhere').innerHTML = whereText();
    if (!posTyped && state.area.geo) { const q = latLonOf(state.area, o); for (const [id, v, isLat] of [['sstLat', q.lat, true], ['sstLon', q.lon, false]]) if (document.activeElement !== $(id)) $(id).value = wmFmt(v, isLat); }
    if (nci) nci.sync();
  }
  setTimeout(setup, 0);
  return { redraw() {}, schedule() {}, show() {}, hide() {}, roleUI: sync, resetDet() {}, syncOcean: () => { if (nci) nci.sync(); }, syncControls: sync, standalone: true };
}
