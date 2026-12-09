// Units and display conventions. Everything inside the physics and simulation code is SI (metres, seconds, m/s, radians
// where it matters). These helpers only convert at the edges (UI, reports, scenario import).
// User convention: underwater horizontal distance in kiloyards, surface-to-surface in nautical miles, depth in metres,
// altitude in feet, speed in knots.
export const M_PER = { m: 1, km: 1000, kyd: 914.4, nm: 1852, yd: 0.9144, ft: 0.3048, fm: 1.8288 };
export const MS_PER = { ms: 1, kn: 1852 / 3600, kmh: 1 / 3.6 };
export const UNIT_LABEL = { m: 'm', km: 'km', kyd: 'kyd', nm: 'nm', yd: 'yd', ft: 'ft', fm: 'fm', ms: 'm/s', kn: 'kn', kmh: 'km/h' };
export const DIM_CHOICES = {
  underwater: ['kyd', 'km', 'nm', 'm'], surface: ['nm', 'km', 'kyd'], depth: ['m', 'ft', 'fm'], altitude: ['ft', 'm'], speed: ['kn', 'ms', 'kmh'],
};
export const DEFAULT_UNITS = { underwater: 'kyd', surface: 'nm', depth: 'm', altitude: 'ft', speed: 'kn' };
// Current display preferences (mutated by the app; physics never reads this).
export const UNITS = { ...DEFAULT_UNITS };

export function setUnits(prefs) {
  for (const dim of Object.keys(DEFAULT_UNITS)) {
    const u = prefs && prefs[dim];
    UNITS[dim] = DIM_CHOICES[dim].includes(u) ? u : DEFAULT_UNITS[dim];
  }
}
const factor = dim => (dim === 'speed' ? MS_PER[UNITS.speed] : M_PER[UNITS[dim]]);
export const unitLabel = dim => UNIT_LABEL[UNITS[dim]];
export const unitFactor = factor;                          // SI units per display unit
export const toDisp = (dim, si) => si / factor(dim);
export const fromDisp = (dim, v) => v * factor(dim);
// Format an SI value in the preferred unit with sensible digits (more digits for small numbers).
export function fmtVal(dim, si, withUnit = false) {
  const v = toDisp(dim, si), a = Math.abs(v);
  const s = a < 10 ? v.toFixed(2) : a < 100 ? v.toFixed(1) : v.toFixed(0);
  return withUnit ? `${s} ${unitLabel(dim)}` : s;
}
// Nice display step for a slider whose SI step is `si` shown in `dim`.
export function niceStep(dim, si) {
  const f = factor(dim); if (f === 1) return si;
  const x = si / f, p = Math.pow(10, Math.floor(Math.log10(x))), r = x / p;
  return (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * p;
}
