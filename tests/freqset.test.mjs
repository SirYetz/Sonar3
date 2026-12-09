// Frequency modes for the Section view (v62): physics/freqset.js. Single mode identity, list parsing, sweeps, cap, band average, scenario round trip.
import { FQ_MAX, FQ_DEFAULT, fqParseList, fqSweep, fqResolve, fqClean, fqBandAverage, fqBandField, fqCentre, fqBest, fqLabel } from '../src/physics/freqset.js';
import { computeFieldJob } from '../src/physics/job.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' ' + info); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// single mode: exactly the sonar frequency, untouched (the Section then takes the unchanged single-frequency path)
for (const f of [20, 1000, 3517.3, 20000]) t(`single mode gives [${f}] untouched`, eq(fqResolve({ ...FQ_DEFAULT, mode: 'single' }, f).freqs, [f]));
t('missing setting is single mode', fqResolve(undefined, 1234).mode === 'single' && eq(fqResolve(undefined, 1234).freqs, [1234]));
t('unknown mode is single mode', fqResolve({ mode: 'bogus' }, 900).mode === 'single');
// single-frequency fields are deterministic: the same job twice gives bit-identical TL (the cache never changes a value)
{ const p = { ocean: DEFAULT_OCEAN, bathy: { ...DEFAULT_BATHY, type: 'flat', depth: 1500 }, rmax: 20000, fHz: 3500, windMS: 5, zs: 50, q: { nRays: 200, nr: 120, nz: 60 }, beamV: 30, tilt: 0, shadowFloor: 30, rays: false, nRays: 11, maxAngle: 30 };
  const a = computeFieldJob(p).field, b = computeFieldJob({ ...p }).field;
  t('same frequency twice: bit-identical TL and TLb', Buffer.compare(Buffer.from(a.TL.buffer), Buffer.from(b.TL.buffer)) === 0 && Buffer.compare(Buffer.from(a.TLb.buffer), Buffer.from(b.TLb.buffer)) === 0);
  const c = computeFieldJob({ ...p, fHz: 12000 }).field; let more = 0, n = 0; for (let i = 0; i < c.TL.length; i++) if (a.TL[i] < 150) { n++; if (c.TL[i] >= a.TL[i] - 1e-3) more++; }
  t('higher frequency: TL not lower (absorption) in nearly every cell', more / n > 0.97, (more / n).toFixed(3));
  // band average of two fields lies between them, and of identical fields equals them (to float precision)
  const B = fqBandField([a, c]); let inside = true; for (let i = 0; i < B.TL.length; i++) { const lo = Math.min(a.TL[i], c.TL[i]) - 1e-3, hi = Math.max(a.TL[i], c.TL[i]) + 1e-3; if (B.TL[i] < lo || B.TL[i] > hi) { inside = false; break; } }
  t('band average between the two fields', inside);
  const S = fqBandField([a, a]); let md = 0; for (let i = 0; i < S.TL.length; i++) md = Math.max(md, Math.abs(S.TL[i] - a.TL[i])); t('band average of identical fields equals the field', md < 1e-4, md);
  t('band field keeps the grid', B.nr === a.nr && B.nz === a.nz && B.dr === a.dr && !('rev' in B));
}
// list parsing
t('list: commas', eq(fqParseList('3500, 5000, 7500').freqs, [3500, 5000, 7500]));
t('list: spaces, semicolons, new lines, unsorted and repeated', eq(fqParseList('7500;3500\n5000 3500').freqs, [3500, 5000, 7500]));
t('list: k and kHz suffixes', eq(fqParseList('3.5k, 5 kHz, 7500 Hz, 10kHz').freqs, [3500, 5000, 7500, 10000]));
{ const r = fqParseList('abc, 10, 25000, 400'); t('list: bad and out-of-range entries reported, good kept', eq(r.freqs, [400]) && r.errors.length === 3, JSON.stringify(r)); }
t('list: empty gives nothing', fqParseList('').freqs.length === 0 && fqParseList(null).freqs.length === 0);
// sweeps
t('sweep log 1-8 kHz, 4 points', eq(fqSweep({ start: 1000, stop: 8000, n: 4, scale: 'log' }).freqs, [1000, 2000, 4000, 8000]));
t('sweep linear 2-8 kHz, 4 points', eq(fqSweep({ start: 2000, stop: 8000, n: 4, scale: 'lin' }).freqs, [2000, 4000, 6000, 8000]));
t('sweep by step', eq(fqSweep({ start: 1000, stop: 3000, step: 500 }).freqs, [1000, 1500, 2000, 2500, 3000]));
t('sweep start/stop swapped', eq(fqSweep({ start: 8000, stop: 2000, n: 2, scale: 'lin' }).freqs, [2000, 8000]));
t('sweep clamps to 20 Hz - 20 kHz', eq(fqSweep({ start: 1, stop: 99999, n: 2 }).freqs, [20, 20000]));
// cap
{ const r = fqResolve({ mode: 'sweep', start: 100, stop: 10000, n: 60, scale: 'log' }, 1000); t(`cap at ${FQ_MAX} with a warning`, r.freqs.length === FQ_MAX && r.warnings.some(w => /only the first 24/.test(w)), r.warnings.join()); }
{ const r = fqResolve({ mode: 'list', list: 'nonsense' }, 1500); t('no valid frequency falls back to the sonar frequency with a warning', eq(r.freqs, [1500]) && r.warnings.length >= 1); }
// band average arithmetic: incoherent (power) mean
{ const g = fqBandAverage([new Float32Array([60, 80]), new Float32Array([70, 80])]); const want = -10 * Math.log10((1e-6 + 1e-7) / 2);
  t('band average is the power mean', Math.abs(g[0] - want) < 1e-4 && Math.abs(g[1] - 80) < 1e-4, `${g[0]} vs ${want}`);
  t('band average sits nearer the lower TL (stronger path dominates)', g[0] < 65); }
t('band centre is the geometric mean', fqCentre([1000, 4000]) === 2000);
t('best: largest range, lower frequency on a tie', eq(fqBest([{ f: 1, value: 5 }, { f: 2, value: 9 }, { f: 3, value: 9 }]), { f: 2, value: 9 }));
t('best: lowest TL when lower is better', fqBest([{ f: 1, value: 70 }, { f: 2, value: 60 }, { f: 3, value: NaN }], true).f === 2);
t('best: none without a detection', fqBest([{ f: 1, value: 0 }, { f: 2, value: NaN }]) === null);
t('labels', fqLabel(3500) === '3.5 kHz' && fqLabel(800) === '800 Hz' && fqLabel(10000) === '10 kHz');
// clean and scenario round trip (additive optional 'freq' section, version unchanged)
t('clean: bad values replaced', eq(fqClean({ mode: 'x', start: 'a', n: 1e9, scale: 'q', show: 'band', sel: -4 }), { ...FQ_DEFAULT, n: 200, show: 'band', sel: 0 }));
{ const st = { freq: { ...FQ_DEFAULT, mode: 'list', list: '3500, 5000', sel: 1 }, platforms: [{ id: 'own', name: 'A', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0, sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 } }], sensorId: 'own', targetId: null };
  const txt = serializeScenario(st, 'fq'), doc = JSON.parse(txt);
  t('scenario: version stays 11 and freq is written', doc.version === 11 && doc.state.freq.mode === 'list');
  const r = parseScenario(txt, { freq: { ...FQ_DEFAULT }, platforms: [], sensorId: null, targetId: null, sonar: {} });
  t('scenario: freq round trips', !r.error && eq(r.state.freq, fqClean(st.freq)), JSON.stringify(r.error || r.state.freq));
  const old = JSON.parse(txt); delete old.state.freq; const r2 = parseScenario(JSON.stringify(old), { freq: { ...FQ_DEFAULT }, platforms: [], sensorId: null, targetId: null, sonar: {} });
  t('scenario: a file without freq keeps single mode', !r2.error && r2.state.freq.mode === 'single'); }
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
