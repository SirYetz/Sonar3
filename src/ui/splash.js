import { BRAND, brandLogoHtml, brandBuildText } from './branding.js';
// Opening splash (v62): tool name, logo, credit, version/build date and the placeholder disclaimer. Shown when the page opens; dismissed by a click,
// any key or after about 3 s. createSplash().show(false) reopens it from the About button (then it stays until dismissed).
// Automated browsers (navigator.webdriver) skip the automatic splash so the checks are not delayed, unless the address ends in #splash.
const SPL_CSS = `
#splash { position:fixed; inset:0; z-index:2147482000; display:grid; place-items:center; background:var(--bg); color:var(--fg); transition:opacity .35s; padding:16px; }
#splash[hidden] { display:none; } #splash.out { opacity:0; }
.splCard { display:flex; flex-direction:column; align-items:center; gap:10px; text-align:center; max-width:560px; }
.splLogo { width:120px; height:120px; color:var(--accent); } .splLogo svg, .splLogo img { width:100%; height:100%; object-fit:contain; }
.splName { font:700 44px/1 var(--display); letter-spacing:.08em; text-transform:uppercase; margin:4px 0 0; }
.splTag { font-size:14px; color:var(--fg2); margin:0; } .splCredit { font:600 16px var(--body); margin:8px 0 0; }
.splVer { font:12px var(--mono); color:var(--muted); margin:0; } .splDisc { font-size:12px; color:var(--muted); max-width:46ch; margin:6px 0 0; }
.splHint { font-size:11px; color:var(--muted); margin-top:10px; }
`;
export function createSplash(opts = {}) {
  if (!document.getElementById('splStyle')) { const st = document.createElement('style'); st.id = 'splStyle'; st.textContent = SPL_CSS; document.head.appendChild(st); }
  const el = document.createElement('div'); el.id = 'splash'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'About ' + BRAND.name);
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  el.innerHTML = `<div class="splCard"><div class="splLogo">${brandLogoHtml()}</div><h1 class="splName">${esc(BRAND.name)}</h1><p class="splTag">${esc(BRAND.tagline)}${opts.edition ? ' · ' + esc(opts.edition) : ''}</p>
    <p class="splCredit" id="splCredit">${esc(BRAND.credit)}</p><p class="splVer">${esc(BRAND.version)} · ${esc(brandBuildText())}</p><p class="splDisc">${esc(BRAND.disclaimer)}</p><p class="splHint">Click or press any key to continue</p></div>`;
  document.body.appendChild(el);
  let timer = 0;
  const hide = () => { if (el.hidden) return; clearTimeout(timer); el.classList.add('out'); setTimeout(() => { el.hidden = true; el.classList.remove('out'); if (opts.onHide) opts.onHide(); }, 300); document.removeEventListener('keydown', key, true); };
  const key = e => { e.preventDefault(); e.stopPropagation(); hide(); };
  el.addEventListener('click', hide);
  const show = (auto = true) => { el.hidden = false; el.classList.remove('out'); document.addEventListener('keydown', key, true); clearTimeout(timer); if (auto) timer = setTimeout(hide, 3000); if (opts.onShow) opts.onShow(); };
  let wd = false; try { wd = !!navigator.webdriver; } catch (e) { wd = false; }
  if (!wd || /#splash/.test(location.hash)) show(true);
  return { show, hide, get shown() { return !el.hidden; } };
}
