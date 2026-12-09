// Frequency sets for the Section view (v62): one frequency, a sweep (band) or a typed list. Pure and DOM-free (Node, worker, page).
// The Section computes one transmission-loss field per frequency; a band average is the incoherent (power) mean of TL across the set.
export const FQ_MAX = 24;
export const FQ_MIN_HZ = 20;
export const FQ_MAX_HZ = 20000;
export const FQ_MODES = ['single', 'sweep', 'list'];
export const FQ_DEFAULT = { mode: 'single', start: 2000, stop: 8000, n: 7, step: 0, scale: 'log', list: '3500, 5000, 7500', show: 'sel', sel: 0, metric: 'far' };

const fqRound = f => (f >= 1000 ? Math.round(f / 10) * 10 : Math.round(f));

// Parse "3500, 5000, 7.5k" (commas, semicolons, spaces or new lines; an optional k / kHz / Hz suffix). Returns sorted unique frequencies in Hz.
export function fqParseList(text) {
  const out = [], errors = [];
  const toks = String(text == null ? '' : text).split(/[\s,;]+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    let t = toks[i].toLowerCase();
    if (/^(k?hz)$/.test(t) && out.length) continue;
    const m = t.match(/^([0-9]*\.?[0-9]+(?:e[0-9]+)?)(k|khz|hz)?$/);
    if (!m) { errors.push(`"${toks[i]}" is not a frequency`); continue; }
    let f = parseFloat(m[1]);
    if (m[2] === 'k' || m[2] === 'khz' || (!m[2] && toks[i + 1] && /^khz$/i.test(toks[i + 1]))) f *= 1000;
    if (!(f >= FQ_MIN_HZ && f <= FQ_MAX_HZ)) { errors.push(`${toks[i]} is outside ${FQ_MIN_HZ}–${FQ_MAX_HZ} Hz`); continue; }
    out.push(fqRound(f));
  }
  const freqs = [...new Set(out)].sort((a, b) => a - b);
  return { freqs, errors };
}

// Frequencies of a sweep: from start to stop with n points (linear or logarithmic spacing), or every `step` Hz when step > 0 (linear).
export function fqSweep(o) {
  let a = Number(o.start), b = Number(o.stop);
  const errors = [];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { freqs: [], errors: ['start and stop must be numbers'] };
  a = Math.min(FQ_MAX_HZ, Math.max(FQ_MIN_HZ, a)); b = Math.min(FQ_MAX_HZ, Math.max(FQ_MIN_HZ, b));
  if (b < a) { const t = a; a = b; b = t; }
  const out = [];
  if (Number(o.step) > 0) {
    const st = Number(o.step), n = Math.floor((b - a) / st + 1e-9) + 1;
    for (let i = 0; i < Math.min(n, 10000); i++) out.push(a + i * st);
  } else {
    const n = Math.max(1, Math.min(10000, Math.round(Number(o.n) || 1)));
    for (let i = 0; i < n; i++) { const t = n === 1 ? 0 : i / (n - 1); out.push(o.scale === 'lin' ? a + (b - a) * t : a * Math.pow(b / a, t)); }
  }
  return { freqs: [...new Set(out.map(fqRound))].sort((p, q) => p - q), errors };
}

// The frequencies to compute for a frequency setting: { mode, freqs, warnings }. Single mode gives [singleHz] untouched. At most FQ_MAX.
export function fqResolve(cfg, singleHz) {
  const c = cfg || FQ_DEFAULT;
  if (c.mode !== 'sweep' && c.mode !== 'list') return { mode: 'single', freqs: [singleHz], warnings: [] };
  const r = c.mode === 'sweep' ? fqSweep(c) : fqParseList(c.list);
  const warnings = r.errors.slice(0, 4);
  let freqs = r.freqs;
  if (freqs.length > FQ_MAX) { warnings.push(`${freqs.length} frequencies asked for: only the first ${FQ_MAX} are computed (the limit keeps the Section responsive)`); freqs = freqs.slice(0, FQ_MAX); }
  if (!freqs.length) { warnings.push('No valid frequency: the sonar frequency is used'); freqs = [singleHz]; }
  return { mode: c.mode, freqs, warnings };
}

// Validated copy of a saved frequency setting (scenario files, v62 additive 'freq' section).
export function fqClean(o) {
  const d = FQ_DEFAULT, s = o && typeof o === 'object' ? o : {}, num = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  return { mode: FQ_MODES.includes(s.mode) ? s.mode : d.mode, start: num(s.start, FQ_MIN_HZ, FQ_MAX_HZ, d.start), stop: num(s.stop, FQ_MIN_HZ, FQ_MAX_HZ, d.stop),
    n: Math.round(num(s.n, 1, 200, d.n)), step: num(s.step, 0, FQ_MAX_HZ, d.step), scale: s.scale === 'lin' ? 'lin' : 'log',
    list: typeof s.list === 'string' ? s.list.slice(0, 400) : d.list, show: s.show === 'band' ? 'band' : 'sel', sel: Math.round(num(s.sel, 0, FQ_MAX - 1, 0)),
    metric: ['far', 'first', 'tl'].includes(s.metric) ? s.metric : d.metric };
}

// Incoherent band average of TL grids (dB): -10 log10( mean_k 10^(-TL_k/10) ). All grids must have the same length.
export function fqBandAverage(grids) {
  const n = grids.length, N = n ? grids[0].length : 0, out = new Float32Array(N);
  if (!n) return out;
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += Math.pow(10, -grids[k][i] / 10);
    out[i] = s > 0 ? -10 * Math.log10(s / n) : 400;
  }
  return out;
}

// A field object (as tl.js computeTL returns, I/Ib removed) whose TL and TLb are band averages of the given fields of the same grid.
export function fqBandField(fields) {
  const f0 = fields[0], same = fields.every(f => f.nr === f0.nr && f.nz === f0.nz);
  if (!same) throw new Error('band average needs fields on the same grid');
  const out = { ...f0, TL: fqBandAverage(fields.map(f => f.TL)), TLb: fqBandAverage(fields.map(f => f.TLb)) };
  delete out.rev;
  return out;
}

// Centre of a band for noise and absorption of the band average: the geometric mean.
export function fqCentre(freqs) {
  if (!freqs.length) return 0;
  let s = 0; for (const f of freqs) s += Math.log(f);
  return fqRound(Math.exp(s / freqs.length));
}

// Best entry of [{ f, value }] (largest value; ties: the lower frequency). lowerIsBetter for TL. Null when no finite positive value.
export function fqBest(pts, lowerIsBetter = false) {
  let best = null;
  for (const p of pts) {
    if (!Number.isFinite(p.value) || (!lowerIsBetter && !(p.value > 0))) continue;
    if (!best || (lowerIsBetter ? p.value < best.value : p.value > best.value)) best = p;
  }
  return best;
}

export const fqLabel = f => (f >= 1000 ? `${(f / 1000).toFixed(f % 1000 === 0 ? 0 : f % 100 === 0 ? 1 : 2)} kHz` : `${Math.round(f)} Hz`);
