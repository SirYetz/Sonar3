// Browser check: torpedoes on the plan view. Launch from own ship toward a stationary red contact, step the clock, expect run-out, search, acquisition and a hit; remove; reset clears.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1366, height: 800 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3500);
await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms[0], c = S.platforms[1]; o.x = 0; o.y = 0; o.speed = 0; c.x = 5 * 1852; c.y = 0; c.speed = 0; c.z = 150; c.kind = 'submarine'; c.side = 'red'; });   /* a submarine at the Target depth: before v9 the old contact slot was forced to that depth (150 m) whatever the check set */
await p.click('#planTabs button[data-t="wpn"]');
chk('weapons tab lists a launcher', (await p.locator('#wpLauncher option').count()) >= 1);
await p.click('#wpToTgt'); const brg = +(await p.inputValue('#wpBrg')); chk('bearing to contact is east (090)', Math.abs(brg - 90) < 2, 'brg ' + brg);
await p.click('#wpLaunch'); await p.waitForFunction(() => /[1-9]\d* curves? built/.test(document.getElementById('wpSkrInfo').textContent) && !/building/.test(document.getElementById('wpSkrInfo').textContent), null, { timeout: 60000 }); const skr = await p.textContent('#wpSkrInfo');
chk('acoustic seeker curve built with a 50 % range', /50 % range [0-9.]+ kyd/.test(skr), skr);
chk('curve is for a plausible range (0.1 to 8 kyd)', (() => { const m = skr.match(/50 % range ([0-9.]+)/); return m && +m[1] > 0.05 && +m[1] <= 8.8; })());
chk('torpedo listed after launch', /t1/.test(await p.textContent('#wpList')));
chk('state holds one torpedo', (await p.evaluate(() => window.__sonarTDA.state._torps.length)) === 1);
for (let i = 0; i < 14; i++) { await p.click('#clkStep'); await p.waitForTimeout(250); const s = await p.evaluate(() => window.__sonarTDA.state._torps[0].status); if (s === 'hit' || s === 'expired') break; }
const f = await p.evaluate(() => { const q = window.__sonarTDA.state._torps[0]; return { s: q.status, ev: window.__sonarTDA.state._wpnEvents.map(e => e.ev), t: window.__sonarTDA.state._clock.t, tr: window.__sonarTDA.state._torpTrail[q.id].length }; });
chk('torpedo reached the stationary contact', f.s === 'hit', JSON.stringify(f));
chk('events show run-out then acquisition then hit', f.ev.some(e => /run-out complete/.test(e)) && f.ev.some(e => /acquired/.test(e)) && f.ev.some(e => /hit/.test(e)), f.ev.join(' | '));
chk('trail recorded', f.tr > 5, 'points ' + f.tr);
chk('clock bar shows the latest event', /hit/.test(await p.textContent('#clkEvents')));
await p.screenshot({ path: '/tmp/claude-0/torp_hit.png' });
await p.click('#wpClear'); chk('remove clears torpedoes', (await p.evaluate(() => window.__sonarTDA.state._torps.length)) === 0);
await p.click('#wpLaunch'); await p.click('#clkReset'); chk('reset clears torpedoes and events', (await p.evaluate(() => window.__sonarTDA.state._torps.length + window.__sonarTDA.state._wpnEvents.length)) === 0);
for (let i = 0; i < 9; i++) await p.click('#wpLaunch'); chk('cap of 8 simultaneous torpedoes', (await p.evaluate(() => window.__sonarTDA.state._torps.length)) === 8);
await p.selectOption('#wpSeek', 'simple'); chk('simple mode is reported', /simple range curve/i.test(await p.textContent('#wpSkrInfo'))); await p.selectOption('#wpSeek', 'acoustic');
// ---- editable seeker settings
await p.click('#wpClear'); await p.fill('#skSL', '170'); await p.dispatchEvent('#skSL', 'change'); await p.fill('#skBH', '900'); await p.dispatchEvent('#skBH', 'change');
chk('out-of-range seeker values are clamped on entry', (await p.inputValue('#skBH')) === '180', await p.inputValue('#skBH'));
await p.fill('#skBH', '60'); await p.dispatchEvent('#skBH', 'change'); await p.click('#wpLaunch');
/* curves for the earlier (200 dB) launches may still finish after it: wait for the 170 dB curve to be the latest one (the contact now keeps the depth the check gave it) */
await p.waitForFunction(() => /[1-9]\d* curves? built/.test(document.getElementById('wpSkrInfo').textContent) && !/building/.test(document.getElementById('wpSkrInfo').textContent) && /170 dB\)/.test(document.getElementById('wpSkrInfo').textContent), null, { timeout: 60000 }).catch(() => {});
const sk2 = await p.textContent('#wpSkrInfo'), r2 = +(sk2.match(/50 % range ([0-9.]+)/) || [])[1];
chk('a weaker seeker (170 dB) has a shorter 50 % range than the 200 dB default (3.4 kyd)', r2 > 0 && r2 < 3.4, sk2);
chk('the launched torpedo carries the edited seeker', (await p.evaluate(() => window.__sonarTDA.state._torps[0].seeker.SL)) === 170);
await p.click('#skReset'); chk('Defaults button restores 200 dB', (await p.inputValue('#skSL')) === '200');
// ---- countermeasures and evasion
await p.click('#clkReset'); await p.selectOption('#planLayer', 'none');
await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms[0], c = S.platforms[1]; o.x = 0; o.y = 0; o.speed = 0; c.x = 5 * 1852; c.y = 0; c.speed = 0; c.z = 0; c.kind = 'surface'; c.side = 'red'; });
await p.selectOption('#wpLauncher', 'tgt1'); await p.click('#cmDeploy'); chk('decoy listed after deployment', /d1/.test(await p.textContent('#wpList')), await p.textContent('#wpList'));
chk('state holds one decoy at the contact', (await p.evaluate(() => { const S = window.__sonarTDA.state; return S._decoys.length === 1 && S._decoys[0].x === S.platforms[1].x; })));
await p.evaluate(() => { window.__sonarTDA.state.platforms[1].y = 3000; });
await p.selectOption('#wpLauncher', await p.evaluate(() => window.__sonarTDA.state.platforms[0].id)); await p.fill('#wpBrg', '90'); await p.dispatchEvent('#wpBrg', 'change'); await p.click('#wpLaunch');
await p.waitForFunction(() => !/building/.test(document.getElementById('wpSkrInfo').textContent) && /[2-9] curves/.test(document.getElementById('wpSkrInfo').textContent), null, { timeout: 90000 });
for (let i = 0; i < 14; i++) { await p.click('#clkStep'); await p.waitForTimeout(250); const s = await p.evaluate(() => window.__sonarTDA.state._torps[0].status); if (s === 'hit' || s === 'expired') break; }
const f2 = await p.evaluate(() => ({ s: window.__sonarTDA.state._torps[0].status, ev: window.__sonarTDA.state._wpnEvents.map(e => e.ev) }));
chk('torpedo is drawn to the decoy (acquired d1) and never hits the contact; it ends spent (detonated on the decoy, or gave up after losing it)', f2.s === 'expired' && f2.ev.some(e => /acquired d1/.test(e)) && !f2.ev.some(e => /^hit/.test(e)) && f2.ev.some(e => /detonated on decoy d1|gave up/.test(e)), JSON.stringify(f2));
await p.screenshot({ path: '/tmp/claude-0/torp_decoy.png' });
await p.click('#clkReset'); chk('reset clears decoys', (await p.evaluate(() => window.__sonarTDA.state._decoys.length)) === 0);
await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms[0], c = S.platforms[1]; o.x = 0; o.y = 0; o.speed = 0; c.x = 5 * 1852; c.y = 0; c.speed = 0; c.z = 0; c.kind = 'surface'; c.side = 'red'; c.course = 90; delete c.cls; delete c.order; delete o.cls; delete o.order; });   /* instant-response platforms: this check is about the evasion logic, not ship dynamics */
await p.check('#wpEvade'); await p.selectOption('#wpLauncher', await p.evaluate(() => window.__sonarTDA.state.platforms[0].id)); await p.fill('#wpBrg', '90'); await p.dispatchEvent('#wpBrg', 'change'); await p.click('#wpLaunch');
await p.waitForFunction(() => /[1-9]\d* curves? built/.test(document.getElementById('wpSkrInfo').textContent) && !/building/.test(document.getElementById('wpSkrInfo').textContent), null, { timeout: 60000 });
for (let i = 0; i < 14; i++) { await p.click('#clkStep'); await p.waitForTimeout(250); if (await p.evaluate(() => window.__sonarTDA.state._wpnEvents.some(e => /evading/.test(e.ev)))) break; }
const ev2 = await p.evaluate(() => ({ ev: window.__sonarTDA.state._wpnEvents.map(e => e.ev), sp: window.__sonarTDA.state.platforms[1].speed, kn: window.__sonarTDA.state.platforms[1].speed / (1852 / 3600) }));
chk('with evasion on the homed-on contact turns away and runs at 25 kn', ev2.ev.some(e => /evading t1/.test(e)) && Math.abs(ev2.kn - 25) < 0.5, JSON.stringify(ev2));
await p.check('#wpAutoDecoy'); for (let i = 0; i < 6; i++) { await p.click('#clkStep'); await p.waitForTimeout(200); if (await p.evaluate(() => window.__sonarTDA.state._decoys.length)) break; }
chk('automatic decoy dropped when the torpedo is close (or the torpedo is already spent)', (await p.evaluate(() => window.__sonarTDA.state._decoys.length > 0 || ['hit', 'expired'].includes(window.__sonarTDA.state._torps[0].status))));
chk('no errors', !errs.length, errs.join('|').slice(0, 200)); await b.close(); process.exit(bad ? 1 : 0);
