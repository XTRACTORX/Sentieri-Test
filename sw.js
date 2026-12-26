const SHELL = "sentieri-v2.3", TILES = "tiles-v2", MAX_TILES = 2500;
const FILES = ["./", "index.html", "app.js?v=2.3", "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl.css",
  "https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.2/dist/maplibre-gl.js"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== TILES && k !== "data-v1").map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function put(name, request, res) {
  const cache = await caches.open(name);
  await cache.put(request, res);
  if (name === TILES) {
    const keys = await cache.keys();
    if (keys.length > MAX_TILES) await cache.delete(keys[0]);
  }
}
const networkFirst = (e, name) => e.respondWith(fetch(e.request.url, { cache: "no-cache" }).then(res => {
  if (res.ok) e.waitUntil(put(name, e.request, res.clone()));
  return res;
}).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
const cacheFirst = (e, name) => e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
  if (res.ok) e.waitUntil(put(name, e.request, res.clone()));
  return res;
})));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.hostname === "tiles.openfreemap.org") {
    // stile e indice cambiano, tessere, font e icone no
    return /^\/(styles|planet$)/.test(url.pathname) ? networkFirst(e, TILES) : cacheFirst(e, TILES);
  }
  if (url.hostname === "s3.amazonaws.com" && url.pathname.startsWith("/elevation-tiles-prod/")) return cacheFirst(e, TILES);
  if (url.origin === location.origin || url.hostname === "cdn.jsdelivr.net") networkFirst(e, SHELL);
});
