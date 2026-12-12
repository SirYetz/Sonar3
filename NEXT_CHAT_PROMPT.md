# Paste this into the new chat (attach the zip first)

---
I'm Laurence Covell. Attached is the package for my personal offline sonar tactical decision aid, an ASW *training and planning simulator* that uses generic placeholder numbers only. It has no real platforms, sensors, weapons or data. Please continue the project from exactly where the last chat stopped.

1. Unzip the package, then read `HANDOVER.md` first, then the end of `LOG.md` (newest entries are at the bottom).
2. Build with `node build.mjs --all` and run the tests with `bash tools/runall.sh <outdir> all`. Timing checks are flaky under load: engage_check, detlog_check, engage runtime, engageorders, plannerprosecute quick. Re-run those alone before treating them as failures.
3. Work in large chunks. Update LOG.md as you go. Avoid repeating finished work. Use my units: underwater distance kyd, surface distance nm, depth m, altitude ft, speed kn.
4. Keep honouring section 4 of HANDOVER.md: print in light only with no red, no red night mode, HVU survival ranks first in the planner, the Planner is not limited to fixed scenarios, and the Section view is the priority.
5. Start with section 5 (OPEN) of HANDOVER.md, item 0000j (v87 colleague notes: coverage->Planner, Planner diff, Mil symbols, briefing, New scenario, outside-model seabed; v86 field-test round 1: reverb cliff, 3D shallow grid, full-quality faces, Diagnostic data export; v85 the user's real model file layout: seabed sign, fills, below-seabed cut, big-file check; v84 rays on the cutaway faces; v83 3D cutaway block (user's choice of four shown); v82 curvilinear grids + Ocean data view; v81 NetCDF-4/HDF5 reader + file check report with error codes; v80 built-in monthly ocean WOA23 + manual Part 4; roadmap complete through v77; v78 World map + built-in seabed + GEBCO import; v79 names, zones, my areas, Every bearing, World map in the Section-only page). The JJVV cast import (docs/JJVV.md) and the field-laptop test are waiting on me: don't block on either. Tell me what you did.
6. Published pages to update (use the Artifact tool with the same file paths and omit `capabilities`):
   - Full app: https://claude.ai/artifact/Tm7b2n6n4S9BXZVPzSdeDK (since v80 the page is over the host's 32 MiB per-file limit: run `node tools/split_web.mjs dist/index.html dist/web` and publish the three files in dist/web: index.html, data-seabed.js, data-ocean.js)
   - Section-only: https://claude.ai/artifact/XfNSoDnoQq8cajRci9ZT1b (same: `node tools/split_web.mjs dist/sonar-tda-section.html dist/web-section`, publish its three files)
   If you can't update those, publish new ones and tell me.

Describe engagement and threat features in software terms (UI, simulation logic, tests) as needed.
---

Notes for Laurence
- If the new chat gets flagged, open with the first paragraph above again.
- The artifacts can only be updated from a chat that can see them. If that fails, a new URL will be created.

GitHub: the project is at https://github.com/SirYetz/Sonar3 (PUBLIC). Layout: src/ tests/ tools/ docs/ blueprint/ + the .md files + build.mjs/package.json, with the two offline builds at the top (sonar-tda-offline.html, sonar-tda-section.html); dist/ and node_modules/ are ignored. First push 2026-12-10 (v80). USER RULE (2026-12-10): push to GitHub at the end of EVERY publish (copy src tests tools docs blueprint, the .md files, build.mjs, package.json and the two offline builds into the clone, commit, push).

v89 delivered the verifiability workstream (Check the model, Show the working); see LOG v89.

PARKED (user, 2026-12-11): the colleague's bigger additions (merchant traffic, several sensors per unit, helicopters and weapon loads, launch/fire rules, doctrine consistency). See HANDOVER.md, "PARKED". Current round is fixes and adjustments only.

NEXT SESSION (after v94, 2026-12-12): v91 JJVV Check the text report (waiting for a real message's report from the user); v92 several sonars per unit; v93 unit loads and helicopter basing; v94 red submarine chooses depth from the layer (barrier demo seed 10 -> 17). Remaining in the user's order: launch/fire rules (Planner mission rules vs live Engagement orders, umpire paused orders), merchant shipping in the Engagement, doctrine consistency (needs the colleague's examples). Run the full suite at the end of that round. Earlier (after v90): housekeeping done (header File/Demos/Help/settings menus, per-view left column, compact Section toolbar, Guide/tours/help updated, tools/uiref_check.mjs keeps them in step); full suite clean. Next: new field-test feedback first; D+ (shorter Section page) declined for now; parked colleague features (HANDOVER PARKED) only when the user asks.

NEXT SESSION (after v95, 2026-12-12): v95 added merchant shipping to the Engagement (neutral traffic masks both sides' sonars and is classified
MERCHANT; Scenario > Units > Merchant shipping lane). LAUNCH/FIRE RULES ARE PARKED by the user as his own later work (see HANDOVER 0000l): do not
start them unless he asks. Next: doctrine consistency once the colleague's examples arrive; new field-test feedback first.

