// From detection probabilities to tracks (pure). At each sample time every sensor-contact pair has a passive and an active probability of detection
// (pd1, pd2). Here each pair draws its detections at random (seeded: the same seed, pair and time always give the same draw, whatever order they are
// processed in), turns detections into measurements with sensor-dependent errors, and feeds one tracker per contact.
//   * active detection  -> position FIX from range and bearing (range sd = max(20 m, 1 % of range); bearing sd from the array's DI)
//   * passive detection -> BEARING-ONLY measurement (bearing sd from the array's DI; omni sonobuoys (DI < 3) are treated as DIFAR-like with 8 deg)
// If both modes detect, the active fix is used. DATA ASSOCIATION IS PERFECT: a measurement is always attached to the contact that produced it
// (no clutter, no false alarms, no confusion between contacts). That optimism is intended for a first training aid and is shown in the interface.
import { makeRng, hashSeed } from '../common/rng.js';
import { createTrack, initFromFix, initFromBearing, fixCov, predict, updateFix, updateBearing, ellipse, estimate, trackStatus } from './track.js';

export const bearingSigmaDeg = DI => (DI >= 15 ? 1.5 : DI >= 8 ? 3 : DI >= 3 ? 5 : 8);
export const rangeSigmaM = r => Math.max(20, 0.01 * r);
const D = Math.PI / 180;

// entries: [{ pairId, contactId, sensorId, sx, sy, tx, ty, range, bearing (true, deg), pd1, pd2, valid, inRange, DI, SL }]. Returns measurements (in entry order).
export function drawMeasurements(t, entries, seed = 1) {
  const out = [];
  for (const e of entries) {
    if (!e.inRange || !e.valid) continue;
    const rng = makeRng(hashSeed(`${seed}|${e.pairId}|${Math.round(t)}`)), u1 = rng.next(), u2 = rng.next(), sb = bearingSigmaDeg(e.DI) * D;
    // Truth in the MAP PLANE, the frame the tracker works in (fix = sensor + r (sin b, cos b); predicted bearing = atan2(dx, dy)). The entry's great-circle
    // bearing differs from the plane bearing by the meridian convergence (about 0.6 deg at 50 nm from the area centre), a bias the filter would read as signal.
    const pl = Number.isFinite(e.tx) && Number.isFinite(e.ty), bTrue = pl ? Math.atan2(e.tx - e.sx, e.ty - e.sy) : e.bearing * D, rTrue = pl ? Math.hypot(e.tx - e.sx, e.ty - e.sy) : e.range;
    const passive = u1 < e.pd1, active = e.SL > 0 && u2 < e.pd2;
    if (active) { const sr = rangeSigmaM(rTrue), r = rTrue + rng.normal(0, sr), b = bTrue + rng.normal(0, sb);
      out.push({ t, kind: 'fix', contactId: e.contactId, sensorId: e.sensorId, sx: e.sx, sy: e.sy, range: r, bearing: b, sr, sb, z: { x: e.sx + r * Math.sin(b), y: e.sy + r * Math.cos(b) }, R: fixCov(r, b, sr, sb) }); }
    else if (passive) { const b = bTrue + rng.normal(0, sb); out.push({ t, kind: 'bearing', contactId: e.contactId, sensorId: e.sensorId, sx: e.sx, sy: e.sy, bearing: b, sb }); }
  }
  return out;
}

export const newStore = () => ({ tracks: {} });   // contactId -> { trk, hist: [], nMeas, nAcc }
// Advance every track to time t, apply this time's measurements, and append to each track's history. truth: { contactId: {x, y} } (for scoring only).
export function feedTracks(store, t, measurements, truth = {}, opts = {}) {
  const q = opts.q ?? 3e-5, st = { confirm: 3, maxMissS: opts.maxMissS ?? 600 }, byContact = new Map();
  for (const m of measurements) { if (!byContact.has(m.contactId)) byContact.set(m.contactId, []); byContact.get(m.contactId).push(m); }
  const ids = new Set([...Object.keys(store.tracks), ...byContact.keys()]);
  for (const id of ids) {
    let rec = store.tracks[id]; const ms = byContact.get(id) || [], hist = rec ? rec.hist : [];
    if (rec && trackStatus(rec.trk, t, st) === 'lost' && ms.length) { hist.push({ t, brk: true }); rec = null; }      // a lost track restarts from the new detection (history kept, with a break)
    if (!rec) {
      if (!ms.length) continue;
      const m0 = ms.shift(), trk = m0.kind === 'fix' ? initFromFix(t, m0.z, m0.R) : initFromBearing(t, m0.sx, m0.sy, m0.bearing, m0.sb, opts.r0 ?? 20000, opts.rSd ?? 15000);
      rec = store.tracks[id] = { trk, hist, nMeas: 1, nAcc: 1 };
    }
    predict(rec.trk, t, q);
    let acc = 0;
    for (const m of ms) { rec.nMeas++; const r = m.kind === 'fix' ? updateFix(rec.trk, m.z, m.R) : updateBearing(rec.trk, m.sx, m.sy, m.bearing, m.sb); if (r.accepted) { rec.nAcc++; acc++; } }
    const e = estimate(rec.trk), el = ellipse(rec.trk), tr = truth[id];
    rec.hist.push({ t, x: e.x, y: e.y, speed: e.speed, course: e.course, major: el.major, minor: el.minor, brg: el.bearingDeg, status: trackStatus(rec.trk, t, st), nMeas: ms.length, acc, err: tr ? Math.hypot(e.x - tr.x, e.y - tr.y) : NaN });
  }
  return store;
}
