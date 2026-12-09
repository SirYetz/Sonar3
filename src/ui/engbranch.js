// Engagement branches (v70): fork a paused run and compare. A branch is a set of blue orders (sim/engageOrders.js); the engine is deterministic, so
// a branch forked at time t replays its parent exactly up to t and differs only after the orders given from t on. The active branch's orders are the
// ones in state.engageOrders (the existing orders machinery runs it); state.engageBranches keeps every branch:
//   { active: 'A', list: [{ id: 'A', forkT: 0, orders: [...] }, { id: 'B', forkT: 4980, orders: [...] }, ...] }
// Comparison: one line per branch for the shown seed, and on request a fast-acoustics batch over N seeds per branch (win rates, HVU losses).
// v74: a branch also carries its tactics (sim/engageTactics.js value { sets }, or null): the active branch's are state.engageTactics; a fork
// copies them, and rules edited on a forked branch apply from its fork time (ui/engtactics.js etuEdit adds a set at forkT).
// Pure helpers here (Node-testable); the panel lives in ui/engageui.js.
export const EB_MAX = 6, EB_IDS = 'ABCDEF';
const ebTacOk = v => v === null || v === undefined || (typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length < 200000);
const ebOrdersOk = L => Array.isArray(L) && L.length <= 500 && L.every(o => o && typeof o === 'object' && !Array.isArray(o) && Number.isFinite(o.t));
/** Clean a saved branches value against the active orders; always returns { active, list } with branch A first. */
export function ebClean(v, activeOrders = [], activeTactics = null) {
  const list = [];
  if (v && typeof v === 'object' && Array.isArray(v.list)) for (const b of v.list.slice(0, EB_MAX)) {
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !EB_IDS.includes(b.id) || b.id.length !== 1 || list.some(q => q.id === b.id) || !ebOrdersOk(b.orders) || !ebTacOk(b.tactics)) continue;
    list.push({ id: b.id, forkT: Number.isFinite(b.forkT) && b.forkT >= 0 ? b.forkT : 0, orders: JSON.parse(JSON.stringify(b.orders)), tactics: b.tactics ? JSON.parse(JSON.stringify(b.tactics)) : null });
  }
  if (!list.some(b => b.id === 'A')) list.unshift({ id: 'A', forkT: 0, orders: [], tactics: null });
  list.sort((a, b) => EB_IDS.indexOf(a.id) - EB_IDS.indexOf(b.id));
  const active = v && list.some(b => b.id === v.active) ? v.active : 'A';
  // the active branch's orders are whatever the orders panel holds now
  const cur = list.find(b => b.id === active);
  cur.orders = JSON.parse(JSON.stringify(Array.isArray(activeOrders) ? activeOrders : []));
  cur.tactics = activeTactics ? JSON.parse(JSON.stringify(activeTactics)) : null;
  return { active, list };
}
/** Fork the active branch at time t: the new branch keeps the orders given up to t (later ones belong to the old future) and becomes active. */
export function ebFork(br, t) {
  if (br.list.length >= EB_MAX) return { br, error: `At most ${EB_MAX} branches` };
  const cur = br.list.find(b => b.id === br.active), id = [...EB_IDS].find(c => !br.list.some(b => b.id === c));
  const nb = { id, forkT: Math.max(0, Math.round(t)), orders: cur.orders.filter(o => o.t <= t + 1e-6).map(o => ({ ...o })), tactics: cur.tactics ? JSON.parse(JSON.stringify(cur.tactics)) : null };
  return { br: { active: id, list: [...br.list.map(b => ({ ...b, orders: b.orders.map(o => ({ ...o })) })), nb].sort((a, b) => EB_IDS.indexOf(a.id) - EB_IDS.indexOf(b.id)) }, error: '' };
}
/** Delete a branch (A stays); deleting the active one makes A active. */
export function ebDelete(br, id) {
  if (id === 'A' || !br.list.some(b => b.id === id)) return br;
  const list = br.list.filter(b => b.id !== id);
  return { active: br.active === id ? 'A' : br.active, list };
}
/** Key of a branch's run (same scenario, seed and physics given). */
export const ebKey = (runKey, orders, tactics = null) => `${runKey}|${JSON.stringify(orders)}|${JSON.stringify(tactics || null)}`;
/** Summary of one finished run (the engine's final record) for the branch table. */
export function ebSummary(final) {
  if (!final || !final.outcome) return null;
  const o = final.outcome;
  return { winner: o.winner, cause: o.cause, endTime: final.endTime, blueFired: final.stats && final.stats.blue ? final.stats.blue.fired : null, redFired: final.stats && final.stats.red ? final.stats.red.fired : null };
}
/** Batch rows (ui/engageui.js euRunRow: winner, hvuSunk, blueLost, ...) -> { n, blue, red, draw, hvuSunk, blueLostMean } (fractions 0-1). */
export function ebBatchStats(rows) {
  const n = rows.length, f = p => (n ? rows.filter(p).length / n : 0);
  return { n, blue: f(r => r.winner === 'blue'), red: f(r => r.winner === 'red'), draw: f(r => r.winner !== 'blue' && r.winner !== 'red'), hvuSunk: f(r => r.hvuSunk === true), blueLostMean: n ? rows.reduce((s, r) => s + (r.blueLost || 0), 0) / n : 0 };
}
