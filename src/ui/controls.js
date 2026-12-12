// Declarative control schema + DOM builder. Items bind to state paths like 'ocean.surfaceTemp'.
import { TARGET_PRESETS, SONAR_PRESETS, OCEAN_PRESETS } from '../physics/presets.js';
import { BOTTOM_TYPES } from '../physics/boundary.js';
import { activeFeatures, MAX_FEATURES } from '../sim/oceanfeatures.js';
import { nciOceanLabel, nciSeabedLabel } from './ncimport.js';

const opts = o => Object.entries(o).map(([k, v]) => [k, v.label]);
const isType = (...t) => s => t.includes(s.bathy.type);
const feat = i => s => s.ocean.features[i].enabled;
// Map-placed fronts/eddies (area.features) replace the old section-only front/eddy: while any exist, its controls are shown disabled.
const mapFeats = s => activeFeatures(s.area).length > 0;

export const SCHEMA = [
  { id: 'area', title: 'Terrain & map area', open: true, items: [
    { k: 'area.sizeM', label: 'Area size (square)', dim: 'surface', min: 18520, max: 1111200, step: 1852, hint: 'The terrain below is shared by the Scenario, Planner, Engagement and Section views.' },
    { k: 'area.terrain.type', label: 'Terrain', type: 'select', options: [['flat', 'Flat'], ['slope', 'Slope / shelf break'], ['seamount', 'Seamount'], ['grid', 'Imported seabed (grid)']] },
    { type: 'note', id: 'terrainGrid', text: s => (s.area.terrain.grid ? nciSeabedLabel(s) + '. Bilinear between nodes; land blocks sound (seabed at 5 m).' : 'No seabed imported yet: Scenario view, Ocean tab, Import NetCDF or GeoTIFF…, or the World map. Until then the flat depth below is used.'), when: s => s.area.terrain.type === 'grid' },
    { k: 'area.terrain.depth', when: s => s.area.terrain.type !== 'grid' || !s.area.terrain.grid, label: 'Water depth (deep end / base)', hint: 'Flat terrain: the water depth everywhere', unit: 'm', min: 50, max: 6000, step: 10 },
    { k: 'area.terrain.shallowDepth', label: 'Shallow-end depth', unit: 'm', min: 20, max: 6000, step: 10, when: s => s.area.terrain.type === 'slope' },
    { k: 'area.terrain.bearing', label: 'Slope deepens toward bearing', unit: '° true', min: 0, max: 359, step: 5, when: s => s.area.terrain.type === 'slope' },
    { k: 'area.terrain.start', label: 'Slope starts (from centre)', dim: 'surface', min: -222240, max: 222240, step: 1852, when: s => s.area.terrain.type === 'slope' },
    { k: 'area.terrain.end', label: 'Slope ends (from centre)', dim: 'surface', min: -222240, max: 222240, step: 1852, when: s => s.area.terrain.type === 'slope' },
    { k: 'area.terrain.smHeight', label: 'Seamount height', unit: 'm', min: 0, max: 5900, step: 50, when: s => s.area.terrain.type === 'seamount' },
    { k: 'area.terrain.smX', label: 'Seamount east of centre', dim: 'surface', min: -222240, max: 222240, step: 1852, when: s => s.area.terrain.type === 'seamount' },
    { k: 'area.terrain.smY', label: 'Seamount north of centre', dim: 'surface', min: -222240, max: 222240, step: 1852, when: s => s.area.terrain.type === 'seamount' },
    { k: 'area.terrain.smWidth', label: 'Seamount width (σ)', dim: 'surface', min: 926, max: 74080, step: 463, when: s => s.area.terrain.type === 'seamount' },
  ] },
  { id: 'sonar', title: 'Sonar / receiver', open: true, items: [
    { k: 'sonar.preset', label: 'Preset', type: 'select', options: opts(SONAR_PRESETS) },
    { k: 'sonar.depth', label: 'Sonar depth', unit: 'm', min: 0, max: s => Math.floor(s._bottom0) - 1, step: 1, hint: '0 m = surface ship hull; deeper = submarine, dipper, array' },
    { k: 'sonar.f', label: 'Frequency', unit: 'Hz', min: 20, max: 20000, log: true },
    { k: 'sonar.B', label: 'Bandwidth', unit: 'Hz', min: 1, max: 5000, log: true },
    { k: 'sonar.DI', label: 'Directivity index', unit: 'dB', min: 0, max: 35, step: 0.5 },
    { k: 'sonar.beamV', label: 'Vertical beamwidth (active)', unit: '°', min: 3, max: 360, step: 1, hint: '360 = no vertical beam limit. Rays outside the beam do not reach the target or scatter.' },
    { k: 'sonar.tilt', label: 'Beam tilt (+ down)', unit: '°', min: -60, max: 60, step: 1 },
    { k: 'sonar.SL', label: 'Source level (active)', unit: 'dB re 1 µPa @1 m', min: 100, max: 250, step: 1, hint: 'Emitted ping strength. Sets 2-way range.' },
  ] },
  { id: 'target', title: 'Target', open: true, items: [
    { k: 'target.preset', label: 'Preset', type: 'select', options: opts(TARGET_PRESETS) },
    { k: 'target.depth', label: 'Target depth', unit: 'm', min: 0, max: s => Math.floor(s._bottomMax) - 1, step: 1 },
    { k: 'target.TS', label: 'Target strength (echo)', unit: 'dB', min: -40, max: 40, step: 1, hint: 'Reflectivity for active echo. Lower = harder to see.' },
    { k: 'target.radiated', label: 'Radiated noise (passive)', unit: 'dB re 1 µPa @1 m, in band', min: 0, max: 220, step: 1, hint: 'What the target emits. Sets 1-way range.' },
  ] },
  { id: 'noise', title: 'Background noise', open: true, items: [
    { k: 'noise.shipping', label: 'Shipping density', min: 0, max: 1, step: 0.05, hint: '0 = none, 1 = heavy traffic' },
    { k: 'noise.wind', label: 'Wind speed', unit: 'm/s', min: 0, max: 30, step: 0.5, hint: 'Also roughens the sea surface (reflection loss)' },
    { k: 'noise.offset', label: 'Extra noise (own-ship, flow)', unit: 'dB', min: -10, max: 40, step: 1 },
  ] },
  { id: 'reverb', title: 'Active reverberation', items: [
    { k: 'reverb.enabled', label: 'Include reverberation', type: 'check' },
    { k: 'reverb.pulse', label: 'Pulse length', unit: 's', min: 0.005, max: 5, step: 0.001, log: true, when: s => s.reverb.enabled, hint: 'Longer pulse = bigger scattering patch' },
    { k: 'reverb.beamH', label: 'Horizontal beamwidth', unit: '°', min: 2, max: 360, step: 1, when: s => s.reverb.enabled },
    { k: 'reverb.Sv', label: 'Volume scattering strength', unit: 'dB', min: -100, max: -50, step: 1, when: s => s.reverb.enabled },
    { k: 'reverb.dslEnabled', label: 'Deep scattering layer', type: 'check', when: s => s.reverb.enabled },
    { k: 'reverb.dslDepth', label: '  layer depth', unit: 'm', min: 20, max: 1500, step: 10, when: s => s.reverb.enabled && s.reverb.dslEnabled },
    { k: 'reverb.dslThickness', label: '  layer thickness', unit: 'm', min: 10, max: 600, step: 10, when: s => s.reverb.enabled && s.reverb.dslEnabled },
    { k: 'reverb.dslSv', label: '  layer Sv', unit: 'dB', min: -90, max: -40, step: 1, when: s => s.reverb.enabled && s.reverb.dslEnabled },
    { k: 'reverb.DTrev', label: 'Reverb detection threshold', unit: 'dB', min: -5, max: 20, step: 0.5, when: s => s.reverb.enabled, hint: 'Echo-to-reverb ratio needed for 50% PD. Processing gain does not help against reverb.' },
  ] },
  { id: 'det', title: 'Detection model', items: [
    { k: 'det.mode', label: 'Detection threshold', type: 'select', options: [['theory', 'From Pfa and B·T (energy detector)'], ['manual', 'Manual DT']] },
    { k: 'det.pfaExp', label: 'False alarm prob. (10^-x)', min: 1, max: 9, step: 1, when: s => s.det.mode === 'theory' },
    { k: 'det.T', label: 'Integration time', unit: 's', min: 0.1, max: 600, log: true, when: s => s.det.mode === 'theory' },
    { k: 'det.manualDT', label: 'Detection threshold DT', unit: 'dB', min: -30, max: 30, step: 0.5, when: s => s.det.mode === 'manual' },
    { k: 'det.procGain', label: 'Passive processing gain', unit: 'dB', min: 0, max: 30, step: 0.5 },
    { k: 'det.activeLoss', label: 'Active processing loss', unit: 'dB', min: 0, max: 30, step: 0.5 },
    { k: 'det.sigma', label: 'Level uncertainty (σ)', unit: 'dB', min: 0, max: 14, step: 0.5, hint: 'Propagation and target fluctuation. Higher = flatter PD curve.' },
    { k: 'det.threshold', label: 'Range PD threshold', unit: '%', min: 5, max: 99, step: 1 },
  ] },
  { id: 'ocean', title: 'Water column', open: true, items: [
    { k: 'ocean.preset', label: 'Preset', type: 'select', options: [...opts(OCEAN_PRESETS), ['', 'Imported profile']] },
    { type: 'note', id: 'oceanImported', text: s => nciOceanLabel(s) + '. Choose a preset to go back.', when: s => !!nciOceanLabel(s) },
    { k: 'ocean.mode', label: 'Profile editing', type: 'select', options: [['parametric', 'Sliders (parametric)'], ['points', 'Draggable points on the profile plots']] },
    { type: 'button', label: 'Reset points from sliders', action: 'resampleNodes', when: s => s.ocean.mode === 'points' },
    { k: 'ocean.surfaceTemp', label: 'Surface temperature', unit: '°C', min: -2, max: 32, step: 0.5 },
    { k: 'ocean.mixedLayerDepth', label: 'Mixed layer depth', unit: 'm', min: 0, max: 600, step: 5, hint: 'Surface duct forms when this is deep and isothermal' },
    { k: 'ocean.mlGradient', label: 'Mixed layer gradient', unit: '°C/100 m', min: -1, max: 1, step: 0.05 },
    { k: 'ocean.thermoclineThickness', label: 'Thermocline thickness', unit: 'm', min: 5, max: 1200, step: 5 },
    { k: 'ocean.deepTemp', label: 'Deep temperature', unit: '°C', min: -2, max: 25, step: 0.5 },
    { k: 'ocean.deepGradient', label: 'Deep gradient', unit: '°C/km', min: -2, max: 1, step: 0.05 },
    { k: 'ocean.surfaceSalinity', label: 'Surface salinity', unit: 'ppt', min: 20, max: 40, step: 0.1 },
    { k: 'ocean.deepSalinity', label: 'Deep salinity', unit: 'ppt', min: 30, max: 40, step: 0.1 },
    { k: 'ocean.features.0.enabled', label: 'Layer A (cold/warm lens)', type: 'check' },
    { k: 'ocean.features.0.depth', label: '  depth', unit: 'm', min: 0, max: 6000, step: 10, when: feat(0) },
    { k: 'ocean.features.0.thickness', label: '  thickness', unit: 'm', min: 10, max: 1000, step: 10, when: feat(0) },
    { k: 'ocean.features.0.dT', label: '  ΔT', unit: '°C', min: -8, max: 8, step: 0.1, when: feat(0) },
    { k: 'ocean.features.1.enabled', label: 'Layer B', type: 'check' },
    { k: 'ocean.features.1.depth', label: '  depth', unit: 'm', min: 0, max: 6000, step: 10, when: feat(1) },
    { k: 'ocean.features.1.thickness', label: '  thickness', unit: 'm', min: 10, max: 1000, step: 10, when: feat(1) },
    { k: 'ocean.features.1.dT', label: '  ΔT', unit: '°C', min: -8, max: 8, step: 0.1, when: feat(1) },
    { k: 'ocean.features.2.enabled', label: 'Layer C', type: 'check' },
    { k: 'ocean.features.2.depth', label: '  depth', unit: 'm', min: 0, max: 6000, step: 10, when: feat(2) },
    { k: 'ocean.features.2.thickness', label: '  thickness', unit: 'm', min: 10, max: 1000, step: 10, when: feat(2) },
    { k: 'ocean.features.2.dT', label: '  ΔT', unit: '°C', min: -8, max: 8, step: 0.1, when: feat(2) },
  ] },
  { id: 'rangedep', title: 'Range dependence (front / eddy)', items: [
    { type: 'note', id: 'rdMapNote', when: mapFeats, warn: true, text: s => { const n = activeFeatures(s.area).length; return `${n} front${n > 1 ? 's / eddies are' : ' / eddy is'} placed on the map (Plan view, Ocean tab). The section follows the map water along its bearing, so the section-only settings below are switched off while map features exist.`; } },
    { type: 'note', id: 'rdTip', when: s => !mapFeats(s), text: () => 'Tip: fronts and eddies placed on the map (Plan view, Ocean tab) shape every bearing of the plan view and this section. The settings here apply to this section only.' },
    { k: 'rangeDep.enabled', label: 'Enable range-dependent water', type: 'check' },
    { k: 'rangeDep.mode', label: 'Kind', type: 'select', options: [['front', 'Front (main water, then far water)'], ['eddy', 'Eddy (a lens of far water)']], when: s => s.rangeDep.enabled },
    { k: 'rangeDep.center', label: 'Front / eddy range', dim: 'underwater', min: 1000, max: 200000, step: 500, when: s => s.rangeDep.enabled, hint: 'Front: the water changes from the main profile to the far profile here. Eddy: centre of the lens.' },
    { k: 'rangeDep.width', label: 'Transition width / eddy width', dim: 'underwater', min: 2000, max: 100000, step: 500, when: s => s.rangeDep.enabled, hint: 'Front: width of the transition. Eddy: full width at half strength.' },
    { k: 'rangeDep.far.preset', label: 'Far water preset', type: 'select', options: opts(OCEAN_PRESETS), when: s => s.rangeDep.enabled },
    { k: 'rangeDep.far.surfaceTemp', label: 'Far surface temperature', unit: '°C', min: -2, max: 32, step: 0.5, when: s => s.rangeDep.enabled },
    { k: 'rangeDep.far.mixedLayerDepth', label: 'Far mixed layer depth', unit: 'm', min: 0, max: 600, step: 5, when: s => s.rangeDep.enabled },
    { k: 'rangeDep.far.thermoclineThickness', label: 'Far thermocline thickness', unit: 'm', min: 5, max: 1200, step: 5, when: s => s.rangeDep.enabled },
    { k: 'rangeDep.far.deepTemp', label: 'Far deep temperature', unit: '°C', min: -2, max: 25, step: 0.5, when: s => s.rangeDep.enabled },
    { type: 'button', label: 'Move this front / eddy to the map', action: 'migrateRangeDep', when: s => s.rangeDep.enabled && (s.area.features || []).length < MAX_FEATURES, hint: 'Places it on the map along the current section bearing (same range, width and far water) and switches the section-only setting off.' },
  ] },
  { id: 'bathy', title: 'Seabed type', items: [
    { k: 'bathy.bottomType', label: 'Bottom type', type: 'select', options: opts(BOTTOM_TYPES) },
    { k: 'bathy.bottomScatterOffset', label: 'Bottom backscatter offset', unit: 'dB', min: -20, max: 20, step: 1, hint: 'Adds to the Lambert backscatter for the bottom type' },
    { k: 'bathy.bottomExtraLoss', label: 'Extra loss per bounce', unit: 'dB', min: 0, max: 15, step: 0.5, hint: 'Roughness, layering, shear (not modelled)' },
  ] },
  { id: 'view', title: 'Display & numerics', items: [
    { k: 'view.zPlot', label: 'Plot depth limit', unit: 'm', min: 100, max: 6000, step: 50, hint: 'Zoom the depth axis on the upper ocean' },
    { k: 'view.rmax', label: 'Maximum range', dim: 'underwater', min: 2000, max: 200000, step: 1000 },
    { k: 'units.underwater', label: 'Underwater range units', type: 'select', options: [['kyd', 'Kiloyards (kyd)'], ['km', 'Kilometres'], ['nm', 'Nautical miles'], ['m', 'Metres']], hint: 'Depth is metres, surface distance nautical miles, altitude feet, speed knots (as agreed).' },
    { k: 'view.quality', label: 'Resolution', type: 'select', options: [['draft', 'Draft (fast)'], ['standard', 'Standard'], ['fine', 'Fine (slow)']], hint: 'Measured error against a converged solution (90th percentile): Draft about 3–4 dB, Standard about 2.5 dB, Fine about 1 dB. Medians are all under 0.5 dB. Errors cluster at caustics and shadow-zone edges.' },
    { k: 'view.nRays', label: 'Rays drawn', min: 5, max: 161, step: 2 },
    { k: 'view.maxAngle', label: 'Ray fan half-angle', unit: '°', min: 2, max: 80, step: 1 },
    { k: 'view.shadowFloor', label: 'Shadow-zone leakage', unit: 'dB below spherical', min: 10, max: 60, step: 1, hint: 'Floor standing in for diffraction/scattering' },
  ] },
];

// parametric ocean controls are only shown in slider mode
for (const sec of SCHEMA) if (sec.id === 'rangedep') for (const it of sec.items) if (it.k) it.off = mapFeats;
for (const sec of SCHEMA) if (sec.id === 'ocean') for (const it of sec.items) {
  if (it.k && it.k !== 'ocean.preset' && it.k !== 'ocean.mode') { const w = it.when; it.when = s => s.ocean.mode === 'parametric' && (!w || w(s)); }
}
export const getPath = (o, p) => p.split('.').reduce((a, k) => a[k], o);
export function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; }

const fmt = (v, step) => { if (typeof v !== 'number') return v; const d = step && step < 1 ? Math.min(3, Math.ceil(-Math.log10(step))) : (Math.abs(v) < 100 ? 1 : 0); return Number(v.toFixed(Math.abs(v) >= 100 ? 0 : d)).toString(); };

export function buildControls(root, state, onChange, onAction) {
  const rows = [];
  for (const sec of SCHEMA) {
    const d = document.createElement('details'); d.className = 'sec'; d.open = !!sec.open; d.dataset.rail = sec.id;
    d.innerHTML = `<summary>${sec.title}</summary>`;
    const body = document.createElement('div'); body.className = 'secbody'; d.appendChild(body);
    for (const it of sec.items) {
      const row = document.createElement('div'); row.className = 'row'; const id = 'c_' + (it.k || it.action || it.id).replace(/\./g, '_');
      let input, num;
      if (it.type === 'note') {
        row.className = 'row note' + (it.warn ? ' warn' : ''); row.id = 'c_' + it.id; row.setAttribute('role', 'note');
      } else if (it.type === 'button') {
        input = document.createElement('button'); input.type = 'button'; input.textContent = it.label; input.id = id; row.appendChild(input);
        if (it.hint) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = it.hint; row.appendChild(h); }
        input.addEventListener('click', () => onAction(it.action));
      } else if (it.type === 'select') {
        row.innerHTML = `<label for="${id}">${it.label}</label><select id="${id}"></select>${it.hint ? `<div class="hint">${it.hint}</div>` : ''}`;
        input = row.querySelector('select');
        for (const [v, l] of it.options) { const o = document.createElement('option'); o.value = v; o.textContent = l; input.appendChild(o); }
        input.addEventListener('change', () => onChange(it.k, input.value));
      } else if (it.type === 'check') {
        row.className = 'row check'; row.innerHTML = `<input type="checkbox" id="${id}"><label for="${id}">${it.label}</label>`;
        input = row.querySelector('input'); input.addEventListener('change', () => onChange(it.k, input.checked));
      } else {
        row.innerHTML = `<label for="${id}">${it.label}</label><div class="slide"><input type="range" id="${id}" aria-label="${it.label}"><input type="number" id="${id}_n" aria-label="${it.label} value"><span class="unit">${it.unit || ''}</span></div>${it.hint ? `<div class="hint">${it.hint}</div>` : ''}`;
        input = row.querySelector('input[type=range]'); num = row.querySelector('input[type=number]');
        const fac = () => (it.dim ? unitFactor(it.dim) : 1);                 // SI units per displayed unit
        const dstep = () => (it.dim ? niceStep(it.dim, it.step) : it.step);
        const toSI = (disp) => { let v = disp * fac(); const mx = typeof it.max === 'function' ? it.max(state) : it.max; return Math.min(mx, Math.max(it.min, v)); };
        input.addEventListener('input', () => {
          const v = it.log ? it.min * Math.pow(it.max / it.min, input.value / 1000) : parseFloat(input.value);
          const vv = it.log ? Number(v.toPrecision(3)) : v;   /* 3 significant figures: rounding to 0.01 made 5-15 ms pulses impossible (review 2026-11-19) */ num.value = fmt(vv, dstep()); onChange(it.k, toSI(vv), true);
        });
        input.addEventListener('change', () => onChange(it.k, null, false, true));
        num.addEventListener('change', () => { let v = parseFloat(num.value); if (isNaN(v)) return; onChange(it.k, toSI(v), false, true); });
      }
      body.appendChild(row); rows.push({ it, row, input, num });
    }
    root.appendChild(d);
  }
  const refresh = () => {
    for (const { it, row, input, num } of rows) {
      row.hidden = it.when ? !it.when(state) : false;
      if (it.type === 'note') { if (!row.hidden) row.textContent = it.text(state); continue; }
      if (it.type === 'button') continue;
      { const off = !!(it.off && it.off(state)); input.disabled = off; if (num) num.disabled = off; row.classList.toggle('off', off); }
      const v = getPath(state, it.k);
      if (it.type === 'select') input.value = v;
      else if (it.type === 'check') input.checked = !!v;
      else {
        const max = typeof it.max === 'function' ? it.max(state) : it.max;
        if (it.dim) {                                                       // value stored in SI, shown in the preferred unit
          const f = unitFactor(it.dim), st = niceStep(it.dim, it.step), dv = v / f;
          const dmin = Math.ceil(it.min / f / st - 1e-9) * st, dmax = Math.floor(max / f / st + 1e-9) * st;
          input.min = dmin; input.max = dmax; input.step = st; input.value = dv;
          num.min = dmin; num.max = dmax; num.step = st; num.value = fmt(dv, st);
          row.querySelector('.unit').textContent = unitLabel(it.dim);
        } else if (it.log) { input.min = 0; input.max = 1000; input.step = 1; input.value = 1000 * Math.log(v / it.min) / Math.log(max / it.min);
          num.min = it.min; num.max = max; num.step = it.step || 'any'; num.value = fmt(v, it.step); }
        else { input.min = it.min; input.max = max; input.step = it.step; input.value = v;
          num.min = it.min; num.max = max; num.step = it.step || 'any'; num.value = fmt(v, it.step); }
      }
    }
  };
  return { refresh };
}
