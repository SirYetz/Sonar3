// Built-in demonstration scenarios (generic, illustrative; every platform and number is a placeholder, not real data).
// Each returns a complete scenario document that goes through the normal parseScenario validation when loaded.
import { sonarFromPreset } from '../sim/sensors.js';
import { newFeature } from '../sim/oceanfeatures.js';
import { OCEAN_PRESETS } from '../physics/presets.js';
import { pbrDefaultProblem } from '../sim/plannerBarrier.js';
import { parDefaultProblem } from '../sim/plannerArea.js';
import { pprDefaultProblem } from '../sim/plannerProsecute.js';

const DEMO_NM = 1852, DEMO_KN = 1852 / 3600;
const demoShip = (id, name, side, kind, cls, xNm, yNm, z, course, kn, sonarKey) => ({ id, name, side, kind, cls, x: xNm * DEMO_NM, y: yNm * DEMO_NM, z, course, speed: kn * DEMO_KN, ...(sonarKey ? { sonar: sonarFromPreset(sonarKey) } : {}) });
const demoOcean = key => ({ ...((OCEAN_PRESETS[key] || {}).p || {}), preset: key, mode: 'parametric' });
const demoFeature = (list, key, xNm, yNm, extra = {}) => { const f = { ...newFeature(list, key, xNm * DEMO_NM, yNm * DEMO_NM, extra.bearing || 0), ...extra }; list.push(f); return f; };
// v9 documents: every unit owns its sonar; sensorId / targetId name the Section's sensor and target units.
const demoDoc = (name, state) => ({ format: 'sonar-tda-scenario', version: 9, name, app: 'Sonar TDA', state });

export const DEMO_SCENARIOS = [
  { key: 'convoy', label: 'Convoy screen across a boundary-current front (new Planner)',
    blurb: 'A merchant HVU crosses a strong warm front with a warm-core ring to the east. Three escorts and a helicopter; a nuclear submarine may be waiting. Opens the Planner: start from the "Screen an HVU" template.',
    build() {
      const features = []; demoFeature(features, 'wbcFront', 0, -5, { bearing: 70, name: 'Boundary-current front' }); demoFeature(features, 'warmRing', 30, 20, { name: 'Warm-core ring' });
      const platforms = [
        { ...demoShip('own', 'Escort 1', 'blue', 'surface', 'frigate', -6, -34, 0, 0, 14, 'vds'), sonar: { preset: 'vds', depth: 120, f: 3000, B: 300, DI: 22, SL: 215, beamV: 30, tilt: 0 } },
        demoShip('tgt1', 'Red submarine', 'red', 'submarine', 'submarineNuclear', 8, 10, 200, 200, 6, null),
        demoShip('hvu', 'Merchant HVU', 'blue', 'surface', 'merchant', 0, -40, 0, 0, 14, null),
        demoShip('dd2', 'Escort 2', 'blue', 'surface', 'destroyer', 6, -34, 0, 0, 14, 'vds'),
        demoShip('ff3', 'Escort 3', 'blue', 'surface', 'frigate', 0, -46, 0, 0, 14, 'hullLF'),
        demoShip('h1', 'Helo 1', 'blue', 'helicopter', 'helicopter', 0, -40, -150, 0, 0, 'dipping'),
      ];
      return demoDoc('Demo: convoy screen across a front', { ocean: demoOcean('midlatSummer'), area: { terrain: { type: 'flat', depth: 4000 }, features }, platforms, sensorId: 'own', targetId: 'tgt1', view: { planLayer: 'pd2', planOcean: 'none' }, planner: { hvuId: 'hvu' } });
    } },
  { key: 'gap', label: 'Barrier across a 20 nm gap (new Planner)',
    blurb: 'Two escorts (both on the western side, heading north) and a helicopter must guard a 20 nm gap with a boundary-current front running through it; a diesel submarine will try to slip north through it. Opens the new Planner on the Barrier mission.',
    build() {
      const features = []; demoFeature(features, 'wbcFront', 3, 0, { bearing: 20, name: 'Front through the gap' });
      const platforms = [
        { ...demoShip('own', 'Escort 1', 'blue', 'surface', 'frigate', -8, 5, 0, 0, 12, 'vds'), sonar: { ...sonarFromPreset('vds'), depth: 30 } },
        demoShip('tgt1', 'Red submarine', 'red', 'submarine', 'submarineDiesel', 2, -24, 120, 0, 5, null),
        demoShip('ff2', 'Escort 2', 'blue', 'surface', 'frigate', -4, 6, 0, 0, 12, 'hullLF'),
        demoShip('h1', 'Helo 1', 'blue', 'helicopter', 'helicopter', -8, 5, -150, 0, 0, 'dipping'),
      ];
      const state = { ocean: demoOcean('midlatSummer'), area: { terrain: { type: 'flat', depth: 1800 }, features }, platforms, sensorId: 'own', targetId: 'tgt1', view: { planLayer: 'pd1', planOcean: 'none' } };
      // the barrier line spans the gap: A 10 nm west, B 10 nm east of the area centre [placeholder geometry]
      const problem = { ...pbrDefaultProblem(state), line: { a: { x: -10 * DEMO_NM, y: 0 }, b: { x: 10 * DEMO_NM, y: 0 }, source: 'user' }, effort: 'quick' };
      problem.threat = { ...problem.threat, from: 'right', speedKn: [3, 7], depthM: [80, 260] };
      problem.constraints = { ...problem.constraints, buoys: { available: true, max: 4 } };
      state.planner2 = { v: 1, step: 2, problem, sig: '', assess: null, result: null, choice: 'rec' };
      return { format: 'sonar-tda-scenario', version: 11, name: 'Demo: barrier across a gap', app: 'Sonar TDA', state };
    } },
  { key: 'areabox', label: 'Area search: 30 x 20 nm box (new Planner)',
    blurb: 'Clear a 30 by 20 nm box: two escorts (one with a variable depth sonar) and a helicopter start on its southern edge; a diesel submarine may be loitering inside, with a cold ring in the north-east corner. Opens the new Planner on the Area search mission.',
    build() {
      const features = []; demoFeature(features, 'coldRing', 10, 6, { name: 'Cold ring', radius: 14000 });
      const platforms = [
        { ...demoShip('own', 'Escort 1', 'blue', 'surface', 'frigate', -10, -12, 0, 90, 12, 'vds'), sonar: { ...sonarFromPreset('vds'), depth: 30 } },
        demoShip('tgt1', 'Red submarine', 'red', 'submarine', 'submarineDiesel', 6, 4, 150, 270, 3, null),
        demoShip('ff2', 'Escort 2', 'blue', 'surface', 'frigate', 4, -12, 0, 90, 12, 'hullLF'),
        demoShip('h1', 'Helo 1', 'blue', 'helicopter', 'helicopter', -10, -12, -150, 0, 0, 'dipping'),
      ];
      const state = { ocean: demoOcean('midlatSummer'), area: { terrain: { type: 'flat', depth: 3000 }, features }, platforms, sensorId: 'own', targetId: 'tgt1', view: { planLayer: 'pd1', planOcean: 'none' } };
      // the search box: 30 nm east-west by 20 nm north-south about the area centre [placeholder geometry]
      const problem = { ...parDefaultProblem(state), area: { x0: -15 * DEMO_NM, y0: -10 * DEMO_NM, x1: 15 * DEMO_NM, y1: 10 * DEMO_NM, source: 'user' }, durationH: 4, effort: 'quick' };
      problem.threat = { ...problem.threat, behaviour: 'loiter', speedKn: [2, 6], depthM: [60, 250] };
      problem.constraints = { ...problem.constraints, buoys: { available: true, max: 8 } };
      state.planner2 = { v: 1, step: 2, problem, sig: '', assess: null, result: null, choice: 'rec' };
      return { format: 'sonar-tda-scenario', version: 11, name: 'Demo: area search in a 30 x 20 nm box', app: 'Sonar TDA', state };
    } },
  { key: 'prosecute', label: 'Prosecute a lost contact from a datum (new Planner)',
    blurb: 'A submarine was detected 30 minutes ago and lost. Two escorts, a helicopter and a sonobuoy pattern must regain it as the area of uncertainty grows.',
    build() {
      const platforms = [
        demoShip('own', 'Escort 1', 'blue', 'surface', 'frigate', -10, -12, 0, 45, 16, 'vds'),
        demoShip('tgt1', 'Red submarine', 'red', 'submarine', 'submarineDiesel', 10, 10, 100, 60, 6, null),
        demoShip('ff2', 'Escort 2', 'blue', 'surface', 'frigate', -2, -12, 0, 45, 16, 'hullLF'),
        demoShip('h1', 'Helo 1', 'blue', 'helicopter', 'helicopter', -10, -12, -150, 0, 0, 'dipping'),
      ];
      const state = { ocean: demoOcean('tropical'), area: { terrain: { type: 'seamount', depth: 4000, smX: 20 * DEMO_NM, smY: 25 * DEMO_NM, smHeight: 2500, smWidth: 4 * DEMO_NM }, features: [] }, platforms, sensorId: 'own', targetId: 'tgt1', view: { planLayer: 'pd2', planOcean: 'none' } };
      // the datum on the red submarine, reported 30 minutes ago with a 3 nm error [placeholder]; opens the Planner on step 2
      const problem = { ...pprDefaultProblem(state), effort: 'quick' };
      problem.datum = { ...problem.datum, timeLateMin: 30, errorNm: 3, courseDeg: null };
      state.planner2 = { v: 1, step: 2, problem, sig: '', assess: null, result: null, choice: 'rec' };
      return { format: 'sonar-tda-scenario', version: 11, name: 'Demo: prosecute from a datum', app: 'Sonar TDA', state };
    } },
];
/** Scenario document for a demo key, or null. */
export function demoScenario(key) { const d = DEMO_SCENARIOS.find(q => q.key === key); return d ? d.build() : null; }

// Living engagements (sim/engage.js played back by ui/engageui.js). The seeds were chosen by scanning seeds 1-50 of each built-in for runs that
// show the whole story (the engine's result does not depend on how time is sliced, so playback, batch rows and one-shot runs agree);
// tests/engageui.test.mjs re-checks that each seed still tells it. ui/engageui.js EU_DEFAULT_SEED is the convoy seed. Seeds and stories are for the
// FULL-PHYSICS acoustics (the playback default; 2026-11-20 rescan after detections moved to the real propagation; v65 2026-11-27 re-check after the tl.js beam fold: twoSubs 41 became a draw, now 25, the nearest seed with the same lesson; convoy and datum stories reworded to the new runs; v73b 2026-12-02 rescan after the tactics changes (firing-point datum, false-contact confirmation): barrier 13 -> 6, datum 7 -> 11, twoSubs 25 -> 36, convoy 17 kept with a new story; v89 2026-12-12 rescan after the v86 reverberation fix (boundary footprint and floor in tl.js, which changes active-sonar echoes off the seabed): barrier 6 -> 10, datum 11 -> 16, twoSubs 36 -> 8 (no seed of 1-30 is a blue win any more: with realistic seabed reverberation two submarines against a thinned screen get through or survive, so the lesson is now a draw), convoy 17 kept with a reworded story; v94 2026-12-12 re-check after the red submarine started choosing its depth from the layer (sim/engageDoctrine.js edRedDepths): convoy, datum and twoSubs unchanged, barrier 10 -> 17 with a new story): with Fast acoustics a seed tells another story.
export const ENGAGE_DEMOS = [
  { id: 'convoy', seed: 17, speed: 60, label: 'Convoy under submarine attack',
    line: 'Zig-zagging convoy crosses a boundary-current front; SAU detaches, helicopters dip and lay buoys, torpedoes both ways.',
    story: 'The SAU detaches early on a POSSUB HIGH contact that turns out to be clutter, while the real submarine closes the convoy; at T+01:24 it counter-fires at Escort 3, whose decoy seduces the torpedo while the HVU and the screen evade; the torpedo datum puts it on the plot at the firing point, Escort 3\'s towed array regains it and Helo 1 rings the datum with sonobuoys, but contact is lost again; at T+02:04 it fires at Escort 1, and this second torpedo datum makes it PROBSUB within two minutes: Helo 2\'s torpedo kills it at T+02:08, a win that took two salvoes.' },
  { id: 'barrier', seed: 17, speed: 60, label: 'Transit through a submarine barrier',
    line: 'MPA lays a buoy line on the shelf break; a nuclear submarine hides below the winter duct and attacks.',
    story: 'The buoy line has a POSSUB HIGH contact within ten minutes and the SAU and a helicopter go after it, but the submarine works below the winter surface duct and contact is lost and regained by Helo 1\'s buoys twice; at T+01:20 it counter-fires at Escort 1, whose decoy seduces the torpedo, and the torpedo datum makes it PROBSUB within two minutes; Escort 1 and Escort 2 fire back and miss, it counter-fires again at T+01:56, and that second torpedo datum confirms the track: Helo 1\'s torpedo kills it at T+02:02.' },
  { id: 'datum', seed: 16, speed: 120, label: 'Datum prosecution, lost contact',
    line: 'SAU and helicopter start from a 30-minute-old datum near a seamount; contact regained, lost and regained, then a close-range duel.',
    story: 'A helicopter rings the datum with sonobuoys and Escort 2\'s hull array regains the submarine within 20 minutes; contact is lost, Escort 1\'s towed array regains it and at T+00:47 it is POSSUB HIGH; as the SAU closes, the submarine counter-fires at Escort 1 from 3.4 kyd; Escort 1 fires back at once and the torpedo datum makes the submarine PROBSUB, but four decoys and the evasion do not save Escort 1: sunk at T+00:57, the price of closing a submarine that already holds you.' },
  { id: 'twoSubs', seed: 8, speed: 60, label: 'Two submarines',
    line: 'Two submarines against a thinned screen; one ahead, one on the flank inside a warm-core ring.',
    story: 'Escort 2 holds Submarine A to PROBSUB and its third lightweight torpedo kills it at T+01:47; Submarine B stays out on the flank in the warm-core ring; Helo 2 rings its datum with sonobuoys and an active buoy regains it at T+03:57, but it is lost again, counter-fires at a prosecuting escort at T+04:23 and slips away: the HVU transits unharmed, but one submarine is still at large when time runs out, a draw.' },
];
