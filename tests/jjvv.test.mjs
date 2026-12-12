import { looksLikeJJVV, splitJJVV, decodeJJVV } from '../src/data/jjvv.js';
import { parseSSP, toNodes } from '../src/data/ssp.js';
import { ciDecode, ciApply, ciSummary } from '../src/ui/castimport.js';
let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' :: ' + (d ?? ''))); if (!c) fails++; };
const A = 'JJVV 27113 0840/ 99351 11512 88822 20000 185 20050 172 20100 150 20200 112 20400 078 20700 058 =';
ok('looksLikeJJVV: yes for a message, no for CSV', looksLikeJJVV(A) && !looksLikeJJVV('depth,temp\n0,15\n10,14'));
{ const r = parseSSP(A); ok('parseSSP routes a JJVV message to the BATHY reader', r.kind === 'profiles' && r.profiles.length === 1 && /BATHY/.test(r.profiles[0].format));
  const p = r.profiles[0]; ok('position: 35.1 N 151.2 E (Qc 1 = NE)', Math.abs(p.lat - 35.1) < 1e-9 && Math.abs(p.lon - 151.2) < 1e-9, [p.lat, p.lon]);
  ok('time: day 27, month 11, 0840 Z', /-11-27 08:40Z/.test(p.time), p.time);
  ok('layout A, 6 levels, temperatures in tenths of a degree', p.layout === 'A' && p.points.length === 6 && p.points[0].T === 18.5 && p.points[5].z === 700 && p.points[5].T === 5.8, JSON.stringify(p.points));
  ok('probe 2, recorder 2 read from 888k1k2', p.probe === 2 && p.recorder === 2);
  ok('sound speed derived with 35 PSU assumed and warned; layout and year assumptions warned', p.points.every(q => q.c > 1450 && q.c < 1550) && p.qc.some(q => /35 PSU/.test(q.text)) && p.qc.filter(q => q.level === 'warn' && /layout A|2020s/.test(q.text)).length === 2); }
{ const q = x => decodeJJVV(splitJJVV(x)[0]);
  ok('Qc quadrants: 3 = SE, 5 = SW, 7 = NW', (m => m.lat < 0 && m.lon > 0)(q('JJVV 01011 1200/ 99200 31000 88822 20000 200 20100 150 =')) && (m => m.lat < 0 && m.lon < 0)(q('JJVV 01011 1200/ 99200 51000 88822 20000 200 20100 150 =')) && (m => m.lat > 0 && m.lon < 0)(q('JJVV 01011 1200/ 99200 71000 88822 20000 200 20100 150 =')));
  ok('layout B: one 6-digit token per level', (m => m.layout === 'B' && m.points.length === 3 && m.points[1].z === 50 && m.points[1].T === 17.2)(q('JJVV 01011 1200/ 99200 11000 88822 000185 050172 100150 =')));
  ok('layout C: 5-digit token, depth index in tens of metres', (m => m.layout === 'C' && m.points.length === 4 && m.points[3].z === 30)(q('JJVV 01011 1200/ 99200 11000 88822 00185 01172 02150 03130 =')));
  ok('negative temperature (500 + tenths)', decodeJJVV(splitJJVV('JJVV 01011 1200/ 99800 11000 88822 20000 505 20100 510 20200 520 =')[0]).points.every(p => p.T < 0));
  ok('forced layout is honoured and reported', decodeJJVV(splitJJVV(A)[0], { layout: 'A' }).qc.some(x => /as requested/.test(x.text)));
  ok('garbage data groups: an error, no points', (m => m.points.length === 0 && m.qc.some(x => x.level === 'error'))(q('JJVV 01011 1200/ 99200 11000 88822 abc =')));
  ok('bad date group is an error', decodeJJVV(splitJJVV('JJVV 99991 1200/ 99200 11000 88822 20000 200 20100 150 =')[0]).qc.some(x => x.level === 'error'));
  ok('no position groups: warned, no lat/lon', (m => m.lat === undefined && m.qc.some(x => /Position groups/.test(x.text)))(decodeJJVV(['01011', '1200/', '88822', '20000', '200', '20100', '150']))); }
{ const two = A + '\nJJVV 28113 0100/ 99352 11513 88822 20000 180 20100 140 20300 090 ='; const r = parseSSP(two); ok('two messages in one text give two casts, second named apart', r.profiles.length === 2 && r.profiles[1].points.length === 3 && r.profiles[0].name !== r.profiles[1].name); }
{ const r = parseSSP('JJVV'); ok('a bare JJVV is an error profile, not a crash', r.kind === 'error' || r.profiles.every(p => p.qc.some(x => x.level === 'error'))); }
{ const d = ciDecode(A); ok('ciDecode: usable cast, summary mentions levels and position', d.ok && /6 levels/.test(ciSummary(d.profile).body) && /35\.1 N/.test(ciSummary(d.profile).head), JSON.stringify(ciSummary(d.profile)));
  const st = { ocean: { mode: 'parametric', nodes: [] }, area: { oceanGrid: { enabled: true }, oceanSource: null } };
  const r = ciApply(st, d.profile, 3000); ok('ciApply: points mode, nodes to the water depth, gridded ocean off, provenance set', r.ok && st.ocean.mode === 'points' && st.ocean.nodes.length >= 3 && st.ocean.nodes[st.ocean.nodes.length - 1].z === 3000 && st.area.oceanGrid.enabled === false && st.area.oceanSource.lat === 35.1 && /JJVV/.test(st.area.oceanSource.file), JSON.stringify(r).slice(0, 200));
  ok('ciApply: notes say the profile was extended below the probe depth', r.notes.some(n => /ends at 700 m/.test(n)), r.notes.join('|'));
  ok('ciDecode: an unreadable text is not ok', !ciDecode('JJVV 01011 1200/ 99200 11000 88822 abc =').ok && !ciDecode('').ok); }

// v91: FM 63 layout D and the check report
{
  const { decodeJJVV: dj, splitJJVV: sj, jjvvReport } = await import('../src/data/jjvv.js');
  const msg = 'JJVV 27116 0840/ 99351 31512 88887 04205 00215 10210 20190 50160 99901 00140 50120 99902 00105 99999 GBTT =';
  const d = dj(sj(msg)[0]);
  ok('layout D chosen when 8888/999hh groups are present', d.layout === 'D');
  ok('999hh sets the hundreds', JSON.stringify(d.points.map(p => p.z)) === '[0,10,20,50,100,150,200]');
  ok('8888k instrument and recorder codes read', d.probe === 42 && d.recorder === 5 && d.k1 === 7);
  ok('section 4 (99999 call sign) not read as data', !d.qc.some(q => /non-numeric/.test(q.text)));
  const r = jjvvReport(msg, { fileName: 'a.txt' });
  ok('shapes report carries no measured values', !JSON.stringify(r.report).includes('215') && !/21\.5/.test(r.text));
  ok('report lists every layout', ['A', 'B', 'C', 'D'].every(L => r.report.msgs[0].layouts[L]));
  const f = jjvvReport(msg, { mode: 'full' });
  ok('full report carries the text and levels', f.report.text.includes('00215') && f.report.msgs[0].points.length === 7);
  ok('non-JJVV text says so', /No JJVV marker/.test(jjvvReport('depth,temp\n0,20').text));
}
if (fails) process.exit(1);
