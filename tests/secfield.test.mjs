// v64 Section field features (src/ui/secfield.js, pure): DTG formatting, export labels, input warning rules, the range spread (determinism and
// single-picture identity), the A/B compare input diff, the assumptions line and the print palette checked under simulated red light.
import fs from 'node:fs';
import { sfDtg, sfDtgClean, sfLabelsClean, sfSspAuto, sfFooterParts, sfInputWarnings, sfValidityTags, sfAssumptions, sfPerturbOcean, sfSpread, sfSpreadText, sfCombos, sfTargetDz, sfSnapshot, sfDiffInputs, sfDiffField,
  SF_PRINT_SEQ, SF_PRINT_DIV, SF_PRINT_TOKENS, SF_PRINT_DASH, sfRedLight, sfRedContrast, sfIsReddish, sfBarPrintText, SF_LABELS_DEFAULT } from '../src/ui/secfield.js';
import { OCEAN_PRESETS } from '../src/physics/presets.js';
import { DEFAULT_OCEAN, DEFAULT_BATHY, buildEnvironment } from '../src/physics/environment.js';
import { computeFieldJob } from '../src/physics/job.js';
import { makePdCurve, noiseLevels, analyseRow } from '../src/physics/detection.js';
import { validityWarnings } from '../src/physics/validity.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c || i === '' ? '' : '  ' + i)); c ? pass++ : fail++; };

// ---- DTG and export labels ----
ok('DTG: DDHHMMZ MON YY in UTC', sfDtg(new Date(Date.UTC(2026, 10, 26, 14, 30, 59))) === '261430Z NOV 26', sfDtg(new Date(Date.UTC(2026, 10, 26, 14, 30))));
ok('DTG: zero padded, January, year 2000', sfDtg(new Date(Date.UTC(2000, 0, 3, 4, 5))) === '030405Z JAN 00');
ok('DTG: from a timestamp, UTC not local', sfDtg(Date.UTC(2027, 11, 31, 23, 59)) === '312359Z DEC 27');
ok('DTG: invalid date gives empty', sfDtg(new Date('nope')) === '');
ok('DTG clean: upper case, spaces collapsed, shape recognised', sfDtgClean(' 261430z   nov 26 ').text === '261430Z NOV 26' && sfDtgClean('261430z nov 26').ok);
ok('DTG clean: other text kept but flagged; empty is fine', !sfDtgClean('yesterday').ok && sfDtgClean('yesterday').text === 'YESTERDAY' && sfDtgClean('').ok && !sfDtgClean('321430Z NOV 26').ok);
const L = sfLabelsClean({ dtg: '261430z nov 26', place: 'Area\nNORTH', ssp: 'x'.repeat(200), note: 5, extra: 1 });
ok('labels clean: control characters, lengths, types, unknown keys', L.dtg === '261430Z NOV 26' && L.place === 'Area NORTH' && L.ssp.length === 80 && L.note === '' && !('extra' in L));
ok('labels clean: invalid input gives the defaults', JSON.stringify(sfLabelsClean(null)) === JSON.stringify(SF_LABELS_DEFAULT) && JSON.stringify(sfLabelsClean([1])) === JSON.stringify(SF_LABELS_DEFAULT));
const now = new Date(Date.UTC(2026, 10, 26, 9, 7));
ok('footer: empty DTG = now; position and note left out when empty', JSON.stringify(sfFooterParts({}, { now, sspAuto: 'preset Mid-latitude summer' })) === JSON.stringify(['DTG 260907Z NOV 26', 'SSP: preset Mid-latitude summer']));
ok('footer: typed values win over the automatic SSP source', sfFooterParts({ dtg: '010000Z JAN 26', place: 'AREA X', ssp: 'XBT 3', note: 'hello' }, { now, sspAuto: 'auto' }).join(' · ') === 'DTG 010000Z JAN 26 · Position: AREA X · SSP: XBT 3 · Note: hello');
const oc = JSON.parse(JSON.stringify(DEFAULT_OCEAN)); Object.assign(oc, OCEAN_PRESETS.midlatSummer.p); oc.preset = 'midlatSummer';
ok('SSP source: preset name', sfSspAuto({ ocean: oc, presets: OCEAN_PRESETS }) === 'preset Mid-latitude summer');
ok('SSP source: preset with a slider moved is "(edited)"', sfSspAuto({ ocean: { ...oc, mixedLayerDepth: 77 }, presets: OCEAN_PRESETS }) === 'Mid-latitude summer (edited)');
ok('SSP source: points mode is "edited profile"; an import label wins', sfSspAuto({ ocean: { ...oc, mode: 'points', nodes: [{ z: 0 }, { z: 1 }] }, presets: OCEAN_PRESETS }) === 'edited profile' && sfSspAuto({ ocean: oc, importLabel: 'Ocean: imported from woa.nc at 35N', presets: OCEAN_PRESETS }) === 'imported from woa.nc at 35N');

// ---- input warnings ----
const flat = d => () => d, base = { sonarDepth: 100, targetDepth: 150, targetRange: 20000, bottomAt: flat(3000), rmax: 60000, bottomMax: 3000, nodes: null, ocean: oc, f: 1000, preset: { label: 'VDS', f: 1000 }, sweep: null };
const ids = inp => sfInputWarnings({ ...base, ...inp }).map(w => w.id);
ok('warnings: none for a sane set-up', ids({}).length === 0, ids({}).join());
ok('warnings: sonar lifted off the seabed', ids({ sonarDepth: 79, sonarClamp: { asked: 100, bottom: 80 } }).includes('sonarBelow') && /below the seabed at the sonar \(80 m\): using 79 m/.test(sfInputWarnings({ ...base, sonarDepth: 79, sonarClamp: { asked: 100, bottom: 80 } })[0].text));
ok('warnings: sonar at the seabed (no clamp record)', ids({ bottomAt: flat(100) }).includes('sonarBelow'));
ok('warnings: target below the seabed at its position (slope)', ids({ bottomAt: r => (r < 10000 ? 3000 : 120) }).includes('targetBelow') && !ids({ bottomAt: r => (r < 10000 ? 3000 : 200) }).includes('targetBelow'));
ok('warnings: target beyond the plotted range, with the ranges', ids({ targetRange: 70000 }).includes('targetFar') && /76\.6 kyd, beyond the plotted 65\.6 kyd/.test(sfInputWarnings({ ...base, targetRange: 70000 }).find(w => w.id === 'targetFar').text));
const cast = [{ z: 0, T: 20, S: 35 }, { z: 20, T: 20, S: 35 }, { z: 40, T: 19.5, S: 35 }, { z: 60, T: 19, S: 35 }, { z: 100, T: 15, S: 35 }, { z: 200, T: 10, S: 35 }, { z: 400, T: 7, S: 35 }, { z: 2900, T: 3, S: 34.8 }];
ok('warnings: a clean cast reaching the seabed gives none', ids({ nodes: cast }).length === 0, ids({ nodes: cast }).join());
const spk = cast.map(q => ({ ...q })); spk[3].T = 27;
ok('warnings: spike in the cast', ids({ nodes: spk }).includes('castSpike') && /60 m/.test(sfInputWarnings({ ...base, nodes: spk }).find(w => w.id === 'castSpike').text));
const jmp = cast.map(q => ({ ...q })); for (let i = 3; i < jmp.length; i++) jmp[i].T += 5; jmp[2].T = 19.5;
ok('warnings: sharp jump in the cast', ids({ nodes: [{ z: 0, T: 20, S: 35 }, { z: 10, T: 20, S: 35 }, { z: 20, T: 12, S: 35 }, { z: 30, T: 12, S: 35 }, { z: 2950, T: 3, S: 35 }] }).includes('castJump'));
ok('warnings: repeated / non-increasing depths', ids({ nodes: [...cast.slice(0, 3), { z: 40, T: 19, S: 35 }, ...cast.slice(3)] }).includes('castOrder') && ids({ nodes: [cast[0], cast[2], cast[1], ...cast.slice(3)] }).includes('castOrder'));
const short = sfInputWarnings({ ...base, nodes: cast.slice(0, 7) }).find(w => w.id === 'castShort');
ok('warnings: profile ends well above the seabed, says by how much', !!short && /ends at 400 m/.test(short.text) && /bottom 2600 m/.test(short.text));
ok('warnings: a profile ending just above the seabed is fine', !ids({ nodes: cast, bottomMax: 2950 }).includes('castShort'));
ok('warnings: implausible T/S in the cast', ids({ nodes: [...cast.slice(0, 7), { z: 2900, T: 60, S: 35 }] }).includes('tsRange') && ids({ nodes: [...cast.slice(0, 7), { z: 2900, T: 3, S: 350 }] }).includes('tsRange'));
ok('warnings: implausible T/S in the parametric settings', ids({ ocean: { ...oc, surfaceTemp: 45 } }).includes('tsRange'));
ok('warnings: frequency outside the preset band (single and list)', ids({ f: 5000 }).includes('freqBand') && !ids({ f: 1900 }).includes('freqBand') && ids({ f: 1000, fMin: 400, fMax: 1000 }).includes('freqBand'));
ok('warnings: a long high-quality sweep gives a time estimate', ids({ sweep: { n: 12, quality: 'standard', msPer: 2000 } }).includes('sweepSlow') && /about 24 s/.test(sfInputWarnings({ ...base, sweep: { n: 12, quality: 'standard', msPer: 2000 } })[0].text));
ok('warnings: draft or short sweeps are quiet', !ids({ sweep: { n: 12, quality: 'draft' } }).length && !ids({ sweep: { n: 4, quality: 'fine' } }).length);
ok('warnings: every warning names the setting it sits next to and a level', sfInputWarnings({ ...base, sonarDepth: 79, sonarClamp: { asked: 100, bottom: 80 }, targetRange: 70000, f: 9000, nodes: spk.slice(0, 7), sweep: { n: 20, quality: 'fine' } }).every(w => w.field && /^(warn|caution)$/.test(w.level) && w.text.length > 20));

// ---- validity tags and the assumptions line ----
const vw = validityWarnings({ fHz: 50, minDepth: 60, zs: 5, sigmaDB: 2, cRatio: 1.1, reverb: true, windMS: 1 });
const tags = sfValidityTags(vw);
ok('validity tags: short phrases, no info notes, no repeats', tags.length >= 3 && tags.every(t => t.length <= 45) && new Set(tags).size === tags.length && !tags.some(t => /interference fringes/.test(t)), tags.join(' | '));
const A1 = sfAssumptions({ quality: 'standard', nRays: 1500, fText: '3.5 kHz', tags: ['source near surface (image-corrected)'], ssp: 'XBT 3', bottom: 'Fine sand', bathy: 'flat 3000 m' });
ok('assumptions: method, frequency, limits, profile, bottom in one line', /^Assumptions: ray trace, incoherent TL/.test(A1) && /3\.5 kHz/.test(A1) && /limits: source near surface/.test(A1) && /profile: XBT 3/.test(A1) && /bottom: Fine sand, flat 3000 m/.test(A1) && A1.length < 320, A1);
ok('assumptions: no flags says so', /limits: none flagged/.test(sfAssumptions({ fText: '1 kHz', tags: [], ssp: 'p', bottom: 'b' })));

// ---- range spread: perturbations, determinism, single-picture identity ----
const o2 = sfPerturbOcean(oc, 20, 0);
ok('perturb: parametric layer +20 m, input untouched', o2.mixedLayerDepth === oc.mixedLayerDepth + 20 && oc.mixedLayerDepth === OCEAN_PRESETS.midlatSummer.p.mixedLayerDepth);
ok('perturb: no layer, or no change, gives null', sfPerturbOcean({ ...oc, mixedLayerDepth: 0 }, 20, 0) === null && sfPerturbOcean(oc, 0, 0) === null);
const pts = { ...oc, mode: 'points', nodes: cast };
const p2 = sfPerturbOcean(pts, -20, 60), zz = p2.nodes.map(q => q.z);
ok('perturb: points stretched about the layer, order kept, deep points fixed', zz.every((z, i) => !i || z > zz[i - 1]) && Math.abs(zz[3] - 40) < 1e-9 && zz[0] === 0 && zz[7] === 2900 && pts.nodes[3].z === 60, zz.join());
ok('perturb: points with no layer give null', sfPerturbOcean(pts, 20, 0) === null);
ok('spread: nominal is likely, min/max are worst/best', JSON.stringify(sfSpread(5, [4, 6, 5.5])) === JSON.stringify({ likely: 5, lo: 4, hi: 6, n: 3 }) && sfSpreadText({ likely: 4480.56, lo: 3474.72, hi: 5669.28 }, m => (m / 914.4).toFixed(1), 'kyd') === 'likely 4.9 kyd (3.8–6.2)');
const C = sfCombos(3, 150, sfTargetDz(150), 2999);
ok('combos: 3 layers x 3 target depths x 3 FOM, nominal first', C.length === 27 && C[0].l === 0 && C[0].z === 150 && C[0].dFom === 0 && sfTargetDz(150) === 30 && sfTargetDz(20) === 10 && sfTargetDz(900) === 50);
ok('combos: target depth stays in the water', sfCombos(1, 2990, 50, 2999).every(c => c.z <= 2999) && sfCombos(1, 5, 10, 2999).every(c => c.z >= 1));
// physics: the nominal combination reproduces the single picture bit for bit; perturbed layers change it; everything deterministic
const bathy = { ...DEFAULT_BATHY, depth: 1500 }, Q = { nRays: 300, nr: 160, nz: 90 };
const job = ocean => computeFieldJob({ ocean, bathy, rangeDep: null, rmax: 30000, fHz: 2000, windMS: 5, zs: 60, q: Q, beamV: 30, tilt: 0, shadowFloor: 30, rays: false, nRays: 41, maxAngle: 30 });
const f0 = job(oc).field, f0b = job(oc).field, fUp = job(sfPerturbOcean(oc, 20, 0)).field;
const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
ok('single picture: the field job is deterministic (bit-identical twice)', same(f0.TL, f0b.TL));
ok('single picture: computing a perturbed layer leaves the main ocean and field untouched', same(job(oc).field.TL, f0.TL) && oc.mixedLayerDepth === OCEAN_PRESETS.midlatSummer.p.mixedLayerDepth);
ok('perturbed layer changes the field', !same(fUp.TL, f0.TL));
const cfg = { fHz: 2000, bandwidth: 200, DI: 18, sourceLevel: 215, shipping: 0.5, windMS: 5, noiseOffset: 0, targetTS: 15, targetNoiseSL: 125, reverbDT: 6 };
const pd = makePdCurve({ mode: 'theory', pfa: 1e-4, bandwidth: 200, integrationTime: 10, sigmaDB: 6, detSpreadDB: 2 });
const rowOf = (F, c) => { const cf = { ...cfg, noiseOffset: cfg.noiseOffset - c.dFom }; return analyseRow(F, cf, pd, noiseLevels(cf), c.z, 0.5); };
const nominal = analyseRow(f0, cfg, pd, noiseLevels(cfg), 150, 0.5), nomCombo = rowOf(f0, sfCombos(1, 150, 30, 1499)[0]);
ok('single picture: the nominal combination equals the plain analysis exactly', nominal.firstRange1 === nomCombo.firstRange1 && nominal.maxRange2 === nomCombo.maxRange2 && same(nominal.pd1, nomCombo.pd1));
const spreadOf = () => { const F = [f0, fUp], r = sfCombos(2, 150, 30, 1499).map(c => rowOf(F[c.l], c).maxRange1); return sfSpread(r[0], r); };
const s1 = spreadOf(), s2 = spreadOf();
ok('spread: deterministic and brackets the nominal', JSON.stringify(s1) === JSON.stringify(s2) && s1.lo <= s1.likely && s1.likely <= s1.hi && s1.hi > s1.lo, JSON.stringify(s1));
ok('spread: FOM +1 dB never shortens the furthest range', rowOf(f0, { z: 150, dFom: 1 }).maxRange1 >= nominal.maxRange1 && rowOf(f0, { z: 150, dFom: -1 }).maxRange1 <= nominal.maxRange1);

// ---- compare A / B ----
const st = { sonar: { depth: 30, f: 1000, preset: 'vds', SL: 215, DI: 18, B: 100, beamV: 30, tilt: 0 }, target: { depth: 150, TS: 15, radiated: 125 }, noise: { wind: 5, shipping: 0.5 }, reverb: { enabled: true }, view: { rmax: 60000, quality: 'standard' }, det: { threshold: 50, sigma: 6 } };
const snA = sfSnapshot(st, { ssp: 'preset Mid-latitude summer', bottom: 'Silt', bathy: 'flat 3000 m', fText: '1 kHz', bearing: 56 });
const stB = JSON.parse(JSON.stringify(st)); stB.sonar.depth = 100; stB.sonar.f = 3500;
const snB = sfSnapshot(stB, { ssp: 'edited profile', bottom: 'Silt', bathy: 'flat 3000 m', fText: '3.5 kHz', bearing: 56 });
const D = sfDiffInputs(snA, snB);
ok('compare diff: "sonar depth 30 → 100 m"', D.includes('sonar depth 30 → 100 m'), D.join(' | '));
ok('compare diff: frequency and profile text', D.includes('frequency 1 kHz → 3.5 kHz') && D.includes('profile: preset Mid-latitude summer → edited profile'), D.join(' | '));
ok('compare diff: unchanged inputs are not listed; identical snapshots give none', !D.some(t => /bottom|wind|target/.test(t)) && sfDiffInputs(snA, sfSnapshot(st, { ssp: 'preset Mid-latitude summer', bottom: 'Silt', bathy: 'flat 3000 m', fText: '1 kHz', bearing: 56 })).length === 0);
const stC = JSON.parse(JSON.stringify(st)); stC.reverb.enabled = false; stC.view.rmax = 80000;
ok('compare diff: switches and ranges formatted', JSON.stringify(sfDiffInputs(snA, sfSnapshot(stC, { ssp: 'preset Mid-latitude summer', bottom: 'Silt', bathy: 'flat 3000 m', fText: '1 kHz', bearing: 56 }), m => `${(m / 914.4).toFixed(0)} kyd`)) === JSON.stringify(['reverberation on → off', 'max range 66 kyd → 87 kyd']));
const dz = sfDiffField(f0, f0, f0.TL, f0.TL);
ok('difference field: B − A is zero for the same picture, on B\'s grid', dz.length === f0.TL.length && dz.every(v => v === 0 || Number.isNaN(v)));
const dU = sfDiffField(f0, fUp, f0.TL, fUp.TL); let nz = 0; for (let i = 0; i < dU.length; i++) if (Math.abs(dU[i]) > 0.5) nz++;
ok('difference field: a changed layer shows up', nz > 50);

// ---- print palette under simulated red light (keep the red channel only) ----
const paper = '#ffffff';
const seqR = SF_PRINT_SEQ.map(c => c[0]);
ok('print scale: red channel rises steadily (reads as a ramp under red light)', seqR.every((v, i) => !i || v - seqR[i - 1] >= 30), seqR.join());
ok('print scale: top stays clearly off paper white under red light, bottom is dark', sfRedContrast(SF_PRINT_SEQ[SF_PRINT_SEQ.length - 1], paper) >= 0.15 && sfRedLight(SF_PRINT_SEQ[0]) < 40);
ok('print scales: no red, orange or pink stop', ![...SF_PRINT_SEQ, ...SF_PRINT_DIV].some(sfIsReddish));
const ink = ['--sonar', '--tgt', '--c1', '--c2', '--cT', '--cS', '--cC', '--ray0', '--ray1', '--ray2', '--ray3', '--warm', '--cold', '--fdata', '--seabed-line', '--fg', '--axis'];
ok('print tokens: every colour that carries meaning contrasts with paper under red light (>= 0.6)', ink.every(k => sfRedContrast(SF_PRINT_TOKENS[k], paper) >= 0.6), ink.map(k => k + ':' + sfRedContrast(SF_PRINT_TOKENS[k], paper).toFixed(2)).join(' '));
ok('print tokens: no red/orange/pink anywhere', !Object.values(SF_PRINT_TOKENS).some(sfIsReddish));
ok('print tokens: background and plot background are paper white', SF_PRINT_TOKENS['--bg'] === paper && SF_PRINT_TOKENS['--plotbg'] === paper);
ok('print rays: the four classes have four different line styles', new Set(SF_PRINT_DASH.rays.map(d => d.join(','))).size === 4 && SF_PRINT_DASH.c2.length > 0);
ok('screen tokens WOULD fail under red light (the reason for the print palette)', sfRedContrast('#d11f45', paper) < 0.3 && sfIsReddish('#d11f45'));
ok('classification bar in print: black text on a red/amber/white bar, white on dark blue/green/black', sfBarPrintText('#b3261e') === '#000000' && sfBarPrintText('#c98a00') === '#000000' && sfBarPrintText('#f2f2f2') === '#000000' && sfBarPrintText('#1f4fa8') === '#ffffff' && sfBarPrintText('#1f7a3a') === '#ffffff' && sfBarPrintText('#111111') === '#ffffff');
const tpl = fs.readFileSync(new URL('../src/ui/template.html', import.meta.url), 'utf8');
const blocks = [...tpl.matchAll(/html:root(?:\[data-palette="print"\]|:not\(\[data-never\]\)) \{([^}]*)\}/g)].map(m => m[1]);
ok('template: the print CSS (screen palette switch and @media print) uses exactly SF_PRINT_TOKENS', blocks.length === 2 && blocks.every(bk => Object.entries(SF_PRINT_TOKENS).every(([k, v]) => bk.includes(`${k}:${v};`))), blocks.length);

// ---- scenario file: exportLabels is an optional additive field ----
const defs = { sonar: { depth: 100, f: 1000, preset: 'vds' }, target: { depth: 150 }, noise: { wind: 5 }, reverb: { enabled: true }, det: { mode: 'theory' }, ocean: { surfaceTemp: 18, mode: 'parametric', nodes: [], features: [] }, bathy: { type: 'flat', depth: 3000 }, rangeDep: { enabled: false }, view: { rmax: 60000 }, units: { underwater: 'kyd' }, exportLabels: { ...SF_LABELS_DEFAULT } };
const sv = JSON.parse(JSON.stringify(defs)); sv.exportLabels = { dtg: '261430Z NOV 26', place: 'AREA NORTH', ssp: '', note: 'test note' };
const txt = serializeScenario(sv, 'v64'), back = parseScenario(txt, defs);
ok('scenario: export labels round trip, no warnings, version unchanged', JSON.stringify(back.state.exportLabels) === JSON.stringify(sv.exportLabels) && !back.warnings.length && JSON.parse(txt).version === 11, JSON.stringify(back.warnings));
const old = JSON.parse(txt); delete old.state.exportLabels;
ok('scenario: an older file without them keeps the defaults', JSON.stringify(parseScenario(JSON.stringify(old), defs).state.exportLabels) === JSON.stringify(SF_LABELS_DEFAULT));
old.state.exportLabels = 'oops'; const bad = parseScenario(JSON.stringify(old), defs);
ok('scenario: an invalid value is ignored with a warning', JSON.stringify(bad.state.exportLabels) === JSON.stringify(SF_LABELS_DEFAULT) && bad.warnings.some(w => /exportLabels/.test(w)));

console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
