// Engagement worker entry: physics, sim modules, sim/engage* and the pure job functions of ui/engageui.js are concatenated above this file by
// build.mjs (workerMods3). The page (euMakeWorker in ui/engageui.js) falls back to the same job functions on its own thread if this worker fails.
//
// PROTOCOL (structured-clone friendly):
//   in  { type: 'play', id, scenario, seed }    record a run in 10 s slices: replies started, then chunk { frames, events, done, final } repeatedly
//   in  { type: 'batch', id, scenario, seeds }  run each seed to its outcome: replies started, progress { count, n, row } per seed, batchDone { runs }
//   in  { type: 'cancel', id }                   stop that job at its next yield
//   out { type: 'error', id, error }             any exception (the page reruns the job itself)
const egJobs = new Map();
const egCtl = id => ({ budgetMs: 40, yield: () => new Promise(r => setTimeout(r, 0)), cancelled: () => !egJobs.has(id) });
function egHandle(msg, post) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'cancel') { egJobs.delete(msg.id); return; }
  if (msg.type !== 'play' && msg.type !== 'batch') return;
  egJobs.set(msg.id, true);
  const run = msg.type === 'batch' ? euBatchJob : euPlayJob;
  run(msg, post, egCtl(msg.id)).finally(() => egJobs.delete(msg.id));
}
self.onmessage = e => egHandle(e.data, m => self.postMessage(m));
