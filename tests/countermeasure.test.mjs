import { deployDecoy, decoyTargets, decoyActive, evasionOrder, cleanDecoy, DECOY_DEFAULTS } from '../src/sim/countermeasure.js';
import { launchFrom, stepTorpedoes } from '../src/sim/torpfield.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); c ? pass++ : fail++; };
const own = { id: 'own', name: 'Own ship', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 5 };
const red = { id: 'tgt1', name: 'C1', side: 'red', kind: 'submarine', x: 0, y: 6000, z: 100, course: 0, speed: 0 };
ok('cleanDecoy clamps and defaults', (() => { const c = cleanDecoy({ TS: 999, life: 'x' }); return c.TS === 60 && c.life === DECOY_DEFAULTS.life; })());
const d1 = deployDecoy([], red, 100, { TS: 35, life: 300 }); ok('deploy: id d1 at the platform, depth at least 5 m, side kept, TS and life from params', d1.decoy.id === 'd1' && d1.decoy.x === 0 && d1.decoy.y === 6000 && d1.decoy.z === 100 && d1.decoy.side === 'red' && d1.decoy.TS === 35 && d1.decoy.life === 300);
ok('surface platform decoy sits at 5 m', deployDecoy([], { ...own, z: 0 }, 0).decoy.z === 5);
ok('decoy live only inside its life', decoyActive(d1.decoy, 100) && decoyActive(d1.decoy, 399) && !decoyActive(d1.decoy, 400) && !decoyActive(d1.decoy, 99));
ok('decoyTargets marks decoys and drops expired ones', decoyTargets([d1.decoy], 200)[0].decoy === true && decoyTargets([d1.decoy], 200)[0].ts === 35 && decoyTargets([d1.decoy], 500).length === 0);
let list = []; for (let i = 0; i < DECOY_DEFAULTS.maxActive; i++) list.push(deployDecoy(list, red, 0).decoy); ok('cap on simultaneous decoys, but expired ones free a slot', !!deployDecoy(list, red, 10).error && !deployDecoy(list, red, 10000).error);
ok('ids are never reused', deployDecoy(list, red, 10000).decoy.id === 'd' + (DECOY_DEFAULTS.maxActive + 1));
// evasion
const t = { x: 0, y: 1000, course: 90, speed: 3 }, torp = { x: 0, y: 0 }, e = evasionOrder(t, torp, { speed: 12 });
ok('evasion turns away: course is 45 degrees off the direct-away bearing (000) on the side nearer the current course', Math.abs(e.course - 45) < 1e-9, String(e.course));
ok('evasion speed is at least the ordered speed and never slows a faster ship', e.speed === 12 && evasionOrder({ ...t, speed: 20 }, torp, { speed: 12 }).speed === 20);
ok('evasion from the other side', Math.abs(evasionOrder({ ...t, course: 270 }, torp).course - 315) < 1e-9);
// seduction: a decoy nearer the torpedo than the ship is chosen, and the weapon is spent on it
const mkRun = (decoys, tgt = red) => { let tl = [launchFrom([], own, 0, 0, { pattern: 'straight' }).torp], ev = []; for (let i = 0; i < 80 && !['hit', 'expired'].includes(tl[0].status); i++) { const r = stepTorpedoes(tl, 10, [own, tgt], { seed: 3, decoys }); tl = r.torps; ev.push(...r.events.map(x => x.ev)); } return { tp: tl[0], ev }; };
const base = mkRun([]); ok('without a decoy the torpedo kills the stationary submarine ahead', base.tp.status === 'hit', JSON.stringify(base.ev));
const dd = { id: 'd1', x: 0, y: 3000, z: 100, side: 'red', t0: 0, TS: 30, life: 3600, from: 'C1', fromId: 'tgt1' };
const sed = mkRun([dd]); ok('a decoy placed ahead on the track is acquired first and the torpedo detonates on it', sed.tp.status === 'expired' && sed.ev.some(e => /detonated on decoy d1/.test(e)) && !sed.ev.some(e => /^hit/.test(e)), JSON.stringify(sed.ev));
const own2 = mkRun([{ ...dd, side: 'blue' }]); ok('a decoy of the torpedo\'s own side is ignored', own2.tp.status === 'hit', JSON.stringify(own2.ev));
const exp = mkRun([{ ...dd, life: 5 }]); ok('an expired decoy no longer attracts the torpedo', exp.tp.status === 'hit', JSON.stringify(exp.ev));
const lat = mkRun([{ ...dd, x: 150, y: 3500 }]); ok('a decoy off the track is picked by the seeker (acquired d1), homed on and detonated on, the submarine survives', lat.ev.some(e => /acquired d1/.test(e)) && lat.tp.status === 'expired' && lat.ev.some(e => /detonated on decoy d1/.test(e)), JSON.stringify(lat.ev));
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
