// Local-only persistence (settings + best scores). No server, no accounts.

const KEY = 'skippingStones.v1';

const DEFAULTS = {
  scene: 'beach',
  musicVolume: 0.55,
  ambienceVolume: 0.7,
  sfxVolume: 0.85,
  haptics: true,
  bests: {},        // { [sceneId]: number }
  throws: 0,        // lifetime throw count (shown in settings)
  seenHint: false,  // first-run "how to throw" hint dismissed
};

let state = load();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    return { ...structuredClone(DEFAULTS), ...JSON.parse(raw) };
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
  best(sceneId) { return state.bests[sceneId] || 0; },
  /** Records a score; returns true if it is a new best for that scene. */
  submit(sceneId, skips) {
    state.throws += 1;
    const isBest = skips > (state.bests[sceneId] || 0);
    if (isBest) state.bests[sceneId] = skips;
    save();
    return isBest;
  },
  resetBests() { state.bests = {}; state.throws = 0; save(); },
};
