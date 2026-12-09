// Headless lab run (pure): replays a scripted set of torpedo launches and decoy drops against moving platforms and an evasion rule, with no screen, clock widget or
// background computation. Seeker detection probabilities come from the caller's lookup (a ready table of curves) or the simple fallback, so a run is exactly repeatable:
// same spec + same seed + same lookup = same outcome.
import { stepPlatformsDynamic } from './dynamics.js';
import { launchFrom, stepTorpedoes, cleanSeeker, SEEKER_RANGE_DEFAULT_M } from './torpfield.js';
import { deployDecoy, cleanDecoy } from './countermeasure.js';
import { applyEvasion, cleanEvasion } from './evasion.js';
export const LAB_LIMITS = { tEnd: [60, 14400], seeds: [1, 200], script: 40 };
/** One action of the script: { t, kind: 'torp', from, bearing, pattern } or { t, kind: 'decoy', from, TS, life }. Returns a cleaned action or null. */
export function cleanAction(a) {
  if (!a || typeof a !== 'object' || !Number.isFinite(+a.t) || +a.t < 0 || +a.t > 86400 || typeof a.from !== 'string' || !a.from || a.from.length > 24) return null;
  if (a.kind === 'torp') return Number.isFinite(+a.bearing) ? { t: +a.t, kind: 'torp', from: a.from, bearing: (((+a.bearing) % 360) + 360) % 360, pattern: ['snake', 'straight', 'circle'].includes(a.pattern) ? a.pattern : 'snake' } : null;
  if (a.kind === 'decoy') { const c = cleanDecoy(a); return { t: +a.t, kind: 'decoy', from: a.from, TS: c.TS, life: c.life }; }
  return null;
}
/**
 * spec: { platforms (the t=0 state; not modified), area, script, evasion, seeker, seekerRangeM, seed, tEnd, dt }.
 * opts: { lookup(tp, tg) -> curve | null }.
 * Returns { torps, decoys, events, tEnd, outcome } where outcome = { hit, tHit, spent, gaveUp, expired, decoyed, launched }.
 */
export function runLab(spec, opts = {}) {
  const decoyPar = cleanDecoy(spec.decoy), dt = spec.dt || 1, tEnd = Math.min(LAB_LIMITS.tEnd[1], Math.max(LAB_LIMITS.tEnd[0], spec.tEnd || 3600)), rule = cleanEvasion(spec.evasion), seeker = cleanSeeker(spec.seeker), seed = spec.seed ?? 1;
  const script = (spec.script || []).map(cleanAction).filter(Boolean).sort((a, b) => a.t - b.t).slice(0, LAB_LIMITS.script);
  let platforms = JSON.parse(JSON.stringify(spec.platforms)), t = 0, torps = [], decoys = [], events = [], evading = {}, next = 0, launched = 0;
  const deploy = (pl, auto, par) => { const r = deployDecoy(decoys, pl, t, par || spec.decoy || {}); if (r.error) return false; decoys.push(r.decoy); events.push({ t, id: r.decoy.id, ev: `decoy deployed from ${r.decoy.from}${auto ? ' (automatic)' : ''}` }); return true; };
  while (t < tEnd - 1e-9) {
    while (next < script.length && script[next].t <= t + 1e-9) {                      // actions that are due
      const a = script[next++], pl = platforms.find(p => p.id === a.from); if (!pl) { events.push({ t, id: a.from, ev: 'script action skipped: platform not found' }); continue; }
      if (a.kind === 'torp') { const r = launchFrom(torps, pl, a.bearing, t, { pattern: a.pattern, seeker }); if (r.error) events.push({ t, id: pl.name, ev: r.error }); else { torps.push(r.torp); launched++; events.push({ t, id: r.torp.id, ev: r.torp.log[0].ev }); } }
      else deploy(pl, false, a);
    }
    const r = stepPlatformsDynamic(platforms, dt, spec.area); platforms = r.platforms; t += dt;
    const s = stepTorpedoes(torps, dt, platforms, { seed, seekerRangeM: spec.seekerRangeM || SEEKER_RANGE_DEFAULT_M, lookup: opts.lookup || null, decoys }); torps = s.torps; for (const e of s.events) events.push(e);
    applyEvasion({ rule, platforms, torps, decoys, evading, t, deploy: (pl, auto) => deploy(pl, auto, decoyPar), events });
    if (next >= script.length && torps.length && torps.every(q => q.status === 'hit' || q.status === 'expired')) break;
  }
  const hits = torps.filter(q => q.status === 'hit'), decoyed = torps.filter(q => q.log.some(e => /detonated on decoy/.test(e.ev))), gaveUp = torps.filter(q => q.log.some(e => /gave up/.test(e.ev)));
  const tHit = hits.length ? Math.min(...hits.map(q => q.t)) : null;
  return { torps, decoys, events, tEnd: t, outcome: { launched, hit: hits.length > 0, tHit, hits: hits.length, decoyed: decoyed.length, gaveUp: gaveUp.length, expired: torps.filter(q => q.status === 'expired').length, decoysDropped: decoys.length } };
}
/** Summary of several runs (one per seed): rates over runs in which at least one torpedo was launched. */
/** v72: Wilson score interval (95 % by default) for k successes in n trials: { lo, hi } as fractions; [0, 1] when n = 0. */
export function labWilson(k, n, z = 1.96) {
  if (!(n > 0)) return { lo: 0, hi: 1 };
  const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { lo: Math.max(0, c - h), hi: Math.min(1, c + h) };
}
export function summariseRuns(outcomes) {
  const n = outcomes.length, ran = outcomes.filter(o => o.launched > 0), m = ran.length || 1, th = ran.filter(o => o.hit).map(o => o.tHit), nHit = ran.filter(o => o.hit).length;
  return { hits: nHit, hitCI: labWilson(nHit, ran.length), runs: n, withLaunch: ran.length, hitRate: nHit / m, meanTimeToHit: th.length ? th.reduce((a, b) => a + b, 0) / th.length : null, decoyedRate: ran.filter(o => o.decoyed > 0).length / m, gaveUpRate: ran.filter(o => o.gaveUp > 0).length / m, meanDecoys: ran.reduce((a, o) => a + o.decoysDropped, 0) / m };
}

/** The saved lab setup: seeker, decoy, evasion rule, run settings and the recorded script. */
export const defaultLab = () => ({ seeker: cleanSeeker(null), decoy: cleanDecoy(null), evasion: cleanEvasion(null), seeds: 20, tEnd: 3600, script: [], compare: labCompareDefault() });
// v72 manoeuvre comparison: up to LAB_COMPARE_MAX evasion rules run over the same seeds and script. Defaults: none, steady turn, zig-zag, turn toward.
export const LAB_COMPARE_MAX = 4;
export const labCompareDefault = () => [{ name: 'none' }, { name: 'turn', kn: 25, offDeg: 45 }, { name: 'zigzag', kn: 25, offDeg: 45, legSec: 60 }, { name: 'toward', kn: 25, offDeg: 30 }].map(cleanEvasion);
export const labCleanCompare = a => { const L = (Array.isArray(a) ? a : []).slice(0, LAB_COMPARE_MAX).map(cleanEvasion); return L.length ? L : labCompareDefault(); };
/** The lab variant for one evasion rule of the comparison (script, seeker, decoy and run settings unchanged). */
export function labWithEvasion(lab, ev) { return { ...lab, evasion: cleanEvasion(ev), script: lab.script.map(a => ({ ...a })) }; }
/**
 * Rank comparison rows { ev, sm } (sm from summariseRuns): best = lowest hit rate (ties: later mean time to hit). Each row gets verdict 'best',
 * 'worse' (its 95 % interval lies wholly above the best's) or 'similar' (the intervals overlap: not separated by this many seeds).
 */
export function labRankCompare(rows) {
  if (!rows.length) return rows;
  const best = rows.reduce((a, r) => (r.sm.hitRate < a.sm.hitRate || (r.sm.hitRate === a.sm.hitRate && (r.sm.meanTimeToHit ?? 1e9) > (a.sm.meanTimeToHit ?? 1e9)) ? r : a), rows[0]);
  return rows.map(r => ({ ...r, verdict: r === best ? 'best' : r.sm.hitCI.lo > best.sm.hitCI.hi ? 'worse' : 'similar' }));
}
/** Validated copy of a lab object from a file; returns { lab, warnings }. Anything missing or invalid falls back to the defaults. */
export function cleanLab(o) {
  const warnings = [], d = defaultLab(); if (!o || typeof o !== 'object' || Array.isArray(o)) { if (o !== undefined) warnings.push('Ignored invalid lab settings'); return { lab: d, warnings }; }
  const num = (v, [lo, hi], def) => Math.min(hi, Math.max(lo, v !== '' && v !== null && Number.isFinite(+v) ? Math.round(+v) : def));
  const raw = Array.isArray(o.script) ? o.script : [], script = raw.slice(0, LAB_LIMITS.script).map(cleanAction).filter(Boolean);
  if (o.script !== undefined && !Array.isArray(o.script)) warnings.push('Ignored invalid lab script');
  else if (script.length < raw.length) warnings.push(`Lab script: ${raw.length - script.length} invalid or surplus action(s) dropped`);
  return { lab: { seeker: cleanSeeker(o.seeker), decoy: cleanDecoy(o.decoy), evasion: cleanEvasion(o.evasion), seeds: num(o.seeds, LAB_LIMITS.seeds, d.seeds), tEnd: num(o.tEnd, LAB_LIMITS.tEnd, d.tEnd), script, compare: labCleanCompare(o.compare) }, warnings };
}

// ---- parameter sweeps: one setting varied over a list of values, everything else as in the lab setup
export const SWEEP_PARAMS = {
  'evasion.kn': { label: 'Evasion speed', unit: 'kn', lo: 5, hi: 40 }, 'evasion.offDeg': { label: 'Evasion angle off the tail', unit: '°', lo: 10, hi: 90 },
  'evasion.legSec': { label: 'Zig-zag / sprint-drift leg time', unit: 's', lo: 20, hi: 300 }, 'evasion.driftKn': { label: 'Drift speed (sprint and drift)', unit: 'kn', lo: 0, hi: 12 }, 'decoy.TS': { label: 'Decoy echo strength', unit: 'dB', lo: 10, hi: 50 },
  'decoy.life': { label: 'Decoy life', unit: 's', lo: 60, hi: 900 }, 'seeker.SL': { label: 'Seeker source level', unit: 'dB', lo: 150, hi: 220 },
};
/** n evenly spaced values from a to b inclusive (n 2..9, rounded to whole numbers). */
export const sweepValues = (a, b, n) => { const k = Math.max(2, Math.min(9, Math.round(n) || 2)); return Array.from({ length: k }, (_, i) => Math.round(a + (b - a) * i / (k - 1))); };
/** A copy of the lab setup with one swept setting changed (cleaned again; decoy strength and life also override the scripted decoy drops). Unknown keys return null. */
export function labVariant(lab, key, v) {
  if (!SWEEP_PARAMS[key]) return null; const [grp, k] = key.split('.'), out = { ...lab, seeker: { ...lab.seeker }, decoy: { ...lab.decoy }, evasion: { ...lab.evasion }, script: lab.script.map(a => ({ ...a })), compare: (lab.compare || []).map(e => ({ ...e })) };
  out[grp][k] = v; out.seeker = cleanSeeker(out.seeker); out.decoy = cleanDecoy(out.decoy); out.evasion = cleanEvasion(out.evasion);
  if (grp === 'decoy') for (const a of out.script) if (a.kind === 'decoy') a[k] = out.decoy[k];
  return out;
}
