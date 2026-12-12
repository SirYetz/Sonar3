# JJVV (WMO BATHY, FM 63) cast import — v66

**Status: UNVERIFIED.** Written from the published code form as remembered, tested on synthetic messages only. Refine it against the user's first real message.

Where: `src/data/jjvv.js` (decoder, no imports) → `parseSSP` in `src/data/ssp.js` routes any text containing the word `JJVV` to it (so a JJVV message also works anywhere a profile file is read). UI: `src/ui/castimport.js`, the "Import a cast (XBT)" group at the bottom of the Section controls (paste or Open file, Read, check the preview, Use this profile). Tests: `tests/jjvv.test.mjs` (21), `tools/castimport_check.mjs` (browser, Section-only and full).

## Assumed message layout
`JJVV YYMMJ GGgg/ 99LaLaLa QcLoLoLoLo 888k1k2 <data groups> =`
- `YYMMJ` day, month, units digit of the year (decade assumed 2020s, warned). `GGgg/` UTC hour and minute.
- `99LaLaLa` latitude in tenths of a degree. `Qc` 1 NE, 3 SE, 5 SW, 7 NW. `LoLoLoLo` longitude in tenths of a degree.
- `888k1k2` section-2 marker, probe type and recorder type (kept as information, not looked up).
- Several messages in one text (ended by `=` or the next `JJVV`) give several casts; only the first is used, the preview says so.

## The uncertain part: the depth/temperature groups
Three layouts are tried and the most plausible (most levels with strictly increasing depth and temperature -2.5..40 C, fewest malformed tokens) is used; the result says which, and warns. `decodeJJVV(tokens, { layout: 'A'|'B'|'C' })` forces one (not yet exposed in the UI).
- **A** two tokens per level: depth (metres; a 5-digit token starting with 2 = indicator + 4-digit depth) then a 3-digit temperature.
- **B** one 6-digit token per level: zzz TTT.
- **C** one 5-digit token per level: depth index (x 10 m) + TTT.
- Temperature TTT = tenths of a degree C; 500 or more means negative (500 + |tenths|); a 4-digit temperature token has a sign digit first (0 +, 1 -).

## Consequences handled
- Temperature only: salinity 35 PSU assumed for the sound speed (warned; shown in the SSP-source label).
- Significant levels only: interpolated between levels (toNodes thins/extends as for any profile).
- A probe stops at a few hundred metres: `toNodes` extends below the last level at constant temperature to the water depth and says so (the preview/status note).
- The SSP source label on exports comes from `area.oceanSource` (file = the message name, e.g. `JJVV 27/11 0840Z`, position from the message, method `cast`). A cast without a position records 0,0 with the note "no position in the cast".

## v91: layout D and the Check the text report
- **D** (FM 63 as recalled more carefully): one 5-digit group per level `zzTTT`, zz = metres within the current hundred, a `999hh` group sets the hundreds; section 2 is `8888k` followed by a 5-digit instrument/recorder group; `99999` + call sign (section 4) ends the data. D wins whenever 8888 or 999hh groups are present.
- **Check the text…** (cast group): `jjvvReport(text, { mode })` in jjvv.js. `shapes` (default, safe to share): token shapes with every measured digit as `d` (markers, Qc and the first digit of each group kept), line endings, unusual characters, per-message layout results (levels, deepest, errors) and QC. `full`: the text plus each layout's decoded levels. Copy either, or save the full one as cast-check.txt. Paste a report back into the chat to fix the reader.

## To do when real messages arrive
1. Compare the decoded levels with the source instrument display; fix the layout list (drop the wrong layouts, keep the right one, or make it the only one).
2. Probe/recorder code tables (shown as numbers only now). 3. Year/decade from the file date if wanted. 4. Fill the export date-time group and place from the cast (not done: the export labels stay the user's own). 5. EDF/CSV XBT files are still separate (delimited reader exists).
