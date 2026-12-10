// 3D view (v77): an overlay panel that draws a scene spec in 3D with a small own WebGL renderer (no library, works offline), or a plain 2D
// projection when WebGL is unavailable (locked-down machines often switch it off). The geometry lives in sim/scene3d.js. Prefix v3.
// Scene spec (from app.js for the Scenario, or the Engagement at its clock time; asked for again every frame while the panel is open):
//   { title, key (terrain key: the seabed mesh is rebuilt only when it changes), bounds {x0,y0,x1,y1} map m, depthAt(x, y) m, land(x, y) bool,
//     units [{ id, name, x, y, z (m, + down, - altitude), side 'blue'|'red'|'other', kind, alive, note }], buoys [{ x, y }], torps [{ x, y, z, side }],
//     lines [{ pts [[x, y, d]], rgba [r, g, b, a] 0-1 }], rings [{ x, y, r, rgba }],
//     curtain { o {x, y}, brg deg, rmax m, zmax m, img canvas, key, label } | null, sheet { d m, img canvas, key, label } | null,
//     focus { x, y, z, brg } | null, clock text | null }
import { s3World, s3ViewProj, s3Project, s3Preset, s3Terrain, s3Curtain, s3Sheet, s3Polyline, s3Ring, s3SurfaceGrid, s3Pick, s3AutoEx } from '../sim/scene3d.js';

const V3_CSS = `#v3Shade{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:80}
#v3Shade[hidden],#v3Panel[hidden]{display:none}
#v3Panel{position:fixed;inset:calc(var(--clsb-h, 0px) + 10px) 16px 16px 16px;z-index:81;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:10px;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.35);overflow:hidden}
#v3Panel .v3Head{display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
#v3Panel .v3Head h2{font:600 16px var(--display);margin:0 8px 0 0}#v3Panel .v3Head .sp{flex:1}
#v3Panel .v3Head label{font-size:12px;display:inline-flex;gap:4px;align-items:center}
#v3Wrap{position:relative;flex:1;min-height:200px;background:#0b1622;touch-action:none;cursor:grab}
#v3Wrap:active{cursor:grabbing}
#v3Gl,#v3Ov{position:absolute;inset:0;width:100%;height:100%;border:0 !important;border-radius:0 !important}
#v3Ov{pointer-events:none;background:transparent !important}
#v3Gl{background:#0b1622 !important}
#v3Note{position:absolute;left:10px;bottom:8px;font-size:12px;color:#d8e4ee;background:rgba(0,0,0,.45);padding:3px 7px;border-radius:5px;pointer-events:none;max-width:70%}
#v3Tip{position:absolute;font-size:12px;color:#fff;background:rgba(0,0,0,.75);padding:3px 7px;border-radius:5px;pointer-events:none;white-space:nowrap}
#v3Tip[hidden]{display:none}`;

const V3_SIDE = { blue: [0.36, 0.62, 1, 1], red: [1, 0.38, 0.33, 1], other: [0.85, 0.85, 0.85, 1] };
export const V3_EX_DEFAULT = 15;
const V3_NM = 1852;

// ---------------- WebGL helpers ----------------
const V3_VS_LIT = 'attribute vec3 p;attribute vec3 n;attribute vec3 c;uniform mat4 m;varying vec3 vc;varying float vy;void main(){gl_Position=m*vec4(p,1.0);float l=0.35+0.65*max(dot(normalize(n),normalize(vec3(0.4,1.0,0.3))),0.0);vc=c*l;vy=p.y;}';
const V3_FS_LIT = 'precision mediump float;varying vec3 vc;varying float vy;void main(){gl_FragColor=vec4(vc,1.0);}';
const V3_VS_TEX = 'attribute vec3 p;attribute vec2 t;uniform mat4 m;varying vec2 vt;void main(){gl_Position=m*vec4(p,1.0);vt=t;}';
const V3_FS_TEX = 'precision mediump float;varying vec2 vt;uniform sampler2D s;uniform float a;void main(){vec4 c=texture2D(s,vt);if(c.a<0.02)discard;gl_FragColor=vec4(c.rgb,c.a*a);}';
const V3_VS_COL = 'attribute vec3 p;attribute vec4 c;uniform mat4 m;varying vec4 vc;void main(){gl_Position=m*vec4(p,1.0);vc=c;}';
const V3_FS_COL = 'precision mediump float;varying vec4 vc;void main(){gl_FragColor=vc;}';

function v3Program(gl, vs, fs) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = {}; for (const a of ['p', 'n', 'c', 't']) loc[a] = gl.getAttribLocation(p, a); for (const u of ['m', 's', 'a']) loc['u' + u] = gl.getUniformLocation(p, u);
  return { p, loc };
}
const v3Buf = (gl, data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
function v3Attr(gl, loc, buf, size) { if (loc < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); }
function v3Tex(gl, img) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}

/** Flatten segments ([world point pairs]) with one colour into position and colour arrays. */
export function v3Segs(segs, rgba) { const pos = new Float32Array(segs.length * 3), col = new Float32Array(segs.length * 4); segs.forEach((p, i) => { pos.set(p, i * 3); col.set(rgba, i * 4); }); return { pos, col }; }

/**
 * The 3D panel. ctx: { $, cssv, saveFile(name, data, mime) optional }. API: open(getSpec, opts), close(), isOpen(), info() (for checks), setEx(v),
 * preset(kind), camera(), mode() ('webgl' | '2d').
 */
export function createView3D(ctx) {
  const V = { open: false, get: null, spec: null, ex: V3_EX_DEFAULT, cam: null, gl: null, mode: null, progs: null, terr: null, terrKey: '', cur: null, curKey: '', sheet: null, sheetKey: '',
    raf: 0, drag: null, markers: [], frames: 0, showCurtain: true, showSheet: true, showLabels: true, lastErr: null, forceMode: null, pinch: null };
  const $ = id => document.getElementById(id);
  function ensureDom() {
    if ($('v3Panel')) return;
    if (!$('v3Css')) { const st = document.createElement('style'); st.id = 'v3Css'; st.textContent = V3_CSS; document.head.appendChild(st); }
    const sh = document.createElement('div'); sh.id = 'v3Shade'; sh.hidden = true; document.body.appendChild(sh); sh.addEventListener('click', close);
    const p = document.createElement('div'); p.id = 'v3Panel'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', '3D view');
    p.innerHTML = `<div class="v3Head"><h2 id="v3Title">3D view</h2>
<button type="button" data-v="oblique" title="Look across the area from the south-west">Oblique</button><button type="button" data-v="overhead" title="Straight down, north up">Overhead</button><button type="button" data-v="sensor" title="From behind the sensor, looking along the Section bearing">From the sensor</button>
<label title="Depths are stretched so the water column can be seen (an area is often 50-100 times wider than the sea is deep). It starts so the deepest water is about a quarter of the width">Depth ×<input type="range" id="v3Ex" min="1" max="50" step="1" value="${V3_EX_DEFAULT}" style="width:110px"><span id="v3ExTxt">${V3_EX_DEFAULT}</span></label>
<label><input type="checkbox" id="v3Cur" checked> Section</label><label><input type="checkbox" id="v3Sheet" checked> <span id="v3SheetL">Coverage</span></label><label><input type="checkbox" id="v3Lab" checked> Labels</label>
<span class="sp"></span><button type="button" id="v3Png" title="Save what you see as a picture">Save picture</button><button type="button" id="v3Close" title="Close (Esc)">Close</button></div>
<div id="v3Wrap"><canvas id="v3Gl"></canvas><canvas id="v3Ov"></canvas><div id="v3Note"></div><div id="v3Tip" hidden></div></div>`;
    document.body.appendChild(p);
    $('v3Close').addEventListener('click', close);
    p.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => preset(b.dataset.v)));
    $('v3Ex').addEventListener('input', e => setEx(+e.target.value));
    $('v3Cur').addEventListener('change', e => { V.showCurtain = e.target.checked; kick(); });
    $('v3Sheet').addEventListener('change', e => { V.showSheet = e.target.checked; kick(); });
    $('v3Lab').addEventListener('change', e => { V.showLabels = e.target.checked; kick(); });
    $('v3Png').addEventListener('click', savePng);
    document.addEventListener('keydown', e => { if (V.open && e.key === 'Escape') close(); });
    bindPointer($('v3Wrap'));
  }
  // ---------------- interaction ----------------
  function bindPointer(el) {
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); V.drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey, id: e.pointerId }; });
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      if (V.drag && V.drag.id === e.pointerId && !V.pinch) {
        const dx = e.clientX - V.drag.x, dy = e.clientY - V.drag.y; V.drag.x = e.clientX; V.drag.y = e.clientY;
        if (V.drag.pan) pan(dx, dy, r); else { V.cam.yaw = (V.cam.yaw - dx * 0.3 + 360) % 360; V.cam.pitch = Math.max(3, Math.min(89, V.cam.pitch + dy * 0.25)); }
        kick();
      } else hover(e.clientX - r.left, e.clientY - r.top);
    });
    const end = e => { if (V.drag && V.drag.id === e.pointerId) V.drag = null; };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { $('v3Tip').hidden = true; });
    el.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    el.addEventListener('touchstart', e => { if (e.touches.length === 2) { V.drag = null; V.pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); } }, { passive: true });
    el.addEventListener('touchmove', e => { if (e.touches.length === 2 && V.pinch) { const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); zoom(V.pinch / Math.max(1, d)); V.pinch = d; } }, { passive: true });
    el.addEventListener('touchend', e => { if (e.touches.length < 2) V.pinch = null; }, { passive: true });
  }
  function pan(dx, dy, r) {
    const k = V.cam.dist / Math.max(200, r.height) * 0.9, yaw = V.cam.yaw * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw);
    // screen right = (cos yaw, 0, sin yaw) in world; screen up (forward on the ground) = (sin yaw, 0, -cos yaw)
    V.cam.at[0] -= (dx * c - dy * s) * k; V.cam.at[2] -= (dx * s + dy * c) * k; kick();
  }
  function zoom(f) { V.cam.dist = Math.max(0.3, Math.min(2000, V.cam.dist * f)); kick(); }
  function hover(px, py) {
    const m = s3Pick(V.markers, px, py), tip = $('v3Tip');
    if (!m) { tip.hidden = true; return; }
    tip.hidden = false; tip.textContent = m.text; tip.style.left = Math.min(px + 12, $('v3Wrap').clientWidth - 220) + 'px'; tip.style.top = Math.max(0, py - 26) + 'px';
  }
  function preset(kind) { const s = V.spec || (V.get && V.get()); if (!s) return; V.cam = s3Preset(kind, s.bounds, s.focus, V.ex, V.maxD || 0); kick(); }
  function setEx(v) {
    v = Math.max(1, Math.min(50, Math.round(v))); if (v === V.ex) return;
    const r = v / V.ex; if (V.cam) V.cam.at[1] *= r; V.ex = v; V.terrKey = ''; V.curKey = ''; V.sheetKey = '';
    if ($('v3Ex')) { $('v3Ex').value = String(v); $('v3ExTxt').textContent = String(v); } kick();
  }
  // ---------------- renderer set-up ----------------
  function initGl() {
    if (V.mode) return;
    const cv = $('v3Gl'); let gl = null;
    if (V.forceMode !== '2d') { try { gl = cv.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true }) || cv.getContext('experimental-webgl', { alpha: false, preserveDrawingBuffer: true }); } catch (e) { gl = null; } }
    if (gl) {
      try { V.progs = { lit: v3Program(gl, V3_VS_LIT, V3_FS_LIT), tex: v3Program(gl, V3_VS_TEX, V3_FS_TEX), col: v3Program(gl, V3_VS_COL, V3_FS_COL) }; V.gl = gl; V.mode = 'webgl'; V.u32 = !!gl.getExtension('OES_element_index_uint'); return; } catch (e) { V.lastErr = String(e.message || e); }
    }
    V.mode = '2d';
  }
  function size() {
    const w = $('v3Wrap'), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(50, w.clientWidth), H = Math.max(50, w.clientHeight);
    for (const c of [$('v3Gl'), $('v3Ov')]) { if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); } }
    return { W, H, dpr };
  }
  // ---------------- drawing ----------------
  const kick = () => { if (!V.raf && V.open) V.raf = requestAnimationFrame(frame); };
  function frame() {
    V.raf = 0; if (!V.open) return;
    let s = null; try { s = V.get(); } catch (e) { V.lastErr = String(e.message || e); }
    if (!s) { $('v3Note').textContent = 'Nothing to show yet.'; return; }
    V.spec = s; if (!V.cam) V.cam = s3Preset('oblique', s.bounds, s.focus, V.ex, V.maxD || 0);
    $('v3Title').textContent = s.title || '3D view';
    const { W, H, dpr } = size(), { vp } = s3ViewProj(V.cam, W / H);
    if (V.mode === 'webgl') drawGl(s, vp, W, H, dpr); else draw2d(s, vp, W, H, dpr);
    drawOverlay(s, vp, W, H, dpr); V.frames++;
    if (s.live) V.raf = requestAnimationFrame(frame);
  }
  function terrainMesh(s, n) {
    const key = s.key + '|' + V.ex + '|' + n;
    if (V.terrKey !== key) { V.terrMesh = s3Terrain(s.bounds, n, s.depthAt, V.ex, s.land); V.terrKey = key; V.terr = null; }
    return V.terrMesh;
  }
  function drawGl(s, vp, W, H, dpr) {
    const gl = V.gl, P = V.progs; gl.viewport(0, 0, W * dpr, H * dpr); gl.clearColor(0.043, 0.086, 0.133, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    // seabed (n <= 180, so 181^2 vertices fit 16-bit indices)
    const T = terrainMesh(s, 150);
    if (!V.terr) { if (V.terrBufs) V.terrBufs.forEach(b => gl.deleteBuffer(b)); V.terr = { p: v3Buf(gl, T.pos), n: v3Buf(gl, T.nrm), c: v3Buf(gl, T.col), i: v3Buf(gl, T.idx, gl.ELEMENT_ARRAY_BUFFER), count: T.idx.length }; V.terrBufs = [V.terr.p, V.terr.n, V.terr.c, V.terr.i]; }
    gl.useProgram(P.lit.p); gl.uniformMatrix4fv(P.lit.loc.um, false, vp); v3Attr(gl, P.lit.loc.p, V.terr.p, 3); v3Attr(gl, P.lit.loc.n, V.terr.n, 3); v3Attr(gl, P.lit.loc.c, V.terr.c, 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, V.terr.i); gl.drawElements(gl.TRIANGLES, V.terr.count, gl.UNSIGNED_SHORT, 0);
    if (P.lit.loc.n >= 0) gl.disableVertexAttribArray(P.lit.loc.n);
    // lines (routes, drop lines, rays, grid) with depth test
    const segs = [], cols = [];
    const add = (sg, rgba) => { for (const p of sg) { segs.push(p); cols.push(rgba); } };
    lineSet(s, add);
    if (segs.length) drawLines(gl, P.col, vp, segs, cols);
    // translucent things last, no depth writes
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    if (V.showCurtain && s.curtain && s.curtain.img) texQuad(gl, P.tex, vp, 'cur', s.curtain.key + '|' + V.ex, () => s3Curtain(s.curtain.o, s.curtain.brg, s.curtain.rmax, s.curtain.zmax, V.ex), s.curtain.img, 0.92);
    if (V.showCurtain && s.curtains) s.curtains.forEach((C, i) => { if (C.img) texQuad(gl, P.tex, vp, 'fan' + i, C.key + '|' + V.ex, () => s3Curtain(C.o, C.brg, C.rmax, C.zmax, V.ex), C.img, 0.85); });
    if (V.showSheet && s.sheet && s.sheet.img) texQuad(gl, P.tex, vp, 'sheet', s.sheet.key + '|' + V.ex + '|' + s.sheet.d, () => s3Sheet(s.bounds, s.sheet.d, V.ex), s.sheet.img, 0.6);
    // sea surface
    const b = s.bounds, sp = s3Sheet(b, 0, V.ex), surf = [sp.pos.subarray(0, 3), sp.pos.subarray(3, 6), sp.pos.subarray(6, 9), sp.pos.subarray(0, 3), sp.pos.subarray(6, 9), sp.pos.subarray(9, 12)];
    drawTris(gl, P.col, vp, surf, [0.55, 0.75, 0.9, 0.13]);
    gl.depthMask(true); gl.disable(gl.BLEND);
  }
  function lineSet(s, add) {
    const b = s.bounds, span = Math.max(b.x1 - b.x0, b.y1 - b.y0), step = span > 150 * V3_NM ? 20 * V3_NM : span > 60 * V3_NM ? 10 * V3_NM : 5 * V3_NM;
    add(s3SurfaceGrid(b, step, V.ex), [0.6, 0.78, 0.9, 0.35]);
    /* the water box: seabed profile along each edge and the four corner posts, so the seabed reads as under the surface */
    const edge = [], N = 40, at = (x, y) => { const d = s.land && s.land(x, y) ? -30 : s.depthAt(x, y); return Number.isFinite(d) ? d : 0; };
    for (const [ax, ay, bx, by] of [[b.x0, b.y0, b.x1, b.y0], [b.x1, b.y0, b.x1, b.y1], [b.x1, b.y1, b.x0, b.y1], [b.x0, b.y1, b.x0, b.y0]]) { const pts = []; for (let k = 0; k <= N; k++) { const x = ax + (bx - ax) * k / N, y = ay + (by - ay) * k / N; pts.push([x, y, at(x, y)]); } edge.push(...s3Polyline(pts, V.ex)); edge.push(s3World(ax, ay, 0, V.ex), s3World(ax, ay, at(ax, ay), V.ex)); }
    add(edge, [0.6, 0.78, 0.9, 0.45]);
    for (const L of s.lines || []) add(s3Polyline(L.pts, V.ex), L.rgba);
    for (const R of s.rings || []) add(s3Ring(R, R.r, V.ex), R.rgba);
    for (const u of s.units || []) {
      const c = V3_SIDE[u.side] || V3_SIDE.other, sea = s.depthAt(u.x, u.y);
      // drop line from the surface down to the unit (submarines) or from the aircraft down to the surface
      if (Math.abs(u.z || 0) > 1) add([s3World(u.x, u.y, 0, V.ex), s3World(u.x, u.y, u.z, V.ex)], [c[0], c[1], c[2], 0.7]);
      if (u.kind === 'submarine' && Number.isFinite(sea)) add([s3World(u.x, u.y, u.z, V.ex), s3World(u.x, u.y, sea, V.ex)], [c[0], c[1], c[2], 0.2]);
    }
    if (V.showCurtain && s.curtain) { const C = s.curtain, b2 = C.brg * Math.PI / 180, ex = C.o.x + Math.sin(b2) * C.rmax, ey = C.o.y + Math.cos(b2) * C.rmax; add(s3Polyline([[C.o.x, C.o.y, 0], [ex, ey, 0], [ex, ey, C.zmax], [C.o.x, C.o.y, C.zmax], [C.o.x, C.o.y, 0]], V.ex), [1, 0.82, 0.4, 0.8]); }
  }
  function drawLines(gl, prog, vp, segs, cols) {
    const pos = new Float32Array(segs.length * 3), col = new Float32Array(segs.length * 4); segs.forEach((p, i) => { pos.set(p, i * 3); col.set(cols[i], i * 4); });
    const bp = v3Buf(gl, pos), bc = v3Buf(gl, col); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog.p); gl.uniformMatrix4fv(prog.loc.um, false, vp); v3Attr(gl, prog.loc.p, bp, 3); v3Attr(gl, prog.loc.c, bc, 4); gl.drawArrays(gl.LINES, 0, segs.length);
    gl.disable(gl.BLEND); gl.disableVertexAttribArray(prog.loc.c); gl.deleteBuffer(bp); gl.deleteBuffer(bc);
  }
  function drawTris(gl, prog, vp, pts, rgba) {
    const pos = new Float32Array(pts.length * 3), col = new Float32Array(pts.length * 4); pts.forEach((p, i) => { pos.set(p, i * 3); col.set(rgba, i * 4); });
    const bp = v3Buf(gl, pos), bc = v3Buf(gl, col); gl.useProgram(prog.p); gl.uniformMatrix4fv(prog.loc.um, false, vp); v3Attr(gl, prog.loc.p, bp, 3); v3Attr(gl, prog.loc.c, bc, 4);
    gl.drawArrays(gl.TRIANGLES, 0, pts.length); gl.disableVertexAttribArray(prog.loc.c); gl.deleteBuffer(bp); gl.deleteBuffer(bc);
  }
  function texQuad(gl, prog, vp, slot, key, build, img, alpha) {
    const S = V[slot + 'Gl'] || (V[slot + 'Gl'] = {});
    if (S.key !== key || S.img !== img) {
      if (S.bufs) S.bufs.forEach(b => gl.deleteBuffer(b)); if (S.tex) gl.deleteTexture(S.tex);
      const g = build(); S.p = v3Buf(gl, g.pos); S.t = v3Buf(gl, g.uv); S.i = v3Buf(gl, g.idx, gl.ELEMENT_ARRAY_BUFFER); S.n = g.idx.length; S.bufs = [S.p, S.t, S.i]; S.tex = v3Tex(gl, img); S.key = key; S.img = img;
    }
    gl.useProgram(prog.p); gl.uniformMatrix4fv(prog.loc.um, false, vp); gl.uniform1f(prog.loc.ua, alpha); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.uniform1i(prog.loc.us, 0);
    v3Attr(gl, prog.loc.p, S.p, 3); v3Attr(gl, prog.loc.t, S.t, 2); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, S.i); gl.drawElements(gl.TRIANGLES, S.n, gl.UNSIGNED_SHORT, 0); gl.disableVertexAttribArray(prog.loc.t);
  }
  // 2D fallback: the seabed as shaded wire lines, the Section curtain and coverage sheet as outlines, everything else as in WebGL.
  function draw2d(s, vp, W, H, dpr) {
    const g = $('v3Gl').getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0b1622'; g.fillRect(0, 0, W, H);
    const T = terrainMesh(s, 48), N = T.n + 1, P = i => s3Project(vp, T.pos.subarray(i * 3, i * 3 + 3), W, H);
    const pr = new Array(N * N); for (let i = 0; i < N * N; i++) pr[i] = P(i);
    g.lineWidth = 1;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = pr[j * N + i]; if (!a.visible) continue; const c = T.col.subarray((j * N + i) * 3);
      g.strokeStyle = `rgba(${c[0] * 255 | 0},${c[1] * 255 | 0},${c[2] * 255 | 0},0.8)`;
      for (const nb of [i + 1 < N ? j * N + i + 1 : -1, j + 1 < N ? (j + 1) * N + i : -1]) { if (nb < 0 || !pr[nb].visible) continue; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(pr[nb].x, pr[nb].y); g.stroke(); }
    }
    lineSet(s, (sg, c) => { g.strokeStyle = `rgba(${c[0] * 255 | 0},${c[1] * 255 | 0},${c[2] * 255 | 0},${c[3]})`; g.beginPath(); for (let k = 0; k + 1 < sg.length; k += 2) { const a = s3Project(vp, sg[k], W, H), b = s3Project(vp, sg[k + 1], W, H); if (a.visible && b.visible) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); } } g.stroke(); });
  }
  function drawOverlay(s, vp, W, H, dpr) {
    const g = $('v3Ov').getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); V.markers = [];
    const mark = (wp, text, draw) => { const q = s3Project(vp, wp, W, H); if (!q.visible) return null; V.markers.push({ px: q.x, py: q.y, visible: true, text }); draw(q); return q; };
    for (const b of s.buoys || []) mark(s3World(b.x, b.y, 0, V.ex), b.name || 'Sonobuoy', q => { g.fillStyle = '#ffd166'; g.beginPath(); g.arc(q.x, q.y, 3, 0, 7); g.fill(); });
    for (const t of s.torps || []) mark(s3World(t.x, t.y, t.z || 50, V.ex), `Torpedo (${t.side})`, q => { g.fillStyle = t.side === 'red' ? '#ff6155' : '#5b9eff'; g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(q.x, q.y - 5); g.lineTo(q.x + 5, q.y); g.lineTo(q.x, q.y + 5); g.lineTo(q.x - 5, q.y); g.closePath(); g.fill(); g.stroke(); });
    for (const u of s.units || []) {
      const c = V3_SIDE[u.side] || V3_SIDE.other, rgb = `rgb(${c[0] * 255 | 0},${c[1] * 255 | 0},${c[2] * 255 | 0})`;
      const words = `${u.name}${u.z > 1 ? ` · ${Math.round(u.z)} m deep` : u.z < -1 ? ` · ${Math.round(-u.z / 0.3048)} ft` : ''}${u.note ? ' · ' + u.note : ''}${u.alive === false ? ' · lost' : ''}`;
      mark(s3World(u.x, u.y, u.z || 0, V.ex), words, q => {
        g.globalAlpha = u.alive === false ? 0.45 : 1; g.fillStyle = rgb; g.strokeStyle = '#0b1622'; g.lineWidth = 2; g.beginPath();
        if (u.kind === 'submarine') g.ellipse(q.x, q.y, 7, 4, 0, 0, 7); else if (u.kind === 'helicopter' || u.kind === 'fixedwing') { g.moveTo(q.x, q.y - 6); g.lineTo(q.x + 6, q.y + 5); g.lineTo(q.x - 6, q.y + 5); g.closePath(); } else g.rect(q.x - 5, q.y - 5, 10, 10);
        g.fill(); g.stroke();
        if (V.showLabels) { g.font = '12px sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeText(u.name, q.x + 9, q.y + 4); g.fillStyle = '#fff'; g.fillText(u.name, q.x + 9, q.y + 4); }
        g.globalAlpha = 1;
      });
    }
    // north arrow (projected) and the scale words
    const b = s.bounds, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, a = s3Project(vp, s3World(cx, cy, 0, V.ex), W, H), n = s3Project(vp, s3World(cx, cy + (b.y1 - b.y0) * 0.05, 0, V.ex), W, H);
    if (a.visible && n.visible) { const ang = Math.atan2(n.x - a.x, a.y - n.y); g.save(); g.translate(W - 34, 38); g.rotate(ang); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -16); g.lineTo(7, 8); g.lineTo(0, 3); g.lineTo(-7, 8); g.closePath(); g.fill(); g.restore(); g.fillStyle = '#fff'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.fillText('N', W - 34, 64); g.textAlign = 'left'; }
    const bits = [V.mode === 'webgl' ? null : 'Simple drawing (WebGL is off on this machine)', `Depth stretched ×${V.ex}`, s.curtain && V.showCurtain ? s.curtain.label : null, s.fanLabel && V.showCurtain ? s.fanLabel : null, s.sheet && V.showSheet ? s.sheet.label : null, s.clock || null, 'drag to turn · right-drag or Shift-drag to move · wheel to zoom'];
    $('v3Note').textContent = bits.filter(Boolean).join(' · ');
  }
  function savePng() {
    const a = $('v3Gl'), o = $('v3Ov'), c = document.createElement('canvas'); c.width = a.width; c.height = a.height; const g = c.getContext('2d'); g.drawImage(a, 0, 0); g.drawImage(o, 0, 0);
    const url = c.toDataURL('image/png'), name = `sonar-tda-3d-${new Date().toISOString().slice(0, 10)}.png`;
    if (ctx.saveFile) { const bin = atob(url.split(',')[1]), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); ctx.saveFile(name, u8, 'image/png'); return; }
    const l = document.createElement('a'); l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove();
  }
  // ---------------- open / close ----------------
  function open(getSpec, opts = {}) {
    ensureDom(); V.get = getSpec; V.open = true; V.cam = null; V.spec = null; V.forceMode = opts.mode || V.forceMode;
    $('v3Shade').hidden = false; $('v3Panel').hidden = false; initGl();
    const s = getSpec(); $('v3Cur').parentElement.hidden = !(s && (s.curtain || (s.curtains && s.curtains.length))); $('v3Sheet').parentElement.hidden = !(s && s.sheet); if ($('v3SheetL')) $('v3SheetL').textContent = s && s.sheet && s.sheet.name ? s.sheet.name : 'Coverage';
    /* the depth stretch starts automatic for each opening (the deepest water about a quarter of the width); the slider changes it */
    if (s) { let md = 0; const b = s.bounds; for (let j = 0; j <= 16; j++) for (let i = 0; i <= 16; i++) { const d = s.depthAt(b.x0 + (b.x1 - b.x0) * i / 16, b.y0 + (b.y1 - b.y0) * j / 16); if (Number.isFinite(d)) md = Math.max(md, d); } V.maxD = md; const ex = opts.ex || s3AutoEx(b, md); if (ex !== V.ex) { V.ex = ex; V.terrKey = ''; } $('v3Ex').value = String(V.ex); $('v3ExTxt').textContent = String(V.ex); }
    if (opts.view) { V.spec = s; if (s) V.cam = s3Preset(opts.view, s.bounds, s.focus, V.ex, V.maxD || 0); }
    kick(); setTimeout(kick, 60);
  }
  function close() { if (!V.open) return; V.open = false; if (V.raf) cancelAnimationFrame(V.raf); V.raf = 0; $('v3Shade').hidden = true; $('v3Panel').hidden = true; if (ctx.onClose) ctx.onClose(); }
  window.addEventListener('resize', kick);
  return {
    open, close, isOpen: () => V.open, setEx, preset, refresh: kick, mode: () => V.mode,
    camera: () => (V.cam ? { ...V.cam, at: V.cam.at.slice() } : null), setCamera: c => { V.cam = { ...c, at: c.at.slice() }; kick(); },
    info: () => ({ open: V.open, mode: V.mode, ex: V.ex, frames: V.frames, markers: V.markers.map(m => ({ text: m.text, x: Math.round(m.px), y: Math.round(m.py) })), note: ($('v3Note') || {}).textContent || '', err: V.lastErr, title: ($('v3Title') || {}).textContent || '', curtain: !!(V.spec && V.spec.curtain), curtains: V.spec && V.spec.curtains ? V.spec.curtains.length : 0, sheet: !!(V.spec && V.spec.sheet) }),
  };
}
