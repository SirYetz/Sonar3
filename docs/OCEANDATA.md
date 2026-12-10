# Ocean data view and curvilinear model grids (v82)

## Why
The user's operational files are ocean-model output on a **curvilinear grid**. One example: NetCDF 64-bit offset, about 200 MB, with files up to about 1 GB. Its variables:
- grid and time: zc, latitude, longitude, botz, time;
- fields: eta, salt, u, v, temp, wind_u, wind_v, Kz, sound, sound_channel, sonic_depth, dens.

Latitude and longitude are 2-D, one value per model cell. Until v81 the importer stopped at "curvilinear grid (not supported yet)". The
user also wanted a viewer that shows any field top-down by depth and time, gives the column at a point, and cuts a Section between a ship and
a submarine through the file's own water. He also wanted a 3D view of a surface field, to see eddies. The real file cannot be shared, so the
work was built on a synthetic file with the same names and units (`tools/make_curvi_fixture.py`), to be tested by trial and error on his network.

## Curvilinear grids (`src/data/curvi.js`, prefix cvg)
* `cvgFind(file)` finds the 2-D latitude/longitude pair (the importer's scoring) and its (j, i) dimensions.
* `cvgBuild(file)` puts a regular lat/lon grid over the model domain. Its spacing is the median model cell size: the smaller of the two cell
  sides, with the grid capped at 1.5 M cells. Each regular cell takes the **nearest model cell** (bucket search). It stays empty when that
  cell is further than 0.75 of the local cell diagonal, which means it lies outside the domain. No smoothing.
* The result is a virtual file (format `regrid`, `file.virtual`):
  * 1-D latitude and longitude;
  * every (j, i) variable on (lat, lon);
  * other variables pass through.

  `data/netcdf.js` sends `ncReadRaw` / `ncReadAsync` to it. A read fetches only the bounding box of the model cells it needs.
* Depth stored per cell (`zc(k, j, i)` or `zc(time, k, j, i)`) becomes one level list: the median per level over about 400 sampled cells.
* Large files: `ui/ncimport.js` builds the view after a header-only open (`cvgBuildAsync`). `nciPrefetch` translates every regular-grid read
  into the model cells it needs (`virtual.sourceReqs`), then returns `cvgWith(view, fetched source)`.
* Importer names added: z `zc z_centre zt z_t nav_lev`, sound speed `sound snd`, bathymetry `botz bathy_t ht bottom_depth`.
* Bug fixed on the way: NetCDF-4 files with an unlimited time dimension reported `numrecs` 0 (now the record dimension length).

## Ocean data view (`src/data/oceanfield.js` odv, `src/ui/oceanview.js` ovw)
A new top-bar workspace, **Ocean data**, in both builds. The Section-only page keeps a two-button switch: Section and Ocean data.

**Sources.**
- **Open a file…** takes NetCDF classic or NetCDF-4, regular or curvilinear, of any size.
- **Built-in ocean** shows the WOA month, ±6° latitude and ±8° longitude around the area.

**Layers.** `odvLayers` lists every field on the grid:
- Pairs u/v, uo/vo, wind_u/wind_v and similar become vector layers: colour for speed, arrows for direction.
- The seabed variable is shown positive down.
- Palettes are chosen by kind: thermal, haline, speed, dense, diverging, depth.
- **Computed** layers are added when the file has T and S but lacks them:
  - sound speed (Mackenzie);
  - sigma-t (UNESCO 1981 at p = 0);
  - sonic layer depth (first c maximum, as `profileDiagnostics`);
  - channel axis (c minimum).

**Map.** `odvSlice` reads one depth and time (stride when larger than 700 cells a side) and draws:
- grey for land or no data;
- the built-in coastline and a graticule;
- a hover read-out;
- a colour bar over the 2–98 percentile range.

**Column.** `odvColumn` gives the column at the clicked cell:
- T, S, c (the file's own c, else computed) and sigma-t;
- SLD and axis — the file's `sonic_depth` / `sound_channel` first, the profile's own values beside them;
- the cell's 2-D fields.

**Use as the ocean** imports that column (nearest).

**Ship and sub.** Place them, read the range in kyd and nm and the bearing, then **Show section**:
- `wmApply` re-centres the area on the midpoint, sized to the line × 1.4 + 10 nm, and places the sensor and target units;
- the gridded ocean comes from the file (`nciImportOceanGrid`);
- the seabed comes from the file, else the built-in grid;
- it then opens the Section view.

**3D surface.** The field at its shallowest level is draped on the sea surface (view3d `sheet`, d = 0.5 m, "Surface field" tick box). It sits over
the file's seabed (else the built-in one) with the ship, the sub and the line between them.

## Tests
* `tests/curvi.test.mjs` (19):
  * the nearest-cell oracle over 400 random cells;
  * profile = the model column;
  * seabed and gridded ocean;
  * NetCDF-4 and per-cell zc give the same answers;
  * the lazy path matches the in-memory one;
  * an 800 × 1000 grid builds in about 0.5 s.
* `tests/oceanfield.test.mjs` (16):
  * UNESCO check values;
  * SLD and axis;
  * slices = file values;
  * vectors;
  * columns;
  * computed layers on a WOA-like grid.
* `tools/oceanview_check.mjs` covers both builds, with screenshots:
  * the layers;
  * the map on screen;
  * currents at 20 m;
  * the column;
  * ship and sub;
  * 3D;
  * Show section (file water and seabed);
  * the built-in ocean.

## v85: the user's real file layout
The user sent the full Check a file reports for two real files (run on v81, so they stopped at "curvilinear, not supported yet"). Both have the
same layout:
* NetCDF 64-bit offset (CDF-2), 170 MB and 202 MB.
* Dimensions time (unlimited; 21 and 25 hourly steps), i = 52, j = 79, k = 64.
* Variables, in this order: `zc(k)` double m; `longitude` / `latitude(j, i)` double; `botz(j, i)` double, units metre, standard_name depth;
  `time` (days since 2026-12-09); `eta(t, j, i)`; `salt`, `u`, `v`, `temp(t, k, j, i)`; `wind_u` / `wind_v(t, j, i)` in N m-2 (wind STRESS);
  `Kz`, `sound` and `sound_channel(t, k, j, i)` (sound_channel is 4-D, in m); `sonic_depth(t, j, i)`; `dens(t, k, j, i)`.
* Most variables carry CF standard names.

`tools/make_userlayout_fixture.py` writes replicas of this layout. They have the same names, types, dimension order, units and standard names, a
rotated grid off Jervis Bay, and synthetic values. Small versions go in tests/fixtures/userlayout (18 × 12 cells, 64 levels, 3 steps), in three
variants for the one thing the report cannot show, which is how land and cells below the seabed are marked:
* `cf`: _FillValue 1e35.
* `nofill`: 1e35 written raw with no attribute; land botz = +99.
* `zeros`: 0.0 below the seabed; land botz = NaN.

With `--big`, a full-size replica (79 × 52 × 64 × 21, 178,158,956 bytes; the real out_cf (5).nc is 178,161,680) is written to /tmp.

What v84 got wrong on this layout, and the v85 fixes:
1. **Seabed read as all land.** botz says standard_name depth (positive down) but holds negative heights, as SHOC and eReefs write it.
   `nciBathySign(declared, median)`: a declared depth whose values are mostly negative is read as heights (depth = −value). A declared elevation
   is never flipped, and an unknown sign comes from the data. It is used by the seabed import, the Ocean tab preview, the Ocean data view's seabed
   layer, and the lazy prefetch (which now also samples when the sign is "depth").
2. **1e35 without a _FillValue read as data** (temperatures of 1e35). `ncPacking` adds `huge`: unpacked float and double values of 1e30 or more
   are missing, in every file.
3. **Zeros (or anything) below the seabed read as water.** The curvilinear view (`cvgSeabed`) reads the model's seabed variable and depth levels
   once. Every read through the view then leaves land cells empty, and leaves levels empty when the level's top (its centre less half its
   thickness) is at or below the cell's seabed, so a model's part-filled bottom cell stays. This only applies when at least a tenth of the cells
   have a depth. The note under the file says so.
4. **Check a file stopped at NEED_BYTES on big files** (lazy reads). The importer summary reads whole axes (zc, time) that the per-variable
   samples had not fetched. `ndgWithAxes` fetches the small 1-D variables of a file read in pieces first. This applies to regular grids too,
   which would have failed the same way.
5. The Section-only Position line called any gridded water with a time "World Ocean Atlas"; it now names the file.

Checks:
* tests/userlayout.test.mjs (37), on all three variants: layout and roles; seabed sign; the columns equal the oracle, exactly the wet levels with
  nothing below the seabed; the seabed import; gridded ocean temperatures; wind stress; sound_channel as a 3-D layer; the Check a file line; the
  three variants identical; 1e35 masked; the lazy path identical.
* tools/userfile_check.mjs, both builds, on the 178 MB replica:
  * Check a file (`TDA v85 nc cdf2 cv52x79 OK vars 17/17 [T S c z lat lon bathy time]`);
  * Ocean data (all 11 layers, 64 levels, 21 steps, the map on screen, wind stress, the seabed 55–4324 m, offshore and shelf columns stopping at
    their seabed);
  * Show section through the file's water and seabed;
  * the three small variants identical.

## Field test checklist (for the user's network)
1. **Check a file…** on the model file. The feedback line should now read `TDA v85 nc cdf2 cv52x79 OK vars 17/17 [T S c z lat lon bathy time]`
   (cv52x79 = the model's 52 × 79 cells), and the report should include "Seabed from botz".
2. In **Ocean data**, open the file. Then step through Depth and Time, try every layer, click a few points, place the ship and sub, then **Show section** and **3D surface**.
3. If anything fails, send back the message shown (it has a code) and the feedback line. If the regular grid looks wrong, send the note under
   "Notes on this file" too: the model cell count and spacing, and the regular grid size.
