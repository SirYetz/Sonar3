// Browser check: the embedded guide (ui/guide.js). Open, search, deep link, "?" context help, every tour start to end at 1366x768 with no page errors
// and the user's scenario restored byte for byte, the first-launch prompt once, Download guide (fallback path in headless), phone layout.
// Screenshots (deviceScaleFactor 2) go to the directory in argv[3] (default /tmp/claude-0/guide).
import { createRequire } from 'node:module';
import fs from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? ' ' + i : '')); if (!c) bad++; };
const file = process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname, url = `file://${file}`;
const shots = process.argv[3] || '/tmp/claude-0/guide'; fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const errsOf = p => { const e = []; p.on('pageerror', x => e.push(String(x))); p.on('console', m => { if (m.type() === 'error') e.push(m.text()); }); return e; };
const G = (p, f, a) => p.evaluate(([f, a]) => { const g = window.__sonarTDA.guide; return a === undefined ? g[f]() : g[f](a); }, [f, a]);
const info = p => G(p, 'info');

// ---------- 1. laptop: panel, search, deep links, context help, download, tours ----------
{
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const p = await ctx.newPage(), errs = errsOf(p);
  await p.goto(url); await p.waitForTimeout(2500);
  await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
  chk('no first-launch prompt for an automated browser without #guideprompt', !(await info(p)).prompt);
  chk('Guide button in the header', (await p.isVisible('header #helpMenu')) && (await p.locator('header #gdBtn').count()) === 1);
  const hdr = await p.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
  chk('header still one line at 1366', hdr <= 46, hdr);
  // panel
  await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.waitForTimeout(300);
  let s = await p.evaluate(() => ({ vis: !document.getElementById('gdPanel').hidden, role: document.getElementById('gdPanel').getAttribute('role'), focus: document.activeElement && document.activeElement.id, toc: document.querySelectorAll('#gdNav li[data-ch]').length, secs: document.querySelectorAll('#gdArticle .gdSec').length }));
  chk('guide opens as a dialog with focus in the search box', s.vis && s.role === 'dialog' && s.focus === 'gdSearch', JSON.stringify(s));
  chk('table of contents lists the chapters and the content has sections', s.toc >= 11 && s.secs >= 60, `${s.toc} chapters, ${s.secs} sections`);
  const milkey = await p.evaluate(() => { const c = document.querySelector('canvas[data-gddiag="milkey"]'); if (!c) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  chk('symbol key drawn on its canvas', milkey > 2000, milkey);
  await p.screenshot({ path: `${shots}/guide_laptop_open.png` });
  await p.fill('#gdSearch', 'convergence zone'); await p.waitForTimeout(400);
  s = await p.evaluate(() => ({ n: document.querySelectorAll('#gdArticle .gdSec:not([hidden])').length, marks: document.querySelectorAll('#gdArticle mark').length, cnt: document.getElementById('gdCount').textContent }));
  chk('search filters sections and highlights matches', s.n >= 1 && s.n < 20 && s.marks >= 2 && /section/.test(s.cnt), JSON.stringify(s));
  await p.fill('#gdSearch', 'zzqqxx'); await p.waitForTimeout(300);
  chk('search with no match says so', await p.isVisible('#gdEmpty'));
  await p.fill('#gdSearch', ''); await p.waitForTimeout(300);
  chk('clearing the search shows every section again', await p.evaluate(() => !document.querySelector('#gdArticle .gdSec[hidden]') && !document.querySelector('#gdArticle mark')));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  s = await p.evaluate(() => ({ hid: document.getElementById('gdPanel').hidden, f: document.activeElement && (document.activeElement.id || (document.activeElement.closest('.hdrMenu') || {}).id) }));
  chk('Escape closes the guide and returns focus to the Help menu it came from (v90)', s.hid && s.f === 'helpMenu', JSON.stringify(s));
  // deep link
  const inView = (p, link) => p.evaluate(l => { const e = document.querySelector(`#gdArticle .gdSec[data-link="${l}"]`), c = document.getElementById('gdContent'); if (!e || document.getElementById('gdPanel').hidden) return null; const d = e.getBoundingClientRect().top - c.getBoundingClientRect().top; return Math.round(d); }, link);
  await p.evaluate(() => window.__sonarTDA.guide('engagement.rightclick')); await p.waitForTimeout(300);
  let d = await inView(p, 'engagement.rightclick');
  chk("deep link guide('engagement.rightclick') scrolls to that section", d !== null && Math.abs(d) <= 30, d);
  chk('table of contents marks the current section', await p.evaluate(() => { const b = document.querySelector('#gdNav button[aria-current="true"]'); return !!b && b.dataset.go === 'engagement.rightclick'; }));
  await p.screenshot({ path: `${shots}/guide_laptop_deeplink.png` });
  await p.click('#gdArticle [data-gdlink="engagement.section"]'); await p.waitForTimeout(250);
  d = await inView(p, 'engagement.section'); chk('a cross-link inside the guide jumps to its target', d !== null && Math.abs(d) <= 30, d);
  await p.click('#gdClose');
  // context help
  await p.click('#tabsbar .gdQ'); await p.waitForTimeout(250);
  d = await inView(p, 'section.plots'); chk('"?" beside the plot layers opens Section > plots', d !== null && Math.abs(d) <= 30, d); await p.keyboard.press('Escape');
  const railOpen = await p.evaluate(() => { const s = [...document.querySelectorAll('#controls details.sec > summary')].find(x => x.textContent.startsWith('Sonar / receiver')); return s.parentNode.open; });
  await p.evaluate(() => { const s = [...document.querySelectorAll('#controls details.sec > summary')].find(x => x.textContent.startsWith('Sonar / receiver')); s.querySelector('.gdQ').click(); }); await p.waitForTimeout(250);
  d = await inView(p, 'section.sonar');
  const railOpen2 = await p.evaluate(() => [...document.querySelectorAll('#controls details.sec > summary')].find(x => x.textContent.startsWith('Sonar / receiver')).parentNode.open);
  chk('"?" in a left-rail heading opens its section without folding the group', d !== null && Math.abs(d) <= 30 && railOpen === railOpen2, `${d} ${railOpen}/${railOpen2}`); await p.keyboard.press('Escape');
  chk('every left-rail group has a "?"', await p.evaluate(() => [...document.querySelectorAll('#controls details.sec > summary')].every(s => s.querySelector('.gdQ'))));
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1500);
  await p.click('#planTabs button[data-t="ocean"]'); await p.click('#planTabs .gdQ'); await p.waitForTimeout(250);
  d = await inView(p, 'scenario.features'); chk('"?" beside the Scenario tabs follows the selected tab (Ocean -> fronts and eddies)', d !== null && Math.abs(d) <= 30, d); await p.keyboard.press('Escape');
  await p.click('#planTabs button[data-t="plat"]');
  const bars = await p.evaluate(() => ['planBar', 'planClock'].map(id => Math.round(document.getElementById(id).getBoundingClientRect().height)));
  chk('Scenario toolbar and clock bar still one line each with the "?"', bars.every(h => h <= 46), bars.join());
  await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(800); await p.click('#planBar .gdQ'); await p.waitForTimeout(250);
  d = await inView(p, 'planner.overview'); chk('"?" on the Planner toolbar opens the Planner chapter', d !== null && Math.abs(d) <= 30, d); await p.keyboard.press('Escape');
  await p.click('#viewSwitch button[data-v="engage"]'); await p.waitForTimeout(1500);
  await p.click('#engTabs button[data-t="log"]'); await p.click('#engTabs .gdQ'); await p.waitForTimeout(250);
  d = await inView(p, 'engagement.log'); chk('"?" beside the Engagement tabs follows the selected tab (Event log)', d !== null && Math.abs(d) <= 30, d); await p.keyboard.press('Escape');
  await p.click('#engTabs button[data-t="brief"]');
  await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(800);
  // download (fallback path: a normal browser download)
  await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.waitForTimeout(200);
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }).catch(() => null), p.click('#gdDl')]);
  await p.waitForTimeout(300);
  const ld = (await info(p)).lastDownload;
  let html = ''; if (dl) { const fp = await dl.path(); html = fs.readFileSync(fp, 'utf8'); fs.writeFileSync(`${shots}/sonar-tda-guide.html`, html); }
  chk('Download guide uses the fallback download outside the artifact viewer', ld && ld.result === 'fallback' && dl && dl.suggestedFilename() === 'sonar-tda-guide.html', JSON.stringify(ld));
  chk('downloaded guide is a standalone page with every chapter, the key as an image and no script', /^<!doctype html>/.test(html) && ['Getting started', 'Section view', 'Scenario view', 'Engagement', 'Glossary', 'Troubleshooting'].every(w => html.includes(w)) && /<img[^>]+src="data:image\/png/.test(html) && !/<script/i.test(html) && !/data-gdlink/.test(html), (html.length / 1024).toFixed(0) + ' KB');
  await p.click('#gdClose');
  // print stylesheet: emulate print with the panel open
  await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.evaluate(() => document.body.classList.add('gdPrint')); await p.emulateMedia({ media: 'print' });
  s = await p.evaluate(() => ({ hdr: getComputedStyle(document.querySelector('header')).display, nav: getComputedStyle(document.getElementById('gdNav')).display, pos: getComputedStyle(document.getElementById('gdPanel')).position }));
  chk('print stylesheet prints only the guide (no app, no contents rail, static panel)', s.hdr === 'none' && s.nav === 'none' && s.pos === 'static', JSON.stringify(s));
  await p.emulateMedia({ media: 'screen' }); await p.evaluate(() => document.body.classList.remove('gdPrint')); await p.keyboard.press('Escape');

  // ---------- tours ----------
  // the user's own scenario first: a non-default setting, a name and a unit moved, so a lost or partial restore shows
  await p.evaluate(() => { const A = window.__sonarTDA; A.state.noise.wind = 11; A.state.platforms[0].x += 3704; document.getElementById('scnName').value = 'My own work'; });
  // The comparison is on the scenario's content: keys sorted, and the planner's derived sonar display labels (re-added from the preset whenever the
  // Planner is shown, dropped by the planner section's cleaner on every file load) left out. Byte equality is reported too.
  const ser = () => p.evaluate(() => window.__sonarTDA.serialize());
  const canon = j => { const o = JSON.parse(j); const walk = (v, path) => Array.isArray(v) ? v.map((x, i) => walk(x, path + '.' + i)) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter(k => !(k === 'label' && /^\.state\.planner\.problem\./.test(path))).map(k => [k, walk(v[k], path + '.' + k)])) : v; return JSON.stringify(walk(o, '')); };
  for (const [tour, startView] of [['first', 'scenario'], ['build', 'section'], ['watch', 'scenario']]) {
    await p.click(`#viewSwitch button[data-v="${startView}"]`); await p.waitForTimeout(1200);
    const before = await ser(), nameBefore = await p.inputValue('#scnName'), e0 = errs.length;
    await G(p, 'startTour', tour);
    let steps = 0, shot = 0, guard = 0, seen = [];
    while (guard++ < 40) {
      const ok = await p.waitForFunction(() => { const c = document.getElementById('gdCall'); return !c || (c.querySelector('[data-gd="next"]') && !c.querySelector('[data-gd="next"]').disabled); }, null, { timeout: 45000 }).then(() => true, () => false);
      if (!ok) { chk(`tour ${tour}: step ${steps + 1} becomes ready`, false); break; }
      const I = await info(p); if (!I.tour) break;
      steps++; seen.push(I.tour.i);
      const geo = await p.evaluate(() => { const c = document.getElementById('gdCall').getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = innerHeight; return { in: c.left >= 0 && c.top >= 0 && c.right <= vw && c.bottom <= vh }; });
      if (!geo.in) chk(`tour ${tour} step ${I.tour.i + 1}: callout inside the window`, false);
      if ((tour === 'first' && [0, 4].includes(I.tour.i)) || (tour === 'build' && [4, 7].includes(I.tour.i)) || (tour === 'watch' && [3, 6, 7].includes(I.tour.i))) { await p.waitForTimeout(400); await p.screenshot({ path: `${shots}/tour_${tour}_${I.tour.i + 1}.png` }); shot++; }
      if (tour === 'watch' && I.tour.i === 1) { await p.keyboard.press('ArrowRight'); continue; }
      await p.click('#gdCall [data-gd="next"]');
    }
    const I = await info(p);
    chk(`tour ${tour}: runs to the end (${steps} steps, none skipped)`, !I.tour && I.lastTour && I.lastTour.id === tour && !I.lastTour.skipped.length && steps === I.lastTour.reached + 1, JSON.stringify(I.lastTour) + ' ' + seen.join(','));
    await p.waitForTimeout(800);
    const after = await ser(), view = await p.evaluate(() => document.querySelector('#viewSwitch button[aria-pressed="true"]').dataset.v);
    chk(`tour ${tour}: the user's scenario is restored (scenario file content before = after${before === after ? ', byte-identical' : ''})`, canon(before) === canon(after), before.length + ' vs ' + after.length);
    chk(`tour ${tour}: scenario name and view (${startView}) restored`, (await p.inputValue('#scnName')) === nameBefore && view === startView, view);
    chk(`tour ${tour}: no page errors`, errs.length === e0, errs.slice(e0).join(' | ').slice(0, 300));
    chk(`tour ${tour}: overlay removed`, await p.evaluate(() => !document.getElementById('gdCall') && !document.getElementById('gdSpot') && !document.getElementById('gdTourShade')));
  }
  // ending early (Esc in the middle of the build tour) also restores
  { const before = await ser(); await G(p, 'startTour', 'build');
    for (let k = 0; k < 3; k++) { await p.waitForFunction(() => { const c = document.getElementById('gdCall'); return c && !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 30000 }); await p.click('#gdCall [data-gd="next"]'); }
    await p.waitForFunction(() => { const c = document.getElementById('gdCall'); return c && !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 30000 });
    const mid = await ser(); await p.keyboard.press('Escape'); await p.waitForTimeout(800);
    chk('Esc in the middle of a tour ends it and restores the scenario', canon(mid) !== canon(before) && canon(await ser()) === canon(before) && !(await info(p)).tour); }
  // a tour step whose element is hidden is skipped gracefully (the engine must not hang or throw)
  await p.evaluate(() => { const s = document.createElement('style'); s.id = 'hideReadout'; s.textContent = '#readout{display:none!important}'; document.head.appendChild(s); });
  await G(p, 'startTour', 'first'); let g2 = 0; while (g2++ < 20) { const ok = await p.waitForFunction(() => { const c = document.getElementById('gdCall'); return !c || !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 15000 }).then(() => true, () => false); if (!ok || !(await info(p)).tour) break; await p.click('#gdCall [data-gd="next"]'); }
  const lt = (await info(p)).lastTour; chk('a hidden step is skipped gracefully and the tour still finishes', lt && lt.skipped.includes('#readout') && !(await info(p)).tour, JSON.stringify(lt));
  await p.evaluate(() => document.getElementById('hideReadout').remove());
  chk('laptop: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await ctx.close();
}

// ---------- 2. first-launch prompt once (opened with #guideprompt so the automated browser sees it) ----------
{
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await ctx.newPage(), errs = errsOf(p);
  await p.goto(url + '#guideprompt'); await p.waitForTimeout(2600);
  chk('first launch: the prompt appears', await p.isVisible('#gdPrompt'));
  await p.screenshot({ path: `${shots}/guide_prompt.png` });
  await p.click('#gdPrompt [data-p="no"]'); await p.waitForTimeout(200);
  chk('Not now dismisses it', !(await p.isVisible('#gdPrompt')));
  await p.reload(); await p.waitForTimeout(2600);
  chk('second launch: no prompt (dismissal remembered)', !(await p.isVisible('#gdPrompt')) && (await info(p)).seen);
  chk('prompt: no page errors', !errs.length, errs.join(' | ').slice(0, 300));
  await ctx.close();
}
// storage blocked: the prompt still works, the app does not break
{
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  const p = await ctx.newPage(), errs = errsOf(p);
  await p.goto(url + '#guideprompt'); await p.waitForTimeout(2600);
  const shown = await p.isVisible('#gdPrompt'); if (shown) await p.click('#gdPrompt [data-p="no"]');
  await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.waitForTimeout(200);
  chk('storage blocked: prompt shown once, guide opens, no errors', shown && !(await info(p)).prompt && (await info(p)).open && !errs.filter(e => !/blocked/.test(e)).length, errs.join(' | ').slice(0, 200));
  await ctx.close();
}

// ---------- 3. screenshots at 1500x950 (light and dark) and phone 390x844 ----------
for (const [name, w, h, scheme] of [['wide_light', 1500, 950, 'light'], ['wide_dark', 1500, 950, 'dark'], ['phone', 390, 844, 'dark']]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: scheme });
  const p = await ctx.newPage(), errs = errsOf(p);
  await p.goto(url); await p.waitForTimeout(2500); await p.evaluate(() => { window.__sonarTDA.state.view.quality = 'draft'; });
  await p.click('#helpMenu > summary'); await p.click('#gdBtn'); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/guide_${name}.png` });
  if (name === 'phone') {
    const sw = await p.evaluate(() => ({ sw: document.getElementById('gdPanel').scrollWidth, cw: document.getElementById('gdPanel').clientWidth }));
    chk('phone: guide fills the screen with no horizontal scroll', sw.sw <= sw.cw + 1, JSON.stringify(sw));
    await p.click('#gdToc'); await p.waitForTimeout(200); await p.screenshot({ path: `${shots}/guide_phone_toc.png` });
    chk('phone: Contents button shows the table of contents', await p.isVisible('#gdNav'));
    await p.click('#gdNav button[data-go="symbols.key"]'); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/guide_phone_symbols.png` });
  } else { await p.evaluate(() => window.__sonarTDA.guide('symbols.key')); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/guide_${name}_symbols.png` });
    await p.evaluate(() => window.__sonarTDA.guide('section.detection')); await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/guide_${name}_pd.png` }); }
  await p.keyboard.press('Escape');
  await p.evaluate(() => window.__sonarTDA.guide.startTour('first')); await p.waitForTimeout(800);
  for (let k = 0; k < 4; k++) { await p.waitForFunction(() => { const c = document.getElementById('gdCall'); return c && !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 20000 }); if (k === 1 || k === 3) await p.screenshot({ path: `${shots}/tour_${name}_${k + 1}.png` }); await p.click('#gdCall [data-gd="next"]'); }
  const geo = await p.evaluate(() => { const c = document.getElementById('gdCall').getBoundingClientRect(); return c.left >= 0 && c.right <= document.documentElement.clientWidth && c.bottom <= innerHeight; });
  chk(`${name}: tour callout inside the screen`, geo);
  await p.keyboard.press('Escape');
  chk(`${name}: no page errors`, !errs.length, errs.join(' | ').slice(0, 300));
  await ctx.close();
}
await b.close(); process.exit(bad ? 1 : 0);
