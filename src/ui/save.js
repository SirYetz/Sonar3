// Save a generated file. Inside the claude.ai artifact viewer a page may not download directly: it asks the platform's
// `downloads` capability, which shows the viewer a confirmation. Everywhere else (the offline HTML file) a normal browser
// download link is used. Resolves 'saved', 'declined', 'unavailable' or 'fallback'.
// v62: an optional stamp (the classification bar, ui/classbar.js clsbStampFile) applied to every generated file just before it is saved.
let saveStampFn = null;
export function saveSetStamp(fn) { saveStampFn = typeof fn === 'function' ? fn : null; }
export async function saveGeneratedFile(filename, data, mime) {
  if (saveStampFn) { try { data = await saveStampFn(filename, data, mime); } catch (e) { /* keep the unstamped file rather than lose it */ } }
  const C = typeof window !== 'undefined' ? window.claude : null;
  if (C && typeof C.use === 'function') {
    let d = null;
    try { d = await C.use('downloads'); } catch (e) { d = null; }
    if (d) {
      try { await d.save({ filename, data }); return 'saved'; }
      catch (e) { return e && e.code === 'declined' ? 'declined' : 'unavailable'; }
    }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'fallback';
}
