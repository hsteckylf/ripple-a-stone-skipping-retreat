// Ripple: app bootstrap and game loop.

import { World } from './world.js';
import { Stone } from './stone.js';
import { ThrowInput } from './input.js';
import { AudioEngine } from './audio.js';
import { Overlay } from './overlay.js';
import { UI } from './ui.js';
import { store } from './storage.js';
import { SCENES } from './scenes.js';
import { clamp, damp, lerp } from './util.js';

const CM = 37.8; // CSS px per cm (CSS reference pixel = 1/96 in)
const ROCK_DIST = 0.7; // metres in front of the camera where the hand-held stone sits

const glCanvas = document.getElementById('gl');
const world = new World(glCanvas);
const overlay = new Overlay(document.getElementById('frame'), document.getElementById('fx'));
const audio = new AudioEngine();
const stone = new Stone(world.scene);
const halo = document.getElementById('halo');
const hintEl = document.getElementById('hint');
const intro = document.getElementById('intro');

audio.vol = { music: store.get('musicVolume'), ambience: store.get('ambienceVolume'), sfx: store.get('sfxVolume') };

// ---------- state ----------
// intro -> ready -> held -> flying -> settling -> ready ...
let phase = 'intro';
let sceneId = SCENES[store.get('scene')] ? store.get('scene') : 'beach';
let rock = { x: 0, y: 0, px: 80 };
const restPos = world.camera.position.clone();
const holdPos = restPos.clone();
let spawnT = 1; // 0..1 rise-in animation for a new stone
let settleTimer = 0;
let lastSkips = 0;

const ui = new UI({
  onScene: (id, scoresOnly) => {
    if (!scoresOnly) setScene(id);
    ui.setBest(store.best());
  },
  onVolume: (key, v) => audio.setVolume({ musicVolume: 'music', ambienceVolume: 'ambience', sfxVolume: 'sfx' }[key], v),
});

function setScene(id) {
  sceneId = id;
  const cfg = SCENES[id];
  world.setScene(cfg);
  overlay.setScene(cfg);
  overlay.anchor(world);
  audio.setScene(id);
  ui.setBest(store.best());
  document.querySelector('meta[name=theme-color]').content = cfg.sky.zenith;
}

// ---------- layout ----------
function safeBottom() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--safe-b');
  const probe = document.createElement('div');
  probe.style.cssText = `position:fixed;height:${v || '0px'};visibility:hidden`;
  document.body.appendChild(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return h;
}

function layout() {
  world.resize();
  overlay.resize();
  overlay.anchor(world);
  const w = window.innerWidth, h = window.innerHeight;
  const px = clamp(Math.min(w, h) * 0.2, 64, 110);
  // Rock sits ~2cm above the bottom edge (plus any home-indicator inset).
  rock = { x: w / 2, y: h - safeBottom() - 2 * CM - px * 0.3, px };
  world.restScreenToWorld(rock.x, rock.y, ROCK_DIST, restPos);
  halo.style.left = rock.x + 'px';
  halo.style.top = rock.y + 'px';
  halo.style.width = halo.style.height = px * 1.5 + 'px';
  halo.style.margin = `${-px * 0.75}px 0 0 ${-px * 0.75}px`;
  hintEl.style.bottom = `${h - rock.y + px * 0.9}px`;
  if (phase === 'ready' || phase === 'intro') placeInHand(restPos);
}

function handScale() {
  // Stone geometry is ~8.5cm across; scale it to look ~rock.px wide on screen.
  return (rock.px * world.pixelWorldSize(ROCK_DIST)) / 0.085;
}

function placeInHand(p) {
  holdPos.copy(p);
  stone.hold(p, handScale());
}

// ---------- input ----------
new ThrowInput(glCanvas, {
  canStart(x, y) {
    if (phase !== 'ready' || ui.isOpen || spawnT < 0.6) return false;
    return Math.hypot(x - rock.x, y - rock.y) < Math.max(56, rock.px * 0.95);
  },
  onStart() {
    phase = 'held';
    halo.classList.remove('on');
    audio.unlock();
  },
  onMove(x, y) {
    if (phase !== 'held') return;
    world.restScreenToWorld(x, y, ROCK_DIST, holdPos);
  },
  onRelease(params) {
    if (phase !== 'held') return;
    if (!params) { phase = 'ready'; halo.classList.add('on'); return; }
    throwStone(params);
  },
});

function throwStone(params) {
  phase = 'flying';
  halo.classList.remove('on');
  hintEl.hidden = true;
  lastSkips = 0;
  ui.setSkips(0);
  ui.setDistance(0);
  stone.pos.copy(stone.mesh.position);
  stone.throw(params);
  world.follow = stone.pos;
  audio.whoosh(clamp(params.speed / 24, 0, 1));
  store.set('seenHint', true);
}

// ---------- stone events ----------
const vibrate = (ms) => { if (store.get('haptics') && navigator.vibrate) navigator.vibrate(ms); };
const panFor = (x, z) => clamp((x / Math.max(4, -z)) * 2.2, -1, 1);

stone.on('skip', (e) => {
  lastSkips = e.skips;
  ui.setSkips(e.skips);
  world.addRipple(e.x, e.z, 0.012 + 0.02 * e.strength);
  world.splashAt(e.x, e.z, e.strength, e.dirX, e.dirZ);
  audio.skip({ strength: e.strength, dist: Math.hypot(e.x, e.z), pan: panFor(e.x, e.z) });
  vibrate(8);
});
stone.on('wake', (e) => world.addRipple(e.x, e.z, 0.004));
stone.on('slide', (e) => {
  world.addRipple(e.x, e.z, 0.008);
  audio.slide({ dist: Math.hypot(e.x, e.z), pan: panFor(e.x, e.z) });
});
stone.on('sink', (e) => {
  const plop = e.kind === 'plop';
  world.addRipple(e.x, e.z, plop ? 0.035 : 0.016);
  if (plop) world.splashAt(e.x, e.z, e.strength, 0, -1, true);
  else if (e.kind === 'dig') world.splashAt(e.x, e.z, e.strength * 0.6, 0, -1);
  audio.plop({ strength: e.strength, dist: Math.hypot(e.x, e.z), pan: panFor(e.x, e.z), soft: !plop });
  vibrate(plop ? 22 : 12);
});
stone.on('end', (e) => {
  phase = 'settling';
  settleTimer = 1.3;
  const metres = Math.round(e.distance);
  ui.setDistance(metres);
  const rec = store.submit(e.skips, metres);
  ui.setBest(store.best());
  const sk = `${e.skips} ${e.skips === 1 ? 'skip' : 'skips'}`;
  const skHtml = rec.skips ? `<b>${sk}</b>` : sk;
  const mHtml = rec.distance ? `<b>${metres} m</b>` : `${metres} m`;
  if (rec.skips || rec.distance) {
    ui.toast(`New best · ${skHtml} · ${mHtml}`, 3200);
    audio.chime();
  } else {
    ui.toast(`${sk} · ${metres} m`, 2200);
  }
});

function spawnStone() {
  stone.newShape();
  placeInHand(restPos);
  spawnT = 0;
  phase = 'ready';
  halo.classList.add('on');
}

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (phase === 'settling') {
    settleTimer -= dt;
    if (settleTimer < 0.6) world.follow = null;
    if (settleTimer <= 0) spawnStone();
  }

  if (phase === 'ready' || phase === 'held' || phase === 'intro') {
    // Idle: the stone rests in hand, rising in when new and bobbing slightly.
    spawnT = Math.min(1, spawnT + dt * 1.6);
    const target = phase === 'held' ? holdPos : restPos;
    const m = stone.mesh;
    m.position.lerp(target, phase === 'held' ? damp(30, dt) : damp(10, dt));
    const ease = 1 - Math.pow(1 - spawnT, 3);
    if (phase !== 'held') m.position.y = lerp(target.y - 0.12, target.y, ease) + Math.sin(now / 1100) * 0.002;
    m.scale.setScalar(handScale() * (0.4 + 0.6 * ease));
    m.rotation.set(0.55 + Math.sin(now / 1700) * 0.04, now / 9000, Math.sin(now / 2300) * 0.05);
    m.visible = true;
  }

  stone.update(dt);
  if (phase === 'flying') ui.setDistance(Math.round(stone.distance));
  world.update(dt);
  overlay.update(dt);
  overlay.follow(world);
  world.render();
  requestAnimationFrame(frame);
}

// ---------- startup ----------
setScene(sceneId);
layout();
window.addEventListener('resize', layout);
window.addEventListener('orientationchange', () => setTimeout(layout, 250));
requestAnimationFrame(frame);

document.getElementById('begin').addEventListener('click', async () => {
  intro.classList.add('gone');
  setTimeout(() => intro.remove(), 1200);
  phase = 'ready';
  halo.classList.add('on');
  if (!store.get('seenHint')) hintEl.hidden = false;
  await audio.unlock();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) audio.suspend();
  else if (phase !== 'intro') audio.resume();
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
}

// Exposed for automated testing / debugging in the console.
window.__skip = { world, stone, audio, ui, get phase() { return phase; }, rock: () => rock, throwStone };
