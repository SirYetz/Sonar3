#!/usr/bin/env python3
"""v85: replicas of the LAYOUT of the user's model output files (from his Check a file reports, 2026-12-11; the files themselves cannot be shared).
Real layout (both files): NetCDF 64-bit offset (CDF-2); dimensions time (unlimited, 21 and 25 steps), i=52, j=79, k=64; variables in this order:
  zc(k) double m · longitude(j, i) double degrees_east · latitude(j, i) double degrees_north · botz(j, i) double metre standard_name=depth ·
  time(time) double "days since 2026-12-09 00:00:00" · eta(time, j, i) metre · salt, u, v, temp(time, k, j, i) PSU / ms-1 / ms-1 / "degrees C" ·
  wind_u, wind_v(time, j, i) Nm-2 (wind STRESS) · Kz(time, k, j, i) m2s-1 · sound(time, k, j, i) ms-1 · sound_channel(time, k, j, i) m ·
  sonic_depth(time, j, i) m · dens(time, k, j, i) kg m-3; floats unless said; CF standard names as in the reports.
What the reports do not show is how land and cells below the seabed are marked, so three variants (all values synthetic, a rotated grid off
Jervis Bay with a coast):
  userlayout_cf.nc      _FillValue 1e35 on land and below the seabed; zc positive="up"; botz NaN-free, land botz = 1e35 with _FillValue
  userlayout_nofill.nc  no fill attributes at all: 1e35 written raw on land / below the seabed; land botz = +99 (a model "land cell" marker)
  userlayout_zeros.nc   no fill attributes: 0.0 written below the seabed and on land (worst case); land botz = NaN
Small versions (j=18, i=12, k=64, 3 steps) go to tests/fixtures/userlayout/. With --big, a full-size copy of the first file's layout
(79 x 52 cells, 64 levels, 21 steps: 178,161,680 bytes like out_cf (5).nc) is written to the path given after --big.
Usage: python3 tools/make_userlayout_fixture.py [--big /tmp/userlayout_big.nc]
"""
import os, sys, numpy as np, netCDF4

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tests', 'fixtures', 'userlayout')
FILL = 1e35
LAT0, LON0, ROT = -35.15, 150.95, np.radians(30)


def grid(NJ, NI):
    j, i = np.meshgrid(np.arange(NJ), np.arange(NI), indexing='ij')
    sx, sy = 60.0 / NI, 90.0 / NJ  # about 60 km x 90 km whatever the cell count
    x_km = sx * i * (1 + 0.4 * i / NI)
    y_km = sy * (j - NJ / 2)
    xr = x_km * np.cos(ROT) - y_km * np.sin(ROT)
    yr = x_km * np.sin(ROT) + y_km * np.cos(ROT)
    lat = LAT0 + yr / 111.195
    lon = LON0 + xr / (111.195 * np.cos(np.radians(LAT0)))
    dist = x_km  # offshore distance
    depth = 25 + 4300 / (1 + np.exp(-(dist - 32) / 6))  # shelf, slope, abyss (m, positive)
    land = (i < max(2, NI // 12)) & (j > NJ // 2)
    return lat, lon, depth, land, i, j


def zlevels(NK):
    k = np.arange(NK)
    d = 0.5 + 4999.5 * ((NK - 1 - k) / (NK - 1)) ** 2.4  # cell centres, k=0 deepest
    return -d  # heights (negative down), deep to shallow like the model output


def fields(t, zc, depth, land, i, j):
    d = -zc[:, None, None]
    T = 21 + 0.3 * t - 17 * (1 - np.exp(-d / 600)) + 0.8 * np.sin(j / 6.0) * np.exp(-d / 150) + 0.01 * i
    S = 35.5 - 0.9 * (1 - np.exp(-d / 900)) + 0.4 * (1 - np.exp(-d / 3000)) + 0.001 * j
    c = 1449.2 + 4.6 * T - 0.055 * T ** 2 + 0.00029 * T ** 3 + (1.34 - 0.01 * T) * (S - 35) + 0.016 * d
    rho = 1025 + 0.2 * (25 - T) + 0.78 * (S - 35) + 0.0045 * d
    U = 0.5 * np.exp(-d / 200) * np.cos(j / 7.0) + 0 * i
    V = -0.4 * np.exp(-d / 200) * np.sin(i / 8.0) + 0 * j
    Kz = 1e-4 * np.exp(-d / 60) + 1e-5 + 0 * i
    axis = np.take(d[:, 0, 0], np.argmin(c, axis=0))  # depth of minimum c per column
    chan = np.broadcast_to(axis, c.shape).astype('f4').copy()  # sound_channel(time, k, j, i): written per level (meaning unknown; m)
    lv = d[:, 0, 0]; o = np.argsort(lv); top = np.empty_like(lv)  # a level is wet while its top is above the seabed (part-filled bottom cells)
    for n, k in enumerate(o):
        up1 = lv[o[n - 1]] if n > 0 else 0.0; th = (lv[o[n + 1]] - up1) / 2 if n + 1 < len(o) else lv[k] - up1; top[k] = lv[k] - max(0.0, th) / 2
    wet = (top[:, None, None] < depth[None]) & ~land[None]
    eta = (0.15 * np.sin(i / 5.0 + 0.3 * t) + 0.05 * np.cos(j / 4.0)).astype('f4')
    son = (40 + 5 * t + 0.5 * j + 0 * i).astype('f4')
    tau = (0.08 + 0 * i).astype('f4')
    return {'temp': T, 'salt': S, 'sound': c, 'dens': rho, 'u': U, 'v': V, 'Kz': Kz, 'sound_channel': chan}, wet, {'eta': eta, 'sonic_depth': son, 'wind_u': tau, 'wind_v': -tau}


def write(path, variant, NJ, NI, NK, NT, t0='2026-12-09'):
    lat, lon, depth, land, i, j = grid(NJ, NI)
    zc = zlevels(NK)
    d = netCDF4.Dataset(path, 'w', format='NETCDF3_64BIT_OFFSET')
    d.createDimension('time', None); d.createDimension('i', NI); d.createDimension('j', NJ); d.createDimension('k', NK)
    nofill = variant != 'cf'
    kw = {} if nofill else {'fill_value': FILL}
    def var(name, typ, dims, units, sn=None, **extra):
        v = d.createVariable(name, typ, dims, **({**kw, **extra} if typ == 'f4' or name == 'botz' else extra))
        if nofill: v.set_auto_mask(False)
        v.units = units
        if sn: v.standard_name = sn
        return v
    z = d.createVariable('zc', 'f8', ('k',)); z.units = 'm'
    if variant == 'cf': z.positive = 'up'; z.axis = 'Z'
    z[:] = zc
    lo = var('longitude', 'f8', ('j', 'i'), 'degrees_east', 'longitude'); lo[:] = lon
    la = var('latitude', 'f8', ('j', 'i'), 'degrees_north', 'latitude'); la[:] = lat
    bz = var('botz', 'f8', ('j', 'i'), 'metre', 'depth'); b = -depth.copy()
    b[land] = FILL if variant != 'zeros' else np.nan
    if variant == 'nofill': b[land] = 99.0
    bz[:] = b
    tv = d.createVariable('time', 'f8', ('time',)); tv.units = f'days since {t0} 00:00:00'; tv.standard_name = 'time'
    spec = [('eta', 3, 'metre', 'sea_surface_height_above_geoid'), ('salt', 4, 'PSU', 'sea_water_salinity'), ('u', 4, 'ms-1', 'eastward_sea_water_velocity'),
            ('v', 4, 'ms-1', 'northward_sea_water_velocity'), ('temp', 4, 'degrees C', 'sea_water_temperature'), ('wind_u', 3, 'Nm-2', 'surface_eastward_wind_stress'),
            ('wind_v', 3, 'Nm-2', 'surface_northward_wind_stress'), ('Kz', 4, 'm2s-1', 'sea_water_vertical_diffusivity'), ('sound', 4, 'ms-1', 'speed_of_sound_in_sea_water'),
            ('sound_channel', 4, 'm', None), ('sonic_depth', 3, 'm', None), ('dens', 4, 'kg m-3', 'sea_water_density')]
    V = {n: var(n, 'f4', ('time', 'k', 'j', 'i') if nd == 4 else ('time', 'j', 'i'), u, sn) for n, nd, u, sn in spec}
    bad = np.float32(0.0) if variant == 'zeros' else np.float32(FILL)
    for t in range(NT):
        tv[t] = t / 24.0  # hourly
        f4, wet, f3 = fields(t, zc, depth, land, i, j)
        for n, a in f4.items():
            a = np.broadcast_to(a, (NK, NJ, NI)).astype('f4').copy(); a[~wet] = bad; V[n][t] = a
        for n, a in f3.items():
            a = np.broadcast_to(a, (NJ, NI)).astype('f4').copy(); a[land] = bad; V[n][t] = a
    d.close()


if __name__ == '__main__':
    if '--big' in sys.argv:
        p = sys.argv[sys.argv.index('--big') + 1]
        write(p, 'cf', 79, 52, 64, 21)
        print('wrote', p, os.path.getsize(p), 'bytes')
    else:
        os.makedirs(OUT, exist_ok=True)
        for v in ['cf', 'nofill', 'zeros']:
            write(os.path.join(OUT, f'userlayout_{v}.nc'), v, 18, 12, 64, 3)
        print('wrote', sorted(os.listdir(OUT)), sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB')
