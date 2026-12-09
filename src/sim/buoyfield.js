// Sonobuoy field design (v75): how far apart, how many, how deep, and in what order to drop, from the same propagation and detection chain as the
// Section and the force coverage map. Pure (no DOM); the Scenario tab (ui/plan.js) computes one buoy's plan-view field (sim/planfield.js) and
// passes it here.
//
// MODEL AND LIMITS (shown to the user):
//  - One buoy's detection field is computed at the field's centre and moved, unchanged, to every buoy position (the water and seabed are assumed
//    the same across the field). Force coverage after laying the field recomputes every buoy at its own position.
//  - Buoys are independent: the chance that at least one of them detects at a point is 1 - prod(1 - p_i), as in the force coverage map.
//  - Moving targets (barrier crossing, escape from a datum) are scored two ways, as in the coverage map's "over time" option:
//      best moment   = the best single-look chance anywhere along the track (a floor: a target is at least that likely to be heard);
//      looks         = 1 - prod(1 - P) over looks every tCorr seconds along the track (independent looks; optimistic, a ceiling).
//    The truth lies between. Recommendations use the best-moment floor (conservative).
//  - A static target in an area is scored by single-look coverage (share of the box at or above the probable threshold).
// Every number here is a generic [placeholder]; nothing describes a real buoy.
export const BFD_PURPOSES = { barrier: 'Barrier across a transit', area: 'Cover an area', ring: 'Ring round a datum' };
export const BFD_TCORR_S = 300;
export const BFD_MAX_BUOYS = 40;
export const BFD_LIFE_H = 4;
const BFD_NM = 1852, BFD_KN = 0.514444;
const bfdHyp = Math.hypot;

/**
 * Single-buoy chance at an offset, from a planField result F (sim/planfield.js) and a mode ('passive' | 'active' | 'either'). Uniform water: a
 * table in range from F.at along one bearing (100 m steps); otherwise bilinear on F's grid. Returns g(dx, dy) -> 0-1, plus reach (m) beyond which g = 0.
 */
export function bfdLookup(F, mode = 'passive') {
  const pick = v => (mode === 'active' ? v.pd2 : mode === 'either' ? 1 - (1 - v.pd1) * (1 - v.pd2) : v.pd1);
  if (F.uniform && typeof F.at === 'function') {
    const step = 100, n = Math.ceil(F.extent / step) + 2, tab = new Float32Array(n);
    let reach = 0;
    let firstIn = -1;
    for (let k = 0; k < n; k++) { const v = F.at(0, Math.max(1, k * step)); tab[k] = v.inRange ? pick(v) : 0; if (v.inRange && firstIn < 0) firstIn = k; if (tab[k] > 1e-4) reach = k * step; }
    /* the field starts half a range bin out: the buoy's own spot takes the first computed value */
    for (let k = 0; k < firstIn; k++) tab[k] = tab[firstIn];
    const g = (dx, dy) => { const r = bfdHyp(dx, dy) / step; if (r >= n - 1) return 0; const j = Math.floor(r), t = r - j; return tab[j] * (1 - t) + tab[j + 1] * t; };
    g.reach = reach + step; g.profile = tab; g.step = step;
    return g;
  }
  const N = F.n, cell = F.cell, ext = F.extent, P = new Float32Array(N * N);
  let reach = 0;
  for (let i = 0; i < N * N; i++) {
    P[i] = mode === 'active' ? F.pd2[i] : mode === 'either' ? 1 - (1 - F.pd1[i]) * (1 - F.pd2[i]) : F.pd1[i];
    if (P[i] > 1e-4) { const x = -ext + ((i % N) + 0.5) * cell, y = -ext + (Math.floor(i / N) + 0.5) * cell; reach = Math.max(reach, bfdHyp(x, y)); }
  }
  const g = (dx, dy) => {
    const fx = (dx + ext) / cell - 0.5, fy = (dy + ext) / cell - 0.5;
    if (fx < 0 || fy < 0 || fx >= N - 1 || fy >= N - 1) return 0;
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, a = j * N + i;
    return (P[a] * (1 - tx) + P[a + 1] * tx) * (1 - ty) + (P[a + N] * (1 - tx) + P[a + N + 1] * tx) * ty;
  };
  g.reach = reach + cell;
  return g;
}
/** One buoy's detection range at a threshold, from the lookup: per bearing the first range where the chance drops below it, and the furthest range above it. */
export function bfdRanges(g, threshold = 0.5, nBrg = 36) {
  const step = 50, out = [];
  for (let k = 0; k < nBrg; k++) {
    const b = 2 * Math.PI * k / nBrg, sx = Math.sin(b), sy = Math.cos(b);
    /* first zone: the end of the first stretch at or above the threshold (wherever it starts); furthest: the last range above it */
    let first = 0, far = 0, state = 0;
    for (let r = step; r <= g.reach; r += step) { const p = g(r * sx, r * sy); if (p >= threshold) { far = r; if (state < 2) { first = r; state = 1; } } else if (state === 1) state = 2; }
    out.push({ brg: 360 * k / nBrg, first, far });
  }
  const f = out.map(o => o.first).sort((a, b) => a - b);
  return { perBearing: out, worst: f[0], median: f[Math.floor(f.length / 2)], best: f[f.length - 1], furthest: Math.max(...out.map(o => o.far)) };
}
/** Spacing rules of thumb from one buoy's first-zone range R (m): barrier = 2 R (touching), area = sqrt(3) R (triangular lattice, no gaps), ring = 2 R. */
export const bfdRuleSpacing = (purpose, R) => (purpose === 'area' ? Math.sqrt(3) * R : 2 * R);

// ---------------- layouts ----------------
/**
 * Positions for a purpose and n buoys. geo: barrier { a: {x,y}, b: {x,y} }; area { box: {x0,y0,x1,y1} }; ring { c: {x,y}, radius }.
 * Returns { pts: [{x, y}], spacing (m) }.
 */
export function bfdLayout(purpose, geo, n) {
  n = Math.max(1, Math.min(BFD_MAX_BUOYS, Math.round(n)));
  if (purpose === 'barrier') {
    const L = bfdHyp(geo.b.x - geo.a.x, geo.b.y - geo.a.y), s = L / n, ux = (geo.b.x - geo.a.x) / (L || 1), uy = (geo.b.y - geo.a.y) / (L || 1);
    return { pts: Array.from({ length: n }, (_, k) => ({ x: geo.a.x + ux * s * (k + 0.5), y: geo.a.y + uy * s * (k + 0.5) })), spacing: s };
  }
  if (purpose === 'ring') {
    const R = geo.radius, pts = n === 1 ? [{ ...geo.c }] : Array.from({ length: n }, (_, k) => ({ x: geo.c.x + R * Math.sin(2 * Math.PI * k / n), y: geo.c.y + R * Math.cos(2 * Math.PI * k / n) }));
    return { pts, spacing: n > 1 ? 2 * R * Math.sin(Math.PI / n) : 0 };
  }
  // area: triangular lattice clipped to the box; the spacing is bisected so the count is as close to n as it gets (never above n)
  const B = geo.box, x0 = Math.min(B.x0, B.x1), x1 = Math.max(B.x0, B.x1), y0 = Math.min(B.y0, B.y1), y1 = Math.max(B.y0, B.y1), W = x1 - x0, H = y1 - y0;
  const lat = s => {
    const pts = [], dy = s * Math.sqrt(3) / 2, rows = Math.max(1, Math.floor(H / dy) + 1), oy = y0 + (H - (rows - 1) * dy) / 2;
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? s / 2 : 0, cols = Math.max(1, Math.floor((W - off) / s) + 1), ox = x0 + off + (W - off - (cols - 1) * s) / 2;
      for (let c = 0; c < cols; c++) pts.push({ x: ox + c * s, y: oy + r * dy });
    }
    return pts;
  };
  if (n === 1) return { pts: [{ x: (x0 + x1) / 2, y: (y0 + y1) / 2 }], spacing: 0 };
  let lo = 10, hi = Math.max(W, H) * 2 + 10, best = null;
  for (let k = 0; k < 60; k++) { const s = (lo + hi) / 2, p = lat(s); if (p.length > n) lo = s; else { hi = s; best = { pts: p, spacing: s }; } }
  return best || { pts: lat(hi), spacing: hi };
}

// ---------------- scoring ----------------
/** Chance that at least one buoy detects at (x, y): 1 - prod(1 - g). */
export function bfdCombined(g, pts, x, y) {
  let q = 1;
  for (const b of pts) { const dx = x - b.x, dy = y - b.y; if (Math.abs(dx) > g.reach || Math.abs(dy) > g.reach) continue; const p = g(dx, dy); if (p > 0) q *= 1 - Math.min(1, p); }
  return 1 - q;
}
// tracks of a purpose: [{ x0, y0, x1, y1 }] (straight, map metres)
function bfdTracks(purpose, geo, reach) {
  const T = [];
  if (purpose === 'barrier') {
    /* tracks no further apart than a sixth of one buoy's reach (60-600 of them), so they cannot line up with the buoys; each runs 1.5 reach + 500 m
       either side of the line (beyond that no buoy hears it, so longer tracks change nothing) */
    const L = bfdHyp(geo.b.x - geo.a.x, geo.b.y - geo.a.y) || 1, ux = (geo.b.x - geo.a.x) / L, uy = (geo.b.y - geo.a.y) / L, nx = uy, ny = -ux, run = 1.5 * reach + 500;
    const K = Math.max(60, Math.min(600, Math.ceil(L / Math.max(50, reach / 6))));
    for (let k = 0; k < K; k++) {
      const f = (k + 0.5) / K, cx = geo.a.x + ux * L * f, cy = geo.a.y + uy * L * f;
      for (const a of [-30, 0, 30]) { const r = a * Math.PI / 180, dx = nx * Math.cos(r) + ux * Math.sin(r), dy = ny * Math.cos(r) + uy * Math.sin(r); T.push({ x0: cx - dx * run, y0: cy - dy * run, x1: cx + dx * run, y1: cy + dy * run, f }); }
    }
  } else if (purpose === 'ring') {
    const run = geo.radius + 1.5 * reach + 500, K = Math.max(72, Math.min(720, Math.ceil(2 * Math.PI * geo.radius / Math.max(50, reach / 6))));
    for (let k = 0; k < K; k++) { const b = 2 * Math.PI * (k + 0.5) / K; T.push({ x0: geo.c.x, y0: geo.c.y, x1: geo.c.x + run * Math.sin(b), y1: geo.c.y + run * Math.cos(b), f: (k + 0.5) / K }); }
  }
  return T;
}
/**
 * Score a layout. o: { purpose, geo, g, possible, probable, speedKn (target), tCorrS }. Returns, for moving targets (barrier, ring):
 *   { best (mean best-moment chance), looks (mean independent-looks chance), heldBest (share of tracks whose best moment reaches probable), gaps: [f 0-1 along
 *   the line / round the ring where the best moment stays under possible] }; for an area: { green, yellow, red, mean } shares of the box.
 */
export function bfdScore(pts, o) {
  const g = o.g, lo = o.possible ?? 0.1, hi = o.probable ?? 0.5;
  if (o.purpose === 'area') {
    const B = o.geo.box, x0 = Math.min(B.x0, B.x1), x1 = Math.max(B.x0, B.x1), y0 = Math.min(B.y0, B.y1), y1 = Math.max(B.y0, B.y1), N = 41;
    let gr = 0, ye = 0, re = 0, sum = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const p = bfdCombined(g, pts, x0 + (i + 0.5) * (x1 - x0) / N, y0 + (j + 0.5) * (y1 - y0) / N); sum += p; if (p >= hi) gr++; else if (p >= lo) ye++; else re++; }
    const m = N * N;
    return { green: gr / m, yellow: ye / m, red: re / m, mean: sum / m, metric: gr / m };
  }
  const step = Math.max(25, Math.min(500, g.reach / 40)), lookM = Math.max(200, (o.speedKn || 6) * BFD_KN * (o.tCorrS || BFD_TCORR_S)), T = bfdTracks(o.purpose, o.geo, g.reach);
  let sB = 0, sL = 0, held = 0; const gaps = [];
  for (const t of T) {
    const L = bfdHyp(t.x1 - t.x0, t.y1 - t.y0), ns = Math.max(2, Math.ceil(L / step)), every = Math.max(1, Math.round(lookM / step));
    let best = 0, q = 1;
    for (let k = 0; k <= ns; k++) { const f = k / ns, p = bfdCombined(g, pts, t.x0 + (t.x1 - t.x0) * f, t.y0 + (t.y1 - t.y0) * f); if (p > best) best = p; if (k % every === 0) q *= 1 - p; }
    sB += best; sL += 1 - q; if (best >= hi) held++; else if (best < lo) gaps.push(t.f);
  }
  const m = T.length || 1;
  /* gaps: places (fractions along the line / round the ring, to 1/40) where tracks stay under possible */
  return { best: sB / m, looks: sL / m, heldBest: held / m, gaps: [...new Set(gaps.map(f => Math.round(f * 40) / 40))].sort((a, b) => a - b), metric: held / m };
}
/**
 * Sweep the number of buoys. o: score options + { nMin, nMax, goal (0-1, on the metric: share of tracks held at probable on the best moment, or
 * share of the area at probable) }. Returns { rows: [{ n, spacing, ...score, gain }], pick: { n, why } }: the fewest buoys that meet the goal, else
 * the knee (the last buoy that still adds 3 points or more), else the most.
 */
export function bfdSweep(o) {
  const rows = [], nMin = Math.max(1, o.nMin || 2), nMax = Math.min(BFD_MAX_BUOYS, Math.max(nMin, o.nMax || 20));
  for (let n = nMin; n <= nMax; n++) {
    const L = bfdLayout(o.purpose, o.geo, n);
    if (o.purpose === 'area' && rows.length && L.pts.length === rows[rows.length - 1].count) continue;
    const s = bfdScore(L.pts, o);
    rows.push({ n, count: L.pts.length, spacing: L.spacing, ...s, gain: rows.length ? s.metric - rows[rows.length - 1].metric : s.metric, pts: L.pts });
  }
  const goal = o.goal ?? 0.8, meet = rows.find(r => r.metric >= goal - 1e-9);
  if (meet) return { rows, pick: { n: meet.count, row: meet, why: 'goal' } };
  // goal not met: the knee is the first number within 3 points of the best reached (more adds little); if that is the last row the field is still
  // growing, so say so and estimate the number needed (linear in buoys from the last row: a rough guide, not a promise)
  // flattened = the last three rows added under a tenth of what the field reached (and it reached something)
  const last = rows[rows.length - 1], top = Math.max(...rows.map(r => r.metric)), knee = rows.find(r => r.metric >= top - 0.03) || last;
  const back = rows[Math.max(0, rows.length - 4)], flat = rows.length >= 4 && top > 0.02 && last.metric - back.metric < 0.1 * top;
  if (flat && knee !== last) return { rows, pick: { n: knee.count, row: knee, why: 'knee', top } };
  return { rows, pick: { n: last.count, row: last, why: 'most', needed: last.metric > 1e-3 ? Math.ceil(last.count * goal / last.metric) : null } };
}

// ---------------- drop plan and field life ----------------
/**
 * Drop order and timing for an aircraft from `from` at speedKn: nearest neighbour then 2-opt on the open route. lifeH: buoy life.
 * Returns { order: [index], legsM, dropT: [s after the first drop for each buoy in order], transitS (to the first drop), layS (first to last drop),
 * lifeS, windowS (all buoys alive: life - lay time), firstDiesS (after the first drop) }.
 */
export function bfdDropPlan(pts, from, speedKn = 120, lifeH = BFD_LIFE_H) {
  const n = pts.length; if (!n) return { order: [], dropT: [], transitS: 0, layS: 0, lifeS: lifeH * 3600, windowS: lifeH * 3600, firstDiesS: lifeH * 3600, legsM: 0 };
  const d = (a, b) => bfdHyp(a.x - b.x, a.y - b.y), left = new Set(pts.keys()), order = [];
  let cur = from || pts[0];
  while (left.size) { let k = -1, bd = Infinity; for (const i of left) { const v = d(cur, pts[i]); if (v < bd - 1e-9 || (Math.abs(v - bd) < 1e-9 && i < k)) { bd = v; k = i; } } order.push(k); left.delete(k); cur = pts[k]; }
  // 2-opt on the open path (the start point fixed in front)
  const P = i => (i < 0 ? (from || pts[order[0]]) : pts[order[i]]);
  let improved = true, guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const a = P(i - 1), b = P(i), c = P(j), e = j + 1 < n ? P(j + 1) : null;
      const before = d(a, b) + (e ? d(c, e) : 0), after = d(a, c) + (e ? d(b, e) : 0);
      if (after < before - 1) { const seg = order.slice(i, j + 1).reverse(); order.splice(i, seg.length, ...seg); improved = true; }
    }
  }
  const v = Math.max(1, speedKn) * BFD_KN, dropT = [0];
  let legs = 0;
  for (let k = 1; k < n; k++) { const L = d(pts[order[k - 1]], pts[order[k]]); legs += L; dropT.push(legs / v); }
  const transitS = from ? d(from, pts[order[0]]) / v : 0, layS = dropT[n - 1], lifeS = lifeH * 3600;
  return { order, dropT, legsM: legs, transitS, layS, lifeS, windowS: Math.max(0, lifeS - layS), firstDiesS: lifeS };
}
/** Plain words for a drop plan (times from the aircraft's start). */
export function bfdDropWords(D, n) {
  const m = s => `${Math.round(s / 60)} min`, h = s => `${Math.floor(s / 3600)} h ${String(Math.round(s % 3600 / 60)).padStart(2, '0')} min`;
  if (!n) return '';
  return `${n} drops: ${m(D.transitS)} to the first, ${m(D.layS)} to lay them all (${(D.legsM / BFD_NM).toFixed(1)} nm of drop legs). The whole field listens for ${D.windowS > 0 ? h(D.windowS) : 'no time at all'}: the first buoy dies ${h(D.firstDiesS)} after it lands${D.windowS < 0.5 * D.lifeS ? '; laying takes more than half the buoy life, so consider a faster aircraft, fewer buoys or two aircraft' : ''}.`;
}
/** Geometry of a purpose from a box (map metres): barrier = the box's long centre line; area = the box; ring = its centre and half the short side. */
export function bfdGeoFromBox(purpose, box) {
  const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (purpose === 'area') return { box: { x0, y0, x1, y1 } };
  if (purpose === 'ring') return { c: { x: cx, y: cy }, radius: Math.min(x1 - x0, y1 - y0) / 2 };
  return x1 - x0 >= y1 - y0 ? { a: { x: x0, y: cy }, b: { x: x1, y: cy } } : { a: { x: cx, y: y0 }, b: { x: cx, y: y1 } };
}
/** Geometry of a purpose about a centre: barrier of length sizeNm along bearing; square area of side sizeNm turned to bearing (axis-aligned box); ring of radius sizeNm. */
export function bfdGeoAbout(purpose, c, sizeNm, bearing = 90) {
  const S = sizeNm * BFD_NM, b = bearing * Math.PI / 180;
  if (purpose === 'barrier') return { a: { x: c.x - S / 2 * Math.sin(b), y: c.y - S / 2 * Math.cos(b) }, b: { x: c.x + S / 2 * Math.sin(b), y: c.y + S / 2 * Math.cos(b) } };
  if (purpose === 'ring') return { c: { x: c.x, y: c.y }, radius: S };
  return { box: { x0: c.x - S / 2, y0: c.y - S / 2, x1: c.x + S / 2, y1: c.y + S / 2 } };
}
