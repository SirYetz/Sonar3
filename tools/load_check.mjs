// Smoke test: the built single file must load with no script errors and expose the app. (A syntax error in the bundle makes every other browser check crash
// before it can print FAIL, so a count of FAIL lines alone is NOT a pass: use this, and require the expected number of PASS lines.)
import { createRequire } from 'node:module';
let pw; try { pw = createRequire('/usr/lib/node_modules/')('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const b = await pw.chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); const p = await b.newPage(); const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
await p.goto(`file://${process.argv[2] || new URL('../dist/sonar-tda-offline.html', import.meta.url).pathname}`); await p.waitForTimeout(2500);
const hook = await p.evaluate(() => !!(window.__sonarTDA && window.__sonarTDA.state && window.__sonarTDA.plan));
console.log((hook ? 'PASS' : 'FAIL') + ' app hook present'); console.log((errs.length ? 'FAIL' : 'PASS') + ' no load errors ' + errs.join(' | ')); await b.close(); process.exit(hook && !errs.length ? 0 : 1);
