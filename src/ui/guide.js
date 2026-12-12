// Embedded user guide and interactive tours (2026-11-21). Content: ui/guidecontent.js; tour steps: ui/guidetours.js.
// The guide is a searchable dialog (table of contents left, all chapters in one scroll right; deep links 'chapter.section'), small "?" context-help
// buttons beside the main panels, a tour engine (spotlight + callout that drives the real UI; tours that change things snapshot the user's scenario
// and load it back however the tour ends), a one-time first-launch prompt (localStorage, wrapped), Download guide (standalone .html through
// ui/save.js saveGeneratedFile) and a print stylesheet. Created once by ui/app.js after init: createGuide({ app: window.__sonarTDA, getView }).
import { GD_CHAPTERS, GD_GLOSSARY, GD_SHORTCUTS, GD_MOUSE, GD_RAIL_HELP, GD_SPOT_HELP } from './guidecontent.js';
import { GD_TOURS } from './guidetours.js';
import { drawMilSymbol } from './milsym.js';
import { saveGeneratedFile } from './save.js';
import { serializeScenario } from './scenario.js';

const GD_STORE_KEY = 'sonarTDA.guideSeen';
const gdEsc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Article styles, shared by the in-app panel and the downloaded file (both use the app's colour tokens).
const GD_ARTICLE_CSS = `
.gdBody{font:15px/1.6 var(--body);color:var(--fg)}
.gdBody .gdTable{border-collapse:collapse;margin:8px 0;font-size:14px}.gdBody .gdTable td,.gdBody .gdTable th{border:1px solid var(--line);padding:4px 8px;vertical-align:top;text-align:left}.gdBody .gdTable td:first-child{white-space:nowrap;font-family:var(--mono)}
.gdBody h2{font:700 24px/1.15 var(--display);letter-spacing:.04em;text-transform:uppercase;color:var(--fg);margin:28px 0 6px;padding-top:8px;border-top:2px solid var(--accent)}
.gdBody .gdCh:first-child h2{margin-top:0}
.gdBody h3{font:600 17px/1.25 var(--display);letter-spacing:.05em;text-transform:uppercase;color:var(--accent);margin:18px 0 4px}
.gdBody p,.gdBody ul,.gdBody ol{max-width:76ch;margin:0 0 10px}.gdBody ul,.gdBody ol{padding-left:22px}.gdBody li{margin:0 0 5px}
.gdBody a{color:var(--accent);text-underline-offset:2px}.gdBody code{font:13px var(--mono);background:var(--panel2);border:1px solid var(--line);border-radius:4px;padding:1px 5px;overflow-wrap:anywhere}
.gdBody kbd{font:600 12px var(--mono);border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;padding:0 5px;background:var(--panel2);white-space:nowrap}
.gdBody mark{background:var(--warnbg);color:var(--fg);outline:1px solid var(--sonar);border-radius:2px}
.gdNote{border-left:3px solid var(--sonar);background:var(--warnbg);padding:6px 10px;border-radius:4px}
.gdFig{margin:10px 0 14px;max-width:520px}.gdFig svg{width:100%;height:auto;display:block;background:var(--plotbg);border:1px solid var(--line);border-radius:6px}
.gdFig figcaption{font-size:12px;color:var(--muted);margin-top:4px;line-height:1.45}.gdFig canvas,.gdFig img{display:block;background:var(--plotbg);border:1px solid var(--line);border-radius:6px;max-width:100%}
.gdAx path{stroke:var(--axis);fill:none;stroke-width:1.2}.gdAx .gdGrid{stroke:var(--grid);stroke-dasharray:3 3}
.gdC1{stroke:var(--c1);fill:none;stroke-width:2.4}.gdC2{stroke:var(--c2);fill:none;stroke-width:2;stroke-dasharray:5 4}
.gdTx text{font:8px var(--mono);fill:var(--fg2)}.gdTx .gdT2{fill:var(--c2)}
.gdFlow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0 12px}.gdFlow span{display:flex;flex-direction:column;border:1px solid var(--line);border-left:4px solid var(--accent);background:var(--panel2);border-radius:6px;padding:5px 10px;font:600 14px var(--display);letter-spacing:.05em;text-transform:uppercase}
.gdFlow small{font:12px var(--body);letter-spacing:0;text-transform:none;color:var(--muted)}.gdFlow i{font-style:normal;color:var(--muted);font-size:18px}
.gdLadder .l1{border-left-color:var(--sonar)}.gdLadder .l2{border-left-color:var(--c2)}.gdLadder .l3{border-left-color:var(--tgt)}.gdLadder .l0{border-left-color:var(--muted);border-style:dashed}
.gdTab{border-collapse:collapse;font-size:13px;margin:6px 0 12px;max-width:100%}.gdTab td,.gdTab th{border-bottom:1px solid var(--line);padding:5px 10px 5px 0;text-align:left;vertical-align:top}.gdTab th{color:var(--fg2);font-weight:600}
.gdTab td:first-child{white-space:nowrap;color:var(--fg2)}.gdKeys td:nth-child(2){font-family:var(--mono);white-space:nowrap}
dl.gdGloss{display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:6px 14px;font-size:14px;max-width:80ch}dl.gdGloss dt{font:600 14px var(--mono);color:var(--fg)}dl.gdGloss dd{margin:0;font-family:var(--body);text-align:left}dl.gdGloss dd i{color:var(--fg2)}
.gdTours{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin:8px 0 12px;max-width:760px}
.gdTours button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;padding:9px 11px;border-left:4px solid var(--accent)}.gdTours b{font:600 15px var(--display);letter-spacing:.05em;text-transform:uppercase}.gdTours span{font-size:12px;color:var(--muted)}`;
const GD_CSS = GD_ARTICLE_CSS + `
#gdBtn{font-weight:600}
@media (min-width:1000px){header #status{flex:1 1 120px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
.gdQ{display:inline-grid;place-items:center;width:20px;height:20px;padding:0;border-radius:50%;font:700 12px/1 var(--body);color:var(--muted);background:transparent;border:1px solid var(--line);flex:none;cursor:help}
.gdQ:hover,.gdQ:focus-visible{color:var(--accent);border-color:var(--accent)}
summary .gdQ{margin-left:auto;margin-right:8px;text-transform:none;letter-spacing:0}
#planTabs .gdQ,#engTabs .gdQ{margin-left:auto;align-self:center}
#gdShade{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.45)}#gdShade[hidden],#gdPanel[hidden]{display:none}
#gdPanel{position:fixed;z-index:81;inset:20px max(20px,calc((100vw - 1240px) / 2));display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 18px 60px rgba(0,0,0,.45);overflow:hidden}
.gdHead{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:10px 14px;border-bottom:1px solid var(--line);background:var(--panel2)}
.gdHead h2{margin:0;font:700 21px/1 var(--display);letter-spacing:.06em;text-transform:uppercase}.gdHead h2 span{color:var(--accent)}
.gdHead input[type=search]{flex:1 1 220px;min-width:0;max-width:420px;font:14px var(--body);padding:6px 10px;background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:6px}
.gdHead .gdCount{font:12px var(--mono);color:var(--muted);min-width:9ch}.gdHead .sp{flex:1}.gdHead button{padding:5px 10px;font-size:12px}
.gdMain{flex:1;min-height:0;display:grid;grid-template-columns:250px minmax(0,1fr)}
.gdNav{overflow:auto;border-right:1px solid var(--line);padding:10px 8px 20px;font-size:13px}
.gdNav ol{list-style:none;margin:0;padding:0}.gdNav > ol > li{margin-bottom:6px}.gdNav button{display:block;width:100%;text-align:left;background:transparent;border:0;border-radius:5px;padding:3px 8px;color:var(--fg2);font:inherit}
.gdNav button.ch{font:600 13px var(--display);letter-spacing:.06em;text-transform:uppercase;color:var(--fg)}.gdNav ol ol button{padding-left:18px;font-size:12px}
.gdNav button:hover,.gdNav button:focus-visible{background:var(--panel2);color:var(--fg)}.gdNav button[aria-current=true]{background:var(--panel2);color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
.gdNav li[hidden]{display:none}
.gdContent{overflow:auto;padding:16px 26px 60px;scroll-padding-top:10px}
.gdContent .gdSec[hidden],.gdContent .gdCh[hidden]{display:none}.gdSec:focus{outline:none}.gdSec.gdFlash h3{background:var(--warnbg);border-radius:4px}
.gdEmpty{color:var(--muted);font-size:14px;padding:20px 0}.gdTocBtn{display:none}
@media (max-width:760px){#gdPanel{inset:0;border-radius:0}.gdMain{grid-template-columns:1fr}.gdNav{display:none;border-right:0;border-bottom:1px solid var(--line);max-height:45vh}
 #gdPanel.toc .gdNav{display:block}.gdTocBtn{display:inline-block}.gdContent{padding:12px 16px 50px}.gdHead input[type=search]{order:5;flex-basis:100%;max-width:none}.gdHead h2{font-size:18px}}
#gdTourShade{position:fixed;inset:0;z-index:90;background:transparent}
#gdSpot{position:fixed;z-index:91;pointer-events:none;border-radius:8px;box-shadow:0 0 0 3px var(--accent),0 0 0 9999px rgba(0,0,0,.55);}
#gdSpot.none{left:50%!important;top:40%!important;width:0!important;height:0!important;box-shadow:0 0 0 9999px rgba(0,0,0,.55)}
#gdCall{position:fixed;z-index:92;width:min(380px,calc(100vw - 24px));background:var(--panel);color:var(--fg);border:1px solid var(--accent);border-radius:10px;padding:12px 14px 12px;box-shadow:0 12px 40px rgba(0,0,0,.5);font:14px/1.5 var(--body)}
#gdCall h2{margin:0 0 4px;font:700 18px/1.2 var(--display);letter-spacing:.05em;text-transform:uppercase;color:var(--accent)}#gdCall p{margin:0 0 10px}
#gdCall .gdStep{font:11px var(--mono);color:var(--muted);float:right;margin-top:3px}#gdCall .gdBtns{display:flex;flex-wrap:wrap;gap:6px;align-items:center}#gdCall .gdBtns .sp{flex:1}
#gdCall .gdNext{background:var(--accent);color:var(--bg);border-color:var(--accent);font-weight:600;min-width:84px}#gdCall .gdWork{font-size:12px;color:var(--sonar)}
#gdCall kbd{font:600 11px var(--mono);border:1px solid var(--line);border-radius:3px;padding:0 4px;background:var(--panel2)}
#gdCall .gdSave{font-size:12px}
#gdPrompt{position:fixed;z-index:70;right:16px;bottom:16px;width:min(340px,calc(100vw - 32px));background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:9px;padding:11px 13px;box-shadow:0 10px 32px rgba(0,0,0,.35);font-size:13px;line-height:1.45}
#gdPrompt[hidden]{display:none}#gdPrompt b{font:600 15px var(--display);letter-spacing:.05em;text-transform:uppercase;display:block;margin-bottom:2px}#gdPrompt .gdBtns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}#gdPrompt .gdBtns .gdNext{background:var(--accent);color:var(--bg);border-color:var(--accent);font-weight:600}
#gdPrompt .gdX{position:absolute;top:6px;right:6px;padding:0 7px;background:transparent;border:0;color:var(--muted);font-size:16px}
@media print{body.gdPrint > *:not(#gdPanel){display:none!important}body.gdPrint{padding:0;background:#fff;color:#000}
 body.gdPrint #gdPanel{position:static;inset:auto;border:0;box-shadow:none;overflow:visible;display:block}body.gdPrint .gdHead,body.gdPrint .gdNav{display:none}
 body.gdPrint .gdMain{display:block}body.gdPrint .gdContent{overflow:visible;padding:0}body.gdPrint .gdSec[hidden],body.gdPrint .gdCh[hidden]{display:block!important}
 body.gdPrint .gdCh{break-before:page}body.gdPrint .gdCh:first-child{break-before:auto}body.gdPrint .gdBody h3{break-after:avoid}body.gdPrint .gdTours{display:none}body.gdPrint mark{background:none;outline:0}}`;

// Keyboard and glossary tables (generated so the shortcut list and the code proofs stay one list).
function gdKeysHtml() {
  const rows = L => L.map(s => `<tr><td>${gdEsc(s.where)}</td><td>${gdEsc(s.keys)}</td><td>${gdEsc(s.what)}</td></tr>`).join('');
  return `<p>Keys work when no text field has focus; map keys need the map focused (click it or Tab to it).</p><table class="gdTab gdKeys"><thead><tr><th>Where</th><th>Keys</th><th>What</th></tr></thead><tbody>${rows(GD_SHORTCUTS)}</tbody></table>
<h3>Mouse and touch</h3><table class="gdTab gdKeys"><thead><tr><th>Where</th><th>Action</th><th>What</th></tr></thead><tbody>${rows(GD_MOUSE)}</tbody></table>`;
}
const gdGlossaryHtml = () => `<dl class="gdGloss">${GD_GLOSSARY.map(([t, x, d]) => `<dt>${gdEsc(t)}</dt><dd>${x ? `<i>${gdEsc(x)}.</i> ` : ''}${gdEsc(d)}</dd>`).join('')}</dl>`;
/** The whole guide as article HTML (chapters and sections with stable ids; used by the panel and the download). */
export function gdArticleHtml() {
  return GD_CHAPTERS.map(ch => `<section class="gdCh" id="gd-${ch.id}" data-ch="${ch.id}"><h2>${gdEsc(ch.title)}</h2>${ch.sections.map(s => `<section class="gdSec" id="gd-${ch.id}-${s.id}" data-link="${ch.id}.${s.id}" tabindex="-1"><h3>${gdEsc(s.title)}</h3>${s.html.replace('<div data-gdgen="keys"></div>', gdKeysHtml()).replace('<div data-gdgen="glossary"></div>', gdGlossaryHtml())}</section>`).join('')}</section>`).join('');
}
/** Every deep-link target 'chapter.section' (and bare 'chapter'). */
export const gdLinks = () => GD_CHAPTERS.flatMap(ch => [ch.id, ...ch.sections.map(s => ch.id + '.' + s.id)]);
// Diagrams drawn on canvases (only the symbol key today): affiliations by row, dimensions by column, with the map's own drawing code.
function gdDrawDiagrams(root, css) {
  root.querySelectorAll('canvas[data-gddiag="milkey"]').forEach(cv => {
    const rows = [['friend', 'Friend'], ['hostile', 'Hostile'], ['neutral', 'Neutral'], ['unknown', 'Unknown']], cols = [['surface', 'Surface', 'FF'], ['subsurface', 'Subsurface', 'SS'], ['air', 'Air', 'H']];
    const W = 340, H = 36 + rows.length * 48, dpr = Math.max(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = css('--fg2') || '#555'; g.font = '600 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    cols.forEach(([, t], j) => g.fillText(t, 130 + j * 80, 16));
    rows.forEach(([a, t], i) => {
      const y = 36 + i * 48 + 24; g.textAlign = 'left'; g.fillStyle = css('--fg') || '#111'; g.font = '600 12px system-ui, sans-serif'; g.fillText(t, 12, y);
      cols.forEach(([d, , code], j) => drawMilSymbol(g, 130 + j * 80, y + (d === 'subsurface' ? -5 : d === 'air' ? 5 : 0), { affil: a, dim: d, code: a === 'neutral' && d === 'surface' ? 'MER' : code, size: 28 }));
    });
  });
}

export function createGuide(ctx) {
  const app = ctx.app, $ = id => document.getElementById(id);
  const css = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();
  const G = { open: false, built: false, opener: null, tour: null, sessionSeen: false };
  if (!$('gdCss')) { const st = document.createElement('style'); st.id = 'gdCss'; st.textContent = GD_CSS; document.head.appendChild(st); }

  // ---------- the guide panel ----------
  function build() {
    if (G.built) return; G.built = true;
    const shade = document.createElement('div'); shade.id = 'gdShade'; shade.hidden = true; shade.addEventListener('click', close);
    const p = document.createElement('div'); p.id = 'gdPanel'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true'); p.setAttribute('aria-labelledby', 'gdTitle');
    p.innerHTML = `<div class="gdHead"><h2 id="gdTitle">Sonar <span>TDA</span> guide</h2><button type="button" class="gdTocBtn" id="gdToc" aria-expanded="false">Contents</button>
      <input type="search" id="gdSearch" placeholder="Search the guide  ( / )" aria-label="Search the guide" autocomplete="off"><span class="gdCount" id="gdCount" role="status"></span><span class="sp"></span>
      <button type="button" id="gdDl" title="Save the whole guide as one HTML file">Download guide</button><button type="button" id="gdPr" title="Print the guide (all chapters)">Print</button><button type="button" id="gdClose" aria-label="Close the guide">Close</button></div>
      <div class="gdMain"><nav class="gdNav" id="gdNav" aria-label="Guide contents"><ol>${GD_CHAPTERS.map(ch => `<li data-ch="${ch.id}"><button type="button" class="ch" data-go="${ch.id}.${ch.sections[0].id}">${gdEsc(ch.title)}</button><ol>${ch.sections.map(s => `<li data-l="${ch.id}.${s.id}"><button type="button" data-go="${ch.id}.${s.id}">${gdEsc(s.title)}</button></li>`).join('')}</ol></li>`).join('')}</ol></nav>
      <div class="gdContent" id="gdContent"><div class="gdBody" id="gdArticle">${gdArticleHtml()}</div><p class="gdEmpty" id="gdEmpty" hidden>No section matches. Try fewer or shorter words.</p></div></div>`;
    document.body.append(shade, p);
    gdDrawDiagrams(p, css);
    $('gdClose').addEventListener('click', close);
    $('gdToc').addEventListener('click', () => { const on = !p.classList.contains('toc'); p.classList.toggle('toc', on); $('gdToc').setAttribute('aria-expanded', String(on)); });
    $('gdNav').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b) return; go(b.dataset.go); p.classList.remove('toc'); $('gdToc').setAttribute('aria-expanded', 'false'); });
    $('gdArticle').addEventListener('click', e => {
      const a = e.target.closest('[data-gdlink]'); if (a) { e.preventDefault(); go(a.dataset.gdlink); return; }
      const t = e.target.closest('[data-gdtour]'); if (t) startTour(t.dataset.gdtour);
    });
    let tm = 0; $('gdSearch').addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => search($('gdSearch').value), 120); });
    $('gdSearch').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const s = $('gdArticle').querySelector('.gdSec:not([hidden])'); if (s) go(s.dataset.link, true); } });
    $('gdDl').addEventListener('click', download);
    $('gdPr').addEventListener('click', () => { document.body.classList.add('gdPrint'); const off = () => { document.body.classList.remove('gdPrint'); window.removeEventListener('afterprint', off); }; window.addEventListener('afterprint', off); try { window.print(); } catch (e) { /* ignore */ } setTimeout(off, 1500); });
    let raf = 0; $('gdContent').addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(spy); });
    p.addEventListener('keydown', e => { if (e.key !== 'Tab') return; const f = [...p.querySelectorAll('button, input, a[href], [tabindex="0"]')].filter(x => x.offsetParent !== null); if (!f.length) return; const i = f.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } });
  }
  function spy() {
    const C = $('gdContent'), top = C.getBoundingClientRect().top + 12; let cur = null;
    for (const s of $('gdArticle').querySelectorAll('.gdSec:not([hidden])')) { if (s.getBoundingClientRect().top <= top + 40) cur = s; else break; }
    if (!cur) cur = $('gdArticle').querySelector('.gdSec:not([hidden])');
    const l = cur ? cur.dataset.link : ''; $('gdNav').querySelectorAll('button[data-go]').forEach(b => b.setAttribute('aria-current', String(!b.classList.contains('ch') && b.dataset.go === l)));
  }
  /** Scroll to a section ('chapter.section' or 'chapter'); unknown links fall back to the chapter or the top. */
  function go(link, focusIt) {
    const [c, s] = String(link || '').split('.'), ch = GD_CHAPTERS.find(q => q.id === c);
    const id = ch ? 'gd-' + ch.id + '-' + (s && ch.sections.some(q => q.id === s) ? s : ch.sections[0].id) : null;
    let el = id ? $(id) : null;
    if (el && el.hidden) { $('gdSearch').value = ''; search(''); el = $(id); }
    if (!el) { $('gdContent').scrollTop = 0; return false; }
    const C = $('gdContent'); C.scrollTop += el.getBoundingClientRect().top - C.getBoundingClientRect().top - 8;
    el.classList.remove('gdFlash'); void el.offsetWidth; el.classList.add('gdFlash'); setTimeout(() => el.classList.remove('gdFlash'), 1400);
    if (focusIt !== false) el.focus({ preventScroll: true });
    spy(); return true;
  }
  function unmark(root) { root.querySelectorAll('mark.gdM').forEach(m => { const t = document.createTextNode(m.textContent); m.replaceWith(t); }); root.normalize(); }
  function markIn(el, terms) {
    const re = new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi'), W = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
    while (W.nextNode()) { const n = W.currentNode; if (n.parentNode && !/^(SCRIPT|STYLE|MARK)$/.test(n.parentNode.nodeName) && !n.parentNode.closest('svg') && re.test(n.nodeValue)) nodes.push(n); re.lastIndex = 0; }
    for (const n of nodes) { const f = document.createDocumentFragment(); let last = 0; n.nodeValue.replace(re, (m, _g, off) => { f.appendChild(document.createTextNode(n.nodeValue.slice(last, off))); const k = document.createElement('mark'); k.className = 'gdM'; k.textContent = m; f.appendChild(k); last = off + m.length; return m; }); f.appendChild(document.createTextNode(n.nodeValue.slice(last))); n.replaceWith(f); }
  }
  /** Filter the sections to those containing every word of q; returns the number shown. */
  function search(q) {
    const A = $('gdArticle'); unmark(A);
    const terms = String(q || '').toLowerCase().split(/\s+/).filter(t => t.length >= 2);
    let n = 0;
    A.querySelectorAll('.gdCh').forEach(chEl => {
      const ch = GD_CHAPTERS.find(c => c.id === chEl.dataset.ch); let any = false;
      chEl.querySelectorAll('.gdSec').forEach(sEl => {
        const meta = ch.sections.find(s => ch.id + '.' + s.id === sEl.dataset.link), hay = (ch.title + ' ' + (meta.kw || '') + ' ' + sEl.textContent).toLowerCase();
        const on = !terms.length || terms.every(t => hay.includes(t)); sEl.hidden = !on; if (on) { any = true; n++; if (terms.length) markIn(sEl, terms); }
        const li = $('gdNav').querySelector(`li[data-l="${sEl.dataset.link}"]`); if (li) li.hidden = !on;
      });
      chEl.hidden = !any; const li = $('gdNav').querySelector(`li[data-ch="${ch.id}"]`); if (li) li.hidden = !any;
    });
    $('gdEmpty').hidden = n > 0; $('gdCount').textContent = terms.length ? `${n} section${n === 1 ? '' : 's'}` : '';
    $('gdContent').scrollTop = 0; spy(); return n;
  }
  function open(link) {
    if (G.tour) endTour();
    build(); const first = !G.open; G.open = true;
    if (first) G.opener = document.activeElement;
    $('gdShade').hidden = false; $('gdPanel').hidden = false; document.body.classList.add('gdOpen');
    if (link) go(link, false); else if (first) spy();
    if (first) $('gdSearch').focus({ preventScroll: true });
    markSeen(); return true;
  }
  function close() {
    if (!G.open) return; G.open = false; $('gdShade').hidden = true; $('gdPanel').hidden = true; document.body.classList.remove('gdOpen');
    // v90: an opener inside a closed header menu (Help > Guide) is hidden: focus goes back to that menu's button instead
    let o = G.opener; G.opener = null; const dm = o && o.closest ? o.closest('.hdrMenu') : null; if (dm && !dm.open) o = dm.querySelector('summary'); if (o && o.isConnected && typeof o.focus === 'function') o.focus();
  }
  document.addEventListener('keydown', e => {
    if (G.tour) return;
    if (e.key === 'Escape' && G.open) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (G.open && e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) { e.preventDefault(); $('gdSearch').focus(); $('gdSearch').select(); }
  }, true);

  // ---------- standalone download ----------
  function standaloneHtml() {
    build();
    const art = $('gdArticle').cloneNode(true); unmark(art);
    art.querySelectorAll('[hidden]').forEach(x => x.removeAttribute('hidden'));
    // canvases -> images (the file has no script); links -> in-page anchors; tour buttons only work in the app
    const live = $('gdArticle').querySelectorAll('canvas'); art.querySelectorAll('canvas').forEach((c, i) => { const img = document.createElement('img'); try { img.src = live[i].toDataURL('image/png'); } catch (e) { /* tainted or unsupported */ } img.alt = c.getAttribute('aria-label') || ''; img.style.width = live[i].style.width; c.replaceWith(img); });
    art.querySelectorAll('[data-gdlink]').forEach(a => { const [c, s] = a.dataset.gdlink.split('.'); a.setAttribute('href', '#gd-' + c + (s ? '-' + s : '')); a.removeAttribute('data-gdlink'); });
    art.querySelectorAll('.gdTours').forEach(t => { const p = document.createElement('p'); p.className = 'gdNote'; p.textContent = 'The interactive tours run inside the app: open it and choose Help, then Guide, then a tour.'; t.replaceWith(p); });
    art.querySelectorAll('[tabindex]').forEach(x => x.removeAttribute('tabindex'));
    const toc = `<nav><h2>Contents</h2><ol>${GD_CHAPTERS.map(ch => `<li><a href="#gd-${ch.id}">${gdEsc(ch.title)}</a></li>`).join('')}</ol></nav>`;
    const root = document.querySelector('style') ? [...document.querySelectorAll('style')].map(s => s.textContent).join('\n').match(/:root\s*\{[^}]*\}|@media \(prefers-color-scheme: light\)\s*\{\s*:root[^{]*\{[^}]*\}\s*\}/g) : null;
    const tokens = (root || []).join('\n');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sonar TDA user guide</title>
<style>${tokens}
:root{--display:'Arial Narrow',system-ui,sans-serif;--body:system-ui,'Segoe UI',sans-serif;--mono:ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);padding:24px 16px 60px}.wrap{max-width:900px;margin:0 auto}
header h1{font:700 30px/1.1 var(--display);letter-spacing:.05em;text-transform:uppercase;margin:0 0 4px}header p{color:var(--muted);margin:0 0 18px;font:14px var(--body)}
nav{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px 16px;margin-bottom:24px;font:14px var(--body)}nav h2{font:600 15px var(--display);text-transform:uppercase;letter-spacing:.06em;margin:0 0 4px}nav a{color:var(--accent)}nav ol{margin:0;padding-left:20px;columns:2}
${GD_ARTICLE_CSS}
@media print{body{background:#fff;color:#000}nav{display:none}.gdCh{break-before:page}.gdCh:first-child{break-before:auto}}</style></head>
<body><div class="wrap"><header><h1>Sonar TDA user guide</h1><p>Saved from the app on ${new Date().toISOString().slice(0, 10)}. All platform, sonar and weapon numbers in the app are generic placeholders.</p></header>${toc}<main class="gdBody">${art.innerHTML}</main></div></body></html>`;
  }
  async function download() {
    const html = standaloneHtml(), b = $('gdDl'), was = b.textContent;
    let r = 'unavailable'; try { r = await saveGeneratedFile('sonar-tda-guide.html', html, 'text/html'); } catch (e) { r = 'unavailable'; }
    G.lastDownload = { result: r, size: html.length };
    b.textContent = r === 'saved' ? 'Saved' : r === 'declined' ? 'Cancelled' : r === 'unavailable' ? 'Not available here' : 'Download started'; setTimeout(() => { b.textContent = was; }, 2500);
    return r;
  }

  // ---------- context help ("?") ----------
  function qButton(label, link) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'gdQ'; b.textContent = '?'; b.title = 'Help: ' + label; b.setAttribute('aria-label', 'Help: ' + label);
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); open(typeof link === 'function' ? link() : link); });
    b.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') e.stopPropagation(); });
    return b;
  }
  function addHelp() {
    document.querySelectorAll('#controls details.sec > summary').forEach(s => { if (s.querySelector('.gdQ')) return; const t = s.textContent.trim(), l = GD_RAIL_HELP[t]; if (l) s.appendChild(qButton(t, l)); });
    for (const h of GD_SPOT_HELP) {
      const el = $(h.id); if (!el || el.querySelector(':scope > .gdQ')) continue;
      const lab = el.getAttribute('aria-label') || h.id;
      const link = h.tabs ? () => { const sel = el.querySelector('[aria-selected="true"]'); return h.tabs[sel && sel.dataset.t] || Object.values(h.tabs)[0]; } : h.planner ? () => (ctx.getView && ctx.getView() === 'planner' ? h.planner : h.link) : h.link;
      el.appendChild(qButton(lab === h.id ? h.id.replace(/([A-Z])/g, ' $1').toLowerCase() : lab, link));
    }
  }

  // ---------- tours ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  /* the longest a tour action may wait (a Quick optimise takes about a minute in a browser, longer on a slow machine); End tour stops the wait */
  const GD_LONG_MS = 300000;
  const until = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch (e) { /* not yet */ } await sleep(120); } return false; };
  const setSel = (id, v) => { const s = $(id); if (!s || s.value === v) return; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); };
  const clickEl = q => { const el = typeof q === 'string' ? document.querySelector(q) : q; if (el && !el.disabled) { el.click(); return true; } return false; };
  const scnTab = t => clickEl(`#planTabs button[data-t="${t}"]`);
  const GD_ACTS = {
    noop: async () => {},
    'view:section': async () => { app.setView('section'); },
    'view:scenario': async () => { app.setView('scenario'); await sleep(200); scnTab('plat'); },
    addSub: async () => {
      app.setView('scenario'); scnTab('plat');
      if (app.state._clock && app.state._clock.t > 0) clickEl('#clkReset');
      const n = app.state.platforms.length; clickEl('#pfAdd'); await until(() => app.state.platforms.length > n, 1500);
      setSel('pfSide', 'red'); setSel('pfKind', 'submarine'); const nm = $('pfName'); if (nm) { nm.value = 'Tour submarine'; nm.dispatchEvent(new Event('input', { bubbles: true })); nm.dispatchEvent(new Event('change', { bubbles: true })); }
    },
    targetNew: async () => { const P = app.state.platforms, u = P[P.length - 1]; if (!u || u.id === app.state.sensorId) return; setSel('roleTarget', u.id); if (app.state.targetId !== u.id && app.setRole) app.setRole('target', u.id); },
    coverage: async () => { setSel('planLayer', 'pd1'); },
    addFront: async () => { scnTab('ocean'); await sleep(150); setSel('ofPreset', 'shelfSlope'); clickEl('#ofAdd'); },
    openSection: async () => { clickEl('#planOpenSec'); },
    loadConvoy: async () => { app.setView('engage'); app.eng.loadDemo('convoy'); await until(() => app.eng.info().frames > 2, 25000); },
    play: async () => { app.eng.play(); },
    truth: async () => { const c = $('engTruth'); if (c && !c.checked) c.click(); },
    milsym: async () => { const c = $('engMilSym'); if (c && !c.checked) c.click(); },
    pause: async () => { app.eng.pause(); },
    menu: async () => {
      app.eng.pause(); const cv = $('engMap'); if (!cv) return; cv.scrollIntoView({ block: 'center' }); await sleep(250);
      for (const id of ['esc1', 'esc2', 'hvu']) { const p = app.eng.pxOf(id), r = cv.getBoundingClientRect(); if (!p || p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) continue;
        cv.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 2 })); await sleep(150); const m = $('engMenu'); if (m && !m.hidden) return; }
      // nothing under the pointer: the keyboard route (unit nearest the centre)
      cv.focus(); cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    },
    openSec: async () => {
      let m = $('engMenu'); if (!m || m.hidden) { await GD_ACTS.menu(); m = $('engMenu'); }
      if (!clickEl('#engMenu [data-a="section"]')) return; await sleep(200); clickEl('#engMenu [data-a="open"]');
      await until(() => { const b = $('engSecBanner'); return b && !b.hidden; }, 4000);
    },
    back: async () => { if (!clickEl('#engSecBack')) app.setView('engage'); await sleep(300); try { app.eng.tab('log'); } catch (e) { /* ignore */ } },
    // "Plan a screen" (Planner v2, ui/planner2.js through app.plan.planner2). Long runs wait for the result and stop waiting when the tour ends.
    p2Demo: async () => {
      const s = $('demoSel'); if (s) s.value = 'convoy'; clickEl('#demoLoad');
      await until(() => ctx.getView && ctx.getView() === 'planner' && visible($('p2Panel')), 5000); await sleep(200); p2().go(1); await sleep(150); clickEl('#p2Panel [data-tpl="screen"]'); await sleep(200);
    },
    p2Forces: async () => { p2().go(2); await sleep(150); const r = document.querySelector('#p2Panel input[name="p2Effort"][value="quick"]'); if (r && !r.checked) r.click(); },
    p2Assess: async () => { p2().go(3); await until(() => !G.tour || (!p2().busy && p2().assessment), GD_LONG_MS); },
    p2Optimise: async () => {
      p2().go(4); await sleep(100);
      if (!p2().result || p2().stale.result) { p2().optimise(); await sleep(300); }
      await until(() => !G.tour || (!p2().busy && p2().result), GD_LONG_MS); if (G.tour) window.scrollTo(0, 0);
    },
    p2Operator: async () => { if (!p2().operator) clickEl('#p2Op'); await sleep(200); },
    p2Decide: async () => { if (p2().operator) clickEl('#p2Op'); p2().go(6); },
    p2Apply: async () => { p2().apply(); },
    p2Undo: async () => { p2().undo(); },
    p2Play: async () => { p2().play(); await until(() => !G.tour || (ctx.getView && ctx.getView() === 'engage' && visible($('engBar'))), 8000); },
  };
  const p2 = () => app.plan.planner2;
  function snapshot() {
    const S = app.state, es = app.engSec, s0 = es && es.active() ? { ...S, ...es.savedUser() } : S, s1 = s0._clockStart ? { ...s0, platforms: s0._clockStart } : s0, nm = $('scnName');
    return { json: serializeScenario(s1, nm ? nm.value : ''), name: nm ? nm.value : '', view: ctx.getView ? ctx.getView() : 'section', msg: ($('scnMsg') || {}).textContent || '' };
  }
  function restore(snap) {
    try { if (snap.json && app.applyScenario) app.applyScenario(snap.json); } catch (e) { console.warn('guide: restore failed', e); }
    const nm = $('scnName'); if (nm) nm.value = snap.name; const m = $('scnMsg'); if (m) m.textContent = 'Tour finished: your scenario was put back as it was.';
  }
  const visible = el => { if (!el || !el.isConnected) return false; const r = el.getBoundingClientRect(); return (r.width > 0 || r.height > 0) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  function tourEls() {
    if ($('gdCall')) return;
    const sh = document.createElement('div'); sh.id = 'gdTourShade'; const sp = document.createElement('div'); sp.id = 'gdSpot';
    const c = document.createElement('div'); c.id = 'gdCall'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true'); c.setAttribute('aria-labelledby', 'gdCallT'); c.setAttribute('aria-describedby', 'gdCallX');
    document.body.append(sh, sp, c);
    c.addEventListener('click', e => { const b = e.target.closest('button[data-gd]'); if (!b || !G.tour) return; const a = b.dataset.gd; if (a === 'next') step(1); else if (a === 'back') step(-1); else if (a === 'end') endTour(); else if (a === 'save') saveCopy(b); });
    sh.addEventListener('click', () => { const n = c.querySelector('[data-gd="next"]'); if (n) n.focus(); });
  }
  function onTourKey(e) {
    if (!G.tour) return;
    const inCall = $('gdCall') && $('gdCall').contains(e.target);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endTour(); return; }
    if (e.key === 'ArrowRight' || e.key === 'Enter') { if (e.key === 'Enter' && inCall && e.target.tagName === 'BUTTON') return; e.preventDefault(); e.stopPropagation(); step(1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); return; }
    if (e.key === 'Tab') { const f = [...$('gdCall').querySelectorAll('button')]; if (!f.length) return; const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); return; }
    if (e.key === ' ' && !(inCall && e.target.tagName === 'BUTTON')) { e.preventDefault(); e.stopPropagation(); }
  }
  async function saveCopy(b) {
    const s = G.tour && G.tour.snap; if (!s) return; b.disabled = true;
    let r = 'unavailable'; try { r = await saveGeneratedFile(((s.name || 'scenario').replace(/[^\w.-]+/g, '_')) + '.json', s.json, 'application/json'); } catch (e) { r = 'unavailable'; }
    b.textContent = r === 'saved' ? 'Copy saved' : r === 'declined' ? 'Cancelled' : r === 'fallback' ? 'Download started' : 'Not available here'; b.disabled = false;
  }
  function place(el) {
    const sp = $('gdSpot'), c = $('gdCall'), vw = document.documentElement.clientWidth, vh = window.innerHeight, pad = 6;
    if (!el) { sp.className = 'none'; c.style.left = Math.max(12, (vw - c.offsetWidth) / 2) + 'px'; c.style.top = Math.max(12, (vh - c.offsetHeight) / 2) + 'px'; return; }
    const r0 = el.getBoundingClientRect(), r = { left: Math.max(4, r0.left - pad), top: Math.max(4, r0.top - pad), right: Math.min(vw - 4, r0.right + pad), bottom: Math.min(vh - 4, r0.bottom + pad) };
    sp.className = ''; Object.assign(sp.style, { left: r.left + 'px', top: r.top + 'px', width: Math.max(0, r.right - r.left) + 'px', height: Math.max(0, r.bottom - r.top) + 'px' });
    const cw = c.offsetWidth, ch = c.offsetHeight, gap = 12; let x, y;
    if (vw < 600) { x = (vw - cw) / 2; y = (r.top + r.bottom) / 2 > vh / 2 ? 12 : vh - ch - 12; }
    else if (vh - r.bottom >= ch + gap + 8) { y = r.bottom + gap; x = r.left; }
    else if (r.top >= ch + gap + 8) { y = r.top - gap - ch; x = r.left; }
    else if (vw - r.right >= cw + gap + 8) { x = r.right + gap; y = r.top; }
    else if (r.left >= cw + gap + 8) { x = r.left - gap - cw; y = r.top; }
    else { x = vw - cw - 16; y = vh - ch - 16; }
    c.style.left = Math.round(Math.max(8, Math.min(vw - cw - 8, x))) + 'px'; c.style.top = Math.round(Math.max(8, Math.min(vh - ch - 8, y))) + 'px';
  }
  function render(st, k, n, working) {
    const c = $('gdCall'), last = k === n - 1;
    c.innerHTML = `<span class="gdStep">${k + 1} / ${n}</span><h2 id="gdCallT">${gdEsc(st.title)}</h2><p id="gdCallX">${st.text}</p>${working ? '<p class="gdWork" role="status">Working…</p>' : ''}
      <div class="gdBtns">${k > 0 ? '<button type="button" data-gd="back">Back</button>' : ''}${k === 0 && G.tour.snap ? '<button type="button" data-gd="save" class="gdSave" title="Save your current scenario as a file before the tour">Save a copy first</button>' : ''}<span class="sp"></span>
      ${last ? '' : '<button type="button" data-gd="end">End tour</button>'}<button type="button" data-gd="next" class="gdNext"${working ? ' disabled' : ''}>${last ? 'Finish' : 'Next'}</button></div>`;
  }
  async function show(k, dir) {
    const T = G.tour; if (!T) return; const steps = T.def.steps, my = ++T.token;
    if (k < 0) { k = 0; dir = 1; } if (k >= steps.length) { endTour(); return; }
    T.i = k; const st = steps[k];
    if (st.act && st.act !== 'noop' && !(dir < 0 && T.done.has(k))) {
      render(st, k, steps.length, true); place(null);
      try { await Promise.race([(GD_ACTS[st.act] || GD_ACTS.noop)(), sleep(st.maxMs || 30000)]); } catch (e) { console.warn('guide tour step failed:', st.act, e); }
      T.done.add(k); if (st.wait) await sleep(st.wait); if (my !== T.token || G.tour !== T) return;
    }
    let el = null;
    if (st.sel) { if (!visible(document.querySelector(st.sel))) render(st, k, steps.length, true); await until(() => visible(document.querySelector(st.sel)), 1500); if (my !== T.token || G.tour !== T) return; el = document.querySelector(st.sel); if (el && el.type === 'checkbox' && el.closest('label')) el = el.closest('label'); }
    if (st.sel && !visible(el)) { T.skipped.push(st.sel); show(k + (dir < 0 ? -1 : 1), dir); return; }
    if (el) { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: r.height > window.innerHeight * 0.7 ? 'start' : 'center' }); }
    render(st, k, steps.length, false); T.el = el; place(el);
    const nb = $('gdCall').querySelector('[data-gd="next"]'); if (nb) nb.focus({ preventScroll: true });
  }
  function step(d) { const T = G.tour; if (!T) return; const nb = $('gdCall').querySelector('[data-gd="next"]'); if (d > 0 && nb && nb.disabled) return; show(T.i + d, d); }
  const reposition = () => { if (G.tour) requestAnimationFrame(() => G.tour && place(G.tour.el && G.tour.el.isConnected ? G.tour.el : null)); };
  function startTour(id) {
    const def = GD_TOURS.find(t => t.id === id); if (!def) return false;
    if (G.tour) endTour(); if (G.open) close(); markSeen();
    tourEls();
    G.tour = { def, i: 0, token: 0, done: new Set(), skipped: [], el: null, focus: document.activeElement, view: ctx.getView ? ctx.getView() : 'section', snap: def.modifies ? snapshot() : null };
    window.addEventListener('keydown', onTourKey, true); window.addEventListener('resize', reposition); window.addEventListener('scroll', reposition, true);
    // layout can still move after a step is shown (plots render, panels grow): follow the target
    G.tour.timer = setInterval(() => { const T = G.tour; if (!T || !T.el || !T.el.isConnected) return; const r = T.el.getBoundingClientRect(), k = [r.left, r.top, r.width, r.height].map(Math.round).join(); if (k !== T.rk) { T.rk = k; place(T.el); } }, 250);
    show(0, 1); return true;
  }
  function endTour() {
    const T = G.tour; if (!T) return; G.tour = null; T.token++; clearInterval(T.timer);
    window.removeEventListener('keydown', onTourKey, true); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);
    for (const id of ['gdTourShade', 'gdSpot', 'gdCall']) { const e = $(id); if (e) e.remove(); }
    try { const m = $('engMenu'); if (m && !m.hidden) document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); } catch (e) { /* ignore */ }
    if (T.snap) { try { if (app.engSec && app.engSec.active()) app.engSec.exit(false); } catch (e) { /* ignore */ } restore(T.snap); }
    try { if (ctx.getView && ctx.getView() !== T.view) app.setView(T.view); } catch (e) { console.warn('guide: view restore failed', e); }
    G.lastTour = { id: T.def.id, skipped: T.skipped.slice(), reached: T.i };
    if (T.focus && T.focus.isConnected && typeof T.focus.focus === 'function') T.focus.focus();
  }

  // ---------- first launch ----------
  function seen() { if (G.sessionSeen) return true; try { return localStorage.getItem(GD_STORE_KEY) === '1'; } catch (e) { return false; } }
  function markSeen() { G.sessionSeen = true; try { localStorage.setItem(GD_STORE_KEY, '1'); } catch (e) { /* storage blocked: remembered for this session only */ } const p = $('gdPrompt'); if (p) p.hidden = true; }
  function prompt() {
    if (seen() || $('gdPrompt')) return false;
    const p = document.createElement('div'); p.id = 'gdPrompt'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-labelledby', 'gdPromptT');
    p.innerHTML = `<button type="button" class="gdX" data-p="no" aria-label="Dismiss">×</button><b id="gdPromptT">New to Sonar TDA?</b>Take the two-minute <i>First look</i> tour, or open the guide. You can always find both under <b style="display:inline;font:inherit;text-transform:none;letter-spacing:0">Help</b>, then Guide, in the header.
      <div class="gdBtns"><button type="button" class="gdNext" data-p="tour">Start the tour</button><button type="button" data-p="guide">Open the guide</button><button type="button" data-p="no">Not now</button></div>`;
    document.body.appendChild(p);
    p.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; markSeen(); p.remove(); if (b.dataset.p === 'tour') startTour('first'); else if (b.dataset.p === 'guide') open('start.overview'); });
    return true;
  }

  // ---------- wiring ----------
  const btn = $('gdBtn'); if (btn) { btn.setAttribute('aria-haspopup', 'dialog'); btn.addEventListener('click', () => open()); }
  addHelp();
  // other panels start a tour by event (the Planner's "Plan a screen" link): { detail: { id } }
  document.addEventListener('sonar:tour', e => { if (e.detail && e.detail.id) startTour(e.detail.id); });
  // The prompt is not shown to automated browsers (the other browser checks click everywhere) unless the page is opened with #guideprompt.
  const auto = typeof navigator !== 'undefined' && navigator.webdriver && !/guideprompt/.test(location.hash);
  if (!auto) setTimeout(prompt, 1200);
  const api = (link) => open(link);
  Object.assign(api, { open, close, go, search, startTour, endTour, download, standaloneHtml, addHelp, prompt, links: gdLinks,
    info: () => ({ open: G.open, tour: G.tour ? { id: G.tour.def.id, i: G.tour.i, n: G.tour.def.steps.length, skipped: G.tour.skipped.slice() } : null, lastTour: G.lastTour || null, lastDownload: G.lastDownload || null, prompt: !!$('gdPrompt') && !$('gdPrompt').hidden, seen: seen() }),
    next: () => step(1) });
  return api;
}
