import { FEATURE_PRESETS } from '../sim/oceanfeatures.js';
import { SF_PRINT_SEQ, SF_PRINT_DIV, SF_PRINT_DASH } from './secfield.js';
import { sspMetrics } from '../physics/environment.js';
// Canvas drawing: range-depth field, profile panels, PD-vs-range chart, colour bars.
export const M = { l: 54, r: 12, t: 14, b: 36 }; // shared margins so depth axes line up between canvases

const css = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim();

// 'warm' or 'cold' for a map front/eddy (sim/oceanfeatures.js): the sign of its surface-temperature change against the main ocean
// (preset offset times strength, or the replacement water's surface temperature); an eddy with no change falls back to its kind.
export function featureTone(f, main) {
  if (!f) return 'warm';
  let d;
  if (f.ocean && typeof f.ocean === 'object') d = (f.ocean.surfaceTemp ?? 0) - ((main && main.surfaceTemp) ?? 0);
  else { const pr = FEATURE_PRESETS[f.preset], off = { ...(pr ? pr.offset : {}), ...(f.offset || {}) }; d = (off.surfaceTemp || 0) * (Number.isFinite(f.strength) ? f.strength : 1); }
  if (Math.abs(d) < 1e-9) return f.kind === 'cold' ? 'cold' : 'warm';
  return d > 0 ? 'warm' : 'cold';
}

export function fitCanvas(cv) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(50, cv.clientWidth), h = Math.max(50, cv.clientHeight);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// ---- colour maps ----
const STOPS = {
  // low -> high, perceptually ordered (viridis-like)
  seq: [[68, 1, 84], [65, 68, 135], [42, 120, 142], [34, 168, 132], [122, 209, 81], [253, 231, 37]],
  // diverging: warm (negative) - neutral - cool (positive)
  div: [[179, 88, 6], [241, 163, 64], [226, 226, 226], [153, 194, 224], [33, 113, 181]],
  // strong diverging for the sound speed change (v62): slower = deep blue, no change = the theme's neutral (middle stop, set at draw time), faster = deep red
  div2: [[5, 48, 97], [33, 102, 172], [103, 169, 207], [226, 226, 226], [239, 138, 98], [178, 24, 43], [103, 0, 31]],
};
// The neutral middle of div2 follows the theme (--divmid) so "no change" is quiet in the light and the dark theme alike.
// v64: the print palette (light, red-light safe: ui/secfield.js) swaps the colour maps and adds line styles; the colours themselves come from the
// CSS tokens, which the page switches with :root[data-palette="print"].
let drawPal = 'screen';
export function drawSetPalette(p) { drawPal = p === 'print' ? 'print' : 'screen'; }
export const drawPalette = () => drawPal;
const stopsOf = map => (drawPal === 'print' ? (map === 'seq' ? SF_PRINT_SEQ : SF_PRINT_DIV) : STOPS[map]);
function setDivMid() { const m = css('--divmid').match(/^#([0-9a-f]{6})$/i); if (m) STOPS.div2[3] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)); }
function ramp(stops, t) {
  t = Math.min(1, Math.max(0, t));
  const x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const a = stops[i], b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
export const LAYERS = {
  tl:  { short: 'TL', label: 'Transmission loss', unit: 'dB', lo: 40, hi: 120, map: 'seq', reverse: true },
  pd1: { short: 'PD passive', label: '1-way PD (passive)', unit: '%', lo: 0, hi: 100, map: 'seq', scale: 100 },
  pd2: { short: 'PD active', label: '2-way PD (active)', unit: '%', lo: 0, hi: 100, map: 'seq', scale: 100 },
  se1: { short: 'SE passive', label: '1-way signal excess', unit: 'dB', lo: -40, hi: 40, map: 'div' },
  se2: { short: 'SE active', label: '2-way signal excess', unit: 'dB', lo: -40, hi: 40, map: 'div' },
  cs:  { short: 'Sound speed', label: 'Sound speed', unit: 'm/s', lo: 1480, hi: 1540, map: 'seq' },
  dcs: { short: 'Δ speed', label: 'Sound speed change', unit: 'm/s', lo: -10, hi: 10, map: 'div2' },
};
const colorOf = (L, v) => ramp(stopsOf(L.map), (L.reverse ? 1 - (v - L.lo) / (L.hi - L.lo) : (v - L.lo) / (L.hi - L.lo)));

export function drawColorbar(cv, layerKey, Lover = null) {
  const { ctx, w, h } = fitCanvas(cv);
  const L = Lover || LAYERS[layerKey];
  ctx.clearRect(0, 0, w, h); setDivMid();
  const x0 = 4, x1 = w - 4, y0 = 2, y1 = 12;
  for (let x = x0; x < x1; x++) {
    const v = L.lo + (L.hi - L.lo) * (x - x0) / (x1 - x0);
    const c = colorOf(L, v); ctx.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; ctx.fillRect(x, y0, 1.5, y1 - y0);
  }
  ctx.fillStyle = css('--muted'); ctx.font = '11px ' + css('--mono'); ctx.textBaseline = 'top';
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const v = L.lo + (L.hi - L.lo) * i / n, x = x0 + (x1 - x0) * i / n;
    ctx.textAlign = i === 0 ? 'left' : i === n ? 'right' : 'center';
    ctx.fillText(v + (i === n ? ' ' + L.unit : ''), x, y1 + 3);
  }
}

function niceTicks(lo, hi, n) {
  const span = hi - lo, raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function axes(ctx, w, h, xr, yr, xLabel, yLabel, opt = {}) {
  const x0 = M.l, x1 = w - M.r, y0 = M.t, y1 = h - M.b;
  ctx.font = '11px ' + css('--mono'); ctx.fillStyle = css('--muted'); ctx.strokeStyle = css('--grid'); ctx.lineWidth = 1;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (const v of niceTicks(xr[0], xr[1], Math.max(3, Math.floor((x1 - x0) / 90)))) {
    const x = x0 + (v - xr[0]) / (xr[1] - xr[0]) * (x1 - x0);
    if (!opt.noGridX) { ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); }
    ctx.fillText(String(v), x, y1 + 5);
  }
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  for (const v of niceTicks(yr[0], yr[1], Math.max(3, Math.floor((y1 - y0) / 60)))) {
    const y = opt.yDown ? y0 + (v - yr[0]) / (yr[1] - yr[0]) * (y1 - y0) : y1 - (v - yr[0]) / (yr[1] - yr[0]) * (y1 - y0);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    if (!opt.noYLabels) ctx.fillText(String(v), x0 - 6, y);
  }
  ctx.fillStyle = css('--fg2'); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  ctx.fillText(xLabel, (x0 + x1) / 2, h - 3);
  if (yLabel && !opt.noYLabels) { ctx.save(); ctx.translate(11, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'top'; ctx.fillText(yLabel, 0, 0); ctx.restore(); }
}

let offscreen = null;

// ---------------- main range-depth plot ----------------
// S: { field, data (Float32Array nr*nz of layer values), layer, env, rmax, zmax, zs, target:{r,z}|null,
//      rays|null, contours:[{level,color,label}], targetDepth }
export function drawMain(cv, S) {
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const x0 = M.l, x1 = w - M.r, y0 = M.t, y1 = h - M.b, pw = x1 - x0, ph = y1 - y0;
  const { field, env } = S, L = S.L || LAYERS[S.layer]; setDivMid();
  const X = r => x0 + r / S.rmax * pw, Z = z => y0 + z / S.zmax * ph;
  // plot background
  ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, pw, ph);
  // heat map
  if (S.data) {
    const { nr, nz } = field;
    if (!offscreen) offscreen = document.createElement('canvas');
    offscreen.width = nr; offscreen.height = nz;
    const octx = offscreen.getContext('2d'), img = octx.createImageData(nr, nz), px = img.data;
    const sc = L.scale || 1;
    for (let j = 0; j < nr; j++) {
      const bz = env.bottomDepth((j + 0.5) * field.dr);
      for (let i = 0; i < nz; i++) {
        const o = (i * nr + j) * 4, z = (i + 0.5) * field.dz;
        if (z > bz || !Number.isFinite(S.data[i * nr + j])) { px[o + 3] = 0; continue; }
        const c = colorOf(L, S.data[i * nr + j] * sc);
        px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const rowsShown = Math.min(nz, S.zmax / field.dz);
    ctx.drawImage(offscreen, 0, 0, nr, rowsShown, x0, y0, pw, ph * rowsShown * field.dz / S.zmax);
    // contours
    for (const C of S.contours || []) {
      ctx.strokeStyle = C.color; ctx.lineWidth = 1.6; ctx.setLineDash(C.dash || []); ctx.beginPath();
      const v = (i, j) => S.data[i * nr + j] * sc;
      const wet = (i, j) => (i + 0.5) * field.dz <= env.bottomDepth((j + 0.5) * field.dr);
      for (let i = 0; i < nz - 1; i++) for (let j = 0; j < nr - 1; j++) {
        if (!wet(i, j)) continue;
        const a = v(i, j) >= C.level;
        if (wet(i, j + 1) && (v(i, j + 1) >= C.level) !== a) { const x = X((j + 1) * field.dr), ya = Z(i * field.dz), yb = Z((i + 1) * field.dz); ctx.moveTo(x, ya); ctx.lineTo(x, yb); }
        if (wet(i + 1, j) && (v(i + 1, j) >= C.level) !== a) { const y = Z((i + 1) * field.dz), xa = X(j * field.dr), xb = X((j + 1) * field.dr); ctx.moveTo(xa, y); ctx.lineTo(xb, y); }
      }
      ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }
  // front / eddy marker
  if (S.rd) {
    const a = S.rd.center - S.rd.width / 2, b = S.rd.center + S.rd.width / 2;
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    ctx.globalAlpha = 0.12; ctx.fillStyle = css('--tgt'); ctx.fillRect(X(a), y0, X(b) - X(a), ph); ctx.globalAlpha = 1;
    ctx.setLineDash([2, 4]); ctx.strokeStyle = css('--tgt'); ctx.lineWidth = 1.2; ctx.beginPath();
    ctx.moveTo(X(S.rd.center), y0); ctx.lineTo(X(S.rd.center), y1); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = '11px ' + css('--mono'); ctx.fillStyle = css('--tgt'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(S.rd.mode === 'eddy' ? 'eddy' : 'front', X(S.rd.center), y1 - 16);
    ctx.restore();
  }
  // fronts and eddies crossed by the section (v62: made obvious on every layer): a light tint over the span, solid boundary lines with a halo through
  // the whole water column, and a labelled bracket along the top of the plot (drawn last, over rays and markers). S.showFeatures false hides them.
  const spans = S.showFeatures === false ? [] : (S.spans || []);
  const spanCol = q => css(q.tone === 'cold' ? '--cold' : q.tone === 'data' ? '--fdata' : '--warm');
  if (spans.length) {
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    for (const q of spans) {
      const col = spanCol(q), a = X(q.a), b = Math.max(X(q.b), a + 2);
      ctx.globalAlpha = q.weak ? 0.08 : 0.14; ctx.fillStyle = col; ctx.fillRect(a, y0, b - a, ph); ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  // v67 model limits (S.limits from physics/validity.js modelLimitMask): shadow-floor cells hatched "/", far-field surface-image cells hatched "\".
  // Neutral ink colours only (print and red-light safe).
  const limShadow = S.limits ? drawLimitHatch(ctx, S.limits, 1, S.zmax, x0, y0, pw, ph, css('--fg2'), 1) : false;
  const limImage = S.limits ? drawLimitHatch(ctx, S.limits, 2, S.zmax, x0, y0, pw, ph, css('--fg'), -1) : false;
  // rays
  if (S.rays) {
    const RC = [css('--ray0'), css('--ray1'), css('--ray2'), css('--ray3')];
    ctx.lineWidth = 1; ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    for (const ray of S.rays) {
      const cls = (ray.nSurf > 0 ? 1 : 0) + (ray.nBot > 0 ? 2 : 0);
      ctx.strokeStyle = RC[cls]; ctx.globalAlpha = drawPal === 'print' ? 0.75 : 0.6; ctx.setLineDash(drawPal === 'print' ? SF_PRINT_DASH.rays[cls] : []); ctx.beginPath();
      for (let k = 0; k < ray.pts.length; k += 2) { const x = X(ray.pts[k]), y = Z(ray.pts[k + 1]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    ctx.restore(); ctx.globalAlpha = 1; ctx.setLineDash([]);
  }
  // seabed
  ctx.beginPath(); ctx.moveTo(x0, y1);
  const nb = 240;
  for (let k = 0; k <= nb; k++) { const r = S.rmax * k / nb; ctx.lineTo(X(r), Math.min(y1, Z(env.bottomDepth(r)))); }
  ctx.lineTo(x1, y1); ctx.closePath();
  ctx.fillStyle = css('--seabed'); ctx.fill();
  ctx.beginPath();
  for (let k = 0; k <= nb; k++) { const r = S.rmax * k / nb; const x = X(r), y = Math.min(y1, Z(env.bottomDepth(r))); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.strokeStyle = css('--seabed-line'); ctx.lineWidth = 1.5; ctx.stroke();
  // axes (drawn over)
  ctx.save(); ctx.globalCompositeOperation = 'source-over';
  axes(ctx, w, h, [0, toDisp('underwater', S.rmax)], [0, S.zmax], `Range (${unitLabel('underwater')})`, 'Depth (m)', { yDown: true, noGridX: true });
  ctx.restore();
  ctx.strokeStyle = css('--axis'); ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
  // target depth line
  ctx.setLineDash([5, 4]); ctx.strokeStyle = css('--tgt'); ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(x0, Z(S.targetDepth)); ctx.lineTo(x1, Z(S.targetDepth)); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = css('--tgt'); ctx.font = '11px ' + css('--mono'); ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
  ctx.fillText('target depth ' + Math.round(S.targetDepth) + ' m', x1 - 4, Z(S.targetDepth) - 2);
  // sonar marker
  ctx.fillStyle = css('--sonar'); ctx.strokeStyle = css('--plotbg'); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x0, Z(S.zs), 6, 0, 7); ctx.stroke(); ctx.fill();
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('sonar ' + Math.round(S.zs) + ' m', x0 + 10, Z(S.zs) + (S.zs < 30 ? 14 : 0));
  // target marker
  if (S.target) {
    const tx = X(S.target.r), ty = Z(S.target.z);
    ctx.strokeStyle = css('--plotbg'); ctx.lineWidth = 4; cross(ctx, tx, ty); ctx.strokeStyle = css('--tgt'); ctx.lineWidth = 2; cross(ctx, tx, ty);
  }
  // boundary lines and the top bracket: the halo (plot background colour) keeps them readable over any colour scale, light or dark
  let bandH = 0;
  if (spans.length) {
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    const lanes = [];
    ctx.font = '600 11px ' + css('--body'); ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    for (const q of spans) {
      const col = spanCol(q), a = X(q.a), b = Math.max(X(q.b), a + 3), txt = q.label + (q.weak ? ' (edge)' : ''), tw = ctx.measureText(txt).width + 12;
      for (const [x, on] of [[a, q.a > S.rmax * 0.002], [b, q.b < S.rmax * 0.998]]) {
        if (!on) continue;
        ctx.setLineDash(q.weak ? [6, 4] : []); ctx.strokeStyle = css('--plotbg'); ctx.globalAlpha = 0.85; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
        ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); ctx.setLineDash([]);
      }
      const cx = Math.min(Math.max((a + b) / 2, x0 + tw / 2 + 2), x1 - tw / 2 - 2);
      let lane = 0; while (lanes[lane] && lanes[lane].some(([p, r]) => cx - tw / 2 < r + 4 && cx + tw / 2 > p - 4)) lane++;
      (lanes[lane] = lanes[lane] || []).push([cx - tw / 2, cx + tw / 2]);
      const ty = y0 + 2 + lane * 19;
      // bracket: a bar across the span with end ticks, and the label pill centred on it
      ctx.fillStyle = css('--plotbg'); ctx.globalAlpha = 0.8; ctx.fillRect(a, ty + 6, b - a, 6); ctx.globalAlpha = 1;
      ctx.fillStyle = col; ctx.fillRect(a, ty + 7, b - a, 4); ctx.fillRect(a, ty + 3, 2, 12); ctx.fillRect(b - 2, ty + 3, 2, 12);
      ctx.fillStyle = col; ctx.fillRect(cx - tw / 2, ty, tw, 17); ctx.fillStyle = css('--fbtext'); ctx.fillText(txt, cx, ty + 9);
      bandH = Math.max(bandH, (lane + 1) * 19 + 4);
    }
    ctx.restore();
  }
  // legends: ray classes and contours (below the front/eddy bracket when there is one)
  let ly = y0 + 10 + bandH;
  ctx.font = '11px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const chip = (col, text, dash) => { ctx.fillStyle = css('--legendbg'); const tw = ctx.measureText(text).width; ctx.fillRect(x0 + pw - tw - 34, ly - 8, tw + 28, 16);
    if (dash && dash.length) { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0 + pw - tw - 28, ly + 0.5); ctx.lineTo(x0 + pw - tw - 14, ly + 0.5); ctx.stroke(); ctx.setLineDash([]); }
    else { ctx.fillStyle = col; ctx.fillRect(x0 + pw - tw - 28, ly - 1, 14, 2.5); }
    ctx.fillStyle = css('--fg2'); ctx.fillText(text, x0 + pw - tw - 10, ly); ly += 17; };
  for (const C of S.contours || []) chip(C.color, C.label, C.dash);
  const hchip = (col, text, dir) => { ctx.fillStyle = css('--legendbg'); const tw = ctx.measureText(text).width; ctx.fillRect(x0 + pw - tw - 34, ly - 8, tw + 28, 16);
    const bx = x0 + pw - tw - 28; ctx.save(); ctx.beginPath(); ctx.rect(bx, ly - 6, 14, 12); ctx.clip(); ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = -12; x < 16; x += 4) { if (dir > 0) { ctx.moveTo(bx + x, ly + 6); ctx.lineTo(bx + x + 12, ly - 6); } else { ctx.moveTo(bx + x, ly - 6); ctx.lineTo(bx + x + 12, ly + 6); } }
    ctx.stroke(); ctx.restore(); ctx.strokeStyle = col; ctx.strokeRect(bx + 0.5, ly - 5.5, 13, 11);
    ctx.fillStyle = css('--fg2'); ctx.fillText(text, x0 + pw - tw - 10, ly); ly += 17; };
  if (limShadow) hchip(css('--fg2'), 'shadow: no rays, level assumed', 1);
  if (limImage) hchip(css('--fg'), 'may read too loud (surface image)', -1);
  if (S.rays) { const RC = [css('--ray0'), css('--ray1'), css('--ray2'), css('--ray3')]; ['direct', 'surface bounce', 'bottom bounce', 'both'].forEach((t, i) => chip(RC[i], t, drawPal === 'print' ? SF_PRINT_DASH.rays[i] : null)); }
  // v64: picture tag for the A/B compare ("A", "B", "B − A"), top left inside the plot
  if (S.tag) { ctx.font = '700 13px ' + css('--body'); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const tw = ctx.measureText(S.tag).width; ctx.fillStyle = css('--legendbg'); ctx.fillRect(x0 + 6, y0 + 6 + bandH, tw + 12, 20); ctx.fillStyle = css('--fg'); ctx.fillText(S.tag, x0 + 12, y0 + 9 + bandH); }
  return { x0, x1, y0, y1 };
}
// Hatch the cells of lim.mask that carry `bit` over the plot area; returns whether any cell was drawn.
function drawLimitHatch(ctx, lim, bit, zmax, x0, y0, pw, ph, color, dir) {
  const { nr, nz, mask, dz } = lim;
  let any = false;
  const m = document.createElement('canvas'); m.width = nr; m.height = nz;
  const mc = m.getContext('2d'), img = mc.createImageData(nr, nz);
  let n = 0;
  for (let k = 0; k < nr * nz; k++) if (mask[k] & bit) { img.data[k * 4 + 3] = 255; n++; }
  any = n >= Math.max(4, 0.004 * (lim.nWet || nr * nz));
  if (!any) return false;
  mc.putImageData(img, 0, 0);
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1, W = Math.max(1, Math.ceil(pw * dpr)), H = Math.max(1, Math.ceil(ph * dpr));
  const o = document.createElement('canvas'); o.width = W; o.height = H;
  const oc = o.getContext('2d'), rows = Math.min(nz, zmax / dz);
  oc.imageSmoothingEnabled = false; oc.drawImage(m, 0, 0, nr, rows, 0, 0, W, H * rows * dz / zmax);
  // two-tone hatch (plot-background halo under an ink line) so it reads over light and dark ends of every colour scale
  const step = 8 * dpr, path = () => { oc.beginPath(); for (let x = -H; x < W + H; x += step) { if (dir > 0) { oc.moveTo(x, H); oc.lineTo(x + H, 0); } else { oc.moveTo(x, 0); oc.lineTo(x + H, H); } } };
  oc.globalCompositeOperation = 'source-in'; oc.strokeStyle = css('--plotbg'); oc.lineWidth = 3 * dpr; path(); oc.stroke();
  oc.globalCompositeOperation = 'source-atop'; oc.strokeStyle = color; oc.lineWidth = 1.2 * dpr; path(); oc.stroke();
  ctx.save(); ctx.globalAlpha = 0.7; ctx.drawImage(o, x0, y0, pw, ph); ctx.restore();
  return true;
}
function cross(ctx, x, y) { ctx.beginPath(); ctx.moveTo(x - 7, y - 7); ctx.lineTo(x + 7, y + 7); ctx.moveTo(x + 7, y - 7); ctx.lineTo(x - 7, y + 7); ctx.stroke(); }

// ---------------- profile panels (T, S, c vs depth) ----------------
export function drawProfiles(cv, env, o) { // o: { zmax, zs, targetDepth, diag, nodes?, fixed?, far?, hover?: { z } }
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const y0 = M.t, y1 = h - M.b, ph = y1 - y0, gap = 10;
  const left = 40, panelW = (w - left - M.r - gap * 2) / 3;
  const Z = z => y0 + z / o.zmax * ph;
  const P = env.profile, F = env.farProfile, nmax = Math.min(P.nz - 1, Math.floor(o.zmax));
  // v88: the water column at the sensor stops at the seabed there: no curve, point or range below it (the far water keeps its own depth)
  const bz = env.bottomDepth(0), nw = Number.isFinite(bz) ? Math.max(1, Math.min(nmax, Math.floor(bz))) : nmax;
  const nodesIn = o.nodes ? o.nodes.filter(n => n.z <= bz + 0.5) : null, nodesBelow = o.nodes ? o.nodes.length - nodesIn.length : 0;
  const met = sspMetrics(Array.from({ length: nw + 1 }, (_, i) => i), Array.from({ length: nw + 1 }, (_, i) => P.c[i]), Number.isFinite(bz) ? bz : Infinity);
  const layout = { panels: [], y0, ph, zmax: o.zmax, bottom: bz, metrics: met, nodesBelow };
  const defs = [
    { key: 'T', arr: P.T, arr2: F && F.T, title: 'Temp °C', color: css('--cT'), fmt: v => v.toFixed(0), val: v => v.toFixed(2) + ' °C' },
    { key: 'S', arr: P.S, arr2: F && F.S, title: 'Salinity ppt', color: css('--cS'), fmt: v => v.toFixed(1), val: v => v.toFixed(2) + ' ppt' },
    { key: 'c', arr: P.c, arr2: F && F.c, title: 'Sound speed m/s', color: css('--cC'), fmt: v => v.toFixed(0), val: v => v.toFixed(1) + ' m/s' },
  ];
  defs.forEach((d, idx) => {
    const x0 = left + idx * (panelW + gap), x1 = x0 + panelW;
    let lo, hi, pad;
    if (o.fixed && o.fixed[d.key]) { [lo, hi, pad] = o.fixed[d.key]; }
    else {
      lo = Infinity; hi = -Infinity;
      for (let i = 0; i <= nw; i++) { lo = Math.min(lo, d.arr[i]); hi = Math.max(hi, d.arr[i]); }
      if (d.arr2) for (let i = 0; i <= nmax; i++) { lo = Math.min(lo, d.arr2[i]); hi = Math.max(hi, d.arr2[i]); }
      if (nodesIn) for (const n of nodesIn) { const v = d.key === 'c' ? n.c : n[d.key]; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
      pad = (hi - lo) * (o.nodes ? 0.16 : 0.08); const minPad = d.key === 'S' ? 0.05 : d.key === 'c' ? 1 : 0.3; if (pad < minPad) pad = minPad;
      if (o.nodes) pad = Math.max(pad, d.key === 'S' ? 0.3 : d.key === 'c' ? 6 : 2);
      lo -= pad; hi += pad;
    }
    layout.panels.push({ key: d.key, x0, x1, lo, hi, pad });
    const X = v => x0 + (v - lo) / (hi - lo) * panelW;
    ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, panelW, ph);
    // depth grid
    ctx.strokeStyle = css('--grid'); ctx.lineWidth = 1; ctx.font = '11px ' + css('--mono'); ctx.fillStyle = css('--muted');
    for (const v of niceTicks(0, o.zmax, Math.max(3, Math.floor(ph / 60)))) {
      const y = Z(v); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      if (idx === 0) { ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(String(v), x0 - 5, y); }
    }
    // x ticks (3)
    ctx.textBaseline = 'top';
    [0, 1].forEach((f, k) => { const v = lo + pad + (hi - lo - 2 * pad) * f, x = X(v); ctx.textAlign = k === 0 ? 'left' : 'right'; ctx.fillText(d.fmt(v), x, y1 + 4); ctx.strokeStyle = css('--grid'); ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke(); });
    ctx.fillStyle = css('--fg2'); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(d.title, x0 + panelW / 2, h - 2);
    // seabed shading below source-range depth
    if (bz < o.zmax) { ctx.fillStyle = css('--seabed'); ctx.fillRect(x0, Z(bz), panelW, y1 - Z(bz)); }
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, panelW, ph); ctx.clip();
    if (d.arr2) {                                   // far water mass (front / eddy), dashed, to its own depth (drawn first, under the seabed fill line)
      ctx.strokeStyle = o.far ? css(o.far.tone === 'cold' ? '--cold' : o.far.tone === 'data' ? '--fdata' : '--warm') : d.color; ctx.globalAlpha = o.far ? 0.95 : 0.7; ctx.lineWidth = o.far ? 2.2 : 1.6; ctx.setLineDash([6, 4]); ctx.beginPath();
      for (let i = 0; i <= nmax; i++) { const x = X(d.arr2[i]), y = Z(i); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    // curve, down to the seabed at the sensor
    ctx.strokeStyle = d.color; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i <= nw; i++) { const x = X(d.arr[i]), y = Z(i); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    if (Number.isFinite(bz) && bz > nw && bz <= nmax + 1) ctx.lineTo(X(d.arr[Math.min(P.nz - 1, nw + 1)]), Z(bz));
    ctx.stroke(); ctx.restore();
    if (d.arr2 && idx === 0 && !o.far) { ctx.fillStyle = css('--fg2'); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillText(bz < nmax ? '- - far water (deeper there)' : '- - far water', x0 + 4, y1 - 4, panelW - 6); }
    // markers
    ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2;
    ctx.strokeStyle = css('--sonar'); ctx.beginPath(); ctx.moveTo(x0, Z(o.zs)); ctx.lineTo(x1, Z(o.zs)); ctx.stroke();
    ctx.strokeStyle = css('--tgt'); ctx.beginPath(); ctx.moveTo(x0, Z(o.targetDepth)); ctx.lineTo(x1, Z(o.targetDepth)); ctx.stroke();
    ctx.setLineDash([]);
    if (d.key === 'c' && o.diag) {
      const ay = Z(o.diag.axisDepth), ax = X(o.diag.axisSpeed);
      if (o.diag.axisDepth > 2 && o.diag.axisDepth < Math.min(o.zmax, bz) - 2) { ctx.fillStyle = css('--cC'); ctx.beginPath(); ctx.arc(ax, ay, 4, 0, 7); ctx.fill(); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom'; ctx.fillStyle = css('--fg2'); ctx.fillText('axis ' + Math.round(o.diag.axisDepth) + ' m', Math.min(ax + 6, x1 - 70), ay - 3); }
      if (o.diag.sonicLayerDepth > 2 && o.diag.sonicLayerDepth < bz) { const sy = Z(o.diag.sonicLayerDepth); ctx.fillStyle = css('--cC'); ctx.fillRect(X(P.c[Math.round(o.diag.sonicLayerDepth)]) - 3, sy - 3, 6, 6); ctx.fillStyle = css('--fg2'); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('SLD ' + Math.round(o.diag.sonicLayerDepth) + ' m', x0 + 4, sy + 5); }
      if (Number.isFinite(met.critical) && met.critical < o.zmax) { const cy = Z(met.critical); ctx.save(); ctx.setLineDash([2, 3]); ctx.strokeStyle = css('--cC'); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, cy); ctx.lineTo(x1, cy); ctx.stroke(); ctx.restore(); ctx.fillStyle = css('--fg2'); ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('critical ' + Math.round(met.critical) + ' m', x1 - 3, cy - 2); }
    }
    if (d.key === 'c') {                                  // explicit sound speed at the surface, the maximum, the minimum and the seabed (water column at the sensor)
      let imax = 0, imin = 0; for (let i = 0; i <= nw; i++) { if (d.arr[i] > d.arr[imax]) imax = i; if (d.arr[i] < d.arr[imin]) imin = i; }
      const pts = [{ i: 0, kinds: ['surface'] }]; for (const [i, k] of [[imax, 'max'], [imin, 'min'], [nw, 'seabed']]) { const q = pts.find(t => t.i === i); if (q) q.kinds.push(k); else pts.push({ i, kinds: [k] }); }
      layout.labels = pts.map(q => ({ kinds: q.kinds, c: d.arr[q.i], z: q.i }));
      ctx.save(); ctx.lineWidth = 2;
      for (const q of pts) { ctx.fillStyle = css('--plotbg'); ctx.strokeStyle = css('--cC'); ctx.beginPath(); ctx.arc(X(d.arr[q.i]), Z(q.i), 3.5, 0, 7); ctx.fill(); ctx.stroke(); }
      if (ph > 140) {                                       // value block at the bottom left (the profile runs along the right there, so it is clear of the curve)
        const rows = pts.map(q => [`${q.kinds.join('=')} ${d.arr[q.i].toFixed(1)}`, `at ${q.i} m`]);
        if (ph > 230) {
          if (Number.isFinite(met.blg)) rows.push([`BLG ${met.blg > 0 ? '+' : ''}${met.blg.toFixed(1)}`, 'm/s per 100 m']);
          rows.push(Number.isFinite(met.critical) ? [`crit. ${Math.round(met.critical)} m`, `excess ${Math.round(met.excess)} m`] : ['no crit. depth', Number.isFinite(met.deficit) ? `short ${met.deficit.toFixed(1)} m/s` : '']);
        }
        const lines = rows.length * 2, y = y1 - 6 - lines * 12, bw = Math.min(panelW - 4, 112); ctx.font = '10.5px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillStyle = css('--legendbg'); ctx.fillRect(x0 + 2, y - 3, bw, lines * 12 + 6);
        rows.forEach((r, k) => { ctx.fillStyle = css('--fg'); ctx.fillText(r[0], x0 + 6, y + k * 24, bw - 6); ctx.fillStyle = css('--muted'); ctx.fillText(r[1], x0 + 6, y + k * 24 + 12, bw - 6); });
        layout.infoRows = rows;
      }
      ctx.restore();
    }
    ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, panelW, ph);
    if (nodesIn) { ctx.save(); ctx.beginPath(); ctx.rect(x0 - 6, y0 - 6, panelW + 12, ph + 12); ctx.clip(); for (const n of nodesIn) {
      ctx.beginPath(); ctx.arc(X(d.key === 'c' ? n.c : n[d.key]), Z(n.z), 5, 0, 7);
      ctx.fillStyle = d.color; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = css('--plotbg'); ctx.stroke();
    } ctx.restore(); }
    // v88: hover readout at the cursor depth
    if (o.hover && o.hover.z >= 0 && o.hover.z <= o.zmax) {
      const hz = o.hover.z, hy = Z(hz), wet = hz <= bz, i = Math.max(0, Math.min(nw, Math.round(hz)));
      ctx.save(); ctx.strokeStyle = css('--fg2'); ctx.globalAlpha = 0.8; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, hy); ctx.lineTo(x1, hy); ctx.stroke(); ctx.globalAlpha = 1;
      const t = wet ? d.val(d.arr[i]) : 'seabed', grad = wet && d.key === 'c' && i > 0 && i < nw ? (d.arr[Math.min(nw, i + 5)] - d.arr[Math.max(0, i - 5)]) / (Math.min(nw, i + 5) - Math.max(0, i - 5)) * 100 : NaN;
      if (wet) { ctx.fillStyle = d.color; ctx.beginPath(); ctx.arc(X(d.arr[i]), hy, 4, 0, 7); ctx.fill(); }
      ctx.font = '600 11px ' + css('--mono'); const tw = ctx.measureText(t).width + 8, ty = hy - 18 < y0 ? hy + 3 : hy - 18;
      ctx.fillStyle = css('--legendbg'); ctx.fillRect(x1 - tw - 2, ty, tw, 15); ctx.fillStyle = css('--fg'); ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillText(t, x1 - 6, ty + 2);
      if (Number.isFinite(grad)) { const g = `${grad > 0 ? '+' : ''}${grad.toFixed(1)}/100 m`; ctx.font = '10.5px ' + css('--mono'); const gw = ctx.measureText(g).width + 8; ctx.fillStyle = css('--legendbg'); ctx.fillRect(x1 - gw - 2, ty + 15, gw, 14); ctx.fillStyle = css('--muted'); ctx.fillText(g, x1 - 6, ty + 16); }
      if (idx === 0) { const zt = `${Math.round(hz)} m`; ctx.font = '600 11px ' + css('--mono'); const zw = ctx.measureText(zt).width + 6, zy = hy - 18 < y0 ? hy + 3 : hy - 18; ctx.fillStyle = css('--legendbg'); ctx.fillRect(x0 + 2, zy, zw, 15); ctx.fillStyle = css('--fg'); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(zt, x0 + 5, zy + 2); }
      ctx.restore();
      layout.hover = layout.hover || { z: hz, wet, values: {} }; layout.hover.values[d.key] = wet ? d.arr[i] : NaN;
    }
  });
  // v62: name the far water when it comes from a front or eddy on the section: solid = water at the sensor, dashed = inside the feature (tone colour)
  if (o.far && env.farProfile) {
    const col = css(o.far.tone === 'cold' ? '--cold' : o.far.tone === 'data' ? '--fdata' : '--warm'), txt = `solid: at the sensor · dashed: ${o.far.label}`;
    ctx.font = '600 10.5px ' + css('--body'); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; const tw = ctx.measureText(txt).width;
    ctx.fillStyle = col; ctx.fillRect(left, 1, 4, 11); ctx.fillStyle = col; ctx.fillText(txt.length > 90 ? txt.slice(0, 88) + '…' : txt, left + 8, 1, w - left - 12);
    layout.farLabel = { text: txt, w: tw };
  }
  if (o.nodes) { ctx.fillStyle = css('--muted'); ctx.font = '10px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(`drag points · double-click to add or delete${nodesBelow ? ` · ${nodesBelow} below the seabed here` : ''}`, left, 6); }
  else if (o.note) { ctx.fillStyle = css('--muted'); ctx.font = '10px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(o.note, left, 6, w - left - 8); }
  return layout;
}

// ---------------- PD vs range ----------------
export function drawPD(cv, row, o) { // o: { rmax, threshold, targetR }
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const x0 = M.l, x1 = w - M.r, y0 = M.t, y1 = h - M.b, pw = x1 - x0, ph = y1 - y0;
  ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, pw, ph);
  axes(ctx, w, h, [0, toDisp('underwater', o.rmax)], [0, 100], `Range (${unitLabel('underwater')}) at target depth`, 'PD (%)');
  const X = r => x0 + r / o.rmax * pw, Y = p => y1 - p * ph;
  // threshold
  ctx.setLineDash([5, 4]); ctx.strokeStyle = css('--muted'); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x0, Y(o.threshold)); ctx.lineTo(x1, Y(o.threshold)); ctx.stroke(); ctx.setLineDash([]);
  const line = (arr, col, label) => {
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < arr.length; i++) { const x = X(row.r[i]), y = Y(arr[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
  };
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
  line(row.pd1, css('--c1')); if (drawPal === 'print') ctx.setLineDash(SF_PRINT_DASH.c2); line(row.pd2, css('--c2')); ctx.setLineDash([]);
  ctx.restore();
  if (o.targetR != null) { ctx.strokeStyle = css('--tgt'); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(X(o.targetR), y0); ctx.lineTo(X(o.targetR), y1); ctx.stroke(); ctx.setLineDash([]); }
  ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
  // direct labels
  ctx.font = '600 11px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let lx = x0 + 8;
  [['1-way (passive)', css('--c1')], ['2-way (active)', css('--c2')]].forEach(([t, c]) => { ctx.fillStyle = css('--legendbg'); const tw = ctx.measureText(t).width; ctx.fillRect(lx - 4, y0 + 5, tw + 28, 17); ctx.fillStyle = c; ctx.fillRect(lx, y0 + 12.5, 14, 2.5); ctx.fillStyle = css('--fg2'); ctx.fillText(t, lx + 18, y0 + 14); lx += tw + 36; });
}

// ---------------- 2-way level budget at target depth ----------------
export function drawLevels(cv, row, o) { // o: { rmax, hasRev }
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const x0 = M.l, x1 = w - M.r, y0 = M.t, y1 = h - M.b, pw = x1 - x0, ph = y1 - y0;
  const series = [{ a: row.echo, col: css('--c2'), w: 2.2, label: 'echo' }];
  if (o.hasRev) series.push({ a: row.rl, col: css('--ray2'), w: 2.2, label: 'reverb total' }, { a: row.rls, col: css('--ray1'), w: 1, dash: [3, 3], label: 'surface' }, { a: row.rlb, col: css('--ray0'), w: 1, dash: [3, 3], label: 'bottom' }, { a: row.rlv, col: css('--ray3'), w: 1, dash: [3, 3], label: 'volume' });
  let lo = Infinity, hi = -Infinity;
  const consider = v => { if (v > -60 && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
  row.echo.forEach(consider); consider(row.noise);
  if (o.hasRev) row.rl.forEach(consider);
  if (!isFinite(lo)) { lo = 0; hi = 100; }
  lo = Math.floor((lo - 5) / 10) * 10; hi = Math.ceil((hi + 5) / 10) * 10;
  ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, pw, ph);
  axes(ctx, w, h, [0, toDisp('underwater', o.rmax)], [lo, hi], `Range (${unitLabel('underwater')}) at target depth`, 'Level (dB re 1 µPa)');
  const X = r => x0 + r / o.rmax * pw, Y = v => y1 - (v - lo) / (hi - lo) * ph;
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
  // noise (flat)
  ctx.strokeStyle = css('--muted'); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, Y(row.noise)); ctx.lineTo(x1, Y(row.noise)); ctx.stroke();
  for (const s of series) {
    ctx.strokeStyle = s.col; ctx.lineWidth = s.w; ctx.setLineDash(s.dash || []); ctx.beginPath();
    let pen = false;
    for (let i = 0; i < s.a.length; i++) { const v = s.a[i]; if (!(v > -60) || !isFinite(v)) { pen = false; continue; } const x = X(row.r[i]), y = Y(v); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; }
    ctx.stroke();
  }
  ctx.setLineDash([]); ctx.restore();
  ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
  ctx.font = '600 11px ' + css('--mono'); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let lx = x0 + 8;
  [['echo', css('--c2')], ['noise (after DI)', css('--muted')], ...(o.hasRev ? [['reverb', css('--ray2')]] : [])].forEach(([t, c]) => { ctx.fillStyle = css('--legendbg'); const tw = ctx.measureText(t).width; ctx.fillRect(lx - 4, y0 + 5, tw + 28, 17); ctx.fillStyle = c; ctx.fillRect(lx, y0 + 12.5, 14, 2.5); ctx.fillStyle = css('--fg2'); ctx.fillText(t, lx + 18, y0 + 14); lx += tw + 36; });
  // v90: the dotted-line note sits on its own row under the legend (it used to print over the 'reverb' entry on narrow charts)
  if (o.hasRev) { ctx.font = '11px ' + css('--mono'); ctx.textAlign = 'left'; const t = 'reverb dotted: surface, bottom, volume', tw = ctx.measureText(t).width; ctx.fillStyle = css('--legendbg'); ctx.fillRect(x0 + 4, y0 + 24, tw + 8, 15); ctx.fillStyle = css('--muted'); ctx.fillText(t, x0 + 8, y0 + 32); }
}

// ---------------- range (x) vs depth (y), depth axis aligned with the main plot ----------------
// S: { ys, series:[{vals,color,dash,label}], rmax, zmax, markers:[{z,color,label}], message }
export function drawRangeVsDepth(cv, S) {
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const x0 = M.l - 14, x1 = w - M.r, y0 = M.t, y1 = h - M.b, pw = x1 - x0, ph = y1 - y0;
  ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, pw, ph);
  let xmax = S.rmax, mv = 0;
  for (const s of S.series || []) for (const v of s.vals) if (isFinite(v) && v > mv) mv = v;
  if (mv > 0) { const p = Math.pow(10, Math.floor(Math.log10(mv * 1.1))), f = mv * 1.1 / p; xmax = Math.min(S.rmax, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p); }
  const saveL = M.l; M.l = x0;
  axes(ctx, w, h, [0, toDisp('underwater', xmax)], [0, S.zmax], `Range (${unitLabel('underwater')})`, 'Depth (m)', { yDown: true });
  M.l = saveL;
  const X = r => x0 + r / xmax * pw, Z = z => y0 + z / S.zmax * ph;
  if (S.series && S.series.length) {
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, pw, ph); ctx.clip();
    for (const s of S.series) {
      ctx.strokeStyle = s.color; ctx.lineWidth = s.dash ? 1.4 : 2.2; ctx.setLineDash(s.dash || []); ctx.beginPath();
      let pen = false;
      for (let i = 0; i < s.vals.length; i++) { const v = s.vals[i]; if (!isFinite(v)) { pen = false; continue; } const x = X(v), y = Z(S.ys[i]); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; }
      ctx.stroke();
      if (s.dots) { ctx.fillStyle = s.color; for (let i = 0; i < s.vals.length; i++) if (isFinite(s.vals[i])) { ctx.beginPath(); ctx.arc(X(s.vals[i]), Z(S.ys[i]), 2.6, 0, 7); ctx.fill(); } }
    }
    ctx.setLineDash([]); ctx.restore();
  }
  for (const m of S.markers || []) {
    ctx.setLineDash([5, 4]); ctx.strokeStyle = m.color; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x0, Z(m.z)); ctx.lineTo(x1, Z(m.z)); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
  ctx.font = '11px ' + css('--mono'); ctx.textBaseline = 'middle';
  if (S.message) { ctx.fillStyle = css('--fg2'); ctx.textAlign = 'center'; S.message.split('\n').forEach((t, i) => ctx.fillText(t, (x0 + x1) / 2, (y0 + y1) / 2 + i * 16)); }
  // legend
  let ly = y1 - 12; ctx.textAlign = 'left';
  for (const s of (S.legend || []).slice().reverse()) {
    ctx.fillStyle = css('--legendbg'); const tw = ctx.measureText(s.label).width; ctx.fillRect(x0 + 6, ly - 8, tw + 28, 16);
    ctx.strokeStyle = s.color; ctx.lineWidth = s.dash ? 1.6 : 2.4; ctx.setLineDash(s.dash || []); ctx.beginPath(); ctx.moveTo(x0 + 10, ly); ctx.lineTo(x0 + 22, ly); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = css('--fg2'); ctx.fillText(s.label, x0 + 27, ly); ly -= 18;
  }
}

// Colour [r,g,b] for a value on a layer's colour scale (used by the plan view).
export const layerColor = (key, v) => colorOf(LAYERS[key], v);

// ---------------- range (or TL) against frequency (v62, frequency sweep / list) ----------------
// S: { freqs:[Hz], series:[{ vals:[], color, label, best:{f,value}|null }], sel: Hz|null, log: boolean, yLabel, yUnitFmt(v), lowerIsBetter, message, title }
export function drawRangeVsFreq(cv, S) {
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const x0 = M.l, x1 = w - M.r, y0 = M.t + 16, y1 = h - M.b, pw = x1 - x0, ph = y1 - y0;
  ctx.fillStyle = css('--plotbg'); ctx.fillRect(x0, y0, pw, ph);
  ctx.font = '600 12px ' + css('--body'); ctx.fillStyle = css('--fg2'); ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(S.title || 'Range vs frequency', x0, 3);
  const F = S.freqs || [];
  if (!F.length || S.message) { ctx.font = '12px ' + css('--body'); ctx.fillStyle = css('--muted'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; String(S.message || '').split('\n').forEach((t, i) => ctx.fillText(t, (x0 + x1) / 2, (y0 + y1) / 2 + (i - 0.5) * 16)); ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph); return null; }
  const lg = !!S.log && F[F.length - 1] / F[0] > 1.5, fa = F[0] * (F.length > 1 ? 1 : 0.8), fb = F[F.length - 1] * (F.length > 1 ? 1 : 1.25);
  const pad = lg ? Math.log(fb / fa) * 0.04 : (fb - fa) * 0.04 || 1;
  const ta = lg ? Math.log(fa) - pad : fa - pad, tb = lg ? Math.log(fb) + pad : fb + pad;
  const X = f => x0 + ((lg ? Math.log(f) : f) - ta) / (tb - ta) * pw;
  let hi = 0, lo = Infinity; for (const s of S.series) for (const v of s.vals) if (Number.isFinite(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
  const yl = S.lowerIsBetter ? Math.max(0, Math.floor((lo - 3) / 5) * 5) : 0, yh = S.lowerIsBetter ? Math.ceil((hi + 3) / 5) * 5 : Math.max(1e-6, hi * 1.12);
  const Y = v => y1 - (v - yl) / (yh - yl || 1) * ph;
  // axes: y ticks in display units, x ticks at the computed frequencies (thinned)
  ctx.font = '11px ' + css('--mono'); ctx.strokeStyle = css('--grid'); ctx.lineWidth = 1; ctx.fillStyle = css('--muted'); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  const yd = S.toDisp || (v => v);
  for (const t of niceTicks(yd(yl), yd(yh), Math.max(3, Math.floor(ph / 40)))) { const v = (S.fromDisp || (q => q))(t), y = Y(v); if (y < y0 - 1 || y > y1 + 1) continue; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.fillText(String(t), x0 - 6, y); }
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  let lastX = -1e9; for (const f of F) { const x = X(f); if (x - lastX < 46 && f !== F[F.length - 1]) continue; ctx.fillText(f >= 1000 ? (f / 1000).toFixed(f % 1000 ? 1 : 0) + 'k' : String(Math.round(f)), x, y1 + 5); lastX = x; }
  ctx.fillStyle = css('--fg2'); ctx.textBaseline = 'bottom'; ctx.fillText('Frequency (Hz)' + (lg ? ', log scale' : ''), (x0 + x1) / 2, h - 3);
  ctx.save(); ctx.translate(11, (y0 + y1) / 2); ctx.rotate(-Math.PI / 2); ctx.textBaseline = 'top'; ctx.fillText(S.yLabel || '', 0, 0); ctx.restore();
  if (S.sel) { ctx.strokeStyle = css('--accent'); ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(X(S.sel), y0); ctx.lineTo(X(S.sel), y1); ctx.stroke(); ctx.setLineDash([]); }
  const out = { x0, x1, y0, y1, X, points: [] };
  S.series.forEach((s, si) => {
    ctx.strokeStyle = s.color; ctx.fillStyle = s.color; ctx.lineWidth = 2; ctx.beginPath(); let pen = false;
    F.forEach((f, i) => { const v = s.vals[i]; if (!Number.isFinite(v)) { pen = false; return; } const x = X(f), y = Y(v); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; });
    ctx.stroke();
    F.forEach((f, i) => { const v = s.vals[i]; if (!Number.isFinite(v)) return; ctx.beginPath(); ctx.arc(X(f), Y(v), 3, 0, 7); ctx.fill(); out.points.push({ si, f, v, x: X(f), y: Y(v) }); });
    if (s.best) { const x = X(s.best.f), y = Y(s.best.value); ctx.lineWidth = 2; ctx.strokeStyle = s.color; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.stroke();
      ctx.font = '600 11px ' + css('--body'); ctx.textAlign = x > (x0 + x1) / 2 ? 'right' : 'left'; ctx.textBaseline = 'bottom'; ctx.fillStyle = css('--legendbg'); const t = `best ${s.best.text || ''}`, tw = ctx.measureText(t).width;
      const tx = x + (ctx.textAlign === 'right' ? -10 : 10), ty = Math.max(y0 + 16, y - 6 - si * 2); ctx.fillRect(ctx.textAlign === 'right' ? tx - tw - 3 : tx - 3, ty - 14, tw + 6, 15); ctx.fillStyle = s.color; ctx.fillText(t, tx, ty); }
  });
  // legend
  ctx.font = '11px ' + css('--mono'); ctx.textAlign = 'right'; ctx.textBaseline = 'top'; let lx = x1;
  for (let i = S.series.length - 1; i >= 0; i--) { const s = S.series[i], tw = ctx.measureText(s.label).width; ctx.fillStyle = css('--fg2'); ctx.fillText(s.label, lx, 4); ctx.fillStyle = s.color; ctx.fillRect(lx - tw - 18, 9, 14, 3); lx -= tw + 30; }
  ctx.strokeStyle = css('--axis'); ctx.strokeRect(x0 + 0.5, y0 + 0.5, pw, ph);
  return out;
}
