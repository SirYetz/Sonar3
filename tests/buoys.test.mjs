import { layPattern, MAX_BUOYS } from '../src/sim/buoys.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), cen = P => ({ x: P.reduce((s, p) => s + p.x, 0) / P.length, y: P.reduce((s, p) => s + p.y, 0) / P.length });
{ const L = layPattern('line', { cx: 1000, cy: -500, n: 5, spacing: 5000, orient: 90 }); ok('line: 5 buoys, spacing 5000 m, east-west, centred', L.length === 5 && L.slice(1).every((p, i) => Math.abs(d(p, L[i]) - 5000) < 1e-6) && L.every(p => Math.abs(p.y + 500) < 1e-6) && Math.abs(cen(L).x - 1000) < 1e-6 && L[4].x > L[0].x); }
{ const L = layPattern('line', { n: 4, spacing: 1000, orient: 0 }); ok('line bearing 000 runs north', L.every(p => Math.abs(p.x) < 1e-6) && L[3].y > L[0].y); }
{ const L = layPattern('line', { n: 3, spacing: 1000, orient: 45 }); ok('line bearing 045 runs north-east', Math.abs(L[2].x - L[0].x - 2000 * Math.SQRT1_2) < 1e-6 && Math.abs(L[2].y - L[0].y - 2000 * Math.SQRT1_2) < 1e-6); }
{ const G = layPattern('grid', { n: 9, spacing: 2000, orient: 90 }); const m = Math.min(...G.flatMap((a, i) => G.slice(i + 1).map(b => d(a, b)))); ok('grid: 9 buoys, nearest spacing 2000 m, centred', G.length === 9 && Math.abs(m - 2000) < 1e-6 && Math.hypot(cen(G).x, cen(G).y) < 1e-6, m); }
{ const T = layPattern('triangle', { n: 12, spacing: 2000 }); const m = Math.min(...T.flatMap((a, i) => T.slice(i + 1).map(b => d(a, b)))); ok('triangle: nearest neighbours are one spacing apart', Math.abs(m - 2000) < 1e-6, m); }
{ const C = layPattern('circle', { n: 8, spacing: 3000 }); const R = d(C[0], { x: 0, y: 0 }); ok('ring: equal radius, neighbours one spacing apart', C.every(p => Math.abs(d(p, { x: 0, y: 0 }) - R) < 1e-6) && Math.abs(d(C[0], C[1]) - 3000) < 1e-6); }
{ ok('single buoy sits at the centre', (p => p.x === 10 && p.y === 20)(layPattern('circle', { cx: 10, cy: 20, n: 1 })[0]) && layPattern('line', { cx: 10, cy: 20, n: 1 })[0].x === 10); }
ok('count is clamped to 1..MAX_BUOYS and rounded', layPattern('line', { n: 999 }).length === MAX_BUOYS && layPattern('line', { n: 0 }).length === 1 && layPattern('line', { n: 2.6 }).length === 3);
ok('bad kind falls back to a line', layPattern('zzz', { n: 3 }).length === 3);
console.log(fails ? fails + ' FAILED' : 'All buoy tests passed'); process.exit(fails ? 1 : 0);
