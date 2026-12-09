# Field test checklist — Sonar TDA Section (standalone)

One page for the field laptop. File: `sonar-tda-section.html` (works from a USB stick or a local folder; no network, nothing installed).
Units: underwater ranges kyd, depths m, speeds kn. Tick each line; anything odd goes in the Field log note or on this sheet.

## A. Before sailing (at the desk, 10 min)
1. **Open** the file by double-click (Edge or Chrome). Expect the splash, then a picture within about 5 s (Draft first, then Standard).
   - Note the browser and its version (Edge: … → Settings → About).
2. **Self-check:** a small ✓ after the status line (hover for details). A red "Model self-check FAILED" = stop and report.
3. **Slow machine?** If a "Slow machine" note appears, the page switched to Draft. Note the reason it gives (no background worker / draft took N s).
   Try "Use Standard" once and note the time in the status line ("Updated · N ms").
4. **Classification bar:** set your marking text and colour; open the NetCDF import (if used) and check the bar still shows on top.
5. **Storage:** set something (theme, bar text), close and reopen. If it was forgotten, this machine does not keep data: export the Field log before closing every time.
6. **Print** the Section once (Export → Print): light background, no red, bar top and bottom. Check under red light.

## B. Each serial at sea
1. Enter the profile: paste the XBT (JJVV) message in "Import a cast (XBT)", **Read**, check the decoded levels against the trace, **Use this profile**.
   The JJVV decoder is a first cut: note any message it misreads (keep a copy of the raw message).
2. Set sonar depth, target depth, frequency; check the Model validity card and Check inputs box (hatched areas on the plot = model limits).
3. Export details: DTG, position, note (Export menu).
4. **Field log → Log this picture.**
5. When it happens: type the **observed** 1-way / 2-way initial detection range (kyd), the outcome (detected / not held / lost) and a note (sensor, aspect, sea state, anything unusual).

## C. After each day
1. Field log → **Export CSV** (keeps everything, loads back with Load CSV…) and **Export table** (printable).
2. Note the summary line: observed − predicted, 1-way and 2-way. A steady bias of more than about 1 kyd is worth discussing with the inputs (profile age, sea state, target level).

## D. What to report back
- Browser + version; slow-machine note text and timings (A1, A3).
- Anything that froze, errored or looked wrong (screenshot if allowed).
- The Field log CSV and any JJVV message that decoded badly.
- Classification bar behaviour over dialogs and in print.
