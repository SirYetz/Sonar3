#!/usr/bin/env python3
"""v82: synthetic curvilinear ocean-model files shaped like the user's model output (SHOC / COMPAS / eReefs naming: zc, botz, eta, temp, salt,
u, v, dens, sound, Kz, wind_u, wind_v, sonic_depth, sound_channel on latitude(j, i) / longitude(j, i)), written to tests/fixtures/curvi/.
A rotated, stretched grid off Jervis Bay with a land corner. All values synthetic (smooth analytic fields), no real data.
  shoc_like_cdf2.nc   NetCDF 64-bit offset (like the user's file), zc(k) negative, positive = up
  shoc_like_nc4.nc    the same as NetCDF-4 (deflate + shuffle)
  shoc_like_zc3d.nc   zc(k, j, i) (the same levels written per cell), no "positive" attribute
Usage: python3 tools/make_curvi_fixture.py
"""
import os, numpy as np, netCDF4

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tests', 'fixtures', 'curvi')
os.makedirs(OUT, exist_ok=True)
NJ, NI, NK, NT = 36, 28, 10, 3
LAT0, LON0, ROT = -34.6, 151.6, np.radians(35)
j, i = np.meshgrid(np.arange(NJ), np.arange(NI), indexing='ij')
# stretched cell sizes: finer near the coast (low i)
x_km = 2.0 * i + 0.03 * i ** 2
y_km = 3.0 * (j - NJ / 2)
xr = x_km * np.cos(ROT) - y_km * np.sin(ROT)
yr = x_km * np.sin(ROT) + y_km * np.cos(ROT)
lat = LAT0 + yr / 111.195
lon = LON0 + xr / (111.195 * np.cos(np.radians(LAT0)))
zc = -np.array([800, 500, 300, 200, 120, 75, 40, 20, 8, 1.5])  # deep to shallow, like the model output
dist = np.hypot(x_km, 0.3 * y_km)
botz = -(30 + 1800 / (1 + np.exp(-(dist - 35) / 8)))  # shelf then slope
land = (i < 4) & (j > 26)
FILL = np.float32(1e35)


def fields(t):
    d = -zc[:, None, None]
    T = 23 + 0.8 * t - 13 * (1 - np.exp(-d / 350)) + 0.6 * np.sin(j / 5.0) * np.exp(-d / 200) + 0.02 * i
    S = 35.6 - 0.3 * (1 - np.exp(-d / 400)) + 0.002 * j
    c = 1449.2 + 4.6 * T - 0.055 * T ** 2 + 0.00029 * T ** 3 + (1.34 - 0.01 * T) * (S - 35) + 0.016 * d
    rho = 1025 + 0.2 * (25 - T) + 0.78 * (S - 35)
    U = 0.4 * np.exp(-d / 150) * np.cos(j / 6.0) + 0 * i
    V = -0.3 * np.exp(-d / 150) * np.sin(i / 7.0) + 0 * j
    Kz = 1e-4 * np.exp(-d / 50) + 1e-5 + 0 * i
    wet = (zc[:, None, None] >= botz[None]) & ~land[None]
    out = {}
    for n, a in [('temp', T), ('salt', S), ('sound', c), ('dens', rho), ('u', U), ('v', V), ('Kz', Kz)]:
        a = np.broadcast_to(a, (NK, NJ, NI)).astype('f4').copy(); a[~wet] = FILL; out[n] = a
    eta = (0.12 * np.sin(i / 4.0 + t) + 0.05 * np.cos(j / 3.0)).astype('f4'); eta[land] = FILL
    son = np.full((NJ, NI), 60 + 10 * t, 'f4') + (0.5 * j).astype('f4'); son[land] = FILL
    chan = np.full((NJ, NI), 900, 'f4') + (2.0 * i).astype('f4'); chan[land] = FILL
    return out, eta, son, chan


def write(path, fmt, zc3d=False, **kw):
    d = netCDF4.Dataset(path, 'w', format=fmt)
    d.createDimension('time', None); d.createDimension('k', NK); d.createDimension('j', NJ); d.createDimension('i', NI)
    d.title = 'Synthetic curvilinear model output (test fixture)'; d.Conventions = 'CF-1.0'
    if zc3d:
        z = d.createVariable('zc', 'f4', ('k', 'j', 'i')); z[:] = np.broadcast_to(zc[:, None, None], (NK, NJ, NI)); z.units = 'm'; z.long_name = 'Z coordinate'
    else:
        z = d.createVariable('zc', 'f4', ('k',)); z[:] = zc; z.units = 'm'; z.positive = 'up'; z.axis = 'Z'; z.long_name = 'Z coordinate'
    la = d.createVariable('latitude', 'f8', ('j', 'i')); la[:] = lat; la.units = 'degrees_north'; la.long_name = 'Latitude'
    lo = d.createVariable('longitude', 'f8', ('j', 'i')); lo[:] = lon; lo.units = 'degrees_east'; lo.long_name = 'Longitude'
    b = d.createVariable('botz', 'f4', ('j', 'i'), fill_value=FILL, **kw); bz = botz.astype('f4'); bz[land] = FILL; b[:] = bz; b.units = 'metre'; b.long_name = 'Depth of sea-bed'
    t = d.createVariable('time', 'f8', ('time',)); t.units = 'days since 2026-12-08 00:00:00'; t.long_name = 'Time'
    spec = [('eta', 'metre', 3), ('salt', 'PSU', 4), ('u', 'ms-1', 4), ('v', 'ms-1', 4), ('temp', 'degrees C', 4), ('wind_u', 'Nm-2', 3), ('wind_v', 'Nm-2', 3),
            ('Kz', 'm2s-1', 4), ('sound', 'ms-1', 4), ('sound_channel', 'm', 3), ('sonic_depth', 'm', 3), ('dens', 'kg m-3', 4)]
    V = {}
    for n, units, nd in spec:
        V[n] = d.createVariable(n, 'f4', ('time', 'k', 'j', 'i') if nd == 4 else ('time', 'j', 'i'), fill_value=FILL, **kw); V[n].units = units
    for k in range(NT):
        t[k] = 0.5 * k
        f, eta, son, chan = fields(k)
        for n in ['temp', 'salt', 'sound', 'dens', 'u', 'v', 'Kz']: V[n][k] = f[n]
        V['eta'][k] = eta; V['sonic_depth'][k] = son; V['sound_channel'][k] = chan
        w = (0.1 * np.ones((NJ, NI))).astype('f4'); w[land] = FILL; V['wind_u'][k] = w; V['wind_v'][k] = -w
    d.close()


write(os.path.join(OUT, 'shoc_like_cdf2.nc'), 'NETCDF3_64BIT_OFFSET')
write(os.path.join(OUT, 'shoc_like_nc4.nc'), 'NETCDF4', zlib=True, shuffle=True)
write(os.path.join(OUT, 'shoc_like_zc3d.nc'), 'NETCDF3_64BIT_OFFSET', zc3d=True)
print('wrote', sorted(os.listdir(OUT)), sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB')
