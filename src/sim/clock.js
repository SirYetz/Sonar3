// Simulation clock and platform motion (pure functions; the UI owns the timer). Time in seconds since scenario start; positions in map metres, speed m/s.
import { inArea } from './area.js';
export const CLOCK_RATES = [1, 10, 60, 300, 1800];        // simulated seconds per real second
export const MAX_SUBSTEP_S = 30;                           // motion is integrated in steps no longer than this
export const freshClock = () => ({ t: 0, running: false, rate: 60 });
// Move one platform for h seconds. With waypoints ({x, y, speed?} in map metres) it steers to the first one, turns to the next on arrival (an optional
// waypoint speed (m/s) takes effect there), and carries leftover distance across waypoints; after the last it keeps its final heading. Plane geometry.
export function movePlatform(p, h) {
  if (!(p.speed > 0)) return p;
  const q = { ...p }; if (p.waypoints) q.waypoints = p.waypoints.slice(); let t = h;       // t = time left in this step (so a speed change at a waypoint is honoured for the rest of the step)
  while (t > 1e-9 && q.speed > 0) {
    const w = q.waypoints && q.waypoints[0], dist = q.speed * t;
    if (!w) { const c = q.course * Math.PI / 180; q.x += dist * Math.sin(c); q.y += dist * Math.cos(c); break; }
    const dx = w.x - q.x, dy = w.y - q.y, d = Math.hypot(dx, dy);
    if (d > 1e-6) q.course = ((Math.atan2(dx, dy) * 180 / Math.PI) + 360) % 360;
    if (d <= dist) { q.x = w.x; q.y = w.y; t -= d / q.speed; q.waypoints.shift(); if (Number.isFinite(w.speed) && w.speed >= 0) q.speed = w.speed; }
    else { q.x += dx / d * dist; q.y += dy / d * dist; break; }
  }
  return q;
}
// Advance every platform by dt seconds on its course and speed (or along its waypoints). A platform that would leave the area stops at the edge (speed 0) and is reported in `left`.
export function stepPlatforms(platforms, dt, area) {
  let ps = platforms.map(p => ({ ...p })); const left = [];
  for (let rem = Math.max(0, dt); rem > 1e-9;) {
    const h = Math.min(rem, MAX_SUBSTEP_S); rem -= h;
    ps = ps.map(p => {
      if (!(p.speed > 0)) return p;
      const n = movePlatform(p, h);
      if (inArea(area, n.x, n.y)) return n;
      const half = area.sizeM / 2; if (!left.includes(p.id)) left.push(p.id);
      return { ...n, x: Math.max(-half, Math.min(half, n.x)), y: Math.max(-half, Math.min(half, n.y)), speed: 0 };
    });
  }
  return { platforms: ps, left };
}
// Append a trail point per platform when `every` seconds have passed since the last one (capped length).
export function recordTrails(trails, platforms, t, every = 60, cap = 720) {
  for (const p of platforms) {
    const a = trails[p.id] || (trails[p.id] = []), last = a[a.length - 1];
    if (!last || t - last[0] >= every) { a.push([t, p.x, p.y]); if (a.length > cap) a.shift(); }
  }
  return trails;
}
export const fmtClock = t => { const s = Math.max(0, Math.round(t)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return `T+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
