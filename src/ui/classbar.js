// Classification bar (v62): a thin full-width marking bar at the very top of the window (optionally also at the bottom), on every screen, the
// splash, dialogs and the guide, and on every export (pictures top and bottom, HTML briefs, Markdown, scenario JSON metadata).
// The text and colour are free: the presets are neutral colours only, never classification names. Stored in this browser (localStorage, guarded)
// and in the scenario file (optional 'classification' section, no version change), so the marking travels with the material.
// Pure helpers (clsbClean, clsbTextColor, clsbLoad, clsbSave, clsbHtmlStamp, clsbTextStamp) run in Node; the rest needs a DOM.
export const CLSB_KEY = 'sonarTDA.classBar';
export const CLSB_DEFAULT = { text: 'CLASSIFICATION NOT SET', color: '#6b7280', bottom: false };
export const CLSB_SWATCHES = [['#6b7280', 'Grey'], ['#1f7a3a', 'Green'], ['#1f4fa8', 'Blue'], ['#c98a00', 'Amber'], ['#b3261e', 'Red'], ['#6a3fb5', 'Purple'], ['#111111', 'Black'], ['#f2f2f2', 'White']];
export const CLSB_H = 20;

export function clsbClean(o) {
  const s = o && typeof o === 'object' ? o : {};
  const text = typeof s.text === 'string' ? s.text.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 120) : CLSB_DEFAULT.text;
  const color = typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color.toLowerCase() : CLSB_DEFAULT.color;
  return { text: text || CLSB_DEFAULT.text, color, bottom: typeof s.bottom === 'boolean' ? s.bottom : CLSB_DEFAULT.bottom };
}
// Black or white text, whichever has the higher WCAG contrast ratio against the background.
export function clsbTextColor(hex) {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex : CLSB_DEFAULT.color;
  const ch = i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}
export function clsbLoad(storage) {
  try { const t = storage && storage.getItem(CLSB_KEY); return t ? clsbClean(JSON.parse(t)) : { ...CLSB_DEFAULT }; } catch (e) { return { ...CLSB_DEFAULT }; }
}
export function clsbSave(storage, o) {
  try { storage.setItem(CLSB_KEY, JSON.stringify(clsbClean(o))); return true; } catch (e) { return false; }
}
const clsbEsc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clsbDiv = c => `<div class="clsbStamp" style="background:${c.color};color:${clsbTextColor(c.color)};font:700 12px/20px system-ui,sans-serif;letter-spacing:.08em;text-align:center;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact">${clsbEsc(c.text)}</div>`;
// An exported HTML document with the marking at the top and the bottom of the body (always both: the material may be printed or forwarded).
export function clsbHtmlStamp(html, o) {
  const c = clsbClean(o), s = String(html);
  if (s.includes('class="clsbStamp"')) return s;
  const top = /<body[^>]*>/i.test(s) ? s.replace(/<body[^>]*>/i, m => m + clsbDiv(c)) : clsbDiv(c) + s;
  return /<\/body>/i.test(top) ? top.replace(/<\/body>/i, clsbDiv(c) + '</body>') : top + clsbDiv(c);
}
export const clsbTextStamp = (text, o) => { const t = clsbClean(o).text; return `${t}\n\n${String(text)}\n\n${t}\n`; };

// A copy of a canvas with the bar drawn above and below it (CLSB_H css px at the canvas's own scale).
export function clsbStampCanvas(src, o, scale = 1) {
  const c = clsbClean(o), h = Math.round(CLSB_H * scale), out = document.createElement('canvas');
  out.width = src.width; out.height = src.height + 2 * h;
  /* v64: o.textColor (optional) overrides the text colour, e.g. black or white chosen for reading under red light on print-safe exports */
  const g = out.getContext('2d'), tc = o && /^#[0-9a-f]{6}$/i.test(o.textColor || '') ? o.textColor : clsbTextColor(c.color);
  g.drawImage(src, 0, h);
  for (const y of [0, out.height - h]) {
    g.fillStyle = c.color; g.fillRect(0, y, out.width, h);
    g.fillStyle = tc; g.font = `700 ${Math.round(12 * scale)}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(c.text.toUpperCase(), out.width / 2, y + h / 2 + 0.5, out.width - 8);
  }
  return out;
}
// Stamp a generated file just before it is saved (ui/save.js saveSetStamp): PNG pictures, HTML and Markdown/text. JSON is marked by the scenario itself.
export async function clsbStampFile(filename, data, mime, o) {
  const m = String(mime || '');
  if (/^image\/png/.test(m) && typeof Blob !== 'undefined' && data instanceof Blob) {
    const bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(data); });
    const cv = document.createElement('canvas'); cv.width = bmp.naturalWidth; cv.height = bmp.naturalHeight; cv.getContext('2d').drawImage(bmp, 0, 0); URL.revokeObjectURL(bmp.src);
    const out = clsbStampCanvas(cv, o, Math.max(1, cv.width / 1200));
    return await new Promise(res => out.toBlob(b => res(b || data), 'image/png'));
  }
  if (/html/.test(m)) return clsbHtmlStamp(typeof data === 'string' ? data : await data.text(), o);
  if (/csv/.test(m) || /\.csv$/i.test(filename)) { const t = clsbClean(o).text.replace(/[\r\n]+/g, ' '), d = typeof data === 'string' ? data : await data.text(); return `# ${t}\n${d}${d.endsWith('\n') ? '' : '\n'}# ${t}\n`; }   /* v68: CSV (field log): a comment line top and bottom */
  if (/markdown|text\/plain/.test(m) || /\.md$/i.test(filename)) return clsbTextStamp(typeof data === 'string' ? data : await data.text(), o);
  return data;
}

const CLSB_CSS = `
:root { --clsb-h: ${CLSB_H}px; }
body.clsbOn { padding-top: calc(12px + var(--clsb-h)); } body.clsbOn.clsbBottom { padding-bottom: calc(24px + var(--clsb-h)); }
.clsbBar { position:fixed; left:0; right:0; width:100%; height:var(--clsb-h); margin:0; padding:0 8px; border:0; inset:auto 0 auto 0; display:flex; align-items:center; justify-content:center;
  font:700 12px/1 var(--body, system-ui, sans-serif); letter-spacing:.08em; text-transform:uppercase; z-index:2147483000; cursor:pointer; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; box-shadow:0 1px 0 rgba(0,0,0,.25);
  -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.clsbBar:popover-open { inset:auto 0 auto 0; }
#clsBarTop { top:0; } #clsBarBot { bottom:0; top:auto; }
.clsbInDlg { position:sticky; top:0; z-index:5; height:var(--clsb-h); margin:-1px -1px 8px; display:flex; align-items:center; justify-content:center; font:700 12px/1 var(--body, system-ui, sans-serif); letter-spacing:.08em; text-transform:uppercase; white-space:nowrap; overflow:hidden; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
.clsbBar[hidden] { display:none; }
#clsPop { position:fixed; top:calc(var(--clsb-h) + 6px); left:50%; transform:translateX(-50%); z-index:2147483001; width:min(360px, calc(100vw - 24px)); background:var(--panel); color:var(--fg);
  border:1px solid var(--line); border-radius:10px; padding:12px 14px; box-shadow:0 10px 32px rgba(0,0,0,.35); display:flex; flex-direction:column; gap:9px; font:13px var(--body, system-ui, sans-serif); margin:0; inset:calc(var(--clsb-h) + 6px) auto auto 50%; }
#clsPop[hidden] { display:none; } #clsPop h4 { margin:0; font:600 14px var(--display, sans-serif); letter-spacing:.06em; text-transform:uppercase; }
#clsPop .clsSw { display:flex; flex-wrap:wrap; gap:6px; } #clsPop .clsSw button { width:28px; height:24px; padding:0; border-radius:5px; border:2px solid var(--line); }
#clsPop .clsSw button[aria-pressed="true"] { outline:2px solid var(--accent); outline-offset:1px; }
#clsPop label { display:flex; gap:8px; align-items:center; font-size:12px; color:var(--fg2); } #clsPop input[type=color] { width:44px; height:26px; padding:0; border:1px solid var(--line); background:none; }
#clsPop .clsRow { display:flex; gap:8px; justify-content:flex-end; }
@media print { body.clsbOn { padding-top: var(--clsb-h); } .clsbBar { position:fixed; display:flex !important; } #clsPop { display:none !important; } }
`;

// Mount the bar(s) and the settings popover. ctx: { get() -> current setting, set(o) -> store it (state + localStorage) }.
export function createClassBar(ctx) {
  if (!document.getElementById('clsbStyle')) { const st = document.createElement('style'); st.id = 'clsbStyle'; st.textContent = CLSB_CSS; document.head.appendChild(st); }
  const mk = id => { const b = document.createElement('div'); b.id = id; b.className = 'clsbBar'; b.setAttribute('role', 'button'); b.tabIndex = 0; b.title = 'Classification bar: click to change the text or colour'; try { b.setAttribute('popover', 'manual'); } catch (e) { /* older browsers */ } document.body.appendChild(b); return b; };
  const top = mk('clsBarTop'), bot = mk('clsBarBot');
  const pop = document.createElement('div'); pop.id = 'clsPop'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Classification bar settings');
  pop.innerHTML = `<h4>Classification bar</h4>
    <label for="clsText" style="flex-direction:column;align-items:stretch;gap:3px">Text <input type="text" id="clsText" maxlength="120" spellcheck="false"></label>
    <div><div class="hint" style="margin-bottom:4px">Background (the text colour follows for contrast)</div><div class="clsSw" id="clsSw">${CLSB_SWATCHES.map(([c, n]) => `<button type="button" data-c="${c}" title="${n}" aria-label="${n}" style="background:${c}"></button>`).join('')}</div></div>
    <label>Custom colour <input type="color" id="clsColor"></label>
    <label><input type="checkbox" id="clsBottom"> Also show it at the bottom of the window</label>
    <div class="hint">Saved in this browser and in scenario files; printed and added to every exported picture and brief (top and bottom).</div>
    <div class="clsRow"><button type="button" id="clsReset">Default</button><button type="button" id="clsClose">Close</button></div>`;
  document.body.appendChild(pop);
  const usePop = typeof top.showPopover === 'function';
  // v68: browsers without the Popover API (Chromium < 114, older Edge on locked-down machines) cannot lift the bar above a modal dialog's top layer, so
  // a copy of the bar is put at the top of every open dialog instead (removed when it closes).
  const inDialogs = () => { const c = clsbClean(ctx.get()), tc = clsbTextColor(c.color);
    document.querySelectorAll('dialog').forEach(d => { let x = d.querySelector(':scope > .clsbInDlg');
      if (d.open) { if (!x) { x = document.createElement('div'); x.className = 'clsbInDlg'; d.insertBefore(x, d.firstChild); } x.textContent = c.text; x.style.background = c.color; x.style.color = tc; } else if (x) x.remove(); }); };
  const raise = () => { if (!usePop) { inDialogs(); return; } for (const b of [top, bot]) { if (b.hidden) continue; try { if (b.matches(':popover-open')) b.hidePopover(); b.showPopover(); } catch (e) { /* not in the document */ } } };
  function sync() {
    const c = clsbClean(ctx.get()), tc = clsbTextColor(c.color);
    for (const b of [top, bot]) { b.textContent = c.text; b.style.background = c.color; b.style.color = tc; }
    bot.hidden = !c.bottom; document.body.classList.add('clsbOn'); document.body.classList.toggle('clsbBottom', !!c.bottom);
    if (document.activeElement !== pop.querySelector('#clsText')) pop.querySelector('#clsText').value = c.text;
    pop.querySelector('#clsColor').value = c.color; pop.querySelector('#clsBottom').checked = c.bottom;
    pop.querySelectorAll('#clsSw button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === c.color)));
    raise();
  }
  const change = patch => { ctx.set(clsbClean({ ...clsbClean(ctx.get()), ...patch })); sync(); };
  const open = () => { pop.hidden = false; if (usePop) { try { pop.setAttribute('popover', 'manual'); if (!pop.matches(':popover-open')) pop.showPopover(); } catch (e) { /* ignore */ } } pop.querySelector('#clsText').focus(); };
  const close = () => { pop.hidden = true; if (usePop) { try { if (pop.matches(':popover-open')) pop.hidePopover(); } catch (e) { /* ignore */ } } };
  for (const b of [top, bot]) { b.addEventListener('click', () => (pop.hidden ? open() : close())); b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }); }
  pop.querySelector('#clsText').addEventListener('input', e => change({ text: e.target.value }));
  pop.querySelector('#clsColor').addEventListener('input', e => change({ color: e.target.value }));
  pop.querySelector('#clsBottom').addEventListener('change', e => change({ bottom: e.target.checked }));
  pop.querySelector('#clsSw').addEventListener('click', e => { const b = e.target.closest('button'); if (b) change({ color: b.dataset.c }); });
  pop.querySelector('#clsReset').addEventListener('click', () => change({ ...CLSB_DEFAULT }));
  pop.querySelector('#clsClose').addEventListener('click', close);
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { close(); top.focus(); } });
  document.addEventListener('pointerdown', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== top && e.target !== bot) close(); });
  // A modal dialog (NetCDF import) or another top-layer element opened later would cover the bar: bring the bar back on top of it.
  try { new MutationObserver(() => raise()).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] }); } catch (e) { /* ignore */ }
  sync();
  return { sync, open, close, get: () => clsbClean(ctx.get()) };
}
