// v94: the red submarine chooses its depth from the water (sim/engageDoctrine.js edLayer, edRedDepths, edRedEvadeDepth).
import { edLayer, edRedDepths, edRedEvadeDepth } from '../src/sim/engageDoctrine.js';
import { ENG_RED_DOCTRINE, ENG_BLUE_DOCTRINE, engBuiltinScenarios } from '../src/sim/engageScenarios.js';
import { runEngagement } from '../src/sim/engage.js';
import { DEFAULT_OCEAN } from '../src/physics/environment.js';
import { DEFAULT_AREA } from '../src/sim/area.js';
let fails = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : ' :: ' + (d ?? ''))); if (!c) fails++; };
const clone = o => JSON.parse(JSON.stringify(o));
const W = (opts = {}) => ({ scenario: { doctrine: { red: { ...ENG_RED_DOCTRINE, ...(opts.red || {}) }, blue: ENG_BLUE_DOCTRINE }, area: opts.area || null, ocean: opts.ocean || null }, provider: { name: opts.provider || 'analytic' }, env: { layerDepthM: opts.layer ?? 100 } });
const sub = { cls: 'submarineNuclear', x: 0, y: 0, z: 100 };
{
  const R = edRedDepths(W({ layer: 100 }), sub);
  ok('layer 100 m: quiet approach and evasion under it (>= SLD + 50)', R.layer && R.quiet >= 150 && R.evade >= 150 && R.below === 150, JSON.stringify(R));
  ok('layer 100 m: patrol 80 m is within 20 m of the layer, kept', R.patrol === 80, R.patrol);
  const R2 = edRedDepths(W({ layer: 90 }), sub); ok('layer 90 m: patrol 80 m straddles it and moves up clear of it', R2.patrol === 70, R2.patrol);
  const R3 = edRedDepths(W({ layer: 180 }), sub); ok('deep layer 180 m: quiet goes under it (270 m), not 150 m inside it', R3.quiet === 270 && R3.evade === 270, JSON.stringify(R3));
  const F = edRedDepths(W({ layer: 180, red: { useLayer: false } }), sub); ok('useLayer false: the fixed doctrine depths', F.quiet === 150 && F.evade === 250 && F.patrol === 80, JSON.stringify(F));
  const N = edRedDepths(W({ layer: 10 }), sub); ok('a 10 m layer is no layer: fixed depths', !N.layer && N.quiet === 150, JSON.stringify(N));
}
{
  const area = { ...clone(DEFAULT_AREA), terrain: { ...clone(DEFAULT_AREA.terrain), type: 'flat', depth: 140 } };
  const R = edRedDepths(W({ layer: 100, area }), sub);
  ok('140 m of water, 100 m layer: no room under it, keep low near the seabed (110 m)', R.quiet === 110 && R.evade === 110 && /seabed/.test(R.why), JSON.stringify(R));
  const D = edRedDepths(W({ layer: 40, area }), sub); ok('140 m of water, 40 m layer: under the layer but 30 m off the seabed', D.quiet === 110 && D.deepest === 110, JSON.stringify(D));
}
{
  const w = W({ layer: 60 });
  ok('evade from a hull sonar: under the layer', edRedEvadeDepth(w, sub, { kind: 'ship' }).z === 250);
  const dip = edRedEvadeDepth(w, sub, { kind: 'dip' }); ok('evade from a dipping sonar (~150 m) with room: 150 m under the dome', dip.z === 300 && /dipping/.test(dip.why), JSON.stringify(dip));
  const area = { ...clone(DEFAULT_AREA), terrain: { ...clone(DEFAULT_AREA.terrain), type: 'flat', depth: 250 } };
  const ds = edRedEvadeDepth(W({ layer: 60, area }), sub, { kind: 'dip' }); ok('250 m of water against a dipper (~150 m): no room under it, up into the layer', ds.z === 30 && /up into the layer/.test(ds.why), JSON.stringify(ds));
}
{
  const ocean = { ...clone(DEFAULT_OCEAN), mixedLayerDepth: 120 };
  const L = edLayer(W({ provider: 'full', ocean }));
  ok('full physics: the layer read off the scenario profile (mixed layer 120 m)', L.from === 'profile' && Math.abs(L.sld - 120) <= 20 && L.blg < 0, JSON.stringify(L));
}
{
  const B = engBuiltinScenarios(), S = Array.isArray(B) ? B.find(s => s.id === 'convoy') : B.convoy || Object.values(B)[0];
  const R = runEngagement(S, 17, { physics: 'fast' }), ev = (R.events || R.world && R.world.events || []).filter(e => e.side === 'red' && /quiet at \d+ m for the approach/.test(e.text || ''));
  ok('a played-out engagement logs the submarine going quiet under the layer', ev.length >= 1, `${ev.length} events`);
}
if (fails) process.exit(1); else console.log('All red layer tests passed');
