// Stone geometry (a unique shape per throw) and skipping physics.
//
// The physics is a simplified version of what real stone-skipping research
// (Clanet, Hersen & Bocquet, Nature 2004) found:
//  - A skip needs a shallow angle of incidence (here < ~27°) and enough speed.
//  - Stones tilted ~20° nose-up skip best.
//  - Spin keeps that tilt stable (gyroscopic effect). Without spin the stone
//    wobbles after each bounce until it digs in and sinks.
// Each skip costs some speed and spin, so bounces get shorter and quicker
// until the stone slides to a stop and sinks.

import * as THREE from '../vendor/three.js';
import { rng, clamp, lerp, DEG } from './util.js';

const G = 9.81;
const V_MIN = 2.6;        // m/s horizontal speed needed to skip
const BETA_CRIT = 27;     // deg, max angle of incidence that still skips
const TILT_MIN = 3, TILT_MAX = 42, TILT_IDEAL = 20;

const PALETTES = [
  ['#7d7a75', '#5f5c58', '#9a958d'], // granite grey
  ['#6b5d50', '#4f4439', '#8b7a66'], // warm brown
  ['#5b6670', '#414b55', '#7c8892'], // slate blue
  ['#8a8170', '#6b6354', '#a79d89'], // sandstone
  ['#4e5552', '#363c3a', '#6f7874'], // basalt green-grey
];

/** Builds a flat, slightly irregular river stone ~7cm across. */
export function makeStoneGeometry(seed) {
  const r = rng(seed);
  const geo = new THREE.SphereGeometry(1, 28, 14);
  const pos = geo.attributes.position;
  const rx = 0.036 + r() * 0.01;
  const rz = rx * (0.72 + r() * 0.22);
  const ry = 0.009 + r() * 0.004;
  const lobes = [
    [0.06 + r() * 0.06, r() * 6.28],
    [0.04 + r() * 0.05, r() * 6.28],
    [0.02 + r() * 0.03, r() * 6.28],
  ];
  const pal = PALETTES[Math.floor(r() * PALETTES.length)];
  const cA = new THREE.Color(pal[0]), cB = new THREE.Color(pal[1]), cC = new THREE.Color(pal[2]);
  const colors = new Float32Array(pos.count * 3);
  const speckSeed = r() * 100;
  const tmp = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const th = Math.atan2(v.z, v.x);
    let lobe = 1;
    lobes.forEach(([a, p], k) => { lobe += a * Math.cos((k + 1) * th + p); });
    // Lens profile: flatter faces, rounded rim.
    const flat = Math.sign(v.y) * Math.pow(Math.abs(v.y), 1.35);
    const ring = Math.sqrt(Math.max(0, 1 - v.y * v.y));
    pos.setXYZ(i, v.x * rx * lobe, flat * ry * (0.85 + 0.15 * ring), v.z * rz * lobe);

    const n = hashNoise(v.x * 2.5 + speckSeed, v.y * 2.5, v.z * 2.5);
    const speck = valueNoise(v.x * 14 + speckSeed, v.y * 14, v.z * 14) > 0.84 ? 1 : 0;
    tmp.copy(cA).lerp(cB, clamp(n, 0, 1) * 0.8);
    if (speck) tmp.lerp(cC, 0.4);
    colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 3D value noise in [0,1]. */
function valueNoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

function hashNoise(x, y, z) {
  return valueNoise(x, y, z) * 0.65 + valueNoise(x * 2.1 + 5, y * 2.1, z * 2.1) * 0.35;
}

export class Stone {
  constructor(scene) {
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.renderOrder = 10;
    scene.add(this.mesh);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.state = 'idle';
    this.spinAngle = 0;
    this.listeners = {};
    this.newShape();
  }

  on(evt, fn) { this.listeners[evt] = fn; }
  emit(evt, data) { this.listeners[evt]?.(data); }

  newShape() {
    this.seed = (Math.random() * 1e9) | 0;
    this.mesh.geometry.dispose();
    this.mesh.geometry = makeStoneGeometry(this.seed);
    this.material.roughness = 0.78;
    this.material.color.setRGB(1, 1, 1);
    this.rand = rng(this.seed ^ 0x9e3779b9);
  }

  /** Place the stone in the player's "hand" (the on-screen rock). */
  hold(position, size) {
    this.state = 'idle';
    this.pos.copy(position);
    this.mesh.position.copy(position);
    this.handScale = size;
    this.mesh.scale.setScalar(size);
    this.mesh.visible = true;
  }

  /**
   * Launch. params: { speed m/s, yaw rad, pitch rad, spin01 0..1, spinSign ±1 }
   */
  throw(params) {
    const { speed, yaw, pitch, spin01, spinSign } = params;
    this.vel.set(
      Math.sin(yaw) * Math.cos(pitch) * speed,
      Math.sin(pitch) * speed,
      -Math.cos(yaw) * Math.cos(pitch) * speed,
    );
    this.spin01 = spin01;
    this.spinSign = spinSign;
    this.tilt = clamp(TILT_IDEAL - 3 + (pitch / DEG) * 0.3 + (this.rand() * 2 - 1) * 3, TILT_MIN + 2, TILT_MAX - 5);
    this.skips = 0;
    this.distance = 0;
    this.state = 'flying';
    this.slideTime = 0;
    this.sinkTime = 0;
    this.yaw = yaw;
    this.handScale = this.mesh.scale.x;
  }

  update(dt) {
    if (this.state === 'flying' || this.state === 'sliding' || this.state === 'sinking') {
      const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) this.step(h);
    }
    this.updateVisual(dt);
  }

  step(dt) {
    const v = this.vel;
    if (this.state === 'flying') {
      v.y -= G * dt;
      v.multiplyScalar(1 - 0.012 * dt); // light air drag
      // Spinning, tilted stones curve gently in the direction of spin.
      const vh = Math.hypot(v.x, v.z);
      if (vh > 0.1) {
        const a = this.spinSign * this.spin01 * 0.35 * dt;
        v.x += (-v.z / vh) * a * -1;
        v.z += (v.x / vh) * a * -1;
      }
      this.pos.addScaledVector(v, dt);
      if (this.pos.y <= 0 && v.y < 0) this.contact();
    } else if (this.state === 'sliding') {
      const vh = Math.hypot(v.x, v.z);
      const nv = Math.max(0, vh - 7 * dt);
      if (vh > 0) { v.x *= nv / vh; v.z *= nv / vh; }
      v.y = 0;
      this.pos.addScaledVector(v, dt);
      this.pos.y = 0;
      this.slideTime += dt;
      this.wakeTimer = (this.wakeTimer || 0) - dt;
      if (this.wakeTimer <= 0) {
        this.wakeTimer = 0.07;
        this.emit('wake', { x: this.pos.x, z: this.pos.z });
      }
      if (nv < 0.5 || this.slideTime > 0.45) this.sink('slide');
    } else if (this.state === 'sinking') {
      this.pos.y -= 0.25 * dt;
      v.multiplyScalar(1 - 6 * dt);
      this.pos.x += v.x * dt; this.pos.z += v.z * dt;
      this.sinkTime += dt;
      if (this.sinkTime > 0.8) {
        this.state = 'gone';
        this.mesh.visible = false;
        this.emit('end', { skips: this.skips, distance: this.distance });
      }
    }
    this.distance = Math.max(this.distance, Math.hypot(this.pos.x, this.pos.z));
  }

  contact() {
    const v = this.vel;
    const vh = Math.hypot(v.x, v.z);
    const beta = Math.atan2(-v.y, vh) / DEG;
    const stable = this.tilt >= TILT_MIN && this.tilt <= TILT_MAX;
    this.pos.y = 0;

    if (vh > V_MIN && beta < BETA_CRIT && stable) {
      this.skips++;
      const tiltPen = ((this.tilt - TILT_IDEAL) / 22) ** 2 * 0.12;
      const betaPen = (beta / BETA_CRIT) ** 2 * 0.1;
      const speedPen = 0.35 / vh; // slow stones lose proportionally more per bounce
      const loss = clamp(0.045 + 0.07 * (1 - this.spin01) + tiltPen + betaPen + speedPen + this.rand() * 0.02, 0.04, 0.6);
      const nvh = vh * (1 - loss);
      const betaOut = clamp(beta * 0.5 + 1.8, 2.2, 13) * DEG;
      v.x *= nvh / vh; v.z *= nvh / vh;
      v.y = nvh * Math.tan(betaOut);
      this.pos.y = 0.001;
      // Spin bleeds off; the less spin, the more the tilt wobbles.
      this.spin01 *= 0.94;
      const wobble = 20 * Math.pow(1 - this.spin01, 1.2);
      this.tilt += (this.rand() * 2 - 1) * wobble;
      this.material.roughness = 0.42; // wet
      this.material.color.setRGB(0.82, 0.82, 0.82);
      this.emit('skip', {
        x: this.pos.x, z: this.pos.z, skips: this.skips,
        strength: clamp(vh / 20, 0.1, 1), beta, dirX: v.x / nvh, dirZ: v.z / nvh,
      });
    } else if (this.skips > 0 && beta < 12 && stable) {
      // Out of speed but flat: skim to a stop, then sink.
      this.state = 'sliding';
      v.y = 0;
      this.emit('slide', { x: this.pos.x, z: this.pos.z });
    } else {
      this.sink(this.skips === 0 ? 'plop' : 'dig', vh, beta);
    }
  }

  sink(kind, vh = 0, beta = 0) {
    this.state = 'sinking';
    this.sinkTime = 0;
    this.vel.y = 0;
    this.emit('sink', {
      x: this.pos.x, z: this.pos.z, kind,
      strength: clamp((vh || Math.hypot(this.vel.x, this.vel.z)) / 15, 0.15, 1), beta,
    });
  }

  updateVisual(dt) {
    const m = this.mesh;
    if (this.state === 'idle') return;
    m.position.copy(this.pos);
    // Grow slightly with distance so the stone stays readable far out.
    const d = Math.hypot(this.pos.x, this.pos.z);
    const target = lerp(this.handScale, 1, Math.min(1, d / 2)) * (1 + d / 28);
    m.scale.setScalar(target);
    const rate = 6 + (this.spin01 || 0) * 18;
    this.spinAngle += rate * (this.spinSign || 1) * dt * (this.state === 'flying' ? 1 : 0.4);
    const yaw = Math.atan2(-this.vel.x, -this.vel.z) || this.yaw || 0;
    m.rotation.set(0, 0, 0);
    m.rotateY(yaw);
    m.rotateX((this.tilt || 15) * DEG);
    m.rotateY(this.spinAngle);
  }
}
