// Foreground framing (palm, autumn branches, jungle leaves) drawn as
// procedurally generated SVG, plus a 2D canvas for rain streaks and falling
// leaves. The SVG stays crisp, but each piece is pinned to a direction in the
// world: when the camera turns and zooms to follow the stone, the pieces pan
// and grow with the view (and slide out of frame), like real nearby branches.

import { rng } from './util.js';
import * as THREE from '../vendor/three.js';

const NS = 'http://www.w3.org/2000/svg';
const f1 = (n) => n.toFixed(1);

export class Overlay {
  constructor(frameEl, canvas) {
    this.frame = frameEl;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rain = [];
    this.leaves = [];
    this.cfg = null;
    this.resize();
  }

  setScene(cfg) {
    this.cfg = cfg;
    this.frame.innerHTML = '';
    this.frame.dataset.scene = cfg.id;
    const builders = { palm: buildPalm, autumn: buildAutumn, jungle: buildJungle };
    builders[cfg.overlay]?.(this.frame);
    this.rain = [];
    this.leaves = [];
    if (cfg.rain) for (let i = 0; i < 160; i++) this.rain.push(this.newDrop(true));
  }

  /**
   * Record where each piece sits in the world. Call after the scene or the
   * viewport changes, while the camera is at rest.
   */
  anchor(world) {
    this.pins = [];
    for (const el of this.frame.querySelectorAll('.frame-piece')) {
      el.style.transform = '';
      const r = el.getBoundingClientRect();
      const right = el.classList.contains('tr') || el.classList.contains('br');
      const bottom = el.classList.contains('bl') || el.classList.contains('br');
      const ax = right ? r.right : r.left, ay = bottom ? r.bottom : r.top;
      el.style.transformOrigin = `${right ? '100%' : '0'} ${bottom ? '100%' : '0'}`;
      this.pins.push({ el, ax, ay, world: world.restScreenToWorld(ax, ay, 10, new THREE.Vector3()), last: '' });
    }
  }

  /** Move the pinned pieces to match the current camera. */
  follow(world) {
    if (!this.pins) return;
    const cam = world.camera;
    cam.updateMatrixWorld();
    const zoom = Math.tan((world.baseFov * Math.PI) / 360) / Math.tan((cam.fov * Math.PI) / 360);
    const v = this._v || (this._v = new THREE.Vector3());
    for (const p of this.pins) {
      v.copy(p.world).project(cam);
      const sx = ((v.x + 1) / 2) * this.w, sy = ((1 - v.y) / 2) * this.h;
      const t = `translate(${(sx - p.ax).toFixed(1)}px,${(sy - p.ay).toFixed(1)}px) scale(${zoom.toFixed(4)})`;
      if (t !== p.last) { p.el.style.transform = t; p.last = t; }
    }
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  newDrop(anywhere) {
    const z = Math.random(); // 0 far .. 1 near
    return {
      x: Math.random() * (this.w + 100) - 50,
      y: anywhere ? Math.random() * this.h : -40 - Math.random() * 100,
      z, len: 10 + z * 26, v: 700 + z * 900, a: 0.08 + z * 0.18,
    };
  }

  newLeaf() {
    const colors = ['#c8502a', '#e0892e', '#e8b53a', '#a63c22', '#b8752e', '#d4a13a'];
    const fromLeft = Math.random() < 0.5;
    return {
      x: fromLeft ? Math.random() * this.w * 0.4 : this.w * (0.6 + Math.random() * 0.4),
      y: -20, vy: 28 + Math.random() * 22, sway: Math.random() * 6.28, swayRate: 0.9 + Math.random() * 0.8,
      amp: 30 + Math.random() * 40, rot: Math.random() * 6.28, rotRate: (Math.random() - 0.5) * 2.5,
      size: 7 + Math.random() * 6, color: colors[Math.floor(Math.random() * colors.length)], flip: Math.random() * 6.28,
    };
  }

  update(dt) {
    const c = this.ctx, cfg = this.cfg;
    c.clearRect(0, 0, this.w, this.h);
    if (!cfg) return;

    if (cfg.rain) {
      c.lineCap = 'round';
      const slant = 0.12;
      for (let i = 0; i < this.rain.length; i++) {
        const d = this.rain[i];
        d.y += d.v * dt; d.x += d.v * slant * dt;
        if (d.y > this.h + 40) this.rain[i] = this.newDrop(false);
        c.strokeStyle = `rgba(215,228,224,${d.a})`;
        c.lineWidth = 0.6 + d.z * 1.1;
        c.beginPath();
        c.moveTo(d.x, d.y);
        c.lineTo(d.x - d.len * slant, d.y - d.len);
        c.stroke();
      }
    }

    if (cfg.leaves) {
      if (this.leaves.length < 7 && Math.random() < dt * 0.45) this.leaves.push(this.newLeaf());
      for (let i = this.leaves.length - 1; i >= 0; i--) {
        const l = this.leaves[i];
        l.sway += l.swayRate * dt; l.rot += l.rotRate * dt; l.flip += dt * 2.2;
        l.y += l.vy * dt;
        const x = l.x + Math.sin(l.sway) * l.amp;
        if (l.y > this.h + 30) { this.leaves.splice(i, 1); continue; }
        c.save();
        c.translate(x, l.y);
        c.rotate(l.rot + Math.cos(l.sway) * 0.6);
        c.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(l.flip)));
        c.fillStyle = l.color;
        c.globalAlpha = 0.92;
        leafPath(c, l.size);
        c.fill();
        c.restore();
      }
    }
  }
}

function leafPath(c, s) {
  c.beginPath();
  c.moveTo(0, -s);
  c.quadraticCurveTo(s * 0.9, -s * 0.2, 0, s);
  c.quadraticCurveTo(-s * 0.9, -s * 0.2, 0, -s);
}

// ---------------- SVG helpers ----------------

function svg(cls, w, h) {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', `0 0 ${w} ${h}`);
  el.setAttribute('class', 'frame-piece ' + cls);
  el.setAttribute('aria-hidden', 'true');
  return el;
}
function node(tag, attrs, parent) {
  const el = document.createElementNS(NS, tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  parent?.appendChild(el);
  return el;
}
function swayGroup(parent, ox, oy, dur, deg, delay) {
  return node('g', {
    class: 'sway',
    style: `transform-origin:${ox}px ${oy}px;animation-duration:${dur}s;animation-delay:${-delay}s;--sway:${deg}deg`,
  }, parent);
}

/** Point and tangent on a quadratic bezier. */
function qb(p0, p1, p2, t) {
  const u = 1 - t;
  return {
    x: u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    y: u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    tx: 2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]),
    ty: 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]),
  };
}

/** A thin tapered blade from (x,y) in direction ang, with a slight curl. */
function bladePath(x, y, ang, len, width, curl) {
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  const nx = -Math.sin(ang), ny = Math.cos(ang);
  const mx = (x + ex) / 2 + nx * curl, my = (y + ey) / 2 + ny * curl;
  return `M${f1(x)} ${f1(y)}Q${f1(mx + nx * width)} ${f1(my + ny * width)} ${f1(ex)} ${f1(ey)}`
    + `Q${f1(mx - nx * width)} ${f1(my - ny * width)} ${f1(x)} ${f1(y)}Z`;
}

// ---------------- Palm (sunset beach) ----------------

function buildPalm(frame) {
  const r = rng(77);
  const W = 600, H = 600;
  const s = svg('corner tr palm', W, H);
  const defs = node('defs', {}, s);
  const grad = node('linearGradient', { id: 'palmG', x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
  node('stop', { offset: '0', 'stop-color': '#2a1a2c' }, grad);
  node('stop', { offset: '1', 'stop-color': '#140c18' }, grad);

  // Trunk leaning in from off-screen right.
  node('path', {
    d: 'M760 1500 C 660 900, 600 470, 560 120 L 585 115 C 630 470, 700 900, 830 1500 Z',
    fill: '#1a1018',
  }, s);
  const crown = [572, 110];
  // Fronds radiating from the crown, drooping under their own weight.
  const fronds = [
    { ang: 200, len: 470, droop: 170 }, { ang: 168, len: 440, droop: 200 },
    { ang: 232, len: 380, droop: 120 }, { ang: 140, len: 360, droop: 210 },
    { ang: 255, len: 300, droop: 70 }, { ang: 115, len: 300, droop: 180 },
    { ang: 185, len: 330, droop: 230 },
  ];
  fronds.forEach((f, i) => {
    const g = swayGroup(s, crown[0], crown[1], 6 + r() * 4, 1.2 + r() * 1.5, r() * 6);
    const a = (f.ang * Math.PI) / 180;
    const p0 = crown;
    const p2 = [crown[0] + Math.cos(a) * f.len, crown[1] - Math.sin(a) * f.len * 0.35 + f.droop];
    const p1 = [crown[0] + Math.cos(a) * f.len * 0.55, crown[1] - Math.sin(a) * f.len * 0.4 - 40];
    let d = '';
    const steps = 52;
    const tEnd = 0.9;
    for (let k = 3; k <= steps; k++) {
      const t = (k / steps) * tEnd;
      const q = qb(p0, p1, p2, t);
      const tl = Math.hypot(q.tx, q.ty) || 1;
      const tx = q.tx / tl, ty = q.ty / tl;
      const L = 125 * Math.pow(Math.sin(Math.PI * Math.min(0.97, t * 1.05)), 0.5) * (1 - 0.4 * t) + 6;
      for (const side of [-1, 1]) {
        // Leaflets leave the rib at ~55° and then hang toward the ground.
        const nx = -ty * side, ny = tx * side;
        const spread = 0.85 * (1 - 0.6 * t * t); // leaflets fold in toward the tip
        let dx = tx * 0.6 + nx * spread, dy = ty * 0.6 + ny * spread + 0.9;
        const dl = Math.hypot(dx, dy);
        dx /= dl; dy /= dl;
        const la = Math.atan2(dy, dx);
        d += bladePath(q.x, q.y, la, L * (0.85 + r() * 0.3), 6 + 4 * (1 - t), side * 5);
      }
    }
    node('path', { d, fill: 'url(#palmG)' }, g);
    let rib = '';
    for (let k = 0; k <= 30; k++) {
      const q = qb(p0, p1, p2, (k / 30) * tEnd);
      rib += (k ? 'L' : 'M') + f1(q.x) + ' ' + f1(q.y);
    }
    node('path', { d: rib, stroke: '#140c18', 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round' }, g);
    if (i === 0) g.classList.add('lead');
  });
  // Coconuts
  for (const [x, y] of [[560, 132], [580, 138], [568, 146]]) node('circle', { cx: x, cy: y, r: 13, fill: '#1c111a' }, s);
  frame.appendChild(s);
}

// ---------------- Autumn branches (pond) ----------------

const AUTUMN = ['#b8432a', '#d06a2c', '#e39a34', '#e8c04a', '#9c3a24', '#c7802f', '#8a5a2a', '#d8b04a'];

function maplePath(cx, cy, size, rot) {
  // Leaf outline from a polar profile: pointed lobes (maple) or a plain oval
  // leaf (birch/beech), chosen by size parity for variety.
  const maple = Math.round(size * 10) % 3 !== 0;
  let d = '';
  const n = 72;
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * Math.PI * 2; // th = 0 points "up" from the stem
    let rr;
    if (maple) {
      const lobe = Math.pow(Math.abs(Math.cos(th * 2.5)), 6); // 5 sharp points
      const tooth = 0.06 * Math.abs(Math.sin(th * 12.5));
      rr = 0.42 + 0.58 * lobe + tooth;
      rr *= 1 - 0.55 * Math.pow(Math.max(0, -Math.cos(th)), 8); // flatten the stem side
    } else {
      const c = Math.cos(th);
      rr = 0.5 + 0.5 * Math.pow(Math.abs(c), 0.8) * (c > 0 ? 1 : 0.6);
      rr *= 0.62 + 0.38 * Math.abs(c);
    }
    rr *= size;
    const a = th + rot - Math.PI / 2;
    d += (i ? 'L' : 'M') + f1(cx + Math.cos(a) * rr) + ' ' + f1(cy + Math.sin(a) * rr);
  }
  return d + 'Z';
}

function branch(s, r, start, angle, length, width, depth, leaves) {
  const end = [start[0] + Math.cos(angle) * length, start[1] + Math.sin(angle) * length];
  const mid = [(start[0] + end[0]) / 2 + (r() - 0.5) * length * 0.2, (start[1] + end[1]) / 2 + length * 0.12];
  node('path', {
    d: `M${f1(start[0])} ${f1(start[1])}Q${f1(mid[0])} ${f1(mid[1])} ${f1(end[0])} ${f1(end[1])}`,
    stroke: '#3a2b24', 'stroke-width': width, fill: 'none', 'stroke-linecap': 'round',
  }, s);
  if (depth > 0) {
    const kids = 2 + Math.floor(r() * 2);
    for (let k = 0; k < kids; k++) {
      const t = 0.35 + r() * 0.6;
      const q = qb(start, mid, end, t);
      branch(s, r, [q.x, q.y], angle + (r() - 0.5) * 1.4 + 0.25, length * (0.45 + r() * 0.25), width * 0.6, depth - 1, leaves);
    }
  }
  // Leaves cluster around the outer twigs.
  if (depth <= 1) {
    for (let k = 0; k < 7; k++) {
      const t = 0.3 + r() * 0.75;
      const q = qb(start, mid, end, Math.min(t, 1));
      leaves.push({ x: q.x + (r() - 0.5) * 40, y: q.y + 10 + r() * 30, size: 15 + r() * 14, rot: r() * 6.28 });
    }
  }
}

function buildAutumn(frame) {
  const r = rng(12);
  for (const side of ['tl', 'tr']) {
    const W = 560, H = 460;
    const s = svg('corner ' + side + ' autumn', W, H);
    const g = swayGroup(s, side === 'tl' ? 0 : W, 0, 8 + r() * 3, 0.8, r() * 5);
    const leaves = [];
    const start = side === 'tl' ? [-160, -10] : [W + 160, 0];
    const ang = side === 'tl' ? 0.35 : Math.PI - 0.35;
    branch(g, r, start, ang, 470, 18, 2, leaves);
    // Back to front with a little sway per cluster
    leaves.forEach((l, i) => {
      const lg = i % 4 === 0 ? swayGroup(g, l.x, l.y - l.size, 3 + r() * 3, 6, r() * 4) : g;
      node('path', { d: maplePath(l.x, l.y, l.size, l.rot), fill: AUTUMN[Math.floor(r() * AUTUMN.length)], opacity: 0.95 }, lg);
    });
    frame.appendChild(s);
  }
}

// ---------------- Jungle (rainforest) ----------------

const GREENS = ['#1f3a26', '#24452b', '#2d5233', '#183020', '#2a4a2e', '#355c38'];

function tropicalLeaf(parent, r, base, ang, len, width, color) {
  const tip = [base[0] + Math.cos(ang) * len, base[1] + Math.sin(ang) * len + len * 0.25];
  const ctrl = [base[0] + Math.cos(ang) * len * 0.5, base[1] + Math.sin(ang) * len * 0.5 - len * 0.1];
  const steps = 18;
  const left = [], right = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const q = qb(base, ctrl, tip, t);
    const l = Math.hypot(q.tx, q.ty) || 1;
    const nx = -q.ty / l, ny = q.tx / l;
    const w = width * Math.pow(Math.sin(Math.PI * t), 0.8) * (1 - 0.2 * t);
    left.push([q.x + nx * w, q.y + ny * w]);
    right.push([q.x - nx * w, q.y - ny * w]);
  }
  const pts = [...left, ...right.reverse()];
  const d = pts.map((p, i) => (i ? 'L' : 'M') + f1(p[0]) + ' ' + f1(p[1])).join('') + 'Z';
  node('path', { d, fill: color }, parent);
  node('path', {
    d: `M${f1(base[0])} ${f1(base[1])}Q${f1(ctrl[0])} ${f1(ctrl[1])} ${f1(tip[0])} ${f1(tip[1])}`,
    stroke: 'rgba(170,200,160,0.22)', 'stroke-width': 2, fill: 'none',
  }, parent);
  // Side veins
  for (let i = 2; i < steps - 1; i += 2) {
    const q = qb(base, ctrl, tip, i / steps);
    const p = left[i];
    node('path', { d: `M${f1(q.x)} ${f1(q.y)}L${f1(p[0])} ${f1(p[1])}`, stroke: 'rgba(170,200,160,0.12)', 'stroke-width': 1 }, parent);
  }
  // Rain sheen
  node('path', { d, fill: 'url(#wet)', opacity: 0.5 }, parent);
}

function buildJungle(frame) {
  const r = rng(5);
  const pieces = [
    { side: 'tl', W: 520, H: 520, base: [-140, -160], angs: [0.62, 0.95, 1.2, 0.35] },
    { side: 'tr', W: 520, H: 520, base: [660, -160], angs: [2.52, 2.2, 1.94, 2.8] },
  ];
  for (const p of pieces) {
    const s = svg('corner ' + p.side + ' jungle', p.W, p.H);
    const defs = node('defs', {}, s);
    const wet = node('linearGradient', { id: 'wet', x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
    node('stop', { offset: '0', 'stop-color': '#cfe3d4', 'stop-opacity': '0.25' }, wet);
    node('stop', { offset: '0.5', 'stop-color': '#cfe3d4', 'stop-opacity': '0' }, wet);
    p.angs.forEach((a, i) => {
      const g = swayGroup(s, p.base[0], p.base[1], 5 + r() * 4, 1.5 + r(), r() * 5);
      const len = 540 * (0.75 + r() * 0.35);
      tropicalLeaf(g, r, p.base, a, len, len * (0.16 + r() * 0.06), GREENS[(i + Math.floor(r() * 3)) % GREENS.length]);
    });
    {
      // Hanging vines with small leaves
      for (let v = 0; v < 2; v++) {
        const x = p.side === 'tl' ? 120 + r() * 220 : p.W - 120 - r() * 220;
        const len = 220 + r() * 200;
        const g = swayGroup(s, x, 0, 6 + r() * 3, 2.5, r() * 5);
        node('path', { d: `M${f1(x)} -600L${f1(x)} 0Q${f1(x + 25)} ${f1(len / 2)} ${f1(x - 5)} ${f1(len)}`, stroke: '#233a25', 'stroke-width': 3, fill: 'none' }, g);
        for (let k = 1; k < 9; k++) {
          const q = qb([x, 0], [x + 25, len / 2], [x - 5, len], k / 9);
          const side = k % 2 ? 1 : -1;
          node('path', { d: bladePath(q.x, q.y, Math.PI / 2 + side * 1.0, 22, 7, side * 3), fill: GREENS[k % GREENS.length] }, g);
        }
      }
    }
    frame.appendChild(s);
  }
}
