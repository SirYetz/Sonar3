// Engagement playback helpers, part 2 (split from tests/engageui.test.mjs in v60 so each file runs in about a minute): the engage worker bundle
// (dist/engage-worker.js: run `node build.mjs` first) gives the page's frames and batch rows, and 'What decided it' never contradicts the run.
import fs from 'node:fs';
import vm from 'node:vm';
import { euRecorder, euRunSeed, euSummary } from '../src/ui/engageui.js';
import { engCreateWorld, engStep } from '../src/sim/engage.js';
import { ENGAGE_DEMOS } from '../src/ui/demos.js';
import { ENG_SCENARIO_IDS, engBuiltinScenarios } from '../src/sim/engageScenarios.js';

let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? '  ' + i : '')); c ? pass++ : fail++; };
const full = (id, seed) => { const R = euRecorder(id, seed); while (!R.done) R.step(50); return R; };
const J = o => JSON.stringify(o);
const DS = id => ENGAGE_DEMOS.find(d => d.id === id).seed;
const runs = { convoy: full('convoy', DS('convoy')) };
const bad = s => /NaN|undefined|null|Infinity|\[object/.test(s);

// ---- engage worker bundle ----
{ const SRC = new URL('../dist/engage-worker.js', import.meta.url);
  if (!fs.existsSync(SRC)) ok('engage worker bundle exists (run node build.mjs first)', false);
  else {
    const code = fs.readFileSync(SRC, 'utf8'), out = [], waiters = [];
    ok('engage worker bundle parses and has no </script', !code.includes('</script') && (() => { try { new vm.Script(code); return true; } catch { return false; } })());
    const self = { postMessage: m => { out.push(structuredClone(m)); waiters.splice(0).forEach(f => f()); } };
    // The bundle runs as the body of a function with its own `self` (v60): in a vm context every global lookup (Math, typed arrays...) went through
    // the sandbox's interceptor and the same run was ~15x slower (the convoy demo took 2 min). Only Node's standard globals are visible, as in a
    // worker; the raw source still parses as a script above.
    new Function('self', code)(self);
    const until = async p => { for (;;) { const m = out.find(p); if (m) return m; await new Promise(r => waiters.push(r)); } };
    self.onmessage({ data: structuredClone({ type: 'play', id: 7, scenario: engBuiltinScenarios().convoy, seed: DS('convoy') }) });
    await until(m => m.id === 7 && m.done);
    const fr = out.filter(m => m.id === 7 && m.type === 'chunk').flatMap(m => m.frames);
    ok('worker play: frames identical to the page recorder (convoy demo seed)', J(fr) === J(runs.convoy.frames), `${fr.length} frames in ${out.filter(m => m.id === 7).length} messages`);
    self.onmessage({ data: { type: 'batch', id: 8, scenario: engBuiltinScenarios().convoy, seeds: [3, 30] } });
    // a batch defaults to the Fast acoustics (rows carry the mode)
    const bd = await until(m => m.id === 8 && m.type === 'batchDone');
    ok('worker batch: rows equal the page rows (default Fast acoustics)', bd.runs.every(r => r.physics === 'fast') && bd.runs.map(r => r.winner + r.endTime).join() === [3, 30].map(s => { const r = euRunSeed('convoy', s, 'fast'); return r.winner + r.endTime; }).join());
    ok('worker play: chunks report the full-physics acoustics progress', out.filter(m => m.id === 7 && m.type === 'chunk').every(m => m.acoustics && m.acoustics.physics === 'full') && out.filter(m => m.id === 7 && m.done)[0].acoustics.fields > 10);
    self.onmessage({ data: { type: 'play', id: 9, scenario: { platforms: [] }, seed: 1 } });
    const er = await until(m => m.id === 9 && m.type === 'error');
    ok('worker: a bad scenario answers with an error message (the page then falls back)', /engagement scenario/.test(er.error));
  } }

// ================= review 3 regressions (continued) =================
// 6. 'What decided it' never contradicts the run (many seeds of every scenario)
{ const issues = {}, note = (k, s) => { if (!issues[k]) issues[k] = []; if (issues[k].length < 2) issues[k].push(s); };
  let n = 0;
  for (const id of ENG_SCENARIO_IDS) for (let seed = 1; seed <= 10; seed++) {
    const w = engCreateWorld(id, seed, { snapEvery: Infinity, physics: 'fast' }); let firstSalvo = null; n++;
    while (!w.outcome) { const k = w.events.length; engStep(w, 10);
      const sv = w.events.slice(k).find(e => e.side === 'umpire' && /TORPEDOES IN THE WATER/.test(e.text));
      if (sv && !firstSalvo) { const sub = w.byId[sv.sub]; const held = w.pictures.blue.contacts.filter(c => c.state === 'held' && c.truthId === sub.id && (c.cls === 'probable' || c.cls === 'certain') && c.probT <= sv.t); firstSalvo = { t: sv.t, held: held.length > 0 }; } }
    const d = euSummary(w.events, { outcome: w.outcome, endTime: w.t, stats: w.stats }).decided, tag = `${id}/${seed}: ${d}`;
    const sunk = w.platforms.filter(p => p.side === 'blue' && p.kind === 'surface' && !p.alive);
    if (sunk.length && /sank nothing|kept the force afloat/.test(d)) note('says nothing was sunk although a ship was', tag);
    if (sunk.some(p => !d.includes(p.name))) note('a sunk ship is not named', tag);
    if (/already held that submarine/.test(d) && !(firstSalvo && firstSalvo.held)) note('claims blue held the firing submarine at the first salvo', tag);
    if (firstSalvo && firstSalvo.held && /had no contact on that submarine/.test(d)) note('denies a contact blue held', tag);
    if (!w.hvu && /HVU|high-value/.test(d)) note('mentions the HVU in a scenario without one', tag);
    if (/torpedo datum told the escorts/.test(d) && !w.events.some(e => e.side === 'blue' && /Torpedo datum/.test(e.text))) note('torpedo-datum claim without a torpedo datum', tag);
    if (/never fired|No submarine fired|never reached a firing position/.test(d) && w.stats.red.fired > 0) note('says the submarine never fired', tag);
    if (/hit and damaged Submarine/.test(d)) note('lists the submarine among damaged ships', tag);
    if (bad(d)) note('NaN / undefined', tag);
  }
  ok(`decided: no contradiction with the run (${n} runs: sinkings, blue's hold on THAT submarine at its first salvo, HVU wording, torpedo datum)`, Object.keys(issues).length === 0, J(issues).slice(0, 900)); }
console.log(`${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
