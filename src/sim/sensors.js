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
  return out;
}
// Every unit owns its sonar (a `sonar` object); none is special. The Section view and the coverage overlay use the SENSOR UNIT (state.sensorId) and
// look toward the TARGET UNIT (state.targetId, or a chosen bearing when it is null): see resolveRoles.
// Default sonar preset for a unit of each kind when it is made a sensor.
export const SENSOR_PRESET_FOR_KIND = { surface: 'hullLF', submarine: 'subBow', helicopter: 'dipping', fixedwing: 'buoy', buoy: 'buoy' };
// [{id, name, index, platform, sonar}]: every unit that carries a sonar, the sensor unit (sensorId) first, the rest in list order.
export function sensorList(platforms, sensorId = null) {
  const all = platforms.map((p, i) => ({ p, i })).filter(({ p }) => p.sonar && typeof p.sonar === 'object').map(({ p, i }) => ({ id: p.id, name: p.name, index: i, platform: p, sonar: p.sonar }));
  const k = all.findIndex(s => s.id === sensorId); if (k > 0) all.unshift(...all.splice(k, 1));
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
  for (const s of ss) for (const c of contactsOf(platforms, s, targetId)) out.push({ id: s.id + '>' + c.id, name: ss.length > 1 ? `${s.name} > ${c.name}` : c.name, sensorId: s.id, sensorIndex: s.index, contactId: c.id, contactIndex: c.index });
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
