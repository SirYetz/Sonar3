// Tiny bundler: concatenates ES modules (named exports only, single-line imports) into one IIFE and inlines it in the HTML.
import fs from 'node:fs';
import { genValidationDoc } from './tools/gen_validationdoc.mjs';
genValidationDoc('.');   // v89: the in-app Check the model page carries the validation report and model card
const order = ['physics/seawater', 'physics/noise', 'physics/boundary', 'physics/environment', 'physics/raytrace', 'physics/reverb', 'physics/tl', 'physics/job', 'physics/detection', 'physics/presets', 'physics/validity', 'physics/reciprocity', 'physics/freqset', 'physics/selfcheck', 'physics/checks', 'common/units', 'common/rng', 'common/geo', 'sim/terraingrid', 'sim/area','sim/clock', 'sim/dynamics', 'sim/oceangrid', 'sim/oceanfeatures', 'sim/radial', 'sim/radials', 'sim/pool', 'sim/planfield','sim/detlog','sim/sensors','sim/loadout','sim/traffic','sim/buoys','sim/buoyfield','sim/coverage','sim/track','sim/trackfeed','sim/tma','sim/torpedo','sim/countermeasure','sim/evasion','sim/torpfield','sim/labrun','sim/seekercurve', 'sim/plannerCurves', 'sim/plannerEval', 'sim/engageScenarios', 'sim/engagePhysics', 'sim/engageSense', 'sim/engageDoctrine', 'sim/engageTactics', 'sim/engageOrders', 'sim/engage', 'sim/engageInspect', 'sim/engageFromScenario', 'sim/plannerScreen', 'sim/plannerBarrier', 'sim/plannerArea', 'sim/plannerProsecute', 'sim/plannerCustom', 'data/jjvv', 'data/ssp', 'data/inflate', 'data/hdf5', 'data/netcdf', 'data/oceanimport', 'data/ncdiag', 'data/curvi', 'data/oceanfield', 'data/geotiff', 'data/bathydata', 'data/bathypack', 'data/mapdata', 'data/mapfeatures', 'data/ncwrite', 'data/oceanclimdata', 'data/oceanclim', 'ui/ncimport', 'ui/worldmap', 'ui/oceanview', 'ui/castimport', 'ui/fieldlog', 'ui/oceanmap', 'ui/classbar', 'ui/secfield', 'ui/save', 'ui/planner2', 'ui/demos', 'ui/milsym', 'ui/engbranch', 'ui/engtactics', 'ui/engageui', 'ui/scenario', 'ui/draw', 'ui/controls', 'ui/plan', 'ui/engsection', 'ui/guidecontent', 'ui/guidetours', 'ui/guide', 'sim/manualcalc', 'ui/pdfwriter', 'ui/manualcontent', 'ui/manual', 'sim/scene3d', 'ui/view3d', 'ui/secfan', 'ui/theme', 'ui/branding', 'ui/splash', 'ui/validationdoc', 'ui/working', 'ui/checkmodel', 'ui/hdrmenus', 'ui/app'];
// v62: `node build.mjs --section` builds only the Section-only standalone page (dist/sonar-tda-section.html, see the end of this file); `--all` builds both.
const SECTION_ONLY = process.argv.includes('--section'), SECTION_TOO = SECTION_ONLY || process.argv.includes('--all');
const BUILD_DATE = new Date().toISOString().slice(0, 10);
// Guard: every module is concatenated into ONE scope, so a repeated top-level name silently overrides the earlier one (this broke the plan view once:
// two different `jobParams`). Fail the build on any duplicate top-level function/const/let/class name.
{ const seen = new Map();
  for (const f of order) for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    if (seen.has(m[1])) throw new Error(`duplicate top-level name "${m[1]}" in ${f} and ${seen.get(m[1])}: modules share one scope in the bundle`);
    seen.set(m[1], f); } }
// v90 guard: every module a listed module imports must itself be listed, or the bundle loses it silently and the page fails at run time
// (ui/hdrmenus was missed once). Imports are single-line `import ... from './x.js'` (see the rules at the top of this file).
{ const listed = new Set(order), path = (from, rel) => { const parts = from.split('/'); parts.pop(); for (const seg of rel.replace(/\.js$/, '').split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } return parts.join('/'); };
  for (const f of order) for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^import[^;]*from\s+'([^']+)'/gm)) { const t = path(f, m[1]); if (!listed.has(t)) throw new Error(`${f} imports ${t}, which is not in the build order list`); } }
let js = '';
if (!SECTION_ONLY) for (const f of order) {
  let s = fs.readFileSync(`src/${f}.js`, 'utf8');
  s = s.replace(/^import[^;]*;\s*$/gm, '').replace(/^export\s+(?=(const|let|function|async|class))/gm, '');
  js += `\n// ===== ${f} =====\n` + s;
}
js = js.replace("'__BUILD_DATE__'", JSON.stringify(BUILD_DATE));
const workerMods = ['physics/seawater', 'physics/noise', 'physics/boundary', 'physics/environment', 'physics/raytrace', 'physics/reverb', 'physics/tl', 'physics/job'];
let wjs = '';
for (const f of workerMods) {
  let s = fs.readFileSync(`src/${f}.js`, 'utf8');
  s = s.replace(/^import[^;]*;\s*$/gm, '').replace(/^export\s+(?=(const|let|function|async|class))/gm, '');
  wjs += `\n// ===== ${f} =====\n` + s;
}
wjs = `'use strict';${wjs}\n` + fs.readFileSync('src/worker/glue.js', 'utf8');
if (wjs.includes('</script')) throw new Error('worker source contains </script');
fs.writeFileSync('dist/worker.js', wjs);
if (!SECTION_ONLY) {
// Second worker: the Planner (planner v2 engines and their import closure), driven by src/worker/plannerglue.js. Started by ui/planner2.js from one Blob URL per session.
const workerMods2 = ['physics/seawater', 'physics/noise', 'physics/boundary', 'physics/environment', 'physics/raytrace', 'physics/reverb', 'physics/tl', 'physics/job', 'physics/detection', 'physics/presets', 'common/rng', 'common/geo', 'sim/terraingrid', 'sim/area', 'sim/clock', 'sim/dynamics', 'sim/oceangrid', 'sim/oceanfeatures', 'sim/radial', 'sim/radials', 'sim/planfield', 'sim/plannerCurves', 'sim/plannerEval'];
// planner v2 (sim/plannerScreen) and its import closure (the engagement engine) join the list in main-bundle order
{ const need = new Set(workerMods2), visit = f => { if (need.has(f) && f !== 'sim/plannerScreen') return; need.add(f); for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^import[^;]*from '([^']+)';/gm)) { const parts = f.split('/').slice(0, -1); for (const seg of m[1].replace(/\.js$/, '').split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } visit(parts.join('/')); } };
  visit('sim/plannerScreen'); visit('sim/plannerBarrier'); visit('sim/plannerArea'); visit('sim/plannerProsecute'); visit('sim/plannerCustom'); const miss = [...need].filter(f => !order.includes(f)); if (miss.length) throw new Error('planner worker: modules not in the build order: ' + miss.join(', '));
  workerMods2.splice(0, workerMods2.length, ...order.filter(f => need.has(f))); }
let pjs = '';
for (const f of workerMods2) {
  let s = fs.readFileSync(`src/${f}.js`, 'utf8');
  s = s.replace(/^import[^;]*;\s*$/gm, '').replace(/^export\s+(?=(const|let|function|async|class))/gm, '');
  pjs += `\n// ===== ${f} =====\n` + s;
}
pjs = `'use strict';${pjs}\n` + fs.readFileSync('src/worker/plannerglue.js', 'utf8');
if (pjs.includes('</script')) throw new Error('planner worker source contains </script');
fs.writeFileSync('dist/planner-worker.js', pjs);
// Third worker: engagement playback precompute and batches (src/worker/engageglue.js). Its module list is the import closure of sim/engage and
// ui/engageui (whose createEngageUI is only defined there, never called), in main-bundle order.
const workerMods3 = (() => {
  const need = new Set(), visit = f => { if (need.has(f)) return; need.add(f); for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^import[^;]*from '([^']+)';/gm)) { const parts = f.split('/').slice(0, -1); for (const seg of m[1].replace(/\.js$/, '').split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } visit(parts.join('/')); } };
  visit('sim/engage'); visit('ui/engageui');
  const missing = [...need].filter(f => !order.includes(f)); if (missing.length) throw new Error('engage worker: modules not in the build order: ' + missing.join(', '));
  return order.filter(f => need.has(f));
})();
let ejs = '';
for (const f of workerMods3) {
  let s = fs.readFileSync(`src/${f}.js`, 'utf8');
  s = s.replace(/^import[^;]*;\s*$/gm, '').replace(/^export\s+(?=(const|let|function|async|class))/gm, '');
  ejs += `\n// ===== ${f} =====\n` + s;
}
ejs = `'use strict';${ejs}\n` + fs.readFileSync('src/worker/engageglue.js', 'utf8');
if (ejs.includes('</script')) throw new Error('engage worker source contains </script');
fs.writeFileSync('dist/engage-worker.js', ejs);
const tpl = fs.readFileSync('src/ui/template.html', 'utf8');
fs.writeFileSync('dist/index.html', tpl + `\n<script type="text/plain" id="worker-src">${wjs}</script>\n<script type="text/plain" id="planner-worker-src">${pjs}</script>\n<script type="text/plain" id="engage-worker-src">${ejs}</script>\n<script>\n(function(){\n'use strict';${js}\n})();\n</script>\n`);
fs.writeFileSync('dist/bundle.js', js);
// Syntax gate: a broken page must never reach dist/ silently (2026-11-19: a comment swallowed a closing brace and the page failed to load).
{ const vm = await import('node:vm'); for (const [name, src] of [['bundle', js], ['worker', wjs], ['planner-worker', pjs], ['engage-worker', ejs]]) { try { new vm.Script(src, { filename: name }); } catch (e) { throw new Error(`build: ${name} does not parse: ${e.message}`); } } }
// Offline build for locked-down machines: identical, but with no external requests at all (system fonts only).
const html = fs.readFileSync('dist/index.html', 'utf8');
const offline = html.split('\n').filter(l => !/fonts\.(googleapis|gstatic)\.com/.test(l)).join('\n');
if (/https?:\/\/[^"'\s<>)]*\.(com|net|org|io)/.test(offline.replace(/https:\/\/claude\.ai\/[^\s"']*/g, ''))) console.warn('WARNING: offline build still references an external URL');
fs.writeFileSync('dist/sonar-tda-offline.html', offline);
console.log('built dist/index.html', (fs.statSync('dist/index.html').size / 1024).toFixed(0) + ' KB');
}

// ===== Section-only standalone (v62): the Section view, its inputs, NetCDF import, scenario files, guide (Section chapters), classification bar,
// splash and themes. The Scenario map, Planner and Engagement modules and their two workers are left out; ui/standalone.js stands in for them.
if (SECTION_TOO) {
  const EXCLUDE = new Set(['ui/plan', 'ui/planner2', 'ui/demos', 'ui/engageui', 'ui/engtactics', 'ui/engsection', 'ui/oceanmap', 'sim/labrun']);
  const need = new Set(), visit = f => { if (need.has(f) || EXCLUDE.has(f)) return; need.add(f); for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^import[^;]*from '([^']+)';/gm)) { const parts = f.split('/').slice(0, -1); for (const seg of m[1].replace(/\.js$/, '').split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } visit(parts.join('/')); } };
  for (const f of order) if (/^(physics|common)\//.test(f)) visit(f);
  visit('ui/standalone'); visit('ui/oceanview'); visit('ui/app');
  const secOrder = [...order.filter(f => need.has(f) && f !== 'ui/app'), 'ui/standalone', 'ui/app'];
  const strip = f => fs.readFileSync(`src/${f}.js`, 'utf8').replace(/^import[^;]*;\s*$/gm, '').replace(/^export\s+(?=(const|let|function|async|class))/gm, '');
  let sjs = `\nconst SONAR_BUILD_TARGET = 'section';\n`;
  for (const f of secOrder) sjs += `\n// ===== ${f} =====\n` + strip(f);
  sjs = sjs.replace("'__BUILD_DATE__'", JSON.stringify(BUILD_DATE));
  // Guard: a name defined only in a left-out module must not be used by the included code except behind `typeof` (or as a property / key).
  { const left = new Set(); for (const f of order) if (!need.has(f)) for (const m of fs.readFileSync(`src/${f}.js`, 'utf8').matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) if (m[1].length >= 4) left.add(m[1]);
    for (const f of secOrder) { const code = strip(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
      const locals = new Set([...code.matchAll(/\b(?:const|let|function)\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
      for (const n of left) { if (locals.has(n) || new RegExp(`typeof\\s+${n.replace(/\$/g, '\\$')}\\b`).test(code)) continue; const re = new RegExp(`(^|[^.\\w$'"])${n.replace(/\$/g, '\\$')}(?![\\w$])(?!\\s*:)`, 'gm'); for (const m of code.matchAll(re)) { const before = code.slice(Math.max(0, m.index - 8), m.index + m[1].length); if (/typeof\s*$/.test(before)) continue; throw new Error(`section build: ${f} uses ${n}, defined only in a module the Section build leaves out (guard it with typeof)`); } } } }
  const wsrc = fs.readFileSync('dist/worker.js', 'utf8');
  { const vm = await import('node:vm'); try { new vm.Script(sjs, { filename: 'section-bundle' }); } catch (e) { throw new Error('build: section bundle does not parse: ' + e.message); } }
  let tpl = fs.readFileSync('src/ui/template.html', 'utf8');
  const cut = (re, what) => { const n = tpl.length; tpl = tpl.replace(re, ''); if (tpl.length === n) throw new Error('section build: template has no ' + what); };
  cut(/\s*<section id="planView"[\s\S]*?<section id="engView"[^>]*><\/section>/, 'planView/engView');
  /* v82: the Section-only page keeps a two-button switch: Section and Ocean data */
  { const n = tpl.length; tpl = tpl.replace(/<div class="bar" id="viewSwitch"[^\n]*?<\/div>/, m => m.replace(/<button type="button" data-v="(scenario|planner|engage)"[^>]*>[^<]*<\/button>/g, '')); if (tpl.length === n) throw new Error('section build: template has no viewSwitch'); }
  cut(/<button type="button" id="demoBtn"[^\n]*?<\/button>/, 'demoBtn');
  tpl = tpl.replace(/<title>[^<]*<\/title>/, '<title>Sonar TDA · Section</title>').split('\n').filter(l => !/fonts\.(googleapis|gstatic)\.com/.test(l)).join('\n');
  const page = tpl + `\n<script type="text/plain" id="worker-src">${wsrc}</script>\n<script>\n(function(){\n'use strict';${sjs}\n})();\n</script>\n`;
  if (/https?:\/\/[^"'\s<>)]*\.(com|net|org|io)/.test(page.replace(/https:\/\/claude\.ai\/[^\s"']*/g, '').replace(/http:\/\/www\.w3\.org\/2000\/svg/g, ''))) console.warn('WARNING: section build references an external URL');
  fs.writeFileSync('dist/sonar-tda-section.html', page);
  console.log('built dist/sonar-tda-section.html', (fs.statSync('dist/sonar-tda-section.html').size / 1024).toFixed(0) + ' KB', `(${secOrder.length} modules; full build ${fs.existsSync('dist/sonar-tda-offline.html') ? (fs.statSync('dist/sonar-tda-offline.html').size / 1024).toFixed(0) + ' KB' : 'not built'})`);
}
