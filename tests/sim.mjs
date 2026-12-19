// Headless checks of the gesture mapping and skip physics:  node tests/sim.mjs
import { analyzeSwipe } from '../js/input.js';

// Stub the three.js-dependent Stone by importing physics through a fake scene.
const { Stone } = await import('../js/stone.js');
const fakeScene = { add() {} };

function swipe({ H = 844, len = 0.45, dur = 0.18, curve = 0, n = 20 }) {
  const s = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    s.push({ x: 200 + Math.sin(t * Math.PI) * curve * len * H, y: 700 - len * H * t, t: t * dur * 1000 });
  }
  return analyzeSwipe(s, H);
}

function run(params, trials = 200) {
  const counts = [];
  for (let i = 0; i < trials; i++) {
    const st = new Stone(fakeScene);
    st.pos.set(0, 1.2, -0.6);
    st.mesh.scale.setScalar(1);
    st.throw(params);
    let t = 0;
    while (st.state !== 'gone' && t < 30) { st.update(1 / 60); t += 1 / 60; }
    counts.push(st.skips);
  }
  counts.sort((a, b) => a - b);
  const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
  return `avg ${avg.toFixed(1)}  median ${counts[counts.length >> 1]}  max ${counts[counts.length - 1]}`;
}

const cases = [
  ['short slow flick', { len: 0.12, dur: 0.25 }],
  ['short fast flick', { len: 0.15, dur: 0.08 }],
  ['medium straight', { len: 0.3, dur: 0.18 }],
  ['long fast straight', { len: 0.5, dur: 0.16 }],
  ['long fast, slight curve', { len: 0.5, dur: 0.16, curve: 0.06 }],
  ['long fast, curved', { len: 0.5, dur: 0.16, curve: 0.16 }],
  ['long slow, curved', { len: 0.5, dur: 0.5, curve: 0.16 }],
  ['medium fast, curved', { len: 0.32, dur: 0.12, curve: 0.16 }],
];
for (const [name, c] of cases) {
  const p = swipe(c);
  if (!p) { console.log(name.padEnd(26), 'rejected'); continue; }
  console.log(name.padEnd(26),
    `speed ${p.speed.toFixed(1)} m/s  pitch ${(p.pitch * 57.3).toFixed(0)}°  spin ${p.spin01.toFixed(2)}  ->  ${run(p)}`);
}
