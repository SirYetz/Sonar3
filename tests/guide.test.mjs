// Unit tests for the embedded guide (ui/guidecontent.js, ui/guidetours.js, ui/guide.js): deep links, tour selectors, keyboard proofs, UI labels the
// guide quotes, forbidden real platform names, markup balance.
import fs from 'node:fs';
import { GD_CHAPTERS, GD_GLOSSARY, GD_SHORTCUTS, GD_MOUSE, GD_RAIL_HELP, GD_SPOT_HELP } from '../src/ui/guidecontent.js';
import { GD_TOURS, GD_TOUR_CREATED } from '../src/ui/guidetours.js';
import { gdArticleHtml, gdLinks } from '../src/ui/guide.js';
import { SCHEMA } from '../src/ui/controls.js';

let pass = 0, fail = 0;
const t = (name, ok, info = '') => { if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (info ? ' ' + info : '')); } };
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const tpl = read('src/ui/template.html');
const uiSrc = fs.readdirSync(new URL('../src/ui/', import.meta.url)).filter(f => f.endsWith('.js') && !f.startsWith('guide')).map(f => read('src/ui/' + f)).join('\n') + tpl;
const links = new Set(gdLinks()), article = gdArticleHtml();

// 1. deep links
const used = [...article.matchAll(/data-gdlink="([^"]+)"/g)].map(m => m[1]);
t('content has cross-links', used.length >= 10, used.length);
const badLinks = used.filter(l => !links.has(l));
t('every in-content deep link exists', !badLinks.length, badLinks.join());
const helpLinks = [...Object.values(GD_RAIL_HELP), ...GD_SPOT_HELP.flatMap(h => [h.link, h.planner, ...Object.values(h.tabs || {})]).filter(Boolean)];
t('every context-help link exists', helpLinks.every(l => links.has(l)), helpLinks.filter(l => !links.has(l)).join());
t('context-help element ids exist (template or engagement markup)', GD_SPOT_HELP.every(h => tpl.includes(`id="${h.id}"`) || read('src/ui/engageui.js').includes(`id="${h.id}"`) || read('src/ui/oceanview.js').includes(`id="${h.id}"`)), GD_SPOT_HELP.map(h => h.id).join());
const titles = new Set([...SCHEMA.map(s => s.title), 'Scenario', 'Scenario name and notes', ...['src/ui/castimport.js', 'src/ui/fieldlog.js'].flatMap(f => [...read(f).matchAll(/<summary>([^<$]+)<\/summary>/g)].map(m => m[1]))]);   // v66: the cast-import group is built by ui/castimport.js, not SCHEMA
t('left-rail help keys are real group titles', Object.keys(GD_RAIL_HELP).every(k => titles.has(k)), Object.keys(GD_RAIL_HELP).filter(k => !titles.has(k)).join());
t('the Scenario rail group is titled Scenario in app.js', read('src/ui/app.js').includes('<summary>Scenario</summary>'));
t('every left-rail group has help', SCHEMA.every(s => GD_RAIL_HELP[s.title]), SCHEMA.filter(s => !GD_RAIL_HELP[s.title]).map(s => s.title).join());
const ids = GD_CHAPTERS.flatMap(c => c.sections.map(s => c.id + '.' + s.id));
t('section ids unique', new Set(ids).size === ids.length);
for (const need of ['start', 'section', 'scenario', 'planner', 'engagement', 'symbols', 'physics', 'units', 'keys', 'glossary', 'faq']) t('chapter ' + need, GD_CHAPTERS.some(c => c.id === need && c.sections.length));
t('brief deep link engagement.rightclick exists', links.has('engagement.rightclick'));

// 2. tours
const tourIds = new Set(GD_TOURS.map(x => x.id));
t('three tours', ['first', 'build', 'watch'].every(i => tourIds.has(i)));
const tourBtns = [...article.matchAll(/data-gdtour="([^"]+)"/g)].map(m => m[1]);
t('tour buttons in the guide start real tours', tourBtns.length === 4 && tourBtns.every(i => tourIds.has(i)));
const guideSrc = read('src/ui/guide.js');
const exceptions = [];
for (const T of GD_TOURS) T.steps.forEach((s, k) => {
  if (s.act) t(`tour ${T.id} step ${k + 1}: action "${s.act}" is implemented`, new RegExp(`(^|[\\s{,])'?${s.act.replace(/[:]/g, '\\:')}'?: async`, 'm').test(guideSrc));
  if (!s.sel) return;
  for (const m of s.sel.matchAll(/#([\w-]+)/g)) {
    const id = m[1], inTpl = tpl.includes(`id="${id}"`), f = GD_TOUR_CREATED[id];
    if (!inTpl) exceptions.push(`${id} (${f || 'NOT LISTED'})`);
    t(`tour ${T.id} step ${k + 1}: #${id} exists`, inTpl || (f && (read(f).includes(`id="${id}"`) || read(f).includes(`id = '${id}'`))), f || '');
  }
  for (const m of s.sel.matchAll(/\.([\w-]+)/g)) t(`tour ${T.id} step ${k + 1}: .${m[1]} exists in the template`, tpl.includes(`class="${m[1]}"`) || new RegExp(`class="[^"]*\\b${m[1]}\\b`).test(tpl));
});
console.log('   tour selectors created by code (not in the template): ' + [...new Set(exceptions)].join(', '));
t('modifying tours are flagged', GD_TOURS.find(x => x.id === 'build').modifies && GD_TOURS.find(x => x.id === 'watch').modifies && !GD_TOURS.find(x => x.id === 'first').modifies);
t('every tour ends on a centred summary step', GD_TOURS.every(x => x.steps[x.steps.length - 1].sel === null));

// 3. keyboard and mouse: each listed shortcut is handled in code
for (const s of [...GD_SHORTCUTS, ...GD_MOUSE]) { const [f, sub] = s.proof; t(`shortcut "${s.where}: ${s.keys}" handled in ${f}`, read(f).includes(sub), sub); }

// 4. UI labels the guide quotes exist in the app's code
const LABELS = ['Cutaway block', 'Lid at', 'Cut at', 'Face me', 'Ocean data', 'Show section', 'Place ship', 'Place sub', 'Use as the ocean', '3D surface', 'Built-in ocean', 'Reset to defaults', 'Demonstrations', 'Copy JSON', 'Download file', 'Save in this browser', 'Load pasted', 'Open file…', 'Run sweep', 'Larger', 'Ray paths', 'Add waypoints', 'Undo waypoint',
  'Clear waypoints', 'Lay field', 'Remove laid buoys', 'Update coverage', 'Draw search box', 'Save picture', 'Rank positions', 'Lay buoy here', 'Add at map centre', 'Place on map', 'Import NetCDF or GeoTIFF…', 'Use this box', 'World map…', 'Whole region', 'Zoom to box', 'Every bearing…', 'Use for this area', 'Show in 3D', 'Draw area', 'Type positions', 'Import areas…', 'Remember on this computer', 'Add remembered', 'Launch torpedo',
  'Run script (all seeds)', 'New seed', 'Restart', 'Whole map', 'Show truth', "Show red's picture", 'Mil symbols', 'Environment', 'Map key', 'Key events only', 'Back to engagement', 'Open in Section view…', 'Pause here',
  'Properties', 'Undo apply', 'Play it out in Engagement', 'Move this front / eddy to the map', 'Area centre at a real position', 'Bearing to contact', 'Open section from here', 'Use as sensor', 'Use as target',
  'Open section', 'Reset time', '+1 min', 'Has sonar', 'Sensor unit', 'Target unit', 'Force coverage', 'Possible from', 'Probable from', 'Over time', 'Best place for one more sensor', 'Map background', 'Map layers', 'Acoustics',
  'Full physics', 'Fast (simplified)', 'Follow', 'Event log', 'Summary', 'Batch', 'Briefing', 'My scenario (Scenario tab)', 'Run 50 seeds', 'Level uncertainty (σ)', 'Range PD threshold', 'Detection threshold', 'Profile editing',
  'Draggable points on the profile plots', 'Imported seabed (grid)', 'Slope / shelf break', 'Seamount', 'Extra loss per bounce', 'Shadow-zone leakage', 'Tracker', 'Download CSV', 'Add sonar', 'Use in Section', 'Sonar in use', 'Class', 'Look toward', 'Passive only (EMCON)', 'New seed', 'Assess current setup',
  'Find the best disposition', 'Start from a template', 'Add objective', 'Add a submarine', 'Must reach', 'planner chooses', 'Pick the line', 'Pick the box', 'Pick the datum', 'Time window', 'Cancel', 'Apply to scenario', 'Export brief (.md)', 'Printable brief (.html)', 'Operator detail', 'Sectors & depths', "Constraints' cost", 'Trials & confidence', 'Give orders…', 'Your orders', 'Clear all', 'Attack order', 'After an order', 'Tactics', 'Copy into this scenario', 'Design a field', 'Design field', 'Lay this field', 'Most buoys', 'Buoy life', 'Manual', 'Load', 'Restore my scenario', 'Show model answers', 'Download PDF', 'Exercise sheet (PDF)'];
const missing = LABELS.filter(l => !uiSrc.includes(l));
t('every quoted UI label exists in the code', !missing.length, missing.join(' | '));

// 5. no real platform or weapon names (generic placeholders only)
const FORBIDDEN = [/\bMk ?\d/i, /Spearfish/i, /Sting ?Ray/i, /MU-?90/i, /\bType (23|26|45|212|214|209)\b/i, /Arleigh/i, /\bVirginia\b/, /\bAstute\b/, /\bCollins\b/, /\bKilo\b/, /\bAkula\b/, /\bLos Angeles\b/, /Seawolf/i,
  /\bHobart\b/, /\bAnzac\b/, /\bP-?8\b/, /Poseidon/i, /\bOrion\b/, /Seahawk/i, /MH-?60/i, /\bMerlin\b/, /Sea King/i, /\bSQS-?\d/i, /\bSQR-?\d/i, /\b2087\b/, /CAPTAS/i, /\bOhio\b/, /\bYasen\b/, /Borei/i, /S[oō]ryu/i, /Scorp[eè]ne/i,
  /Thales/i, /Lockheed/i, /Raytheon/i, /\bFREMM\b/, /\bLCS\b/];
const allText = article + JSON.stringify(GD_GLOSSARY) + JSON.stringify(GD_TOURS) + JSON.stringify(GD_SHORTCUTS);
const hits = FORBIDDEN.filter(re => re.test(allText)).map(String);
t('no forbidden real platform names', !hits.length, hits.join());
t('guide says numbers are generic placeholders', /generic placeholders/.test(article));
t('Planner chapter describes the new flow, command and operator views and its limits', /Command view/.test(article) && /Operator detail/.test(article) && /Honest limits/.test(article) && /Build a mission: objectives, threat, tasks/.test(article) && /Templates/.test(article) && !/Classic planner|older design/.test(article));

// 6. markup sanity
for (const tag of ['ul', 'ol', 'table', 'figure', 'div', 'svg', 'section', 'p', 'b', 'code', 'kbd', 'a', 'dl']) {
  const o = (article.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length, c = (article.match(new RegExp(`</${tag}>`, 'g')) || []).length;
  t(`balanced <${tag}>`, o === c, `${o} open, ${c} close`);
}
t('no script in the content', !/<script/i.test(article) && !/\son\w+=/i.test(article));
/* v74: the cap was raised from 90 KB (the user asked not to trim the guide to fit a size limit); it only guards against runaway growth */
t('article size reasonable (< 200 KB)', article.length < 200000, article.length);
t('glossary covers the brief', ['PD', 'TL', 'SE', 'FOM', 'SL', 'NL', 'DI', 'DT', 'RD', 'SLD', 'CZ', 'HVU', 'SAU', 'MPA', 'VDS', 'TMA', 'Datum', 'LWT', 'HWT', 'POSSUB LOW'].every(k => GD_GLOSSARY.some(g => g[0] === k)));
t('units chapter states kyd, nm, m, ft, kn', ['kiloyards', 'nautical miles', 'metres', 'feet', 'knots'].every(w => article.includes(w)));

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
