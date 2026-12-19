// The 3D world: renderer, camera, sky dome, water, distant land, lights,
// splash particles and the ripple registry.

import * as THREE from '../vendor/three.js';
import {
  SKY_VERT, SKY_FRAG, WATER_VERT, WATER_FRAG, LAND_VERT, LAND_FRAG,
  SPLASH_VERT, SPLASH_FRAG, MAX_RIPPLES,
} from './shaders.js';
import { rng, clamp, lerp, damp, DEG } from './util.js';

export const EYE_HEIGHT = 1.6;
const REST_TARGET = new THREE.Vector3(0, 0, -12);
const MAX_SPLASH = 400;

export class World {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 6000);
    this.camera.position.set(0, EYE_HEIGHT, 0);
    this.lookTarget = REST_TARGET.clone();
    this.baseFov = 55;
    this.fov = 55;
    this.follow = null; // a Vector3 to track, or null to rest

    this.time = 0;
    this.skyUniforms = makeSkyUniforms();

    // Sky dome
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
      side: THREE.BackSide, depthWrite: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), skyMat);
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);

    // Water
    this.ripples = [];
    for (let i = 0; i < MAX_RIPPLES; i++) this.ripples.push(new THREE.Vector4(0, 0, -100, 0));
    this.rippleIndex = 0;
    this.waterUniforms = {
      ...this.skyUniforms,
      uCam: { value: this.camera.position },
      uDeep: { value: new THREE.Color() },
      uShallow: { value: new THREE.Color() },
      uWave: { value: 0.5 },
      uGlitter: { value: 0 },
      uFog: { value: 0.003 },
      uRain: { value: 0 },
      uRipples: { value: this.ripples },
    };
    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG,
    });
    const waterGeo = new THREE.PlaneGeometry(9000, 9000, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(waterGeo, waterMat);
    this.water.renderOrder = -5;
    this.scene.add(this.water);

    // Lights (for the stone)
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.5);
    // Soft fill from behind the viewer so the stone in hand is never a silhouette.
    this.fill = new THREE.DirectionalLight(0xffffff, 1.9);
    this.fill.position.set(0.3, 3, 4);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.fill);

    this.land = new THREE.Group();
    this.scene.add(this.land);

    this.initSplash();
    this.resize();
  }

  // ---------- scene switching ----------

  setScene(cfg) {
    this.cfg = cfg;
    const s = cfg.sky, u = this.skyUniforms;
    u.uZenith.value.set(s.zenith);
    u.uMid.value.set(s.mid);
    u.uHorizon.value.set(s.horizon);
    u.uSunColor.value.set(s.sunColor);
    u.uCloudLight.value.set(s.cloudLight);
    u.uCloudDark.value.set(s.cloudDark);
    u.uSunSize.value = s.sunSize;
    u.uSunGlow.value = s.sunGlow;
    u.uCloudCover.value = s.cloudCover;
    u.uCloudSpeed.value = s.cloudSpeed;
    const el = s.sunElevation * DEG, az = s.sunAzimuth * DEG;
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();

    const w = cfg.water, wu = this.waterUniforms;
    wu.uDeep.value.set(w.deep);
    wu.uShallow.value.set(w.shallow);
    wu.uWave.value = w.waveHeight;
    wu.uGlitter.value = w.glitter;
    wu.uFog.value = w.fog;
    wu.uRain.value = cfg.rain;

    const l = cfg.light;
    this.hemi.color.set(l.sky);
    this.hemi.groundColor.set(l.ground);
    this.hemi.intensity = l.hemi;
    this.sun.color.set(l.sun);
    this.sun.intensity = l.sunIntensity;
    this.sun.position.copy(u.uSunDir.value).multiplyScalar(50);

    this.splashMat.uniforms.uColor.value.set(cfg.rain ? '#cfdcd6' : '#e8eef2');

    this.buildLand(cfg);
    for (const r of this.ripples) r.w = 0;
  }

  buildLand(cfg) {
    for (const child of [...this.land.children]) {
      child.geometry.dispose();
      child.material.dispose();
      this.land.remove(child);
    }
    for (const spec of cfg.land) {
      const geo = landGeometry(spec);
      const cols = (spec.palette || [spec.color]).map((c) => new THREE.Color(c));
      const pal = [0, 1, 2].map((i) => cols[i % cols.length]);
      const mk = (reflect) => new THREE.ShaderMaterial({
        uniforms: {
          ...this.skyUniforms,
          uCam: { value: this.camera.position },
          uFog: { value: cfg.water.fog },
          uMist: { value: cfg.rain ? 0.35 : 0.1 },
          uReflect: { value: reflect ? 1 : 0 },
          uPal0: { value: pal[0] },
          uPal1: { value: pal[1] },
          uPal2: { value: pal[2] },
          uTexture: { value: spec.trees ? 1 : 0.4 },
        },
        vertexShader: LAND_VERT, fragmentShader: LAND_FRAG,
        transparent: reflect, depthWrite: !reflect, depthTest: !reflect,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mk(false));
      mesh.renderOrder = -4;
      const mirror = new THREE.Mesh(geo, mk(true));
      mirror.scale.y = -1;
      mirror.renderOrder = -3;
      this.land.add(mesh, mirror);
    }
  }

  // ---------- ripples & splashes ----------

  addRipple(x, z, amp) {
    const r = this.ripples[this.rippleIndex];
    r.set(x, z, this.time, amp);
    this.rippleIndex = (this.rippleIndex + 1) % MAX_RIPPLES;
  }

  initSplash() {
    const geo = new THREE.BufferGeometry();
    this.sPos = new Float32Array(MAX_SPLASH * 3);
    this.sSize = new Float32Array(MAX_SPLASH);
    this.sAlpha = new Float32Array(MAX_SPLASH);
    this.sVel = new Float32Array(MAX_SPLASH * 3);
    this.sLife = new Float32Array(MAX_SPLASH);
    this.sMax = new Float32Array(MAX_SPLASH);
    geo.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sSize, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.sAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.splashMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color('#e8eef2') }, uScale: { value: 400 } },
      vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG,
      transparent: true, depthWrite: false,
    });
    this.splash = new THREE.Points(geo, this.splashMat);
    this.splash.frustumCulled = false;
    this.splash.renderOrder = 5;
    this.scene.add(this.splash);
    this.sNext = 0;
  }

  /** Throw droplets up from a water impact. strength ~0..1, dir = travel direction (x,z). */
  splashAt(x, z, strength, dirX = 0, dirZ = -1, crown = false) {
    const count = Math.round((crown ? 40 : 10) + strength * (crown ? 40 : 22));
    for (let n = 0; n < count; n++) {
      const i = this.sNext;
      this.sNext = (this.sNext + 1) % MAX_SPLASH;
      const a = Math.random() * Math.PI * 2;
      const spread = crown ? 1.0 : 0.55;
      const out = (0.3 + Math.random() * 0.9) * spread * (0.6 + strength);
      const fwd = crown ? 0 : (0.5 + Math.random()) * strength * 1.4;
      this.sPos[i * 3] = x; this.sPos[i * 3 + 1] = 0.01; this.sPos[i * 3 + 2] = z;
      this.sVel[i * 3] = Math.cos(a) * out + dirX * fwd;
      this.sVel[i * 3 + 1] = (crown ? 2.2 : 1.1) * (0.5 + Math.random()) * (0.5 + strength);
      this.sVel[i * 3 + 2] = Math.sin(a) * out + dirZ * fwd;
      this.sMax[i] = this.sLife[i] = 0.5 + Math.random() * (crown ? 0.7 : 0.4);
      this.sSize[i] = (crown ? 0.035 : 0.022) * (0.6 + Math.random() * 0.8);
    }
  }

  updateSplash(dt) {
    for (let i = 0; i < MAX_SPLASH; i++) {
      if (this.sLife[i] <= 0) { this.sAlpha[i] = 0; continue; }
      this.sLife[i] -= dt;
      this.sVel[i * 3 + 1] -= 9.8 * dt;
      this.sPos[i * 3] += this.sVel[i * 3] * dt;
      this.sPos[i * 3 + 1] += this.sVel[i * 3 + 1] * dt;
      this.sPos[i * 3 + 2] += this.sVel[i * 3 + 2] * dt;
      if (this.sPos[i * 3 + 1] < 0) this.sLife[i] = 0;
      this.sAlpha[i] = clamp(this.sLife[i] / this.sMax[i], 0, 1) * 0.9;
    }
    const g = this.splash.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aAlpha.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
  }

  // ---------- camera ----------

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Portrait screens need a taller field of view to keep the horizon framed.
    this.baseFov = w / h < 1 ? 62 : 48;
    if (!this.follow) this.fov = this.baseFov;
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
    this.splashMat.uniforms.uScale.value = h * this.renderer.getPixelRatio() / (2 * Math.tan(this.fov * DEG / 2));
    this.viewW = w; this.viewH = h;
  }

  updateCamera(dt) {
    let target = REST_TARGET, fov = this.baseFov, rate = 1.6;
    if (this.follow) {
      const f = this.follow;
      const d = Math.hypot(f.x, f.z);
      // Look a little beyond the stone; zoom in gently as it travels.
      this.tmpTarget = this.tmpTarget || new THREE.Vector3();
      const ahead = 1 + 2.5 / Math.max(d, 1);
      this.tmpTarget.set(f.x * ahead, 0, Math.min(-6, f.z * ahead - 3));
      target = this.tmpTarget;
      fov = clamp(2 * Math.atan(9 / Math.max(d, 1)) / DEG, 16, this.baseFov);
      rate = 2.2;
    }
    const k = damp(rate, dt);
    this.lookTarget.lerp(target, k);
    this.fov = lerp(this.fov, fov, damp(rate * 0.8, dt));
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.lookTarget);
    this.splashMat.uniforms.uScale.value = this.viewH * this.renderer.getPixelRatio() / (2 * Math.tan(this.fov * DEG / 2));
  }

  /** World position for a screen point at a given distance in front of the *rest* camera. */
  restScreenToWorld(sx, sy, dist, out = new THREE.Vector3()) {
    if (!this._restCam) this._restCam = new THREE.PerspectiveCamera();
    const c = this._restCam;
    c.position.set(0, EYE_HEIGHT, 0);
    c.fov = this.baseFov; c.aspect = this.camera.aspect; c.near = 0.05; c.far = 100;
    c.updateProjectionMatrix();
    c.lookAt(REST_TARGET);
    c.updateMatrixWorld();
    const ndc = new THREE.Vector3((sx / this.viewW) * 2 - 1, -(sy / this.viewH) * 2 + 1, 0.5).unproject(c);
    const dir = ndc.sub(c.position).normalize();
    return out.copy(c.position).addScaledVector(dir, dist);
  }

  /** World size of one CSS pixel at distance 'dist' from the rest camera. */
  pixelWorldSize(dist) {
    return (2 * dist * Math.tan(this.baseFov * DEG / 2)) / this.viewH;
  }

  update(dt) {
    this.time += dt;
    this.skyUniforms.uTime.value = this.time;
    this.updateSplash(dt);
    this.updateCamera(dt);
  }

  render() { this.renderer.render(this.scene, this.camera); }
}

function makeSkyUniforms() {
  return {
    uZenith: { value: new THREE.Color() },
    uMid: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunColor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 0.1, -1).normalize() },
    uCloudLight: { value: new THREE.Color() },
    uCloudDark: { value: new THREE.Color() },
    uSunSize: { value: 0 },
    uSunGlow: { value: 0 },
    uCloudCover: { value: 0 },
    uCloudSpeed: { value: 0 },
    uTime: { value: 0 },
  };
}

/** A curved ribbon of distant land (hills or a treeline) along an arc. */
function landGeometry(spec) {
  const r = rng(spec.seed);
  const span = spec.to - spec.from;
  const arcLen = (span * DEG) * spec.radius; // metres along the shore
  // Enough segments to resolve individual crowns (~1.5 m apart).
  const segs = Math.min(2400, Math.max(48, Math.round(spec.trees ? arcLen / 1.5 : span * 3)));
  const phases = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];

  // Treeline crowns: overlapping rounded bumps of varied width and height,
  // measured in metres along the shore so they look right at any distance.
  const crowns = [];
  if (spec.trees) {
    let m = 0;
    while (m < arcLen) {
      const w = 3 + r() * 6;
      crowns.push({ c: m / arcLen, w: w / arcLen, h: 0.5 + r() * 0.5 });
      m += w * (0.45 + r() * 0.4);
    }
  }

  const pos = [], hAttr = [], idx = [];
  let ci = 0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = (spec.from + span * t) * DEG;
    const edge = Math.pow(Math.sin(Math.PI * t), 0.6); // taper at both ends
    let h = 0.55 + 0.25 * Math.sin(t * 5.1 + phases[0]) + 0.15 * Math.sin(t * 11.3 + phases[1]) * spec.rough
      + 0.08 * Math.sin(t * 23.7 + phases[2]) * spec.rough;
    if (spec.trees) {
      while (ci < crowns.length - 1 && crowns[ci].c + crowns[ci].w < t) ci++;
      let best = 0;
      for (let k = Math.max(0, ci - 6); k < Math.min(crowns.length, ci + 8); k++) {
        const c = crowns[k];
        const d = (t - c.c) / c.w;
        if (Math.abs(d) < 1) best = Math.max(best, c.h * Math.sqrt(1 - d * d));
      }
      h = 0.5 + 0.18 * Math.sin(t * 6 + phases[3]) + best * 0.35;
    }
    h = Math.max(0.02, h * edge) * spec.height;
    const x = Math.sin(ang) * spec.radius, z = -Math.cos(ang) * spec.radius;
    pos.push(x, 0, z, x, h, z);
    hAttr.push(0, 1);
    if (i < segs) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aH', new THREE.Float32BufferAttribute(hAttr, 1));
  geo.setIndex(idx);
  return geo;
}
