// v74: user tactics and objective priorities (sim/engageTactics.js) and the Tactics tab's pure helpers (ui/engtactics.js).
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { engValidateScenario, engBuiltinScenarios, ENG_BLUE_DOCTRINE } from '../src/sim/engageScenarios.js';
import { etValidate, etDials, etStrengths, etSideDoctrine, etConflicts, etDescribe, etCleanRule, etDialWords, ET_STARTERS, ET_BUILTIN, ET_EVENTS, ET_ACTIONS, etEmptySide } from '../src/sim/engageTactics.js';
import { etuEdit, etuClean, etuSideAt, etuSetAt, etuLibPut, etuLibClean, etuLibFile, etuLibParse, etuSummary } from '../src/ui/engtactics.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
import { ebClean, ebFork, ebKey } from '../src/ui/engbranch.js';

let pass = 0, fail = 0;
const ok = (name, c) => { if (c) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name); } };
const run = (id, seed, tactics, extra = {}) => { const w = engCreateWorld(id, seed, { snapEvery: Infinity, physics: 'fast', tactics, ...extra }); engStep(w, w.scenario.durationS + 1); return w; };
const sig = w => JSON.stringify([w.outcome, Math.round(w.t), w.events.map(e => e.text)]);
const starter = id => ET_STARTERS.find(s => s.id === id);

// ---- validation ----
ok('validate: nothing -> null', etValidate(undefined).tactics === null && etValidate(null).tactics === null);
ok('validate: default ranking, no rules -> null (no effect at all)', etValidate({ blue: { priorities: ['hvu', 'ships'] }, red: {} }).tactics === null);
{ const v = etValidate({ blue: { rules: [{ when: { ev: 'nope' }, then: { act: 'active' } }, { when: { ev: 'possubHigh' }, then: { act: 'active' }, holdMin: 9999, n: 77 }] } });
  const r = v.tactics.sets[0].blue.rules;
  ok('validate: junk rule dropped with a warning, numbers clamped', r.length === 1 && r[0].holdMin === 240 && r[0].n === 4 && v.warnings.some(w => /rule 1 ignored/.test(w))); }
ok('validate: a plain { blue, red } becomes one set from T+0', etValidate({ blue: starter('blueClose').set }).tactics.sets.length === 1);
ok('validate: sets sorted; a first set after T+0 gets an empty set before it', (() => { const v = etValidate({ sets: [{ fromT: 900, blue: starter('blueAggressive').set }] }).tactics; return v.sets.length === 2 && v.sets[0].fromT === 0 && v.sets[0].blue.rules.length === 0 && v.sets[1].fromT === 900; })());
ok('validate: every starter set is clean (no warnings, nothing dropped)', ET_STARTERS.every(s => { const v = etValidate({ [s.side]: s.set }); return v.warnings.length === 0 && v.tactics.sets[0][s.side].rules.length === s.set.rules.length; }));
ok('validate: doctrine edits only on editable settings, clamped', (() => { const v = etValidate({ blue: { doctrine: { 'sau.size': 99, 'sau.bogus': 1, 'screenActive': true, 'release.classification': 'probable' } } }); const d = v.tactics.sets[0].blue.doctrine; return d['sau.size'] === 4 && !('sau.bogus' in d) && d.screenActive === true && d['release.classification'] === 'probable' && v.warnings.some(w => /sau.bogus/.test(w)); })());
ok('validate: a named unit missing from the scenario is kept (flagged by the editor, never acts)', etCleanRule('blue', { when: { ev: 'contact' }, units: 'Ghost', then: { act: 'active' } }).units === 'Ghost');

// ---- priorities and dials ----
const D = JSON.parse(JSON.stringify(ENG_BLUE_DOCTRINE));
ok('dials: the default ranking changes nothing', etDials('blue', ['hvu', 'ships', 'kill', 'barrier', 'quiet'], D).changes.length === 0 && Object.keys(etStrengths('red', ['hvu', 'survive'])).length === 0);
{ const r = etDials('blue', ['kill', 'hvu'], D).doctrine;
  ok('dials: kill first -> SAU on 1.5 min confirmation, 3 ships, release at POSSUB HIGH', Math.abs(r.sau.confirmS - 90) < 1e-6 && r.sau.size === 3 && r.release.classification === 'probable'); }
ok('dials: strengths scale with rank above the HVU', (() => { const s = etStrengths('blue', ['quiet', 'kill', 'hvu']); return Math.abs(s.quiet - 1) < 1e-9 && Math.abs(s.kill - 0.5) < 1e-9 && !('ships' in s); })());
ok('dials: quiet first -> screen and SAU search passive', (() => { const r = etDials('blue', ['quiet', 'hvu'], D).doctrine; return r.screenActive === false && r.sau.searchActive === false && r.sau.searchKn < D.sau.searchKn; })());
ok('dials: scaled from the scenario\'s own value (two-submarine SAU of 1 -> 2 under kill first)', (() => { const S = engValidateScenario(engBuiltinScenarios().twoSubs).scenario; return etDials('blue', ['kill', 'hvu'], S.doctrine.blue).doctrine.sau.size === 2; })());
ok('dials: explicit doctrine edits win over the dials', etSideDoctrine('blue', D, { priorities: ['kill', 'hvu'], doctrine: { 'sau.size': 1 } }).sau.size === 1);
ok('dials: words name the setting, old and new values and the objective', (() => { const w = etDialWords('blue', ['kill', 'hvu'], D); return w.some(x => /SAU confirmation time 5 min → 1.5 min \(Kill the submarine\)/.test(x.text)) && w.some(x => /Search of a confirmed datum 90 min → 120 min/.test(x.text)); })());
ok('red dials: any ship first -> no torpedoes kept for the HVU', etDials('red', ['anyShip', 'hvu'], engValidateScenario(engBuiltinScenarios().convoy).scenario.doctrine.red).doctrine.reserveForHvu === 0);

// ---- runs ----
for (const id of ['convoy', 'datum']) {
  const a = run(id, 3), b = run(id, 3, { blue: etEmptySide('blue'), red: etEmptySide('red') }), c = run(id, 3, { blue: { priorities: ['hvu', 'kill'] } });
  ok(`run ${id}: default tactics give exactly the run without tactics`, sig(a) === sig(b) && sig(a) === sig(c));
}
{ const w1 = run('convoy', 3, { blue: starter('blueClose').set }), w2 = run('convoy', 3, { blue: starter('blueClose').set }), tev = w1.events.filter(e => e.kind === 'tactic');
  ok('run: a rule acts and logs "(your tactic: name)"', tev.length > 0 && tev.every(e => /your tactic: /.test(e.text)) && w1.stats.blue.tactics >= tev.length - 2);
  ok('run: deterministic (same tactics, same seed, same events)', sig(w1) === sig(w2));
  ok('run: the helicopter dip rule launches and dips at the contact', tev.some(e => /Helo 1: helicopter dips at it \(C\d+/.test(e.text)) && tev.some(e => /dip complete/.test(e.text))); }
{ const T = { blue: { rules: [{ name: 'Ping at 30', when: { ev: 'time', atMin: 30 }, units: 'all', then: { act: 'active' }, holdMin: 20 }] } };
  const w = engCreateWorld('convoy', 3, { snapEvery: Infinity, physics: 'fast', tactics: T });
  engStep(w, 29 * 60); const before = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p.role === 'escort' && p.activeOn).length;
  engStep(w, 3 * 60); const during = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p.role === 'escort' && p.alive && !p.inSau && p.activeOn).length, live = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && p.role === 'escort' && p.alive && !p.inSau).length;
  engStep(w, 25 * 60); const after = w.events.filter(e => e.kind === 'tactic').length;
  ok('run: a timed rule turns every escort active at T+30 for 20 min', before === 0 && during === live && live > 0 && after === 1); }
{ const w = run('datum', 3, { red: starter('redCautious').set });
  ok('run: red rules act on the submarine (evades when counter-detected)', w.events.some(e => e.side === 'red' && /evades \(your tactic: Evade when pinged\)/.test(e.text))); }
{ const T = { blue: { rules: [{ name: 'Close', when: { ev: 'time', atMin: 0 }, units: 'esc1', then: { act: 'close', kn: 25 }, holdMin: 60 }] } };
  const orders = [{ t: 0, unitId: 'esc1', kind: 'course', course: 90, speedKn: 9 }];
  const w = engCreateWorld('convoy', 3, { snapEvery: Infinity, physics: 'fast', tactics: T, orders }); engStep(w, 600);
  const p = w.byId.esc1;
  ok('run: the user\'s paused order beats a rule for the unit it names', p && Math.abs(p.order.course - 90) < 1e-6 && Math.abs(p.order.speed / 0.514444 - 9) < 0.01); }
{ const base = run('convoy', 17), T = { sets: [{ fromT: 0, blue: etEmptySide('blue'), red: etEmptySide('red') }, { fromT: 3600, blue: starter('blueAggressive').set, red: etEmptySide('red') }] }, w = run('convoy', 17, T);
  const pre = es => es.filter(e => e.t < 3600).map(e => e.text).join('\n');
  ok('fork: a set from T+1:00 replays the run exactly before it', pre(base.events) === pre(w.events) && w.events.some(e => e.t >= 3600 && /Branch tactics in force/.test(e.text))); }

// ---- conflicts and words ----
{ const ss = { priorities: [], doctrine: {}, rules: [
  etCleanRule('blue', { name: 'A', when: { ev: 'possubHigh' }, then: { act: 'active' } }),
  etCleanRule('blue', { name: 'B', when: { ev: 'possubHigh' }, then: { act: 'passive' } }),
  etCleanRule('blue', { name: 'C', when: { ev: 'contact' }, units: 'Ghost', then: { act: 'evade' } }),
  etCleanRule('blue', { name: 'D', when: { ev: 'held' }, then: { act: 'formSau' } })] };
  const S = engValidateScenario(engBuiltinScenarios().convoy).scenario, c = etConflicts('blue', ss, S);
  ok('conflicts: a later rule shadowed by an earlier one on the same units and event', c.some(x => x.i === 1 && /never acts: rule 1/.test(x.text)));
  ok('conflicts: unit not in the scenario; SAU on every held step', c.some(x => x.i === 2 && /not in this scenario/.test(x.text)) && c.some(x => x.i === 3 && /every step/.test(x.text))); }
ok('words: When / if / then in plain English', etDescribe('blue', etCleanRule('blue', starter('blueClose').set.rules[0])) === 'When: a contact reaches POSSUB HIGH, if it is within 25 kyd of the HVU, then main body turns away (70°, 18 kn).');
ok('vocabulary: every event, action and built-in param has a label', ['blue', 'red'].every(s => ET_EVENTS[s].every(e => e[1]) && ET_ACTIONS[s].every(a => a[1]) && ET_BUILTIN[s].every(b => b.params.every(q => b.text.includes(`{${q.p}}`)))));

// ---- editor helpers, library, branches, scenario file ----
{ const A = etuEdit(null, 0, 'blue', s => { s.priorities = ['kill', 'hvu', 'ships', 'barrier', 'quiet']; return s; });
  ok('edit: branch A edits the set from T+0', A.sets.length === 1 && A.sets[0].blue.priorities[0] === 'kill');
  const B = etuEdit(A, 4980, 'blue', s => { s.rules.push(starter('blueAggressive').set.rules[0]); return s; });
  ok('edit: a branch forked at T+1:23 gets its own set from then (earlier set untouched)', B.sets.length === 2 && B.sets[0].blue.rules.length === 0 && B.sets[1].fromT === 4980 && B.sets[1].blue.rules.length === 1 && B.sets[1].blue.priorities[0] === 'kill');
  ok('edit: the side shown is the one in force at the fork time', etuSideAt(B, 4980, 'blue').rules.length === 1 && etuSideAt(B, 0, 'blue').rules.length === 0 && etuSetAt(B, 5000) === 1);
  ok('edit: back to defaults -> null', etuEdit(A, 0, 'blue', () => etEmptySide('blue')) === null);
  ok('summary: one line', etuSummary(B.sets[1].blue, 'blue') === 'kill the submarine first, 1 rule'); }
{ let L = etuLibPut([], ' Mine ', 'blue', starter('blueQuiet').set, '2026-12-05'); L = etuLibPut(L, 'Mine', 'blue', starter('blueClose').set); L = etuLibPut(L, 'Mine', 'red', starter('redCautious').set);
  ok('library: same name and side replaces, other side kept', L.length === 2 && L[0].side === 'red' && L[1].set.rules.length === starter('blueClose').set.rules.length);
  const back = etuLibParse(etuLibFile(L));
  ok('library: file round trip; junk refused', back.error === '' && back.entries.length === 2 && !!etuLibParse('{"x":1}').error && !!etuLibParse('nope').error && etuLibClean([{ name: '', side: 'blue' }, { name: 'x', side: 'green' }]).length === 0); }
{ const tac = etuClean({ blue: starter('blueAggressive').set });
  let br = ebClean(null, [], tac); const f = ebFork(br, 1200);
  ok('branches: a fork copies the tactics; the run key differs by tactics', f.br.list.length === 2 && JSON.stringify(f.br.list[1].tactics) === JSON.stringify(tac) && ebKey('k', [], tac) !== ebKey('k', [], null)); }
{ const st = { engageTactics: etuClean({ blue: starter('blueClose').set, red: starter('redCautious').set }) };
  const txt = serializeScenario(st, 't'), defs = JSON.parse(JSON.stringify({ engagement: null, platforms: [] }));
  const r = parseScenario(txt, defs);
  ok('scenario file: engageTactics written and read back unchanged', !r.error && JSON.stringify(r.state.engageTactics) === JSON.stringify(st.engageTactics));
  const r2 = parseScenario(serializeScenario({ engageTactics: null }, 't'), defs);
  ok('scenario file: none is not written and reads back as null', !/engageTactics/.test(serializeScenario({ engageTactics: null }, 't')) && r2.state.engageTactics === null); }

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
