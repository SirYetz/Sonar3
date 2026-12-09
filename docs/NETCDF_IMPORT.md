# NetCDF import: classic reader, ocean mapping, HDF5 plan, integration

Status 2026-11-23 (v60): reader, mapping, import dialog (Ocean tab), gridded seabed and **gridded T/S along radials** are in the app. Tested on SYNTHETIC fixtures that mimic each product's conventions (tools/fixtures/make_nc_fixtures.py: WOA, Copernicus, HYCOM, Argo, GEBCO, GMT-style, sound speed). Every product mapping stays **UNVERIFIED** until a real file from the user passes.

## 0. Real files: what works and what to check (v60)

| Source | Variables recognised | Conventions exercised by a fixture |
|---|---|---|
| Copernicus Marine | `thetao` (potential T), `so` | `cmems_like_cdf2.nc` (missing_value, -180..180), `cmems_front.nc` (descending latitude, "days since", _FillValue, island, a front) |
| World Ocean Atlas | `t_an`, `s_an` (statistics fields such as `t_sd` ignored) | `woa_like.nc` (packed shorts, "months since", global 0..360) |
| HYCOM | `water_temp`, `salinity` | `hycom_like.nc` (packed int16 + valid_range, 0..360 across 180, "hours since", 2 time steps) |
| Argo | `TEMP`, `PSAL`, `PRES` (+ `_ADJUSTED`, QC flags) | `argo_like_records.nc` |
| GEBCO / ETOPO | `elevation` | `gebco_like.nc` |
| GMT / GDAL grids | `z` on `x`/`y` with long_name Longitude/Latitude | `gmt_like.nc` (sign guessed, flagged CONFIRM) |
| Sound speed | standard_name `sea_water_speed_of_sound`, `sound_speed`, `svel`... | `soundspeed_like.nc` (depth stored negative without `positive`, missing_value, valid_range) |

Handled: `_FillValue`, `missing_value`, `valid_min/max/range`, `scale_factor`/`add_offset`, `_Unsigned`; depth positive down, positive up (`positive="up"`, or all-negative axis without the attribute), pressure (dbar, Saunders); longitudes 0..360 and -180..180, boxes crossing 180 deg; ascending or descending latitude; CF times `<unit> since <date>` (standard/gregorian calendars) with a time picker. NetCDF-4/HDF5 is refused with `nccopy -k classic in.nc out.nc` and the Python one-liner `python -c "import xarray as x; x.open_dataset('in.nc').to_netcdf('out.nc', format='NETCDF3_64BIT')"`.

Before sending a file, check: `ncdump -k` says classic / 64-bit offset (else convert); `ncdump -h` shows 1-D lat/lon coordinate variables (not 2-D nav_lat/nav_lon); temperature has units degC or K and a standard_name saying in-situ / potential / conservative; the depth axis has units m (or dbar) and `positive`; the time axis has `units = "<unit> since <date>"`; the region is cut to the area of interest (a few degrees, <= ~50 levels, 1-3 time steps keeps the import fast and the scenario small).

## 0.1 Gridded ocean (v60, section 2.2 implemented)
- `src/sim/oceangrid.js` (pure; page and all workers): `area.oceanGrid = { enabled, nx, ny, x0, y0, dx, dy, z[], sConst, data, hash, anchor, source }`, map plane like the seabed grid (row 0 south). In-situ T and practical S as base64 Int16 x 500 (0.002 degC / 0.002), missing = -32768; at most 64 x 64 nodes and 131072 values (256 KiB binary, 342 KiB base64). T-only and sound-speed-only files store T with `sConst` (35). Optional, additive field: no SCENARIO_VERSION change (still 11); `ogClean` validates on load and recomputes the hash.
- Import (`ui/ncimport.js nciImportOceanGrid`): nodes follow the file's own cell size (5..64 per side, reduced to fit the value cap), the file's depth levels down to the first level below the deepest water of the area; each node is a `nciProfileAt` bilinear profile (all CF / potential / absolute / pressure conversions), so sound speed is the app's Mackenzie on those T/S. Dry nodes stay missing. The centre profile becomes the area's main ocean (fallback).
- Sampling: `ogProfileAt` bilinear per level over the corners with data (renormalised), edge values beyond the grid. Along a radial `ogRadialRangeDep` takes a profile every `ogStep` (half the node spacing, 2..10 km) as points-mode `fars` of a `'sampled'` rangeDep with one-hot weight rows, so `buildEnvironment` interpolates T/S linearly between consecutive profiles and the main ocean has weight 0. No engine change.
- Wiring: `oceanfeatures.js radialRangeDep / featureOceanAt / featureProfileAt / featureField / featuresUniformAbout / featuresKey` check `activeOceanGrid` first (fronts/eddies are ignored while a grid is on); `radial.js radialSignature`, `radials.js radialRangeDepFor` and `app.js secRangeDep` treat a grid like features. The rangeDep `ids` carry `og:<grid hash>:<profiles hash>`, which enters `radialSignature`, the fan keys and the engagement field key (`engagePhysics.js keyInfo`), so caches follow the data. Engagement validation (`epCleanEnvironment`) keeps a valid grid; `engageFromScenario` passes it on; the Planner reaches it through the engagement adapter. Without a grid (absent or `enabled: false`) every function returns exactly what it did before (tests/oceangrid.test.mjs checks bit-identical engagement curves).
- Preview before import: map of the chosen variable / time / depth slice over the file, the box that becomes the area (drag, corner-resize, typed S/N/W/E bounds, dateline aware), area size (nm), land share in the box, file cell size, scenario size added (KB), warnings.

## 1. What exists

### 1.1 `src/data/netcdf.js` (pure, DOM-free; page, Web Worker, Node 22)
- `ncDetect(bytes)` -> `{ format, supported, code, message, hint }`. Recognises CDF-1/2/5, **NetCDF-4/HDF5** (signature `89 48 44 46 0D 0A 1A 0A` at 0, 512, 1024, 2048 ...), HDF4, GRIB, gzip/zip/bzip2, CDL text, HTML error pages, OPeNDAP text. HDF5 gives code `NETCDF4_HDF5`, message "NetCDF-4 (HDF5) is not supported yet." and a hint (`nccopy -k classic`, `ncks -3`, `cdo -f nc copy`, or pick another download format).
- `ncOpen(bytes, {name})` (throws `NcError` with `.code`), `ncTryOpen(bytes)` (never throws: `{ ok, file, error: { code, message, hint, format } }`), `ncOpenBlob(blob)` (async; reads only the header, growing the prefix from 64 KiB as needed).
- File object: `{ format, version, formatLabel, size, numrecs, recsize, headerBytes, dims[{name,len,isRecord}], recordDim, attrs, attrTypes, vars[{name, dims, shape, type, typeName, attrs, attrTypes, begin, isRecord, slabBytes, truncated}], warnings }`.
- Reads: `ncReadRaw` (stored type; int64/uint64 exact as BigInt arrays), `ncRead` (Float64Array, CF unpacking and masking), `ncReadText` (char variables), `ncReadAsync` (Blob-backed files: fetches only the byte ranges of the hyperslab, see `ncByteRanges`). Selections: `{start, count, stride}` arrays or `{ dimName: index | [start, count, stride] }`.
- CF/NUG rules in `ncRead`: `_FillValue`, `missing_value` (scalar or list), `valid_min/max/range` (packed type -> compared before unpacking; otherwise after, in float precision when `scale_factor` is a float), default fill values when `_FillValue` is absent (not for byte/char), `_Unsigned = "true"`, NaN.
- All 11 external types, record-variable interleaving (including the single-record-variable no-padding rule), "streaming" numrecs, truncated files (header: error; data: warning at open, `TRUNCATED` on reading the cut variable, other variables still readable).

### 1.2 `src/data/oceanimport.js`
- `nciIdentify(file)`: roles by CF `standard_name`, then `units`/`axis`/`positive`, then common names; layouts `grid` (1-D lat/lon), `profiles` (Argo-style casts sharing one dimension), `curvilinear` (reported, not supported). Statistics fields (`t_sd`, `t_se`, `*_qc`, "standard deviation" ...) are excluded.
- `nciProfileAt(file, lat, lon, timeIndex = 0, opts)`: `{ z, T (in-situ), S (practical), c (the app's Mackenzie soundSpeed), cFile?, Traw, points, gridLat, gridLon, distanceM, method, time, source, vars, notes, qc }`. Nearest or bilinear (default); levels kept where the nearest wet column has data, internal gaps skipped, ends at its deepest valid level; corners missing at a level are dropped with renormalised weights; dry nearest column -> nearest wet column within 2 cells; longitude 0..360 and -180..180 and the global seam handled; pressure axes converted with Saunders (1981); Argo QC flags 3/4/9 dropped, `*_ADJUSTED` preferred when it has data. `points` has the `ssp.js` profile shape, so the existing SSP panel and `toNodes` accept it.
- Conversions: potential (and, approximately, conservative) temperature -> in-situ with the Fofonoff & Millard (1983, UNESCO Tech. Pap. Mar. Sci. 44) adiabatic lapse rate and one RK4 step, inverted by fixed-point iteration (check values 3.255976e-4 and 36.89073 reproduced); pressure from depth by Newton inversion of the Saunders relation; absolute -> practical salinity x 35/35.16504; kelvin -> Celsius; sound-speed-only files -> temperature inferred at S = 35 (as `toNodes` does).
- `nciToOcean(profile, {maxDepth})` / `nciToOceanReport`: `{ ...DEFAULT_OCEAN, mode: 'points', nodes }` through `ssp.js` `toNodes` (thinned to 0.15 m/s). Tested: `buildEnvironment({ ocean })` reproduces the profile's sound speed at every level within 0.16 m/s (0.01 m/s unthinned). No engine change.
- `nciBathyGrid(file, latRange, lonRange, stride = 1, opts)`: regular `{ lat0, lon0, dLat, dLon, nLat, nLon, depth: Float32Array }`, metres positive down, land NaN, row 0 south; antimeridian boxes; strided lazy reads or `average: true` block means; sign from standard_name / positive / name, else guessed from the data and flagged CONFIRM.
- `nciGridDepthAt(grid, lat, lon)`, `nciGridToPlane(grid, area)` -> `{ depthAt(x, y), latLonOf, xyOf, bounds, raster(halfSizeM, cellM) }` in the map plane (x east, y north, m, azimuthal equidistant about the area centre via `common/geo.js`).
- `nciSummary(file)`: text + structured inventory (dims, variables with roles, coverage box, depth levels, decoded time steps, notes, warnings) for an import dialog.

### 1.3 Bundle order (build.mjs, not edited by this work)
Insert after `'data/ssp'` in `order` (page bundle only; the workers do not need them):
`'data/ssp', 'data/netcdf', 'data/oceanimport', 'ui/oceanmap', ...`
`oceanimport` imports `physics/seawater`, `physics/environment`, `data/ssp`, `common/geo`, all earlier in the order.

## 2. Integration plan (later tasks)

### 2.1 Bathymetry as a `grid` terrain type
- Schema: `area.terrain = { type: 'grid', gridId, depth (fallback m), ... }`. The big array lives in a dataset registry (`src/data/registry.js`, planned in DATA_INTEGRATION.md) keyed by `gridId`, not inside `area.terrain`, so state hashing/cloning stay cheap; the scenario file embeds the cropped grid (base64 Float32, or Int16 decimetres) plus provenance (file name, size, checksum, variable, sign rule, stride).
- `sim/area.js terrainDepth(area, x, y)`: add a `grid` branch: `nciGridDepthAt(grid, fromLocal(...))`, or faster, a pre-resampled plane raster (`nciGridToPlane(...).raster(sizeM/2, cell)`) sampled bilinearly. Land (NaN) -> a minimum depth (current clamp 5 m) plus a land mask for the plan view and `platformProblems`.
- `sim/radial.js`: `terrainProfile` already samples `terrainDepth` every 100 m along the great circle, so `radialBathy` -> `buildBathymetry({ type: 'sampled', profile, profileStep })` in `physics/environment.js` needs no change. `azimuthallyUniform` must return false for `grid` (unless the grid is flat within 1 m inside rmax). `radialSignature` already hashes the 100 m profile, so cache keys follow the data; `envHash`/the uniform-terrain cache key must include `gridId` + a content hash.
- Plan shading, sections, detection log and seeker curves all go through `terrainDepth`/`radialBathy`, so they follow automatically. Checks: resampling against analytic surfaces (plane, Gaussian), plan/section agreement, scenario round trip, a radial crossing land.
- Resolution: GEBCO 15 arc-second cells are ~460 m, coarser than the 100 m radial step; that is fine (bilinear), but say so in the UI.

### 2.2 Gridded T/S fields and map features (DONE in v60: see 0.1; kept below as the design record)
- Today: one ocean profile for the whole area plus map-placed parametric fronts/eddies (`sim/oceanfeatures.js`) blended along each radial through `rangeDep.mode = 'sampled'` (`{ step, w: [[weights]], fars: [oceans] }`).
- `buildEnvironment` already blends T/S **profiles** (not parameters) whenever any ocean is in `'points'` mode (`blendedColumn`), and it does not limit the number of fars (the 4-feature cap is in `oceanfeatures.js`). So a gridded field can drive real range dependence with no engine change: along a radial, take `nciProfileAt` every ~5-10 km (or at the grid's own spacing), turn each into a points-mode ocean (`nciToOcean`), make the profile at the radial origin the main ocean and the others `fars`, and give `w` rows with linear interpolation weights between consecutive profiles (two non-zero entries per row). Memoisation in `addRangeDependence` keys columns by weights, so cost grows with the number of distinct profiles, not range samples.
- Then the gridded field REPLACES the parametric features (it already contains the real fronts and eddies at the product's resolution). Keep map features as optional perturbations on top (e.g. a hypothetical eddy), clearly labelled as such. A `radialRangeDep`-like function (`radialGridRangeDep(area, grid, x0, y0, bearing, rmax)`) would produce the rangeDep object; `radialSignature` must hash the profile set; `featuresUniformAbout` -> false when a T/S grid is active.
- Honesty: label climatology vs model analysis vs forecast, show the time step used, show the grid spacing vs the feature scales (a 1-degree climatology smooths fronts away).

## 3. HDF5 (NetCDF-4) subset reader: plan, not implemented

Most current products are NetCDF-4 (Copernicus Marine, HYCOM, WOA .nc, GEBCO/ETOPO .nc, ERA5). Pure JS, no libraries, same rules as the classic reader (pure, DOM-free, lazy reads through a byte source).

1. **Superblock** v0/v1 (sizes of offsets/lengths, root group symbol-table entry) and v2/v3 (root object header address, checksum). Locate after a user block (0, 512, 1024 ...). Base address handling.
2. **Object headers** v1 (8-byte aligned messages) and v2 (`OHDR`, flags, optional times, Jenkins lookup3 checksum), continuation messages (0x10, `OCHK` blocks). Messages: dataspace 0x01, link info 0x02, datatype 0x03, fill value 0x05 (old 0x04), link 0x06, data layout 0x08, group info 0x0A, filter pipeline 0x0B, attribute 0x0C, continuation 0x10, symbol table 0x11, attribute info 0x15. Shared messages (SOHM) reported as unsupported until seen.
3. **Groups**: old style (symbol table -> v1 B-tree type 0 + local heap `HEAP` + `SNOD` nodes); new style compact (link messages) and **dense** (fractal heap `FRHP`/`FHDB`/`FHIB` + v2 B-tree `BTHD`/`BTIN`/`BTLF` types 5/6 for names, 8/9 for attributes). NetCDF-4 tracks creation order, so dense storage appears as soon as a group has more than ~8 variables+dimensions: plan for it from the start.
4. **Datatypes**: fixed-point (1/2/4/8 bytes, signed/unsigned, either byte order), IEEE float 32/64 (either order), fixed strings; variable-length strings only in attributes (global heap `GCOL`). Compound/enum/opaque: report.
5. **Layouts**: compact, contiguous, chunked v3 (v1 B-tree type 1 chunk index: keys = chunk size, filter mask, rank+1 offsets) and layout v4 (single chunk, implicit, fixed array `FAHD/FADB`, extensible array `EAHD/EAIB/EASB/EADB`, v2 B-tree types 10/11). v4 indexes are what netCDF-C writes for unlimited dimensions with newer libraries; do single-chunk + fixed array first, extensible array next.
6. **Filters**: deflate (id 1) via `DecompressionStream('deflate')` (global in browsers and Node 18+, async) with a small hand-written inflate (~300 lines) as the synchronous/old-browser fallback; shuffle (id 2: regroup byte planes); Fletcher32 (id 3: strip/optionally verify). Others (szip, zstd, blosc, bitshuffle): report by id.
7. **Fill values and edge chunks**: unwritten chunks -> fill value message/`_FillValue`; edge chunks are full-size in storage, crop on read.
8. **NetCDF-4 conventions**: dimensions are datasets with `CLASS = "DIMENSION_SCALE"` (`NAME` "This is a netCDF dimension but not a netCDF variable" for dimension-only scales); variable dimension order from `DIMENSION_LIST` (vlen of object references -> global heap) with a fallback by shape matching; `_Netcdf4Dimid`, `_Netcdf4Coordinates` attributes help; hidden attributes (`_NCProperties`, `REFERENCE_LIST`) skipped. Output: the SAME file object as `ncOpen` (dims, attrs, vars, shape) so `oceanimport.js` works unchanged; `ncRead` becomes chunk-aware (read only the chunks a hyperslab touches, cache decoded chunks LRU).
9. **Groups in NetCDF-4** (e.g. Argo-like "/profiles"): flatten with path names (`group/var`).

Fixtures needed: one REAL file from each product the user will actually use (even a small regional subset, 1-20 MB), plus its `ncdump -h` (or the product page) so the expected metadata is known. Without the reference library, hand-built minimal HDF5 files only test what I already believe; real files are the only meaningful test. If the user can run `h5dump -H -p file.nc` on his machine, its output tells exactly which layouts/filters/heap types occur, so only those need doing first.

Effort estimate (agent sessions of the size used on this project): superblock + object headers + contiguous/compact + attributes + old-style groups: 1; chunked (v1 B-tree) + deflate/shuffle + fill + NetCDF-4 dimension scales: 1-1.5; dense groups/attributes (fractal heap + v2 B-trees): 1; layout-v4 indexes (fixed/extensible array, v2 B-tree chunk index): 1; hardening against the user's real files and async read path: 0.5-1. Total **4-5.5 sessions**, about 2 000-3 000 lines plus tests. A user-side workaround exists today: convert to classic with `nccopy -k classic` / `ncks -3` / `cdo -f nc copy`, or use the product's NetCDF-3 / "classic" download option (some servers, e.g. ERDDAP, offer `.nc` as NetCDF-3).

## 4. Known limits of the classic reader and mapping
- Curvilinear (2-D lat/lon) model grids: identified, not read. Rotated poles and projected x/y grids (metres) likewise.
- Bilinear interpolation is in index space of a regular lat/lon grid (fine for 1/12-1 degree grids; not exact near the poles).
- Conservative temperature is treated as potential temperature (TEOS-10 not implemented; error up to ~0.1 degC in most of the ocean, ~0.4 m/s).
- Absolute-salinity anomaly ignored (< 0.05 m/s).
- Time calendars other than standard/gregorian/proleptic are not decoded (index still usable).
- int64 values beyond 2^53 lose precision in `ncRead` (exact in `ncReadRaw`).
- Bathymetry sign for ambiguous names (`z`, `depth`, `Band1` without attributes) is guessed from the data median and flagged for confirmation.

## 5. Questions for the user (to fix the first real data path)
1. Which product(s) and where from (Copernicus Marine, HYCOM, NOAA WOA, Argo GDAC, GEBCO, ETOPO, a national/naval source)? Climatology, analysis/reanalysis or forecast?
2. Is the file NetCDF-4 (most are)? Running `ncdump -k file.nc` prints the kind (`classic`, `64-bit offset`, `cdf5`, `netCDF-4`, `netCDF-4 classic model`). Can you convert on your side (`nccopy -k classic`), or must the app read NetCDF-4 directly?
3. One small real sample per product (a ~2 x 2 degree box, a few depth levels, one time step is enough) plus `ncdump -h` output, so the mapping can be marked VERIFIED.
4. Typical file sizes and box sizes (decides whether the lazy Blob path is needed in the first UI, and the grid cache limits).
5. Temperature type (in-situ vs potential vs conservative) and salinity type (practical vs absolute) if the product page states them.
6. For bathymetry: which source and resolution, and do you want land shown/blocked on the map?
7. For gridded T/S: should the field replace the hand-placed fronts/eddies along each radial (section 2.2), or only give the single area profile at first?
8. Any time-dependence wanted (choose a time step per scenario, or follow the scenario clock)?
