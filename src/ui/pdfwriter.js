// A small PDF 1.4 writer (v76) for the training manual: pure JavaScript, no DOM, no network, so it works offline in the artifact, in the standalone
// file on a locked-down laptop, and in Node tests. Prefix pdw.
// What it does: A4 pages; the 14 standard fonts' Helvetica family and Courier (WinAnsi encoding, widths from the Adobe metrics, so nothing is
// embedded); word-wrapped paragraphs with **bold**, *italic* and `code` runs; headings that never sit alone at a page foot; lists; shaded callouts
// that may run over a page break; tables with the header repeated on each page; JPEG figures (from a canvas, passed as bytes); lines and boxes;
// internal links and named destinations; a two-level bookmark outline; page furniture (classification line top and bottom, footer, page numbers)
// drawn once the page count is known. No colour that vanishes under red light is used unless the caller asks for it.
const PDW_W = 595.28, PDW_H = 841.89;
// Widths (1/1000 em) of chars 32-126: Helvetica, Helvetica-Bold (Oblique faces share their upright widths; Courier is 600 throughout)
const PDW_HV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const PDW_HB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
// WinAnsi code and width (regular, bold) of the non-ASCII characters the manual uses; anything else is spelled out (PDW_SUBST) or becomes '?'
const PDW_WIN = { '°': [0xB0, 400, 400], '–': [0x96, 556, 556], '—': [0x97, 1000, 1000], '‘': [0x91, 222, 278], '’': [0x92, 222, 278], '“': [0x93, 333, 500], '”': [0x94, 333, 500], '•': [0x95, 350, 350], '×': [0xD7, 584, 584], '±': [0xB1, 584, 584], '·': [0xB7, 278, 278], '…': [0x85, 1000, 1000], 'µ': [0xB5, 556, 611], '²': [0xB2, 333, 333], '³': [0xB3, 333, 333], 'é': [0xE9, 556, 556], '½': [0xBD, 834, 834], '¼': [0xBC, 834, 834], '÷': [0xF7, 584, 584], '¹': [0xB9, 333, 333], ' ': [0xA0, 278, 278] };
const PDW_SUBST = { '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '≈': '~', '≠': '!=', '√': 'sqrt', 'Δ': 'delta ', 'σ': 'sigma', 'π': 'pi', 'λ': 'lambda', '∞': 'infinity', '−': '-', '✓': 'Yes', '✗': 'No', '⚠': '!', '▸': '>', '›': '>', '‹': '<', '↑': '^', '↓': 'v', ' ': ' ', ' ': ' ' };
export const PDW_FONTS = { R: 'Helvetica', B: 'Helvetica-Bold', I: 'Helvetica-Oblique', C: 'Courier', BI: 'Helvetica-BoldOblique' };
const PDW_FID = { R: 'F1', B: 'F2', I: 'F3', C: 'F4', BI: 'F5' };

/** Plain text the PDF fonts can draw (unknown characters spelled out or replaced). */
export function pdwText(s) { let o = ''; for (const ch of String(s)) o += PDW_SUBST[ch] !== undefined ? PDW_SUBST[ch] : ch; return o; }
/** Width of a string in points. */
export function pdwWidth(s, font = 'R', size = 10) {
  if (font === 'C') return [...pdwText(s)].length * 0.6 * size;
  const T = font === 'B' || font === 'BI' ? PDW_HB : PDW_HV, bold = font === 'B' || font === 'BI';
  let w = 0;
  for (const ch of pdwText(s)) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? T[c - 32] : PDW_WIN[ch] ? PDW_WIN[ch][bold ? 2 : 1] : 556; }
  return w * size / 1000;
}
// latin-1 bytes for a PDF string literal (WinAnsi), escaped
function pdwLit(s) {
  let o = '';
  for (const ch of pdwText(s)) {
    let c = ch.charCodeAt(0);
    if (c > 126 || c < 32) c = PDW_WIN[ch] ? PDW_WIN[ch][0] : 63;
    const x = String.fromCharCode(c);
    o += x === '\\' || x === '(' || x === ')' ? '\\' + x : x;
  }
  return '(' + o + ')';
}
// a PDF text string in UTF-16BE (outline titles, document info)
function pdwUtf16(s) { let h = 'FEFF'; for (const ch of String(s)) { const c = ch.codePointAt(0); if (c > 0xFFFF) { const v = c - 0x10000; h += (0xD800 + (v >> 10)).toString(16).padStart(4, '0') + (0xDC00 + (v & 0x3FF)).toString(16).padStart(4, '0'); } else h += c.toString(16).padStart(4, '0'); } return '<' + h.toUpperCase() + '>'; }
const pdwN = v => (Math.round(v * 100) / 100).toString();
const pdwRGB = hex => { const h = String(hex || '#000000').replace('#', ''); const v = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255); return v.map(x => pdwN(Number.isFinite(x) ? x : 0)).join(' '); };

/**
 * Parse inline markup into runs: **bold**, *italic*, ***bold italic***, `code`. Returns [{ t, f }] with f in R, B, I, BI, C.
 */
export function pdwRuns(s, base = 'R') {
  const out = [], re = /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0, m;
  const str = String(s);
  while ((m = re.exec(str))) {
    if (m.index > last) out.push({ t: str.slice(last, m.index), f: base });
    const x = m[0];
    if (x.startsWith('***')) out.push({ t: x.slice(3, -3), f: 'BI' });
    else if (x.startsWith('**')) out.push({ t: x.slice(2, -2), f: base === 'I' ? 'BI' : 'B' });
    else if (x.startsWith('`')) out.push({ t: x.slice(1, -1), f: 'C' });
    else out.push({ t: x.slice(1, -1), f: base === 'B' ? 'BI' : 'I' });
    last = m.index + x.length;
  }
  if (last < str.length) out.push({ t: str.slice(last), f: base });
  return out;
}
/** Break runs into lines no wider than w (points). Returns [[{ t, f, x }]] with x the run's offset in the line. */
export function pdwWrap(runs, w, size) {
  const words = [];
  for (const r of runs) {
    const parts = r.t.split(/(\s+)/);
    for (const p of parts) { if (!p) continue; if (/^\s+$/.test(p)) { if (words.length) words[words.length - 1].sp = true; continue; } words.push({ t: p, f: r.f, sp: false }); }
  }
  const lines = []; let line = [], x = 0, prevSp = false;
  const sw = f => pdwWidth(' ', f, size);
  for (const wd of words) {
    const ww = pdwWidth(wd.t, wd.f, size), gap = line.length && prevSp ? sw(wd.f) : 0;
    if (line.length && x + gap + ww > w + 0.01) { lines.push(line); line = []; x = 0; }
    const g = line.length && prevSp ? sw(wd.f) : 0;
    // a word longer than the line is cut where it must be
    if (!line.length && ww > w) { let cut = ''; for (const ch of wd.t) { if (pdwWidth(cut + ch, wd.f, size) > w) { lines.push([{ t: cut, f: wd.f, x: 0 }]); cut = ''; } cut += ch; } line = [{ t: cut, f: wd.f, x: 0 }]; x = pdwWidth(cut, wd.f, size); prevSp = wd.sp; continue; }
    const lastRun = line[line.length - 1];
    if (lastRun && lastRun.f === wd.f) { lastRun.t += (prevSp ? ' ' : '') + wd.t; }
    else line.push({ t: (g && lastRun ? ' ' : '') + wd.t, f: wd.f, x: x });
    x += g + ww; prevSp = wd.sp;
  }
  if (line.length) lines.push(line);
  // recompute offsets exactly (merged runs)
  for (const L of lines) { let xx = 0; for (const r of L) { r.x = xx; xx += pdwWidth(r.t, r.f, size); } }
  return lines;
}

/**
 * Create a document. o: { title, author, subject, margin: { l, r, t, b } (points), furniture(pageIndex, pageCount) -> { top, bottom, footerL, footerR } }.
 * Returns the writer (methods below). Units are points from the top-left of the page (converted on output).
 */
export function pdwCreate(o = {}) {
  const M = { l: 56, r: 56, t: 70, b: 66, ...(o.margin || {}) };
  const W = { pages: [], cur: -1, y: 0, dests: {}, outline: [], images: [], links: [], W: PDW_W, H: PDW_H, M, contentW: PDW_W - M.l - M.r };
  const P = () => W.pages[W.cur];
  const op = s => P().ops.push(s);
  W.addPage = () => { W.pages.push({ ops: [], annots: [] }); W.cur = W.pages.length - 1; W.y = M.t; return W.cur; };
  W.bottom = () => PDW_H - M.b;
  W.ensure = h => { if (W.cur < 0 || W.y + h > W.bottom() + 0.01) W.addPage(); };
  W.room = () => W.bottom() - W.y;
  W.space = h => { W.y += h; };
  W.onPage = (i, fn) => { const c = W.cur, y = W.y; W.cur = i; fn(); W.cur = c; W.y = y; };
  // ---- drawing primitives (y from the top) ----
  W.textAt = (x, y, s, font = 'R', size = 10, color = '#000000') => { op(`BT ${pdwRGB(color)} rg /${PDW_FID[font]} ${pdwN(size)} Tf 1 0 0 1 ${pdwN(x)} ${pdwN(PDW_H - y)} Tm ${pdwLit(s)} Tj ET`); };
  W.line = (x1, y1, x2, y2, width = 0.5, color = '#000000', dash = null) => { op(`q ${pdwRGB(color)} RG ${pdwN(width)} w ${dash ? `[${dash.join(' ')}] 0 d ` : ''}${pdwN(x1)} ${pdwN(PDW_H - y1)} m ${pdwN(x2)} ${pdwN(PDW_H - y2)} l S Q`); };
  W.rect = (x, y, w, h, { fill = null, stroke = null, width = 0.5 } = {}) => { if (!fill && !stroke) return; op(`q ${fill ? pdwRGB(fill) + ' rg ' : ''}${stroke ? pdwRGB(stroke) + ' RG ' + pdwN(width) + ' w ' : ''}${pdwN(x)} ${pdwN(PDW_H - y - h)} ${pdwN(w)} ${pdwN(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q`); };
  W.polyline = (pts, width = 1, color = '#000000', dash = null) => { if (pts.length < 2) return; op(`q ${pdwRGB(color)} RG ${pdwN(width)} w 1 J 1 j ${dash ? `[${dash.join(' ')}] 0 d ` : ''}${pts.map((p, i) => `${pdwN(p[0])} ${pdwN(PDW_H - p[1])} ${i ? 'l' : 'm'}`).join(' ')} S Q`); };
  W.dest = id => { W.dests[id] = { page: W.cur, y: W.y }; };
  W.link = (x, y, w, h, dest) => { P().annots.push({ x, y, w, h, dest }); };
  W.addOutline = (title, dest, level = 0) => { W.outline.push({ title, dest, level }); };
  // ---- flowing content ----
  /** A paragraph of marked-up text. opt: { size, font, lead (line height factor), indent, after, color, bar (colour of a left bar), shade (fill), align: 'left'|'center' } */
  W.para = (s, opt = {}) => {
    const size = opt.size || 10, lead = (opt.lead || 1.38) * size, ind = opt.indent || 0, padX = opt.shade ? 6 : 0, w = W.contentW - ind - 2 * padX - (opt.bar ? 8 : 0);
    const lines = pdwWrap(pdwRuns(s, opt.font || 'R'), w, size);
    const x0 = M.l + ind + padX + (opt.bar ? 8 : 0);
    lines.forEach((L, i) => {
      W.ensure(lead + (i === 0 && opt.keepNext ? opt.keepNext : 0));
      const sx = opt.shadeX ?? M.l + ind, top = W.y - (i === 0 && !opt.tight ? 4 : 0), hh = lead + (i === 0 && !opt.tight ? 4 : 0) + (i === lines.length - 1 && !opt.tight ? 4 : 0);
      if (opt.shade) W.rect(sx, top, W.contentW - (sx - M.l), hh, { fill: opt.shade });
      if (opt.bar) W.rect(sx, top, 2.2, hh, { fill: opt.bar });
      if (i === 0 && opt.mark) W.textAt(opt.mark.x, W.y + size * 0.95, opt.mark.t, opt.mark.f || 'R', size, opt.color || '#000000');
      const lw = L.length ? L[L.length - 1].x + pdwWidth(L[L.length - 1].t, L[L.length - 1].f, size) : 0, dx = opt.align === 'center' ? (w - lw) / 2 : 0;
      const base = W.y + size * 0.95;
      for (const r of L) if (r.t) W.textAt(x0 + dx + r.x, base, r.t, r.f, size, opt.color || '#000000');
      W.y += lead;
    });
    W.y += opt.after === undefined ? size * 0.55 : opt.after;
    return lines.length;
  };
  /** A heading; level 1-3. Kept with at least `keep` points of what follows. Records a destination and (opt.outline) a bookmark. */
  W.heading = (s, level = 1, opt = {}) => {
    const size = level === 1 ? 20 : level === 2 ? 14.5 : 11.5, keep = opt.keep ?? 60;
    if (opt.newPage) W.addPage(); else { W.space(level === 1 ? 6 : level === 2 ? 8 : 4); W.ensure(size * 1.6 + keep); }
    if (opt.id) W.dest(opt.id);
    if (opt.outline !== undefined && opt.id) W.addOutline(opt.outlineTitle || s, opt.id, opt.outline);
    W.para(s, { size, font: 'B', lead: 1.22, after: level === 1 ? 10 : 5, color: opt.color || '#000000' });
    if (level === 1) { W.line(M.l, W.y - 6, M.l + W.contentW, W.y - 6, 0.8, '#000000'); W.space(4); }
  };
  /** A bulleted or numbered list. */
  W.list = (items, ordered = false, opt = {}) => {
    const size = opt.size || 10;
    items.forEach((it, i) => {
      const mark = ordered ? `${i + 1}.` : '•';
      W.ensure(size * 1.4);
      const mk = { t: mark, f: ordered ? 'R' : 'B', x: M.l + (opt.indent || 0) + (opt.bar ? 10 : 4) };
      /* the mark is drawn by the paragraph after its shading, so a shaded list keeps its bullets inside the box */
      W.para(it, { size, indent: (opt.indent || 0) + 18 + (opt.bar ? 4 : 0), after: opt.shade ? 0 : 2.5, color: opt.color, shade: opt.shade, bar: opt.bar, shadeX: opt.shade || opt.bar ? M.l + (opt.indent || 0) : undefined, tight: !!opt.shade, mark: mk });
      if (opt.shade && i < items.length - 1) { W.rect(M.l + (opt.indent || 0), W.y, W.contentW - (opt.indent || 0), 2.5, { fill: opt.shade }); if (opt.bar) W.rect(M.l + (opt.indent || 0), W.y, 2.2, 2.5, { fill: opt.bar }); W.space(2.5); }
    });
    W.space(opt.shade ? size * 0.8 : size * 0.4);
  };
  /** A table. head: [text], rows: [[text]], widths: fractions or points (sum <= content width). opt: { size, zebra } */
  W.table = (head, rows, widths, opt = {}) => {
    const size = opt.size || 9, pad = 4, lead = 1.3 * size, tw = W.contentW;
    let wsum = widths.reduce((a, b) => a + b, 0); const ws = widths.map(v => (wsum <= 1.0001 ? v * tw : v * tw / wsum));
    const rowH = cells => Math.max(...cells.map((c, k) => pdwWrap(pdwRuns(c), ws[k] - 2 * pad, size).length)) * lead + 2 * pad;
    const drawRow = (cells, bold, shade) => {
      const h = rowH(cells); let x = M.l;
      if (shade) W.rect(M.l, W.y, tw, h, { fill: shade });
      cells.forEach((c, k) => {
        const L = pdwWrap(pdwRuns(c, bold ? 'B' : 'R'), ws[k] - 2 * pad, size);
        L.forEach((ln, j) => { for (const r of ln) if (r.t) W.textAt(x + pad + r.x, W.y + pad + j * lead + size * 0.95, r.t, r.f, size); });
        x += ws[k];
      });
      W.line(M.l, W.y + h, M.l + tw, W.y + h, 0.4, '#808080');
      W.y += h;
    };
    const header = () => { W.line(M.l, W.y, M.l + tw, W.y, 0.8); drawRow(head, true, '#e8e8e8'); };
    W.ensure(rowH(head) + (rows[0] ? rowH(rows[0]) : 0)); header();
    rows.forEach((r, i) => { const h = rowH(r); if (W.y + h > W.bottom()) { W.addPage(); header(); } drawRow(r, false, opt.zebra && i % 2 ? '#f5f5f5' : null); });
    W.space(size);
  };
  /** A JPEG figure: bytes (Uint8Array), pixel size, width in points (default the column), caption below. */
  W.image = (bytes, pw, ph, opt = {}) => {
    const w = Math.min(opt.width || W.contentW, W.contentW), h = w * ph / pw, capH = opt.caption ? 30 : 0;
    W.ensure(h + capH + 6);
    const id = W.images.length + 1; W.images.push({ id, bytes, pw, ph });
    const x = M.l + (W.contentW - w) / 2;
    op(`q ${pdwN(w)} 0 0 ${pdwN(h)} ${pdwN(x)} ${pdwN(PDW_H - W.y - h)} cm /Im${id} Do Q`);
    W.rect(x, W.y, w, h, { stroke: '#a0a0a0', width: 0.4 });
    W.y += h + 4;
    if (opt.caption) W.para(opt.caption, { size: 8.5, font: 'I', after: 8, color: '#333333' });
  };
  W.rule = () => { W.ensure(8); W.line(M.l, W.y + 3, M.l + W.contentW, W.y + 3, 0.4, '#808080'); W.space(8); };

  /** Finish: draw the page furniture and return the file as a Uint8Array. */
  W.finish = () => {
    const N = W.pages.length;
    for (let i = 0; i < N; i++) {
      const F = o.furniture ? o.furniture(i, N) : null; if (!F) continue;
      W.onPage(i, () => {
        const bar = (text, y) => { const tw = pdwWidth(text, 'B', 8.5) + 16; W.rect((PDW_W - tw) / 2, y, tw, 13, { stroke: '#000000', width: 0.6 }); W.textAt((PDW_W - tw) / 2 + 8, y + 9.6, text, 'B', 8.5); };
        if (F.top) bar(F.top, 18);
        if (F.bottom) bar(F.bottom, PDW_H - 31);
        if (F.footerL) W.textAt(M.l, PDW_H - 44, F.footerL, 'R', 8, '#333333');
        if (F.footerR) W.textAt(PDW_W - M.r - pdwWidth(F.footerR, 'R', 8), PDW_H - 44, F.footerR, 'R', 8, '#333333');
        if (F.top || F.footerL) W.line(M.l, PDW_H - 52, PDW_W - M.r, PDW_H - 52, 0.3, '#909090');
      });
    }
    // object numbers: 1 catalog, 2 pages, 3-7 fonts, 8 info, then pages / contents / images / outlines
    const objs = [];
    const add = body => { objs.push(body); return objs.length; };
    const cat = add(null), pagesRef = add(null);
    const fonts = Object.keys(PDW_FID).map(k => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${PDW_FONTS[k]}${k === 'C' ? '' : ' /Encoding /WinAnsiEncoding'} >>`));
    const info = add(`<< /Title ${pdwUtf16(o.title || 'Document')} /Author ${pdwUtf16(o.author || '')} /Subject ${pdwUtf16(o.subject || '')} /Creator ${pdwUtf16('Sonar TDA')} /Producer ${pdwUtf16('Sonar TDA pdfwriter')} >>`);
    const imgRefs = W.images.map(im => add({ stream: im.bytes, dict: `<< /Type /XObject /Subtype /Image /Width ${im.pw} /Height ${im.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>` }));
    const pageRefs = W.pages.map(() => add(null));
    const destArr = id => { const d = W.dests[id]; return d ? `[${pageRefs[d.page]} 0 R /XYZ 0 ${pdwN(PDW_H - d.y + 8)} 0]` : null; };
    const fontRes = `/Font << ${Object.keys(PDW_FID).map((k, i) => `/${PDW_FID[k]} ${fonts[i]} 0 R`).join(' ')} >>`;
    const xRes = imgRefs.length ? ` /XObject << ${imgRefs.map((r, i) => `/Im${i + 1} ${r} 0 R`).join(' ')} >>` : '';
    W.pages.forEach((pg, i) => {
      const content = pg.ops.join('\n');
      const cref = add({ stream: content, dict: `<< /Length ${content.length} >>` });
      const annots = pg.annots.map(a => { const d = destArr(a.dest); return d ? add(`<< /Type /Annot /Subtype /Link /Rect [${pdwN(a.x)} ${pdwN(PDW_H - a.y - a.h)} ${pdwN(a.x + a.w)} ${pdwN(PDW_H - a.y)}] /Border [0 0 0] /Dest ${d} >>`) : null; }).filter(Boolean);
      objs[pageRefs[i] - 1] = `<< /Type /Page /Parent ${pagesRef} 0 R /MediaBox [0 0 ${pdwN(PDW_W)} ${pdwN(PDW_H)}] /Resources << ${fontRes}${xRes} >> /Contents ${cref} 0 R${annots.length ? ` /Annots [${annots.map(r => r + ' 0 R').join(' ')}]` : ''} >>`;
    });
    // outline: a tree from levels (0 = top)
    let outlineRef = null;
    const items = W.outline.filter(x => W.dests[x.dest]);
    if (items.length) {
      outlineRef = add(null);
      const refs = items.map(() => add(null)), parent = [], kids = new Map();
      items.forEach((it, i) => { let p = null; for (let j = i - 1; j >= 0; j--) if (items[j].level < it.level) { p = j; break; } parent[i] = p; const k = p === null ? -1 : p; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(i); });
      const count = k => (kids.get(k) || []).reduce((a, c) => a + 1 + count(c), 0);
      items.forEach((it, i) => {
        const sib = kids.get(parent[i] === null ? -1 : parent[i]), at = sib.indexOf(i), ch = kids.get(i) || [];
        objs[refs[i] - 1] = `<< /Title ${pdwUtf16(it.title)} /Parent ${parent[i] === null ? outlineRef : refs[parent[i]]} 0 R${at > 0 ? ` /Prev ${refs[sib[at - 1]]} 0 R` : ''}${at < sib.length - 1 ? ` /Next ${refs[sib[at + 1]]} 0 R` : ''}${ch.length ? ` /First ${refs[ch[0]]} 0 R /Last ${refs[ch[ch.length - 1]]} 0 R /Count -${count(i)}` : ''} /Dest ${destArr(it.dest)} >>`;
      });
      const top = kids.get(-1) || [];
      objs[outlineRef - 1] = `<< /Type /Outlines /First ${refs[top[0]]} 0 R /Last ${refs[top[top.length - 1]]} 0 R /Count ${top.length} >>`;
    }
    objs[pagesRef - 1] = `<< /Type /Pages /Kids [${pageRefs.map(r => r + ' 0 R').join(' ')}] /Count ${pageRefs.length} >>`;
    objs[cat - 1] = `<< /Type /Catalog /Pages ${pagesRef} 0 R${outlineRef ? ` /Outlines ${outlineRef} 0 R /PageMode /UseOutlines` : ''} >>`;
    // serialise: latin-1 for everything but image streams
    const chunks = [], offs = []; let len = 0;
    const put = u8 => { chunks.push(u8); len += u8.length; };
    const lat = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff; return u; };
    put(lat('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
    objs.forEach((b, i) => {
      offs.push(len);
      if (b && typeof b === 'object') { put(lat(`${i + 1} 0 obj\n${b.dict}\nstream\n`)); put(typeof b.stream === 'string' ? lat(b.stream) : b.stream); put(lat('\nendstream\nendobj\n')); }
      else put(lat(`${i + 1} 0 obj\n${b}\nendobj\n`));
    });
    const xref = len;
    put(lat(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    const out = new Uint8Array(len); let k = 0; for (const c of chunks) { out.set(c, k); k += c.length; }
    return out;
  };
  return W;
}
/** Bytes of a JPEG data URL (canvas.toDataURL('image/jpeg')). */
export function pdwJpegBytes(dataUrl) {
  const b64 = String(dataUrl).split(',')[1] || '';
  if (typeof atob === 'function') { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  return new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
}
