// Field log (ui/fieldlog.js, v68): clean, ids, summary, CSV round trip (kyd), merge, HTML table (light, no red).
import { flClean, flCleanList, flNextId, flSummary, flToCsv, flFromCsv, flMerge, flToHtml, FL_MAX } from '../src/ui/fieldlog.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const KY = 914.4;
const e1 = { id: 'fl1', t: '2026-12-01T09:00:00Z', dtg: '010900Z DEC 26', place: 'Area "B", north', ssp: 'XBT 0845', sonar: 'Hull sonar (MF)', zs: 6, zt: 150, f: 3500, quality: 'standard', thr: 50,
  pred: { f1: 4.9 * KY, m1: 12 * KY, f2: 2.1 * KY, m2: 3 * KY, lo1: 3.8 * KY, hi1: 6.2 * KY, lo2: null, hi2: null }, obs: { r1: 5.5 * KY, r2: null }, outcome: 'detected', note: 'held for 20 min, then lost' };
const e2 = { ...e1, id: 'fl2', t: '2026-12-01T10:00:00Z', pred: { ...e1.pred, f1: 6 * KY, f2: 3 * KY }, obs: { r1: 5 * KY, r2: 2.5 * KY }, outcome: 'lost', note: '' };
const c = flClean({ ...e1, zs: -5, thr: 300, outcome: 'maybe', junk: 1, note: 'x\ny' });
ok('clean: clamps, drops unknown fields and outcomes, flattens line breaks', c.zs === 0 && c.thr === 99 && c.outcome === '' && !('junk' in c) && c.note === 'x y' && c.obs.r2 === null);
ok('clean list: junk dropped, ids given, capped', flCleanList([null, 3, { t: 'a' }, e1]).length === 2 && flCleanList([{ t: 'a' }])[0].id === 'fl1' && flCleanList(Array(FL_MAX + 5).fill(e1)).length === FL_MAX);
ok('next id after the highest', flNextId([e1, { ...e1, id: 'fl7' }]) === 'fl8' && flNextId([]) === 'fl1');
const s = flSummary(flCleanList([e1, e2]));
ok('summary: observed minus predicted per way (mean, count)', s.n1 === 2 && Math.abs(s.d1 / KY - ((5.5 - 4.9) + (5 - 6)) / 2) < 1e-9 && s.n2 === 1 && Math.abs(s.d2 / KY + 0.5) < 1e-9);
const csv = flToCsv(flCleanList([e1, e2]));
ok('CSV: header plus one row per entry, ranges in kyd with two decimals, quotes where needed', csv.split('\n')[0].startsWith('id,logged (UTC),DTG') && /,4\.90,3\.80,6\.20,12\.00,/.test(csv) && csv.includes('"Area ""B"", north"') && csv.trim().split('\n').length === 3);
const back = flFromCsv(csv);
ok('CSV round trip: same entries (ranges to 0.01 kyd)', back.list.length === 2 && !back.warnings.length && back.list[0].place === 'Area "B", north' && Math.abs(back.list[0].pred.f1 - 4.9 * KY) < 0.01 * KY && back.list[1].obs.r2 !== null && back.list[0].obs.r2 === null && back.list[0].outcome === 'detected' && back.list[0].zt === 150);
ok('CSV: reordered columns and CRLF read by header name', flFromCsv('note,predicted 1-way kyd,id\r\nhello,3.5,fl3\r\n').list[0].pred.f1 === 3.5 * KY);
ok('CSV: a foreign file is refused with a reason; classification comment lines are skipped', flFromCsv('a,b\n1,2').warnings[0].includes('Not a field-log CSV') && flFromCsv('# SECRET\n' + csv + '# SECRET\n').list.length === 2);
const m = flMerge(flCleanList([e1]), [flClean({ ...e1, note: 'edited' }), flClean({ ...e1, t: '2026-12-02T00:00:00Z' })]);
ok('merge: the same entry (id + time) replaces; another machine\'s fl1 is appended with a new id', m.length === 2 && m[0].note === 'edited' && m[1].id === 'fl2');
const h = flToHtml(flCleanList([e1, e2]), 'Trial <1>');
ok('HTML table: escaped, light (black on white), no red ink, summary in kyd', h.includes('Trial &lt;1&gt;') && /color:#000;background:#fff/.test(h) && !/#(f00|ff0000|c00|e00)/i.test(h) && /1-way \+?−?-?0\.2 kyd over 2/.test(h) && h.includes('4.9 (3.8–6.2)'), h.match(/Observed minus predicted[^<]*/)[0]);
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
