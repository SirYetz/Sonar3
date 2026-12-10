// Ocean data view (v82): look into an ocean file the way an analyst would before building a scenario. A top-down map of any field in the file
// (temperature, salinity, sound speed, density, currents as speed plus arrows, surface height, seabed depth, layer depths ...) at a chosen depth
// and time step, with layers derived from temperature and salinity when the file lacks them (data/oceanfield.js). Click the map for the water
// column there (temperature, salinity, sound speed, sigma-t, sonic layer depth and channel axis); place the ship and the submarine to cut the
// Section between them through the file's own water and seabed; 3D shows the field draped on the sea surface (eddies and fronts at a glance).
// Files: NetCDF classic or NetCDF-4, regular or curvilinear (data/curvi.js), any size (large files are read in parts), or the built-in World
// Ocean Atlas month. Nothing leaves the computer. Prefix ovw. Units: depths m, ranges kyd (underwater) and nm (surface), positions degrees.
import { nciOpenAny, nciPrefetch, nciPrefetchBox, nciImportProfile, nciApplyOcean, nciImportOceanGrid, nciApplyOceanGrid, nciImportSeabed, nciApplySeabed, nciReportDialog } from './ncimport.js';
import { odvLayers, odvSlice, odvSliceReqs, odvColumn, odvColumnReqs, odvCellAt, odvStride } from '../data/oceanfield.js';
import { ncOpen } from '../data/netcdf.js';
import { oclNetcdf, oclCovers, OCL_READY, OCL_MONTH_NAMES } from '../data/oceanclim.js';
import { distanceBearing, toLocal, fromLocal, destination } from '../common/geo.js';
import { wmApply, wmFmtPos } from './worldmap.js';
import { NM_M } from '../sim/area.js';
import { toDisp, unitLabel } from '../common/units.js';
import { bpkCoast, bpkZAt, bpkCovers } from '../data/bathypack.js';

const OVW_CSS = `
#ovwView { display:flex; flex-direction:column; gap:8px; min-width:0; } #ovwView[hidden] { display:none; }
#ovwView .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
#ovwView .ovwBody { display:grid; grid-template-columns:minmax(0,1fr) 340px; gap:8px; align-items:start; }
@media (max-width: 1000px) { #ovwView .ovwBody { grid-template-columns:minmax(0,1fr); } }
#ovwView .ovwMapCard { position:relative; padding:6px; } #ovwMap { width:100%; height:min(68vh, 760px); display:block; cursor:crosshair; touch-action:none; }
#ovwView .ovwLegend { display:flex; align-items:center; gap:8px; font-size:12px; margin-top:4px; } #ovwLegC { width:220px; height:12px; border-radius:3px; }
#ovwView .ovwHover { font-family:var(--mono); font-size:12px; min-height:16px; }
#ovwView .ovwSide h3 { margin:2px 0 6px; font-size:14px; } #ovwProf { width:100%; height:300px; display:block; }
#ovwView .ovwKv { font-size:12px; line-height:1.5; } #ovwView .ovwKv b { font-weight:600; }
#ovwView .ovwSrc { font-size:12px; color:var(--fg2); } #ovwView .ovwEmpty { padding:30px; text-align:center; color:var(--fg2); }
#ovwView [data-m][aria-pressed="true"] { background:var(--accent); color:var(--accentFg, #fff); border-color:var(--accent); }
#ovwView .ovwMsg { font-size:12px; min-height:16px; } #ovwView .ovwErr { color:var(--tgt); }
#ovwView details.ovwNotes { font-size:12px; } #ovwView details.ovwNotes li { margin:2px 0; }
#ovwView label.ovwSl input[type=range] { width:160px; vertical-align:middle; }
#ovwView select { width:auto; max-width:420px; } #ovwView input[type=number] { width:80px; }
`;
// palettes: stops 0..1 -> rgb
const OVW_PAL = {
  thermal: [[0, [4, 35, 51]], [0.2, [40, 52, 135]], [0.4, [120, 62, 150]], [0.6, [190, 80, 110]], [0.8, [240, 135, 60]], [1, [232, 250, 91]]],
  haline: [[0, [42, 24, 108]], [0.3, [17, 89, 152]], [0.6, [32, 150, 140]], [0.85, [130, 200, 90]], [1, [253, 238, 153]]],
  speed: [[0, [68, 1, 84]], [0.25, [59, 82, 139]], [0.5, [33, 145, 140]], [0.75, [94, 201, 98]], [1, [253, 231, 37]]],
  dense: [[0, [230, 241, 241]], [0.4, [120, 190, 190]], [0.75, [40, 110, 140]], [1, [20, 40, 70]]],
  diverging: [[0, [33, 102, 172]], [0.25, [103, 169, 207]], [0.5, [247, 247, 247]], [0.75, [239, 138, 98]], [1, [178, 24, 43]]],
  depth: [[0, [215, 237, 250]], [0.35, [120, 180, 220]], [0.7, [40, 100, 170]], [1, [10, 30, 80]]],
  plain: [[0, [68, 1, 84]], [0.5, [33, 145, 140]], [1, [253, 231, 37]]] };
function ovwColor(pal, t) {
  const P = OVW_PAL[pal] || OVW_PAL.plain; t = Math.max(0, Math.min(1, t));
  let k = 0; while (k < P.length - 2 && t > P[k + 1][0]) k++;
  const [a, ca] = P[k], [b, cb] = P[k + 1], f = (t - a) / (b - a || 1);
  return [0, 1, 2].map(i => Math.round(ca[i] + (cb[i] - ca[i]) * f));
}
const ovwEsc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ovwNum = (x, u) => !Number.isFinite(x) ? '–' : Math.abs(x) >= 1000 ? x.toFixed(1) : Math.abs(x) >= 100 ? x.toFixed(2) : Math.abs(x) >= 1 ? x.toFixed(3) : Math.abs(x) >= 0.001 || x === 0 ? x.toFixed(4) : x.toExponential(2);

/**
 * ctx: { state, $, cssv, changed(what), openSection(), open3d(specFn, opts) }. Returns { show(), hide(), info(), openBlob(file), useBuiltin(month) }.
 */
export function createOceanView(ctx) {
  const { state, $ } = ctx;
  const O = { file: null, lazy: null, name: '', info: null, layer: null, k: 0, t: 0, slice: null, sliceKey: '', mode: 'look', cell: null, col: null, ship: null, sub: null, view: null, busy: 0, token: 0, src: '' };
  let ready = false;
  function setup() {
    if (ready) return; ready = true;
    if (!document.getElementById('ovwStyle')) { const st = document.createElement('style'); st.id = 'ovwStyle'; st.textContent = OVW_CSS; document.head.appendChild(st); }
    const root = $('ovwView');
    root.innerHTML = `<div class="card">
      <div class="bar"><b>Ocean data</b>
        <button type="button" id="ovwOpen" title="Open a NetCDF file (classic or NetCDF-4; regular or curvilinear model grid; any size): read on this computer only">Open a file…</button><input type="file" id="ovwFile" accept=".nc,.nc3,.nc4,.cdf,.netcdf,.h5,.hdf5,application/x-netcdf" hidden>
        <span class="hint">or</span><button type="button" id="ovwWoa" title="The built-in World Ocean Atlas 2023 monthly average around the scenario area">Built-in ocean</button><select id="ovwWoaM" aria-label="Month">${OCL_MONTH_NAMES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('')}</select>
        <button type="button" id="ovwCheck" title="File check report: what is in a file and where reading it failed, with error codes">Check a file…</button><input type="file" id="ovwCheckFile" hidden>
        <span id="ovwSrc" class="ovwSrc"></span></div>
      <div class="bar" id="ovwCtl" hidden>
        <label>Show <select id="ovwLayer"></select></label>
        <label class="ovwSl" id="ovwDepthW">Depth <input type="range" id="ovwDepth" min="0" max="0" step="1"> <span id="ovwDepthL"></span></label>
        <label class="ovwSl" id="ovwTimeW">Time <input type="range" id="ovwTime" min="0" max="0" step="1"> <span id="ovwTimeL"></span></label>
        <span class="bar" role="group" aria-label="A click on the map">Click: <button type="button" data-m="look" aria-pressed="true" title="Show the water column at the point clicked">Profile</button><button type="button" data-m="ship" aria-pressed="false" title="Place the ship (the sensor unit)">Place ship</button><button type="button" data-m="sub" aria-pressed="false" title="Place the submarine (the target unit)">Place sub</button></span>
        <button type="button" id="ovw3d" title="The surface field in 3D over the seabed (fronts and eddies at a glance)">3D surface</button>
        <button type="button" id="ovwSection" disabled title="Move the scenario here and open the Section from the ship to the submarine through this file's water and seabed">Show section</button></div></div>
      <div class="ovwBody"><div class="card ovwMapCard"><canvas id="ovwMap" aria-label="Map of the chosen field"></canvas>
        <div class="ovwLegend"><span id="ovwLegLo"></span><canvas id="ovwLegC" width="220" height="12"></canvas><span id="ovwLegHi"></span><span id="ovwLegU" class="hint"></span></div>
        <div id="ovwHover" class="ovwHover" aria-live="off"></div><div id="ovwEmpty" class="ovwEmpty">Open a NetCDF file, or the built-in ocean, to look at its fields here.</div></div>
      <div class="card ovwSide"><h3>Water column</h3><canvas id="ovwProf" aria-label="Profile at the point clicked"></canvas><div id="ovwCol" class="ovwKv hint">Click the map (Profile) to see the column there.</div>
        <div class="bar" style="margin-top:6px"><button type="button" id="ovwUseProf" disabled title="Make this column the scenario's ocean (one profile everywhere)">Use as the ocean</button></div>
        <h3 style="margin-top:12px">Ship and submarine</h3><div id="ovwPair" class="ovwKv hint">Choose Place ship and Place sub, then click the map.</div>
        <label class="ovwKv">Submarine depth <input type="number" id="ovwSubZ" min="5" max="3000" step="5" style="width:80px"> m</label>
        <div id="ovwMsg" class="ovwMsg" aria-live="polite"></div>
        <details class="ovwNotes" id="ovwNotesD"><summary>Notes on this file</summary><ul id="ovwNotes"></ul></details></div></div>`;
    $('ovwOpen').addEventListener('click', () => $('ovwFile').click());
    $('ovwFile').addEventListener('change', e => { const f = (e.target.files || [])[0]; e.target.value = ''; if (f) openBlob(f); });
    $('ovwCheck').addEventListener('click', () => $('ovwCheckFile').click());
    $('ovwCheckFile').addEventListener('change', e => { const f = (e.target.files || [])[0]; e.target.value = ''; if (f) nciReportDialog(f); });
    $('ovwWoa').addEventListener('click', () => useBuiltin(+$('ovwWoaM').value));
    $('ovwWoaM').value = String(new Date().getMonth() + 1);
    if (!OCL_READY) { $('ovwWoa').disabled = true; $('ovwWoaM').disabled = true; }
    $('ovwLayer').addEventListener('change', () => { O.layer = O.info.layers.find(L => L.key === $('ovwLayer').value); syncCtl(); refresh(); });
    $('ovwDepth').addEventListener('input', () => { O.k = O.info.depths[+$('ovwDepth').value].k; syncCtl(); refresh(); });
    $('ovwTime').addEventListener('input', () => { O.t = +$('ovwTime').value; syncCtl(); refresh(); if (O.cell) column(O.cell); });
    $('ovwView').querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { O.mode = b.dataset.m; $('ovwView').querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
    $('ovw3d').addEventListener('click', open3d);
    $('ovwSection').addEventListener('click', showSection);
    $('ovwUseProf').addEventListener('click', useProfile);
    $('ovwSubZ').value = String(Math.round(state.target && state.target.depth || 100));
    const cv = $('ovwMap');
    cv.addEventListener('mousemove', e => hover(e));
    cv.addEventListener('mouseleave', () => { $('ovwHover').textContent = ''; });
    cv.addEventListener('click', e => click(e));
    window.addEventListener('resize', () => { if (!$('ovwView').hidden) draw(); });
  }
  const msg = (t, err) => { $('ovwMsg').textContent = t; $('ovwMsg').classList.toggle('ovwErr', !!err); };
  // ---------- sources ----------
  async function openBlob(f) {
    setup(); const tok = ++O.token; msg(`Reading ${f.name} (${(f.size / 1048576).toFixed(1)} MB)…`);
    const r = await nciOpenAny([f]); if (tok !== O.token) return;
    if (r.error) { msg(`${f.name} could not be read: ${r.error.h5code || r.error.code}: ${String(r.error.message).replace(/^H5-\d\d: /, '')} Use Check a file… for the full report.`, true); return; }
    load(r.file, r.lazy, r.name, `${r.name} · ${r.file.formatLabel}${r.lazy ? ' · large file: read in parts' : ''}`);
  }
  function useBuiltin(m) {
    setup(); if (!OCL_READY) return;
    const A = state.area, lat = A.geo ? A.geo.lat : -35, lon = A.geo ? A.geo.lon : 152;
    if (!oclCovers(lat, lon)) { msg('The built-in ocean covers 70°E to 180°, 50°S to 50°N: give the scenario a position there first (World map or Position).', true); return; }
    const S = Math.max(-50, lat - 6), N = Math.min(50, lat + 6), W = Math.max(70, lon - 8), E = Math.min(180, lon + 8);
    const file = ncOpen(oclNetcdf(m, S, N, W, E), { name: `woa23_${OCL_MONTH_NAMES[m - 1]}.nc` });
    load(file, null, file.name, `Built-in ocean: World Ocean Atlas 2023, ${OCL_MONTH_NAMES[m - 1]} average (1991-2020), 1° cells, around the scenario area`);
  }
  function load(file, lazy, name, label) {
    const info = odvLayers(file);
    if (!info.layers.length) { msg(`Nothing to show in ${name}: ${info.note || 'no field on a latitude/longitude grid was recognised.'} Check a file… gives the details.`, true); return; }
    Object.assign(O, { file, lazy, name, info, layer: info.layers[0], k: info.depths.length ? info.depths[0].k : 0, t: 0, slice: null, sliceKey: '', cell: null, col: null, ship: null, sub: null, view: null, src: label });
    $('ovwSrc').textContent = label; $('ovwEmpty').hidden = true; $('ovwCtl').hidden = false;
    $('ovwLayer').innerHTML = info.layers.map(L => `<option value="${ovwEsc(L.key)}">${ovwEsc(L.label)}${L.units ? ' [' + ovwEsc(L.units) + ']' : ''}</option>`).join('');
    $('ovwDepth').max = String(Math.max(0, info.depths.length - 1)); $('ovwDepth').value = '0';
    $('ovwTime').max = String(Math.max(0, info.times.length - 1)); $('ovwTime').value = '0';
    const notes = [...(file.notes || file.warnings || []), ...info.id.notes].filter((x, i, a) => a.indexOf(x) === i);
    $('ovwNotes').innerHTML = notes.length ? notes.map(n => `<li>${ovwEsc(n)}</li>`).join('') : '<li>No notes.</li>';
    $('ovwCol').textContent = 'Click the map (Profile) to see the column there.'; $('ovwUseProf').disabled = true; clearProf();
    syncCtl(); syncPair(); msg(''); refresh();
  }
  function syncCtl() {
    const L = O.layer, I = O.info, di = I.depths.findIndex(q => q.k === O.k);
    $('ovwDepthW').hidden = !(L.kind === '3d' && I.depths.length > 1); $('ovwDepthL').textContent = di >= 0 ? `${Math.round(I.depths[di].z * 10) / 10} m` : '';
    $('ovwTimeW').hidden = I.times.length < 2; $('ovwTimeL').textContent = I.times[O.t] ? I.times[O.t].iso.replace('T', ' ').slice(0, 16) : '';
  }
  // ---------- reading (prefetching parts of large files first) ----------
  async function fetchReqs(reqs) { if (O.lazy && reqs.length) O.file = await nciPrefetch(O.lazy, reqs); }
  async function refresh() {
    const tok = ++O.busy, L = O.layer, st = odvStride(O.file, O.info.id), key = [L.key, O.k, O.t, st].join('|');
    if (O.sliceKey === key && O.slice) { draw(); return; }
    msg('Reading…');
    try {
      await fetchReqs(odvSliceReqs(O.file, O.info, L, O.t, O.k, st)); if (tok !== O.busy) return;
      O.slice = odvSlice(O.file, O.info, L, O.t, O.k, st); O.sliceKey = key;
      msg(O.slice.wet ? (O.slice.stride > 1 ? `Every ${O.slice.stride}th cell shown (the file is finer than the screen).` : '') : 'No data at this depth and time (all land or below the seabed).');
      draw();
    } catch (e) { if (tok === O.busy) msg(`${e.h5code || e.code || 'ERROR'}: ${e.message}`, true); }
  }
  // ---------- map ----------
  function frame() {
    const s = O.slice, cv = $('ovwMap'), r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    cv.width = Math.max(10, Math.round(r.width * dpr)); cv.height = Math.max(10, Math.round(r.height * dpr));
    let la0 = Math.min(s.lats[0], s.lats[s.nLat - 1]), la1 = Math.max(s.lats[0], s.lats[s.nLat - 1]), lo0 = Math.min(s.lons[0], s.lons[s.nLon - 1]), lo1 = Math.max(s.lons[0], s.lons[s.nLon - 1]);
    const dLa = s.nLat > 1 ? (la1 - la0) / (s.nLat - 1) : 1, dLo = s.nLon > 1 ? (lo1 - lo0) / (s.nLon - 1) : 1;
    la0 -= dLa / 2; la1 += dLa / 2; lo0 -= dLo / 2; lo1 += dLo / 2;
    const cosm = Math.cos((la0 + la1) / 2 * Math.PI / 180), W = cv.width, H = cv.height, pad = 30 * dpr;
    const sc = Math.min((W - 2 * pad) / ((lo1 - lo0) * cosm), (H - 2 * pad) / (la1 - la0)), ox = (W - (lo1 - lo0) * cosm * sc) / 2, oy = (H - (la1 - la0) * sc) / 2;
    return { dpr, W, H, la0, la1, lo0, lo1, cosm, sc, ox, oy, px: lon => ox + (lon - lo0) * cosm * sc, py: lat => oy + (la1 - lat) * sc, lon: x => lo0 + (x - ox) / (cosm * sc), lat: y => la1 - (y - oy) / sc };
  }
  function draw() {
    if (!O.slice) return;
    const s = O.slice, F = O.view = frame(), cv = $('ovwMap'), g = cv.getContext('2d'), L = O.layer, css = n => (ctx.cssv ? ctx.cssv(n) : getComputedStyle(document.body).getPropertyValue(n)).trim();
    g.clearRect(0, 0, F.W, F.H);
    // field image (row 0 = north)
    const im = document.createElement('canvas'); im.width = s.nLon; im.height = s.nLat; const ig = im.getContext('2d'), id = ig.createImageData(s.nLon, s.nLat);
    const latAsc = s.lats[s.nLat - 1] >= s.lats[0], lonAsc = s.lons[s.nLon - 1] >= s.lons[0], [lo, hi] = s.range;
    for (let a = 0; a < s.nLat; a++) for (let b = 0; b < s.nLon; b++) {
      const v = s.v[a * s.nLon + b], row = latAsc ? s.nLat - 1 - a : a, col = lonAsc ? b : s.nLon - 1 - b, o = (row * s.nLon + col) * 4;
      if (!Number.isFinite(v)) { id.data[o] = 150; id.data[o + 1] = 146; id.data[o + 2] = 136; id.data[o + 3] = 255; continue; }
      const c = ovwColor(L.palette, (v - lo) / (hi - lo)); id.data[o] = c[0]; id.data[o + 1] = c[1]; id.data[o + 2] = c[2]; id.data[o + 3] = 255;
    }
    ig.putImageData(id, 0, 0); g.imageSmoothingEnabled = s.nLat * s.nLon > 40000;
    g.drawImage(im, F.px(F.lo0), F.py(F.la1), (F.lo1 - F.lo0) * F.cosm * F.sc, (F.la1 - F.la0) * F.sc);
    // coastline (built-in, 70E-180E 50S-50N)
    try { g.strokeStyle = 'rgba(40,40,40,0.8)'; g.lineWidth = 1 * F.dpr; g.beginPath(); for (const ln of bpkCoast()) { let on = false; for (const [x0, y] of ln) { const x = F.lo1 > 180 && x0 < 0 ? x0 + 360 : x0; if (x < F.lo0 - 1 || x > F.lo1 + 1 || y < F.la0 - 1 || y > F.la1 + 1) { on = false; continue; } if (on) g.lineTo(F.px(x), F.py(y)); else g.moveTo(F.px(x), F.py(y)); on = true; } } g.stroke(); } catch (e) { /* no built-in coastline in this build */ }
    // graticule
    const span = Math.max(F.la1 - F.la0, F.lo1 - F.lo0), step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20].find(q => span / q <= 8) || 30;
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.fillStyle = css('--fg') || '#222'; g.font = `${11 * F.dpr}px sans-serif`; g.lineWidth = 1;
    for (let la = Math.ceil(F.la0 / step) * step; la <= F.la1; la += step) { g.beginPath(); g.moveTo(F.px(F.lo0), F.py(la)); g.lineTo(F.px(F.lo1), F.py(la)); g.stroke(); g.fillText(`${Math.abs(la).toFixed(step < 1 ? 2 : 0)}°${la < 0 ? 'S' : 'N'}`, 2, F.py(la) - 2); }
    for (let lo2 = Math.ceil(F.lo0 / step) * step; lo2 <= F.lo1; lo2 += step) { g.beginPath(); g.moveTo(F.px(lo2), F.py(F.la0)); g.lineTo(F.px(lo2), F.py(F.la1)); g.stroke(); const L2 = lo2 > 180 ? lo2 - 360 : lo2; g.fillText(`${Math.abs(L2).toFixed(step < 1 ? 2 : 0)}°${L2 < 0 ? 'W' : 'E'}`, F.px(lo2) + 2, F.H - 4); }
    // vectors
    if (s.u && s.w) {
      const gap = 30 * F.dpr, cellPx = (F.lo1 - F.lo0) / s.nLon * F.cosm * F.sc, every = Math.max(1, Math.round(gap / Math.max(1e-6, cellPx))), vmax = hi || 1;
      g.strokeStyle = 'rgba(255,255,255,0.9)'; g.fillStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 1.3 * F.dpr;
      for (let a = 0; a < s.nLat; a += every) for (let b = 0; b < s.nLon; b += every) {
        const u = s.u[a * s.nLon + b], w = s.w[a * s.nLon + b]; if (!Number.isFinite(u) || !Number.isFinite(w)) continue;
        const sp = Math.hypot(u, w); if (!(sp > 0)) continue;
        const len = Math.min(1, sp / vmax) * gap * 0.9, x = F.px(s.lons[b]), y = F.py(s.lats[a]), ex = x + u / sp * len, ey = y - w / sp * len, an = Math.atan2(ey - y, ex - x);
        g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
        g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex - 5 * F.dpr * Math.cos(an - 0.45), ey - 5 * F.dpr * Math.sin(an - 0.45)); g.lineTo(ex - 5 * F.dpr * Math.cos(an + 0.45), ey - 5 * F.dpr * Math.sin(an + 0.45)); g.closePath(); g.fill();
      }
    }
    // column point, ship, sub and the section line
    const lon2 = l => (F.lo1 > 180 && l < 0 ? l + 360 : l);
    if (O.cell && O.col) { const x = F.px(lon2(O.col.lon)), y = F.py(O.col.lat); g.strokeStyle = '#000'; g.lineWidth = 2 * F.dpr; g.beginPath(); g.arc(x, y, 6 * F.dpr, 0, 7); g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = 1 * F.dpr; g.beginPath(); g.arc(x, y, 6 * F.dpr, 0, 7); g.stroke(); }
    if (O.ship && O.sub) { g.setLineDash([6 * F.dpr, 4 * F.dpr]); g.strokeStyle = '#111'; g.lineWidth = 2 * F.dpr; g.beginPath(); g.moveTo(F.px(lon2(O.ship.lon)), F.py(O.ship.lat)); g.lineTo(F.px(lon2(O.sub.lon)), F.py(O.sub.lat)); g.stroke(); g.setLineDash([]); }
    const mark = (p, col, sq, lbl) => { if (!p) return; const x = F.px(lon2(p.lon)), y = F.py(p.lat), r = 6 * F.dpr; g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 1.5 * F.dpr; g.beginPath(); if (sq) g.rect(x - r, y - r, 2 * r, 2 * r); else g.ellipse(x, y, r * 1.4, r * 0.8, 0, 0, 7); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 3; g.font = `600 ${12 * F.dpr}px sans-serif`; g.strokeText(lbl, x + 10 * F.dpr, y - 8 * F.dpr); g.fillText(lbl, x + 10 * F.dpr, y - 8 * F.dpr); };
    mark(O.ship, '#2f6fde', true, 'Ship'); mark(O.sub, '#d8433b', false, 'Sub');
    // legend
    const lg = $('ovwLegC').getContext('2d'); for (let x = 0; x < 220; x++) { const c = ovwColor(L.palette, x / 219); lg.fillStyle = `rgb(${c})`; lg.fillRect(x, 0, 1, 12); }
    $('ovwLegLo').textContent = ovwNum(lo); $('ovwLegHi').textContent = ovwNum(hi);
    $('ovwLegU').textContent = `${L.units || ''}${s.depth != null ? ` at ${Math.round(s.depth * 10) / 10} m` : ''}${O.info.times[O.t] ? ' · ' + O.info.times[O.t].iso.replace('T', ' ').slice(0, 16) : ''} · grey: land or no data`;
  }
  const evPos = e => { const r = $('ovwMap').getBoundingClientRect(), F = O.view; const x = (e.clientX - r.left) * F.dpr, y = (e.clientY - r.top) * F.dpr; let lon = F.lon(x); const lat = F.lat(y); if (lon > 180) lon -= 360; return { lat, lon, inside: x >= F.px(F.lo0) && x <= F.px(F.lo1) && y >= F.py(F.la1) && y <= F.py(F.la0) }; };
  function valueAt(lat, lon) {
    const s = O.slice; if (!s) return NaN; const near = (arr, x) => { let bi = 0, bd = Infinity; for (let i = 0; i < arr.length; i++) { const d = Math.abs(arr[i] - x); if (d < bd) { bd = d; bi = i; } } return bi; };
    const lx = s.lons.some(x => x > 180) && lon < 0 ? lon + 360 : lon; return s.v[near(s.lats, lat) * s.nLon + near(s.lons, lx)];
  }
  function hover(e) {
    if (!O.view) return; const p = evPos(e); if (!p.inside) { $('ovwHover').textContent = ''; return; }
    const v = valueAt(p.lat, p.lon); $('ovwHover').textContent = `${wmFmtPos(p.lat, p.lon)}  ${Number.isFinite(v) ? ovwNum(v) + ' ' + (O.layer.units || '') : 'land / no data'}`;
  }
  function click(e) {
    if (!O.view) return; const p = evPos(e); if (!p.inside) return;
    if (O.mode === 'ship') { O.ship = { lat: p.lat, lon: p.lon }; syncPair(); draw(); return; }
    if (O.mode === 'sub') { O.sub = { lat: p.lat, lon: p.lon }; syncPair(); draw(); return; }
    const c = odvCellAt(O.file, O.info, p.lat, p.lon); if (!c) return; column(c);
  }
  // ---------- the column ----------
  async function column(c) {
    O.cell = c; const tok = ++O.busy; $('ovwCol').textContent = 'Reading the column…';
    try {
      await fetchReqs(odvColumnReqs(O.file, O.info, c.a, c.b, O.t)); if (tok !== O.busy) return;
      const col = O.col = odvColumn(O.file, O.info, c.a, c.b, O.t);
      drawProf(col); draw();
      if (!col.wetLevels) { $('ovwCol').innerHTML = `<b>${ovwEsc(wmFmtPos(col.lat, col.lon))}</b>: land or no data.`; $('ovwUseProf').disabled = true; return; }
      const surf = Object.entries(col.surface).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => `${ovwEsc(k.replace(/ \(.*$/, ''))} ${ovwNum(v)}`).join(' · ');
      const fileV = re => { const e = Object.entries(col.surface).find(([k, v]) => re.test(k) && Number.isFinite(v)); return e ? { name: e[0], v: e[1] } : null; };
      const fS = fileV(/sonic|sld|layer_depth/i), fA = fileV(/channel|axis|sofar/i), m = v => (Number.isFinite(v) ? Math.round(v) + ' m' : '–');
      const sldTxt = fS ? `<b>${m(fS.v)}</b> (file, ${ovwEsc(fS.name)}; from this profile ${col.sld === 0 ? 'none' : m(col.sld)})` : `<b>${m(col.sld)}</b>${col.sld === 0 ? ' (no surface duct)' : ''} (from this profile)`;
      const axTxt = fA ? `<b>${m(fA.v)}</b> (file, ${ovwEsc(fA.name)}; from this profile ${Number.isFinite(col.axis) ? m(col.axis) : 'none within the column'})` : `<b>${Number.isFinite(col.axis) ? m(col.axis) : 'none in this column'}</b>`;
      $('ovwCol').innerHTML = `<b>${ovwEsc(wmFmtPos(col.lat, col.lon))}</b>${O.info.times[O.t] ? ', ' + ovwEsc(O.info.times[O.t].iso.replace('T', ' ').slice(0, 16)) : ''}<br>${col.wetLevels} levels to ${Math.round(col.bottom)} m · sound speed ${ovwEsc(col.cSource)}<br>Sonic layer depth ${sldTxt}<br>Channel axis ${axTxt}${surf ? '<br>' + surf : ''}`;
      $('ovwUseProf').disabled = col.wetLevels < 2 || !O.info.id.T.length && !O.info.id.c.length;
    } catch (e) { if (tok === O.busy) $('ovwCol').textContent = `${e.h5code || e.code || 'ERROR'}: ${e.message}`; }
  }
  function clearProf() { const cv = $('ovwProf'), g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height); }
  function drawProf(col) {
    const cv = $('ovwProf'), r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const g = cv.getContext('2d'), W = cv.width, H = cv.height, css = n => getComputedStyle(document.body).getPropertyValue(n).trim() || '#333';
    g.clearRect(0, 0, W, H);
    const panels = [['T', col.T.map((_, i) => col.T[i]), '°C', '#d8433b'], ['S', col.S, '', '#2f8f6f'], ['c', col.c, 'm/s', '#2f6fde'], ['σt', col.rho, '', '#8a5cc2']].filter(p => p[1].some(Number.isFinite));
    const zMax = Math.max(10, ...col.z.filter((z, i) => panels.some(p => Number.isFinite(p[1][i])))), top = 18 * dpr, bot = H - 16 * dpr, left = 34 * dpr, gap = 6 * dpr, pw = (W - left - 4 * dpr - gap * (panels.length - 1)) / Math.max(1, panels.length);
    const Y = z => top + (bot - top) * z / zMax;
    g.font = `${10 * dpr}px sans-serif`; g.fillStyle = css('--fg2'); g.strokeStyle = css('--line') || '#ccc'; g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const z = zMax * k / 4, y = Y(z); g.fillText(String(Math.round(z)), 2, y + 3 * dpr); }
    panels.forEach(([nm, vals, u, colr], pi) => {
      const x0 = left + pi * (pw + gap), fin = vals.filter(Number.isFinite), a = Math.min(...fin), b = Math.max(...fin), d = b - a || 1, X = v => x0 + (pw - 4 * dpr) * (v - a) / d + 2 * dpr;
      g.strokeStyle = css('--line') || '#ccc'; g.strokeRect(x0, top, pw, bot - top);
      g.fillStyle = css('--fg'); g.fillText(`${nm}${u ? ' ' + u : ''}`, x0 + 2 * dpr, top - 5 * dpr); g.fillStyle = css('--fg2'); g.fillText(ovwNum(a), x0 + 1 * dpr, H - 3 * dpr);
      g.strokeStyle = colr; g.lineWidth = 2 * dpr; g.beginPath(); let on = false;
      col.z.forEach((z, i) => { const v = vals[i]; if (!Number.isFinite(v)) { on = false; return; } if (on) g.lineTo(X(v), Y(z)); else g.moveTo(X(v), Y(z)); on = true; }); g.stroke();
      g.fillStyle = colr; col.z.forEach((z, i) => { const v = vals[i]; if (Number.isFinite(v)) { g.beginPath(); g.arc(X(v), Y(z), 2 * dpr, 0, 7); g.fill(); } });
    });
    const mk = (z, lbl, c) => { if (!(z > 0) || z > zMax) return; g.setLineDash([4 * dpr, 3 * dpr]); g.strokeStyle = c; g.lineWidth = 1 * dpr; g.beginPath(); g.moveTo(left, Y(z)); g.lineTo(W - 4 * dpr, Y(z)); g.stroke(); g.setLineDash([]); g.fillStyle = c; g.fillText(lbl, W - 70 * dpr, Y(z) - 3 * dpr); };
    mk(col.sld, `SLD ${Math.round(col.sld)} m`, '#c0392b'); mk(col.axis, `axis ${Math.round(col.axis)} m`, '#1f5fbf');
  }
  async function useProfile() {
    if (!O.col) return; msg('Making the ocean from this column…');
    try {
      const fr = O.lazy ? await nciPrefetch(O.lazy, odvColumnReqs(O.file, O.info, O.cell.a, O.cell.b, O.t)) : O.file;
      if (O.lazy) O.file = fr;
      const imp = nciImportProfile(O.file, O.col.lat, O.col.lon, O.t, { area: state.area, fileName: O.name, times: O.info.times.map(q => ({ index: q.index, iso: q.iso })), profileOpts: { method: 'nearest' } });
      nciApplyOcean(state, imp); if (state.area.oceanGrid) state.area.oceanGrid.enabled = false;
      ctx.changed('ocean'); msg(`Done: the scenario's ocean is the column at ${wmFmtPos(O.col.lat, O.col.lon)} (${imp.ocean.nodes.length} profile points).`);
    } catch (e) { msg(`${e.code || 'ERROR'}: ${e.message}`, true); }
  }
  // ---------- ship, sub and the Section ----------
  function syncPair() {
    const ok = !!(O.ship && O.sub); $('ovwSection').disabled = !ok;
    if (!O.ship && !O.sub) { $('ovwPair').textContent = 'Choose Place ship and Place sub, then click the map.'; return; }
    const parts = [O.ship ? `Ship ${wmFmtPos(O.ship.lat, O.ship.lon)}` : 'Ship not placed', O.sub ? `Sub ${wmFmtPos(O.sub.lat, O.sub.lon)}` : 'Sub not placed'];
    if (ok) { const d = distanceBearing(O.ship.lat, O.ship.lon, O.sub.lat, O.sub.lon); parts.push(`<b>${toDisp('underwater', d.dist).toFixed(1)} ${unitLabel('underwater')}</b> (${(d.dist / NM_M).toFixed(1)} nm) on <b>${Math.round(d.bearing)}°</b> true`); }
    $('ovwPair').innerHTML = parts.join('<br>');
  }
  async function showSection() {
    if (!O.ship || !O.sub) return;
    const P = state.platforms, sensor = P.find(p => p.id === state.sensorId) || P[0];
    let target = P.find(p => p.id === state.targetId && p.id !== sensor.id) || P.find(p => p.kind === 'submarine' && p.id !== sensor.id);
    if (!target) { msg('There is no target unit: add a submarine in Scenario > Units (or choose one in Sensor and target).', true); return; }
    const d = distanceBearing(O.ship.lat, O.ship.lon, O.sub.lat, O.sub.lon), mid = destination(O.ship.lat, O.ship.lon, d.bearing, d.dist / 2);
    const sizeNm = Math.max(12, Math.min(300, Math.ceil(d.dist / NM_M * 1.4 + 10))), area = { ...state.area, lat0: mid.lat, lon0: mid.lon, sizeM: sizeNm * NM_M };
    msg('Moving the scenario and reading the water and seabed along the line…');
    try {
      const id = O.info.id, bathyHere = !!id.bathy, builtinSea = !bathyHere && bpkCovers(mid.lat, mid.lon);
      wmApply(state, { box: { lat: mid.lat, lon: mid.lon, sizeNm }, placed: { [sensor.id]: O.ship, [target.id]: O.sub }, keepEarth: true, seabed: builtinSea, ocean: 0 });
      state.targetId = target.id; state.sensorId = sensor.id; state._secBearing = null;
      const z = +$('ovwSubZ').value; if (z > 0) { target.z = z; if (state.target) state.target.depth = z; }
      const names = [...id.T, ...id.S, ...id.c].map(q => q.name), notes = [];
      if (names.length && id.zDim) {
        const fr = O.lazy ? await nciPrefetchBox(O.lazy, O.file, area, O.t, names) : O.file; if (O.lazy) O.file = fr;
        const r = nciImportOceanGrid(O.file, area, O.t, { fileName: O.name, times: O.info.times });
        let centre = null; try { centre = nciImportProfile(O.file, mid.lat, mid.lon, O.t, { area, fileName: O.name, times: O.info.times }); } catch (e) { centre = null; }
        nciApplyOceanGrid(state, r, centre); notes.push(`water from ${O.name} (${r.grid.nx} × ${r.grid.ny} nodes)`);
      }
      if (bathyHere) {
        const fr = O.lazy ? await nciPrefetchBox(O.lazy, O.file, area, 0, [id.bathy.name]) : O.file; if (O.lazy) O.file = fr;
        try { const sb = nciImportSeabed(O.file, area); nciApplySeabed(state, sb.grid); notes.push('seabed from the file'); } catch (e) { notes.push('seabed: ' + e.message); }
      } else if (builtinSea) notes.push('seabed from the built-in grid');
      ctx.changed('geo'); msg(`Scenario moved: ${notes.join(', ')}.`);
      ctx.openSection();
    } catch (e) { msg(`${e.code || 'ERROR'}: ${e.message}`, true); }
  }
  // ---------- 3D: the surface field over the seabed ----------
  async function open3d() {
    if (!O.slice || !ctx.open3d) return;
    const L = O.layer, k0 = O.info.depths.length ? O.info.depths[0].k : 0, st = odvStride(O.file, O.info.id, 400);
    let s = O.slice;
    try { if (L.kind === '3d' && O.k !== k0) { await fetchReqs(odvSliceReqs(O.file, O.info, L, O.t, k0, st)); s = odvSlice(O.file, O.info, L, O.t, k0, st); } } catch (e) { s = O.slice; }
    let bed = null; const bl = O.info.layers.find(q => q.bed != null);
    if (bl) { try { await fetchReqs(odvSliceReqs(O.file, O.info, bl, O.t, 0, st)); bed = odvSlice(O.file, O.info, bl, O.t, 0, st); } catch (e) { bed = null; } }
    const la0 = Math.min(...s.lats), la1 = Math.max(...s.lats), lo0 = Math.min(...s.lons), lo1 = Math.max(...s.lons), c = { lat: (la0 + la1) / 2, lon: (lo0 + lo1) / 2 };
    const corner = (a, b) => toLocal(c.lat, c.lon, a, b > 180 ? b - 360 : b), P = [corner(la0, lo0), corner(la0, lo1), corner(la1, lo0), corner(la1, lo1)];
    const bounds = { x0: Math.min(...P.map(p => p.x)), x1: Math.max(...P.map(p => p.x)), y0: Math.min(...P.map(p => p.y)), y1: Math.max(...P.map(p => p.y)) };
    const img = document.createElement('canvas'); img.width = s.nLon; img.height = s.nLat; const ig = img.getContext('2d'), id = ig.createImageData(s.nLon, s.nLat), [lo, hi] = s.range, latAsc = s.lats[s.nLat - 1] >= s.lats[0];
    for (let a = 0; a < s.nLat; a++) for (let b = 0; b < s.nLon; b++) { const v = s.v[a * s.nLon + b], o = (((latAsc ? s.nLat - 1 - a : a)) * s.nLon + b) * 4; if (!Number.isFinite(v)) { id.data[o + 3] = 0; continue; } const cc = ovwColor(L.palette, (v - lo) / (hi - lo)); id.data[o] = cc[0]; id.data[o + 1] = cc[1]; id.data[o + 2] = cc[2]; id.data[o + 3] = 255; }
    ig.putImageData(id, 0, 0);
    const near = (arr, x) => { let bi = 0, bd = Infinity; for (let i = 0; i < arr.length; i++) { const d = Math.abs(arr[i] - x); if (d < bd) { bd = d; bi = i; } } return bi; };
    const depthAt = (x, y) => {
      const q = fromLocal(c.lat, c.lon, x, y), lx = lo1 > 180 && q.lon < 0 ? q.lon + 360 : q.lon;
      if (bed) { const v = bed.v[near(bed.lats, q.lat) * bed.nLon + near(bed.lons, lx)]; if (Number.isFinite(v)) return v; }
      try { const z = bpkZAt('m4', q.lat, q.lon); if (Number.isFinite(z)) return Math.max(-z, -50); } catch (e) { /* no built-in seabed */ }
      return bed ? -20 : 200;
    };
    const units = [], lines = [];
    const xy = p => toLocal(c.lat, c.lon, p.lat, p.lon);
    if (O.ship) { const p = xy(O.ship); units.push({ id: 'ovwShip', name: 'Ship', x: p.x, y: p.y, z: 0, side: 'blue', kind: 'surface', note: '' }); }
    if (O.sub) { const p = xy(O.sub), z = +$('ovwSubZ').value || 100; units.push({ id: 'ovwSub', name: 'Submarine', x: p.x, y: p.y, z, side: 'red', kind: 'submarine', note: '' }); }
    if (O.ship && O.sub) { const a = xy(O.ship), b = xy(O.sub); lines.push({ pts: [[a.x, a.y, 0], [b.x, b.y, 0]], rgba: [1, 1, 1, 0.9] }); }
    const key = 'ovw|' + O.src + '|' + L.key + '|' + O.t + '|' + (bed ? 'bed' : 'nobed');
    const spec = { title: '3D · Ocean data', key, bounds, depthAt, land: (x, y) => !(depthAt(x, y) > 0), units, lines, rings: [], buoys: [], torps: [], curtain: null, curtains: [],
      sheet: { d: 0.5, img, key: key + '|sheet', name: 'Surface field', label: `${L.label.replace(/ \(.*$/, '')} at the surface${O.info.times[O.t] ? ', ' + O.info.times[O.t].iso.replace('T', ' ').slice(0, 16) : ''} (${ovwNum(lo)} to ${ovwNum(hi)} ${L.units || ''})` }, focus: null, live: false };
    ctx.open3d(() => spec, { view: 'oblique' });
  }
  return {
    show() { setup(); $('ovwView').hidden = false; if (O.slice) requestAnimationFrame(draw); },
    hide() { if (ready) $('ovwView').hidden = true; },
    openBlob, useBuiltin,
    info: () => ({ loaded: !!O.file, name: O.name, src: O.src, layers: O.info ? O.info.layers.map(L => L.key) : [], layer: O.layer && O.layer.key, k: O.k, t: O.t, depths: O.info ? O.info.depths : [], slice: O.slice ? { nLat: O.slice.nLat, nLon: O.slice.nLon, range: O.slice.range, wet: O.slice.wet, stride: O.slice.stride } : null, col: O.col ? { lat: O.col.lat, lon: O.col.lon, sld: O.col.sld, axis: O.col.axis, bottom: O.col.bottom, wet: O.col.wetLevels } : null, ship: O.ship, sub: O.sub, lazy: !!O.lazy, msg: $('ovwMsg') ? $('ovwMsg').textContent : '' }),
    /** test hooks: place by position, pick a layer, depth index, time */
    set: o => { if (o.ship) O.ship = o.ship; if (o.sub) O.sub = o.sub; if (o.layer) { O.layer = O.info.layers.find(L => L.key === o.layer) || O.layer; $('ovwLayer').value = O.layer.key; } if (o.depthIndex != null) { O.k = O.info.depths[o.depthIndex].k; $('ovwDepth').value = String(o.depthIndex); } if (o.t != null) { O.t = o.t; $('ovwTime').value = String(o.t); } syncCtl(); syncPair(); return refresh(); },
    columnAt: async (lat, lon) => { const c = odvCellAt(O.file, O.info, lat, lon); if (c) await column(c); return O.col; },
    showSection, open3d,
  };
}
