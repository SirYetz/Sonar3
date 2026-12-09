// v73: datum regain gate on a passive bearing's LINE, torpedo-datum priority, and the Section's engagement levels (esPairTerms, eiSectionPatch).
import { esDatumGate, esPairTerms, esPairSE } from '../src/sim/engageSense.js';
import { edBlueThreat } from '../src/sim/engageDoctrine.js';
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { ENG_SENSORS } from '../src/sim/engageScenarios.js';
import { snrPassive, activeSE, fomPassive, fomActive } from '../src/physics/detection.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const D2R = Math.PI / 180, KYD = 914.4;
const world = { t: 100, scenario: {} };
const datum = { state: 'lost', datum: { x: 0, y: 0, t: 100, r0: 2000 } };
// a towed-array bearing from 30 kyd east of the datum, pointing at the datum (west): passes; pointing north: rejected, though its range-guess spread is huge
const m = (brgDeg, rGuess) => ({ kind: 'bearing', sx: 30 * KYD, sy: 0, bearing: brgDeg * D2R, sb: 2 * D2R, rGuess, rSd: 0.6 * rGuess });
const mpOf = q => ({ x: q.sx + q.rGuess * Math.sin(q.bearing), y: q.sy + q.rGuess * Math.cos(q.bearing), sd: 0.6 * q.rGuess });
{ const q = m(270, 9000), g = esDatumGate(world, datum, mpOf(q), 10, q); ok('bearing line through the datum passes, with the range along the line', g.d < 1 && g.d <= g.gate && Math.abs(g.along - 30 * KYD) < 1, JSON.stringify(g)); }
{ const q = m(315, 40 * KYD), g = esDatumGate(world, datum, mpOf(q), 10, q), old = esDatumGate(world, datum, mpOf(q), 10);
  ok('bearing line passing 21 kyd from the datum is rejected (the pre-v73 point gate let it through)', g.d > g.gate && old.d <= old.gate, JSON.stringify([g, old])); }
{ const q = m(90, 9000), g = esDatumGate(world, datum, mpOf(q), 10, q); ok('datum behind the sensor: distance to the sensor, rejected', g.d > g.gate && g.along === 0); }
{ const fx = { kind: 'fix' }, g = esDatumGate(world, datum, { x: 1000, y: 0, sd: 300 }, 10, fx); ok('active fix: point gate as before', g.d === 1000 && g.d <= g.gate); }
// optional procGain / activeLoss terms default to 0 (every pre-v73 caller unchanged)
{ const cfg = { targetNoiseSL: 120, sourceLevel: 220, targetTS: 10, reverbDT: 6 }, nl = { NLeff: 60 }, pd = { DT50: 5 };
  const p0 = snrPassive(cfg, nl, 50), a0 = activeSE(cfg, nl, pd, 80).se, p1 = snrPassive({ ...cfg, procGainDB: 12 }, nl, 50), a1 = activeSE({ ...cfg, activeLossDB: 15 }, nl, pd, 80).se;
  ok('processing gain adds to passive SNR, active loss subtracts from active SE, FOMs follow', p1 - p0 === 12 && Math.abs(a0 - a1 - 15) < 1e-9 && fomPassive({ ...cfg, procGainDB: 12 }, nl, pd) - fomPassive(cfg, nl, pd) === 12 && Math.abs(fomActive(cfg, nl, pd) - fomActive({ ...cfg, activeLossDB: 15 }, nl, pd) - 7.5) < 1e-9); }
// esPairTerms is what esPairSE uses (fast physics): SE recomposed from the terms matches
{ const w = engCreateWorld('convoy', 3, { physics: 'fast', snapEvery: Infinity }); engStep(w, 60);
  const esc = w.platforms.find(p => p.side === 'blue' && (p.sensors || []).includes('towed')), sub = w.platforms.find(p => p.side === 'red'), def = ENG_SENSORS.towed;
  const T = esPairTerms(w, esc, def, 150, esc.x, esc.y, { ...sub, x: esc.x + 5000, y: esc.y, z: 150 }, 'passive'), r = esPairSE(w, esc, def, 150, esc.x, esc.y, { ...sub, x: esc.x + 5000, y: esc.y, z: 150 }, 'passive');
  ok('esPairTerms: towed array terms (processing gain 12 dB, finite level, self-noise >= 0)', T.procGain === 12 && Number.isFinite(T.radiated) && T.selfNoise >= 0 && Math.abs(T.r - 5000) < 1e-6, JSON.stringify(T).slice(0, 200));
  ok('esPairSE still returns a result for the pair', !!r && Number.isFinite(r.se)); }
// torpedo-datum priority: a fresh torpedo datum outranks a held POSSUB HIGH elsewhere; a held PROBSUB elsewhere outranks it
{ const w = engCreateWorld('convoy', 3, { physics: 'fast', snapEvery: Infinity }); engStep(w, 60);
  const P = w.pictures.blue; P.contacts.length = 0;
  const held = { id: 'H1', state: 'held', cls: 'probable', everProbable: true, lastT: w.t, track: { t: w.t, x: [50000, 50000, 0, 0], P: null }, datum: null };
  const td = { id: 'T1', state: 'lost', cls: 'lost', everProbable: true, lastT: w.t, track: null, datum: { x: 0, y: 0, t: w.t, r0: 4000 }, torpDatum: { t: w.t, x: 0, y: 0 } };
  P.contacts.push(held, td);
  ok('fresh torpedo datum outranks a POSSUB HIGH held 38 nm away', edBlueThreat(w) === td);
  held.cls = 'certain'; ok('a held PROBSUB elsewhere outranks it', edBlueThreat(w) === held);
  held.cls = 'probable'; td.torpDatum.t = w.t - 4000; ok('after 30 min the ordinary ranking returns', edBlueThreat(w) === held); }
console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
