// Engagement > Tactics tab (v74): objective priorities, your rules (When / If / Then), the default doctrine as built-in rules with editable
// numbers, and a reusable library. Engine: sim/engageTactics.js. Agreed design (whiteboard, 2026-12-05): rules sit on top of default doctrine;
// red is edited with the same editor; rule sets are kept in a library (this browser's storage, plus starter sets) and COPIED into the scenario
// (state.engageTactics, saved with the scenario file); nothing missing from the lists.
// The value edited is the ACTIVE BRANCH's tactics ({ sets }). On branch A the set from T+0 is edited; on a branch forked at T+x the first edit adds
// a set from T+x (a copy of the one in force then), so the branch replays its parent exactly up to the fork (ui/engbranch.js).
// Pure helpers (etu*) are Node-testable; etuMount builds the panel.
import { ET_OBJECTIVES, ET_EVENTS, ET_CONDS, ET_ACTIONS, ET_BUILTIN, ET_STARTERS, ET_CLS, ET_MAX_RULES, etValidate, etCleanSide, etCleanRule, etEmptySet, etEmptySide, etDescribe, etDialWords, etConflicts, etObjLabel, etToDisplay, etFromDisplay, etStrengths } from '../sim/engageTactics.js';
import { ENG_BLUE_DOCTRINE, ENG_RED_DOCTRINE } from '../sim/engageScenarios.js';
import { ES_CLASS_LABEL } from '../sim/engageSense.js';

export const ETU_LIB_KEY = 'sonarTDA.tacticsLib';
export const ETU_LIB_MAX = 40;
const etuEsc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const etuCopy = v => JSON.parse(JSON.stringify(v));
const etuGetP = (o, p) => p.split('.').reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o);

/** Clean a stored tactics value (state / scenario file): { sets } or null (nothing set). */
export function etuClean(v) { return etValidate(v, null).tactics; }
/** Index of the set in force at time t. */
export function etuSetAt(tac, t) { let k = 0; if (tac) tac.sets.forEach((s, i) => { if (s.fromT <= t + 1e-9) k = i; }); return k; }
/** The side set shown in the editor for a branch forked at forkT (the one in force there; defaults when nothing is set). */
export function etuSideAt(tac, forkT, side) { return tac ? etuCopy(tac.sets[etuSetAt(tac, forkT)][side]) : etEmptySide(side); }
/**
 * Edit one side of the tactics in force from forkT. fn(sideSet copy) returns the new side set. On a forked branch whose last set starts before
 * forkT, a new set from forkT is added (copy of the one in force), so the run before the fork is unchanged. Returns the cleaned value (or null).
 */
export function etuEdit(tac, forkT, side, fn) {
  const t = tac ? etuCopy(tac) : { sets: [etEmptySet()] };
  let k = etuSetAt(t, forkT);
  if (t.sets[k].fromT < forkT - 1e-9) { t.sets.push({ ...etuCopy(t.sets[k]), fromT: forkT }); k = t.sets.length - 1; }
  t.sets[k][side] = fn(etuCopy(t.sets[k][side]));
  // drop sets after this branch's fork time that belonged to a later future (a branch edits its own present only)
  t.sets = t.sets.filter(s => s.fromT <= forkT + 1e-9);
  return etuClean(t);
}
/** One-line summary of a side set. */
export function etuSummary(ss, side) {
  if (!ss) return 'default doctrine';
  const S = etStrengths(side, ss.priorities), top = Object.keys(S)[0], n = ss.rules.filter(r => r.on).length, e = Object.keys(ss.doctrine || {}).length;
  const parts = [];
  if (top) parts.push(`${etObjLabel(side, top).toLowerCase()} first`);
  if (n) parts.push(`${n} rule${n > 1 ? 's' : ''}`);
  if (e) parts.push(`${e} doctrine change${e > 1 ? 's' : ''}`);
  return parts.length ? parts.join(', ') : 'default doctrine';
}
// ---- library (this browser's storage; starters are built in and read-only) ----
/** Read the library: [{ name, side, set, savedT }] (invalid entries dropped). */
export function etuLibLoad(storage) {
  let raw = null; try { raw = storage ? JSON.parse(storage.getItem(ETU_LIB_KEY) || '[]') : null; } catch (e) { raw = null; }
  return etuLibClean(raw);
}
export function etuLibClean(raw) {
  const out = [];
  for (const e of Array.isArray(raw) ? raw.slice(0, ETU_LIB_MAX) : []) {
    if (!e || typeof e !== 'object' || (e.side !== 'blue' && e.side !== 'red') || typeof e.name !== 'string' || !e.name.trim()) continue;
    out.push({ name: e.name.trim().slice(0, 48), side: e.side, set: etCleanSide(e.side, e.set, null), savedT: typeof e.savedT === 'string' ? e.savedT.slice(0, 32) : '' });
  }
  return out;
}
/** Write the library; returns false when this machine keeps nothing. */
export function etuLibSave(storage, lib) { try { if (!storage) return false; storage.setItem(ETU_LIB_KEY, JSON.stringify(etuLibClean(lib))); return true; } catch (e) { return false; } }
/** Add or replace (same name and side) an entry. */
export function etuLibPut(lib, name, side, set, savedT = '') {
  const n = String(name || '').trim().slice(0, 48); if (!n) return lib;
  const rest = lib.filter(e => !(e.name === n && e.side === side));
  return [{ name: n, side, set: etCleanSide(side, set, null), savedT }, ...rest].slice(0, ETU_LIB_MAX);
}
/** Library file (export / import): { format: 'sonar-tda-tactics', version: 1, entries }. */
export const etuLibFile = lib => JSON.stringify({ format: 'sonar-tda-tactics', version: 1, entries: etuLibClean(lib) }, null, 1);
export function etuLibParse(text) {
  let o = null; try { o = JSON.parse(text); } catch (e) { return { entries: [], error: 'not a JSON file' }; }
  if (!o || o.format !== 'sonar-tda-tactics' || !Array.isArray(o.entries)) return { entries: [], error: 'not a Sonar TDA tactics library file' };
  return { entries: etuLibClean(o.entries), error: '' };
}

// ---------------- panel ----------------
const ETU_CSS = `#engTac{font-size:12px}#engTac h4{font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent);margin:10px 0 4px}
#engTac .etSide{display:flex;gap:4px;align-items:center;margin-bottom:4px}#engTac .etSide button[aria-pressed=true]{background:var(--c1);color:var(--bg);border-color:var(--c1)}
#engTac button{background:transparent;border:1px solid var(--line);border-radius:5px;color:var(--fg2);font-size:11px;padding:2px 7px;cursor:pointer}#engTac button:disabled{opacity:.45;cursor:default}
#engTac .etWhere{color:var(--muted);font-size:11px;margin:2px 0 6px;line-height:1.35}#engTac ol{margin:0;padding:0;list-style:none}
#engTac .etPr li{display:flex;gap:6px;align-items:center;padding:2px 0;border-top:1px solid var(--line)}#engTac .etPr li span{flex:1}#engTac .etPr li.top span{font-weight:600}
#engTac .etDial{font-size:11px;color:var(--fg2);margin:3px 0 0 0;line-height:1.4}#engTac .etDial li{padding:0}
#engTac .etRu>li{padding:4px 0;border-top:1px solid var(--line)}#engTac .etRu .etRl{display:flex;gap:6px;align-items:flex-start}#engTac .etRu .etRl span{flex:1;line-height:1.35}#engTac .etRu li.off span{color:var(--muted);text-decoration:line-through}
#engTac .etRu .etBt{display:flex;gap:3px;flex:none}#engTac .etWarn{background:var(--warnbg);border-radius:4px;padding:2px 6px;margin:3px 0 0 22px;font-size:11px}
#engTac .etForm{display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;background:var(--panel2);border:1px solid var(--line);border-left:3px solid var(--c1);border-radius:6px;padding:6px 8px;margin:6px 0}
#engTac .etForm input,#engTac .etForm select{font-size:11px;padding:1px 3px;min-width:0;max-width:100%;box-sizing:border-box}#engTac .etForm .etRow{display:flex;flex-wrap:wrap;gap:4px;align-items:center}#engTac .etForm .etRow input[type=number]{width:62px}
#engTac .etForm .etFull{grid-column:1/-1;display:flex;gap:6px;justify-content:flex-end}#engTac .etForm .etPrev{grid-column:1/-1;color:var(--fg2);font-style:italic;line-height:1.35}
#engTac details{margin-top:8px}#engTac summary{cursor:pointer;font:600 11px var(--display);letter-spacing:.1em;text-transform:uppercase;color:var(--accent)}
#engTac .etBi{padding:4px 0;border-top:1px solid var(--line);line-height:1.6}#engTac .etBi b{display:block;font-size:11px}#engTac .etBi input[type=number]{width:52px;font-size:11px;padding:0 2px}#engTac .etBi select{font-size:11px}#engTac .etBi .chg{outline:2px solid var(--c1);outline-offset:0}
#engTac .etLib{display:flex;flex-wrap:wrap;gap:4px;align-items:center}#engTac .etLib select{font-size:11px;max-width:100%}#engTac .etLib input[type=text]{font-size:11px;width:130px}#engTac .etNote{color:var(--muted);font-size:11px;margin-top:3px;line-height:1.35}
#engTac .etMsg{margin:4px 0;font-weight:600}`;

/**
 * Mount the Tactics panel in el. ctx = {
 *   get() -> the active branch's tactics value or null,  set(value) -> store it and recompute the run,
 *   scenario() -> validated engagement scenario or null (unit names, HVU),  forkT() -> active branch fork time (s),  branchId() -> 'A'..,
 *   fired() -> { blue, red } tactic actions in the shown run or null,  storage() -> localStorage or null,  save(name, data, mime),  clock(t) -> 'T+1:20' }.
 * Returns { render }.
 */
export function etuMount(el, ctx) {
  if (typeof document !== 'undefined' && !document.getElementById('engTacCss')) { const st = document.createElement('style'); st.id = 'engTacCss'; st.textContent = ETU_CSS; document.head.appendChild(st); }
  const U = { side: 'blue', edit: null, form: null, msg: '', libSel: '', libName: '', biOpen: false };
  const side = () => etuSideAt(ctx.get(), ctx.forkT(), U.side);
  const apply = fn => { ctx.set(etuEdit(ctx.get(), ctx.forkT(), U.side, fn)); };
  const S = () => ctx.scenario();
  const unitName = id => { const s = S(), p = s && s.platforms.find(q => q.id === id); return p ? p.name : id; };
  const lib = () => etuLibLoad(ctx.storage());
  const say = m => { U.msg = m; };
  const numIn = (f, v, lo, hi, step = 1, w = '') => `<input type="number" data-f="${f}" value="${+(+v).toFixed(2)}" min="${lo}" max="${hi}" step="${step}"${w ? ` style="width:${w}"` : ''}>`;
  const sel = (f, opts, v) => `<select data-f="${f}">${opts.map(([k, l]) => `<option value="${etuEsc(k)}"${String(k) === String(v) ? ' selected' : ''}>${etuEsc(l)}</option>`).join('')}</select>`;
  function newRule() { const sd = U.side; return { name: '', on: true, when: { ev: ET_EVENTS[sd][0][0], atMin: 30 }, if: [], units: 'auto', n: 1, then: { act: ET_ACTIONS[sd][0][0] }, holdMin: 20 }; }
  function formHtml() {
    const sd = U.side, F = U.form, s = S(), A = ET_ACTIONS[sd].find(a => a[0] === F.then.act) || ET_ACTIONS[sd][0];
    const conds = [['', '(none)'], ...ET_CONDS[sd]];
    const condRow = (c, i) => {
      const k = c ? c.k : '';
      let v = '';
      if (k === 'rangeHvu' || k === 'rangeTarget' || k === 'icptRange') v = sel(`c${i}op`, [['<', 'within'], ['>', 'beyond']], c.op || '<') + numIn(`c${i}v`, c.v ?? 10, 0, 200, 1) + ' kyd';
      else if (k === 'sector') v = numIn(`c${i}from`, c.from ?? 315, 0, 360, 5) + '° to ' + numIn(`c${i}to`, c.to ?? 45, 0, 360, 5) + '°';
      else if (k === 'cls') v = sel(`c${i}v`, ET_CLS.map(q => [q, ES_CLASS_LABEL[q]]), c.v || 'probable');
      else if (k === 'sensors' || k === 'weapons') v = numIn(`c${i}v`, c.v ?? (k === 'sensors' ? 2 : 1), 1, 10);
      else if (k === 'sau' || k === 'damaged') v = sel(`c${i}v`, [['true', 'yes'], ['false', 'no']], String(c.v !== false));
      return `<label>${i ? 'and' : 'If'}</label><div class="etRow">${sel(`c${i}k`, conds, k)}${v}</div>`;
    };
    const ifs = F.if.slice(0, 3); const rows = ifs.map((c, i) => condRow(c, i)).join('') + (ifs.length < 3 ? condRow(null, ifs.length) : '');
    const own = s ? s.platforms.filter(p => p.side === sd && (sd === 'red' || p.kind === 'surface' || p.kind === 'helicopter')) : [];
    const unitsRow = sd === 'red' ? '' : `<label>Units</label><div class="etRow">${sel('units', [['auto', 'nearest suitable'], ['all', 'all suitable'], ...own.map(p => [p.id, p.name])], F.units)}${F.units === 'auto' ? ` how many ${numIn('n', F.n || 1, 1, 4)}` : ''}</div>`;
    const params = Object.entries(A[3]).map(([k, [lo, hi, d, u]]) => `${etuEsc(u)} ${numIn('p_' + k, F.then[k] ?? d, lo, hi, u === 'nm' ? 0.5 : 1)}`).join(' ');
    const holdOk = ['move', 'sonar', 'depth', 'speed'].includes(A[2]) || A[0] === 'holdStation';
    const clean = etCleanRule(sd, F, null);
    return `<div class="etForm" role="group" aria-label="${U.edit === 'new' ? 'New rule' : 'Edit rule'}">
<label>Name</label><input type="text" data-f="name" value="${etuEsc(F.name)}" maxlength="48" placeholder="${etuEsc(A[1])}">
<label>When</label><div class="etRow">${sel('ev', ET_EVENTS[sd], F.when.ev)}${F.when.ev === 'time' ? ` at T+ ${numIn('atMin', F.when.atMin ?? 30, 0, 1440, 5)} min` : ''}</div>
${rows}${unitsRow}
<label>Then</label><div class="etRow">${sel('act', ET_ACTIONS[sd].map(a => [a[0], a[1]]), A[0])}${params}</div>
${holdOk ? `<label>For</label><div class="etRow">${numIn('holdMin', F.holdMin ?? A[4] ?? 20, 1, 240)} min</div>` : ''}
<div class="etPrev">${clean ? etuEsc(etDescribe(sd, clean, unitName)) : ''}</div>
<div class="etFull"><button type="button" data-a="fcancel">Cancel</button><button type="button" data-a="fsave">${U.edit === 'new' ? 'Add rule' : 'Save rule'}</button></div></div>`;
  }
  function render() {
    if (U.rendering) return;
    /* keep what is typed in an open rule form across re-renders (e.g. when a recomputed run finishes) */
    if (U.form && el.querySelector('.etForm')) readForm();
    const sd = U.side, ss = side(), tac = ctx.get(), fT = ctx.forkT(), br = ctx.branchId(), s = S();
    const base = s ? s.doctrine[sd] : (sd === 'blue' ? ENG_BLUE_DOCTRINE : ENG_RED_DOCTRINE);
    const conf = etConflicts(sd, ss, s), fired = ctx.fired();
    const where = fT > 0 ? `Branch ${br}: these apply from its fork at ${ctx.clock(fT)}; before that the run is its parent's.` : br !== 'A' ? `Branch ${br} (from T+0).` : 'Applies from T+0. Fork a branch (Your orders) to compare rule sets over 20 seeds.';
    const dials = etDialWords(sd, ss.priorities, base);
    const prio = ss.priorities.map((k, i) => `<li class="${i === 0 ? 'top' : ''}"><b>${i + 1}</b><span>${etuEsc(etObjLabel(sd, k))}</span><button type="button" data-pu="${i}" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" data-pd="${i}" aria-label="Move down"${i === ss.priorities.length - 1 ? ' disabled' : ''}>↓</button></li>`).join('');
    const rules = ss.rules.map((r, i) => {
      const w = conf.filter(c => c.i === i).map(c => `<div class="etWarn">⚠ ${etuEsc(c.text)}</div>`).join('');
      if (U.edit === i) return `<li>${formHtml()}</li>`;
      return `<li class="${r.on ? '' : 'off'}"><div class="etRl"><input type="checkbox" data-ron="${i}"${r.on ? ' checked' : ''} aria-label="Rule ${i + 1} on"><span><b>${i + 1}. ${etuEsc(r.name)}</b><br>${etuEsc(etDescribe(sd, r, unitName))}</span><span class="etBt"><button type="button" data-ru="${i}" aria-label="Move rule up"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" data-rd="${i}" aria-label="Move rule down"${i === ss.rules.length - 1 ? ' disabled' : ''}>↓</button><button type="button" data-re="${i}">Edit</button><button type="button" data-rx="${i}" aria-label="Delete rule ${i + 1}">✕</button></span></div>${w}</li>`;
    }).join('');
    const bi = ET_BUILTIN[sd].map(b => {
      let txt = etuEsc(b.text);
      for (const q of b.params) {
        const cur = etuGetP(ss.doctrine && q.p in ss.doctrine ? { v: ss.doctrine[q.p] } : { v: undefined }, 'v'), eff = cur !== undefined ? cur : etuGetP(base, q.p), chg = cur !== undefined ? ' chg' : '';
        const def = etuGetP(base, q.p), tip = `Default ${q.u === 'yes' ? (def ? 'on' : 'off') : q.u === 'cls' ? ES_CLASS_LABEL[def] : +etToDisplay(q, def).toFixed(1)}`;
        let inp;
        if (q.u === 'yes') inp = `(<label><input type="checkbox" data-bp="${q.p}" class="${chg}"${eff ? ' checked' : ''} title="${tip}"> on</label>)`;
        else if (q.u === 'cls') inp = `<select data-bp="${q.p}" class="${chg}" title="${tip}">${ET_CLS.map(c => `<option value="${c}"${c === eff ? ' selected' : ''}>${ES_CLASS_LABEL[c]}</option>`).join('')}</select>`;
        else inp = `<input type="number" data-bp="${q.p}" class="${chg}" value="${+etToDisplay(q, eff).toFixed(q.u === 'kyd' || q.u === 'min' ? 1 : 0)}" min="${q.lo}" max="${q.hi}" step="${q.u === 'kyd' ? 0.1 : 1}" title="${tip}">${q.u === 'n' ? '' : ' ' + (q.u === 'deg' ? '°' : q.u)}`;
        txt = txt.replace(etuEsc(`{${q.p}}`), inp);
      }
      return `<div class="etBi"><b>${etuEsc(b.name)}</b>${txt}</div>`;
    }).join('');
    const L = lib(), opts = [['', 'Choose a rule set…'], ...ET_STARTERS.filter(x => x.side === sd).map(x => ['s:' + x.id, `${x.name} (starter)`]), ...L.filter(e => e.side === sd).map(e => ['u:' + e.name, e.name])];
    const pick = U.libSel.startsWith('s:') ? ET_STARTERS.find(x => 's:' + x.id === U.libSel) : null, pickU = U.libSel.startsWith('u:') ? L.find(e => e.side === sd && 'u:' + e.name === U.libSel) : null;
    const nEdits = Object.keys(ss.doctrine || {}).length;
    /* replacing a focused input makes the browser fire its change (blur) while innerHTML is being set: ignore events meanwhile */
    U.rendering = true;
    try { el.innerHTML = `<div id="engTac">
<div class="etSide" role="group" aria-label="Side"><button type="button" data-side="blue" aria-pressed="${sd === 'blue'}">Blue tactics</button><button type="button" data-side="red" aria-pressed="${sd === 'red'}">Red tactics</button></div>
<div class="etWhere">${etuEsc(where)} Your rules sit on top of the default doctrine; anything they do not cover is left to it.${fired ? ` In the run shown: ${fired.blue} blue and ${fired.red} red tactic actions.` : ''}</div>
${U.msg ? `<div class="etMsg" role="status">${etuEsc(U.msg)}</div>` : ''}
<h4>Priorities</h4><ol class="etPr" aria-label="Objective priorities, most important first">${prio}</ol>
<div class="etNote">${sd === 'blue' ? 'Objectives above Protect the HVU' : 'Objectives above Sink the HVU'} move doctrine's dials (fully when first); below it they change nothing.</div>
${dials.length ? `<ul class="etDial" aria-label="Dials this ranking sets">${dials.map(d => `<li>${etuEsc(d.text)}</li>`).join('')}</ul>` : '<div class="etNote">This ranking keeps the default dials.</div>'}
<h4>Your rules <span class="etNote" style="text-transform:none;letter-spacing:0;font-weight:400">checked in order every step; an earlier rule wins</span></h4>
<ol class="etRu" aria-label="Your rules">${rules || '<li class="etNote">No rules yet: the default doctrine runs this side.</li>'}</ol>
${U.edit === 'new' ? formHtml() : `<button type="button" data-a="radd"${ss.rules.length >= ET_MAX_RULES ? ' disabled' : ''}>+ Add rule</button>`}
<details${nEdits || U.biOpen ? ' open' : ''}><summary>Default doctrine as built-in rules${nEdits ? ` (${nEdits} changed)` : ''}</summary>
<div class="etNote">Read how each side behaves when no rule of yours applies; change a number to edit it (outlined = changed${dials.length ? '; priority dials are applied first, your numbers win' : ''}).${nEdits ? ' <button type="button" data-a="breset">Reset all to default</button>' : ''}</div>${bi}</details>
<h4>Library</h4><div class="etLib">${sel('lib', opts, U.libSel)}<button type="button" data-a="lload"${U.libSel ? '' : ' disabled'}>Copy into this scenario</button>${pickU ? '<button type="button" data-a="ldel">Delete</button>' : ''}</div>
${pick ? `<div class="etNote">${etuEsc(pick.note)}</div>` : ''}
<div class="etLib" style="margin-top:4px"><input type="text" data-f="libName" value="${etuEsc(U.libName)}" placeholder="Name" maxlength="48" aria-label="Name for the rule set"><button type="button" data-a="lsave">Save ${sd} tactics to library</button><button type="button" data-a="lexp"${L.length ? '' : ' disabled'}>Export library</button><label><button type="button" data-a="limp">Import…</button><input type="file" accept=".json,application/json" data-f="limpf" hidden></label></div>
<div class="etNote">The library is kept in this browser. A set copied in is saved with the scenario file; later library changes do not alter it.</div>
</div>`; } finally { U.rendering = false; }
  }
  function readForm() {
    const F = U.form, q = f => el.querySelector(`[data-f="${f}"]`), num = (f, d) => { const e = q(f); return e && e.value !== '' && Number.isFinite(+e.value) ? +e.value : d; };
    if (!F) return;
    if (q('name')) F.name = q('name').value;
    if (q('ev')) F.when = { ev: q('ev').value, atMin: num('atMin', F.when.atMin ?? 30) };
    const ifs = [];
    for (let i = 0; i < 3; i++) {
      const k = q(`c${i}k`) ? q(`c${i}k`).value : ''; if (!k) continue;
      const prev = F.if[i] && F.if[i].k === k ? F.if[i] : {};
      const c = { k };
      if (k === 'rangeHvu' || k === 'rangeTarget' || k === 'icptRange') { c.op = q(`c${i}op`) ? q(`c${i}op`).value : (prev.op || '<'); c.v = num(`c${i}v`, prev.v ?? 10); }
      else if (k === 'sector') { c.from = num(`c${i}from`, prev.from ?? 315); c.to = num(`c${i}to`, prev.to ?? 45); }
      else if (k === 'cls') c.v = q(`c${i}v`) ? q(`c${i}v`).value : (prev.v || 'probable');
      else if (k === 'sensors' || k === 'weapons') c.v = num(`c${i}v`, prev.v ?? (k === 'sensors' ? 2 : 1));
      else c.v = q(`c${i}v`) ? q(`c${i}v`).value !== 'false' : true;
      ifs.push(c);
    }
    F.if = ifs;
    if (q('units')) F.units = q('units').value;
    F.n = num('n', F.n || 1);
    const act = q('act') ? q('act').value : F.then.act, A = ET_ACTIONS[U.side].find(a => a[0] === act);
    const then = { act };
    if (A) for (const [k, s] of Object.entries(A[3])) then[k] = act === F.then.act ? num('p_' + k, F.then[k] ?? s[2]) : s[2];
    if (A && act !== F.then.act) F.holdMin = A[4] || 20; else F.holdMin = num('holdMin', F.holdMin ?? 20);
    F.then = then;
  }
  function onClick(e) {
    const b = e.target.closest('button'); if (U.rendering || !b || !el.contains(b)) return;
    const d = b.dataset; U.msg = '';
    if (d.side) { U.side = d.side; U.edit = null; U.form = null; U.libSel = ''; render(); return; }
    if (d.pu !== undefined || d.pd !== undefined) { const i = +(d.pu ?? d.pd), j = d.pu !== undefined ? i - 1 : i + 1; apply(s => { const P = s.priorities; [P[i], P[j]] = [P[j], P[i]]; return s; }); render(); return; }
    if (d.ru !== undefined || d.rd !== undefined) { const i = +(d.ru ?? d.rd), j = d.ru !== undefined ? i - 1 : i + 1; apply(s => { const R = s.rules; [R[i], R[j]] = [R[j], R[i]]; return s; }); render(); return; }
    if (d.rx !== undefined) { const i = +d.rx; apply(s => { s.rules.splice(i, 1); return s; }); U.edit = null; render(); return; }
    if (d.re !== undefined) { U.edit = +d.re; U.form = etuCopy(side().rules[+d.re]); render(); return; }
    if (d.a === 'radd') { U.edit = 'new'; U.form = newRule(); render(); return; }
    if (d.a === 'fcancel') { U.edit = null; U.form = null; render(); return; }
    if (d.a === 'fsave') {
      readForm(); const c = etCleanRule(U.side, U.form, null); if (!c) { say('That rule is not complete.'); render(); return; }
      const at = U.edit; apply(s => { if (at === 'new') s.rules.push(c); else s.rules[at] = c; return s; }); U.edit = null; U.form = null; say(at === 'new' ? 'Rule added; the run is recomputed.' : 'Rule saved; the run is recomputed.'); render(); return;
    }
    if (d.a === 'breset') { apply(s => { s.doctrine = {}; return s; }); render(); return; }
    if (d.a === 'lload') {
      const L = lib(), st = U.libSel.startsWith('s:') ? ET_STARTERS.find(x => 's:' + x.id === U.libSel) : null, ue = U.libSel.startsWith('u:') ? L.find(e => e.side === U.side && 'u:' + e.name === U.libSel) : null, set = st ? st.set : ue ? ue.set : null;
      if (!set) return;
      apply(() => etCleanSide(U.side, etuCopy(set), null)); U.edit = null; say(`Copied "${st ? st.name : ue.name}" into this scenario's ${U.side} tactics.`); render(); return;
    }
    if (d.a === 'ldel') { const L = lib().filter(e => !(e.side === U.side && 'u:' + e.name === U.libSel)); etuLibSave(ctx.storage(), L); U.libSel = ''; say('Deleted from the library.'); render(); return; }
    if (d.a === 'lsave') {
      const nm = (el.querySelector('[data-f="libName"]') || {}).value || U.libName; if (!String(nm).trim()) { say('Give the rule set a name first.'); render(); return; }
      const ok = etuLibSave(ctx.storage(), etuLibPut(lib(), nm, U.side, side(), new Date().toISOString().slice(0, 10)));
      U.libName = ''; U.libSel = 'u:' + String(nm).trim().slice(0, 48); say(ok ? `Saved "${String(nm).trim()}" to the library.` : 'This browser keeps nothing: export the library to keep it.'); render(); return;
    }
    if (d.a === 'lexp') { ctx.save('sonar-tda-tactics.json', etuLibFile(lib()), 'application/json'); return; }
    if (d.a === 'limp') { const f = el.querySelector('[data-f="limpf"]'); if (f) f.click(); }
  }
  function onChange(e) {
    const t = e.target; if (U.rendering || !el.contains(t)) return;
    if (t.dataset.ron !== undefined) { const i = +t.dataset.ron, on = t.checked; apply(s => { s.rules[i].on = on; return s; }); render(); return; }
    if (t.dataset.bp) {
      const p = t.dataset.bp, q = ET_BUILTIN[U.side].flatMap(b => b.params).find(x => x.p === p); if (!q) return;
      const v = q.u === 'yes' ? t.checked : q.u === 'cls' ? t.value : etFromDisplay(q, +t.value);
      if (q.u !== 'yes' && q.u !== 'cls' && !Number.isFinite(v)) return;
      const s0 = S(), def = etuGetP(s0 ? s0.doctrine[U.side] : (U.side === 'blue' ? ENG_BLUE_DOCTRINE : ENG_RED_DOCTRINE), p);
      apply(s => { if ((typeof v === 'number' && Math.abs(v - def) < 1e-6) || v === def) delete s.doctrine[p]; else s.doctrine[p] = v; return s; }); render(); return;
    }
    if (t.dataset.f === 'lib') { U.libSel = t.value; render(); return; }
    if (t.dataset.f === 'libName') { U.libName = t.value; return; }
    if (t.dataset.f === 'limpf') {
      const file = t.files && t.files[0]; if (!file) return;
      file.text().then(txt => { const r = etuLibParse(txt); if (r.error) { say(`Import failed: ${r.error}.`); render(); return; } let L = lib(); for (const en of r.entries) L = etuLibPut(L, en.name, en.side, en.set, en.savedT); const ok = etuLibSave(ctx.storage(), L); say(ok ? `Imported ${r.entries.length} rule set${r.entries.length === 1 ? '' : 's'}.` : 'This browser keeps nothing: the import could not be stored.'); render(); });
      return;
    }
    if (U.form && t.dataset.f) { readForm(); render(); const f = el.querySelector(`[data-f="${t.dataset.f}"]`); if (f && f.focus) f.focus(); }
  }
  el.addEventListener('toggle', e => { if (e.target && e.target.tagName === 'DETAILS') U.biOpen = e.target.open; }, true);
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  render();
  return { render, ui: U };
}
