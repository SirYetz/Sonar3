import { sampleTL } from '../physics/tl.js';
import { ambientNoiseSpectrum } from '../physics/noise.js';
import { snrPassive, activeSE } from '../physics/detection.js';

// "Show the working" (v89): every number behind the result at one point of a Section, in the order a person would work it out by hand, each with
// the formula and the value, so the result can be followed (and redone) instead of taken on faith. wkCompute is pure (no DOM): it takes the
// computed scene (field, env, detector, noise, reverberation) and a point { r, z } and returns sections of rows. createWorking builds the panel.

const wkF1 = v => (Number.isFinite(v) ? v.toFixed(1) : '–'), wkF2 = v => (Number.isFinite(v) ? v.toFixed(2) : '–');
const wkPct = v => (Number.isFinite(v) ? `${(v * 100).toFixed(0)} %` : '–');
export function wkCompute({ field, env, R, st, p, fHz, fmtR = r => `${(r / 914.4).toFixed(2)} kyd`, warnings = [] }) {
  const out = { point: p, sections: [], assumptions: [], warnings: warnings.map(w => ({ level: w.level, text: w.text, basis: w.basis })) };
  if (!field || !env || !R || !p) return out;
  const zs = st.sonar.depth, cfg = R.cfg, nl = R.nl, pd = R.pd, rev = R.rev;
  const so = {}; env.sample(p.r, p.z, so); const ss = {}; env.sample(0, zs, ss);
  const TL = sampleTL(field, p.r, p.z), TLb = sampleTL(field, p.r, p.z, 'TLb');
  const slant = Math.hypot(p.r, p.z - zs), aS = env.alphaAt(zs, 0), sph = 20 * Math.log10(Math.max(1, slant)), abs = aS * slant / 1000, free = sph + abs;
  const row = (label, formula, value, unit = 'dB', note = '') => ({ label, formula, value, unit, note });
  out.sections.push({ title: 'Where', rows: [
    row('range from the sonar', 'horizontal', fmtR(p.r), ''), row('depth of the point', '', `${Math.round(p.z)} m`, ''), row('sonar depth', '', `${Math.round(zs)} m`, ''),
    row('slant range R', 'sqrt(range² + (depth - sonar depth)²)', `${Math.round(slant)} m`, '', fmtR(slant)),
    row('sound speed at the point / at the sonar', 'from the profile (Mackenzie 1981)', `${wkF1(so.c)} / ${wkF1(ss.c)}`, 'm/s'), row('frequency', '', `${Math.round(fHz)} Hz`, ''),
  ] });
  out.sections.push({ title: 'Transmission loss (sonar to the point)', rows: [
    row('spherical spreading', '20 log10 R', wkF1(sph)), row('absorption', `alpha R / 1000, alpha = ${aS.toFixed(4)} dB/km (Francois-Garrison)`, wkF2(abs)),
    row('free-field TL', 'spreading + absorption (no surface, seabed or layers)', wkF1(free)),
    row('TL from the model', 'sum of every ray beam reaching this cell (all directions)', wkF1(TL)),
    row('effect of the water and boundaries', 'model TL - free-field TL (negative: the channel helps, e.g. a duct or CZ; positive: shadow, bottom loss)', wkF1(TL - free), 'dB', TL - free < -3 ? 'sound arrives better than in open water' : TL - free > 10 ? 'well below open-water level: shadow or lossy paths' : 'close to open water'),
    row('TL inside the vertical beam (used for active)', `rays within the sonar's ${st.sonar.beamV ?? 30}° vertical beam only`, wkF1(TLb)),
  ] });
  const sp = ambientNoiseSpectrum(fHz, cfg.shipping, cfg.windMS), B = cfg.bandwidth, tenB = 10 * Math.log10(Math.max(B, 1e-3));
  out.sections.push({ title: 'Noise (Wenz curves, Coates 1989)', rows: [
    row('shipping spectrum level', `shipping factor ${cfg.shipping}`, wkF1(sp.shipping), 'dB re 1 µPa²/Hz'), row('wind / sea-state spectrum level', `wind ${cfg.windMS} m/s`, wkF1(sp.wind), 'dB re 1 µPa²/Hz'),
    row('turbulence and thermal', '', `${wkF1(sp.turbulence)} / ${wkF1(sp.thermal)}`, 'dB re 1 µPa²/Hz'), row('total spectrum level', '10 log10(sum of 10^(level/10))', wkF1(sp.total), 'dB re 1 µPa²/Hz'),
    row('band level', `+ 10 log10 B, B = ${B} Hz (+${tenB.toFixed(1)})${cfg.noiseOffset ? `, + self-noise offset ${cfg.noiseOffset} dB` : ''}`, wkF1(nl.NL)),
    row('after the array', `NL - DI, DI = ${cfg.DI} dB`, wkF1(nl.NLeff)),
  ] });
  const s1 = snrPassive(cfg, nl, TL), DT = pd.DT50;
  out.sections.push({ title: 'Passive (1-way): the target\'s noise heard by the sonar', rows: [
    row('target radiated level in band', 'RL (1 m)', wkF1(cfg.targetNoiseSL)), ...(cfg.procGainDB ? [row('processing gain', '', wkF1(cfg.procGainDB))] : []),
    row('signal-to-noise ratio', 'RL + gain - TL - (NL - DI)', wkF1(s1)), row('detection threshold (50 % PD)', `from the detector: ${pd.BT ? `B T = ${Math.round(pd.BT)}, ` : ''}Pfa 10^-${st.det.pfaExp}, ${st.det.mode === 'theory' ? 'energy detector' : 'manual DT'}, fluctuation sigma ${st.det.sigma} dB`, wkF1(DT)),
    row('signal excess', 'SNR - DT', wkF1(s1 - DT), 'dB', s1 - DT >= 0 ? 'above threshold' : 'below threshold'), row('probability of detection', 'detector curve at this SNR', wkPct(pd(s1)), ''),
  ] });
  const j = Math.min(field.nr - 1, Math.max(0, Math.floor(p.r / field.dr))), RL = rev ? rev.RL[j] : undefined, a2 = activeSE(cfg, nl, pd, TLb, RL);
  const ar = [
    row('source level', 'SL', wkF1(cfg.sourceLevel)), row('echo level at the sonar', `SL - 2 x TL(beam) + TS, TS = ${cfg.targetTS} dB`, wkF1(a2.echo)),
    row('noise-limited excess', `echo - (NL - DI) - DT${cfg.activeLossDB ? ` - ${cfg.activeLossDB} dB losses` : ''}`, wkF1(a2.seN)),
  ];
  if (rev && RL > -150) {
    ar.push(row('reverberation at this range', `surface ${wkF1(rev.RLs[j])}, seabed ${wkF1(rev.RLb[j])}, volume ${wkF1(rev.RLv[j])} dB (power sum)`, wkF1(RL)));
    ar.push(row('reverberation-limited excess', `echo - reverberation - DT(reverb), DT(reverb) = ${cfg.reverbDT} dB`, wkF1(a2.seR)));
    ar.push(row('combined signal excess', '-10 log10(10^(-SE noise/10) + 10^(-SE reverb/10))', wkF1(a2.se), 'dB', a2.seR < a2.seN ? 'reverberation-limited here' : 'noise-limited here'));
  } else ar.push(row('signal excess', 'noise-limited (reverberation off or none at this range)', wkF1(a2.se)));
  ar.push(row('probability of detection', 'detector curve at DT + SE', wkPct(pd(DT + a2.se)), ''));
  out.sections.push({ title: 'Active (2-way): ping out, echo back', rows: ar });
  out.result = { TL, TLb, free, s1, se1: s1 - DT, pd1: pd(s1), se2: a2.se, pd2: pd(DT + a2.se), echo: a2.echo, RL, NLeff: nl.NLeff, DT };
  out.assumptions = [
    'Two-dimensional: the sound is followed along this one bearing (range and depth); nothing bends round sideways.',
    'Ray model, incoherent: levels are averages over interference fringes; single points can scatter by about 3 dB median against an exact (coherent) solution.',
    `Shadow zones are filled by a floor ${st.view.shadowFloor ?? 30} dB below spherical spreading (rays do not diffract).`,
    'Active uses the same TL out and back (monostatic, reciprocity) with only the rays inside the sonar\'s vertical beam.',
    'Seabed: a fluid half-space of the chosen type (no shear, no layers); sea surface: flat, with a wind-driven loss.',
    'Noise: Wenz curves as parameterised by Coates (1989), plus any self-noise offset; the array gain is the stated DI.',
    'Detection: a statistical detector curve (SNR to PD) with the stated false-alarm rate, time-bandwidth and fluctuation; 50 % PD at SE = 0.',
    'Equipment and doctrine numbers are generic placeholders, not any real system.',
  ];
  return out;
}

export function wkText(W, title = 'Show the working') {
  const L = [title, `Point: ${W.sections[0] ? W.sections[0].rows.slice(0, 2).map(r => r.value).join(', ') : ''}`, ''];
  for (const s of W.sections) { L.push(s.title.toUpperCase()); for (const r of s.rows) L.push(`  ${r.label}: ${r.value}${r.unit ? ' ' + r.unit : ''}${r.formula ? `   [${r.formula}]` : ''}${r.note ? `   (${r.note})` : ''}`); L.push(''); }
  if (W.warnings.length) { L.push('WARNINGS FOR THIS SCENE'); for (const w of W.warnings) L.push(`  ${w.level}: ${w.text} [${w.basis}]`); L.push(''); }
  L.push('ASSUMPTIONS'); for (const a of W.assumptions) L.push('  - ' + a);
  return L.join('\n');
}

const WK_CSS = `#wkPanel{position:fixed;right:14px;top:74px;width:min(560px,calc(100vw - 28px));max-height:calc(100vh - 92px);overflow:auto;z-index:60;background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.28);padding:10px 14px 14px;font-size:13px}
#wkPanel[hidden]{display:none}#wkPanel h2{font:600 16px var(--display);margin:0;letter-spacing:.03em}#wkPanel .wkHead{display:flex;gap:8px;align-items:center;position:sticky;top:-10px;background:var(--panel);padding:6px 0;z-index:1}
#wkPanel .wkHead .sp{flex:1}#wkPanel h3{font-size:12.5px;margin:12px 0 4px;text-transform:uppercase;letter-spacing:.04em;color:var(--fg2)}
#wkPanel table{width:100%;border-collapse:collapse}#wkPanel td{padding:3px 4px;border-bottom:1px solid var(--line);vertical-align:top}#wkPanel td.v{text-align:right;font-family:var(--mono);white-space:nowrap;font-weight:600}
#wkPanel td .f{display:block;font-size:11.5px;color:var(--fg2)}#wkPanel td .n{display:block;font-size:11.5px;color:var(--accent)}#wkPanel ul{margin:4px 0 0 18px;padding:0}#wkPanel li{margin:2px 0}
#wkPanel .wkHint{color:var(--fg2);font-size:12px;margin:4px 0}#wkPanel li.warn b{color:var(--tgt)}`;
export function createWorking({ $, getWorking, openCheck }) {
  let el = null, lastW = null;
  function ensure() {
    if (el) return el;
    const s = document.createElement('style'); s.textContent = WK_CSS; document.head.appendChild(s);
    el = document.createElement('section'); el.id = 'wkPanel'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Show the working');
    el.innerHTML = `<div class="wkHead"><h2>Show the working</h2><span class="sp"></span><button type="button" data-wk="copy" title="Copy every step as text, to check by hand or paste into notes">Copy as text</button><button type="button" data-wk="check" title="Textbook cases run live against the model">Check the model…</button><button type="button" data-wk="x" aria-label="Close">×</button></div><div id="wkBody"></div>`;
    el.addEventListener('click', e => { const b = e.target.closest('button[data-wk]'); if (!b) return; const k = b.dataset.wk;
      if (k === 'x') close(); else if (k === 'check') openCheck(); else if (k === 'copy' && lastW) { const t = wkText(lastW); try { navigator.clipboard.writeText(t); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy as text'; }, 1500); } catch (er) { /* clipboard blocked */ } } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && el && !el.hidden) close(); });
    document.body.appendChild(el); return el;
  }
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  function refresh() {
    if (!el || el.hidden) return; const W = getWorking(); lastW = W; const b = el.querySelector('#wkBody');
    if (!W || !W.sections.length) { b.innerHTML = '<p class="wkHint">Click a point on the range-depth plot (the target marker) to see how the numbers there are worked out.</p>'; return; }
    b.innerHTML = `<p class="wkHint">At the target marker. Click elsewhere on the plot to move it. Every value below comes from the line above it; "Copy as text" gives all of it for a hand check.</p>` +
      W.sections.map(s => `<h3>${esc(s.title)}</h3><table>${s.rows.map(r => `<tr><td>${esc(r.label)}${r.formula ? `<span class="f">${esc(r.formula)}</span>` : ''}${r.note ? `<span class="n">${esc(r.note)}</span>` : ''}</td><td class="v">${esc(r.value)}${r.unit ? ' ' + esc(r.unit) : ''}</td></tr>`).join('')}</table>`).join('') +
      (W.warnings.length ? `<h3>Model validity for this scene</h3><ul>${W.warnings.map(w => `<li class="${w.level}"><b>${w.level === 'warn' ? 'Warning' : w.level === 'caution' ? 'Caution' : 'Note'}</b> ${esc(w.text)}</li>`).join('')}</ul>` : '') +
      `<h3>Assumptions behind these numbers</h3><ul>${W.assumptions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
  }
  function open() { ensure().hidden = false; refresh(); }
  function close() { if (el) el.hidden = true; }
  return { open, close, refresh, isOpen: () => !!el && !el.hidden, last: () => lastW };
}
