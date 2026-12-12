// v90 (housekeeping): the header's File, Help and settings menus. Each is a <details> drop-down holding the app's existing buttons (same ids and
// handlers, so behaviour is unchanged; only their place moved). One open at a time; Esc, a click outside or choosing an item closes it; an item
// that arms a confirmation (class "armed", e.g. New scenario, Reset) keeps the menu open for the second click. Arrow keys move between items.
export function setupHeaderMenus({ $, openGuide, classBar, getUnits, setUnits }) {
  const menus = [...document.querySelectorAll('.hdrMenu')];
  const items = m => [...m.querySelectorAll('.hmBody button, .hmBody select')].filter(e => !e.hidden && e.offsetParent !== null);
  for (const m of menus) {
    m.addEventListener('toggle', () => { if (!m.open) return; menus.forEach(o => { if (o !== m) o.open = false; }); if (m.id === 'setMenu' && $('hmUnits')) $('hmUnits').value = getUnits(); });
    // choosing an item closes the menu; focus goes back to the menu's button unless the item moved it somewhere (a dialog's own field)
    m.querySelector('.hmBody').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.classList.contains('armed')) return; const had = document.activeElement; m.open = false; if (!had || had === document.body || had === b || m.contains(had)) m.querySelector('summary').focus({ preventScroll: true }); });
    m.addEventListener('keydown', e => {
      if (e.key === 'Escape' && m.open) { e.preventDefault(); m.open = false; m.querySelector('summary').focus(); return; }
      if (!m.open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const L = items(m), i = L.indexOf(document.activeElement); e.preventDefault();
      (L[e.key === 'ArrowDown' ? (i + 1) % L.length : (i - 1 + L.length) % L.length] || L[0]).focus();
    });
  }
  // a click outside closes the menus; a target that is no longer in the page (an item that rewrote its own label, such as New scenario arming
  // its confirmation) is not outside
  document.addEventListener('click', e => { if (!e.target.isConnected) return; menus.forEach(m => { if (m.open && !m.contains(e.target)) m.open = false; }); });
  if ($('kbBtn')) $('kbBtn').addEventListener('click', () => openGuide('keys.list'));
  if ($('clsEdit')) $('clsEdit').addEventListener('click', () => { if (classBar && classBar.open) classBar.open(); });
  if ($('hmUnits')) $('hmUnits').addEventListener('change', () => setUnits($('hmUnits').value));
  return { closeAll: () => menus.forEach(m => { m.open = false; }), open: id => { const m = $(id); if (m) m.open = true; } };
}
