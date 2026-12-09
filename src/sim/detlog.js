// Detection over time: probability of detection of one contact at one instant, from a single radial toward it, using the same detection chain
// as the plan and section views. Also summarises a series (first detection time, fraction of time detected).
import { sliceAtDepth, rl } from './planfield.js';
import { terrainProfile } from './radial.js';
import { snrPassive, activeSE } from '../physics/detection.js';
// field: radial TL field; range (m) from the sensor along the bearing; opts { zt, area, platform, bearing, rmax, cfg (detection config), pdCurve, nl }.
export function sampleContact(field, range, o) {
  const bottom = terrainProfile(o.area, o.platform.x, o.platform.y, o.bearing, o.rmax), s = sliceAtDepth(field, o.zt, bottom), dr = s.dr;
  if (range >= s.nr * dr - 0.5 * dr || range < 0.5 * dr) return { inRange: false, valid: false, TL: NaN, pd1: 0, pd2: 0 };
  const x = range / dr - 0.5, j = Math.max(0, Math.min(s.nr - 2, Math.floor(x))), w = Math.max(0, Math.min(1, x - j)), L = a => a[j] * (1 - w) + a[j + 1] * w, ok = s.ok[Math.min(s.nr - 1, Math.floor(range / dr))] === 1;
  const TL = L(s.TL), TLb = L(s.TLb), rl0 = s.RL0 ? L(s.RL0) + o.cfg.sourceLevel : undefined;
  return { inRange: true, valid: ok, TL, pd1: ok ? o.pdCurve(snrPassive(o.cfg, o.nl, TL)) : 0, pd2: ok ? o.pdCurve(o.pdCurve.DT50 + activeSE(o.cfg, o.nl, o.pdCurve, TLb, rl0).se) : 0 };
}
// Series of {t, pd1, pd2, ...}: first time PD reaches the threshold (0..1) for each mode, and the fraction of samples at or above it.
export function summariseSeries(series, threshold = 0.5) {
  const one = key => { const f = series.find(q => q[key] >= threshold), n = series.filter(q => q[key] >= threshold).length; return { first: f ? f.t : null, firstRange: f ? f.range : null, fraction: series.length ? n / series.length : 0 }; };
  return { n: series.length, passive: one('pd1'), active: one('pd2') };
}

// ---- multi-contact record: rows are { t, c: { [platformId]: { range, bearing, inRange, valid, TL, pd1, pd2 } } } ----
// Contacts of the sensor unit (sensorId): the target unit (targetId) always; any other unit on another side that is a surface ship or submarine.
export function contactList(platforms, sensorId, targetId = null) {
  const si = platforms.findIndex(p => p.id === sensorId), own = platforms[si];
  return platforms.map((p, i) => ({ p, i })).filter(({ p, i }) => i !== si && (p.id === targetId || (own && p.side !== own.side && (p.kind === 'surface' || p.kind === 'submarine')))).map(({ p, i }) => ({ id: p.id, name: p.name, index: i }));
}
export const seriesFor = (rows, id) => rows.filter(r => r.c && r.c[id]).map(r => ({ t: r.t, ...r.c[id] }));
// CSV text: time, then per contact range (kyd), bearing, TL, passive and active PD (%). Names are quoted.
export function csvOf(rows, contacts, metresPerKyd = 914.4) {
  const q = v => '"' + String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"', head = ['time_s'];   // a leading = + - @ is neutralised so spreadsheets do not run a name as a formula
  for (const c of contacts) head.push(q(c.name + ' range_kyd'), q(c.name + ' bearing_deg'), q(c.name + ' TL_dB'), q(c.name + ' passive_PD_pct'), q(c.name + ' active_PD_pct'));
  const f = (v, d) => Number.isFinite(v) ? v.toFixed(d) : '';
  const lines = [head.join(',')];
  for (const r of rows) { const row = [Math.round(r.t)]; for (const c of contacts) { const x = r.c && r.c[c.id]; row.push(...(x ? [f(x.range / metresPerKyd, 3), f(x.bearing, 1), f(x.TL, 1), f(x.pd1 * 100, 1), f(x.pd2 * 100, 1)] : ['', '', '', '', ''])); } lines.push(row.join(',')); }
  return lines.join('\n') + '\n';
}
