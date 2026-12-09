# World map, built-in seabed and GeoTIFF import (v78)

## Data
| Level | Source | Cells | Where | Size in the app |
|---|---|---|---|---|
| Built-in 4' | NOAA ETOPO 2022 60" (block mean 4 x 4) | 4 arc-min, about 4 nm | World map picture | 2.2 MB (base64) |
| Built-in 1' | NOAA ETOPO 2022 60" | 1 arc-min, about 1 nm | Scenario seabed via the World map | 22.4 MB (base64) |
| Per box 15" | GEBCO_2026 "Geotiff (Data)" (+ TID) imported by the user | 15 arc-sec, about 0.25 nm | Ocean tab, Import NetCDF or GeoTIFF | in the scenario (<= 256 x 256 nodes) |

Region 70E-180E, 50S-50N (Japan to Australia; user's choice 2026-12-09). Sources: the four ERDDAP pieces the user downloaded
(`oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.nc?z[(lat0):1:(lat1)][(lon0):1:(lon1)]`, NetCDF-3, z float m positive up) and
Natural Earth 1:50m land via the npm package world-atlas 2.0.2. Rebuild: `python3 tools/make_bathypack.py <dir with the four .nc> <land-50m.json>`
(writes src/data/bathydata.js and tests/fixtures/bathypack_samples.json; the .nc files are NOT in the package: 160 MB).

Coding (tools/make_bathypack.py, decoded by src/data/bathypack.js): depth steps 1 m to 200 m, 2 m to 1000 m, 5 m to 3000 m, 10 m beyond (largest error
5 m); land elevation / 50 m; tiles 300 x 300 (1') and 150 x 150 (4'); gradient predictor, zigzag, byte planes, zlib, base64. Licence: ETOPO 2022 is a
US Government work (free for any use, not for navigation); Natural Earth public domain; GEBCO public domain with attribution, not for navigation.

## Modules
- `src/data/inflate.js` (ifl): synchronous zlib/raw DEFLATE (packs, Deflate GeoTIFFs, zips).
- `src/data/bathypack.js` (bpk): bpkTile (LRU 80), bpkCellZ, bpkZAt (bilinear), bpkGrid (nciBathyGrid-shaped grid; stride averages), bpkCoast, bpkCovers.
- `src/data/geotiff.js` (gtf): gtfRead (TIFF strips/tiles, none/LZW/Deflate/PackBits, predictors 2/3, int/uint/float 8-64 bit, ModelPixelScale +
  Tiepoint or Transformation, PixelIsPoint, GDAL_NODATA; projected files refused), gtfUnzip, gtfTidShares/gtfTidSentence (GEBCO TID classes:
  10-19 measured, 40-49 estimated, 70-79 earlier grids), gtfToNetcdf (in-memory NetCDF-3: lat, lon, elevation short, tid byte), gtfImportFiles.
- `src/ui/ncimport.js`: nciOpenAny routes TIFF/zip through gtfImportFiles; nciImportSeabed adds the box's TID sentence (first in the grid's note).
- `src/ui/worldmap.js` (wm): wmFmt / wmParse (degrees and decimal minutes; many typed forms), wmBox, wmBoxOutline, wmInBox, wmCoverage,
  wmBuiltinSeabed, wmApply(state, { box, placed, keepEarth, seabed }), wmShade; createWorldMap panel (full app only; Section build excludes
  ui/worldmap, data/bathypack, data/bathydata).
- `src/ui/plan.js`: World button (#pvWorld), World map… in the Ocean tab (#nciWorld), unit Position fields (#pfLat, #pfLon), API plan.world.

## Tests
tests/bathypack.test.mjs (inflate vs Node zlib; 2800 pack samples vs the source; known places), tests/geotiff.test.mjs (the user's real GEBCO_2026
files: EAXA tif, Luzon Strait zip with TID; five synthetic encodings by tifffile; the import path to a scenario seabed), tests/worldmap.test.mjs,
tools/worldmap_check.mjs (browser). Formats VERIFIED with real files: GEBCO_2026 Data GeoTIFF (int16, uncompressed strips) and its zip; ETOPO 2022 ERDDAP NetCDF-3.

## v79 additions
- Reference layers (tools/make_mapdata.py -> src/data/mapdata.js, 0.74 MB): Natural Earth 10m places (cities >= 150k or capitals or scalerank <= 5; ports), marine area names (label points), island/peninsula names, 50m country labels, 10m land borders; Marine Regions maritime zones via openwaters/maritime-zones v0.2.0 tiles (fetched from GitHub releases; sha256 in its tiles.json): boundary lines of 12nm, 24nm and EEZ (joint regimes/overlapping claims = EEZ zones with a second sovereign, drawn pink). EEZ lines near the 12/24 nm limits (0.25 deg), near the coast (0.08 deg), mostly over land (ETOPO) or shorter than 0.4 deg are dropped (inner edges, river mouths). Simplified 0.003 deg; 0.001 deg units. Rebuild: `python3 tools/make_mapdata.py <ne geojson dir> <tiles dir> <zones.json> <land-50m.json> <etopo60_mosaic.npy>` (inputs not in the package).
- data/mapfeatures.js (mpf): names, line layers, depth contours by marching squares per tile (4' zoomed out, 1' zoomed in), the user's areas (mpfParseAreas: GeoJSON, KML, CSV/text with degrees-minutes; mpfCleanAreas, at most 60 areas x 400 points; mpfInside). Scenario: area.mapAreas (optional, additive).
- World map: Map layers card (remembered in localStorage sonarTDA.wmLayers), labels placed by priority without overlap, My areas (draw, type, import, rename, kind, remove, remember/add remembered via localStorage sonarTDA.mapAreasLib), Section line (ctx.sectionLine). Scenario map draws the areas too.
- The World map is now in the Section-only page (Sensor and target group, "World map…"): that page is now 26 MB (it was 1 MB) because the built-in seabed comes with it; the user asked for this.
- Every bearing (ui/secfan.js; app.js fanCompute): the Section on 4-24 bearings at Draft resolution with its own radial seabed and water, polar diagram of passive/active detection range at the target depth, small sections in the current layer, click to set the Section bearing, Show in 3D (view3d spec.curtains). Both builds.
