/* SafeRoute Service Worker v5: Network-first for app shell (so updates appear immediately),
 * cache fallback when offline, and cache-first for visited 3D OpenFreeMap & Satellite tiles.
 */
const SHELL_CACHE = "saferoute-shell-v16";
const TILE_CACHE = "saferoute-tiles-v4";

const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon.svg",
  "/css/style.css",
  "/css/reports.css",
  "/js/api.js",
  "/js/offline.js",
  "/js/map.js",
  "/js/validation.js",
  "/js/authEmergency.js",
  "/js/reports.js",
  "/js/location.js",
  "/js/app.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== TILE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Cache-first for OpenFreeMap 3D vector tiles, Esri Satellite/Road tiles, and OSM tiles
  if (
    url.hostname.includes("tiles.openfreemap.org") ||
    url.hostname.includes("server.arcgisonline.com") ||
    url.hostname.includes("tile.openstreetmap.org")
  ) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch (_) {
          return cached || new Response("", { status: 503 });
        }
      })
    );
    return;
  }

  // Network-first for same-origin app assets and GET APIs (never serves stale code when online)
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});
