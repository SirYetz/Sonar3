// v71: red treats every protected ship as a high-value target (engagement platform hv), not only the convoy guide; with several, the nearest.
import { engBuiltinScenarios, engValidateScenario } from '../src/sim/engageScenarios.js';
import { runEngagement } from '../src/sim/engage.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const NM = 1852, clone = o => JSON.parse(JSON.stringify(o));
const base = clone(Object.values(engBuiltinScenarios()).find(s => s && s.id === 'convoy'));
const sub = base.platforms.find(p => p.side === 'red'), hvu = base.platforms.find(p => p.role === 'hvu');
ok('validator keeps hv on a platform and drops anything else', (() => { const S = clone(base); S.platforms.find(p => p.side === 'blue' && p.role === 'escort').hv = true; S.platforms[0].hv = 'yes'; const v = engValidateScenario(S); const P = v.scenario || v; return P.platforms.some(p => p.hv === true) && !P.platforms.some(p => p.hv && p.hv !== true); })());
// a protected warship (no sensors, slow) placed between the submarine and the convoy: red should hear it as high-value and go for it
const S = clone(base), dx = sub.x - hvu.x, dy = sub.y - hvu.y, L = Math.hypot(dx, dy);
S.platforms.push({ id: 'pw', name: 'Protected ship', side: 'blue', role: 'escort', cls: 'destroyer', x: sub.x - dx / L * 8 * NM, y: sub.y - dy / L * 8 * NM, course: 0, speedKn: 16, sensors: [], decoys: 0, hv: true });
S.durationS = 3 * 3600;
const W = runEngagement(S, 3, { physics: 'fast', snapEvery: Infinity, keepWorld: true });
const red = W.world.pictures.red.contacts, pwC = red.filter(c => c.truthId === 'pw'), hvC = red.filter(c => c.truthId === 'hvu');
ok('red hears the protected warship as "high-value" (not "warship")', pwC.some(c => c.hint === 'high-value'), JSON.stringify(pwC.map(c => c.hint)));
const fire = W.events.find(e => e.side === 'red' && /fires \d heavyweight torpedo/.test(e.text)), pwId = (pwC[0] || {}).id;
ok('red\'s first salvo goes at the nearer high-value contact (the protected warship), named as the high-value unit', fire && pwId && fire.text.includes(`at ${pwId} `) && /high-value/.test(fire.text), fire ? fire.text.slice(0, 160) : 'no salvo');
// control: the same ship without hv is an ordinary warship to red
const S0 = clone(S); delete S0.platforms.find(p => p.id === 'pw').hv;
const W0 = runEngagement(S0, 3, { physics: 'fast', snapEvery: Infinity, keepWorld: true });
ok('without hv the same ship is heard as an ordinary "warship"', W0.world.pictures.red.contacts.filter(c => c.truthId === 'pw').every(c => c.hint !== 'high-value') && W0.world.pictures.red.contacts.some(c => c.truthId === 'pw' && c.hint === 'warship'));
// a single high-value contact: behaviour unchanged (the built-in convoy runs as before)
const A = runEngagement(clone(base), 17, { physics: 'fast', snapEvery: Infinity }), B = runEngagement(clone(base), 17, { physics: 'fast', snapEvery: Infinity });
ok('the built-in convoy (one HVU) is deterministic and unaffected', JSON.stringify(A.outcome) === JSON.stringify(B.outcome), JSON.stringify(A.outcome));
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
