// Service worker : l'appli et ses données restent disponibles hors ligne.
// Stratégie : réponse immédiate depuis le cache, mise à jour en arrière-plan (au prochain lancement).
const CACHE = 'tegaki-v7';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/app.js', 'js/recognizer.js', 'js/store.js', 'js/claude.js', 'js/sync.js', 'js/speech.js', 'data/words.json', 'data/radicals.json',
  'data/kanji.json', 'data/strokes.bin', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;   // l'API Claude passe directement
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || (req.mode === 'navigate' ? cache.match('index.html') : Response.error());
  })());
});
