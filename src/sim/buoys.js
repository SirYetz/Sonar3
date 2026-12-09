// Sonobuoy field layout (pure). Positions are map metres (x east, y north). Spacing is in metres here; the UI works in nm.
// kind: 'line' (barrier, n buoys in a row), 'grid' (n buoys filled row by row into a near-square grid), 'triangle' (staggered rows, n buoys),
// 'circle' (n buoys on a ring of radius = spacing * n / (2 pi), so neighbours are `spacing` apart), 'arc' not provided yet.
// orient: bearing in degrees (clockwise from north) along which the line / first row runs. Returns [{x, y}] centred on (cx, cy).
export const BUOY_PATTERNS = { line: 'Barrier (line)', grid: 'Square grid', triangle: 'Staggered (triangular)', circle: 'Ring' };
export const MAX_BUOYS = 40;
export function layPattern(kind, { cx = 0, cy = 0, n = 5, spacing = 9260, orient = 90 } = {}) {
  n = Math.max(1, Math.min(MAX_BUOYS, Math.round(n))); spacing = Math.max(1, spacing);
  const u = [], a = orient * Math.PI / 180, ex = Math.sin(a), ey = Math.cos(a), px = Math.cos(a), py = -Math.sin(a);   // e = along the row, p = across (to the right of travel)
  if (kind === 'circle') { const R = n === 1 ? 0 : spacing / (2 * Math.sin(Math.PI / n)); for (let k = 0; k < n; k++) { const t = 2 * Math.PI * k / n; u.push([R * Math.sin(t + a), R * Math.cos(t + a)]); } return u.map(([x, y]) => ({ x: cx + x, y: cy + y })); }
  let pts;   // in (along, across) coordinates
  if (kind === 'grid') { const cols = Math.ceil(Math.sqrt(n)); pts = Array.from({ length: n }, (_, k) => [(k % cols) * spacing, Math.floor(k / cols) * spacing]); }
  else if (kind === 'triangle') { const cols = Math.ceil(Math.sqrt(n * 1.15)); pts = Array.from({ length: n }, (_, k) => { const r = Math.floor(k / cols); return [(k % cols) * spacing + (r % 2 ? spacing / 2 : 0), r * spacing * Math.sqrt(3) / 2]; }); }
  else pts = Array.from({ length: n }, (_, k) => [k * spacing, 0]);
  const mA = pts.reduce((s, q) => s + q[0], 0) / n, mP = pts.reduce((s, q) => s + q[1], 0) / n;
  return pts.map(([al, ac]) => ({ x: cx + (al - mA) * ex + (ac - mP) * px, y: cy + (al - mA) * ey + (ac - mP) * py }));
}
