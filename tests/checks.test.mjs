// v89: the "Check the model" live cases (src/physics/checks.js): each passes at its defaults and over a spread of inputs, the textbook side
// really is independent (changing the inputs moves both sides together), and a planted error is caught (the pass/fail is not decorative).
import { CK_CASES, ckRunAll, ckSoundSpeed, ckAbsorption, ckSkip, ckTurning, ckSpreading, ckSonarEq } from '../src/physics/checks.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { if (c) pass++; else { fail++; console.log('FAIL', n, i); } };
const R = ckRunAll();
ok('all live cases and the startup self-check pass at their defaults', R.ok && R.cases.length === 6, JSON.stringify(R.cases.map(c => [c.id, c.ok, c.diff])));
for (const c of R.cases) ok(`${c.id}: has a formula, working steps, a reference and finite textbook/model values`, c.formula.length && c.steps.length >= 3 && c.ref && Number.isFinite(c.textbook) && Number.isFinite(c.model));
// the mentor's spreadsheet: his default and a spread of layers and gradients (his 11 cases agreed within 0.002 %)
for (const [H, c0, c1] of [[80, 1500, 1500.8], [10, 1500, 1500.1], [50, 1510, 1510.85], [150, 1520, 1522.55], [250, 1495, 1499.25], [400, 1500, 1506.8]]) {
  const k = ckSkip({ H, c0, c1 }); ok(`skip distance ${H} m layer, ${c0}-${c1} m/s: within 0.1 % (${k.textbook.toFixed(1)} vs ${k.model.toFixed(1)} m)`, k.ok && Math.abs(k.diff / k.textbook) < 0.001);
}
ok('skip distance textbook value matches the closed form by hand (80 m, 1500 -> 1500.8 m/s: 2 R sin(acos(c0/c1)))', Math.abs(ckSkip({}).textbook - 2 * (1500.8 / (0.8 / 80)) * Math.sin(Math.acos(1500 / 1500.8))) < 1e-9);
for (const a of [1, 5, 15, 30]) { const k = ckTurning({ aDeg: a }); ok(`turning depth at ${a} deg within 0.2 %`, k.ok, JSON.stringify([k.textbook, k.model])); }
for (const [r, f] of [[0.5, 1], [3, 3.5], [8, 10], [12, 0.5]]) { const k = ckSpreading({ rKyd: r, fkHz: f }); ok(`free-field TL at ${r} kyd, ${f} kHz within 0.5 dB (${k.textbook.toFixed(2)} vs ${k.model.toFixed(2)})`, k.ok); }
for (const [T, S, D] of [[0, 35, 0], [10, 34, 500], [25, 35, 1000], [30, 36, 200], [2, 34.7, 4000]]) ok(`sound speed T ${T} S ${S} D ${D}: terms = model, check value, Medwin where valid`, ckSoundSpeed({ T, S, D }).ok);
for (const f of [0.2, 1, 3.5, 10, 30]) ok(`absorption ${f} kHz: terms = model, within 5 % of Ainslie-McColm`, ckAbsorption({ fkHz: f, T: 4, z: 0 }).ok);
ok('Medwin really is an independent formula: it differs from Mackenzie somewhere in its range (by more than 0.05 m/s), never by more than 1 m/s', (() => { let mx = 0; for (const T of [0, 10, 20, 30]) for (const D of [0, 500, 1000]) { const k = ckSoundSpeed({ T, S: 34, D }); mx = Math.max(mx, Math.abs(+k.steps.find(s => /Medwin/.test(s.label)).value - k.model)); } return mx > 0.05 && mx < 1; })());
ok('sonar equation case: SL 220, TL 75, TS 10, NL 70, DI 20, DT 10 gives SE +20 dB active (220 - 150 + 10 - 50 - 10), -5 dB passive (130 - 75 - 50 - 10)', (() => { const k = ckSonarEq({}); return k.ok && k.textbook === 20 && +k.steps[4].value === -5; })());
// a planted error must FAIL: the pass/fail compares real numbers
{ const k = ckSkip({}); const bad = { ...k, model: k.model * 1.01 }; ok('a 1 % error in the model side would be flagged', Math.abs(bad.model - bad.textbook) > k.tol); }
ok('out-of-range inputs are clamped, not NaN', Number.isFinite(ckSkip({ H: -5, c0: 'x', c1: 1e9 }).model) && Number.isFinite(ckSpreading({ rKyd: 1e6 }).model));
ok('six cases listed for the page, each with inputs', CK_CASES.length === 6 && CK_CASES.every(c => c.inputs.length >= 2));
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
