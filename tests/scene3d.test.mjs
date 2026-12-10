// v77: 3D view geometry (sim/scene3d.js): frame, camera, projection, meshes, picking.
import { s3World, s3Perspective, s3LookAt, s3Mul, s3Project, s3Eye, s3ViewProj, s3Preset, s3DepthColor, s3Terrain, s3Curtain, s3Sheet, s3Polyline, s3Ring, s3SurfaceGrid, s3Pick, s3AutoEx, s3VolSlice, s3VolValue, s3VolBottom, s3InWedge, s3CutFace, s3WallImage, s3Wall, s3CutQuads, s3FaceRays } from '../src/sim/scene3d.js';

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
const J = o => JSON.stringify(o);
// v83 cutaway block: an analytic field (value = bearing index * 10 + row, so every cell says where it came from), seabed 2500 m except bearing 4 (500 m)
{ const nr = 50, nz = 40, dr = 1000, dz = 100, K = 8, brgs = Array.from({ length: K }, (_, k) => k * 45);
  const vol = { o: { x: 1000, y: -2000 }, brgs, nr, nz, dr, dz, fields: { lay: brgs.map((b, k) => { const a = new Float32Array(nz * nr); for (let i = 0; i < nz; i++) for (let j = 0; j < nr; j++) a[i * nr + j] = k * 10 + i; return a; }) },
    bottom: brgs.map((b, k) => new Float32Array(nr).fill(k === 4 ? 500 : 2500)) };
  const red = v => [255, 0, 0], at = (A, w, x, y) => A[(y * w + x) * 4 + 3];
  ok('wedge test: inside / outside, across north', s3InWedge(10, 350, 45) && s3InWedge(350, 350, 45) && !s3InWedge(35, 350, 45) && !s3InWedge(349, 350, 45) && !s3InWedge(10, 0, 0));
  ok('value between bearings is interpolated (22.5 deg = halfway between bearing 0 and 1), null below the seabed', Math.abs(s3VolValue(vol, 'lay', 22.5, 3, 5) - 8) < 1e-6 && s3VolValue(vol, 'lay', 180, 10, 5) === null && Math.abs(s3VolBottom(vol, 157.5, 3) - 1500) < 1e-6);
  const F = s3CutFace(vol, 'lay', 2, 1000, red);
  ok('cut face: transparent above the lid (1000 m = row 10) and below the seabed (2500 m), solid between', at(F, nr, 5, 9) === 0 && at(F, nr, 5, 10) === 255 && at(F, nr, 5, 24) === 255 && at(F, nr, 5, 25) === 0);
  const F4 = s3CutFace(vol, 'lay', 4, 1000, red); let any4 = 0; for (let k = 3; k < F4.length; k += 4) any4 += F4[k];
  ok('cut face where the seabed is above the lid: empty', any4 === 0);
  const Wc = s3WallImage(vol, 'lay', 90, 270, 54, 300, v => [v, 0, 0]);
  ok('outer wall image: 54 bearings from 090, value of the bearing it stands on at the last range, empty above the lid and below the seabed', at(Wc, 54, 0, 3 - 1) === 0 && at(Wc, 54, 0, 3) === 255 && Wc[(5 * 54 + 0) * 4] === Math.round(s3VolValue(vol, 'lay', 90 + 270 * 0.5 / 54, 5, nr - 1)) && at(Wc, 54, 18, 10) === 0, J([at(Wc, 54, 18, 10), s3VolBottom(vol, 90 + 270 * 18.5 / 54, nr - 1)]));
  const M = s3Wall(vol.o, 50000, 90, 270, 4000, 10, 54), P0 = [M.pos[0], M.pos[1], M.pos[2]], P1 = [M.pos[3], M.pos[4], M.pos[5]], Pe = [M.pos[54 * 6], M.pos[54 * 6 + 1], M.pos[54 * 6 + 2]];
  ok('outer wall mesh: starts due east of the sensor at the surface and 4000 m (x10), ends due north', Math.abs(P0[0] - 51) < 1e-3 && Math.abs(P0[1]) < 1e-6 && Math.abs(P0[2] - 2) < 1e-3 && Math.abs(P1[1] + 40) < 1e-3 && Math.abs(Pe[0] - 1) < 1e-3 && Math.abs(Pe[2] - (2 - 50)) < 1e-3 && M.idx.length === 54 * 6);
  const S = s3VolSlice(vol, 'lay', 300, 100, red, { b0: 0, w: 90 }); const px = (e, n) => at(S, 100, Math.round((e + 1) / 2 * 100 - 0.5), Math.round((1 - n) / 2 * 100 - 0.5));
  ok('lid (slice with the wedge cut out): north-east quarter empty, the rest solid', px(0.4, 0.4) === 0 && px(-0.4, 0.4) === 255 && px(0.4, -0.4) === 255 && px(-0.4, -0.4) === 255);
  const vr = { ...vol, rays: brgs.map(() => [{ pts: [0, 100, 25000, 2000, 60000, 100], cls: 2 }, { pts: [0, 100, 49000, 100], cls: 0 }]) };
  const FR = s3FaceRays(vr, 2, 1, 10, 500), FR2 = s3FaceRays(vr, 2, -1, 10, 500);
  ok('face rays: on the face at 090 (east), moved 500 m into the wedge (south of the face for the first face, north for the second), stopped at the last range', FR.pts.length === 2 * FR.cls.length && FR.cls.length === 3 && Math.abs(FR.pts[0][2] - (2 + 0.5)) < 1e-6 && Math.abs(FR2.pts[0][2] - (2 - 0.5)) < 1e-6 && Math.abs(FR.pts[1][0] - (1 + 25)) < 1e-6 && Math.abs(FR.pts[1][1] + 20) < 1e-6 && Math.abs(FR.pts[3][0] - (1 + 50)) < 1e-6 && FR.cls[0] === 2 && FR.cls[2] === 0 && s3FaceRays(vol, 2, 1, 10, 500).pts.length === 0 && FR.loss.length === FR.cls.length && s3FaceRays(vr, 2, 1, 10, 500, 2).cls.length === 2, J(FR.pts.slice(0, 4)));
  const FL = s3FaceRays(vr, 2, 1, 10, 500, 1, 1050), z = p => -p[1] * 100;
  ok('face rays below the lid only: a ray from 100 m down to 2000 m starts on the lid (1050 m) at the right range; a ray staying at 100 m is dropped', FL.cls.length === 2 && Math.abs(z(FL.pts[0]) - 1050) < 1e-6 && Math.abs((FL.pts[0][0] - 1) - 12.5) < 1e-6 && FL.pts.every(p => z(p) >= 1050 - 1e-6), J(FL.pts.slice(0, 2)));
  const Q = s3CutQuads(vol, 'lay', 1000, { k0: 0, k1: 2 }, 10, 36, 25, 15), lid = Q.filter(q => Math.abs(q.p[0][1] + 10) < 1e-6 && Math.abs(q.p[2][1] + 10) < 1e-6);
  const faceE = Q.filter(q => Math.abs(q.p[0][2] - q.p[1][2]) < 1e-6 && Math.abs(q.p[0][2] - 2) < 1e-6 && q.p[0][1] !== q.p[2][1]);
  ok('simple-drawing quads: lid only outside the 000-090 wedge and not where the seabed is above the lid; faces on 000 and 090 from the lid down', lid.length > 300 && lid.every(q => { const c = q.p.reduce((a, p) => [a[0] + p[0] / 4, a[1] + p[2] / 4], [0, 0]), b = (Math.atan2(c[0] - 1, -(c[1] - 2)) / Math.PI * 180 + 360) % 360; return !s3InWedge(b, 0, 90); }) && faceE.length > 50 && faceE.every(q => q.p.every(p => p[1] <= -10 + 1e-6)), J({ lid: lid.length, faceE: faceE.length, n: Q.length }));
}
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
