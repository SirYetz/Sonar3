// Browser check (v93): Scenario > Units Load block. A warship shows LWT and decoys with the class default as placeholders; typing sets the unit's
// load; Add a helicopter adds one based on that ship with Based on / Ready after; the scenario file keeps it all; Use class default clears.
// Usage: node tools/loadout_check.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? ' ' + i : '')); if (!c) bad++; };
const ctx = await b.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true }), p = await ctx.newPage(), errs = [];
p.on('pageerror', e => errs.push(String(e.stack || e).slice(0, 300)));
await p.goto('file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname); await p.waitForTimeout(2500);
await p.evaluate(() => { const s = document.getElementById('splash'); if (s) s.remove(); });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(1000);
await p.click('#planTabs button[data-t="units"]').catch(() => {}); await p.waitForTimeout(300);
// a blue surface unit: make sure the selected one is a blue warship
const idx = await p.evaluate(() => { const L = document.getElementById('pfList'); for (const o of L.options) { L.value = o.value; L.dispatchEvent(new Event('change')); if (document.getElementById('pfKind').value === 'surface' && document.getElementById('pfSide').value === 'blue') return o.value; } return null; });
chk('a blue ship is in the default scenario', idx !== null);
await p.waitForTimeout(300);
const s1 = await p.evaluate(() => ({ vis: !document.getElementById('planLoads').hidden, keys: [...document.querySelectorAll('#plGrid input')].map(i => i.dataset.load + '=' + i.placeholder), def: document.getElementById('plDefault').textContent, ship: !document.getElementById('plShipRow').hidden }));
chk('Load block: LWT and decoys with the class default as placeholders, and the ship row', s1.vis && s1.keys.length === 2 && /^lwt=\d/.test(s1.keys[0]) && /class default/.test(s1.def) && s1.ship, JSON.stringify(s1));
await p.fill('#plGrid input[data-load="lwt"]', '3'); await p.fill('#plGrid input[data-load="decoys"]', '7'); await p.waitForTimeout(150);
const shipName = await p.evaluate(() => document.getElementById('pfName').value);
await p.click('#plAddHelo'); await p.waitForTimeout(400);
const s2 = await p.evaluate(() => ({ kind: document.getElementById('pfKind').value, home: document.getElementById('plHome').value, homeText: document.getElementById('plHome').selectedOptions[0].text, heloRow: !document.getElementById('plHeloRow').hidden, keys: [...document.querySelectorAll('#plGrid input')].map(i => i.dataset.load) }));
chk('Add a helicopter: a helicopter based on the ship, with buoys, endurance and Ready after', s2.kind === 'helicopter' && s2.homeText === shipName && s2.heloRow && s2.keys.includes('buoyP') && s2.keys.includes('enduranceH'), JSON.stringify(s2));
await p.fill('#plReady', '15'); await p.fill('#plGrid input[data-load="buoyP"]', '24'); await p.waitForTimeout(150);
await p.click('#fileMenu summary'); await p.waitForTimeout(200);
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#scnDl')]);
const doc = JSON.parse(readFileSync(await dl.path(), 'utf8')), H = doc.state.platforms.find(q => q.kind === 'helicopter' && q.home), S = H && doc.state.platforms.find(q => q.id === H.home);
chk('the scenario file holds the ship load and the helicopter basing and load', S && S.loadout && S.loadout.lwt === 3 && S.loadout.decoys === 7 && H.readyMin === 15 && H.loadout.buoyP === 24, JSON.stringify({ S: S && S.loadout, H }));
// back to the ship: its row lists the helicopter; Use class default clears
await p.evaluate(id => { const L = document.getElementById('pfList'); L.value = id; L.dispatchEvent(new Event('change')); }, idx); await p.waitForTimeout(300);
chk('the ship lists the helicopter based on it', await p.evaluate(() => /ready 15 min/.test(document.getElementById('plHelos').textContent)));
await p.click('#plReset'); await p.waitForTimeout(200);
chk('Use class default empties the fields', await p.evaluate(() => [...document.querySelectorAll('#plGrid input')].every(i => i.value === '') && document.getElementById('plReset').hidden));
chk('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
await b.close(); console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
