#!/usr/bin/env python3
"""v81: NetCDF-4 / HDF5 test files for tests/hdf5.test.mjs (written to tests/fixtures/hdf5/).

1. Every classic fixture in tests/fixtures/netcdf/ copied to NetCDF-4 three ways (the JS reader must give exactly the classic values):
   *_nc4.nc   NETCDF4, deflate + shuffle, default chunks
   *_nc4c.nc  NETCDF4_CLASSIC, contiguous, no filters
   *_nc4b.nc  NETCDF4, big-endian, fletcher32 + deflate, small chunks (partial edge chunks)
2. h5py edge cases (expected values in edge_expected.json): every chunk index of the newer HDF5 format (single chunk, implicit, fixed array,
   extensible array, version 2 B-tree), the older B-tree, compact and contiguous storage, sparse chunks (fill value), dense groups and dense
   attributes, variable-length strings, big-endian, a 512-byte user block, a plain HDF5 file with no dimension scales, a dataset with an
   unsupported filter (LZF), nested netCDF groups, many variables, and a truncated file.
Usage: python3 tools/make_hdf5_fixtures.py   (needs: pip install h5py netCDF4 numpy)
"""
import json, os, glob
import numpy as np, h5py, netCDF4
from h5py import h5d, h5p, h5s, h5t, h5f

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '..', 'tests', 'fixtures', 'netcdf')
OUT = os.path.join(HERE, '..', 'tests', 'fixtures', 'hdf5')
os.makedirs(OUT, exist_ok=True)
for f in glob.glob(os.path.join(OUT, '*')): os.remove(f)


def copy_classic(src, dst, fmt, **kw):
    a = netCDF4.Dataset(src); a.set_auto_maskandscale(False)
    b = netCDF4.Dataset(dst, 'w', format=fmt)
    for n, d in a.dimensions.items(): b.createDimension(n, None if d.isunlimited() else len(d))
    b.setncatts({k: a.getncattr(k) for k in a.ncattrs()})
    for n, v in a.variables.items():
        at = {k: v.getncattr(k) for k in v.ncattrs()}
        fill = at.pop('_FillValue', None)
        opts = dict(kw)
        if kw.get('small_chunks') and v.dimensions:
            opts.pop('small_chunks')
            shp = [max(1, len(a.dimensions[d])) for d in v.dimensions]
            opts['chunksizes'] = [max(1, (s + 2) // 3) for s in shp]
        else: opts.pop('small_chunks', None)
        if not v.dimensions: opts = {}
        if v.dtype.kind in 'SU' or v.dtype.itemsize == 1: opts.pop('endian', None)
        if opts.get('contiguous') and any(a.dimensions[dn].isunlimited() for dn in v.dimensions): opts.pop('contiguous')
        w = b.createVariable(n, v.dtype, v.dimensions, fill_value=fill, **opts)
        w.set_auto_maskandscale(False)
        w.setncatts(at)
        w[...] = v[...]
    a.close(); b.close()


made = []
for src in sorted(glob.glob(os.path.join(SRC, '*.nc'))):
    stem = os.path.splitext(os.path.basename(src))[0]
    copy_classic(src, os.path.join(OUT, stem + '_nc4.nc'), 'NETCDF4', zlib=True, complevel=4, shuffle=True)
    copy_classic(src, os.path.join(OUT, stem + '_nc4c.nc'), 'NETCDF4_CLASSIC', contiguous=True)
    copy_classic(src, os.path.join(OUT, stem + '_nc4b.nc'), 'NETCDF4', zlib=True, fletcher32=True, endian='big', small_chunks=True)
    made.append(stem)

exp = {}
rng = np.random.default_rng(81)


def put(name, arr, **extra):
    a = np.asarray(arr)
    exp[name] = dict(shape=list(a.shape), dtype=a.dtype.str, data=[None if (isinstance(x, float) and np.isnan(x)) else x for x in a.ravel().tolist()], **extra)


# ---- newer-format file: every chunk index, compact, dense attributes and groups, vlen strings, big-endian, sparse chunks ----
with h5py.File(os.path.join(OUT, 'edge_latest.h5'), 'w', libver='latest') as f:
    a = (np.arange(6 * 7, dtype='<f4') * 0.5).reshape(6, 7)
    f.create_dataset('single', data=a, chunks=(6, 7), compression='gzip'); put('single', a, index='single chunk')
    b = np.arange(5 * 8, dtype='<i2').reshape(5, 8) - 20
    sp = h5s.create_simple((5, 8)); pl = h5p.create(h5p.DATASET_CREATE); pl.set_chunk((2, 3)); pl.set_alloc_time(h5d.ALLOC_TIME_EARLY)
    ds = h5d.create(f.id, b'implicit', h5t.STD_I16LE, sp, pl); ds.write(h5s.ALL, h5s.ALL, b); put('implicit', b, index='implicit')
    c = rng.standard_normal((9, 10)).astype('<f8')
    f.create_dataset('fixedarr', data=c, chunks=(4, 3), compression='gzip', shuffle=True); put('fixedarr', c, index='fixed array')
    d = np.arange(13 * 4, dtype='<i4').reshape(13, 4) * 3
    e = f.create_dataset('extarr', shape=(0, 4), maxshape=(None, 4), chunks=(2, 4), dtype='<i4'); e.resize((13, 4)); e[...] = d; put('extarr', d, index='extensible array')
    g = np.arange(7 * 6, dtype='<u2').reshape(7, 6)
    h = f.create_dataset('bt2', shape=(0, 0), maxshape=(None, None), chunks=(3, 2), dtype='<u2', compression='gzip'); h.resize((7, 6)); h[...] = g; put('bt2', g, index='v2 B-tree')
    k = np.arange(12, dtype='>f4') / 4
    f.create_dataset('bigend', data=k); put('bigend', k.astype('<f4'))
    sp = h5s.create_simple((4, 3)); pl = h5p.create(h5p.DATASET_CREATE); pl.set_layout(h5d.COMPACT)
    m = np.array([[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]], dtype='<i8')
    ds = h5d.create(f.id, b'compact', h5t.STD_I64LE, sp, pl); ds.write(h5s.ALL, h5s.ALL, m); put('compact', m)
    s = f.create_dataset('sparse', shape=(10, 10), chunks=(3, 3), dtype='<f4', fillvalue=-99.0); s[0:3, 0:3] = 1.5; s[9, 9] = 7
    sv = np.full((10, 10), -99.0, dtype='<f4'); sv[0:3, 0:3] = 1.5; sv[9, 9] = 7; put('sparse', sv)
    t = f.create_dataset('dense_attrs', data=np.arange(3, dtype='<f4'))
    for i in range(20): t.attrs[f'att{i:02d}'] = np.float64(i * 1.25)
    t.attrs['units'] = 'degC'; t.attrs['long_name'] = h5py.Empty('S1') if False else 'sea water temperature'
    put('dense_attrs', np.arange(3, dtype='<f4'), attrs={'att07': 8.75, 'units': 'degC', 'long_name': 'sea water temperature'})
    grp = f.create_group('many')
    for i in range(25): grp.create_dataset(f'v{i:02d}', data=np.array([i], dtype='<i4'))
    put('many/v17', np.array([17], dtype='<i4'))
    dt = h5py.string_dtype('utf-8')
    f.create_dataset('vlen_str', data=np.array(['alpha', 'bravo charlie', 'δelta'], dtype=object), dtype=dt)
    exp['vlen_str'] = dict(shape=[3], dtype='str', data=['alpha', 'bravo charlie', 'δelta'])
    f.attrs['title'] = 'edge cases (libver latest)'
    f.attrs['vlen_attr'] = np.array(['one', 'two'], dtype=object)

# ---- older-format file: v1 B-tree chunks, symbol-table groups, user block, unsupported filter ----
with h5py.File(os.path.join(OUT, 'edge_old.h5'), 'w', libver='earliest', userblock_size=512) as f:
    a = np.arange(11 * 9, dtype='<f4').reshape(11, 9) / 8
    f.create_dataset('btree1', data=a, chunks=(4, 4), compression='gzip', shuffle=True, fletcher32=True); put('btree1', a, index='v1 B-tree')
    c = np.arange(10, dtype='<u1'); f.create_dataset('contig', data=c); put('contig', c)
    f.create_dataset('lzf', data=np.tile(np.array([1, 2, 3, 4], dtype='<f4'), 250), chunks=(500,), compression='lzf')
    exp['lzf'] = dict(error='H5_FILTER', filter=32000)
    f.create_group('sub').create_dataset('inner', data=np.array([3, 1, 4, 1, 5], dtype='<i2')); put('sub/inner', np.array([3, 1, 4, 1, 5], dtype='<i2'))
    f.attrs['fixed_str'] = np.bytes_('fixed text')

# ---- a plain HDF5 file without netCDF dimensions ----
with h5py.File(os.path.join(OUT, 'plain_nodims.h5'), 'w') as f:
    f.create_dataset('grid', data=np.arange(4 * 5, dtype='<f8').reshape(4, 5)); put('plain:grid', np.arange(20, dtype='<f8').reshape(4, 5))
    f.create_dataset('row', data=np.arange(5, dtype='<f8'))

# ---- netCDF-4 with groups, many variables and attributes (dense storage), unlimited dimension, NC_STRING ----
with netCDF4.Dataset(os.path.join(OUT, 'nc4_groups.nc'), 'w', format='NETCDF4') as d:
    d.createDimension('time', None); d.createDimension('depth', 4)
    z = d.createVariable('depth', 'f4', ('depth',)); z[:] = [0, 10, 50, 100]; z.units = 'm'; z.positive = 'down'
    tt = d.createVariable('time', 'f8', ('time',)); tt[:] = [0.0, 1.0, 2.0]; tt.units = 'days since 2020-01-01'
    for i in range(12):
        v = d.createVariable(f'var{i:02d}', 'f4', ('time', 'depth'), zlib=True, fill_value=np.float32(-1e30))
        v[:] = np.arange(12, dtype='f4').reshape(3, 4) + i * 100
        for j in range(10): v.setncattr(f'a{j}', j)
    d.title = 'groups'; d.note = 'x' * 10
    g = d.createGroup('model'); g.createDimension('n', 3)
    w = g.createVariable('temp', 'f4', ('n', 'depth')); w[:] = np.arange(12, dtype='f4').reshape(3, 4) / 2; w.units = 'degC'
    s = d.createVariable('names', str, ('depth',)); s[0] = 'surface'; s[1] = 'ten'; s[2] = 'fifty'; s[3] = 'hundred'
    d.setncattr_string('vlen_title', 'string attribute')
exp['nc4_groups'] = dict(var05=(np.arange(12, dtype='f4') + 500).tolist(), model_temp=(np.arange(12, dtype='f4') / 2).tolist(), names=['surface', 'ten', 'fifty', 'hundred'], time=[0.0, 1.0, 2.0])

# ---- truncated copy ----
with open(os.path.join(OUT, 'woa_like_nc4.nc'), 'rb') as f: raw = f.read()
with open(os.path.join(OUT, 'truncated_nc4.nc'), 'wb') as f: f.write(raw[: len(raw) // 2])

with open(os.path.join(OUT, 'edge_expected.json'), 'w') as f: json.dump(dict(classic=made, cases=exp), f)
print('wrote', len(glob.glob(os.path.join(OUT, '*'))), 'files;', sum(os.path.getsize(p) for p in glob.glob(os.path.join(OUT, '*'))) // 1024, 'KB')
