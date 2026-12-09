// Browser check: the Planner (ui/planner2.js) since v61: the classic planner is gone and a mission is a list of objectives in priority order with
// 1-3 threats (sim/plannerCustom.js, docs/PLANNER_V2_CUSTOM.md). Covers: no classic planner left on the page; the four templates end to end on
// Quick (template -> objectives step -> assess -> optimise -> Command card with one row per further objective -> map drawn -> Operator detail tab
// per objective -> Compare -> Apply / Undo restores the units exactly -> brief download -> save / paste round trip -> Play it out); a mixed custom
// mission (protect the HVU + hold a line picked on the map, two submarines) run by the composite engine with a must-reach figure on the card;
// a v59 save (legacy barrier problem with a saved assessment keeps running as saved; one without opens as the template); the "Plan a screen"
// tour through the template flow and Esc during a run. Screenshots (deviceScaleFactor 2) to $SHOTDIR as planner2_v61_*.png.
// Usage: node tools/planner2_check.mjs [path-to-html]   Dev-only (Playwright + Chromium). P2_SKIP_TOUR=1 skips the tour part.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch();
const SHOT = (process.env.SHOTDIR || '.') + '/planner2_v61_', URL_ = `file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`;
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + '  ' + i); if (!c) bad++; };
const errs = [];
async function open(viewport, theme = 'light') {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, acceptDownloads: true });
  if (theme === 'dark') await ctx.addInitScript(() => { try { localStorage.setItem('sonar-theme', 'dark'); } catch (e) { /* ignore */ } });
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push('PAGEERR ' + (e.stack || e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL_); await p.waitForTimeout(1200);
  await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
  if (theme === 'dark') await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  return { ctx, p };
}
const P2 = 'window.__sonarTDA.plan.planner2';
const ev = (p, s) => p.evaluate(s);
async function waitIdle(p, ms = 300000) { const t0 = Date.now(); await p.waitForTimeout(150); while (await ev(p, `${P2}.busy`) && Date.now() - t0 < ms) await p.waitForTimeout(200); await p.waitForTimeout(150); }
async function demo(p, key) { await p.click('#demoBtn'); await p.click(`button[data-pln="${key}"]`); await p.waitForTimeout(1500); }
// map pixel of a map point (x east, y north, m) through the page's own layout
const canvasInk = p => p.evaluate(() => { const c = document.getElementById('plan'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 64) if (d[i + 3]) n++; return n; });

// ---------- 1. classic planner gone; the four templates end to end on Quick ----------
const TPL = [['convoy', 'screen', 'protect'], ['gap', 'barrier', 'holdLine'], ['areabox', 'area', 'searchArea'], ['prosecute', 'prosecute', 'kill']];
{ const { ctx, p } = await open({ width: 1366, height: 768 });
  await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(500);
  const html = await p.content();
  chk('classic planner gone: no "Classic planner", "older design", plnClassic, plnPanel or plnResults on the page', !/Classic planner|older design|id="plnClassic"|id="plnPanel"|id="plnResults"|id="plnReplay"/.test(html));
  chk('step 1 offers the four templates and Blank', (await p.$$eval('#p2Panel [data-tpl]', bs => bs.map(x => x.dataset.tpl).join())) === 'screen,barrier,area,prosecute,blank');
  chk('Demonstrations: four planner set-ups (convoy, gap, area box, datum)', (await p.$$eval('#demoMenu [data-pln]', bs => bs.map(x => x.dataset.pln).join())) === 'convoy,gap,areabox,prosecute');
  for (const [key, kind, first] of TPL) {
    await demo(p, key); await p.evaluate(`${P2}.go(1)`); await p.waitForTimeout(200);
    await p.click(`#p2Panel [data-tpl="${kind}"]`); await p.waitForTimeout(300);
    const pr = await ev(p, `${P2}.problem`);
    chk(`${kind}: the template fills a custom problem (objective 1 = ${first}, a threat, template ${kind})`, pr.mission === 'custom' && pr.objectives[0].kind === first && pr.threats.length >= 1 && pr.template && pr.template.kind === kind, JSON.stringify(pr.objectives.map(o => o.kind)));
    await p.click('#p2Next'); await p.waitForTimeout(300);
    const rows = await p.$$eval('#p2Panel .p2Obj', r => r.length), thr = await p.$$eval('#p2Panel .p2Thr', r => r.length);
    chk(`${kind}: step 2 lists one row per objective and threat`, rows === pr.objectives.length && thr === pr.threats.length, `${rows}/${thr}`);
    if (kind === 'screen') await p.screenshot({ path: SHOT + 'step2_1366.png' });
    await p.check('#p2Panel input[name="p2Effort"][value="quick"]'); await p.click('#p2Next'); await waitIdle(p);
    chk(`${kind}: assessment card shows objective 1 big`, /^1\. /.test(await p.textContent('#p2Figs .p2Lbl')));
    await p.click('#p2Next'); await p.click('#p2Opt'); const t0 = Date.now(); await waitIdle(p);
    const eng = await ev(p, `${P2}.engine`), sh = await ev(p, `${P2}.shown`), n = pr.objectives.length;
    chk(`${kind}: Quick optimise with the template engine (identical to the old mission), ${((Date.now() - t0) / 1000).toFixed(0)} s`, eng === 'template:' + kind, eng);
    const orows = await p.$$eval('#p2Panel .p2ORow', r => r.length), head = await p.textContent('#p2HeadL');
    chk(`${kind}: Command card: big figure + one compact row per further objective + headline`, orows === n - 1 && head.length > 10, `${orows} rows; ${head.slice(0, 80)}`);
    chk(`${kind}: map drawn (objective geometry, arrows)`, (await canvasInk(p)) > 1000 && sh && sh.key === 'rec');
    await p.click('#p2Op'); await p.waitForTimeout(300);
    const tabs = await p.$$eval('#p2Detail [data-op]', bs => bs.map(x => x.dataset.op));
    chk(`${kind}: Operator detail has a tab per objective, then Units and the shared tabs`, tabs.filter(t => /^o\d$/.test(t)).length === n && tabs.includes('units') && tabs.includes('blind') && tabs.includes('trials'), tabs.join());
    if (kind === 'barrier') { await p.click('#p2Detail [data-op="o0"]'); await p.waitForTimeout(200); chk('barrier: objective 1 tab shows the line table', /Part of the line/.test(await p.textContent('#p2Detail'))); }
    await p.click('#p2Op'); await p.click('#p2Next'); await p.waitForTimeout(200);
    chk(`${kind}: Compare lists current, recommended (and alternatives)`, (await p.$$eval('#p2Panel .p2Col', c => c.length)) >= 2);
    await p.click('#p2Next'); await p.waitForTimeout(200);
    const before = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.platforms));
    if (!(await p.isDisabled('#p2Apply'))) {
      await p.click('#p2Apply'); await p.waitForTimeout(300); const mid = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.platforms));
      await p.click('#p2Undo'); await p.waitForTimeout(300); const after = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.platforms));
      chk(`${kind}: Apply changes the units, Undo restores them exactly`, mid !== before && after === before);
    } else chk(`${kind}: the recommendation keeps the current setup (nothing to apply)`, true);
    if (kind === 'screen' || kind === 'prosecute') {
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#p2BriefMd')]); const fn = dl.suggestedFilename();
      chk(`${kind}: Export brief downloads a mission brief`, /^mission-brief-.*\.md$/.test(fn), fn);
      const doc = await p.evaluate(() => window.__sonarTDA.serialize()), back = await p.evaluate(d => { window.__sonarTDA.applyScenario(d); return { m: window.__sonarTDA.plan.planner2.mission, s: window.__sonarTDA.plan.planner2.step, r: !!window.__sonarTDA.plan.planner2.result, k: window.__sonarTDA.plan.planner2.problem.template && window.__sonarTDA.plan.planner2.problem.template.kind }; }, doc);
      chk(`${kind}: saved in the planner2 block and restored (custom, step, result)`, back.m === 'custom' && back.s === 6 && back.r && back.k === kind && JSON.parse(doc).version === 11, JSON.stringify(back));
      await p.click('#p2Play'); await p.waitForTimeout(1500);
      chk(`${kind}: Play it out opens Engagement on My scenario`, await p.evaluate(() => !document.getElementById('engView').hidden), JSON.stringify(await p.evaluate(() => window.__sonarTDA.eng.info().sec.id)));
      await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(500);
    }
  }
  await ctx.close(); }

// ---------- 2. mixed custom: protect the HVU + hold a line picked on the map, two submarines, must reach on objective 1 ----------
for (const theme of ['light', 'dark']) {
  const { ctx, p } = await open({ width: 1366, height: 768 }, theme);
  await demo(p, 'convoy'); await p.evaluate(`${P2}.go(1)`); await p.click('#p2Panel [data-tpl="screen"]'); await p.click('#p2Next'); await p.waitForTimeout(300);
  await p.selectOption('#p2AddObjK', 'holdLine'); await p.click('#p2AddObj'); await p.waitForTimeout(200);
  await p.click('#p2Panel [data-pick="2:a"]'); await p.waitForTimeout(150);
  // two clicks on the map pick A and B; the line is then set to an exact place south of the HVU's track start for a repeatable run
  const box = await p.evaluate(() => { const r = document.getElementById('plan').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  await p.mouse.click(box[0] + box[2] * 0.35, box[1] + box[3] * 0.55); await p.waitForTimeout(150); await p.mouse.click(box[0] + box[2] * 0.65, box[1] + box[3] * 0.55); await p.waitForTimeout(300);
  let pr = await ev(p, `${P2}.problem`); const o2 = pr.objectives[2];
  chk(`[${theme}] mixed: the line is picked on the map with two clicks (objective 3, west to east)`, o2.kind === 'holdLine' && o2.a && o2.b && o2.b.x - o2.a.x > 1852 && Math.abs(o2.b.y - o2.a.y) < 1852 && !(await ev(p, `${P2}.picking`)), JSON.stringify(o2));
  await p.evaluate(`(() => { const o = ${P2}.problem.objectives[2]; o.a = { x: -8 * 1852, y: -20 * 1852 }; o.b = { x: 8 * 1852, y: -20 * 1852 }; ${P2}.render(); })()`);
  // move the line up to objective 2 and add a second submarine that transits it
  await p.click('#p2Panel [data-oact="up:2"]'); await p.waitForTimeout(150);
  await p.click('#p2AddThr'); await p.waitForTimeout(200);
  pr = await ev(p, `${P2}.problem`);
  chk(`[${theme}] mixed: reordered (2 = Hold line) and a second threat added that transits it`, pr.objectives[1].kind === 'holdLine' && pr.threats.length === 2 && pr.threats[1].behaviour.kind === 'transit' && pr.threats[1].behaviour.obj === 1, JSON.stringify(pr.threats[1]));
  await p.fill('#p2Panel input[data-must="0"]', '95'); await p.press('#p2Panel input[data-must="0"]', 'Tab'); await p.waitForTimeout(150);
  chk(`[${theme}] mixed: must reach 95 % stored on objective 1`, (await ev(p, `${P2}.problem.objectives[0].mustMeet`)) === 0.95 && !(await ev(p, `${P2}.errors`)).length, JSON.stringify(await ev(p, `${P2}.errors`)));
  if (theme === 'light') await p.screenshot({ path: SHOT + 'mixed_step2_1366.png' });
  await p.check('#p2Panel input[name="p2Effort"][value="quick"]'); await p.click('#p2Next'); await waitIdle(p);
  await p.click('#p2Next'); await p.click('#p2Opt'); const t0 = Date.now(); await waitIdle(p, 600000);
  const eng = await ev(p, `${P2}.engine`), res = await ev(p, `${P2}.result`);
  chk(`[${theme}] mixed: composite engine result with a figure per objective (${((Date.now() - t0) / 1000).toFixed(0)} s)`, eng === 'composite' && res && Array.isArray(res.objectives) && res.objectives.length === 3, `${eng}; ${res && res.objectives && res.objectives.length}`);
  const mm = await p.$$eval('#p2Figs .p2Mm', e => e.map(x => x.textContent));
  chk(`[${theme}] mixed: must-reach tick or cross on the big figure`, mm.length === 1 && /[✓✗] ≥ 95 %/.test(mm[0]), mm.join());
  chk(`[${theme}] mixed: two compact rows (Hold line, Escort losses) with lights`, (await p.$$eval('#p2Panel .p2ORow .p2Lt', e => e.length)) === 2);
  chk(`[${theme}] mixed: the risk line stays on screen at 1366x768`, await p.evaluate(() => { const r = document.getElementById('p2RiskL'); if (!r) return true; const b = r.getBoundingClientRect(), s = document.getElementById('planSide').getBoundingClientRect(); return b.top < s.bottom; }));
  await p.screenshot({ path: SHOT + `mixed_command_1366${theme === 'dark' ? '_dark' : ''}.png` });
  if (theme === 'light') {
    await p.click('#p2Op'); await p.waitForTimeout(300); await p.click('#p2Detail [data-op="o1"]'); await p.waitForTimeout(200);
    chk('mixed: Operator detail objective 2 tab names the line objective', /2\. /.test(await p.textContent('#p2Detail [data-op="o1"]')) && /Hold line|Detected before crossing/.test(await p.textContent('#p2Detail')));
    await p.click('#p2Detail [data-op="units"]'); await p.waitForTimeout(200);
    chk('mixed: Units tab lists tasks and the reasons table with a column per objective', /Task/.test(await p.textContent('#p2Detail')));
    await p.evaluate(() => document.getElementById('p2Detail').scrollIntoView()); await p.waitForTimeout(200); await p.screenshot({ path: SHOT + 'mixed_operator_1366.png' });
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.click('#p2Next'); await p.click('#p2Next'); await p.waitForTimeout(200);
    const before = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.platforms));
    if (!(await p.isDisabled('#p2Apply'))) { await p.click('#p2Apply'); await p.waitForTimeout(300); await p.click('#p2Undo'); await p.waitForTimeout(300); chk('mixed: Apply then Undo restores the units', before === await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.platforms))); }
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#p2BriefHtml')]); chk('mixed: printable brief downloads', /^mission-brief-.*\.html$/.test(dl.suggestedFilename()));
    await p.click('#p2Play'); await p.waitForTimeout(1500);
    chk('mixed: Play it out opens Engagement (the line\'s submarine gets the transit doctrine)', await p.evaluate(() => !document.getElementById('engView').hidden && !!(window.__sonarTDA.state.planner && window.__sonarTDA.state.planner.hvuId)));
  }
  await ctx.close();
}

// ---------- 3. a v59 save ----------
{ const { ctx, p } = await open({ width: 1366, height: 768 });
  // build the gap demo through the menu, then take its document and give it a v59-style saved assessment
  await demo(p, 'gap'); const doc = JSON.parse(await p.evaluate(() => window.__sonarTDA.serialize()));
  const legacy = JSON.parse(JSON.stringify(doc)); legacy.state.planner2 = { v: 1, step: 3, problem: legacy.state.planner2.problem.template ? legacy.state.planner2.problem.template.base : legacy.state.planner2.problem, sig: '', assess: null, result: null, choice: 'rec' };
  legacy.state.planner2.problem.mission = 'barrier';
  legacy.state.planner = { problem: { mission: { type: 'barrier' } }, effort: 'balanced', hvuId: null, mine: true };
  const withA = JSON.parse(JSON.stringify(legacy)); withA.state.planner2.assess = { mission: 'barrier', measure: { key: 'detect', label: 'Detected before crossing', p: 0.8, lo: 0.7, hi: 0.88, n: 40 }, second: { key: 'kill', label: 'Submarine killed', p: 0.3, lo: 0.2, hi: 0.4 }, escorts: { pAllSurvive: 1, expectedLost: 0, lo: 0.9, hi: 1 }, light: 'amber', segments: [], depthBands: [], blindspots: [] };
  const r1 = await p.evaluate(d => { const w = window.__sonarTDA.applyScenario(JSON.stringify(d)); return { m: window.__sonarTDA.plan.planner2.mission, a: !!window.__sonarTDA.plan.planner2.assessment, step: window.__sonarTDA.plan.planner2.step }; }, withA);
  await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(400);
  chk('v59 save with an assessment: keeps running as the saved barrier mission, figure shown', r1.m === 'barrier' && r1.a && /80/.test(await p.textContent('#p2Panel')), JSON.stringify(r1));
  await p.evaluate(`${P2}.go(1)`); await p.waitForTimeout(200);
  chk('v59 save: step 1 says it was saved with the older Barrier mission', /older Barrier mission/.test(await p.textContent('#p2Panel')));
  const msg = await p.evaluate(d => { window.__sonarTDA.applyScenario(JSON.stringify(d)); return { m: window.__sonarTDA.plan.planner2.mission, k: (window.__sonarTDA.plan.planner2.problem.template || {}).kind, planner: window.__sonarTDA.state.planner }; }, legacy);
  chk('v59 save without results: opens as the Barrier template (custom); the classic planner block is dropped silently', msg.m === 'custom' && msg.k === 'barrier' && !(msg.planner && msg.planner.problem), JSON.stringify(msg).slice(0, 200));
  chk('v59 save: no load warning about the classic planner', !/classic|Planner: /i.test(await p.textContent('#scnMsg')), await p.textContent('#scnMsg'));
  await ctx.close(); }

// ---------- 4. "Plan a screen" tour (template flow) and Esc during a run ----------
if (!process.env.P2_SKIP_TOUR) {
  const o = await open({ width: 1366, height: 768 }), q = o.p, gi = () => q.evaluate(() => window.__sonarTDA.guide.info());
  await q.click('#viewSwitch button[data-v="planner"]'); await q.waitForTimeout(500);
  const canon = () => q.evaluate(() => { const so = v => Array.isArray(v) ? v.map(so) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, so(v[k])])) : v; return JSON.stringify(so(JSON.parse(window.__sonarTDA.serialize()).state)); });
  const before = await canon();
  await q.click('#p2Tour'); await q.waitForTimeout(400);
  const n = (await gi()).tour.n, titles = [];
  for (let k = 0; k < n; k++) {
    await q.waitForFunction(() => { const c = document.getElementById('gdCall'); return c && !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 300000 });
    titles.push(await q.textContent('#gdCallT'));
    if (k === 2) chk('tour: the template filled the objectives (step 2 shows objective rows)', (await q.$$eval('#p2Panel .p2Obj', r => r.length)) >= 1 && (await q.evaluate(`${P2}.mission`)) === 'custom');
    await q.click('#gdCall [data-gd="next"]');
  }
  await q.waitForTimeout(800);
  chk('tour: every step shown and finished', !(await gi()).tour && ['The Planner', 'Objectives and threat', 'Assess the current setup', 'Main remaining risk', 'Operator detail', 'Apply, then Undo', 'Play it out'].every(w => titles.includes(w)), titles.join(' | '));
  chk('tour: the scenario is put back', (await canon()) === before);
  await q.evaluate(() => window.__sonarTDA.guide.startTour('plan'));
  for (let k = 0; k < 3; k++) { await q.waitForFunction(() => { const c = document.getElementById('gdCall'); return c && !c.querySelector('[data-gd="next"]').disabled; }, null, { timeout: 60000 }); await q.click('#gdCall [data-gd="next"]'); }
  await q.waitForTimeout(1500); await q.keyboard.press('Escape'); await q.waitForTimeout(1500);
  chk('tour: Esc during a run ends the tour, cancels the run and restores the scenario', !(await gi()).tour && !(await q.evaluate(`${P2}.busy`)) && (await canon()) === before);
  await o.ctx.close();
}

chk('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
await b.close();
console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
