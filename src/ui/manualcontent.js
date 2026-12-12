// Training manual content (v76): from no sonar knowledge to fluent use of Sonar TDA. Agreed with the user (2026-12-09): built into the app with a
// PDF download; written for users starting from zero; exercises with model answers (answers in an appendix of the PDF); sonar fundamentals with
// the Section view first. Pure data plus answer functions (no DOM); ui/manual.js renders it on screen and to PDF.
//
// Lesson: { id, title, learn: [what you will be able to do], body: [Block], key: [key points], quiz: [{ q, a }] (self-check, fixed answers),
//           ex: Exercise | null }
// Block: { p } paragraph | { h } sub-heading | { ul } / { ol } lists | { eq } equation lines (monospace) | { note } key idea (shaded) |
//        { warn } caution | { table: { head, rows, w } } | { fig, cap } figure drawn by ui/manual.js | { guide: 'chapter.section', t } link to the guide
// Exercise: { id, title, goal, runs: { key: Run }, steps: [what to do in the app], qs: [{ q, a: (R) => answer text }] }
//   Run: { label, patch (deep-merged into a fresh app state), ocean (preset key) } for the Section, or { label, engage: { scenario, seed, physics,
//   tactics } } / { label, batch: { scenario, seeds, physics, tactics } } for the Engagement. R[key] is the computed result (sim/manualcalc.js
//   mcSection, or an engagement summary from ui/manual.js). Model answers are computed from the same model the app runs, when asked for, so the
//   numbers always match this version. Inline marks: **bold**, *italic*, `code`.
// Every number in a scenario is a generic [placeholder]; nothing here is real equipment or doctrine.
import { mcZones, mcTLAt, MC_KYD } from '../sim/manualcalc.js';
import { bpkZAt } from '../data/bathypack.js';
import { oclCellProfile, OCL_READY } from '../data/oceanclim.js';

const MNC_K = MC_KYD;
const mnF1 = v => (Math.round(v * 10) / 10).toFixed(1);
const mnZonesT = z => (z.length ? z.map(([a, b]) => (a < 0.05 ? `out to ${mnF1(b)} kyd` : `${mnF1(a)}–${mnF1(b)} kyd`)).join(', ') : 'none at all');
const mnFurthest = z => (z.length ? z[z.length - 1][1] : 0);
export const mnPctT = p => `${Math.round(p * 100)} %`;
export const MN_TITLE = 'Sonar TDA training manual';
export const MN_SUB = 'From first principles to fluent use';

// ---------------------------------------------------------------- PART 1 ----------------------------------------------------------------
const MNC_P1 = [
  { id: 'sound', title: 'Sound, sonar and the decibel',
    learn: ['Say what sonar is, and the difference between passive and active sonar', 'Do decibel arithmetic in your head', 'Use the units this tool and this manual use'],
    body: [
      { p: 'Light and radio waves die within metres in sea water, but sound travels for tens or even thousands of kilometres. **Sonar** (sound navigation and ranging) is everything we do with that sound: listening for ships and submarines, measuring the sea floor, and finding things by their echoes.' },
      { p: '**Passive sonar** listens. A submarine\'s machinery, propeller and flow noise radiate sound; a passive sensor such as a towed array or a sonobuoy hears it if it arrives loud enough above the background noise. Passive sonar gives a bearing but no direct range, and the target does not know it is being heard. **Active sonar** transmits a pulse (a "ping") and listens for the echo. The time of the echo gives range, so a fix is quicker; but the target hears the ping from much further away than the sonar can hear the echo — it is *counter-detected*.' },
      { p: 'Sound in water travels at about **1,500 m/s**, roughly four and a half times faster than in air. The exact speed changes with temperature, salinity and depth, and those changes bend the sound. Lessons 1.3 and 1.4 are about that bending: it decides where a target can be heard.' },
      { h: 'The decibel' },
      { p: 'Sound levels span enormous ratios, so sonar works in **decibels (dB)**: ten times the base-10 logarithm of a power (intensity) ratio. A level in dB is always *relative to* a reference; underwater it is 1 micropascal (dB re 1 µPa), and source levels are quoted at 1 m from the source.' },
      { eq: ['level (dB) = 10 · log10( I / I_ref )', '+3 dB  = power × 2        −3 dB  = power ÷ 2', '+10 dB = power × 10       −10 dB = power ÷ 10', '+20 dB = power × 100      +30 dB = power × 1000'] },
      { p: 'Decibels turn multiplication into addition, which is why the sonar equation (Lesson 1.2) is just a sum. Two equal noises together are 3 dB louder than one; ten equal noises are 10 dB louder. A **loss** in dB is subtracted: sound that has travelled to a target with a transmission loss of 80 dB arrives 80 dB (a hundred-millionth of the power) below its source level.' },
      { note: 'Rule of thumb: every 3 dB doubles or halves the power, every 10 dB multiplies or divides it by ten. You will rarely need a calculator.' },
      { h: 'Units used in Sonar TDA and in this manual' },
      { table: { head: ['Quantity', 'Unit', 'Notes'], w: [0.32, 0.2, 0.48], rows: [
        ['Underwater range (sensor to submarine)', 'kiloyards (kyd)', '1 kyd = 914.4 m. Sonar ranges and track errors.'],
        ['Surface distance (ship to ship, buoy spacing)', 'nautical miles (nm)', '1 nm = 1,852 m ≈ 2.025 kyd.'],
        ['Depth', 'metres (m)', 'Sonar, target and seabed depths.'],
        ['Altitude', 'feet (ft)', 'Aircraft (display only).'],
        ['Speed', 'knots (kn)', '1 kn = 1 nm per hour ≈ 0.514 m/s.'],
        ['Sound level, loss, noise', 'decibels (dB)', 'Levels re 1 µPa; source levels at 1 m.'],
        ['Frequency', 'hertz (Hz), kilohertz (kHz)', 'Low frequency (LF) travels further; higher frequency gives better bearing accuracy.']] } },
      { guide: 'units.conventions', t: 'Units in the guide' },
    ],
    key: ['Passive sonar listens and is covert; active sonar pings, fixes range quickly and gives itself away.', 'Decibels add: +3 dB doubles the power, +10 dB is ten times.', 'Underwater ranges are in kyd, surface distances in nm, depths in m, speeds in kn.'],
    quiz: [
      { q: 'A noise rises from 70 dB to 80 dB. By what factor has its power grown?', a: 'Ten times (10 dB).' },
      { q: 'Two identical sonobuoys transmit together. How much louder is the pair than one buoy?', a: '3 dB (twice the power).' },
      { q: 'A sonar reports a contact at 10 kyd. How far is that in nautical miles, roughly?', a: 'About 4.9 nm (10 × 914.4 m = 9,144 m; ÷ 1,852 m).' },
      { q: 'Why does active sonar give itself away?', a: 'The target hears the ping one way, while the sonar needs the echo to come back: the ping is far louder at the target than the echo is at the sonar, so the target usually hears it from much further away.' }],
    ex: { id: 'x11', title: 'First look at the Section view', goal: 'Open the default scenario and read a transmission loss and a detection range off the screen.',
      runs: { a: { label: 'Default scenario (variable depth sonar at 100 m, submarine at 150 m, summer water)', patch: {} } },
      steps: ['Press **Load exercise**. The Section view opens: range across, depth down, sonar on the left.', 'Choose the **TL** layer. Hover at 10 kyd on the target depth line (the dashed line at 150 m) and read the transmission loss.', 'Choose **Passive PD (1-way)**. Read the passive detection range in the ranges card (the first number).'],
      qs: [
        { q: 'What is the transmission loss to the target depth at 10 kyd?', a: R => `About ${mnF1(mcTLAt(R.a, 10 * MNC_K))} dB. Roughly 80 dB would be spherical spreading alone (20 log10 of 9,144 m); the rest is absorption and the way the summer layer bends sound away.` },
        { q: 'What is the passive detection range at 50 % probability?', a: R => `About ${mnF1(R.a.row.firstRange1 / MNC_K)} kyd (the first zone). The target is heard passively only close in, in this summer water.` }] } },

  { id: 'equation', title: 'The sonar equation and the chance of detection',
    learn: ['Write the passive and active sonar equations', 'Say what signal excess and figure of merit mean', 'Explain why detection is a probability, not a yes or no'],
    body: [
      { p: 'Whether a sonar hears a target comes down to one sum: how loud the signal is at the sonar compared with the noise it must be heard through. Everything is in decibels, so the terms just add and subtract.' },
      { h: 'Passive' },
      { eq: ['SE = SL − TL − (NL − DI) − DT', '', 'SL  source level: what the target radiates, in the sonar\'s band, at 1 m', 'TL  transmission loss from target to sonar', 'NL  noise level at the sonar, in its band (sea, wind, shipping)', 'DI  directivity index: how much noise the array rejects by listening in one direction', 'DT  detection threshold: the signal-to-noise ratio needed for 50 % detection', 'SE  signal excess: positive = more likely than not to detect'] },
      { p: 'Rearranged, the sum says how much transmission loss the sonar can afford. That allowance is the **figure of merit (FOM)**:' },
      { eq: ['FOM (passive) = SL − (NL − DI) − DT', 'detected (50 %) where TL ≤ FOM'] },
      { p: 'So the passive detection range is simply the range at which the transmission loss first rises above the FOM. Make the target 10 dB quieter and the FOM drops 10 dB; the range falls to wherever the TL is 10 dB less.' },
      { fig: 'tlfom', cap: 'Transmission loss to the target depth in the default scenario (solid), with the passive figure of merit (dashed). Where the curve is below the line the target is more likely than not to be heard.' },
      { h: 'Active' },
      { eq: ['SE = SL − 2·TL + TS − (NL − DI) − DT      (noise-limited)', '', 'SL  the sonar\'s own source level', '2·TL  out to the target and back', 'TS  target strength: how strongly the target echoes'] },
      { p: 'An active sonar\'s figure of merit is per one-way TL: FOM = (SL + TS − (NL − DI) − DT) / 2. Active sonar can also be limited by **reverberation** — echoes from the sea surface, the seabed and the water itself — rather than by noise; Lesson 1.7 covers that.' },
      { h: 'Detection is a probability' },
      { p: 'Sound fluctuates: the same target at the same range is louder one minute and quieter the next, and the detector must keep false alarms rare. Sonar TDA turns signal excess into a **probability of detection (PD)** for one look. At SE = 0 the PD is 50 %. Each extra decibel raises it, but slowly, because the signal fluctuates by several decibels (6 dB standard deviation by default).' },
      { fig: 'pdcurve', cap: 'Probability of detection against signal excess, with the default detector (false-alarm probability 1 in 10,000, 10 s integration, 6 dB fluctuation).' },
      { note: 'A "detection range" is the range at which PD falls below the threshold you choose (50 % by default). It is not a wall: just outside it the chance is a little under half, and well inside it is high but never certain.' },
      { p: 'The Section view also gives **best, likely and worst** ranges. They come from shifting the layer depth, the target depth and the FOM by plausible amounts, because the inputs are never known exactly. Plan on the likely value; brief the worst.' },
      { guide: 'section.spread', t: 'Ranges and the check cards in the guide' },
    ],
    key: ['Passive: SE = SL − TL − (NL − DI) − DT. Active: SE = SL − 2TL + TS − (NL − DI) − DT.', 'The figure of merit is the TL a sonar can afford; the detection range is where TL first exceeds it.', 'PD is a probability: 50 % at SE = 0, rising slowly with each decibel.'],
    quiz: [
      { q: 'A target radiates 125 dB; noise less directivity is 63 dB; the detection threshold is −9 dB. What is the passive FOM?', a: '125 − 63 − (−9) = 71 dB.' },
      { q: 'With that FOM, is the target detected (at 50 %) where the TL is 80 dB?', a: 'No: SE = 71 − 80 = −9 dB, well under 50 %.' },
      { q: 'The target becomes 10 dB quieter. What happens to the FOM and the range?', a: 'The FOM falls by 10 dB; the range shrinks to where the TL is 10 dB lower — often far less than half the range, because TL rises slowly with range.' },
      { q: 'Why does an active sonar\'s TL appear twice?', a: 'The pulse travels out to the target and the echo travels back.' }],
    ex: { id: 'x12', title: 'Work the sonar equation', goal: 'Read the figure of merit and see the detection range follow it when the target gets quieter.',
      runs: { a: { label: 'Default scenario (target radiates 125 dB)', patch: {} }, b: { label: 'Quieter target (110 dB)', patch: { target: { radiated: 110 } } } },
      steps: ['Load exercise A. Open the **Check** card (or hover the ranges card) to read the passive and active figures of merit.', 'Read the passive detection range.', 'Load exercise B (the same scene with a target radiating 110 dB) and read both again.'],
      qs: [
        { q: 'What are the passive and active figures of merit in A?', a: R => `Passive about ${mnF1(R.a.fom1)} dB, active about ${mnF1(R.a.fom2)} dB (per one-way TL). Noise in band ${mnF1(R.a.nl.NL)} dB, detection threshold ${mnF1(R.a.pd.DT50)} dB (negative because 10 s of integration at 100 Hz bandwidth gives a large processing gain).` },
        { q: 'How far does the passive range fall when the target is 15 dB quieter (B)?', a: R => `From ${mnF1(R.a.row.firstRange1 / MNC_K)} kyd to ${mnF1(R.b.row.firstRange1 / MNC_K)} kyd. The FOM drops by exactly 15 dB (to ${mnF1(R.b.fom1)} dB); the range falls much more than in proportion because close in the TL rises steeply.` },
        { q: 'Did the active range change between A and B? Why?', a: R => `No: ${mnF1(R.a.row.firstRange2 / MNC_K)} kyd in both. The target's radiated noise is not in the active equation; the echo depends on the sonar's source level and the target strength.` }] } },

  { id: 'ssp', title: 'Sound speed and the shape of the ocean',
    learn: ['Say how temperature, salinity and pressure set the speed of sound', 'Recognise a mixed layer, a thermocline and the deep sound channel on a profile', 'Find the layer depth in the Section view'],
    body: [
      { p: 'The speed of sound rises with **temperature** (about 3 to 4 m/s per °C near the surface), with **salinity** (about 1.3 m/s per part per thousand) and with **pressure**, that is depth (about 1.6 m/s per 100 m). Sonar TDA uses the Mackenzie (1981) equation to turn a temperature and salinity profile into a **sound speed profile (SSP)**.' },
      { p: 'A typical open-ocean profile has three parts:' },
      { ul: ['**The mixed layer** at the top, stirred by wind and waves to one temperature. With temperature constant, pressure makes speed rise slowly with depth.', '**The thermocline** below it, where the water cools quickly with depth. Speed falls fast.', '**The deep isothermal water**, cold and steady. Speed rises again with pressure.'] },
      { p: 'The speed is lowest at the bottom of the thermocline (often 600 to 1,200 m deep in mid latitudes). That minimum is the axis of the **deep sound channel**. The depth of the speed maximum near the surface is the **sonic layer depth** — usually called simply the **layer depth**.' },
      { fig: 'ssp', cap: 'Sound speed profiles of the mid-latitude summer and winter presets. Summer: warm surface, layer about 40 m. Winter: deep, well-mixed layer about 160 m.' },
      { note: 'Sound bends toward lower speed. In the mixed layer speed rises with depth, so sound bends back up toward the surface; below the layer speed falls, so sound bends down. That is the whole story of Lesson 1.4.' },
      { p: 'In the app, the profile comes from the **Ocean** settings (a preset, or your own surface temperature, layer depth, thermocline and deep values), from a real **cast** (XBT, CTD or a JJVV message), or from a **NetCDF** ocean file. The profile panel to the left of the Section shows temperature, salinity and sound speed; the layer depth is marked.' },
      { guide: 'physics.soundspeed', t: 'Ocean presets and profiles in the guide' },
    ],
    key: ['Speed rises with temperature, salinity and depth (pressure).', 'Mixed layer, thermocline, deep water; the near-surface speed maximum is the layer depth.', 'Sound bends toward lower speed.'],
    quiz: [
      { q: 'The surface warms by 2 °C on a sunny afternoon. Roughly how much faster is sound there?', a: 'About 7 m/s (3–4 m/s per °C).' },
      { q: 'Why does speed rise with depth inside a well-mixed layer?', a: 'Temperature and salinity are constant, so pressure is the only change, and it raises the speed.' },
      { q: 'What is the layer depth?', a: 'The depth of the near-surface sound speed maximum (the bottom of the mixed layer).' }],
    ex: { id: 'x13', title: 'Summer and winter water', goal: 'Compare two seasons and see the layer depth change the detection range.',
      runs: { a: { label: 'Summer (mid-latitude summer preset)', patch: {} }, b: { label: 'Winter (mid-latitude winter preset)', patch: {}, ocean: 'midlatWinter' } },
      steps: ['Load A. In the profile panel find the layer depth (the speed maximum near the surface). Note the passive range.', 'Load B and do the same.'],
      qs: [
        { q: 'What is the layer depth in each season?', a: R => `Summer about ${R.a.layer} m; winter about ${R.b.layer} m. Winter storms mix the water much deeper.` },
        { q: 'How does the passive detection range of the submarine at 150 m change?', a: R => `From ${mnF1(R.a.row.firstRange1 / MNC_K)} kyd in summer to ${mnF1(R.b.row.firstRange1 / MNC_K)} kyd in winter. In winter both the sonar (100 m) and the target (150 m) are inside the deep layer, where sound is held up instead of being bent away.` }] } },

  { id: 'paths', title: 'How sound travels: ducts, shadows, the seabed and convergence zones',
    learn: ['Name the main propagation paths', 'Say why a target below the layer can be in a shadow zone', 'Explain a surface duct and a convergence zone'],
    body: [
      { p: 'Because sound bends toward lower speed, the shape of the profile decides where sound goes. Picture sound as **rays** leaving the sonar at different angles:' },
      { fig: 'paths', cap: 'The main propagation paths (schematic): surface duct, shadow zone below the layer, bottom bounce, and a convergence zone.' },
      { ul: [
        '**Surface duct.** In the mixed layer rays bend up, reflect off the surface and bend up again: sound is trapped near the surface. A sonar and a target both in the duct can hear each other a long way off. Low frequencies leak out of a thin duct; a rough sea surface scatters sound out of it.',
        '**Shadow zone.** Rays leaving a shallow sonar steeply enough to cross the layer bend down sharply. Just below the layer, some way out, no direct ray arrives: a **shadow zone**. A submarine there is very hard to hear from above the layer. That is why submarines like to sit below the layer, and why ships tow sonars below it.',
        '**Bottom bounce.** Steep rays hit the seabed and reflect. Each bounce loses energy (more over soft mud, less over rock), but it can reach into shadow zones.',
        '**Convergence zone (CZ).** In deep water, rays that dive into the deep sound channel are bent back up by rising pressure and come together near the surface again, typically 30 to 35 nm (about 60 to 70 kyd) away in mid latitudes. A CZ is a narrow ring a few kyd wide where the TL is much lower than spreading alone would give. It needs water deep enough for the rays to turn before they reach the seabed ("depth excess").',
        '**Direct path and reliable acoustic path.** Close in, sound travels more or less straight. A sensor deep in the ocean hears the water above it well over a wide area.'] },
      { note: 'Reading a range: the **first zone** is the area round the sonar out to where detection first fails; beyond it there may be further zones (bottom bounce, CZ). The Section view gives both the first-zone range and the furthest range at which the target is detected.' },
      { p: 'The Section view traces rays through your profile and seabed (the **Rays** layer shows a sample) and adds up the sound at every range and depth to form the TL picture. Shadow zones show as dark bands, ducts as bright tongues near the surface, CZs as bright patches far out.' },
      { guide: 'physics.rays', t: 'Section layers and rays in the guide' },
    ],
    key: ['Sound bends toward lower speed: up in a mixed layer, down below it.', 'Surface duct: trapped near the surface. Shadow zone: below the layer, some way out.', 'Bottom bounce reaches into shadows at a cost; a CZ is a narrow, distant ring in deep water.'],
    quiz: [
      { q: 'Your sonar is at 30 m and the layer is at 80 m. Where should a quiet submarine hide?', a: 'Below the layer, in the shadow zone some way out from the sonar.' },
      { q: 'What does a convergence zone need?', a: 'Deep water: the rays must turn upward (where the speed at depth exceeds the surface speed) before they reach the seabed.' },
      { q: 'Why is a variable depth sonar lowered below the layer?', a: 'To be on the same side of the layer as a submarine hiding below it, out of the shadow.' }],
    ex: { id: 'x14', title: 'Inside and below the surface duct; a convergence zone', goal: 'See the duct trap sound, the layer hide a target, and a CZ appear in deep water.',
      runs: { a: { label: 'Winter water, sonar at 50 m, target at 50 m (both in the duct)', patch: { sonar: { depth: 50 }, target: { depth: 50 } }, ocean: 'midlatWinter' },
        b: { label: 'Winter water, sonar at 50 m, target at 300 m (below the layer)', patch: { sonar: { depth: 50 }, target: { depth: 300 } }, ocean: 'midlatWinter' },
        c: { label: 'Deep water (5,000 m), summer, sonar 50 m, target 100 m, plotted to 75 kyd', patch: { area: { terrain: { depth: 5000 } }, bathy: { depth: 5000 }, view: { rmax: 75 * 914.4 }, sonar: { depth: 50 }, target: { depth: 100 } } } },
      steps: ['Load A and look at the TL picture: the bright tongue near the surface is the duct. Read the passive and active zones.', 'Load B: the same scene with the target below the layer. Read the zones again.', 'Load C. Choose **Active PD (2-way)** and look far out for an isolated green patch.'],
      qs: [
        { q: 'In A, where is the target detected passively and actively?', a: R => `Passive: ${mnZonesT(mcZones(R.a, 1))}. Active: ${mnZonesT(mcZones(R.a, 2))}. Both are in the duct, so the sound is held near the surface.` },
        { q: 'In B (target below the layer), what happens?', a: R => `Passive: ${mnZonesT(mcZones(R.b, 1))}. Active: ${mnZonesT(mcZones(R.b, 2))}. The target sits under the duct; the sound that reaches it has crossed the layer and been bent away.` },
        { q: 'In C, where is the convergence zone?', a: R => { const z = mcZones(R.c, 2), far = z.filter(([a]) => a > 20); return far.length ? `Active detection close in (${mnZonesT(z.filter(([a]) => a <= 20))}), then nothing until a narrow zone at ${far.map(([a, b]) => `${mnF1(a)}–${mnF1(b)} kyd`).join(', ')}: the convergence zone, about ${mnF1(far[0][0] * MNC_K / 1852)} nm out.` : `No convergence zone reaches the threshold here (active zones: ${mnZonesT(z)}).`; } }] } },

  { id: 'reading', title: 'Reading the Section view',
    learn: ['Use the layers (TL, passive PD, active PD, signal excess, sound speed)', 'Read the ranges card: first zone, furthest, best, likely and worst', 'Use the check cards and the model-validity warnings'],
    body: [
      { p: 'The Section view is a slice of ocean from the sensor unit toward the target unit: **range across** (kyd), **depth down** (m), the seabed drawn in. Each layer colours that slice:' },
      { table: { head: ['Layer', 'What it shows', 'Use it to'], w: [0.22, 0.4, 0.38], rows: [
        ['TL', 'Transmission loss (dB) from the sonar to every point', 'See ducts, shadows, bottom bounce and CZs'],
        ['Passive PD (1-way)', 'Chance of hearing a target radiating the set level at each point', 'Find where a quiet target is safe or exposed'],
        ['Active PD (2-way)', 'Chance of detecting the echo (noise and reverberation)', 'Plan active search'],
        ['Signal excess', 'SE in dB (green positive, red negative)', 'See how much margin there is'],
        ['Sound speed', 'c(r, z) and its change from the sonar', 'Check fronts, eddies and the layer along the path']] } },
      { p: 'The dashed line is the **target depth**. The **ranges card** reads the target-depth row: the passive (1-way) and active (2-way) **first-zone** ranges, then the **furthest** range at which detection is achieved (which includes CZs and bottom-bounce zones). Below it, **best / likely / worst** shows the spread from shifting the layer depth, target depth and FOM.' },
      { p: 'The **check cards** explain a number: "Both directions" compares the sonar hearing the target with the target hearing the sonar; the Engagement check compares a contact with what this sensor should have heard. **Model validity** warns when the inputs leave the range where the model is trustworthy (for example a frequency too low for the ray method in shallow water, or a profile that stops above the seabed).' },
      { note: 'Always read three things together: the first-zone range (what you can rely on), the furthest range (what you might get), and the warnings (whether to trust either).' },
      { p: 'Hover anywhere to read TL, PD, SE and the sound speed at that point. **Compare** pins the current picture as A and shows B beside it. **Field log** records predicted against observed ranges when you test the tool at sea.' },
      { guide: 'section.overview', t: 'The Section view in the guide' },
    ],
    key: ['TL for the physics, PD for the answer, SE for the margin.', 'First zone: dependable; furthest: possible; best/likely/worst: the spread.', 'Read the warnings before trusting a number.'],
    quiz: [
      { q: 'The first-zone range is 3 kyd and the furthest is 38 kyd. What does that tell you?', a: 'The target is reliably heard only out to 3 kyd; there are isolated zones further out (here bottom bounce) where it may be heard, with gaps between.' },
      { q: 'Which layer shows whether the sonar is in the same duct as the target?', a: 'TL (or sound speed): the duct shows as a bright band of low TL near the surface.' }],
    ex: { id: 'x15', title: 'First zone, furthest range and the spread', goal: 'Read every range the Section gives for one scene.',
      runs: { a: { label: 'Default scenario', patch: {} } },
      steps: ['Load the exercise and choose **Active PD (2-way)**.', 'Read the active first-zone range and the furthest range from the ranges card.', 'Find the far zones on the picture.'],
      qs: [
        { q: 'What are the active first-zone and furthest ranges?', a: R => { const z = mcZones(R.a, 2); return `First zone ${mnF1(R.a.row.firstRange2 / MNC_K)} kyd; furthest ${mnF1(mnFurthest(z))} kyd. The zones are: ${mnZonesT(z)}.`; } },
        { q: 'What carries the echo out to the far zones?', a: () => 'Bottom bounce: in 3,000 m of water the steep rays reflect off the seabed and come back up there. The gaps between are shadow, so a contact there will come and go.' }] } },

  { id: 'factors', title: 'What changes a range: depth, frequency, noise and the target',
    learn: ['Predict the effect of sonar and target depth', 'Explain the trade between frequency, absorption and noise', 'Say how noise and target loudness change the range'],
    body: [
      { h: 'Depth' },
      { p: 'Being on the same side of the layer as the target matters more than almost anything. A hull sonar in the mixed layer hears a target in the layer well and one below it badly; a variable depth sonar or a towed array below the layer reverses that. Close to the surface the **surface image** — the reflected sound arriving out of phase with the direct sound — also weakens shallow paths at low frequency.' },
      { h: 'Frequency' },
      { p: 'Sea water absorbs sound more at higher frequency: about 0.06 dB/km at 1 kHz but about 1 dB/km at 10 kHz (Francois-Garrison). Over long ranges low frequencies win. But **ambient noise falls with frequency**, and arrays of a given size are more directive at higher frequency. So a higher frequency can give a longer range at short distances. Real targets also radiate less at higher frequencies, which the single "radiated noise in band" setting does not model by itself — set it for the band you choose.' },
      { h: 'Noise' },
      { p: 'Noise comes from the sea surface (wind), distant shipping, and your own platform. Every decibel of extra noise is a decibel off the figure of merit. **Wind** matters most above about 1 kHz, **shipping** below it.' },
      { h: 'The target' },
      { p: 'A quieter target (lower radiated level) or a smaller echo (lower target strength) takes decibels off the FOM in the same way. Because TL grows slowly with range far out, a few decibels can halve a range — or, in a duct, change it very little.' },
      { note: 'A useful habit: before trusting a range, ask what one more and one fewer decibel would do. The best/likely/worst spread does this for you.' },
      { guide: 'section.frequency', t: 'Frequency sweep and specific frequencies in the guide' },
    ],
    key: ['Same side of the layer as the target first; depth before power.', 'Absorption rises with frequency, noise falls: the best frequency depends on the range.', 'Each dB of noise or target quietening comes straight off the FOM.'],
    quiz: [
      { q: 'Why might a 7 kHz sonar out-range a 1 kHz one at short range?', a: 'Ambient noise is lower and the array more directive at 7 kHz; absorption has not yet built up over a short path.' },
      { q: 'Shipping noise rises by 5 dB. What happens to the passive FOM?', a: 'It falls by about 5 dB where shipping dominates the noise (low frequencies).' }],
    ex: { id: 'x16', title: 'Frequency and a quiet target', goal: 'See frequency and target loudness move the passive range, and why.',
      runs: { a: { label: 'Default (1 kHz)', patch: {} }, b: { label: '7 kHz, same target and noise settings', patch: { sonar: { f: 7000 } } } },
      steps: ['Load A and note the passive range and FOM.', 'Load B (only the frequency changed) and note them again. Look at the TL at 10 and 30 kyd in both.'],
      qs: [
        { q: 'How do the noise level and the passive FOM change from 1 kHz to 7 kHz?', a: R => `Noise in band falls from ${mnF1(R.a.nl.NL)} dB to ${mnF1(R.b.nl.NL)} dB, so the FOM rises from ${mnF1(R.a.fom1)} dB to ${mnF1(R.b.fom1)} dB (the same radiated level in band is assumed).` },
        { q: 'And the TL and the range?', a: R => `TL at 10 kyd: ${mnF1(mcTLAt(R.a, 10 * MNC_K))} dB at 1 kHz, ${mnF1(mcTLAt(R.b, 10 * MNC_K))} dB at 7 kHz; at 30 kyd: ${mnF1(mcTLAt(R.a, 30 * MNC_K))} against ${mnF1(mcTLAt(R.b, 30 * MNC_K))} dB. Absorption costs more and more with range. The passive first zone grows from ${mnF1(R.a.row.firstRange1 / MNC_K)} to ${mnF1(R.b.row.firstRange1 / MNC_K)} kyd because, close in, the lower noise outweighs the absorption.` }] } },

  { id: 'active', title: 'Active sonar and reverberation',
    learn: ['Say when active sonar is noise-limited and when reverberation-limited', 'Predict what source level does in each case', 'Weigh active detection against counter-detection'],
    body: [
      { p: 'An active sonar\'s echo competes with two things: **noise** (as for passive) and **reverberation** — its own pulse scattered back by the sea surface, the seabed and the water (fish, plankton, the deep scattering layer). Reverberation grows with the source level, so a louder ping does not help when reverberation is what limits you.' },
      { eq: ['echo level   EL = SL − 2·TL + TS', 'noise-limited:  SE_N = EL − (NL − DI) − DT', 'reverb-limited: SE_R = EL − RL − DT_R', 'combined:       SE = −10·log10( 10^(−SE_N/10) + 10^(−SE_R/10) )'] },
      { p: 'Sonar TDA adds both and shows where reverberation starts to dominate ("reverberation-limited from … kyd" in the ranges card). Shorter pulses and narrower beams reduce reverberation; a quieter, less cluttered sea floor helps; shallow water makes it worse.' },
      { warn: 'Every ping tells a submarine where you are and roughly how far away. Counter-detection range is usually much longer than the active detection range. The Engagement models this: a pinging escort can be counter-fired on.' },
      { guide: 'physics.reverb', t: 'Reverberation in the guide' },
    ],
    key: ['Active SE combines noise and reverberation margins.', 'Louder pings do not help when reverberation-limited.', 'Pinging gives you away: weigh detection against counter-detection.'],
    quiz: [
      { q: 'Your active sonar is reverberation-limited. You raise the source level 6 dB. What changes?', a: 'Very little: the echo and the reverberation both rise by 6 dB.' },
      { q: 'Name two things that reduce reverberation.', a: 'A shorter pulse; a narrower beam; less scattering in the water or a smoother seabed; being further from the boundaries.' }],
    ex: { id: 'x17', title: 'Noise against reverberation', goal: 'Measure how much reverberation costs the active range in this scene.',
      runs: { a: { label: 'Default (reverberation on)', patch: {} }, b: { label: 'Reverberation switched off (noise only)', patch: { reverb: { enabled: false } } } },
      steps: ['Load A, choose Active PD, and read the active zones and where reverberation dominates.', 'Load B (Reverberation off) and read them again.'],
      qs: [
        { q: 'Where is the active sonar reverberation-limited in A?', a: R => (R.a.row.reverbLimitedFrom !== null ? `From ${mnF1(R.a.row.reverbLimitedFrom / MNC_K)} kyd: in this scene reverberation, not noise, sets the active range from close in.` : 'Nowhere: noise limits it throughout.') },
        { q: 'What does reverberation cost?', a: R => `Active first zone ${mnF1(R.a.row.firstRange2 / MNC_K)} kyd with reverberation, ${mnF1(R.b.row.firstRange2 / MNC_K)} kyd without; furthest ${mnF1(mnFurthest(mcZones(R.a, 2)))} against ${mnF1(mnFurthest(mcZones(R.b, 2)))} kyd. Turning reverberation off is a what-if, not a tactic: it shows how much a less cluttered sea or a shorter pulse could gain.` }] } },

  { id: 'shallow', title: 'Shallow water and real ocean data',
    learn: ['Say why shallow water is different', 'Bring a real cast, JJVV message or NetCDF file into the tool', 'Record predicted against observed ranges in the field log'],
    body: [
      { p: 'In shallow water (the continental shelf, under about 200 m) sound bounces repeatedly between the surface and the seabed. The **seabed type** (sand, mud, gravel, rock) decides how much each bounce loses, and ranges are patchy: a ladder of zones rather than one clean first zone. Reverberation is higher because the boundaries are close.' },
      { p: 'The tool\'s ray method is least reliable at low frequency in very shallow water (a few wavelengths deep); the model-validity card says when you are there.' },
      { h: 'Real data' },
      { ul: ['**Casts.** Import an XBT or CTD profile (CSV or text) or paste a **JJVV** (WMO BATHY) message; the profile replaces the preset. A cast that stops above the seabed is extended by holding its last values, and the tool says for how many metres.', '**NetCDF ocean files.** Gridded temperature and salinity (and sea floor depth) for the area: the Section then follows the real water along its bearing.', '**Built in (v78-v80).** Inside 70°E-180°, 50°S-50N the World map gives the area a real seabed (about 1 nm cells) and a monthly average ocean (World Ocean Atlas) without any file: lesson 4.2.', '**Field log.** At sea, record the predicted range, what was actually achieved, and the conditions. Over time this tells you how far to trust the predictions in your waters.'] },
      { note: 'The best prediction is only as good as its profile. A fresh cast near the area beats a climatology preset every time.' },
      { guide: 'scenario.realdata', t: 'Importing casts and JJVV in the guide' },
    ],
    key: ['Shallow water: many bounces, seabed type matters, patchy zones, more reverberation.', 'Use a fresh cast or JJVV message; check the validity warnings.', 'Keep a field log of predicted against observed ranges.'],
    quiz: [{ q: 'Why are ranges in shallow water patchy?', a: 'Sound reaches the target by many paths bouncing between surface and seabed; they reinforce in some places and cancel or lose energy in others.' }],
    ex: { id: 'x18', title: 'A warm, shallow shelf', goal: 'See how shallow water breaks the range into zones.',
      runs: { a: { label: 'Warm shallow shelf, 150 m of water, sonar 40 m, target 80 m, plotted to 40 kyd', patch: { area: { terrain: { depth: 150 } }, bathy: { depth: 150 }, sonar: { depth: 40 }, target: { depth: 80 }, view: { rmax: 40 * 914.4 } }, ocean: 'shallowShelf' } },
      steps: ['Load the exercise. Look at the TL layer: the alternating bright and dark bands are the bounce paths.', 'Read the passive and active zones.'],
      qs: [
        { q: 'List the passive detection zones.', a: R => `${mnZonesT(mcZones(R.a, 1))}: a first zone, then isolated patches.` },
        { q: 'And the active zones?', a: R => `${mnZonesT(mcZones(R.a, 2))}.` }] } },
];

// ---------------------------------------------------------------- PART 2 ----------------------------------------------------------------
const MNC_P2 = [
  { id: 'scenario', title: 'The Scenario map: units, roles and the clock',
    learn: ['Place and edit units on the map', 'Choose the sensor and target units the Section looks along', 'Use the clock and planned routes'],
    body: [
      { p: 'The **Scenario** view is a map of the area (120 nm square by default) with every unit in it: ships, submarines, helicopters, maritime patrol aircraft and sonobuoys. No unit is special. One is the **sensor unit** — its sonar is the one the Section view uses — and one is the **target unit**, toward which the Section looks.' },
      { ul: ['**Add** a unit from the Units tab; drag it on the map; edit its course, speed, depth and sonar.', '**Right-click** (or long-press) a unit for its menu: make it the sensor or target, edit, delete.', '**Routes**: give a unit waypoints; the **clock** runs every unit along its route and records detections over time.', '**Ocean** tab: presets, your own profile, fronts and eddies, a seabed (flat, slope, shelf, seamount or an imported grid).'] },
      { note: 'Build the situation on the Scenario map; then look along any line with the Section view; then let the Planner and the Engagement work on it.' },
      { guide: 'scenario.units', t: 'Units and the map in the guide' },
    ],
    key: ['One map, one unit list: any unit can be the sensor or the target.', 'The Section looks from the sensor unit toward the target unit.', 'The clock runs routes and records detections.'],
    quiz: [{ q: 'You want the Section to show what a helicopter\'s dipping sonar hears. What do you do?', a: 'Make the helicopter the sensor unit (unit menu) and set its sonar to the dipping preset at the dip depth.' }],
    ex: { id: 'x21', title: 'Hull sonar or dipping sonar?', goal: 'Make different units the sensor and see what each one hears of the same target.',
      runs: { a: { label: 'Hull-mounted LF sonar at 6 m, summer water, target 150 m', patch: { sonar: { preset: 'hullLF', f: 3000, B: 300, DI: 22, SL: 215, depth: 6, beamV: 30 } }, ocean: 'midlatSummer' },
        b: { label: 'Dipping sonar (MF) at 150 m, same water and target', patch: { sonar: { preset: 'dipping', f: 5000, B: 500, DI: 15, SL: 205, depth: 150, beamV: 30 } }, ocean: 'midlatSummer' } },
      steps: ['On the Scenario map make the frigate the sensor unit and set its sonar to **Hull-mounted LF** at 6 m; ocean **Mid-latitude summer**; target at 150 m.', 'Read the active first zone in the Section view.', 'Now add a helicopter, make it the sensor unit, set its sonar to **Dipping sonar (MF)** and dip it to 150 m. Read the active first zone again.'],
      qs: [
        { q: 'What are the two active first-zone ranges?', a: R => { const f = m => (m > 0 ? `about ${mnF1(m / MNC_K)} kyd` : 'no first zone at all (the target is in the shadow under the layer)'); return `Hull sonar: ${f(R.a.row.firstRange2)}. Dipping sonar at 150 m: ${f(R.b.row.firstRange2)}.`; } },
        { q: 'Why does the dip depth matter so much in summer water?', a: R => `The warm surface layer (about ${Math.round(R.a.layer)} m here) bends sound from a shallow sonar downward and leaves a shadow under the layer; a sonar lowered below the layer, at the target's depth, avoids that shadow even though it is less powerful.` }] } },

  { id: 'coverage', title: 'Coverage: one sensor and the whole force',
    learn: ['Read a coverage map for one sensor', 'Read force coverage: possible, probable and the gaps', 'Use the search box and "over time"'],
    body: [
      { p: 'The Section view is one bearing. **Coverage** computes many bearings (36 or 72) round a sensor and draws the result on the map: transmission loss, passive PD or active PD at the target depth.' },
      { p: '**Force coverage** combines every sensor on your side: the chance that at least one of them detects, assuming they are independent. It is drawn as a stoplight: green **probable** (at or above the probable threshold, 50 % by default), amber **possible** (above the possible threshold, 10 %), red below. A **search box** gives the share of the box in each colour.' },
      { p: '**Over time** answers a different question: the chance a target moving through the area is heard at least once. It shows two numbers: the best single moment (a floor) and independent looks (a ceiling); the truth lies between, because successive looks at the same target are not independent.' },
      { p: '**Best place for one more sensor** ranks candidate positions by how much green they add.' },
      { guide: 'scenario.coverage', t: 'Coverage overlays in the guide' },
    ],
    key: ['Coverage = many bearings of the Section on the map.', 'Force coverage: green probable, amber possible, red gaps.', 'Over time: best moment (floor) and independent looks (ceiling).'],
    quiz: [{ q: 'Two sensors each give 50 % at a point. What does force coverage show there?', a: '75 % (1 − 0.5 × 0.5), assuming the sensors are independent.' }],
    ex: { id: 'x22', title: 'Force coverage of the default force', goal: 'Find the gaps in a screen.',
      runs: {},
      steps: ['Open the **Scenario** view and the **Coverage** tab. Choose **Force coverage**, passive.', 'Draw a search box round the force. Read the share probable, possible and in the gaps.', 'Use **Best place for one more sensor** and lay it; read the shares again.'],
      qs: [{ q: 'What should adding the extra sensor do?', a: () => 'Raise the probable share most in the biggest red gap next to the force; the ranking lists the gain of each candidate position. If the gain is small everywhere, the force is limited by the water, not by numbers.' }] } },

  { id: 'buoys', title: 'Designing a sonobuoy field',
    learn: ['Choose a barrier, area or ring field for the task', 'Let the physics set spacing, number and depth', 'Plan the drop and the field\'s life'],
    body: [
      { p: 'A sonobuoy is a small expendable sonar dropped by aircraft. Passive buoys listen; active buoys ping. A **field** is a pattern of buoys with one purpose: a **barrier** across a transit route, cover of an **area**, or a **ring** round a datum (where a submarine was last known to be).' },
      { p: 'Spacing comes from one buoy\'s detection range R. Rules of thumb: a barrier with buoys **2R** apart just touches; a triangular area lattice needs about **1.7R** (√3 R) for no gaps. But detection is a probability, and two buoys together hear better than one, so the real answer comes from scoring tracks.' },
      { p: '**Design a field** (Scenario > Sensors and buoys) computes one buoy\'s field for each depth you list, sweeps the number of buoys, scores submarine tracks crossing the barrier (or escaping the datum) and recommends the fewest buoys that meet your goal. It then plans the drop order for your aircraft and tells you how long the whole field listens before the first buoy dies.' },
      { note: 'Laying takes time, and the first buoy starts dying as soon as it lands. A field that takes half the buoy life to lay is half a field.' },
      { guide: 'scenario.buoydesign', t: 'Designing a sonobuoy field in the guide' },
    ],
    key: ['Barrier, area or ring: the purpose sets the shape.', 'Spacing from the physics: about 2R for a barrier, √3 R for an area, then check by scoring.', 'Count the lay time against the buoy life.'],
    quiz: [{ q: 'One buoy hears a target out to 2 kyd. Roughly how far apart should a barrier\'s buoys be?', a: 'About 4 kyd (2R), about 2 nm; the designer will refine it by scoring crossing tracks.' }],
    ex: { id: 'x23', title: 'An active barrier', goal: 'Let the designer size a 20 nm barrier of active buoys.',
      runs: { a: { label: 'One active buoy at 30 m, target at 150 m (default water)', patch: { sonar: { preset: 'buoyActive', f: 6500, B: 200, DI: 0, SL: 205, depth: 30, beamV: 360 } } } },
      steps: ['Open Scenario > **Sensors and buoys** > **Design a field**. Purpose: barrier; size 20 nm; sensor: Sonobuoy (omni, active); listen: active.', 'Press **Design field**. Read one buoy\'s range at each depth and the recommendation.', 'Click other rows of the table to see the trade between buoys and crossings held.'],
      qs: [
        { q: 'What is one active buoy\'s range at 30 m, and what spacing does the 2R rule suggest?', a: R => `About ${mnF1(R.a.row.firstRange2 / MNC_K)} kyd, so about ${mnF1(2 * R.a.row.firstRange2 / 1852)} nm apart by the rule. The designer usually allows somewhat wider spacing, because two buoys together hear better than one.` },
        { q: 'Roughly how many buoys does a 20 nm barrier need?', a: R => `By the rule about ${Math.ceil(20 * 1852 / Math.max(1, 2 * R.a.row.firstRange2))} buoys. Expect the designer to recommend a similar number for an 80 % goal, at the shallowest depth listed.` }] } },

  { id: 'planner', title: 'The Planner: dispositions and blind spots',
    learn: ['Ask the Planner for a disposition of your force', 'Read the command card: result, changes, main risk', 'Find blind spots that cannot be covered'],
    body: [
      { p: 'The **Planner** recommends what each unit should do — which task (screen the high-value unit (HVU), patrol a line, search a box, prosecute a datum), where, and how each sonar is set (mode, depth, frequency) — and how to use the helicopter and buoys. You give it **objectives in priority order**, for example 1. Protect the HVU, 2. Hold the line, 3. Limit own losses; templates fill in the four classic missions. It is an offline solver: it tries many dispositions and plays each against submarines with seeded randomness, so the risk it reports is honest.' },
      { p: 'Read the **command card** first: the result in one line, the changes from your current disposition, and the main risk. Then the detail: survival bounds, where the threats came from, and **blind spots** — approaches no disposition of this force covers. Those are for command risk awareness, not for fixing.' },
      { p: '**Play it out** runs the chosen plan as a living engagement so you can watch it work (or not).' },
      { guide: 'planner.overview', t: 'The Planner in the guide' },
    ],
    key: ['The Planner maximises HVU survival, then the escorts.', 'Read the command card: result, changes, main risk.', 'Blind spots are risks to report, not failures to fix.'], quiz: [], ex: null },
];

// ---------------------------------------------------------------- PART 3 ----------------------------------------------------------------
const MNC_P3 = [
  { id: 'watch', title: 'Watching an engagement: contacts, classification and doctrine',
    learn: ['Run a built-in engagement and follow its timeline', 'Read the classification ladder: POSSUB LOW, POSSUB HIGH, PROBSUB', 'Say what the default doctrine does at each step'],
    body: [
      { p: 'The **Engagement** view plays a scenario minute by minute: the force zig-zags, sensors report, contacts are classified, a search and attack unit (SAU) detaches, helicopters lay buoys and dip, torpedoes are fired and evaded. Detections come from the same propagation physics (or, for speed, a simpler spreading law: **fast acoustics**). The seed sets the chance events, so the same seed always plays out the same way.' },
      { h: 'The classification ladder' },
      { fig: 'ladder', cap: 'The classification ladder. Each step needs more or better evidence; a contact that is not refreshed decays and is lost.' },
      { ul: ['**POSSUB LOW**: something has been heard: a few reports from one sensor. Many of these are false (clutter, biologics, distant ships).', '**POSSUB HIGH**: reports sustained over several minutes from one platform, or reports from two platforms, or an active fix.', '**PROBSUB**: a tight track from several sensor positions or active fixes. Weapons are released at this level by default.'] },
      { p: 'The **default doctrine** responds to the ladder: a confirmed POSSUB HIGH detaches the SAU and launches the helicopter; a torpedo alarm sets a datum at the firing point and the threatened ships evade; the main body turns away from a held threat. Every action is in the **Event log**, and the detecting sensor is drawn with a line to its contact, so you can open the Section view from exactly that sensor.' },
      { guide: 'engagement.ladder', t: 'The Engagement in the guide' },
    ],
    key: ['Same seed, same run: chance is seeded, so runs can be compared.', 'POSSUB LOW → POSSUB HIGH → PROBSUB; weapons at PROBSUB by default.', 'The Event log says who did what, and why.'],
    quiz: [{ q: 'Why does a POSSUB HIGH from one towed array need reports over 4 minutes before the SAU leaves?', a: 'A single platform\'s brief run of reports is often clutter; requiring persistence (or a second platform) stops the SAU chasing false contacts.' }],
    ex: { id: 'x31', title: 'The convoy, seed 17', goal: 'Follow one engagement from first contact to the end.',
      runs: { a: { label: 'Convoy demo, seed 17, fast acoustics', engage: { scenario: 'convoy', seed: 17, physics: 'fast' } } },
      steps: ['Press **Load exercise**: the Engagement opens on the convoy, seed 17, fast acoustics.', 'Play it. Pause at the first POSSUB HIGH and look at which sensor holds it.', 'Play to the end and read the outcome and the Event log.'],
      qs: [
        { q: 'When is the first contact, and which sensor makes it?', a: R => R.a.first || 'See the Event log.' },
        { q: 'When does it become POSSUB HIGH, and what does doctrine do?', a: R => `${R.a.possubHigh || 'No POSSUB HIGH in this run.'}${R.a.sau ? ` Then: ${R.a.sau}` : ''}` },
        { q: 'How does it end?', a: R => `${R.a.winner === 'blue' ? 'Blue wins' : R.a.winner === 'red' ? 'Red wins' : 'No result'} at ${R.a.endT}: ${R.a.detail}.` }] } },

  { id: 'orders', title: 'Orders, branches and comparing over seeds',
    learn: ['Pause and give a unit an order', 'Fork a branch and compare it with the original', 'Judge a change over 20 seeds, not one run'],
    body: [
      { p: 'Pause the engagement and a blue unit\'s menu lets you give it **orders**: a course and speed, go to a point, patrol a box, dip, lay buoys, attack, hold station, sonar mode. The run is recomputed from the order time; the same seed keeps everything else the same.' },
      { p: '**Branches** let you ask "what if?": fork at the paused time, give branch B different orders, and switch between A and B. Before the fork both are identical. **Compare over 20 seeds** then plays every branch on 20 seeds (fast acoustics) and shows win rates and HVU losses side by side.' },
      { warn: 'One run proves little: chance decides many engagements. Change one thing, compare over 20 seeds, and only believe differences of several wins.' },
      { guide: 'engagement.branches', t: 'Branches in the guide' },
    ],
    key: ['Orders override doctrine for the units they name.', 'Fork, change one thing, compare over 20 seeds.', 'Believe only large differences.'], quiz: [],
    ex: { id: 'x32', title: 'One run or twelve?', goal: 'See how much one engagement can mislead.',
      runs: { a: { label: 'Convoy demo, seed 17, fast acoustics', engage: { scenario: 'convoy', seed: 17, physics: 'fast' } }, b: { label: 'Convoy demo, seeds 1-12, default doctrine, fast acoustics', batch: { scenario: 'convoy', seeds: 12, physics: 'fast', tactics: null } } },
      steps: ['Play the convoy demo on seed 17 and note who wins.', 'Open the **Batch** tab and run seeds 1-12 with the same settings.'],
      qs: [
        { q: 'Who wins seed 17, and how do the twelve seeds come out?', a: R => `Seed 17: ${R.a.winner === 'blue' ? 'blue' : R.a.winner === 'red' ? 'red' : 'no result'}. Over seeds 1-12: blue ${R.b.blue}, red ${R.b.red}, draws ${R.b.draw} (HVU sunk in ${R.b.hvu}).` },
        { q: 'What does that tell you about judging a change from one run?', a: R => `${R.b.blue && R.b.red ? `Both sides win some seeds (blue ${R.b.blue} of 12), so one run can show either result; ` : 'Even when one side wins every seed here, '}judge a change by comparing many seeds, and believe only differences of several wins.` }] } },

  { id: 'tactics', title: 'Your own tactics and priorities',
    learn: ['Rank objectives and see which doctrine dials they move', 'Write a When / If / Then rule', 'Test a rule set against the default over many seeds'],
    body: [
      { p: 'The **Tactics** tab (Engagement) changes how either side fights. **Priorities** rank the side\'s objectives; anything ranked above the HVU objective moves doctrine\'s dials (for example "kill the submarine" first shortens the SAU confirmation time and releases weapons at POSSUB HIGH). **Your rules** read like orders written in advance: *When* a contact reaches POSSUB HIGH, *if* it is within 25 kyd of the HVU, *then* the main body turns away. They sit on top of the default doctrine; anything they do not cover is left to it.' },
      { p: 'The **Library** has starter sets for both sides and keeps your own. Copy a set into the scenario, then fork a branch at T+0 with another set and compare them over 20 seeds.' },
      { guide: 'engagement.tactics', t: 'Tactics in the guide' },
    ],
    key: ['Priorities move dials; rules add actions; doctrine fills the gaps.', 'Rules are checked in order; your paused orders still win.', 'Test sets against each other over many seeds.'], quiz: [],
    ex: { id: 'x33', title: 'Does a close screen help against two submarines?', goal: 'Compare a starter rule set with the default doctrine over 12 seeds.',
      runs: { a: { label: 'Two submarines, default doctrine, seeds 1-12, fast acoustics', batch: { scenario: 'twoSubs', seeds: 12, physics: 'fast', tactics: null } },
        b: { label: 'Two submarines, blue "HVU first, close screen", seeds 1-12', batch: { scenario: 'twoSubs', seeds: 12, physics: 'fast', tactics: 'blueClose' } } },
      steps: ['Load the two-submarine demo. In **Tactics**, copy the starter set "HVU first, close screen" into the scenario.', 'Fork at T+0 (Your orders), switch branch A back to no rules (delete them), and **Compare over 20 seeds** — or use the Batch tab on each.'],
      qs: [{ q: 'How do the results compare over seeds 1-12?', a: R => `Default: blue ${R.a.blue}, red ${R.a.red}, draws ${R.a.draw} (HVU sunk in ${R.a.hvu}). Close screen: blue ${R.b.blue}, red ${R.b.red}, draws ${R.b.draw} (HVU sunk in ${R.b.hvu}). ${Math.abs(R.a.blue - R.b.blue) >= 4 ? 'A difference this large is worth believing.' : 'A difference this small could be chance: run more seeds.'}` }] } },

  { id: 'evasion', title: 'Torpedo evasion',
    learn: ['Run the evasion lab', 'Compare manoeuvres by their chance of surviving', 'Read the 95 % bounds'],
    body: [
      { p: 'A ship that hears a torpedo has seconds to choose a manoeuvre. The **torpedo lab** (Scenario view) records a launch as a script and replays it over many seeds. **Compare manoeuvres** runs up to four evasions — turn away, zig-zag, turn toward, sprint and drift, each with or without a decoy — on the same seeds and reports hit rates with **95 % bounds**. One manoeuvre is clearly worse only if its bounds lie wholly above the best one\'s.' },
      { p: 'Results depend on the torpedo\'s speed and seeker, the ship\'s speed and turning circle, and how early the torpedo is heard. Use it to build intuition, not to set doctrine.' },
      { guide: 'scenario.lab', t: 'The evasion lab in the guide' },
    ],
    key: ['Compare manoeuvres by survival with bounds, not by single runs.', 'Early warning matters as much as the manoeuvre.'], quiz: [], ex: null },
];


// ---------------------------------------------------------------- PART 4 ----------------------------------------------------------------
/* v80: real places and the newer views. Places used: the EAXA off Sydney (the user's exercise area) and the Tasman abyssal plain east of it. */
const MNC_EAXA = { lat: -35.5, lon: 151.5 }, MNC_TASMAN = { lat: -35.5, lon: 153.5 };
/** First longitude east of the coast (along a latitude) where the built-in seabed is deeper than d metres: { lonCoast, lonD, nm } or null. */
function mnShelfWidth(lat, lon0, lon1, d) {
  let coast = null;
  for (let lo = lon0; lo <= lon1; lo += 0.005) { const z = bpkZAt('m1', lat, lo); if (coast === null && z <= 0) coast = lo; if (coast !== null && -z >= d) return { lonCoast: coast, lonD: lo, nm: (lo - coast) * 60 * Math.cos(lat * Math.PI / 180) }; }
  return null;
}
/** An exercise run whose water is the built-in ocean's cell at a place and month (World Ocean Atlas), over the built-in seabed depth there. */
function mnWoaRun(label, place, month, extra = {}) {
  return { label, get patch() {
    const p = OCL_READY ? oclCellProfile(month, place.lat, place.lon) : null, depth = Math.max(50, Math.round(-bpkZAt('m1', place.lat, place.lon)));
    const nodes = p && p.z.length >= 2 ? p.z.map((z, i) => ({ z, T: +p.T[i].toFixed(3), S: +p.S[i].toFixed(3) })) : null;
    return { ...(nodes ? { ocean: { mode: 'points', nodes } } : {}), area: { terrain: { type: 'flat', depth } }, bathy: { depth }, ...extra };
  } };
}
const MNC_P4 = [
  { id: 'world', title: 'Putting the scenario on the real world',
    learn: ['Place the area on the World map and give units real positions', 'Read the map layers: depth contours, names and maritime zones', 'Add your own exercise and danger areas'],
    body: [
      { p: 'Until now the area has been a square of sea with no place on the earth. The **World map** (World on the Scenario map toolbar, or World map… in the Ocean tab and in the Section-only page) puts it somewhere real: Japan to Australia, 70°E to 180° and 50°S to 50°N.' },
      { ul: ['**The box** is the area: drag it, resize it from a corner (10 to 600 nm) or type its centre (35 30 S, 151 30 E) and side.', '**Units** keep their real positions when the box moves (once the area has one), or move with the box. Pick a unit and click the map to place it; the Units tab then shows each unit\'s Position in degrees and minutes.', '**Use this box** centres the scenario there, cuts the seabed from the built-in grid and, if ticked, sets the water from the built-in ocean for the month you choose (lesson 4.2). Nothing changes before you press it.'] },
      { h: 'Reading the map' },
      { ul: ['**Depth contours** every 200, 500, 1000 … 6000 m. The **200 m** line is roughly the shelf break: inside it, shallow-water acoustics (lesson 1.8); outside, the slope and deep water.', '**Maritime zones** (Marine Regions): the 12 nm territorial sea, 24 nm contiguous zone, EEZ limits and boundaries, and joint regimes or overlapping claims. They are the zones as claimed, for orientation, not an official position.', '**Names**: seas, islands, countries, towns and ports, placed so they do not overlap; zoom in for more.', '**Section line**: where the Section view is looking, from the sensor along its bearing.'] },
      { h: 'Your own areas' },
      { p: 'Exercise, danger, firing and submarine areas are not supplied with the tool: add the ones in your orders or notices. **Draw area** (click the corners), **Type positions** (one corner per line) or **Import areas…** (GeoJSON, KML, or a CSV of name, latitude, longitude). They are saved in the scenario file and drawn on the Scenario map too.' },
      { warn: 'Nothing on the World map is for navigation: the seabed, zones and names are for planning and training.' },
      { guide: 'scenario.worldmap', t: 'World map and the built-in seabed in the guide' },
    ],
    key: ['The World map puts the area somewhere real; nothing changes until Use this box.', 'The 200 m contour marks the shelf break.', 'Add your own exercise areas; they travel with the scenario.'],
    quiz: [{ q: 'You move the box 20 nm north with "Keep their real positions" ticked. What happens to a unit that was in the south-west corner?', a: 'It stays at the same latitude and longitude, so it is now further south in the box, or outside it; a unit outside the box is put on its edge and named in the message.' }],
    ex: { id: 'x41', title: 'Set up the EAXA', goal: 'Put the scenario over the East Australian Exercise Area and read the seabed under it.',
      runs: {},
      steps: ['Open the **World map** (Scenario map toolbar, **World**). Type the centre **35 30 S**, **151 30 E**, side **100** nm. Leave the seabed and water ticked and choose a month.', 'Press **Use this box**. Close the map and look at the Scenario map: the coast, the slope and the deep water.', 'Back on the World map, hover along 35°30′S from the coast eastward and watch the depth read-out cross 200 m and 1000 m.'],
      qs: [
        { q: 'What is the depth at the centre of the box?', a: () => { const z = bpkZAt('m1', MNC_EAXA.lat, MNC_EAXA.lon); return z < 0 ? `About ${Math.round(-z / 10) * 10} m (the built-in seabed: World map hover or the Scenario map read-out).` : 'The centre is on land in this build: check the box position.'; } },
        { q: 'How far offshore is the 200 m depth (the shelf break) along 35°30′S, and the 1000 m depth?', a: () => { const a = mnShelfWidth(MNC_EAXA.lat, 149.5, 154, 200), b = mnShelfWidth(MNC_EAXA.lat, 149.5, 154, 1000); return a && b ? `The 200 m depth is about ${mnF1(a.nm)} nm from the coast and 1000 m about ${mnF1(b.nm)} nm: a narrow shelf and a steep slope, so a ship a few miles offshore can be over very different water from one inshore.` : 'Not found on this line in this build.'; } }] } },

  { id: 'realwater', title: 'Real seabed and real water',
    learn: ['Say where the built-in seabed and ocean come from and how good they are', 'Choose a month and see the season change the ranges', 'Bring in finer seabed (GEBCO) and fresher water (a cast)'],
    body: [
      { p: 'Two data sets are built into the tool for the region, so it works with no internet:' },
      { ul: ['**Seabed**: NOAA ETOPO 2022 at 1 arc-minute (cells about 1 nm). Depths are kept to 1 m to 200 m and to 5-10 m in deep water.', '**Ocean**: the World Ocean Atlas 2023 monthly average temperature and salinity (1991-2020) on 1° cells (about 60 nm), to 1500 m by month and to 5500 m as a yearly average. Use for this area (Ocean tab) or the World map\'s Water box sets it across the area, and the Section follows it along its bearing.'] },
      { p: 'A **climatology** is an average: it smooths out the fronts and eddies of any particular day, and 1° cells cannot hold a narrow current such as the East Australian Current. Use it for planning and for teaching the seasons; replace it with a **fresh cast** or JJVV message whenever you have one (lesson 1.8).' },
      { p: 'For **finer seabed** (shelf breaks, canyons, seamounts), download the GEBCO grid of the box (about 0.25 nm cells) with its **TID** grid and import the zip (Ocean tab, Import NetCDF or GeoTIFF…). The TID says how much of the box was **measured** and how much **estimated** from satellite gravity; an estimated slope can be hundreds of metres out.' },
      { note: 'Seasons matter most near the surface: a warm summer surface layer bends sound down and shortens hull-sonar ranges; a deep winter mixed layer lets a surface duct carry sound further.' },
      { guide: 'scenario.worldmap', t: 'World map and the built-in seabed in the guide' },
    ],
    key: ['Built in: ETOPO seabed (1 nm) and WOA monthly ocean (1°).', 'A climatology is average water, not today\'s; a cast beats it.', 'GEBCO with TID for fine seabed, and how much of it was measured.'],
    quiz: [{ q: 'Why might the built-in ocean miss the East Australian Current?', a: 'It is a 1° (about 60 nm) monthly average over thirty years: a current tens of miles wide that meanders and sheds eddies is smoothed out.' }],
    ex: { id: 'x42', title: 'Summer and winter in the Tasman Sea', goal: 'See the season change a hull sonar\'s ranges over deep water east of the EAXA.',
      runs: { a: mnWoaRun('January (summer), 35°30′S 153°30′E, built-in ocean and seabed, hull sonar 7 m, target 60 m', MNC_TASMAN, 1, { sonar: { depth: 7 }, target: { depth: 60 } }), b: mnWoaRun('July (winter), same place, same sonar and target', MNC_TASMAN, 7, { sonar: { depth: 7 }, target: { depth: 60 } }) },
      steps: ['Put the area at **35 30 S 153 30 E** (World map) and set the water to **January** (Ocean tab, Built-in ocean, Use for this area). Set the sensor\'s sonar depth to 7 m (a hull sonar) and the target depth to 60 m.', 'Read the layer depth (profile panel) and the passive and active detection ranges.', 'Change the month to **July** and read them again.'],
      qs: [
        { q: 'What is the layer depth in January and in July?', a: R => `${R.a.layer ? `About ${Math.round(R.a.layer)} m` : 'No surface layer'} in January and ${R.b.layer ? `about ${Math.round(R.b.layer)} m` : 'no surface layer'} in July. The summer sun warms the surface so sound bends down from near the top; winter cooling and storms mix the surface water deeper.` },
        { q: 'How do the passive and active first-zone ranges compare?', a: R => { const f = m => (m > 0 ? `${mnF1(m / MNC_K)} kyd` : 'no detection'), p1 = R.a.row.firstRange1, p2 = R.b.row.firstRange1, a1 = R.a.row.firstRange2, a2 = R.b.row.firstRange2; return `Passive: ${f(p1)} in January against ${f(p2)} in July. Active: ${f(a1)} against ${f(a2)}. ${a2 > a1 * 1.1 || p2 > p1 * 1.1 ? 'July does better: the winter surface water is mixed much deeper (compare the two temperature profiles: nearly the same temperature down to about 100 m), so less of the hull sonar\'s sound is bent down before it reaches the target.' : a1 > a2 * 1.1 || p1 > p2 * 1.1 ? 'Here January does better: look at the profiles to see where the speed maximum sits against the sonar and target depths.' : 'Here the two months are close: look at the profiles to see why.'}`; } }] } },

  { id: 'fan', title: 'Every bearing',
    learn: ['Work the Section out on every bearing round the sensor', 'Read the polar diagram of detection range by bearing', 'Choose the best bearing and see the fan in 3D'],
    body: [
      { p: 'The Section looks along one bearing. Over a real seabed the answer changes with direction: toward the coast the water shoals and the bottom takes energy; seaward it deepens. **Every bearing…** (above the Section plot) works the Section out on 4 to 24 bearings round the sensor, each through its own seabed and water, at Draft resolution.' },
      { ul: ['The **polar diagram** shows the passive (1-way) and active (2-way) detection range at the target depth on each bearing, with rings every quarter of the maximum range.', 'Each **small section** shows the current layer; click one (or a bearing on the polar diagram) to make it the Section\'s bearing.', '**Show in 3D** stands the sections round the sensor as curtains over the seabed.'] },
      { note: 'Over a flat seabed with one water column every bearing is the same, and the panel says so. The diagram is for the target depth you set: change it and work it out again.' },
      { guide: 'section.fan', t: 'Every bearing in the guide' },
    ],
    key: ['Ranges depend on direction over a real seabed.', 'Polar diagram: passive and active range by bearing at the target depth.', 'Click a bearing to look along it.'],
    quiz: [{ q: 'Near a steep slope, on which side would you expect a hull sonar\'s active range to be shorter?', a: 'Usually toward the shallows: the seabed rises into the beam, bottom losses and reverberation grow, and the water may be too shallow for the deeper paths.' }],
    ex: { id: 'x43', title: 'Which way does the sonar hear best?', goal: 'Use Every bearing over the EAXA slope.',
      runs: {},
      steps: ['With the area over the EAXA (exercise 4.1), put the sensor unit about 15 nm off the coast, over the slope.', 'Open **Every bearing…** with 12 bearings. Read the polar diagram for the passive and active shapes.', 'Click the bearing with the longest active range; then **Show in 3D**.'],
      qs: [{ q: 'Describe the shape of the active polar diagram, and why.', a: () => 'Longest seaward (over deeper water) and shortest toward the coast, where the rising seabed takes energy and adds reverberation. Along the slope (roughly north and south) the ranges sit in between and depend on how the depth changes along the line.' }] } },

  { id: 'view3d', title: 'The 3D view',
    learn: ['Open the scenario and the engagement in 3D', 'Move round the picture and set the depth stretch', 'Know what the picture shows and what it does not'],
    body: [
      { p: '**3D** (Scenario map toolbar and Engagement bar) draws the seabed, the sea surface with a grid, the units at their depths or altitudes, the Section as a vertical curtain, the force coverage as a sheet at the target depth, and, in the Engagement, the units, tracks, torpedoes and buoys at the clock time.' },
      { ul: ['Drag to turn, right-drag or Shift-drag to move, the wheel or a pinch to zoom; Oblique, Overhead and From the sensor reset the camera.', '**Depth ×** stretches the vertical, because an area is far wider than the sea is deep. The note at the bottom always gives the stretch: slopes look steeper than they are.', 'Save picture keeps what you see.'] },
      { note: 'The 3D view adds no physics: it shows the same seabed, Section and coverage as the 2D views. Where WebGL is switched off it falls back to a simple line drawing.' },
      { guide: 'scenario.view3d', t: 'The 3D view in the guide' },
    ],
    key: ['3D shows the same results in space; no new physics.', 'Always read the depth stretch.'],
    quiz: [{ q: 'In 3D the slope off Sydney looks like a cliff. Is it?', a: 'No: the depth is stretched (about ×19 by default for a 120 nm area). The real slope is a few degrees.' }], ex: null },
];

export const MN_PARTS = [
  { id: 'p1', title: 'Part 1 · Sonar from first principles', intro: 'How sound travels in the sea, how a sonar decides whether it has heard something, and how to read all of that in the Section view. Start here if sonar is new to you.', lessons: MNC_P1 },
  { id: 'p2', title: 'Part 2 · Planning with the Scenario map', intro: 'Putting sensors where they will hear: the map, coverage of a force, sonobuoy fields, and the Planner.', lessons: MNC_P2 },
  { id: 'p3', title: 'Part 3 · Engagements', intro: 'Watching a simulated engagement, changing it, and testing tactics over many runs.', lessons: MNC_P3 },
  { id: 'p4', title: 'Part 4 · Real places and the newer views', intro: 'Putting the scenario on the real world with its own seabed and water, looking on every bearing, and seeing it all in 3D.', lessons: MNC_P4 },
];
export const MN_GLOSSARY = /** sorted alphabetically */ [
  ['Absorption', 'Loss of sound energy to the water itself; rises steeply with frequency.'], ['Active sonar', 'Sonar that transmits a pulse and listens for the echo.'], ['Bottom bounce', 'A path that reflects off the seabed.'],
  ['Convergence zone (CZ)', 'A distant ring where deep-refracted rays come back to the surface; needs deep water.'], ['Counter-detection', 'The target hearing your active sonar.'],
  ['Datum', 'The last known position of a submarine; a search starts there.'], ['Decibel (dB)', 'Ten times the log of a power ratio.'], ['Detection threshold (DT)', 'The signal-to-noise ratio for 50 % detection.'],
  ['Directivity index (DI)', 'Noise an array rejects by listening in one direction.'], ['Figure of merit (FOM)', 'The transmission loss a sonar can afford for 50 % detection.'],
  ['First zone', 'The area round a sonar out to where detection first fails.'], ['HVU', 'High-value unit: the ship the force exists to protect.'], ['JJVV', 'WMO BATHY message: a temperature profile in coded text.'],
  ['Layer depth', 'Depth of the near-surface sound speed maximum.'], ['Mixed layer', 'The wind-stirred surface water of nearly uniform temperature.'], ['Passive sonar', 'Sonar that only listens.'],
  ['POSSUB LOW / HIGH', 'Possible submarine, low or high confidence.'], ['Probability of detection (PD)', 'Chance of detection on one look.'], ['PROBSUB', 'Probable submarine: a classified, tracked contact.'],
  ['Reverberation', 'The sonar\'s own pulse scattered back by the sea surface, seabed and water.'], ['SAU', 'Search and attack unit: ships detached to prosecute a contact.'], ['Shadow zone', 'A region no direct ray reaches, usually below the layer.'],
  ['Signal excess (SE)', 'How far the signal is above the detection threshold, in dB.'], ['Sound speed profile (SSP)', 'Sound speed against depth.'], ['Source level (SL)', 'Sound level 1 m from a source.'],
  ['Surface duct', 'The mixed layer trapping sound near the surface.'], ['Target strength (TS)', 'How strongly a target echoes.'], ['Thermocline', 'The layer where temperature falls quickly with depth.'],
  ['Transmission loss (TL)', 'How much quieter sound is after travelling from source to receiver.'],
  ['Climatology', 'Average conditions over many years for a month or season; not the ocean of any particular day.'], ['Contiguous zone', 'The belt from 12 to 24 nm off the baseline.'],
  ['EEZ', 'Exclusive economic zone: out to 200 nm from the baseline, or a boundary agreed (or claimed) with a neighbour.'], ['GEBCO', 'The General Bathymetric Chart of the Oceans: a global seabed grid with 15 arc-second (about 0.25 nm) cells.'],
  ['Shelf break', 'Where the continental shelf ends and the slope begins, roughly at the 200 m depth.'], ['Territorial sea', 'The belt out to 12 nm from the baseline.'],
  ['TID', 'GEBCO\'s Type Identifier grid: how each cell\'s depth was obtained (measured or estimated).'], ['Depth stretch', 'In the 3D view, how many times the vertical is exaggerated.'],
  ['World Ocean Atlas (WOA)', 'NOAA\'s gridded climatology of ocean temperature and salinity; the source of the built-in ocean.'],
].sort((a, b) => a[0].localeCompare(b[0]));
export const MN_LIMITS = [
  'Ray-based transmission loss: least reliable at low frequency in very shallow water and in the far edges of shadow zones (the shadow floor keeps them finite).',
  'Range-dependent water comes from fronts, eddies, the built-in monthly ocean or a NetCDF grid along the Section\'s bearing; anything not described is assumed uniform.',
  'The built-in ocean is a monthly average on 1° cells: it misses narrow currents, fronts and eddies of the day. The built-in seabed has 1 nm cells: import GEBCO for finer slopes.',
  'Detection uses one fluctuation model (6 dB by default) for every target and environment.',
  'Engagement sensors, weapons, doctrine and tactics are generic [placeholder] values, not real equipment.',
  'Model answers here are computed at Draft resolution; Standard or Fine may differ by a little.',
];
export const MN_CHECKLIST = [
  'Run the startup self-check (header tick) and note the version.', 'Place the area (World map) and load the freshest water you have: a cast or JJVV, else the built-in month; check the validity warnings.',
  'Set the sonar (preset, frequency, depth) and the assessed target (depth, radiated level, target strength).', 'Read first zone, furthest and best / likely / worst; save the picture with its labels (DTG, position, profile source).',
  'At sea, log predicted against observed ranges in the Field log; export it after the serial.',
];
/** Every lesson in order: [{ part, lesson, n: '1.3' }]. */
export function mnLessons() { const out = []; MN_PARTS.forEach((p, i) => p.lessons.forEach((l, j) => out.push({ part: p, lesson: l, n: `${i + 1}.${j + 1}` }))); return out; }
/** Every exercise in order: [{ ex, lesson, n }]. */
export function mnExercises() { return mnLessons().filter(x => x.lesson.ex).map(x => ({ ex: x.lesson.ex, lesson: x.lesson, n: x.n })); }
