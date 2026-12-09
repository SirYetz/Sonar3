// Plan-view editor and drawing for map-placed ocean fronts and eddies (sim/oceanfeatures.js): the Ocean tab (add, list, edit, remove), the map
// symbols with drag handles, an optional background layer (sea-surface temperature or sonic layer depth) and the hover read-out of the local water.
// UI only; the physics is in sim/oceanfeatures.js. Distances shown in nautical miles (surface distance), depths in metres.
import { FEATURE_PRESETS, MAX_FEATURES, activeFeatures, featureField, featureProfileAt, featuresKey, newFeature, cleanFeatures } from '../sim/oceanfeatures.js';
import { terrainDepth, terrainIsLand, latLonOf, NM_M } from '../sim/area.js';
import { featureTone } from './draw.js';
import { terrainKey } from '../sim/terraingrid.js';
import { nciLatLonText } from './ncimport.js';

export const OCEAN_BACKGROUNDS = { none: 'None', sst: 'Sea-surface temperature', sld: 'Sonic layer depth' };
const OF_CORE = Math.SQRT1_2;
const OF_REACH = 2.63;
const OF_BG_N = 56;
const OF_SHORT = { warmRing: 'Warm ring', coldRing: 'Cold ring', shelfSlope: 'Shelf-slope front', wbcFront: 'Boundary-current front', polarFront: 'Polar front' };

// Sonic layer depth (m) of a sound-speed column c (spacing dz): depth of the first sound-speed maximum below the surface; zMax when c increases all
// the way down the column; 0 when it decreases from the surface (no surface duct). Same definition as oceanfeatures.js featureField 'sld'.
export function columnSld(c, dz, zMax) {
  for (let i = 1; i < c.length - 1; i++) if (c[i] >= c[i - 1] && c[i] > c[i + 1]) return i * dz;
  return c.length > 1 && c[c.length - 1] >= c[c.length - 2] ? zMax : 0;
}
// '#rrggbb' (or rgb()) plus alpha -> rgba() string.
function ofRgba(col, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(col.trim());
  if (m) { const v = parseInt(m[1], 16); return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`; }
  const r = /rgba?\(([^)]+)\)/.exec(col); if (r) { const p = r[1].split(',').map(Number); return `rgba(${p[0]},${p[1]},${p[2]},${a})`; }
  return col;
}
const ofWrap = a => ((a % 360) + 360) % 360;
const ofEsc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * ctx: { state, $, cssv, toPx(L, x, y), fromPx(L, px, py), layout() (current plan layout), redraw(), changed(live) (water edited: redraw and
 * debounce the plan recompute), editing() (true while the Ocean tab is shown) }.
 */
export function createOceanMap(ctx) {
  const { state, $, cssv, toPx, fromPx, layout, redraw, changed, editing } = ctx;
  const O = { sel: null, drag: null, place: false, bg: null, bgKey: '', bgAt: 0, listSig: null, tipRaf: 0 };
  const feats = () => (Array.isArray(state.area.features) ? state.area.features : (state.area.features = []));
  const byId = id => feats().find(f => f.id === id);
  const nm = m => (m / NM_M);
  const toneCol = f => cssv(featureTone(f, state.ocean) === 'cold' ? '--cold' : '--warm');
  const half = () => state.area.sizeM / 2;
  const clampXY = v => Math.max(-half(), Math.min(half(), v));
  const dSst = f => { if (f.ocean) return (f.ocean.surfaceTemp ?? state.ocean.surfaceTemp) - state.ocean.surfaceTemp; const pr = FEATURE_PRESETS[f.preset]; return ((f.offset && Number.isFinite(f.offset.surfaceTemp)) ? f.offset.surfaceTemp : (pr ? pr.offset.surfaceTemp || 0 : 0)) * (Number.isFinite(f.strength) ? f.strength : 1); };

  // ---------- background layer (SST / sonic layer depth), cached by a signature ----------
  const bgKind = () => (OCEAN_BACKGROUNDS[state.view.planOcean] ? state.view.planOcean : 'none');
  function mainValue(q) {
    const p = featureProfileAt({ ...state.area, features: [] }, state.ocean, 0, 0, 1001, 1);
    return q === 'sst' ? p.T[0] : columnSld(p.c, 1, 1000);
  }
  function bgImage() {
    const q = bgKind(); if (q === 'none') return null;
    const key = JSON.stringify([q, featuresKey(state.area), state.ocean, terrainKey(state.area.terrain), state.area.sizeM, document.documentElement.dataset.theme || '']);
    if (key === O.bgKey && O.bg) return O.bg;
    const now = performance.now(); if (O.drag && O.bg && O.bg.q === q && now - O.bgAt < 250) return O.bg;
    const F = featureField(state.area, state.ocean, { n: OF_BG_N, quantity: q }), ref = mainValue(q), n = F.n;
    let dmax = 0; for (let i = 0; i < F.v.length; i++) dmax = Math.max(dmax, Math.abs(F.v[i] - ref));
    // diverging about the main water: the main water stays clear (seabed shading shows through), feature water is tinted by how far it differs
    const up = q === 'sst' ? [205, 62, 42] : [32, 104, 196], dn = q === 'sst' ? [36, 98, 200] : [214, 128, 18];
    const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), im = g.createImageData(n, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const v = F.v[(n - 1 - j) * n + i] - ref, t = dmax > 1e-6 ? Math.min(1, Math.abs(v) / dmax) : 0, col = v >= 0 ? up : dn;
      im.data.set([col[0], col[1], col[2], Math.round(18 + 112 * t) * (t > 0.01 ? 1 : 0)], (j * n + i) * 4);
    }
    g.putImageData(im, 0, 0);
    O.bg = { img: c, q, min: F.min, max: F.max, ref, dmax, up, dn }; O.bgKey = key; O.bgAt = now; return O.bg;
  }
  function drawBackground(g, L) {
    const B = bgImage(); if (!B) return;
    const [ax, ay] = toPx(L, -L.half, L.half); g.save(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(B.img, ax, ay, 2 * L.half * L.k, 2 * L.half * L.k); g.restore();
  }
  function drawLegend(g, L) {
    const B = bgKind() === 'none' ? null : bgImage(); if (!B) return;
    const sst = B.q === 'sst', f = v => sst ? v.toFixed(1) : Math.round(v).toString(), unit = sst ? '°C' : 'm';
    const title = sst ? 'Sea-surface temperature' : 'Sonic layer depth', w = 196, h = B.dmax > 1e-6 ? 54 : 36, x = L.x0 + L.side - w - 6, y = L.y0 + L.side - h - 6;
    g.save(); g.fillStyle = cssv('--legendbg'); g.strokeStyle = cssv('--line'); g.lineWidth = 1; g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 5) : g.rect(x, y, w, h); g.fill(); g.stroke();
    g.fillStyle = cssv('--fg'); g.font = '600 11px ' + cssv('--body'); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(title + ` (${unit})`, x + 8, y + 15);
    g.font = '10px ' + cssv('--mono'); g.fillStyle = cssv('--fg2');
    if (B.dmax <= 1e-6) { g.fillText(`uniform ${f(B.ref)} ${unit}: add a front or eddy`, x + 8, y + 29); g.restore(); return; }
    const bx = x + 8, bw = w - 16, by = y + 21, gr = g.createLinearGradient(bx, 0, bx + bw, 0), eps = 1e-3 * Math.max(1, B.dmax);
    const cs = (col, a) => `rgba(${col[0]},${col[1]},${col[2]},${a})`, onlyUp = B.min >= B.ref - eps, onlyDn = B.max <= B.ref + eps;
    // one-sided bar when the features only raise (or only lower) the value; diverging about the main water otherwise
    let labs;
    if (onlyUp) { gr.addColorStop(0, cs(B.up, 0)); gr.addColorStop(1, cs(B.up, 0.85)); labs = [`${f(B.ref)} main`, null, f(B.max)]; }
    else if (onlyDn) { gr.addColorStop(0, cs(B.dn, 0.85)); gr.addColorStop(1, cs(B.dn, 0)); labs = [f(B.min), null, `${f(B.ref)} main`]; }
    else { gr.addColorStop(0, cs(B.dn, 0.85)); gr.addColorStop(0.5, cs(B.dn, 0)); gr.addColorStop(0.5, cs(B.up, 0)); gr.addColorStop(1, cs(B.up, 0.85)); labs = [f(B.ref - B.dmax), `${f(B.ref)} main`, f(B.ref + B.dmax)]; }
    g.fillStyle = gr; g.fillRect(bx, by, bw, 10); g.strokeStyle = cssv('--axis'); g.strokeRect(bx + 0.5, by + 0.5, bw - 1, 9);
    g.fillStyle = cssv('--fg2'); g.textAlign = 'left'; g.fillText(labs[0], bx, by + 22); if (labs[1]) { g.textAlign = 'center'; g.fillText(labs[1], bx + bw / 2, by + 22); } g.textAlign = 'right'; g.fillText(labs[2], bx + bw, by + 22);
    g.restore();
  }

  // ---------- map symbols ----------
  const frontGeo = f => { const b = f.bearing * Math.PI / 180; return { d: [Math.sin(b), Math.cos(b)], n: [Math.cos(b), -Math.sin(b)] }; };
  const ROT_PX = 64;
  // Handle positions (pixels) of feature f: centre, and for fronts the rotation and width handles, for eddies the radius handle.
  function handles(f, L) {
    const [cx, cy] = toPx(L, f.x, f.y), out = { move: [cx, cy] };
    if (f.type === 'front') {
      const { d, n } = frontGeo(f), wp = Math.max(16, f.width / 2 * L.k);
      out.rot = [cx + d[0] * ROT_PX, cy - d[1] * ROT_PX]; out.width = [cx + n[0] * wp, cy - n[1] * wp];
    } else { const r = Math.max(14, OF_CORE * f.radius * L.k); out.radius = [cx + r * Math.SQRT1_2, cy - r * Math.SQRT1_2]; }
    return out;
  }
  function label(g, txt, x, y, col, align = 'left') {
    g.font = '600 12px ' + cssv('--body'); const tw = g.measureText(txt).width, x0 = align === 'center' ? x - tw / 2 : x;
    g.fillStyle = cssv('--legendbg'); g.fillRect(x0 - 4, y - 10, tw + 8, 16); g.fillStyle = col; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(txt, x0, y - 2);
  }
  function arrowHead(g, x, y, ang, s = 8) { g.beginPath(); g.moveTo(x, y); g.lineTo(x - s * Math.cos(ang - 0.45), y - s * Math.sin(ang - 0.45)); g.lineTo(x - s * Math.cos(ang + 0.45), y - s * Math.sin(ang + 0.45)); g.closePath(); g.fill(); }
  function drawFront(g, L, f, sel, edit) {
    const col = toneCol(f), { d, n } = frontGeo(f), [cx, cy] = toPx(L, f.x, f.y), BIG = 4 * L.half * L.k, wpx = f.width * L.k;
    const P = (along, across) => [cx + d[0] * along + n[0] * across, cy - d[1] * along - n[1] * across];
    // far side: light tint that ramps across the transition (cosine weight drawn as a linear ramp) and stays on beyond it
    const [g0x, g0y] = P(0, -wpx / 2), [g1x, g1y] = P(0, wpx / 2), gr = g.createLinearGradient(g0x, g0y, g1x, g1y);
    gr.addColorStop(0, ofRgba(col, 0)); gr.addColorStop(1, ofRgba(col, sel ? 0.16 : 0.11));
    g.fillStyle = gr; g.beginPath(); const q = [P(BIG, -wpx / 2), P(-BIG, -wpx / 2), P(-BIG, BIG), P(BIG, BIG)]; g.moveTo(...q[0]); q.slice(1).forEach(p => g.lineTo(...p)); g.closePath(); g.fill();
    // transition edges (dashed) and the front line itself
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([6, 5]); g.globalAlpha = 0.85;
    for (const s of [-wpx / 2, wpx / 2]) { g.beginPath(); g.moveTo(...P(-BIG, s)); g.lineTo(...P(BIG, s)); g.stroke(); }
    g.setLineDash([]); g.globalAlpha = 1; g.lineWidth = sel ? 3.2 : 2.4;
    g.strokeStyle = cssv('--plotbg'); g.lineWidth += 2.5; g.beginPath(); g.moveTo(...P(-BIG, 0)); g.lineTo(...P(BIG, 0)); g.stroke();
    g.strokeStyle = col; g.lineWidth = sel ? 3.2 : 2.4; g.beginPath(); g.moveTo(...P(-BIG, 0)); g.lineTo(...P(BIG, 0)); g.stroke();
    // arrow toward the feature water, from the line across the transition
    const al = Math.max(30, Math.min(90, wpx / 2 + 14)), [ax, ay] = P(-ROT_PX * 0.55, 0), [bx, by] = P(-ROT_PX * 0.55, al);
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2.2; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); arrowHead(g, bx, by, Math.atan2(by - ay, bx - ax), 10);
    const tone = featureTone(f, state.ocean), ds = dSst(f), lt = `${tone === 'cold' ? 'colder' : 'warmer'}${Math.abs(ds) >= 0.05 ? ` (${ds > 0 ? '+' : ''}${ds.toFixed(1)} °C)` : ''}`;
    label(g, lt, bx + (n[0] >= 0 ? 6 : -6), by + (n[1] >= 0 ? -8 : 12), col, n[0] >= 0 ? 'left' : 'center');
    const [lx, ly] = P(ROT_PX + 74, -16); label(g, f.name || f.id, lx, ly, cssv('--fg'), 'center');
    if (edit) drawHandles(g, L, f, sel, col);
  }
  function drawEddy(g, L, f, sel, edit) {
    const col = toneCol(f), [cx, cy] = toPx(L, f.x, f.y), R = f.radius * L.k, rc = OF_CORE * R, rr = OF_REACH * R;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rr); gr.addColorStop(0, ofRgba(col, sel ? 0.26 : 0.2)); gr.addColorStop(0.32, ofRgba(col, sel ? 0.13 : 0.1)); gr.addColorStop(1, ofRgba(col, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, rr, 0, 7); g.fill();
    g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([5, 5]); g.globalAlpha = 0.85; g.beginPath(); g.arc(cx, cy, rr, 0, 7); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    g.strokeStyle = cssv('--plotbg'); g.lineWidth = sel ? 5.5 : 4.5; g.beginPath(); g.arc(cx, cy, rc, 0, 7); g.stroke();
    g.strokeStyle = col; g.lineWidth = sel ? 3 : 2.2; g.beginPath(); g.arc(cx, cy, rc, 0, 7); g.stroke();
    // swirl arrows on the strongest-current ring: a warm-core ring turns clockwise in the northern hemisphere (anticyclonic), a cold-core ring the other way
    const cw = (featureTone(f, state.ocean) === 'warm') === ((state.area.lat0 || 0) >= 0); g.fillStyle = col;
    if (rc > 12) for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + k * 2 * Math.PI / 3 + 0.5, x = cx + rc * Math.cos(a), y = cy + rc * Math.sin(a); arrowHead(g, x, y, a + (cw ? Math.PI / 2 : -Math.PI / 2), 9); }
    const ds = dSst(f), t2 = `${featureTone(f, state.ocean) === 'cold' ? 'cold' : 'warm'} core${Math.abs(ds) >= 0.05 ? ` ${ds > 0 ? '+' : ''}${ds.toFixed(1)} °C` : ''}`;
    label(g, f.name || f.id, cx, cy + rc + 16, cssv('--fg'), 'center'); label(g, t2, cx, cy + rc + 33, col, 'center');
    if (edit) drawHandles(g, L, f, sel, col);
  }
  function drawHandles(g, L, f, sel, col) {
    const H = handles(f, L), bg = cssv('--plotbg'), ac = cssv('--accent');
    g.lineWidth = 2; g.fillStyle = col; g.strokeStyle = bg; g.beginPath(); g.arc(H.move[0], H.move[1], sel ? 8 : 6.5, 0, 7); g.fill(); g.stroke();
    if (sel) { g.strokeStyle = ac; g.lineWidth = 2; g.beginPath(); g.arc(H.move[0], H.move[1], 12, 0, 7); g.stroke(); }
    if (!sel) return;
    const knob = (p, sq) => { g.fillStyle = bg; g.strokeStyle = ac; g.lineWidth = 2; g.beginPath(); if (sq) g.rect(p[0] - 6, p[1] - 6, 12, 12); else g.arc(p[0], p[1], 7, 0, 7); g.fill(); g.stroke(); };
    if (H.rot) {
      g.strokeStyle = ac; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(...H.move); g.lineTo(...H.rot); g.stroke(); g.setLineDash([]); knob(H.rot, false);
      g.beginPath(); g.arc(H.rot[0], H.rot[1], 3.5, 0.3, 5.2); g.stroke();
    }
    if (H.width) knob(H.width, true);
    if (H.radius) knob(H.radius, true);
  }
  function drawFeatures(g, L) {
    const F = activeFeatures(state.area); if (!F.length) return;
    const ed = editing(); g.save(); g.beginPath(); g.rect(L.x0, L.y0, L.side, L.side); g.clip();
    for (const f of F) if (f.id !== O.sel) (f.type === 'front' ? drawFront : drawEddy)(g, L, f, false, ed);
    const s = F.find(f => f.id === O.sel); if (s) (s.type === 'front' ? drawFront : drawEddy)(g, L, s, true, ed);
    g.restore();
  }

  // ---------- pointer and keyboard editing (only while the Ocean tab is shown) ----------
  function hit(px, py) {
    const L = layout(); if (!L || !editing()) return null; const F = activeFeatures(state.area);
    const s = F.find(f => f.id === O.sel);
    if (s) { const H = handles(s, L); for (const k of ['rot', 'width', 'radius', 'move']) if (H[k] && Math.hypot(H[k][0] - px, H[k][1] - py) <= 11) return { id: s.id, h: k }; }
    let best = null, bd = 12; for (const f of F) { const [x, y] = toPx(L, f.x, f.y), d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = { id: f.id, h: 'move' }; } }
    return best;
  }
  function down(px, py) {
    const L = layout(); if (!L || !editing()) return false;
    if (O.place) { const [x, y] = fromPx(L, px, py); add($('ofPreset').value, x, y); O.place = false; syncUI(); return true; }
    const h = hit(px, py); if (!h) return false;
    const f = byId(h.id), [x, y] = fromPx(L, px, py); O.sel = h.id; O.drag = { ...h, dx: f.x - x, dy: f.y - y }; syncUI(); redraw(); return true;
  }
  function move(px, py) {
    if (!O.drag) return false; const L = layout(), f = byId(O.drag.id); if (!L || !f) { O.drag = null; return false; }
    const [x, y] = fromPx(L, px, py), h = O.drag.h;
    if (h === 'move') { f.x = Math.round(clampXY(x + O.drag.dx)); f.y = Math.round(clampXY(y + O.drag.dy)); }
    else if (h === 'rot') { f.bearing = Math.round(ofWrap(Math.atan2(x - f.x, y - f.y) * 180 / Math.PI)); }
    else if (h === 'width') { const { n } = frontGeo(f), s = (x - f.x) * n[0] + (y - f.y) * n[1]; f.width = Math.round(Math.min(200000, Math.max(500, 2 * Math.abs(s)))); }
    else if (h === 'radius') { f.radius = Math.round(Math.min(300000, Math.max(2000, Math.hypot(x - f.x, y - f.y) / OF_CORE))); }
    syncValues(); changed(true); return true;
  }
  function up() { if (!O.drag) return false; O.drag = null; changed(false); return true; }
  function cursorAt(px, py) { if (O.place && editing()) return 'copy'; const h = hit(px, py); return !h ? null : h.h === 'move' ? 'move' : h.h === 'rot' ? 'grab' : h.h === 'width' || h.h === 'radius' ? 'ew-resize' : null; }
  // Keyboard: arrows move the selected feature 1 nm (Shift: 5 nm); [ and ] turn a front 5°; + and - grow or shrink it 10 %; Escape clears the selection.
  function key(e) {
    if (!editing() || !O.sel) return false; const f = byId(O.sel); if (!f) return false;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key], s = (e.shiftKey ? 5 : 1) * NM_M;
    if (d) { f.x = Math.round(clampXY(f.x + d[0] * s)); f.y = Math.round(clampXY(f.y + d[1] * s)); }
    else if ((e.key === '[' || e.key === ']') && f.type === 'front') f.bearing = ofWrap(f.bearing + (e.key === ']' ? 5 : -5));
    else if (e.key === '+' || e.key === '=' || e.key === '-') { const k = e.key === '-' ? 1 / 1.1 : 1.1; if (f.type === 'front') f.width = Math.round(Math.min(200000, Math.max(500, f.width * k))); else f.radius = Math.round(Math.min(300000, Math.max(2000, f.radius * k))); }
    else if (e.key === 'Escape') { O.sel = null; syncUI(); redraw(); return true; }
    else return false;
    e.preventDefault(); syncValues(); changed(false); return true;
  }

  // ---------- hover read-out of the local water ----------
  function tipText(x, y, brief) {
    const A = state.area, zb = terrainDepth(A, x, y), land = terrainIsLand(A, x, y), ll = A.geo ? `<br>${nciLatLonText(latLonOf(A, { x, y }), 3)}` : '';
    if (brief || land) return `<b>E ${nm(x).toFixed(1)} nm, N ${nm(y).toFixed(1)} nm</b>${ll}<br>${land ? 'Land' : `Seabed ${Math.round(zb)} m`}`;
    const n = Math.max(3, Math.min(1001, Math.floor(zb) + 1)), p = featureProfileAt(A, state.ocean, x, y, n, 1), F = activeFeatures(A);
    const sld = columnSld(p.c, 1, n - 1), sldT = sld <= 0 ? 'none at the surface' : sld >= n - 1 ? `≥ ${n - 1} m` : `${sld} m`;
    const ins = F.map((f, i) => [f, p.weights[i] || 0]).filter(q => q[1] >= 0.05).map(([f, w]) => `${ofEsc(f.name || f.id)} ${Math.round(w * 100)} %`);
    return `<b>E ${nm(x).toFixed(1)} nm, N ${nm(y).toFixed(1)} nm</b>${ll}<br>Surface ${p.T[0].toFixed(1)} °C · ${p.c[0].toFixed(1)} m/s<br>Sonic layer ${sldT} · seabed ${Math.round(zb)} m<br>${ins.length ? 'Feature water: ' + ins.join(', ') : 'Main water (no front or eddy here)'}`;
  }
  function hover(px, py) {
    const tip = $('ofTip'); if (!tip) return; const L = layout();
    const full = editing() || bgKind() !== 'none', show = L && (full || !!state.area.geo) && px >= L.x0 && px <= L.x0 + L.side && py >= L.y0 && py <= L.y0 + L.side && !O.drag;
    if (!show) { tip.hidden = true; return; }
    cancelAnimationFrame(O.tipRaf);
    O.tipRaf = requestAnimationFrame(() => {
      const [x, y] = fromPx(L, px, py); tip.innerHTML = tipText(x, y, !full); tip.hidden = false;
      const W = tip.offsetWidth, H = tip.offsetHeight, cw = tip.parentElement.clientWidth, ch = tip.parentElement.clientHeight;
      tip.style.left = Math.max(2, px + 16 + W > cw ? px - W - 12 : px + 16) + 'px'; tip.style.top = Math.max(2, py + 16 + H > ch ? py - H - 12 : py + 16) + 'px';
    });
  }
  const hideTip = () => { const t = $('ofTip'); if (t) t.hidden = true; };

  // ---------- Ocean tab: add, list, edit, remove ----------
  function add(presetKey, x, y) {
    const F = feats(); if (F.length >= MAX_FEATURES) return null;
    const L = layout(), cx = x ?? (L ? L.cx : 0), cy = y ?? (L ? L.cy : 0), f = newFeature(F, presetKey, Math.round(clampXY(cx)), Math.round(clampXY(cy)), 0);
    f.name = `${OF_SHORT[f.preset] || FEATURE_PRESETS[f.preset].label.replace(/ \(.*\)$/, '')} ${f.id.slice(1)}`;
    const r = cleanFeatures([...F, f], half()); state.area.features = r.features; O.sel = f.id; syncUI(); changed(false); return f;
  }
  function remove(id) { state.area.features = feats().filter(f => f.id !== id); if (O.sel === id) O.sel = null; syncUI(); changed(false); }
  const presetOptions = () => {
    const grp = t => Object.entries(FEATURE_PRESETS).filter(([, p]) => p.type === t).map(([k, p]) => `<option value="${k}">${ofEsc(p.label)}</option>`).join('');
    return `<optgroup label="Eddies (rings)">${grp('eddy')}</optgroup><optgroup label="Fronts">${grp('front')}</optgroup>`;
  };
  function card(f) {
    const pr = FEATURE_PRESETS[f.preset], kind = f.ocean ? 'custom water (from the section)' : pr ? pr.label : f.type, tone = featureTone(f, state.ocean);
    const sizeRow = f.type === 'front'
      ? `<label>Line bearing <span class="ofin"><input type="number" data-k="bearing" min="0" max="359" step="5"> °</span></label><label>Transition width <span class="ofin"><input type="number" data-k="width" min="0.3" max="108" step="0.5"> nm</span></label>`
      : `<label>e-folding radius R <span class="ofin"><input type="number" data-k="radius" min="1.1" max="162" step="1"> nm</span></label><label>Fastest current at <span class="ofin ofro" data-k="core"></span></label>`;
    const why = f.type === 'front' ? 'Feature water lies on the side the arrow points to (right of the line bearing). Dashed lines: edges of the transition.' : `Solid ring: strongest current (0.71 R). Dashed ring: edge of the effect (${OF_REACH} R).`;
    return `<div class="ofItem" data-id="${ofEsc(f.id)}" aria-selected="${f.id === O.sel}">
      <div class="ofHead"><span class="ofSw ${tone}" aria-hidden="true"></span><input type="text" data-k="name" maxlength="40" aria-label="Name"><button type="button" class="ofDel" data-act="del" title="Remove this ${f.type}" aria-label="Remove ${ofEsc(f.name || f.id)}">Remove</button></div>
      <div class="ofKind">${f.type === 'front' ? 'Front' : 'Eddy'} · ${ofEsc(kind)}</div>
      <div class="ofGrid">
        <label class="ofStr">Strength <span class="ofin"><input type="range" data-k="strength" min="0" max="2" step="0.05" ${f.ocean ? 'disabled title="Replacement water from the section: edit by moving a new preset instead"' : ''}><output data-k="strengthTxt"></output></span></label>
        ${sizeRow}
        <label>Centre east <span class="ofin"><input type="number" data-k="xe" step="0.5"> nm</span></label><label>Centre north <span class="ofin"><input type="number" data-k="yn" step="0.5"> nm</span></label>
      </div>
      <div class="hint">${why}</div></div>`;
  }
  function syncValues() {
    const box = $('ofList'); if (!box) return;
    for (const el of box.querySelectorAll('.ofItem')) {
      const f = byId(el.dataset.id); if (!f) continue; el.setAttribute('aria-selected', String(f.id === O.sel));
      const set = (k, v) => { const i = el.querySelector(`[data-k="${k}"]`); if (i && document.activeElement !== i) { if (i.tagName === 'OUTPUT' || i.tagName === 'SPAN') i.textContent = v; else i.value = v; } };
      set('name', f.name || f.id); set('strength', f.strength ?? 1); set('xe', nm(f.x).toFixed(1)); set('yn', nm(f.y).toFixed(1));
      const ds = dSst(f); set('strengthTxt', f.ocean ? 'fixed' : `×${(f.strength ?? 1).toFixed(2)} · ${ds > 0 ? '+' : ''}${ds.toFixed(1)} °C`);
      if (f.type === 'front') { set('bearing', Math.round(f.bearing)); set('width', nm(f.width).toFixed(1)); } else { set('radius', nm(f.radius).toFixed(1)); set('core', `${nm(OF_CORE * f.radius).toFixed(1)} nm`); }
      const sw = el.querySelector('.ofSw'); if (sw) sw.className = 'ofSw ' + featureTone(f, state.ocean);
    }
  }
  function syncUI() {
    const box = $('ofList'); if (!box) return; const F = feats();
    if (O.sel && !byId(O.sel)) O.sel = null;
    const sig = F.map(f => f.id + f.type + (f.ocean ? 'o' : f.preset)).join('|');
    if (sig !== O.listSig) { O.listSig = sig; box.innerHTML = F.length ? F.map(card).join('') : '<div class="ofEmpty">No fronts or eddies yet. Choose a kind above and press <b>Add at map centre</b>, or <b>Place on map</b> and click where it should go.</div>'; }
    syncValues();
    const full = F.length >= MAX_FEATURES; $('ofAdd').disabled = full; $('ofPlace').disabled = full;
    $('ofPlace').setAttribute('aria-pressed', String(O.place)); $('ofPlace').textContent = O.place ? 'Click the map…' : 'Place on map';
    $('ofCount').textContent = `${F.length} of ${MAX_FEATURES}` + (full ? ' (full: remove one to add another)' : '');
    if ($('ofBg').value !== bgKind()) $('ofBg').value = bgKind();
  }
  function setup() {
    $('ofPreset').innerHTML = presetOptions(); $('ofPreset').value = 'warmRing';
    $('ofBg').innerHTML = Object.entries(OCEAN_BACKGROUNDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
    $('ofBg').addEventListener('change', e => { state.view.planOcean = e.target.value; redraw(); });
    $('ofAdd').addEventListener('click', () => add($('ofPreset').value));
    $('ofPlace').addEventListener('click', () => { O.place = !O.place; syncUI(); });
    const box = $('ofList');
    box.addEventListener('click', e => {
      const it = e.target.closest('.ofItem'); if (!it) return;
      if (e.target.closest('[data-act="del"]')) { remove(it.dataset.id); return; }
      if (O.sel !== it.dataset.id) { O.sel = it.dataset.id; syncValues(); redraw(); }
    });
    const edit = (e, commit) => {
      const it = e.target.closest('.ofItem'), k = e.target.dataset.k; if (!it || !k) return; const f = byId(it.dataset.id); if (!f) return;
      const v = e.target.value; if (k !== 'name' && (v === '' || !Number.isFinite(+v))) return;
      if (k === 'name') { if (!v.trim()) return; f.name = v.slice(0, 40); redraw(); return; }
      const x = +v;
      if (k === 'strength') f.strength = Math.min(2, Math.max(0, x));
      else if (k === 'bearing') f.bearing = ofWrap(x);
      else if (k === 'width') f.width = Math.min(200000, Math.max(500, x * NM_M));
      else if (k === 'radius') f.radius = Math.min(300000, Math.max(2000, x * NM_M));
      else if (k === 'xe') f.x = Math.round(clampXY(x * NM_M));
      else if (k === 'yn') f.y = Math.round(clampXY(x * NM_M));
      O.sel = f.id; syncValues(); changed(!commit);
    };
    box.addEventListener('input', e => edit(e, false)); box.addEventListener('change', e => edit(e, true));
    box.addEventListener('focusout', () => syncValues());
    syncUI();
  }
  return {
    setup, syncUI, drawBackground, drawFeatures, drawLegend, down, move, up, key, hover, hideTip, cursorAt, add, remove,
    get sel() { return O.sel; }, set sel(id) { O.sel = id; syncUI(); }, get dragging() { return !!O.drag; }, get placing() { return O.place; },
    handlesOf: id => { const f = byId(id), L = layout(); return f && L ? handles(f, L) : null; },
    get bg() { return O.bg; },
  };
}
