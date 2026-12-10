# NetCDF-4 / HDF5 import and the file check report (v81)

## Why
Most ocean data portals deliver NetCDF-4, which is HDF5 underneath. Until v80 the app read only NetCDF classic and asked for a conversion
with `nccopy -k classic`. Tools such as CSIRO's DIVE read NetCDF-4 directly (DIVE was built on Java NetCDF libraries). DIVE's code was never
published, so v81 does the same job independently: `src/data/hdf5.js` is a pure-JavaScript HDF5 reader written from the HDF5 File Format
Specification. It has no WebAssembly, so it also works on locked-down browsers where WebAssembly is switched off. It is offline and adds about
60 KB.

## What is read
| Part | Covered |
|---|---|
| Superblock | versions 0, 1, 2, 3; HDF5 data after a user block (512, 1024, … bytes) |
| Object headers | v1 and v2 (OHDR), continuation blocks, message creation order |
| Groups | symbol tables (v1 B-tree + local heap), compact link messages, dense links (fractal heap + v2 B-tree); nested groups flattened to `group/name` |
| Attributes | compact and dense (creation order kept); integer, float, fixed and variable-length strings, arrays |
| Datatypes | integers 8–64 bit signed/unsigned (either byte order), float32/64, fixed strings (NC_CHAR), variable-length strings (NC_STRING), enum (as its integer), bitfield; object references (for DIMENSION_LIST) |
| Storage | compact, contiguous, chunked |
| Chunk indexes | v1 B-tree (layout v3); single chunk, implicit, fixed array (paged or not), extensible array (paged or not), v2 B-tree (layout v4 and v5 of HDF5 1.10–2.x) |
| Filters | deflate (gzip), shuffle, fletcher32 (checked); chunks never written read as the fill value |
| NetCDF-4 meaning | dimension scales become dimensions; "This is a netCDF dimension but not a netCDF variable" datasets are dimensions only; DIMENSION_LIST references (or `_Netcdf4Coordinates`) give each variable's dimensions; unlimited dimensions; netCDF bookkeeping attributes hidden; `_FillValue`, `scale_factor`, `add_offset`, `valid_*`, `_Unsigned` handled by the same CF code as classic files |
| Plain HDF5 | read too, with netCDF-style `phony_dim_N` dimensions shared by length |
| Large files | `h5PagedSource` reads 256 KiB pages on demand (open about 2 MB, one profile a few MB of a 110 MB file) |

Not covered: compression other than deflate (szip, Zstandard, Blosc, LZF, bzip2, LZ4, ZFP, SZ …: code H5-30 names it), compound/opaque/time
datatypes as variables (skipped with a warning), virtual datasets, shared object-header messages, huge or filtered fractal-heap objects,
external data files, HDF4.

## Error codes
Short codes so a failure on a disconnected machine can be read back by hand. `H5_CODES` / `H5_CODE_TEXT` in `src/data/hdf5.js` are the
reference; the Guide (Troubleshooting → "My NetCDF file is refused (error codes)") has the user table.

| Code | Meaning |
|---|---|
| H5-01 | HDF5 signature not found |
| H5-02 | superblock version unknown |
| H5-03 | file ends early (truncated) |
| H5-04 | a structure without the expected signature (damaged or unknown layout) |
| H5-05 / 06 | object header / message version unknown |
| H5-07 | shared object-header messages |
| H5-10 / 11 / 12 | datatype not handled / compound / non-string variable-length (variable skipped) |
| H5-20 / 21 | layout (virtual) / chunk index unknown |
| H5-30 | compression not built in (filter id and name given) |
| H5-31 / 32 | deflate failed / fletcher32 mismatch (corrupt data) |
| H5-40 | huge or filtered fractal-heap objects |
| H5-41 | soft / external links ignored (warning) |
| H5-50 | no NetCDF-4 dimension list, phony dims used (warning) |
| H5-60 / 61 | too many reads of a huge file / part not fetched |
| H5-99 | unexpected internal error |

Through `data/netcdf.js` these arrive as `NcError` with `code` `H5_<KIND>`, `h5code`, `hint` (the explanation) and `where` (the reader
functions on the stack).

## File check report (`src/data/ncdiag.js`, `ndgCheck`)
Ocean tab and the Section-only page's Real-world data group: **Check a file…**, and **File check report…** in the import error box. Steps:
read the first bytes (hex of the first 16), recognise the format, open and list the structure (dimensions; variables with type, shape,
storage, chunk index, filters, units, standard_name; warnings with codes), read a small sample of every variable (exercises the chunk index
and the compression), and identify what the importer would use. It ends with the first error (code, step, message, meaning, where) and one
**feedback line**, for example:

```
TDA v81 nc hdf5 sb2 oh2:10 btree1:8 f1:8 f2:8 dense OK vars 8/8 [T S z lat lon time]
TDA v81 h5 hdf5 sb0 oh1:6 btree1:2 contig:2 f1:1 f2:1 f3:1 f32000:1 ub512 H5-30 @lzf vars 3/4
```
Reading the line: superblock version (`sb2`), object headers of each version (`oh2:10`), storage and chunk indexes with counts (`btree1:8`,
`farray`, `earray`, `btree2`, `single`, `implicit`, `contig`, `compact`), filter ids with counts (`f1` deflate, `f2` shuffle, `f3` fletcher32,
others by id), `dense` (fractal heaps), `ub512` (user block), then the first error code and where it happened, variables read, and the roles found.
No data values are listed. Variable names are, so check the report before passing it on.

## Tests
* `tools/make_hdf5_fixtures.py` writes `tests/fixtures/hdf5/`:
  * each classic fixture as NetCDF-4 three ways (deflate+shuffle; NETCDF4_CLASSIC contiguous; big-endian + fletcher32 + small chunks);
  * h5py edge files covering every chunk index, compact storage, sparse chunks, dense attributes and groups, vlen strings, a user block and LZF;
  * NetCDF-4 groups with NC_STRING;
  * a truncated file.
* `tests/hdf5.test.mjs` (202 checks) requires every NetCDF-4 copy to read exactly as the classic file, including random strided boxes. It also checks the edge values, the error codes, and the paged path.
* `tests/ncimport.test.mjs`: the NetCDF-4 summary, profile and large-file profile equal the classic ones.
* `tools/netcdf4_check.mjs` runs in the browser, in both builds: import through the dialog, an error with its code, and the report.
* Size: a 110 MB Copernicus-like file opens in about 0.1 s in memory. Through the paged path a depth profile needs about 6 MB of reads.

## Field testing
On another network, use **Check a file…** on the files that failed before. If one still fails, send back the feedback line, or the saved
report. The code and the `@variable` say which part of the reader to look at; the `HDF5 layout` line says which storage the file uses.
