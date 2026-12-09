// Cross-sections on every bearing (v79): the Section worked out on N bearings round the sensor (each through its own seabed and water), shown
// as a polar diagram of detection range by bearing and a grid of small sections; click one to make it the Section's bearing; "Show in 3D"
// stands them round the sensor as curtains. Both builds (full app and Section-only). The physics runs in app.js (fanCompute); this is the panel.
// Prefix sfn.

const SFN_CSS = `#sfnShade{position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:80}
#sfnShade[hidden],#sfnPanel[hidden]{display:none}
#sfnPanel{position:fixed;inset:calc(var(--clsb-h, 0px) + 10px) 16px 16px 16px;z-index:81;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:10px;display:grid;grid-template-columns:minmax(300px,420px) 1fr;grid-template-rows:auto 1fr;box-shadow:0 10px 40px rgba(0,0,0,.35);overflow:hidden}
#sfnPanel .sfnHead{grid-column:1/3;display:flex;gap:8px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);flex-wrap:wrap}
#sfnPanel .sfnHead h2{font:600 16px var(--display);margin:0 8px 0 0}#sfnPanel .sfnHead .sp{flex:1}
#sfnLeft{padding:10px;border-right:1px solid var(--line);overflow:auto;display:flex;flex-direction:column;gap:8px}
#sfnPolar{width:100%;aspect-ratio:1/1;border:0 !important;background:transparent !important;cursor:pointer}
#sfnGrid{padding:10px;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;align-content:start}
#sfnGrid figure{margin:0;border:1px solid var(--line);border-radius:8px;padding:6px;cursor:pointer;background:var(--panel)}
#sfnGrid figure.on{outline:3px solid #7a2bd1}
#sfnGrid figure:hover{outline:2px solid var(--accent, #3a7)}
#sfnGrid canvas{width:100%;height:auto;aspect-ratio:2/1;border:0 !important;border-radius:4px;display:block}
#sfnGrid figcaption{font-size:12px;margin-top:4px}
#sfnMsg{font-size:12px}
@media (max-width: 900px){#sfnPanel{grid-template-columns:1fr;grid-template-rows:auto auto 1fr}#sfnLeft{border-right:0;border-bottom:1px solid var(--line)}}`;
export const SFN_COUNTS = [4, 6, 8, 12, 16, 24];

/** Bearings for a fan: n bearings starting at the Section's own bearing (so it is always one of them), 0..360. */
export function sfnBearings(b0, n) { return Array.from({ length: n }, (_, k) => +((((b0 + k * 360 / n) % 360) + 360) % 360).toFixed(1)); }
/** Index of the fan bearing nearest to a bearing. */
export function sfnNearest(list, brg) { let best = 0, bd = 999; list.forEach((e, i) => { const d = Math.abs(((e.brg - brg + 540) % 360) - 180); if (d < bd) { bd = d; best = i; } }); return best; }

/**
 * ctx: { compute(n, onProgress) -> Promise<[{ brg, far1, far2, img (canvas), note }]> (rejects with 'cancelled' when superseded), cancel(),
 *   bearing() current Section bearing, setBearing(b), rmax() m, fmtRange(m) text with unit, layerLabel() text, open3d(list) | null, n default }.
 * API: open(), close(), isOpen(), info().
 */
export function createSecFan(ctx) {
  const $ = id => document.getElementById(id);
  const S = { open: false, n: ctx.n || 8, list: [], busy: false, token: 0, msg: '' };
  function dom() {
    if ($('sfnPanel')) return;
    if (!$('sfnCss')) { const st = document.createElement('style'); st.id = 'sfnCss'; st.textContent = SFN_CSS; document.head.appendChild(st); }
    const sh = document.createElement('div'); sh.id = 'sfnShade'; sh.hidden = true; document.body.appendChild(sh); sh.addEventListener('click', close);
    const p = document.createElement('div'); p.id = 'sfnPanel'; p.hidden = true; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Cross-sections on every bearing');
    p.innerHTML = `<div class="sfnHead"><h2>Every bearing</h2><label>Bearings <select id="sfnN">${SFN_COUNTS.map(n => `<option value="${n}">${n} (every ${+(360 / n).toFixed(1)}°)</option>`).join('')}</select></label>
<span id="sfnLayer" class="hint"></span><span class="sp"></span><button type="button" id="sfn3d" title="Stand these sections round the sensor in the 3D view">Show in 3D</button><button type="button" id="sfnClose" title="Close (Esc)">Close</button></div>
<div id="sfnLeft"><canvas id="sfnPolar" aria-label="Detection range by bearing: passive (1-way) and active (2-way)"></canvas><div class="hint">Detection range by bearing at the target depth: <b style="color:#1b6fd0">passive (1-way)</b> and <b style="color:#d0591b">active (2-way)</b>, out to the furthest range where PD reaches the threshold. Rings every quarter of the maximum range. Click a bearing to make it the Section's.</div><div id="sfnMsg" aria-live="polite"></div></div>
<div id="sfnGrid"></div>`;
    document.body.appendChild(p);
    $('sfnClose').addEventListener('click', close);
    $('sfnN').addEventListener('change', e => { S.n = +e.target.value; run(); });
    $('sfn3d').addEventListener('click', () => { if (ctx.open3d && S.list.length) { close(); ctx.open3d(S.list); } });
    $('sfnPolar').addEventListener('click', e => { if (!S.list.length) return; const r = e.target.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2; if (Math.hypot(x, y) < 8) return; const b = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360; choose(S.list[sfnNearest(S.list, b)].brg); });
    document.addEventListener('keydown', e => { if (S.open && e.key === 'Escape') close(); });
  }
  function choose(b) { ctx.setBearing(b); S.msg = `Section bearing set to ${String(Math.round(b)).padStart(3, '0')}°.`; draw(); }
  async function run() {
    const tok = ++S.token; S.busy = true; S.list = []; S.msg = 'Working out the sections…'; draw();
    try {
      const list = await ctx.compute(S.n, (k, n) => { if (tok === S.token) { $('sfnMsg').textContent = `Working out the sections: ${k} of ${n}…`; } });
      if (tok !== S.token) return;
      S.list = list; S.busy = false; S.msg = `${list.length} bearings, draft resolution. Click one to make it the Section's bearing.`; draw();
    } catch (e) { if (tok !== S.token) return; S.busy = false; S.msg = e && e.message === 'cancelled' ? '' : 'Could not work out the sections: ' + (e.message || e); draw(); }
  }
  function draw() {
    if (!S.open) return;
    $('sfnN').value = String(S.n); $('sfnLayer').textContent = `Showing: ${ctx.layerLabel()}`; $('sfn3d').hidden = !ctx.open3d; $('sfn3d').disabled = !S.list.length;
    $('sfnMsg').textContent = S.msg;
    // grid
    const G = $('sfnGrid'); G.innerHTML = ''; const cur = ctx.bearing();
    S.list.forEach((e, i) => {
      const f = document.createElement('figure'); f.className = i === sfnNearest(S.list, cur) && Math.abs(((e.brg - cur + 540) % 360) - 180) < 0.6 ? 'on' : ''; f.dataset.brg = String(e.brg);
      const c = document.createElement('canvas'); c.width = 400; c.height = 200; const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, 400, 200); if (e.img) g.drawImage(e.img, 0, 0, 400, 200);
      const cap = document.createElement('figcaption'); cap.innerHTML = `<b>${String(Math.round(e.brg)).padStart(3, '0')}°</b> · passive ${ctx.fmtRange(e.far1)} · active ${ctx.fmtRange(e.far2)}${e.note ? `<br><span class="hint">${e.note}</span>` : ''}`;
      f.append(c, cap); f.addEventListener('click', () => choose(e.brg)); G.appendChild(f);
    });
    if (!S.list.length) G.innerHTML = `<div class="hint">${S.busy ? 'Working…' : 'Nothing yet.'}</div>`;
    polar();
  }
  function polar() {
    const cv = $('sfnPolar'), r0 = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(200, r0.width || 300);
    cv.width = Math.round(W * dpr); cv.height = Math.round(W * dpr); const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = W / 2, cy = W / 2, R = W / 2 - 26, rmax = ctx.rmax(), dark = getComputedStyle(document.body).color;
    g.clearRect(0, 0, W, W); g.strokeStyle = 'rgba(128,128,128,.5)'; g.lineWidth = 1; g.font = '11px sans-serif'; g.fillStyle = dark;
    for (let k = 1; k <= 4; k++) { g.beginPath(); g.arc(cx, cy, R * k / 4, 0, 7); g.stroke(); g.fillText(ctx.fmtRange(rmax * k / 4), cx + 3, cy - R * k / 4 + 12); }
    for (let a = 0; a < 360; a += 30) { const t = a * Math.PI / 180; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(t) * R, cy - Math.cos(t) * R); g.stroke(); g.fillText(a === 0 ? 'N' : String(a).padStart(3, '0'), cx + Math.sin(t) * (R + 13) - 10, cy - Math.cos(t) * (R + 13) + 4); }
    const shape = (key, fill, stroke) => { if (!S.list.length) return; const L = [...S.list].sort((a, b) => a.brg - b.brg); g.beginPath(); L.forEach((e, i) => { const t = e.brg * Math.PI / 180, r = R * Math.min(1, (e[key] || 0) / rmax); const x = cx + Math.sin(t) * r, y = cy - Math.cos(t) * r; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.fillStyle = fill; g.fill(); g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); };
    shape('far1', 'rgba(27,111,208,.18)', '#1b6fd0'); shape('far2', 'rgba(208,89,27,.22)', '#d0591b');
    const b = ctx.bearing() * Math.PI / 180; g.strokeStyle = '#7a2bd1'; g.lineWidth = 2.5; g.setLineDash([8, 4]); g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.sin(b) * R, cy - Math.cos(b) * R); g.stroke(); g.setLineDash([]);
  }
  function open() { dom(); S.open = true; $('sfnShade').hidden = false; $('sfnPanel').hidden = false; draw(); run(); }
  function close() { if (!S.open) return; S.open = false; S.token++; if (ctx.cancel) ctx.cancel(); $('sfnShade').hidden = true; $('sfnPanel').hidden = true; }
  window.addEventListener('resize', () => { if (S.open) polar(); });
  return { open, close, isOpen: () => S.open, run, info: () => ({ open: S.open, n: S.n, busy: S.busy, msg: S.msg, list: S.list.map(e => ({ brg: e.brg, far1: e.far1, far2: e.far2, note: e.note })) }) };
}
