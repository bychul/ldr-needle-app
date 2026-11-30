// Offline service worker. At install it precaches every built file listed in precache.json
// (written at build time, includes a build id), so the app runs with no network in the OR.
// Navigation: network first, fall back to the cached app shell. Other files: cache first.
const PREFIX = 'ldr-needle-';
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const res = await fetch('./precache.json', { cache: 'no-store' });
    const { build, files } = await res.json();
    const cache = await caches.open(PREFIX + build);
    await cache.addAll(['./', ...files.map((f) => './' + f)]);
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const res = await fetch('./precache.json', { cache: 'no-store' }).catch(() => null);
    const build = res ? (await res.json()).build : null;
    if (build) for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== PREFIX + build) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req, { cache: 'no-cache' }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || caches.match('./index.html') || caches.match('./')));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((m) => m || fetch(req)));
});
