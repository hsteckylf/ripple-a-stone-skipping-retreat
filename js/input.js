// Turns a drag that starts on the rock into throw parameters.
//
//   Swipe speed at release  -> throw speed
//   Swipe direction (chord) -> aim left/right
//   Swipe length            -> launch angle: long, sweeping swipe = low and flat;
//                              short flick = high and loopy (which plops)
//   Swipe curvature         -> spin: a curved or hooked swipe adds spin, and
//                              spin is what keeps a stone skipping.

import { clamp, lerp, smoothstep, DEG } from './util.js';

export class ThrowInput {
  constructor(el, handlers) {
    this.el = el;
    this.h = handlers; // { canStart(x,y), onStart(x,y), onMove(x,y), onRelease(params|null) }
    this.active = null;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.cancel(e));
    el.addEventListener('lostpointercapture', (e) => { if (this.active === e.pointerId) this.cancel(e); });
  }

  down(e) {
    if (this.active !== null || !this.h.canStart(e.clientX, e.clientY)) return;
    e.preventDefault();
    this.active = e.pointerId;
    try { this.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    this.samples = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    this.h.onStart(e.clientX, e.clientY);
  }

  move(e) {
    if (e.pointerId !== this.active) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) this.samples.push({ x: ev.clientX, y: ev.clientY, t: ev.timeStamp });
    if (this.samples.length > 400) this.samples.splice(0, this.samples.length - 400);
    this.h.onMove(e.clientX, e.clientY);
  }

  up(e) {
    if (e.pointerId !== this.active) return;
    const lastS = this.samples[this.samples.length - 1];
    if (lastS.x !== e.clientX || lastS.y !== e.clientY) this.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    this.active = null;
    this.h.onRelease(analyzeSwipe(this.samples, window.innerHeight));
  }

  cancel(e) {
    if (e.pointerId !== this.active) return;
    this.active = null;
    this.h.onRelease(null);
  }
}

/** Exported for testing. Returns throw params or null if it wasn't a throw. */
export function analyzeSwipe(samples, H) {
  if (samples.length < 3) return null;
  // Only the final upward stroke counts: if the player wiggled around first,
  // start from the lowest point before release.
  let startIdx = 0;
  for (let i = 0; i < samples.length; i++) if (samples[i].y >= samples[startIdx].y - 1) startIdx = i;
  // startIdx is the last time the finger was at/below its lowest; clamp to leave a stroke
  startIdx = Math.min(startIdx, samples.length - 3);
  const s = samples.slice(startIdx);
  const p0 = s[0], pN = s[s.length - 1];
  const dx = pN.x - p0.x, dy = pN.y - p0.y;
  if (-dy < H * 0.06) return null; // must move up the screen

  // Release velocity over the last ~70ms.
  const tEnd = pN.t;
  let ref = s[0];
  for (let i = s.length - 1; i >= 0; i--) { if (tEnd - s[i].t >= 70) { ref = s[i]; break; } }
  const dt = Math.max((pN.t - ref.t) / 1000, 0.008);
  const vx = (pN.x - ref.x) / dt, vy = (pN.y - ref.y) / dt;
  const sp = Math.hypot(vx, vy) / H; // screen heights per second
  if (sp < 0.35 || vy > 0) return null; // stopped (or moving down) before letting go

  const speed = 4.5 + 20.5 * Math.pow(clamp((sp - 0.35) / 3.4, 0, 1), 0.8);

  const yaw = clamp(Math.atan2(dx, -dy) * 0.7, -22 * DEG, 22 * DEG);

  let length = 0;
  for (let i = 1; i < s.length; i++) length += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
  const lengthN = length / H;
  const pitch = lerp(32, 3, smoothstep(0.08, 0.5, lengthN)) * DEG;

  // Curvature: largest signed sideways deviation from the straight chord.
  const chord = Math.hypot(dx, dy);
  let dev = 0;
  for (const p of s) {
    const c = (dx * (p.y - p0.y) - dy * (p.x - p0.x)) / chord;
    if (Math.abs(c) > Math.abs(dev)) dev = c;
  }
  const curv = dev / chord;
  const spinFrac = clamp(Math.abs(curv) / 0.16, 0, 1);
  const spin01 = 0.18 + 0.82 * spinFrac;
  const spinSign = curv >= 0 ? 1 : -1;

  return { speed, yaw, pitch, spin01, spinSign, debug: { sp, lengthN, curv } };
}
