// Browser check: plan-view layout at laptop and phone sizes. Map must be visible without scrolling, side panel tabs must work, no horizontal page scroll.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const url = `file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`;
for (const [name, w, h] of [['laptop', 1366, 768], ['desktop', 1920, 1080], ['phone', 390, 800]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } }); const errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url); await p.waitForTimeout(2000);
  await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
  await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3500);
  const m = await p.evaluate(() => { const r = document.getElementById('plan').getBoundingClientRect(), t = document.getElementById('clkPlay').getBoundingClientRect(), s = document.getElementById('planSide').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, w: r.width, clockTop: t.top, sideLeft: s.left, mapLeft: r.left, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; });
  chk(name + ' map has real size', m.h >= 300 && m.w >= 300, JSON.stringify({ h: m.h, w: m.w }));
  const wide = name !== 'phone';
  if (wide) { chk(name + ': map fits above the fold', m.bottom <= h + 2, 'bottom ' + Math.round(m.bottom)); chk(name + ': side panel beside map', m.sideLeft > m.mapLeft + m.w - 5);
    const rows = await p.evaluate(() => ['planBar', 'planClock', 'viewSwitch', 'roleSensor'].map(id => { const e = document.getElementById(id); return e ? Math.round(e.getBoundingClientRect().height) : -1; }));
    chk(name + ': toolbar, clock bar and the view tabs each fit on one line', rows[0] <= 46 && rows[1] <= 46 && rows[2] <= 46, rows.join()); }
  else chk('phone: side panel below map', m.sideLeft <= m.mapLeft + 5);
  chk(name + ': no horizontal scroll', m.sw <= m.cw + 1, m.sw + ' vs ' + m.cw);
  const vis = id => p.evaluate(i => { const e = document.getElementById(i); return !!e && e.offsetParent !== null; }, id);
  chk(name + ': platform tab shows editor', await vis('pfList'));
  await p.click('#planTabs button[data-t="buoy"]'); chk(name + ': buoy tab shows field controls, hides editor', (await vis('bfLay')) && !(await vis('pfList')));
  await p.click('#planTabs button[data-t="wpn"]'); chk(name + ': weapons tab present', (await p.locator('.tabpanel[data-t="wpn"]').isVisible()));
  await p.selectOption('#planLayer', 'cover'); await p.waitForTimeout(500);
  chk(name + ': choosing coverage overlay opens the coverage tab', await vis('cvMode'));
  await p.selectOption('#planLayer', 'pd1'); await p.waitForTimeout(300);
  await p.click('#planTabs button[data-t="plat"]'); await p.click('#clkStep'); await p.waitForTimeout(800);
  chk(name + ': clock still works', /T\+00:01/.test(await p.textContent('#clkTime')));
  await p.screenshot({ path: `/tmp/claude-0/layout_${name}.png` });
  // Planner tab: the same map with its own toolbar and panel
  await p.click('#viewSwitch button[data-v="planner"]'); await p.waitForTimeout(800);
  const q = await p.evaluate(() => { const r = document.getElementById('plan').getBoundingClientRect(), s = document.getElementById('planSide').getBoundingClientRect(), bar = document.getElementById('planBar').getBoundingClientRect(); return { bottom: r.bottom, w: r.width, h: r.height, mapLeft: r.left, sideLeft: s.left, bar: bar.height, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, run: !!document.getElementById('p2Panel') && document.getElementById('p2Panel').offsetParent !== null && !document.getElementById('plnPanel'), tabs: document.getElementById('planTabs').offsetParent !== null, clock: document.getElementById('planClock').offsetParent !== null, cov: document.getElementById('planLayer').offsetParent !== null }; });
  chk(name + ': Planner shows the map, the planner panel, no scenario tabs, clock or coverage select', q.h >= 300 && q.run && !q.tabs && !q.clock && !q.cov, JSON.stringify(q));
  chk(name + ': Planner has no horizontal scroll' + (wide ? ', map above the fold, panel beside it, toolbar on one line' : ''), q.sw <= q.cw + 1 && (!wide || (q.bottom <= h + 2 && q.sideLeft > q.mapLeft + q.w - 5 && q.bar <= 46)), JSON.stringify(q));
  await p.screenshot({ path: `/tmp/claude-0/layout_${name}_planner.png` });
  chk(name + ': no errors', !errs.length, errs.join('|').slice(0, 200)); await p.close();
}
await b.close(); process.exit(bad ? 1 : 0);
