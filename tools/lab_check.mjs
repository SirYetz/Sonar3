// Browser check: the lab. Live launches are recorded as a script; the script is replayed headless over several seeds; repeatable; evasion rules change the summary; saving and loading restores the setup.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1366, height: 800 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2000);
await p.evaluate(() => { const S = window.__sonarTDA.state; S.view.quality = 'draft'; S.view.planN = 36; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.waitForTimeout(3000);
await p.evaluate(() => { const S = window.__sonarTDA.state, o = S.platforms[0], c = S.platforms[1]; o.x = 0; o.y = 0; o.speed = 0; c.x = 5 * 1852; c.y = 0; c.speed = 10 * 1852 / 3600; c.course = 90; c.z = 0; c.kind = 'surface'; c.side = 'red'; });
await p.click('#planTabs button[data-t="wpn"]');
const txt = async () => (await p.textContent('#labOut')) || '';
await p.click('#labRun'); chk('empty script is refused with a hint', /Nothing to run/.test(await txt()), await txt());
await p.click('#wpToTgt'); await p.click('#wpLaunch');
chk('launch is recorded in the script', /1 recorded action/.test(await p.textContent('#labScript')), await p.textContent('#labScript'));
await p.fill('#labSeeds', '5'); await p.dispatchEvent('#labSeeds', 'change');
const summary = async () => { await p.waitForFunction(() => /\d+ runs/.test(document.getElementById('labOut').textContent), null, { timeout: 240000 }); return ((await p.textContent('#labOut')).split('Seed 1:')[0]).trim(); };
await p.click('#labRun'); const s1 = await summary();
chk('5 runs summarised with a hit rate', /^5 runs/.test(s1) && /hit \d+ %/.test(s1), s1);
chk('acoustic seeker used', /acoustic seeker/.test(s1));
await p.waitForFunction(() => !document.getElementById('labRun').disabled, null, { timeout: 5000 });
await p.evaluate(() => { document.getElementById('labOut').textContent = ''; });
await p.click('#labRun'); const s2 = await summary();
chk('running the same script again gives the identical summary', s1 === s2, s1 + ' || ' + s2);
// evasion changes the setup and the description
await p.check('#wpEvade'); await p.selectOption('#wpEvRule', 'zigzag'); await p.check('#wpAutoDecoy'); await p.evaluate(() => { document.getElementById('labOut').textContent = ''; });
await p.click('#labRun'); const s3 = await summary();
chk('summary names the evasion rule and decoy use', /zig-zag evasion at 25 kn with automatic decoy/.test(s3), s3);
chk('lab state follows the controls', await p.evaluate(() => { const L = window.__sonarTDA.state.lab; return L.evasion.name === 'zigzag' && L.evasion.auto === true && L.seeds === 5 && L.script.length === 1; }));
chk('the live run was not disturbed: the live clock is still at T+0 and no live torpedo moved', await p.evaluate(() => window.__sonarTDA.state._clock.t === 0 && window.__sonarTDA.state._torps[0].travelled === 0));
// ---- sweep
const swText = () => p.evaluate(() => document.getElementById('swOut').textContent);
await p.uncheck('#wpEvade'); await p.selectOption('#swParam', 'evasion.kn'); await p.click('#swRun'); chk('sweeping an evasion setting with evasion off is refused with a reason', /switched off/.test(await swText()), await swText());
await p.check('#wpEvade'); await p.selectOption('#wpEvRule', 'turn'); await p.uncheck('#wpAutoDecoy');
await p.selectOption('#swParam', 'evasion.kn'); chk('choosing a parameter fills sensible from/to values and unit', (await p.inputValue('#swFrom')) === '5' && (await p.inputValue('#swTo')) === '40' && /kn/.test(await p.textContent('#swUnit')));
await p.fill('#swFrom', '10'); await p.fill('#swTo', '40'); await p.fill('#swSteps', '3'); await p.fill('#labSeeds', '4'); await p.dispatchEvent('#labSeeds', 'change');
const swRows = async () => { await p.waitForFunction(() => document.querySelectorAll('#swOut table.swt tr').length > 1, null, { timeout: 280000 }); return p.evaluate(() => [...document.querySelectorAll('#swOut table.swt tr')].slice(1).map(r => [...r.cells].map(c => c.textContent.trim()).join('|'))); };
await p.click('#swRun'); const r1 = await swRows();
chk('sweep gives one row per value (10, 25, 40 kn)', r1.length === 3 && r1[0].startsWith('10|') && r1[1].startsWith('25|') && r1[2].startsWith('40|'), r1.join(' // '));
chk('sweep names the best row and warns about noise', /Lowest hit rate at \d+ kn/.test(await p.textContent('#swOut')) && /within the noise/.test(await p.textContent('#swOut')));
chk('exactly one row is highlighted as best', (await p.locator('#swOut tr.swbest').count()) === 1);
await p.evaluate(() => { document.getElementById('swOut').textContent = ''; }); await p.click('#swRun'); const r2 = await swRows(); chk('repeating the sweep gives identical rows', JSON.stringify(r1) === JSON.stringify(r2), r1.join(' // ') + ' || ' + r2.join(' // '));
await p.fill('#swSteps', '9'); await p.fill('#labSeeds', '200'); await p.dispatchEvent('#labSeeds', 'change'); await p.evaluate(() => { document.getElementById('swOut').textContent = ''; }); await p.click('#swRun'); chk('a sweep over the run budget is refused', /limit is 1000/.test(await swText()), await swText());
await p.fill('#labSeeds', '5'); await p.dispatchEvent('#labSeeds', 'change');
// save / load
const saved = await p.evaluate(() => JSON.stringify(window.__sonarTDA.state.lab));
await p.click('#labClear'); chk('Clear script empties the script', await p.evaluate(() => window.__sonarTDA.state.lab.script.length === 0) && /No actions/.test(await p.textContent('#labScript')));
const doc = JSON.stringify({ format: 'sonar-tda-scenario', version: 5, name: 'labtest', state: { lab: { ...JSON.parse(saved), seeds: 7, evasion: { name: 'turn', kn: 30, offDeg: 60, legSec: 60, auto: false }, script: [{ t: 0, kind: 'torp', from: 'own', bearing: 90, pattern: 'snake' }, { t: 30, kind: 'decoy', from: 'tgt1', TS: 35, life: 300 }] } } });
chk('applyScenario accepts the file', await p.evaluate(t => window.__sonarTDA.applyScenario(t), doc));
await p.waitForTimeout(500);
chk('loading restores seeds, rule, speed, offset and script into the controls', (await p.inputValue('#labSeeds')) === '7' && (await p.inputValue('#wpEvRule')) === 'turn' && (await p.inputValue('#wpEvadeKn')) === '30' && (await p.inputValue('#wpEvOff')) === '60' && (await p.isChecked('#wpEvade')) && !(await p.isChecked('#wpAutoDecoy')) && /2 recorded actions/.test(await p.textContent('#labScript')), await p.textContent('#labScript'));
await p.screenshot({ path: '/tmp/claude-0/lab.png' });
chk('no errors', !errs.length, errs.join('|').slice(0, 300)); await b.close(); process.exit(bad ? 1 : 0);
