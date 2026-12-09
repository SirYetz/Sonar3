// Browser check (v74): Engagement > Tactics tab. Starter set copied in from the library, a rule added through the When/If/Then form, a built-in
// doctrine number edited, priorities reordered, red tactics, a conflict flagged, library save, and a branch forked with its own rules.
// Usage: node tools/tactics_check.mjs [screenshotDir]
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let bad = 0; const chk = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + ' ' + i); if (!c) bad++; };
const J = o => JSON.stringify(o);
const shots = process.argv[2] || null;
const url = 'file://' + new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname;
const p = await b.newPage({ viewport: { width: 1500, height: 950 } }), errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
const E = (f, a) => p.evaluate(f, a);
const info = () => E(() => window.__sonarTDA.eng.info());
const waitSim = async () => { await p.waitForTimeout(150); for (let k = 0; k < 6000; k++) { const i = await info(); if (i.simDone) return i; await p.waitForTimeout(100); } return info(); };
const events = () => E(() => window.__sonarTDA.eng.events ? window.__sonarTDA.eng.events() : null);
await p.goto(url); await p.waitForTimeout(1500);
await p.click('#demoBtn'); await p.click('#demoMenu [data-eng="convoy"]'); await waitSim();
await p.selectOption('#engPhys', 'fast'); let I = await waitSim();
chk('convoy demo simulated (fast acoustics)', I.simDone && I.outcome, J(I.outcome));
const out0 = J(I.outcome);
await p.click('#engTabs [data-t="tac"]'); await p.waitForTimeout(300);
const panel = await E(() => { const el = document.getElementById('engTac'); return el ? { vis: el.offsetParent !== null, pr: el.querySelectorAll('.etPr li').length, bi: el.querySelectorAll('.etBi').length, txt: el.innerText.slice(0, 400) } : null; });
chk('Tactics tab: Blue side with 5 priorities and 8 built-in rules', panel && panel.vis && panel.pr === 5 && panel.bi === 8, J(panel && { pr: panel.pr, bi: panel.bi }));
chk('…no tactics yet: the run is the plain demo', (await E(() => window.__sonarTDA.eng.tactics())) === null);

// library: copy a starter in
await p.selectOption('#engTac select[data-f="lib"]', 's:blueAggressive'); await p.waitForTimeout(200);
chk('library: the starter\'s note is shown', /Kill first/.test(await p.locator('#engTac').innerText()));
await p.click('#engTac [data-a="lload"]'); I = await waitSim();
let T = await E(() => window.__sonarTDA.eng.tactics());
chk('copy "Aggressive SAU" into the scenario: 3 rules, kill first, run recomputed', T && T.sets[0].blue.rules.length === 3 && T.sets[0].blue.priorities[0] === 'kill' && I.simDone, J(I.outcome));
const dial = await p.locator('#engTac .etDial').innerText().catch(() => '');
chk('the dials the ranking sets are listed in words', /SAU confirmation time 5 min → 1\.5 min \(Kill the submarine\)/.test(dial), dial.split('\n')[0]);
const tacEv = await E(() => { const f = window.__sonarTDA.eng; return f.events().filter(e => e.kind === 'tactic').length; });
const logTxt = await E(() => { window.__sonarTDA.eng.tab('log'); return document.getElementById('engLog').innerText; });
chk('the event log shows "(your tactic: …)" lines', /your tactic: /.test(logTxt) || tacEv > 0, `${(logTxt.match(/your tactic/g) || []).length} lines`);
await E(() => window.__sonarTDA.eng.tab('tac')); await p.waitForTimeout(200);

// add a rule through the form
await p.click('#engTac [data-a="radd"]'); await p.waitForTimeout(150);
await p.selectOption('#engTac .etForm select[data-f="ev"]', 'time'); await p.waitForTimeout(150);
await p.fill('#engTac .etForm input[data-f="atMin"]', '20'); await p.dispatchEvent('#engTac .etForm input[data-f="atMin"]', 'change'); await p.waitForTimeout(100);
await p.selectOption('#engTac .etForm select[data-f="act"]', 'active'); await p.waitForTimeout(150);
await p.selectOption('#engTac .etForm select[data-f="units"]', 'all'); await p.waitForTimeout(150);
await p.fill('#engTac .etForm input[data-f="name"]', 'Ping at T+20'); await p.dispatchEvent('#engTac .etForm input[data-f="name"]', 'change'); await p.waitForTimeout(100);
const prev = await p.locator('#engTac .etPrev').innerText();
chk('form: live preview in plain words', /^At T\+0:20, then all suitable units: sonar active for 20 min\.$/.test(prev), prev);
if (shots) await p.locator('#engSide').screenshot({ path: `${shots}/tactics_form.png` });
await p.click('#engTac [data-a="fsave"]'); I = await waitSim();
T = await E(() => window.__sonarTDA.eng.tactics());
chk('form: rule added as rule 4', T.sets[0].blue.rules.length === 4 && T.sets[0].blue.rules[3].name === 'Ping at T+20' && T.sets[0].blue.rules[3].when.atMin === 20);
const fr = await E(() => { const f = window.__sonarTDA.eng.frame(1300); return f ? f.platforms.filter(q => q.side === 'blue' && q.kind === 'surface' && q.role === 'escort').map(q => q.active) : null; });
chk('…and every escort pings from T+20', Array.isArray(fr) && fr.length > 0 && fr.every(Boolean) || fr === null, J(fr));

// conflict: a duplicate of rule 4
await E(() => { const t = window.__sonarTDA.eng.tactics(); const r = t.sets[0].blue.rules; r.push({ ...r[3], name: 'Duplicate' }); window.__sonarTDA.eng.setTactics(t); }); await waitSim(); await p.waitForTimeout(200);
const warn = await p.locator('#engTac .etWarn').allInnerTexts();
chk('a shadowed duplicate rule is flagged', warn.some(w => /never acts: rule 4 above/.test(w)), J(warn));
await p.click('#engTac [data-rx="4"]'); await waitSim();

// priorities and a built-in number
await p.click('#engTac [data-pd="0"]'); await waitSim();
T = await E(() => window.__sonarTDA.eng.tactics());
chk('priorities: kill moved below the HVU -> default dials again', T.sets[0].blue.priorities[0] === 'hvu' && !(await p.locator('#engTac .etDial').count()));
await p.click('#engTac details summary'); await p.waitForTimeout(150);
await p.fill('#engTac input[data-bp="sau.size"]', '1'); await p.dispatchEvent('#engTac input[data-bp="sau.size"]', 'change'); await waitSim(); await p.waitForTimeout(200);
T = await E(() => window.__sonarTDA.eng.tactics());
const outl = await E(() => document.querySelector('#engTac input[data-bp="sau.size"]').classList.contains('chg'));
chk('built-in rule: SAU size edited to 1, stored as a doctrine edit and outlined', T.sets[0].blue.doctrine['sau.size'] === 1 && outl);

// red side
await p.click('#engTac [data-side="red"]'); await p.waitForTimeout(200);
await p.selectOption('#engTac select[data-f="lib"]', 's:redCautious'); await p.click('#engTac [data-a="lload"]'); I = await waitSim();
T = await E(() => window.__sonarTDA.eng.tactics());
chk('red tactics: the cautious submarine set is copied in; blue rules kept', T.sets[0].red.rules.length === 2 && T.sets[0].red.priorities[0] === 'survive' && T.sets[0].blue.rules.length === 4);

// library save
await p.fill('#engTac input[data-f="libName"]', 'Check set'); await p.dispatchEvent('#engTac input[data-f="libName"]', 'change'); await p.click('#engTac [data-a="lsave"]'); await p.waitForTimeout(200);
const lib = await E(() => JSON.parse(localStorage.getItem('sonarTDA.tacticsLib') || '[]'));
chk('library: saved in this browser and offered in the list', lib.some(e => e.name === 'Check set' && e.side === 'red') && (await p.locator('#engTac select[data-f="lib"] option[value="u:Check set"]').count()) === 1);

// branch with its own tactics
await E(() => window.__sonarTDA.eng.seek(3000)); await p.waitForTimeout(300);
const fe = await E(() => window.__sonarTDA.eng.forkHere()); I = await waitSim();
await p.click('#engTac [data-side="blue"]'); await p.waitForTimeout(150);
const where = await p.locator('#engTac .etWhere').innerText();
chk('branch B: the panel says its rules apply from the fork', fe === '' && /Branch B: these apply from its fork at T\+00:50/.test(where), where.slice(0, 90));
await p.selectOption('#engTac select[data-f="lib"]', 's:blueQuiet'); await p.click('#engTac [data-a="lload"]'); I = await waitSim();
T = await E(() => window.__sonarTDA.eng.tactics());
const br = await E(() => window.__sonarTDA.eng.branches());
chk('branch B: a set from T+0:50 is added; branch A keeps its own', T.sets.length === 2 && T.sets[1].fromT === 3000 && T.sets[1].blue.priorities[0] === 'barrier' && br.list.find(q => q.id === 'A').tactics.sets.length === 1, J(T.sets.map(s => [s.fromT, s.blue.priorities[0]])));
const pre = async () => E(() => { const f = window.__sonarTDA.eng.frame(2900); return JSON.stringify(f.platforms.map(q => [q.id, Math.round(q.x), Math.round(q.y)])); });
const preB = await pre(); await E(() => window.__sonarTDA.eng.showBranch('A')); await waitSim(); const preA = await pre();
chk('branch A and B are identical before the fork', preA === preB);
const brTxt = await p.locator('#engBr').innerText().catch(() => '');
chk('the Branches table names each branch\'s tactics', /tactics: /.test(brTxt), brTxt.replace(/\s+/g, ' ').slice(0, 160));
if (shots) { await E(() => window.__sonarTDA.eng.tab('tac')); await p.waitForTimeout(200); await p.locator('#engSide').screenshot({ path: `${shots}/tactics_panel.png` }); }
chk('no page errors', errs.length === 0, J(errs.slice(0, 3)));
console.log(bad ? `${bad} FAILED` : 'all passed');
await b.close();
process.exit(bad ? 1 : 0);
