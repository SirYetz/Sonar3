# Built-in ocean (v80)

Source: NOAA NCEI World Ocean Atlas 2023, 1991-2020 climate normal (decav91C0), 1 degree, objectively analysed means ("an"), CSV:
`https://www.ncei.noaa.gov/data/oceans/woa/WOA23/DATA/{temperature|salinity}/csv/decav91C0/1.00/woa23_decav91C0_{t|s}{MM}an01.csv.gz`, MM 00 (annual) and 01-12.
In-situ temperature (ITS-90) and practical salinity. Months: 57 levels to 1500 m; below that the annual field (102 levels to 5500 m) for every month.
Region 70E-180E, 50S-50N (100 x 110 cells).

Build: `python3 tools/make_oceanclim.py <dir with the 26 files>` -> src/data/oceanclimdata.js + tests/fixtures/oceanclim_samples.json.
Coding: per block (each month; the deep annual block), per variable: valid-level counts per cell (uint8), then vertical differences of values quantised to
0.01 degC / 0.005 salinity (zigzag uint16, byte planes), zlib, base64. Decoded by src/data/oceanclim.js (oclMonth, oclCellProfile).

Use: src/data/oceanclim.js oclNetcdf(month, S, N, W, E) writes an in-memory NetCDF-3 file (src/data/ncwrite.js) that ui/ncimport.js nciBuiltinOcean feeds to
the existing nciImportOceanGrid (the same path as a user's NetCDF: CF checks, monthly-climatology note, map-plane raster, area.oceanGrid) and
nciImportProfile for the centre profile (the main ocean). Entry points: World map Water card (Use this box), Ocean tab "Built-in ocean ... Use for this
area" (both builds). Tests: tests/oceanclim.test.mjs; tools/worldmap2_check.mjs.
Honesty: labelled a climatology everywhere (average conditions, not today's ocean; 1 degree cells miss narrow currents, fronts and eddies).

## Built from the real files (2026-12-10)
26 WOA23 CSVs (woa23_decav91C0_{t,s}{00..12}an01.csv.gz) supplied by the user. Output: 100 x 110 cells, 57 monthly + 45 deep levels, src/data/oceanclimdata.js 8.3 MB, hash aedbf209cda0d281, 484 sample checks. Rebuild: `python3 tools/make_oceanclim.py <folder with the 26 files>` (about 20 s).
