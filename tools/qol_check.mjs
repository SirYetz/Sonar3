// Browser check: quality-of-life changes. Hover shows sound speed; the Larger button enlarges the side chart; the sound speed plot labels surface, max and min; depth sliders reach 6000 m.
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); const errs = [];
p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2500);
// 3: labels on the sound speed plot
const L = await p.evaluate(() => (window.__sonarTDA.layout || {}).labels || null);
chk('sound speed plot reports surface, max and min labels', !!L && L.some(q => q.kinds.includes('surface')) && L.some(q => q.kinds.includes('max')) && L.some(q => q.kinds.includes('min')), JSON.stringify(L));
if (L) { const sf = L.find(q => q.kinds.includes('surface')), mx = L.find(q => q.kinds.includes('max')), mn = L.find(q => q.kinds.includes('min')); chk('surface depth 0 and max >= surface >= min', sf.z === 0 && mx.c >= sf.c - 1e-9 && mn.c <= sf.c + 1e-9 && mx.c > mn.c, `${mx.c} ${sf.c} ${mn.c}`); chk('min is the sound channel axis, deeper than the surface', mn.z > 0, 'z ' + mn.z); }
await p.screenshot({ path: '/tmp/claude-0/qol_profiles.png' });
// 2: larger
const size = () => p.evaluate(() => { const r = document.getElementById('ssp').getBoundingClientRect(); return { w: r.width, h: r.height, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }; });
const s0 = await size(); await p.click('#sspBig'); await p.waitForTimeout(800); const s1 = await size();
chk('Larger makes the side chart wider and taller', s1.w > s0.w * 1.8 && s1.h > s0.h * 1.2, JSON.stringify([s0, s1]));
chk('Larger: button pressed and no horizontal page scroll', (await p.getAttribute('#sspBig', 'aria-pressed')) === 'true' && s1.sw <= s1.cw + 1);
const L2 = await p.evaluate(() => (window.__sonarTDA.layout || {}).labels || null); chk('labels still drawn when enlarged', !!L2 && L2.length >= 2);
await p.screenshot({ path: '/tmp/claude-0/qol_big.png' });
await p.click('#sspBig'); await p.waitForTimeout(600); const s2 = await size(); chk('Larger toggles back', Math.abs(s2.w - s0.w) < 5 && Math.abs(s2.h - s0.h) < 5, JSON.stringify(s2));
// 1: hover on the section plot
await p.click('#viewSwitch button[data-v="section"]').catch(() => {}); await p.waitForTimeout(500);
await p.click('#rtabs button[data-s="rangedepth"]').catch(() => {});
await p.waitForFunction(() => document.getElementById('hover') && document.getElementById('hover').textContent.length > 0, null, { timeout: 60000 }); await p.waitForTimeout(3000);
const mb = await p.locator('#main').boundingBox(); await p.mouse.move(mb.x + mb.width * 0.5, mb.y + mb.height * 0.5); await p.waitForTimeout(300);
const hv = await p.textContent('#hover'); chk('hover shows sound speed with the other readouts', /c 1[3-6]\d\d\.\d m\/s/.test(hv) && /TL/.test(hv) && /PD 1-way/.test(hv) && /2-way/.test(hv) && /m ·/.test(hv), hv);
await p.evaluate(() => document.querySelectorAll('details:not(#secExport)').forEach(d => { d.open = true; })   /* v67: the Export menu (a details) would cover the plot it probes */);
const rowOf = l => p.locator('.row', { has: p.locator('label', { hasText: l }) }).first();
const setNum = async (l, v) => { const inp = (await rowOf(l)).locator('input[type=number]'); await inp.fill(String(v)); await inp.dispatchEvent('change'); await p.waitForTimeout(300); };
const rng = l => p.evaluate(t => { const r = [...document.querySelectorAll('.row')].find(x => { const a = x.querySelector('label'); return a && a.textContent.trim() === t && x.querySelector('input[type=range]'); }); return r ? +r.querySelector('input[type=range]').max : null; }, l);
await setNum('Plot depth limit', 100); await p.waitForTimeout(2500);
const mb2 = await p.locator('#main').boundingBox(); let hv2 = '', c2 = NaN, z2 = NaN; /* the page may have scrolled since mb was measured: probe down from the top of the plot area until the readout starts */
for (let dy = 2; dy < 60 && !(z2 >= 0); dy += 2) { await p.mouse.move(mb2.x + mb2.width * 0.5, mb2.y + dy); await p.waitForTimeout(120); hv2 = await p.textContent('#hover'); c2 = +(hv2.match(/c (\d+\.\d)/) || [])[1]; z2 = +(hv2.match(/· (\d+) m ·/) || [])[1]; }

chk('hover just under the surface matches the surface sound speed label (within 3 m/s)', z2 < 10 && Math.abs(c2 - L.find(q => q.kinds.includes('surface')).c) < 3, hv2 + ' vs ' + L.find(q => q.kinds.includes('surface')).c);
await setNum('Plot depth limit', 6000);
// 4: depth sliders
chk('water depth slider reaches 6000', (await rng('Water depth (deep end / base)')) === 6000);
await setNum('Water depth (deep end / base)', 6000); await p.waitForTimeout(500);
chk('sonar and target depth sliders follow a 6000 m seabed (to 5999)', (await rng('Sonar depth')) === 5999 && (await rng('Target depth')) === 5999, (await rng('Sonar depth')) + ' ' + (await rng('Target depth')));
await (await rowOf('Terrain')).locator('select').selectOption('slope'); await p.waitForTimeout(500);
chk('shallow-end depth slider reaches 6000', (await rng('Shallow-end depth')) === 6000, String(await rng('Shallow-end depth')));
const feat = await p.evaluate(() => { const S = window.__sonarTDA.state; return S.ocean.features.map(f => f.enabled); });
await p.evaluate(() => { const S = window.__sonarTDA.state; S.ocean.features[0].enabled = true; S.ocean.features[1].enabled = true; S.ocean.features[2].enabled = true; });
await p.click('#viewSwitch button[data-v="scenario"]'); await p.click('#viewSwitch button[data-v="section"]'); await p.waitForTimeout(800);
const fr = await p.evaluate(() => [...document.querySelectorAll('.row')].filter(x => { const a = x.querySelector('label'); return a && a.textContent.trim() === 'depth' && x.querySelector('input[type=range]'); }).map(x => +x.querySelector('input[type=range]').max));
chk('ocean feature depth sliders reach 6000', fr.length >= 1 && fr.every(v => v === 6000), JSON.stringify(fr) + ' enabled ' + JSON.stringify(feat));
await b.close(); process.exit(bad ? 1 : 0);
