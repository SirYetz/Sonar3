// DEV ONLY (never bundled): a contract-shaped stand-in for src/sim/plannerScreen.js (docs/PLANNER_V2_CONTRACT.md) used while the engine is
// being written. Browser checks inject this file with addInitScript; it sets globalThis.__pscDevEngine, which ui/planner2.js uses only when the
// real engine is not in the build (or when __pscDevEngine.force is true). Numbers are fake but deterministic from the seed and the unit list.
(function () {
  const NM = 1852, KN = 0.514444;
  const rng = s => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const wilson = (k, n) => { const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; };
  const light = p => (p >= 0.9 ? 'green' : p < 0.7 ? 'red' : 'amber');
  function pscDefaultProblem(state) {
    const P = state.platforms || [], blue = P.filter(p => p.side === 'blue'), ships = blue.filter(p => p.kind === 'surface');
    const hvu = ships.find(p => p.cls === 'merchant') || ships[0] || null;
    const red = P.filter(p => p.side === 'red' && p.kind === 'submarine');
    return { hvuId: hvu ? hvu.id : null, forceIds: blue.filter(p => !hvu || p.id !== hvu.id).map(p => p.id),
      transit: { courseDeg: hvu ? Math.round(hvu.course || 0) : 0, speedKn: hvu ? Math.round((hvu.speed || 0) / KN) : 12, durationH: 4 },
      constraints: { emcon: 'active-allowed', minSepNm: 1.5, maxStationNm: 8, helo: { available: true, maxAirborne: 1 }, buoys: { available: true }, torpedoDefenceNm: 3 },
      threat: { classes: red.length ? red.map(p => p.cls || 'submarineDiesel') : ['submarineDiesel'], count: Math.max(1, red.length), from: 'any' },
      uncertainty: { layerDepthM: 20, frontNm: 3, seaState: 1, threatStartSpread: 'wide' }, effort: 'quick', seed: 1 };
  }
  function pscValidateProblem(p) { const w = []; if (!p.hvuId) w.push('No HVU chosen: pick the unit to protect.'); if (!p.forceIds.length) w.push('No escorts: the HVU sails alone.'); return { problem: p, warnings: w }; }
  function assess(state, p, bias, seed) {
    const r = rng(seed + bias * 1000), n = 200, base = 0.62 + bias + 0.04 * (p.forceIds.length) + (p.constraints.emcon === 'passive' ? -0.06 : 0);
    const ps = Math.max(0.2, Math.min(0.98, base + (r() - 0.5) * 0.04)), k = Math.round(ps * n), [lo, hi] = wilson(k, n);
    const pe = Math.min(0.99, ps + 0.05), [elo, ehi] = wilson(Math.round(pe * n), n);
    const raw = Array.from({ length: 12 }, (_, i) => (i >= 3 && i <= 5 ? 3 : i === 8 ? 2 : 0.4) * (0.5 + r()) * (1 - bias)), tot = raw.reduce((a, b) => a + b, 0);
    const words = ['ahead', 'starboard bow', 'starboard bow', 'starboard beam', 'starboard quarter', 'starboard quarter', 'astern', 'port quarter', 'port quarter', 'port beam', 'port bow', 'port bow'];
    const sectors = raw.map((v, i) => ({ fromDeg: i * 30, toDeg: i * 30 + 30, attackShare: v / tot, detectShare: Math.min(1, 0.3 + r() * 0.6), text: `${Math.round(100 * v / tot)} % of attacks from the ${words[i]}` }));
    const attacks = Array.from({ length: 40 }, () => { const s = sectors[Math.floor(r() * 12)]; return { relBrgDeg: s.fromDeg + r() * 30, rangeKyd: 4 + r() * 8, depthM: 60 + r() * 200, outcome: r() < 0.3 ? 'hit' : 'miss' }; });
    const blindspots = [
      { kind: 'environment', sector: { fromDeg: 120, toDeg: 150 }, depthBand: 'below layer', share: 0.12 * (1 - bias), text: 'Below the layer on the starboard quarter the surface ships cannot hear a slow submarine', fix: null },
      { kind: 'needs-assets', sector: { fromDeg: 240, toDeg: 270 }, depthBand: 'below layer', share: 0.07, text: 'Port beam below the layer is covered only by the dipping sonar when it is not refuelling', fix: 'A second helicopter keeps a dipper on the port beam: HVU survival +4 points' },
      { kind: 'closable', sector: { fromDeg: 150, toDeg: 180 }, depthBand: 'above layer', share: 0.05, text: 'Astern gap between the towed arrays', fix: 'Move Escort 3 to 180° 3 nm' }];
    return { hvu: { pSurvive: ps, lo, hi, n }, escorts: { pAllSurvive: pe, expectedLost: (1 - pe) * 1.3, lo: elo, hi: ehi }, light: light(ps), sectors,
      depthBands: [{ band: 'above layer', attackShare: 0.3 }, { band: 'below layer', attackShare: 0.55 }, { band: 'deep', attackShare: 0.15 }], blindspots, attacks };
  }
  function planFor(state, p, variant) {
    const P = state.platforms || [], brg = { 0: [0, 60, 300, 180], 1: [30, 330, 180, 90], 2: [0, 90, 270, 180] }[variant];
    return { units: p.forceIds.map((id, i) => { const u = P.find(q => q.id === id) || {}; const helo = u.kind === 'helicopter';
      return { id, station: helo ? null : { relBrgDeg: brg[i % 4], rangeNm: variant === 1 ? 2.5 : 4 + (i % 2) },
        sensors: helo ? [{ kind: 'dip', mode: 'active', depthM: 150, freqHz: 4000 }] : [{ kind: u.sonar && u.sonar.preset === 'vds' ? 'vds' : 'hull', mode: variant === 2 || p.constraints.emcon === 'passive' ? 'passive' : 'active', depthM: u.sonar && u.sonar.preset === 'vds' ? 120 : 8, freqHz: 3000 }],
        helo: helo ? { pattern: variant === 1 ? 'dip-flank' : 'dip-ahead', intervalMin: 20 } : null }; }), phases: [] };
  }
  function pscAssess(state, p) { return assess(state, p, 0, p.seed || 1); }
  function pscOptimise(state, p, opts = {}) {
    const total = { quick: 6, balanced: 12, thorough: 24 }[p.effort] || 6; let done = 0;
    const t0 = Date.now();
    return new Promise(res => {
      const step = () => {
        if (opts.shouldStop && opts.shouldStop()) { done = total; }
        done++; if (opts.onProgress) opts.onProgress({ phase: done < total * 0.6 ? 'search' : done < total * 0.85 ? 'confirm' : 'reasons', done: Math.min(done, total), total, best: 0.8 + 0.1 * done / total });
        if (done < total) { setTimeout(step, 120); return; }
        const cur = assess(state, p, 0, p.seed || 1), rec = assess(state, p, 0.2, p.seed || 1), a1 = assess(state, p, 0.12, (p.seed || 1) + 7), a2 = assess(state, p, 0.15, (p.seed || 1) + 9);
        const pct = v => Math.round(v * 100) + ' %';
        const names = id => ((state.platforms || []).find(q => q.id === id) || { name: id }).name;
        res({ current: cur, recommended: { plan: planFor(state, p, 0), assessment: rec },
          alternatives: [{ label: 'Tight screen', plan: planFor(state, p, 1), assessment: a1 }, { label: 'Passive only', plan: planFor(state, p, 2), assessment: a2 }],
          headline: `Put the variable-depth sonars on the bows and the helicopter dipping ahead: HVU survival ${pct(cur.hvu.pSurvive)} -> ${pct(rec.hvu.pSurvive)}.`,
          reasons: [
            { text: `${names(p.forceIds[0])} on the starboard bow at 4 nm covers the sector most attacks come from: without it HVU survival falls 9 points`, deltaHvu: 0.09, deltaEscort: 0.02, unitIds: [p.forceIds[0]], kind: 'station' },
            { text: 'Variable-depth sonars set below the layer (120 m) hear a slow submarine 3 kyd further: without it HVU survival falls 6 points', deltaHvu: 0.06, deltaEscort: 0.01, unitIds: p.forceIds.slice(0, 2), kind: 'sensor' },
            { text: 'Helicopter dipping 8 nm ahead every 20 min catches approaches from ahead: without it HVU survival falls 4 points', deltaHvu: 0.04, deltaEscort: 0.03, unitIds: p.forceIds.slice(-1), kind: 'helo' },
            { text: 'Active sonar allowed: 2 points', deltaHvu: 0.02, deltaEscort: 0, unitIds: [], kind: 'emcon' }],
          residual: rec.blindspots.slice(0, 2),
          constraintCosts: [{ constraint: 'emcon', text: `Passive only (EMCON): HVU survival ${pct(rec.hvu.pSurvive)} -> ${pct(a2.hvu.pSurvive)}`, deltaHvu: a2.hvu.pSurvive - rec.hvu.pSurvive }, { constraint: 'maxStationNm', text: 'Stations out to 12 nm instead of 8: HVU survival +1 point', deltaHvu: 0.01 }],
          sensitivity: [{ assumption: 'layerDepthM', text: `Layer 20 m deeper: HVU survival ${pct(rec.hvu.pSurvive)} -> ${pct(rec.hvu.pSurvive - 0.08)}`, hvu: rec.hvu.pSurvive - 0.08 }, { assumption: 'seaState', text: 'Sea state 2 higher: HVU survival -5 points', hvu: rec.hvu.pSurvive - 0.05 }],
          confidence: 'Moderate: 200 confirmation runs per option; differences under 4 points are within the noise.', trials: { search: 480, confirm: 800 }, runtimeMs: Date.now() - t0,
          disclaimer: 'All platform, sensor and weapon numbers are generic placeholders: the recommendation shows the method, not real-world tactical advice.' });
      };
      setTimeout(step, 50);
    });
  }
  function pscApplyPlan(state, plan) {
    const P = JSON.parse(JSON.stringify(state.platforms)), hvu = P.find(q => q.id === (plan.hvuId || state.__p2hvu)) || P.find(q => q.cls === 'merchant');
    for (const u of plan.units) { const q = P.find(x => x.id === u.id); if (!q) continue;
      if (u.station && hvu) { const b = (hvu.course + u.station.relBrgDeg) * Math.PI / 180; q.x = hvu.x + u.station.rangeNm * NM * Math.sin(b); q.y = hvu.y + u.station.rangeNm * NM * Math.cos(b); q.course = hvu.course; q.speed = hvu.speed; if (q.order) q.order = { ...q.order, course: hvu.course, speed: hvu.speed }; }
      const s = u.sensors && u.sensors[0]; if (s && q.sonar) { q.sonar = { ...q.sonar, depth: s.depthM, SL: s.mode === 'active' ? (q.sonar.SL || 210) : 0 }; } }
    return { platforms: P, orders: [], notes: ['mock apply'] };
  }
  function pscBriefText(r) { return `# Screen brief (mock)\n\n${r.headline}\n\n## Why\n${r.reasons.map(x => '- ' + x.text).join('\n')}\n\n## Residual risk\n${r.residual.map(x => '- ' + x.text).join('\n')}\n\n${r.disclaimer}\n`; }
  globalThis.__pscDevEngine = { pscDefaultProblem, pscValidateProblem, pscAssess, pscOptimise, pscApplyPlan, pscBriefText, mock: true };
})();
