// v75: sonobuoy field design (sim/buoyfield.js) on synthetic single-buoy fields with known answers.
import { bfdLookup, bfdRanges, bfdRuleSpacing, bfdLayout, bfdCombined, bfdScore, bfdSweep, bfdDropPlan, bfdDropWords, bfdGeoFromBox, bfdGeoAbout, BFD_PURPOSES } from '../src/sim/buoyfield.js';

let pass = 0, fail = 0;
const ok = (name, c, info = '') => { if (c) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' ' + info); } };
const NM = 1852;
// a buoy whose chance falls from 1 to 0 around R50 = 3 km
const mk = (R50, w = 400) => { const g = (dx, dy) => 1 / (1 + Math.exp((Math.hypot(dx, dy) - R50) / w)); g.reach = R50 + 12 * w; return g; };
const g = mk(3000);

ok('purposes: barrier, area, ring', Object.keys(BFD_PURPOSES).join() === 'barrier,area,ring');
{ const r = bfdRanges(g, 0.5); ok('range: first zone and furthest at the 50 % point (3 km)', Math.abs(r.median - 3000) <= 50 && Math.abs(r.worst - 3000) <= 50 && Math.abs(r.furthest - 3000) <= 50, JSON.stringify([r.median, r.worst, r.furthest])); }
{ // a convergence-zone-like second annulus: the first zone ends at 2 km, a second zone 8-9 km
  const cz = (dx, dy) => { const r = Math.hypot(dx, dy); return r < 2000 ? 0.9 : r > 8000 && r < 9000 ? 0.7 : 0.05; }; cz.reach = 10000;
  const r = bfdRanges(cz, 0.5); ok('range: first zone stops at the first drop; furthest finds the far annulus', Math.abs(r.median - 1950) <= 60 && r.furthest >= 8900, JSON.stringify([r.median, r.furthest])); }
{ const hole = (dx, dy) => (Math.hypot(dx, dy) < 300 ? 0 : Math.hypot(dx, dy) < 2500 ? 0.8 : 0); hole.reach = 3000;
  ok('range: a blind spot at the buoy does not end the first zone', Math.abs(bfdRanges(hole, 0.5).median - 2500) <= 60); }
ok('rule of thumb: barrier 2 R, area sqrt(3) R', bfdRuleSpacing('barrier', 1000) === 2000 && Math.abs(bfdRuleSpacing('area', 1000) - 1732.05) < 0.1);

// lookups from a planField-like object
{ const F = { uniform: true, extent: 10000, at: (x, y) => { const r = Math.hypot(x, y); return r < 200 ? { inRange: false, pd1: 0, pd2: 0 } : { inRange: true, pd1: r < 4000 ? 0.8 : 0, pd2: r < 6000 ? 0.6 : 0 }; } };
  const gp = bfdLookup(F, 'passive'), ga = bfdLookup(F, 'active'), ge = bfdLookup(F, 'either');
  ok('lookup (uniform water): passive / active / either; the spot under the buoy takes the first computed value', Math.abs(gp(0, 0) - 0.8) < 1e-6 && Math.abs(gp(3000, 0) - 0.8) < 1e-6 && gp(5000, 0) === 0 && Math.abs(ga(5000, 0) - 0.6) < 1e-6 && Math.abs(ge(1000, 0) - 0.92) < 1e-6 && ga.reach >= 6000); }
{ const n = 21, ext = 10500, cell = 1000, pd1 = new Float32Array(n * n), pd2 = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = -ext + (i + 0.5) * cell, y = -ext + (j + 0.5) * cell; pd1[j * n + i] = x > 0 ? 0.7 : 0.1; }
  const gg = bfdLookup({ uniform: false, n, extent: ext, cell, pd1, pd2 }, 'passive');
  ok('lookup (grid): bilinear on the field grid, east half louder', Math.abs(gg(3000, 0) - 0.7) < 1e-6 && Math.abs(gg(-3000, 0) - 0.1) < 1e-6 && gg(20000, 0) === 0); }

// layouts
{ const geo = bfdGeoAbout('barrier', { x: 0, y: 0 }, 20, 90), L = bfdLayout('barrier', geo, 5);
  ok('layout barrier: evenly along the line, half a spacing from each end', L.pts.length === 5 && Math.abs(L.spacing - 4 * NM) < 1e-6 && Math.abs(L.pts[0].x + 8 * NM) < 1e-6 && Math.abs(L.pts[4].x - 8 * NM) < 1e-6 && L.pts.every(p => Math.abs(p.y) < 1e-6)); }
{ const L = bfdLayout('ring', { c: { x: 100, y: 200 }, radius: 5000 }, 8);
  ok('layout ring: on the circle, chord spacing', L.pts.every(p => Math.abs(Math.hypot(p.x - 100, p.y - 200) - 5000) < 1e-6) && Math.abs(L.spacing - 2 * 5000 * Math.sin(Math.PI / 8)) < 1e-6); }
{ const geo = { box: { x0: -10000, y0: -8000, x1: 10000, y1: 8000 } }, L = bfdLayout('area', geo, 12);
  ok('layout area: triangular lattice inside the box, never more than asked', L.pts.length <= 12 && L.pts.length >= 9 && L.pts.every(p => p.x >= -10000 - 1e-6 && p.x <= 10000 + 1e-6 && p.y >= -8000 - 1e-6 && p.y <= 8000 + 1e-6), String(L.pts.length)); }
ok('geometry from a box: barrier on the long centre line; ring half the short side', (() => { const b = { x0: 0, y0: 0, x1: 20000, y1: 6000 }, br = bfdGeoFromBox('barrier', b), rg = bfdGeoFromBox('ring', b); return br.a.y === 3000 && br.b.x === 20000 && rg.radius === 3000 && rg.c.x === 10000; })());

// scoring
ok('combined chance: independent buoys, 1 - prod(1 - p)', Math.abs(bfdCombined(g, [{ x: -3000, y: 0 }, { x: 3000, y: 0 }], 0, 0) - 0.75) < 1e-9);
{ const geo = bfdGeoAbout('barrier', { x: 0, y: 0 }, 20, 90), opt = { purpose: 'barrier', geo, g, possible: 0.1, probable: 0.5, speedKn: 6 };
  const tight = bfdScore(bfdLayout('barrier', geo, 8).pts, opt), loose = bfdScore(bfdLayout('barrier', geo, 2).pts, opt);
  ok('barrier: tight spacing holds every crossing; loose spacing leaves gaps', tight.heldBest > 0.99 && tight.gaps.length === 0 && loose.heldBest < 0.5 && loose.gaps.length > 0, JSON.stringify([tight.heldBest, loose.heldBest]));
  ok('barrier: independent looks never score below the best moment', tight.looks >= tight.best - 1e-9 && loose.looks >= loose.best - 1e-9);
  const sw = bfdSweep({ ...opt, goal: 0.8, nMin: 2, nMax: 12 });
  ok('sweep: the fewest buoys meeting the goal (4 nm apart, about 2.4 detection radii)', sw.pick.why === 'goal' && sw.pick.n === 5 && sw.pick.row.metric >= 0.8 && sw.rows.find(r => r.n === 4).metric < 0.8, `${sw.pick.n} ${sw.pick.why}`);
  ok('sweep: the metric grows with buoys (no aliasing with the test tracks)', sw.rows.every((r, i) => i === 0 || r.metric >= sw.rows[i - 1].metric - 0.02)); }
{ const geo = bfdGeoAbout('area', { x: 0, y: 0 }, 60), sw = bfdSweep({ purpose: 'area', geo, g, goal: 0.8, nMin: 2, nMax: 10 });
  ok('sweep: goal far out of reach -> the most allowed, with a rough number needed', sw.pick.why === 'most' && sw.pick.needed > 10, JSON.stringify([sw.pick.why, sw.pick.needed])); }
{ // a buoy that only hears 9-11 km east of itself: crossings in the western half of a 10 nm line can never be heard, so the field flattens near 50 %
  const sat = (dx, dy) => (dx > 9000 && dx < 11000 && Math.abs(dy) < 2000 ? 0.9 : 0); sat.reach = 11000;
  const geo = bfdGeoAbout('barrier', { x: 0, y: 0 }, 10, 90), sw = bfdSweep({ purpose: 'barrier', geo, g: sat, goal: 0.8, nMin: 2, nMax: 14 });
  ok('sweep: goal unreachable but saturating -> the knee, not the most', sw.pick.why === 'knee' && sw.pick.n < 14, JSON.stringify([sw.pick.why, sw.pick.n])); }
{ const geo = { c: { x: 0, y: 0 }, radius: 6000 }, opt = { purpose: 'ring', geo, g, speedKn: 8, possible: 0.1, probable: 0.5 };
  ok('ring: enough buoys hold every escape; few leave gaps', bfdScore(bfdLayout('ring', geo, 10).pts, opt).heldBest > 0.99 && bfdScore(bfdLayout('ring', geo, 3).pts, opt).gaps.length > 0); }

// drop plan
{ const pts = bfdLayout('barrier', bfdGeoAbout('barrier', { x: 0, y: 0 }, 20, 90), 6).pts, from = { x: -40000, y: 0 }, D = bfdDropPlan(pts, from, 120, 4);
  ok('drop plan: from the near end along the line', D.order.join() === '0,1,2,3,4,5' && Math.abs(D.legsM - 5 * (20 / 6) * NM) < 1, D.order.join());
  ok('drop plan: times at the aircraft speed; window = life - lay time', Math.abs(D.layS - D.legsM / (120 * 0.514444)) < 1e-6 && Math.abs(D.windowS - (4 * 3600 - D.layS)) < 1e-6 && D.transitS > 0);
  const sh = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 1000, y: 0 }, { x: 9000, y: 0 }], D2 = bfdDropPlan(sh, { x: -1000, y: 0 }, 100, 2);
  ok('drop plan: no crossing back and forth (nearest neighbour + 2-opt)', Math.abs(D2.legsM - 10000) < 1, String(D2.legsM));
  ok('drop plan words: lay time, listening window, warning when laying eats the buoy life', /6 drops/.test(bfdDropWords(D, 6)) && /listens for 3 h/.test(bfdDropWords(D, 6)) && /more than half the buoy life/.test(bfdDropWords(bfdDropPlan(pts, from, 20, 1), 6))); }

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
