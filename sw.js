// Offline režim: aplikace se načte i bez internetu. Data map se sem neukládají (jsou v localStorage).
const CACHE = 'mapy-v18';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './rescue.js', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './vendor/leaflet/leaflet.js', './vendor/leaflet/leaflet.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== 'mapy-files').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase a jiné domény neřešíme
  // Síť napřed (aby se rychle projevily aktualizace), cache jako záloha offline.
  const cacheKey = req.mode === 'navigate' ? './index.html' : req;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(cacheKey, copy)); }
      return res;
    }).catch(() => caches.match(cacheKey, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
