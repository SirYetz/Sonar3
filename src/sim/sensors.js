// Sensors and detection pairs. A platform is a sensor when it carries a `sonar` object.
import { SONAR_PRESETS } from '../physics/presets.js';
export const SONAR_LIMITS = { depth: [0, 6000], f: [20, 20000], B: [1, 5000], DI: [0, 35], SL: [0, 250], beamV: [3, 360], tilt: [-60, 60] };
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
// A complete sonar settings object from a preset key (fallback: variable depth sonar).
export function sonarFromPreset(key) {
  const k = SONAR_PRESETS[key] ? key : 'vds', P = SONAR_PRESETS[k];
  return { preset: k, depth: P.depth, f: P.f, B: P.B, DI: P.DI, SL: P.SL || 0, beamV: P.beamV ?? 30, tilt: 0 };
}
// Validated copy of a sonar object from a file or the UI: every field finite and clamped; null when it is not an object.
export function cleanSonar(s) {
  if (!s || typeof s !== 'object') return null; const d = sonarFromPreset(s.preset), out = { preset: SONAR_PRESETS[s.preset] ? s.preset : d.preset };
  for (const k of Object.keys(SONAR_LIMITS)) out[k] = Number.isFinite(s[k]) ? clamp(s[k], SONAR_LIMITS[k]) : d[k];
  if (typeof s.name === 'string' && s.name.trim()) out.name = s.name.trim().slice(0, 32);
  return out;
}
// ---------- several sonars per unit (v92) ----------
// A unit may carry up to UNIT_MAX_SONARS sonars (hull and towed array, say): p.sonars is the list and p.sonarSel the one IN USE, which is also p.sonar
// (the same object). p.sonar stays the authoritative copy of the one in use (the Section edits it in place, and a JSON copy may separate the two), so
// every reader goes through unitSonars(p). A unit with one sonar needs no list (p.sonars may be absent); a unit with none has neither.
export const UNIT_MAX_SONARS = 4;
/** The unit's sonars, the one in use being p.sonar itself: [] when it has none. */
export function unitSonars(p) {
  if (!p || !p.sonar || typeof p.sonar !== 'object') return [];
  if (!Array.isArray(p.sonars) || p.sonars.length < 2) return [p.sonar];
  const k = sonarSelOf(p); return p.sonars.map((s, i) => (i === k ? p.sonar : s));
}
export const sonarSelOf = p => (Array.isArray(p.sonars) && p.sonars.length > 1 && Number.isInteger(p.sonarSel) ? Math.min(p.sonars.length - 1, Math.max(0, p.sonarSel)) : 0);
/** Make p.sonars / p.sonarSel / p.sonar consistent (p.sonar wins for the one in use); a one-sonar unit drops the list. Mutates and returns p. */
export function syncUnitSonars(p) {
  if (!p.sonar || typeof p.sonar !== 'object') { delete p.sonars; delete p.sonarSel; return p; }
  const L = unitSonars(p);
  if (L.length < 2) { delete p.sonars; delete p.sonarSel; return p; }
  p.sonarSel = sonarSelOf(p); p.sonars = L; return p;
}
/** Use sonar i of the unit (the Section, coverage of the unit in use and the left Sonar group follow it). Returns the sonar now in use. */
export function useUnitSonar(p, i) {
  const L = unitSonars(p); if (!L.length) return null;
  const k = Math.min(L.length - 1, Math.max(0, i | 0));
  if (L.length > 1) { p.sonars = L; p.sonarSel = k; }
  p.sonar = L[k]; return p.sonar;
}
/** Add a sonar (from a preset) to the unit, up to UNIT_MAX_SONARS; it is not put in use. Returns its index, or -1. */
export function addUnitSonar(p, preset) {
  const L = unitSonars(p); if (!L.length) { p.sonar = sonarFromPreset(preset); return 0; }
  if (L.length >= UNIT_MAX_SONARS) return -1;
  const sel = sonarSelOf(p); p.sonars = [...L, sonarFromPreset(preset)]; p.sonarSel = sel; return p.sonars.length - 1;
}
/** Remove sonar i (never the last one: untick Has sonar for that). The one in use moves to the first when it was removed. Returns true when removed. */
export function removeUnitSonar(p, i) {
  const L = unitSonars(p); if (L.length < 2 || i < 0 || i >= L.length) return false;
  const sel = sonarSelOf(p), rest = L.filter((_, j) => j !== i), nsel = i === sel ? 0 : sel > i ? sel - 1 : sel;
  p.sonar = rest[nsel]; if (rest.length > 1) { p.sonars = rest; p.sonarSel = nsel; } else { delete p.sonars; delete p.sonarSel; }
  return true;
}
/** Display name of a sonar: its own name, else the preset label. */
export function sonarName(s) { return (s && s.name) || (s && SONAR_PRESETS[s.preset] ? SONAR_PRESETS[s.preset].label : (s && s.preset) || 'sonar'); }
// Every unit owns its sonar (a `sonar` object); none is special. The Section view and the coverage overlay use the SENSOR UNIT (state.sensorId) and
// look toward the TARGET UNIT (state.targetId, or a chosen bearing when it is null): see resolveRoles.
// Default sonar preset for a unit of each kind when it is made a sensor.
export const SENSOR_PRESET_FOR_KIND = { surface: 'hullLF', submarine: 'subBow', helicopter: 'dipping', fixedwing: 'buoy', buoy: 'buoy' };
// [{id, unitId, name, index, platform, sonar, sonarIndex}]: every SONAR of every unit that carries one, the sensor unit (sensorId) first, the rest in list
// order. The sonar in use keeps the unit's id (so one-sonar scenarios are exactly as before); a unit's other sonars get id 'unit:2', 'unit:3' (list
// position + 1) and the sonar's name after the unit's. Coverage maps combine all of them (P = 1 - prod(1 - Pi)) and the detection log has a pair each.
export function sensorList(platforms, sensorId = null) {
  const all = [];
  platforms.forEach((p, i) => {
    const L = unitSonars(p), sel = sonarSelOf(p), many = L.length > 1;
    L.forEach((sn, k) => all.push({ id: k === sel ? p.id : `${p.id}:${k + 1}`, unitId: p.id, name: many ? `${p.name} ${sonarName(sn)}` : p.name, index: i, platform: p, sonar: sn, sonarIndex: k, inUse: k === sel }));
  });
  const first = all.filter(s => s.unitId === sensorId); if (first.length) { const rest = all.filter(s => s.unitId !== sensorId); return [...first.sort((a, b) => b.inUse - a.inUse), ...rest]; }
  return all;
}
// Contacts of one sensor: the target unit (targetId) whatever its side, plus every other-side surface ship or submarine; never the sensor itself.
export function contactsOf(platforms, sensor, targetId = null) {
  const side = sensor.platform.side;
  return platforms.map((p, i) => ({ p, i })).filter(({ p, i }) => i !== sensor.index && (p.id === targetId || (p.side !== side && (p.kind === 'surface' || p.kind === 'submarine')))).map(({ p, i }) => ({ id: p.id, name: p.name, index: i }));
}
// All sensor-contact pairs: [{id: 'sensorId>contactId', name, sensorId, sensorIndex, contactId, contactIndex}]. With one sensor the name is just the contact's.
export function pairList(platforms, sensorId = null, targetId = null) {
  const ss = sensorList(platforms, sensorId), out = [];
  for (const s of ss) for (const c of contactsOf(platforms, s, targetId)) out.push({ id: s.id + '>' + c.id, name: ss.length > 1 ? `${s.name} > ${c.name}` : c.name, sensorId: s.id, unitId: s.unitId, sensorIndex: s.index, sonar: s.sonar, sonarIndex: s.sonarIndex, contactId: c.id, contactIndex: c.index });
  return out;
}
// The side the user plays: the sensor unit's side, blue when that unit is neutral or missing.
export function userSide(platforms, sensorId) { const s = platforms.find(p => p.id === sensorId); return s && s.side !== 'neutral' ? s.side : 'blue'; }
/**
 * Valid sensor and target choices for a unit list (mutates only to give a sonar to the sensor unit when no unit has one).
 * Sensor: the unit `sensorId` if it exists and carries a sonar; otherwise the first unit with a sonar; otherwise the first unit, which then gets a copy
 * of `fallbackSonar` (or the default sonar for its kind). Target: `targetId` if it exists and is not the sensor, else null (the Section then uses a
 * chosen bearing). Returns { sensorId, targetId, notes } with notes saying what was changed.
 */
export function resolveRoles(platforms, sensorId, targetId, fallbackSonar = null) {
  const notes = []; if (!platforms.length) return { sensorId: null, targetId: null, notes };
  let s = platforms.find(p => p.id === sensorId && p.sonar && typeof p.sonar === 'object');
  if (!s) {
    s = platforms.find(p => p.sonar && typeof p.sonar === 'object');
    if (!s) { s = platforms[0]; s.sonar = cleanSonar(fallbackSonar) || sonarFromPreset(SENSOR_PRESET_FOR_KIND[s.kind]); notes.push(`${s.name} was given a sonar so it can be the sensor unit`); }
    if (sensorId != null) notes.push(`sensor unit is now ${s.name}`);
  }
  const t = targetId != null ? platforms.find(p => p.id === targetId && p.id !== s.id) : null;
  if (targetId != null && !t) notes.push('target unit cleared (the Section uses a chosen bearing)');
  return { sensorId: s.id, targetId: t ? t.id : null, notes };
}
