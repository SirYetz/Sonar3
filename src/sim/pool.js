// A small pool of job workers. spawn() returns a Worker-like object ({postMessage, terminate, onmessage, onerror}) or null/throws when workers are
// unavailable, in which case jobs run synchronously through `fallback(params)` (the main thread; slow but always works). DOM-free and testable with a fake worker.
export function makeWorkerPool(spawn, size, fallback) {
  const P = { workers: [], idle: [], queue: [], pending: new Map(), seq: 0, broken: false, started: false, size };
  const start = () => {
    if (P.started) return; P.started = true;
    for (let i = 0; i < size; i++) {
      let w = null; try { w = spawn(); } catch (e) { w = null; }
      if (!w) { P.broken = true; break; }
      w.onmessage = e => { if (e.data && e.data.ready) return; const p = P.pending.get(e.data.id); P.idle.push(w); if (p) { P.pending.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data); } pump(); };
      w.onerror = ev => { P.fail(); };
      P.workers.push(w); P.idle.push(w);
    }
    if (!P.workers.length) P.broken = true;
  };
  const pump = () => { while (P.queue.length && P.idle.length) { const j = P.queue.shift(), w = P.idle.shift(); P.pending.set(j.id, j);  w.postMessage({ id: j.id, params: j.params }); } };
  P.run = params => new Promise((resolve, reject) => {
    const id = ++P.seq; start();
    if (P.broken && !P.workers.length) { setTimeout(() => { try { resolve(fallback(params)); } catch (e) { reject(e); } }, 0); return; }
    P.queue.push({ id, params, resolve, reject }); pump();
  });
  // A worker failed after starting (e.g. its script blocked on a locked-down browser): stop all workers for good and finish every waiting job on the
  // main thread. started stays true so run() does not respawn failing workers; cancel() remains the only path that rejects with 'cancelled'.
  P.fail = () => {
    if (P.broken && !P.workers.length) return; P.broken = true;
    P.workers.forEach(w => { try { w.terminate(); } catch (e) { /* ignore */ } }); P.workers = []; P.idle = [];
    const jobs = [...P.pending.values(), ...P.queue]; P.pending.clear(); P.queue = [];
    jobs.forEach(j => setTimeout(() => { try { j.resolve(fallback(j.params)); } catch (e) { j.reject(e); } }, 0));
  };
  P.cancel = () => { P.workers.forEach(w => w.terminate()); P.workers = []; P.idle = []; P.started = false;
    P.queue.forEach(j => j.reject(new Error('cancelled'))); P.queue = []; P.pending.forEach(p => p.reject(new Error('cancelled'))); P.pending.clear(); };
  return P;
}
