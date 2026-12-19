# Ripple

*a stone-skipping retreat*

A calm, offline-capable stone-skipping game for phones and desktop browsers.
Swipe the stone toward the water and watch it skip. It's meant to be a quiet,
focusing thing to do when you need a moment.

## Play

- **Swipe up from the stone** at the bottom of the screen. Mouse drag works on desktop.
- **Speed:** a faster swipe throws harder.
- **Angle:** a long, sweeping swipe throws low and flat and skips. A short flick lobs the stone high, and it plops.
- **Spin:** curving your swipe like `(` or `)` adds spin. Spin keeps the stone level, which is what gives long runs.
- **Settings** (gear icon):
  - Location: Sunset Beach, Autumn Pond or Rainforest Lake
  - Music, nature-sound and splash volumes
  - Vibration (Android only)
  - Install and offline download
  - Reset high scores

The HUD shows skips and distance for the current throw. Two records are kept, best skips and best distance, shared across all locations. Plops count toward distance. Scores and settings stay on the device (`localStorage`).

## Run locally

```bash
npm install          # dev tools only: three.js source + esbuild
npm run serve        # http://localhost:8080
```

There is no build step for the app itself. It runs as plain ES modules.
`vendor/three.js` is a committed, minified bundle that contains only the Three.js
classes the game uses. If you start using a new `THREE.X` class, run `npm run vendor`.

## Deploy (GitHub Pages)

1. Push to GitHub.
2. Go to **Settings → Pages → Build and deployment → Deploy from a branch**, then pick `main` and `/ (root)`.
3. The game is served at `https://<user>.github.io/<repo>/`. All paths are relative, so it works in a subfolder.

Installing as an app and playing offline both need HTTPS, which GitHub Pages provides.

**When you change any file, bump `VERSION` in `sw.js`.** Installed copies then pick up the update on their next launch.

## Install and offline

- **Android / Chrome / Edge:** Settings → Play offline → **Install app**.
- **iPhone / iPad:** Safari → Share → **Add to Home Screen**. The settings panel shows these steps, because iOS doesn't allow an install button.
- The service worker caches everything on the first visit. **Download for offline** re-downloads everything, including any recorded audio you add.

## Project layout

| Path | What it does |
|---|---|
| `js/main.js` | Bootstrap, game state machine (intro → ready → held → flying → settling) and the main loop |
| `js/input.js` | Turns a swipe into throw parameters (`analyzeSwipe`) |
| `js/stone.js` | Random stone shape for each throw, plus the skip physics |
| `js/world.js` | Three.js scene: camera follow/zoom, sky, water, distant land, ripples, splashes |
| `js/shaders.js` | GLSL for the sky (clouds, sun), water (reflection, glitter, impact and rain ripples) and land |
| `js/scenes.js` | **Per-location config**: colors, light, land, overlay, rain, leaves, audio |
| `js/overlay.js` | Procedural SVG framing (palm, autumn branches, jungle leaves) pinned to world directions so it pans and zooms with the camera, plus 2D rain and falling leaves |
| `js/audio.js` | Web Audio: generative music, ambience, splash effects and recorded-audio slots |
| `js/ui.js` | HUD, settings sheet, install and offline status |
| `js/storage.js` | Local settings and best scores |
| `sw.js` | Offline cache |
| `tests/sim.mjs` | Runs swipes through the physics to check the balance: `node tests/sim.mjs` |

## Physics (tuning knobs in `js/stone.js`)

The model is loosely based on Clanet et al., *"Secrets of successful stone-skipping"* (Nature, 2004):

- A stone skips only if it hits the water at a shallow angle (`BETA_CRIT` = 27°) and is moving fast enough (`V_MIN` = 2.6 m/s).
- Its tilt must stay between 3° and 42°. About 20° is ideal.
- Each skip costs speed: a base amount, plus more for low spin, a poor tilt, a steep hit and a slow stone.
- Spin decays with each skip. With less spin, the tilt wobbles more until the stone digs in.
- When the stone runs out of speed it slides to a stop and sinks.

With the current balance, a straight swipe gives about 5 skips, a slight curve about 9, and a fast, well-curved swipe about 15. Run `node tests/sim.mjs` after changing anything.

## Adding a location

Add an entry to `SCENES` in `js/scenes.js`, then add its ID to `SCENE_ORDER`. For sound, add a `MUSIC` entry and an `ambience_<id>` method in `js/audio.js`, or point `audio/manifest.json` at recordings. For framing, add a builder in `js/overlay.js`.

## Audio

Everything is generated in code by default. Recorded files can replace any slot; see [`audio/README.md`](audio/README.md).

Three.js is MIT licensed (`vendor/THREE-LICENSE.txt`).
