// File check report (v81) for NetCDF classic, NetCDF-4 / HDF5 and GeoTIFF files: what the app found in a file and exactly where reading it
// failed, with short error codes (H5-xx for the HDF5 reader, the NetCDF codes otherwise) that can be read back by hand from a machine with no
// connection. The report lists structure only (format, dimensions, variable names, types, shapes, storage and compression); no data values.
// Prefix ndg. Pure and DOM-free apart from the Blob/File it is given.
import { ncDetect, ncOpen, ncOpenBlob, ncReadAsync, ncSelection, NcError, ncByteRanges, ncRangeSource, ncPrefetchH5 } from './netcdf.js';
import { h5Signature, H5_CODE_TEXT, H5_FILTER_NAMES } from './hdf5.js';
import { nciSummary, nciIdentify } from './oceanimport.js';
import { cvgBuild, cvgBuildAsync, cvgWith } from './curvi.js';
/** v85: a file read in pieces (large files) with its small 1-D variables (the axes: depth levels, time, regular lat/lon) fetched, so the importer's
 * summary can read them; the user's 178 MB model file stopped at NEED_BYTES without this. */
async function ndgWithAxes(F) {
  if (!F.src || F.src.kind === 'mem') return F;
  const axes = F.vars.filter(v => v.dims.length === 1 && v.type !== 2 && v.type !== 12 && ((v.shape[0] || F.numrecs || 0) * (v.size || 8)) < 8e6);
  if (F.format === 'hdf5') { for (const v of axes) await ncPrefetchH5(F, v.name); return F; }
  const ranges = [];
  for (const v of axes) for (const r of ncByteRanges(F, v.name)) if (r.off + r.len <= F.size) ranges.push({ off: r.off, u8: new Uint8Array(await F.src.blob.slice(r.off, r.off + r.len).arrayBuffer()) });
  return { ...F, src: { ...ncRangeSource(F.size, ranges), blob: F.src.blob } };
}

const NDG_MEM_LIMIT = 64 * 1048576;
const ndgHex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join(' ');
const ndgCode = e => (e && (e.h5code || e.code)) || 'ERROR';
const ndgMsg = e => String(e && e.message ? e.message : e).replace(/^H5-\d\d: /, '').replace(/\s+/g, ' ').slice(0, 300);
const ndgWhere = e => { if (e && e.where) return String(e.where).slice(0, 160); const s = e && e.stack ? String(e.stack) : ''; const m = s.match(/(h5\w+|nc\w+|nci\w+)\s*\(/g); return m ? m.slice(0, 3).map(x => x.replace(/\s*\($/, '')).join(' < ') : ''; };

/** A small selection of a variable: index 0 of leading dimensions, up to 64 along the last two. */
function ndgSample(v) {
  const r = v.shape.length, start = new Array(r).fill(0), count = v.shape.map((n, k) => (k >= r - 2 ? Math.min(n, 64) : Math.min(n, 1))), stride = new Array(r).fill(1);
  return { start, count, stride };
}

/**
 * Check a file (Blob/File, or { name, u8 }) the way the importer reads it and return { ok, code, line, text, steps }.
 * code: the first error code (or 'OK'); line: one short line to read back; text: the full report. Never throws.
 */
export async function ndgCheck(file, { app = '', maxVars = 80 } = {}) {
  const t0 = Date.now(), steps = [], L = [], name = file.name || 'file';
  const size = file.size ?? (file.u8 ? file.u8.length : 0);
  const step = (what, ok, detail = '') => { steps.push({ what, ok, detail }); return ok; };
  let first = null, F = null, fmt = '?', sig = '', varsOk = 0, varsTried = 0, roles = '';
  const fail = (what, e) => { const c = ndgCode(e); if (!first) first = { code: c, what, msg: ndgMsg(e), where: ndgWhere(e) }; step(what, false, `${c}: ${ndgMsg(e)}`); };
  L.push(`SONAR TDA FILE CHECK ${app}`.trim(), `File: ${name}`, `Size: ${size} bytes (${(size / 1048576).toFixed(2)} MB)`);
  let head;
  try { head = file.u8 ? file.u8.subarray(0, 4096) : new Uint8Array(await file.slice(0, 4096).arrayBuffer()); step('read the first bytes', true); }
  catch (e) { fail('read the first bytes', e); }
  if (head) {
    L.push(`First bytes: ${ndgHex(head.subarray(0, 16))}`);
    const d = ncDetect(head);
    fmt = d.format; L.push(`Detected: ${d.message || d.format}${d.offset ? ` (offset ${d.offset})` : ''}`);
    if (!d.supported && d.format !== 'unknown') fail('recognise the format', new NcError(d.code, d.message));
    else if (!d.supported && size > 4096) {
      try { const F2 = await ncOpenBlob(file.u8 ? new Blob([file.u8]) : file, { name }); F = F2; fmt = F.format; step('find an HDF5 signature further in', true); }
      catch (e) { fail('recognise the format', e); }
    } else if (!d.supported) fail('recognise the format', new NcError(d.code, d.message));
    else step('recognise the format', true, d.message);
  }
  if (!first && !F) {
    try {
      if (file.u8) F = ncOpen(file.u8, { name });
      else if (size <= NDG_MEM_LIMIT) F = ncOpen(new Uint8Array(await file.arrayBuffer()), { name });
      else F = await ncOpenBlob(file, { name });
      step('open the file and read its structure', true, F.formatLabel);
    } catch (e) { fail('open the file and read its structure', e); }
  }
  if (F) {
    fmt = F.format;
    L.push(`Format: ${F.formatLabel}`);
    if (F.format === 'hdf5') { sig = h5Signature(F); L.push(`HDF5 layout: ${sig}`); if (F.ncProperties) L.push(`Written by: ${String(F.ncProperties).replace(/\s+/g, ' ').slice(0, 160)}`); }
    L.push(`Dimensions (${F.dims.length}): ${F.dims.map(d => `${d.name}=${d.isRecord && F.format !== 'hdf5' ? F.numrecs + ' (unlimited)' : d.len + (d.isRecord ? ' (unlimited)' : '')}`).join(', ')}`);
    L.push(`Variables (${F.vars.length}):`);
    for (const v of F.vars.slice(0, maxVars)) {
      const h = v.h5, store = h ? (h.layout.cls === 'chunked' ? `chunked ${h.layout.chunk.join('x')} (${h.layout.index})` : h.layout.cls) : '';
      const filt = h && h.filters.length ? ' ' + h.filters.map(f => `${H5_FILTER_NAMES[f.id] || f.name}[${f.id}]`).join('+') : '';
      L.push(`  ${v.name}(${v.dims.join(', ')}) ${v.typeName} [${v.shape.join('x') || 'scalar'}]${store ? ' ' + store : ''}${filt}${v.attrs.units ? ` units=${String(v.attrs.units).slice(0, 30)}` : ''}${v.attrs.standard_name ? ` standard_name=${String(v.attrs.standard_name).slice(0, 40)}` : ''}`);
    }
    if (F.vars.length > maxVars) L.push(`  … ${F.vars.length - maxVars} more`);
    if (F.warnings && F.warnings.length) { L.push(`Warnings (${F.warnings.length}):`); for (const w of F.warnings.slice(0, 30)) L.push('  ' + w); }
    // read a little of every variable (exercises chunk indexes and compression)
    for (const v of F.vars.slice(0, maxVars)) {
      varsTried++;
      try { const s = ndgSample(v); ncSelection(v, s); await ncReadAsync(F, v.name, s, v.type === 2 || v.type === 12 ? { text: true } : { raw: true }); varsOk++; }
      catch (e) { fail(`read a sample of ${v.name}`, e); }
    }
    step(`read a sample of every variable`, varsOk === varsTried, `${varsOk} of ${varsTried}`);
    // v82: curvilinear model grids are seen through a regular-grid view (v85: over a copy with the axes fetched, for files read in pieces)
    let FA = F; try { FA = await ndgWithAxes(F); } catch { FA = F; }
    let G = FA;
    if (nciIdentify(F).layout === 'curvilinear') {
      try {
        G = F.src && F.src.kind === 'mem' ? cvgBuild(F) : cvgWith(await cvgBuildAsync(F), FA);
        const c = G.curvilinear; step('resample the curvilinear grid', true, `${c.ni} x ${c.nj} model cells -> ${c.nLat} x ${c.nLon} regular`);
        L.push(`Curvilinear: ${G.notes.join(' ')}`); sig = (sig ? sig + ' ' : '') + `cv${c.ni}x${c.nj}`;
        const tv = G.vars.find(v => v.gridded && v.dims.length >= 3); if (tv) { const s = ndgSample(tv); s.start = s.start.map((x, k) => (k >= s.start.length - 2 ? Math.floor(tv.shape[k] / 2) - Math.floor(s.count[k] / 2) : x)); await ncReadAsync(G, tv.name, s, { raw: true }); step(`read ${tv.name} through the regular grid`, true); }
      } catch (e) { fail('resample the curvilinear grid', e); G = FA; }
    }
    // what the importer would use
    try {
      const S = nciSummary(G), id = S.roles;
      roles = [id.T.length ? 'T' : '', id.S.length ? 'S' : '', id.c.length ? 'c' : '', id.z ? 'z' : '', id.lat ? 'lat' : '', id.lon ? 'lon' : '', id.bathy ? 'bathy' : '', id.time ? 'time' : ''].filter(Boolean).join(' ');
      step('identify what the importer can use', true, `${S.layout}; ${roles || 'nothing recognised'}`);
      L.push(`Importer view: layout ${S.layout}; recognised ${roles || 'nothing'}`);
      for (const n of (S.notes || []).slice(0, 8)) L.push('  note: ' + n);
    } catch (e) { fail('identify what the importer can use', e); }
  }
  const code = first ? first.code : 'OK';
  L.push('', 'Steps:');
  for (const s of steps) L.push(`  ${s.ok ? 'ok  ' : 'FAIL'} ${s.what}${s.detail ? ' - ' + s.detail : ''}`);
  if (first) {
    L.push('', `FIRST ERROR: ${first.code} while trying to ${first.what}`, `  ${first.msg}`);
    if (H5_CODE_TEXT[first.code]) L.push(`  meaning: ${H5_CODE_TEXT[first.code]}`);
    if (first.where) L.push(`  in: ${first.where}`);
  }
  const ext = (name.match(/\.([A-Za-z0-9]{1,8})$/) || [])[1] || '-';
  const line = `TDA${app ? ' ' + app : ''} ${ext} ${fmt}${sig ? ' ' + sig : ''} ${code}${first && first.what.startsWith('read a sample of ') ? ' @' + first.what.slice(17) : ''} vars ${varsOk}/${varsTried}${roles ? ' [' + roles + ']' : ''}`;
  L.push('', `Time: ${Date.now() - t0} ms`, '', 'FEEDBACK LINE (type this back if you cannot copy the report):', line);
  return { ok: !first, code, line, text: L.join('\n'), steps };
}
