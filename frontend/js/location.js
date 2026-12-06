/* location.js: "Use my location" and live location tracking (browser Geolocation API).
 * Privacy: the position stays in the browser. It is only sent to the server when the user
 * presses "Find Safest & Shortest Routes", exactly like any other starting point.
 * Talks to the rest of the app through window.SafeRouteMap and a custom event
 * ("saferoute:use-as-origin"), the same pattern the reports module uses. */
(function () {
  const $ = (id) => document.getElementById(id);

  // Synced with expanded Central & East Bengaluru pilotArea in server/config.js
  const PILOT = { minLat: 12.91, maxLat: 13.02, minLon: 77.57, maxLon: 77.69 };
  const inPilotArea = (lat, lon) =>
    lat >= PILOT.minLat && lat <= PILOT.maxLat && lon >= PILOT.minLon && lon <= PILOT.maxLon;

  const useBtn = $("use-location-btn");
  const trackBtn = $("track-btn");
  const statusEl = $("location-status");
  if (!useBtn || !trackBtn || !statusEl) return;

  let watchId = null;

  function say(text, isError) {
    statusEl.textContent = text || "";
    statusEl.className = "note" + (isError ? " error" : "");
  }

  // Browsers only allow geolocation on https:// pages or on localhost.
  if (!("geolocation" in navigator) || window.isSecureContext === false) {
    useBtn.disabled = true;
    trackBtn.disabled = true;
    say("Location is not available here. Open the site on https:// or http://localhost.", true);
    return;
  }

  function errorText(err) {
    if (err && err.code === 1) return "Location permission was denied. Allow it in your browser settings and try again.";
    if (err && err.code === 2) return "Your position could not be determined. Try again in an open area.";
    if (err && err.code === 3) return "Finding your location took too long. Please try again.";
    return "Could not get your location.";
  }

  // pos is a GeolocationPosition. asOrigin=true also fills the "From" field.
  function handleFix(pos, asOrigin) {
    const lat = pos && pos.coords ? pos.coords.latitude : NaN;
    const lon = pos && pos.coords ? pos.coords.longitude : NaN;
    const accuracy = pos && pos.coords && Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      say("The device returned an invalid position.", true);
      return;
    }

    if (window.SafeRouteMap && typeof window.SafeRouteMap.showUserLocation === "function") {
      window.SafeRouteMap.showUserLocation(lat, lon, accuracy);
    }

    const coordsText = lat.toFixed(5) + ", " + lon.toFixed(5);
    let msg = "You are at " + coordsText + " (±" + Math.round(accuracy) + " m).";
    if (accuracy > 100) msg += " Accuracy is low — move to an open area for a better GPS fix.";
    if (!inPilotArea(lat, lon)) {
      msg += " Outside the Bengaluru pilot zone, so local safety data may be limited.";
    }
    say(msg);

    if (asOrigin) {
      document.dispatchEvent(new CustomEvent("saferoute:use-as-origin", { detail: { lat, lon, accuracy } }));
    }
  }

  // --- One-time: use my current location as the starting point ---
  function useMyLocation() {
    say("Finding your location...");
    useBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        useBtn.disabled = false;
        handleFix(pos, true);
      },
      (err) => {
        useBtn.disabled = false;
        say(errorText(err), true);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  }

  // --- Continuous: follow the user while they walk ---
  function startTracking() {
    if (watchId !== null) return;
    say("Starting live GPS tracking...");
    watchId = navigator.geolocation.watchPosition(
      (pos) => handleFix(pos, false),
      (err) => {
        say(errorText(err), true);
        if (err && err.code === 1) stopTracking(); // permission denied: stop retrying
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }
    );
    trackBtn.textContent = "Stop tracking";
    trackBtn.classList.add("tracking");
    trackBtn.setAttribute("aria-pressed", "true");
  }

  function stopTracking() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (window.SafeRouteMap && typeof window.SafeRouteMap.clearUserLocation === "function") {
      window.SafeRouteMap.clearUserLocation();
    }
    trackBtn.textContent = "Track my location";
    trackBtn.classList.remove("tracking");
    trackBtn.setAttribute("aria-pressed", "false");
    say("Live tracking stopped.");
  }

  useBtn.addEventListener("click", useMyLocation);
  trackBtn.addEventListener("click", () => (watchId === null ? startTracking() : stopTracking()));
  window.addEventListener("pagehide", () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  });
})();
