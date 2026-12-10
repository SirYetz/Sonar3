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

// ---------------- v83 cutaway block ----------------
// A volume is the Section on K bearings round a sensor: { o {x, y}, brgs [deg, ascending, equally spaced from brgs[0]], nr, nz, dr, dz (m, cell
// centres at (j + 0.5) dr, (i + 0.5) dz), fields { lay: [Float32Array nz*nr per bearing] (the current Section layer), ... }, bottom [Float32Array nr
// per bearing] (m) }. The cutaway draws it as a solid block round the sensor with a wedge cut out: the LID (the field at one depth all round,
// interpolated between bearings), two CUT FACES (the computed Sections on the bearings either side of the wedge, from the lid down to the seabed)
// and the OUTER WALL (the field at the last range, all round outside the wedge). Bearings inside the wedge: b0 <= brg < b0 + w (mod 360).
/** True if bearing brg (deg) is inside the wedge that starts at b0 and is w degrees wide (clockwise). */
export const s3InWedge = (brg, b0, w) => w > 0 && ((((brg - b0) % 360) + 360) % 360) < w;
/** Interpolation weights round the circle for bearing brg: [k0, k1, t]. */
function s3Bi(vol, brg) {
  const K = vol.brgs.length, bi = ((((brg - vol.brgs[0]) / 360 * K) % K) + K) % K, k0 = Math.floor(bi) % K;
  return [k0, (k0 + 1) % K, bi - Math.floor(bi)];
}
/** Field f at bearing brg (interpolated), row i, column j; null below the seabed or with no value. */
export function s3VolValue(vol, f, brg, i, j) {
  const [k0, k1, t] = s3Bi(vol, brg), z = (i + 0.5) * vol.dz;
  if (z > vol.bottom[k0][j] * (1 - t) + vol.bottom[k1][j] * t) return null;
  const a = vol.fields[f][k0][i * vol.nr + j], b = vol.fields[f][k1][i * vol.nr + j];
  if (!Number.isFinite(a) && !Number.isFinite(b)) return null;
  return !Number.isFinite(a) ? b : !Number.isFinite(b) ? a : a + (b - a) * t;
}
/** Seabed depth at bearing brg (interpolated) and column j (m). */
export function s3VolBottom(vol, brg, j) { const [k0, k1, t] = s3Bi(vol, brg); return vol.bottom[k0][j] * (1 - t) + vol.bottom[k1][j] * t; }
/** Row of depth d (m) in the volume. */
const s3Row = (vol, d) => Math.max(0, Math.min(vol.nz - 1, Math.floor(d / vol.dz)));
/**
 * A cut face: the computed Section on bearing index k as RGBA (nr wide, nz high, row 0 = the surface), transparent above the lid depth d and below
 * the seabed. Drawn on s3Curtain(o, brgs[k], nr * dr, nz * dz).
 */
export function s3CutFace(vol, f, k, d, colour) {
  const { nr, nz } = vol, out = new Uint8ClampedArray(nr * nz * 4), A = vol.fields[f][k], B = vol.bottom[k], i0 = s3Row(vol, d);
  for (let i = i0; i < nz; i++) for (let j = 0; j < nr; j++) {
    if ((i + 0.5) * vol.dz > B[j]) continue; const v = A[i * nr + j]; if (!Number.isFinite(v)) continue; const c = colour(v); if (!c) continue;
    const o = (i * nr + j) * 4; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
  }
  return out;
}
/**
 * The outer wall as RGBA (nb wide: bearings from b0 to b0 + span, clockwise; nz high), the field at the last range, transparent above the lid
 * depth d and below the seabed. Drawn on s3Wall(o, nr * dr, b0, span, nz * dz, ex, nb).
 */
export function s3WallImage(vol, f, b0, span, nb, d, colour) {
  const { nr, nz } = vol, out = new Uint8ClampedArray(nb * nz * 4), j = nr - 1, i0 = s3Row(vol, d);
  for (let c = 0; c < nb; c++) { const brg = b0 + span * (c + 0.5) / nb;
    for (let i = i0; i < nz; i++) { const v = s3VolValue(vol, f, brg, i, j); if (v == null) continue; const col = colour(v); if (!col) continue; const o = (i * nb + c) * 4; out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2]; out[o + 3] = 255; } }
  return out;
}
/** Mesh of a vertical cylinder wall of radius R (m) round o from bearing b0 clockwise through span degrees, surface to zmax: { pos, uv, idx }. */
export function s3Wall(o, R, b0, span, zmax, ex, nb = 96) {
  const N = nb + 1, pos = new Float32Array(N * 6), uv = new Float32Array(N * 4), idx = new Uint16Array(nb * 6);
  for (let c = 0; c < N; c++) { const b = (b0 + span * c / nb) * S3_DEG, x = o.x + Math.sin(b) * R, y = o.y + Math.cos(b) * R; pos.set(s3World(x, y, 0, ex), c * 6); pos.set(s3World(x, y, zmax, ex), c * 6 + 3); uv.set([c / nb, 0, c / nb, 1], c * 4); }
  let q = 0; for (let c = 0; c < nb; c++) { const a = 2 * c, e = a + 2; idx[q++] = a; idx[q++] = a + 1; idx[q++] = e + 1; idx[q++] = a; idx[q++] = e + 1; idx[q++] = e; }
  return { pos, uv, idx };
}
/**
 * Ray paths on a cut face: the display rays of bearing index k (vol.rays[k]: [{ pts [r, z, ...] m, cls }]) in the face's vertical plane, moved
 * `off` m sideways into the wedge so they sit in front of the face (side +1 for the first face, whose wedge side is clockwise; -1 for the second).
 * Every `every`-th ray, only the parts at or below depth zmin (the lid) and inside the last range. Returns line segments { pts: [[x, y, z] world, ...] in pairs, cls: [ray class per segment], loss: [ray loss dB per segment] }.
 */
export function s3FaceRays(vol, k, side, ex, off, every = 1, zmin = 0) {
  const out = { pts: [], cls: [], loss: [] }, rays = vol.rays && vol.rays[k]; if (!rays) return out;
  const b = vol.brgs[k] * S3_DEG, sx = Math.sin(b), sy = Math.cos(b), px = vol.o.x + Math.cos(b) * off * side, py = vol.o.y - Math.sin(b) * off * side, R = vol.nr * vol.dr;
  const W = (r, z) => s3World(px + sx * r, py + sy * r, z, ex);
  for (let n = 0; n < rays.length; n += every) { const r = rays[n], P = r.pts;
    for (let i = 0; i + 3 < P.length; i += 2) { let r0 = P[i], z0 = P[i + 1], r1 = P[i + 2], z1 = P[i + 3]; if (r0 >= R) break;
      if (r1 > R) { const t = (R - r0) / (r1 - r0); z1 = z0 + (z1 - z0) * t; r1 = R; }
      if (z0 < zmin && z1 < zmin) continue;
      /* only the part on the face (at or below the lid) */
      if (z0 < zmin) { const t = (zmin - z0) / (z1 - z0); r0 += (r1 - r0) * t; z0 = zmin; } else if (z1 < zmin) { const t = (zmin - z0) / (z1 - z0); r1 = r0 + (r1 - r0) * t; z1 = zmin; }
      out.pts.push(W(r0, z0), W(r1, z1)); out.cls.push(r.cls); out.loss.push(r.loss || 0); } }
  return out;
}
/**
 * The cutaway as flat-coloured quads for the simple (no WebGL) drawing: [{ p: [4 world points], v }] for the lid (nb bearings x nq ranges outside
 * the wedge), the two cut faces and the outer wall (nq ranges / nb bearings x mz depth rows from the lid down), skipping cells below the seabed.
 * cut { k0, k1 } are the bearing indices of the two faces (b0 = brgs[k0], wedge width = brgs[k1] - brgs[k0], clockwise).
 */
export function s3CutQuads(vol, f, d, cut, ex, nb = 72, nq = 40, mz = 32) {
  const out = [], { o, nr, nz, dr, dz } = vol, R = nr * dr, b0 = vol.brgs[cut.k0], w = ((vol.brgs[cut.k1] - b0) % 360 + 360) % 360 || 360, span = 360 - w, bs = b0 + w;
  const W = (r, b, z) => s3World(o.x + Math.sin(b * S3_DEG) * r, o.y + Math.cos(b * S3_DEG) * r, z, ex), i0 = s3Row(vol, d), ZR = Math.max(1, Math.ceil((nz - i0) / mz)), JR = Math.max(1, Math.ceil(nr / nq));
  if (span > 0) for (let a = 0; a < nb; a++) { const ba = bs + span * a / nb, bb = bs + span * (a + 1) / nb, bm = (ba + bb) / 2;
    for (let j = 0; j < nr; j += JR) { const jm = Math.min(nr - 1, j + (JR >> 1)); if (d > s3VolBottom(vol, bm, jm)) continue; const v = s3VolValue(vol, f, bm, i0, jm); if (v == null) continue; const r0 = j * dr, r1 = Math.min(R, (j + JR) * dr);
      out.push({ p: [W(r0, ba, d), W(r1, ba, d), W(r1, bb, d), W(r0, bb, d)], v }); } }
  for (const k of [cut.k0, cut.k1]) { const b = vol.brgs[k];
    for (let i = i0; i < nz; i += ZR) for (let j = 0; j < nr; j += JR) { const im = Math.min(nz - 1, i + (ZR >> 1)), jm = Math.min(nr - 1, j + (JR >> 1)); if ((im + 0.5) * dz > vol.bottom[k][jm]) continue; const v = vol.fields[f][k][im * nr + jm]; if (!Number.isFinite(v)) continue;
      const z0 = Math.max(d, i * dz), z1 = Math.min(nz * dz, (i + ZR) * dz), r0 = j * dr, r1 = Math.min(R, (j + JR) * dr); out.push({ p: [W(r0, b, z0), W(r1, b, z0), W(r1, b, z1), W(r0, b, z1)], v }); } }
  if (span > 0) for (let a = 0; a < nb; a++) { const ba = bs + span * a / nb, bb = bs + span * (a + 1) / nb, bm = (ba + bb) / 2;
    for (let i = i0; i < nz; i += ZR) { const im = Math.min(nz - 1, i + (ZR >> 1)), v = s3VolValue(vol, f, bm, im, nr - 1); if (v == null) continue; const z0 = Math.max(d, i * dz), z1 = Math.min(nz * dz, (i + ZR) * dz);
      out.push({ p: [W(R, ba, z0), W(R, bb, z0), W(R, bb, z1), W(R, ba, z1)], v }); } }
  return out;
}
/**
 * A horizontal slice of the volume at depth d as RGBA (size x size, covering the square of half-width rmax round the sensor; row 0 = north):
 * colour(v) -> [r, g, b] for field f, transparent outside the circle, below the seabed and (v83 cutaway) inside the wedge cut { b0, w } if given.
 */
export function s3VolSlice(vol, f, d, size, colour, cut = null) {
  const K = vol.brgs.length, rmax = vol.nr * vol.dr, out = new Uint8ClampedArray(size * size * 4), i = Math.max(0, Math.min(vol.nz - 1, Math.floor(d / vol.dz)));
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const e = ((px + 0.5) / size * 2 - 1) * rmax, n = (1 - (py + 0.5) / size * 2) * rmax, r = Math.hypot(e, n);
    if (r >= rmax) continue;
    const brg = (Math.atan2(e, n) / S3_DEG + 360) % 360; if (cut && s3InWedge(brg, cut.b0, cut.w)) continue;
    const bi = (((brg - vol.brgs[0]) / 360 * K) % K + K) % K, j = Math.min(vol.nr - 1, Math.max(0, Math.floor(r / vol.dr)));
    const k0 = Math.floor(bi) % K, k1 = (k0 + 1) % K, t = bi - Math.floor(bi);
    if (d > vol.bottom[k0][j] * (1 - t) + vol.bottom[k1][j] * t) continue;
    const a = vol.fields[f][k0][i * vol.nr + j], b = vol.fields[f][k1][i * vol.nr + j];
    if (!Number.isFinite(a) && !Number.isFinite(b)) continue;
    const v = !Number.isFinite(a) ? b : !Number.isFinite(b) ? a : a + (b - a) * t, c = colour(v); if (!c) continue;
    const o = (py * size + px) * 4; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = 255;
  }
  return out;
}
