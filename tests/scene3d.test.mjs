// v77: 3D view geometry (sim/scene3d.js): frame, camera, projection, meshes, picking.
import { s3World, s3Perspective, s3LookAt, s3Mul, s3Project, s3Eye, s3ViewProj, s3Preset, s3DepthColor, s3Terrain, s3Curtain, s3Sheet, s3Polyline, s3Ring, s3SurfaceGrid, s3Pick, s3AutoEx } from '../src/sim/scene3d.js';

let pass = 0, fail = 0;
const ok = (name, c, info = '') => { if (c) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' ' + info); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const NM = 1852;

{ const w = s3World(1000, 2000, 100, 10); ok('world: east = +x, north = -z, depth down = -y times the stretch', near(w[0], 1) && near(w[2], -2) && near(w[1], -1)); }
{ const w = s3World(0, 0, -300, 10); ok('world: an aircraft (negative depth) sits above the surface', w[1] > 0); }
{ const I = s3Mul(s3LookAt([0, 0, 5], [0, 0, 0]), s3Perspective(1, 1, 0.1, 100)); ok('matrix multiply gives 16 numbers', I.length === 16 && I.every(Number.isFinite)); }
// camera looking north (yaw 0): the eye is south of the target (+z), above it
{ const e = s3Eye({ at: [0, 0, 0], dist: 10, yaw: 0, pitch: 30 }); ok('camera yaw 0 sits south of the target and above it', e[2] > 0 && e[1] > 0 && near(e[0], 0, 1e-9), e.join()); }
{ const e = s3Eye({ at: [0, 0, 0], dist: 10, yaw: 90, pitch: 30 }); ok('camera yaw 90 (looking east) sits west of the target', e[0] < 0 && near(e[2], 0, 1e-9)); }
{ const cam = { at: [0, 0, 0], dist: 20, yaw: 0, pitch: 30 }, { vp } = s3ViewProj(cam, 1.5);
  const c = s3Project(vp, [0, 0, 0], 600, 400); ok('projection: the target is at the picture centre', near(c.x, 300, 0.5) && near(c.y, 200, 0.5) && c.visible, JSON.stringify(c));
  const nth = s3Project(vp, s3World(0, 2000, 0, 15), 600, 400); ok('projection: looking north, a point to the north is higher on the screen', nth.y < c.y);
  const est = s3Project(vp, s3World(2000, 0, 0, 15), 600, 400); ok('projection: looking north, east is to the right', est.x > c.x);
  const deep = s3Project(vp, s3World(0, 0, 200, 15), 600, 400); ok('projection: deeper is lower on the screen', deep.y > c.y);
  const behind = s3Project(vp, s3Eye(cam).map((v, i) => v + (i === 2 ? 5 : 0)), 600, 400); ok('projection: a point behind the camera is not visible', !behind.visible); }
{ const b = { x0: -60 * NM, y0: -60 * NM, x1: 60 * NM, y1: 60 * NM };
  const o = s3Preset('overhead', b), q = s3Preset('oblique', b), s = s3Preset('sensor', b, { x: 1000, y: 2000, z: 100, brg: 45 });
  ok('presets: overhead looks straight down, oblique at an angle, the sensor view along the bearing', o.pitch > 85 && q.pitch < 60 && s.yaw === 45 && near(s.at[0], 1));
  const { vp } = s3ViewProj(o, 1); const cs = [[b.x0, b.y0], [b.x1, b.y1]].map(([x, y]) => s3Project(vp, s3World(x, y, 0, 15), 800, 800));
  ok('presets: the overhead view shows the whole area', cs.every(p => p.visible && p.x > 0 && p.x < 800 && p.y > 0 && p.y < 800), JSON.stringify(cs)); }
{ const a = s3DepthColor(50), b = s3DepthColor(4000), l = s3DepthColor(0);
  ok('seabed colour darkens with depth; land is sand', a[2] > b[2] && a.every(v => v >= 0 && v <= 1) && l[0] > l[2]); }
{ const b = { x0: -5000, y0: -5000, x1: 5000, y1: 5000 }, T = s3Terrain(b, 10, (x) => 1000 + x / 10, 10);
  ok('terrain mesh: (n+1)^2 vertices, 6 n^2 indices', T.pos.length === 121 * 3 && T.idx.length === 600 && T.maxDepth === 1500);
  ok('terrain mesh: indices stay inside the vertex list', Math.max(...T.idx) < 121);
  ok('terrain mesh: a west-east slope tilts the normals downhill (east, the deep side)', T.nrm[60 * 3] > 0 && T.nrm[60 * 3 + 1] > 0.5, [T.nrm[180], T.nrm[181]].join());
  const flat = s3Terrain(b, 4, () => 200, 10); ok('terrain mesh: a flat seabed has upward normals', near(flat.nrm[13], 1, 1e-6));
  const L = s3Terrain(b, 4, () => 200, 10, x => x < 0); ok('terrain mesh: land is drawn above the surface', L.pos[1] > 0 && L.pos[L.pos.length - 2] < 0);
  const big = s3Terrain(b, 500, () => 100, 1); ok('terrain mesh: resolution is capped for 16-bit indices', big.n === 180 && big.idx.reduce((a, v) => Math.max(a, v), 0) < 65536); }
{ const C = s3Curtain({ x: 0, y: 0 }, 90, 10000, 1000, 10, 20);
  ok('curtain: runs along the bearing (090 = east), top at the surface, bottom at depth', near(C.pos[40 * 3], 10) && near(C.pos[1], 0) && near(C.pos[4], -10) && near(C.pos[40 * 3 + 2], 0, 1e-9));
  ok('curtain: texture u along range, v down the depth', C.uv[0] === 0 && C.uv[3] === 1 && C.uv[40 * 2] === 1 && C.idx.length === 120); }
{ const S = s3Sheet({ x0: 0, y0: 0, x1: 2000, y1: 2000 }, 100, 10); ok('sheet: four corners at the depth, image top row at the north edge', near(S.pos[1], -1) && near(S.pos[2], -2) && S.uv[1] === 0); }
{ ok('polyline: one segment per pair of points', s3Polyline([[0, 0, 0], [1, 1, 0], [2, 2, 0]], 1).length === 4);
  const r = s3Ring({ x: 0, y: 0 }, 1000, 1, 36); ok('ring: closed, all points on the radius', r.length === 72 && r.every(p => near(Math.hypot(p[0], p[2]), 1, 1e-9)));
  ok('surface grid: lines every step both ways', s3SurfaceGrid({ x0: 0, y0: 0, x1: 10000, y1: 10000 }, 5000, 1).length === 12); }
{ const m = [{ px: 10, py: 10, visible: true, n: 'a' }, { px: 30, py: 10, visible: true, n: 'b' }, { px: 12, py: 12, visible: false, n: 'c' }];
  ok('pick: nearest visible marker within reach', s3Pick(m, 13, 12).n === 'a' && s3Pick(m, 27, 10).n === 'b' && s3Pick(m, 100, 100) === null); }

{ const b = { x0: -60 * NM, y0: -60 * NM, x1: 60 * NM, y1: 60 * NM };
  ok('automatic depth stretch: about 18 for 3000 m over 120 nm, 1 for very deep small areas, capped at 50 for shallow ones', s3AutoEx(b, 3000) === 19 && s3AutoEx({ x0: 0, y0: 0, x1: 1000, y1: 1000 }, 5000) === 1 && s3AutoEx(b, 50) === 50, [s3AutoEx(b, 3000)].join()); }
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
