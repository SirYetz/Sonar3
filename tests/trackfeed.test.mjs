import { drawMeasurements, newStore, feedTracks, bearingSigmaDeg, rangeSigmaM } from '../src/sim/trackfeed.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const D = Math.PI / 180, near = (a, b, t) => Math.abs(a - b) <= t;
const ent = (o = {}) => ({ pairId: 's>c', contactId: 'c', sensorId: 's', sx: 0, sy: 0, tx: 10000, ty: 0, range: 10000, bearing: 90, pd1: 1, pd2: 0, valid: true, inRange: true, DI: 18, SL: 0, ...o });
ok('bearing sd by array gain; range sd', bearingSigmaDeg(20) === 1.5 && bearingSigmaDeg(10) === 3 && bearingSigmaDeg(5) === 5 && bearingSigmaDeg(0) === 8 && rangeSigmaM(1000) === 20 && rangeSigmaM(10000) === 100);
{ const a = drawMeasurements(120, [ent()], 5), b = drawMeasurements(120, [ent()], 5), c = drawMeasurements(120, [ent()], 6), d = drawMeasurements(180, [ent()], 5); ok('same seed, pair and time give the same draw; another seed or time gives another', JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) !== JSON.stringify(c) && JSON.stringify(a) !== JSON.stringify(d)); }
{ const A = drawMeasurements(0, [ent({ pairId: 'a>c' }), ent({ pairId: 'b>c', sensorId: 'b' })], 3), B = drawMeasurements(0, [ent({ pairId: 'b>c', sensorId: 'b' }), ent({ pairId: 'a>c' })], 3); ok('draws do not depend on the order pairs are processed', JSON.stringify(A.find(m => m.sensorId === 's')) === JSON.stringify(B.find(m => m.sensorId === 's')) && A.length === 2); }
ok('pd 0 never detects; pd 1 always detects (passive)', drawMeasurements(0, [ent({ pd1: 0 })]).length === 0 && drawMeasurements(0, [ent({ pd1: 1 })]).length === 1);
ok('out of range or invalid entries give no measurement', drawMeasurements(0, [ent({ inRange: false }), ent({ valid: false })]).length === 0);
{ const m = drawMeasurements(0, [ent({ pd1: 1, pd2: 1, SL: 200 })])[0]; ok('active detection gives a fix (preferred over passive)', m.kind === 'fix' && Math.hypot(m.z.x - 10000, m.z.y) < 1000); const p = drawMeasurements(0, [ent({ pd1: 1, pd2: 1, SL: 0 })])[0]; ok('a sensor with source level 0 cannot make an active fix: passive bearing instead', p.kind === 'bearing'); }
{ let n = 0, sum = 0, ss = 0, nn = 4000; for (let i = 0; i < nn; i++) { const m = drawMeasurements(i * 60, [ent()], 9)[0]; const e = (m.bearing - 90 * D) / D; sum += e; ss += e * e; n++; }
  ok('passive bearing error: mean ~0, sd ~ 1.5 deg for DI 18', near(sum / n, 0, 0.1) && near(Math.sqrt(ss / n), 1.5, 0.1), `${(sum / n).toFixed(3)} / ${Math.sqrt(ss / n).toFixed(2)}`); }
{ let hits = 0, nn = 4000; for (let i = 0; i < nn; i++) hits += drawMeasurements(i * 60, [ent({ pd1: 0.3 })], 2).length; ok('detection rate matches pd (0.3 -> within 0.03)', near(hits / nn, 0.3, 0.03), (hits / nn).toFixed(3)); }
// End-to-end: a target on a steady course, two sensors, tracks form and follow it
{ const store = newStore(), v = [4, 3]; let lastErr = NaN, confirmedAt = null;
  for (let k = 0; k <= 60; k++) { const t = k * 60, tx = 15000 + v[0] * t, ty = 12000 + v[1] * t, es = [[0, 0, 's1'], [20000, 0, 's2']].map(([sx, sy, id]) => ({ pairId: id + '>c', contactId: 'c', sensorId: id, sx, sy, tx, ty, range: Math.hypot(tx - sx, ty - sy), bearing: ((Math.atan2(tx - sx, ty - sy) / D) + 360) % 360, pd1: 0.8, pd2: 0.5, valid: true, inRange: true, DI: 18, SL: k % 2 ? 200 : 0 }));
    feedTracks(store, t, drawMeasurements(t, es, 4), { c: { x: tx, y: ty } }); const h = store.tracks.c && store.tracks.c.hist[store.tracks.c.hist.length - 1]; if (h && h.status === 'confirmed' && confirmedAt === null) confirmedAt = t; if (h) lastErr = h.err; }
  const h = store.tracks.c.hist; ok('track is confirmed within a few minutes and ends close to the target (< 600 m)', confirmedAt !== null && confirmedAt <= 300 && lastErr < 600, `confirmed at ${confirmedAt} s, final error ${lastErr.toFixed(0)} m`);
  ok('history has one entry per step, with times increasing and the ellipse shrinking', h.length === 61 && h.every((e, i) => i === 0 || e.t > h[i - 1].t) && h[60].major < h[0].major, `${h[0].major.toFixed(0)} -> ${h[60].major.toFixed(0)} m`);
  ok('estimated velocity close to truth (5 m/s)', near(h[60].speed, 5, 0.6), h[60].speed.toFixed(2)); }
// Loss and restart
{ const store = newStore(), e = ent({ pd1: 1 }); feedTracks(store, 0, drawMeasurements(0, [e], 1), {}); feedTracks(store, 60, drawMeasurements(60, [e], 1), {}); for (let t = 120; t <= 900; t += 60) feedTracks(store, t, [], {});
  const last = store.tracks.c.hist[store.tracks.c.hist.length - 1]; ok('no detections for over 10 minutes: track is lost', last.status === 'lost', last.status); feedTracks(store, 960, drawMeasurements(960, [e], 1), {}); const h = store.tracks.c.hist; ok('a new detection after loss starts a new track, history keeps a break marker', h.some(x => x.brk) && h[h.length - 1].status === 'tentative', h[h.length - 1].status); }
// No detections at all: no tracks
{ const store = newStore(); feedTracks(store, 0, [], {}); ok('no measurements -> no tracks', Object.keys(store.tracks).length === 0); }
console.log(fails ? fails + ' FAILED' : 'All trackfeed tests passed'); process.exit(fails ? 1 : 0);
