#!/usr/bin/env python3
"""Build the World map's reference layers (v79): place names, sea and island names, countries and land borders (Natural Earth, public domain) and
maritime zones (Marine Regions Maritime Boundaries Geodatabase via the openwaters/maritime-zones v0.2.0 tiles, CC BY 4.0, redistribution approved by
VLIZ). Region 60E-190E, 55S-55N (a margin round the built-in seabed). Output: src/data/mapdata.js (generated; do not edit).

Usage (offline, numpy + shapely + pyogrio + zstandard):
  python3 tools/make_mapdata.py <natural-earth geojson dir> <dir of the .fgb.zst tiles> <zones.json from @openwaters/maritime-zones 0.3.3> <world-atlas land-50m.json> [etopo60_mosaic.npy]
Inputs fetched 2026-12-09 from github.com/nvkelso/natural-earth-vector (geojson/) and github.com/openwatersio/maritime-zones/releases/v0.2.0.

Lines are stored as polylines in 0.001 degree units: [n, lon0 - 180000, lat0, dlon, dlat, ...] as little-endian int32 for the first point and int16
deltas (a delta that does not fit splits the line), base64. Lines are simplified (Douglas-Peucker, 0.002 degrees, about 200 m) first.
"""
import sys, os, json, glob, base64, hashlib
import numpy as np
import zstandard
import shapely
from pyogrio.raw import read as ogr_read
from shapely import wkb
from shapely.geometry import shape, box, LineString, MultiLineString, Polygon, MultiPolygon
from shapely.ops import linemerge

W, E, S, N = 60.0, 190.0, -55.0, 55.0
REGION = box(W, S, E, N)


def shift(g):
    """Put longitudes west of -170 east of 180 (the region crosses the antimeridian a little)."""
    import shapely
    return shapely.transform(g, lambda c: np.column_stack([np.where(c[:, 0] < -170, c[:, 0] + 360, c[:, 0]), c[:, 1]]))


def in_region(lon, lat):
    if lon < -170: lon += 360
    return W <= lon <= E and S <= lat <= N


def lines_of(g):
    if g.is_empty: return []
    if isinstance(g, LineString): return [g]
    if isinstance(g, (MultiLineString,)): return list(g.geoms)
    if isinstance(g, (Polygon,)): return [LineString(g.exterior.coords)] + [LineString(i.coords) for i in g.interiors]
    if isinstance(g, MultiPolygon): return [l for p in g.geoms for l in lines_of(p)]
    if hasattr(g, 'geoms'): return [l for p in g.geoms for l in lines_of(p)]
    return []


def enc_lines(lines, tol=0.002):
    out = []
    for ln in lines:
        ln = ln.simplify(tol)
        q = np.rint(np.asarray(ln.coords)[:, :2] * 1000).astype(np.int64)
        if len(q) < 2: continue
        keep = np.ones(len(q), bool); keep[1:] = np.any(np.diff(q, axis=0) != 0, axis=1); q = q[keep]
        if len(q) < 2: continue
        # split where a delta does not fit int16 (the next piece starts where the jump lands)
        cut = [0] + [k for k in range(1, len(q)) if np.any(np.abs(q[k] - q[k - 1]) > 32000)] + [len(q)]
        for a, b in zip(cut[:-1], cut[1:]):
            if b - a >= 2: out.append(q[a:b])
    buf = bytearray()
    for seg in out:
        buf += np.array([len(seg), seg[0, 0] - 180000, seg[0, 1]], dtype='<i4').tobytes()
        buf += np.diff(seg, axis=0).astype('<i2').tobytes()
    return base64.b64encode(bytes(buf)).decode('ascii'), len(out), sum(len(s) for s in out)


def coast_lines(path):
    """Natural Earth 1:50m land outlines (world-atlas land-50m.json, TopoJSON arcs) as shapely lines."""
    d = json.load(open(path)); sx, sy = d['transform']['scale']; tx, ty = d['transform']['translate']; out = []
    for arc in d['arcs']:
        a = np.cumsum(np.asarray(arc, dtype=np.float64), axis=0) * [sx, sy] + [tx, ty]
        a[:, 0] = np.where(a[:, 0] < -170, a[:, 0] + 360, a[:, 0])
        if len(a) >= 2 and np.ptp(a[:, 0]) < 180: out.append(LineString(a))
    return out


def merge_dedup(lines):
    """Tiles cut zone rings into short pieces and neighbouring zones share boundaries: round to 1e-4 degrees, drop repeated segments, join."""
    segs = set()
    for ln in lines:
        c = np.round(np.asarray(ln.coords)[:, :2], 4)
        for a, b in zip(map(tuple, c[:-1]), map(tuple, c[1:])):
            if a != b: segs.add((a, b) if a < b else (b, a))
    if not segs: return MultiLineString([])
    return linemerge(MultiLineString([list(s) for s in segs]))


def label_point(g):
    g = shift(g)
    if isinstance(g, MultiPolygon): g = max(g.geoms, key=lambda p: p.area)
    try:
        p = g.representative_point() if not g.is_valid else (g.centroid if g.contains(g.centroid) else g.representative_point())
    except Exception:
        p = g.representative_point()
    return round(p.y, 3), round(p.x, 3)


def main():
    ne, tiles, zones = sys.argv[1], sys.argv[2], sys.argv[3]
    L = lambda f: json.load(open(os.path.join(ne, f + '.geojson')))['features']
    places = []
    for f in L('ne_10m_populated_places_simple'):
        p = f['properties']; lon, lat = p['longitude'], p['latitude']
        if not in_region(lon, lat): continue
        cap = 1 if p.get('adm0cap') else 0
        pop = p.get('pop_max') or 0
        if not cap and pop < 150000 and p.get('scalerank', 10) > 5: continue
        places.append([p['name'], round(lat, 3), round(lon + 360 if lon < -170 else lon, 3), 'capital' if cap else 'city', int(p.get('scalerank', 10)), int(pop)])
    for f in L('ne_10m_ports'):
        p = f['properties']; lon, lat = f['geometry']['coordinates'][:2]
        if not in_region(lon, lat): continue
        places.append([p['name'], round(lat, 3), round(lon + 360 if lon < -170 else lon, 3), 'port', int(p.get('scalerank', 10)), 0])
    seas = []
    for f in L('ne_10m_geography_marine_polys'):
        p = f['properties']; g = shape(f['geometry'])
        if not shift(g).intersects(REGION): continue
        la, lo = label_point(g)
        if not in_region(lo, la): continue
        seas.append([p['name'], la, lo, p.get('featurecla') or 'sea', int(p.get('scalerank') or 6)])
    regions = []
    for f in L('ne_10m_geography_regions_polys'):
        p = f['properties']; cla = (p.get('FEATURECLA') or '').lower()
        if not any(k in cla for k in ('island', 'peninsula', 'cape', 'archipelago', 'atoll')): continue
        g = shape(f['geometry'])
        if not shift(g).intersects(REGION): continue
        la, lo = label_point(g)
        if not in_region(lo, la): continue
        regions.append([p['NAME'], la, lo, cla, int(p.get('SCALERANK') or 6)])
    countries = []
    for f in L('ne_50m_admin_0_countries'):
        p = f['properties']; lo, la = p.get('LABEL_X'), p.get('LABEL_Y')
        if lo is None or not in_region(lo, la): continue
        countries.append([p['NAME'], round(la, 3), round(lo + 360 if lo < -170 else lo, 3), int(p.get('LABELRANK') or 5)])
    borders = []
    for f in L('ne_10m_admin_0_boundary_lines_land'):
        g = shift(shape(f['geometry'])).intersection(REGION); borders += lines_of(g)
    # maritime zones
    Z = json.load(open(zones)); cls = {}
    lines = {'12nm': [], '24nm': [], 'eez': [], 'joint': []}
    dz = zstandard.ZstdDecompressor(); seen = set(); tile_hashes = {}
    for t in sorted(glob.glob(os.path.join(tiles, '*.fgb.zst'))):
        raw = open(t, 'rb').read(); tile_hashes[os.path.basename(t)] = hashlib.sha256(raw).hexdigest()
        data = dz.stream_reader(__import__('io').BytesIO(raw), read_across_frames=True).read()
        tmp = t + '.fgb'; open(tmp, 'wb').write(data)
        meta, fids, geom, fields = ogr_read(tmp); os.remove(tmp)
        kinds, zids = fields[0], fields[1]
        for g, k, z in zip(geom, kinds, zids):
            if k != 'boundary' or g is None or z < 0 or z >= len(Z): continue
            key = (bytes(g), int(z))
            if key in seen: continue
            seen.add(key)
            zz = Z[z]; lay = zz['layer']
            if lay not in ('12nm', '24nm', 'eez'): continue
            G = shift(wkb.loads(bytes(g))).intersection(REGION)
            tgt = 'joint' if lay == 'eez' and zz.get('iso_sov2') else lay
            lines[tgt] += lines_of(G)
    out = {}
    M = {k: merge_dedup(v) for k, v in lines.items()}
    # the EEZ's inner edges run along the 12 and 24 nm limits (and ring every rock): keep only what lies away from those limits
    ref = [l for g in (M['12nm'], M['24nm']) for l in lines_of(g)]
    tree = shapely.STRtree(ref)
    def away(g, d=0.03):
        out = []
        for ln in lines_of(g):
            c = np.asarray(ln.coords)[:, :2]
            hit = np.zeros(len(c), bool)
            idx = tree.query(shapely.points(c), predicate='dwithin', distance=d)
            hit[np.unique(idx[0])] = True
            run = []
            for k in range(len(c)):
                if not hit[k]: run.append(c[k])
                else:
                    if len(run) >= 2: out.append(LineString(run))
                    run = []
            if len(run) >= 2: out.append(LineString(run))
        return MultiLineString(out) if out else MultiLineString([])
    M['eez'] = away(M['eez'], 0.25); M['joint'] = away(M['joint'], 0.25)
    # and away from the coast itself (inner edges of internal and archipelagic waters run along it)
    tree = shapely.STRtree(coast_lines(sys.argv[4]) if len(sys.argv) > 4 else [])
    M['eez'] = away(M['eez'], 0.08); M['joint'] = away(M['joint'], 0.08)
    # river mouths and inner archipelago waters: drop pieces mostly over land (ETOPO 1' mosaic, when given) and short scraps
    mos = np.load(sys.argv[5]) if len(sys.argv) > 5 else None
    def landy(l):
        if mos is None: return False
        c = np.asarray(l.coords); r = ((c[:, 1] + 50) * 60).astype(int); k = ((c[:, 0] - 70) * 60).astype(int); ok = (r >= 0) & (r < 6000) & (k >= 0) & (k < 6600)
        if not ok.any(): return False
        return (mos[r[ok], k[ok]] > -20).mean() > 0.5
    M['eez'] = MultiLineString([l for l in lines_of(M['eez']) if l.length > 0.4 and not landy(l)]) if lines_of(M['eez']) else M['eez']
    for k in M:
        ls = [l for l in lines_of(M[k]) if l.length > 0.02]
        out[k] = enc_lines(ls, tol=0.003)
    bd = enc_lines(lines_of(linemerge(MultiLineString(borders))))
    info = {
        'region': {'W': W, 'E': E, 'S': S, 'N': N}, 'unit': 0.001,
        'sources': {
            'names': 'Natural Earth 1:10m populated places, ports, marine areas, regions; 1:50m countries (public domain)',
            'zones': 'Flanders Marine Institute (VLIZ), Maritime Boundaries Geodatabase: Territorial Seas (12NM) v4, Contiguous Zones (24NM) v4, Maritime Boundaries and EEZ (200NM) v12 (2023), CC BY 4.0, www.marineregions.org, via openwaters/maritime-zones tiles v0.2.0 (redistribution approved by VLIZ)',
        },
        'built': '2026-12-09',
        'counts': {'places': len(places), 'seas': len(seas), 'regions': len(regions), 'countries': len(countries), **{k: v[1] for k, v in out.items()}, 'borders': bd[1]},
    }
    with open('src/data/mapdata.js', 'w') as f:
        f.write('// GENERATED by tools/make_mapdata.py: do not edit. World map reference layers (v79). Names: Natural Earth (public domain). Maritime zones:\n')
        f.write('// Flanders Marine Institute (2023) Maritime Boundaries Geodatabase, CC BY 4.0, marineregions.org (via openwaters/maritime-zones). Not for navigation.\n')
        f.write('export const MPD_INFO = ' + json.dumps(info) + ';\n')
        f.write('export const MPD_PLACES = ' + json.dumps(places, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('export const MPD_SEAS = ' + json.dumps(seas, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('export const MPD_REGIONS = ' + json.dumps(regions, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('export const MPD_COUNTRIES = ' + json.dumps(countries, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write('export const MPD_LINES = ' + json.dumps({**{k: v[0] for k, v in out.items()}, 'borders': bd[0]}) + ';\n')
    print(json.dumps(info['counts']), 'bytes', os.path.getsize('src/data/mapdata.js'))


if __name__ == '__main__':
    main()
