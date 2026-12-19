// Audio: generative music, scene ambience and water sound effects, all
// synthesized with the Web Audio API so the app is tiny and fully offline.
//
// Recorded audio can replace any synthesized part: list files in
// audio/manifest.json (see audio/README.md). A recorded file, when present,
// is used instead of the generated version for that slot.

/** Recorded audio may only come from this app's own audio/ folder. */
export const isSafeAudioPath = (p) =>
  typeof p === 'string' && /^audio\/[A-Za-z0-9_\-][A-Za-z0-9_\-./]*\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(p) && !p.includes('..');

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------------- music definitions ----------------
const MUSIC = {
  beach: {
    chords: [[50, 57, 61, 66], [47, 54, 62, 69], [43, 50, 59, 66], [45, 52, 57, 64]],
    chordDur: 9, padWave: 'triangle', padCutoff: 900, padGain: 0.05,
    scale: [62, 64, 66, 69, 71, 74, 76, 78, 81], noteGap: [1.8, 4.5], voice: 'pluck', noteGain: 0.09,
  },
  pond: {
    chords: [[45, 52, 60, 64, 67], [41, 48, 57, 64], [48, 55, 59, 64], [43, 50, 59, 62]],
    chordDur: 11, padWave: 'sine', padCutoff: 700, padGain: 0.06,
    scale: [57, 60, 62, 64, 67, 69, 72, 74, 76], noteGap: [2.2, 5.5], voice: 'piano', noteGain: 0.08,
  },
  rainforest: {
    chords: [[40, 47, 55, 59, 62], [36, 43, 52, 59], [43, 50, 55, 62], [38, 45, 54, 57]],
    chordDur: 12, padWave: 'triangle', padCutoff: 600, padGain: 0.04,
    scale: [64, 67, 69, 71, 74, 76, 79, 81], noteGap: [1.4, 4.0], voice: 'marimba', noteGain: 0.07,
    drone: [28, 35],
  },
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.vol = { music: 0.55, ambience: 0.7, sfx: 0.85 };
    this.sceneId = null;
    this.layers = { music: null, ambience: null };
    this.buffers = {};
    this.manifest = null;
  }

  get ready() { return !!this.ctx; }

  /** Must be called from a user gesture (required on iOS/Android). */
  async unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    // Play a silent buffer so iOS fully unlocks output.
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
    comp.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(comp);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(3.6, 2.6);
    this.reverbOut = ctx.createGain(); this.reverbOut.gain.value = 0.9;
    this.reverb.connect(this.reverbOut).connect(this.master);

    this.bus = {};
    for (const k of ['music', 'ambience', 'sfx']) {
      const g = ctx.createGain();
      g.gain.value = this.vol[k];
      g.connect(this.master);
      this.bus[k] = g;
    }
    this.musicVerb = ctx.createGain(); this.musicVerb.gain.value = 0.55;
    this.bus.music.connect(this.musicVerb).connect(this.reverb);
    this.sfxVerb = ctx.createGain(); this.sfxVerb.gain.value = 0.18;
    this.bus.sfx.connect(this.sfxVerb).connect(this.reverb);

    this.noise = {
      white: this.noiseBuffer('white', 4),
      pink: this.noiseBuffer('pink', 6),
      brown: this.noiseBuffer('brown', 6),
    };

    await this.loadManifest();
    if (this.sceneId) { const id = this.sceneId; this.sceneId = null; this.setScene(id); }
  }

  async loadManifest() {
    try {
      const res = await fetch('audio/manifest.json', { cache: 'no-cache' });
      if (res.ok) this.manifest = await res.json();
    } catch { this.manifest = null; }
  }

  async loadFile(url) {
    if (!isSafeAudioPath(url)) { if (url) console.warn('Ignoring audio path outside audio/:', url); return null; }
    if (this.buffers[url]) return this.buffers[url];
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
      this.buffers[url] = buf;
      return buf;
    } catch (err) {
      console.warn('Could not load audio', url, err);
      return null;
    }
  }

  setVolume(kind, v) {
    this.vol[kind] = v;
    if (this.bus) this.bus[kind].gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
  }

  suspend() { this.ctx?.suspend().catch(() => {}); }
  resume() { this.ctx?.resume().catch(() => {}); }
  get running() { return this.ctx && this.ctx.state === 'running'; }

  // ---------------- scene layers ----------------

  setScene(id) {
    if (id === this.sceneId) return;
    this.sceneId = id;
    if (!this.ctx) return;
    for (const k of ['music', 'ambience']) {
      this.layers[k]?.stop(2.5);
      this.layers[k] = null;
    }
    this.startLayer('music', id);
    this.startLayer('ambience', id);
  }

  async startLayer(kind, id) {
    const file = this.manifest?.[id]?.[kind];
    const layer = new Layer(this, this.bus[kind]);
    this.layers[kind] = layer;
    if (file) {
      const buf = await this.loadFile(file);
      if (this.layers[kind] !== layer) return; // scene changed while loading
      if (buf) { layer.loopBuffer(buf); return; }
    }
    if (kind === 'music') this.synthMusic(layer, MUSIC[id]);
    else this['ambience_' + id]?.(layer);
  }

  // ---------------- helpers ----------------

  impulse(seconds, decay) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  noiseBuffer(type, seconds) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (type === 'white') d[i] = w;
        else if (type === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
        } else {
          last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5;
        }
      }
      // Crossfade the loop seam.
      const f = Math.min(2048, len >> 4);
      for (let i = 0; i < f; i++) { const t = i / f; d[i] = d[i] * t + d[len - f + i] * (1 - t); }
    }
    return buf;
  }

  noiseSource(type, dest, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise[type];
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(dest);
    s.start(0, Math.random() * s.buffer.duration);
    return s;
  }

  filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    return f;
  }

  gain(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  panner(p) {
    if (this.ctx.createStereoPanner) { const n = this.ctx.createStereoPanner(); n.pan.value = p; return n; }
    return this.gain(1);
  }

  // ---------------- music ----------------

  synthMusic(layer, def) {
    const ctx = this.ctx;
    const out = this.gain(1);
    out.connect(layer.out);
    let chordIdx = 0;

    const playChord = () => {
      if (!this.running) return;
      const t = ctx.currentTime + 0.05;
      const chord = def.chords[chordIdx++ % def.chords.length];
      const dur = def.chordDur;
      for (const n of chord) this.padNote(out, midi(n), t, dur + 4, def);
    };
    playChord();
    layer.every(def.chordDur * 1000, playChord);

    if (def.drone) {
      for (const n of def.drone) {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = midi(n);
        const g = this.gain(0); g.gain.setTargetAtTime(0.05, ctx.currentTime, 3);
        o.connect(g).connect(out); o.start();
        layer.nodes.push(o);
      }
    }

    const melody = () => {
      if (this.running) {
        const t = ctx.currentTime + 0.05;
        const phrase = Math.random() < 0.35 ? 2 + Math.floor(Math.random() * 3) : 1;
        let idx = Math.floor(Math.random() * def.scale.length);
        for (let i = 0; i < phrase; i++) {
          idx = Math.max(0, Math.min(def.scale.length - 1, idx + pick([-2, -1, 1, 2])));
          this.voiceNote(out, midi(def.scale[idx]), t + i * rand(0.28, 0.5), def.voice, def.noteGain * rand(0.6, 1));
        }
      }
      layer.after(rand(def.noteGap[0], def.noteGap[1]) * 1000, melody);
    };
    layer.after(2500, melody);
  }

  padNote(dest, freq, t, dur, def) {
    const ctx = this.ctx;
    const f = this.filter('lowpass', def.padCutoff, 0.4);
    f.frequency.setValueAtTime(def.padCutoff * 0.6, t);
    f.frequency.linearRampToValueAtTime(def.padCutoff, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(def.padCutoff * 0.6, t + dur);
    const g = this.gain(0);
    const peak = def.padGain;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 3);
    g.gain.setValueAtTime(peak, t + dur - 4);
    g.gain.linearRampToValueAtTime(0, t + dur);
    f.connect(g).connect(dest);
    for (const [type, det, lvl] of [[def.padWave, -7, 1], [def.padWave, 7, 1], ['sawtooth', 0, 0.18]]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = freq; o.detune.value = det;
      const og = this.gain(lvl);
      o.connect(og).connect(f);
      o.start(t); o.stop(t + dur + 0.1);
    }
  }

  voiceNote(dest, freq, t, voice, vel) {
    const ctx = this.ctx;
    const partials = voice === 'marimba'
      ? [[1, 1, 1.4], [4, 0.25, 0.25], [10, 0.05, 0.08]]
      : voice === 'piano'
        ? [[1, 1, 2.6], [2, 0.4, 1.2], [3, 0.15, 0.6], [4, 0.06, 0.4]]
        : [[1, 1, 2.2], [2, 0.3, 0.9], [3, 0.1, 0.4]];
    const pan = this.panner(rand(-0.4, 0.4));
    const lp = this.filter('lowpass', voice === 'marimba' ? 2600 : 3400, 0.5);
    lp.connect(pan).connect(dest);
    for (const [mult, amp, decay] of partials) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      o.detune.value = rand(-4, 4);
      const g = this.gain(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * amp, t + (voice === 'piano' ? 0.012 : 0.006));
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(g).connect(lp);
      o.start(t); o.stop(t + decay + 0.05);
    }
  }

  // ---------------- ambience ----------------

  ambience_beach(layer) {
    const ctx = this.ctx;
    // Low ocean bed
    const bedF = this.filter('lowpass', 220);
    const bedG = this.gain(0.32);
    this.noiseSource('brown', bedF); bedF.connect(bedG).connect(layer.out);
    // Waves: swelling filtered noise
    const wf = this.filter('lowpass', 400, 0.3);
    const wg = this.gain(0.04);
    layer.nodes.push(this.noiseSource('brown', wf));
    wf.connect(wg).connect(layer.out);
    // Foam hiss
    const ff = this.filter('highpass', 1400);
    const ff2 = this.filter('lowpass', 6000);
    const fg = this.gain(0);
    layer.nodes.push(this.noiseSource('pink', ff));
    ff.connect(ff2).connect(fg).connect(layer.out);

    const wave = () => {
      if (this.running) {
        const t = ctx.currentTime + 0.05, d = rand(7, 11), peak = rand(0.35, 0.6);
        wg.gain.cancelScheduledValues(t); wf.frequency.cancelScheduledValues(t); fg.gain.cancelScheduledValues(t);
        wg.gain.setValueAtTime(wg.gain.value, t);
        wg.gain.linearRampToValueAtTime(peak, t + d * 0.42);
        wg.gain.linearRampToValueAtTime(0.05, t + d);
        wf.frequency.setValueAtTime(wf.frequency.value, t);
        wf.frequency.linearRampToValueAtTime(rand(900, 1300), t + d * 0.45);
        wf.frequency.linearRampToValueAtTime(350, t + d);
        fg.gain.setValueAtTime(0, t);
        fg.gain.linearRampToValueAtTime(0, t + d * 0.38);
        fg.gain.linearRampToValueAtTime(peak * 0.16, t + d * 0.55);
        fg.gain.linearRampToValueAtTime(0, t + d * 0.95);
        layer.after(d * 1000 * 0.92, wave);
      } else layer.after(1000, wave);
    };
    wave();
    this.windLayer(layer, 0.05);
  }

  ambience_pond(layer) {
    this.windLayer(layer, 0.16);
    const ctx = this.ctx;
    // Soft lapping water at the bank
    const lf = this.filter('lowpass', 320), lg = this.gain(0.12);
    this.noiseSource('brown', lf); lf.connect(lg).connect(layer.out);
    // Leaf rustle gusts
    const rf = this.filter('highpass', 2600), rg = this.gain(0);
    layer.nodes.push(this.noiseSource('white', rf));
    rf.connect(rg).connect(layer.out);
    const gust = () => {
      if (this.running) {
        const t = ctx.currentTime + 0.05, d = rand(1.5, 3.5);
        rg.gain.setValueAtTime(0, t);
        rg.gain.linearRampToValueAtTime(rand(0.015, 0.035), t + d * 0.4);
        rg.gain.linearRampToValueAtTime(0, t + d);
      }
      layer.after(rand(5000, 13000), gust);
    };
    layer.after(3000, gust);
    // An occasional small songbird, far off
    const bird = () => {
      if (this.running) this.songbird(layer.out, rand(-0.8, 0.8), 0.035);
      layer.after(rand(9000, 22000), bird);
    };
    layer.after(5000, bird);
  }

  ambience_rainforest(layer) {
    const ctx = this.ctx;
    // Rain on water and leaves
    const hp = this.filter('highpass', 500), lp = this.filter('lowpass', 7500), rg = this.gain(0.3);
    this.noiseSource('pink', hp); hp.connect(lp).connect(rg).connect(layer.out);
    const cf = this.filter('lowpass', 380), cg = this.gain(0.2);
    this.noiseSource('brown', cf); cf.connect(cg).connect(layer.out);
    // Individual drops
    const drops = () => {
      if (this.running) {
        const t0 = ctx.currentTime + 0.05;
        for (let i = 0; i < 14; i++) this.drop(layer.out, t0 + Math.random() * 0.5);
      }
      layer.after(500, drops);
    };
    drops();
    // Insects: slow swells of a high, pulsing buzz
    const inF = this.filter('bandpass', 6200, 9), inG = this.gain(0), inAM = this.gain(0.5);
    layer.nodes.push(this.noiseSource('white', inF));
    const lfo = ctx.createOscillator(); lfo.frequency.value = 42; const lfoG = this.gain(0.5);
    lfo.connect(lfoG).connect(inAM.gain); lfo.start(); layer.nodes.push(lfo);
    inF.connect(inAM).connect(inG).connect(layer.out);
    const insects = () => {
      if (this.running) {
        const t = ctx.currentTime + 0.05, d = rand(10, 22);
        inG.gain.setValueAtTime(inG.gain.value, t);
        inG.gain.linearRampToValueAtTime(rand(0.04, 0.09), t + d * 0.5);
        inG.gain.linearRampToValueAtTime(0.005, t + d);
        layer.after(d * 1000, insects);
      } else layer.after(1000, insects);
    };
    insects();
    // Birds and frogs
    const birds = () => {
      if (this.running) this.tropicalBird(layer.out);
      layer.after(rand(3500, 10000), birds);
    };
    layer.after(2000, birds);
    const frogs = () => {
      if (this.running) (Math.random() < 0.6 ? this.frogCroak : this.frogPeep).call(this, layer.out);
      layer.after(rand(4000, 11000), frogs);
    };
    layer.after(4000, frogs);
  }

  windLayer(layer, level) {
    const ctx = this.ctx;
    const bp = this.filter('bandpass', 500, 0.6), g = this.gain(level);
    layer.nodes.push(this.noiseSource('pink', bp));
    bp.connect(g).connect(layer.out);
    const drift = () => {
      if (this.running) {
        const t = ctx.currentTime, d = rand(3, 6);
        bp.frequency.setTargetAtTime(rand(280, 900), t, d / 2);
        g.gain.setTargetAtTime(level * rand(0.4, 1.3), t, d / 2);
      }
      layer.after(rand(3000, 6000), drift);
    };
    drift();
  }

  drop(dest, t) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource(); s.buffer = this.noise.white;
    const bp = this.filter('bandpass', rand(1800, 6500), rand(2, 6));
    const g = this.gain(0), p = this.panner(rand(-1, 1));
    const v = Math.pow(Math.random(), 2.5) * 0.25;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + rand(0.006, 0.02));
    s.connect(bp).connect(g).connect(p).connect(dest);
    s.start(t, Math.random() * 3, 0.03);
  }

  chirp(dest, t, f0, f1, dur, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.15);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
    return o;
  }

  songbird(dest, pan, vol) {
    const p = this.panner(pan); p.connect(dest);
    const t0 = this.ctx.currentTime + 0.05;
    const n = 3 + Math.floor(Math.random() * 4);
    const base = rand(2800, 3800);
    let t = t0;
    for (let i = 0; i < n; i++) {
      const d = rand(0.06, 0.14);
      this.chirp(p, t, base * rand(0.9, 1.25), base * rand(0.75, 1.4), d, vol * rand(0.6, 1));
      t += d + rand(0.03, 0.12);
    }
  }

  tropicalBird(dest) {
    const ctx = this.ctx;
    const p = this.panner(rand(-0.9, 0.9)); p.connect(dest);
    const t = ctx.currentTime + 0.05;
    const kind = Math.floor(Math.random() * 4);
    if (kind === 0) { // descending whistles
      const f = rand(1800, 2600), reps = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < reps; i++) this.chirp(p, t + i * 0.5, f, f * 0.65, 0.38, 0.05);
    } else if (kind === 1) { // trill
      const o = this.chirp(p, t, rand(2800, 3600), rand(2600, 3400), 0.7, 0.035);
      const lfo = ctx.createOscillator(); lfo.frequency.value = rand(18, 30);
      const lg = this.gain(rand(200, 400)); lfo.connect(lg).connect(o.frequency);
      lfo.start(t); lfo.stop(t + 0.75);
    } else if (kind === 2) { // soft dove-like coo
      const f = rand(480, 620);
      this.chirp(p, t, f, f * 1.12, 0.35, 0.05);
      this.chirp(p, t + 0.45, f * 1.1, f * 0.95, 0.6, 0.045);
    } else { // rising call-and-answer
      const f = rand(1200, 1600);
      this.chirp(p, t, f, f * 1.6, 0.22, 0.04);
      this.chirp(p, t + 0.3, f * 1.1, f * 1.8, 0.22, 0.04);
      this.chirp(p, t + 0.65, f * 1.8, f * 1.2, 0.3, 0.035);
    }
  }

  frogCroak(dest) {
    const ctx = this.ctx;
    const p = this.panner(rand(-0.9, 0.9)); p.connect(dest);
    const t0 = ctx.currentTime + 0.05;
    const f = rand(160, 260), croaks = 2 + Math.floor(Math.random() * 3);
    for (let c = 0; c < croaks; c++) {
      const t = t0 + c * rand(0.5, 0.75);
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const bp = this.filter('bandpass', f * 4, 3);
      const g = this.gain(0);
      const pulses = 5 + Math.floor(Math.random() * 3);
      for (let i = 0; i < pulses; i++) {
        const tp = t + i * 0.05;
        g.gain.setValueAtTime(0, tp);
        g.gain.linearRampToValueAtTime(0.06, tp + 0.01);
        g.gain.linearRampToValueAtTime(0, tp + 0.04);
      }
      o.connect(bp).connect(g).connect(p);
      o.start(t); o.stop(t + pulses * 0.05 + 0.05);
    }
  }

  frogPeep(dest) {
    const p = this.panner(rand(-0.9, 0.9)); p.connect(dest);
    const t0 = this.ctx.currentTime + 0.05, f = rand(2300, 3000);
    const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) this.chirp(p, t0 + i * rand(0.18, 0.3), f * 0.85, f, 0.07, 0.03);
  }

  // ---------------- sound effects ----------------

  /** dist in metres, pan -1..1, strength 0..1 */
  sfxChain(dist, pan) {
    const a = 1 / (1 + dist / 18);
    const lp = this.filter('lowpass', 9000 / (1 + dist / 25), 0.5);
    const p = this.panner(Math.max(-1, Math.min(1, pan)));
    lp.connect(p).connect(this.bus.sfx);
    return { a, input: lp };
  }

  async recordedSfx(kind, dist, pan, rate = 1, vol = 1) {
    const list = this.manifest?.sfx?.[kind];
    if (!list || !list.length) return false;
    const buf = await this.loadFile(pick(list));
    if (!buf) return false;
    const { a, input } = this.sfxChain(dist, pan);
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate * rand(0.92, 1.08);
    const g = this.gain(a * vol); s.connect(g).connect(input); s.start();
    return true;
  }

  skip({ strength = 0.5, dist = 5, pan = 0 } = {}) {
    if (!this.running) return;
    if (this.manifest?.sfx?.skip?.length) { this.recordedSfx('skip', dist, pan, 0.9 + strength * 0.3); return; }
    const ctx = this.ctx, t = ctx.currentTime + 0.005;
    const { a, input } = this.sfxChain(dist, pan);
    // Slap
    const s = ctx.createBufferSource(); s.buffer = this.noise.white;
    const bp = this.filter('bandpass', rand(1800, 3200), 0.8);
    const g = this.gain(0);
    g.gain.setValueAtTime(0.5 * a * (0.4 + strength), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035 + strength * 0.03);
    s.connect(bp).connect(g).connect(input);
    s.start(t, Math.random() * 3, 0.08);
    // Plip (a small bubble resonance rises in pitch)
    const f0 = rand(500, 800) * (1.2 - strength * 0.3);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 2.4, t + 0.06);
    const og = this.gain(0);
    og.gain.setValueAtTime(0.3 * a, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(og).connect(input);
    o.start(t); o.stop(t + 0.1);
  }

  plop({ strength = 0.6, dist = 5, pan = 0, soft = false } = {}) {
    if (!this.running) return;
    if (this.manifest?.sfx?.plop?.length) { this.recordedSfx('plop', dist, pan, soft ? 1.2 : 1, soft ? 0.6 : 1); return; }
    const ctx = this.ctx, t = ctx.currentTime + 0.005;
    const { a, input } = this.sfxChain(dist, pan);
    const k = soft ? 0.5 : 1;
    // Bubble
    const f0 = rand(200, 280) * (soft ? 1.5 : 1);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 3, t + 0.14);
    const og = this.gain(0);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.linearRampToValueAtTime(0.45 * a * k, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(og).connect(input); o.start(t); o.stop(t + 0.22);
    // Splash
    const s = ctx.createBufferSource(); s.buffer = this.noise.white;
    const lp = this.filter('lowpass', 1600 + strength * 1400, 0.7);
    const g = this.gain(0);
    g.gain.setValueAtTime(0.35 * a * k * (0.5 + strength), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25 + strength * 0.25);
    s.connect(lp).connect(g).connect(input); s.start(t, Math.random() * 3, 0.6);
    // Thump
    if (!soft) {
      const th = ctx.createOscillator(); th.type = 'sine';
      th.frequency.setValueAtTime(110, t); th.frequency.exponentialRampToValueAtTime(45, t + 0.15);
      const tg = this.gain(0);
      tg.gain.setValueAtTime(0.35 * a, t); tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      th.connect(tg).connect(input); th.start(t); th.stop(t + 0.2);
    }
    // Trailing bubbles
    for (let i = 0; i < 3; i++) {
      const tb = t + rand(0.15, 0.6), fb = rand(700, 1300);
      const b = ctx.createOscillator(); b.type = 'sine';
      b.frequency.setValueAtTime(fb, tb); b.frequency.exponentialRampToValueAtTime(fb * 1.8, tb + 0.04);
      const bg = this.gain(0);
      bg.gain.setValueAtTime(0.06 * a * k, tb); bg.gain.exponentialRampToValueAtTime(0.0001, tb + 0.05);
      b.connect(bg).connect(input); b.start(tb); b.stop(tb + 0.06);
    }
  }

  slide({ dist = 10, pan = 0 } = {}) {
    if (!this.running) return;
    if (this.manifest?.sfx?.slide?.length) { this.recordedSfx('slide', dist, pan); return; }
    const ctx = this.ctx, t = ctx.currentTime + 0.005;
    const { a, input } = this.sfxChain(dist, pan);
    const s = ctx.createBufferSource(); s.buffer = this.noise.pink;
    const lp = this.filter('bandpass', 1200, 0.6);
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.25 * a, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    s.connect(lp).connect(g).connect(input); s.start(t, Math.random() * 3, 0.5);
  }

  whoosh(strength = 0.5) {
    if (!this.running) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.005;
    const s = ctx.createBufferSource(); s.buffer = this.noise.pink;
    const bp = this.filter('bandpass', 500, 1.2);
    bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(1800, t + 0.22);
    const g = this.gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.18 * (0.4 + strength), t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    s.connect(bp).connect(g).connect(this.bus.sfx); s.start(t, Math.random() * 3, 0.35);
  }

  /** A gentle rising arpeggio for a new best. */
  chime() {
    if (!this.running) return;
    const t = this.ctx.currentTime + 0.05;
    const def = MUSIC[this.sceneId] || MUSIC.beach;
    const notes = def.scale.slice(-5);
    notes.forEach((n, i) => this.voiceNote(this.bus.sfx, midi(n), t + i * 0.12, def.voice, 0.07));
  }
}

/** A group of nodes and timers that can be faded out and torn down together. */
class Layer {
  constructor(engine, bus) {
    this.e = engine;
    this.out = engine.gain(0);
    this.out.connect(bus);
    this.out.gain.setTargetAtTime(1, engine.ctx.currentTime, 1.2);
    this.nodes = [];
    this.timers = [];
    this.stopped = false;
  }
  after(ms, fn) {
    if (this.stopped) return;
    const id = setTimeout(() => { this.timers = this.timers.filter((x) => x !== id); if (!this.stopped) fn(); }, ms);
    this.timers.push(id);
  }
  every(ms, fn) {
    if (this.stopped) return;
    this.timers.push(setInterval(() => { if (!this.stopped) fn(); }, ms));
  }
  loopBuffer(buf) {
    const s = this.e.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.connect(this.out); s.start();
    this.nodes.push(s);
  }
  stop(fade = 2) {
    this.stopped = true;
    this.timers.forEach((id) => { clearTimeout(id); clearInterval(id); });
    const ctx = this.e.ctx;
    this.out.gain.cancelScheduledValues(ctx.currentTime);
    this.out.gain.setTargetAtTime(0, ctx.currentTime, fade / 4);
    setTimeout(() => {
      this.nodes.forEach((n) => { try { n.stop(); } catch { /* already stopped */ } });
      this.out.disconnect();
    }, fade * 1000 + 200);
  }
}
