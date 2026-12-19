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

  /**
   * Move the pinned pieces with the current camera. FOLLOW < 1 softens the
   * motion: under full telephoto zoom, nearby branches would otherwise swell
   * to fill the view. They still pan and grow with the camera, just less.
   */
  follow(world) {
    if (!this.pins) return;
    const FOLLOW = 0.5;
    const cam = world.camera;
    cam.updateMatrixWorld();
    const zoomFull = Math.tan((world.baseFov * Math.PI) / 360) / Math.tan((cam.fov * Math.PI) / 360);
    const zoom = 1 + (zoomFull - 1) * FOLLOW;
    const v = this._v || (this._v = new THREE.Vector3());
    for (const p of this.pins) {
      v.copy(p.world).project(cam);
      const sx = ((v.x + 1) / 2) * this.w, sy = ((1 - v.y) / 2) * this.h;
      const t = `translate(${((sx - p.ax) * FOLLOW).toFixed(1)}px,${((sy - p.ay) * FOLLOW).toFixed(1)}px) scale(${zoom.toFixed(4)})`;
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

// Each piece is drawn as a complete object that continues well past the
// screen edges (trunks run far down, canopies far up), because the camera can
// turn and zoom to reveal parts that are off-screen at rest.

// ---------------- Palm (sunset beach) ----------------

function buildPalm(frame) {
  const r = rng(77);
  const W = 600, H = 600;
  const s = svg('corner tr palm', W, H);
  const defs = node('defs', {}, s);
  const grad = node('linearGradient', { id: 'palmG', x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
  node('stop', { offset: '0', 'stop-color': '#2a1a2c' }, grad);
  node('stop', { offset: '1', 'stop-color': '#140c18' }, grad);

  const crown = [560, 112];
  // Trunk: leans in from far below-right, tapering toward the crown.
  const base = [1150, 4200], ctrl = [700, 1200];
  const left = [], right = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const q = qb(base, ctrl, crown, t);
    const l = Math.hypot(q.tx, q.ty), nx = -q.ty / l, ny = q.tx / l;
    const w = 34 - 20 * t;
    left.push([q.x + nx * w / 2, q.y + ny * w / 2]);
    right.push([q.x - nx * w / 2, q.y - ny * w / 2]);
  }
  const pts = [...left, ...right.reverse()];
  node('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + f1(p[0]) + ' ' + f1(p[1])).join('') + 'Z', fill: '#1a1018' }, s);
  // Faint growth rings
  for (let i = 0; i < 26; i++) {
    const t = 0.55 + i * 0.017;
    const q = qb(base, ctrl, crown, t);
    const l = Math.hypot(q.tx, q.ty), nx = -q.ty / l, ny = q.tx / l, w = (34 - 20 * t) / 2;
    node('path', { d: `M${f1(q.x + nx * w)} ${f1(q.y + ny * w)}L${f1(q.x - nx * w)} ${f1(q.y - ny * w)}`, stroke: '#2a1c26', 'stroke-width': 1.2 }, s);
  }

  // Fronds radiating all the way round, arching up and then falling.
  // a = direction in degrees (0 = right, 90 = up), L = length.
  const fronds = [
    { a: 192, L: 470 }, { a: 165, L: 440 }, { a: 218, L: 360 }, { a: 140, L: 380 },
    { a: 115, L: 300 }, { a: 88, L: 250 }, { a: 62, L: 300 }, { a: 35, L: 370 },
    { a: 8, L: 420 }, { a: -22, L: 340 }, { a: 248, L: 260 }, { a: 178, L: 330 },
  ];
  fronds.forEach((f) => {
    const g = swayGroup(s, crown[0], crown[1], 6 + r() * 4, 1.2 + r() * 1.5, r() * 6);
    const ar = (f.a * Math.PI) / 180;
    const dx = Math.cos(ar), up = Math.sin(ar);
    const lift = Math.max(0, up); // upward fronds rise higher before falling
    const p0 = crown;
    const p1 = [crown[0] + dx * f.L * 0.5, crown[1] - f.L * (0.16 + 0.45 * lift)];
    const p2 = [crown[0] + dx * f.L * (0.95 - 0.35 * lift), crown[1] + f.L * (0.42 - 0.25 * lift - 0.25 * Math.min(0, up))];
    let d = '';
    const steps = 46, tEnd = 0.93;
    for (let k = 3; k <= steps; k++) {
      const t = (k / steps) * tEnd;
      const q = qb(p0, p1, p2, t);
      const tl = Math.hypot(q.tx, q.ty) || 1;
      const tx = q.tx / tl, ty = q.ty / tl;
      const L = (0.24 * f.L) * Math.pow(Math.sin(Math.PI * Math.min(0.97, t * 1.05)), 0.55) * (1 - 0.35 * t) + 6;
      for (const side of [-1, 1]) {
        // Leaflets leave the rib, then hang with gravity.
        const nx = -ty * side, ny = tx * side;
        const spread = 0.8 * (1 - 0.6 * t * t);
        let lx = tx * 0.55 + nx * spread, ly = ty * 0.55 + ny * spread + 1.15;
        const ll = Math.hypot(lx, ly);
        lx /= ll; ly /= ll;
        d += bladePath(q.x, q.y, Math.atan2(ly, lx), L * (0.85 + r() * 0.3), 5 + 4 * (1 - t), side * 5);
      }
    }
    node('path', { d, fill: 'url(#palmG)' }, g);
    let rib = '';
    for (let k = 0; k <= 30; k++) {
      const q = qb(p0, p1, p2, (k / 30) * tEnd);
      rib += (k ? 'L' : 'M') + f1(q.x) + ' ' + f1(q.y);
    }
    node('path', { d: rib, stroke: '#140c18', 'stroke-width': 4, fill: 'none', 'stroke-linecap': 'round' }, g);
  });
  // Coconuts tucked under the crown
  for (const [x, y] of [[548, 128], [570, 132], [558, 142]]) node('circle', { cx: x, cy: y, r: 12, fill: '#1c111a' }, s);
  frame.appendChild(s);
}

// ---------------- Autumn trees (pond) ----------------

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
      branch(s, r, [q.x, q.y], angle + (r() - 0.5) * 1.4 + 0.15, length * (0.45 + r() * 0.25), width * 0.6, depth - 1, leaves);
    }
  }
  // Leaves cluster around the outer twigs.
  if (depth <= 1) {
    for (let k = 0; k < 8; k++) {
      const t = 0.3 + r() * 0.75;
      const q = qb(start, mid, end, Math.min(t, 1));
      leaves.push({ x: q.x + (r() - 0.5) * 44, y: q.y + 8 + r() * 30, size: 14 + r() * 13, rot: r() * 6.28 });
    }
  }
}

function buildAutumn(frame) {
  const r = rng(12);
  for (const side of ['tl', 'tr']) {
    const W = 560, H = 460;
    const s = svg('corner ' + side + ' autumn', W, H);
    const flip = side === 'tr';
    const X = (x) => (flip ? W - x : x); // mirror for the right-hand tree
    // Trunk just off the screen edge, running far up and down.
    const tx = -240;
    node('path', {
      d: `M${f1(X(tx - 46))} -2200 C ${f1(X(tx - 30))} 0, ${f1(X(tx - 70))} 900, ${f1(X(tx - 60))} 3800`
        + ` L ${f1(X(tx + 40))} 3800 C ${f1(X(tx + 20))} 900, ${f1(X(tx + 45))} 0, ${f1(X(tx + 24))} -2200 Z`,
      fill: '#2f231e',
    }, s);
    const g = swayGroup(s, X(tx), 0, 8 + r() * 3, 0.8, r() * 5);
    const leaves = [];
    // Branches leave the trunk at several heights; the upper ones fill the
    // canopy above the screen for when the camera looks up.
    const limbs = [
      { y: 30, a: 0.3, L: 560, w: 19 }, { y: -130, a: 0.12, L: 600, w: 19 },
      { y: -310, a: -0.04, L: 560, w: 18 }, { y: -490, a: -0.18, L: 500, w: 17 },
      { y: 200, a: 0.5, L: 400, w: 15 },
    ];
    for (const l of limbs) {
      const ang = flip ? Math.PI - l.a : l.a;
      branch(g, r, [X(tx + 10), l.y], ang, l.L, l.w, 2, leaves);
    }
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
  for (let i = 2; i < steps - 1; i += 2) {
    const q = qb(base, ctrl, tip, i / steps);
    const p = left[i];
    node('path', { d: `M${f1(q.x)} ${f1(q.y)}L${f1(p[0])} ${f1(p[1])}`, stroke: 'rgba(170,200,160,0.12)', 'stroke-width': 1 }, parent);
  }
  node('path', { d, fill: 'url(#wet)', opacity: 0.5 }, parent);
}

function buildJungle(frame) {
  const r = rng(5);
  for (const side of ['tl', 'tr']) {
    const W = 520, H = 520;
    const s = svg('corner ' + side + ' jungle', W, H);
    const flip = side === 'tr';
    const X = (x) => (flip ? W - x : x);
    const defs = node('defs', {}, s);
    const wet = node('linearGradient', { id: 'wet', x1: '0', y1: '0', x2: '1', y2: '1' }, defs);
    node('stop', { offset: '0', 'stop-color': '#cfe3d4', 'stop-opacity': '0.25' }, wet);
    node('stop', { offset: '0.5', 'stop-color': '#cfe3d4', 'stop-opacity': '0' }, wet);

    // Overhanging canopy: a dense mass above the screen with a soft, leafy
    // lower edge, ending in a rounded lobe toward the middle of the view.
    const edgeY = -150, reach = 470;
    let canopy = `M${f1(X(-2400))} -2400 L${f1(X(-2400))} ${edgeY}`;
    for (let x = -2400; x < reach; x += 36 + r() * 30) {
      const y = edgeY + (x > reach - 160 ? -(x - (reach - 160)) * 0.9 : 0) + r() * 26;
      canopy += ` Q${f1(X(x + 20))} ${f1(y + 46)} ${f1(X(x + 50))} ${f1(y)}`;
    }
    canopy += ` L${f1(X(reach + 40))} -2400 Z`;
    node('path', { d: canopy, fill: '#16291b' }, s);
    // The limb the big leaves hang from.
    node('path', {
      d: `M${f1(X(-2400))} ${edgeY + 20} C ${f1(X(0))} ${edgeY + 10}, ${f1(X(220))} ${edgeY + 40}, ${f1(X(reach - 60))} ${edgeY - 30}`,
      stroke: '#2a2a1e', 'stroke-width': 26, fill: 'none', 'stroke-linecap': 'round',
    }, s);

    const angs = flip ? [2.52, 2.2, 1.94, 2.8] : [0.62, 0.95, 1.2, 0.35];
    const bases = [X(-60), X(70), X(170), X(-180)];
    angs.forEach((a, i) => {
      const base = [bases[i], edgeY + 22];
      const g = swayGroup(s, base[0], base[1], 5 + r() * 4, 1.5 + r(), r() * 5);
      const len = 460 * (0.75 + r() * 0.35);
      tropicalLeaf(g, r, base, a, len, len * (0.16 + r() * 0.06), GREENS[(i + Math.floor(r() * 3)) % GREENS.length]);
    });
    // Vines hanging from the limb
    for (let v = 0; v < 2; v++) {
      const x = X(150 + r() * 220);
      const len = 260 + r() * 200;
      const top = edgeY + 20;
      const g = swayGroup(s, x, top, 6 + r() * 3, 2.5, r() * 5);
      node('path', { d: `M${f1(x)} ${top}Q${f1(x + 25)} ${f1(top + len / 2)} ${f1(x - 5)} ${f1(top + len)}`, stroke: '#233a25', 'stroke-width': 3, fill: 'none' }, g);
      for (let k = 1; k < 9; k++) {
        const q = qb([x, top], [x + 25, top + len / 2], [x - 5, top + len], k / 9);
        const sd = k % 2 ? 1 : -1;
        node('path', { d: bladePath(q.x, q.y, Math.PI / 2 + sd * 1.0, 22, 7, sd * 3), fill: GREENS[k % GREENS.length] }, g);
      }
    }
    frame.appendChild(s);
  }
}
