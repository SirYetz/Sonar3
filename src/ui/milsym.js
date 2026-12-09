// Military symbology (APP-6A / MIL-STD-2525 style, basic frames only) drawn with Canvas2D paths. Pure drawing: no DOM access, no state.
// Frame geometry follows the 2525 200-unit reference box scaled so the friend circle has radius R = size / 2:
// friend circle R, hostile diamond vertex 1.2 R, neutral square half-side 0.92 R, unknown quatrefoil (lobe corners 0.62 R, controls 1.33 R).
// Subsurface = the bottom half of the frame, air = the top half; half frames are filled to the cut line but stroked open (no line on the cut).

// Standard light fill palette and the frame outline.
export const MILSYM_FILL = { friend: '#80E0FF', hostile: '#FF8080', neutral: '#AAFFAA', unknown: '#FFFF80' };
export const MILSYM_INK = '#000000';
export const MILSYM_AFFILS = ['friend', 'hostile', 'neutral', 'unknown'];

// Class code shown inside the frame (generic, from sim/dynamics.js PLATFORM_CLASSES keys); falls back by platform kind.
const MS_CLASS_CODE = { frigate: 'FF', destroyer: 'DD', patrolVessel: 'PG', merchant: 'MER', submarineDiesel: 'SS', submarineNuclear: 'SSN', helicopter: 'H', mpa: 'P', sonobuoy: 'SB' };
const MS_KIND_CODE = { surface: '', submarine: 'SS', helicopter: 'H', fixedwing: 'P', buoy: 'SB' };
export function milsymCode(cls, kind) {
  if (cls && Object.prototype.hasOwnProperty.call(MS_CLASS_CODE, cls)) return MS_CLASS_CODE[cls];
  return MS_KIND_CODE[kind] ?? '';
}
/** Battle dimension of a platform kind: 'surface' | 'subsurface' | 'air'. */
export function milsymDim(kind) { return kind === 'submarine' || kind === 'buoy' ? 'subsurface' : kind === 'helicopter' || kind === 'fixedwing' ? 'air' : 'surface'; }
/** Affiliation of a platform from its side, seen from blue (the user's side): blue friend, red hostile, neutral neutral, anything else unknown. */
export function milsymAffil(side, ownSide = 'blue') {
  if (side === 'neutral') return 'neutral';
  if (side !== 'blue' && side !== 'red') return 'unknown';
  if (ownSide !== 'blue' && ownSide !== 'red') ownSide = 'blue';
  return side === ownSide ? 'friend' : 'hostile';
}
/** Affiliation of a contact in a side's picture from its classification ladder: possible = unknown (POSSUB LOW), probable / certain = hostile
 *  (POSSUB HIGH / PROBSUB); lost contacts (datums) get null (drawn with their own datum treatment). False contacts are not special: the
 *  picture's owner does not know they are false. */
export function milsymPictureAffil(cls) {
  if (cls === 'possible') return 'unknown';
  if (cls === 'probable' || cls === 'certain') return 'hostile';
  return null;
}

// Frame outline in frame units (R = 1), as path commands: ['M', x, y] | ['L', x, y] | ['C', x1, y1, x2, y2, x, y] | ['A', r, a0, a1] (arc about the
// centre, canvas angles, clockwise) | ['Z']. y is screen-down. Returns { fill, stroke } command lists (they differ only for half frames).
// Half frames (subsurface, air) are drawn this much larger than the full frame so their class code stays readable (same shape, scaled).
export const MILSYM_HALF_SCALE = 1.15;
const MS_HD = 1.2, MS_SQ = 0.92, MS_QA = 37 / 60, MS_QC = 80 / 60, MS_QM = 69.25 / 60, MS_QH = 18.5 / 60, MS_QB = 58.5 / 60;
export function milsymFrame(affil, dim) {
  const a = MILSYM_AFFILS.includes(affil) ? affil : 'unknown', d = dim === 'subsurface' || dim === 'air' ? dim : 'surface';
  const full = {
    friend: [['A', 1, 0, 2 * Math.PI], ['Z']],
    hostile: [['M', 0, -MS_HD], ['L', MS_HD, 0], ['L', 0, MS_HD], ['L', -MS_HD, 0], ['Z']],
    neutral: [['M', -MS_SQ, -MS_SQ], ['L', MS_SQ, -MS_SQ], ['L', MS_SQ, MS_SQ], ['L', -MS_SQ, MS_SQ], ['Z']],
    unknown: [['M', -MS_QA, -MS_QA], ['C', -MS_QA, -MS_QC, MS_QA, -MS_QC, MS_QA, -MS_QA], ['C', MS_QC, -MS_QA, MS_QC, MS_QA, MS_QA, MS_QA], ['C', MS_QA, MS_QC, -MS_QA, MS_QC, -MS_QA, MS_QA], ['C', -MS_QC, MS_QA, -MS_QC, -MS_QA, -MS_QA, -MS_QA], ['Z']],
  };
  if (d === 'surface') return { fill: full[a], stroke: full[a] };
  // bottom half (subsurface); the air frame is its mirror image about the cut line
  const half = {
    friend: [['M', 1, 0], ['A', 1, 0, Math.PI]],
    hostile: [['M', -MS_HD, 0], ['L', 0, MS_HD], ['L', MS_HD, 0]],
    neutral: [['M', -MS_SQ, 0], ['L', -MS_SQ, MS_SQ], ['L', MS_SQ, MS_SQ], ['L', MS_SQ, 0]],
    unknown: [['M', -MS_QM, 0], ['C', -MS_QM, MS_QH, -MS_QB, MS_QA, -MS_QA, MS_QA], ['C', -MS_QA, MS_QC, MS_QA, MS_QC, MS_QA, MS_QA], ['C', MS_QB, MS_QA, MS_QM, MS_QH, MS_QM, 0]],
  }[a];
  const mir = c => c[0] === 'A' ? ['A', c[1], -c[3], -c[2]] : c[0] === 'Z' ? c : [c[0], ...c.slice(1).map((v, i) => (i % 2 ? -v : v))];
  // the mirrored friend arc must still run from the start point: draw the air dome from angle -PI to 0 (left to right over the top)
  const open = d === 'air' ? (a === 'friend' ? [['M', -1, 0], ['A', 1, -Math.PI, 0]] : half.map(mir)) : half;
  return { fill: open.concat([['Z']]), stroke: open };
}
function msTrace(g, cmds, x, y, R) {
  g.beginPath();
  for (const c of cmds) {
    if (c[0] === 'M') g.moveTo(x + c[1] * R, y + c[2] * R);
    else if (c[0] === 'L') g.lineTo(x + c[1] * R, y + c[2] * R);
    else if (c[0] === 'C') g.bezierCurveTo(x + c[1] * R, y + c[2] * R, x + c[3] * R, y + c[4] * R, x + c[5] * R, y + c[6] * R);
    else if (c[0] === 'A') g.arc(x, y, c[1] * R, c[2], c[3], false);
    else if (c[0] === 'Z') g.closePath();
  }
}
/** Pixel size (frame width, CSS px) for a map scale: grows gently with zoom, held to a legible 18-26 px. pxPerKm: map pixels per km. */
export function milsymSize(pxPerKm) { const v = 18 + 2.2 * Math.log2(Math.max(1, pxPerKm || 1)); return Math.max(18, Math.min(26, v)); }

/**
 * Draw one symbol centred on (x, y) in CSS pixels (the caller's transform carries devicePixelRatio).
 * o: { affil, dim: 'surface'|'subsurface'|'air', code, size (frame width px, default 22), course (deg true) | null, speedKn,
 *      leader (px, default from speed), ink (leader colour; default black, pass the theme foreground on dark maps), alpha, dash (dashed outline),
 *      stroke (outline colour), fill (override fill) }.
 * Returns the frame's half-extent in px (for label placement).
 */
export function drawMilSymbol(g, x, y, o = {}) {
  const affil = MILSYM_AFFILS.includes(o.affil) ? o.affil : 'unknown', dim = o.dim || 'surface', size = o.size || 22, R0 = size / 2, R = dim === 'surface' ? R0 : R0 * MILSYM_HALF_SCALE;
  const F = milsymFrame(affil, dim), ink = o.ink || MILSYM_INK;
  g.save();
  if (Number.isFinite(o.alpha)) g.globalAlpha *= o.alpha;
  // direction-of-movement leader from the frame centre (drawn first so the frame covers its root)
  if (Number.isFinite(o.course) && (o.speedKn === undefined || o.speedKn > 0.5)) {
    const L = o.leader ?? R0 * 1.15 + Math.min(40, Math.max(0, o.speedKn || 0)) * 0.55 + 4, a = o.course * Math.PI / 180, ex = x + L * Math.sin(a), ey = y - L * Math.cos(a);
    g.strokeStyle = ink; g.lineWidth = 1.6; g.setLineDash([]); g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
    const h = 4.5, b1 = a + Math.PI * 0.85, b2 = a - Math.PI * 0.85; g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex + h * Math.sin(b1), ey - h * Math.cos(b1)); g.moveTo(ex, ey); g.lineTo(ex + h * Math.sin(b2), ey - h * Math.cos(b2)); g.stroke();
  }
  msTrace(g, F.fill, x, y, R); g.fillStyle = o.fill || MILSYM_FILL[affil]; g.fill();
  msTrace(g, F.stroke, x, y, R); g.strokeStyle = o.stroke || MILSYM_INK; g.lineWidth = Math.max(1.2, size / 16); g.lineJoin = 'miter'; g.setLineDash(o.dash ? [3, 2] : []); g.stroke(); g.setLineDash([]);
  const code = o.code ? String(o.code) : '';
  if (code) {
    /* text sized to the room inside the frame: about 1.5 R wide in a full frame, 1.3 R in a half frame just below (or above) the cut */
    const half = dim !== 'surface', n = Math.max(1, code.length), fs = Math.max(6.5, Math.min(half ? R * 0.62 : R * 0.85, (half ? 1.3 : 1.5) * R / (0.68 * n)));
    g.font = `700 ${fs.toFixed(1)}px "IBM Plex Sans", "Arial Narrow", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = MILSYM_INK;
    const ty = dim === 'subsurface' ? y + Math.max(R * 0.34, fs * 0.62) : dim === 'air' ? y - Math.max(R * 0.34, fs * 0.62) : y + 0.5;
    g.fillText(code, x, ty);
  }
  g.restore();
  return R * (affil === 'hostile' ? MS_HD : 1) * (dim === 'surface' ? 1 : 0.8);
}

/** Legend rows: [affil, dim, code, text] for a key; drawn by the caller with drawMilSymbol. */
export const MILSYM_LEGEND = [['friend', 'surface', 'FF', 'Friend surface'], ['hostile', 'subsurface', 'SS', 'Hostile subsurface'], ['unknown', 'subsurface', '', 'Unknown'], ['neutral', 'surface', 'MER', 'Neutral'], ['friend', 'air', 'H', 'Friend air']];
/** Small key box with sample frames, top-left at (x, y); colours: { bg, line, fg }. Returns its height. */
export function drawMilLegend(g, x, y, C = {}) {
  const rows = MILSYM_LEGEND, w = 150, rh = 22, h = 20 + rows.length * rh;
  g.save(); g.fillStyle = C.bg || 'rgba(255,255,255,.85)'; g.strokeStyle = C.line || '#999'; g.lineWidth = 1; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 5); else g.rect(x, y, w, h); g.fill(); g.stroke();
  g.fillStyle = C.fg || '#000'; g.font = '600 11px "IBM Plex Sans", system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText('Military symbols (APP-6A)', x + 8, y + 14);
  rows.forEach(([a, d, code, t], k) => {
    const cy = y + 20 + k * rh + rh / 2 + (d === 'subsurface' ? -4 : d === 'air' ? 4 : 0);
    drawMilSymbol(g, x + 20, cy, { affil: a, dim: d, code, size: 20 });
    g.fillStyle = C.fg || '#000'; g.font = '11px "IBM Plex Sans", system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(t, x + 38, y + 20 + k * rh + rh / 2);
  });
  g.restore(); return h;
}
