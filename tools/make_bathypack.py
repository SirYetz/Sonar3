#!/usr/bin/env python3
"""Build the app's built-in seabed packs (v78) from NOAA ETOPO 2022 60 arc-second NetCDF-3 pieces and Natural Earth coastlines.

Region: 70E-180E, 50S-50N (Japan to Australia). Output: src/data/bathydata.js (generated; do not edit) and tests/fixtures/bathypack_samples.json.

Usage (offline, numpy + scipy):
  python3 tools/make_bathypack.py <dir with the four ETOPO_2022_v1_60s_*.nc files> <world-atlas land-50m.json>

Inputs, as downloaded by the user on 2026-12-09 from NOAA ERDDAP (oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.nc?z[lat][lon], four
55 x 50 degree pieces; z float32 metres positive up, latitude ascending, cell centres at 1/120 degree offsets) and the npm package world-atlas 2.0.2
(Natural Earth 1:50m land, public domain data).

Encoding (decoded by src/data/bathypack.js):
  * value code per cell: ocean (z <= 0) -> -code, where the depth runs in steps of 1 m to 200 m, 2 m to 1000 m, 5 m to 3000 m and 10 m beyond
    (largest error 5 m, in water deeper than 3000 m: well inside ETOPO's own vertical accuracy there); land (z > 0) -> elevation / 50 m, at least 1.
  * tiles (1': 300 x 300 cells = 5 degrees; 4': 150 x 150 cells = 10 degrees), row 0 = southmost, column 0 = westmost.
  * per tile: gradient predictor (left + up - up-left; first row from the left, first column from above), residual zigzag to uint16, the low bytes of
    all cells then the high bytes, zlib (level 9), base64.
  * 4' level: block mean of 4 x 4 one-minute cells (in metres, before coding).
Coast: Natural Earth land-50m arcs within 55E-200E (east of 180 as +360), 62S-62N, as polylines: per arc [n, lon0, lat0, dlon, dlat, ...] in 0.01 degree
int16 (first point lon - 180 degrees so it fits), base64 of little-endian int16.
"""
import sys, glob, json, zlib, base64, hashlib
import numpy as np
from scipy.io import netcdf_file

LAT0, LON0, ROWS, COLS = -50.0, 70.0, 6000, 6600  # 1' cells: centre of cell (r, c) = (LAT0 + (r + 0.5) / 60, LON0 + (c + 0.5) / 60)
BANDS = [(0, 1), (200, 2), (1000, 5), (3000, 10)]


def d2c(d):
    c = np.zeros_like(d, dtype=np.float64)
    for i, (d0, s) in enumerate(BANDS):
        d1 = BANDS[i + 1][0] if i + 1 < len(BANDS) else 1e9
        c += (np.clip(d, d0, d1) - d0) / s
    return c


def c2d(c):
    d = np.zeros_like(c, dtype=np.float64); rem = c.astype(np.float64)
    for i, (d0, s) in enumerate(BANDS):
        d1 = BANDS[i + 1][0] if i + 1 < len(BANDS) else 1e9
        take = np.clip(rem, 0, (d1 - d0) / s); d += take * s; rem = rem - take
    return d


def to_code(z):
    dep = np.maximum(0, -z)
    return np.where(z <= 0, -np.rint(d2c(dep)), np.maximum(1, np.rint(np.maximum(0, z) / 50))).astype(np.int32)


def from_code(code):
    return np.where(code <= 0, -c2d(-code), code * 50.0)


def enc_tile(t):
    t = t.astype(np.int32)
    a = np.zeros_like(t); a[:, 1:] = t[:, :-1]
    b = np.zeros_like(t); b[1:, :] = t[:-1, :]
    c = np.zeros_like(t); c[1:, 1:] = t[:-1, :-1]
    p = a + b - c; p[0, 1:] = t[0, :-1]; p[1:, 0] = t[:-1, 0]; p[0, 0] = 0
    d = t - p
    z = ((d << 1) ^ (d >> 31)).astype(np.int64)
    assert z.min() >= 0 and z.max() < 65536
    z = z.astype(np.uint16).ravel()
    raw = np.concatenate([(z & 255).astype(np.uint8), (z >> 8).astype(np.uint8)]).tobytes()
    return base64.b64encode(zlib.compress(raw, 9)).decode('ascii')


def tiles(code, n):
    out = []
    for r in range(0, code.shape[0], n):
        for c in range(0, code.shape[1], n):
            out.append(enc_tile(code[r:r + n, c:c + n]))
    return out


def mosaic(src):
    P = {}
    for f in glob.glob(src + '/ETOPO_2022_v1_60s*.nc'):
        n = netcdf_file(f, 'r', mmap=False)
        la = n.variables['latitude'][:].copy(); lo = n.variables['longitude'][:].copy(); z = n.variables['z'].data.astype(np.float32).copy(); n.close()
        assert la[1] > la[0], 'latitude must ascend'
        P[(bool(la[0] > -1), bool(lo[0] > 100))] = (la, lo, z)
    assert len(P) == 4, 'need the four pieces'
    for k, (la, lo, z) in P.items():
        assert abs(la[0] - (0.0083333 if k[0] else -49.9916667)) < 1e-4 and abs(lo[0] - (125.0083333 if k[1] else 70.0083333)) < 1e-4, (k, la[0], lo[0])
    S = np.hstack([P[(False, False)][2][:3000, :3300], P[(False, True)][2][:3000, :3300]])
    N = np.hstack([P[(True, False)][2][:3000, :3300], P[(True, True)][2][:3000, :3300]])
    M = np.vstack([S, N]).astype(np.float64)
    assert M.shape == (ROWS, COLS) and np.isfinite(M).all()
    return M


def coast(path):
    d = json.load(open(path)); sx, sy = d['transform']['scale']; tx, ty = d['transform']['translate']
    out = []
    for arc in d['arcs']:
        x = y = 0; pts = []
        for dx, dy in arc:
            x += dx; y += dy; pts.append((x * sx + tx, y * sy + ty))
        P = np.array(pts); lon = P[:, 0].copy(); lon[lon < 0] += 360  # region spans 180: put the western hemisphere east of it
        if not ((lon >= 55) & (lon <= 200) & (P[:, 1] >= -62) & (P[:, 1] <= 62)).any():
            continue
        if lon.max() - lon.min() > 180:  # arcs crossing 0 degrees are outside the region anyway
            continue
        q = np.rint(np.column_stack([lon * 100, P[:, 1] * 100])).astype(np.int64)
        keep = np.ones(len(q), bool); keep[1:] = np.any(np.diff(q, axis=0) != 0, axis=1); q = q[keep]
        if len(q) < 2:
            continue
        seq = [len(q), int(q[0, 0]) - 18000, int(q[0, 1])]
        for k in range(1, len(q)):
            seq += [int(q[k, 0] - q[k - 1, 0]), int(q[k, 1] - q[k - 1, 1])]
        out += seq
    a = np.array(out, dtype=np.int64); assert a.min() >= -32768 and a.max() < 32768
    return base64.b64encode(a.astype('<i2').tobytes()).decode('ascii')


def main():
    src, land = sys.argv[1], sys.argv[2]
    M = mosaic(src)
    c1 = to_code(M)
    M4 = M.reshape(ROWS // 4, 4, COLS // 4, 4).mean(axis=(1, 3)); c4 = to_code(M4)
    t1, t4, cs = tiles(c1, 300), tiles(c4, 150), coast(land)
    info = {
        'region': {'S': -50, 'N': 50, 'W': 70, 'E': 180},
        'levels': {
            'm1': {'lat0': LAT0, 'lon0': LON0, 'step': 1 / 60, 'rows': ROWS, 'cols': COLS, 'tile': 300, 'tilesAcross': COLS // 300, 'tilesUp': ROWS // 300, 'label': "1 arc-minute (about 1 nm)"},
            'm4': {'lat0': LAT0, 'lon0': LON0, 'step': 4 / 60, 'rows': ROWS // 4, 'cols': COLS // 4, 'tile': 150, 'tilesAcross': COLS // 600, 'tilesUp': ROWS // 600, 'label': "4 arc-minutes (about 4 nm)"},
        },
        'bands': BANDS, 'landStep': 50,
        'source': 'NOAA NCEI ETOPO 2022 60 arc-second global relief model (ice surface), doi:10.25921/fd45-gt74, via NOAA ERDDAP; downloaded 2026-12-09',
        'coastSource': 'Natural Earth 1:50m land (public domain), via world-atlas 2.0.2',
        'licence': 'ETOPO 2022: US Government work, free for any use except navigation. Natural Earth: public domain.',
        'warning': 'Not for navigation.',
        'built': '2026-12-09',
    }
    h = hashlib.sha256(''.join(t1).encode()).hexdigest()[:16]; info['hash'] = h
    with open('src/data/bathydata.js', 'w') as f:
        f.write('// GENERATED by tools/make_bathypack.py from NOAA ETOPO 2022 (60") and Natural Earth 1:50m land: do not edit. Decoded by data/bathypack.js.\n')
        f.write('// Built-in seabed for 70E-180E, 50S-50N (Japan to Australia). ETOPO 2022: free for any use except navigation; Natural Earth: public domain.\n')
        f.write('export const BPK_INFO = ' + json.dumps(info) + ';\n')
        f.write('export const BPK_M4 = [\n' + ',\n'.join('"' + s + '"' for s in t4) + '];\n')
        f.write('export const BPK_COAST = "' + cs + '";\n')
        f.write('export const BPK_M1 = [\n' + ',\n'.join('"' + s + '"' for s in t1) + '];\n')
    # samples for tests: cell centres and mid-cell points, with the source value and the coded value
    rng = np.random.default_rng(78); S = []
    for _ in range(2500):
        r, c = int(rng.integers(0, ROWS)), int(rng.integers(0, COLS))
        S.append({'lat': round(LAT0 + (r + 0.5) / 60, 6), 'lon': round(LON0 + (c + 0.5) / 60, 6), 'z': round(float(M[r, c]), 2), 'coded': float(from_code(c1[r:r + 1, c:c + 1])[0, 0])})
    for _ in range(300):
        r, c = int(rng.integers(0, ROWS // 4)), int(rng.integers(0, COLS // 4))
        S.append({'level': 'm4', 'lat': round(LAT0 + (r + 0.5) / 15, 6), 'lon': round(LON0 + (c + 0.5) / 15, 6), 'z': round(float(M4[r, c]), 2), 'coded': float(from_code(c4[r:r + 1, c:c + 1])[0, 0])})
    json.dump({'hash': h, 'samples': S}, open('tests/fixtures/bathypack_samples.json', 'w'))
    sz = lambda L: sum(len(s) for s in L) / 1e6
    print(f'm1 {len(t1)} tiles {sz(t1):.1f} MB base64; m4 {len(t4)} tiles {sz(t4):.2f} MB; coast {len(cs) / 1e3:.0f} KB; hash {h}')
    err = np.abs(from_code(c1) - M)[M <= 0].max(); print('largest ocean coding error (m):', err)


if __name__ == '__main__':
    main()
