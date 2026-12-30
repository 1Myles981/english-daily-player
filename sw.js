const prefix = 'english-daily-player-';
const cacheName = prefix + 'v4';
const shell = [
  './', './index.html', './css/styles.css', './js/app.js', './js/utils.js', './js/storage.js',
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './icons/morning-train.svg', './episodes/index.json', './demo/episode.json'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, url) {
  // Cache-busting refreshes share the same offline copy.
  url.search = '';
  const key = './' + url.href.slice(self.registration.scope.length);
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone()).catch(() => {});
    return response;
  } catch (error) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('Range') ||
      request.destination === 'audio' || request.destination === 'video') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope) ||
      /\.(mp3|m4a|wav|ogg|aac|flac|webm|mp4|mov|m4v)$/i.test(url.pathname)) return;

  if (/\/(index|episode)\.json$/.test(url.pathname)) {
    event.respondWith(networkFirst(request, url));
  } else {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(request, { ignoreSearch: true }) || fetch(request)));
  }
});
