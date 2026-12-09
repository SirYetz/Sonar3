# Real-world data integration: plan, formats, limits
STATUS 2026-10-31: top priority from 2026-10-28, PUSHED BACK DOWN on 2026-10-31 (user unsure of data formats). Phase 0 and the sound speed profile readers are done; everything else is parked until formats are decided or sample files arrive. Nothing here is lost.

The user reprioritised this above everything else (tracker/TMA, torpedo lab, etc. wait). All four data types are wanted: sound speed profiles, seabed depth, bottom type, wind/sea state/shipping noise. How the user will obtain files is NOT decided ("not sure yet"), so the app must (a) read the common formats a person can actually download or export, and (b) say, in the app, where to get each one and which download option to pick.

## Ground rules
1. The app stays a single offline HTML file. No network, no installs. Data come in by opening or dragging a file; nothing is uploaded. Files are read in the browser.
2. No third-party libraries can be obtained in the build environment (no package registry or website access this session), so every parser is hand written and tested against synthetic files built to the published format specifications. They have NOT been tested against real files yet: each format below is marked UNVERIFIED until the user supplies a real sample. Sending one real example of each file type is the single most useful thing the user can do.
3. Provenance is never lost: every dataset keeps its source file name, size, checksum, format, units found, QC warnings, and what it was applied to. Scenario files embed the derived, resampled data (small) and the provenance, not the raw file, so a saved scenario reproduces.
4. Honesty over convenience: climatology is not today's ocean; a profile at one point is not the ocean everywhere; gridded depth is only as good as its resolution. The app shows data age/type, coverage, and what is extrapolated, and warns instead of silently filling.
5. Georeferencing: the map is the existing azimuthal-equidistant plane about (lat0, lon0) (common/geo.js). Data in latitude/longitude are projected into it; the app can centre the map on a dataset.
6. Units follow the project rule (kyd underwater range, nm surface, m depth, ft altitude, kn speed). Input units are detected from headers and confirmed with the user; ambiguous files are never guessed silently (feet vs metres, dbar vs metres, Fahrenheit).

## Format support (what the app will read, and the download option to choose)
| Data | Formats read | How the user gets it | Not supported (and why) |
|---|---|---|---|
| Sound speed profile | Delimited text/CSV (depth with sound speed, or temperature, or temperature+salinity; header or no header), SeaBird .cnv (CTD), Sippican/EDF-style XBT text, Caris SVP text, World Ocean Atlas CSV (temperature and salinity files, several locations) | Ship CTD/XBT export; NOAA World Ocean Atlas: choose the CSV download; Argo/WOD profile exports as CSV | WOD native fixed-width format; NetCDF-4 profile files (HDF5) |
| Seabed depth | Esri ASCII grid (.asc), XYZ/CSV points or grids (lon lat depth), GeoTIFF (uncompressed, deflate, LZW; int16/float32; geographic lat/lon), NetCDF-3 classic (.nc written as classic) | GEBCO grid download tool: choose Esri ASCII grid or GeoTIFF; NOAA ETOPO: GeoTIFF; NCEI coastal relief: GeoTIFF | NetCDF-4/HDF5 (the default for GEBCO and ETOPO .nc: choose GeoTIFF or ASCII instead); BAG, S-57/S-101 charts (planned later) |
| Bottom type | Gridded classes (ASCII grid with codes, or CSV lat,lon,class) with a mapping table from the user's classes to the model's bottom types; optional grain size (phi) or sound-speed-ratio columns | Sediment databases exported as CSV/ASCII; user-built tables | Proprietary military seabed databases (user supplies converted CSV) |
| Wind, sea state, shipping | CSV time series or table (wind speed, significant wave height, shipping density index), ASCII grids | ERA5/NOAA point extractions as CSV; manual typing from a forecast | GRIB1/GRIB2 and NetCDF-4 (need an HDF5/GRIB library or a large reader; later, only if proven necessary) |

NetCDF-4/HDF5 and GRIB are the formats most real ocean products use, so this is a real limitation. Mitigation: where a product offers CSV, ASCII or GeoTIFF, use that; the in-app guide says which button to press. If the user needs HDF5 later, the options are a hand-written minimal HDF5 reader (large) or bundling a library once network access is available.

## Architecture
- `src/data/` (new, pure, no DOM): one module per family of formats returning a normalised dataset object `{ id, kind, name, source: {file, bytes, sha1}, format, units, coverage, data, qc: [{level, text}] }`.
  - `ssp.js`: parsers, QC, extension to model depth, conversion to the model's temperature/salinity nodes (sound-speed-only profiles are inverted to temperature at an assumed salinity, with the assumption shown).
  - `grid.js`: ASCII grid, XYZ, GeoTIFF, NetCDF-3 readers and resampling onto the map plane (bilinear; block-mean when downsampling) with resolution and coverage reporting.
  - `bottom.js`, `wind.js`: later phases.
  - `registry.js`: the list of loaded datasets, what each is applied to, serialisation into the scenario (`datasets` section, schema version bump with a migration), and stale-data warnings.
- Terrain gets a new type `grid` that references a dataset by id (the big array is kept in the registry, not inside `area.terrain`, so hashing and cloning stay cheap). `terrainDepth` samples it bilinearly; everything downstream (plan shading, sections, radials) already goes through `terrainDepth` and radial bathymetry.
- Ocean: an SSP dataset fills `ocean.nodes` (mode 'points'), which the model already supports. Range-dependent profiles (several casts or a gridded T/S field) extend the existing range-dependence pipeline in a later phase.
- Bottom type per range along a radial needs a change inside the TL engine (bottom type varies with range) and the reverberation scatter: planned with tests against the constant-bottom results.
- UI: a "Data" panel (drop zone, list of loaded datasets with coverage/QC/provenance, "Apply to ...", "Remove", a where-to-get-it guide per type, and a preview chart/map).

## Phases (one chunk at a time, LOG.md updated after each, pause for "continue")
- Phase 0 (done in Chunk AQ): this document, ROADMAP reprioritisation, memory note.
- Phase 1: SSP parsers and QC (pure, tested) -> Data panel with drop zone and registry -> apply to ocean -> compare the loaded profile against the model's profile; show c(z), derived layer depth, duct.
- Phase 2: bathymetry readers (ASCII grid, XYZ, GeoTIFF, NetCDF-3) and resampling -> `grid` terrain type -> map centring on data, plan shading from data, sections through real bathymetry -> scenario embedding. Checks: resampling accuracy against analytic surfaces, round trip through the scenario file, plan/section agreement.
- Phase 3: range-dependent sound speed from several profiles or gridded T/S along each radial (inverse-distance or nearest-neighbour, shown to the user).
- Phase 4: bottom type grids and the range-varying bottom in the TL and reverberation engines.
- Phase 5: wind, sea state and shipping noise from tables/grids (local wind at each sensor; noise level per sensor).
- Phase 6: data quality and provenance throughout: warnings when climatology is used for a "now" decision, data age, resolution vs radial spacing, data on every export and in the model card.
- Phase 7 (only if the user needs it): NetCDF-4/HDF5 and GRIB readers.

## What the user can do now (preparation)
1. Decide the first operating area (lat/lon box) so the first real datasets match; any region is fine, the app takes whatever file is loaded.
2. Download one real example of each wanted file and keep the original names: GEBCO (Esri ASCII grid or GeoTIFF) for a box of about 2 x 2 degrees; a World Ocean Atlas temperature and salinity CSV for the same box; any XBT/CTD export you have; a sediment or bottom-type table if you have one; a wind/wave table. Send them in when convenient; they become test fixtures and I will mark each format VERIFIED.
3. Tell me which units your own files use (feet or metres, dbar or metres).
4. Do not send restricted data. Keep real platform and weapon data out of the app (project rule); environmental data are fine.


## v78 update (2026-12-09)
- GeoTIFF seabed import is now implemented and VERIFIED with real GEBCO_2026 downloads (Data GeoTIFF int16, uncompressed; the zip as GEBCO sends it, with the TID grid). LZW, Deflate, PackBits, tiles and predictors are tested on files written by tifffile. See docs/WORLDMAP.md.
- Built-in seabed for 70E-180E, 50S-50N from NOAA ETOPO 2022 60" (ERDDAP NetCDF-3, VERIFIED), with a World map to place the area and units.
- Still not read: NetCDF-4/HDF5 (choose GeoTIFF from GEBCO, NetCDF-3 .nc from ERDDAP), projected GeoTIFFs, BigTIFF, zip64.
