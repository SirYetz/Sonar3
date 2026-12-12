// Unit loads and helicopter basing set in Scenario > Units (v93). Pure, DOM-free; used by the scenario file reader, the unit editor and the
// conversion to a living engagement (sim/engageFromScenario.js), where a unit's own values replace its class default load.
//   p.loadout   { lwt, hwt, decoys, buoyP, buoyA, enduranceH }: only the fields the user set; anything missing keeps the class default.
//   p.home      a helicopter's ship (a blue/red surface unit id of the same side), or absent: the nearest warship of its side.
//   p.readyMin  minutes after the start before a helicopter is ready to launch, or absent: the engagement's default order (10, 30, 40, 50 min).
// Equipment numbers are generic placeholders; the limits below only keep values sane.
export const LOAD_FIELDS = {
  lwt: { label: 'Lightweight torpedoes', short: 'LWT', min: 0, max: 40, step: 1 },
  hwt: { label: 'Heavyweight torpedoes', short: 'HWT', min: 0, max: 40, step: 1 },
  decoys: { label: 'Decoys', short: 'Decoys', min: 0, max: 20, step: 1 },
  buoyP: { label: 'Passive sonobuoys', short: 'Passive buoys', min: 0, max: 64, step: 1 },
  buoyA: { label: 'Active sonobuoys', short: 'Active buoys', min: 0, max: 64, step: 1 },
  enduranceH: { label: 'Endurance', short: 'Endurance', unit: 'h', min: 0.5, max: 12, step: 0.5 },
};
/** The load fields that apply to a unit kind (and class: a merchant has decoys only). */
export function loadFieldsFor(kind, cls = '') {
  if (kind === 'surface') return cls === 'merchant' ? ['decoys'] : ['lwt', 'decoys'];
  if (kind === 'submarine') return ['hwt', 'decoys'];
  if (kind === 'helicopter' || kind === 'fixedwing') return ['lwt', 'buoyP', 'buoyA', 'enduranceH'];
  return [];
}
const lim = (k, v) => { const F = LOAD_FIELDS[k]; const x = Math.min(F.max, Math.max(F.min, +v)); return k === 'enduranceH' ? Math.round(x * 2) / 2 : Math.round(x); };
/** A clean loadout for the kind (fields outside the kind dropped, values clamped), or null when nothing valid is left. */
export function cleanLoadout(o, kind, cls = '') {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out = {}; for (const k of loadFieldsFor(kind, cls)) if (o[k] !== undefined && o[k] !== null && o[k] !== '' && Number.isFinite(+o[k])) out[k] = lim(k, o[k]);
  return Object.keys(out).length ? out : null;
}
/** Clean the helicopter basing fields of a unit in place (other kinds lose them). Returns the unit. */
export function cleanBasing(p) {
  if (p.kind !== 'helicopter') { delete p.home; delete p.readyMin; return p; }
  if (typeof p.home !== 'string' || !p.home || p.home.length > 24) delete p.home;
  if (p.readyMin === undefined || p.readyMin === null || !Number.isFinite(+p.readyMin)) delete p.readyMin; else p.readyMin = Math.round(Math.min(600, Math.max(0, +p.readyMin)));
  return p;
}
/** Ships a helicopter of this side can be based on: same-side surface units that are not merchants. */
export function heloDecks(platforms, side) { return platforms.filter(q => q.kind === 'surface' && q.side === side && q.cls !== 'merchant'); }
/** Apply a loadout on top of a class default { weapons, decoys, buoys, enduranceS }: returns a new object. */
export function applyLoadout(def, lo) {
  const out = { ...def, weapons: { ...(def.weapons || {}) }, buoys: def.buoys ? { ...def.buoys } : undefined };
  if (!lo) return out;
  for (const k of ['lwt', 'hwt']) if (lo[k] !== undefined) { if (lo[k] > 0) out.weapons[k] = lo[k]; else delete out.weapons[k]; }
  if (lo.decoys !== undefined) out.decoys = lo.decoys;
  for (const k of ['buoyP', 'buoyA']) if (lo[k] !== undefined) { out.buoys = out.buoys || {}; out.buoys[k] = lo[k]; }
  if (lo.enduranceH !== undefined) out.enduranceS = lo.enduranceH * 3600;
  return out;
}
