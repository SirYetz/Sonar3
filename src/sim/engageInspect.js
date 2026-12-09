// Living engagements: INSPECTION and the SECTION LINK (pure, DOM-free). The Engagement view's right-click card reads a recorded replay frame
// (sim/engage.js engFrame: positions, doctrine state, stores left, both pictures with contact history) together with the validated scenario
// (static data: classes, sensors, the environment). Nothing here needs the live world:
// RECONSTRUCTION. engSectionSetup (engagePhysics.js) reads only what a frame holds (unit position, depth, dip depth, sensors from the scenario, the
// contact's depth estimate) plus the scenario, so eiFrameWorld(S, frame) is an exact stand-in for the world at the frame time
// (tests/engageinspect.test.mjs checks setup(frame world) === setup(real world)); no re-simulation is needed.
// Display units: underwater horizontal ranges kyd, surface distances nm, depth m, altitude ft, speed kn (bearings degrees true).
import { engSectionSetup, EP_ACTIVE_DT_EXTRA } from './engagePhysics.js';
import { esPairTerms } from './engageSense.js';
import { ENG_SENSORS, ENG_WEAPONS, ENG_NM, ENG_KYD } from './engageScenarios.js';
import { PLATFORM_CLASSES, DYN_KN } from './dynamics.js';

const EI_FT = 0.3048;
const EI_CLS = { frigate: 'Frigate', destroyer: 'Destroyer', patrolVessel: 'Patrol vessel', merchant: 'Merchant', submarineDiesel: 'Diesel submarine (SSK)', submarineNuclear: 'Nuclear submarine (SSN)', helicopter: 'ASW helicopter', mpa: 'Maritime patrol aircraft', sonobuoy: 'Sonobuoy' };
const EI_ROLE = { hvu: 'high-value unit', escort: 'escort', helo: 'helicopter', mpa: 'patrol aircraft', sub: 'submarine' };
export const EI_CLASS_LABEL = { possible: 'POSSUB LOW', probable: 'POSSUB HIGH', certain: 'PROBSUB', lost: 'LOST' };
const EI_STATE = { screen: 'on station in the screen', sau: 'detached in the search and attack unit', deck: 'on deck', launching: 'launching', transit: 'in transit', dipping: 'dipping', buoys: 'laying sonobuoys', attack: 'attacking', recover: 'returning to deck', rtb: 'returning to deck', orbit: 'on task', patrol: 'patrolling', approach: 'approaching', stalk: 'stalking', sprint: 'sprinting', evade: 'evading', quiet: 'going quiet', tma: 'target motion analysis leg', ordered: 'under your orders' };
const eiNorm = b => ((b % 360) + 360) % 360;
export const eiBrg = b => String(Math.round(eiNorm(b)) % 360).padStart(3, '0') + '°';
export const eiKyd = m => `${(m / ENG_KYD).toFixed(m < 10 * ENG_KYD ? 1 : 0)} kyd`;
export const eiNm = m => `${(m / ENG_NM).toFixed(1)} nm`;
export const eiKn = ms => `${(ms / DYN_KN).toFixed(0)} kn`;
export const eiMin = s => `${Math.max(0, Math.round(s / 60))} min`;
const eiT = t => { const s = Math.max(0, Math.round(t)); return `T+${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}`; };
/** Bearing (deg true) and range (m) from (x0, y0) to (x1, y1) on the map plane. */
export const eiRB = (x0, y0, x1, y1) => ({ brg: eiNorm(Math.atan2(x1 - x0, y1 - y0) * 180 / Math.PI), r: Math.hypot(x1 - x0, y1 - y0) });
/** Where a contact is believed to be: its track estimate, or its datum when lost. */
export const eiContactPos = c => (c.datum && (c.state === 'lost' || c.cls === 'lost') ? { x: c.datum.x, y: c.datum.y } : Number.isFinite(c.x) ? { x: c.x, y: c.y } : c.datum ? { x: c.datum.x, y: c.datum.y } : null);

/** Stand-in world at a frame's time for engSectionSetup: byId (frame platforms + scenario sensors), buoys, both pictures' depth estimates. */
export function eiFrameWorld(S, frame, physics = 'full') {
  const byId = {}, defs = new Map(S.platforms.map(p => [p.id, p]));
  for (const fp of frame.platforms) { const d = defs.get(fp.id) || {}; byId[fp.id] = { ...fp, sensors: (d.sensors || []).slice() }; }
  const pic = side => ({ contacts: (frame[side] || []).map(c => ({ id: c.id, cls: c.cls, depthEst: c.depthEst ?? null })) });
  return { t: frame.t, scenario: S, byId, buoys: (frame.buoys || []).map(b => ({ ...b, alive: true })), pictures: { blue: pic('blue'), red: pic('red') }, physics };
}

// position text: bearing and distance from the HVU (surface distance, nm), or from the area centre without one
function eiWhere(frame, x, y, selfId) {
  const h = frame.platforms.find(p => p.role === 'hvu' && p.alive);
  if (h && h.id !== selfId) { const q = eiRB(h.x, h.y, x, y); return q.r < 50 ? 'with the HVU' : `${eiBrg(q.brg)} ${eiNm(q.r)} from the HVU`; }
  const q = eiRB(0, 0, x, y); return q.r < 50 ? 'at the area centre' : `${eiBrg(q.brg)} ${eiNm(q.r)} from the area centre`;
}
const eiTruthOf = (frame, c) => (c.isFalse ? null : frame.platforms.find(p => p.id === c.truthId) || null);
/** One contact row as seen from (x, y): { id, label, cls, bearing, rangeM, age, held, truth? }. */
function eiContactRow(frame, c, from, opts, heldBy) {
  const pos = eiContactPos(c); if (!pos) return null;
  const q = eiRB(from.x, from.y, pos.x, pos.y), row = { id: c.id, label: c.label || EI_CLASS_LABEL[c.cls] || c.cls, cls: c.cls, bearing: q.brg, rangeM: q.r, age: Math.max(0, frame.t - (c.lastT ?? frame.t)), held: heldBy ? !!(c.holders && c.holders[heldBy] !== undefined) : false, lost: c.state === 'lost' };
  if (opts.truth) { const T = eiTruthOf(frame, c); row.truth = c.isFalse ? 'false contact' : T ? `true range ${eiKyd(Math.hypot(T.x - from.x, T.y - from.y))}${T.kind === 'submarine' ? `, depth ${Math.round(T.z)} m` : ''}` : null; }
  return row;
}

/**
 * Properties card of a true unit at a frame. opts: { truth }. Returns { kind: 'unit', id, title, sub, side, rows: [[label, value]], sensors: [{ label,
 * modes, depth, state }], stores: [text], contacts: [contact rows], heldBy } or null (unknown unit, or a red unit with truth off).
 */
export function eiUnitCard(S, frame, id, opts = {}) {
  const p = frame.platforms.find(q => q.id === id); if (!p) return null;
  if (p.side === 'red' && !opts.truth) return null;
  const d = S.platforms.find(q => q.id === id) || {}, C = PLATFORM_CLASSES[p.cls] || {}, rows = [];
  rows.push(['Position', eiWhere(frame, p.x, p.y, p.id)]);
  if (!p.alive) rows.push(['Status', p.kind === 'submarine' ? 'KILLED' : 'SUNK']);
  rows.push(['Course / speed', `${eiBrg(p.course)} / ${eiKn(p.speed)}`]);
  if (p.kind === 'submarine') rows.push(['Depth', `${Math.round(p.z)} m`]);
  else if (p.kind === 'helicopter' || p.kind === 'fixedwing') rows.push(['Altitude', p.airborne || p.kind === 'fixedwing' ? `${Math.round(-p.z / EI_FT / 50) * 50} ft` : 'on deck']);
  let st = p.evading ? 'EVADING a torpedo' : EI_STATE[p.state] || p.state;
  if (p.state === 'sau' && frame.sau) st = `search and attack unit, ${frame.sau.state}${frame.sau.contactId ? ` on ${frame.sau.contactId}` : ''}`;
  if (p.task && p.state !== 'sau') st += ` (on ${p.task})`;
  rows.push(['Doing', st]);
  if (p.kind === 'helicopter' && p.dipM > 0) rows.push(['Dipping', `dome at ${Math.round(p.dipM)} m`]);
  if (p.fuel !== null && p.fuel !== undefined) rows.push(['Fuel', `${eiMin(p.fuel)} remaining`]);
  rows.push(['Damage', p.damaged ? `damaged${p.cap ? `, speed capped at ${eiKn(p.cap)}` : ''}` : p.alive ? 'none' : 'destroyed']);
  // sensors: depths as the engagement uses them (engSectionSetup applies the same rules as engageSense)
  const setup = engSectionSetup(eiFrameWorld(S, frame), p.id, p.course || 0);
  const sensors = (setup ? setup.sensors : []).map(s => {
    const def = ENG_SENSORS[s.key], ping = def.active && (s.key === 'dip' ? p.dipM > 10 : p.active);
    const working = s.key === 'dip' ? (p.dipM > 10 ? `in the water, ${ping ? 'pinging' : 'listening'}` : 'not in the water') : ping ? 'pinging (active)' : def.passive ? 'listening (passive)' : 'standing by';
    return { key: s.key, label: s.label, modes: s.modes.join(' + '), depth: s.key === 'dip' && !(p.dipM > 10) ? null : Math.round(s.depth), state: working };
  });
  if ((d.sensors || []).includes('intercept')) sensors.push({ key: 'intercept', label: 'intercept receiver', modes: 'passive', depth: null, state: 'listening for transmissions' });
  const stores = [];
  for (const [k, n] of Object.entries(p.wl || {})) stores.push(`${n} of ${d.weapons && d.weapons[k] !== undefined ? d.weapons[k] : n} ${ENG_WEAPONS[k] ? ENG_WEAPONS[k].label.replace(/ \(generic\)/, '').replace(/o$/, 'oe') + 's' : k}`);
  if (p.dl !== undefined) stores.push(`${p.dl} of ${d.decoys ?? p.dl} decoys`);
  for (const [k, n] of Object.entries(p.bl || {})) stores.push(`${n} of ${d.buoys && d.buoys[k] !== undefined ? d.buoys[k] : n} ${ENG_SENSORS[k].label}s`);
  const pic = frame[p.side] || [], contacts = pic.map(c => eiContactRow(frame, c, p, opts, p.name)).filter(Boolean).sort((a, b) => (b.held - a.held) || a.rangeM - b.rangeM);
  return { kind: 'unit', id: p.id, title: p.name, side: p.side, sub: `${EI_CLS[p.cls] || C.label || p.cls}${d.role ? ' · ' + (EI_ROLE[d.role] || d.role) : ''} · ${p.side}`, rows, sensors, stores, contacts, heldBy: p.name, alive: p.alive };
}

/** Properties card of a picture contact (side 'blue' or 'red'). Truth fields only with opts.truth. */
export function eiContactCard(S, frame, side, cid, opts = {}) {
  const c = (frame[side] || []).find(q => q.id === cid); if (!c) return null;
  const rows = [], pos = eiContactPos(c), lab = c.label || EI_CLASS_LABEL[c.cls] || c.cls;
  rows.push(['Classification', `${lab}${c.state === 'lost' ? ' (contact lost, datum)' : ''}`]);
  if (pos) rows.push(['Estimated position', eiWhere(frame, pos.x, pos.y, null)]);
  if (Number.isFinite(c.born)) rows.push(['First detected', `${eiT(c.born)} (${eiMin(frame.t - c.born)} ago)`]);
  if (Number.isFinite(c.lastT)) rows.push(['Last updated', `${eiT(c.lastT)} (${eiMin(frame.t - c.lastT)} ago)`]);
  if (Number.isFinite(c.nMeas)) rows.push(['Reports', String(c.nMeas)]);
  const H = Object.entries(c.holders || {}).sort((a, b) => b[1] - a[1]);
  // v70: the sensors that reported it, newest first (platform or buoy, sensor type, mode, how long ago); the old platform-only list when absent
  const FD = Array.isArray(c.feeds) ? c.feeds : [];
  if (FD.length) rows.push(['Detected by', FD.slice(0, 5).map(fd => `${fd.name}: ${String(fd.label || fd.key || '').replace(/^.*?:\s*/, '')} (${fd.mode}, ${frame.t - fd.t < 60 ? 'now' : eiMin(frame.t - fd.t) + ' ago'})`).join('; ')]);
  else if (H.length) rows.push(['Reported by', H.map(([n, t]) => `${n} (${eiT(t)})`).join(', ')]);
  if (c.state !== 'lost' && Number.isFinite(c.course)) rows.push(['Estimated course / speed', c.speed > 0.3 ? `${eiBrg(c.course)} / ${eiKn(c.speed)}` : 'no reliable motion yet']);
  if (c.datum && c.state === 'lost') rows.push(['Datum radius', eiNm(c.datum.r)]);
  else if (c.major > 0) rows.push(['Error ellipse (95 %)', `${eiKyd(c.major)} × ${eiKyd(c.minor || c.major)} (semi-axes)`]);
  if (Number.isFinite(c.depthEst)) rows.push(['Depth estimate', `${Math.round(c.depthEst)} m${c.depthSd > 0 ? ` ± ${Math.round(c.depthSd)} m` : ''}`]);
  if (opts.truth) { const T = eiTruthOf(frame, c); rows.push(['Truth', c.isFalse ? 'FALSE contact (nothing there)' : T ? `${T.name}${T.kind === 'submarine' ? `, depth ${Math.round(T.z)} m` : ''}; position error ${pos ? eiKyd(Math.hypot(T.x - pos.x, T.y - pos.y)) : '-'}` : String(c.truthId || 'unknown')]); }
  const holders = frame.platforms.filter(p => p.side === side && p.alive).map(p => { if (!pos) return null; const q = eiRB(p.x, p.y, pos.x, pos.y); return { id: p.id, name: p.name, bearing: q.brg, rangeM: q.r }; }).filter(Boolean).sort((a, b) => a.rangeM - b.rangeM);
  // the detecting units first (they are the ones whose Section view shows the detection), then the nearest
  const fedIds = FD.map(fd => fd.plat).filter(Boolean), from = [...holders.filter(h => fedIds.includes(h.id)).sort((a, b) => fedIds.indexOf(a.id) - fedIds.indexOf(b.id)).map(h => ({ ...h, detecting: true })), ...holders.filter(h => !fedIds.includes(h.id))];
  return { kind: 'contact', id: c.id, side, title: `${c.id} ${lab}`, sub: side === 'blue' ? "blue's contact picture" : "red's contact picture", rows, from: from.slice(0, 6) };
}

/** Properties card of a sonobuoy. */
export function eiBuoyCard(S, frame, bid) {
  const b = (frame.buoys || []).find(q => q.id === bid); if (!b) return null;
  const def = ENG_SENSORS[b.type] || {}, ow = frame.platforms.find(p => p.id === b.owner), setup = engSectionSetup(eiFrameWorld(S, frame), b.id, 0);
  const rows = [['Position', eiWhere(frame, b.x, b.y, null)], ['Type', def.label || b.type], ['Laid by', ow ? ow.name : b.owner || '-'],
    ['Hydrophone depth', setup && setup.sensors[0] ? `${Math.round(setup.sensors[0].depth)} m` : '-'], ['Life', `${eiMin(b.age || 0)} in the water, ${eiMin((b.life || 0) - (b.age || 0))} left`]];
  return { kind: 'buoy', id: b.id, title: `Sonobuoy ${b.id}`, sub: def.label || b.type, rows };
}

/**
 * Section-link choices for a unit or buoy at a frame: { sensors: [{ key, label, depth, modes }], targets: [{ kind ('contact' | 'unit' | 'heading'),
 * id, label, bearing, rangeM, depthM }] }. Targets: every contact of the unit's side (by estimated bearing), with opts.truth every true enemy unit
 * in play, and the unit's heading. null when the unit has no sonar.
 */
export function eiSectionOptions(S, frame, unitId, opts = {}) {
  const fw = eiFrameWorld(S, frame), setup = engSectionSetup(fw, unitId, 0); if (!setup || !setup.sensors.length) return null;
  const me = setup.unit, out = [];
  for (const c of frame[me.side] || []) {
    const pos = eiContactPos(c); if (!pos) continue;
    const q = eiRB(setup.x, setup.y, pos.x, pos.y), lab = c.label || EI_CLASS_LABEL[c.cls] || c.cls;
    out.push({ kind: 'contact', id: c.id, label: `${c.id} (${lab}${c.state === 'lost' ? ', datum' : ''}), est. ${eiKyd(q.r)}`, cls: lab, bearing: q.brg, rangeM: q.r, depthM: Number.isFinite(c.depthEst) ? c.depthEst : null });
  }
  if (opts.truth) for (const p of frame.platforms) {
    if (p.side === me.side || !p.alive || !(p.kind === 'surface' || p.kind === 'submarine')) continue;
    const q = eiRB(setup.x, setup.y, p.x, p.y);
    out.push({ kind: 'unit', id: p.id, label: `${p.name} (truth), ${eiKyd(q.r)}`, bearing: q.brg, rangeM: q.r, depthM: p.kind === 'submarine' ? p.z : 5 });
  }
  out.push({ kind: 'heading', id: 'heading', label: `Own heading ${eiBrg(me.course || 0)}`, bearing: eiNorm(me.course || 0), rangeM: null, depthM: null });
  return { sensors: setup.sensors.map(s => ({ key: s.key, label: s.label, depth: s.depth, modes: s.modes })), targets: out, unit: me };
}

// Target levels the Section view assumes. A picture contact: a typical submarine at patrol speed (blue does not know what it is); truth: the unit's
// own scenario levels (submarine radiatedDB at its reference speed, TS). Ships: TS 25 dB and the class base radiated level. [placeholder]
const EI_ASSUMED_SUB = { TS: 10, radiated: 110 };
/**
 * App-state patch (ui/engsection.js applies it to the Section view) for the sensor `sensorKey` of `unitId` at a frame, looking toward `target` (an
 * entry of eiSectionOptions().targets). Returns { setup, patch, bannerText } or null. patch: { ocean, area, bathy (bottom only), noise, reverb, det,
 * sonar, target (with marker), platforms, sensorId, targetId, secBearing, rmax }: the engagement's own environment (the same ocean, terrain, map
 * fronts/eddies and bottom the engagement physics used), the sensor at its actual depth, the engagement's noise, reverberation and detector.
 */
export function eiSectionPatch(S, frame, unitId, sensorKey, target, opts = {}) {
  const fw = eiFrameWorld(S, frame, opts.physics), brg = target ? target.bearing : 0;
  const setup = engSectionSetup(fw, unitId, brg, target && target.kind === 'contact' ? { contactId: target.id } : {}); if (!setup) return null;
  const sn = setup.sensors.find(s => s.key === sensorKey) || setup.sensors[0]; if (!sn) return null;
  const def = ENG_SENSORS[sn.key], u = setup.unit, SONAR_KEYS = ['hullLF', 'dipping', 'vds', 'subBow', 'towed', 'buoy'];
  let depth = null, from = null, TS = EI_ASSUMED_SUB.TS, radiated = EI_ASSUMED_SUB.radiated, tname = null;
  if (target && target.kind === 'contact') { depth = setup.targetDepthM; from = setup.targetDepthFrom; tname = target.id; if (u.side === 'red') { TS = 25; radiated = 150; } }
  else if (target && target.kind === 'unit') {
    const tp = frame.platforms.find(p => p.id === target.id), td = S.platforms.find(p => p.id === target.id) || {};
    depth = tp && tp.kind === 'submarine' ? tp.z : 5; from = 'truth'; tname = tp ? tp.name : target.id;
    if (tp && tp.kind === 'submarine') { TS = td.tsDB ?? 10; radiated = Number.isFinite(td.radiatedDB) ? td.radiatedDB : 110; } else { TS = td.tsDB ?? 25; radiated = Number.isFinite(td.radiatedDB) ? td.radiatedDB : ((PLATFORM_CLASSES[td.cls] || {}).radBaseDB ?? 150); }
  } else { depth = u.side === 'blue' ? S.doctrine.blue.release.searchDepthM : 5; from = 'doctrine'; }
  const markR = target && target.rangeM > 0 ? target.rangeM : null;
  // v73: the engagement's own level terms for this pair (engageSense esPairTerms, the function the engagement's detections use): target level after
  // speed, cavitation and spectrum, aspect TS, passive processing gain, own-ship self-noise, the active processing loss. A contact's level is the
  // threat estimate (the scenario's enemy submarine at the doctrine patrol speed, or the enemy surface class), never the truth; a truth target uses
  // the unit's actual speed. Without this the Section ignored processing gain (6-20 dB) and self-noise and showed 0 % where the engagement detected.
  let terms = null;
  try {
    const enemy = S.platforms.filter(p => p.side !== u.side), tdef = target && target.kind === 'unit' ? S.platforms.find(p => p.id === target.id) : enemy.find(p => p.kind === (u.side === 'blue' ? 'submarine' : 'surface')) || enemy[0];
    const tfr = target && target.kind === 'unit' ? frame.platforms.find(p => p.id === target.id) : null, isSub = tdef && tdef.kind === 'submarine';
    const tspd = tfr ? tfr.speed : ((isSub ? S.doctrine.red.patrolKn : tdef && tdef.speedKn) || 10) * ENG_NM / 3600, b = brg * Math.PI / 180, rr = markR || 10000;
    const tgt = tdef ? { x: setup.x + rr * Math.sin(b), y: setup.y + rr * Math.cos(b), z: depth, speed: tspd, course: tfr ? tfr.course : (brg + 90) % 360, cls: tdef.cls, radiatedDB: Number.isFinite(tdef.radiatedDB) ? tdef.radiatedDB : radiated, radiatedRefKn: tdef.radiatedRefKn, tsDB: tdef.tsDB ?? TS } : null;
    const me = frame.platforms.find(p => p.id === u.id) || { speed: (u.speedKn || 0) * ENG_NM / 3600, course: u.course || 0 };
    const lw = { scenario: S, env: S.env, provider: { name: opts.physics === 'fast' ? 'analytic' : 'full' }, sonarMemo: new Map() };
    if (tgt) {
      const tp = esPairTerms(lw, me, def, sn.depth, setup.x, setup.y, tgt, 'passive'), ta = def.active ? esPairTerms(lw, me, def, sn.depth, setup.x, setup.y, tgt, 'active') : null;
      terms = { radiated: tp.radiated - tp.layer, TS: (ta ? ta.TS : tgt.tsDB) - 2 * (ta ? ta.layer : tp.layer), procGain: def.passive ? tp.procGain : 0, selfNoise: tp.selfNoise, activeLoss: def.active ? EP_ACTIVE_DT_EXTRA : 0, layer: tp.layer, levelFrom: target && target.kind === 'unit' ? 'truth' : 'threat estimate' };
      if (Number.isFinite(terms.radiated)) radiated = Math.round(terms.radiated * 10) / 10; else terms.radiated = radiated;
      TS = Math.round(terms.TS * 10) / 10;
    }
  } catch (e) { terms = null; }
  // v73: toward a contact the plot spans 2.5x its estimated range (at least 15 kyd, at most the sensor's own reach) so the detection zones around the
  // contact fill the picture; along the heading, the sensor's reach. Before v73 a contact at 4 kyd sat in the first 5 % of an 80 kyd plot.
  const rmax = markR ? Math.min(200000, Math.max(Math.ceil(markR * 1.25 / 1000) * 1000, Math.min(sn.rmax, Math.max(15 * ENG_KYD, Math.ceil(markR * 2.5 / 1000) * 1000)))) : Math.min(200000, sn.rmax);
  const ocean = JSON.parse(JSON.stringify(setup.ocean)); ocean.preset = setup.oceanPreset && setup.oceanPreset !== 'engageDefault' ? setup.oceanPreset : 'custom';
  const sensorUnit = { id: 'engSensor', name: u.name, side: u.side, kind: u.kind, ...(u.kind !== 'buoy' && PLATFORM_CLASSES[u.cls] && PLATFORM_CLASSES[u.cls].kind === u.kind ? { cls: u.cls } : {}), x: setup.x, y: setup.y,
    z: u.kind === 'helicopter' ? -150 : u.kind === 'submarine' ? setup.ownDepthM : u.kind === 'buoy' ? Math.round(sn.depth) : 0, course: u.course || 0, speed: (u.speedKn || 0) * ENG_NM / 3600,
    sonar: { preset: SONAR_KEYS.includes(def.preset) ? def.preset : 'buoy', depth: Math.round(sn.depth * 10) / 10, f: sn.f, B: sn.B, DI: sn.DI, SL: sn.SL || 0, beamV: sn.beamV, tilt: 0 } };
  const platforms = [sensorUnit];
  if (markR) { const b = brg * Math.PI / 180; platforms.push({ id: 'engTarget', name: tname || 'Target', side: u.side === 'blue' ? 'red' : 'blue', kind: depth > 6 ? 'submarine' : 'surface', x: setup.x + markR * Math.sin(b), y: setup.y + markR * Math.cos(b), z: depth > 6 ? depth : 0, course: 0, speed: 0 }); }
  const patch = { ocean, area: setup.area, bathy: { bottomType: setup.bottom.type, bottomExtraLoss: setup.bottom.extraLoss }, noise: { shipping: setup.noise.shipping, wind: setup.noise.windMS, offset: terms ? Math.round(terms.selfNoise * 10) / 10 : 0 },
    reverb: { ...setup.reverb }, det: { mode: setup.det.mode || 'theory', pfaExp: setup.det.pfaExp ?? 4, T: setup.det.T ?? 10, manualDT: setup.det.manualDT ?? 10, sigma: setup.det.sigma ?? 3, threshold: 50, procGain: terms ? terms.procGain : (def.procGainDB || 0), activeLoss: def.active ? EP_ACTIVE_DT_EXTRA : 0 }, sonar: sensorUnit.sonar,
    target: { preset: 'custom', depth: Math.max(1, Math.round(depth)), TS, radiated, marker: markR ? { r: markR, z: Math.max(1, Math.round(depth)) } : null },
    platforms, sensorId: 'engSensor', targetId: markR ? 'engTarget' : null, secBearing: Math.round(brg * 10) / 10, rmax,
    // v73: plot depth: 4x the deeper of sensor and target (at least 1000 m) so the layer, duct and target depth are readable; the full water column
    // stays one control away (View > plot depth)
    zPlot: Math.max(1000, Math.ceil(4 * Math.max(depth || 0, sn.depth || 0) / 250) * 250) };
  const tTxt = !target || target.kind === 'heading' ? `along its heading ${eiBrg(brg)}` : target.kind === 'contact' ? `toward ${target.id} (${target.cls || ''}, est. ${eiKyd(markR)})` : `toward ${tname} (truth, ${eiKyd(markR)})`;
  const dTxt = from === 'contact' ? 'estimated' : from === 'truth' ? 'true' : 'assumed';
  const bannerText = `Section from ${u.name}'s ${sn.label} (${Math.round(sn.depth)} m) at ${eiT(frame.t)}, ${tTxt}; target depth ${Math.max(1, Math.round(depth))} m (${dTxt})`;
  // v73 engagement check: the contact this Section looks toward, whether this sensor reported it in the last 5 min, and (Show truth only) whether
  // it is a false contact; the Section readout uses it to explain a low single-look PD (ui/app.js engCheckCard).
  let check = null;
  if (target && target.kind === 'contact') {
    const cc = (frame[u.side] || []).find(c => c.id === target.id) || {}, fd = Object.values(cc.feeds || {}).filter(q => q && q.plat === u.id && (!q.key || q.key === sn.key) && frame.t - q.t <= 300).sort((a, b) => b.t - a.t)[0];
    check = { contactId: target.id, cls: target.cls || '', reported: !!fd, reportedMode: fd ? fd.mode || null : null, agoS: fd ? frame.t - fd.t : null, isFalse: opts.truth ? !!cc.isFalse : null, datum: cc.state === 'lost' };
  }
  return { setup, patch, bannerText, sensor: sn, depthFrom: from, terms, check };
}
