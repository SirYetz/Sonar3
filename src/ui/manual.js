// Training manual (v76): the in-app reader and the PDF. Content: ui/manualcontent.js; model answers: sim/manualcalc.js (run by the app on each
// exercise's own settings, never on the user's scenario); PDF: ui/pdfwriter.js. Prefix mn.
// The reader is a dialog like the guide: contents, lessons with figures, "Check yourself" questions (answers on demand), and exercises with
// Load buttons (the user's scenario is kept and can be restored) and computed model answers. Download PDF: the whole manual with an answers
// appendix, or an exercise sheet without answers for trainees. Printouts are light, use no red, and carry the classification line on every page.
import { MN_PARTS, MN_TITLE, MN_SUB, MN_GLOSSARY, MN_LIMITS, MN_CHECKLIST, mnLessons, mnExercises } from './manualcontent.js';
import { pdwCreate, pdwWidth, pdwJpegBytes } from './pdfwriter.js';
import { mcBaseState, mcOceanPreset, mcPd, MC_KYD } from '../sim/manualcalc.js';
import { buildEnvironment, DEFAULT_BATHY } from '../physics/environment.js';

const mnEsc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Inline markup to HTML (escaped first). */
export function mnHtml(s) { return mnEsc(s).replace(/\*\*\*([^*]+)\*\*\*/g, '<b><i>$1</i></b>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\s][^*]*)\*/g, '<i>$1</i>').replace(/`([^`]+)`/g, '<code>$1</code>'); }
const mnClock = s => `T+${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`;
/** Summary of a finished engagement world for the model answers. */
export function mnEngSummary(w) {
  const ev = w.events || [], find = f => ev.find(f), say = e => (e ? `${mnClock(e.t)}: ${e.text.replace(/^T\+\d+:\d+\s*/, '')}` : null);
  const o = w.outcome || {};
  return { winner: o.winner || null, endT: mnClock(o.t ?? w.t), detail: o.detail || o.cause || 'time ran out',
    first: say(find(e => e.side === 'blue' && e.kind === 'contact')), possubHigh: say(find(e => e.kind === 'class' && /POSSUB HIGH/.test(e.text))), sau: say(find(e => e.kind === 'sau')),
    hvuSunk: !!(w.hvu && !w.hvu.alive) };
}
/** Counts over a batch of finished worlds. */
export function mnBatchSummary(ws) { const r = { blue: 0, red: 0, draw: 0, hvu: 0, n: ws.length }; for (const w of ws) { const k = w.outcome && w.outcome.winner; if (k === 'blue') r.blue++; else if (k === 'red') r.red++; else r.draw++; if (w.hvu && !w.hvu.alive) r.hvu++; } return r; }
/** Tactics value of a starter id for engCreateWorld (null: default doctrine). */
export function mnTactics(id, starters = []) { const s = id && starters.find(x => x.id === id); return s ? { [s.side]: JSON.parse(JSON.stringify(s.set)) } : null; }

// ---------------- figures (canvas, always light: they print) ----------------
const MN_FIG_W = 900, MN_FIG_H = 400;
const MN_INK = '#111111', MN_BLUE = '#1f4e9a', MN_GREY = '#8a8a8a', MN_GREEN = '#2e7d4f';
function mnAxes(g, W, H, { x0, x1, y0, y1, xl, yl, xt, yt, flipY = false }) {
  const L = 86, R = 24, T = 26, B = 58, pw = W - L - R, ph = H - T - B;
  const X = v => L + (v - x0) / (x1 - x0) * pw, Y = v => (flipY ? T + (v - y0) / (y1 - y0) * ph : T + ph - (v - y0) / (y1 - y0) * ph);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#d8d8d8'; g.lineWidth = 1; g.font = '20px Helvetica, Arial, sans-serif'; g.fillStyle = MN_INK;
  for (const v of xt) { g.beginPath(); g.moveTo(X(v), T); g.lineTo(X(v), T + ph); g.stroke(); g.textAlign = 'center'; g.fillText(String(v), X(v), T + ph + 24); }
  for (const v of yt) { g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(L + pw, Y(v)); g.stroke(); g.textAlign = 'right'; g.fillText(String(v), L - 8, Y(v) + 7); }
  g.strokeStyle = MN_INK; g.lineWidth = 2; g.strokeRect(L, T, pw, ph);
  g.textAlign = 'center'; g.fillText(xl, L + pw / 2, H - 8);
  g.save(); g.translate(22, T + ph / 2); g.rotate(-Math.PI / 2); g.fillText(yl, 0, 0); g.restore();
  return { X, Y, L, T, pw, ph };
}
const mnLine = (g, pts, color, w = 3, dash = []) => { g.save(); g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash); g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); g.restore(); };
const mnLabel = (g, x, y, t, color = MN_INK, align = 'left') => { g.save(); g.font = 'bold 20px Helvetica, Arial, sans-serif'; g.fillStyle = '#ffffff'; const w = g.measureText(t).width; const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2; g.fillRect(x0 - 4, y - 18, w + 8, 24); g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y); g.restore(); };
/** Draw figure `id` on a canvas. data: { def (mcSection of the default scenario) } for 'tlfom'. */
export function mnDrawFig(id, cv, data = {}) {
  cv.width = MN_FIG_W; cv.height = MN_FIG_H; const g = cv.getContext('2d'); if (!g) return false;
  if (id === 'tlfom') {
    const R = data.def; if (!R) return false;
    const rk = R.row.r.map(r => r / MC_KYD), A = mnAxes(g, MN_FIG_W, MN_FIG_H, { x0: 0, x1: 40, y0: 50, y1: 110, xl: 'Range (kyd)', yl: 'TL (dB)', xt: [0, 10, 20, 30, 40], yt: [50, 60, 70, 80, 90, 100, 110], flipY: true });
    const pts = []; rk.forEach((r, j) => { if (r <= 40) pts.push([A.X(r), A.Y(Math.max(50, Math.min(110, R.row.TL[j])))]); });
    mnLine(g, pts, MN_BLUE, 3);
    mnLine(g, [[A.X(0), A.Y(R.fom1)], [A.X(40), A.Y(R.fom1)]], MN_INK, 3, [12, 8]);
    const sph = []; for (let r = 0.2; r <= 40; r += 0.2) sph.push([A.X(r), A.Y(Math.min(110, 20 * Math.log10(r * MC_KYD)))]); mnLine(g, sph, MN_GREY, 2, [3, 6]);
    mnLabel(g, A.X(26), A.Y(R.fom1) - 10, `Passive FOM ${R.fom1.toFixed(1)} dB`);
    mnLabel(g, A.X(1.5), A.Y(103), 'TL to the target depth', MN_BLUE);
    mnLabel(g, A.X(30), A.Y(93) + 2, 'spherical spreading', '#555555');
    const r1 = R.row.firstRange1 / MC_KYD; if (r1 > 0) { mnLine(g, [[A.X(r1), A.Y(50)], [A.X(r1), A.Y(110)]], MN_GREEN, 2, [4, 4]); mnLabel(g, A.X(r1) + 6, A.Y(56), `detected out to ${r1.toFixed(1)} kyd`, MN_GREEN); }
    return true;
  }
  if (id === 'pdcurve') {
    const pd = data.pd || mcPd(mcBaseState()), A = mnAxes(g, MN_FIG_W, MN_FIG_H, { x0: -20, x1: 20, y0: 0, y1: 100, xl: 'Signal excess SE (dB)', yl: 'PD (%)', xt: [-20, -10, 0, 10, 20], yt: [0, 25, 50, 75, 100] });
    const pts = []; for (let se = -20; se <= 20; se += 0.25) pts.push([A.X(se), A.Y(100 * pd(pd.DT50 + se))]); mnLine(g, pts, MN_BLUE, 3);
    mnLine(g, [[A.X(-20), A.Y(50)], [A.X(0), A.Y(50)], [A.X(0), A.Y(0)]], MN_INK, 2, [8, 6]);
    mnLabel(g, A.X(1), A.Y(46), 'SE = 0: PD 50 %');
    mnLabel(g, A.X(8), A.Y(86), `+6 dB: ${Math.round(100 * pd(pd.DT50 + 6))} %`, MN_BLUE); mnLabel(g, A.X(-19), A.Y(20), `−6 dB: ${Math.round(100 * pd(pd.DT50 - 6))} %`, MN_BLUE);
    return true;
  }
  if (id === 'ssp') {
    const A = mnAxes(g, MN_FIG_W, MN_FIG_H, { x0: 1480, x1: 1540, y0: 0, y1: 1500, xl: 'Sound speed (m/s)', yl: 'Depth (m)', xt: [1480, 1490, 1500, 1510, 1520, 1530, 1540], yt: [0, 250, 500, 750, 1000, 1250, 1500], flipY: true });
    const prof = key => { const s = mcBaseState(); mcOceanPreset(s.ocean, key); const env = buildEnvironment({ ocean: s.ocean, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 3000 }, rmax: 1000, fHz: 1000, windMS: 5 }); const o = {}, p = []; for (let z = 0; z <= 1500; z += 10) { env.sample(0, z, o); p.push([o.c, z]); } return p; };
    const S = prof('midlatSummer'), Wn = prof('midlatWinter');
    mnLine(g, S.map(([c, z]) => [A.X(c), A.Y(z)]), MN_BLUE, 3); mnLine(g, Wn.map(([c, z]) => [A.X(c), A.Y(z)]), MN_INK, 3, [10, 6]);
    const at = (P, z) => P.find(q => q[1] >= z)[0];
    mnLabel(g, A.X(at(S, 0)) - 8, A.Y(90), 'summer', MN_BLUE, 'right'); mnLabel(g, A.X(at(Wn, 0)) - 8, A.Y(240), 'winter', MN_INK, 'right');
    const cmin = S.reduce((m, q) => (q[0] < m[0] ? q : m)); mnLabel(g, A.X(cmin[0]) + 10, A.Y(cmin[1]), `sound channel axis ~${Math.round(cmin[1] / 50) * 50} m`, MN_INK);
    return true;
  }
  if (id === 'paths') {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, MN_FIG_W, MN_FIG_H);
    const T = 40, B = 360, L = 40, Rt = 880, lay = 110;
    g.fillStyle = '#eef3fa'; g.fillRect(L, T, Rt - L, lay - T); g.fillStyle = '#e9e4d8'; g.fillRect(L, B, Rt - L, 20);
    mnLine(g, [[L, T], [Rt, T]], MN_INK, 2); mnLine(g, [[L, B], [Rt, B]], MN_INK, 2); mnLine(g, [[L, lay], [Rt, lay]], MN_GREY, 2, [8, 6]);
    g.font = '19px Helvetica, Arial, sans-serif'; g.fillStyle = MN_INK; g.textAlign = 'left';
    g.fillText('sea surface', L + 6, T - 10); g.fillText('seabed', L + 6, B + 16); g.fillText('layer depth', Rt - 120, lay - 8);
    const sx = L + 20, sy = 70; g.fillStyle = MN_INK; g.beginPath(); g.arc(sx, sy, 7, 0, 7); g.fill();
    // surface duct: arcs bouncing under the surface
    const duct = []; for (let x = sx; x <= 560; x += 4) { const ph = ((x - sx) % 130) / 130; duct.push([x, T + 4 + 62 * Math.sin(Math.PI * ph)]); } mnLine(g, duct, MN_BLUE, 2.5);
    // ray bent down below the layer -> bottom bounce
    mnLine(g, [[sx, sy], [150, 100], [230, 170], [330, 300], [380, B], [430, 300], [520, 190]], MN_GREEN, 2.5);
    // deep refracted ray -> convergence zone
    const cz = []; for (let k = 0; k <= 100; k++) { const t = k / 100, x = sx + t * (Rt - 30 - sx); cz.push([x, sy + (300 - sy) * Math.sin(Math.PI * t)]); } mnLine(g, cz, MN_INK, 2.5, [10, 5]);
    g.fillStyle = 'rgba(80,80,80,0.12)'; g.beginPath(); g.moveTo(250, lay + 6); g.lineTo(560, lay + 6); g.lineTo(560, 220); g.lineTo(330, 160); g.closePath(); g.fill();
    mnLabel(g, 360, 140, 'shadow zone'); mnLabel(g, 380, 66, 'surface duct', MN_BLUE); mnLabel(g, 470, 300, 'bottom bounce', MN_GREEN); mnLabel(g, Rt - 40, 86, 'convergence zone', MN_INK, 'right');
    g.strokeStyle = MN_INK; g.lineWidth = 2; g.strokeRect(Rt - 70, T + 2, 50, 70);
    return true;
  }
  if (id === 'ladder') {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, MN_FIG_W, MN_FIG_H);
    const steps = [['POSSUB LOW', 'a few reports, one sensor', 'often false'], ['POSSUB HIGH', 'reports over 4 min, or 2 platforms, or an active fix', 'SAU and helicopter go'], ['PROBSUB', 'a tight track: several positions or active fixes', 'weapons released']];
    steps.forEach(([t, a, b], i) => {
      const x = 40 + i * 280, y = 300 - i * 110, w = 260, h = 90;
      g.fillStyle = i === 2 ? '#dde7f5' : '#f2f2f2'; g.fillRect(x, y, w, h); g.strokeStyle = MN_INK; g.lineWidth = 2; g.strokeRect(x, y, w, h);
      g.fillStyle = MN_INK; g.font = 'bold 24px Helvetica, Arial, sans-serif'; g.textAlign = 'left'; g.fillText(t, x + 12, y + 32);
      g.font = '17px Helvetica, Arial, sans-serif'; const words = a.split(' '); let line = '', yy = y + 56; for (const wd of words) { if (g.measureText(line + wd).width > w - 24) { g.fillText(line, x + 12, yy); line = ''; yy += 20; } line += wd + ' '; } g.fillText(line, x + 12, yy);
      g.font = 'italic 17px Helvetica, Arial, sans-serif'; g.fillStyle = MN_BLUE; g.fillText(b, x + 12, y + h + 22);
      if (i < 2) mnLine(g, [[x + w, y + 20], [x + w + 20, y + 20], [x + w + 20, y - 20]], MN_INK, 3);
    });
    g.fillStyle = MN_INK; g.font = '18px Helvetica, Arial, sans-serif'; g.fillText('no fresh reports: the contact decays and is lost', 40, 30);
    return true;
  }
  return false;
}
export const MN_FIGS = ['tlfom', 'pdcurve', 'ssp', 'paths', 'ladder'];

// ---------------- PDF ----------------
/**
 * Build the manual (answers: true) or the exercise sheet (answers: false) as PDF bytes. o: { answers, results: { exId: R }, figs: { id: { bytes, w, h } },
 * classification: text, version, date }.
 */
export function mnBuildPdf(o) {
  const sheet = !o.answers, cls = (o.classification || '').trim().toUpperCase(), when = o.date || '';
  const W = pdwCreate({ title: sheet ? `${MN_TITLE}: exercises` : MN_TITLE, author: 'Laurence Covell', subject: MN_SUB,
    furniture: (i, n) => ({ top: cls || null, bottom: cls || null, footerL: i === 0 ? null : `${sheet ? 'Sonar TDA exercises' : MN_TITLE} · ${o.version || ''}`, footerR: i === 0 ? null : `Page ${i + 1} of ${n}` }) });
  // cover
  W.addPage(); W.space(150);
  W.para(sheet ? 'Sonar TDA — exercises' : MN_TITLE, { size: 28, font: 'B', lead: 1.15, after: 10 });
  W.para(sheet ? 'Exercise sheet without answers, for trainees' : MN_SUB, { size: 15, after: 30, color: '#333333' });
  W.para(`For Sonar TDA ${o.version || ''}. Generated ${when}.`, { size: 10.5, after: 4 });
  W.para('Sonar TDA by Laurence Covell.', { size: 10.5, after: 4 });
  W.para('All equipment, doctrine and tactics in the tool and in this manual are generic placeholders, not real values.', { size: 9.5, font: 'I', color: '#333333' });
  // contents (reserved pages, filled at the end)
  const entries = [];
  const lessons = mnLessons();
  if (!sheet) { entries.push(['How to use this manual', 'how', 0]); MN_PARTS.forEach(p => { entries.push([p.title, p.id, 0]); p.lessons.forEach(l => entries.push([`${lessons.find(x => x.lesson === l).n}  ${l.title}`, 'l_' + l.id, 1])); }); entries.push(['Appendix A · Glossary', 'apA', 0], ['Appendix B · Model limits', 'apB', 0], ['Appendix C · Field checklist', 'apC', 0], ['Appendix D · Answers', 'apD', 0]); }
  else mnExercises().forEach(x => entries.push([`Exercise ${x.n}  ${x.ex.title}`, 'x_' + x.ex.id, 0]));
  const perPage = 40, tocPages = Math.ceil((entries.length + 3) / perPage), tocStart = W.pages.length;
  for (let k = 0; k < tocPages; k++) W.addPage();
  const fig = id => { const f = o.figs && o.figs[id]; return f && f.bytes ? f : null; };
  const blocks = B => {
    for (const b of B) {
      if (b.p) W.para(b.p);
      else if (b.h) W.heading(b.h, 3, { keep: 40 });
      else if (b.ul) W.list(b.ul);
      else if (b.ol) W.list(b.ol, true);
      else if (b.eq) { W.space(2); for (const ln of b.eq) W.para(ln || ' ', { font: 'C', size: 9, lead: 1.3, after: 0, shade: '#f3f3f3', indent: 0 }); W.space(7); }
      else if (b.note) W.para(`**Key idea.** ${b.note}`, { shade: '#eaf0f8', bar: '#1f4e9a', after: 9 });
      else if (b.warn) W.para(`**Caution.** ${b.warn}`, { shade: '#f1f1f1', bar: '#000000', after: 9 });
      else if (b.table) W.table(b.table.head, b.table.rows, b.table.w || b.table.head.map(() => 1 / b.table.head.length), { size: 8.8, zebra: true });
      else if (b.fig) { const f = fig(b.fig); if (f) W.image(f.bytes, f.w, f.h, { caption: b.cap }); else W.para(`[Figure: ${b.cap}]`, { font: 'I', size: 9 }); }
      else if (b.guide) W.para(`*In the app: Guide › ${b.t.replace(/ in the guide$/, '')}.*`, { size: 9, color: '#333333' });
    }
  };
  const exBlock = (x, n) => {
    const ex = x;
    W.heading(`Exercise ${n} · ${ex.title}`, 3, { id: 'x_' + ex.id, keep: 70 });
    W.para(`**Aim.** ${ex.goal}`, { shade: '#f3f3f3', bar: '#000000', after: 4 });
    const runs = Object.entries(ex.runs || {});
    if (runs.length) W.para(`**Set-up.** ${runs.map(([k, r]) => `${runs.length > 1 ? k.toUpperCase() + ': ' : ''}${r.label}`).join('; ')}. In the app: Manual › this exercise › Load.`, { size: 9.5 });
    W.para('**Steps**', { after: 2 }); W.list(ex.steps, true);
    W.para('**Questions**', { after: 2 }); W.list(ex.qs.map(q => q.q), true);
  };
  if (!sheet) {
    W.addPage(); W.heading('How to use this manual', 1, { id: 'how', outline: 0 });
    W.para('This manual takes you from no knowledge of sonar to fluent use of Sonar TDA. Part 1 builds the physics one idea at a time, each lesson tied to what you see in the Section view; Part 2 plans a force on the Scenario map; Part 3 runs, changes and tests engagements.');
    W.list(['Read a lesson, then answer **Check yourself** without looking back.', 'Do the **exercise** in the app: open the Manual, press Load on the exercise, follow the steps and write your answers down.', 'Compare with **Appendix D**. The model answers were computed by this version of the tool from the same settings, at Draft resolution.', 'The manual in the app has the same text, plus a link from each lesson to the matching part of the guide.']);
    W.para('Loading an exercise replaces the scenario on screen; the app keeps yours and gives it back when you press **Restore my scenario**.', { shade: '#eaf0f8', bar: '#1f4e9a' });
    MN_PARTS.forEach(p => {
      W.addPage(); W.heading(p.title, 1, { id: p.id, outline: 0 }); W.para(p.intro, { size: 11, after: 10 });
      p.lessons.forEach(l => {
        const n = lessons.find(x => x.lesson === l).n;
        W.heading(`${n} ${l.title}`, 2, { id: 'l_' + l.id, outline: 1, outlineTitle: `${n} ${l.title}` });
        W.para('**You will learn to**', { after: 2, size: 9.5 }); W.list(l.learn, false, { size: 9.5 });
        blocks(l.body);
        if (l.key && l.key.length) { W.para('**Key points**', { after: 0, shade: '#eaf0f8', bar: '#1f4e9a' }); W.list(l.key, false, { shade: '#eaf0f8', bar: '#1f4e9a' }); }
        if (l.quiz && l.quiz.length) { W.para('**Check yourself** (answers in Appendix D)', { after: 2 }); W.list(l.quiz.map(q => q.q), true); }
        if (l.ex) exBlock(l.ex, n);
      });
    });
    W.addPage(); W.heading('Appendix A · Glossary', 1, { id: 'apA', outline: 0 }); W.table(['Term', 'Meaning'], MN_GLOSSARY, [0.3, 0.7], { size: 9, zebra: true });
    W.heading('Appendix B · Model limits', 1, { id: 'apB', outline: 0 }); W.list(MN_LIMITS);
    W.heading('Appendix C · Field checklist', 1, { id: 'apC', outline: 0 }); W.list(MN_CHECKLIST, true);
    W.addPage(); W.heading('Appendix D · Answers', 1, { id: 'apD', outline: 0 });
    lessons.forEach(({ lesson: l, n }) => {
      const qz = l.quiz || [], ex = l.ex; if (!qz.length && !ex) return;
      W.heading(`${n} ${l.title}`, 3, { keep: 40 });
      if (qz.length) { W.para('*Check yourself*', { after: 2, size: 9.5 }); W.list(qz.map(q => `${q.q} — **${q.a}**`), true, { size: 9.5 }); }
      if (ex) { const R = o.results && o.results[ex.id]; W.para(`*Exercise ${n}: ${ex.title}*`, { after: 2, size: 9.5 }); W.list(ex.qs.map(q => `${q.q} — **${mnAnswer(q, R)}**`), true, { size: 9.5 }); }
    });
  } else {
    W.addPage();
    mnExercises().forEach((x, i) => { if (i && W.room() < 260) W.addPage(); exBlock(x.ex, x.n); W.rule(); });
  }
  // contents
  let k = 0;
  for (let pg = 0; pg < tocPages; pg++) W.onPage(tocStart + pg, () => {
    W.y = W.M.t; if (pg === 0) W.heading('Contents', 1);
    while (k < entries.length && W.y < W.bottom() - 16) {
      const [t, id, lev] = entries[k++], d = W.dests[id]; if (!d) continue;
      const x = W.M.l + lev * 16, num = String(d.page + 1), size = lev ? 10 : 11, f = lev ? 'R' : 'B';
      W.textAt(x, W.y + size, t, f, size); W.textAt(W.W - W.M.r - pdwWidth(num, 'R', size), W.y + size, num, 'R', size);
      const tw = pdwWidth(t, f, size); W.line(x + tw + 6, W.y + size, W.W - W.M.r - pdwWidth(num, 'R', size) - 6, W.y + size, 0.3, '#999999', [1, 2]);
      W.link(x, W.y, W.W - W.M.r - x, size + 4, id); W.y += size * 1.65;
    }
  });
  return W.finish();
}
/** The model answer text of a question (R: the exercise's computed results, or missing). */
export function mnAnswer(q, R) {
  if (typeof q.a === 'string') return q.a;
  try { const needsR = q.a.length > 0; if (needsR && !R) return 'Not computed (open the manual in the full app and use Download PDF there).'; return q.a(R || {}); } catch (e) { return 'Could not be computed in this version: ' + e.message; }
}

// ---------------- the reader ----------------
const MN_CSS = `#mnShade{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:80}
#mnShade[hidden],#mnPanel[hidden]{display:none}
#mnPanel{position:fixed;inset:calc(var(--clsb-h, 0px) + 10px) max(16px,calc((100vw - 1240px) / 2));z-index:81;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:10px;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.35);overflow:hidden}
#mnPanel .mnHead{display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}#mnPanel .mnHead h2{font:600 16px var(--display);margin:0 8px 0 0}#mnPanel .mnHead .sp{flex:1}
#mnPanel button{background:transparent;border:1px solid var(--line);border-radius:6px;color:var(--fg);font-size:12px;padding:4px 10px;cursor:pointer}#mnPanel button:disabled{opacity:.5;cursor:default}#mnPanel button.pri{background:var(--c1);border-color:var(--c1);color:var(--bg)}
#mnPanel .mnMain{display:flex;flex:1;min-height:0}#mnNav{width:280px;flex:none;overflow:auto;border-right:1px solid var(--line);padding:8px;font-size:13px}#mnNav ol{list-style:none;margin:0;padding:0}#mnNav li{margin:1px 0}
#mnNav button{border:0;text-align:left;width:100%;padding:3px 6px;font-size:12.5px}#mnNav .pt{font-weight:600;margin-top:8px}#mnNav button[aria-current=true]{background:var(--panel2)}
#mnBody{flex:1;overflow:auto;padding:18px 28px 60px;line-height:1.55;font-size:14.5px;max-width:none}#mnBody article{max-width:820px}
#mnBody h1{font:700 24px var(--display);margin:6px 0 4px}#mnBody h2{font:700 19px var(--display);margin:26px 0 6px;padding-top:10px;border-top:1px solid var(--line)}#mnBody h3{font:600 15px var(--display);margin:16px 0 4px}
#mnBody .eq{font:13px/1.45 var(--mono,monospace);background:var(--panel2);border-radius:6px;padding:8px 12px;white-space:pre-wrap;margin:8px 0}
#mnBody .note,#mnBody .warn,#mnBody .key,#mnBody .ex{border-left:3px solid var(--c1);background:var(--panel2);border-radius:6px;padding:8px 12px;margin:10px 0}#mnBody .warn{border-left-color:var(--fg)}
#mnBody .ex{border-left-color:var(--accent)}#mnBody .ex h3{margin-top:2px}#mnBody table{border-collapse:collapse;font-size:13px;margin:8px 0}#mnBody td,#mnBody th{border-top:1px solid var(--line);padding:4px 8px;text-align:left;vertical-align:top}
#mnBody figure{margin:12px 0}#mnBody figure canvas{width:100%;max-width:720px;height:auto;border:1px solid var(--line);border-radius:6px;background:#fff}#mnBody figcaption{font-size:12.5px;color:var(--muted);font-style:italic}
#mnBody .qa li{margin:4px 0}#mnBody .ans{display:block;margin-top:3px;color:var(--fg2);font-style:italic}#mnBody .ans[hidden]{display:none}#mnBody .runs{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
#mnBody .gl{font-size:12.5px}#mnBody .mnMsg{font-weight:600;margin:4px 0}#mnPanel .mnProg{font-size:12px;color:var(--muted)}
@media(max-width:760px){#mnNav{display:none}#mnPanel.toc #mnNav{display:block;position:absolute;inset:48px 0 0 0;width:auto;background:var(--bg);z-index:2}#mnBody{padding:12px 14px 50px}}`;
/**
 * Open-able reader. ctx: { calc(run) -> mcSection result (sync), engage(spec) -> finished world | null, load(run) -> message, restore() -> message,
 *   hasBackup() -> bool, save(name, data, mime), classification() -> text, version, openGuide(link), full (bool) }.
 */
export function createManual(ctx) {
  const $ = id => document.getElementById(id), M = { built: false, res: new Map(), figs: {}, busy: false, opener: null };
  if (!$('mnCss')) { const st = document.createElement('style'); st.id = 'mnCss'; st.textContent = MN_CSS; document.head.appendChild(st); }
  const lessons = mnLessons();
  const supported = run => !(run.engage || run.batch) || ctx.full;
  function lessonHtml({ lesson: l, n }) {
    const b = l.body.map(x => x.p ? `<p>${mnHtml(x.p)}</p>` : x.h ? `<h3>${mnHtml(x.h)}</h3>` : x.ul ? `<ul>${x.ul.map(i => `<li>${mnHtml(i)}</li>`).join('')}</ul>` : x.ol ? `<ol>${x.ol.map(i => `<li>${mnHtml(i)}</li>`).join('')}</ol>`
      : x.eq ? `<div class="eq">${x.eq.map(mnEsc).join('\n')}</div>` : x.note ? `<div class="note"><b>Key idea.</b> ${mnHtml(x.note)}</div>` : x.warn ? `<div class="warn"><b>Caution.</b> ${mnHtml(x.warn)}</div>`
      : x.table ? `<table><tr>${x.table.head.map(h => `<th>${mnHtml(h)}</th>`).join('')}</tr>${x.table.rows.map(r => `<tr>${r.map(c => `<td>${mnHtml(c)}</td>`).join('')}</tr>`).join('')}</table>`
      : x.fig ? `<figure><canvas data-fig="${x.fig}" width="900" height="400" role="img" aria-label="${mnEsc(x.cap)}"></canvas><figcaption>${mnHtml(x.cap)}</figcaption></figure>`
      : x.guide ? `<p class="gl"><a href="#" data-guide="${x.guide}">${mnEsc(x.t)} ›</a></p>` : '').join('');
    const quiz = (l.quiz || []).length ? `<h3>Check yourself</h3><ol class="qa">${l.quiz.map((q, i) => `<li>${mnHtml(q.q)} <button type="button" data-showa="${l.id}.${i}">Answer</button><span class="ans" id="mnA_${l.id}_${i}" hidden>${mnHtml(q.a)}</span></li>`).join('')}</ol>` : '';
    const ex = l.ex ? (() => { const E = l.ex, runs = Object.entries(E.runs || {}); return `<div class="ex" id="mnX_${E.id}"><h3>Exercise ${n} · ${mnEsc(E.title)}</h3><p><b>Aim.</b> ${mnHtml(E.goal)}</p>
      ${runs.length ? `<div class="runs">${runs.map(([k, r]) => `<button type="button" class="pri" data-load="${E.id}.${k}"${supported(r) ? '' : ' disabled title="Needs the full app"'}>Load ${runs.length > 1 ? k.toUpperCase() : 'exercise'}</button><span class="mnProg">${mnEsc(r.label)}</span>`).join('')}</div>` : ''}
      <ol>${E.steps.map(s => `<li>${mnHtml(s)}</li>`).join('')}</ol><p><b>Questions</b></p><ol class="qa">${E.qs.map((q, i) => `<li>${mnHtml(q.q)}<span class="ans" id="mnE_${E.id}_${i}" hidden></span></li>`).join('')}</ol>
      <button type="button" data-model="${E.id}"${runs.every(([, r]) => supported(r)) ? '' : ' disabled title="Needs the full app"'}>Show model answers</button> <span class="mnProg" id="mnXP_${E.id}"></span></div>`; })() : '';
    return `<section data-l="${l.id}"><h2 id="mnL_${l.id}">${n} ${mnEsc(l.title)}</h2><p><b>You will learn to:</b></p><ul>${l.learn.map(x => `<li>${mnHtml(x)}</li>`).join('')}</ul>${b}
      ${l.key && l.key.length ? `<div class="key"><b>Key points</b><ul>${l.key.map(x => `<li>${mnHtml(x)}</li>`).join('')}</ul></div>` : ''}${quiz}${ex}</section>`;
  }
  function build() {
    if (M.built) return; M.built = true;
    const shade = document.createElement('div'); shade.id = 'mnShade'; shade.hidden = true; shade.addEventListener('click', close);
    const p = document.createElement('div'); p.id = 'mnPanel'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true'); p.setAttribute('aria-labelledby', 'mnTitle');
    p.innerHTML = `<div class="mnHead"><h2 id="mnTitle">Training manual</h2><button type="button" id="mnToc" aria-expanded="false">Contents</button><button type="button" id="mnRestore" hidden title="Put back the scenario you had before loading an exercise">Restore my scenario</button><span class="sp"></span>
      <span class="mnProg" id="mnPdfProg" role="status"></span><button type="button" id="mnPdf" class="pri" title="The whole manual with an answers appendix, as a PDF file">Download PDF</button><button type="button" id="mnPdfX" title="Every exercise, without answers, for trainees">Exercise sheet (PDF)</button><button type="button" id="mnClose" aria-label="Close the manual">Close</button></div>
      <div class="mnMain"><nav id="mnNav" aria-label="Manual contents"><ol>${MN_PARTS.map(pt => `<li class="pt">${mnEsc(pt.title)}</li>${pt.lessons.map(l => `<li><button type="button" data-go="${l.id}">${lessons.find(x => x.lesson === l).n} ${mnEsc(l.title)}</button></li>`).join('')}`).join('')}<li class="pt"><button type="button" data-go="_app">Appendices</button></li></ol></nav>
      <div id="mnBody"><article><h1>${mnEsc(MN_TITLE)}</h1><p>${mnEsc(MN_SUB)}. Read a lesson, answer <b>Check yourself</b>, then do the exercise in the app: <b>Load</b> sets the scenario up (yours is kept: <b>Restore my scenario</b> puts it back), and <b>Show model answers</b> computes the answers from the same settings. <b>Download PDF</b> makes the whole manual, with the answers in an appendix; <b>Exercise sheet</b> has the exercises only.</p><p class="mnMsg" id="mnMsg" role="status"></p>
      ${MN_PARTS.map(pt => `<h1 id="mnP_${pt.id}" style="margin-top:34px">${mnEsc(pt.title)}</h1><p>${mnHtml(pt.intro)}</p>${pt.lessons.map(l => lessonHtml(lessons.find(x => x.lesson === l))).join('')}`).join('')}
      <h1 id="mnL__app" style="margin-top:34px">Appendices</h1><h2>A · Glossary</h2><table>${MN_GLOSSARY.map(([t, d]) => `<tr><td><b>${mnEsc(t)}</b></td><td>${mnEsc(d)}</td></tr>`).join('')}</table><h2>B · Model limits</h2><ul>${MN_LIMITS.map(x => `<li>${mnHtml(x)}</li>`).join('')}</ul><h2>C · Field checklist</h2><ol>${MN_CHECKLIST.map(x => `<li>${mnHtml(x)}</li>`).join('')}</ol></article></div></div>`;
    document.body.append(shade, p);
    $('mnClose').addEventListener('click', close);
    $('mnToc').addEventListener('click', () => { const on = !p.classList.contains('toc'); p.classList.toggle('toc', on); $('mnToc').setAttribute('aria-expanded', String(on)); });
    $('mnNav').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b) return; go(b.dataset.go); p.classList.remove('toc'); });
    $('mnBody').addEventListener('click', onBody);
    $('mnRestore').addEventListener('click', () => { say(ctx.restore()); syncRestore(); });
    $('mnPdf').addEventListener('click', () => pdf(true)); $('mnPdfX').addEventListener('click', () => pdf(false));
    p.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    setTimeout(drawFigs, 30);
  }
  const say = t => { const el = $('mnMsg'); if (el) { el.textContent = t || ''; } };
  const syncRestore = () => { $('mnRestore').hidden = !ctx.hasBackup(); };
  function defRes() { if (!M.def) M.def = ctx.calc({ label: 'default', patch: {} }); return M.def; }
  function drawFigs() {
    for (const cv of document.querySelectorAll('#mnBody canvas[data-fig]')) {
      if (cv.dataset.done) continue;
      try { const id = cv.dataset.fig; mnDrawFig(id, cv, id === 'tlfom' ? { def: defRes() } : {}); cv.dataset.done = '1'; } catch (e) { console.error(e); }
    }
  }
  function go(id) { const el = id === '_app' ? $('mnL__app') : $('mnL_' + id); if (el) el.scrollIntoView({ block: 'start' }); for (const b of $('mnNav').querySelectorAll('[data-go]')) b.setAttribute('aria-current', String(b.dataset.go === id)); }
  async function compute(ex, prog) {
    if (M.res.has(ex.id)) return M.res.get(ex.id);
    const R = {}, runs = Object.entries(ex.runs || {});
    for (const [k, run] of runs) {
      if (prog) prog(`Computing ${k.toUpperCase()}…`);
      await new Promise(r => setTimeout(r, 0));
      if (run.engage) { const w = ctx.engage({ scenario: run.engage.scenario, seed: run.engage.seed, physics: run.engage.physics, tactics: mnTactics(run.engage.tactics, ctx.starters || []) }); R[k] = w ? mnEngSummary(w) : null; }
      else if (run.batch) { const ws = []; for (let s = 1; s <= run.batch.seeds; s++) { if (prog) prog(`Computing ${k.toUpperCase()}: seed ${s} of ${run.batch.seeds}…`); await new Promise(r => setTimeout(r, 0)); const w = ctx.engage({ scenario: run.batch.scenario, seed: s, physics: run.batch.physics, tactics: mnTactics(run.batch.tactics, ctx.starters || []) }); if (w) ws.push(w); } R[k] = mnBatchSummary(ws); }
      else R[k] = ctx.calc(run);
    }
    M.res.set(ex.id, R);
    return R;
  }
  async function onBody(e) {
    const a = e.target.closest('[data-guide]'); if (a) { e.preventDefault(); close(); ctx.openGuide(a.dataset.guide); return; }
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.showa) { const [l, i] = b.dataset.showa.split('.'), el = $(`mnA_${l}_${i}`); el.hidden = !el.hidden; b.textContent = el.hidden ? 'Answer' : 'Hide'; return; }
    if (b.dataset.load) { const [id, k] = b.dataset.load.split('.'), ex = mnExercises().find(x => x.ex.id === id); if (!ex) return; say(ctx.load(ex.ex.runs[k], `${ex.n} ${ex.ex.title}${Object.keys(ex.ex.runs).length > 1 ? ' ' + k.toUpperCase() : ''}`)); syncRestore(); close(); return; }
    if (b.dataset.model) {
      const x = mnExercises().find(q => q.ex.id === b.dataset.model); if (!x || M.busy) return;
      M.busy = true; b.disabled = true; const pr = $('mnXP_' + x.ex.id);
      try { const R = await compute(x.ex, t => { pr.textContent = t; }); x.ex.qs.forEach((q, i) => { const el = $(`mnE_${x.ex.id}_${i}`); el.textContent = mnAnswer(q, R); el.hidden = false; }); pr.textContent = 'Computed by this version, at Draft resolution.'; }
      catch (err) { pr.textContent = 'Could not compute: ' + err.message; }
      finally { M.busy = false; b.disabled = false; }
    }
  }
  function figBytes() {
    const out = {};
    for (const id of MN_FIGS) { try { const cv = document.createElement('canvas'); if (mnDrawFig(id, cv, id === 'tlfom' ? { def: defRes() } : {})) out[id] = { bytes: pdwJpegBytes(cv.toDataURL('image/jpeg', 0.9)), w: cv.width, h: cv.height }; } catch (e) { console.error(e); } }
    return out;
  }
  async function pdf(answers) {
    if (M.busy) return; M.busy = true; const pr = $('mnPdfProg'); $('mnPdf').disabled = $('mnPdfX').disabled = true;
    try {
      const results = {};
      if (answers) for (const x of mnExercises()) { if (!Object.values(x.ex.runs || {}).every(supported)) continue; results[x.ex.id] = await compute(x.ex, t => { pr.textContent = `Model answers, exercise ${x.n}: ${t}`; }); }
      pr.textContent = 'Drawing figures…'; await new Promise(r => setTimeout(r, 0));
      const figs = answers ? figBytes() : {};
      pr.textContent = 'Writing the PDF…'; await new Promise(r => setTimeout(r, 0));
      const d = new Date(), date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bytes = mnBuildPdf({ answers, results, figs, classification: ctx.classification(), version: ctx.version, date });
      M.lastPdf = { answers, size: bytes.length, pages: null };
      await ctx.save(answers ? `sonar-tda-training-manual-${date}.pdf` : `sonar-tda-exercises-${date}.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf');
      pr.textContent = `PDF ready (${Math.round(bytes.length / 1024)} KB).`;
    } catch (e) { pr.textContent = 'PDF failed: ' + e.message; console.error(e); }
    finally { M.busy = false; $('mnPdf').disabled = $('mnPdfX').disabled = false; }
  }
  function open(at) { build(); M.opener = document.activeElement; $('mnShade').hidden = false; $('mnPanel').hidden = false; syncRestore(); drawFigs(); if (at) go(at); else $('mnClose').focus(); }
  function close() { if (!M.built) return; $('mnShade').hidden = true; $('mnPanel').hidden = true; if (M.opener && M.opener.focus) M.opener.focus(); }
  return { open, close, get isOpen() { return M.built && !$('mnPanel').hidden; }, compute: async id => { const x = mnExercises().find(q => q.ex.id === id); return x ? compute(x.ex) : null; }, pdfBytes: async answers => { const results = {}; if (answers) for (const x of mnExercises()) if (Object.values(x.ex.runs || {}).every(supported)) results[x.ex.id] = await compute(x.ex); return mnBuildPdf({ answers, results, figs: answers ? figBytes() : {}, classification: ctx.classification(), version: ctx.version, date: 'test' }); }, get last() { return M.lastPdf || null; } };
}
