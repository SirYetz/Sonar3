// Section field features (v64): pure helpers, no DOM, so they run in Node tests. Export labels (date-time group, position, sound-speed profile source,
// note), gentle input warnings, the "how sure is this" range spread, the A/B compare input diff, the assumptions line and the print (red-light safe) palette.
// The DOM side lives in ui/app.js.
import { soundSpeed } from '../physics/seawater.js';

// ---------- export labels ----------
export const SF_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const sfPad2 = n => String(n).padStart(2, '0');
/** Date-time group in UTC, "DDHHMMZ MON YY" (e.g. 261430Z NOV 26). */
export function sfDtg(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  return `${sfPad2(d.getUTCDate())}${sfPad2(d.getUTCHours())}${sfPad2(d.getUTCMinutes())}Z ${SF_MONTHS[d.getUTCMonth()]} ${sfPad2(d.getUTCFullYear() % 100)}`;
}
export const SF_DTG_RE = /^(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])([0-5]\d)Z (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{2}$/;
/** A typed DTG: upper case, spaces collapsed; ok = it has the DDHHMMZ MON YY shape (anything else is kept, only flagged). */
export function sfDtgClean(s) {
  const text = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 24);
  return { text, ok: !text || SF_DTG_RE.test(text) };
}
export const SF_LABELS_DEFAULT = { dtg: '', place: '', ssp: '', note: '' };
const SF_LABEL_MAX = { dtg: 24, place: 80, ssp: 80, note: 120 };
/** Clean the saved export labels (scenario field exportLabels, optional). Empty dtg = "now" at export time; empty ssp = the automatic source. */
export function sfLabelsClean(o) {
  const out = { ...SF_LABELS_DEFAULT };
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const k of Object.keys(SF_LABEL_MAX)) if (typeof o[k] === 'string') out[k] = o[k].replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SF_LABEL_MAX[k]);
  out.dtg = sfDtgClean(out.dtg).text;
  return out;
}
/** Automatic sound-speed profile source: the import label, "edited profile", or the preset name (with "edited" when its sliders were moved). */
export function sfSspAuto({ ocean, importLabel = '', presets = {} }) {
  if (importLabel) return importLabel.replace(/^Ocean:\s*/, '');
  if (!ocean) return '';
  if (ocean.mode === 'points') return 'edited profile';
  const P = presets[ocean.preset];
  if (!P) return 'edited profile';
  const moved = Object.keys(P.p || {}).some(k => Number.isFinite(ocean[k]) && Math.abs(ocean[k] - P.p[k]) > 1e-9) || (ocean.features || []).some(f => f && f.enabled);
  return moved ? `${P.label} (edited)` : `preset ${P.label}`;
}
/** The footer parts printed on every Section export (with the classification bar). */
export function sfFooterParts(labels, { now = new Date(), sspAuto = '' } = {}) {
  const L = sfLabelsClean(labels), out = [`DTG ${L.dtg || sfDtg(now)}`];
  if (L.place) out.push(`Position: ${L.place}`);
  const ssp = L.ssp || sspAuto; if (ssp) out.push(`SSP: ${ssp}`);
  if (L.note) out.push(`Note: ${L.note}`);
  return out;
}

// ---------- input warnings ----------
// Gentle, non-blocking. inp: { sonarDepth, sonarClamp: { asked, bottom } | null, targetDepth, targetRange (m) | null, bottomAt(r) -> m, rmax, nodes (points
// mode) | null, bottomMax, f, fMin, fMax (frequencies in use), preset: { label, f } | null, ocean (parametric values), sweep: { n, quality, msPer } | null, R(m) -> "4.9 kyd" }
// Each warning: { id, field (setting key it sits next to), level: 'warn' | 'caution', text }.
export const SF_BAND_FACTOR = 2;          /* [placeholder] typical band of a sonar preset: an octave either side of its nominal frequency */
export const SF_SWEEP_SLOW_S = 20;        /* [placeholder] warn when a frequency sweep is expected to take longer than this */
export const SF_MS_GUESS = { draft: 500, standard: 1600, fine: 4500 };   /* [placeholder] per-frequency compute time when none was measured yet */
export const SF_TS = { T: [-2.5, 35], S: [2, 42] };   /* plausible open-ocean ranges (degC, PSU) */
export function sfInputWarnings(inp) {
  const out = [], R = inp.R || (m => `${(m / 914.4).toFixed(1)} kyd`), add = (id, field, level, text) => out.push({ id, field, level, text });
  if (inp.sonarClamp && inp.sonarClamp.asked > inp.sonarClamp.bottom - 1) add('sonarBelow', 'sonar.depth', 'warn', `Sonar depth ${Math.round(inp.sonarClamp.asked)} m is below the seabed at the sonar (${Math.round(inp.sonarClamp.bottom)} m): using ${Math.round(inp.sonarDepth)} m.`);
  else if (inp.bottomAt && inp.sonarDepth >= inp.bottomAt(0)) add('sonarBelow', 'sonar.depth', 'warn', `Sonar depth ${Math.round(inp.sonarDepth)} m is at or below the seabed at the sonar (${Math.round(inp.bottomAt(0))} m).`);
  const rT = inp.targetRange;
  if (rT != null && Number.isFinite(rT) && inp.bottomAt) { const b = inp.bottomAt(rT); if (inp.targetDepth >= b) add('targetBelow', 'target.depth', 'warn', `Target depth ${Math.round(inp.targetDepth)} m is below the seabed at the target (${Math.round(b)} m at ${R(rT)}).`); }
  if (rT != null && Number.isFinite(rT) && rT > inp.rmax * 1.0001) add('targetFar', 'view.rmax', 'caution', `Target is at ${R(rT)}, beyond the plotted ${R(inp.rmax)}: raise Maximum range to see it.`);
  // the cast (control points of an imported or edited profile), in the order stored
  const N = Array.isArray(inp.nodes) ? inp.nodes.filter(q => q && Number.isFinite(q.z)) : [];
  if (N.length >= 2) {
    const rep = []; for (let i = 1; i < N.length; i++) if (N[i].z <= N[i - 1].z) rep.push(N[i].z);
    if (rep.length) add('castOrder', 'ocean.preset', 'caution', `Profile has ${rep.length} repeated or non-increasing depth${rep.length === 1 ? '' : 's'} (first at ${Math.round(rep[0])} m): the model sorts the points and keeps one per depth.`);
    const S = N.slice().sort((a, b) => a.z - b.z), c = S.map(q => soundSpeed(q.T, q.S, q.z));
    const spikes = [], jumps = [];
    for (let i = 1; i < S.length - 1; i++) { const a = c[i] - c[i - 1], b = c[i] - c[i + 1]; if (Math.sign(a) === Math.sign(b) && Math.min(Math.abs(a), Math.abs(b)) > 3 && Math.abs(c[i + 1] - c[i - 1]) < Math.min(Math.abs(a), Math.abs(b))) spikes.push(S[i].z); }
    for (let i = 1; i < S.length; i++) { const dz = S[i].z - S[i - 1].z; if (dz > 0 && dz <= 20 && Math.abs(c[i] - c[i - 1]) > 8 && !spikes.includes(S[i].z) && !spikes.includes(S[i - 1].z)) jumps.push(S[i].z); }
    if (spikes.length) add('castSpike', 'ocean.preset', 'caution', `Possible spike${spikes.length === 1 ? '' : 's'} in the profile at ${spikes.slice(0, 3).map(z => Math.round(z) + ' m').join(', ')} (sound speed off its neighbours by more than 3 m/s): check the cast.`);
    if (jumps.length) add('castJump', 'ocean.preset', 'caution', `Sharp jump in sound speed at ${jumps.slice(0, 3).map(z => Math.round(z) + ' m').join(', ')} (more than 8 m/s within 20 m): check the cast.`);
    const zEnd = S[S.length - 1].z, gap = (inp.bottomMax || 0) - zEnd;
    if (gap > Math.max(50, 0.1 * (inp.bottomMax || 0))) add('castShort', 'ocean.preset', 'caution', `Profile ends at ${Math.round(zEnd)} m but the seabed reaches ${Math.round(inp.bottomMax)} m: the model holds the last temperature and salinity for the bottom ${Math.round(gap)} m.`);
    const badT = N.filter(q => !(q.T >= SF_TS.T[0] && q.T <= SF_TS.T[1])).length, badS = N.filter(q => !(q.S >= SF_TS.S[0] && q.S <= SF_TS.S[1])).length;
    if (badT || badS) add('tsRange', 'ocean.preset', 'warn', `Implausible ${badT ? `temperature (${badT} point${badT === 1 ? '' : 's'} outside ${SF_TS.T[0]} to ${SF_TS.T[1]} °C)` : ''}${badT && badS ? ' and ' : ''}${badS ? `salinity (${badS} point${badS === 1 ? '' : 's'} outside ${SF_TS.S[0]} to ${SF_TS.S[1]} PSU)` : ''}: check units.`);
  } else if (inp.ocean) {
    const o = inp.ocean, T = [o.surfaceTemp, o.deepTemp].filter(Number.isFinite), S = [o.surfaceSalinity, o.deepSalinity].filter(Number.isFinite);
    if (T.some(t => t < SF_TS.T[0] || t > SF_TS.T[1]) || S.some(s => s < SF_TS.S[0] || s > SF_TS.S[1])) add('tsRange', 'ocean.surfaceTemp', 'warn', 'Implausible temperature or salinity in the water column settings: check units.');
  }
  if (inp.preset && Number.isFinite(inp.preset.f) && inp.preset.f > 0) {
    const lo = inp.preset.f / SF_BAND_FACTOR, hi = inp.preset.f * SF_BAND_FACTOR, fl = inp.fMin ?? inp.f, fh = inp.fMax ?? inp.f, fk = v => (v >= 1000 ? `${+(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`);
    if (fl < lo * 0.999 || fh > hi * 1.001) add('freqBand', 'sonar.f', 'caution', `${fl === fh ? `Frequency ${fk(fl)} is` : `Frequencies ${fk(fl)}–${fk(fh)} are`} outside the typical band of the ${inp.preset.label} preset (about ${fk(lo)}–${fk(hi)}): its source level, beam and noise numbers may not fit.`);
  }
  if (inp.sweep && inp.sweep.n >= 8 && inp.sweep.quality !== 'draft') {
    const s = inp.sweep.n * (inp.sweep.msPer || SF_MS_GUESS[inp.sweep.quality] || SF_MS_GUESS.standard) / 1000;
    add('sweepSlow', 'freq', s > SF_SWEEP_SLOW_S ? 'warn' : 'caution', `${inp.sweep.n} frequencies at ${inp.sweep.quality === 'fine' ? 'Fine' : 'Standard'} resolution: about ${s < 90 ? Math.round(s) + ' s' : (s / 60).toFixed(1) + ' min'} to compute (Draft is about ${Math.max(1, Math.round(s * SF_MS_GUESS.draft / (SF_MS_GUESS[inp.sweep.quality] || SF_MS_GUESS.standard)))} s).`);
  }
  return out;
}
/** Short tags for the assumptions line from physics/validity.js validityWarnings (warn and caution only; info notes are left out). */
export function sfValidityTags(vw) {
  const T = [[/trapped modes/, w => (w.level === 'warn' ? 'ray theory poor (few modes)' : 'ray theory marginal (few modes)')], [/wavelengths deep at its shallowest/, () => 'shallow water for this frequency'],
    [/Source is only/, () => 'source near surface (image-corrected)'], [/^Target \(\d+ m\) is shallower than the sonar and inside the top row/, () => 'shallow target in the top grid row (reads loud far out)'], [/^Shadow zone at the target depth/, () => 'shadow zone at target depth (level assumed, not reciprocal)'], [/floored at 1 knot/, () => 'calm-sea reverb weak'], [/^Wind/, () => 'rough-surface loss untested'],
    [/^Surface duct.*traps sound only above/, () => 'surface duct below its cutoff frequency'], [/^Surface duct.*near its cutoff/, () => 'surface duct near cutoff'], [/^Directivity/, () => 'DI below beam limit'], [/^Below 100 Hz/, () => 'below 100 Hz untested'],
    [/^Sloping/, () => 'steep-slope effects untested'], [/^Level uncertainty/, () => 'uncertainty < 3 dB'], [/^Reverberation at/, () => 'reverb fit extrapolated in frequency'], [/^Reverberation:/, () => 'reverberation indicative']];
  const out = [];
  for (const w of vw || []) { if (w.level === 'info') continue; const t = T.find(([re]) => re.test(w.text)); const s = t ? t[1](w) : w.text.split(/[.:]/)[0].slice(0, 40); if (!out.includes(s)) out.push(s); }
  return out;
}
/** The one- or two-line assumptions text under each Section picture and on exports. */
export function sfAssumptions({ quality = 'standard', nRays = 0, fText = '', band = false, tags = [], ssp = '', bottom = '', bathy = '' }) {
  const q = { draft: 'Draft', standard: 'Standard', fine: 'Fine' }[quality] || quality;
  return `Assumptions: ray trace, incoherent TL (hat beams, no interference fringes), ${q} resolution${nRays ? ` (${nRays} rays)` : ''} · ${band ? 'band average ' : ''}${fText} · limits: ${tags.length ? tags.join('; ') : 'none flagged at this frequency and geometry'} · profile: ${ssp || 'unknown'} · bottom: ${bottom}${bathy ? `, ${bathy}` : ''}`;
}

// ---------- "how sure is this": range spread from small perturbations ----------
export const SF_LAYER_DZ = 20;            /* [placeholder] layer depth perturbation, m */
export const SF_FOM_DB = 1;               /* [placeholder] figure of merit perturbation, dB */
/** Target depth perturbation: 20 % of the depth, 10 to 50 m [placeholder]. */
export const sfTargetDz = z => Math.max(10, Math.min(50, Math.round(0.2 * z)));
/** The ocean with its layer moved by dz metres, or null when it has no layer to move. Parametric: the mixed layer depth. Points: the profile above the
 *  layer depth L is stretched onto [0, L + dz] and the next max(100, L) metres squeezed to match, deeper points unchanged (order kept). */
export function sfPerturbOcean(ocean, dz, layerDepth) {
  if (!ocean || !dz) return null;
  const o = JSON.parse(JSON.stringify(ocean));
  if (o.mode !== 'points' || !Array.isArray(o.nodes) || o.nodes.length < 2) { if (!(o.mixedLayerDepth > 0)) return null; o.mixedLayerDepth = Math.max(1, o.mixedLayerDepth + dz); return o; }
  const L = layerDepth; if (!(L > 0) || L + dz <= 1) return null;
  const H = Math.max(100, L), map = z => (z <= L ? z * (L + dz) / L : z < L + H ? L + dz + (z - L) * (H - dz) / H : z);
  o.nodes = o.nodes.map(q => ({ ...q, z: q.z === 0 ? 0 : map(q.z) }));
  return o;
}
/** Spread of a set of detection ranges (m): the nominal is "likely", the min and max the worst and best. */
export function sfSpread(nominal, values) {
  const v = values.filter(Number.isFinite); if (!v.length) return { likely: nominal, lo: nominal, hi: nominal, n: 0 };
  return { likely: nominal, lo: Math.min(nominal, ...v), hi: Math.max(nominal, ...v), n: v.length };
}
/** "likely 4.9 kyd (3.8–6.2)". */
export const sfSpreadText = (s, R, unit) => `likely ${R(s.likely)} ${unit} (${R(s.lo)}–${R(s.hi)})`;
/** The combinations evaluated: every layer field (nominal and perturbed) x target depth {-d, 0, +d} x FOM {-1, 0, +1} dB. */
export function sfCombos(nLayers, zt, dzt, zMax) {
  const out = [], zs = [zt, Math.max(1, zt - dzt), Math.min(zMax, zt + dzt)];
  for (let l = 0; l < nLayers; l++) for (const z of zs) for (const f of [0, -SF_FOM_DB, SF_FOM_DB]) out.push({ l, z, dFom: f });
  return out;
}

// ---------- compare A / B ----------
/** The inputs that describe a picture (for the "what differs" text). s: a state-like object, extra: { ssp, bottom, bathy, fText }. */
export function sfSnapshot(s, extra = {}) {
  return { sonarDepth: Math.round(s.sonar.depth), f: extra.fText || `${s.sonar.f} Hz`, sonarPreset: s.sonar.preset, SL: s.sonar.SL, DI: s.sonar.DI, B: s.sonar.B, beamV: s.sonar.beamV, tilt: s.sonar.tilt,
    targetDepth: Math.round(s.target.depth), TS: s.target.TS, radiated: s.target.radiated, ssp: extra.ssp || '', bottom: extra.bottom || '', bathy: extra.bathy || '', bearing: extra.bearing ?? null,
    wind: s.noise.wind, shipping: s.noise.shipping, reverb: !!s.reverb.enabled, rmax: s.view.rmax, quality: s.view.quality, pdThr: s.det.threshold, sigma: s.det.sigma };
}
const SF_DIFF = [['sonarDepth', 'sonar depth', ' m'], ['f', 'frequency', ''], ['sonarPreset', 'sonar preset', ''], ['SL', 'source level', ' dB'], ['DI', 'DI', ' dB'], ['B', 'bandwidth', ' Hz'],
  ['beamV', 'vertical beam', '°'], ['tilt', 'tilt', '°'], ['targetDepth', 'target depth', ' m'], ['TS', 'target strength', ' dB'], ['radiated', 'radiated noise', ' dB'], ['ssp', 'profile', ''],
  ['bottom', 'bottom', ''], ['bathy', 'seabed', ''], ['bearing', 'bearing', '°'], ['wind', 'wind', ' m/s'], ['shipping', 'shipping', ''], ['reverb', 'reverberation', ''], ['rmax', 'max range', ''],
  ['quality', 'resolution', ''], ['pdThr', 'PD threshold', ' %'], ['sigma', 'uncertainty', ' dB']];
/** "sonar depth 30 → 100 m", "profile: preset Mid-latitude summer → edited profile". R formats a range (max range only). */
export function sfDiffInputs(a, b, R = m => `${(m / 914.4).toFixed(0)} kyd`) {
  const out = [];
  for (const [k, name, u] of SF_DIFF) {
    if (!a || !b || a[k] === b[k] || (a[k] == null && b[k] == null)) continue;
    const f = v => (k === 'reverb' ? (v ? 'on' : 'off') : k === 'rmax' ? R(v) : k === 'bearing' ? (v == null ? '—' : String(Math.round(v))) : String(v));
    out.push(typeof a[k] === 'string' && (a[k].length > 14 || b[k].length > 14) ? `${name}: ${f(a[k])} → ${f(b[k])}` : `${name} ${f(a[k])} → ${f(b[k])}${u}`);
  }
  return out;
}
/** B minus A on B's grid (nearest A cell; NaN where either is dry or missing). */
export function sfDiffField(A, B, dataA, dataB) {
  const out = new Float32Array(B.nr * B.nz);
  for (let i = 0; i < B.nz; i++) { const ia = Math.floor((i + 0.5) * B.dz / A.dz); for (let j = 0; j < B.nr; j++) { const ja = Math.floor((j + 0.5) * B.dr / A.dr), v = ia < A.nz && ja < A.nr ? dataB[i * B.nr + j] - dataA[ia * A.nr + ja] : NaN; out[i * B.nr + j] = v; } }
  return out;
}

// ---------- print palette (light, red-light safe) ----------
// Printouts are read under red light, where red ink vanishes: what is seen is (about) the red channel alone. Every colour that carries meaning in print
// is black, dark blue, dark green or grey, told apart by line style as well. Sequential scale: dark navy -> blue -> teal -> light green with the red
// channel rising steadily (so it still reads as a lightness ramp under red light) and stopping well short of paper white.
export const SF_PRINT_SEQ = [[12, 28, 84], [48, 62, 150], [84, 120, 170], [124, 168, 168], [166, 204, 150], [208, 234, 172]];
export const SF_PRINT_DIV = [[16, 40, 110], [80, 120, 180], [232, 232, 232], [90, 160, 100], [12, 84, 40]];
export const SF_PRINT_TOKENS = { '--bg': '#ffffff', '--panel': '#ffffff', '--panel2': '#f4f4f4', '--line': '#b8b8b8', '--fg': '#000000', '--fg2': '#1a1a1a', '--muted': '#3c3c3c', '--accent': '#0b4a2a',
  '--plotbg': '#ffffff', '--grid': 'rgba(0,0,0,.14)', '--axis': '#404040', '--seabed': '#bdbdbd', '--seabed-line': '#303030', '--sonar': '#000000', '--tgt': '#0b2a8a', '--c1': '#000000', '--c2': '#0b2a8a',
  '--cT': '#000000', '--cS': '#0b5a2a', '--cC': '#0b2a8a', '--ray0': '#5a5a5a', '--ray1': '#0b2a8a', '--ray2': '#0b5a2a', '--ray3': '#000000', '--legendbg': 'rgba(255,255,255,.9)',
  '--warm': '#0b5a2a', '--cold': '#0b2a8a', '--fdata': '#4a4a4a', '--fbtext': '#ffffff', '--divmid': '#e8e8e8', '--warnbg': '#eeeeee' };
/** Line styles that tell print colours apart: rays by class (direct, surface, bottom, both), and the 2-way contour. */
export const SF_PRINT_DASH = { rays: [[], [6, 3], [1.5, 2.5], [7, 2, 1.5, 2]], c2: [6, 4] };
const sfRgb = c => { if (Array.isArray(c)) return c; const m = String(c).trim().match(/^#([0-9a-f]{6})$/i); if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)); const r = String(c).match(/rgba?\(([^)]+)\)/); return r ? r[1].split(',').slice(0, 3).map(Number) : null; };
/** What a colour looks like under red light: its red channel (0..255). */
export const sfRedLight = c => { const v = sfRgb(c); return v ? v[0] : NaN; };
/** Contrast of two colours under red light, 0..1 (difference of red channels). */
export const sfRedContrast = (a, b) => Math.abs(sfRedLight(a) - sfRedLight(b)) / 255;
/** True when a colour reads as red/orange/pink (strong red, weak green and blue): these vanish under red light. */
export const sfIsReddish = c => { const v = sfRgb(c); return !!v && v[0] > 150 && v[0] - Math.max(v[1], v[2]) > 60; };
/** Text colour on a classification bar for print: black on a bar that reads light under red light, white on a dark one. */
export const sfBarPrintText = hex => (sfRedLight(hex) >= 128 ? '#000000' : '#ffffff');
