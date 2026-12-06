/* location.js: Single-button "Fetch my location" + automatic Google Maps-style live path tracking.
 * Privacy: GPS coordinates stay in the browser and are only sent to the server when finding a route.
 */
(function () {
  const $ = (id) => document.getElementById(id);

  // Synced with expanded Central & East Bengaluru pilotArea in server/config.js
  const PILOT = { minLat: 16.16, maxLat: 16.26, minLon: 77.31, maxLon: 77.47 };
  const inPilotArea = (lat, lon) =>
    lat >= PILOT.minLat && lat <= PILOT.maxLat && lon >= PILOT.minLon && lon <= PILOT.maxLon;

  const fetchBtn = $("fetch-location-btn");
  const stopBtn = $("stop-tracking-btn");
  const recenterBtn = $("recenter-btn");
  const statusEl = $("location-status");
  if (!fetchBtn || !statusEl) return;

  let watchId = null;
  let lastFix = null;

  // --- Private Local GPS Breadcrumb Trail (stays in browser; max 12h, 300 pts) ---
  const BREADCRUMB_KEY = "saferoute_gps_breadcrumbs_v1";
  const MAX_BREADCRUMB_MS = 12 * 60 * 60 * 1000;
  const PRESENCE_WINDOWS_H = {
    waterlogging: { lambda: 0.25, maxH: 4 },
    unsafe_traffic: { lambda: 0.25, maxH: 4 },
    road_blockage: { lambda: 0.25, maxH: 4 },
    harassment: { lambda: 0.12, maxH: 8 },
    theft: { lambda: 0.12, maxH: 8 },
    isolated_area: { lambda: 0.12, maxH: 8 },
    poor_lighting: { lambda: 0.12, maxH: 8 },
    pothole: { lambda: 0.058, maxH: 12 },
    road_damage: { lambda: 0.058, maxH: 12 },
    construction: { lambda: 0.058, maxH: 12 },
    other: { lambda: 0.058, maxH: 12 },
  };

  function distM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function loadBreadcrumbs() {
    try {
      const raw = JSON.parse(localStorage.getItem(BREADCRUMB_KEY) || "[]");
      const cutoff = Date.now() - MAX_BREADCRUMB_MS;
      return Array.isArray(raw) ? raw.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.ts >= cutoff) : [];
    } catch (_) { return []; }
  }

  function recordBreadcrumb(lat, lon) {
    const list = loadBreadcrumbs();
    const now = Date.now();
    const prev = list[list.length - 1];
    if (prev && distM(prev.lat, prev.lon, lat, lon) < 25 && now - prev.ts < 30000) return;
    list.push({ lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)), ts: now });
    const trimmed = list.slice(-300);
    try { localStorage.setItem(BREADCRUMB_KEY, JSON.stringify(trimmed)); } catch (_) {}
  }

  function checkRecentPresence(targetLat, targetLon, category) {
    if (!Number.isFinite(targetLat) || !Number.isFinite(targetLon)) return null;
    const cfg = PRESENCE_WINDOWS_H[category] || PRESENCE_WINDOWS_H.other;
    const list = loadBreadcrumbs();
    const now = Date.now();
    let best = null;
    list.forEach((p) => {
      const d = distM(p.lat, p.lon, targetLat, targetLon);
      const elapsedMin = (now - p.ts) / 60000;
      const elapsedH = elapsedMin / 60;
      if (d <= 180 && elapsedH <= cfg.maxH) {
        const score = Math.exp(-(d * d) / (2 * 100 * 100)) * Math.exp(-cfg.lambda * elapsedH);
        if (!best || score > best.presenceScore) {
          best = {
            minDistanceMeters: Math.round(d),
            elapsedMinutes: Math.round(elapsedMin),
            presenceScore: Math.round(score * 100) / 100,
            maxHours: cfg.maxH,
          };
        }
      }
    });
    return best;
  }


  function say(text, isError) {
    statusEl.textContent = text || "";
    statusEl.className = "note" + (isError ? " error" : "");
  }

  function setTrackingUI(active) {
    if (stopBtn) stopBtn.hidden = !active;
    if (recenterBtn) recenterBtn.hidden = !active;
    fetchBtn.classList.toggle("tracking", active);
    fetchBtn.textContent = active ? "Live GPS Active (Update Start)" : "Fetch my location";
  }

  if (!("geolocation" in navigator) || window.isSecureContext === false) {
    fetchBtn.disabled = true;
    say("GPS location needs HTTPS or localhost. Open SafeRoute via https:// to enable location.", true);
    return;
  }

  function errorText(err) {
    if (err && err.code === 1) {
      return "Location permission denied. Please turn ON your phone's GPS/Location, allow location permission in Chrome/browser settings, and tap 'Fetch my location' again.";
    }
    if (err && err.code === 2) {
      return "GPS signal unavailable. Make sure your phone's Location/GPS switch is turned ON and try again in an open area.";
    }
    if (err && err.code === 3) {
      return "Location request timed out. Turn ON your phone's GPS/Location and tap 'Fetch my location' again.";
    }
    return "Could not fetch your location. Check that phone Location/GPS is turned ON.";
  }

  function handleFix(pos, asOrigin) {
    const lat = pos && pos.coords ? pos.coords.latitude : NaN;
    const lon = pos && pos.coords ? pos.coords.longitude : NaN;
    const accuracy = pos && pos.coords && Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      say("Your device returned an invalid GPS position.", true);
      return;
    }

    lastFix = { lat, lon, accuracy };
    recordBreadcrumb(lat, lon);

    if (window.SafeRouteMap && typeof window.SafeRouteMap.showUserLocation === "function") {
      window.SafeRouteMap.showUserLocation(lat, lon, accuracy);
    }

    const coordsText = lat.toFixed(5) + ", " + lon.toFixed(5);
    let msg = "Live GPS locked at " + coordsText + " (±" + Math.round(accuracy) + " m).";
    if (accuracy > 100) msg += " Move to an open area for sharper accuracy.";
    if (!inPilotArea(lat, lon)) {
      msg += " Outside the IIIT Raichur & Raichur Main City zone — safety data is limited, so please stay on main roads and use extra caution.";
    }
    say(msg, false);

    if (asOrigin) {
      document.dispatchEvent(new CustomEvent("saferoute:use-as-origin", { detail: { lat, lon, accuracy } }));
    }
    document.dispatchEvent(new CustomEvent("saferoute:location-update", { detail: { lat, lon, accuracy } }));
  }

  function startLiveWatch() {
    if (watchId !== null) return;
    watchId = navigator.geolocation.watchPosition(
      (pos) => handleFix(pos, false),
      (err) => {
        say(errorText(err), true);
        if (err && err.code === 1) stopTracking();
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 3000 }
    );
    setTrackingUI(true);
  }

  function stopTracking() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    lastFix = null;
    if (window.SafeRouteMap && typeof window.SafeRouteMap.clearUserLocation === "function") {
      window.SafeRouteMap.clearUserLocation();
    }
    setTrackingUI(false);
    say("Live path tracking stopped.");
    document.dispatchEvent(new CustomEvent("saferoute:tracking-stopped"));
  }

  function fetchAndTrack(asOrigin) {
    say("Requesting GPS location... If prompted, tap Allow and make sure phone Location is ON.");
    fetchBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        fetchBtn.disabled = false;
        handleFix(pos, asOrigin);
        startLiveWatch();
      },
      (err) => {
        fetchBtn.disabled = false;
        say(errorText(err), true);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }

  fetchBtn.addEventListener("click", () => fetchAndTrack(true));

  if (stopBtn) {
    stopBtn.addEventListener("click", stopTracking);
  }
  if (recenterBtn) {
    recenterBtn.addEventListener("click", () => {
      if (window.SafeRouteMap && typeof window.SafeRouteMap.recenterOnUser === "function") {
        window.SafeRouteMap.recenterOnUser();
      }
    });
  }

  // Triggered when user clicks "Start Live Path Tracking" on a route card
  document.addEventListener("saferoute:start-live-tracking", () => {
    if (watchId !== null && lastFix) {
      if (window.SafeRouteMap && typeof window.SafeRouteMap.recenterOnUser === "function") {
        window.SafeRouteMap.recenterOnUser();
      }
      document.dispatchEvent(new CustomEvent("saferoute:location-update", { detail: lastFix }));
    } else {
      fetchAndTrack(false);
    }
  });

  window.SafeRouteLocation = {
    isTracking: () => watchId !== null,
    getLastFix: () => lastFix,
    checkRecentPresence,
    stopTracking,
  };

  window.addEventListener("pagehide", () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  });
})();
