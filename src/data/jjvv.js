// WMO BATHY (FM 63, "JJVV") bathythermograph message reader. Pure, no DOM, imports nothing (ssp.js calls it and finishes the profile).
// UNVERIFIED against real messages: written from the published code form as remembered (see docs/JJVV.md), tested on synthetic messages only.
// Assumed layout of one message (groups separated by spaces, messages ended by '='):
//   JJVV YYMMJ GGgg/ 99LaLaLa QcLoLoLoLo 888k1k2 <depth/temperature data groups>
//   YYMMJ  day, month, units digit of the year (decade assumed 2020s);  GGgg/  hour and minute UTC
//   99LaLaLa  latitude in tenths of a degree;  Qc 1 NE, 3 SE, 5 SW, 7 NW;  LoLoLoLo longitude in tenths of a degree
//   888k1k2   section 2 marker with probe type k1 and recorder type k2 (kept as information only)
// The depth/temperature groups are the least certain part, so three layouts are tried and the one that gives the most plausible profile is used
// (opts.layout = 'A' | 'B' | 'C' forces one; the result says which was used):
//   A  two tokens per level: depth token (metres; a 5-digit token starting with 2 is the indicator + 4-digit depth) then a 3-digit temperature token
//   B  one 6-digit token per level: zzz TTT (3-digit depth in metres, 3-digit temperature)
//   C  one 5-digit token per level: zz TTT (2-digit depth index, depth = index * 10 m: 00 is the surface; 3-digit temperature)
//   D  (v91, FM 63 as recalled more carefully) one 5-digit token per level zz TTT, zz = metres within the current hundred; a 999hh group sets the
//      hundreds (99901: the following levels are 100-199 m); section 2 starts 8888k with a 5-digit instrument/recorder group after it. Preferred when
//      8888 or 999hh groups are present (it is the only layout that reads them).
// Temperature TTT is tenths of a degree C; a value of 500 or more means negative (500 + |tenths|); a 4-digit temperature token has a sign digit first
// (0 positive, 1 negative). All of that is assumption: the result carries warnings saying so.
const TLIM = [-2.5, 40], BAD = (v) => !Number.isFinite(v);
export const JJVV_LAYOUTS = ['A', 'B', 'C', 'D'];

export function looksLikeJJVV(text) { return /(^|[\s=])JJVV(\s|$)/.test(String(text).slice(0, 4000)); }

function decodeTemp(tok) {
  if (!/^\d{3,4}$/.test(tok)) return NaN;
  if (tok.length === 4) { const neg = tok[0] === '1', v = +tok.slice(1) / 10; return neg ? -v : v; }
  const v = +tok;
  return v >= 500 ? -(v - 500) / 10 : v / 10;
}
function layoutA(toks) {
  const pts = []; let bad = 0;
  for (let i = 0; i + 1 < toks.length; i += 2) {
    let d = toks[i]; if (!/^\d{4,5}$/.test(d)) { bad++; continue; }
    if (d.length === 5) { if (d[0] !== '2') { bad++; continue; } d = d.slice(1); }
    const z = +d, T = decodeTemp(toks[i + 1]);
    if (BAD(T)) { bad++; continue; } pts.push({ z, T });
  }
  return { pts, bad };
}
function layoutB(toks) {
  const pts = []; let bad = 0;
  for (const t of toks) { if (!/^\d{6}$/.test(t)) { bad++; continue; } const T = decodeTemp(t.slice(3)); if (BAD(T)) { bad++; continue; } pts.push({ z: +t.slice(0, 3), T }); }
  return { pts, bad };
}
function layoutC(toks) {
  const pts = []; let bad = 0;
  for (const t of toks) { if (!/^\d{5}$/.test(t)) { bad++; continue; } const T = decodeTemp(t.slice(2)); if (BAD(T)) { bad++; continue; } pts.push({ z: +t.slice(0, 2) * 10, T }); }
  return { pts, bad };
}
function layoutD(toks) {
  const pts = []; let bad = 0, hund = 0;
  for (const t of toks) {
    if (!/^\d{5}$/.test(t)) { bad++; continue; }
    if (t.startsWith('999')) { hund = +t.slice(3); continue; }
    const T = decodeTemp(t.slice(2)); if (BAD(T)) { bad++; continue; } pts.push({ z: hund * 100 + +t.slice(0, 2), T });
  }
  return { pts, bad };
}
const LAYOUT_FN = { A: layoutA, B: layoutB, C: layoutC, D: layoutD };
// Plausibility: levels kept while depth increases strictly and the temperature is in range; the score is the count of kept levels minus the malformed tokens.
function scoreLayout(r) {
  const keep = []; let last = -1, drop = 0;
  for (const p of r.pts) { if (p.z > last && p.T >= TLIM[0] && p.T <= TLIM[1]) { keep.push(p); last = p.z; } else drop++; }
  return { keep, score: keep.length - drop - r.bad, drop };
}

/** Split text into messages: each starts at 'JJVV' and ends at '=' or the next 'JJVV'. Returns arrays of tokens. */
export function splitJJVV(text) {
  const toks = String(text).replace(/=/g, ' = ').split(/\s+/).filter(Boolean), out = []; let cur = null;
  for (const t of toks) {
    if (t === 'JJVV') { if (cur) out.push(cur); cur = []; continue; }
    if (t === '=') { if (cur) { out.push(cur); cur = null; } continue; }
    if (cur) cur.push(t);
  }
  if (cur) out.push(cur);
  return out;
}

/** Decode one message (tokens after JJVV). Returns { name, format, lat, lon, time, points, qc, assumed, layout, probe, recorder } (not yet finished: ssp.js finishProfile). */
export function decodeJJVV(tokens, opts = {}) {
  const p = { name: opts.fileName || 'JJVV', format: 'WMO BATHY (JJVV)', qc: [], assumed: {}, points: [] };
  const q = (level, text) => p.qc.push({ level, text });
  let i = 0; const t = tokens;
  const date = t[i] && /^\d{5}$/.test(t[i]) ? t[i++] : null;
  const hhmm = t[i] && /^\d{4}\/?$/.test(t[i]) ? t[i++].slice(0, 4) : null;
  if (!date) q('error', 'No date group (YYMMJ, 5 digits) after JJVV.');
  if (!hhmm) q('warn', 'No time group (GGgg/) found.');
  let day = 0, mon = 0;
  if (date) {
    day = +date.slice(0, 2); mon = +date.slice(2, 4); const yd = +date[4];
    if (day < 1 || day > 31 || mon < 1 || mon > 12) q('error', `Date group ${date} is not a valid day and month.`);
    else {
      const yr = 2020 + yd;
      p.time = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}${hhmm ? ` ${hhmm.slice(0, 2)}:${hhmm.slice(2)}Z` : ''}`;
      p.name = `JJVV ${String(day).padStart(2, '0')}/${String(mon).padStart(2, '0')}${hhmm ? ' ' + hhmm + 'Z' : ''}`;
      q('warn', `Only the last digit of the year is coded: ${yr} assumed (2020s).`);
    }
  }
  if (hhmm && (+hhmm.slice(0, 2) > 23 || +hhmm.slice(2) > 59)) q('error', `Time group ${hhmm} is not a valid time.`);
  const g99 = t[i] && /^99\d{3}$/.test(t[i]) ? t[i++] : null, gQ = t[i] && /^[1357]\d{4}$/.test(t[i]) ? t[i++] : null;
  if (!g99 || !gQ) q('warn', 'Position groups (99LaLaLa QcLoLoLoLo) not found: no position.');
  else {
    const la = +g99.slice(2) / 10, lo = +gQ.slice(1) / 10, Qc = +gQ[0];
    if (la > 90 || lo > 180) q('error', `Position ${g99} ${gQ} is out of range.`);
    else { p.lat = (Qc === 1 || Qc === 7 ? 1 : -1) * la; p.lon = (Qc === 1 || Qc === 3 ? 1 : -1) * lo; }
  }
  // section 2 marker: 8888k (v91, FM 63) then a 5-digit instrument/recorder group IxIxIxXRXR, or the older guess 888k1k2
  let k = null;
  if (t[i] && /^8888\d$/.test(t[i])) { k = t[i++]; p.marker = '8888'; p.k1 = +k[4]; if (t[i] && /^\d{5}$/.test(t[i]) && !t[i].startsWith('999')) { const g = t[i++]; p.probe = +g.slice(0, 3); p.recorder = +g.slice(3); } q('info', `Section 2: 8888${p.k1}${p.probe != null ? `, instrument code ${p.probe}, recorder code ${p.recorder}` : ''} (meanings not looked up).`); }
  else if (t[i] && /^888\d{2}$/.test(t[i])) { k = t[i++]; p.marker = '888'; p.probe = +k[3]; p.recorder = +k[4]; q('info', `Probe type code ${p.probe}, recorder type code ${p.recorder} (meaning not looked up).`); }
  if (!k) q('warn', 'No section 2 marker (8888k or 888k1k2) found: the data groups were taken to start after the position.');
  // section 4 (99999 then the call sign) ends the data
  let end = t.length; for (let j = i; j < t.length; j++) if (t[j] === '99999') { end = j; break; }
  const data = t.slice(i, end).filter(x => /^\d+$/.test(x));
  const rest = t.slice(i, end).filter(x => !/^\d+$/.test(x));
  if (rest.length) q('warn', `${rest.length} non-numeric group${rest.length === 1 ? '' : 's'} after the header ignored (${rest.slice(0, 3).join(' ')}).`);
  if (!data.length) { q('error', 'No depth/temperature groups found.'); return p; }
  const wanted = opts.layout && LAYOUT_FN[opts.layout] ? [opts.layout] : JJVV_LAYOUTS;
  let best = null; const hasD = p.marker === '8888' || data.some(x => /^999\d\d$/.test(x));
  for (const L of wanted) { const r = scoreLayout(LAYOUT_FN[L](data)); if (L === 'D' && hasD) r.score += 1000; if (!best || r.score > best.r.score) best = { L, r }; }
  if (!best || best.r.keep.length < 2) { q('error', 'The data groups did not decode to a plausible profile in any layout (A, B, C or D).'); p.layout = best ? best.L : null; return p; }
  p.layout = best.L; p.points = best.r.keep.map(x => ({ z: x.z, T: x.T }));
  q('warn', `Depth/temperature groups decoded with layout ${best.L} (${{ A: 'depth and temperature as separate groups', B: 'one 6-digit group per level', C: 'one 5-digit group per level, depth in tens of metres', D: 'FM 63: zzTTT groups with 999hh hundreds markers' }[best.L]})${opts.layout ? ' as requested' : ', chosen as the most plausible of the four'}. The code layout is not verified against real messages: check the profile.`);
  if (best.r.drop) q('warn', `${best.r.drop} level${best.r.drop === 1 ? '' : 's'} dropped (depth not increasing or temperature out of range).`);
  p.assumed.temperatureOnly = true;
  q('info', 'Temperature only: salinity is not in a BATHY message, so 35 PSU is assumed for the sound speed. Levels are the significant points of the trace: the profile is interpolated between them.');
  return p;
}

/**
 * v91 "Check a file" for casts: a report to send back when a real message does not read right, so the decoder can be fixed from it. Pure.
 * mode 'shapes' (default): no measured values leave the computer: every digit becomes 'd' except the ones that carry the code's structure (the
 * JJVV / 8888 / 888 / 99 / 999 / 99999 markers, the quadrant digit Qc and the first digit of each data group), plus line endings, characters and
 * token lengths. mode 'full': the text and every layout's decoded levels as well (then tools/replay_jjvv.mjs re-runs the decoder on it).
 * Returns { report (object, JSON-safe), text (plain summary) }.
 */
export function jjvvReport(text, { fileName = '', mode = 'shapes', size = null } = {}) {
  const raw = String(text), full = mode === 'full';
  const lines = raw.split(/\r\n|\r|\n/), nonAscii = [...new Set([...raw].filter(c => c.charCodeAt(0) > 126 || (c.charCodeAt(0) < 32 && !'\r\n\t'.includes(c))).map(c => 'U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')))];
  const shape = tk => {
    if (/^(JJVV|NNNN|ZCZC)$/.test(tk) || tk === '=' || tk === '99999') return tk;
    if (/^8888\d$/.test(tk)) return '8888d'; if (/^888\d\d$/.test(tk)) return '888dd'; if (/^999\d\d$/.test(tk)) return '999dd'; if (/^99\d{3}$/.test(tk)) return '99ddd';
    if (/^\d+\/?$/.test(tk)) return tk[0] + 'd'.repeat(tk.replace('/', '').length - 1) + (tk.endsWith('/') ? '/' : '');
    return tk.replace(/[A-Za-z]/g, 'a').replace(/\d/g, 'd');
  };
  const msgs = splitJJVV(raw);
  const report = {
    kind: 'sonar-tda jjvv check', version: 1, mode, file: fileName || null, bytes: size ?? raw.length, chars: raw.length, lines: lines.length,
    lineEndings: /\r\n/.test(raw) ? 'CRLF' : /\r/.test(raw) ? 'CR' : 'LF', tabs: /\t/.test(raw), bom: raw.charCodeAt(0) === 0xfeff, nonAscii,
    looksLikeJJVV: looksLikeJJVV(raw), messages: msgs.length,
    lineShapes: lines.slice(0, 60).map(l => l.trim().split(/\s+/).filter(Boolean).map(shape).join(' ')),
    msgs: msgs.slice(0, 12).map((m, n) => {
      const head = decodeJJVV(m, { fileName }), per = {};
      for (const L of JJVV_LAYOUTS) { const d = decodeJJVV(m, { layout: L }), r = d.points || []; per[L] = { levels: r.length, maxDepthM: r.length ? r[r.length - 1].z : null, ...(full ? { points: r } : { depthsIncrease: r.every((p, i) => !i || p.z > r[i - 1].z) }), errors: d.qc.filter(q => q.level === 'error').map(q => q.text) }; }
      return { n: n + 1, tokens: m.length, shapes: m.map(shape).join(' '), chosen: head.layout || null, marker: head.marker || null, k1: head.k1 ?? null, probe: head.probe ?? null, recorder: head.recorder ?? null,
        hasPosition: Number.isFinite(head.lat), hasTime: !!head.time, qc: head.qc.map(q => `${q.level}: ${q.text}`), layouts: per,
        ...(full ? { text: m.join(' '), position: Number.isFinite(head.lat) ? [head.lat, head.lon] : null, time: head.time || null, points: head.points } : {}) };
    }),
    ...(full ? { text: raw.slice(0, 200000) } : {}),
  };
  const L = [`Cast file check (${full ? 'full text and values' : 'shapes only: no measured values'})`, `File: ${fileName || '(pasted)'}, ${report.bytes} bytes, ${report.lines} lines, ${report.lineEndings}${report.tabs ? ', tabs' : ''}${report.bom ? ', byte-order mark' : ''}${nonAscii.length ? `, unusual characters ${nonAscii.slice(0, 6).join(' ')}` : ''}`,
    report.looksLikeJJVV ? `${report.messages} JJVV message${report.messages === 1 ? '' : 's'}` : 'No JJVV marker found: this is not read as a BATHY message (CSV / CNV / SVP readers are tried instead).'];
  for (const m of report.msgs) {
    L.push('', `Message ${m.n}: ${m.tokens} groups; layout used ${m.chosen || 'none'}; section 2 marker ${m.marker || 'none'}${m.hasPosition ? '' : '; no position'}${m.hasTime ? '' : '; no time'}`, `  shape: ${m.shapes.slice(0, 300)}${m.shapes.length > 300 ? ' …' : ''}`);
    for (const k of JJVV_LAYOUTS) { const r = m.layouts[k]; L.push(`  layout ${k}: ${r.levels} levels${r.maxDepthM != null ? ` to ${r.maxDepthM} m` : ''}${r.errors.length ? ` (${r.errors[0]})` : ''}`); }
    for (const q of m.qc) L.push('  ' + q);
  }
  return { report, text: L.join('\n') };
}
