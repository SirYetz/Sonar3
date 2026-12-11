import { CK_CASES, ckRunAll } from '../physics/checks.js';
import { modelSelfCheck } from '../physics/selfcheck.js';
import { VALDOC_REPORT, VALDOC_CARD, VALDOC_IMG } from './validationdoc.js';

// "Check the model" (v89): the answer to "is this a black box?". Four tabs:
//  1. Live checks: textbook cases (physics/checks.js) run against the app's own code, inputs editable, every step of the working shown.
//  2. Reference validation: the full reference report (docs/VALIDATION_REPORT.md, the same cases tests/reference.test.mjs runs) with its figures.
//  3. Model card: what the numbers mean and how far to trust them (MODEL_CARD.md), including the Bellhop comparisons and known limits.
//  4. Check it yourself: how to redo any result independently (Show the working, Diagnostic data + replay, the test files).

// Small Markdown renderer for the two embedded documents: headings, paragraphs, lists, tables, images (embedded), bold, italics, code.
function ckmInline(t) {
  const e = t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return e.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\\\|/g, '|').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, a, src) => (VALDOC_IMG[src] ? `<img alt="${a}" src="${VALDOC_IMG[src]}">` : `<i>[figure: ${a}]</i>`));
}
export function ckmMarkdown(md) {
  const L = md.replace(/\r/g, '').split('\n'), out = []; let i = 0;
  const cells = l => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.trim());
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { const n = Math.min(4, h[1].length + 1); out.push(`<h${n}>${ckmInline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*\|/.test(l) && L[i + 1] && /^\s*\|[\s:|-]+\|\s*$/.test(L[i + 1])) {
      const head = cells(l); i += 2; const rows = []; while (i < L.length && /^\s*\|/.test(L[i])) rows.push(cells(L[i++]));
      out.push(`<div class="ckmTw"><table><thead><tr>${head.map(c => `<th>${ckmInline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${ckmInline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue;
    }
    if (/^\s*[-*]\s+/.test(l)) { const it = []; while (i < L.length && /^\s*[-*]\s+/.test(L[i])) { let t = L[i++].replace(/^\s*[-*]\s+/, ''); while (i < L.length && /^\s{2,}\S/.test(L[i]) && !/^\s*[-*]\s+/.test(L[i])) t += ' ' + L[i++].trim(); it.push(`<li>${ckmInline(t)}</li>`); } out.push(`<ul>${it.join('')}</ul>`); continue; }
    if (/^\s*\d+\.\s+/.test(l)) { const it = []; while (i < L.length && /^\s*\d+\.\s+/.test(L[i])) it.push(`<li>${ckmInline(L[i++].replace(/^\s*\d+\.\s+/, ''))}</li>`); out.push(`<ol>${it.join('')}</ol>`); continue; }
    if (/^```/.test(l)) { const it = []; i++; while (i < L.length && !/^```/.test(L[i])) it.push(L[i++]); i++; out.push(`<pre>${it.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`); continue; }
    const p = []; while (i < L.length && L[i].trim() && !/^(#{1,4}\s|\s*\||\s*[-*]\s+|\s*\d+\.\s+|```)/.test(L[i])) p.push(L[i++]); out.push(`<p>${ckmInline(p.join(' '))}</p>`);
  }
  return out.join('\n');
}

const CKM_CSS = `#ckmOv{position:fixed;inset:0;z-index:70;background:rgba(0,0,0,.45);display:flex;align-items:stretch;justify-content:center;padding:18px}#ckmOv[hidden]{display:none}
#ckmDlg{background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:12px;width:min(1180px,100%);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.35)}
#ckmDlg header{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--line)}#ckmDlg header h2{margin:0;font:600 18px var(--display);letter-spacing:.04em}#ckmDlg header .sp{flex:1}
#ckmTabs{display:flex;gap:4px;padding:8px 16px 0;flex-wrap:wrap}#ckmTabs button[aria-selected=true]{background:var(--accent);color:var(--bg);border-color:var(--accent)}
#ckmBody{overflow:auto;padding:12px 18px 24px;font-size:13.5px;line-height:1.5}#ckmBody h2{font-size:17px;margin:18px 0 6px}#ckmBody h3{font-size:15px;margin:16px 0 6px}#ckmBody h4{font-size:14px;margin:12px 0 4px}
#ckmBody .ckmTw{overflow-x:auto;margin:6px 0}#ckmBody table{border-collapse:collapse;font-size:12.5px}#ckmBody th,#ckmBody td{border:1px solid var(--line);padding:3px 6px;vertical-align:top;text-align:left}#ckmBody th{background:var(--panel2,transparent)}
#ckmBody img{max-width:100%;background:#fff;border:1px solid var(--line);border-radius:6px;margin:6px 0}#ckmBody code{font-family:var(--mono);font-size:12px}#ckmBody pre{font:12px var(--mono);background:var(--panel2,transparent);padding:8px;overflow:auto}
.ckmIntro{max-width:880px}.ckmSum{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0 10px;font-weight:600}.ckmPill{padding:2px 10px;border-radius:12px;font:600 12.5px var(--mono);border:1px solid}
.ckmPill.ok{color:#1d7a46;border-color:#1d7a46}.ckmPill.bad{color:#b3261e;border-color:#b3261e}
.ckmCase{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:10px 0}.ckmCase h3{margin:0 0 4px;display:flex;gap:10px;align-items:center}.ckmCase .what{color:var(--fg2);margin:2px 0 8px}
.ckmIn{display:flex;flex-wrap:wrap;gap:6px 14px;margin:6px 0}.ckmIn label{font-size:12.5px}.ckmIn input{width:92px;font-family:var(--mono)}.ckmF{font:12px var(--mono);background:var(--panel2,transparent);border-left:3px solid var(--accent);padding:4px 8px;margin:6px 0;white-space:pre-wrap}
.ckmCmp{display:grid;grid-template-columns:repeat(4,auto);gap:2px 16px;justify-content:start;font-family:var(--mono);margin:6px 0}.ckmCmp b{font-family:var(--body,inherit);font-weight:600}.ckmRef{font-size:12px;color:var(--fg2);margin-top:6px}
.ckmCase details summary{cursor:pointer;font-size:12.5px;color:var(--accent)}.ckmCase td.v{text-align:right;font-family:var(--mono);white-space:nowrap}`;

export function createCheckModel({ $, openWorking, version = '' }) {
  let ov = null, tab = 'live';
  const inputs = {};
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const pill = ok => `<span class="ckmPill ${ok ? 'ok' : 'bad'}">${ok ? 'PASS' : 'FAIL'}</span>`;
  const fmt = (v, u) => (Number.isFinite(v) ? (Math.abs(v) >= 1e-3 || v === 0 ? (+v.toPrecision(10)).toString() : v.toExponential(5)) : '–') + (u ? ' ' + u : '');
  function caseHtml(C, R) {
    const vals = inputs[C.id] || {};
    return `<section class="ckmCase" data-case="${C.id}"><h3><span class="ckmP">${pill(R.ok)}</span> ${esc(R.title)}</h3><div class="what">${esc(R.what)}</div>
      <div class="ckmIn">${C.inputs.map(([k, lab, u, d]) => `<label>${esc(lab)}${u ? ` (${esc(u)})` : ''} <input type="number" step="any" data-k="${k}" value="${esc(vals[k] ?? R.inputs[k] ?? d)}"></label>`).join('')}<button type="button" data-ckm="reset" data-c="${C.id}">Defaults</button></div>
      <div class="ckmRes">${resHtml(R)}</div></section>`;
  }
  function resHtml(R) {
    return `<div class="ckmF">${R.formula.map(esc).join('\n')}</div>
      <div class="ckmCmp"><b>Textbook</b><b>Model (the app's own code)</b><b>Difference</b><b>Tolerance</b><span>${fmt(R.textbook, R.unit)}</span><span>${fmt(R.model, R.unit)}</span><span>${fmt(R.diff, R.unit)}</span><span style="font-family:inherit">${esc(R.tolText || `±${R.tol} ${R.unit}`)}</span></div>
      <details open><summary>The working, step by step</summary><table>${R.steps.map(s => `<tr><td>${esc(s.label)}${s.note ? ` <i style="color:var(--fg2)">(${esc(s.note)})</i>` : ''}</td><td class="v">${esc(s.value)} ${esc(s.unit)}</td></tr>`).join('')}</table></details>
      <div class="ckmRef">Source: ${esc(R.ref)}</div>${R.inputs ? `<div class="ckmRef">Inputs used (after limits): ${Object.entries(R.inputs).map(([k, v]) => `${esc(k)} ${esc(+(+v).toPrecision(8))}`).join(', ')}</div>` : ''}`;
  }
  // v89: an edited input re-runs only that case and redraws only its results, so the boxes (and the one being typed in next) are left alone
  function rerun(id) {
    const C = CK_CASES.find(c => c.id === id), sec = ov.querySelector(`[data-case="${id}"]`); if (!C || !sec) return;
    const R = C.run(inputs[id] || {}); sec.querySelector('.ckmRes').innerHTML = resHtml(R); sec.querySelector('.ckmP').innerHTML = pill(R.ok);
    const all = CK_CASES.map(c => (c.id === id ? R : c.run(inputs[c.id] || {}))), n = all.filter(c => c.ok).length, sum = ov.querySelector('.ckmSum .ckmPill');
    if (sum) { sum.className = `ckmPill ${n === all.length ? 'ok' : 'bad'}`; sum.textContent = n === all.length ? 'PASS' : 'FAIL'; }
  }
  function live() {
    const all = ckRunAll(inputs), sc = all.selfCheck, n = all.cases.filter(c => c.ok).length;
    return `<div class="ckmIntro"><p>A model is only a guess at the real ocean, so it has to earn trust by being checkable. Every case below runs <b>the app's own code</b> (the same functions the Section, Planner and Engagement use) against a textbook answer worked out independently, here and now in this browser. Change any input and the case re-runs. The working is shown step by step, so you can redo it on paper or in a spreadsheet.</p>
      <p>For any point on a Section, <button type="button" data-ckm="working">Show the working</button> gives the same treatment to the real result: transmission loss against spherical spreading, every noise term, the sonar equations and the detection curve.</p></div>
      <div class="ckmSum">${pill(all.ok)} ${n} of ${all.cases.length} live cases pass · startup self-check ${sc.ok ? 'passed' : 'FAILED'} (${sc.checks.length} cases, ${sc.ms.toFixed(1)} ms) · full reference set: ${/ALL CASES PASS/.test(VALDOC_REPORT) ? 'all cases pass' : 'see the report'} (tab 2)${version ? ` · ${esc(version)}` : ''}</div>
      ${CK_CASES.map((C, k) => caseHtml(C, all.cases[k])).join('')}
      <section class="ckmCase"><h3>${pill(sc.ok)} Startup self-check (runs every time the page opens)</h3><div class="what">Fixed cases that catch a browser or a build that computes differently from the tested one.</div>
      <table>${sc.checks.map(c => `<tr><td>${c.ok ? '✓' : '✗'} ${esc(c.name)}</td><td class="v">${fmt(c.got)}</td><td class="v">ref ${fmt(c.want)}</td><td class="v">± ${fmt(c.tol)}</td></tr>`).join('')}</table></section>`;
  }
  const yourself = () => `<div class="ckmIntro"><h2>Check it yourself</h2>
    <p>Nothing here needs to be taken on trust. Five ways to check a result independently, from quickest to most thorough:</p>
    <ol><li><b>Show the working</b> (button under the Section plot): click any point and every number behind its TL, signal excess and PD is listed with its formula, in the order you would work it by hand. <i>Copy as text</i> gives the whole chain for a notebook or a spreadsheet.</li>
    <li><b>Live checks</b> (first tab): textbook cases against the app's own code, with your own inputs: sound speed, absorption, the surface-duct skip distance (the same sums as a simple spreadsheet), Snell's law turning depth, spherical spreading and the sonar equation.</li>
    <li><b>Diagnostic data</b> (Section > Export > Diagnostic data): a file with every setting and every number of the Section (TL, signal excess, PD fields, profiles, warnings). Anyone can open it and recompute from it; <code>node tools/replay_diag.mjs file.json</code> re-runs the scene and compares, number by number.</li>
    <li><b>The reference set</b> (second tab, and <code>node tests/reference.test.mjs</code>): free field, Lloyd's mirror, an exact normal-mode solution (Pekeris), the Munk convergence zone, the surface-duct cutoff, reciprocity, six seabeds and band averaging, each against an independent reference with a stated tolerance. It runs on every test run.</li>
    <li><b>The model card</b> (third tab): comparisons with an independent, widely used ray model (Bellhop), and every known limit with its size.</li></ol>
    <h3>Where the model is deliberately simple</h3>
    <ul><li>Two-dimensional along one bearing; incoherent rays (average levels, not interference fringes).</li><li>Shadow zones are filled by a fixed floor below spherical spreading (rays do not diffract).</li>
    <li>Below the surface-duct cutoff, and in shallow water with few trapped modes, ray theory is optimistic: the Model validity card on each Section warns when this applies.</li>
    <li>Seabed is a fluid half-space; noise is the Wenz curves (Coates 1989); equipment and doctrine numbers are generic placeholders, not any real system.</li></ul>
    <p>The source of every formula is named next to it. The code is plain JavaScript in <code>src/physics/</code>, one short file per subject (seawater.js, noise.js, boundary.js, raytrace.js, tl.js, reverb.js, detection.js).</p></div>`;
  function render() {
    const b = ov.querySelector('#ckmBody');
    b.innerHTML = tab === 'live' ? live() : tab === 'report' ? ckmMarkdown(VALDOC_REPORT) : tab === 'card' ? ckmMarkdown(VALDOC_CARD) : yourself();
    ov.querySelectorAll('#ckmTabs button').forEach(x => x.setAttribute('aria-selected', String(x.dataset.t === tab)));
  }
  function ensure() {
    if (ov) return ov;
    const s = document.createElement('style'); s.textContent = CKM_CSS; document.head.appendChild(s);
    ov = document.createElement('div'); ov.id = 'ckmOv'; ov.hidden = true;
    ov.innerHTML = `<div id="ckmDlg" role="dialog" aria-modal="true" aria-label="Check the model"><header><h2>Check the model</h2><span class="hint">not a black box: every number can be checked</span><span class="sp"></span><button type="button" data-ckm="x" aria-label="Close">Close</button></header>
      <div id="ckmTabs" role="tablist"><button type="button" role="tab" data-t="live">Live checks</button><button type="button" role="tab" data-t="report">Reference validation</button><button type="button" role="tab" data-t="card">Model card</button><button type="button" role="tab" data-t="yourself">Check it yourself</button></div><div id="ckmBody"></div></div>`;
    ov.addEventListener('click', e => {
      if (e.target === ov) { close(); return; }
      const t = e.target.closest('#ckmTabs button'); if (t) { tab = t.dataset.t; render(); ov.querySelector('#ckmBody').scrollTop = 0; return; }
      const b = e.target.closest('button[data-ckm]'); if (!b) return;
      if (b.dataset.ckm === 'x') close(); else if (b.dataset.ckm === 'working') { close(); openWorking(); } else if (b.dataset.ckm === 'reset') { delete inputs[b.dataset.c]; const y = ov.querySelector('#ckmBody').scrollTop; render(); ov.querySelector('#ckmBody').scrollTop = y; }
    });
    ov.addEventListener('change', e => { const i = e.target.closest('input[data-k]'); if (!i || i.value === '' || !Number.isFinite(+i.value)) return; const id = i.closest('[data-case]').dataset.case; (inputs[id] = inputs[id] || {})[i.dataset.k] = +i.value; rerun(id); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ov && !ov.hidden) close(); });
    document.body.appendChild(ov); return ov;
  }
  function open(t) { ensure(); if (t) tab = t; ov.hidden = false; render(); }
  function close() { if (ov) ov.hidden = true; }
  return { open, close, isOpen: () => !!ov && !ov.hidden, run: o => ckRunAll(o || inputs), selfCheck: modelSelfCheck };
}
