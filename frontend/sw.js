/* SafeRoute Service Worker v23: True Offline App Shell + MapLibre CDN + Visited Tiles */
const SHELL_CACHE = "saferoute-shell-v23";
const TILE_CACHE = "saferoute-tiles-v5";

const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon.svg",
  "/css/style.css",
  "/css/reports.css",
  "/js/api.js",
  "/js/offline.js",
  "/js/mapStyles.js",
  "/js/mapSimulation.js",
  "/js/map3dLayers.js",
  "/js/map.js",
  "/js/real3d.js",
  "/js/validation.js",
  "/js/authEmergency.js",
  "/js/reports.js",
  "/js/location.js",
  "/js/weatherNews.js",
  "/js/navigation.js",
  "/js/routeCards.js",
  "/js/app.js",
];

const CDN_ASSETS = [
  "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js",
  "https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      await cache.addAll(SHELL_ASSETS);
      // Best-effort precache of MapLibre CDN so offline reloads still render the map
      await Promise.allSettled(
        CDN_ASSETS.map((u) => fetch(u, { mode: "cors" }).then((r) => (r.ok ? cache.put(u, r) : null)))
      );
    }).then(() => self.skipWaiting())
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

  // Cache-first for MapLibre CDN, Google Fonts, OpenFreeMap 3D tiles, Esri Satellite tiles, and OSM tiles
  if (
    url.hostname === "unpkg.com" ||
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com" ||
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

  // Network-first for same-origin app assets and GET APIs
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
