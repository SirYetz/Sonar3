// Worker entry: physics modules are concatenated above this file by build.mjs.
self.onmessage = e => {
  const { id, params } = e.data;
  try {
    const out = computeFieldJob(params);
    const f = out.field, tr = [f.TL.buffer, f.TLb.buffer, f.bnd.surfI.buffer, f.bnd.surfIS.buffer, f.bnd.botI.buffer, f.bnd.botIS.buffer];
    self.postMessage({ id, field: f, rays: out.rays }, tr);
  } catch (err) { self.postMessage({ id, error: String(err && err.stack || err) }); }
};
// v68: announce that the script loaded, so the page can tell a worker that never starts (silently blocked on a locked-down machine) from a slow job.
self.postMessage({ ready: true });
