// Browser check (v70): Engagement sensor attribution (detection lines, "↳ sensor" labels, contact card "Detected by", one-click Section view
// from the detecting sensor) and branches (fork a paused run, give branch B an order, switch, compare over seeds, saved with the scenario).
// Usage: node tools/branch_check.mjs
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o);
const url = 'file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname;
const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
const info = () => p.evaluate(() => window.__sonarTDA.eng.info());
const waitSim = async () => { for (let k = 0; k < 6000; k++) { const i = await info(); if (i.simDone) return i; await p.waitForTimeout(100); } return info(); };
await p.goto(url); await p.waitForTimeout(1500);
await p.click('#demoBtn'); await p.click('#demoMenu [data-eng="convoy"]'); await waitSim();
await p.selectOption('#engPhys', 'fast'); let I = await waitSim();
chk('convoy demo simulated (fast acoustics for this check)', I.simDone && I.outcome, J(I.outcome));

// ---- sensor attribution ----
const pick = await p.evaluate(() => { const E = window.__sonarTDA.eng; for (let t = 600; t < 14000; t += 60) { const f = E.frame(t); if (!f) break; const c = f.blue.find(c => c.state === 'held' && Array.isArray(c.feeds) && c.feeds.some(fd => t - fd.t <= 300)); if (c) return { t: f.t, id: c.id, feeds: c.feeds.filter(fd => f.t - fd.t <= 300).map(fd => ({ ...fd })) }; } return null; });
chk('a held contact names the sensors reporting it (platform, sensor, mode)', pick && pick.feeds.length >= 1 && pick.feeds.every(fd => fd.name && fd.plat && fd.mode), J(pick && pick.feeds[0]));
await p.evaluate(t => window.__sonarTDA.eng.seek(t), pick.t); await p.waitForTimeout(400);
const shotA = await p.locator('#engMap').screenshot();
await p.uncheck('#engDetLines'); await p.waitForTimeout(300); const shotB = await p.locator('#engMap').screenshot(); await p.check('#engDetLines'); await p.waitForTimeout(300);
chk('"Detection lines" draws something on the map (the picture changes when it is switched off)', Buffer.compare(shotA, shotB) !== 0);
const px = await p.evaluate(id => window.__sonarTDA.eng.pxOf(id), pick.id);
await p.mouse.click(px.x, px.y, { button: 'right' }); await p.waitForTimeout(300);
const ms = await p.evaluate(() => window.__sonarTDA.eng.menuState());
chk('right-click on the contact: one-click "Section view from <sensor> (detecting)"', ms && /Section view from .* \(detecting\)/.test(ms.html), ms ? ms.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) : 'no menu');
await p.click('#engMenu [data-a="secDet"]'); await p.waitForTimeout(1500);
const sec = await p.evaluate(() => ({ tab: document.body.dataset.tab || '', sensorId: window.__sonarTDA.state.sensorId, eng: !document.getElementById('engView').hidden }));
chk('…opens the Section view (the Engagement is left for it)', !sec.eng, J(sec));
// back to the engagement
await p.evaluate(t => { const A = window.__sonarTDA; if (A.showEngagement) A.showEngagement(); }, 0);
await p.click('[data-tab="engage"], #tabEngage, button[data-view="engage"]').catch(() => {});
await p.waitForTimeout(800);

// ---- branches ----
await p.evaluate(() => window.__sonarTDA.eng.show()); await waitSim();
await p.evaluate(() => window.__sonarTDA.eng.seek(3000)); await p.waitForTimeout(300);
const fe = await p.evaluate(() => window.__sonarTDA.eng.forkHere()); I = await waitSim();
let br = await p.evaluate(() => window.__sonarTDA.eng.branches());
chk('fork at T+00:50: branch B is active, forked at 3000 s, A kept', fe === '' && br.active === 'B' && br.list.length === 2 && br.list[1].forkT === 3000, J(br));
const ao = await p.evaluate(() => window.__sonarTDA.eng.addOrder({ t: 3000, unitId: 'esc1', kind: 'course', course: 180, speedKn: 20 })); I = await waitSim();
br = await p.evaluate(() => window.__sonarTDA.eng.branches());
const fB = await p.evaluate(() => { const f = window.__sonarTDA.eng.frame(4800); return f.platforms.find(q => q.id === 'esc1'); });
chk('branch B takes an order; only B holds it', !ao && br.list.find(q => q.id === 'B').orders.length === 1 && br.list.find(q => q.id === 'A').orders.length === 0, J(ao));
await p.evaluate(() => window.__sonarTDA.eng.showBranch('A')); I = await waitSim();
const fA = await p.evaluate(() => { const f = window.__sonarTDA.eng.frame(4800); return f.platforms.find(q => q.id === 'esc1'); }), f0A = await p.evaluate(() => window.__sonarTDA.eng.frame(2900).platforms.find(q => q.id === 'esc1'));
await p.evaluate(() => window.__sonarTDA.eng.showBranch('B')); await waitSim();
const f0B = await p.evaluate(() => window.__sonarTDA.eng.frame(2900).platforms.find(q => q.id === 'esc1'));
chk('switching branches: same up to the fork, Escort 1 elsewhere after it', J(f0A) === J(f0B) && Math.hypot(fA.x - fB.x, fA.y - fB.y) > 2000, `${Math.round(Math.hypot(fA.x - fB.x, fA.y - fB.y))} m apart at T+01:20`);
const tbl = await p.evaluate(() => [...document.querySelectorAll('#engBr tbody tr')].map(r => r.innerText.replace(/\s+/g, ' ')));
chk('the Branches table lists A and B with their outcomes', tbl.length === 2 && tbl.every(t => /win|draw|time|sunk|killed|survived/i.test(t)), J(tbl));
await p.evaluate(() => window.__sonarTDA.eng.compareBranches());
for (let k = 0; k < 3000 && await p.evaluate(() => window.__sonarTDA.eng.branchBusy()); k++) await p.waitForTimeout(200);
const bb = await p.evaluate(() => window.__sonarTDA.eng.branchBatch());
const cols = await p.evaluate(() => document.querySelector('#engBr').innerText);
chk('Compare runs 20 seeds per branch (fast acoustics) and shows win rates', Object.values(bb).length === 2 && Object.values(bb).every(s => s.n === 20) && /%/.test(cols), J(bb).slice(0, 200));
// (saving branches with the scenario is checked in tests/engbranch.test.mjs)
chk('no page errors', !errs.length, errs.join(' | '));
await b.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
