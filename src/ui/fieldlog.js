// Field log (v68): during a sea trial, log the Section's prediction for the current picture, then type what was actually observed (initial detection
// range 1-way and 2-way, or "not held") and a note; the log keeps predicted against observed and the mean difference. It is kept in this browser
// (localStorage, when the machine allows it) and exported as CSV (which it can load back) or as a light, print-safe HTML table. Ranges are stored
// in metres and written in kiloyards in the CSV. Pure helpers first (Node-testable), DOM below.
export const FL_KEY = 'sonarTDA.fieldLog';
export const FL_MAX = 500;
const FL_KYD = 914.4;
const flNum = (v, lo, hi) => (Number.isFinite(+v) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, +v)) : null);
const flStr = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').slice(0, n);
export const FL_OUTCOMES = ['', 'detected', 'not held', 'lost'];
/** One clean entry (unknown fields dropped, numbers clamped, missing observations null). */
export function flClean(e) {
  if (!e || typeof e !== 'object') return null;
  const R = v => flNum(v, 0, 400000), p = e.pred && typeof e.pred === 'object' ? e.pred : {}, o = e.obs && typeof e.obs === 'object' ? e.obs : {};
  return {
    id: flStr(e.id || '', 24) || null, t: flStr(e.t, 32), dtg: flStr(e.dtg, 20), place: flStr(e.place, 80), ssp: flStr(e.ssp, 120), sonar: flStr(e.sonar, 60),
    zs: flNum(e.zs, 0, 12000), zt: flNum(e.zt, 0, 12000), f: flNum(e.f, 1, 1e6), quality: flStr(e.quality, 12), thr: flNum(e.thr, 1, 99),
    pred: { f1: R(p.f1), m1: R(p.m1), f2: R(p.f2), m2: R(p.m2), lo1: R(p.lo1), hi1: R(p.hi1), lo2: R(p.lo2), hi2: R(p.hi2) },
    obs: { r1: R(o.r1), r2: R(o.r2) }, outcome: FL_OUTCOMES.includes(e.outcome) ? e.outcome : '', note: flStr(e.note, 240),
  };
}
/** A clean list (newest last), at most FL_MAX entries, every entry with an id. */
export function flCleanList(a) {
  const out = (Array.isArray(a) ? a : []).map(flClean).filter(Boolean).slice(-FL_MAX);
  out.forEach((e, i) => { if (!e.id) e.id = `fl${i + 1}`; });
  return out;
}
/** Next free id. */
export const flNextId = list => `fl${1 + list.reduce((m, e) => Math.max(m, +(String(e.id).match(/^fl(\d+)$/) || [0, 0])[1]), 0)}`;
/** Observed minus predicted (first-zone range), per way: { n1, d1 (m, mean), n2, d2 }. */
export function flSummary(list) {
  const s = { n1: 0, d1: 0, n2: 0, d2: 0 };
  for (const e of list) {
    if (e.obs.r1 !== null && e.pred.f1 !== null) { s.n1++; s.d1 += e.obs.r1 - e.pred.f1; }
    if (e.obs.r2 !== null && e.pred.f2 !== null) { s.n2++; s.d2 += e.obs.r2 - e.pred.f2; }
  }
  if (s.n1) s.d1 /= s.n1; if (s.n2) s.d2 /= s.n2;
  return s;
}
// CSV: one header row, ranges in kyd with two decimals, frequency in Hz, depths in m.
export const FL_CSV_COLS = [
  ['id', 'id'], ['t', 'logged (UTC)'], ['dtg', 'DTG'], ['place', 'position / area'], ['ssp', 'profile'], ['sonar', 'sonar'], ['zs', 'sonar depth m'], ['zt', 'target depth m'],
  ['f', 'frequency Hz'], ['quality', 'resolution'], ['thr', 'PD threshold %'],
  ['pred.f1', 'predicted 1-way kyd'], ['pred.lo1', '1-way low kyd'], ['pred.hi1', '1-way high kyd'], ['pred.m1', '1-way furthest kyd'],
  ['pred.f2', 'predicted 2-way kyd'], ['pred.lo2', '2-way low kyd'], ['pred.hi2', '2-way high kyd'], ['pred.m2', '2-way furthest kyd'],
  ['obs.r1', 'observed 1-way kyd'], ['obs.r2', 'observed 2-way kyd'], ['outcome', 'outcome'], ['note', 'note'],
];
const flIsRange = k => /^(pred|obs)\./.test(k);
const flGet = (e, k) => k.split('.').reduce((o, x) => (o == null ? null : o[x]), e);
const flCsvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function flToCsv(list) {
  const rows = [FL_CSV_COLS.map(c => c[1]).join(',')];
  for (const e of list) rows.push(FL_CSV_COLS.map(([k]) => { const v = flGet(e, k); return flCsvCell(flIsRange(k) ? (v === null ? '' : (v / FL_KYD).toFixed(2)) : v); }).join(','));
  return rows.join('\n') + '\n';
}
/** Parse a CSV written by flToCsv (header by name, so reordered or extra columns are fine). Returns { list, warnings }. */
export function flFromCsv(text) {
  const rows = [], s = String(text || ''); let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const data = rows.filter(r => r.some(x => x.trim() !== '') && !/^#/.test(r[0] || ''));
  if (!data.length) return { list: [], warnings: ['The file is empty.'] };
  const head = data[0].map(h => h.trim().toLowerCase()), idx = FL_CSV_COLS.map(([k, h]) => [k, head.indexOf(h.toLowerCase())]);
  if (!idx.some(([k, i]) => k === 'pred.f1' && i >= 0)) return { list: [], warnings: ['Not a field-log CSV (no "predicted 1-way kyd" column).'] };
  const list = [];
  for (const r of data.slice(1)) {
    const e = { pred: {}, obs: {} };
    for (const [k, i] of idx) { if (i < 0) continue; const raw = (r[i] || '').trim(), [a, b] = k.split('.'); const v = flIsRange(k) ? (raw === '' ? null : +raw * FL_KYD) : raw; if (b) e[a][b] = v; else e[a] = v; }
    const c = flClean(e); if (c) list.push(c);
  }
  return { list: flCleanList(list), warnings: list.length < data.length - 1 ? [`${data.length - 1 - list.length} rows could not be read.`] : [] };
}
/** Merge loaded entries into a list: the same entry (same id and logging time) replaces the one present; anything else is appended (with a new
 *  id when its id is taken, e.g. a log from another machine). */
export function flMerge(list, add) {
  const out = list.map(e => ({ ...e }));
  for (const e of add) {
    const i = out.findIndex(x => x.id === e.id && x.t === e.t);
    if (i >= 0) out[i] = { ...e }; else out.push({ ...e, id: !e.id || out.some(x => x.id === e.id) ? flNextId(out) : e.id });
  }
  return out.slice(-FL_MAX);
}
const flEsc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const flK = v => (v === null ? '–' : (v / FL_KYD).toFixed(1));
/** Light, red-light safe HTML table of the log (black on white; the classification bar and footer are added by the shared save stamp). */
export function flToHtml(list, title = 'Field log') {
  const s = flSummary(list), d = (n, v) => (n ? `${v >= 0 ? '+' : ''}${(v / FL_KYD).toFixed(1)} kyd over ${n}` : 'no observations');
  const rows = list.map(e => `<tr><td>${flEsc(e.dtg || e.t)}</td><td>${flEsc(e.place)}</td><td>${flEsc(e.sonar)} ${e.zs ?? ''} m / ${e.zt ?? ''} m</td><td>${e.f ? (e.f >= 1000 ? (e.f / 1000).toFixed(2) + ' kHz' : e.f + ' Hz') : ''}</td><td>${flK(e.pred.f1)}${e.pred.lo1 !== null ? ` (${flK(e.pred.lo1)}–${flK(e.pred.hi1)})` : ''}</td><td>${flK(e.obs.r1)}</td><td>${flK(e.pred.f2)}${e.pred.lo2 !== null ? ` (${flK(e.pred.lo2)}–${flK(e.pred.hi2)})` : ''}</td><td>${flK(e.obs.r2)}</td><td>${flEsc(e.outcome)}</td><td>${flEsc(e.ssp)}</td><td>${flEsc(e.note)}</td></tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${flEsc(title)}</title><style>body{font:13px/1.45 system-ui,sans-serif;color:#000;background:#fff;margin:22px}h1{font-size:20px;margin:0 0 6px}p{margin:4px 0 12px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #888;padding:4px 6px;text-align:left;vertical-align:top}th{background:#eee}td:nth-child(5),td:nth-child(6),td:nth-child(7),td:nth-child(8){text-align:right;white-space:nowrap}@media print{body{margin:8mm}}</style></head><body>
<h1>${flEsc(title)}</h1><p>${list.length} entr${list.length === 1 ? 'y' : 'ies'}. Ranges in kyd: predicted first-zone range at the target depth (spread in brackets) against the range observed. Observed minus predicted: 1-way ${d(s.n1, s.d1)}; 2-way ${d(s.n2, s.d2)}.</p>
<table><thead><tr><th>DTG</th><th>Position / area</th><th>Sonar, depth / target depth</th><th>Frequency</th><th>Predicted 1-way</th><th>Observed 1-way</th><th>Predicted 2-way</th><th>Observed 2-way</th><th>Outcome</th><th>Profile</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}

// ---------------- DOM ----------------
const FL_CSS = `
#flBox .flSum { font-size:12px; margin:2px 0 6px; } #flBox .flList { display:flex; flex-direction:column; gap:6px; max-height:420px; overflow:auto; }
#flBox .flE { border:1px solid var(--line); border-radius:6px; padding:5px 7px; font-size:12px; background:var(--panel2); }
#flBox .flE .flH { display:flex; gap:6px; align-items:baseline; } #flBox .flE .flH b { flex:1; font-weight:600; }
#flBox .flE .flP { color:var(--fg2); margin:2px 0 4px; } #flBox .flE .flObs { display:grid; grid-template-columns:auto 1fr; gap:3px 6px; align-items:center; }
#flBox .flE input[type=number] { width:72px; } #flBox .flE input[type=text], #flBox .flE select { width:100%; }
#flBox .flE button.flDel { padding:0 6px; } #flBox .flWarn { font-size:11px; color:var(--muted); }
`;
/** ctx = { $, snapshot() -> entry fields from the current picture or null, km(m), UL(), save(name, data, mime), storage() -> localStorage|null, onStatus(t) }. */
export function createFieldLog(ctx) {
  const { $ } = ctx; let list = [], kept = true, clearArm = 0;
  const load = () => { try { const L = ctx.storage(); if (!L) { kept = false; return []; } return flCleanList(JSON.parse(L.getItem(FL_KEY) || '[]')); } catch (e) { kept = false; return []; } };
  const store = () => { try { const L = ctx.storage(); if (!L) { kept = false; return; } L.setItem(FL_KEY, JSON.stringify(list)); kept = true; } catch (e) { kept = false; } };
  const R = m => (m === null ? '–' : ctx.km(m)), U = () => ctx.UL(), RP = m => (m === 0 ? 'none' : R(m));
  function renderSum() {
    const s = flSummary(list), dd = (n, v) => (n ? `${v >= 0 ? '+' : '−'}${ctx.km(Math.abs(v))} ${U()} (${n})` : '–');
    $('flSum').textContent = list.length ? `${list.length} logged · observed − predicted: 1-way ${dd(s.n1, s.d1)}, 2-way ${dd(s.n2, s.d2)}` : 'Nothing logged yet.';
    $('flWarn').textContent = kept ? '' : 'This browser does not keep data: the log is lost when the page closes. Export it before closing.';
  }
  function render() {
    const box = $('flList'); if (!box) return;
    renderSum();
    box.innerHTML = list.slice().reverse().map(e => `<div class="flE" data-id="${flEsc(e.id)}"><div class="flH"><b>${flEsc(e.dtg || e.t.slice(0, 16))}</b><span>${e.zs ?? '?'} m / ${e.zt ?? '?'} m · ${e.f >= 1000 ? (e.f / 1000).toFixed(2) + ' kHz' : (e.f || '?') + ' Hz'}</span><button type="button" class="flDel" title="Delete this entry" aria-label="Delete this entry">×</button></div>
      <div class="flP">Predicted (${U()}) 1-way ${RP(e.pred.f1)}${e.pred.lo1 !== null && e.pred.f1 ? ` (${R(e.pred.lo1)}–${R(e.pred.hi1)})` : ''}, 2-way ${RP(e.pred.f2)}${e.pred.lo2 !== null && e.pred.f2 ? ` (${R(e.pred.lo2)}–${R(e.pred.hi2)})` : ''}${e.place ? ` · ${flEsc(e.place)}` : ''}</div>
      <div class="flObs"><label>Observed 1-way</label><span><input type="number" min="0" step="0.1" data-k="r1" value="${e.obs.r1 === null ? '' : (e.obs.r1 / ctxF()).toFixed(1)}" aria-label="Observed 1-way detection range, ${U()}"> ${U()}</span>
        <label>Observed 2-way</label><span><input type="number" min="0" step="0.1" data-k="r2" value="${e.obs.r2 === null ? '' : (e.obs.r2 / ctxF()).toFixed(1)}" aria-label="Observed 2-way detection range, ${U()}"> ${U()}</span>
        <label>Outcome</label><select data-k="outcome" aria-label="Outcome">${FL_OUTCOMES.map(o => `<option value="${o}"${o === e.outcome ? ' selected' : ''}>${o || '–'}</option>`).join('')}</select>
        <label>Note</label><input type="text" maxlength="240" data-k="note" value="${flEsc(e.note)}" aria-label="Note"></div></div>`).join('');
  }
  const ctxF = () => ctx.unitM();
  function add() {
    const s = ctx.snapshot(); if (!s) { ctx.onStatus('Field log: wait for the picture to finish first.'); return; }
    list.push(flClean({ ...s, id: flNextId(list), t: new Date().toISOString().slice(0, 19) + 'Z' })); list = list.slice(-FL_MAX); store(); render();
    ctx.onStatus(`Field log: entry ${list.length} added; type what was observed when you have it.`);
  }
  function setup() {
    const host = $('controls'); if (!host || $('flBox')) return;
    if (!$('flStyle')) { const st = document.createElement('style'); st.id = 'flStyle'; st.textContent = FL_CSS; document.head.appendChild(st); }
    const d = document.createElement('details'); d.className = 'sec'; d.id = 'flSec'; d.dataset.rail = 'fieldlog';
    d.innerHTML = `<summary>Field log</summary><div class="secbody" id="flBox">
      <div class="hint">Log the prediction for this picture, then add what was actually observed. Kept in this browser; export to keep it.</div>
      <div class="btnrow"><button type="button" id="flAdd">Log this picture</button><button type="button" id="flCsv">Export CSV</button><button type="button" id="flHtml">Export table</button><button type="button" id="flLoad">Load CSV…</button><input type="file" id="flFile" accept=".csv,text/csv,text/plain" hidden><button type="button" id="flClear">Clear…</button></div>
      <div class="flSum" id="flSum" aria-live="polite"></div><div class="flWarn" id="flWarn"></div><div class="flList" id="flList"></div></div>`;
    host.appendChild(d);
    list = load(); render();
    $('flAdd').addEventListener('click', add);
    const stamp = () => new Date().toISOString().slice(0, 10);
    $('flCsv').addEventListener('click', () => { if (!list.length) return; ctx.save(`field-log-${stamp()}.csv`, flToCsv(list), 'text/csv'); });
    $('flHtml').addEventListener('click', () => { if (!list.length) return; ctx.save(`field-log-${stamp()}.html`, flToHtml(list, `Field log ${stamp()}`), 'text/html'); });
    $('flLoad').addEventListener('click', () => $('flFile').click());
    $('flFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; f.text().then(t => { const r = flFromCsv(t); if (!r.list.length) { ctx.onStatus('Field log: ' + (r.warnings[0] || 'nothing read')); return; } list = flMerge(list, r.list); store(); render(); ctx.onStatus(`Field log: ${r.list.length} entries loaded${r.warnings.length ? ' · ' + r.warnings.join(' ') : ''}`); }); });
    $('flClear').addEventListener('click', e => { if (!list.length) return; const now = Date.now(); if (now - clearArm > 4000) { clearArm = now; e.target.textContent = 'Clear all? Click again'; setTimeout(() => { e.target.textContent = 'Clear…'; }, 4000); return; } clearArm = 0; e.target.textContent = 'Clear…'; list = []; store(); render(); });
    $('flList').addEventListener('click', e => { const b = e.target.closest('.flDel'); if (!b) return; const id = b.closest('.flE').dataset.id; list = list.filter(x => x.id !== id); store(); render(); });
    $('flList').addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; const id = e.target.closest('.flE').dataset.id, en = list.find(x => x.id === id); if (!en) return;
      if (k === 'r1' || k === 'r2') { const v = parseFloat(e.target.value); en.obs[k] = Number.isFinite(v) && v >= 0 ? v * ctxF() : null; } else en[k] = k === 'outcome' ? (FL_OUTCOMES.includes(e.target.value) ? e.target.value : '') : flStr(e.target.value, 240);
      store(); renderSum(); });
  }
  return { setup, add, list: () => list.slice(), render };
}
