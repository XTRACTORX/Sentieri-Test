const SHELL = "sentieri-v1", TILES = "tiles-v1", MAX_TILES = 2000;
const FILES = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css",
  "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Le mappe già viste restano disponibili offline
  if (/(^|\.)tile\.(opentopomap|openstreetmap)\.org$/.test(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const hit = await cache.match(url.href);
      if (hit) return hit;
      try {
        const res = await fetch(url.href, { mode: "cors", referrer: e.request.referrer });
        if (res.ok) {
          await cache.put(url.href, res.clone());
          const keys = await cache.keys();
          if (keys.length > MAX_TILES) await cache.delete(keys[0]);
        }
        return res;
      } catch { return fetch(e.request); }
    })());
    return;
  }
  // App: prima la rete (per ricevere gli aggiornamenti), poi la copia salvata
  if (url.origin === location.origin || url.hostname === "cdnjs.cloudflare.com") {
    e.respondWith(fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
