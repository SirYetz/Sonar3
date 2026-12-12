// World map (v78): place the scenario area on the real world and put units at real positions. Shows the built-in seabed (data/bathypack.js:
// NOAA ETOPO 2022, 70E-180E, 50S-50N) with coastlines and a latitude/longitude grid; the scenario box is dragged to move it and by a corner to
// resize it (10-600 nm); units can be placed by clicking. Nothing changes until "Use this box": then the area is centred there, the seabed is cut
// from the built-in 1 arc-minute grid (when the box is inside the region) and units either keep their real positions or move with the box.
// Pure helpers (positions, parsing, seabed cutting, applying) are exported for Node tests; createWorldMap is the panel. Prefix wm.
import { bpkTile, bpkZAt, bpkGrid, bpkCovers, bpkCoast, bpkLon, BPK_LEVELS, BPK_REGION, BPK_SOURCE } from '../data/bathypack.js';
import { fromLocal, toLocal } from '../common/geo.js';
import { NM_M } from '../sim/area.js';
import { tgFromLatLonGrid, tgStats, TG_MAX_N } from '../sim/terraingrid.js';
import { nciGridDepthAt } from '../data/oceanimport.js';
import { nciSetGeo, nciApplySeabed, nciBuiltinOcean } from './ncimport.js';
import { oclCovers, OCL_READY, OCL_MONTH_NAMES } from '../data/oceanclim.js';
import { MPF_NAMES, MPF_INFO, MPF_CONTOURS, MPF_AREA_KINDS, MPF_MAX_AREAS, mpfLines, mpfTileContours, mpfParseAreas, mpfCleanAreas } from '../data/mapfeatures.js';

export const WM_MIN_NM = 10;
export const WM_MAX_NM = 600;
/** Where a new box starts when the area has no real position (or one outside the built-in region): off Sydney, over the East Australian Exercise Area. */
export const WM_DEFAULT_BOX = { lat: -35.0, lon: 151.8, sizeNm: 120 };

// ---------- positions: text <-> degrees ----------
/** "35°07.4′S" / "151°12.3′E" (degrees and decimal minutes, as on a chart). */
export function wmFmt(v, isLat, dp = 1) {
  const L = isLat ? v : ((v + 540) % 360) - 180, a = Math.abs(L); let d = Math.floor(a), m = (a - d) * 60;
  if (+m.toFixed(dp) >= 60) { d += 1; m = 0; }
  return `${isLat ? String(d).padStart(2, '0') : String(d).padStart(3, '0')}°${m.toFixed(dp).padStart(dp ? dp + 3 : 2, '0')}′${isLat ? (L < 0 ? 'S' : 'N') : (L < 0 ? 'W' : 'E')}`;
}
export const wmFmtPos = (lat, lon) => `${wmFmt(lat, true)} ${wmFmt(lon, false)}`;
/**
 * Parse a latitude or longitude typed in any common way: "-35.12", "35.12S", "35 07.4 S", "35°07.4'S", "S35 07.4", "35-07.4S", "35 07 24 S".
 * Returns degrees (south and west negative) or NaN.
 */
export function wmParse(text, isLat) {
  if (typeof text !== 'string') return Number.isFinite(text) ? text : NaN;
  let s = text.trim().toUpperCase().replace(/[°º′'’″"]/g, ' ').replace(/,/g, '.'), sign = 1;
  const hemi = s.match(/[NSEW]/); if (hemi) { if (hemi[0] === 'S' || hemi[0] === 'W') sign = -1; if (isLat ? /[EW]/.test(hemi[0]) : /[NS]/.test(hemi[0])) return NaN; s = s.replace(/[NSEW]/g, ' '); }
  s = s.trim(); if (/^-/.test(s)) { sign *= -1; s = s.slice(1); }
  const parts = s.split(/[\s-]+/).filter(Boolean).map(Number); if (!parts.length || parts.some(x => !Number.isFinite(x)) || parts.length > 3) return NaN;
  const [d, m = 0, sec = 0] = parts; if (m < 0 || m >= 60 || sec < 0 || sec >= 60 || (parts.length > 1 && d !== Math.floor(d))) return NaN;
  const v = sign * (d + m / 60 + sec / 3600);
  return Math.abs(v) <= (isLat ? 90 : 360) ? v : NaN;
}

// ---------- the box ----------
/** Clean a box { lat, lon, sizeNm }. */
export const wmBox = b => ({ lat: Math.max(-80, Math.min(80, +b.lat || 0)), lon: ((((+b.lon || 0) + 540) % 360) - 180), sizeNm: Math.max(WM_MIN_NM, Math.min(WM_MAX_NM, Math.round(+b.sizeNm || 120))) });
/** Outline of the square area (it is square in the map plane, an azimuthal-equidistant projection about its centre): [[lat, lon]] closed. */
export function wmBoxOutline(b, perSide = 8) {
  const h = b.sizeNm * NM_M / 2, out = [], P = [[-h, -h], [h, -h], [h, h], [-h, h], [-h, -h]];
  for (let s = 0; s < 4; s++) for (let k = 0; k < perSide; k++) { const t = k / perSide, x = P[s][0] + (P[s + 1][0] - P[s][0]) * t, y = P[s][1] + (P[s + 1][1] - P[s][1]) * t, q = fromLocal(b.lat, b.lon, x, y); out.push([q.lat, q.lon]); }
  out.push(out[0]); return out;
}
/** Is (lat, lon) inside the box? */
export function wmInBox(b, lat, lon) { const q = toLocal(b.lat, b.lon, lat, lon), h = b.sizeNm * NM_M / 2; return Math.abs(q.x) <= h && Math.abs(q.y) <= h; }
/** The box's latitude/longitude bounds with a margin (degrees) for cutting the seabed. */
export function wmBoxBounds(b, marginDeg = 0.05) {
  const o = wmBoxOutline(b, 4), lats = o.map(p => p[0]); let lons = o.map(p => bpkLon(p[1]));
  if (Math.max(...lons) - Math.min(...lons) > 180) lons = lons.map(L => (L < 180 ? L + 360 : L));
  return { S: Math.min(...lats) - marginDeg, N: Math.max(...lats) + marginDeg, W: Math.min(...lons) - marginDeg, E: Math.max(...lons) + marginDeg };
}
/** Does the built-in seabed cover the whole box? 'all' | 'part' | 'none'. */
export function wmCoverage(b) {
  const o = wmBoxOutline(b, 4), inside = o.filter(p => bpkCovers(p[0], p[1])).length;
  return inside === o.length ? 'all' : inside || bpkCovers(b.lat, b.lon) ? 'part' : 'none';
}
/**
 * The scenario seabed for a box from the built-in 1 arc-minute grid: { grid (sim/terraingrid.js), stats, notes } or throws OUTSIDE.
 * Blocks of cells are averaged so that no more than about 2 x TG_MAX_N cells span the box (the grid then has at most TG_MAX_N nodes per side).
 */
export function wmBuiltinSeabed(b) {
  const B = wmBoxBounds(b), L = BPK_LEVELS.m1, cells = Math.max((B.N - B.S) / L.step, (B.E - B.W) / L.step * Math.cos(b.lat * Math.PI / 180));
  const st = Math.max(1, Math.ceil(cells / (2 * TG_MAX_N)));
  const g = bpkGrid('m1', B.S, B.N, B.W, B.E, st), area = { lat0: b.lat, lon0: b.lon, sizeM: b.sizeNm * NM_M };
  const grid = tgFromLatLonGrid(g, area, nciGridDepthAt, fromLocal, { source: { file: `Built-in seabed: ETOPO 2022, 1 arc-minute${st > 1 ? ` (blocks of ${st} averaged)` : ''}`, variable: 'z', note: `${BPK_SOURCE}. Not for navigation. ${g.notes.join(' ')}`.slice(0, 300) } });
  return { grid, stats: tgStats(grid), notes: g.notes };
}
/**
 * Apply a world-map plan to the scenario: box { lat, lon, sizeNm }, placed { unitId: { lat, lon } }, keepEarth (units not placed keep their real
 * positions; otherwise they keep their place in the box), seabed (cut the built-in seabed when the box is inside the region), ocean (month 1-12:
 * the built-in World Ocean Atlas water for that month; 0 = keep the water). Returns { moved, seabed, ocean: 'builtin' | 'kept' | 'outside', notes }.
 */
export function wmApply(state, plan) {
  const A = state.area, b = wmBox(plan.box), old = { lat: A.lat0, lon: A.lon0 }, keep = plan.keepEarth !== false, placed = plan.placed || {};
  const h = b.sizeNm * NM_M / 2, moved = [], notes = [];
  const toNew = (x, y) => { if (!keep) return { x, y }; const q = fromLocal(old.lat, old.lon, x, y); return toLocal(b.lat, b.lon, q.lat, q.lon); };
  const clamp = (o, name) => { const cx = Math.max(-h, Math.min(h, o.x)), cy = Math.max(-h, Math.min(h, o.y)); if ((cx !== o.x || cy !== o.y) && name && !moved.includes(name)) moved.push(name); return { x: cx, y: cy }; };
  const plats = state.platforms.map(p => {
    const pos = placed[p.id] ? toLocal(b.lat, b.lon, placed[p.id].lat, placed[p.id].lon) : toNew(p.x, p.y);
    const wps = Array.isArray(p.waypoints) ? p.waypoints.map(w => clamp(toNew(w.x, w.y), null)) : null;
    return { p, pos: clamp(pos, p.name), wps };
  });
  const feats = (A.features || []).map(f => ({ f, pos: clamp(toNew(f.x, f.y), null) }));
  nciSetGeo(state, b.lat, b.lon); A.sizeM = b.sizeNm * NM_M;
  for (const { p, pos, wps } of plats) { p.x = pos.x; p.y = pos.y; if (wps) p.waypoints.forEach((w, i) => { w.x = wps[i].x; w.y = wps[i].y; }); }
  for (const { f, pos } of feats) { f.x = pos.x; f.y = pos.y; }
  let seabed = 'kept';
  if (plan.seabed !== false) {
    const cov = wmCoverage(b);
    if (cov === 'none') { seabed = 'outside'; notes.push('The box is outside the built-in seabed (70°E to 180°, 50°S to 50°N): the seabed was left as it was.'); }
    else { const r = wmBuiltinSeabed(b); nciApplySeabed(state, r.grid); seabed = 'builtin'; if (cov === 'part') notes.push('Part of the box is outside the built-in seabed: the nearest edge depths continue there.'); }
  }
  let ocean = 'kept';
  if (plan.ocean) {
    if (!OCL_READY || !oclCovers(b.lat, b.lon)) { ocean = 'outside'; notes.push('The box is outside the built-in ocean: the water was left as it was.'); }
    else { const r = nciBuiltinOcean(state, plan.ocean); ocean = 'builtin'; notes.push(`Water: World Ocean Atlas ${OCL_MONTH_NAMES[r.month - 1]} average, ${r.stats.levels} levels to ${Math.round(r.stats.zMax)} m.`); }
  }
  if (moved.length) notes.push(`${moved.join(', ')} ${moved.length > 1 ? 'were' : 'was'} outside the box and ${moved.length > 1 ? 'have' : 'has'} been put on its edge.`);
  return { moved, seabed, ocean, notes };
}

// ---------- colours ----------
const WM_AREA_COL = { exercise: 'rgba(200,30,60,0.9)', danger: 'rgba(220,90,0,0.9)', submarine: 'rgba(120,30,160,0.9)', restricted: 'rgba(160,20,20,0.9)', other: 'rgba(60,60,60,0.9)' };
const WM_SEA = [[0, [190, 222, 236]], [50, [160, 205, 228]], [200, [118, 178, 214]], [1000, [70, 132, 186]], [3000, [40, 92, 150]], [6000, [20, 52, 100]], [11000, [10, 24, 60]]];
const WM_LAND = [[0, [196, 210, 160]], [300, [176, 190, 132]], [1000, [170, 152, 110]], [3000, [150, 126, 104]], [6000, [240, 240, 240]]];
function wmRamp(stops, v) { let k = 0; while (k < stops.length - 2 && v > stops[k + 1][0]) k++; const [a, ca] = stops[k], [b, cb] = stops[k + 1], t = Math.max(0, Math.min(1, (v - a) / (b - a))); return ca.map((c, i) => c + (cb[i] - c) * t); }
/** RGBA pixels of an elevation raster (row 0 = south; drawn north up) with hill shading (depth contours are a separate layer). */
export function wmShade(z, w, h, cellKm) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const k = r * w + c, v = z[k], o = ((h - 1 - r) * w + c) * 4;
    const zx = (z[r * w + Math.min(w - 1, c + 1)] - z[r * w + Math.max(0, c - 1)]) / (2 * cellKm * 1000), zy = (z[Math.min(h - 1, r + 1) * w + c] - z[Math.max(0, r - 1) * w + c]) / (2 * cellKm * 1000);
    const ex = v > 0 ? 8 : 4, sh = Math.max(0.55, Math.min(1.25, 1 + (-zx * 0.6 + zy * 0.8) * ex));
    const col = v > 0 ? wmRamp(WM_LAND, v) : wmRamp(WM_SEA, -v);
    px[o] = col[0] * sh; px[o + 1] = col[1] * sh; px[o + 2] = col[2] * sh; px[o + 3] = 255;
  }
  return px;
}

// ---------- layers ----------
export const WM_LAYERS = { grid: 'Latitude/longitude grid', coast: 'Coastline', contours: 'Depth contours', places: 'Towns and ports', seas: 'Sea and island names', countries: 'Countries and borders', zones: 'Maritime zones (12 nm, 24 nm, EEZ)', areas: 'My areas', section: 'Section line' };
export const WM_LAYER_DEFAULT = { grid: true, coast: true, contours: true, places: true, seas: true, countries: true, zones: true, areas: true, section: true };
function wmLoadLayers() { try { const v = JSON.parse(localStorage.getItem('sonarTDA.wmLayers') || 'null'); return v && typeof v === 'object' ? { ...WM_LAYER_DEFAULT, ...v } : { ...WM_LAYER_DEFAULT }; } catch (e) { return { ...WM_LAYER_DEFAULT }; } }
function wmSaveLayers(v) { try { localStorage.setItem('sonarTDA.wmLayers', JSON.stringify(v)); } catch (e) { /* storage off */ } }

// ---------- the panel ----------
const WM_CSS = `#wmShade{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:80}
#wmShade[hidden],#wmPanel[hidden]{display:none}
#wmPanel{position:fixed;inset:calc(var(--clsb-h, 0px) + 10px) 16px 16px 16px;z-index:81;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:10px;display:grid;grid-template-columns:1fr 300px;grid-template-rows:auto 1fr;box-shadow:0 10px 40px rgba(0,0,0,.35);overflow:hidden}
#wmPanel .wmHead{grid-column:1/3;display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
#wmPanel .wmHead h2{font:600 16px var(--display);margin:0 8px 0 0}#wmPanel .wmHead .sp{flex:1}
#wmWrap{position:relative;min-height:200px;background:#cfe3ee;touch-action:none;cursor:grab;overflow:hidden}
#wmCv{position:absolute;inset:0;width:100%;height:100%;border:0 !important;border-radius:0 !important}
#wmRead{position:absolute;left:8px;bottom:6px;font:12px var(--mono, monospace);background:rgba(255,255,255,.85);color:#123;padding:2px 6px;border-radius:4px;pointer-events:none}
#wmSide{padding:10px 12px;overflow:auto;border-left:1px solid var(--line);font-size:13px;display:flex;flex-direction:column;gap:10px}
#wmSide h3{margin:0;font-size:13px}#wmSide label{display:flex;gap:6px;align-items:center;justify-content:space-between}
#wmSide input[type=text],#wmSide input[type=number]{width:130px}
#wmSide .hint{font-size:12px;opacity:.8}
#wmSide .wmCard{border:1px solid var(--line);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px}
#wmMsg{font-size:12px}
#wmUnits{max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:3px}
#wmUnits button{text-align:left}
#wmUnits .on{outline:2px solid #f5a623}
@media (max-width: 900px){#wmPanel{grid-template-columns:1fr;grid-template-rows:auto 1fr auto}#wmSide{border-left:0;border-top:1px solid var(--line);max-height:40vh}}`;

/**
 * ctx: { state, changed(what), $ }. API: open(), close(), isOpen(), plan() (pending box, placed units, keepEarth), setBox(b), apply(), view(),
 * info() (for checks: projected box corners, units, readout).
 */
export function createWorldMap(ctx) {
  const { state } = ctx;
  const $ = id => document.getElementById(id);
  const W = { open: false, box: null, placed: {}, keepEarth: true, seabed: true, view: null, drag: null, place: null, img4: null, tiles: new Map(), raf: 0, hover: null, msg: '', drawing: null, selArea: null, layers: wmLoadLayers() };
  const fmtNm = v => `${Math.round(v)} nm`;
  function dom() {
    if ($('wmPanel')) return;
    if (!$('wmCss')) { const st = document.createElement('style'); st.id = 'wmCss'; st.textContent = WM_CSS; document.head.appendChild(st); }
    const sh = document.createElement('div'); sh.id = 'wmShade'; sh.hidden = true; document.body.appendChild(sh);
    const p = document.createElement('div'); p.id = 'wmPanel'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'World map');
    p.innerHTML = `<div class="wmHead"><h2>World map</h2><button type="button" id="wmFitR" title="Show the whole built-in region (Japan to Australia)">Whole region</button><button type="button" id="wmFitB" title="Zoom to the box">Zoom to box</button>
<span class="hint">Drag the box to move it, drag a corner to resize it, drag elsewhere to pan, wheel to zoom.</span><span class="sp"></span><button type="button" id="wmClose" title="Close without changing the scenario (Esc)">Close</button></div>
<div id="wmWrap"><canvas id="wmCv" aria-label="World map: seabed, coastlines, the scenario box and units"></canvas><div id="wmRead"></div></div>
<div id="wmSide">
 <div class="wmCard"><h3>Scenario box</h3>
  <label>Centre latitude <input type="text" id="wmLat" title="For example 35 07.4 S, -35.12 or 35°07.4′S"></label>
  <label>Centre longitude <input type="text" id="wmLon" title="For example 151 48.0 E or 151.8"></label>
  <label>Side <span><input type="number" id="wmSize" min="${WM_MIN_NM}" max="${WM_MAX_NM}" step="5" style="width:80px"> nm</span></label>
  <div id="wmCov" class="hint"></div></div>
 <div class="wmCard"><h3>Units</h3>
  <label style="justify-content:flex-start"><input type="radio" name="wmKeep" id="wmKeepE" checked> Keep their real positions</label>
  <label style="justify-content:flex-start"><input type="radio" name="wmKeep" id="wmKeepB"> Move with the box</label>
  <div class="hint">Pick a unit, then click the map to place it. Units outside the box are put on its edge.</div>
  <div id="wmUnits"></div>
  <label>Selected unit at <span id="wmUPos" class="hint"></span></label>
  <label>Latitude <input type="text" id="wmULat"></label><label>Longitude <input type="text" id="wmULon"></label></div>
 <div class="wmCard"><h3>Map layers</h3><div id="wmLayers" style="display:grid;grid-template-columns:1fr 1fr;gap:2px 8px"></div>
  <div class="hint" id="wmLegend"></div></div>
 <div class="wmCard"><h3>My areas</h3>
  <div class="hint">Exercise, danger and submarine areas you add (not supplied with the app: copy them from the notices or charts you use). Kept in the scenario file.</div>
  <div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" id="wmDraw" title="Click the map at each corner; double-click or press Finish to close the area; Esc cancels">Draw area</button><button type="button" id="wmFinish" hidden>Finish</button><button type="button" id="wmImport" title="GeoJSON, KML, or a CSV/text list of latitude and longitude (one area per block or per name)">Import areas…</button><input type="file" id="wmFile" accept=".geojson,.json,.kml,.csv,.txt" hidden><button type="button" id="wmTypeB" title="Paste or type the corner positions">Type positions</button></div>
  <div id="wmTypeBox" hidden><textarea id="wmTypeT" rows="5" style="width:100%" placeholder="One corner per line, e.g.&#10;34 30 S 151 00 E&#10;34 30 S 152 30 E&#10;36 00 S 152 30 E&#10;36 00 S 151 00 E"></textarea><button type="button" id="wmTypeAdd">Add area</button></div>
  <div id="wmAreas" style="display:flex;flex-direction:column;gap:4px"></div>
  <div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" id="wmRemember" title="Keep these areas on this computer for other scenarios">Remember on this computer</button><button type="button" id="wmRecall" title="Add the areas remembered on this computer">Add remembered</button></div></div>
 <div class="wmCard"><h3>Seabed</h3><label style="justify-content:flex-start"><input type="checkbox" id="wmSea" checked> Use the built-in seabed for the box</label>
  <div class="hint">NOAA ETOPO 2022 at 1 arc-minute (about 1 nm), 70°E to 180°, 50°S to 50°N. For finer detail import a GEBCO GeoTIFF of the box afterwards (Ocean tab). Not for navigation.</div></div>
 <div class="wmCard"><h3>Water</h3><label style="justify-content:flex-start;flex-wrap:wrap"><input type="checkbox" id="wmOcean" checked> Use the built-in ocean for <select id="wmMonth" aria-label="Month">${OCL_MONTH_NAMES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('')}</select></label>
  <div class="hint">World Ocean Atlas 2023: average temperature and salinity for that month (1991-2020), 1° cells, across the box. A climatology: average conditions, not today's ocean (fronts and eddies are smoothed out).</div></div>
 <button type="button" id="wmApply" class="primary">Use this box</button><div id="wmMsg" aria-live="polite"></div>
</div>`;
    document.body.appendChild(p);
    $('wmClose').addEventListener('click', close); sh.addEventListener('click', close);
    document.addEventListener('keydown', e => { if (!W.open) return; if (e.key === 'Escape') { if (W.drawing) { W.drawing = null; $('wmFinish').hidden = true; W.msg = ''; side(); kick(); } else close(); } else if (e.key === 'Enter' && W.drawing) finishDrawing(); });
    $('wmFitR').addEventListener('click', () => { fitRegion(); kick(); });
    $('wmFitB').addEventListener('click', () => { fitBox(); kick(); });
    const boxIn = () => { const la = wmParse($('wmLat').value, true), lo = wmParse($('wmLon').value, false), s = +$('wmSize').value; if (Number.isFinite(la) && Number.isFinite(lo) && Number.isFinite(s)) { W.box = wmBox({ lat: la, lon: lo, sizeNm: s }); side(); kick(); } };
    for (const id of ['wmLat', 'wmLon', 'wmSize']) { $(id).addEventListener('change', boxIn); $(id).addEventListener('keydown', e => { if (e.key === 'Enter') boxIn(); }); }
    $('wmKeepE').addEventListener('change', () => { W.keepEarth = true; side(); kick(); }); $('wmKeepB').addEventListener('change', () => { W.keepEarth = false; side(); kick(); });
    $('wmSea').addEventListener('change', e => { W.seabed = e.target.checked; });
    $('wmMonth').value = String(new Date().getMonth() + 1); $('wmOcean').checked = OCL_READY; $('wmOcean').disabled = !OCL_READY;
    const uIn = () => { if (!W.place) return; const la = wmParse($('wmULat').value, true), lo = wmParse($('wmULon').value, false); if (Number.isFinite(la) && Number.isFinite(lo)) { W.placed[W.place] = { lat: la, lon: lo }; side(); kick(); } };
    for (const id of ['wmULat', 'wmULon']) { $(id).addEventListener('change', uIn); $(id).addEventListener('keydown', e => { if (e.key === 'Enter') uIn(); }); }
    $('wmApply').addEventListener('click', apply);
    layersUI();
    $('wmDraw').addEventListener('click', () => { W.drawing = []; W.place = null; W.msg = 'Click the map at each corner of the area; double-click or Finish to close it, Esc to cancel.'; $('wmFinish').hidden = false; side(); kick(); });
    $('wmFinish').addEventListener('click', finishDrawing);
    $('wmImport').addEventListener('click', () => $('wmFile').click());
    $('wmFile').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; addAreas(mpfParseAreas(await f.text(), wmParse), f.name); });
    $('wmTypeB').addEventListener('click', () => { $('wmTypeBox').hidden = !$('wmTypeBox').hidden; });
    $('wmTypeAdd').addEventListener('click', () => { const r = mpfParseAreas($('wmTypeT').value, wmParse); r.areas.forEach((a, i) => { if (a.name === 'Area') a.name = `Area ${(state.area.mapAreas || []).length + i + 1}`; }); addAreas(r, 'typed positions'); if (r.areas.length) { $('wmTypeT').value = ''; $('wmTypeBox').hidden = true; } });
    $('wmRemember').addEventListener('click', () => { try { localStorage.setItem('sonarTDA.mapAreasLib', JSON.stringify(state.area.mapAreas || [])); W.msg = `${(state.area.mapAreas || []).length} areas remembered on this computer.`; } catch (e) { W.msg = 'This browser does not allow saving here.'; } side(); });
    $('wmRecall').addEventListener('click', () => { let L = []; try { L = JSON.parse(localStorage.getItem('sonarTDA.mapAreasLib') || '[]'); } catch (e) { L = []; } const have = new Set((state.area.mapAreas || []).map(a => a.name + JSON.stringify(a.pts))); addAreas(mpfCleanAreas(L.filter(a => !have.has(a.name + JSON.stringify(a.pts)))), 'this computer'); });
    bindPointer($('wmWrap'));
  }
  // ---------- view: equirectangular, x scaled by cos(view latitude) ----------
  const size = () => { const w = $('wmWrap'); return { w: Math.max(50, w.clientWidth), h: Math.max(50, w.clientHeight) }; };
  const kx = () => Math.cos(W.view.lat * Math.PI / 180);
  const toPx = (lat, lon) => { const { w, h } = size(); let dl = bpkLon(lon) - W.view.lon; return { x: w / 2 + dl * W.view.ppd * kx(), y: h / 2 - (lat - W.view.lat) * W.view.ppd }; };
  const fromPx = (x, y) => { const { w, h } = size(); return { lat: W.view.lat - (y - h / 2) / W.view.ppd, lon: W.view.lon + (x - w / 2) / (W.view.ppd * kx()) }; };
  function fitTo(S, N, Wl, E, pad = 1.15) { const { w, h } = size(), lat = (S + N) / 2, k = Math.cos(lat * Math.PI / 180); W.view = { lat, lon: (Wl + E) / 2, ppd: Math.min(h / ((N - S) * pad), w / ((E - Wl) * k * pad)) }; }
  const fitRegion = () => fitTo(BPK_REGION.S, BPK_REGION.N, BPK_REGION.W, BPK_REGION.E, 1.04);
  const fitBox = () => { const B = wmBoxBounds(W.box, 0); fitTo(B.S, B.N, B.W, B.E, 2.2); };
  // units at their pending positions (lat/lon)
  function unitPos(p) {
    if (W.placed[p.id]) return W.placed[p.id];
    const A = state.area, q = fromLocal(A.lat0, A.lon0, p.x, p.y);
    if (W.keepEarth) return q;
    return fromLocal(W.box.lat, W.box.lon, p.x, p.y);
  }
  // ---------- drawing ----------
  const kick = () => { if (!W.raf && W.open) W.raf = requestAnimationFrame(draw); };
  function image4() {
    if (W.img4) return W.img4;
    const L = BPK_LEVELS.m4, z = new Float32Array(L.rows * L.cols);
    for (let tj = 0; tj < L.tilesUp; tj++) for (let ti = 0; ti < L.tilesAcross; ti++) { const t = bpkTile('m4', ti, tj); for (let r = 0; r < L.tile; r++) z.set(t.subarray(r * L.tile, (r + 1) * L.tile), (tj * L.tile + r) * L.cols + ti * L.tile); }
    const c = document.createElement('canvas'); c.width = L.cols; c.height = L.rows; c.getContext('2d').putImageData(new ImageData(wmShade(z, L.cols, L.rows, 7.4), L.cols, L.rows), 0, 0);
    W.img4 = c; return c;
  }
  function tile1(ti, tj) {
    const k = ti + ':' + tj; let c = W.tiles.get(k); if (c) return c;
    const L = BPK_LEVELS.m1, t = bpkTile('m1', ti, tj); c = document.createElement('canvas'); c.width = c.height = L.tile;
    c.getContext('2d').putImageData(new ImageData(wmShade(t, L.tile, L.tile, 1.85), L.tile, L.tile), 0, 0);
    W.tiles.set(k, c); if (W.tiles.size > 48) W.tiles.delete(W.tiles.keys().next().value); return c;
  }
  function draw() {
    W.raf = 0; if (!W.open) return;
    const cv = $('wmCv'), { w, h } = size(), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#dfe9ee'; g.fillRect(0, 0, w, h);
    const R = BPK_REGION, a = toPx(R.N, R.W), b = toPx(R.S, R.E);
    g.imageSmoothingEnabled = true;
    if (W.view.ppd < 40) g.drawImage(image4(), a.x, a.y, b.x - a.x, b.y - a.y);
    else {
      const L = BPK_LEVELS.m1, tl = fromPx(0, 0), br = fromPx(w, h), deg = L.tile * L.step;
      g.drawImage(image4(), a.x, a.y, b.x - a.x, b.y - a.y);
      for (let tj = Math.max(0, Math.floor((br.lat - L.lat0) / deg)); tj <= Math.min(L.tilesUp - 1, Math.floor((tl.lat - L.lat0) / deg)); tj++)
        for (let ti = Math.max(0, Math.floor((tl.lon - L.lon0) / deg)); ti <= Math.min(L.tilesAcross - 1, Math.floor((br.lon - L.lon0) / deg)); ti++) {
          const p = toPx(L.lat0 + (tj + 1) * deg, L.lon0 + ti * deg), q = toPx(L.lat0 + tj * deg, L.lon0 + (ti + 1) * deg);
          g.drawImage(tile1(ti, tj), p.x, p.y, q.x - p.x + 0.5, q.y - p.y + 0.5);
        }
    }
    const tl = fromPx(0, 0), br = fromPx(w, h), Ly = W.layers;
    const vis = bb => !(bb[2] < tl.lon || bb[0] > br.lon || bb[3] < br.lat || bb[1] > tl.lat);
    const strokeLines = (lines, style, width, dash) => { g.strokeStyle = style; g.lineWidth = width; g.setLineDash(dash || []); g.beginPath(); for (const L of lines) { if (L.box && !vis(L.box)) continue; L.forEach(([lo, la], i) => { const p = toPx(la, lo); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); } g.stroke(); g.setLineDash([]); };
    // depth contours traced from the built-in seabed (4' zoomed out, 1' zoomed in)
    if (Ly.contours) {
      const lev = W.view.ppd < 40 ? 'm4' : 'm1', L = BPK_LEVELS[lev], deg = L.tile * L.step, depths = W.view.ppd < 12 ? [200, 1000, 2000, 4000] : MPF_CONTOURS;
      const j0 = Math.max(0, Math.floor((br.lat - L.lat0) / deg)), j1 = Math.min(L.tilesUp - 1, Math.floor((tl.lat - L.lat0) / deg)), i0 = Math.max(0, Math.floor((tl.lon - L.lon0) / deg)), i1 = Math.min(L.tilesAcross - 1, Math.floor((br.lon - L.lon0) / deg));
      if ((j1 - j0 + 1) * (i1 - i0 + 1) <= 64) for (const D of depths) {
        g.strokeStyle = D === 200 ? 'rgba(20,60,110,.55)' : D === 1000 ? 'rgba(20,50,100,.5)' : 'rgba(30,60,110,.32)'; g.lineWidth = D === 200 || D === 1000 ? 0.9 : 0.6; g.beginPath();
        for (let tj = j0; tj <= j1; tj++) for (let ti = i0; ti <= i1; ti++) { const S = mpfTileContours(lev, ti, tj, depths)[D]; for (let k = 0; k < S.length; k += 4) { const p = toPx(S[k + 1], S[k]), q = toPx(S[k + 3], S[k + 2]); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); } }
        g.stroke();
      }
    }
    // coast (Natural Earth 1:50m at small scales; zoomed in, the 1 arc-minute shading of the seabed the scenario will use shows the coast itself) and land borders
    if (Ly.coast && W.view.ppd < 40) strokeLines(bpkCoast(), 'rgba(40,50,40,.75)', 0.8);
    if (Ly.countries) strokeLines(mpfLines('borders'), 'rgba(90,70,60,.6)', 0.9, [4, 3]);
    // maritime zones (Marine Regions): 12 nm territorial sea, 24 nm contiguous zone, EEZ limits and boundaries, joint regimes / overlapping claims
    if (Ly.zones) {
      strokeLines(mpfLines('eez'), 'rgba(30,70,200,.8)', 1.4, [8, 4]);
      strokeLines(mpfLines('joint'), 'rgba(190,40,120,.85)', 1.4, [3, 3]);
      if (W.view.ppd >= 8) strokeLines(mpfLines('24nm'), 'rgba(200,120,0,.7)', 0.9, [2, 3]);
      if (W.view.ppd >= 8) strokeLines(mpfLines('12nm'), 'rgba(0,120,60,.8)', 0.9);
    }
    // graticule
    if (Ly.grid) {
      const span = br.lon - tl.lon, step = [30, 10, 5, 2, 1, 0.5, 0.25, 1 / 6, 1 / 12].find((v, i, A) => span / v >= 4 || i === A.length - 1) || 1;
      g.strokeStyle = 'rgba(20,40,60,.25)'; g.lineWidth = 1; g.fillStyle = 'rgba(10,30,50,.85)'; g.font = '11px sans-serif'; g.beginPath();
      for (let lo = Math.ceil(tl.lon / step) * step; lo <= br.lon; lo += step) { const p = toPx(0, lo); g.moveTo(p.x, 0); g.lineTo(p.x, h); }
      for (let la = Math.ceil(br.lat / step) * step; la <= tl.lat; la += step) { const p = toPx(la, tl.lon); g.moveTo(0, p.y); g.lineTo(w, p.y); }
      g.stroke();
      for (let lo = Math.ceil(tl.lon / step) * step; lo <= br.lon; lo += step) { const p = toPx(0, lo); g.fillText(wmFmt(lo, false, 0).replace(/°00′/, '°'), p.x + 2, 12); }
      for (let la = Math.ceil(br.lat / step) * step; la <= tl.lat; la += step) { const p = toPx(la, tl.lon); g.fillText(wmFmt(la, true, 0).replace(/°00′/, '°'), 3, p.y - 2); }
      // the equator and the 180° meridian a little stronger
      g.strokeStyle = 'rgba(20,40,60,.45)'; g.beginPath(); { const e0 = toPx(0, tl.lon); g.moveTo(0, e0.y); g.lineTo(w, e0.y); const m = toPx(0, 180); g.moveTo(m.x, 0); g.lineTo(m.x, h); } g.stroke();
    }
    // the user's areas (exercise, danger, submarine areas)
    W.areaPx = [];
    if (Ly.areas) for (const ar of state.area.mapAreas || []) {
      const c = WM_AREA_COL[ar.kind] || WM_AREA_COL.other; g.strokeStyle = c; g.lineWidth = W.selArea === ar.id ? 3 : 1.8; g.beginPath();
      ar.pts.forEach(([la, lo], i) => { const p = toPx(la, lo); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); if (!ar.line) { g.closePath(); g.fillStyle = c.replace(/[\d.]+\)$/, '0.10)'); g.fill(); }
      g.stroke();
      let sx = 0, sy = 0; for (const [la, lo] of ar.pts) { const p = toPx(la, lo); sx += p.x; sy += p.y; } sx /= ar.pts.length; sy /= ar.pts.length;
      W.areaPx.push({ id: ar.id, name: ar.name, x: sx, y: sy });
    }
    // an area being drawn
    if (W.drawing && W.drawing.length) { g.strokeStyle = '#c03'; g.lineWidth = 2; g.setLineDash([5, 3]); g.beginPath(); W.drawing.forEach(([la, lo], i) => { const p = toPx(la, lo); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); if (W.hover) { const p = toPx(W.hover.lat, W.hover.lon); g.lineTo(p.x, p.y); } g.stroke(); g.setLineDash([]); for (const [la, lo] of W.drawing) { const p = toPx(la, lo); g.fillStyle = '#c03'; g.fillRect(p.x - 3, p.y - 3, 6, 6); } }
    // the Section line: from the sensor along the Section bearing to the maximum range
    W.secPx = null;
    if (Ly.section && ctx.sectionLine) { const S = ctx.sectionLine(); if (S) { const steps = 24, pts = []; for (let k = 0; k <= steps; k++) { const q = fromLocal(S.lat, S.lon, Math.sin(S.brg * Math.PI / 180) * S.rangeM * k / steps, Math.cos(S.brg * Math.PI / 180) * S.rangeM * k / steps); pts.push(toPx(q.lat, q.lon)); }
      g.strokeStyle = '#7a2bd1'; g.lineWidth = 2.2; g.setLineDash([10, 4]); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke(); g.setLineDash([]);
      const e = pts[pts.length - 1]; g.font = 'bold 11px sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.85)'; const t = `Section ${String(Math.round(S.brg) % 360).padStart(3, '0')}°`; g.strokeText(t, e.x + 5, e.y); g.fillStyle = '#5a1aa0'; g.fillText(t, e.x + 5, e.y); W.secPx = { x0: pts[0].x, y0: pts[0].y, x1: e.x, y1: e.y }; } }
    // names, most important first (seas, then countries, towns, ports, islands), skipping any that would overlap one already placed
    W.labels = [];
    { const placed = [], ppd = W.view.ppd;
      const put = (text, lat, lon, font, color, dot, kind) => { g.lineJoin = 'round'; const p = toPx(lat, lon); if (p.x < -50 || p.y < -20 || p.x > w + 50 || p.y > h + 20) return; g.font = font; const tw = g.measureText(text).width, x = dot ? p.x + 5 : p.x - tw / 2, y = dot ? p.y + 4 : p.y + 4, r = [x - 2, y - 11, x + tw + 2, y + 3];
        if (placed.some(q => !(r[2] < q[0] || r[0] > q[2] || r[3] < q[1] || r[1] > q[3]))) return; placed.push(r);
        if (dot) { g.fillStyle = color; g.beginPath(); g.arc(p.x, p.y, kind === 'capital' ? 3 : 2.2, 0, 7); g.fill(); if (kind === 'port') { g.strokeStyle = color; g.lineWidth = 1; g.beginPath(); g.arc(p.x, p.y, 4.5, 0, 7); g.stroke(); } }
        g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.8)'; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y); W.labels.push({ text, kind, x: p.x, y: p.y }); };
      if (Ly.seas) { for (const q of [...MPF_NAMES.seas].sort((a, b) => a.rank - b.rank)) if (q.rank <= (ppd < 10 ? 2 : ppd < 25 ? 4 : ppd < 60 ? 6 : 9)) put(q.name, q.lat, q.lon, `italic ${q.kind === 'ocean' ? 14 : q.kind === 'sea' ? 12 : 11}px serif`, '#0d3f73', false, 'sea');
        if (ppd >= 12) for (const q of [...MPF_NAMES.regions].sort((a, b) => a.rank - b.rank)) if (q.rank <= (ppd < 30 ? 3 : ppd < 80 ? 6 : 9)) put(q.name, q.lat, q.lon, '10px sans-serif', '#4a4030', false, 'island'); }
      if (Ly.countries) for (const c of MPF_NAMES.countries) if (c.rank <= (ppd < 10 ? 3 : ppd < 25 ? 5 : 9)) put(c.name.toUpperCase(), c.lat, c.lon, 'bold 11px sans-serif', 'rgba(70,55,45,.9)', false, 'country');
      if (Ly.places) { const cities = MPF_NAMES.places.filter(q => q.kind !== 'port').sort((a, b) => (b.kind === 'capital') - (a.kind === 'capital') || b.pop - a.pop), minPop = ppd < 10 ? 5e6 : ppd < 20 ? 1.5e6 : ppd < 50 ? 4e5 : 0;
        for (const q of cities) if (q.kind === 'capital' || q.pop >= minPop) put(q.name, q.lat, q.lon, q.kind === 'capital' ? 'bold 11px sans-serif' : '11px sans-serif', '#222', true, q.kind);
        if (ppd >= 20) for (const q of MPF_NAMES.places.filter(q => q.kind === 'port').sort((a, b) => a.rank - b.rank)) if (q.rank <= (ppd < 50 ? 6 : 10)) put(q.name, q.lat, q.lon, 'italic 10px sans-serif', '#0b4f7a', true, 'port'); }
      if (Ly.areas) for (const a of W.areaPx) put(a.name, ...(() => { const q = fromPx(a.x, a.y); return [q.lat, q.lon]; })(), 'bold 11px sans-serif', '#8a1030', false, 'area');
    }
    // region edge
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.setLineDash([5, 4]); g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); g.setLineDash([]);
    // current area (grey) and the pending box (orange) with corner handles
    const A = state.area;
    if (A.geo) { g.strokeStyle = 'rgba(60,60,60,.7)'; g.lineWidth = 1.5; g.setLineDash([4, 3]); path(g, wmBoxOutline({ lat: A.lat0, lon: A.lon0, sizeNm: A.sizeM / NM_M })); g.stroke(); g.setLineDash([]); }
    g.strokeStyle = '#f08a00'; g.lineWidth = 2.5; path(g, wmBoxOutline(W.box)); g.stroke(); g.fillStyle = 'rgba(240,138,0,.08)'; g.fill();
    for (const c of corners()) { g.fillStyle = '#fff'; g.strokeStyle = '#f08a00'; g.lineWidth = 2; g.beginPath(); g.rect(c.x - 5, c.y - 5, 10, 10); g.fill(); g.stroke(); }
    // units
    W.unitPx = [];
    for (const p of state.platforms) {
      const q = unitPos(p), s = toPx(q.lat, q.lon), inside = wmInBox(W.box, q.lat, q.lon), col = p.side === 'red' ? '#d0342c' : p.side === 'blue' ? '#1f5fbf' : '#555';
      g.fillStyle = col; g.strokeStyle = inside ? '#fff' : '#ff0'; g.lineWidth = inside ? 1.5 : 3; g.beginPath();
      if (p.kind === 'submarine') g.ellipse(s.x, s.y, 6, 3.5, 0, 0, 7); else if (p.kind === 'helicopter' || p.kind === 'fixedwing') { g.moveTo(s.x, s.y - 6); g.lineTo(s.x + 6, s.y + 5); g.lineTo(s.x - 6, s.y + 5); g.closePath(); } else g.rect(s.x - 4.5, s.y - 4.5, 9, 9);
      g.fill(); g.stroke();
      if (W.place === p.id) { g.strokeStyle = '#f5a623'; g.lineWidth = 2; g.beginPath(); g.arc(s.x, s.y, 11, 0, 7); g.stroke(); }
      g.font = '11px sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.85)'; g.strokeText(p.name, s.x + 8, s.y + 4); g.fillStyle = '#111'; g.fillText(p.name, s.x + 8, s.y + 4);
      W.unitPx.push({ id: p.id, name: p.name, x: s.x, y: s.y, inside, lat: q.lat, lon: q.lon });
    }
    // scale bar
    const nm = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(v => v / 60 * W.view.ppd > 60) || 500, len = nm / 60 * W.view.ppd;
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(w - len - 24, h - 28, len + 16, 20); g.strokeStyle = '#123'; g.lineWidth = 2; g.beginPath(); g.moveTo(w - len - 16, h - 14); g.lineTo(w - 16, h - 14); g.stroke(); g.fillStyle = '#123'; g.fillText(`${nm} nm`, w - len - 14, h - 17);
    readout();
  }
  function path(g, ll) { g.beginPath(); ll.forEach(([la, lo], i) => { const p = toPx(la, lo); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }); g.closePath(); }
  function corners() { const h = W.box.sizeNm * NM_M / 2; return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => { const q = fromLocal(W.box.lat, W.box.lon, x, y); return toPx(q.lat, q.lon); }); }
  function readout() {
    const r = $('wmRead'); if (!W.hover) { r.textContent = ''; return; }
    const z = bpkZAt('m1', W.hover.lat, W.hover.lon);
    r.textContent = `${wmFmtPos(W.hover.lat, W.hover.lon)}  ${Number.isFinite(z) ? (z <= 0 ? `depth ${Math.round(-z)} m` : `land ${Math.round(z / 0.3048)} ft`) : 'outside the built-in seabed'}`;
  }
  // ---------- side panel ----------
  function side() {
    if (document.activeElement !== $('wmLat')) $('wmLat').value = wmFmt(W.box.lat, true);
    if (document.activeElement !== $('wmLon')) $('wmLon').value = wmFmt(W.box.lon, false);
    if (document.activeElement !== $('wmSize')) $('wmSize').value = String(W.box.sizeNm);
    const cov = wmCoverage(W.box);
    $('wmCov').textContent = cov === 'all' ? `${W.box.sizeNm} × ${W.box.sizeNm} nm. The built-in seabed covers the box.` : cov === 'part' ? `${W.box.sizeNm} × ${W.box.sizeNm} nm. Part of the box is outside the built-in seabed (edge depths continue there).` : `${W.box.sizeNm} × ${W.box.sizeNm} nm. Outside the built-in seabed: the scenario seabed will be left as it is.`;
    const U = $('wmUnits'); U.innerHTML = '';
    for (const p of state.platforms) {
      const q = unitPos(p), b = document.createElement('button'); b.type = 'button'; b.dataset.id = p.id; b.className = W.place === p.id ? 'on' : '';
      b.textContent = `${p.name}${W.placed[p.id] ? ' (placed)' : ''}${wmInBox(W.box, q.lat, q.lon) ? '' : ' (outside the box)'}`;
      b.addEventListener('click', () => { W.place = W.place === p.id ? null : p.id; side(); kick(); }); U.appendChild(b);
    }
    const sel = W.place && state.platforms.find(p => p.id === W.place);
    $('wmUPos').textContent = sel ? `${sel.name}: ${wmFmtPos(unitPos(sel).lat, unitPos(sel).lon)}` : 'no unit picked';
    for (const id of ['wmULat', 'wmULon']) $(id).disabled = !sel;
    if (sel) { const q = unitPos(sel); if (document.activeElement !== $('wmULat')) $('wmULat').value = wmFmt(q.lat, true); if (document.activeElement !== $('wmULon')) $('wmULon').value = wmFmt(q.lon, false); }
    $('wmMsg').textContent = W.msg; areasUI();
  }
  // ---------- pointer ----------
  function bindPointer(el) {
    el.addEventListener('pointerdown', e => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; el.setPointerCapture(e.pointerId);
      const ci = corners().findIndex(c => Math.abs(c.x - x) < 9 && Math.abs(c.y - y) < 9);
      const ll = fromPx(x, y);
      if (ci >= 0) W.drag = { kind: 'size' };
      else if (W.drawing) { W.drawing.push([ll.lat, ((ll.lon + 540) % 360) - 180]); W.drag = null; kick(); return; }
      else if (W.place) { W.placed[W.place] = { lat: ll.lat, lon: ((ll.lon + 540) % 360) - 180 }; W.msg = ''; side(); kick(); W.drag = null; return; }
      else if (wmInBox(W.box, ll.lat, ll.lon)) W.drag = { kind: 'move', lat: ll.lat, lon: ll.lon, b: { ...W.box } };
      else W.drag = { kind: 'pan', x, y, v: { ...W.view } };
    });
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, ll = fromPx(x, y); W.hover = ll;
      const D = W.drag;
      if (!D) { readout(); return; }
      if (D.kind === 'pan') { W.view.lat = D.v.lat + (y - D.y) / W.view.ppd; W.view.lon = D.v.lon - (x - D.x) / (W.view.ppd * kx()); }
      else if (D.kind === 'move') { W.box = wmBox({ lat: D.b.lat + (ll.lat - D.lat), lon: D.b.lon + (ll.lon - D.lon), sizeNm: D.b.sizeNm }); side(); }
      else if (D.kind === 'size') { const q = toLocal(W.box.lat, W.box.lon, ll.lat, ll.lon); W.box = wmBox({ ...W.box, sizeNm: 2 * Math.max(Math.abs(q.x), Math.abs(q.y)) / NM_M }); side(); }
      kick();
    });
    const end = () => { W.drag = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { W.hover = null; readout(); });
    el.addEventListener('dblclick', () => { if (W.drawing) { W.drawing.pop(); finishDrawing(); } });
    el.addEventListener('wheel', e => {
      e.preventDefault(); const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, before = fromPx(x, y);
      W.view.ppd = Math.max(2, Math.min(3000, W.view.ppd * Math.exp(-e.deltaY * 0.0015)));
      const after = fromPx(x, y); W.view.lat += before.lat - after.lat; W.view.lon += before.lon - after.lon; kick();
    }, { passive: false });
  }
  // ---------- layers and areas ----------
  function layersUI() {
    const L = $('wmLayers'); L.innerHTML = '';
    for (const [k, label] of Object.entries(WM_LAYERS)) { const id = 'wmL_' + k, lab = document.createElement('label'); lab.style.justifyContent = 'flex-start'; lab.innerHTML = `<input type="checkbox" id="${id}"> ${label}`; L.appendChild(lab); $(id).checked = !!W.layers[k]; $(id).addEventListener('change', e => { W.layers[k] = e.target.checked; wmSaveLayers(W.layers); kick(); }); }
    $('wmLegend').innerHTML = 'Lines: <span style="color:#1e46c8">- - EEZ limit or boundary</span>, <span style="color:#be2878">··· joint regime or overlapping claims</span>, <span style="color:#00783c">— 12 nm territorial sea</span>, <span style="color:#c87800">··· 24 nm contiguous zone</span>, <span style="color:#7a2bd1">- - Section line</span>; depth contours every 200, 500, 1000 … 6000 m. Zones: Marine Regions (VLIZ), CC BY 4.0. Names: Natural Earth. Not for navigation; zones as claimed, not an official position.';
  }
  function addAreas(r, from) {
    const cur = state.area.mapAreas || [], room = MPF_MAX_AREAS - cur.length, add = r.areas.slice(0, Math.max(0, room)), ids = new Set(cur.map(a => a.id));
    let n = cur.length; for (const a of add) { let id = 'u' + (++n); while (ids.has(id)) id = 'u' + (++n); ids.add(id); a.id = id; }
    state.area.mapAreas = [...cur, ...add];
    W.msg = add.length ? `${add.length} area${add.length > 1 ? 's' : ''} added from ${from}.${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}${r.areas.length > add.length ? ` Only ${MPF_MAX_AREAS} areas are kept.` : ''}` : (r.warnings.join(' ') || 'No areas found.');
    if (add.length && ctx.changed) ctx.changed('areas');
    side(); kick();
  }
  function finishDrawing() {
    const pts = W.drawing || []; W.drawing = null; $('wmFinish').hidden = true;
    if (pts.length < 3) { W.msg = 'An area needs at least three corners.'; side(); kick(); return; }
    addAreas(mpfCleanAreas([{ name: `Area ${(state.area.mapAreas || []).length + 1}`, kind: 'exercise', pts }]), 'the map');
  }
  function areasUI() {
    const box = $('wmAreas'); box.innerHTML = '';
    for (const a of state.area.mapAreas || []) {
      const row = document.createElement('div'); row.style.cssText = 'display:grid;grid-template-columns:1fr auto auto;gap:4px;align-items:center;padding-bottom:4px;border-bottom:1px dotted var(--line)';
      row.innerHTML = `<input type="text" value="" style="grid-column:1/-1;width:100%;box-sizing:border-box" aria-label="Area name"><select aria-label="Kind of area" style="min-width:0">${Object.entries(MPF_AREA_KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><button type="button" title="Show this area">Show</button><button type="button" title="Remove this area">✕</button>`;
      const [nm, kd, show, del] = row.children; nm.value = a.name; kd.value = a.kind;
      nm.addEventListener('change', () => { a.name = nm.value.slice(0, 60) || 'Area'; ctx.changed && ctx.changed('areas'); kick(); });
      kd.addEventListener('change', () => { a.kind = kd.value; ctx.changed && ctx.changed('areas'); kick(); });
      show.addEventListener('click', () => { const la = a.pts.map(p => p[0]), lo = a.pts.map(p => bpkLon(p[1])); fitTo(Math.min(...la), Math.max(...la), Math.min(...lo), Math.max(...lo), 1.8); W.selArea = a.id; kick(); });
      del.addEventListener('click', () => { state.area.mapAreas = state.area.mapAreas.filter(q => q !== a); ctx.changed && ctx.changed('areas'); side(); kick(); });
      box.appendChild(row);
    }
    if (!(state.area.mapAreas || []).length) box.innerHTML = '<span class="hint">None yet.</span>';
  }
  // ---------- open / apply ----------
  function open() {
    dom(); const A = state.area;
    W.box = A.geo && bpkCovers(A.lat0, A.lon0) ? wmBox({ lat: A.lat0, lon: A.lon0, sizeNm: A.sizeM / NM_M }) : wmBox(A.geo ? { lat: A.lat0, lon: A.lon0, sizeNm: A.sizeM / NM_M } : WM_DEFAULT_BOX);
    W.placed = {}; W.place = null; W.msg = A.geo ? '' : 'The scenario has no real position yet: the box starts off Sydney. Move it where you want the scenario.';
    W.keepEarth = !!A.geo; $('wmKeepE').checked = W.keepEarth; $('wmKeepB').checked = !W.keepEarth;
    W.open = true; $('wmShade').hidden = false; $('wmPanel').hidden = false;
    requestAnimationFrame(() => { if (bpkCovers(W.box.lat, W.box.lon)) fitBox(); else fitRegion(); if (W.view.ppd < 4) fitRegion(); side(); kick(); });
  }
  function close() { if (!W.open) return; W.open = false; $('wmShade').hidden = true; $('wmPanel').hidden = true; }
  function apply() {
    const outside = state.platforms.filter(p => !wmInBox(W.box, unitPos(p).lat, unitPos(p).lon));
    let r;
    try { r = wmApply(state, { box: W.box, placed: W.placed, keepEarth: W.keepEarth, seabed: W.seabed, ocean: $('wmOcean').checked ? +$('wmMonth').value : 0 }); }
    catch (e) { W.msg = 'Could not apply: ' + (e.message || e); side(); return; }
    ctx.changed('geo');
    W.msg = [`Scenario now centred at ${wmFmtPos(W.box.lat, W.box.lon)}, ${W.box.sizeNm} nm square.`, r.seabed === 'builtin' ? 'Seabed cut from the built-in grid.' : '', ...r.notes].filter(Boolean).join(' ');
    W.placed = {}; W.keepEarth = true; $('wmKeepE').checked = true; side(); kick();
    return { ...r, outside: outside.map(p => p.name) };
  }
  window.addEventListener('resize', kick);
  return {
    open, close, isOpen: () => W.open, apply,
    plan: () => ({ box: { ...W.box }, placed: JSON.parse(JSON.stringify(W.placed)), keepEarth: W.keepEarth }),
    setBox: b => { W.box = wmBox(b); side(); kick(); }, setView: v => { W.view = { ...W.view, ...v }; kick(); }, view: () => ({ ...W.view }),
    pick: id => { W.place = id; side(); kick(); },
    setLayers: v => { W.layers = { ...W.layers, ...v }; if ($('wmLayers')) layersUI(); kick(); },
    info: () => ({ open: W.open, labels: (W.labels || []).map(l => ({ ...l })), areas: (W.areaPx || []).map(a => ({ ...a })), section: W.secPx, drawing: W.drawing ? W.drawing.length : null, layers: { ...W.layers }, box: { ...W.box }, corners: W.open ? corners().map(c => ({ x: Math.round(c.x), y: Math.round(c.y) })) : [], units: (W.unitPx || []).map(u => ({ ...u })), read: ($('wmRead') || {}).textContent || '', msg: W.msg, cov: ($('wmCov') || {}).textContent || '' }),
    toPx: (lat, lon) => toPx(lat, lon),
  };
}
