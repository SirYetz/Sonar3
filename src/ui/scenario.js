import { cleanSonar, resolveRoles, syncUnitSonars, UNIT_MAX_SONARS } from '../sim/sensors.js';
import { cleanLoadout, cleanBasing } from '../sim/loadout.js';
// Scenario files: versioned JSON snapshot of everything the user can set. DOM-free so it is testable in Node.
import { cleanLab } from '../sim/labrun.js';
import { cleanPlatformDynamics } from '../sim/dynamics.js';
import { cleanFeatures } from '../sim/oceanfeatures.js';
import { mpfCleanAreas } from '../data/mapfeatures.js';
import { euCleanSection } from './engageui.js';
import { tgClean } from '../sim/terraingrid.js';
import { ogClean } from '../sim/oceangrid.js';
import { nciCleanOceanSource } from './ncimport.js';
import { p2CleanSection, p2CleanPlannerLink } from './planner2.js';
import { fqClean } from '../physics/freqset.js';
import { sfLabelsClean } from './secfield.js';
import { clsbClean } from './classbar.js';
import { etuClean } from './engtactics.js';
export const SCENARIO_FORMAT = 'sonar-tda-scenario';
/* v2: ranges stored in metres (v1 stored view.rmax in km) and a units section. v3: rangeDep (front/eddy) section; v2 files load unchanged.
   v5: lab section. v6: map-placed fronts and eddies (area.features, validated by sim/oceanfeatures.js cleanFeatures); older files load with none.
   v7: planner section (then the classic planner's problem; since v61 only the new Planner's link for Play it out, ui/planner2.js p2CleanPlannerLink:
   a classic problem in an older file is ignored without a warning); older files load with none.
   v8: engagement section (living engagement: built-in id or custom scenario through engValidateScenario, seed, view toggles); older files get the default.
   v9: no special units. Every unit owns its sonar (platforms[i].sonar for any i); sensorId names the unit whose sonar the Section view and coverage overlay
   use, targetId the unit the Section looks toward (or null: a chosen bearing). A v<=8 file is migrated without warnings: its sonar section becomes
   platforms[0].sonar, sensorId = platforms[0].id, targetId = platforms[1].id. The top-level 'sonar' section is still written (a copy of the sensor's).
   v10: real-world data. area.geo { lat, lon } (null = no real position; when set, lat0/lon0 follow it), area.oceanSource (provenance of an imported
   ocean profile, ui/ncimport.js nciCleanOceanSource) and terrain type 'grid' with area.terrain.grid (sim/terraingrid.js tgClean: compact base64 Int16
   depths in the map plane). A v<=9 file has none of them and loads without warnings.
   v11: 'planner2' section (the new Planner: problem, step, last assessment and Result without per-trial data; ui/planner2.js p2CleanSection) and an
   optional 'engageOrders' list (Engagement interventions; validated only as a list of plain objects and carried through untouched). A v<=10 file
   loads with no planner2 state and no orders. Also optional (v58, no version change): 'engageOrdersOpts' { attack, after }, the order behaviour
   choices, carried through as a plain group. Also optional (v60, no version change): area.oceanGrid, an imported gridded T/S field (sim/oceangrid.js
   ogClean); older files have none and behave exactly as before. */
export const SCENARIO_VERSION = 11;
/** Most engagement orders kept from a file. */
export const SC_MAX_ORDERS = 2000;
export const SECTIONS = ['briefing', 'sonar', 'target', 'noise', 'reverb', 'det', 'ocean', 'bathy', 'view', 'units', 'rangeDep', 'area', 'platforms', 'sensorId', 'targetId', 'lab', 'planner', 'engagement', 'planner2', 'engageOrders', 'engageOrdersOpts', 'engageBranches', 'engageTactics', 'freq', 'classification', 'exportLabels'];
const SKIP = new Set(['marker']);
// Validated as a whole after the generic merge (v10), never merged key by key.
const SC_SPECIAL = new Set(['area.geo', 'area.oceanSource', 'area.terrain.grid', 'area.oceanGrid', 'area.mapAreas']);

export function serializeScenario(state, name = '') {
  const out = {};
  const strip = (o) => {
    if (Array.isArray(o)) return o.map(strip);
    if (o && typeof o === 'object') { const r = {}; for (const k of Object.keys(o)) if (!k.startsWith('_') && !SKIP.has(k)) r[k] = strip(o[k]); return r; }
    return o;
  };
  /* engageOrders is written exactly as held (owned by the Engagement interventions code); an empty or missing list is left out */
  for (const k of SECTIONS) out[k] = k === 'engageOrders' ? (Array.isArray(state[k]) && state[k].length ? state[k] : undefined) : k === 'engageBranches' ? (state[k] && Array.isArray(state[k].list) && state[k].list.length > 1 ? JSON.parse(JSON.stringify(state[k])) : undefined) : k === 'engageTactics' ? (state[k] && typeof state[k] === 'object' ? JSON.parse(JSON.stringify(state[k])) : undefined) : strip(state[k]);
  /* v62 (optional, no version change): the classification marking is also written as top-level metadata, so it shows at the top of the file */
  const cls = out.classification && typeof out.classification.text === 'string' ? { classification: out.classification.text } : {};
  return JSON.stringify({ format: SCENARIO_FORMAT, ...cls, version: SCENARIO_VERSION, name, app: 'Sonar TDA', state: out }, null, 2);
}

// Merge src into a deep copy of defaults, keeping only keys of the right type. Returns { state, warnings, name } or { error }.
export function parseScenario(text, defaults) {
  let doc;
  try { doc = JSON.parse(text); } catch (e) { return { error: 'This is not valid JSON: ' + e.message }; }
  if (!doc || doc.format !== SCENARIO_FORMAT) return { error: 'This is not a Sonar TDA scenario file (missing format marker).' };
  if (typeof doc.version !== 'number' || doc.version > SCENARIO_VERSION) return { error: `Scenario version ${doc.version} is newer than this app understands (${SCENARIO_VERSION}). Update the app.` };
  if (!doc.state || typeof doc.state !== 'object') return { error: 'Scenario has no state block.' };
  const warnings = [];
  if (doc.version < 2) {                                                  // v1 -> v2: view.rmax was kilometres, now metres
    doc.state = JSON.parse(JSON.stringify(doc.state));
    if (doc.state.view && typeof doc.state.view.rmax === 'number') doc.state.view.rmax *= 1000;
    warnings.push('Upgraded an older (v1) scenario file; maximum range converted from km to metres.');
  }
  const state = JSON.parse(JSON.stringify(defaults));
  const merge = (base, src, path) => {
    for (const key of Object.keys(src)) if (!(key in base) && !SKIP.has(key) && !SC_SPECIAL.has(path + key)) warnings.push(`Ignored unknown setting ${path}${key}`);
    for (const key of Object.keys(base)) {
      if (SKIP.has(key) || !(key in src) || SC_SPECIAL.has(path + key)) continue;
      const bv = base[key], sv = src[key], p = path + key;
      if (key === 'nodes') {
        const ok = Array.isArray(sv) && sv.length <= 200 && sv.every(n => n && Number.isFinite(n.z) && Number.isFinite(n.T) && Number.isFinite(n.S));
        if (ok) base[key] = sv.map(n => ({ z: n.z, T: n.T, S: n.S })); else warnings.push(`Ignored invalid profile points at ${p}`);
      } else if (p === 'area.features') {
        continue;
      } else if (Array.isArray(bv)) {
        if (!Array.isArray(sv)) { warnings.push(`Expected a list at ${p}`); continue; }
        for (let i = 0; i < bv.length && i < sv.length; i++) if (bv[i] && typeof bv[i] === 'object' && sv[i] && typeof sv[i] === 'object') merge(bv[i], sv[i], `${p}[${i}].`);
      } else if (bv && typeof bv === 'object') {
        if (sv && typeof sv === 'object' && !Array.isArray(sv)) merge(bv, sv, p + '.'); else warnings.push(`Expected a group at ${p}`);
      } else if (typeof bv === 'number') {
        if (typeof sv === 'number' && Number.isFinite(sv)) base[key] = sv; else warnings.push(`Expected a number at ${p}`);
      } else if (typeof bv === typeof sv) base[key] = sv;
      else warnings.push(`Wrong type at ${p}`);
    }
  };
  const checkPlatforms = sv => {
    const KINDS = ['surface', 'submarine', 'helicopter', 'fixedwing', 'buoy'], SIDES = ['blue', 'red', 'neutral'], NUM = ['x', 'y', 'z', 'course', 'speed'];
    const goodWp = w => w === undefined || (Array.isArray(w) && w.length <= 32 && w.every(q => q && Number.isFinite(q.x) && Number.isFinite(q.y) && (q.speed === undefined || (Number.isFinite(q.speed) && q.speed >= 0))));
    const good = p => p && typeof p === 'object' && typeof p.id === 'string' && p.id.length > 0 && p.id.length <= 24 && KINDS.includes(p.kind) && SIDES.includes(p.side) && NUM.every(k => Number.isFinite(p[k])) && goodWp(p.waypoints) && (p.sonar === undefined || (p.sonar && typeof p.sonar === 'object'));
    /* v<=8 files: platform 0 was the own ship (its sonar was the 'sonar' section, a sonar object on it was ignored) and platform 1 the primary contact */
    const legacy = doc.version <= 8;
    if (Array.isArray(sv) && sv.length >= (legacy ? 2 : 1) && sv.length <= 64 && sv.every(good) && new Set(sv.map(p => p.id)).size === sv.length)
      return sv.map((p, i) => ({ id: p.id, name: typeof p.name === 'string' ? p.name.slice(0, 40) : p.id, side: p.side, kind: p.kind, x: p.x, y: p.y, z: p.z, course: p.course, speed: Math.max(0, Math.min(400, p.speed)), ...(p.field && (!legacy || i > 1) ? { field: true } : {}), ...(p.side === 'neutral' && typeof p.lane === 'string' && p.lane ? { lane: p.lane.slice(0, 20) } : {}), ...(p.sonar && (!legacy || i > 0) ? { sonar: cleanSonar(p.sonar) } : {}), ...(() => { const lo = cleanLoadout(p.loadout, p.kind, p.cls); return lo ? { loadout: lo } : {}; })(), ...(p.kind === 'helicopter' ? cleanBasing({ kind: p.kind, home: p.home, readyMin: p.readyMin }) : {}), ...(p.sonar && !legacy && Array.isArray(p.sonars) && p.sonars.length > 1 && p.sonars.length <= UNIT_MAX_SONARS && p.sonars.every(q => q && typeof q === 'object' && !Array.isArray(q)) ? { sonars: p.sonars.map(cleanSonar), sonarSel: Number.isInteger(p.sonarSel) ? p.sonarSel : 0 } : {}), ...(() => { const d = cleanPlatformDynamics(p), { warnings: dw, ...dyn } = d; dw.forEach(w => warnings.push(`Platform ${String(p.id).slice(0, 24)}: ${w}`)); return dyn; })() }));   /* class, order and waypoints (with optional hold and dip) validated by sim/dynamics.js */
    warnings.push(`Ignored invalid platform list (needs ${legacy ? 'at least 2 platforms in a version ' + doc.version + ' file' : 'at least 1 unit'}, unique ids, known kind/side, finite numbers, at most 64; waypoints at most 32 each)`); return null;
  };
  if (doc.state.platforms !== undefined) {
    const pl = checkPlatforms(doc.state.platforms);
    if (pl) { state.platforms = pl; for (const q of pl) syncUnitSonars(q); }
    /* v92 (optional, additive, no version change): several sonars per unit, p.sonars (2..UNIT_MAX_SONARS) and p.sonarSel; p.sonar is the one in use */
    if (pl && Array.isArray(doc.state.platforms)) doc.state.platforms.forEach((q, i) => { if (q && q.sonars !== undefined && pl[i] && !pl[i].sonars && !(Array.isArray(q.sonars) && q.sonars.length < 2)) warnings.push(`Ignored invalid sonar list of ${pl[i].name} (2 to ${UNIT_MAX_SONARS} sonars, the unit must have a sonar)`); });
  }
  /* The Section-only build (build.mjs --section) leaves out the lab, Planner and Engagement modules: their sections are then carried through as plain data */
  const scRaw = v => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : null);
  if (doc.state.lab !== undefined) { if (typeof cleanLab === 'function') { const r = cleanLab(doc.state.lab); state.lab = r.lab; warnings.push(...r.warnings); } else state.lab = scRaw(doc.state.lab); }
  /* 'planner': since v61 only the link the Planner leaves for Play it out (hvuId, barrier, area, prosecute); a classic planner problem from an older file is dropped silently */
  if (doc.state.planner !== undefined) state.planner = typeof p2CleanPlannerLink === 'function' ? p2CleanPlannerLink(doc.state.planner) : scRaw(doc.state.planner);
  if (doc.state.engagement !== undefined) { if (typeof euCleanSection === 'function') { const r = euCleanSection(doc.state.engagement); state.engagement = r.engagement; warnings.push(...r.warnings); } else state.engagement = scRaw(doc.state.engagement); }
  // v11: the new Planner's saved state and the engagement orders (older files: none of either)
  state.planner2 = null;
  if (doc.version >= 11 && doc.state.planner2 !== undefined && doc.state.planner2 !== null) { if (typeof p2CleanSection === 'function') { const r = p2CleanSection(doc.state.planner2); state.planner2 = r.planner2; warnings.push(...r.warnings); } else state.planner2 = scRaw(doc.state.planner2); }
  state.engageOrders = [];
  if (doc.version >= 11 && doc.state.engageOrders !== undefined) {
    const v = doc.state.engageOrders;
    if (Array.isArray(v) && v.length <= SC_MAX_ORDERS && v.every(o => o && typeof o === 'object' && !Array.isArray(o))) state.engageOrders = JSON.parse(JSON.stringify(v));
    else warnings.push(`Ignored invalid engageOrders (expected a list of objects, at most ${SC_MAX_ORDERS})`);
  }
  /* v70 (optional, additive, no version change): Engagement branches { active, list: [{ id, forkT, orders }] }, carried through and cleaned by
     ui/engbranch.js ebClean when the Engagement uses them; only kept when there is more than branch A */
  state.engageBranches = null;
  if (doc.state.engageBranches !== undefined && doc.state.engageBranches !== null) {
    const v = doc.state.engageBranches;
    if (v && typeof v === 'object' && Array.isArray(v.list) && v.list.length <= 6) state.engageBranches = JSON.parse(JSON.stringify(v));
    else warnings.push('Ignored invalid engageBranches (expected { active, list } with at most 6 branches)');
  }
  /* v74 (optional, additive, no version change): the Engagement tactics { sets: [{ fromT, blue, red }] } (sim/engageTactics.js, cleaned by
     ui/engtactics.js etuClean; the Section-only build carries it through as plain data); missing or all default: none */
  state.engageTactics = null;
  if (doc.state.engageTactics !== undefined && doc.state.engageTactics !== null) {
    const v = doc.state.engageTactics;
    if (v && typeof v === 'object' && !Array.isArray(v)) state.engageTactics = typeof etuClean === 'function' ? etuClean(v) : scRaw(v);
    else warnings.push('Ignored invalid engageTactics (expected { sets } of tactics)');
  }
  /* the two order behaviour choices (v58): a plain group carried through (cleaned by ui/engageui.js euCleanOrderOpts); missing: left out (the defaults) */
  if (doc.version >= 11 && doc.state.engageOrdersOpts !== undefined && doc.state.engageOrdersOpts !== null) {
    const v = doc.state.engageOrdersOpts;
    if (v && typeof v === 'object' && !Array.isArray(v)) state.engageOrdersOpts = JSON.parse(JSON.stringify(v));
    else warnings.push('Ignored invalid engageOrdersOpts (expected a group of settings)');
  }
  /* v62 (optional, additive, no version change): the Section frequency set (physics/freqset.js fqClean) and the classification marking
     (ui/classbar.js clsbClean). A file without them keeps the current values (the defaults passed in). */
  if (doc.state.freq !== undefined && doc.state.freq !== null) { if (doc.state.freq && typeof doc.state.freq === 'object') state.freq = fqClean(doc.state.freq); else warnings.push('Ignored invalid freq (expected a group of settings)'); }
  if (doc.state.classification !== undefined && doc.state.classification !== null) { if (typeof doc.state.classification === 'object') state.classification = clsbClean(doc.state.classification); else warnings.push('Ignored invalid classification (expected a group of settings)'); }
  /* v64 (optional, additive, no version change): the Section export labels (DTG, position, SSP source, note; ui/secfield.js sfLabelsClean) */
  if (doc.state.exportLabels !== undefined && doc.state.exportLabels !== null) { if (typeof doc.state.exportLabels === 'object' && !Array.isArray(doc.state.exportLabels)) state.exportLabels = sfLabelsClean(doc.state.exportLabels); else warnings.push('Ignored invalid exportLabels (expected a group of settings)'); }
  const SC_OWN = new Set(['platforms', 'lab', 'planner', 'engagement', 'sensorId', 'targetId', 'planner2', 'engageOrders', 'engageOrdersOpts', 'engageBranches', 'engageTactics', 'freq', 'classification', 'exportLabels']);
  for (const sec of SECTIONS) if (!SC_OWN.has(sec) && doc.state[sec] && typeof doc.state[sec] === 'object') merge(state[sec], doc.state[sec], sec + '.');
  // Sensor and target units (v9). Older files: the own ship (platform 0) is the sensor and takes the file's sonar section; platform 1 is the target.
  if (Array.isArray(state.platforms) && state.platforms.length) {
    const P = state.platforms, ids = new Set(P.map(p => p.id)); let sid, tid;
    if (doc.version <= 8) { P[0].sonar = cleanSonar(state.sonar) || P[0].sonar; sid = P[0].id; tid = P[1] ? P[1].id : null; }
    else {
      const ss = doc.state.sensorId, ts = doc.state.targetId;
      sid = defaults.sensorId ?? null; tid = defaults.targetId ?? null;
      if (ss !== undefined) { if (typeof ss === 'string' && ss.length <= 24 && ids.has(ss)) sid = ss; else warnings.push('Ignored invalid sensorId (it must name a unit in the list)'); }
      if (ts !== undefined) { if (ts === null || (typeof ts === 'string' && ts.length <= 24 && ids.has(ts) && ts !== sid)) tid = ts; else { warnings.push('Ignored invalid targetId (it must name another unit, or be null)'); tid = null; } }
      if (sid !== null && ids.has(sid) && !P.find(p => p.id === sid).sonar) warnings.push('The sensor unit has no sonar; another sensor was chosen');
    }
    const r = resolveRoles(P, sid, tid, state.sonar); state.sensorId = r.sensorId; state.targetId = r.targetId;
    /* the live section sonar is the sensor unit's own sonar (the app keeps them as one object) */
    state.sonar = { ...P.find(p => p.id === r.sensorId).sonar };
  }
  if (state.area && state.area.terrain) {                                 // keep the map within sane bounds
    const A = state.area, T = A.terrain, fix = (o, k, lo, hi) => { if (o[k] < lo || o[k] > hi) { warnings.push(`Area setting ${k} out of range; clamped`); o[k] = Math.min(hi, Math.max(lo, o[k])); } };
    fix(A, 'lat0', -89, 89); fix(A, 'lon0', -180, 180); fix(A, 'sizeM', 10 * 1852, 600 * 1852); fix(T, 'depth', 10, 11000); fix(T, 'shallowDepth', 5, 11000);
    fix(T, 'smWidth', 100, 200000); fix(T, 'smHeight', 0, 11000); fix(T, 'bearing', -360, 720);
    // v10 gridded seabed: kept only when its grid validates; the parametric settings stay underneath (used if the user switches type back).
    const sa = doc.state.area && typeof doc.state.area === 'object' ? doc.state.area : {}, sT = sa.terrain && typeof sa.terrain === 'object' ? sa.terrain : {};
    delete T.grid;
    if (sT.grid !== undefined && sT.grid !== null) { const r = tgClean(sT.grid); warnings.push(...r.warnings); if (r.grid) T.grid = r.grid; }
    if (T.type === 'grid' && !T.grid) { warnings.push('Gridded seabed missing or invalid; using flat'); T.type = 'flat'; }
    if (!['flat', 'slope', 'shelf', 'seamount', 'grid'].includes(T.type)) { warnings.push('Unknown terrain type; using flat'); T.type = 'flat'; }
    // v10 real-world anchor: { lat, lon } in degrees or null; when set, the map plane is centred on it (lat0/lon0 follow).
    A.geo = null;
    if (sa.geo !== undefined && sa.geo !== null) {
      const g = sa.geo;
      if (g && typeof g === 'object' && Number.isFinite(g.lat) && Number.isFinite(g.lon) && Math.abs(g.lat) <= 89 && Math.abs(g.lon) <= 180) { A.geo = { lat: g.lat, lon: g.lon }; A.lat0 = g.lat; A.lon0 = g.lon; }
      else warnings.push('Ignored invalid area.geo (needs lat -89..89 and lon -180..180 degrees)');
    }
    A.oceanSource = null;
    if (sa.oceanSource !== undefined && sa.oceanSource !== null) { const r = nciCleanOceanSource(sa.oceanSource); A.oceanSource = r.source; warnings.push(...r.warnings); }
    // v60 (optional, additive, no version change): gridded ocean (sim/oceangrid.js ogClean; content hash recomputed). Absent = none.
    A.oceanGrid = null;
    if (sa.oceanGrid !== undefined && sa.oceanGrid !== null) { const r = ogClean(sa.oceanGrid); A.oceanGrid = r.grid; warnings.push(...r.warnings); }
  }
  // Map fronts and eddies (v6): validated as a whole list (ids, types, sizes, at most MAX_FEATURES); an older file has none.
  if (state.area && typeof state.area === 'object') {
    const src = doc.state.area && typeof doc.state.area === 'object' ? doc.state.area.features : undefined;
    const r = cleanFeatures(src, Number.isFinite(state.area.sizeM) ? state.area.sizeM / 2 : Infinity);
    state.area.features = r.features; warnings.push(...r.warnings);
    /* v79 (optional, additive): the user's map areas (exercise, danger, submarine areas) in latitude/longitude, data/mapfeatures.js mpfCleanAreas */
    const ma = doc.state.area && typeof doc.state.area === 'object' ? doc.state.area.mapAreas : undefined, rm = mpfCleanAreas(ma);
    state.area.mapAreas = rm.areas; warnings.push(...rm.warnings);
  }
  // The seabed shape moved to the map terrain (area.terrain). Older files: carry a flat water depth over; warn when a shape cannot be carried.
  { const sb = doc.state.bathy, hasArea = doc.state.area && doc.state.area.terrain;
    if (sb && typeof sb === 'object' && sb.type) {
      if (sb.type === 'flat') { if (!hasArea && state.area && state.area.terrain && Number.isFinite(sb.depth)) state.area.terrain.depth = Math.min(11000, Math.max(10, sb.depth)); }
      else warnings.push(`This file used a ${sb.type} seabed along the range; shapes are now set on the map (Terrain & map area), so that shape was not applied.`);
    } }
  return { state, warnings, name: typeof doc.name === 'string' ? doc.name : '' };
}
