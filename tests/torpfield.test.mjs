import { launchFrom, stepTorpedoes, seekerSenseFor, curveAt, curveHalfRange, SEEKER_SONAR, cleanSeeker, SEEKER_LIMITS, SEEKER_DEFAULT, MAX_TORPEDOES, isHostileTarget } from '../src/sim/torpfield.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); c ? pass++ : fail++; };
const own = { id: 'own', name: 'Own ship', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 5 };
const mk = (x, y) => ({ id: 'tgt1', name: 'C1', side: 'red', kind: 'submarine', x, y, z: 100, course: 0, speed: 0 });
ok('hostile = other side surface/sub only', isHostileTarget(mk(0, 0), 'blue') && !isHostileTarget(own, 'blue') && !isHostileTarget({ ...mk(0, 0), side: 'neutral' }, 'blue') && !isHostileTarget({ ...mk(0, 0), kind: 'buoy' }, 'blue'));
const s = seekerSenseFor(2000); ok('seeker curve: ~0.5 at range, near 1 close, near 0 far', Math.abs(s({ x: 0, y: 0 }, { x: 2000, y: 0 }) - 0.5) < 1e-9 && s({ x: 0, y: 0 }, { x: 200, y: 0 }) > 0.99 && s({ x: 0, y: 0 }, { x: 4000, y: 0 }) < 0.01);
const L = launchFrom([], own, 0, 0, { pattern: 'straight' }); ok('launch ok with id t1, depth 20, log entry', L.torp && L.torp.id === 't1' && L.torp.z === 20 && L.torp.log.length === 1);
let tl = [L.torp], ev = [], plat = [own, mk(0, 6000)];
for (let t = 0; t < 900; t += 10) { const r = stepTorpedoes(tl, 10, plat, { seed: 3 }); tl = r.torps; ev.push(...r.events); if (tl[0].status === 'hit') break; }
ok('hits a stationary target dead ahead', tl[0].status === 'hit', tl[0].status + ' t=' + tl[0].t);
ok('events in order: run-out, acquired, hit', ev.length >= 3 && /run-out/.test(ev[0].ev) && ev.some(e => /acquired/.test(e.ev)) && /hit/.test(ev[ev.length - 1].ev), JSON.stringify(ev.map(e => e.ev)));
const A = (() => { let t = [launchFrom([], own, 0, 0, { pattern: 'snake' }).torp]; for (let i = 0; i < 90; i++) t = stepTorpedoes(t, 10, plat, { seed: 3 }).torps; return t[0]; })(), B = (() => { let t = [launchFrom([], own, 0, 0, { pattern: 'snake' }).torp]; for (let i = 0; i < 90; i++) t = stepTorpedoes(t, 10, plat, { seed: 3 }).torps; return t[0]; })();
ok('same seed gives the same result', A.x === B.x && A.y === B.y && A.status === B.status);
const fine = (() => { let t = [launchFrom([], own, 0, 0, { pattern: 'straight' }).torp]; for (let i = 0; i < 600; i++) t = stepTorpedoes(t, 1, plat, { seed: 3 }).torps; return t[0]; })(), coarse = (() => { let t = [launchFrom([], own, 0, 0, { pattern: 'straight' }).torp]; for (let i = 0; i < 10; i++) t = stepTorpedoes(t, 60, plat, { seed: 3 }).torps; return t[0]; })();
ok('step size 1 s or 60 s ends in about the same place', Math.hypot(fine.x - coarse.x, fine.y - coarse.y) < 100 || (fine.status === 'hit' && coarse.status === 'hit'), `${fine.status}/${coarse.status}`);
let many = []; for (let i = 0; i < MAX_TORPEDOES; i++) many.push(launchFrom(many, own, 0, 0).torp); ok('cap on simultaneous torpedoes', !!launchFrom(many, own, 0, 0).error);
ok('no target: stays alive then expires on endurance, never hits', (() => { let t = [launchFrom([], own, 90, 0, { maxRange: 5000 }).torp]; for (let i = 0; i < 100; i++) t = stepTorpedoes(t, 10, [own], {}).torps; return t[0].status === 'expired'; })());
// ---- acoustic curve plumbing (the curve itself comes from the transmission-loss chain in the browser; here it is a synthetic table)
const tab = { dr: 50, pd: Array.from({ length: 161 }, (_, j) => j * 50 < 1000 ? 1 : 0) };
ok('curveAt interpolates and is 0 beyond the table', curveAt(tab, 500) === 1 && Math.abs(curveAt({ dr: 100, pd: [1, 0] }, 50) - 0.5) < 1e-9 && curveAt(tab, 9000) === 0 && curveAt(null, 5) === 0);
ok('curveHalfRange of a step at 1000 m is about 1000 m', Math.abs(curveHalfRange(tab) - 1000) <= 50 && curveHalfRange({ dr: 50, pd: [0.1, 0.2] }) === 0, String(curveHalfRange(tab)));
const sa = seekerSenseFor(2000, () => tab); ok('sense uses the curve when one is supplied, ignoring the fallback range', sa({ x: 0, y: 0 }, { x: 500, y: 0 }) === 1 && sa({ x: 0, y: 0 }, { x: 1500, y: 0 }) === 0);
const sn = seekerSenseFor(2000, () => null); ok('sense falls back to the logistic when the lookup has nothing', Math.abs(sn({ x: 0, y: 0 }, { x: 2000, y: 0 }) - 0.5) < 1e-9);
const run = (lookup, tgtY, tgtX = 0) => { let t = [launchFrom([], own, 0, 0, { pattern: 'straight' }).torp]; const pl = [own, mk(tgtX, tgtY)], evs = []; for (let i = 0; i < 90 && t[0].status !== 'hit'; i++) { const r = stepTorpedoes(t, 10, pl, { seed: 3, lookup }); t = r.torps; evs.push(...r.events); } return { t: t[0], evs }; };
const near = run(() => tab, 6000), none = run(() => ({ dr: 50, pd: [0, 0, 0] }), 6000, 400);
ok('with a 1 km curve a dead-ahead target is acquired inside 1 km and hit', near.t.status === 'hit' && near.evs.some(e => /acquired tgt1 at 0\.[0-9]|acquired tgt1 at 1\.0/.test(e.ev)), JSON.stringify(near.evs.map(e => e.ev)));
ok('with an all-zero curve a target 400 m off the track is never acquired or hit', none.t.status !== 'hit' && !none.evs.some(e => /acquired/.test(e.ev)));
ok('placeholder seeker sonar is an active generic set', SEEKER_SONAR.SL > 0 && SEEKER_SONAR.f > 0);
// ---- editable seeker settings
const cs = cleanSeeker({ f: '9000', B: 'x', DI: 99, SL: -5, beamH: 400, beamV: '' });
ok('cleanSeeker clamps, falls back on junk and keeps good values', cs.f === 9000 && cs.B === SEEKER_DEFAULT.B && cs.DI === 35 && cs.SL === 100 && cs.beamH === 180 && cs.beamV === SEEKER_DEFAULT.beamV, JSON.stringify(cs));
ok('cleanSeeker of nothing gives the defaults', JSON.stringify(cleanSeeker(null)) === JSON.stringify({ ...SEEKER_DEFAULT, tilt: 0 }) || Object.keys(SEEKER_LIMITS).every(k => cleanSeeker(undefined)[k] === SEEKER_DEFAULT[k]));
const LS = launchFrom([], own, 0, 0, { pattern: 'straight', seeker: { f: 8000, SL: 190, beamH: 30, beamV: 20 } }).torp;
ok('launch stores the cleaned seeker and sets the cone from its beams', LS.seeker.f === 8000 && LS.seeker.SL === 190 && LS.p.beamH === 30 && LS.p.beamV === 20 && LS.p.pattern === 'straight');
ok('launch without seeker settings uses the defaults (60 x 40 cone)', (() => { const q = launchFrom([], own, 0, 0).torp; return q.p.beamH === 60 && q.p.beamV === 40 && q.seeker.f === SEEKER_DEFAULT.f; })());
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
