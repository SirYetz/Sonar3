# Training manual (v76)

Agreed with the user (2026-12-09): built into the app with a PDF download; written to take users from no sonar knowledge to fluent use;
exercises with model answers (answers in an appendix); sonar fundamentals with the Section view first.

## Files
- `src/ui/manualcontent.js` (prefix mn / MNC_): the content. Parts -> lessons { id, title, learn, body blocks, key, quiz, ex }. Blocks: p, h, ul, ol,
  eq (monospace lines), note, warn, table, fig (drawn by manual.js), guide (link to a guide section). Exercises: { id, title, goal, runs, steps, qs }.
  A run is a Section set-up { label, patch, ocean } (deep-merged into a fresh app state) or an Engagement { engage: { scenario, seed, physics,
  tactics } } / { batch: { scenario, seeds, physics, tactics } } (tactics = a starter id). Question answers are strings or functions of R (the
  computed results keyed by run).
- `src/sim/manualcalc.js` (prefix mc): the Section chain on an exercise state (computeFieldJob at Draft, the app's detector, noise, reverberation,
  analyseRow at the target depth), plus the SSP and layer depth. Pure; Node-testable.
- `src/ui/manual.js` (prefix mn): the reader (dialog like the guide), figures (canvas, always light), model-answer computation, PDF assembly.
- `src/ui/pdfwriter.js` (prefix pdw): a small PDF 1.4 writer: standard Helvetica/Courier fonts with WinAnsi widths, wrapped marked-up text,
  headings kept with what follows, lists, shaded callouts that may break across pages, tables with repeated headers, JPEG figures, internal links,
  a two-level outline, page furniture (classification line top and bottom, footer, page numbers) drawn once the page count is known.
- `src/ui/app.js`: the bridge (calc, engage, load with a backup of the user's scenario in memory and localStorage `sonarTDA.manualBackup`,
  restore, save, classification, version). Header button `#mnBtn`. Engagement `eng.loadRun(id, seed, physics)`.

## Rules for content
- Every scenario number is a generic [placeholder].
- Exercise runs are fresh states plus a patch at Draft resolution, so a loaded exercise shows what the answers were computed from.
- Write answers as functions of R whenever they quote a number; never hard-code a number the model produces.
- PDF: no red ink (tested), classification text in a plain bordered box on every page, figures drawn light.

## Tests
- `tests/manual.test.mjs` (28): content integrity, guide links, every model answer computed, physics sanity of the teaching contrasts, PDF structure
  (xref offsets, outline, links, classification on every page, no red), exercise sheet without answers, long tables across pages.
- `tools/manual_check.mjs`: both builds; reader, figures, quiz, Load and Restore, in-page model answers, both PDFs downloaded and checked with qpdf,
  pdfinfo and pdftotext.

## Content today
Part 1 (8 lessons, 8 exercises), Part 2 (4 lessons, 2 exercises), Part 3 (4 lessons, 2 exercises), appendices: glossary, model limits, field
checklist, answers. About 27 A4 pages with answers; the exercise sheet about 7.
