# Sonar TDA: quick start

A sonar tactical decision aid for study and experiment. All figures are model estimates with generic placeholder platforms, not operational predictions.

## 1. Open it

Open `dist/sonar-tda-offline.html` in a current browser (Edge, Chrome or Firefox) on Windows or Linux: double-click it or use File > Open. It is one file, needs no install, no admin rights and no network. Saved scenarios stay in this browser unless you download them.

**Section only (field testing):** `dist/sonar-tda-section.html` is a smaller page (about 0.75 MB instead of 3.4 MB) with only the Section view, its inputs (Sensor and target, sonar, ocean, seabed, NetCDF import), scenario files, the guide, the classification bar and the themes. It opens full-app scenario files (the Planner and Engagement parts are kept but not used). Build it with `node build.mjs --section` (or `--all` for both pages).

**Every page:** the bar across the top is the classification marking (click it to set text and colour; it goes on every export). System / Light / Dark in the header choose the colours. About shows the opening screen again.

## 2. Load a demonstration

Press **Demonstrations** in the header and pick one:

- **Living engagements** (convoy under attack, barrier transit, datum prosecution, two submarines): they open in the Engagement tab and play out from the simulation; press Play.
- **Planner set-ups** (convoy screen, choke-point barrier, 20 nm gap, 30 x 20 nm area search, datum prosecution...): they load units, ocean and seabed into the Scenario tab and a problem into the Planner.

**Reset to defaults** returns to a clean start.

## 3. The four tabs

| Tab | Use it to |
| --- | --- |
| **Section** | See what the sensor unit's sonar hears toward the target unit: transmission loss, % PD and signal excess against range (kyd) and depth (m), with 1-way and 2-way ranges. Change sonar, ocean and seabed in the left panel. |
| **Scenario** | Build the situation on the map: add and drag units (speed in kn, distances in nm, aircraft altitude in ft), give them sonars, lay sonobuoys, shape the ocean (layers, fronts, eddies) and seabed, show coverage. Right-click a unit for its menu. |
| **Planner** | Ask for a recommended disposition for one mission: screen a high-value unit, barrier a gap, search an area, or prosecute a datum. Pick the mission, check the inputs, choose an effort (Quick takes seconds), then read the Command card: the headline chance, what to change and why, and the risk that stays. Apply, Undo, Play it out, or export a brief. |
| **Engagement** | Watch a seeded engagement on your units: detections, contact lost and regained, helicopters, buoys, torpedoes, evasion and the outcome all come from the simulation. Pause, jump, run a batch of seeds, read "What decided it", or right-click a blue unit while paused to give it orders. |

All four tabs share the same units and environment, so a change in Scenario shows in the others.

## 4. The guide

Press **Guide** in the header: every feature is explained by chapter, with keyboard shortcuts and guided tours (First look, Build a scenario, Watch an engagement, Plan a screen). Esc ends a tour.

## 5. Save your work

Save in this browser, or download a scenario file (JSON) and open it later; Copy/Paste moves a scenario between windows. Planner results and Engagement orders are saved with it.

## Units used on screen

Underwater horizontal range in kiloyards (kyd, 914.4 m), surface distance in nautical miles (nm), depth in metres (m), altitude in feet (ft), speed in knots (kn).
