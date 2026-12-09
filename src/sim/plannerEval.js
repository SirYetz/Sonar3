// Shared statistics for the Planner engines (sim/plannerScreen.js, plannerBarrier.js, plannerArea.js, plannerProsecute.js).
// v61: the classic planner's Monte Carlo evaluator was removed with the classic planner; only the Wilson interval stays here.
//
// 95 % Wilson score interval for k successes in n trials (z = 1.96): centre (p + z^2/2n) / (1 + z^2/n), half-width
// z sqrt(p (1 - p) / n + z^2 / 4n^2) / (1 + z^2/n). Unlike the Wald interval it never collapses to +-0 at p = 0 or 1 and stays in [0, 1].
export function plnWilson(k, n, z = 1.96) { if (!(n > 0)) return { lo: 0, hi: 1 }; const p = k / n, z2 = z * z, d = 1 + z2 / n, c = (p + z2 / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / d; return { lo: Math.min(p, Math.max(0, c - h)), hi: Math.max(p, Math.min(1, c + h)) }; } // v73b: lo <= p <= hi exactly (k = n gave hi 0.9999999999999999)
