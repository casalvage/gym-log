/* Offline cache for the app shell. Workout data is NOT here - it lives in IndexedDB. */
const CACHE = 'gymlog-v0.1.0';
const SHELL = ['./', './index.html', './app.js', './manifest.webmanifest', './icon-180.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // App shell: serve from cache, refresh in the background (works with no signal).
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok && SHELL.some(p => req.url.endsWith(p.replace('./', '/')) || req.url.endsWith('/'))) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
