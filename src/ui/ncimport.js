// Real-world data in the Scenario view's Ocean tab: the area's geographic anchor (area.geo) and "Import NetCDF..." (classic CDF-1/2/5 files read on this
// computer by data/netcdf.js; nothing is uploaded). An ocean profile at a chosen position and time becomes the area's ocean ('points' mode, with
// provenance in area.oceanSource); a bathymetry/elevation variable becomes the gridded seabed (sim/terraingrid.js, terrain type 'grid').
// The pure pipeline (nciImportProfile, nciImportSeabed, nciApplyOcean, nciApplySeabed, labels and validation) is DOM-free and tested in Node
// (tests/ncimport.test.mjs); createNcImport is the UI. Units shown: depth m, surface distance nm, positions in decimal degrees.
import { ncOpen, ncOpenBlob, ncRead, ncByteRanges, ncDetect, ncPrefetchH5, NC_HDF5_HINT } from '../data/netcdf.js';
import { nciIdentify, nciProfileAt, nciToOceanReport, nciBathyGrid, nciGridDepthAt, nciSummary, nciLonInfo, nciLonToGrid, nciBathySign } from '../data/oceanimport.js';
import { fromLocal } from '../common/geo.js';
import { terrainDepth, NM_M } from '../sim/area.js';
import { tgFromLatLonGrid, tgStats, TG_MAX_N } from '../sim/terraingrid.js';
import { ogEncode, ogStats, activeOceanGrid, OG_MAX_N, OG_MAX_VALUES, OG_MAX_LEVELS } from '../sim/oceangrid.js';
import { cleanFeatures } from '../sim/oceanfeatures.js';
import { buildEnvironment, DEFAULT_BATHY } from '../physics/environment.js';
import { drawProfiles } from './draw.js';
import { gtfIsTiff, gtfIsZip, gtfImportFiles, gtfTidShares, gtfTidSentence } from '../data/geotiff.js';
import { oclNetcdf, oclCovers, OCL_READY, OCL_MONTH_NAMES } from '../data/oceanclim.js';
import { ndgCheck } from '../data/ncdiag.js';
import { cvgBuild, cvgBuildAsync, cvgWith } from '../data/curvi.js';
import { BRAND } from './branding.js';
import { bpkCovers, bpkZAt } from '../data/bathypack.js';
import { odvUnits } from '../data/oceanfield.js';

// Files up to this size are read into memory at once; larger ones are opened lazily (header only) and only the byte ranges a profile or a seabed
// box needs are read (ncByteRanges + Blob.slice).
export const NCI_MEM_LIMIT = 256 * 1048576;
const NCI_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const nciEsc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- labels ----------
/** "35.000° N, 40.000° W" from { lat, lon }. */
export const nciLatLonText = (p, dp = 3) => `${Math.abs(p.lat).toFixed(dp)}° ${p.lat >= 0 ? 'N' : 'S'}, ${Math.abs(((p.lon + 540) % 360) - 180).toFixed(dp)}° ${((p.lon + 540) % 360) - 180 >= 0 ? 'E' : 'W'}`;
/** Short form for banners: "35.0 N 20.0 W". */
export const nciLatLonShort = (lat, lon) => { const L = ((lon + 540) % 360) - 180; return `${Math.abs(lat).toFixed(1)} ${lat >= 0 ? 'N' : 'S'} ${Math.abs(L).toFixed(1)} ${L >= 0 ? 'E' : 'W'}`; };
/** Time label: "Jan" style month and year for monthly or coarser steps (climatologies), the ISO date and time otherwise. */
export function nciTimeLabel(iso, monthly) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso ? String(iso) : '';
  const y = iso.slice(0, 4), m = +iso.slice(5, 7);
  return monthly ? `${NCI_MONTHS[m - 1] || ''} ${y}` : iso.slice(0, 16).replace('T', ' ');
}
const nciMonthly = times => times.length < 2 || times.some((t, k) => k > 0 && Number.isFinite(Date.parse(t.iso)) && Date.parse(t.iso) - Date.parse(times[k - 1].iso) > 20 * 86400e3);
/** Signature of a node list (to tell whether the imported ocean has been edited since). */
export const nciNodesSig = nodes => { let h = 2166136261; const t = JSON.stringify((nodes || []).map(n => [Math.round(n.z * 10), Math.round(n.T * 1000), Math.round(n.S * 1000)])); for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return (nodes || []).length + ':' + h.toString(16); };

/** Validate area.oceanSource from a scenario file: { source | null, warnings }. */
export function nciCleanOceanSource(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return { source: null, warnings: ['Ignored invalid area.oceanSource'] };
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''), num = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  const s = { file: str(src.file, 120), vars: str(src.vars, 120), lat: num(src.lat, -90, 90), lon: num(src.lon, -360, 360), gridLat: num(src.gridLat, -90, 90), gridLon: num(src.gridLon, -360, 360),
    timeIndex: Number.isInteger(src.timeIndex) && src.timeIndex >= 0 ? src.timeIndex : null, time: str(src.time, 40), timeLabel: str(src.timeLabel, 40), method: str(src.method, 20), nodesSig: str(src.nodesSig, 40), note: str(src.note, 300) };
  if (!s.file || s.lat === null || s.lon === null) return { source: null, warnings: ['Ignored area.oceanSource without a file name and position'] };
  return { source: s, warnings: [] };
}
/** "Ocean: gridded from cmems_front.nc (41 x 41 nodes, 8 levels, 2.5 nm apart), Jan 2024", or '' without an active gridded ocean. */
export function nciOceanGridLabel(state) {
  const g = activeOceanGrid(state.area); if (!g) return '';
  const s = g.source || {};
  return `Ocean: gridded from ${s.file || 'an imported file'} (${g.nx} × ${g.ny} nodes, ${g.z.length} levels, ${(Math.max(g.dx, g.dy) / NM_M).toFixed(1)} nm apart)${s.timeLabel ? ', ' + s.timeLabel : ''}`;
}
/** "Ocean: imported from woa_like.nc at 35.0 N 20.0 W, Jan 2024" (plus "edited since" when the points were changed), or '' when not imported. A gridded ocean wins. */
export function nciOceanLabel(state) {
  const gl = nciOceanGridLabel(state); if (gl) return gl;
  const s = state.area && state.area.oceanSource; if (!s || state.ocean.mode !== 'points') return '';
  const edited = s.nodesSig && s.nodesSig !== nciNodesSig(state.ocean.nodes);
  return `Ocean: imported from ${s.file} at ${nciLatLonShort(s.lat, s.lon)}${s.timeLabel ? ', ' + s.timeLabel : ''}${edited ? ' (points edited since)' : ''}`;
}
/** "Seabed: gridded from gebco_like.nc (129 x 129 nodes, 0.5 nm apart)", or ''. */
export function nciSeabedLabel(state) {
  const T = state.area && state.area.terrain; if (!T || T.type !== 'grid' || !T.grid) return '';
  const g = T.grid, src = g.source && g.source.file ? g.source.file : 'an imported file';
  return `Seabed: gridded from ${src} (${g.nx} × ${g.ny} nodes, ${(Math.max(g.dx, g.dy) / NM_M).toFixed(2)} nm apart)`;
}

// ---------- opening files (memory or lazy) ----------
/** Open a File/Blob: { file, lazy, name, error }. Small files are read whole; large ones header-only (see nciPrefetch). Never throws. */
export async function nciOpenFile(blob, opts = {}) {
  const name = blob.name || opts.name || 'file.nc', limit = opts.memLimit ?? NCI_MEM_LIMIT;
  try {
    if (blob.size <= limit) { let file = ncOpen(new Uint8Array(await blob.arrayBuffer()), { name }); if (nciIdentify(file).layout === 'curvilinear') file = cvgBuild(file); return { file, lazy: false, name, error: null }; }
    const head = await ncOpenBlob(blob, { name });
    const lz = { head, blob, ranges: [] };
    const small = head.vars.filter(v => v.dims.length <= 1 || (v.slabBytes || 0) * Math.max(1, v.isRecord ? head.numrecs : 1) <= 1048576).map(v => ({ name: v.name }));
    let file = await nciPrefetch(lz, small);
    /* v82: curvilinear model grids: a regular-grid view; later prefetches are translated to the model cells they need */
    if (nciIdentify(head).layout === 'curvilinear') { lz.vfile = await cvgBuildAsync(head); file = cvgWith(lz.vfile, file); }
    return { file, lazy: lz, name, error: null };
  } catch (e) {
    return { file: null, lazy: false, name, error: { code: e.code || 'ERROR', message: e.message || String(e), hint: e.hint || '', h5code: e.h5code || '', format: e.format || '', where: e.where || '' } };
  }
}
/**
 * v78: open what the user picked: a NetCDF file (nciOpenFile), or GeoTIFF / GEBCO zip files (several may be picked together: depths plus TID),
 * which data/geotiff.js turns into an in-memory NetCDF-3 file. Returns nciOpenFile's shape plus extraNotes. Never throws.
 */
export async function nciOpenAny(list, opts = {}) {
  const f = list[0];
  try {
    const head = new Uint8Array(await f.slice(0, 8).arrayBuffer());
    if (!gtfIsTiff(head) && !gtfIsZip(head)) return nciOpenFile(f, opts);
    const files = []; for (const b of list) files.push({ name: b.name || 'file.tif', data: new Uint8Array(await b.arrayBuffer()) });
    const imp = gtfImportFiles(files);
    return { file: ncOpen(imp.bytes, { name: imp.name }), lazy: false, name: imp.name, error: null, extraNotes: imp.notes, tidShares: imp.tidShares };
  } catch (e) {
    return { file: null, lazy: false, name: f.name || 'file', error: { code: e.code || 'ERROR', message: e.message || String(e), hint: e.hint || '', h5code: e.h5code || '', format: e.format || '', where: e.where || '' } };
  }
}
/** Lazy files: fetch the byte ranges of the given reads ({ name, sel }) and return a file object whose reads are served from everything fetched so far. */
export async function nciPrefetch(lz, reqs) {
  if (lz.vfile) { const src = await nciPrefetchSrc(lz, reqs.flatMap(q => lz.vfile.virtual.sourceReqs(q.name, q.sel))); return cvgWith(lz.vfile, src); }
  return nciPrefetchSrc(lz, reqs);
}
async function nciPrefetchSrc(lz, reqs) {
  if (lz.head.format === 'hdf5') { for (const q of reqs) await ncPrefetchH5(lz.head, q.name, q.sel); return lz.head; }
  for (const q of reqs) for (const r of ncByteRanges(lz.head, q.name, q.sel)) {
    if (lz.ranges.some(h => r.off >= h.off && r.off + r.len <= h.off + h.u8.length)) continue;
    lz.ranges.push({ off: r.off, u8: new Uint8Array(await lz.blob.slice(r.off, r.off + r.len).arrayBuffer()) });
  }
  const R = lz.ranges, size = lz.head.size;
  return { ...lz.head, src: { kind: 'ranges', size, view(off, len) {
    for (const r of R) if (off >= r.off && off + len <= r.off + r.u8.length) return new DataView(r.u8.buffer, r.u8.byteOffset + off - r.off, len);
    const e = new Error('This part of the large file was not read (the reader asked for bytes outside the prefetched window). Cut the file to a smaller box (for example with ncks -d) and import that.'); e.code = 'LAZY_MISS'; throw e;
  } } };
}
// Index window [i - w, i + w] of the axis value nearest x (clipped).
function nciWindow(vals, x, w) {
  let best = 0, bd = Infinity; vals.forEach((v, i) => { const d = Math.abs(v - x); if (d < bd) { bd = d; best = i; } });
  const a = Math.max(0, best - w), b = Math.min(vals.length - 1, best + w); return [a, b - a + 1, 1];
}
/** Lazy files: read what a profile at (lat, lon, time) needs (a +/-3 cell window of every T/S/sound-speed variable over all depths). */
export async function nciPrefetchProfile(lz, file, lat, lon, timeIndex) {
  const id = nciIdentify(file), reqs = [];
  const names = [...id.T, ...id.S, ...id.c].map(q => q.name);
  if (id.layout !== 'grid') { for (const n of names) reqs.push({ name: n }); return nciPrefetch(lz, reqs); }
  const lats = Array.from(ncRead(file, id.lat).data), lons = Array.from(ncRead(file, id.lon).data);
  const lonG = lons.length && Math.max(...lons) > 180 && lon < 0 ? lon + 360 : lon;
  for (const n of names) {
    const v = file.vars.find(q => q.name === n), sel = {};
    for (const d of v.dims) sel[d] = d === id.latDim ? nciWindow(lats, lat, 3) : d === id.lonDim ? nciWindow(lons, lonG, 3) : d === id.timeDim ? [timeIndex, 1, 1] : [0, (file.dims.find(q => q.name === d) || {}).len || file.numrecs, 1];
    reqs.push({ name: n, sel });
  }
  return nciPrefetch(lz, reqs);
}

/** Large files: read every given variable over the box of a square area (+1 degree margin), all depths, one time step (gridded ocean / seabed import). */
export async function nciPrefetchBox(lz, file, area, timeIndex, names) {
  const id = nciIdentify(file), lats = Array.from(ncRead(file, id.lat).data), lons = Array.from(ncRead(file, id.lon).data);
  const hl = area.sizeM / 2 / 111195 * 1.05 + 1, hlo = hl / Math.max(0.05, Math.cos(area.lat0 * Math.PI / 180));
  const idx = (vals, a, b) => { const k = vals.map((x, i) => i).filter(i => vals[i] >= a && vals[i] <= b); return k.length ? [Math.min(...k), Math.max(...k) - Math.min(...k) + 1, 1] : [0, 1, 1]; };
  const conv = lons.some(x => x > 180) ? (x => (x < 0 ? x + 360 : x)) : (x => x), w0 = conv(((area.lon0 - hlo + 540) % 360) - 180), w1 = conv(((area.lon0 + hlo + 540) % 360) - 180);
  const lonSel = w0 < w1 && hlo < 170 ? idx(lons, w0, w1) : [0, lons.length, 1], reqs = [];
  for (const name of names) {
    const v = file.vars.find(q => q.name === name); if (!v) continue; const sel = {};
    for (let k = 0; k < v.dims.length; k++) { const dn = v.dims[k], len = v.shape[k] || file.numrecs; sel[dn] = dn === id.latDim ? idx(lats, area.lat0 - hl, area.lat0 + hl) : dn === id.lonDim ? lonSel : dn === id.timeDim ? [timeIndex, 1, 1] : [0, len, 1]; }
    reqs.push({ name, sel });
  }
  return nciPrefetch(lz, reqs);
}

/** v81: the file check report (data/ncdiag.js) in its own dialog, with Copy and Save (also used by the Ocean data view). */
export async function nciReportDialog(f) {
  const $ = id => document.getElementById(id), el = (tag, attrs) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; };
  if (!document.getElementById('nciStyle')) { const st = el('style', { id: 'nciStyle' }); st.textContent = NCI_CSS; document.head.appendChild(st); }
  let d = $('ndgDlg');
  if (!d) {
    d = el('dialog', { id: 'ndgDlg', 'aria-labelledby': 'ndgTitle' });
    d.innerHTML = `<div class="nciHead"><h2 id="ndgTitle">File check report</h2><span class="sp"></span><button type="button" id="ndgCopy">Copy</button><button type="button" id="ndgSave">Save as text</button><button type="button" id="ndgClose">Close</button></div>
      <div class="ndgLine"><span class="hint">Feedback line:</span> <code id="ndgLine"></code></div><pre id="ndgText" tabindex="0"></pre><div id="ndgMsg" class="hint" aria-live="polite"></div>`;
    document.body.appendChild(d);
    $('ndgClose').addEventListener('click', () => d.close());
    $('ndgCopy').addEventListener('click', async () => { const t = $('ndgText').textContent; try { await navigator.clipboard.writeText(t); $('ndgMsg').textContent = 'Copied.'; } catch (e) { const r = document.createRange(); r.selectNodeContents($('ndgText')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); $('ndgMsg').textContent = 'Copying is blocked here: the report is selected, press Ctrl+C.'; } });
    $('ndgSave').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('ndgText').textContent], { type: 'text/plain' })); a.download = (d.dataset.name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_') + '_check.txt'; document.body.appendChild(a); a.click(); a.remove(); });
  }
  d.dataset.name = f.name || 'file';
  $('ndgLine').textContent = ''; $('ndgText').textContent = `Checking ${f.name} (${(f.size / 1048576).toFixed(1)} MB)…`; $('ndgMsg').textContent = '';
  if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
  const r = await ndgCheck(f, { app: BRAND.version });
  $('ndgLine').textContent = r.line; $('ndgText').textContent = r.text;
  d.dataset.code = r.code;
}

// ---------- pure pipeline ----------
/** Deepest terrain depth over a 21 x 21 sample of the area (to extend an imported profile to the seabed). */
const nciAreaMaxDepth = area => { let m = 0; for (let j = 0; j <= 20; j++) for (let i = 0; i <= 20; i++) m = Math.max(m, terrainDepth(area, (i / 20 - 0.5) * area.sizeM, (j / 20 - 0.5) * area.sizeM)); return m; };
/**
 * Profile at (lat, lon, timeIndex) -> { profile, ocean ('points' DEFAULT_OCEAN shape), source (area.oceanSource), maxErr, notes }. opts: { area (for
 * the depth to extend to), fileName, times (nciSummary times, for the label) }. Throws NcError (OUTSIDE, NO_VARIABLE ...) with a readable message.
 */
export function nciImportProfile(file, lat, lon, timeIndex = 0, opts = {}) {
  const profile = nciProfileAt(file, lat, lon, timeIndex, opts.profileOpts || {});
  if (profile.z.length < 2) throw Object.assign(new Error(`Fewer than two valid levels at ${nciLatLonShort(lat, lon)} (land or no data): choose another position.`), { code: 'NO_DATA' });
  const maxDepth = Math.max(profile.maxDepth, opts.area ? nciAreaMaxDepth(opts.area) : 0, 200);
  const rep = nciToOceanReport(profile, { maxDepth });
  const times = opts.times || [], iso = profile.time && profile.time.iso ? profile.time.iso : (times[timeIndex] && times[timeIndex].iso) || '';
  const v = profile.vars || {};
  const source = { file: (opts.fileName || file.name || 'NetCDF file').slice(0, 120), vars: [v.T && `T=${v.T}`, v.S && `S=${v.S}`, v.c && `c=${v.c}`, v.z && `z=${v.z}`].filter(Boolean).join(', ').slice(0, 120),
    lat, lon, gridLat: Number.isFinite(profile.gridLat) ? profile.gridLat : null, gridLon: Number.isFinite(profile.gridLon) ? profile.gridLon : null,
    timeIndex: profile.timeIndex ?? timeIndex ?? null, time: iso.slice(0, 40), timeLabel: nciTimeLabel(iso, nciMonthly(times)).slice(0, 40), method: String(profile.method || '').slice(0, 20),
    nodesSig: nciNodesSig(rep.ocean.nodes), note: (profile.notes || []).join(' ').slice(0, 300) };
  return { profile, ocean: rep.ocean, source, maxErr: rep.maxErr, notes: [...(profile.notes || []), ...(rep.notes || [])] };
}
/** Make the imported ocean the area's ocean; anchors the area at the profile position when it has no real position yet. */
export function nciApplyOcean(state, imp) {
  state.ocean = JSON.parse(JSON.stringify(imp.ocean)); state.ocean.preset = '';
  state.area.oceanSource = { ...imp.source };
  if (!state.area.geo) nciSetGeo(state, imp.source.lat, imp.source.lon);
}
/** Set (or clear with null) the area's real position; the map plane is centred on it. */
export function nciSetGeo(state, lat, lon) {
  if (lat === null || !Number.isFinite(lat) || !Number.isFinite(lon)) { state.area.geo = null; return; }
  const la = Math.max(-89, Math.min(89, lat)), lo = ((lon + 540) % 360) - 180;
  state.area.geo = { lat: la, lon: lo }; state.area.lat0 = la; state.area.lon0 = lo;
}
/** Coverage box size (nm, east-west and north-south at its centre latitude) and centre of an nciSummary coverage. */
export function nciCoverageBox(cov) {
  if (!cov) return null;
  const lat = (cov.latMin + cov.latMax) / 2, span = cov.periodic ? 360 : cov.lonMax - cov.lonMin, lon = cov.periodic ? 0 : cov.lonMin + span / 2;
  return { lat, lon: ((lon + 540) % 360) - 180, ewNm: span * 60 * Math.cos(lat * Math.PI / 180), nsNm: (cov.latMax - cov.latMin) * 60 };
}
/**
 * Seabed for the area from a bathymetry/elevation variable: reads the latitude/longitude box covering the area (block-averaged when the file is finer
 * than needed), resamples it into the map plane (at most TG_MAX_N x TG_MAX_N nodes). area: { lat0, lon0, sizeM }. Returns { grid, stats, notes }.
 */
export function nciImportSeabed(file, area, opts = {}) {
  const id = nciIdentify(file);
  if (!id.bathy) throw Object.assign(new Error('No bathymetry or elevation variable was recognised in this file.'), { code: 'NO_VARIABLE' });
  const lats = Array.from(ncRead(file, id.lat).data), lons = Array.from(ncRead(file, id.lon).data);
  const dLat = Math.abs(lats[1] - lats[0]) || 1, dLon = Math.abs(lons[1] - lons[0]) || 1, half = area.sizeM / 2;
  const hLat = half / 111195 * 1.03 + dLat, hLon = half / (111195 * Math.max(0.05, Math.cos(area.lat0 * Math.PI / 180))) * 1.03 + dLon;
  const latMin = Math.min(...lats), latMax = Math.max(...lats);
  const la0 = Math.max(latMin, area.lat0 - hLat), la1 = Math.min(latMax, area.lat0 + hLat);
  if (la0 > la1) throw Object.assign(new Error(`The file covers latitudes ${latMin.toFixed(2)} to ${latMax.toFixed(2)}; the area centre is at ${area.lat0.toFixed(2)}. Move the area (Real position) or fit it to the file.`), { code: 'OUTSIDE' });
  const cells = ((la1 - la0) / dLat + 1) * (2 * hLon / dLon + 1), st = Math.max(1, Math.ceil(Math.sqrt(cells / (2 * TG_MAX_N) ** 2)));
  const g = nciBathyGrid(file, [la0, la1], [area.lon0 - hLon, area.lon0 + hLon], st, { average: st > 1 });
  /* v78: a GEBCO Type Identifier variable (from a GEBCO GeoTIFF import, data/geotiff.js) says how much of the box was measured */
  if (file.vars && file.vars.some(v => v.name === 'tid')) {
    try {
      const T = ncRead(file, 'tid').data, nLo = lons.length, inLon = L => { const d = ((L - (area.lon0 - hLon)) % 360 + 360) % 360; return d <= 2 * hLon; }, vals = [];
      for (let i = 0; i < lats.length; i++) { if (lats[i] < la0 || lats[i] > la1) continue; for (let j = 0; j < nLo; j++) if (inLon(lons[j])) vals.push(T[i * nLo + j]); }
      const sh = gtfTidShares(vals); if (sh.n) g.notes.unshift(gtfTidSentence(sh));
    } catch (e) { g.notes.push('The GEBCO TID grid could not be read.'); }
  }
  /* v87: outside the file's own coverage (beyond a model's curvilinear domain, or beyond a regular file's edges) a node is NOT land: it takes the
     built-in seabed (ETOPO 2022) there, or else the nearest depth the file has. Before, a model's domain edge read as land (5 m) and the Section
     stopped dead where it crossed it. Land inside the file's coverage stays land. */
  const VF = file.virtual && file.virtual.cellOf ? file.virtual : null, lt0 = lats[0], ldl = lats.length > 1 ? lats[1] - lats[0] : 1, ln0 = lons[0], lnd = lons.length > 1 ? lons[1] - lons[0] : 1;
  const lonIn = L => { let v = L; while (v < ln0 - 180) v += 360; while (v > ln0 + 180) v -= 360; return v; };
  const covered = (la, lo) => { const a = Math.round((la - lt0) / ldl), b = Math.round((lonIn(lo) - ln0) / lnd); if (a < 0 || b < 0 || a >= lats.length || b >= lons.length) return false; return VF ? !!VF.cellOf(a, b) : true; };
  let filled = 0, filledFrom = '';
  const nearestWet = (la, lo) => { const fi = Math.round((la - g.lat0) / (g.dLat || 1)), fj = Math.round((lonIn(lo) - g.lon0) / (g.dLon || 1)); for (let R = 1; R < 60; R++) { let best = NaN, bd = Infinity; for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) { if (Math.max(Math.abs(di), Math.abs(dj)) !== R) continue; const i = fi + di, j = fj + dj; if (i < 0 || j < 0 || i >= g.nLat || j >= g.nLon) continue; const v = g.depth[i * g.nLon + j]; if (Number.isFinite(v) && v > 0 && di * di + dj * dj < bd) { bd = di * di + dj * dj; best = v; } } if (Number.isFinite(best)) return best; } return NaN; };
  const depthAt = (gg, la, lo, tLat = la, tLon = lo) => {
    if (covered(tLat, tLon)) return nciGridDepthAt(gg, tLat, tLon);
    if (opts.outside === 'land') return NaN;
    filled++;
    if (bpkCovers(tLat, tLon)) { const z = bpkZAt('m1', tLat, tLon); if (Number.isFinite(z)) { filledFrom = 'the built-in seabed (ETOPO 2022)'; return z < 0 ? -z : NaN; } }
    const edge = nciGridDepthAt(gg, la, lo); if (!VF || Number.isFinite(edge)) { filledFrom = filledFrom || 'the nearest edge of the file'; return edge; }
    filledFrom = filledFrom || 'the nearest depth in the file'; return nearestWet(tLat, tLon);
  };
  const grid = tgFromLatLonGrid(g, area, depthAt, fromLocal, { source: { file: (opts.fileName || file.name || 'NetCDF file').slice(0, 120), variable: g.varName, note: g.notes.join(' ').slice(0, 300) } });
  if (filled) g.notes.push(`${filled} grid nodes are outside the file's own area: their depth comes from ${filledFrom}, not land.`);
  return { grid, stats: tgStats(grid), notes: g.notes };
}
/** Make an imported grid the area's seabed (terrain type 'grid'; the parametric settings stay underneath). */
export function nciApplySeabed(state, grid) {
  state.area.terrain.grid = grid; state.area.terrain.type = 'grid';
  if (!state.area.geo && grid.anchor) nciSetGeo(state, grid.anchor.lat, grid.anchor.lon);
}
/** Resize/re-centre the area (fit to a file), keeping units, waypoints and features inside it. */
export function nciFitArea(state, lat, lon, sizeNm) {
  nciSetGeo(state, lat, lon);
  const A = state.area; A.sizeM = Math.max(10, Math.min(600, Math.floor(sizeNm))) * NM_M;
  const h = A.sizeM / 2, k = v => Math.max(-h, Math.min(h, v));
  for (const p of state.platforms) { p.x = k(p.x); p.y = k(p.y); if (Array.isArray(p.waypoints)) for (const w of p.waypoints) { w.x = k(w.x); w.y = k(w.y); } }
  A.features = cleanFeatures(A.features, h).features;
}

// ---------- box, preview slice and gridded ocean (pure) ----------
const nciWrap = l => ((l + 540) % 360) - 180;
/** Square box (the scenario area to be) { lat, lon, sizeNm } -> { S, N, W, E (degrees; W > E when it crosses the dateline), dLat, dLon, crosses }. */
export function nciBoxBounds(box) {
  const dLat = box.sizeNm * NM_M / 2 / 111195, dLon = dLat / Math.max(0.05, Math.cos(box.lat * Math.PI / 180));
  const W = nciWrap(box.lon - dLon), E = nciWrap(box.lon + dLon);
  return { S: box.lat - dLat, N: box.lat + dLat, W, E, dLat, dLon, crosses: dLon < 180 && W > E };
}
/** Typed bounds -> the square box covering them (centre at the middle, side = the larger of the two extents, 10..600 nm). W > E crosses the dateline. */
export function nciBoxFromBounds(S, N, W, E) {
  const s = Math.min(S, N), n = Math.max(S, N), lat = Math.max(-85, Math.min(85, (s + n) / 2)), span = ((E - W) % 360 + 360) % 360 || 360;
  const lon = nciWrap(W + span / 2), ns = (n - s) * 60, ew = span * 60 * Math.cos(lat * Math.PI / 180);
  return { lat, lon, sizeNm: Math.max(10, Math.min(600, Math.round(Math.max(ns, ew)))) };
}
/** Starting box: the area when it has a real position inside the file's coverage, else the file's coverage (centre, the smaller extent, at most 600 nm). */
export function nciDefaultBox(sum, area) {
  const cov = sum && sum.coverage;
  // v88: the box starts on the file's own bounds (the largest square inside its data, at most 600 nm), whatever the scenario area was
  const cb = nciCoverageBox(cov);
  if (!cb) return { lat: area ? area.lat0 : 0, lon: area ? area.lon0 : 0, sizeNm: area ? Math.round(area.sizeM / NM_M) : 120 };
  return { lat: cb.lat, lon: cb.lon, sizeNm: Math.max(10, Math.floor(Math.min(cb.ewNm, cb.nsNm, 600))) };
}
/** The file's cell size (m) along its latitude and longitude axes at latitude lat: { ns, ew, min }. */
export function nciCellM(file, id, lat = 0) {
  const la = Array.from(ncRead(file, id.lat).data), lo = Array.from(ncRead(file, id.lon).data);
  const d = a => (a.length > 1 ? Math.abs(a[a.length - 1] - a[0]) / (a.length - 1) : 1);
  const ns = d(la) * 111195, ew = d(lo) * 111195 * Math.max(0.05, Math.cos(lat * Math.PI / 180));
  return { ns, ew, min: Math.min(ns, ew) };
}
/** Depth levels (m, positive down) of a grid file's T/S axis, or []. */
export function nciLevels(file, id) {
  if (!id.z) return [];
  const zv = file.vars.find(v => v.name === id.z), lats = Array.from(ncRead(file, id.lat).data), lat = lats.length ? (lats[0] + lats[lats.length - 1]) / 2 : 30;
  return nciProfileLevels(zv, Array.from(ncRead(file, id.z).data), lat);
}
// the depth conversion of data/oceanimport.js (positive up, pressure, km/cm, all-negative axes) through a one-level profile read is too costly; mirror it
function nciProfileLevels(zv, raw, lat) {
  const a = zv.attrs, u = String(a.units || '').trim().toLowerCase(), sn = String(a.standard_name || '').toLowerCase(), pos = String(a.positive || '').toLowerCase(), nm = zv.name.toLowerCase();
  const isP = /^(dbar|decibars?|db)$/.test(u) || sn.startsWith('sea_water_pressure') || (['pres', 'pressure', 'pres_adjusted'].includes(nm) && !u);
  if (isP) return raw.map(p => { const s2 = Math.sin(lat * Math.PI / 180) ** 2, c1 = (5.92 + 5.25 * s2) * 1e-3; return (1 - c1) * p - 2.21e-6 * p * p; });
  const f = /^(km|kilomet(er|re)s?)$/.test(u) ? 1000 : /^(cm|centimet(er|re)s?)$/.test(u) ? 0.01 : 1;
  const up = pos === 'up' || sn === 'altitude' || sn === 'height' || (pos !== 'down' && raw.length > 1 && raw.every(z => !(z > 0)) && raw.some(z => z < 0));
  return raw.map(z => (up ? 0 - z : z) * f);
}
/**
 * Size plan of a gridded ocean for a square area of sizeM over water down to maxDepth: { n (nodes per side), levels (indices kept), L, nv (stored
 * variables), values, kb (base64, KiB), cellM (file), notes }. Nodes follow the file's own cell size (5..OG_MAX_N per side); levels down to the
 * first one at or below maxDepth; the node count is reduced until n * n * L * nv <= OG_MAX_VALUES.
 */
export function nciOceanGridPlan(file, id, sizeM, maxDepth, lat = 0) {
  const zs = nciLevels(file, id), notes = [], cell = nciCellM(file, id, lat), nv = id.S.length ? 2 : 1;
  let levels = zs.map((z, k) => k).filter(k => zs[k] >= 0).sort((a, b) => zs[a] - zs[b]);
  const cut = levels.findIndex(k => zs[k] >= maxDepth);
  if (cut >= 0 && cut < levels.length - 1) { notes.push(`${levels.length - cut - 1} levels deeper than ${Math.round(zs[levels[cut]])} m (below the deepest water of the area) left out.`); levels = levels.slice(0, cut + 1); }
  if (levels.length > OG_MAX_LEVELS) { notes.push(`Only the first ${OG_MAX_LEVELS} levels kept.`); levels = levels.slice(0, OG_MAX_LEVELS); }
  const L = Math.max(1, levels.length), want = Math.max(5, Math.min(OG_MAX_N, Math.round(sizeM / Math.max(1, cell.min)) + 1));
  let n = want; while (n > 2 && n * n * L * nv > OG_MAX_VALUES) n--;
  if (n < want) notes.push(`Limited to ${n} × ${n} nodes by the size cap (${OG_MAX_VALUES} values): ${(sizeM / (n - 1) / NM_M).toFixed(1)} nm apart, the file's cells are ${(cell.min / NM_M).toFixed(1)} nm.`);
  const values = n * n * L * nv;
  return { n, levels, z: levels.map(k => zs[k]), L, nv, values, kb: Math.ceil(values * 2 * 4 / 3 / 1024), cellM: cell.min, notes };
}
/** Seabed grid size (nodes per side, KiB base64) for a square area of sizeM (same rule as sim/terraingrid.js tgFromLatLonGrid). */
export function nciSeabedPlan(cellM, sizeM) { const n = Math.max(33, Math.min(TG_MAX_N, Math.round(sizeM / Math.max(1, cellM)) + 1)); return { n, kb: Math.ceil(n * n * 2 * 4 / 3 / 1024) }; }

/**
 * Map preview: a 2-D slice of a variable (time index, depth level index) over the whole file, strided to at most maxW x maxH cells. Bathymetry is
 * returned as water depth (m, positive down; land NaN); other variables as stored (after CF unpacking and masking). Returns { nx, ny, v (Float32Array,
 * row 0 NORTH, columns west to east in the file's longitude convention), lats (per row), lons (per column), lo, hi, name, units, kind, depth }.
 */
/** The strided selection nciSlice reads: { sel, nx, ny, sl, so } (also used to prefetch it from a large file). */
export function nciSliceSel(file, id, { name, timeIndex = 0, level = 0, maxW = 240, maxH = 160 } = {}) {
  const v = file.vars.find(q => q.name === name); if (!v) throw Object.assign(new Error(`No variable ${name}.`), { code: 'NO_VARIABLE' });
  const nLat = (file.dims.find(d => d.name === id.latDim) || {}).len, nLon = (file.dims.find(d => d.name === id.lonDim) || {}).len, sel = {};
  const sl = Math.max(1, Math.ceil(nLat / maxH)), so = Math.max(1, Math.ceil(nLon / maxW)), ny = Math.ceil(nLat / sl), nx = Math.ceil(nLon / so);
  for (let k = 0; k < v.dims.length; k++) { const dn = v.dims[k]; sel[dn] = dn === id.latDim ? [0, ny, sl] : dn === id.lonDim ? [0, nx, so] : dn === id.timeDim ? timeIndex : dn === id.zDim ? level : 0; }
  return { v, sel, nx, ny, sl, so };
}
export function nciSlice(file, id, opts = {}) {
  const { name, level = 0 } = opts, { v, sel, nx, ny, sl, so } = nciSliceSel(file, id, opts);
  const lats = Array.from(ncRead(file, id.lat).data), lons = Array.from(ncRead(file, id.lon).data);
  const d = ncRead(file, name, sel).data, latFirst = v.dims.indexOf(id.latDim) < v.dims.indexOf(id.lonDim);
  const rl = Array.from({ length: ny }, (_, a) => lats[a * sl]), cl = Array.from({ length: nx }, (_, b) => lons[b * so]);
  const rows = rl.map((_, a) => a).sort((a, b) => rl[b] - rl[a]), cols = cl.map((_, b) => b).sort((a, b) => cl[a] - cl[b]);
  const isB = id.bathy && id.bathy.name === name; let sign = isB ? id.bathy.sign : 0;
  if (isB && sign >= 0) { const f = Array.from(d).filter(Number.isFinite).sort((a, b) => a - b); sign = nciBathySign(sign, f.length ? f[Math.floor(f.length / 2)] : NaN); }
  const out = new Float32Array(nx * ny); let lo = Infinity, hi = -Infinity;
  rows.forEach((a, r) => cols.forEach((b, c) => {
    let q = latFirst ? d[a * nx + b] : d[b * ny + a];
    if (isB) q = Number.isFinite(q) && sign * q > 0 ? sign * q : NaN;
    out[r * nx + c] = Number.isFinite(q) ? q : NaN; if (Number.isFinite(q)) { if (q < lo) lo = q; if (q > hi) hi = q; }
  }));
  const zs = id.zDim && v.dims.includes(id.zDim) ? nciLevels(file, id) : [];
  return { nx, ny, v: out, lats: rows.map(a => rl[a]), lons: cols.map(b => cl[b]), lo, hi, name, units: odvUnits(v.attrs.units), kind: isB ? 'bathy' : 'field', depth: zs.length ? zs[level] : null };
}
/** True when longitude lon lies inside the box's west..east span (dateline aware). */
const nciInLon = (lon, b) => { const w = ((lon - b.W) % 360 + 360) % 360, span = ((b.E - b.W) % 360 + 360) % 360; return w <= span; };
/**
 * What the dialog shows for a box: { bounds, sizeNm, landShare (0..1 of the preview cells inside the box with no data; null without a slice),
 * cellsAcross (file cells across the box), kb { ocean, seabed } (what the import adds to the scenario file), outside (share of the box outside the
 * file's coverage), warnings [] }. plan: nciOceanGridPlan or null; cellM: the file's cell size.
 */
export function nciBoxStats(sum, box, slice, plan, cellM) {
  const b = nciBoxBounds(box), warnings = [], cov = sum.coverage;
  let landShare = null;
  if (slice) {
    let n = 0, land = 0;
    for (let r = 0; r < slice.ny; r++) { const la = slice.lats[r]; if (la < b.S || la > b.N) continue; for (let c = 0; c < slice.nx; c++) { if (!nciInLon(slice.lons[c], b)) continue; n++; if (!Number.isFinite(slice.v[r * slice.nx + c])) land++; } }
    landShare = n ? land / n : null;
    if (!n) warnings.push('No preview cell falls inside the box (the file is coarser than the box): the import still interpolates between the surrounding cells.');
  }
  let outside = 0;
  if (cov) {
    const latIn = Math.max(0, Math.min(b.N, cov.latMax) - Math.max(b.S, cov.latMin)) / (b.N - b.S);
    let lonIn = 1;
    if (!cov.periodic) { let k = 0; for (let i = 0; i <= 40; i++) { const lo = b.W + (2 * b.dLon) * i / 40, g = cov.lonMin + ((((lo - cov.lonMin) % 360) + 360) % 360); if (g <= cov.lonMax + 1e-9) k++; } lonIn = k / 41; }
    outside = 1 - latIn * lonIn;
    if (outside > 0.02) warnings.push(`The box is bigger than the file's data: ${Math.round(outside * 100)} % of it lies outside the file, where the edge values are continued (water) or the built-in seabed is used. You can still import it.`);
  }
  const across = cellM ? box.sizeNm * NM_M / cellM : null;
  if (across !== null && across < 3) warnings.push(`The file's cells are about ${(cellM / NM_M).toFixed(1)} nm: only ${across.toFixed(1)} across the box, so the water will hardly change across the area.`);
  if (landShare !== null && landShare > 0.5) warnings.push(`${Math.round(landShare * 100)} % of the box is land or has no data at this depth.`);
  if (b.crosses) warnings.push('The box crosses the 180° meridian (handled; longitudes are shown from -180 to 180).');
  if (plan) for (const n of plan.notes) warnings.push(n);
  const sb = cellM ? nciSeabedPlan(cellM, box.sizeNm * NM_M) : null;
  return { bounds: b, sizeNm: box.sizeNm, landShare, cellsAcross: across, outside, kb: { ocean: plan ? plan.kb : 0, seabed: sb ? sb.kb : 0 }, warnings };
}
/**
 * Gridded ocean for a square area { lat0, lon0, sizeM } from a 3-D / 4-D T/S or sound-speed field at timeIndex: profiles (data/oceanimport.js
 * nciProfileAt, bilinear, all the CF/potential/absolute/pressure conversions) at the nodes of an n x n map-plane raster (nciOceanGridPlan), stored by
 * sim/oceangrid.js ogEncode. Nodes beyond the file take the nearest edge value; a node whose file column is dry stays missing (the sampler
 * interpolates around it). opts: { fileName, times, maxDepth }. Returns { grid, stats, plan, notes }.
 */
export function nciImportOceanGrid(file, area, timeIndex = 0, opts = {}) {
  const id = nciIdentify(file);
  if (id.layout !== 'grid' || !id.z || !(id.T.length || id.c.length)) throw Object.assign(new Error('A gridded ocean needs temperature (or sound speed) on a latitude/longitude grid with a depth axis.'), { code: 'NO_VARIABLE' });
  const maxDepth = Math.max(opts.maxDepth || 0, nciAreaMaxDepth(area), 200);
  const plan = nciOceanGridPlan(file, id, area.sizeM, maxDepth, area.lat0), n = plan.n, L = plan.L, half = area.sizeM / 2, dx = area.sizeM / (n - 1);
  const lmap = new Map(plan.z.map((z, l) => [Math.round(z * 10), l]));
  const lats = Array.from(ncRead(file, id.lat).data), lons = Array.from(ncRead(file, id.lon).data), li = nciLonInfo(lons);
  const la0 = Math.min(...lats), la1 = Math.max(...lats);
  const T = new Float32Array(n * n * L).fill(NaN), S = new Float32Array(n * n * L).fill(NaN), ctx = {};
  let dry = 0, assumed = 0, first = null;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = fromLocal(area.lat0, area.lon0, -half + i * dx, -half + j * dx);
    const la = Math.min(la1, Math.max(la0, p.lat));
    let lo = nciLonToGrid(p.lon, li); if (!li.periodic) { if (lo > li.max) lo = (lo - li.max < li.min + 360 - lo) ? li.max : li.min; }
    let pr; try { pr = nciProfileAt(file, la, lo, timeIndex, { ctx, searchCells: 0 }); } catch (e) { dry++; continue; }
    if (!first) first = pr; if (pr.assumed && pr.assumed.salinity) assumed++;
    const o = (j * n + i) * L;
    for (let k = 0; k < pr.z.length; k++) { const l = lmap.get(Math.round(pr.z[k] * 10)); if (l === undefined) continue; T[o + l] = pr.T[k]; S[o + l] = pr.S[k]; }
  }
  if (!first) throw Object.assign(new Error('No water data in the box at this time step (all land or outside the file).'), { code: 'NO_DATA' });
  const noS = !id.S.length;
  const times = opts.times || [], iso = first.time || (times[timeIndex] && times[timeIndex].iso) || '';
  const v = first.vars || {}, variables = [v.T && `T=${v.T}`, v.S && `S=${v.S}`, v.c && `c=${v.c}`, v.z && `z=${v.z}`].filter(Boolean).join(', ');
  const notes = [...first.notes.filter(t => !/^(Bilinear|Nearest)/.test(t)), ...plan.notes];
  if (dry) notes.push(`${dry} of ${n * n} nodes are on land or have no data (water there is interpolated from the neighbouring nodes).`);
  if (noS) notes.push('No salinity in the file: 35 used everywhere.');
  const grid = ogEncode(T, noS ? null : S, n, n, -half, -half, dx, dx, plan.z, { sConst: 35, anchor: { lat: area.lat0, lon: area.lon0 },
    source: { file: (opts.fileName || file.name || 'NetCDF file').slice(0, 120), variables: variables.slice(0, 120), time: iso.slice(0, 40), timeLabel: nciTimeLabel(iso, nciMonthly(times)).slice(0, 40), kind: first.tKind || '', note: notes.join(' ').slice(0, 300) } });
  return { grid, stats: ogStats(grid), plan, notes, assumedSalinity: assumed > 0 };
}
/** Make an imported gridded ocean the area's water (and, when given, the centre profile the area's main ocean, the fallback when the grid is switched off). */
export function nciApplyOceanGrid(state, imp, centre) {
  if (centre) nciApplyOcean(state, centre);
  state.area.oceanGrid = imp.grid;
  if (!state.area.geo && imp.grid.anchor) nciSetGeo(state, imp.grid.anchor.lat, imp.grid.anchor.lon);
}

/**
 * v80 built-in ocean: the area's water from the World Ocean Atlas 2023 (data/oceanclim.js) for month m (1-12): a gridded ocean over the area through
 * nciImportOceanGrid (the same path as a user's file) and the centre profile as the main ocean. The area must have a real position inside 70E-180E,
 * 50S-50N. Returns { grid stats, notes, label }.
 */
export function nciBuiltinOcean(state, m) {
  const A = state.area;
  if (!OCL_READY) throw Object.assign(new Error('The built-in ocean is not in this build.'), { code: 'NO_DATA' });
  if (!A.geo) throw Object.assign(new Error('Give the area a real position first (World map, or Real position here).'), { code: 'NO_GEO' });
  if (!oclCovers(A.geo.lat, A.geo.lon)) throw Object.assign(new Error('The area is outside the built-in ocean (70°E to 180°, 50°S to 50°N).'), { code: 'OUTSIDE' });
  m = Math.max(1, Math.min(12, m | 0));
  const area = { ...A, lat0: A.geo.lat, lon0: A.geo.lon }, dLat = A.sizeM / 2 / 111120 + 1, dLon = dLat / Math.max(0.2, Math.cos(A.geo.lat * Math.PI / 180));
  const name = `Built-in ocean: World Ocean Atlas 2023, ${OCL_MONTH_NAMES[m - 1]} (1991-2020 average)`;
  const file = ncOpen(oclNetcdf(m, A.geo.lat - dLat, A.geo.lat + dLat, A.geo.lon - dLon, A.geo.lon + dLon), { name: 'woa23.nc' });
  const r = nciImportOceanGrid(file, area, 0, { fileName: name });
  let centre = null; try { centre = nciImportProfile(file, A.geo.lat, A.geo.lon, 0, { area, fileName: name }); } catch (e) { centre = null; }
  nciApplyOceanGrid(state, r, centre);
  if (state.area.oceanGrid && state.area.oceanGrid.source) state.area.oceanGrid.source.timeLabel = `${OCL_MONTH_NAMES[m - 1]} (average)`;
  return { stats: r.stats, notes: r.notes, label: name, month: m };
}

// ---------- UI ----------
const NCI_CSS = `
.nciBox { border:1px solid var(--line); border-radius:8px; padding:9px 10px; margin-bottom:12px; background:var(--panel2); display:flex; flex-direction:column; gap:7px; }
.nciBox .nciRow { display:flex; flex-wrap:wrap; gap:6px 10px; align-items:center; font-size:12px; color:var(--fg2); }
.nciBox input[type=number] { width:86px; }
.nciProv { font-size:12px; line-height:1.45; color:var(--fg); } .nciProv div { display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; } .nciProv button { padding:2px 8px; font-size:11px; }
.nciWarn { color:var(--fg); background:var(--warnbg, rgba(201,133,0,.15)); border-radius:5px; padding:4px 7px; font-size:12px; }
#nciDlg { width:min(1080px, 94vw); max-height:92vh; padding:0; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--fg); box-shadow:0 10px 40px rgba(0,0,0,.4); }
#nciDlg::backdrop { background:rgba(4,10,14,.55); }
#nciDlg .nciHead { display:flex; align-items:center; gap:10px; padding:10px 14px; border-bottom:1px solid var(--line); }
#nciDlg .nciHead h2 { margin:0; font:600 17px var(--display); letter-spacing:.02em; flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
#nciDlg .nciBody { display:grid; grid-template-columns:minmax(0, 5fr) minmax(0, 6fr); gap:14px; padding:12px 14px 14px; max-height:calc(92vh - 52px); overflow:auto; }
@media (max-width:820px) { #nciDlg .nciBody { grid-template-columns:1fr; } }
#nciDlg h3 { margin:0 0 6px; font:600 13px var(--body); color:var(--fg); }
#nciDlg .nciCard { border:1px solid var(--line); border-radius:8px; padding:10px; background:var(--panel2); margin-bottom:12px; }
#nciDlg .nciFacts { display:grid; grid-template-columns:auto 1fr; gap:3px 10px; font-size:12px; margin-bottom:8px; } #nciDlg .nciFacts dt { color:var(--muted); } #nciDlg .nciFacts dd { margin:0; }
#nciDlg table { width:100%; border-collapse:collapse; font-size:11.5px; } #nciDlg th { text-align:left; color:var(--muted); font-weight:500; border-bottom:1px solid var(--line); padding:3px 4px; }
#nciDlg td { padding:3px 4px; border-bottom:1px solid var(--line); vertical-align:top; } #nciDlg td.nciN { font-family:var(--mono); } #nciDlg td.nciUsed { color:var(--accent); }
#nciDlg .nciCtl { display:flex; flex-wrap:wrap; gap:6px 12px; align-items:end; font-size:12px; color:var(--fg2); margin-bottom:8px; } #nciDlg .nciCtl label { display:flex; flex-direction:column; gap:2px; }
#nciDlg .nciCtl input[type=number] { width:92px; }
#nciDlg canvas { display:block; width:100%; border-radius:6px; background:var(--plotbg); }
#nciDlg .nciMap { height:220px; cursor:crosshair; touch-action:none; } #nciDlg .nciBounds input[type=number] { width:78px; } #nciDlg .nciWarnLi { color:var(--fg); } #nciDlg .nciWarnLi.nciBig { font-weight:600; list-style:'⚠ '; } #nciDlg .nciProf { height:230px; margin-top:8px; }
#nciDlg .nciNotes { font-size:11.5px; color:var(--fg2); margin:6px 0; line-height:1.45; } #nciDlg .nciNotes li { margin:1px 0; } #nciDlg .nciNotes ul { margin:0; padding-left:16px; }
#nciDlg .nciGo { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-top:8px; } #nciDlg .nciGo button.primary { background:var(--accent); color:var(--bg); border-color:var(--accent); font-weight:600; }
#nciDlg .nciMsg { font-size:12px; color:var(--fg2); } #nciDlg .nciErr { border:1px solid var(--tgt); border-radius:8px; padding:12px; font-size:13px; line-height:1.5; grid-column:1 / -1; }
#nciDlg .nciErr code { font-family:var(--mono); background:var(--plotbg); padding:1px 5px; border-radius:4px; }
#nciDlg .nciCode { font-family:var(--mono); font-weight:700; border:1px solid var(--tgt); border-radius:4px; padding:0 6px; margin-left:6px; }
#ndgDlg { width:min(900px, 96vw); max-height:90vh; border:1px solid var(--line); border-radius:10px; padding:0; background:var(--bg); color:var(--fg); }
#ndgDlg .nciHead { display:flex; gap:8px; align-items:center; padding:10px 14px; border-bottom:1px solid var(--line); } #ndgDlg .nciHead h2 { font-size:16px; margin:0; } #ndgDlg .sp { flex:1; }
#ndgDlg .ndgLine { padding:8px 14px; } #ndgDlg .ndgLine code { font-family:var(--mono); font-size:13px; font-weight:700; user-select:all; word-break:break-all; }
#ndgDlg pre { margin:0 14px 10px; padding:10px; max-height:60vh; overflow:auto; font-family:var(--mono); font-size:12px; line-height:1.45; background:var(--plotbg); border-radius:6px; white-space:pre-wrap; }
#ndgDlg #ndgMsg { padding:0 14px 10px; }
`;

/**
 * ctx: { state, $, cssv, changed(what) } where what is 'ocean' (state.ocean replaced), 'seabed' (terrain grid set or removed), 'geo' (area position or
 * size changed). The Ocean tab panel must contain an element with id 'ofIntro' parent (the tab panel); the block is inserted at its top.
 */
export function createNcImport(ctx) {
  const { state, $, cssv, changed } = ctx;
  const N = { open: null, sum: null, imp: null, timer: 0, token: 0, ptoken: 0, pos: null, box: null, drag: null };
  const el = (tag, attrs = {}, html = '') => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (html) e.innerHTML = html; return e; };

  function syncBox() {
    if (!$('nciGeoOn')) return;
    const A = state.area, on = !!A.geo;
    $('nciGeoOn').checked = on; for (const id of ['nciLat', 'nciLon']) $(id).disabled = !on;
    if (document.activeElement !== $('nciLat')) $('nciLat').value = (on ? A.geo.lat : A.lat0).toFixed(3);
    if (document.activeElement !== $('nciLon')) $('nciLon').value = (on ? A.geo.lon : A.lon0).toFixed(3);
    const oc = nciOceanLabel(state), sb = nciSeabedLabel(state), g = A.terrain.grid, rows = [];
    const og = activeOceanGrid(A);
    if (og) rows.push(`<div><span>${nciEsc(oc)}.</span><button type="button" data-nci="nogrid">Use one profile instead</button></div>`);
    else if (oc) rows.push(`<div><span>${nciEsc(oc)}.</span><span class="hint">Pick a preset in Water column to go back.</span></div>`);
    if (!og && A.oceanGrid) rows.push(`<div><span class="hint">An imported gridded ocean (${nciEsc((A.oceanGrid.source && A.oceanGrid.source.file) || 'file')}) is kept but not used.</span><button type="button" data-nci="ogrid">Use the gridded ocean</button></div>`);
    if (sb) rows.push(`<div><span>${nciEsc(sb)}.</span><button type="button" data-nci="flat">Use a flat seabed</button></div>`);
    else if (g) rows.push(`<div><span class="hint">An imported seabed is kept but not used (terrain: ${nciEsc(A.terrain.type)}).</span><button type="button" data-nci="grid">Use the imported seabed</button></div>`);
    if (A.terrain.type === 'grid' && g && g.anchor && A.geo && (Math.abs(g.anchor.lat - A.geo.lat) > 0.005 || Math.abs(g.anchor.lon - A.geo.lon) > 0.005))
      rows.push(`<div class="nciWarn">The seabed grid was made for an area centred at ${nciLatLonShort(g.anchor.lat, g.anchor.lon)}: it stays where it is on the map. Import it again to place the seabed of the new position.</div>`);
    $('nciProv').innerHTML = rows.join('') || '<span class="hint">No real-world data in use: the ocean and seabed are presets or hand-set.</span>';
    if ($('nciClimUse')) { const okc = OCL_READY && A.geo && oclCovers(A.geo.lat, A.geo.lon); $('nciClimUse').disabled = !okc; $('nciClimRow').title = okc ? '' : 'Give the area a real position between 70°E and 180°, 50°S and 50°N first (World map).'; if (!$('nciClimMsg').textContent && !okc) $('nciClimMsg').textContent = OCL_READY ? 'Place the area in the region first (World map).' : ''; if (!N.climSet) { $('nciClimM').value = String(new Date().getMonth() + 1); N.climSet = true; } }
  }
  function setGeoFromInputs() {
    const lat = parseFloat($('nciLat').value), lon = parseFloat($('nciLon').value);
    if (!$('nciGeoOn').checked) nciSetGeo(state, null); else if (Number.isFinite(lat) && Number.isFinite(lon)) nciSetGeo(state, lat, lon); else return;
    syncBox(); changed('geo');
  }
  async function useClim() {
    $('nciClimUse').disabled = true; $('nciClimMsg').textContent = 'Working…'; await new Promise(r => setTimeout(r, 20));
    try { const r = nciBuiltinOcean(state, +$('nciClimM').value); syncBox(); changed('ocean'); $('nciClimMsg').textContent = `Done: ${OCL_MONTH_NAMES[r.month - 1]} average, ${r.stats.levels} levels to ${Math.round(r.stats.zMax)} m. A climatology: average conditions, not today's ocean.`; }
    catch (e) { $('nciClimMsg').textContent = e.message || String(e); }
    syncBox();
  }
  function setup() {
    const panel = document.querySelector('.tabpanel[data-t="ocean"]'); if (!panel || $('nciBox')) return;
    if (!$('nciStyle')) { const st = el('style', { id: 'nciStyle' }); st.textContent = NCI_CSS; document.head.appendChild(st); }
    const box = el('div', { id: 'nciBox', class: 'nciBox' }, `
      <div><b>Real-world position and data</b></div>
      <div class="nciRow"><label><input type="checkbox" id="nciGeoOn"> Area centre at a real position</label>
        <label>Lat <input type="number" id="nciLat" min="-89" max="89" step="0.001" aria-label="Latitude of the area centre, degrees north"> °N</label>
        <label>Lon <input type="number" id="nciLon" min="-180" max="180" step="0.001" aria-label="Longitude of the area centre, degrees east"> °E</label></div>
      <div class="nciRow" id="nciClimRow"><span><b>Built-in ocean</b> (World Ocean Atlas 2023, monthly average, 1°)</span><select id="nciClimM" aria-label="Month">${OCL_MONTH_NAMES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('')}</select><button type="button" id="nciClimUse" title="Temperature and salinity for this area and month from the built-in World Ocean Atlas (70°E to 180°, 50°S to 50°N), as a gridded ocean across the area">Use for this area</button><span id="nciClimMsg" class="hint" aria-live="polite"></span></div>
      <div class="nciRow"><button type="button" id="nciOpen">Import NetCDF or GeoTIFF…</button><button type="button" id="nciCheck" class="linkBtn" title="Opens the Ocean data tab's file check: a report of what is in a file and where reading failed, with short error codes to send back, without importing it">Check a file first (Ocean data)…</button><input type="file" id="nciCheckFile" hidden><input type="file" id="nciFile" accept=".nc,.nc3,.nc4,.cdf,.netcdf,.h5,.hdf5,.he5,application/x-netcdf,.tif,.tiff,image/tiff,.zip,application/zip" multiple hidden>
        <span class="hint">Ocean profiles or a gridded ocean (temperature, salinity or sound speed) and seabed depth from NetCDF files (classic or NetCDF-4); seabed depth from GeoTIFFs such as GEBCO's "Geotiff (Data)" download (the .zip as it comes, or the .tif with its TID .tif). Read on this computer only; nothing is uploaded.</span></div>
      <div id="nciProv" class="nciProv" aria-live="polite"></div>`);
    panel.prepend(box);
    $('nciGeoOn').addEventListener('change', setGeoFromInputs);
    for (const id of ['nciLat', 'nciLon']) $(id).addEventListener('change', setGeoFromInputs);
    $('nciClimUse').addEventListener('click', useClim);
    $('nciOpen').addEventListener('click', () => $('nciFile').click());
    $('nciCheck').addEventListener('click', () => $('nciCheckFile').click());
    $('nciCheckFile').addEventListener('change', e => { const f = (e.target.files || [])[0]; e.target.value = ''; if (f) showReport(f); });
    $('nciFile').addEventListener('change', e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) openFile(fs[0], fs); });
    $('nciProv').addEventListener('click', e => {
      const b = e.target.closest('[data-nci]'); if (!b) return;
      const k = b.dataset.nci;
      if (k === 'nogrid' || k === 'ogrid') { if (state.area.oceanGrid) state.area.oceanGrid.enabled = k === 'ogrid'; syncBox(); changed('ocean'); return; }
      if (k === 'flat') state.area.terrain.type = 'flat'; else if (k === 'grid' && state.area.terrain.grid) state.area.terrain.type = 'grid';
      syncBox(); changed('seabed');
    });
    syncBox();
  }

  // ---------- dialog ----------
  function dialog() {
    let d = $('nciDlg'); if (d) return d;
    d = el('dialog', { id: 'nciDlg', 'aria-labelledby': 'nciTitle' });
    d.innerHTML = `<div class="nciHead"><h2 id="nciTitle">Import NetCDF</h2><button type="button" id="nciClose" aria-label="Close">Close</button></div><div class="nciBody" id="nciBody"></div>`;
    document.body.appendChild(d); $('nciClose').addEventListener('click', () => d.close());
    return d;
  }
  async function openFile(f, list = [f]) {
    const d = dialog(), tok = ++N.token; $('nciTitle').textContent = `Import: ${f.name}`;
    $('nciBody').innerHTML = `<div class="nciMsg">Reading ${nciEsc(f.name)} (${(f.size / 1048576).toFixed(f.size < 1048576 ? 2 : 1)} MB)…</div>`;
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
    const r = await nciOpenAny(list); if (tok !== N.token) return;
    if (r.extraNotes) N.extraNotes = r.extraNotes; else N.extraNotes = null;
    if (r.error) { showError(f, r.error); return; }
    N.open = r; N.imp = null; N.seabed = null;
    try { N.sum = nciSummary(r.file); if (N.extraNotes) N.sum.notes = [...N.extraNotes, ...N.sum.notes]; } catch (e) { showError(f, { code: e.code || 'ERROR', message: e.message, hint: e.hint || '', h5code: e.h5code || '', format: e.format || '' }); return; }
    render();
  }
  function showError(f, err) {
    const nm = nciEsc(f.name), stem = nciEsc(f.name.replace(/\.(nc4?|netcdf|h5|hdf5?)$/i, '')), code = err.h5code || err.code || 'ERROR';
    const h5 = /^H5/.test(code) || err.format === 'hdf5';
    const conv = h5 ? `<div>If this keeps failing, converting the file once also works (the data stay the same):<ul>
      <li>NetCDF tools: <code>nccopy -k classic ${nm} ${stem}_classic.nc</code> (or <code>nccopy -d 4 ${nm} ${stem}_deflate.nc</code> to keep NetCDF-4 with plain compression)</li>
      <li>Python (xarray): <code>python -c "import xarray as x; x.open_dataset('${nm}').to_netcdf('${stem}_classic.nc', format='NETCDF3_64BIT')"</code></li></ul></div>` : '';
    $('nciBody').innerHTML = `<div class="nciErr"><b>This file could not be read.</b> <span class="nciCode">Error code ${nciEsc(code)}</span><br>${nciEsc(String(err.message || '').replace(/^H5-\d\d: /, ''))}${err.hint ? `<br><span class="hint">${nciEsc(err.hint)}</span>` : ''}
      ${conv}<div class="nciRow"><button type="button" id="nciErrReport">File check report…</button><span class="hint">Lists what was found in the file and the step that failed (no data values), with one line to send back.</span></div>Nothing in the scenario was changed.</div>`;
    $('nciErrReport').addEventListener('click', () => showReport(f));
  }
  const showReport = f => nciReportDialog(f);
  function render() {
    const S = N.sum, id = S.roles, cov = S.coverage, A = state.area, f = N.open.file;
    const canOcean = (id.T.length || id.c.length) && (id.layout === 'grid' || id.layout === 'profiles'), canSea = !!id.bathy && id.layout === 'grid';
    const canGrid = id.layout === 'grid' && !!id.z && (id.T.length || id.c.length);
    N.canGrid = canGrid; N.slice = null; N.sliceImg = null; N.plan = null; N.planKey = '';
    const used = v => v.role ? `<td class="nciUsed">${nciEsc(v.role.replace(/ \((in-situ|practical)\)/, ''))}</td>` : '<td class="hint">not used</td>';
    const monthly = nciMonthly(S.times);
    const facts = [
      ['Format', `${nciEsc(S.formatLabel)}${N.open.lazy ? ' (large file: read in parts)' : ''}`],
      cov ? ['Coverage', `${cov.latMin.toFixed(2)} to ${cov.latMax.toFixed(2)} °N, ${cov.lonMin.toFixed(2)} to ${cov.lonMax.toFixed(2)} °E${cov.periodic ? ' (global)' : ''}`] : null,
      S.depthLevels ? ['Depth levels', `${S.depthLevels.length}: ${S.depthLevels.length > 10 ? S.depthLevels.slice(0, 5).map(z => Math.round(z)).join(', ') + ' … ' + Math.round(S.depthLevels[S.depthLevels.length - 1]) : S.depthLevels.map(z => +z.toFixed(1)).join(', ')} m`] : null,
      S.times.length ? ['Time steps', `${S.times.length}: ${S.times.slice(0, 3).map(t => nciEsc(nciTimeLabel(t.iso, monthly) || t.value)).join(', ')}${S.times.length > 3 ? ', …' : ''}`] : null,
      ['Layout', { grid: 'regular latitude/longitude grid', profiles: 'individual casts (profiles)', curvilinear: 'curvilinear grid (not supported yet)', unknown: 'not recognised' }[S.layout] || S.layout],
    ].filter(Boolean);
    const notes = [...S.notes, ...S.warnings.map(w => 'Warning: ' + w)];
    const left = `<div><div class="nciCard"><h3>What is in the file</h3><dl class="nciFacts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <table><thead><tr><th>Variable</th><th>Units</th><th>Used as</th></tr></thead><tbody>${S.vars.map(v => `<tr><td class="nciN" title="${nciEsc(v.long_name || v.standard_name)}">${nciEsc(v.name)}</td><td>${nciEsc(odvUnits(v.units) || '–')}</td>${used(v)}</tr>`).join('')}</tbody></table>
      ${notes.length ? `<div class="nciNotes"><ul>${notes.map(n => `<li>${nciEsc(n)}</li>`).join('')}</ul></div>` : ''}</div></div>`;
    const cb = nciCoverageBox(cov), start = A.geo ? { lat: A.geo.lat, lon: A.geo.lon } : cb ? { lat: cb.lat, lon: cb.lon } : { lat: 0, lon: 0 };
    N.pos = { ...start }; N.box = nciDefaultBox(S, A);
    try { N.cell = id.layout === 'grid' ? nciCellM(f, id, N.box.lat).min : null; } catch (e) { N.cell = null; }
    try { N.levels = canGrid ? nciLevels(f, id) : []; } catch (e) { N.levels = []; }
    N.maxDepth = nciAreaMaxDepth(A); N.baseKB = Math.round(JSON.stringify({ ...state, area: { ...A, oceanGrid: null, terrain: { ...A.terrain, grid: null } } }).length / 1024);
    const showVars = id.layout === 'grid' ? [...new Set([...id.T, ...id.c, ...id.S].map(q => q.name).concat(id.bathy ? [id.bathy.name] : []))] : [];
    const timeSel = S.times.length > 1 ? `<label>Time <select id="nciTime">${S.times.map(t => `<option value="${t.index}">${nciEsc(nciTimeLabel(t.iso, monthly) || t.value)}</option>`).join('')}</select></label>` : '';
    const boxCard = `<div class="nciCard"><h3>Area and preview</h3>
      <div class="nciCtl">${showVars.length ? `<label>Show <select id="nciVar">${showVars.map(n => `<option>${nciEsc(n)}</option>`).join('')}</select></label>` : ''}${timeSel}
        <label id="nciLevL" ${N.levels.length ? '' : 'hidden'}>Depth <select id="nciLev">${N.levels.map((z, k) => `<option value="${k}">${z < 10 ? +z.toFixed(1) : Math.round(z)} m</option>`).join('')}</select></label></div>
      <canvas id="nciMap" class="nciMap" aria-label="Map preview of the chosen variable over the file, the box that becomes the scenario area (drag to move, drag a corner to resize) and the profile position (click outside the box)"></canvas>
      ${cov ? `<div class="nciCtl nciBounds"><label>South <input type="number" id="nciBS" step="0.01" min="-89" max="89"></label><label>North <input type="number" id="nciBN" step="0.01" min="-89" max="89"></label>
        <label>West <input type="number" id="nciBW" step="0.01" min="-360" max="360"></label><label>East <input type="number" id="nciBE" step="0.01" min="-360" max="360"></label><button type="button" id="nciBSet">Set box</button></div>
      <div id="nciBoxFacts" class="nciNotes" aria-live="polite"></div>
      <label class="nciMsg" style="display:flex;gap:6px"><input type="checkbox" id="nciFit" ${!A.geo || cb && Math.min(cb.ewNm, cb.nsNm) * NM_M < A.sizeM ? 'checked' : ''}> Make the scenario area this box when importing (centre and size)</label>
      <div class="hint">Drag the box to move it, drag a corner to resize it, or type its bounds (°N, °E; west larger than east crosses 180°) and press Set box. Click outside the box to choose the profile position.</div>` : ''}</div>`;
    const ocean = canOcean ? `<div class="nciCard"><h3>Ocean</h3>
      <div class="nciCtl"><label>Latitude <input type="number" id="nciPLat" step="0.01" min="-89" max="89" value="${start.lat.toFixed(2)}"></label><label>Longitude <input type="number" id="nciPLon" step="0.01" min="-180" max="180" value="${start.lon.toFixed(2)}"></label>
        <span class="hint">Profile position (${A.geo ? 'starts at the area centre' : 'starts at the centre of the file'}).</span></div>
      <canvas id="nciProfC" class="nciProf" aria-label="Temperature, salinity and sound-speed profile at the chosen position"></canvas>
      <div id="nciPNotes" class="nciNotes"></div>
      <div class="nciGo"><button type="button" class="primary" id="nciUseOcean" disabled>Use this profile as the area's ocean</button>${canGrid ? '<button type="button" class="primary" id="nciUseGrid">Use the box as a gridded ocean</button>' : ''}<span id="nciOMsg" class="nciMsg"></span></div>
      ${canGrid ? `<div class="hint">Gridded ocean: temperature and salinity at every node over the box, on the file's own depth levels (at most ${OG_MAX_N} × ${OG_MAX_N} nodes), so the sound speed changes along every bearing in the Section view, the Plan view, Engagement and the Planner. The profile at the box centre becomes the fallback. Map fronts/eddies are not used while it is on.</div>` : ''}</div>` : '';
    const sea = canSea ? `<div class="nciCard"><h3>Seabed</h3><div class="nciMsg">Depth from <b>${nciEsc(id.bathy.name)}</b> (${nciEsc(id.bathy.sign > 0 ? 'depth, positive down' : id.bathy.sign < 0 ? 'elevation, positive up' : 'sign guessed from the data: check the result')}). The map's seabed becomes a grid of at most ${TG_MAX_N} × ${TG_MAX_N} nodes over the area, sampled bilinearly; land is drawn sand-coloured and blocks sound (the seabed rises to 5 m there).</div>
        <div class="nciGo"><button type="button" class="primary" id="nciUseSea">Use as the seabed</button><span id="nciSMsg" class="nciMsg"></span></div></div>` : '';
    const none = !canOcean && !canSea ? `<div class="nciCard"><h3>Nothing to import</h3><div class="nciMsg">No temperature, salinity, sound-speed or bathymetry variable on a latitude/longitude grid was recognised. ${nciEsc(S.notes.join(' '))}</div></div>` : '';
    $('nciBody').innerHTML = left + `<div>${boxCard}${ocean}${sea}${none}</div>`;
    const upd = () => { clearTimeout(N.timer); N.timer = setTimeout(preview, 120); };
    if ($('nciVar')) { const pref = (id.T[0] || id.c[0] || id.bathy || {}).name; if (pref) $('nciVar').value = pref; $('nciVar').addEventListener('change', () => { N.slice = null; syncLev(); refreshPreview(); }); }
    if ($('nciLev')) $('nciLev').addEventListener('change', () => { N.slice = null; refreshPreview(); });
    if ($('nciTime')) $('nciTime').addEventListener('change', () => { N.slice = null; refreshPreview(); if (canOcean) upd(); });
    /* typed bounds apply together (Set box or Enter), so a half-typed set never moves the box; until then the fields are left as typed */
    const setBounds = () => { const v = ['nciBS', 'nciBN', 'nciBW', 'nciBE'].map(k => parseFloat($(k).value)); N.typing = false; if (v.every(Number.isFinite)) { N.box = nciBoxFromBounds(v[0], v[1], v[2], v[3]); boxChanged(); } };
    for (const i of ['nciBS', 'nciBN', 'nciBW', 'nciBE']) if ($(i)) { $(i).addEventListener('input', () => { N.typing = true; }); $(i).addEventListener('keydown', e => { if (e.key === 'Enter') setBounds(); }); }
    if ($('nciBSet')) $('nciBSet').addEventListener('click', setBounds);
    mapEvents(canOcean ? p => { N.pos = p; $('nciPLat').value = p.lat.toFixed(2); $('nciPLon').value = p.lon.toFixed(2); upd(); } : null);
    if (canOcean) {
      for (const i of ['nciPLat', 'nciPLon']) $(i).addEventListener('change', () => { N.pos = { lat: +$('nciPLat').value, lon: +$('nciPLon').value }; upd(); });
      $('nciUseOcean').addEventListener('click', useOcean);
      if ($('nciUseGrid')) $('nciUseGrid').addEventListener('click', useGrid);
      preview();
    }
    if (canSea) $('nciUseSea').addEventListener('click', useSeabed);
    syncLev(); refreshPreview();
  }
  const timeIdx = () => ($('nciTime') ? +$('nciTime').value : 0);
  // depth selector only for variables with a depth axis
  function syncLev() {
    const id = N.sum.roles, f = N.open.file, nm = $('nciVar') ? $('nciVar').value : '', v = f.vars.find(q => q.name === nm);
    if ($('nciLevL')) $('nciLevL').hidden = !(v && id.zDim && v.dims.includes(id.zDim) && N.levels.length);
  }
  // the map preview slice (large files: its strided cells are fetched first)
  async function refreshPreview() {
    const id = N.sum.roles, nm = $('nciVar') ? $('nciVar').value : '';
    if (!N.slice && nm && id.layout === 'grid') {
      const opts = { name: nm, timeIndex: timeIdx(), level: $('nciLevL') && !$('nciLevL').hidden ? +$('nciLev').value : 0 }, tok = ++N.ptoken;
      try {
        let file = N.open.file; if (N.open.lazy) file = await nciPrefetch(N.open.lazy, [{ name: nm, sel: nciSliceSel(file, id, opts).sel }]);
        if (tok !== N.ptoken) return; N.slice = nciSlice(file, id, opts); N.sliceImg = null;
      } catch (e) { N.slice = null; }
    }
    drawMap(); boxFacts();
  }
  function sliceImage() {
    if (N.sliceImg || !N.slice) return N.sliceImg;
    const s = N.slice, c = document.createElement('canvas'); c.width = s.nx; c.height = s.ny; const g = c.getContext('2d'), im = g.createImageData(s.nx, s.ny);
    for (let k = 0; k < s.nx * s.ny; k++) {
      const q = s.v[k], o = k * 4;
      if (!Number.isFinite(q)) { im.data.set([196, 178, 128, 200], o); continue; }
      const t = s.hi > s.lo ? (q - s.lo) / (s.hi - s.lo) : 0.5;
      if (s.kind === 'bathy') im.data.set([Math.round(150 - 130 * t), Math.round(200 - 140 * t), Math.round(235 - 105 * t), 210], o);
      else im.data.set([Math.round(40 + 190 * t), Math.round(90 + 40 * (1 - Math.abs(t - 0.5) * 2)), Math.round(210 - 170 * t), 190], o);
    }
    g.putImageData(im, 0, 0); N.sliceImg = c; return c;
  }
  function mapGeom(cv) {
    const cov = N.sum.coverage; if (!cov) return null;
    const lonSpan = cov.periodic ? 360 : Math.max(0.01, cov.lonMax - cov.lonMin), padX = cov.periodic ? 0 : lonSpan * 0.08, padY = Math.max(0.01, cov.latMax - cov.latMin) * 0.08;
    const L0 = cov.lonMin - padX, L1 = cov.lonMin + lonSpan + padX, B0 = Math.max(-90, cov.latMin - padY), B1 = Math.min(90, cov.latMax + padY), w = cv.clientWidth, h = cv.clientHeight;
    const toGridLon = lon => { let v = lon; while (v < L0) v += 360; while (v > L1 && v - 360 >= L0) v -= 360; return v; };
    return { w, h, X: lon => (toGridLon(lon) - L0) / (L1 - L0) * w, Y: lat => (B1 - lat) / (B1 - B0) * h, lonOf: px => L0 + px / w * (L1 - L0), latOf: py => B1 - py / h * (B1 - B0), cov, L0, L1, B0, B1, lonSpan };
  }
  // the box as pixel rectangles (two when it straddles the edge of a global map)
  function boxRects(G) {
    const b = nciBoxBounds(N.box), x = G.X(b.W), wpx = Math.max(6, 2 * b.dLon / (G.L1 - G.L0) * G.w), y = G.Y(b.N), hpx = Math.max(6, G.Y(b.S) - y), R = [{ x, y, w: wpx, h: hpx }];
    if (G.cov.periodic && x + wpx > G.w) R.push({ x: x - 360 / (G.L1 - G.L0) * G.w, y, w: wpx, h: hpx });
    return R;
  }
  function drawMap() {
    const cv = $('nciMap'); if (!cv) return; const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const G = mapGeom(cv); if (!G) { g.fillStyle = cssv('--muted'); g.font = '12px ' + cssv('--body'); g.fillText('No coverage box (cast file): positions are those of the casts.', 10, 20); return; }
    const c = G.cov, bx0 = (c.lonMin - G.L0) / (G.L1 - G.L0) * w, bx1 = (c.lonMin + G.lonSpan - G.L0) / (G.L1 - G.L0) * w, by0 = G.Y(c.latMax), by1 = G.Y(c.latMin);
    const img = sliceImage(), s = N.slice;
    if (img) { g.imageSmoothingEnabled = false; g.drawImage(img, bx0, by0, bx1 - bx0, by1 - by0); }
    g.strokeStyle = cssv('--axis'); g.lineWidth = 1; g.strokeRect(bx0 + 0.5, by0 + 0.5, bx1 - bx0 - 1, by1 - by0 - 1);
    g.fillStyle = cssv('--fg2'); g.font = '10px ' + cssv('--mono'); g.textBaseline = 'top'; g.fillText(`${c.latMax.toFixed(1)}°`, bx0 + 3, by0 + 2); g.textBaseline = 'bottom'; g.fillText(`${c.latMin.toFixed(1)}° · ${c.lonMin.toFixed(1)}°E`, bx0 + 3, by1 - 2);
    g.textAlign = 'right'; g.fillText(`${(c.lonMin + G.lonSpan).toFixed(1)}°E`, bx1 - 3, by1 - 2); g.textAlign = 'left';
    if (s) { g.textBaseline = 'top'; g.textAlign = 'right'; g.fillText(`${s.kind === 'bathy' ? 'water depth' : s.name}${s.depth !== null && s.kind !== 'bathy' ? ' at ' + Math.round(s.depth) + ' m' : ''} ${Math.round(s.lo * 10) / 10}…${Math.round(s.hi * 10) / 10}${s.kind === 'bathy' ? ' m' : s.units ? ' ' + s.units : ''}`, bx1 - 3, by0 + 2); g.textAlign = 'left'; }
    // the current scenario area (dashed) and the box that becomes the area (solid, with corner handles)
    const A = state.area, ctr = A.geo || null;
    if (ctr) { const hl = A.sizeM / 2 / 111195, hlo = hl / Math.max(0.05, Math.cos(ctr.lat * Math.PI / 180)); g.strokeStyle = cssv('--muted'); g.setLineDash([4, 3]); const ax = G.X(ctr.lon - hlo), ay = G.Y(ctr.lat + hl); g.strokeRect(ax, ay, Math.max(3, 2 * hlo / (G.L1 - G.L0) * w), Math.max(3, G.Y(ctr.lat - hl) - ay)); g.setLineDash([]); }
    if (N.box) {
      g.strokeStyle = cssv('--sonar'); g.lineWidth = 2; g.fillStyle = 'rgba(80,200,220,0.10)';
      for (const R of boxRects(G)) { g.fillRect(R.x, R.y, R.w, R.h); g.strokeRect(R.x, R.y, R.w, R.h); g.fillStyle = cssv('--sonar'); for (const [hx, hy] of [[R.x, R.y], [R.x + R.w, R.y], [R.x, R.y + R.h], [R.x + R.w, R.y + R.h]]) g.fillRect(hx - 4, hy - 4, 8, 8); g.fillStyle = 'rgba(80,200,220,0.10)'; }
    }
    if (N.pos && $('nciPLat')) { const px = G.X(N.pos.lon), py = G.Y(N.pos.lat); g.strokeStyle = cssv('--tgt'); g.lineWidth = 2; g.beginPath(); g.moveTo(px - 8, py); g.lineTo(px + 8, py); g.moveTo(px, py - 8); g.lineTo(px, py + 8); g.stroke(); g.beginPath(); g.arc(px, py, 4, 0, 7); g.stroke(); }
  }
  // box drag (move), corner drag (resize), click outside the box (profile position)
  function mapEvents(onPick) {
    const cv = $('nciMap'); if (!cv) return;
    const at = e => { const r = cv.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
    const hit = (G, px, py) => {
      for (const R of boxRects(G)) {
        if ([[R.x, R.y], [R.x + R.w, R.y], [R.x, R.y + R.h], [R.x + R.w, R.y + R.h]].some(([x, y]) => Math.hypot(px - x, py - y) <= 10)) return 'size';
        if (px >= R.x && px <= R.x + R.w && py >= R.y && py <= R.y + R.h) return 'move';
      }
      return 'pick';
    };
    let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawMap(); boxFacts(true); }); };
    cv.addEventListener('pointerdown', e => {
      const G = mapGeom(cv); if (!G) return; const { px, py } = at(e);
      N.drag = { mode: N.box ? hit(G, px, py) : 'pick', px, py, lat: N.box ? N.box.lat : 0, lon: N.box ? N.box.lon : 0, moved: false };
      if (N.drag.mode !== 'pick') { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
    });
    cv.addEventListener('pointermove', e => {
      const G = mapGeom(cv); if (!G) return; const { px, py } = at(e), d = N.drag;
      if (!d) { cv.style.cursor = N.box ? { size: 'nwse-resize', move: 'move', pick: 'crosshair' }[hit(G, px, py)] : 'crosshair'; return; }
      if (Math.hypot(px - d.px, py - d.py) > 3) d.moved = true;
      if (d.mode === 'move') N.box = { ...N.box, lat: Math.max(-85, Math.min(85, d.lat - (py - d.py) / G.h * (G.B1 - G.B0))), lon: nciWrap(d.lon + (px - d.px) / G.w * (G.L1 - G.L0)) };
      else if (d.mode === 'size') { const la = G.latOf(py), lo = G.lonOf(px), dy = Math.abs(la - N.box.lat) * 60, dx = Math.abs(nciWrap(lo - N.box.lon)) * 60 * Math.cos(N.box.lat * Math.PI / 180); N.box = { ...N.box, sizeNm: Math.max(10, Math.min(600, Math.round(2 * Math.max(dx, dy)))) }; }
      if (d.mode !== 'pick') redraw();
    });
    const end = e => {
      const d = N.drag; N.drag = null; if (!d) return;
      if (d.mode === 'pick') { if (!d.moved && onPick) { const G = mapGeom(cv), { px, py } = at(e); onPick({ lat: Math.max(-89, Math.min(89, G.latOf(py))), lon: nciWrap(G.lonOf(px)) }); } return; }
      boxChanged(false);
    };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', () => { N.drag = null; });
  }
  function boxChanged() { drawMap(); boxFacts(); }
  // bounds inputs, area size, land share, scenario size and warnings for the box
  function boxFacts(light) {
    if (!$('nciBoxFacts') || !N.box) return;
    const id = N.sum.roles, f = N.open.file, key = N.box.sizeNm + '|' + N.box.lat.toFixed(2);
    if (N.canGrid && !light && key !== N.planKey) { try { N.plan = nciOceanGridPlan(f, id, N.box.sizeNm * NM_M, N.maxDepth, N.box.lat); N.planKey = key; } catch (e) { N.plan = null; } }
    const st = nciBoxStats(N.sum, N.box, N.slice, N.canGrid ? N.plan : null, N.cell), b = st.bounds, fx = (v, k) => { if (!N.typing && document.activeElement !== $(k)) $(k).value = v.toFixed(2); };
    fx(b.S, 'nciBS'); fx(b.N, 'nciBN'); fx(b.W, 'nciBW'); fx(b.E, 'nciBE');
    const pl = N.canGrid && N.plan ? N.plan : null, land = st.landShare === null ? 'unknown (no preview)' : `${Math.round(st.landShare * 100)} %${N.slice && N.slice.kind !== 'bathy' && N.slice.depth !== null ? ` at ${N.slice.depth < 10 ? +N.slice.depth.toFixed(1) : Math.round(N.slice.depth)} m` : ''}`;
    const adds = [pl ? `gridded ocean ${pl.n} × ${pl.n} nodes × ${pl.L} levels ≈ ${st.kb.ocean} KB` : '', N.sum.roles.bathy ? `seabed ≈ ${st.kb.seabed} KB` : ''].filter(Boolean).join(', ');
    $('nciBoxFacts').innerHTML = `<div><b>Area: ${st.sizeNm} nm square</b> centred ${nciEsc(nciLatLonShort(N.box.lat, N.box.lon))} · ${b.S.toFixed(2)} to ${b.N.toFixed(2)} °N, ${b.W.toFixed(2)} to ${b.E.toFixed(2)} °E</div>
      <div>Land or no data in the box: ${land}${N.cell ? ` · file cells ${(N.cell / NM_M).toFixed(1)} nm (${st.cellsAcross.toFixed(0)} across the box)` : ''}</div>
      <div>Scenario file: about ${N.baseKB} KB now${adds ? `; the import adds ${adds}` : ''}.</div>
      ${st.warnings.length ? `<ul>${st.warnings.map(w => `<li class="nciWarnLi${/bigger than the file/.test(w) ? ' nciBig' : ''}">${nciEsc(w)}</li>`).join('')}</ul>` : ''}`;
  }
  async function preview() {
    drawMap(); const tok = ++N.token, p = N.pos, t = timeIdx(); $('nciUseOcean').disabled = true; $('nciOMsg').textContent = 'Reading the profile…';
    try {
      let file = N.open.file; if (N.open.lazy) file = await nciPrefetchProfile(N.open.lazy, file, p.lat, p.lon, t); if (tok !== N.token) return;
      const imp = nciImportProfile(file, p.lat, p.lon, t, { area: state.area, fileName: N.open.name, times: N.sum.times });
      N.imp = imp;
      const zmax = Math.max(50, imp.profile.maxDepth), env = buildEnvironment({ ocean: imp.ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: Math.min(6000, zmax + 20) }, rmax: 2000, fHz: 1000 });
      drawProfiles($('nciProfC'), env, { zmax, zs: NaN, targetDepth: NaN });
      const pr = imp.profile, dist = Number.isFinite(pr.distanceM) ? ` · nearest data ${(pr.distanceM / NM_M).toFixed(1)} nm away` : '';
      $('nciPNotes').innerHTML = `<b>${nciEsc(nciLatLonShort(p.lat, p.lon))}${imp.source.timeLabel ? ', ' + nciEsc(imp.source.timeLabel) : ''}</b>: ${pr.z.length} levels to ${Math.round(pr.maxDepth)} m (${nciEsc(imp.source.vars)})${dist}; ${imp.ocean.nodes.length} profile points, within ${imp.maxErr.toFixed(2)} m/s of the file.` +
        (imp.notes.length ? `<ul>${imp.notes.slice(0, 6).map(n => `<li>${nciEsc(n)}</li>`).join('')}</ul>` : '');
      $('nciUseOcean').disabled = false; $('nciOMsg').textContent = '';
    } catch (e) {
      if (tok !== N.token) return; N.imp = null;
      const c = $('nciProfC'), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
      $('nciPNotes').innerHTML = ''; $('nciOMsg').textContent = e.message || String(e);
    }
  }
  function useOcean() {
    if (!N.imp) return; nciApplyOcean(state, N.imp); if (state.area.oceanGrid) state.area.oceanGrid.enabled = false; syncBox(); changed('ocean');
    $('nciOMsg').textContent = `Done: ${nciOceanLabel(state)}. The Section view and the map now use it.`;
  }
  // the area the box describes (fit checked) or the current area
  const boxArea = () => { const fit = !$('nciFit') || $('nciFit').checked, A = state.area;
    return fit && N.box ? { fit: true, area: { ...A, lat0: N.box.lat, lon0: N.box.lon, sizeM: Math.max(10, Math.min(600, Math.floor(N.box.sizeNm))) * NM_M } } : { fit: false, area: { ...A, lat0: A.geo ? A.geo.lat : A.lat0, lon0: A.geo ? A.geo.lon : A.lon0 } }; };
  async function useGrid() {
    $('nciUseGrid').disabled = true; $('nciOMsg').textContent = 'Reading the field over the box…'; await new Promise(r => setTimeout(r, 30));
    try {
      const { fit, area } = boxArea(), t = timeIdx(), id = N.sum.roles;
      let file = N.open.file; if (N.open.lazy) file = await nciPrefetchBox(N.open.lazy, file, area, t, [...id.T, ...id.S, ...id.c].map(q => q.name));
      const r = nciImportOceanGrid(file, area, t, { fileName: N.open.name, times: N.sum.times });
      let centre = null; try { centre = nciImportProfile(file, area.lat0, area.lon0, t, { area, fileName: N.open.name, times: N.sum.times }); } catch (e) { centre = null; }
      if (fit) nciFitArea(state, area.lat0, area.lon0, area.sizeM / NM_M);
      nciApplyOceanGrid(state, r, centre); syncBox(); changed(fit ? 'geo' : 'ocean');
      $('nciOMsg').textContent = `Done: ${r.grid.nx} × ${r.grid.ny} nodes, ${r.stats.levels} levels to ${Math.round(r.stats.zMax)} m, ${Math.round(r.grid.data.length / 1024)} KB${r.stats.landNodes ? `, ${r.stats.landNodes} nodes on land` : ''}. The Section view, Plan, Engagement and Planner now use it.`;
    } catch (e) { $('nciOMsg').textContent = e.message || String(e); }
    $('nciUseGrid').disabled = false;
  }
  async function useSeabed() {
    $('nciUseSea').disabled = true; $('nciSMsg').textContent = 'Reading the seabed…';
    try {
      const { fit, area } = boxArea();
      let file = N.open.file;
      if (N.open.lazy) {
        const id = nciIdentify(file), v = file.vars.find(q => q.name === id.bathy.name);
        file = await nciPrefetchBox(N.open.lazy, file, area, 0, [v.name]);
        if (id.bathy.sign >= 0) { const smp = {}; for (let k = 0; k < v.dims.length; k++) { const dn = v.dims[k], len = v.shape[k] || file.numrecs; smp[dn] = dn === id.latDim || dn === id.lonDim ? [0, Math.min(len, 100), Math.max(1, Math.floor(len / 100))] : 0; } file = await nciPrefetch(N.open.lazy, [{ name: v.name, sel: smp }]); }
      }
      const r = nciImportSeabed(file, area, { fileName: N.open.name });
      if (fit) nciFitArea(state, area.lat0, area.lon0, area.sizeM / NM_M);
      nciApplySeabed(state, r.grid); syncBox(); changed(fit ? 'geo' : 'seabed');
      $('nciSMsg').textContent = `Done: ${r.grid.nx} × ${r.grid.ny} nodes, water ${Math.round(r.stats.min)}–${Math.round(r.stats.max)} m${r.stats.land ? `, ${Math.round(100 * r.stats.land / r.stats.nodes)} % land` : ''}.`;
    } catch (e) { $('nciSMsg').textContent = e.message || String(e); }
    $('nciUseSea').disabled = false;
  }
  return { setup, sync: syncBox, openFile, get summary() { return N.sum; }, get imported() { return N.imp; } };
}
// Self-check that the detector still recognises HDF5 the way the dialog expects (used by tests).
export const nciIsHdf5 = u8 => ncDetect(u8).code === 'NETCDF4_HDF5';
