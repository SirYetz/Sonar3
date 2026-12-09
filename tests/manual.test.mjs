// v76: training manual content, model answers, and the PDF writer.
import { MN_PARTS, MN_GLOSSARY, mnLessons, mnExercises } from '../src/ui/manualcontent.js';
import { mnBuildPdf, mnAnswer, mnHtml, mnEngSummary, mnBatchSummary, mnTactics } from '../src/ui/manual.js';
import { mcBaseState, mcSection, mcMerge, mcOceanPreset, mcZones, MC_KYD } from '../src/sim/manualcalc.js';
import { pdwCreate, pdwWidth, pdwWrap, pdwRuns, pdwText } from '../src/ui/pdfwriter.js';
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { ET_STARTERS } from '../src/sim/engageTactics.js';
import { GD_CHAPTERS } from '../src/ui/guidecontent.js';

let pass = 0, fail = 0;
const ok = (name, c, info = '') => { if (c) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' ' + info); } };
const calc = run => { const s = mcBaseState(); if (run.ocean) mcOceanPreset(s.ocean, run.ocean); mcMerge(s, run.patch || {}); return mcSection(s); };
const engage = spec => { const w = engCreateWorld(spec.scenario, spec.seed, { snapEvery: Infinity, physics: spec.physics || 'fast', tactics: spec.tactics || undefined }); engStep(w, w.scenario.durationS + 1); return w; };

// ---- content ----
const L = mnLessons(), X = mnExercises();
ok('four parts, 20 lessons, 17 exercises', MN_PARTS.length === 4 && L.length === 20 && X.length === 17, `${L.length} ${X.length}`);
ok('lesson and exercise ids are unique', new Set(L.map(x => x.lesson.id)).size === L.length && new Set(X.map(x => x.ex.id)).size === X.length);
ok('every lesson has learning aims, a body and key points', L.every(x => x.lesson.learn.length && x.lesson.body.length && x.lesson.key.length));
ok('Part 1 is the sonar fundamentals with an exercise per lesson', MN_PARTS[0].lessons.length === 8 && MN_PARTS[0].lessons.every(l => l.ex));
const links = new Set(GD_CHAPTERS.flatMap(c => c.sections.map(s => `${c.id}.${s.id}`)));
const glinks = L.flatMap(x => x.lesson.body.filter(b => b.guide).map(b => b.guide));
ok('every guide link points at a real guide section', glinks.length >= 12 && glinks.every(g => links.has(g)), glinks.filter(g => !links.has(g)).join());
const figs = L.flatMap(x => x.lesson.body.filter(b => b.fig).map(b => b.fig));
ok('figures: the five drawn by the manual', ['tlfom', 'pdcurve', 'ssp', 'paths', 'ladder'].every(f => figs.includes(f)));
ok('every exercise question has a model answer; every quiz question an answer', X.every(x => x.ex.qs.every(q => typeof q.a === 'function' || typeof q.a === 'string')) && L.every(x => (x.lesson.quiz || []).every(q => q.a && q.q)));
ok('inline marks to HTML, escaped first', mnHtml('a **b** *c* `d` <e>') === 'a <b>b</b> <i>c</i> <code>d</code> &lt;e&gt;');
ok('glossary sorted and complete', MN_GLOSSARY.length >= 25 && MN_GLOSSARY.every((g, i) => !i || g[0].localeCompare(MN_GLOSSARY[i - 1][0]) > 0));

// ---- model answers (computed from each exercise's own settings) ----
const results = {}, t0 = Date.now();
for (const { ex } of X) {
  const R = {};
  for (const [k, run] of Object.entries(ex.runs || {})) {
    if (run.engage) R[k] = mnEngSummary(engage({ ...run.engage, tactics: mnTactics(run.engage.tactics, ET_STARTERS) }));
    else if (run.batch) { const ws = []; for (let s = 1; s <= run.batch.seeds; s++) ws.push(engage({ scenario: run.batch.scenario, seed: s, physics: run.batch.physics, tactics: mnTactics(run.batch.tactics, ET_STARTERS) })); R[k] = mnBatchSummary(ws); }
    else R[k] = calc(run);
  }
  results[ex.id] = R;
}
const ms = Date.now() - t0;
const ans = id => X.find(x => x.ex.id === id).ex.qs.map(q => mnAnswer(q, results[id]));
ok('every model answer computes, with no errors and no NaN', X.every(x => ans(x.ex.id).every(a => typeof a === 'string' && a.length > 10 && !/NaN|undefined|Could not/.test(a))), `${ms} ms`);
{ const R = results.x14; const a = mcZones(R.a, 1), b = mcZones(R.b, 1);
  ok('1.4: inside the duct the target is heard further than below the layer', a[a.length - 1][1] > b[b.length - 1][1] + 3, JSON.stringify([a, b])); }
ok('1.4: the deep-water run finds a convergence zone beyond 50 kyd', mcZones(results.x14.c, 2).some(([s]) => s > 50), JSON.stringify(mcZones(results.x14.c, 2)));
ok('1.2: a 15 dB quieter target loses exactly 15 dB of FOM and most of its range', Math.abs(results.x12.a.fom1 - results.x12.b.fom1 - 15) < 1e-6 && results.x12.b.row.firstRange1 < 0.5 * results.x12.a.row.firstRange1);
ok('1.3: the winter layer is deeper than the summer layer', results.x13.b.layer > results.x13.a.layer + 50, `${results.x13.a.layer} ${results.x13.b.layer}`);
ok('1.7: switching reverberation off lengthens the active range', results.x17.b.row.firstRange2 > results.x17.a.row.firstRange2);
ok('3.1: the convoy, seed 17, plays to a result with its timeline', results.x31.a.winner && /T\+0:\d\d/.test(results.x31.a.first) && results.x31.a.possubHigh);
ok('3.3: the batch counts every seed', results.x33.a.n === 12 && results.x33.a.blue + results.x33.a.red + results.x33.a.draw === 12 && results.x33.b.n === 12);
ok('answers read naturally (example 1.2)', /^Passive about \d+\.\d dB, active about \d+\.\d dB/.test(ans('x12')[0]), ans('x12')[0]);

// ---- PDF writer ----
ok('text: unknown characters spelled out', pdwText('a → b ≥ c') === 'a -> b >= c');
ok('widths: Helvetica metrics (space 278, M 833, bold W 944)', Math.abs(pdwWidth(' ', 'R', 1000) - 278) < 1e-9 && Math.abs(pdwWidth('M', 'R', 1000) - 833) < 1e-9 && Math.abs(pdwWidth('W', 'B', 1000) - 944) < 1e-9);
ok('wrap: no line wider than asked, all words kept', (() => { const s = 'the quick brown fox jumps over the lazy dog '.repeat(12), Ls = pdwWrap(pdwRuns(s), 200, 10); return Ls.every(l => l[l.length - 1].x + pdwWidth(l[l.length - 1].t, 'R', 10) <= 200.01) && Ls.map(l => l.map(r => r.t).join('')).join(' ').split(/\s+/).filter(Boolean).length === 108; })());
const checkPdf = (u8, label) => {
  const s = Buffer.from(u8).toString('latin1'), x = s.lastIndexOf('startxref'), off = +s.slice(x + 10).trim().split(/\s/)[0];
  const xr = s.slice(off), n = +xr.match(/xref\n0 (\d+)/)[1], offs = [...xr.matchAll(/(\d{10}) 00000 n /g)].map(m => +m[1]);
  const good = offs.length === n - 1 && offs.every((o, i) => s.startsWith(`${i + 1} 0 obj`, o));
  ok(`${label}: header, cross-reference offsets and trailer are valid`, s.startsWith('%PDF-1.4') && s.trimEnd().endsWith('%%EOF') && good, `${offs.length} objects`);
  return s;
};
const pdf = mnBuildPdf({ answers: true, results, figs: {}, classification: 'Unclassified', version: 'v76', date: '2026-12-09' });
const S = checkPdf(pdf, 'manual PDF');
const pages = (S.match(/\/Type \/Page /g) || []).length;
ok('manual PDF: dozens of pages, bookmarks, linked contents, classification on every page', pages >= 20 && /\/Outlines \d+ 0 R/.test(S) && (S.match(/\/Subtype \/Link/g) || []).length >= 20 && (S.match(/\(UNCLASSIFIED\) Tj/g) || []).length === 2 * pages, `${pages} pages`);
ok('manual PDF: no red ink (no fill or stroke colour with red well above green and blue)', ![...S.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) (rg|RG)/g)].some(m => +m[1] > 0.6 && +m[2] < 0.4 && +m[3] < 0.4));
ok('manual PDF: the answers appendix carries computed answers', S.includes('Appendix D') && S.includes(ans('x12')[0].slice(0, 12)));
const sheet = mnBuildPdf({ answers: false, results: {}, figs: {}, classification: '', version: 'v76', date: '2026-12-09' });
const S2 = checkPdf(sheet, 'exercise sheet');
ok('exercise sheet: every exercise, no answers', X.every(x => S2.includes(`Exercise ${x.n}`)) && !S2.includes('Appendix D') && !S2.includes(ans('x12')[0].slice(0, 12)));
{ const W = pdwCreate({}); W.addPage(); W.heading('Big table', 1); W.table(['a', 'b'], Array.from({ length: 120 }, (_, i) => [`row ${i}`, 'x']), [0.5, 0.5]); const u = W.finish(), s = Buffer.from(u).toString('latin1');
  ok('a long table runs over pages with its header repeated', (s.match(/\/Type \/Page /g) || []).length >= 3 && (s.match(/\(a\) Tj/g) || []).length >= 3); }
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
