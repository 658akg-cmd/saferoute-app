/* map.js: Leaflet interactive map with distinct alternative route colours, safety overlay, report markers, and GeoJSON pilot polygon. */
(function () {
  const map = L.map("map").setView([16.2010, 77.3900], 13);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "&copy; OpenStreetMap contributors",
  }).addTo(map);

  const CATEGORY = {
    pothole: { label: "Pothole", color: "#b45309" },
    road_damage: { label: "Road damage", color: "#9a3412" },
    waterlogging: { label: "Waterlogging", color: "#0284c7" },
    road_blockage: { label: "Road blockage", color: "#dc2626" },
    construction: { label: "Construction", color: "#ea580c" },
    poor_lighting: { label: "Poor lighting", color: "#c58a00" },
    harassment: { label: "Harassment", color: "#b3261e" },
    theft: { label: "Theft", color: "#8e3b9c" },
    isolated_area: { label: "Isolated area", color: "#5b6b7a" },
    unsafe_traffic: { label: "Unsafe traffic", color: "#d2691e" },
    other: { label: "Other", color: "#1d5a9e" },
  };
  const categoryLabel = (c) => (CATEGORY[c] ? CATEGORY[c].label : c);

  const ALT_COLORS = ["#f59e0b", "#6366f1", "#64748b", "#ec4899"];

  const boundaryLayer = L.layerGroup().addTo(map);

  // Visible IIIT Raichur & Raichur Main City key reference pins so campus & town hubs are always clear on the map
  const RAICHUR_HUBS = [
    { name: "IIIT Raichur Campus (Wadavatti)", lat: 16.19635, lon: 77.44125, color: "#14b8a6" },
    { name: "Raichur Central Bus Stand", lat: 16.2048, lon: 77.3556, color: "#0284c7" },
    { name: "Raichur Junction Railway Station", lat: 16.19361, lon: 77.33944, color: "#0284c7" },
    { name: "Raichur Main City (Gunj Circle)", lat: 16.2078, lon: 77.3474, color: "#0284c7" },
    { name: "RIMS Hospital, Raichur", lat: 16.2290, lon: 77.3620, color: "#16a34a" },
    { name: "Netaji Nagar Police Station", lat: 16.2056, lon: 77.3502, color: "#2563eb" },
    { name: "Navodaya Hospital", lat: 16.1835, lon: 77.3720, color: "#16a34a" },
  ];
  const hubLayer = L.layerGroup().addTo(map);
  function renderCityHubs(city) {
    hubLayer.clearLayers();
    if (city === "bengaluru") return;
    RAICHUR_HUBS.forEach((h) => {
      L.circleMarker([h.lat, h.lon], {
        radius: 6, color: "#ffffff", weight: 2, fillColor: h.color, fillOpacity: 0.9,
      })
        .bindTooltip(h.name, { direction: "top" })
        .addTo(hubLayer);
    });
  }
  renderCityHubs("raichur");

  const altRoutesLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const safetyOverlayLayer = L.layerGroup().addTo(map);
  const reportLayer = L.layerGroup().addTo(map);
  const pickerLayer = L.layerGroup().addTo(map);
  const locationLayer = L.layerGroup().addTo(map); // live user GPS position (location.js)

  function setPilotBoundary(geojsonFeature, visible) {
    boundaryLayer.clearLayers();
    if (!visible || !geojsonFeature) return;
    L.geoJSON(geojsonFeature, {
      style: { color: "#14b8a6", weight: 2, dashArray: "6 5", fillColor: "#14b8a6", fillOpacity: 0.06 },
    })
      .bindTooltip((geojsonFeature.properties && geojsonFeature.properties.name) || "Pilot boundary")
      .addTo(boundaryLayer);
  }

  function drawRoute(latlngs, origin, destination) {
    clearRoute();
    const line = L.polyline(latlngs, { color: "#14b8a6", weight: 5 }).addTo(routeLayer);
    L.marker([origin.lat, origin.lon]).bindTooltip("Start: " + origin.name).addTo(routeLayer);
    L.marker([destination.lat, destination.lon]).bindTooltip("Destination: " + destination.name).addTo(routeLayer);
    map.fitBounds(line.getBounds(), { padding: [36, 36] });
  }

  function drawAlternatives(alternatives, selectedIndex, origin, destination, onSelect, shouldFit) {
    altRoutesLayer.clearLayers();
    routeLayer.clearLayers();
    safetyOverlayLayer.clearLayers();

    const allBounds = [];

    (alternatives || []).forEach((alt, idx) => {
      const latlngs = window.SafeRouteAPI.toLeafletLatLngs(alt.geometry);
      const isSelected = idx === selectedIndex;

      if (!isSelected) {
        const altColor = alt.hasHardConstraint ? "#dc2626" : ALT_COLORS[idx % ALT_COLORS.length];
        const altLine = L.polyline(latlngs, {
          color: altColor,
          weight: 4,
          opacity: 0.78,
          dashArray: "8 6",
        }).addTo(altRoutesLayer);

        const mins = Math.max(1, Math.round(alt.durationSeconds / 60));
        const km = alt.distanceMeters < 1000 ? alt.distanceMeters + " m" : (alt.distanceMeters / 1000).toFixed(1) + " km";
        altLine.bindTooltip(
          "Route " + alt.routeNumber + " (" + alt.badge + ") · " + km + " · " + mins + " min · Score " + alt.combinedScore + "/100 — Click to inspect",
          { sticky: true }
        );
        altLine.on("click", () => {
          if (typeof onSelect === "function") onSelect(idx);
        });
        allBounds.push(altLine.getBounds());
      } else {
        const activeLine = L.polyline(latlngs, {
          color: alt.isRecommended ? "#14b8a6" : "#2563eb",
          weight: 6,
          opacity: 0.92,
        }).addTo(routeLayer);
        allBounds.push(activeLine.getBounds());
      }
    });

    L.marker([origin.lat, origin.lon]).bindTooltip("Start: " + origin.name).addTo(routeLayer);
    L.marker([destination.lat, destination.lon]).bindTooltip("Destination: " + destination.name).addTo(routeLayer);

    if (shouldFit && allBounds.length > 0) {
      const combined = allBounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(allBounds[0]));
      map.fitBounds(combined, { padding: [36, 36] });
    }
  }

  function clearRoute() {
    altRoutesLayer.clearLayers();
    routeLayer.clearLayers();
    safetyOverlayLayer.clearLayers();
  }

  function renderSafetyOverlay(mapOverlayGeojson) {
    safetyOverlayLayer.clearLayers();
    if (mapOverlayGeojson && typeof window.renderSafeRouteOverlay === "function") {
      window.renderSafeRouteOverlay(map, mapOverlayGeojson, safetyOverlayLayer);
    }
  }

  function clearSafetyOverlay() {
    safetyOverlayLayer.clearLayers();
  }

  function showReportMarkers(reports) {
    reportLayer.clearLayers();
    (reports || []).forEach((r) => {
      const lat = r.lat !== undefined ? r.lat : r.latitude;
      const lng = r.lng !== undefined ? r.lng : r.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const color = (CATEGORY[r.category] || CATEGORY.other).color;
      const box = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = categoryLabel(r.category);
      const text = document.createElement("p");
      text.textContent = r.description || "";
      const meta = document.createElement("small");
      const when = r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "";
      meta.textContent = ("Severity " + (r.severity ?? "?") + " of 5 · Unverified community report " + when).trim();
      box.append(title, text, meta);
      L.circleMarker([lat, lng], { radius: 8, color: "#fff", weight: 2, fillColor: color, fillOpacity: 0.95 })
        .bindPopup(box).addTo(reportLayer);
    });
  }
  document.addEventListener("saferoute:reports-updated", (e) => showReportMarkers(e.detail && e.detail.reports));

  function enableLocationPicker(callback) {
    map.getContainer().style.cursor = "crosshair";
    map.once("click", (e) => {
      map.getContainer().style.cursor = "";
      pickerLayer.clearLayers();
      L.circleMarker([e.latlng.lat, e.latlng.lng], {
        radius: 9, color: "#14b8a6", weight: 3, dashArray: "4 3", fillColor: "#14b8a6", fillOpacity: 0.25,
      }).bindTooltip("Selected report location").addTo(pickerLayer);
      callback({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) });
    });
  }

  function clearPickerPin() {
    pickerLayer.clearLayers();
  }

  // --- Live user location (Google Maps-style pulsing blue dot + accuracy circle) ---
  let userDot = null;
  let userAccuracy = null;
  let lastUserPos = null;

  function showUserLocation(lat, lng, accuracy) {
    lastUserPos = [lat, lng];
    const safeAcc = Number.isFinite(accuracy) && accuracy > 0 ? Math.min(accuracy, 1500) : 0;
    const tip = safeAcc > 0 ? "You are here (±" + Math.round(accuracy) + " m)" : "You are here";
    if (!userDot) {
      userAccuracy = L.circle([lat, lng], {
        radius: safeAcc, color: "#2563eb", weight: 1, fillColor: "#2563eb", fillOpacity: 0.14,
      }).addTo(locationLayer);
      const pulseIcon = L.divIcon({
        className: "",
        html: '<div class="user-gps-pulse"></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      userDot = L.marker([lat, lng], { icon: pulseIcon, zIndexOffset: 1000 })
        .bindTooltip(tip)
        .addTo(locationLayer);
      map.setView([lat, lng], Math.max(map.getZoom(), 15));
    } else {
      userDot.setLatLng([lat, lng]).setTooltipContent(tip);
      userAccuracy.setLatLng([lat, lng]).setRadius(safeAcc);
      if (!map.getBounds().contains([lat, lng])) map.panTo([lat, lng]);
    }
  }

  function recenterOnUser() {
    if (lastUserPos) {
      map.setView(lastUserPos, Math.max(map.getZoom(), 16));
    }
  }

  function focusPoint(lat, lng) {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.setView([lat, lng], Math.max(map.getZoom(), 17));
    }
  }

  function clearUserLocation() {
    locationLayer.clearLayers();
    userDot = null;
    userAccuracy = null;
    lastUserPos = null;
  }

  function focusCity(city) {
    renderCityHubs(city);
    if (city === "bengaluru") {
      map.setView([12.9716, 77.6405], 14);
    } else {
      map.setView([16.2010, 77.3900], 13);
    }
  }

  function refreshSize() {
    setTimeout(() => map.invalidateSize(), 60);
  }

  new ResizeObserver(() => map.invalidateSize()).observe(document.getElementById("map"));

  window.SafeRouteMap = {
    drawRoute,
    drawAlternatives,
    clearRoute,
    renderSafetyOverlay,
    clearSafetyOverlay,
    setPilotBoundary,
    showReportMarkers,
    enableLocationPicker,
    clearPickerPin,
    showUserLocation,
    recenterOnUser,
    focusPoint,
    clearUserLocation,
    focusCity,
    refreshSize,
    categoryLabel,
  };
})();
