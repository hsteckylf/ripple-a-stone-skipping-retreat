// HUD, settings sheet, install / offline handling.

import { SCENES, SCENE_ORDER } from './scenes.js';
import { store } from './storage.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor({ onScene, onVolume, onOpen, onClose }) {
    this.cb = { onScene, onVolume, onOpen, onClose };
    this.skipsEl = $('skips');
    this.bestEl = $('best');
    this.distEl = $('distance');
    this.toastEl = $('toast');
    this.settings = $('settings');

    $('gear').addEventListener('click', () => this.open());
    $('closeSettings').addEventListener('click', () => this.close());
    this.settings.addEventListener('click', (e) => { if (e.target === this.settings) this.close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.settings.hidden) this.close(); });
    // Keep swipes inside the sheet from reaching the game.
    this.settings.addEventListener('pointerdown', (e) => e.stopPropagation());

    for (const [id, key] of [['volMusic', 'musicVolume'], ['volAmbience', 'ambienceVolume'], ['volSfx', 'sfxVolume']]) {
      const el = $(id);
      el.value = store.get(key);
      el.addEventListener('input', () => { store.set(key, +el.value); this.cb.onVolume(key, +el.value); });
    }

    const hap = $('haptics');
    if (!('vibrate' in navigator)) $('hapticsRow').hidden = true;
    hap.checked = store.get('haptics');
    hap.addEventListener('change', () => store.set('haptics', hap.checked));

    const reset = $('resetBtn');
    reset.addEventListener('click', () => {
      if (reset.dataset.confirm) {
        store.resetBests();
        delete reset.dataset.confirm;
        reset.textContent = 'Scores reset';
        reset.disabled = true;
        setTimeout(() => { reset.textContent = 'Reset high scores'; reset.disabled = false; }, 1800);
        this.refresh();
        this.cb.onScene(store.get('scene'), true);
      } else {
        reset.dataset.confirm = '1';
        reset.textContent = 'Tap again to confirm';
        setTimeout(() => { if (reset.dataset.confirm) { delete reset.dataset.confirm; reset.textContent = 'Reset high scores'; } }, 3500);
      }
    });

    this.initInstall();
  }

  // ---------- HUD ----------

  setSkips(n) {
    this.skipsEl.textContent = n;
    this.skipsEl.classList.remove('pop');
    void this.skipsEl.offsetWidth;
    if (n > 0) this.skipsEl.classList.add('pop');
  }

  setBest({ skips, distance }) { this.bestEl.textContent = `Best ${skips} · ${distance} m`; }

  setDistance(m) {
    const t = `${m} m`;
    if (this.distEl.textContent !== t) this.distEl.textContent = t;
  }

  toast(html, ms = 2600) {
    this.toastEl.innerHTML = html;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  // ---------- settings ----------

  open() {
    this.refresh();
    this.settings.hidden = false;
    this.cb.onOpen?.();
    this.refreshOffline();
  }

  close() {
    this.settings.hidden = true;
    this.cb.onClose?.();
  }

  get isOpen() { return !this.settings.hidden; }

  refresh() {
    const list = $('sceneList');
    list.innerHTML = '';
    const current = store.get('scene');
    for (const id of SCENE_ORDER) {
      const s = SCENES[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'scene-card';
      b.setAttribute('aria-pressed', id === current);
      const [a, c, d, w] = s.preview;
      b.innerHTML = `<div class="swatch" style="background:linear-gradient(${a},${c} 45%,${d} 62%,${w} 63%)"></div>
        <div><div class="name">${s.name}</div><div class="blurb">${s.blurb}</div></div>`;
      b.addEventListener('click', () => {
        store.set('scene', id);
        this.cb.onScene(id);
        this.refresh();
      });
      list.appendChild(b);
    }
    const throws = store.get('throws');
    const b = store.best();
    $('scoreSummary').textContent = `Best: ${b.skips} ${b.skips === 1 ? 'skip' : 'skips'} · ${b.distance} m (all locations). `
      + `${throws} ${throws === 1 ? 'stone' : 'stones'} thrown on this device.`;
  }

  // ---------- install & offline ----------

  initInstall() {
    this.deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredPrompt = e;
      this.refreshOffline();
    });
    window.addEventListener('appinstalled', () => { this.deferredPrompt = null; this.refreshOffline(); });

    $('installBtn').addEventListener('click', async () => {
      if (!this.deferredPrompt) return;
      this.deferredPrompt.prompt();
      await this.deferredPrompt.userChoice.catch(() => {});
      this.deferredPrompt = null;
      this.refreshOffline();
    });

    $('cacheBtn').addEventListener('click', () => this.downloadAll());

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (e) => {
        // Only trust messages from this app's own service worker (other sites
        // on the same github.io origin could otherwise post to this page).
        const own = navigator.serviceWorker.controller;
        if (e.source && own && e.source !== own && !e.source.scriptURL?.startsWith(new URL('sw.js', location.href).href)) return;
        const m = e.data || {};
        const num = (v) => (Number.isFinite(v) ? v : 0);
        if (m.type === 'progress') {
          $('cacheBtn').textContent = `Downloading… ${num(m.done)}/${num(m.total)}`;
        } else if (m.type === 'cached') {
          $('cacheBtn').textContent = m.ok ? 'Downloaded ✓' : 'Try again';
          $('cacheBtn').disabled = false;
          this.refreshOffline();
        } else if (m.type === 'status') {
          this.swStatus = { cached: num(m.cached), total: num(m.total), version: String(m.version || '').slice(0, 20) };
          this.renderOffline();
        }
      });
    }
  }

  async refreshOffline() {
    this.renderOffline();
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      reg.active?.postMessage({ type: 'status' });
    } catch { /* ignore */ }
  }

  renderOffline() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const ua = navigator.userAgent;
    const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const status = $('offlineStatus'), help = $('installHelp'), install = $('installBtn');
    const s = this.swStatus;

    let text;
    if (!('serviceWorker' in navigator)) text = 'This browser can’t save the game for offline play.';
    else if (s && s.cached >= s.total) text = `Ready to play offline ✓ (${s.version})`;
    else if (s) text = `Saving for offline… ${s.cached}/${s.total} files`;
    else text = 'Preparing offline copy…';
    if (standalone) text = 'Installed on this device. ' + text;
    status.textContent = text; // plain text: never parse data as HTML

    install.hidden = !this.deferredPrompt || standalone;
    help.hidden = true;
    if (!standalone && !this.deferredPrompt) {
      help.hidden = false;
      if (iOS) {
        help.innerHTML = 'To add it to your Home Screen: tap the <b>Share</b> button '
          + '<svg class="ios-share" width="16" height="18" viewBox="0 0 16 20"><path fill="none" stroke="currentColor" stroke-width="1.6" d="M8 13V1M4 5l4-4 4 4M3 8H1v11h14V8h-2"/></svg>'
          + ' in Safari, then <b>Add to Home Screen</b>.';
      } else if (/Android/.test(ua)) {
        help.innerHTML = 'To install: open your browser menu <b>⋮</b> and choose <b>Install app</b> or <b>Add to Home screen</b>.';
      } else {
        help.innerHTML = 'To install: look for the install icon in the address bar (Chrome / Edge). '
          + 'Other browsers still keep an offline copy after the first visit.';
      }
    }
  }

  async downloadAll() {
    const btn = $('cacheBtn');
    if (!('serviceWorker' in navigator)) return;
    btn.disabled = true;
    btn.textContent = 'Downloading…';
    try {
      const reg = await navigator.serviceWorker.ready;
      reg.active.postMessage({ type: 'cacheAll' });
    } catch {
      btn.disabled = false;
      btn.textContent = 'Try again';
    }
  }
}
