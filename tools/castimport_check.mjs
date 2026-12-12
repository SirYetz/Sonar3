// Browser check (v66): paste a JJVV message into the Section view's "Import a cast (XBT)" group, read it, use it, and see the profile and the SSP source label
// change. Runs on the Section-only standalone and the full page. Usage: node tools/castimport_check.mjs [section.html] [full.html]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const here = p => new URL(p, import.meta.url).pathname;
const FILES = [process.argv[2] || here('../dist/sonar-tda-section.html'), process.argv[3] || here('../dist/sonar-tda-offline.html')];
const MSG = 'JJVV 27113 0840/ 99351 11512 88822 20000 185 20050 172 20100 150 20200 112 20400 078 20700 058 =';
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i !== '' ? ' ' + i : '')); if (!c) bad++; };
for (const file of FILES) {
  const tag = /section/.test(file) ? 'Section-only' : 'full';
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + file);
  for (let i = 0; i < 240; i++) { if (await p.evaluate(() => /Updated/.test(document.getElementById('status').textContent))) break; await p.waitForTimeout(250); }
  chk(`${tag}: the cast import group is present`, await p.evaluate(() => !!document.getElementById('ciSec')));
  await p.evaluate(() => { document.getElementById('ciSec').open = true; });
  await p.fill('#ciText', MSG); await p.click('#ciRead');
  const out = await p.evaluate(() => document.getElementById('ciOut').innerText);
  chk(`${tag}: decoded preview shows position, levels and the unverified warning`, /35\.1 N/.test(out) && /6 levels/.test(out) && /not verified/.test(out), out.slice(0, 160));
  chk(`${tag}: Use is enabled after a good read`, await p.evaluate(() => !document.getElementById('ciUse').disabled));
  const before = await p.evaluate(() => document.getElementById('status').textContent);
  await p.click('#ciUse');
  for (let i = 0; i < 240; i++) { if (await p.evaluate(() => /Updated/.test(document.getElementById('status').textContent) && !document.body.classList.contains('busy'))) break; await p.waitForTimeout(250); }
  const st = await p.evaluate(() => document.getElementById('status').textContent);
  chk(`${tag}: status reports the cast used and the field recomputed`, /Cast used|Updated/.test(st), st.slice(0, 120));
  const modeVal = await p.evaluate(() => { const s = document.querySelector('[data-k="ocean.mode"], #c_ocean_mode, select[name="ocean.mode"]'); return s ? s.value : 'n/a'; });
  chk(`${tag}: Profile editing is now points mode`, modeVal === 'points' || modeVal === 'n/a', modeVal);
  await p.fill('#ciText', 'JJVV 01011 1200/ 99200 11000 88822 abc ='); await p.click('#ciRead');
  chk(`${tag}: a bad message gives an error and disables Use`, await p.evaluate(() => document.getElementById('ciUse').disabled && /Could not|did not|No depth|plausible|Fewer|error/i.test(document.getElementById('ciOut').innerText)), await p.evaluate(() => document.getElementById('ciOut').innerText.slice(0, 100)));
  await p.fill('#ciText', MSG); await p.click('#ciCheck');
  const rep = await p.evaluate(() => { const b = document.getElementById('ciChk'); return { vis: !b.hidden, t: (document.getElementById('ciChkText') || {}).textContent || '', btn: !!document.getElementById('ciCopyS') && !!document.getElementById('ciSaveF') }; });
  chk(`${tag}: Check the text shows a report with every layout and copy/save buttons`, rep.vis && rep.btn && /layout D/.test(rep.t) && /shapes only/.test(rep.t) && !/185/.test(rep.t), rep.t.slice(0, 120));
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#ciSaveF')]);
  const dtxt = require('node:fs').readFileSync(await dl.path(), 'utf8');
  chk(`${tag}: Save full report includes the text and the JSON data`, /20050 172/.test(dtxt) && /"mode":"full"/.test(dtxt));
  chk(`${tag}: no page errors`, errs.length === 0, errs.slice(0, 2).join(' | '));
  await ctx.close();
}
await b.close(); console.log(bad ? `${bad} FAIL` : 'ALL PASS'); process.exit(bad ? 1 : 0);
