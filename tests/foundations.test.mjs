import { M_PER, MS_PER, UNITS, setUnits, toDisp, fromDisp, fmtVal, niceStep, unitLabel, DEFAULT_UNITS } from '../src/common/units.js';
import { makeRng } from '../src/common/rng.js';
import { EARTH_R, distanceBearing, destination, toLocal, fromLocal } from '../src/common/geo.js';
let fails = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) fails++; };
const near = (a, b, t) => Math.abs(a - b) <= t;

// ---- units ----
ok('1 kyd = 914.4 m exactly (1000 yd)', M_PER.kyd === 914.4);
ok('1 nm = 1852 m, 1 kn = 1852/3600 m/s', M_PER.nm === 1852 && near(MS_PER.kn, 0.514444, 1e-6));
ok('Default conventions: kyd / nm / m / ft / kn', JSON.stringify(UNITS) === JSON.stringify(DEFAULT_UNITS) && unitLabel('underwater') === 'kyd' && unitLabel('altitude') === 'ft' && unitLabel('speed') === 'kn');
ok('10 kyd -> 9144 m and back', near(fromDisp('underwater', 10), 9144, 1e-9) && near(toDisp('underwater', 9144), 10, 1e-12));
ok('10000 ft altitude = 3048 m', near(fromDisp('altitude', 10000), 3048, 1e-9));
ok('20 kn = 10.2889 m/s', near(fromDisp('speed', 20), 10.2889, 1e-3));
setUnits({ underwater: 'nm', speed: 'bogus' });
ok('Switching unit works; invalid unit falls back to default', UNITS.underwater === 'nm' && UNITS.speed === 'kn' && near(toDisp('underwater', 1852), 1, 1e-12));
setUnits({}); ok('Empty prefs restore defaults', UNITS.underwater === 'kyd');
ok('fmtVal digits and unit', fmtVal('underwater', 9144, true) === '10.0 kyd' && fmtVal('underwater', 914.4 * 150) === '150');
ok('niceStep: 1000 m shown in kyd -> 1; metres untouched', niceStep('underwater', 1000) === 1 && niceStep('depth', 250) === 250);

// ---- rng ----
{
  const a = makeRng(42), b = makeRng(42), c = makeRng(43);
  const sa = Array.from({ length: 8 }, () => a.u32()), sb = Array.from({ length: 8 }, () => b.u32()), sc = Array.from({ length: 8 }, () => c.u32());
  ok('Same seed -> same stream; different seed -> different', sa.join() === sb.join() && sa.join() !== sc.join());
  ok('String seeds are deterministic', makeRng('abc').u32() === makeRng('abc').u32() && makeRng('abc').u32() !== makeRng('abd').u32());
  const r = makeRng(7); let s = 0, s2 = 0, lo = 1, hi = 0; const N = 200000;
  for (let i = 0; i < N; i++) { const v = r.next(); s += v; s2 += v * v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  ok('Uniform mean ~0.5, variance ~1/12, in [0,1)', near(s / N, 0.5, 0.005) && near(s2 / N - (s / N) ** 2, 1 / 12, 0.002) && lo >= 0 && hi < 1, `mean ${(s / N).toFixed(4)}`);
  const g = makeRng(9); let m = 0, v2 = 0; for (let i = 0; i < N; i++) { const x = g.normal(3, 2); m += x; v2 += (x - 3) ** 2; }
  ok('Normal mean 3, sd 2', near(m / N, 3, 0.03) && near(Math.sqrt(v2 / N), 2, 0.03), `mean ${(m / N).toFixed(3)} sd ${Math.sqrt(v2 / N).toFixed(3)}`);
  const cnt = new Array(10).fill(0), h = makeRng(5); for (let i = 0; i < 100000; i++) cnt[h.int(10)]++;
  ok('int(n) roughly uniform', cnt.every(x => near(x, 10000, 400)), cnt.join(' '));
  const p = makeRng(1), f1 = p.fork('ship-A'), f2 = p.fork('ship-B'), f1b = makeRng(1).fork('ship-A');
  ok('Forks are deterministic and independent', f1.u32() === f1b.u32() && f1.u32() !== f2.u32());
  const before = makeRng(1).fork('ship-A'); makeRng(1).fork('ship-Z'); // creating another fork must not disturb ship-A
  ok('Adding another stream does not disturb existing ones', before.u32() === makeRng(1).fork('ship-A').u32());
}

// ---- geodesy ----
{
  ok('Earth radius consistent with 1 nm = 1 arc-minute', near(EARTH_R * Math.PI / 180 / 60, 1852, 1e-6), EARTH_R.toFixed(0));
  const d = distanceBearing(10, 20, 11, 20);
  ok('1 degree of latitude = 60 nm, bearing 000', near(d.dist, 60 * 1852, 1) && near(d.bearing, 0, 1e-9) && near(d.backBearing, 180, 1e-9));
  const e = distanceBearing(0, 0, 0, 1);
  ok('1 degree of longitude on the equator = 60 nm, bearing 090', near(e.dist, 60 * 1852, 1) && near(e.bearing, 90, 1e-9));
  const lat60 = distanceBearing(60, 0, 60, 1);
  ok('1 degree of longitude at 60N is about 30 nm (cos 60)', near(lat60.dist / 1852, 30, 0.2), (lat60.dist / 1852).toFixed(2));
  const p = destination(-33.8, 151.2, 37, 50000), back = distanceBearing(-33.8, 151.2, p.lat, p.lon);
  ok('destination and distanceBearing round trip', near(back.dist, 50000, 0.01) && near(back.bearing, 37, 1e-6), `${back.dist.toFixed(3)} m, ${back.bearing.toFixed(5)} deg`);
  const loc = toLocal(-33.8, 151.2, p.lat, p.lon), r2 = fromLocal(-33.8, 151.2, loc.x, loc.y);
  ok('local plane round trip, east and north components', near(Math.hypot(loc.x, loc.y), 50000, 0.01) && near(loc.x, 50000 * Math.sin(37 * Math.PI / 180), 0.01) && near(r2.lat, p.lat, 1e-9) && near(r2.lon, p.lon, 1e-9));
  const w = destination(0, 179.9, 90, 30000);
  ok('Longitude wraps across the date line', w.lon < 0 && w.lon > -180, w.lon.toFixed(3));
}
console.log(fails ? fails + ' FAILED' : 'All foundations tests passed'); process.exit(fails ? 1 : 0);
