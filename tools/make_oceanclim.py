#!/usr/bin/env python3
"""Build the app's built-in ocean (v80): monthly temperature and salinity for 70E-180E, 50S-50N from the World Ocean Atlas 2023 (1991-2020 climate
normal, 1 degree, objectively analysed means), in the CSV files the user downloads from NOAA NCEI:
  woa23_decav91C0_tMMan01.csv.gz and woa23_decav91C0_sMMan01.csv.gz, MM = 00 (annual) and 01..12 (months).
Months hold 57 standard levels (0-1500 m); below 1500 m the annual field (to 5500 m, 102 levels) is used for every month (the deep ocean hardly
changes through the year). Output: src/data/oceanclimdata.js (generated; do not edit) and tests/fixtures/oceanclim_samples.json.

Usage: python3 tools/make_oceanclim.py <dir with the 26 .csv.gz (or .csv)> [S N W E]   (default region -50 50 70 180)

CSV layout (WOA): comment lines start with '#'; the header line holding 'DEPTH' lists the level depths after its last ':' (or after the first two
columns); each data line is latitude, longitude, value at each level (empty = no data: land or below the seabed).
Encoding (decoded by src/data/oceanclim.js): cells row-major from the south-west (row = latitude); for each block (one month: levels 0..56; the deep
block: annual levels 57..), per variable: n valid levels per cell (uint8; levels are valid from the surface down), then the values of the valid levels
quantised (T 0.01 degC, S 0.005) as vertical differences (the first level as is), zigzag uint16, low bytes then high bytes; the uint8 counts and the
uint16 values of T then S are concatenated, zlib level 9, base64.
"""
import sys, os, gzip, json, base64, zlib, hashlib, re
import numpy as np

QT, QS = 0.01, 0.005


def read_csv(path):
    op = gzip.open if path.endswith('.gz') else open
    depths, rows = None, []
    with op(path, 'rt', encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.startswith('#'):
                if 'DEPTH' in line.upper():
                    tail = line.split(':')[-1]
                    nums = [float(x) for x in re.findall(r'-?\d+(?:\.\d+)?', tail)]
                    if len(nums) > 5: depths = nums
                continue
            parts = line.rstrip('\n').split(',')
            if len(parts) < 3: continue
            try: la, lo = float(parts[0]), float(parts[1])
            except ValueError: continue
            vals = [float(x) if x.strip() not in ('', 'nan', 'NaN') else np.nan for x in parts[2:]]
            rows.append((la, lo, vals))
    if depths is None: raise SystemExit(f'{path}: no depth header line')
    return np.array(depths), rows


def grid(path, S, N, W, E):
    depths, rows = read_csv(path)
    nlat, nlon = int(N - S), int(E - W)
    A = np.full((nlat, nlon, len(depths)), np.nan, np.float64)
    for la, lo, vals in rows:
        L = lo + 360 if lo < W - 1e-6 else lo
        r, c = int(np.floor(la - S)), int(np.floor(L - W))
        if 0 <= r < nlat and 0 <= c < nlon:
            v = np.array(vals[:len(depths)] + [np.nan] * (len(depths) - len(vals)), np.float64)
            A[r, c, :] = v
    return depths, A


def enc_block(T, S):
    """T, S: (cells, levels) with NaN = no data. Valid levels are counted from the surface down (a gap ends the column)."""
    def part(V, q):
        cells, L = V.shape
        ok = np.isfinite(V)
        n = np.zeros(cells, np.uint8)
        for c in range(cells):
            k = 0
            while k < L and ok[c, k]: k += 1
            n[c] = k
        vals = []
        for c in range(cells):
            if n[c]:
                v = np.rint(V[c, :n[c]] / q).astype(np.int64)
                d = np.concatenate([[v[0]], np.diff(v)])
                vals.append(d)
        d = np.concatenate(vals) if vals else np.zeros(0, np.int64)
        z = ((d << 1) ^ (d >> 63)).astype(np.int64); assert z.max(initial=0) < 65536, 'value step too large for 16 bits'
        z = z.astype(np.uint16)
        return n.tobytes() + (z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes()
    raw = part(T, QT) + part(S, QS)
    return base64.b64encode(zlib.compress(raw, 9)).decode('ascii')


def decode_check(T, S, n_cells):
    """The values the decoder must give back (quantised), for the test samples."""
    return np.rint(T / QT) * QT, np.rint(S / QS) * QS


def main():
    src = sys.argv[1]
    S, N, W, E = (float(x) for x in sys.argv[2:6]) if len(sys.argv) >= 6 else (-50.0, 50.0, 70.0, 180.0)
    f = lambda v, m: next((os.path.join(src, n) for n in os.listdir(src) if re.search(rf'_{v}{m:02d}an01\.csv(\.gz)?$', n)), None)
    missing = [f'{v}{m:02d}' for v in 'ts' for m in range(13) if not f(v, m)]
    if missing: raise SystemExit('missing files: ' + ', '.join(missing))
    dA, TA = grid(f('t', 0), S, N, W, E); _, SA = grid(f('s', 0), S, N, W, E)
    nlat, nlon = TA.shape[:2]; cells = nlat * nlon
    blocks, zmon = {}, None
    samples = []
    rng = np.random.default_rng(80)
    for m in range(1, 13):
        dm, TM = grid(f('t', m), S, N, W, E); _, SM = grid(f('s', m), S, N, W, E)
        if zmon is None: zmon = dm
        Lm = len(dm)
        assert np.allclose(dm, dA[:Lm]), 'monthly levels must be the first annual levels'
        blocks[m] = enc_block(TM.reshape(cells, Lm), SM.reshape(cells, Lm))
        for _ in range(60):
            r, c, l = int(rng.integers(0, nlat)), int(rng.integers(0, nlon)), int(rng.integers(0, Lm))
            if np.isfinite(TM[r, c, :l + 1]).all() and np.isfinite(SM[r, c, :l + 1]).all():
                samples.append({'month': m, 'lat': S + r + 0.5, 'lon': W + c + 0.5, 'z': float(dm[l]), 'T': round(float(TM[r, c, l]), 4), 'S': round(float(SM[r, c, l]), 4)})
    Lm = len(zmon)
    deep = enc_block(TA[:, :, Lm:].reshape(cells, -1), SA[:, :, Lm:].reshape(cells, -1)) if TA.shape[2] > Lm else ''
    for _ in range(60):
        r, c, l = int(rng.integers(0, nlat)), int(rng.integers(0, nlon)), int(rng.integers(Lm, TA.shape[2]))
        if np.isfinite(TA[r, c, :l + 1]).all() and np.isfinite(SA[r, c, :l + 1]).all():
            samples.append({'month': 0, 'lat': S + r + 0.5, 'lon': W + c + 0.5, 'z': float(dA[l]), 'T': round(float(TA[r, c, l]), 4), 'S': round(float(SA[r, c, l]), 4)})
    info = {'region': {'S': S, 'N': N, 'W': W, 'E': E}, 'nLat': nlat, 'nLon': nlon, 'step': 1.0, 'zMonth': list(map(float, zmon)), 'zDeep': list(map(float, dA[Lm:])), 'qT': QT, 'qS': QS,
            'source': 'NOAA NCEI World Ocean Atlas 2023, 1991-2020 climate normal (decav91C0), 1 degree, objectively analysed monthly means (0-1500 m) and annual mean below; in-situ temperature (ITS-90, degC) and practical salinity',
            'cite': 'Locarnini et al. (2024) WOA23 Vol. 1 Temperature, NOAA Atlas NESDIS 89; Reagan et al. (2024) WOA23 Vol. 2 Salinity, NOAA Atlas NESDIS 90',
            'licence': 'US Government work: free to use; a climatology (average conditions), not today\'s ocean.', 'built': '2026-12-10'}
    info['hash'] = hashlib.sha256((''.join(blocks[m] for m in range(1, 13)) + deep).encode()).hexdigest()[:16]
    out = sys.argv[6] if len(sys.argv) > 6 else 'src/data/oceanclimdata.js'
    with open(out, 'w') as fo:
        fo.write('// GENERATED by tools/make_oceanclim.py from the World Ocean Atlas 2023 (NOAA NCEI): do not edit. Decoded by data/oceanclim.js.\n')
        fo.write('export const OCL_INFO = ' + json.dumps(info) + ';\n')
        fo.write('export const OCL_MONTHS = [\n' + ',\n'.join('"' + blocks[m] + '"' for m in range(1, 13)) + '];\n')
        fo.write('export const OCL_DEEP = "' + deep + '";\n')
    sp = sys.argv[7] if len(sys.argv) > 7 else 'tests/fixtures/oceanclim_samples.json'
    json.dump({'hash': info['hash'], 'samples': samples}, open(sp, 'w'))
    print(f"{nlat}x{nlon} cells, {Lm} monthly + {TA.shape[2] - Lm} deep levels; size {os.path.getsize(out) / 1e6:.2f} MB; {len(samples)} samples; hash {info['hash']}")


if __name__ == '__main__':
    main()
