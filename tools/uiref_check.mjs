// Browser check (v90, housekeeping): the Guide, the tours and the "?" buttons refer to controls that exist, where the text says they are.
// Both builds. A. every "?" button target (GD_SPOT_HELP, rail help) is on screen in its view and opens an existing article; tab-dependent
// help covers every tab. B. every tour step's selector exists. C. every item in the header menus, the Section toolbar, the Show menu and the
// Engagement bars is named somewhere in the Guide. D. "File > X" and "Help menu" phrases in the Guide name real items of that menu.
// E. retired names (Settings rail, Load demonstration, Copy JSON, Download file, header Reset, Demonstrations button...) appear nowhere in the
// Guide, the tours or the Manual. Usage: node tools/uiref_check.mjs
import { createRequire } from 'node:module';
import { GD_CHAPTERS, GD_SPOT_HELP, GD_RAIL_HELP } from '../src/ui/guidecontent.js';
import { GD_TOURS } from '../src/ui/guidetours.js';
import * as MN from '../src/ui/manualcontent.js';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  ' + i)); if (!c) bad++; };
const J = o => JSON.stringify(o);
const ids = new Set(GD_CHAPTERS.flatMap(c => (c.sections || []).map(s => c.id + '.' + s.id)));
const guideText = GD_CHAPTERS.flatMap(c => [c.title, ...(c.sections || []).flatMap(s => [s.title, s.html || ''])]).join('\n').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const tourText = GD_TOURS.flatMap(t => t.steps.map(s => `${s.title} ${s.text}`)).join(' ').replace(/<[^>]+>/g, ' ');
const manualText = JSON.stringify(Object.values(MN).map(v => (typeof v === 'function' ? v.toString() : v)));
// E. retired names
const RETIRED = [/Settings rail/, /Load demonstration/, /Copy JSON/, /\bDownload file\b/, /Reset to defaults\s*\(header, right\)/, /\bDemonstrations\b(?= in the header)/, /Scenario group of the (left|settings) rail/, /Guide<\/b> in the header/, /About<\/b> in the header/, /in the header choose the colours/, /beside Ray paths/, /\bImport file…/];
const allHtml = GD_CHAPTERS.flatMap(c => (c.sections || []).map(s => s.html || '')).join('\n') + JSON.stringify(GD_TOURS) + manualText;
const stale = RETIRED.filter(re => re.test(allHtml)).map(String);
chk('E. no retired control names in the Guide, tours or Manual', !stale.length, J(stale));
// D. File > X and Help/settings menu phrases
const fileItems = ['New scenario', 'Open file…', 'Save to file', 'Save in this browser', 'Copy as text', 'Reset to defaults'];
const fileRefs = [...guideText.matchAll(/File > (.{0,40})/g)].map(m => m[1].trim());
chk(`D. every "File > X" in the Guide is a File menu item (${fileRefs.length} found)`, fileRefs.length >= 3 && fileRefs.every(x => fileItems.some(i => x.startsWith(i))), J(fileRefs.filter(x => !fileItems.some(i => x.startsWith(i)))));
for (const [build, file] of [['full app', 'sonar-tda-offline.html'], ['Section-only', 'sonar-tda-section.html']]) {
  const p = await b.newPage({ viewport: { width: 1366, height: 768 } }), errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  await p.goto('file://' + new URL('../dist/' + file, import.meta.url).pathname); await p.waitForTimeout(2500);
  await p.evaluate(() => { document.getElementById('splash')?.remove(); window.__sonarTDA.state.view.quality = 'draft'; });
  const views = await p.evaluate(() => [...document.querySelectorAll('#viewSwitch button')].map(x => x.dataset.v));
  // A. spot help, per view
  const seen = {};
  for (const v of views) {
    await p.click(`#viewSwitch button[data-v="${v}"]`); await p.waitForTimeout(1200);
    const r = await p.evaluate(spots => spots.map(h => { const el = document.getElementById(h.id); return { id: h.id, here: !!el && el.offsetParent !== null, q: !!el && !!el.querySelector(':scope > .gdQ'), tabs: h.tabs ? [...el?.querySelectorAll('[data-t]') || []].filter(x => x.offsetParent).map(x => x.dataset.t) : null }; }), GD_SPOT_HELP);
    for (const x of r) if (x.here) seen[x.id] = x;
  }
  const spotMissing = GD_SPOT_HELP.filter(h => seen[h.id] && !seen[h.id].q).map(h => h.id);
  chk(`A. ${build}: every visible help target has its "?" button (${Object.keys(seen).length} on screen)`, !spotMissing.length, J(spotMissing));
  const tabGaps = GD_SPOT_HELP.filter(h => h.tabs && seen[h.id]).flatMap(h => seen[h.id].tabs.filter(t => !h.tabs[t]).map(t => `${h.id}:${t}`));
  chk(`A. ${build}: tab-dependent help covers every tab`, !tabGaps.length, J(tabGaps));
  const badLinks = GD_SPOT_HELP.flatMap(h => [h.link, h.planner, ...Object.values(h.tabs || {})].filter(Boolean)).concat(Object.values(GD_RAIL_HELP)).filter(l => !ids.has(l));
  chk(`A. ${build}: every help link opens an existing article`, !badLinks.length, J(badLinks));
  if (views.includes('ocean')) chk(`A. ${build}: the Ocean data tab has "?" help`, ['ovwCtl', 'ovwSide'].every(i => seen[i] && seen[i].q) || (await p.evaluate(() => document.querySelectorAll('#ovwView .gdQ').length)) >= 2, J(Object.keys(seen)));
  // B. tour selectors exist (tours that this build offers)
  await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(800);
  // the tours that start from the header and the Section (First look, Build a scenario); the Watch and Plan tours open their own panels as they go
  // (their targets appear during the tour; tools/guide_check.mjs plays them through). The Section-only page has no Demos: the tour engine skips that stop.
  const tourSel = GD_TOURS.filter(t => t.id === 'first' || (build === 'full app' && t.id === 'build')).flatMap(t => t.steps.map(s => s.sel).filter(Boolean)).filter(s => !(build === 'Section-only' && s === '#demoBtn'));
  const missingSel = await p.evaluate(L => L.filter(sel => !document.querySelector(sel)), tourSel);
  chk(`B. ${build}: every tour step's target exists (${tourSel.length})`, !missingSel.length, J(missingSel));
  // C. every control in the header menus, the Section toolbar and the Show menu is named in the Guide
  const names = await p.evaluate(() => {
    const t = e => ((e.querySelector('b') || e).textContent || '').trim().replace(/\s+/g, ' ');
    return [...document.querySelectorAll('.hdrMenu .hmBody > button, #demoBtn, #tabs button, #secShow label, #tabsbar > button, #rtabs button, #wkBtn')].map(t).filter(Boolean);
  });
  const undocumented = [...new Set(names)].filter(n => !guideText.toLowerCase().includes(n.toLowerCase().replace(/…$/, '')));
  chk(`C. ${build}: every header-menu and Section-toolbar control (${new Set(names).size}) is named in the Guide`, !undocumented.length, J(undocumented));
  chk(`${build}: no page errors`, !errs.length, J(errs));
  await p.close();
}
// tours text mentions only current header names
chk('tours name the header menus by their current names', /File/.test(tourText) && /Help/.test(tourText) && !/Settings rail/.test(tourText));
await b.close();
console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0);
