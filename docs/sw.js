// FoodTally service worker.
// - Every app file is fetched with a ?v=<version> query, and each version has its own cache, so a
//   page never mixes files from two versions.
// - Pages (navigations) are network-first, falling back to this version's cached copy offline.
// - A new version installs in the background and waits; the app offers "Update" (or switches on the
//   next launch). Only caches named "foodtally-…" are ever deleted. Saved data is never touched.
const VERSION = '2.0.1';
const CACHE = `foodtally-${VERSION}`;
const V = `?v=${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  `./styles.css${V}`,
  `./foods.json${V}`,
  `./js/app.js${V}`,
  `./js/version.js${V}`,
  `./js/util.js${V}`,
  `./js/nutrition.js${V}`,
  `./js/search.js${V}`,
  `./js/usda.js${V}`,
  `./js/store.js${V}`,
  `./js/csv.js${V}`,
  `./js/charts.js${V}`,
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Bypass the HTTP cache so the new version's files are really new.
    await cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })));
    // Upgrading from the first web version (which had no update prompt): take over right away.
    if (await caches.has('foodtally-v1')) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('foodtally-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'SKIP_WAITING') self.skipWaiting();
  // A page that loaded while this worker was installing asks to be taken over (enables offline use now).
  if (msg.type === 'CLAIM') event.waitUntil(self.clients.claim());
  if (msg.type === 'GET_VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

async function networkFirstPage(request) {
  const cache = await caches.open(CACHE);
  try {
    // Always revalidate the page itself (not the HTTP cache), so a new version is seen promptly.
    const response = await Promise.race([
      fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ]);
    if (response && response.ok) return response;
    throw new Error(`HTTP ${response && response.status}`);
  } catch {
    // Offline (or the server is unreachable): use this version's copy, which matches its cached files.
    return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // USDA API etc. go straight to the network
  if (req.mode === 'navigate') {
    event.respondWith(networkFirstPage(req));
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(req, { cacheName: CACHE });
    return cached || fetch(req);
  })());
});
