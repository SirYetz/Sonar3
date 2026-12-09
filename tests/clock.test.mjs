import { movePlatform, stepPlatforms, recordTrails, fmtClock, freshClock, CLOCK_RATES } from '../src/sim/clock.js';
import { DEFAULT_AREA, DEFAULT_PLATFORMS, NM_M } from '../src/sim/area.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const A = JSON.parse(JSON.stringify(DEFAULT_AREA)), P = JSON.parse(JSON.stringify(DEFAULT_PLATFORMS));
{ const r = stepPlatforms(P, 3600, A), o = r.platforms[0], t = r.platforms[1];
  ok('Own ship 10 kn due north for 1 h goes 10 nm north', Math.abs(o.y - 10 * NM_M) < 1 && Math.abs(o.x) < 1e-6, o.y / NM_M);
  ok('Contact 5 kn west for 1 h goes 5 nm west', Math.abs(t.x - (15 - 5) * NM_M) < 1 && Math.abs(t.y - 10 * NM_M) < 1);
  ok('Input platforms are not mutated', P[0].y === 0 && P[1].x === 15 * NM_M); }
{ const a = stepPlatforms(P, 1800, A).platforms, b = stepPlatforms(stepPlatforms(P, 900, A).platforms, 900, A).platforms;
  ok('Stepping is additive (1 x 1800 s = 2 x 900 s)', Math.abs(a[0].y - b[0].y) < 1e-6 && Math.abs(a[1].x - b[1].x) < 1e-6); }
{ const r = stepPlatforms([{ ...P[0], y: 59 * NM_M }], 3 * 3600, A); ok('Platform leaving the area stops at the edge and is reported', r.left.includes('own') && Math.abs(r.platforms[0].y - 60 * NM_M) < 1e-6 && r.platforms[0].speed === 0); }
ok('Zero or negative dt changes nothing', stepPlatforms(P, 0, A).platforms[0].y === 0 && stepPlatforms(P, -5, A).platforms[0].y === 0);
{ const tr = {}; for (let t = 0; t <= 600; t += 10) recordTrails(tr, P, t, 60); ok('Trail recorded once per interval', tr.own.length === 11 && tr.own[1][0] === 60, tr.own.length);
  const big = {}; for (let t = 0; t < 2000; t++) recordTrails(big, P, t * 60, 60, 100); ok('Trail length is capped', big.own.length === 100); }
ok('Clock formatting', fmtClock(0) === 'T+00:00:00' && fmtClock(3725) === 'T+01:02:05');
ok('Fresh clock is stopped at zero and its rate is an offered rate', freshClock().t === 0 && !freshClock().running && CLOCK_RATES.includes(freshClock().rate));
{ const KN = NM_M / 3600, base = { ...P[0], x: 0, y: 0, course: 0, speed: 10 * KN };
  const wp = [{ x: 0, y: 5 * NM_M }, { x: 5 * NM_M, y: 5 * NM_M }];
  const at = t => stepPlatforms([{ ...base, waypoints: wp }], t, A).platforms[0];
  const a = at(1830), b = at(3630), c = at(5400);
  ok('Waypoints: passes the first waypoint after 30 min at 10 kn (5 nm) and is on the east leg',  Math.abs(a.y - 5 * NM_M) < 1 && Math.abs(a.x - 10 * KN * 30) < 1 && a.waypoints.length === 1, `${(a.y / NM_M).toFixed(3)} nm N`);
  ok('Waypoints: turns east for the second leg and arrives after 60 min', Math.abs(b.x - (5 * NM_M + 10 * KN * 30)) < 1 && Math.abs(b.y - 5 * NM_M) < 1 && b.waypoints.length === 0 && Math.abs(b.course - 90) < 1e-6, `course ${b.course}`);
  ok('Waypoints: after the last one it keeps its final heading (east) for the rest of the time', Math.abs(c.x - 10 * NM_M) < 1 && Math.abs(c.y - 5 * NM_M) < 1);
  ok('Waypoints: stepping is additive across waypoint changes', (r => Math.abs(r.x - b.x) < 1 && Math.abs(r.y - b.y) < 1)(stepPlatforms(stepPlatforms([{ ...base, waypoints: wp }], 2000, A).platforms, 1630, A).platforms[0]));
  const sp = stepPlatforms([{ ...base, waypoints: [{ x: 0, y: 1 * NM_M, speed: 20 * KN }, { x: 0, y: 3 * NM_M }] }], 3600, A).platforms[0];
  ok('Waypoint speed applies from that waypoint (1 nm at 10 kn = 6 min, then 20 kn)', (() => { const r = stepPlatforms([{ ...base, waypoints: [{ x: 0, y: 1 * NM_M, speed: 20 * KN }, { x: 0, y: 3 * NM_M }] }], 700, A).platforms[0]; return Math.abs(r.y - (1 * NM_M + 20 * KN * 340)) < 2; })() && sp.speed === 20 * KN);
  const close = movePlatform({ ...base, waypoints: [{ x: 0, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 200 }] }, 60);
  ok('Several waypoints inside one step are all passed using the leftover distance (308.7 m available, 300 m of path, rest on the final heading)', Math.abs(close.y - (200 + 308.667 - 300)) < 0.01 && Math.abs(close.x - 100) < 1e-6, `${close.x.toFixed(1)},${close.y.toFixed(1)}`);
  ok('A waypoint that sets speed 0 stops the platform there', (r => r.speed === 0 && Math.abs(r.y - 1000) < 1e-6)(movePlatform({ ...base, waypoints: [{ x: 0, y: 1000, speed: 0 }] }, 3600)));
  ok('Input platform and its waypoint list are not mutated', (() => { const src = { ...base, waypoints: wp.map(w => ({ ...w })) }; stepPlatforms([src], 3600, A); return src.waypoints.length === 2 && src.y === 0; })()); }
console.log(fails ? fails + ' FAILED' : 'All clock tests passed'); process.exit(fails ? 1 : 0);
