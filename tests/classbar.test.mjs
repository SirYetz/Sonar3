// Classification bar (v62): ui/classbar.js pure parts. Defaults, cleaning, contrast, localStorage persistence (incl. blocked storage), export stamps, scenario round trip.
import { CLSB_KEY, CLSB_DEFAULT, CLSB_SWATCHES, clsbClean, clsbTextColor, clsbLoad, clsbSave, clsbHtmlStamp, clsbTextStamp } from '../src/ui/classbar.js';
import { serializeScenario, parseScenario } from '../src/ui/scenario.js';
let pass = 0, fail = 0;
const t = (name, ok, info = '') => { if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' ' + info); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceeded'); } };

t('neutral default text on grey', CLSB_DEFAULT.text === 'CLASSIFICATION NOT SET' && CLSB_DEFAULT.color === '#6b7280' && CLSB_DEFAULT.bottom === false);
t('presets are colours only, no marking names', CLSB_SWATCHES.every(([c, n]) => /^#[0-9a-f]{6}$/.test(c) && !/secret|confidential|restricted|official|classified|unclass|nato|protected/i.test(n)));
t('clean: junk gives the default', eq(clsbClean(null), CLSB_DEFAULT) && eq(clsbClean({ text: 5, color: 'red', bottom: 'yes' }), CLSB_DEFAULT));
t('clean: keeps good values, trims, lower-cases colour', eq(clsbClean({ text: '  EXERCISE ONLY  ', color: '#1F7A3A', bottom: true }), { text: 'EXERCISE ONLY', color: '#1f7a3a', bottom: true }));
t('clean: long text cut to 120, control characters removed', clsbClean({ text: 'A'.repeat(300) }).text.length === 120 && clsbClean({ text: 'A\nB' }).text === 'A B');
t('clean: empty text falls back to the default', clsbClean({ text: '   ' }).text === CLSB_DEFAULT.text);
t('contrast: white on dark, black on light', clsbTextColor('#111111') === '#ffffff' && clsbTextColor('#f2f2f2') === '#000000' && clsbTextColor('#1f4fa8') === '#ffffff' && clsbTextColor('#c98a00') === '#000000');
t('contrast: every swatch reaches 4.5:1', CLSB_SWATCHES.every(([c]) => { const lum = h => { const f = i => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5); };
  const a = lum(c), b = lum(clsbTextColor(c)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5; }));
// persistence
{ const s = mem(); t('load: empty store gives the default', eq(clsbLoad(s), CLSB_DEFAULT));
  t('save then load round trips', clsbSave(s, { text: 'TRIAL', color: '#b3261e', bottom: true }) && eq(clsbLoad(s), { text: 'TRIAL', color: '#b3261e', bottom: true }));
  t('stored under its own key', s.m.has(CLSB_KEY) && JSON.parse(s.m.get(CLSB_KEY)).text === 'TRIAL');
  s.setItem(CLSB_KEY, '{not json'); t('load: corrupt store gives the default', eq(clsbLoad(s), CLSB_DEFAULT)); }
t('blocked storage: load gives the default, save reports false, nothing throws', eq(clsbLoad(blocked), CLSB_DEFAULT) && clsbSave(blocked, CLSB_DEFAULT) === false && eq(clsbLoad(null), CLSB_DEFAULT));
// export stamps
{ const c = { text: 'TRIAL <X>', color: '#1f4fa8', bottom: false }, h = clsbHtmlStamp('<html><body><p>x</p></body></html>', c);
  t('html: bar after <body> and before </body>, text escaped', (h.match(/class="clsbStamp"/g) || []).length === 2 && h.indexOf('clsbStamp') < h.indexOf('<p>x') && h.lastIndexOf('clsbStamp') > h.indexOf('</p>') && h.includes('TRIAL &lt;X&gt;'));
  t('html: stamping twice adds nothing', clsbHtmlStamp(h, c) === h);
  t('html: fragment without body still stamped top and bottom', (clsbHtmlStamp('<p>y</p>', c).match(/clsbStamp/g) || []).length === 2);
  const m = clsbTextStamp('# Brief', c); t('markdown: marking first and last line', m.startsWith('TRIAL <X>\n') && m.trimEnd().endsWith('TRIAL <X>')); }
// scenario: additive section and top-level metadata, version unchanged
{ const st = { classification: { text: 'EXERCISE', color: '#c98a00', bottom: true }, platforms: [{ id: 'own', name: 'A', side: 'blue', kind: 'surface', x: 0, y: 0, z: 0, course: 0, speed: 0, sonar: { preset: 'vds', depth: 100, f: 1000, B: 100, DI: 18, SL: 215, beamV: 30, tilt: 0 } }], sensorId: 'own', targetId: null };
  const txt = serializeScenario(st, 'c'), doc = JSON.parse(txt);
  t('scenario: marking at the top of the file and in the state', doc.classification === 'EXERCISE' && Object.keys(doc).indexOf('classification') <= 1 && doc.state.classification.color === '#c98a00' && doc.version === 11);
  const defs = { classification: { ...CLSB_DEFAULT }, platforms: [], sensorId: null, targetId: null, sonar: {} };
  const r = parseScenario(txt, defs); t('scenario: marking round trips', !r.error && eq(r.state.classification, st.classification));
  const old = JSON.parse(txt); delete old.state.classification; delete old.classification;
  const r2 = parseScenario(JSON.stringify(old), { ...defs, classification: { text: 'CURRENT', color: '#6b7280', bottom: false } });
  t('scenario: a file without a marking keeps the current one', !r2.error && r2.state.classification.text === 'CURRENT');
  const bad = JSON.parse(txt); bad.state.classification = { text: 9, color: 'x' }; const r3 = parseScenario(JSON.stringify(bad), defs);
  t('scenario: a bad marking is cleaned to the default', !r3.error && eq(r3.state.classification, CLSB_DEFAULT)); }
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
