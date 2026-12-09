// Unit tests for ui/milsym.js: class codes, affiliation (side and picture ladder), frame geometry through a recording fake canvas.
import { milsymCode, milsymDim, milsymAffil, milsymPictureAffil, milsymFrame, milsymSize, drawMilSymbol, MILSYM_FILL, MILSYM_HALF_SCALE } from '../src/ui/milsym.js';
import { PLATFORM_CLASSES } from '../src/sim/dynamics.js';

let pass = 0, fail = 0;
const t = (name, ok, info = '') => { if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } };

// Recording fake 2-D context: collects every path point (arcs sampled) per beginPath, fills and strokes with their style, and text.
function fakeCtx() {
  const R = { paths: [], fills: [], strokes: [], texts: [] }; let cur = null;
  const pt = (x, y) => cur.push([x, y]);
  const g = {
    globalAlpha: 1, lineWidth: 1, strokeStyle: '', fillStyle: '', font: '', textAlign: '', textBaseline: '', lineJoin: '',
    save() {}, restore() {}, setLineDash() {},
    beginPath() { cur = []; R.paths.push(cur); }, closePath() {},
    moveTo(x, y) { pt(x, y); }, lineTo(x, y) { pt(x, y); },
    bezierCurveTo(a, b, c, d, x, y) { const p0 = cur[cur.length - 1]; for (let k = 1; k <= 16; k++) { const u = k / 16, v = 1 - u; pt(v * v * v * p0[0] + 3 * v * v * u * a + 3 * v * u * u * c + u * u * u * x, v * v * v * p0[1] + 3 * v * v * u * b + 3 * v * u * u * d + u * u * u * y); } },
    arc(cx, cy, r, a0, a1) { for (let k = 0; k <= 32; k++) { const a = a0 + (a1 - a0) * k / 32; pt(cx + r * Math.cos(a), cy + r * Math.sin(a)); } },
    fill() { R.fills.push({ pts: cur.slice(), style: g.fillStyle }); }, stroke() { R.strokes.push({ pts: cur.slice(), style: g.strokeStyle }); },
    fillText(s, x, y) { R.texts.push({ s, x, y, font: g.font }); }, measureText(s) { return { width: s.length * 6 }; },
  };
  return { g, R };
}

// ---- codes ----
const want = { frigate: 'FF', destroyer: 'DD', patrolVessel: 'PG', merchant: 'MER', submarineDiesel: 'SS', submarineNuclear: 'SSN', helicopter: 'H', mpa: 'P', sonobuoy: 'SB' };
t('class codes: frigate FF, destroyer DD, patrolVessel PG, merchant MER, SS, SSN, helicopter H, MPA P, sonobuoy SB', Object.entries(want).every(([c, v]) => milsymCode(c, PLATFORM_CLASSES[c].kind) === v));
t('every platform class in sim/dynamics.js has a code', Object.keys(PLATFORM_CLASSES).every(c => typeof milsymCode(c, PLATFORM_CLASSES[c].kind) === 'string' && milsymCode(c, PLATFORM_CLASSES[c].kind).length > 0));
t('missing / unknown class falls back by kind', milsymCode(undefined, 'submarine') === 'SS' && milsymCode(null, 'helicopter') === 'H' && milsymCode('nope', 'fixedwing') === 'P' && milsymCode(undefined, 'buoy') === 'SB' && milsymCode(undefined, 'surface') === '');
t('battle dimension by kind', milsymDim('surface') === 'surface' && milsymDim('submarine') === 'subsurface' && milsymDim('buoy') === 'subsurface' && milsymDim('helicopter') === 'air' && milsymDim('fixedwing') === 'air' && milsymDim(undefined) === 'surface');

// ---- affiliation ----
t('side affiliation from blue: blue friend, red hostile, neutral neutral, other unknown', milsymAffil('blue') === 'friend' && milsymAffil('red') === 'hostile' && milsymAffil('neutral') === 'neutral' && milsymAffil('green') === 'unknown' && milsymAffil(undefined) === 'unknown');
t('side affiliation relative to a red own ship flips friend and hostile', milsymAffil('red', 'red') === 'friend' && milsymAffil('blue', 'red') === 'hostile' && milsymAffil('neutral', 'red') === 'neutral' && milsymAffil('blue', 'neutral') === 'friend');
t('picture ladder: POSSUB LOW unknown, POSSUB HIGH / PROBSUB hostile, lost null', milsymPictureAffil('possible') === 'unknown' && milsymPictureAffil('probable') === 'hostile' && milsymPictureAffil('certain') === 'hostile' && milsymPictureAffil('lost') === null && milsymPictureAffil(undefined) === null);
t('standard light fills', MILSYM_FILL.friend === '#80E0FF' && MILSYM_FILL.hostile === '#FF8080' && MILSYM_FILL.neutral === '#AAFFAA' && MILSYM_FILL.unknown === '#FFFF80');

// ---- geometry ----
const X = 100, Y = 100, S = 24, Rr = S / 2;
const draw = (affil, dim, code = '') => { const { g, R } = fakeCtx(); drawMilSymbol(g, X, Y, { affil, dim, code, size: S }); return R; };
const frameFill = R => R.fills[0];
{
  const R = draw('hostile', 'surface'), f = frameFill(R), pts = f.pts;
  const uniq = pts.filter((p, i) => pts.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-9) === i);
  const dirs = uniq.map(p => [Math.round(p[0] - X), Math.round(p[1] - Y)]);
  const isDiamond = uniq.length === 4 && uniq.every(p => Math.abs(Math.abs(p[0] - X) + Math.abs(p[1] - Y) - 1.2 * Rr) < 1e-9) && dirs.some(([a, b]) => a === 0 && b < 0) && dirs.some(([a, b]) => a === 0 && b > 0) && dirs.some(([a, b]) => a > 0 && b === 0) && dirs.some(([a, b]) => a < 0 && b === 0);
  t('hostile surface frame: 4 vertices forming a diamond (points N, E, S, W), red fill', isDiamond && f.style === '#FF8080', JSON.stringify(dirs));
}
{
  const R = draw('friend', 'surface'), pts = frameFill(R).pts;
  t('friend surface frame: a circle of radius size/2, blue fill', pts.length > 20 && pts.every(p => Math.abs(Math.hypot(p[0] - X, p[1] - Y) - Rr) < 1e-6) && frameFill(R).style === '#80E0FF');
}
{
  const R = draw('neutral', 'surface'), pts = frameFill(R).pts, h = Math.max(...pts.map(p => Math.abs(p[0] - X)));
  t('neutral surface frame: a square, green fill', pts.length === 4 && pts.every(p => Math.abs(Math.abs(p[0] - X) - h) < 1e-9 && Math.abs(Math.abs(p[1] - Y) - h) < 1e-9) && frameFill(R).style === '#AAFFAA');
}
{
  const R = draw('unknown', 'surface'), pts = frameFill(R).pts, rr = pts.map(p => Math.hypot(p[0] - X, p[1] - Y));
  // quatrefoil: four lobes on the axes reach further than the inner corners on the diagonals
  const onAxis = [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([a, b]) => Math.max(...pts.filter(p => Math.abs((p[0] - X) * b - (p[1] - Y) * a) < 1.5 && ((p[0] - X) * a + (p[1] - Y) * b) > 0).map(p => Math.hypot(p[0] - X, p[1] - Y))));
  t('unknown surface frame: a quatrefoil (four lobes on the axes, inner corners on the diagonals), yellow fill', onAxis.every(v => v > 1.05 * Rr) && Math.min(...rr) < 0.9 * Rr * Math.SQRT2 && frameFill(R).style === '#FFFF80', JSON.stringify(onAxis));
}
for (const a of ['friend', 'hostile', 'neutral', 'unknown']) {
  const Rs = draw(a, 'subsurface'), Ra = draw(a, 'air');
  const allS = Rs.fills[0].pts.concat(Rs.strokes[0].pts), allA = Ra.fills[0].pts.concat(Ra.strokes[0].pts);
  t(`${a} subsurface frame: nothing above the centre line, reaches below it`, allS.every(p => p[1] <= Y + 1e-9 ? p[1] >= Y - 1e-9 : true) && Math.max(...allS.map(p => p[1])) > Y + 0.8 * Rr);
  t(`${a} air frame: nothing below the centre line, reaches above it`, allA.every(p => p[1] >= Y - 1e-9 ? p[1] <= Y + 1e-9 : true) && Math.min(...allA.map(p => p[1])) < Y - 0.8 * Rr);
  // open at the cut: the stroked outline starts and ends on the cut line and never runs along it
  const st = Rs.strokes[0].pts, alongCut = st.slice(1).some((p, i) => Math.abs(p[1] - Y) < 1e-9 && Math.abs(st[i][1] - Y) < 1e-9 && Math.abs(p[0] - st[i][0]) > 1e-6);
  t(`${a} subsurface frame is stroked open at the top (no line along the cut)`, Math.abs(st[0][1] - Y) < 1e-9 && Math.abs(st[st.length - 1][1] - Y) < 1e-9 && !alongCut);
  const fullW = Math.max(...draw(a, 'surface').fills[0].pts.map(p => p[0])) - Math.min(...draw(a, 'surface').fills[0].pts.map(p => p[0])), halfW = Math.max(...allS.map(p => p[0])) - Math.min(...allS.map(p => p[0]));
  t(`${a} half frames are the full frame's half (same width, times the half-frame scale)`, Math.abs(fullW * MILSYM_HALF_SCALE - halfW) < 0.02 * fullW, `${fullW} vs ${halfW}`);
}
{
  const Rs = draw('hostile', 'subsurface', 'SSN'), Ra = draw('friend', 'air', 'H'), Rf = draw('friend', 'surface', 'FF');
  t('codes are written inside the frame: subsurface below, air above, surface at the centre', Rs.texts[0].s === 'SSN' && Rs.texts[0].y > Y && Ra.texts[0].s === 'H' && Ra.texts[0].y < Y && Rf.texts[0].s === 'FF' && Math.abs(Rf.texts[0].y - Y) < 1 && Rs.texts.every(q => Math.abs(q.x - X) < 1e-9));
}
{
  const { g, R } = fakeCtx(); drawMilSymbol(g, X, Y, { affil: 'friend', dim: 'surface', size: S, course: 90, speedKn: 12 });
  const lead = R.strokes[0].pts; t('direction-of-movement leader runs from the centre along the course (090 = east)', lead[0][0] === X && lead[0][1] === Y && lead[1][0] > X + Rr && Math.abs(lead[1][1] - Y) < 1e-9);
  const { g: g2, R: R2 } = fakeCtx(); drawMilSymbol(g2, X, Y, { affil: 'friend', dim: 'surface', size: S, course: 90, speedKn: 0 });
  t('no leader when stopped', R2.strokes.length === 1);
}
t('milsymFrame: unknown affiliation / dimension falls back safely', milsymFrame('bogus', 'bogus').fill.length > 0);
t('symbol size held to 18-26 px across zoom', [0, 0.1, 1, 5, 50, 1e4].every(k => milsymSize(k) >= 18 && milsymSize(k) <= 26) && milsymSize(50) > milsymSize(1));

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
