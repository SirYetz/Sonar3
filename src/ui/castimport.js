// Import a measured cast (XBT) in the Section view: paste a WMO BATHY "JJVV" message or a CSV/CNV/SVP profile, check the decoded cast, then use it as the
// sound-speed profile (draggable points mode). Pure helpers first (Node-testable), DOM below. Nothing is uploaded; files are read on this computer only.
import { parseSSP, toNodes } from '../data/ssp.js';
import { nciLatLonShort } from './ncimport.js';

/** Decode pasted or loaded text: { ok, profile, others, text } (profile = the first usable cast; others = how many more were in the text). */
export function ciDecode(text, opts = {}) {
  const r = parseSSP(String(text || ''), opts);
  if (r.kind === 'error') return { ok: false, profile: null, others: 0, text: r.text };
  if (r.kind === 'woa') return { ok: false, profile: null, others: 0, text: 'That is a World Ocean Atlas table, not a single cast: use the NetCDF/area import for it.' };
  const ps = r.profiles || [], use = ps.find(p => p.points && p.points.length >= 2 && !p.qc.some(q => q.level === 'error')) || null;
  if (!use) return { ok: false, profile: ps[0] || null, others: Math.max(0, ps.length - 1), text: (ps[0] && ps[0].qc.filter(q => q.level === 'error').map(q => q.text).join(' ')) || 'No usable profile found.' };
  return { ok: true, profile: use, others: ps.length - 1, text: '' };
}
/** Apply a decoded cast to the state as a points-mode profile. maxDepth = the water depth the profile is extended to. Returns the toNodes result plus a label. */
export function ciApply(state, profile, maxDepth) {
  const res = toNodes(profile, { maxDepth: maxDepth || 0 });
  if (res.nodes.length < 3) return { ok: false, text: 'The cast gave fewer than three nodes: not applied.', notes: res.notes };
  state.ocean.mode = 'points'; state.ocean.nodes = res.nodes;
  if (state.area) {
    if (state.area.oceanGrid) state.area.oceanGrid.enabled = false;
    const lat = Number.isFinite(profile.lat) ? profile.lat : 0, lon = Number.isFinite(profile.lon) ? profile.lon : 0;
    state.area.oceanSource = { file: String(profile.name || 'cast').slice(0, 120), vars: profile.format || '', lat, lon, gridLat: null, gridLon: null, timeIndex: null, time: String(profile.time || '').slice(0, 40), timeLabel: '', method: 'cast', nodesSig: '', note: Number.isFinite(profile.lat) ? '' : 'no position in the cast' };
  }
  return { ok: true, nodes: res.nodes, notes: res.notes, maxErr: res.maxErr };
}
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '–');
/** Text lines describing a decoded cast for the preview. */
export function ciSummary(profile) {
  const pts = profile.points, last = pts[pts.length - 1];
  const head = `${profile.name} · ${profile.format}${Number.isFinite(profile.lat) ? ' · ' + nciLatLonShort(profile.lat, profile.lon) : ' · no position'}${profile.time ? ' · ' + profile.time : ''}`;
  return { head, body: `${pts.length} levels, ${f1(pts[0].z)} to ${f1(last.z)} m; temperature ${f1(Math.min(...pts.map(p => p.T ?? NaN)))} to ${f1(Math.max(...pts.map(p => p.T ?? NaN)))} °C; sound speed ${f1(Math.min(...pts.map(p => p.c)))} to ${f1(Math.max(...pts.map(p => p.c)))} m/s` };
}

const CI_CSS = `#ciBox{display:flex;flex-direction:column;gap:7px}#ciBox textarea{min-height:76px;font:12px var(--mono)}#ciOut{font-size:12px;display:flex;flex-direction:column;gap:5px}
#ciOut ul{margin:2px 0 0;padding-left:16px}#ciOut li.warn{color:var(--fg)}#ciOut li.error{color:var(--tgt);font-weight:600}#ciOut .ciHead{font:600 12px var(--mono)}`;
/** DOM: a collapsible group at the end of the controls. ctx = { state, $, getMaxDepth, onApplied, onStatus }. */
export function createCastImport(ctx) {
  const { state, $ } = ctx; let cur = null;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function show(r) {
    cur = r.ok ? r.profile : null; const out = $('ciOut');
    if (!r.ok) { out.innerHTML = `<ul><li class="error">${esc(r.text)}</li></ul>`; $('ciUse').disabled = true; return; }
    const s = ciSummary(r.profile);
    out.innerHTML = `<div class="ciHead">${esc(s.head)}</div><div>${esc(s.body)}</div><ul>${r.profile.qc.map(q => `<li class="${q.level}">${esc(q.text)}</li>`).join('')}${r.others > 0 ? `<li class="warn">${r.others} more cast${r.others === 1 ? '' : 's'} in the text: only the first is used.</li>` : ''}</ul>`;
    $('ciUse').disabled = false;
  }
  function read(text, fileName) { show(ciDecode(text, { fileName })); }
  function setup() {
    const host = $('controls'); if (!host || $('ciBox')) return;
    if (!$('ciStyle')) { const st = document.createElement('style'); st.id = 'ciStyle'; st.textContent = CI_CSS; document.head.appendChild(st); }
    const d = document.createElement('details'); d.className = 'sec'; d.id = 'ciSec'; d.dataset.rail = 'xbt';
    d.innerHTML = `<summary>Import a cast (XBT)</summary><div class="secbody" id="ciBox">
      <textarea id="ciText" spellcheck="false" aria-label="Pasted cast: a JJVV BATHY message, or CSV or CNV text" placeholder="Paste a JJVV (BATHY) message, or CSV / CNV text"></textarea>
      <div class="btnrow"><button type="button" id="ciRead">Read</button><button type="button" id="ciOpen">Open file…</button><input type="file" id="ciFile" accept=".txt,.csv,.cnv,.svp,.edf,.asc,.dat,text/*" hidden><button type="button" id="ciUse" disabled>Use this profile</button></div>
      <div id="ciOut" aria-live="polite"><span class="hint">JJVV decoding is unverified against real messages: check the decoded levels before relying on them. Read on this computer only; nothing is uploaded.</span></div></div>`;
    host.appendChild(d);
    $('ciRead').addEventListener('click', () => read($('ciText').value, ''));
    $('ciOpen').addEventListener('click', () => $('ciFile').click());
    $('ciFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; f.text().then(t => { $('ciText').value = t.slice(0, 200000); read(t, f.name); }); });
    $('ciUse').addEventListener('click', () => {
      if (!cur) return; const r = ciApply(state, cur, ctx.getMaxDepth ? ctx.getMaxDepth() : 0);
      if (!r.ok) { $('ciOut').innerHTML = `<ul><li class="error">${esc(r.text)}</li></ul>`; return; }
      ctx.onApplied(); if (ctx.onStatus) ctx.onStatus(`Cast used: ${r.nodes.length} profile points${r.notes.length ? ' · ' + r.notes.join(' ') : ''}`, false);
    });
  }
  return { setup, read };
}
