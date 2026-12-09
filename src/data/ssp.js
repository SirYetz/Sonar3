// Sound speed profile import (pure, no DOM). Reads delimited text/CSV, SeaBird .cnv, Caris SVP, Sippican/EDF-style XBT text and World Ocean Atlas CSV,
// quality-checks the result and converts it into the model's temperature/salinity nodes. ALL FORMATS ARE UNVERIFIED against real files (written from the
// published layouts and tested on synthetic files); every profile carries qc messages saying what was assumed, converted or dropped.
// Profile: { name, format, lat, lon, time, points: [{ z (m, down), c?, T?, S? }], qc: [{ level: 'info'|'warn'|'error', text }], assumed: { salinity?: number } }
import { soundSpeed } from '../physics/seawater.js';
import { looksLikeJJVV, splitJJVV, decodeJJVV } from './jjvv.js';

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
// Depths are only missing when flagged (-999 style, or the SeaBird -9.99e-29 flag): the generic >= 9990 rule dropped real trench depths (review 2026-11-19).
const MISSING_Z = v => !Number.isFinite(v) || v <= -990 || Math.abs(v + 9.99e-29) < 1e-30;
const MISSING = v => !Number.isFinite(v) || v <= -990 || v >= 9990 || Math.abs(v + 9.99e-29) < 1e-30 || (v === 99.99);
const qc = (p, level, text) => p.qc.push({ level, text });
export const SSP_LIMITS = { c: [1400, 1650], T: [-2.5, 40], S: [0, 42], z: [0, 12000] };

// ---------- helpers ----------
const stripBom = s => (s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
const lines = text => stripBom(String(text)).split(/\r?\n/);
// A latitude or longitude token: decimal degrees (-35.5), "35 30.00 N", "35:30:15.2", "-35:30.5", "040 00.00 W".
export function parseAngle(str) {
  if (str == null) return null; const s = String(str).trim(); if (!s) return null;
  if (NUM.test(s)) return Math.abs(+s) <= 360 ? +s : null;
  const h = /[NSEW]\s*$/i.exec(s) || /^[NSEW]\s*/i.exec(s), hemi = h ? h[0].trim().toUpperCase() : '', core = s.replace(/[NSEWnsew]/g, '').replace(/[°'"′″]/g, ' ').replace(/:/g, ' ').trim();
  const parts = core.split(/\s+/).map(Number); if (!parts.length || parts.some(x => !Number.isFinite(x))) return null;
  let sign = parts[0] < 0 || /^-/.test(core) ? -1 : 1; let v = Math.abs(parts[0]) + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600; v *= sign;
  if (hemi === 'S' || hemi === 'W') v = -Math.abs(v);
  return Math.abs(v) <= 360 ? v : null;
}
// Latitude/longitude/time from "key = value" or "key: value" metadata lines.
function metaFrom(ls) {
  const m = {};
  for (const l of ls) {
    const k = /^\W*(?:NMEA\s+)?(lat(?:itude)?|lon(?:g(?:itude)?)?)\b\s*[:=]?\s*(.+)$/i.exec(l);
    if (k) { const v = parseAngle(k[2].replace(/\(.*?\)/g, '').trim()); if (v != null) { if (/^lat/i.test(k[1])) m.lat = v; else m.lon = v; } }
    for (const q of l.matchAll(/(?:^|[\s,;])(lat(?:itude)?|lon(?:g(?:itude)?)?)\s*[:=]\s*([-+]?\d+(?:\.\d+)?)/gi)) { if (/^lat/i.test(q[1])) m.lat ??= +q[2]; else m.lon ??= +q[2]; }
    const t = /^\W*(?:date|time|start_time|date of launch)[^=:]*[:=]\s*(.+)$/i.exec(l); if (t && !m.time) m.time = t[1].trim().slice(0, 40);
  }
  return m;
}
const median = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; };
// Saunders (1981) pressure (dbar) to depth (m) at latitude (deg).
export function depthFromPressure(p, lat = 30) { const s = Math.sin(lat * Math.PI / 180) ** 2, c1 = (5.92 + 5.25 * s) * 1e-3; return (1 - c1) * p - 2.21e-6 * p * p; }

// ---------- column recognition ----------
function classify(name) {
  const n = String(name).toLowerCase().replace(/\s+/g, ' ').trim(), unit = (/[\[(]\s*([^\])]*)\s*[\])]/.exec(n) || [])[1] || '';
  let kind = null;
  if (/sound|velocity|speed|\bsvp\b|\bsv\b|^c$|svcm|^c\b/.test(n) || /m\/s/.test(unit)) kind = 'c';
  else if (/sal|psu|^s$|sal00|sal11|^s\b/.test(n)) kind = 'S';
  else if (/temp|^t$|t090|t068|tv290|degc|deg c|°c|^t\b/.test(n)) kind = 'T';
  else if (/press|pres|prdm|\bdb\b|dbar|^p$/.test(n)) kind = 'p';
  else if (/depth|^z$|^dep|depsm|depfm|\bm\b$/.test(n)) kind = 'z';
  return { kind, unit: unit.trim(), name: n };
}
const depthScale = (cls, opts) => (opts.depthUnit && opts.depthUnit !== 'auto' ? (opts.depthUnit === 'ft' ? 0.3048 : opts.depthUnit === 'fathom' ? 1.8288 : 1) : (/(^|[^a-z])(ft|feet|foot)([^a-z]|$)/.test(cls.unit + ' ' + cls.name) ? 0.3048 : /\b(fm|fathoms?)\b/.test(cls.unit) ? 1.8288 : 1));

// Build a profile from named numeric columns: cols = [{ kind, scale?, values: number[] }].
function buildProfile(base, cols, opts) {
  const p = { name: base.name, format: base.format, lat: base.lat ?? null, lon: base.lon ?? null, time: base.time || null, points: [], qc: base.qc || [], assumed: {} }, by = {};
  for (const c of cols) if (c.kind && !by[c.kind]) by[c.kind] = c;
  const nrow = Math.max(0, ...cols.map(c => c.values.length));
  let zc = by.z, usedP = false;
  if (!zc && by.p) { usedP = true; const lat = p.lat ?? 30; if (p.lat == null) qc(p, 'info', 'No latitude in the file: pressure converted to depth at 30 degrees latitude (error under 0.2 %).'); zc = { values: by.p.values.map(v => depthFromPressure(v, lat)), scale: 1 }; }
  if (!zc) { qc(p, 'error', 'No depth or pressure column found.'); return p; }
  if (!by.c && !by.T) { qc(p, 'error', 'Neither sound speed nor temperature found.'); return p; }
  let drop = 0, tF = false;
  const tcol = by.T; if (tcol) { const hdr = (tcol.name || '') + ' ' + (tcol.unit || ''); if (opts.tempUnit === 'F' || (opts.tempUnit !== 'C' && /\b(f|degf|°f|fahrenheit)\b/i.test(hdr))) tF = true; }
  const zScale = usedP ? 1 : (zc.scale ?? 1);
  for (let i = 0; i < nrow; i++) {
    const z = zc.values[i] * zScale; let T = tcol ? tcol.values[i] : undefined, S = by.S ? by.S.values[i] : undefined, c = by.c ? by.c.values[i] : undefined;
    if (!Number.isFinite(z) || MISSING_Z(zc.values[i])) { drop++; continue; }
    if (T !== undefined && MISSING(T)) T = undefined; if (S !== undefined && MISSING(S)) S = undefined; if (c !== undefined && MISSING(c)) c = undefined;
    if (T !== undefined && tF) T = (T - 32) * 5 / 9;
    if (T === undefined && c === undefined) { drop++; continue; }
    const pt = { z }; if (c !== undefined) pt.c = c; if (T !== undefined) pt.T = T; if (S !== undefined) pt.S = S; p.points.push(pt);
  }
  if (drop) qc(p, 'warn', `${drop} row${drop === 1 ? '' : 's'} with missing or unreadable values were dropped.`);
  if (tF) qc(p, 'info', 'Temperatures converted from Fahrenheit.');
  if (zScale !== 1 && !usedP) qc(p, 'info', `Depths converted to metres (x ${zScale}).`);
  if (usedP) qc(p, 'info', 'Pressure (dbar) converted to depth (Saunders 1981).');
  return finishProfile(p, opts);
}

// Shared QC: orientation, duplicates, ranges, spikes, derived sound speed. Mutates and returns p.
export function finishProfile(p, opts = {}) {
  let pts = p.points;
  if (pts.length && pts.every(q => q.z <= 0) && pts.some(q => q.z < 0)) { pts = pts.map(q => ({ ...q, z: -q.z })); qc(p, 'warn', 'All depths were negative: treated as metres below the surface (sign flipped).'); }
  if (pts.length > 1 && pts[0].z > pts[pts.length - 1].z) { pts = pts.slice().reverse(); qc(p, 'info', 'Profile was listed bottom to top: reordered top to bottom.'); }
  const out = []; let dup = 0, back = 0;
  for (const q of pts) { const last = out[out.length - 1]; if (last && q.z === last.z) { dup++; continue; } if (last && q.z < last.z) { back++; continue; } out.push(q); }
  if (dup) qc(p, 'warn', `${dup} repeated depth${dup === 1 ? '' : 's'} removed (first value kept).`); if (back) qc(p, 'warn', `${back} out-of-order depth${back === 1 ? '' : 's'} removed (a rising or looping cast).`);
  p.points = pts = out;
  const bad = (k, lim) => pts.filter(q => q[k] !== undefined && (q[k] < lim[0] || q[k] > lim[1])).length;
  for (const k of ['c', 'T', 'S']) { const n = bad(k, SSP_LIMITS[k]); if (n) qc(p, 'error', `${n} ${{ c: 'sound speed', T: 'temperature', S: 'salinity' }[k]} value${n === 1 ? '' : 's'} outside the plausible range ${SSP_LIMITS[k][0]} to ${SSP_LIMITS[k][1]}: check units (Fahrenheit? feet? scaled values?).`); }
  if (pts.some(q => q.z > SSP_LIMITS.z[1])) qc(p, 'error', 'Depths beyond 12 000 m: check units.');
  // derived sound speed (needed for display and spike checks) when only T (and S) were given
  let sAssumed = false;
  for (const q of pts) if (q.c === undefined && q.T !== undefined) { const S = q.S ?? 35; if (q.S === undefined) sAssumed = true; q.c = soundSpeed(q.T, S, q.z); q.cDerived = true; }
  if (sAssumed) { p.assumed.salinity = 35; qc(p, 'warn', 'No salinity in the file: 35 PSU assumed for the sound speed (error about 0.3 m/s per 0.2 PSU).'); }
  // spikes: a point more than 5 m/s from the median of its neighbours
  if (pts.length >= 7) { let sp = 0; for (let i = 3; i < pts.length - 3; i++) { const nb = [pts[i - 3].c, pts[i - 2].c, pts[i - 1].c, pts[i + 1].c, pts[i + 2].c, pts[i + 3].c]; if (Math.abs(pts[i].c - median(nb)) > 5) sp++; } if (sp) qc(p, 'warn', `${sp} possible spike${sp === 1 ? '' : 's'} (more than 5 m/s from the neighbouring points). Not removed: inspect the plot.`); }
  if (pts.length < 2) qc(p, 'error', 'Fewer than two usable points.');
  else { qc(p, 'info', `${pts.length} points from ${pts[0].z.toFixed(1)} to ${pts[pts.length - 1].z.toFixed(1)} m.`); if (pts[0].z > 15) qc(p, 'warn', `The profile starts at ${pts[0].z.toFixed(0)} m: the surface layer above it will be extended with the first value.`); }
  return p;
}

// ---------- delimited text (CSV, tab, whitespace) ----------
// Semicolon files usually use decimal commas (European locale): convert them. Whitespace headers: names may carry a unit in brackets, "Depth (m)".
function splitRow(l, delim) { return delim === 'ws' ? l.trim().split(/\s+/) : l.split(delim).map(x => (delim === ';' ? x.trim().replace(/^([-+]?\d*),(\d+)$/, '$1.$2') : x.trim())); }
function splitWsHeader(h) { const out = []; for (const t of h.trim().split(/\s+/)) { if (out.length && /^[(\[]/.test(t)) out[out.length - 1] += ' ' + t; else out.push(t); } return out; }
function detectDelim(ls) { const sample = ls.slice(0, 12).join('\n'); if (/\t/.test(sample)) return '\t'; const rows = ls.slice(0, 12); if (rows.length && rows.filter(l => l.includes(';')).length >= rows.length / 2) return ';'; if (/,/.test(sample)) return ','; return 'ws'; }
export function parseDelimited(text, opts = {}) {
  const all = lines(text), meta = metaFrom(all), p0 = { name: opts.fileName || 'profile', format: 'delimited text', ...meta, qc: [] };
  const body = all.filter(l => l.trim() && !/^\s*(#|%|\/\/|\*|;)/.test(l)); const delim = detectDelim(body);
  let hdrIdx = -1; for (let i = 0; i < Math.min(body.length, 80); i++) { const f = splitRow(body[i], delim); if (f.length >= 2 && f.filter(x => x && !NUM.test(x)).length >= Math.ceil(f.length / 2) && f.some(x => classify(x).kind)) { hdrIdx = i; break; } }
  let names = null, start = 0;
  if (hdrIdx >= 0) { let h = body[hdrIdx]; names = delim === 'ws' ? h.trim().split(/\s{2,}|\t/) : splitRow(h, delim); if (delim === 'ws' && names.length < 2) names = splitWsHeader(h); start = hdrIdx + 1; }
  const rows = []; for (let i = start; i < body.length; i++) { const f = splitRow(body[i], delim); const nums = f.map(x => (NUM.test(x) ? +x : NaN)); if (nums.filter(Number.isFinite).length >= 2) rows.push(nums); }
  if (!rows.length) { qc(p0, 'error', 'No numeric rows found.'); return p0; }
  const ncol = rows.reduce((m, r) => Math.max(m, r.length), 0), col = j => rows.map(r => (j < r.length ? r[j] : NaN));
  let kinds;
  if (names && names.length >= 2) { if (names.length !== ncol && delim === 'ws') names = splitWsHeader(body[hdrIdx]); kinds = Array.from({ length: ncol }, (_, j) => classify(names[j] || '')); }
  else {
    kinds = Array.from({ length: ncol }, () => ({ kind: null, unit: '', name: '' })); qc(p0, 'info', 'No column names found: columns identified from their values.');
    const guess = j => { const v = col(j).filter(x => Number.isFinite(x) && !MISSING(x)), m = median(v); return m > 1300 && m < 1700 ? 'c' : null; };
    kinds[0].kind = 'z'; let used = { c: false, T: false, S: false };
    for (let j = 1; j < ncol; j++) { const g = guess(j); if (g === 'c' && !used.c) { kinds[j].kind = 'c'; used.c = true; } else { const m = median(col(j).filter(x => Number.isFinite(x) && !MISSING(x))); if (!used.T && m < 40 && m > -3) { kinds[j].kind = 'T'; used.T = true; } else if (!used.S && m >= 0 && m <= 42) { kinds[j].kind = 'S'; used.S = true; } } }
  }
  const cols = kinds.map((k, j) => ({ ...k, scale: k.kind === 'z' ? depthScale(k, opts) : 1, values: col(j) }));
  return buildProfile(p0, cols, opts);
}

// ---------- SeaBird .cnv ----------
export function parseCNV(text, opts = {}) {
  const all = lines(text), end = all.findIndex(l => /^\s*\*END\*/.test(l)), head = all.slice(0, end < 0 ? 0 : end), meta = metaFrom(head.map(l => l.replace(/^[*#]+\s*/, '')));
  const p0 = { name: opts.fileName || 'CTD cast', format: 'SeaBird CNV', ...meta, qc: [] }, names = [];
  for (const l of head) { const m = /^#\s*name\s+(\d+)\s*=\s*([^:]+):\s*(.*)$/i.exec(l); if (m) names[+m[1]] = { key: m[2].trim(), desc: m[3].trim() }; }
  const bad = (head.map(l => /^#\s*bad_flag\s*=\s*(\S+)/i.exec(l)).find(Boolean) || [])[1], badV = bad !== undefined ? +bad : -9.99e-29;
  if (!names.length) { qc(p0, 'error', 'No column definitions (# name n = ...) found in the header.'); return p0; }
  const rows = all.slice(end + 1).filter(l => l.trim()).map(l => l.trim().split(/\s+/).map(Number)).filter(r => r.length >= names.filter(Boolean).length - 1);
  const cols = names.map((nm, j) => { if (!nm) return { kind: null, values: [] }; const d = nm.key + ' ' + nm.desc, k = /^dep[sf]m|depth/i.test(nm.key) || /depth/i.test(nm.desc) ? 'z' : /^pr[dD]?[mM]|pressure/i.test(nm.key + nm.desc) ? 'p' : /^sv|sound velocity/i.test(nm.key + ' ' + nm.desc) ? 'c' : /^sal|salinity/i.test(nm.key + ' ' + nm.desc) ? 'S' : /^t(v)?\d|^t\d|temperature/i.test(nm.key + ' ' + nm.desc) ? 'T' : null; return { kind: k, name: d.toLowerCase(), unit: (/\[([^\]]*)\]/.exec(nm.desc) || [])[1] || '', scale: k === 'z' ? (/fathom|\bfm\b/i.test(nm.desc) ? 1.8288 : 1) : 1, values: rows.map(r => (r[j] === badV || Math.abs(r[j] - badV) < 1e-30 ? NaN : r[j])) }; });
  // prefer the first column of each kind (primary sensor); prefer depth over pressure
  const seen = {}; for (const c of cols) { if (!c.kind) continue; if (seen[c.kind]) c.kind = null; else seen[c.kind] = true; }
  if (rows.length && cols.every(c => c.kind !== 'T') && cols.every(c => c.kind !== 'c')) qc(p0, 'error', 'The cast has no temperature or sound velocity column.');
  return buildProfile(p0, cols, opts);
}

// ---------- Caris SVP (one or more sections) ----------
export function parseCarisSVP(text, opts = {}) {
  const all = lines(text), out = []; let cur = null;
  for (const l of all) {
    const s = /^\s*Section\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/i.exec(l);
    if (s) { cur = { name: (opts.fileName || 'SVP') + (out.length ? ' #' + (out.length + 1) : ''), format: 'Caris SVP', lat: parseAngle(s[3]), lon: parseAngle(s[4]), time: s[1] + ' ' + s[2], qc: [], rows: [] }; out.push(cur); continue; }
    const m = /^\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)[\s,;]+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*$/.exec(l); if (m && cur) cur.rows.push([+m[1], +m[2]]);
  }
  if (!out.length) { const p = { name: opts.fileName || 'SVP', format: 'Caris SVP', qc: [], points: [], assumed: {} }; qc(p, 'error', 'No "Section" line found.'); return [p]; }
  return out.map(c => buildProfile(c, [{ kind: 'z', scale: 1, values: c.rows.map(r => r[0]) }, { kind: 'c', values: c.rows.map(r => r[1]) }], opts));
}

// ---------- World Ocean Atlas CSV ----------
// Header "#COMMA SEPARATED LATITUDE, LONGITUDE, AND VALUES AT DEPTHS (M):0,5,10,..." then rows "lat, lon, v0, v1, ...". One variable per file.
export function parseWOA(text, opts = {}) {
  const all = lines(text), h = all.find(l => /DEPTHS\s*\(M\)/i.test(l)); if (!h) return null;
  const depths = h.split(':').slice(1).join(':').split(',').map(x => +x.trim()).filter(Number.isFinite), pts = [], f = (opts.fileName || '').toLowerCase();
  let variable = opts.variable || (/[_\-.]s\d\d/.test(f) || /salin/.test(f) ? 'S' : /[_\-.]t\d\d/.test(f) || /temp/.test(f) ? 'T' : null);
  const box = opts.bbox;
  for (const l of all) { if (!l.trim() || l[0] === '#') continue; const a = l.split(','); if (a.length < 3) continue; const lat = +a[0], lon = +a[1]; if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue; if (box && (lat < box.latMin || lat > box.latMax || lon < box.lonMin || lon > box.lonMax)) continue;
    const v = new Float32Array(depths.length).fill(NaN); for (let i = 0; i < depths.length; i++) { const t = a[i + 2]; if (t !== undefined && t.trim() !== '') { const x = +t; if (Number.isFinite(x) && !MISSING(x)) v[i] = x; } } pts.push({ lat, lon, v }); }
  return { format: 'World Ocean Atlas CSV', variable, depths, points: pts, qc: variable ? [] : [{ level: 'warn', text: 'Could not tell whether this file holds temperature or salinity from its name: choose which.' }] };
}
const hav = (a, b, c, d) => { const R = 6371000, r = Math.PI / 180, dl = (c - a) * r, dn = (d - b) * r, x = Math.sin(dl / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
// Profile of a World Ocean Atlas temperature set (and optional salinity set) at the nearest grid point that has data. Returns a profile with the distance.
export function profileFromWOA(setT, setS, lat, lon, opts = {}) {
  const p0 = { name: opts.name || 'World Ocean Atlas climatology', format: 'World Ocean Atlas CSV', lat, lon, time: opts.time || 'climatological mean', qc: [] };
  if (!setT || !setT.points.length) { qc(p0, 'error', 'No temperature data loaded.'); return { ...p0, points: [], assumed: {} }; }
  let best = null, bd = Infinity; for (const q of setT.points) { if (!q.v.some(Number.isFinite)) continue; const d = hav(lat, lon, q.lat, q.lon); if (d < bd) { bd = d; best = q; } }
  if (!best) { qc(p0, 'error', 'No grid point with temperature data.'); return { ...p0, points: [], assumed: {} }; }
  let sv = null; if (setS) { const m = setS.points.find(q => q.lat === best.lat && q.lon === best.lon); if (m) sv = m; else qc(p0, 'warn', 'No salinity grid point at the same position: salinity assumed 35 PSU.'); }
  const cols = [{ kind: 'z', scale: 1, values: Array.from(setT.depths) }, { kind: 'T', values: Array.from(best.v), name: 't', unit: 'c' }]; if (sv && sv.v.length === best.v.length && JSON.stringify(setS.depths) === JSON.stringify(setT.depths)) cols.push({ kind: 'S', values: Array.from(sv.v) });
  else if (sv) qc(p0, 'warn', 'Salinity and temperature files use different depth levels: salinity ignored.');
  qc(p0, 'info', `Nearest grid point ${best.lat.toFixed(2)}, ${best.lon.toFixed(2)}, ${(bd / 1852).toFixed(0)} nm from the requested position. Climatological mean, not a measurement.`);
  const p = buildProfile({ ...p0, lat: best.lat, lon: best.lon }, cols, opts); p.distanceM = bd; p.requested = { lat, lon }; return p;
}

// ---------- entry point: detect the format ----------
// Returns { kind: 'profiles', profiles: [...] } or { kind: 'woa', set } or { kind: 'error', text }.
export function parseSSP(text, opts = {}) {
  const t = stripBom(String(text)); if (!t.trim()) return { kind: 'error', text: 'The file is empty.' };
  if (looksLikeJJVV(t)) { const ps = splitJJVV(t).map((m, i) => finishProfile(decodeJJVV(m, { ...opts, fileName: opts.fileName ? opts.fileName + (i ? ' #' + (i + 1) : '') : undefined }), opts)); return ps.length ? { kind: 'profiles', profiles: ps } : { kind: 'error', text: 'JJVV found but no message could be read.' }; }
  if (/DEPTHS\s*\(M\)\s*:/i.test(t.slice(0, 600))) { const set = parseWOA(t, opts); return set && set.points.length ? { kind: 'woa', set } : { kind: 'error', text: 'World Ocean Atlas file with no data rows (or none inside the requested box).' }; }
  if (/\[SVP_VERSION/i.test(t.slice(0, 200)) || /^\s*Section\s+\S+\s+\S+\s+\S+\s+\S+/im.test(t.slice(0, 2000))) return { kind: 'profiles', profiles: parseCarisSVP(t, opts) };
  if (/^\s*\*END\*/m.test(t) && /^#\s*name\s+\d+\s*=/im.test(t)) return { kind: 'profiles', profiles: [parseCNV(t, opts)] };
  return { kind: 'profiles', profiles: [parseDelimited(t, opts)] };
}

// ---------- to the model ----------
// Temperature that gives sound speed c at salinity S and depth z (bisection on the model's own sound speed equation: monotonic over -2..35 C).
export function temperatureForSpeed(c, S, z) { let lo = -2, hi = 35; if (soundSpeed(lo, S, z) >= c) return lo; if (soundSpeed(hi, S, z) <= c) return hi; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (soundSpeed(m, S, z) < c) lo = m; else hi = m; } return (lo + hi) / 2; }
// Thin a profile with Douglas-Peucker on c(z), keeping every point's c within tol (m/s).
function thin(pts, tol) {
  if (pts.length <= 2) return pts.slice(); const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const rec = (a, b) => { let md = 0, mi = -1; for (let i = a + 1; i < b; i++) { const t = (pts[i].z - pts[a].z) / (pts[b].z - pts[a].z), e = Math.abs(pts[i].c - (pts[a].c + t * (pts[b].c - pts[a].c))); if (e > md) { md = e; mi = i; } } if (md > tol && mi > 0) { keep[mi] = 1; rec(a, mi); rec(mi, b); } };
  rec(0, pts.length - 1); return pts.filter((_, i) => keep[i]);
}
/**
 * The model's profile nodes [{ z, T, S }] from a profile. maxDepth (m): extend to at least this depth (constant T and S below the last point, which keeps the
 * pressure increase of sound speed); the surface is extended with the first value. Sound-speed-only profiles get a temperature at the assumed salinity so the
 * model's own sound speed reproduces the measured one. Returns { nodes, notes, maxErr } where maxErr is the largest sound speed difference (m/s) between the
 * source points and the nodes after thinning.
 */
export function toNodes(profile, { maxDepth = 0, salinity = 35, tolerance = 0.15, maxNodes = 40 } = {}) {
  const notes = [], pts = profile.points.filter(q => q.c !== undefined || q.T !== undefined);
  if (pts.length < 2) return { nodes: [], notes: ['Fewer than two usable points.'], maxErr: NaN };
  const full = pts.map(q => { if (q.T !== undefined) { const S = q.S ?? salinity; return { z: q.z, T: q.T, S, c: soundSpeed(q.T, S, q.z), src: q.c ?? soundSpeed(q.T, S, q.z) }; } const T = temperatureForSpeed(q.c, salinity, q.z); return { z: q.z, T, S: salinity, c: soundSpeed(T, salinity, q.z), src: q.c }; });
  if (pts.some(q => q.T === undefined)) notes.push(`Sound speed only: temperature inferred at ${salinity} PSU so that the model reproduces the measured sound speed (the temperature itself is not measured).`);
  let work = full.slice();
  if (work[0].z > 0) { const f = work[0]; work.unshift({ ...f, z: 0, c: soundSpeed(f.T, f.S, 0), src: f.src }); notes.push(`Extended up to the surface with the value at ${f.z.toFixed(0)} m.`); }
  const last = work[work.length - 1];
  if (maxDepth > last.z + 1) { work.push({ z: maxDepth, T: last.T, S: last.S, c: soundSpeed(last.T, last.S, maxDepth), src: NaN }); notes.push(`Profile ends at ${last.z.toFixed(0)} m, the water is ${maxDepth.toFixed(0)} m deep: extended with constant temperature and salinity (sound speed keeps rising with pressure).`); }
  let tol = tolerance, th = thin(work, tol); while (th.length > maxNodes && tol < 5) { tol *= 1.5; th = thin(work, tol); }
  if (tol > tolerance) notes.push(`Thinned to ${th.length} nodes (tolerance ${tol.toFixed(2)} m/s).`);
  let maxErr = 0; for (let i = 0; i < full.length; i++) { const q = full[i]; let k = 0; while (k < th.length - 2 && th[k + 1].z < q.z) k++; const a = th[k], b = th[k + 1], t = (q.z - a.z) / (b.z - a.z || 1), c = a.c + t * (b.c - a.c); if (Number.isFinite(q.src)) maxErr = Math.max(maxErr, Math.abs(c - q.src)); }
  const nodes = []; for (const q of th) { const z = Math.round(q.z * 10) / 10; if (nodes.length && z <= nodes[nodes.length - 1].z) continue; nodes.push({ z, T: Math.round(q.T * 1000) / 1000, S: Math.round(q.S * 1000) / 1000 }); }   // no duplicate depths after rounding
  return { nodes, notes, maxErr };
}
