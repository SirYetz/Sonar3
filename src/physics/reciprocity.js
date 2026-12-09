// Two-direction check (v69). The Section computes one field, from the sonar, and uses it both ways by reciprocity: 1-way (passive) as if sound went
// sonar -> target, 2-way (active) as twice the sonar -> target loss. Reciprocity holds for the wave equation but not exactly for this ray model,
// mostly in and near shadow zones (docs/VALIDATION_REPORT.md case f: up to 27 dB; strong paths median 1.4 dB). This check computes the field the
// other way (a source at the target depth) and re-derives the target-depth row with the physical direction for each leg:
//   1-way passive: target radiates, sonar listens -> TL(target -> sonar), omni
//   2-way active: out leg TLb(sonar -> target) with the sonar's vertical beam; back leg TL(target -> sonar) plus the same beam's loss at the sonar
//                 (TLb - TL of the forward leg at that range; the reverse field has no beam pattern), so 2 TL_eff = TLb_f + TL_r + (TLb_f - TL_f).
// Pure: rows and fields in, numbers out.
import { sampleTL } from './tl.js';
import { snrPassive, activeSE, intervals, firstDrop } from './detection.js';

const rcStat = a => { if (!a.length) return { n: 0, med: 0, p90: 0, max: 0 }; const s = a.slice().sort((x, y) => x - y); return { n: s.length, med: s[s.length >> 1], p90: s[Math.min(s.length - 1, Math.floor(s.length * 0.9))], max: s[s.length - 1] }; };

/**
 * row: analyseRow output of the forward field at the target depth (r, TL, pd1, pd2, intervals, first/max ranges); fwd: the forward field (TLb used);
 * revField: the field from a source at the target depth; zs: sonar depth; zt: target depth; cfg, pd, nl, rev (reverberation or null): as analyse();
 * threshold 0-1; floorDB: shadow-zone leakage (dB below spherical) and aS (dB/m) to tell floor-limited ranges.
 */
export function reciprocityCheck({ row, fwd, revField, zs, zt, cfg, pd, nl, rev = null, threshold = 0.5, floorDB = 30, aS = 0 }) {
  const n = row.r.length, TLr = new Array(n), pd1 = new Array(n), pd2 = new Array(n), dAll = [], dLit = [], dShadow = [];
  for (let j = 0; j < n; j++) {
    const r = row.r[j], tf = row.TL[j], tr = sampleTL(revField, r, zs), tbf = sampleTL(fwd, r, zt, 'TLb');
    TLr[j] = tr;
    pd1[j] = pd(snrPassive(cfg, nl, tr));
    const a = activeSE(cfg, nl, pd, (tbf + tr + (tbf - tf)) / 2, rev ? rev.RL[j] : undefined); pd2[j] = pd(pd.DT50 + a.se);
    const fl = floorDB + 20 * Math.log10(Math.max(r, 1)) + aS * r - 3, d = Math.abs(tf - tr);
    dAll.push(d); (tf >= fl || tr >= fl ? dShadow : dLit).push(d);
  }
  const i1 = intervals(row.r, pd1, threshold), i2 = intervals(row.r, pd2, threshold);
  const out = {
    TLr, pd1, pd2, intervals1: i1, intervals2: i2,
    firstRange1: firstDrop(row.r, pd1, threshold), maxRange1: i1.length ? i1[i1.length - 1][1] : 0,
    firstRange2: firstDrop(row.r, pd2, threshold), maxRange2: i2.length ? i2[i2.length - 1][1] : 0,
    fwd: { firstRange1: row.firstRange1, maxRange1: row.maxRange1, firstRange2: row.firstRange2, maxRange2: row.maxRange2 },
    diff: rcStat(dAll), lit: rcStat(dLit), shadow: rcStat(dShadow),
  };
  // the largest change in any of the four ranges, for the headline
  const ch = ['firstRange1', 'maxRange1', 'firstRange2', 'maxRange2'].map(k => Math.abs(out[k] - out.fwd[k]));
  out.maxRangeChange = Math.max(...ch);
  return out;
}
