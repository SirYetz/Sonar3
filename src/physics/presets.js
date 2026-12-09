// Illustrative presets only: values are order-of-magnitude placeholders for exploring the tool,
// not validated against any specific platform or species.
export const TARGET_PRESETS = {
  quietSub:   { label: 'Quiet submarine (coated, slow)', TS: 8,  radiated: 100 },
  nuclearSub: { label: 'Submarine (typical, beam aspect)', TS: 15, radiated: 125 },
  oldSub:     { label: 'Older / noisy submarine', TS: 20, radiated: 140 },
  surface:    { label: 'Surface ship (merchant)', TS: 25, radiated: 170 },
  whale:      { label: 'Large whale', TS: 5, radiated: 170 },
  mine:       { label: 'Moored mine', TS: -10, radiated: 0 },
  fish:       { label: 'Fish school', TS: -25, radiated: 60 },
  custom:     { label: 'Custom', TS: 10, radiated: 130 },
};

export const SONAR_PRESETS = {
  hullLF:   { label: 'Hull-mounted LF', f: 3000, B: 300, DI: 22, SL: 215, depth: 6 },
  dipping:  { label: 'Dipping sonar (MF)', f: 5000, B: 500, DI: 15, SL: 205, depth: 60 },
  vds:      { label: 'Variable depth sonar (LF)', f: 1000, B: 100, DI: 18, SL: 215, depth: 100 },
  subBow:   { label: 'Submarine bow array', f: 3000, B: 300, DI: 25, SL: 220, depth: 150 },
  towed:    { label: 'Towed array (passive LF)', f: 200, B: 20, DI: 15, SL: 0, depth: 200 },
  buoy:     { label: 'Sonobuoy (omni, passive)', f: 500, B: 50, DI: 0, SL: 0, depth: 90, beamV: 360 },
  /* v75: generic active sonobuoy for the buoy field designer [placeholder] */
  buoyActive: { label: 'Sonobuoy (omni, active)', f: 6500, B: 200, DI: 0, SL: 205, depth: 90, beamV: 360 },
};

export const OCEAN_PRESETS = {
  midlatSummer: { label: 'Mid-latitude summer', p: { surfaceTemp: 22, mixedLayerDepth: 30, mlGradient: 0, thermoclineThickness: 350, deepTemp: 5, deepGradient: -0.4, surfaceSalinity: 35.5, deepSalinity: 34.8 } },
  midlatWinter: { label: 'Mid-latitude winter (surface duct)', p: { surfaceTemp: 12, mixedLayerDepth: 150, mlGradient: 0, thermoclineThickness: 300, deepTemp: 5, deepGradient: -0.4, surfaceSalinity: 35.0, deepSalinity: 34.8 } },
  tropical: { label: 'Tropical (strong thermocline)', p: { surfaceTemp: 29, mixedLayerDepth: 50, mlGradient: 0, thermoclineThickness: 400, deepTemp: 5, deepGradient: -0.5, surfaceSalinity: 34.8, deepSalinity: 34.7 } },
  isothermal: { label: 'Isothermal (cold, well mixed)', p: { surfaceTemp: 8, mixedLayerDepth: 3000, mlGradient: 0, thermoclineThickness: 100, deepTemp: 8, deepGradient: 0, surfaceSalinity: 35, deepSalinity: 35 } },
  shallowShelf: { label: 'Warm shallow shelf', p: { surfaceTemp: 26, mixedLayerDepth: 15, mlGradient: 0, thermoclineThickness: 30, deepTemp: 20, deepGradient: 0, surfaceSalinity: 34, deepSalinity: 35 } },
  arctic: { label: 'Arctic (cold surface, warm Atlantic layer)', p: { surfaceTemp: -1.7, mixedLayerDepth: 30, mlGradient: 0, thermoclineThickness: 100, deepTemp: -1.0, deepGradient: 0.0, surfaceSalinity: 31.5, deepSalinity: 34.9 },
    features: [{ enabled: true, depth: 300, thickness: 250, dT: 2.2, dS: 0 }] },
};
