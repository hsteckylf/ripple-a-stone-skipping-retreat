// Local-only persistence (settings + best scores). No server, no accounts.

const KEY = 'ripple.v1';

const DEFAULTS = {
  scene: 'beach',
  musicVolume: 0.55,
  ambienceVolume: 0.7,
  sfxVolume: 0.85,
  haptics: true,
  best: { skips: 0, distance: 0 }, // across all locations; distance in metres
  throws: 0,        // lifetime throw count (shown in settings)
  seenHint: false,  // first-run "how to throw" hint dismissed
};

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const saved = JSON.parse(raw);
    // Older builds kept a best per location: fold those into the single best.
    if (saved.bests && !saved.best) {
      saved.best = { skips: Math.max(0, ...Object.values(saved.bests)), distance: 0 };
    }
    delete saved.bests;
    return { ...structuredClone(DEFAULTS), ...saved };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode / quota */ }
}

export const store = {
  get(key) { return state[key]; },
  set(key, value) { state[key] = value; save(); },
  best() { return { ...state.best }; },
  /** Records a throw; returns which records it set. Distance in metres (rounded). */
  submit(skips, distance) {
    state.throws += 1;
    const newSkips = skips > state.best.skips;
    const newDistance = distance > state.best.distance;
    if (newSkips) state.best.skips = skips;
    if (newDistance) state.best.distance = distance;
    save();
    return { skips: newSkips, distance: newDistance };
  },
  resetBests() { state.best = { skips: 0, distance: 0 }; state.throws = 0; save(); },
};
