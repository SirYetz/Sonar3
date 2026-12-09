"""Generate tiny SYNTHETIC NetCDF-3 fixtures for tests/netcdf.test.mjs and tests/oceanimport.test.mjs.

All values are made up from simple analytic formulas: no real-world data. Uses only scipy.io.netcdf_file (writes NetCDF classic CDF-1 and,
with version=2, 64-bit offset CDF-2). CDF-5 cannot be written by scipy: the tests build it byte by byte (tools/fixtures/ncwrite.mjs).

Run from anywhere:  python3 -I tools/fixtures/make_nc_fixtures.py
Writes tests/fixtures/netcdf/*.nc and expected.json (raw stored values read back with scipy, an independent reader, for cross-checks).
"""
import json
import math
import os
import sys

import numpy as np
from scipy.io import netcdf_file

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', '..', 'tests', 'fixtures', 'netcdf'))
os.makedirs(OUT, exist_ok=True)
FILL_F = np.float32(9.9692099683868690e+36)


def path(name):
    return os.path.join(OUT, name)


# ---------- 1. World-Ocean-Atlas-like T/S climatology (CDF-1): packed shorts, fill values, a land column, a shallow column, a gap ----------
LAT = np.arange(-60.0, 60.1, 20.0)
LON = np.arange(0.0, 360.0, 22.5)
DEP = np.array([0, 10, 20, 50, 100, 200, 500, 1000, 2000], dtype=np.float32)
TIMES = np.array([6.5, 7.5], dtype=np.float32)


def woa_T(t, z, la, lo):
    ts = 28.0 - 0.006 * la * la + 0.5 * math.sin(math.radians(lo)) + 1.0 * t
    return 2.0 + (ts - 2.0) * math.exp(-z / 300.0)


def woa_S(t, z, la, lo):
    return 35.0 - 0.3 * math.exp(-z / 500.0) + 0.005 * la + 0.02 * t


def woa_valid(k, i, j):
    if i == 3 and j == 6:
        return False
    if i == 3 and j == 5:
        return k <= 4
    if i == 4 and j == 2 and k == 2:
        return False
    return True


def make_woa():
    f = netcdf_file(path('woa_like.nc'), 'w', version=1)
    f.Conventions = b'CF-1.6'
    f.title = b'Synthetic WOA-like test climatology (made-up values, not real data)'
    f.createDimension('time', len(TIMES))
    f.createDimension('depth', len(DEP))
    f.createDimension('lat', len(LAT))
    f.createDimension('lon', len(LON))
    f.createDimension('nbounds', 2)
    v = f.createVariable('time', 'f', ('time',)); v[:] = TIMES; v.units = b'months since 1955-01-01 00:00:00'; v.standard_name = b'time'; v.axis = b'T'
    v = f.createVariable('depth', 'f', ('depth',)); v[:] = DEP; v.units = b'meters'; v.positive = b'down'; v.standard_name = b'depth'; v.axis = b'Z'
    v = f.createVariable('lat', 'f', ('lat',)); v[:] = LAT; v.units = b'degrees_north'; v.standard_name = b'latitude'; v.axis = b'Y'
    v = f.createVariable('lon', 'f', ('lon',)); v[:] = LON; v.units = b'degrees_east'; v.standard_name = b'longitude'; v.axis = b'X'
    v = f.createVariable('lat_bnds', 'f', ('lat', 'nbounds')); v[:] = np.stack([LAT - 10, LAT + 10], axis=1)
    t = np.zeros((len(TIMES), len(DEP), len(LAT), len(LON)), dtype=np.int16)
    sd = np.zeros_like(t)
    s = np.zeros((len(TIMES), len(DEP), len(LAT), len(LON)), dtype=np.float32)
    for a in range(len(TIMES)):
        for k, z in enumerate(DEP):
            for i, la in enumerate(LAT):
                for j, lo in enumerate(LON):
                    if woa_valid(k, i, j):
                        t[a, k, i, j] = int(round((woa_T(a, float(z), la, lo) - 15.0) / 0.001))
                        s[a, k, i, j] = woa_S(a, float(z), la, lo)
                        sd[a, k, i, j] = 500
                    else:
                        t[a, k, i, j] = -32767
                        s[a, k, i, j] = FILL_F
                        sd[a, k, i, j] = -32767
    v = f.createVariable('t_sd', 'h', ('time', 'depth', 'lat', 'lon')); v[:] = sd
    v.scale_factor = np.float32(0.001); v.add_offset = np.float32(0.0); v._FillValue = np.int16(-32767)
    v.standard_name = b'sea_water_temperature'; v.long_name = b'standard deviation of temperature'; v.units = b'degrees_celsius'
    v = f.createVariable('t_an', 'h', ('time', 'depth', 'lat', 'lon')); v[:] = t
    v.scale_factor = np.float32(0.001); v.add_offset = np.float32(15.0); v._FillValue = np.int16(-32767)
    v.standard_name = b'sea_water_temperature'; v.long_name = b'Objectively analyzed mean fields for sea_water_temperature'; v.units = b'degrees_celsius'
    v = f.createVariable('s_an', 'f', ('time', 'depth', 'lat', 'lon')); v[:] = s
    v._FillValue = FILL_F; v.standard_name = b'sea_water_salinity'; v.units = b'1'; v.long_name = b'Objectively analyzed mean fields for salinity'
    f.close()


# ---------- 2. Copernicus-like potential temperature (CDF-2, 64-bit offset): -180..180 longitudes, missing_value ----------
def make_cmems():
    lat = np.arange(34.0, 36.01, 0.5)
    lon = np.arange(-41.0, -38.99, 0.5)
    dep = np.array([0.5, 10, 50, 150, 500, 1500], dtype=np.float32)
    f = netcdf_file(path('cmems_like_cdf2.nc'), 'w', version=2)
    f.Conventions = b'CF-1.8'
    f.title = b'Synthetic model-output-like test file (made-up values)'
    f.createDimension('time', 1)
    f.createDimension('depth', len(dep))
    f.createDimension('latitude', len(lat))
    f.createDimension('longitude', len(lon))
    v = f.createVariable('time', 'd', ('time',)); v[:] = [657000.0]; v.units = b'hours since 1950-01-01'; v.standard_name = b'time'; v.calendar = b'gregorian'
    v = f.createVariable('depth', 'f', ('depth',)); v[:] = dep; v.units = b'm'; v.positive = b'down'; v.standard_name = b'depth'
    v = f.createVariable('latitude', 'f', ('latitude',)); v[:] = lat; v.units = b'degrees_north'; v.standard_name = b'latitude'
    v = f.createVariable('longitude', 'f', ('longitude',)); v[:] = lon; v.units = b'degrees_east'; v.standard_name = b'longitude'
    th = np.zeros((1, len(dep), len(lat), len(lon)), dtype=np.float32)
    so = np.zeros_like(th)
    for k, z in enumerate(dep):
        for i, la in enumerate(lat):
            for j, lo in enumerate(lon):
                th[0, k, i, j] = 3.0 + 15.0 * math.exp(-float(z) / 250.0) + 0.2 * (la - 35.0)
                so[0, k, i, j] = 34.9 + 0.3 * math.exp(-float(z) / 300.0)
    th[0, 5, 0, 0] = 1e20
    so[0, 5, 0, 0] = 1e20
    v = f.createVariable('thetao', 'f', ('time', 'depth', 'latitude', 'longitude')); v[:] = th
    v.missing_value = np.float32(1e20); v.standard_name = b'sea_water_potential_temperature'; v.units = b'degrees_C'
    v = f.createVariable('so', 'f', ('time', 'depth', 'latitude', 'longitude')); v[:] = so
    v.missing_value = np.float32(1e20); v.standard_name = b'sea_water_salinity'; v.units = b'1e-3'
    f.close()


# ---------- 3. GEBCO-like elevation grid (CDF-1): int16 metres positive up, a seamount and an island ----------
def gebco_elev(la, lo):
    if la > 35.8 and lo < -40.8:
        return 50
    r2 = (la - 35.0) ** 2 + (lo + 40.0) ** 2
    return int(round(-3000 + 2400 * math.exp(-r2 / (2 * 0.15 ** 2))))


def make_gebco():
    lat = np.round(np.arange(34.0, 36.0001, 0.05), 6)
    lon = np.round(np.arange(-41.0, -38.9999, 0.05), 6)
    f = netcdf_file(path('gebco_like.nc'), 'w', version=1)
    f.Conventions = b'CF-1.6'
    f.title = b'Synthetic GEBCO-like elevation grid (made-up values)'
    f.createDimension('lat', len(lat))
    f.createDimension('lon', len(lon))
    v = f.createVariable('lat', 'd', ('lat',)); v[:] = lat; v.units = b'degrees_north'; v.standard_name = b'latitude'
    v = f.createVariable('lon', 'd', ('lon',)); v[:] = lon; v.units = b'degrees_east'; v.standard_name = b'longitude'
    e = np.zeros((len(lat), len(lon)), dtype=np.int16)
    for i, la in enumerate(lat):
        for j, lo in enumerate(lon):
            e[i, j] = gebco_elev(float(la), float(lo))
    v = f.createVariable('elevation', 'h', ('lat', 'lon')); v[:] = e; v.units = b'm'; v.long_name = b'Elevation relative to sea level'
    f.close()


# ---------- 4. Argo-like profiles with a record (unlimited) dimension (CDF-1): interleaved record variables of mixed types ----------
def make_argo():
    nlev = 11
    pres = [5, 10, 20, 40, 80, 150, 250, 400, 600, 900, 1200]
    pos = [(35.0, -40.0), (36.0, -38.0), (-10.0, 150.0)]
    f = netcdf_file(path('argo_like_records.nc'), 'w', version=1)
    f.title = b'Synthetic Argo-like profile file (made-up values)'
    f.createDimension('N_PROF', None)
    f.createDimension('N_LEVELS', nlev)
    f.createDimension('STRING8', 8)
    f.createDimension('STRING16', 16)
    v = f.createVariable('DATA_TYPE', 'c', ('STRING16',)); v[:] = np.array(list('Argo profile    '), dtype='S1')
    v = f.createVariable('PLATFORM_NUMBER', 'c', ('N_PROF', 'STRING8'))
    v[:] = np.array([list('9900001 '), list('9900002 '), list('9900003 ')], dtype='S1')
    v = f.createVariable('CYCLE_NUMBER', 'i', ('N_PROF',)); v[:] = [1, 2, 3]
    v = f.createVariable('NB_SAMPLE', 'h', ('N_PROF',)); v[:] = [11, 8, 11]
    v = f.createVariable('JULD', 'd', ('N_PROF',)); v[:] = [27000.5, 27010.25, 27020.0]; v.units = b'days since 1950-01-01 00:00:00 UTC'; v.standard_name = b'time'
    v = f.createVariable('LATITUDE', 'd', ('N_PROF',)); v[:] = [p[0] for p in pos]; v.units = b'degree_north'; v.standard_name = b'latitude'
    v = f.createVariable('LONGITUDE', 'd', ('N_PROF',)); v[:] = [p[1] for p in pos]; v.units = b'degree_east'; v.standard_name = b'longitude'
    P = np.full((3, nlev), 99999.0, dtype=np.float32)
    T = np.full((3, nlev), 99999.0, dtype=np.float32)
    S = np.full((3, nlev), 99999.0, dtype=np.float32)
    Q = np.full((3, nlev), b'1', dtype='S1')
    for p in range(3):
        n = 8 if p == 1 else nlev
        for k in range(n):
            P[p, k] = pres[k]
            T[p, k] = 4.0 + (16.0 + p) * math.exp(-pres[k] / 200.0)
            S[p, k] = 35.2 - 0.0002 * pres[k] + 0.01 * p
        for k in range(n, nlev):
            Q[p, k] = b' '
    Q[1, 4] = b'4'
    v = f.createVariable('PRES', 'f', ('N_PROF', 'N_LEVELS')); v[:] = P; v._FillValue = np.float32(99999.0); v.units = b'decibar'; v.standard_name = b'sea_water_pressure'
    v = f.createVariable('TEMP', 'f', ('N_PROF', 'N_LEVELS')); v[:] = T; v._FillValue = np.float32(99999.0); v.units = b'degree_Celsius'; v.standard_name = b'sea_water_temperature'
    v = f.createVariable('TEMP_QC', 'c', ('N_PROF', 'N_LEVELS')); v[:] = Q
    v = f.createVariable('PSAL', 'f', ('N_PROF', 'N_LEVELS')); v[:] = S; v._FillValue = np.float32(99999.0); v.units = b'psu'; v.standard_name = b'sea_water_salinity'
    f.close()


# ---------- 5. Every classic type plus packing / missing-value cases (CDF-1) ----------
def make_types():
    f = netcdf_file(path('types_classic.nc'), 'w', version=1)
    f.createDimension('n', 5)
    f.createDimension('str', 6)
    f.i_att = np.int32(-7)
    f.d_atts = np.array([1.5, -2.25], dtype='>f8')
    f.text_att = b'hello'
    f.createVariable('b', 'b', ('n',))[:] = [-128, -1, 0, 1, 127]
    f.createVariable('c', 'c', ('str',))[:] = np.array(list('abc\x00\x00\x00'), dtype='S1')
    f.createVariable('s', 'h', ('n',))[:] = [-32768, -1, 0, 1, 32767]
    f.createVariable('i', 'i', ('n',))[:] = [-2147483648, -1, 0, 1, 2147483647]
    f.createVariable('f', 'f', ('n',))[:] = [-1.5, 0.0, 3.25, 1e30, -7.125]
    f.createVariable('d', 'd', ('n',))[:] = [-1e300, 0.0, math.pi, 1e-300, 2.5]
    v = f.createVariable('pk', 'h', ('n',)); v[:] = [-1, 0, 10, 100, 101]
    v.scale_factor = np.float32(0.5); v.add_offset = np.float32(10.0); v._FillValue = np.int16(-1); v.valid_range = np.array([0, 100], dtype='>i2')
    v = f.createVariable('mv', 'f', ('n',)); v[:] = [-99.0, 1.0, -999.0, 2.0, 3.0]; v.missing_value = np.array([-99.0, -999.0], dtype='>f4')
    v = f.createVariable('ub', 'b', ('n',)); v[:] = [-1, -128, 0, 127, 1]; v._Unsigned = b'true'
    v = f.createVariable('dflt', 'f', ('n',)); v[:] = [1.0, FILL_F, 2.0, 3.0, 4.0]
    v = f.createVariable('vrun', 'h', ('n',)); v[:] = [10, 40, 50, 60, 100]
    v.scale_factor = np.float32(0.1); v.valid_max = np.float32(5.0)
    f.close()


# ---------- 6. Copernicus-like 3-D front (CDF-1) for the gridded-ocean import: DESCENDING latitude, "days since", _FillValue, an island ----------
def front_frac(lo):
    return 0.5 * (1.0 + math.tanh((lo + 40.0) / 0.3))


def make_cmems_front():
    lat = np.round(np.arange(36.0, 32.99, -0.25), 6)
    lon = np.round(np.arange(-42.0, -37.99, 0.25), 6)
    dep = np.array([0.5, 10, 30, 75, 150, 400, 1000, 2500], dtype=np.float32)
    f = netcdf_file(path('cmems_front.nc'), 'w', version=1)
    f.Conventions = b'CF-1.8'
    f.title = b'Synthetic Copernicus-like front (made-up values, not real data)'
    f.createDimension('time', 1)
    f.createDimension('depth', len(dep))
    f.createDimension('latitude', len(lat))
    f.createDimension('longitude', len(lon))
    v = f.createVariable('time', 'd', ('time',)); v[:] = [27000.0]; v.units = b'days since 1950-01-01'; v.standard_name = b'time'; v.calendar = b'standard'
    v = f.createVariable('depth', 'f', ('depth',)); v[:] = dep; v.units = b'm'; v.positive = b'down'; v.standard_name = b'depth'
    v = f.createVariable('latitude', 'f', ('latitude',)); v[:] = lat; v.units = b'degrees_north'; v.standard_name = b'latitude'
    v = f.createVariable('longitude', 'f', ('longitude',)); v[:] = lon; v.units = b'degrees_east'; v.standard_name = b'longitude'
    th = np.zeros((1, len(dep), len(lat), len(lon)), dtype=np.float32)
    so = np.zeros_like(th)
    for k, z in enumerate(dep):
        for i, la in enumerate(lat):
            for j, lo in enumerate(lon):
                if la <= 33.25 and lo <= -41.75:
                    th[0, k, i, j] = 1e20
                    so[0, k, i, j] = 1e20
                    continue
                ff = front_frac(lo)
                ts = 14.0 + 8.0 * ff
                th[0, k, i, j] = 4.0 + (ts - 4.0) * math.exp(-float(z) / 400.0)
                so[0, k, i, j] = 35.0 + 0.6 * ff * math.exp(-float(z) / 600.0)
    v = f.createVariable('thetao', 'f', ('time', 'depth', 'latitude', 'longitude')); v[:] = th
    v._FillValue = np.float32(1e20); v.standard_name = b'sea_water_potential_temperature'; v.units = b'degrees_C'
    v = f.createVariable('so', 'f', ('time', 'depth', 'latitude', 'longitude')); v[:] = so
    v._FillValue = np.float32(1e20); v.standard_name = b'sea_water_salinity'; v.units = b'1e-3'
    f.close()


# ---------- 7. HYCOM-like (CDF-2): packed int16 water_temp/salinity, valid_range, longitudes 0..360 across 180, "hours since", 2 time steps ----------
def make_hycom():
    lat = np.arange(-1.0, 1.01, 0.25)
    lon = np.arange(177.0, 183.01, 0.5)
    dep = np.array([0, 20, 100, 500, 1500], dtype=np.float64)
    f = netcdf_file(path('hycom_like.nc'), 'w', version=2)
    f.Conventions = b'CF-1.6'
    f.title = b'Synthetic HYCOM-like test file (made-up values)'
    f.createDimension('time', 2)
    f.createDimension('depth', len(dep))
    f.createDimension('lat', len(lat))
    f.createDimension('lon', len(lon))
    v = f.createVariable('time', 'd', ('time',)); v[:] = [219000.0, 219024.0]; v.units = b'hours since 2000-01-01 00:00:00'; v.calendar = b'gregorian'; v.axis = b'T'
    v = f.createVariable('depth', 'd', ('depth',)); v[:] = dep; v.units = b'm'; v.positive = b'down'; v.axis = b'Z'
    v = f.createVariable('lat', 'd', ('lat',)); v[:] = lat; v.units = b'degrees_north'; v.axis = b'Y'
    v = f.createVariable('lon', 'd', ('lon',)); v[:] = lon; v.units = b'degrees_east'; v.axis = b'X'
    wt = np.zeros((2, len(dep), len(lat), len(lon)), dtype=np.int16)
    sa = np.zeros_like(wt)
    for a in range(2):
        for k, z in enumerate(dep):
            for i, la in enumerate(lat):
                for j, lo in enumerate(lon):
                    t = 5.0 + 23.0 * math.exp(-z / 250.0) + 0.5 * (lo - 180.0) + 0.3 * a
                    s = 34.6 + 0.4 * math.exp(-z / 400.0)
                    wt[a, k, i, j] = int(round((t - 20.0) / 0.001))
                    sa[a, k, i, j] = int(round((s - 20.0) / 0.001))
    wt[0, 0, 0, 0] = 29000
    wt[0, 4, 8, 12] = -30000
    sa[0, 4, 8, 12] = -30000
    v = f.createVariable('water_temp', 'h', ('time', 'depth', 'lat', 'lon')); v[:] = wt
    v.scale_factor = np.float32(0.001); v.add_offset = np.float32(20.0); v._FillValue = np.int16(-30000); v.valid_range = np.array([-20000, 20000], dtype='>i2')
    v.units = b'degC'; v.long_name = b'Water Temperature'
    v = f.createVariable('salinity', 'h', ('time', 'depth', 'lat', 'lon')); v[:] = sa
    v.scale_factor = np.float32(0.001); v.add_offset = np.float32(20.0); v._FillValue = np.int16(-30000)
    v.units = b'psu'; v.long_name = b'Salinity'
    f.close()


# ---------- 8. Sound-speed field (CDF-1): depth axis stored NEGATIVE with no "positive" attribute, missing_value, valid_range ----------
def make_soundspeed():
    lat = np.array([10.0, 10.5, 11.0])
    lon = np.array([-30.0, -29.5, -29.0])
    zz = np.array([0.0, -50.0, -200.0, -1000.0], dtype=np.float32)
    f = netcdf_file(path('soundspeed_like.nc'), 'w', version=1)
    f.title = b'Synthetic sound-speed grid (made-up values)'
    f.createDimension('depth', len(zz))
    f.createDimension('lat', len(lat))
    f.createDimension('lon', len(lon))
    v = f.createVariable('depth', 'f', ('depth',)); v[:] = zz; v.units = b'm'
    v = f.createVariable('lat', 'd', ('lat',)); v[:] = lat; v.units = b'degrees_north'
    v = f.createVariable('lon', 'd', ('lon',)); v[:] = lon; v.units = b'degrees_east'
    c = np.zeros((len(zz), len(lat), len(lon)), dtype=np.float32)
    for k, z in enumerate(zz):
        for i in range(len(lat)):
            for j in range(len(lon)):
                c[k, i, j] = 1540.0 - 0.04 * (-z) + 0.000016 * z * z + 0.5 * j
    c[3, 2, 2] = -999.0
    c[0, 0, 0] = 1700.0
    v = f.createVariable('sound_speed', 'f', ('depth', 'lat', 'lon')); v[:] = c
    v.standard_name = b'sea_water_speed_of_sound'; v.units = b'm s-1'; v.missing_value = np.float32(-999.0); v.valid_range = np.array([1400.0, 1650.0], dtype='>f4')
    f.close()


# ---------- 9. GMT-style elevation grid (CDF-1): x/y coordinates named only by long_name and "degrees", variable z, no sign attributes ----------
def make_gmt():
    x = np.round(np.arange(-5.0, -3.99, 0.1), 6)
    y = np.round(np.arange(50.0, 51.01, 0.1), 6)
    f = netcdf_file(path('gmt_like.nc'), 'w', version=1)
    f.title = b'Synthetic GMT-style grid (made-up values)'
    f.createDimension('x', len(x))
    f.createDimension('y', len(y))
    v = f.createVariable('x', 'd', ('x',)); v[:] = x; v.long_name = b'Longitude'; v.units = b'degrees'
    v = f.createVariable('y', 'd', ('y',)); v[:] = y; v.long_name = b'Latitude'; v.units = b'degrees'
    z = np.zeros((len(y), len(x)), dtype=np.float32)
    for i, la in enumerate(y):
        for j, lo in enumerate(x):
            z[i, j] = -80.0 - 40.0 * (lo + 5.0) + (60.0 if la > 50.85 else 0.0)
    v = f.createVariable('z', 'f', ('y', 'x')); v[:] = z
    f.close()


def dump_expected():
    exp = {}
    for name in sorted(os.listdir(OUT)):
        if not name.endswith('.nc'):
            continue
        f = netcdf_file(path(name), 'r', mmap=False, maskandscale=False)
        d = {'version_byte': int(f.version_byte), 'dims': {k: (None if v is None else int(v)) for k, v in f.dimensions.items()}, 'vars': {}}
        for vn, v in f.variables.items():
            a = np.asarray(v.data)
            if a.dtype.kind == 'S':
                vals = [x.decode('latin-1') for x in a.reshape(-1)]
            else:
                vals = [None if (isinstance(x, float) and not math.isfinite(x)) else x for x in a.reshape(-1).tolist()]
            d['vars'][vn] = {'shape': list(a.shape), 'typecode': v.typecode(), 'raw': vals}
        f.close()
        exp[name] = d
    with open(path('expected.json'), 'w') as fp:
        json.dump(exp, fp, separators=(',', ':'))


if __name__ == '__main__':
    make_woa()
    make_cmems()
    make_gebco()
    make_argo()
    make_types()
    make_cmems_front()
    make_hycom()
    make_soundspeed()
    make_gmt()
    dump_expected()
    for n in sorted(os.listdir(OUT)):
        print(n, os.path.getsize(path(n)), file=sys.stdout)
