// Service worker: keeps a full offline copy of the game.
// Bump VERSION whenever any file changes so devices pick up the update.
const VERSION = 'v1.3.0';
const CACHE = `ripple-${VERSION}`;
const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/main.js', 'js/world.js', 'js/shaders.js', 'js/stone.js', 'js/input.js',
  'js/audio.js', 'js/overlay.js', 'js/ui.js', 'js/scenes.js', 'js/storage.js', 'js/util.js',
  'vendor/three.js',
  'audio/manifest.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/monochrome-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ripple-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // The audio manifest is network-first so newly added recordings show up.
  if (url.pathname.endsWith('/audio/manifest.json')) {
    e.respondWith(fetch(req).then((res) => { putCache(req, res.clone()); return res; }).catch(() => caches.match(req)));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) putCache(req, res.clone());
      return res;
    } catch (err) {
      if (req.mode === 'navigate') return caches.match('index.html');
      throw err;
    }
  })());
});

async function putCache(req, res) {
  if (!res.ok) return;
  const c = await caches.open(CACHE);
  await c.put(req, res);
}

async function listAll() {
  const files = [...ASSETS];
  // Include any recorded audio listed in the audio manifest.
  try {
    const m = await (await fetch('audio/manifest.json', { cache: 'no-cache' })).json();
    const ok = (p) => /^audio\/[A-Za-z0-9_\-][A-Za-z0-9_\-./]*\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(p) && !p.includes('..');
    const add = (v) => { if (typeof v === 'string' && ok(v)) files.push(v); else if (Array.isArray(v)) v.forEach(add); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => { if (!k.startsWith('_')) add(x); }); };
    add(m);
  } catch { /* offline: use what we have */ }
  return [...new Set(files)];
}

self.addEventListener('message', (e) => {
  const reply = (msg) => e.source?.postMessage(msg);
  if (e.data?.type === 'status') {
    e.waitUntil((async () => {
      const files = await listAll();
      const c = await caches.open(CACHE);
      let cached = 0;
      for (const f of files) if (await c.match(f, { ignoreSearch: true })) cached++;
      reply({ type: 'status', cached, total: files.length, version: VERSION });
    })());
  } else if (e.data?.type === 'cacheAll') {
    e.waitUntil((async () => {
      const files = await listAll();
      const c = await caches.open(CACHE);
      let done = 0, ok = true;
      for (const f of files) {
        try { await c.add(new Request(f, { cache: 'reload' })); } catch { ok = false; }
        reply({ type: 'progress', done: ++done, total: files.length });
      }
      reply({ type: 'cached', ok });
      const st = await Promise.all(files.map((f) => c.match(f, { ignoreSearch: true })));
      reply({ type: 'status', cached: st.filter(Boolean).length, total: files.length, version: VERSION });
    })());
  }
});
