# Rules for anyone (human or AI) changing this codebase

Project: offline single-file sonar tactical decision aid. Plain ES modules, NO dependencies, Node 22 for tests, hand-written bundler (build.mjs).

Hard rules (each has broken the app before):
1. Named exports only, written `export const|function|async function|class`. Never `export default`, never a trailing `export { a, b }`.
2. Each `import` on ONE line, ending with `;`. The bundler deletes import lines.
3. All modules are concatenated into ONE scope: every top-level name (function, const, let, class) must be unique across ALL of src/. Check before finishing:
   `grep -rhoE "^(export )?(async )?(function\*?|const|let|class) [A-Za-z_$][A-Za-z0-9_$]*" src | awk '{print $NF}' | sort | uniq -d` must print nothing. (Since v60 it does: the stale unbundled files src/app1_state.js, src/core.js, src/template.html, src/style.css and test/test_core.js were deleted; the page template is src/ui/template.html. build.mjs also fails the build on a duplicate among bundled modules.)
4. Never put code after a `//` comment on the same line. A trailing `// note` swallowed the rest of a one-line statement twice; use `/* note */` mid-line or put the comment on its own line.
5. Physics and sim modules are pure and DOM-free; they must run in Node, a Web Worker and the page. No Math.random in simulation code: use common/rng.js (makeRng, hashSeed, fork) keyed by (seed, entity, time).
6. Units: SI inside (m, s, m/s, Hz, dB). Display rule: underwater horizontal range in kiloyards (914.4 m), surface distance nautical miles (1852 m), depth metres, altitude feet, speed knots (0.514444 m/s).
7. Coordinates: map plane x east, y north (m) about the area centre; bearings degrees true clockwise from north; depth z positive down.
8. Every placeholder number (platform performance, weapon, noise slope...) is generic, tagged [placeholder] in a comment, and never describes a real named platform or weapon.
9. Tests: `tests/<name>.test.mjs`, plain Node, print `PASS name` / `FAIL name`, end with `N pass, M fail` and exit code 1 on failure. Run every `tests/*.test.mjs` before finishing (validation.test.mjs takes ~70 s, engageui.test.mjs ~2 min and engageui2.test.mjs ~1 min alone; others are fast).
10. Do not edit build.mjs, LOG.md or files outside your brief unless the brief says so; report integration steps instead.
