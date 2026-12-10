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

## Field test checklist (for the user's network)
1. **Check a file…** on the model file. The feedback line should now end `cvNIxNJ OK vars 17/17 [T S c z lat lon bathy time]`.
2. In **Ocean data**, open the file. Then step through Depth and Time, try every layer, click a few points, place the ship and sub, then **Show section** and **3D surface**.
3. If anything fails, send back the message shown (it has a code) and the feedback line. If the regular grid looks wrong, send the note under
   "Notes on this file" too: the model cell count and spacing, and the regular grid size.
