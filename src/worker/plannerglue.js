// Planner worker entry: the physics, the Planner engines (sim/plannerScreen.js and the missions it registers) and their import closure are
// concatenated above this file by build.mjs. v61: the classic planner's 'start' / 'cancel' messages were removed with the classic planner.
const pwgJobs = new Map();
const pwgYield = () => new Promise(r => setTimeout(r, 0));
// PLANNER V2 (screen an HVU; sim/plannerScreen.js, contract docs/PLANNER_V2_CONTRACT.md):
//   in  { type: 'psc-start', id, kind: 'assess' | 'optimise', state (the app state: platforms, ocean, area, bathy, noise, planner), problem, opts: { trials } }
//   in  { type: 'psc-cancel', id }   stop after the current trial; an optimisation then finishes with what it has (result.stopped = true)
//   out { type: 'psc-started', id }, { type: 'psc-progress', id, progress: { phase, done, total, best, elapsedMs } } (at most every 250 ms),
//       { type: 'psc-result', id, kind, result } (Assessment for 'assess', Result for 'optimise'), { type: 'psc-error', id, error }
// One trial per generator step, so a cancel lands within one trial (about 0.3 s fast, longer for full-physics trials on 'thorough').
async function pwgPscRun(msg, post) {
  const id = msg.id, job = { cancelled: false }, t0 = Date.now();
  pwgJobs.set(id, job); post({ type: 'psc-started', id });
  try {
    let last = 0, lastP = null;
    const o = { ...(msg.opts || {}), assessOnly: msg.kind === 'assess', onProgress: p => { lastP = p; }, shouldStop: () => job.cancelled };
    const g = pscRunGen(msg.state, msg.problem, o);
    let r = g.next();
    while (!r.done) {
      if (Date.now() - last > 250 && lastP) { last = Date.now(); post({ type: 'psc-progress', id, progress: { ...lastP, elapsedMs: Date.now() - t0 } }); await pwgYield(); }
      r = g.next();
    }
    post({ type: 'psc-result', id, kind: msg.kind === 'assess' ? 'assess' : 'optimise', result: r.value });
  } catch (err) { post({ type: 'psc-error', id, error: String((err && err.stack) || err) }); }
  finally { pwgJobs.delete(id); }
}
function pwgHandle(msg, post) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'psc-start') { pwgPscRun(msg, post); return; }
  if (msg.type === 'psc-cancel') { const j = pwgJobs.get(msg.id); if (j) j.cancelled = true; return; }
}
self.onmessage = e => pwgHandle(e.data, m => self.postMessage(m));
