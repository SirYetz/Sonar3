#!/usr/bin/env python3
"""v88: a realistic home-test NetCDF in the SAME LAYOUT as the user's model output (tools/make_userlayout_fixture.py: CDF-2, time unlimited,
i=52, j=79, k=64, curvilinear rotated grid off Jervis Bay, the same 17 variables, names, units and _FillValue 1e35), but with water that
changes over time in a believable way, so the Ocean data time bar, profiles and Section have something to show:
- a warm-core (anticyclonic) eddy, ~25 km radius, +2.5 degC at the surface, its mixed layer 70 m deeper, drifting south-west at ~0.15 m/s;
- an East Australian Current-like front offshore (warmer, saltier water to the east, a southward jet along it);
- a daily cycle: the mixed layer shoals in the afternoon and the top ~15 m warms (afternoon effect), deepens again at night;
- a semi-diurnal tide in sea level (0.6 m), a sea-breeze cycle in the wind stress;
- Antarctic Intermediate Water salinity minimum near 900 m; deep water ~2 degC.
Sound speed is Mackenzie (1981) from T, S, depth; sonic_depth and sound_channel are computed from it. All values synthetic, not real ocean.
Usage: python3 tools/make_hometest_nc.py OUT.nc [hours_between_steps=3] [steps=25]
"""
import sys, os, numpy as np, netCDF4
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_userlayout_fixture import grid, zlevels, FILL, ROT

def mackenzie(T, S, D):
    return (1448.96 + 4.591 * T - 5.304e-2 * T**2 + 2.374e-4 * T**3 + 1.340 * (S - 35) + 1.630e-2 * D + 1.675e-7 * D**2
            - 1.025e-2 * T * (S - 35) - 7.139e-13 * T * D**3)

def main():
    out = sys.argv[1]; dh = float(sys.argv[2]) if len(sys.argv) > 2 else 3.0; NT = int(sys.argv[3]) if len(sys.argv) > 3 else 25
    NJ, NI, NK = 79, 52, 64
    lat, lon, depth, land, i, j = grid(NJ, NI)
    sx, sy = 60.0 / NI, 90.0 / NJ
    X = sx * i * (1 + 0.4 * i / NI); Y = sy * (j - NJ / 2)            # km in the model's own frame (x offshore, y along the coast)
    xr = X * np.cos(ROT) - Y * np.sin(ROT); yr = X * np.sin(ROT) + Y * np.cos(ROT)   # km east, km north
    zc = zlevels(NK); d = -zc[:, None, None]                         # depth of each level (m, positive down), deep to shallow
    lv = d[:, 0, 0]; o = np.argsort(lv); top = np.empty_like(lv)
    for n, k in enumerate(o):
        up1 = lv[o[n - 1]] if n > 0 else 0.0; th = (lv[o[n + 1]] - up1) / 2 if n + 1 < len(o) else lv[k] - up1; top[k] = lv[k] - max(0.0, th) / 2
    wet = (top[:, None, None] < depth[None]) & ~land[None]
    ds = netCDF4.Dataset(out, 'w', format='NETCDF3_64BIT_OFFSET')
    ds.title = 'Sonar TDA home test file: synthetic ocean in the layout of the user model output (NOT real data)'
    ds.createDimension('time', None); ds.createDimension('i', NI); ds.createDimension('j', NJ); ds.createDimension('k', NK)
    def var(name, typ, dims, units, sn=None, ln=None):
        v = ds.createVariable(name, typ, dims, fill_value=FILL) if typ == 'f4' or name == 'botz' else ds.createVariable(name, typ, dims)
        v.units = units
        if sn: v.standard_name = sn
        if ln: v.long_name = ln
        return v
    z = ds.createVariable('zc', 'f8', ('k',)); z.units = 'm'; z.positive = 'up'; z.axis = 'Z'; z[:] = zc
    var('longitude', 'f8', ('j', 'i'), 'degrees_east', 'longitude')[:] = lon
    var('latitude', 'f8', ('j', 'i'), 'degrees_north', 'latitude')[:] = lat
    b = -depth.copy(); b[land] = FILL; var('botz', 'f8', ('j', 'i'), 'metre', 'depth')[:] = b
    tv = ds.createVariable('time', 'f8', ('time',)); tv.units = 'days since 2026-12-09 00:00:00'; tv.standard_name = 'time'; tv.calendar = 'gregorian'
    spec = [('eta', 3, 'metre', 'sea_surface_height_above_geoid', 'Surface elevation'), ('salt', 4, 'PSU', 'sea_water_salinity', 'Salinity'),
            ('u', 4, 'ms-1', 'eastward_sea_water_velocity', 'Eastward current'), ('v', 4, 'ms-1', 'northward_sea_water_velocity', 'Northward current'),
            ('temp', 4, 'degrees C', 'sea_water_temperature', 'Temperature'), ('wind_u', 3, 'Nm-2', 'surface_eastward_wind_stress', 'Eastward wind stress'),
            ('wind_v', 3, 'Nm-2', 'surface_northward_wind_stress', 'Northward wind stress'), ('Kz', 4, 'm2s-1', 'sea_water_vertical_diffusivity', 'Vertical diffusivity'),
            ('sound', 4, 'ms-1', 'speed_of_sound_in_sea_water', 'Sound speed'), ('sound_channel', 4, 'm', None, 'Sound channel axis depth'),
            ('sonic_depth', 3, 'm', None, 'Sonic layer depth'), ('dens', 4, 'kg m-3', 'sea_water_density', 'Density')]
    V = {n: var(n, 'f4', ('time', 'k', 'j', 'i') if nd == 4 else ('time', 'j', 'i'), u, sn, ln) for n, nd, u, sn, ln in spec}
    R = 25.0
    for t in range(NT):
        h = t * dh; tv[t] = h / 24.0
        ex, ey = 45.0 - 0.15 * 3.6 * h * 0.7, 5.0 - 0.15 * 3.6 * h * 0.7          # eddy centre, km east / north of the grid origin, drifting SW
        r2 = ((xr - ex)**2 + (yr - ey)**2) / R**2; G = np.exp(-r2)[None]
        front = np.tanh((xr - 38.0) / 8.0)[None]                                  # +1 offshore (EAC water), -1 inshore
        day = np.sin(2 * np.pi * (h - 9) / 24.0)                                    # +1 at 15:00 (local, nominal), -1 at 03:00
        mld = 55 - 20 * max(0.0, day) + 15 * max(0.0, -day) + 70 * G + 10 * front    # mixed layer depth (m)
        Tml = 21.8 + 0.6 * front + 2.5 * G
        Tdeep = 2.0 + 2.5 * np.exp(-d / 1800.0)
        below = np.maximum(0.0, d - mld)
        T = Tdeep + (Tml - Tdeep) * np.exp(-below / 520.0)
        T = T + 0.5 * max(0.0, day) * np.exp(-d / 6.0)                               # afternoon warming of the top few metres
        S = 34.72 + 0.83 * np.exp(-d / 350.0) - 0.35 * np.exp(-((d - 900) / 350.0)**2) + 0.15 * front * np.exp(-d / 300.0) + 0.1 * G * np.exp(-d / 400.0)
        c = mackenzie(T, S, d)
        rho = 1000 + (28.1 - 0.17 * T - 0.004 * T**2 + 0.78 * (S - 35)) + 0.00445 * d
        # currents: anticyclonic (anticlockwise in the southern hemisphere) eddy + southward jet along the front, decaying with depth
        rr = np.sqrt(r2); vt = 0.9 * rr * np.exp(0.5 - 0.5 * rr**2)
        ang = np.arctan2(yr - ey, xr - ex)
        ue = -vt * np.sin(ang); ve = vt * np.cos(ang)
        jet = -0.9 * np.exp(-((xr - 38.0) / 9.0)**2)
        dec = np.exp(-d / 450.0)
        U = (ue[None]) * dec; Vv = (ve + jet)[None] * dec
        Kz = 1e-5 + 5e-3 * (d < mld) + 1e-4 * np.exp(-d / 80.0)
        eta = 0.6 * np.sin(2 * np.pi * h / 12.42) + 0.25 * np.exp(-r2) + 0.08 * np.tanh((xr - 38) / 8)
        tau = 0.04 + 0.08 * max(0.0, day)
        cw = np.where(wet, c, np.inf); kmin = np.argmin(cw, axis=0); axis = lv[kmin]
        son = np.zeros((NJ, NI))
        order = np.argsort(lv)
        for a in range(NJ):
            for bb in range(NI):
                col = [(lv[k], c[k, a, bb]) for k in order if wet[k, a, bb]]
                for q in range(1, len(col) - 1):
                    if col[q][1] >= col[q - 1][1] and col[q][1] > col[q + 1][1]: son[a, bb] = col[q][0]; break
        f4 = {'temp': T, 'salt': S, 'sound': c, 'dens': rho, 'u': U, 'v': Vv, 'Kz': Kz, 'sound_channel': np.broadcast_to(axis, c.shape)}
        f3 = {'eta': eta, 'sonic_depth': son, 'wind_u': tau * np.cos(np.radians(60)) + 0 * xr, 'wind_v': tau * np.sin(np.radians(60)) + 0 * xr}
        for n, a in f4.items():
            a = np.broadcast_to(a, (NK, NJ, NI)).astype('f4').copy(); a[~wet] = FILL; V[n][t] = a
        for n, a in f3.items():
            a = np.broadcast_to(a, (NJ, NI)).astype('f4').copy(); a[land] = FILL; V[n][t] = a
    ds.close()
    print('wrote', out, os.path.getsize(out), 'bytes,', NT, 'steps every', dh, 'h')

if __name__ == '__main__':
    main()
