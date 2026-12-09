// 3D view geometry (v77): pure maths and mesh builders for ui/view3d.js. No DOM, no WebGL; Node-testable. Prefix s3.
// WORLD FRAME: kilometres. x east, y up, z SOUTH (so map north = -z and the frame is right-handed). A map point (x, y) in metres with depth d
// (metres, positive down; negative = altitude, as platform z in sim/area.js) is world (x / 1000, -d / 1000 * ex, -y / 1000), where ex is the
// depth exaggeration (the sea is a few km deep and the area 120 nm wide, so true scale would be a flat sheet).
export const S3_DEG = Math.PI / 180;
/** Map metres + depth to world km. */
export const s3World = (x, y, d, ex) => [x / 1000, -d / 1000 * ex, -y / 1000];

// ---------------- 4x4 matrices (column-major, as WebGL expects) ----------------
export function s3Perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far), m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) * nf; m[11] = -1; m[14] = 2 * far * near * nf;
  return m;
}
export function s3LookAt(eye, at, up = [0, 1, 0]) {
  let zx = eye[0] - at[0], zy = eye[1] - at[1], zz = eye[2] - at[2]; let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx; l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx, m = new Float32Array(16);
  m[0] = xx; m[1] = yx; m[2] = zx; m[4] = xy; m[5] = yy; m[6] = zy; m[8] = xz; m[9] = yz; m[10] = zz;
  m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]); m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]); m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]); m[15] = 1;
  return m;
}
export function s3Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
/** Project a world point with a view-projection matrix to pixels: { x, y, depth (0 near - 1 far), visible }. */
export function s3Project(m, p, w, h) {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14], wc = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  if (wc <= 1e-6) return { x: NaN, y: NaN, depth: 2, visible: false };
  const nx = x / wc, ny = y / wc, nz = z / wc;
  return { x: (nx + 1) / 2 * w, y: (1 - ny) / 2 * h, depth: (nz + 1) / 2, visible: nz >= -1 && nz <= 1 && Math.abs(nx) <= 1.2 && Math.abs(ny) <= 1.2 };
}

// ---------------- camera ----------------
/** An orbit camera: { at: [x, y, z] (world km), dist (km), yaw (deg, 0 = looking north), pitch (deg below horizontal, 5-89) }. */
export function s3Eye(cam) {
  const yaw = cam.yaw * S3_DEG, pit = Math.max(2, Math.min(89.5, cam.pitch)) * S3_DEG, c = Math.cos(pit);
  // looking toward bearing `yaw`: the eye sits behind the target on the reciprocal bearing
  return [cam.at[0] - Math.sin(yaw) * c * cam.dist, cam.at[1] + Math.sin(pit) * cam.dist, cam.at[2] + Math.cos(yaw) * c * cam.dist];
}
/** View-projection matrix of a camera for a canvas aspect. */
export function s3ViewProj(cam, aspect) {
  const eye = s3Eye(cam), near = Math.max(0.05, cam.dist / 500), far = cam.dist * 8 + 400;
  return { vp: s3Mul(s3Perspective(45 * S3_DEG, aspect, near, far), s3LookAt(eye, cam.at)), eye };
}
/** Camera presets for a bounds { x0, y0, x1, y1 } (map metres) and a focus point (map metres). */
export function s3Preset(kind, b, focus = null, ex = 15, maxDepth = 0) {
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, span = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 1000, mid = maxDepth * 0.35;
  if (kind === 'overhead') return { at: s3World(cx, cy, 0, ex), dist: span * 1.25, yaw: 0, pitch: 89 };
  if (kind === 'sensor' && focus) return { at: s3World(focus.x, focus.y, Math.max(0, focus.z || 0), ex), dist: span * 0.35, yaw: focus.brg ?? 0, pitch: 22 };
  return { at: s3World(cx, cy, mid, ex), dist: span * 1.15, yaw: 20, pitch: 32 };
}
/** Automatic depth stretch: the deepest water about a quarter of the area's width on screen (1-50; about 18 for 3000 m over 120 nm). */
export const s3AutoEx = (b, maxDepth) => Math.max(1, Math.min(50, Math.round(0.25 * Math.max(b.x1 - b.x0, b.y1 - b.y0) / Math.max(50, maxDepth))));

// ---------------- meshes ----------------
const S3_DEEP = [[0, [174, 206, 222]], [200, [132, 178, 204]], [1000, [80, 128, 168]], [3000, [44, 82, 124]], [6000, [22, 44, 76]]];
/** Seabed colour (rgb 0-1) for a depth in metres; land (depth <= 0) is sand. */
export function s3DepthColor(d) {
  if (d <= 0) return [0.73, 0.66, 0.5];
  let k = 0; while (k < S3_DEEP.length - 2 && d > S3_DEEP[k + 1][0]) k++;
  const [d0, c0] = S3_DEEP[k], [d1, c1] = S3_DEEP[k + 1], t = Math.max(0, Math.min(1, (d - d0) / (d1 - d0)));
  return c0.map((v, i) => (v + (c1[i] - v) * t) / 255);
}
/**
 * Seabed mesh over bounds (map metres) on an n x n grid. depthAt(x, y) -> metres (positive down; <= 0 or land(x, y) true = land, drawn 30 m
 * above the surface). Returns { pos, nrm, col (Float32Array), idx (Uint16Array), n, maxDepth }.
 */
export function s3Terrain(b, n, depthAt, ex, land = null) {
  n = Math.max(2, Math.min(180, n | 0));
  const N = n + 1, pos = new Float32Array(N * N * 3), nrm = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3), D = new Float32Array(N * N);
  let maxDepth = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = b.x0 + (b.x1 - b.x0) * i / n, y = b.y0 + (b.y1 - b.y0) * j / n, isLand = land ? land(x, y) : false;
    let d = isLand ? -30 : depthAt(x, y); if (!Number.isFinite(d)) d = 0; if (!isLand && d < 1) d = 1;
    D[j * N + i] = d; maxDepth = Math.max(maxDepth, d);
    const w = s3World(x, y, d, ex), k = (j * N + i) * 3; pos[k] = w[0]; pos[k + 1] = w[1]; pos[k + 2] = w[2];
    const c = s3DepthColor(isLand ? 0 : d); col[k] = c[0]; col[k + 1] = c[1]; col[k + 2] = c[2];
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const g = (ii, jj) => pos.subarray((Math.max(0, Math.min(N - 1, jj)) * N + Math.max(0, Math.min(N - 1, ii))) * 3);
    const a = g(i - 1, j), c = g(i + 1, j), d = g(i, j - 1), e = g(i, j + 1);
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = e[0] - d[0], vy = e[1] - d[1], vz = e[2] - d[2];
    // normal = v x u (grid i runs east, j runs north = -z): points up for a flat seabed
    let nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux; const l = Math.hypot(nx, ny, nz) || 1; if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const k = (j * N + i) * 3; nrm[k] = nx / l; nrm[k + 1] = ny / l; nrm[k + 2] = nz / l;
  }
  const idx = new Uint16Array(n * n * 6); let q = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * N + i, b2 = a + 1, c = a + N, d = c + 1; idx[q++] = a; idx[q++] = b2; idx[q++] = d; idx[q++] = a; idx[q++] = d; idx[q++] = c; }
  return { pos, nrm, col, idx, n, maxDepth, depth: D };
}
/**
 * A vertical curtain from a map point along a bearing: range 0..rmax (m) across, depth 0..zmax (m) down, nr columns. Texture u = range / rmax,
 * v = depth / zmax (top = 0). Returns { pos, uv, idx }.
 */
export function s3Curtain(o, brgDeg, rmax, zmax, ex, nr = 96) {
  const b = brgDeg * S3_DEG, sx = Math.sin(b), sy = Math.cos(b), N = nr + 1, pos = new Float32Array(N * 2 * 3), uv = new Float32Array(N * 2 * 2);
  for (let i = 0; i < N; i++) {
    const r = rmax * i / nr, x = o.x + sx * r, y = o.y + sy * r, top = s3World(x, y, 0, ex), bot = s3World(x, y, zmax, ex);
    pos.set(top, i * 6); pos.set(bot, i * 6 + 3); uv.set([i / nr, 0, i / nr, 1], i * 4);
  }
  const idx = new Uint16Array(nr * 6); let q = 0;
  for (let i = 0; i < nr; i++) { const a = 2 * i, c = a + 2; idx[q++] = a; idx[q++] = a + 1; idx[q++] = c + 1; idx[q++] = a; idx[q++] = c + 1; idx[q++] = c; }
  return { pos, uv, idx };
}
/** A horizontal textured rectangle over bounds at depth d (u east, v south-to-north flipped so image row 0 is the north edge). */
export function s3Sheet(b, d, ex) {
  const p = [[b.x0, b.y1], [b.x1, b.y1], [b.x1, b.y0], [b.x0, b.y0]].map(([x, y]) => s3World(x, y, d, ex));
  return { pos: new Float32Array(p.flat()), uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), idx: new Uint16Array([0, 1, 2, 0, 2, 3]) };
}
/** Line segments (pairs of world points) of a polyline in map metres with depths: pts [[x, y, d]]. */
export function s3Polyline(pts, ex) { const out = []; for (let i = 1; i < pts.length; i++) out.push(s3World(...pts[i - 1], ex), s3World(...pts[i], ex)); return out; }
/** A ring at the surface (segments). */
export function s3Ring(c, r, ex, n = 72) { const P = []; for (let k = 0; k <= n; k++) { const a = 2 * Math.PI * k / n; P.push([c.x + r * Math.sin(a), c.y + r * Math.cos(a), 0]); } return s3Polyline(P, ex); }
/** Grid lines on the sea surface every `step` metres over bounds. */
export function s3SurfaceGrid(b, step, ex) {
  const out = [];
  for (let x = Math.ceil(b.x0 / step) * step; x <= b.x1 + 1e-6; x += step) out.push(s3World(x, b.y0, 0, ex), s3World(x, b.y1, 0, ex));
  for (let y = Math.ceil(b.y0 / step) * step; y <= b.y1 + 1e-6; y += step) out.push(s3World(b.x0, y, 0, ex), s3World(b.x1, y, 0, ex));
  return out;
}
/** Nearest marker to a pixel among projected markers [{ px, py, ... }] within maxPx; null if none. */
export function s3Pick(projected, px, py, maxPx = 14) {
  let best = null, bd = maxPx * maxPx;
  for (const m of projected) { if (!m.visible) continue; const d = (m.px - px) ** 2 + (m.py - py) ** 2; if (d < bd) { bd = d; best = m; } }
  return best;
}
