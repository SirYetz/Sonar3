// Engagement inspection and the Section link (sim/engageInspect.js, ui/engsection.js patch): frame stand-in world == real world for the
// section setup; cards; and the Section view's transmission loss equals what the engagement physics used (engagePhysics tlUsed).
import { engCreateWorld, engStep, engFrame } from '../src/sim/engage.js';
import { engBuiltinScenarios, engValidateScenario, ENG_NM, ENG_SENSORS } from '../src/sim/engageScenarios.js';
import { engSectionSetup, epDepthBucket, epEnvOf, EP_QUALITY, EP_NZ, epCellOf, epLevelOf, epSectorOf, epRmaxAt } from '../src/sim/engagePhysics.js';
import { eiFrameWorld, eiUnitCard, eiContactCard, eiBuoyCard, eiSectionOptions, eiSectionPatch } from '../src/sim/engageInspect.js';
import { engsecPatchedSections, ENGSEC_KEYS } from '../src/ui/engsection.js';
import { euRecorder } from '../src/ui/engageui.js';
import { computeFieldJob } from '../src/physics/job.js';
import { sampleTL } from '../src/physics/tl.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY } from '../src/physics/environment.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
import { radialBathy, radialWater } from '../src/sim/radial.js';
import { activeFeatures } from '../src/sim/oceanfeatures.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' ' + i : '')); c ? pass++ : fail++; };
const clone = o => JSON.parse(JSON.stringify(o));

// ---- 1. frame stand-in world gives the same section setup as the real world (fast acoustics: the setup does not depend on them) ----
{
  const R = euRecorder('convoy', 17, 'fast'); R.step(360);
  const W = R.world, F = R.frames[R.frames.length - 1], S = W.scenario, fw = eiFrameWorld(S, F, W.physics);
  ok('frame is at the world time', F.t === W.t && W.t >= 3600, `${F.t} ${W.t}`);
  let same = 0, n = 0, bad = '';
  const cid = (W.pictures.blue.contacts.find(c => c.state !== 'dropped') || {}).id;
  for (const p of W.platforms.filter(q => q.inPlay)) for (const b of [0, 47, 300]) {
    const a = engSectionSetup(W, p.id, b, { contactId: cid }), c = engSectionSetup(fw, p.id, b, { contactId: cid }); n++;
    if (JSON.stringify(a) === JSON.stringify(c)) same++; else if (!bad) bad = p.id;
  }
  ok('engSectionSetup(frame world) === engSectionSetup(world) for every unit and bearing', same === n, `${same}/${n} ${bad}`);
  // buoys: the barrier MPA lays its line from T+0
  const RB = euRecorder('barrier', 13, 'fast'); RB.step(120); const WB = RB.world, FB = RB.frames[RB.frames.length - 1], fwb = eiFrameWorld(WB.scenario, FB, WB.physics);
  const bu = WB.buoys.find(b => b.alive);
  if (bu) { const a = engSectionSetup(WB, bu.id, 90), c = engSectionSetup(fwb, bu.id, 90); ok('buoy section setup: its hydrophone, same from the frame', a && a.sensors.length === 1 && a.sensors[0].key === bu.type && JSON.stringify(a) === JSON.stringify(c), a && a.sensors[0].depth); }
  else ok('barrier: a buoy is in the water at T+20 min', false);
  // cards
  const esc = eiUnitCard(S, F, 'esc2', { truth: false });
  ok('unit card: position, course/speed, doing, damage rows', esc && ['Position', 'Course / speed', 'Doing', 'Damage'].every(k => esc.rows.some(r => r[0] === k)), esc && esc.rows.map(r => r[0]).join());
  ok('unit card: sensors with depths (hull 6 m, VDS 100 m)', esc && esc.sensors.some(s => s.key === 'hull' && s.depth === 6) && esc.sensors.some(s => s.key === 'vds' && s.depth === 100), JSON.stringify(esc && esc.sensors));
  ok('unit card: stores (torpedoes and decoys of the load)', esc && esc.stores.some(t => /of 6 lightweight torpedo/.test(t)) && esc.stores.some(t => /decoys/.test(t)), esc && esc.stores.join('; '));
  ok('red unit card hidden without truth, shown with it', eiUnitCard(S, F, 'sub1', { truth: false }) === null && !!eiUnitCard(S, F, 'sub1', { truth: true }));
  const helo = F.platforms.find(p => p.kind === 'helicopter'), hc = eiUnitCard(S, F, helo.id, {});
  ok('helicopter card: fuel and dipping sonar', hc && hc.rows.some(r => r[0] === 'Fuel' && /min remaining/.test(r[1])) && hc.sensors.some(s => s.key === 'dip'), JSON.stringify(hc && hc.rows));
  if (cid) {
    const c0 = eiContactCard(S, F, 'blue', cid, { truth: false }), c1 = eiContactCard(S, F, 'blue', cid, { truth: true });
    ok('contact card: history rows (first detected, last updated, detected by (v70) or reported by)', c0 && ['First detected', 'Last updated'].every(k => c0.rows.some(r => r[0] === k)) && c0.rows.some(r => r[0] === 'Detected by' || r[0] === 'Reported by'), JSON.stringify(c0 && c0.rows.map(r => r[0])));
    ok('contact card: truth row only with Show truth', !c0.rows.some(r => r[0] === 'Truth') && c1.rows.some(r => r[0] === 'Truth'));
    const o = eiSectionOptions(S, F, 'esc2', { truth: false });
    ok('section options: sensors of the unit and the side\'s contacts, no truth units', o && o.sensors.map(s => s.key).join() === 'hull,vds' && o.targets.some(t => t.kind === 'contact' && t.id === cid) && !o.targets.some(t => t.kind === 'unit') && o.targets.some(t => t.kind === 'heading'));
    ok('section options with truth add the true submarine', eiSectionOptions(S, F, 'esc2', { truth: true }).targets.some(t => t.kind === 'unit' && t.id === 'sub1'));
    const tg = o.targets.find(t => t.id === cid), r = eiSectionPatch(S, F, 'esc2', 'vds', tg);
    ok('patch: VDS at its depth, marker at the estimated range, bearing, engagement ocean and area', r && r.patch.sonar.depth === 100 && r.patch.sonar.f === ENG_SENSORS.vds.f && Math.abs(r.patch.target.marker.r - tg.rangeM) < 1e-6 && Math.abs(r.patch.secBearing - Math.round(tg.bearing * 10) / 10) < 1e-9 && r.patch.area.features.length === S.area.features.length && r.patch.ocean.surfaceTemp === S.ocean.surfaceTemp, r && r.bannerText);
    ok('patch: target depth from the contact estimate or doctrine (not truth)', r.depthFrom === 'contact' || r.depthFrom === 'doctrine', r.depthFrom);
  }
  const bc = bu ? eiBuoyCard(WB.scenario, FB, FB.buoys[0].id) : null; ok('buoy card: life and depth', bc && bc.rows.some(r => r[0] === 'Life') && bc.rows.some(r => r[0] === 'Hydrophone depth' && / m$/.test(r[1])), JSON.stringify(bc && bc.rows));
}

// ---- 2. Section TL == engagement TL (full physics, a front across the path) ----
{
  const base = engBuiltinScenarios().convoy;
  const scn = { ...base, script: [], convoy: null, victory: { red: 'anyShipSunk' }, platforms: [
    { id: 'esc', name: 'Escort', side: 'blue', role: 'escort', cls: 'frigate', x: 0.37 * ENG_NM, y: 8.2 * ENG_NM, course: 10, speedKn: 10, sensors: ['hull', 'towed'], weapons: { lwt: 2 } },
    { id: 'sub', name: 'Sub', side: 'red', role: 'sub', cls: 'submarineDiesel', x: 1.9 * ENG_NM, y: 13.6 * ENG_NM, course: 180, speedKn: 4, depthM: 120, sensors: ['subBow'], weapons: { hwt: 2 }, placed: true }] };
  const W = engCreateWorld(scn, 3, { physics: 'full', snapEvery: Infinity }), S = W.scenario, F = engFrame(W);
  const o = eiSectionOptions(S, F, 'esc', { truth: true }), tg = o.targets.find(t => t.kind === 'unit' && t.id === 'sub');
  const user = { ocean: { ...clone(DEFAULT_OCEAN), preset: 'midlatSummer' }, area: clone(DEFAULT_AREA), bathy: { ...DEFAULT_BATHY }, noise: { shipping: 0.5, wind: 5, offset: 0 }, reverb: { enabled: true }, det: { mode: 'theory' }, target: { preset: 'nuclearSub', depth: 150 }, view: { rmax: 50000, quality: 'standard' }, rangeDep: { enabled: true }, platforms: [], sensorId: 'own', targetId: null, sonar: {} };
  // the Section's own pipeline (ui/app.js secBathy, secRangeDep, jobParams) on the patched state
  const sectionTL = (st, bearing, q, zt, r, rmax) => {
    const o0 = st.platforms.find(p => p.id === st.sensorId), T = st.area.terrain, b = Math.round(bearing * 10) / 10;
    const bathy = T.type === 'flat' ? { ...st.bathy, type: 'flat', depth: T.depth } : radialBathy(st.area, st.bathy, o0.x, o0.y, b, rmax);
    const rangeDep = activeFeatures(st.area).length ? radialWater(st.area, st.ocean, o0.x, o0.y, b, rmax) : st.rangeDep;
    const res = computeFieldJob({ ocean: st.ocean, bathy, rangeDep, rmax, fHz: st.sonar.f, windMS: st.noise.wind, zs: st.sonar.depth, q, beamV: st.sonar.beamV, tilt: 0, shadowFloor: 30, rays: false });
    return sampleTL(res.field, r, zt);
  };
  for (const key of ['towed', 'hull']) {
    const r = eiSectionPatch(S, F, 'esc', key, tg), st = engsecPatchedSections(user, r.patch);
    ok(`${key}: patched sections cover the saved keys`, ENGSEC_KEYS.every(k => k in st));
    ok(`${key}: Section environment is the engagement's (ocean, terrain, features, bottom, wind)`, JSON.stringify(st.area.features) === JSON.stringify(S.area.features) && st.area.terrain.depth === S.area.terrain.depth && st.bathy.bottomType === S.bottom.type && st.noise.wind === S.env.windMS && ['surfaceTemp', 'mixedLayerDepth', 'thermoclineThickness', 'deepTemp'].every(k => st.ocean[k] === S.ocean[k]));
    const def = ENG_SENSORS[key], zt = r.patch.target.depth, R = tg.rangeM, x = F.platforms[0].x, y = F.platforms[0].y;
    const used = W.provider.tlUsed({ f: def.f, depth: epDepthBucket(r.patch.sonar.depth), beamV: def.beamV, act: !!def.active }, zt, x, y, tg.bearing, R);
    // (a) identical environment: the Section pipeline run at the engagement's quantised geometry and grid reproduces the engagement field
    const lvl = epLevelOf(R), c = epCellOf(x, y, lvl), sec = epSectorOf(tg.bearing), Q = used.depth < 30 ? EP_QUALITY.shallowSrc : EP_QUALITY.deepSrc, rmaxQ = epRmaxAt(def.f, lvl);
    const stQ = { ...st, platforms: [{ ...st.platforms[0], x: c.cx, y: c.cy }], sonar: { ...st.sonar, depth: used.depth } };
    const rq = Math.hypot(x + R * Math.sin(tg.bearing * Math.PI / 180) - c.cx, y + R * Math.cos(tg.bearing * Math.PI / 180) - c.cy);
    const usedQ = W.provider.tlUsed({ f: def.f, depth: used.depth, beamV: def.beamV, act: !!def.active }, zt, x, y, tg.bearing, R);
    const tq = sectionTL(stQ, sec.b, { nRays: Q.nRays, ds: Q.ds, nr: EP_QUALITY.nr, nz: Math.round(EP_NZ * 4500 / 620) }, used.zBucket, R, rmaxQ);
    ok(`${key}: same environment: Section pipeline at the engagement geometry within 0.1 dB of the engagement TL (${used.TL.toFixed(1)} dB)`, Math.abs(tq - usedQ.TL) <= 0.1, `section ${tq.toFixed(2)} engagement ${usedQ.TL.toFixed(2)} (range ${R.toFixed(0)} m vs from cell ${rq.toFixed(0)})`);
    // (b) the Section as opened (true position and bearing, actual depth, standard quality, full range): within the quantisation tolerance
    const tl = sectionTL(st, r.patch.secBearing, { nRays: 1500, nr: 500, nz: 220 }, zt, R, r.patch.rmax);
    ok(`${key}: Section TL at the contact range within 4 dB of the engagement's (cell ${(epLevelOf(R) === 0 ? 2 : 4)} nm, sector 10 deg, depth bucket, quality)`, Math.abs(tl - used.TL) <= 4, `section ${tl.toFixed(2)} engagement ${used.TL.toFixed(2)} dB at ${(R / 914.4).toFixed(1)} kyd, ${zt} m`);
  }
}
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
