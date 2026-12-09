// Theme (v62): Light, Dark or follow the system. The colours are CSS custom properties in ui/template.html (:root is dark; the light set applies
// under prefers-color-scheme: light unless data-theme="dark", or always with data-theme="light"). Canvas drawing reads the same properties at draw
// time, so a theme change is a redraw. The choice is kept in this browser (localStorage, guarded: a blocked store just means "system").
export const THEME_KEY = 'sonarTDA.theme';
export const THEME_MODES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];

export function themeLoad(storage) {
  try { const v = storage && storage.getItem(THEME_KEY); return THEME_MODES.some(m => m[0] === v) ? v : 'system'; } catch (e) { return 'system'; }
}
export function themeSave(storage, mode) { try { storage.setItem(THEME_KEY, mode); return true; } catch (e) { return false; } }
// 'light' or 'dark' actually shown for a mode.
export const themeResolve = (mode, prefersDark) => (mode === 'light' || mode === 'dark' ? mode : prefersDark ? 'dark' : 'light');

export function themeApply(mode) {
  const el = document.documentElement;
  if (mode === 'light' || mode === 'dark') el.dataset.theme = mode; else delete el.dataset.theme;
  let dark = true; try { dark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { /* ignore */ }
  el.dataset.shown = themeResolve(mode, dark);
  document.dispatchEvent(new CustomEvent('sonar:theme', { detail: { mode, shown: el.dataset.shown } }));
}

// A small segmented control (System / Light / Dark) placed in the header. onChange runs after the theme is applied (redraw canvases there).
export function createThemeToggle(host, onChange) {
  let ls = null; try { ls = window.localStorage; } catch (e) { ls = null; }
  let mode = themeLoad(ls);
  const g = document.createElement('div'); g.className = 'bar thmBar'; g.id = 'themeSwitch'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Colour theme');
  g.innerHTML = THEME_MODES.map(([k, l]) => `<button type="button" data-theme="${k}" title="${k === 'system' ? 'Follow the system light/dark setting' : l + ' theme'}">${l}</button>`).join('');
  const sync = () => g.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.theme === mode)));
  const set = m => { mode = m; themeSave(ls, m); themeApply(m); sync(); if (onChange) onChange(m); };
  g.addEventListener('click', e => { const b = e.target.closest('button[data-theme]'); if (b) set(b.dataset.theme); });
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (mode === 'system') { themeApply(mode); if (onChange) onChange(mode); } }); } catch (e) { /* ignore */ }
  if (host) host.appendChild(g);
  themeApply(mode); sync();
  return { set, get: () => mode };
}
