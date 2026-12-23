/* map.js: Cinematic MapLibre GL JS 3D Navigator
 * - Interactive 3D buildings with click-to-highlight neon magenta selection & Place Inspector ("Route from/to here")
 * - 4-layer glowing 3D routes with smooth flowing light animation (Cyan Safest vs. Amber Alternative vs. Red Risk)
 * - Camera Preset Dock: Top-down | Isometric | Street-level | smooth Orbit
 * - Cinematic | Clean mode toggle + Collapsible Frosted-Glass Legend + Seamless Light/Dark re-hydration
 */
(function () {
  const STYLES = {
    light: "https://tiles.openfreemap.org/styles/liberty",
    dark: "https://tiles.openfreemap.org/styles/dark",
  };

  const PRESETS = {
    topdown: { pitch: 0, bearing: 0 },
    isometric: { pitch: 54, bearing: -20 },
    street: { pitch: 68, minZoom: 17 },
  };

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

  // Screenshot-inspired high-contrast palette: Cyan/Teal active vs Amber/Indigo/Rose alternatives
  const ALT_COLORS = ["#f59e0b", "#818cf8", "#94a3b8", "#ec4899"];

  const RAICHUR_HUBS = [
    { name: "IIIT Raichur Campus (Wadavatti)", lat: 16.19635, lon: 77.44125, color: "#22d3ee" },
    { name: "Raichur Central Bus Stand", lat: 16.2048, lon: 77.3556, color: "#38bdf8" },
    { name: "Raichur Junction Railway Station", lat: 16.19361, lon: 77.33944, color: "#f59e0b" },
    { name: "Raichur Main City (Gunj Circle)", lat: 16.2078, lon: 77.3474, color: "#38bdf8" },
    { name: "RIMS Hospital, Raichur", lat: 16.2290, lon: 77.3620, color: "#10b981" },
    { name: "Netaji Nagar Police Station", lat: 16.2056, lon: 77.3502, color: "#3b82f6" },
    { name: "Navodaya Hospital", lat: 16.1835, lon: 77.3720, color: "#10b981" },
  ];

  function currentDocTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  let activeTheme = currentDocTheme();
  let visualMode = "cinematic"; // "cinematic" | "clean"
  let cameraPreset = "isometric"; // "topdown" | "isometric" | "street"
  let is3D = true;
  let isOrbiting = false;
  let orbitRaf = null;
  let flowTimer = null;
  let flowStep = 0;
  let styleReady = false;
  let pickerActive = false;

  // Persistent state so Light/Dark style switches cleanly re-hydrate every layer
  const layerState = {
    boundary: { feature: null, visible: false },
    hubsCity: "raichur",
    singleRoute: null,
    alternatives: null,
    safetyOverlay: null,
    reports: [],
    pickerCoord: null,
    userLoc: null,
    selectedBuilding: null, // GeoJSON Feature for neon magenta 3D highlight
    inspectedPoint: null,   // { name, type, height, lat, lon }
  };

  let routePinMarkers = [];
  let reportMarkers = [];
  let hubMarkers = [];
  let pickerMarker = null;
  let userDotMarker = null;
  let activePopup = null;
  let pickerHandler = null;
  let altHoverPopup = null;

  const mapContainer = document.getElementById("map");
  if (!mapContainer || typeof window.maplibregl === "undefined") {
    console.warn("SafeRouteMap: MapLibre GL JS not available.");
    window.SafeRouteMap = {
      drawRoute: () => {}, drawAlternatives: () => {}, clearRoute: () => {},
      renderSafetyOverlay: () => {}, clearSafetyOverlay: () => {},
      setPilotBoundary: () => {}, showReportMarkers: () => {},
      enableLocationPicker: () => {}, clearPickerPin: () => {},
      showUserLocation: () => {}, recenterOnUser: () => {},
      focusPoint: () => {}, clearUserLocation: () => {},
      focusCity: () => {}, refreshSize: () => {}, setTheme: () => {},
      set3DMode: () => {}, toggle3D: () => {}, setCameraPreset: () => {},
      toggleOrbit: () => {}, setVisualMode: () => {}, closeInspector: () => {},
      rotateView: () => {}, resetNorth: () => {}, zoomIn: () => {}, zoomOut: () => {},
      categoryLabel,
    };
    return;
  }

  const map = new window.maplibregl.Map({
    container: "map",
    style: STYLES[activeTheme],
    center: [77.3900, 16.2010],
    zoom: 13.8,
    pitch: PRESETS.isometric.pitch,
    bearing: PRESETS.isometric.bearing,
    maxPitch: 75,
    antialias: true,
    attributionControl: true,
  });

  // --- Helpers ---
  function emptyFC() {
    return { type: "FeatureCollection", features: [] };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toLngLatCoords(geometry) {
    if (!geometry) return [];
    if (Array.isArray(geometry)) {
      return geometry.map((pt) => (Array.isArray(pt) ? [pt[1], pt[0]] : [pt.lng, pt.lat]));
    }
    if (geometry.coordinates && Array.isArray(geometry.coordinates)) {
      return geometry.coordinates.map(([lon, lat]) => [lon, lat]);
    }
    return [];
  }

  function makeCirclePolygon(lon, lat, radiusMeters, steps = 64) {
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) return null;
    const coords = [];
    const latRad = (lat * Math.PI) / 180;
    const degLat = radiusMeters / 111320;
    const degLon = radiusMeters / (111320 * Math.max(0.1, Math.cos(latRad)));
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      coords.push([lon + degLon * Math.cos(a), lat + degLat * Math.sin(a)]);
    }
    return {
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [coords] },
      properties: {},
    };
  }

  function upsertSource(id, data) {
    const src = map.getSource(id);
    if (src) {
      src.setData(data);
    } else {
      map.addSource(id, { type: "geojson", data });
    }
  }

  function addLayerIfMissing(def, beforeId) {
    if (map.getLayer(def.id)) return;
    if (beforeId && map.getLayer(beforeId)) {
      map.addLayer(def, beforeId);
    } else {
      map.addLayer(def);
    }
  }

  function findFirstSymbolLayerId() {
    const style = map.getStyle();
    if (!style || !Array.isArray(style.layers)) return undefined;
    const sym = style.layers.find((l) => l.type === "symbol" && l.layout && l.layout["text-field"]);
    return sym ? sym.id : undefined;
  }

  // --- Cinematic Road & Atmosphere Styling ---
  function applyCinematicAtmosphere() {
    const style = map.getStyle();
    if (!style || !Array.isArray(style.layers)) return;
    const isDark = activeTheme === "dark";
    const isCin = visualMode === "cinematic";

    // Enhance major highway/arterial road lines in Dark Cinematic mode for luminous cyan/amber depth
    style.layers.forEach((l) => {
      if (l.type !== "line" || !l.id || l.id.startsWith("sr-")) return;
      const lid = l.id.toLowerCase();
      if (!isDark) return;
      try {
        if (lid.includes("motorway") || lid.includes("trunk")) {
          map.setPaintProperty(l.id, "line-color", isCin ? "#0ea5e9" : "#334155");
          map.setPaintProperty(l.id, "line-opacity", isCin ? 0.65 : 0.45);
        } else if (lid.includes("primary")) {
          map.setPaintProperty(l.id, "line-color", isCin ? "#14b8a6" : "#2d3e57");
          map.setPaintProperty(l.id, "line-opacity", isCin ? 0.55 : 0.4);
        }
      } catch (_) {}
    });
  }

  // --- 3D Extruded Buildings Layer ---
  function ensure3DBuildings() {
    const style = map.getStyle();
    if (!style || !style.sources) return;

    const existingExtrusion = (style.layers || []).find(
      (l) => l.type === "fill-extrusion" && l.id !== "sr-selected-building-extrusion"
    );
    if (existingExtrusion) {
      try {
        map.setLayoutProperty(existingExtrusion.id, "visibility", is3D ? "visible" : "none");
      } catch (_) {}
      return;
    }

    const vectorSourceKey = Object.keys(style.sources).find((k) => style.sources[k].type === "vector");
    if (!vectorSourceKey) return;

    const labelLayerId = findFirstSymbolLayerId();
    const isDark = activeTheme === "dark";
    const isCin = visualMode === "cinematic";

    addLayerIfMissing(
      {
        id: "sr-3d-buildings",
        source: vectorSourceKey,
        "source-layer": "building",
        type: "fill-extrusion",
        minzoom: 13.5,
        filter: ["!=", ["get", "hide_3d"], true],
        layout: { visibility: is3D ? "visible" : "none" },
        paint: {
          "fill-extrusion-color": isDark
            ? [
                "interpolate", ["linear"], ["coalesce", ["get", "render_height"], 10],
                0, isCin ? "#112238" : "#162640",
                22, isCin ? "#1b3b5c" : "#1e3a5f",
                55, isCin ? "#275d7d" : "#25507a",
              ]
            : [
                "interpolate", ["linear"], ["coalesce", ["get", "render_height"], 10],
                0, "#dce4ec",
                25, "#c5d3e0",
                60, "#aec2d6",
              ],
          "fill-extrusion-height": [
            "interpolate", ["linear"], ["zoom"],
            13.5, 0,
            14.4, ["coalesce", ["get", "render_height"], 9],
          ],
          "fill-extrusion-base": [
            "interpolate", ["linear"], ["zoom"],
            13.5, 0,
            14.4, ["coalesce", ["get", "render_min_height"], 0],
          ],
          "fill-extrusion-vertical-gradient": true,
          "fill-extrusion-opacity": isDark ? (isCin ? 0.86 : 0.72) : 0.78,
        },
      },
      labelLayerId
    );
  }

  // --- Ensure All SafeRoute GeoJSON Sources & 3D Route Layers ---
  function ensureSafeRouteLayers() {
    // 0. Selected Building Highlight (Neon Pink/Magenta 3D Extrusion like screenshot!)
    upsertSource("sr-selected-building", emptyFC());
    addLayerIfMissing({
      id: "sr-selected-building-extrusion",
      type: "fill-extrusion",
      source: "sr-selected-building",
      paint: {
        "fill-extrusion-color": "#ec4899",
        "fill-extrusion-height": ["coalesce", ["get", "height"], 12],
        "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
        "fill-extrusion-opacity": 0.92,
      },
    });

    // 1. Pilot Boundary
    upsertSource("sr-boundary", emptyFC());
    addLayerIfMissing({
      id: "sr-boundary-fill",
      type: "fill",
      source: "sr-boundary",
      paint: { "fill-color": "#22d3ee", "fill-opacity": 0.07 },
    });
    addLayerIfMissing({
      id: "sr-boundary-line",
      type: "line",
      source: "sr-boundary",
      paint: { "line-color": "#22d3ee", "line-width": 2, "line-dasharray": [5, 4] },
    });

    // 2. GPS Accuracy Ring (tilts naturally on ground in 3D)
    upsertSource("sr-gps-acc", emptyFC());
    addLayerIfMissing({
      id: "sr-gps-acc-fill",
      type: "fill",
      source: "sr-gps-acc",
      paint: { "fill-color": "#38bdf8", "fill-opacity": 0.16 },
    });
    addLayerIfMissing({
      id: "sr-gps-acc-line",
      type: "line",
      source: "sr-gps-acc",
      paint: { "line-color": "#38bdf8", "line-width": 1.6, "line-opacity": 0.65 },
    });

    // 3. Alternative Routes (clickable amber/indigo/red glowing dashed ribbons)
    upsertSource("sr-alt-routes", emptyFC());
    addLayerIfMissing({
      id: "sr-alt-routes-glow",
      type: "line",
      source: "sr-alt-routes",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#f59e0b"],
        "line-width": 11,
        "line-blur": 7,
        "line-opacity": 0.25,
      },
    });
    addLayerIfMissing({
      id: "sr-alt-routes-casing",
      type: "line",
      source: "sr-alt-routes",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#050c17", "line-width": 7, "line-opacity": 0.55 },
    });
    addLayerIfMissing({
      id: "sr-alt-routes-line",
      type: "line",
      source: "sr-alt-routes",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#f59e0b"],
        "line-width": 4.2,
        "line-opacity": 0.88,
        "line-dasharray": [2.2, 1.5],
      },
    });

    // 4. Primary Selected Route (4-Layer Cinematic Luminous 3D Ribbon)
    upsertSource("sr-active-route", emptyFC());
    addLayerIfMissing({
      id: "sr-route-glow",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#22d3ee"],
        "line-width": 22,
        "line-blur": 14,
        "line-opacity": 0.42,
      },
    });
    addLayerIfMissing({
      id: "sr-route-casing",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#040b16", "line-width": 10, "line-opacity": 0.9 },
    });
    addLayerIfMissing({
      id: "sr-route-core",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#22d3ee"],
        "line-width": 5.8,
        "line-opacity": 1,
      },
    });
    addLayerIfMissing({
      id: "sr-route-flow",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": 2.2,
        "line-opacity": 0.82,
        "line-dasharray": [0, 2, 3],
      },
    });

    // 5. Infrastructure Safety Overlay (colored segments + risk hotspots + emergency facilities)
    upsertSource("sr-safety-segments", emptyFC());
    addLayerIfMissing({
      id: "sr-safety-seg-casing",
      type: "line",
      source: "sr-safety-segments",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#040b16", "line-width": 9.5, "line-opacity": 0.78 },
    });
    addLayerIfMissing({
      id: "sr-safety-seg-line",
      type: "line",
      source: "sr-safety-segments",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#22d3ee"],
        "line-width": 5.6,
        "line-opacity": 0.95,
      },
    });

    upsertSource("sr-safety-points", emptyFC());
    addLayerIfMissing({
      id: "sr-safety-hotspots",
      type: "circle",
      source: "sr-safety-points",
      filter: ["==", ["get", "featureType"], "risk_hotspot"],
      paint: {
        "circle-radius": 8,
        "circle-color": "#ef4444",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.2,
        "circle-opacity": 0.95,
      },
    });
    addLayerIfMissing({
      id: "sr-safety-facilities",
      type: "circle",
      source: "sr-safety-points",
      filter: ["==", ["get", "featureType"], "emergency_facility"],
      paint: {
        "circle-radius": 7.5,
        "circle-color": "#3b82f6",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.2,
        "circle-opacity": 0.95,
      },
    });
  }

  // --- Animated Flowing Light Pulse along Active Route ---
  const FLOW_DASHES = [
    [0, 4, 3],
    [0.5, 4, 2.5],
    [1, 4, 2],
    [1.5, 4, 1.5],
    [2, 4, 1],
    [2.5, 4, 0.5],
    [3, 4, 0],
    [0, 0.5, 3, 3.5],
    [0, 1, 3, 3],
    [0, 1.5, 3, 2.5],
    [0, 2, 3, 2],
    [0, 2.5, 3, 1.5],
    [0, 3, 3, 1],
    [0, 3.5, 3, 0.5],
  ];

  function startRouteFlowAnimation() {
    if (flowTimer) return;
    flowTimer = setInterval(() => {
      if (!styleReady || !map.getLayer("sr-route-flow")) return;
      flowStep = (flowStep + 1) % FLOW_DASHES.length;
      try {
        map.setPaintProperty("sr-route-flow", "line-dasharray", FLOW_DASHES[flowStep]);
      } catch (_) {}
    }, 115);
  }

  function stopRouteFlowAnimation() {
    if (flowTimer) {
      clearInterval(flowTimer);
      flowTimer = null;
    }
  }

  // --- Floating Active Route Summary Pill on Top of 3D Map ---
  function updateMapRoutePill(text, isRecommended) {
    const pill = document.getElementById("map-route-pill");
    if (!pill) return;
    if (!text) {
      pill.hidden = true;
      return;
    }
    pill.textContent = text;
    pill.classList.toggle("is-rec", !!isRecommended);
    pill.hidden = false;
  }

  // --- Interactive 3D Building & Place Inspector (Screenshot-Style!) ---
  function applySelectedBuilding() {
    if (!styleReady) return;
    const feat = layerState.selectedBuilding;
    upsertSource(
      "sr-selected-building",
      feat ? { type: "FeatureCollection", features: [feat] } : emptyFC()
    );
  }

  function openInspector(info, buildingFeature) {
    layerState.inspectedPoint = info;
    layerState.selectedBuilding = buildingFeature || null;
    applySelectedBuilding();

    const card = document.getElementById("map-inspector");
    if (!card) return;
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt("insp-kicker", buildingFeature ? "BUILDING" : "MAP LOCATION");
    setTxt("insp-title", info.name || "Selected Point");
    setTxt("insp-type", info.type || (buildingFeature ? "Building" : "Waypoint"));
    setTxt("insp-height", info.height ? info.height + " m" : "Ground level");
    setTxt("insp-lat", info.lat.toFixed(5) + "° N");
    setTxt("insp-lon", info.lon.toFixed(5) + "° E");
    card.hidden = false;
  }

  function closeInspector() {
    layerState.inspectedPoint = null;
    layerState.selectedBuilding = null;
    applySelectedBuilding();
    const card = document.getElementById("map-inspector");
    if (card) card.hidden = true;
  }

  // --- Interactive Click & Hover Handlers ---
  function bindInteractiveLayers() {
    map.on("mouseenter", "sr-alt-routes-line", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const feat = e.features && e.features[0];
      if (!feat || !feat.properties || !feat.properties.tooltip) return;
      if (altHoverPopup) altHoverPopup.remove();
      altHoverPopup = new window.maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12 })
        .setLngLat(e.lngLat)
        .setHTML('<div class="sr-map-tip">' + escapeHtml(feat.properties.tooltip) + "</div>")
        .addTo(map);
    });
    map.on("mouseleave", "sr-alt-routes-line", () => {
      map.getCanvas().style.cursor = "";
      if (altHoverPopup) { altHoverPopup.remove(); altHoverPopup = null; }
    });
    map.on("click", "sr-alt-routes-line", (e) => {
      const feat = e.features && e.features[0];
      if (!feat || !feat.properties) return;
      const idx = Number(feat.properties.altIndex);
      if (layerState.alternatives && typeof layerState.alternatives.onSelect === "function" && Number.isFinite(idx)) {
        layerState.alternatives.onSelect(idx);
      }
    });

    const showPopupAt = (lngLat, html) => {
      if (activePopup) activePopup.remove();
      activePopup = new window.maplibregl.Popup({ offset: 12 }).setLngLat(lngLat).setHTML(html).addTo(map);
    };

    map.on("click", "sr-safety-seg-line", (e) => {
      const p = e.features && e.features[0] && e.features[0].properties;
      if (!p) return;
      showPopupAt(
        e.lngLat,
        "<strong>" + escapeHtml(p.segmentId) + "</strong><br>" +
        "Score: <b>" + escapeHtml(p.safetyScore) + "/100</b> (" + escapeHtml(p.classification) + ")<br>" +
        "Night: " + escapeHtml(p.nightScore) + " | Day: " + escapeHtml(p.dayScore) + "<br>" +
        "Length: " + escapeHtml(p.lengthMeters) + " m"
      );
    });

    map.on("click", "sr-safety-hotspots", (e) => {
      const p = e.features && e.features[0] && e.features[0].properties;
      if (!p) return;
      showPopupAt(
        e.lngLat,
        "<strong>Risk Hotspot (" + escapeHtml(p.segmentRange) + ")</strong><br>" +
        "Lowest Score: <b>" + escapeHtml(p.lowestScore) + "/100</b><br>" +
        escapeHtml(p.advice || "")
      );
    });

    map.on("click", "sr-safety-facilities", (e) => {
      const p = e.features && e.features[0] && e.features[0].properties;
      if (!p) return;
      showPopupAt(
        e.lngLat,
        "<strong>" + escapeHtml(p.name) + "</strong><br>" +
        "Type: " + escapeHtml(p.category) + "<br>" +
        "Distance from route (" + escapeHtml(p.nearestSegmentId) + "): " + escapeHtml(p.distanceMeters) + " m"
      );
    });

    ["sr-safety-seg-line", "sr-safety-hotspots", "sr-safety-facilities"].forEach((id) => {
      map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
    });

    // Click any 3D building or map point -> Neon Magenta Highlight + Place Inspector ("Route from/to here")
    map.on("click", (e) => {
      if (pickerActive) return;
      let feats = [];
      try {
        if (typeof map.queryRenderedFeatures === "function") {
          feats = map.queryRenderedFeatures(e.point) || [];
        }
      } catch (_) {}

      // Skip if user clicked one of our own route/safety interactive layers
      const hitOwn = feats.some((f) => f.layer && f.layer.id && f.layer.id.startsWith("sr-") && f.layer.id !== "sr-3d-buildings");
      if (hitOwn) return;

      const bldg = feats.find(
        (f) => f.geometry && (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon") &&
          ((f.layer && (f.layer.type === "fill-extrusion" || (f.layer.id || "").includes("building"))) || f.sourceLayer === "building")
      );
      const poi = feats.find((f) => f.properties && (f.properties.name || f.properties["name:en"]));

      const lat = Number(e.lngLat.lat.toFixed(6));
      const lon = Number(e.lngLat.lng.toFixed(6));

      if (bldg) {
        const bp = bldg.properties || {};
        const h = Number(bp.render_height || bp.height || 10);
        const minH = Number(bp.render_min_height || bp.min_height || 0);
        const name = bp.name || bp["name:en"] || (poi && (poi.properties.name || poi.properties["name:en"])) || "3D Building";
        const bldgFeat = {
          type: "Feature",
          geometry: bldg.geometry,
          properties: { height: Number.isFinite(h) ? h : 10, min_height: Number.isFinite(minH) ? minH : 0 },
        };
        openInspector({
          name,
          type: bp.class || bp.subclass || "Building",
          height: Number.isFinite(h) ? h.toFixed(1) : "10.0",
          lat,
          lon,
        }, bldgFeat);
      } else {
        const name = (poi && (poi.properties.name || poi.properties["name:en"])) || ("Map Point (" + lat.toFixed(4) + ", " + lon.toFixed(4) + ")");
        const type = (poi && (poi.properties.class || poi.properties.subclass)) || "Street Location";
        openInspector({ name, type, height: null, lat, lon }, null);
      }
    });

    // Auto-pause Orbit when user drags or touches the map
    ["dragstart", "wheel", "touchstart"].forEach((ev) => {
      map.on(ev, () => {
        if (isOrbiting) stopOrbit();
      });
    });
  }

  // --- Re-hydrate all layers whenever style loads ---
  function hydrateAllLayers() {
    styleReady = true;
    applyCinematicAtmosphere();
    ensure3DBuildings();
    ensureSafeRouteLayers();
    applySelectedBuilding();
    applyBoundary();
    applyRoutes();
    applySafetyOverlay();
    applyUserAccuracy();
  }

  map.on("style.load", hydrateAllLayers);
  bindInteractiveLayers();

  // --- Marker Builders ---
  function makeRoutePinEl(tag, label, variant) {
    const el = document.createElement("div");
    el.className = "sr-3d-pin " + variant;
    el.innerHTML =
      '<span class="sr-pin-dot">' + escapeHtml(tag) + '</span>' +
      '<span class="sr-pin-label">' + escapeHtml(label) + "</span>";
    return el;
  }

  function clearRoutePinMarkers() {
    routePinMarkers.forEach((m) => m.remove());
    routePinMarkers = [];
  }

  function placeRoutePins(origin, destination) {
    clearRoutePinMarkers();
    if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)) {
      const startShort = (origin.name || "Start").split(",")[0].slice(0, 22);
      const mStart = new window.maplibregl.Marker({
        element: makeRoutePinEl("A", startShort, "start"),
        anchor: "bottom",
      })
        .setLngLat([origin.lon, origin.lat])
        .setPopup(new window.maplibregl.Popup({ offset: 18 }).setText("Start: " + (origin.name || "Origin")))
        .addTo(map);
      routePinMarkers.push(mStart);
    }
    if (destination && Number.isFinite(destination.lat) && Number.isFinite(destination.lon)) {
      const destShort = (destination.name || "Destination").split(",")[0].slice(0, 22);
      const mDest = new window.maplibregl.Marker({
        element: makeRoutePinEl("B", destShort, "dest"),
        anchor: "bottom",
      })
        .setLngLat([destination.lon, destination.lat])
        .setPopup(new window.maplibregl.Popup({ offset: 18 }).setText("Destination: " + (destination.name || "Destination")))
        .addTo(map);
      routePinMarkers.push(mDest);
    }
  }

  function renderCityHubs(city) {
    layerState.hubsCity = city;
    hubMarkers.forEach((m) => m.remove());
    hubMarkers = [];
    if (city === "bengaluru") return;
    RAICHUR_HUBS.forEach((h) => {
      const el = document.createElement("div");
      el.className = "sr-hub-dot";
      el.style.backgroundColor = h.color;
      el.title = h.name;
      const m = new window.maplibregl.Marker({ element: el })
        .setLngLat([h.lon, h.lat])
        .setPopup(new window.maplibregl.Popup({ offset: 12 }).setText(h.name))
        .addTo(map);
      hubMarkers.push(m);
    });
  }
  renderCityHubs("raichur");

  // --- Data Appliers ---
  function applyBoundary() {
    if (!styleReady) return;
    const { feature, visible } = layerState.boundary;
    if (!visible || !feature) {
      upsertSource("sr-boundary", emptyFC());
      return;
    }
    const fc = feature.type === "FeatureCollection" ? feature : { type: "FeatureCollection", features: [feature] };
    upsertSource("sr-boundary", fc);
  }

  function applyRoutes() {
    if (!styleReady) return;
    if (layerState.alternatives) {
      const { alternatives, selectedIndex } = layerState.alternatives;
      const altFeatures = [];
      const activeFeatures = [];

      (alternatives || []).forEach((alt, idx) => {
        const coords = toLngLatCoords(alt.geometry);
        if (coords.length < 2) return;
        const isSelected = idx === selectedIndex;
        const mins = Math.max(1, Math.round(alt.durationSeconds / 60));
        const km = alt.distanceMeters < 1000 ? alt.distanceMeters + " m" : (alt.distanceMeters / 1000).toFixed(1) + " km";
        if (!isSelected) {
          const altColor = alt.hasHardConstraint ? "#ef4444" : ALT_COLORS[idx % ALT_COLORS.length];
          altFeatures.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: coords },
            properties: {
              altIndex: idx,
              color: altColor,
              tooltip:
                "Route " + alt.routeNumber + " (" + alt.badge + ") · " + km + " · " + mins + " min · Score " + alt.combinedScore + "/100 — Click to inspect",
            },
          });
        } else {
          activeFeatures.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: coords },
            properties: { color: alt.isRecommended ? "#22d3ee" : "#38bdf8" },
          });
          updateMapRoutePill(
            (alt.badge || "Selected") + " · " + km + " · " + mins + " min · Score " + alt.combinedScore + "/100",
            alt.isRecommended
          );
        }
      });

      upsertSource("sr-alt-routes", { type: "FeatureCollection", features: altFeatures });
      upsertSource("sr-active-route", { type: "FeatureCollection", features: activeFeatures });
      if (activeFeatures.length) startRouteFlowAnimation();
      return;
    }

    if (layerState.singleRoute) {
      upsertSource("sr-alt-routes", emptyFC());
      upsertSource("sr-active-route", {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "LineString", coordinates: layerState.singleRoute.coords },
            properties: { color: "#22d3ee" },
          },
        ],
      });
      startRouteFlowAnimation();
      return;
    }

    upsertSource("sr-alt-routes", emptyFC());
    upsertSource("sr-active-route", emptyFC());
    stopRouteFlowAnimation();
    updateMapRoutePill(null, false);
  }

  function applySafetyOverlay() {
    if (!styleReady) return;
    const geo = layerState.safetyOverlay;
    if (!geo || !Array.isArray(geo.features)) {
      upsertSource("sr-safety-segments", emptyFC());
      upsertSource("sr-safety-points", emptyFC());
      return;
    }
    const segs = [];
    const pts = [];
    geo.features.forEach((f) => {
      const t = f && f.properties && f.properties.featureType;
      if (t === "route_segment") segs.push(f);
      else if (t === "risk_hotspot" || t === "emergency_facility") pts.push(f);
    });
    upsertSource("sr-safety-segments", { type: "FeatureCollection", features: segs });
    upsertSource("sr-safety-points", { type: "FeatureCollection", features: pts });
  }

  function applyUserAccuracy() {
    if (!styleReady) return;
    const loc = layerState.userLoc;
    if (!loc || !loc.accuracy) {
      upsertSource("sr-gps-acc", emptyFC());
      return;
    }
    const poly = makeCirclePolygon(loc.lng, loc.lat, loc.accuracy);
    upsertSource("sr-gps-acc", poly ? { type: "FeatureCollection", features: [poly] } : emptyFC());
  }

  function fitCoordsInView(coordArrays) {
    const bounds = new window.maplibregl.LngLatBounds();
    let count = 0;
    coordArrays.forEach((arr) => {
      (arr || []).forEach((pt) => {
        if (Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
          bounds.extend(pt);
          count++;
        }
      });
    });
    if (count > 0) {
      map.fitBounds(bounds, {
        padding: { top: 76, bottom: 76, left: 52, right: 64 },
        pitch: is3D ? (cameraPreset === "street" ? PRESETS.street.pitch : PRESETS.isometric.pitch) : 0,
        bearing: is3D ? map.getBearing() : 0,
        maxZoom: 16.5,
        duration: 850,
      });
    }
  }

  // --- Public Methods ---
  function setPilotBoundary(geojsonFeature, visible) {
    layerState.boundary = { feature: geojsonFeature || null, visible: !!visible };
    applyBoundary();
  }

  function drawRoute(latlngs, origin, destination) {
    clearRoute();
    const coords = toLngLatCoords(latlngs);
    layerState.singleRoute = { coords, origin, destination };
    applyRoutes();
    placeRoutePins(origin, destination);
    fitCoordsInView([coords]);
  }

  function drawAlternatives(alternatives, selectedIndex, origin, destination, onSelect, shouldFit) {
    layerState.singleRoute = null;
    layerState.safetyOverlay = null;
    layerState.alternatives = { alternatives, selectedIndex, origin, destination, onSelect };
    closeInspector();
    applySafetyOverlay();
    applyRoutes();
    placeRoutePins(origin, destination);

    if (shouldFit) {
      const allCoords = (alternatives || []).map((a) => toLngLatCoords(a.geometry));
      if (origin) allCoords.push([[origin.lon, origin.lat]]);
      if (destination) allCoords.push([[destination.lon, destination.lat]]);
      fitCoordsInView(allCoords);
    }
  }

  function clearRoute() {
    layerState.singleRoute = null;
    layerState.alternatives = null;
    layerState.safetyOverlay = null;
    clearRoutePinMarkers();
    applyRoutes();
    applySafetyOverlay();
    if (activePopup) { activePopup.remove(); activePopup = null; }
  }

  function renderSafetyOverlay(mapOverlayGeojson) {
    layerState.safetyOverlay = mapOverlayGeojson || null;
    applySafetyOverlay();
  }

  function clearSafetyOverlay() {
    layerState.safetyOverlay = null;
    applySafetyOverlay();
  }

  function showReportMarkers(reports) {
    layerState.reports = reports || [];
    reportMarkers.forEach((m) => m.remove());
    reportMarkers = [];
    layerState.reports.forEach((r) => {
      const lat = r.lat !== undefined ? r.lat : r.latitude;
      const lng = r.lng !== undefined ? r.lng : r.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const color = (CATEGORY[r.category] || CATEGORY.other).color;
      const el = document.createElement("div");
      el.className = "sr-report-dot";
      el.style.backgroundColor = color;
      el.title = categoryLabel(r.category);

      const when = r.createdAt ? new Date(r.createdAt).toLocaleDateString() : "";
      const html =
        "<strong>" + escapeHtml(categoryLabel(r.category)) + "</strong>" +
        '<p style="margin:4px 0;font-size:.82rem;">' + escapeHtml(r.description || "") + "</p>" +
        '<small style="opacity:.8;">' +
        escapeHtml(("Severity " + (r.severity ?? "?") + " of 5 · Community report " + when).trim()) +
        "</small>";

      const m = new window.maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(new window.maplibregl.Popup({ offset: 12 }).setHTML(html))
        .addTo(map);
      reportMarkers.push(m);
    });
  }
  document.addEventListener("saferoute:reports-updated", (e) => showReportMarkers(e.detail && e.detail.reports));

  function enableLocationPicker(callback) {
    if (pickerHandler) map.off("click", pickerHandler);
    pickerActive = true;
    closeInspector();
    map.getCanvas().style.cursor = "crosshair";
    pickerHandler = (e) => {
      pickerActive = false;
      map.getCanvas().style.cursor = "";
      map.off("click", pickerHandler);
      pickerHandler = null;
      const lat = Number(e.lngLat.lat.toFixed(6));
      const lng = Number(e.lngLat.lng.toFixed(6));
      layerState.pickerCoord = { lat, lng };
      if (pickerMarker) pickerMarker.remove();
      const el = document.createElement("div");
      el.className = "sr-picker-dot";
      pickerMarker = new window.maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(new window.maplibregl.Popup({ offset: 12 }).setText("Selected report location"))
        .addTo(map);
      callback({ lat, lng });
    };
    map.on("click", pickerHandler);
  }

  function clearPickerPin() {
    pickerActive = false;
    layerState.pickerCoord = null;
    if (pickerMarker) { pickerMarker.remove(); pickerMarker = null; }
  }

  // --- Live User GPS Pulsing Blue Dot ---
  function showUserLocation(lat, lng, accuracy) {
    const safeAcc = Number.isFinite(accuracy) && accuracy > 0 ? Math.min(accuracy, 1500) : 0;
    const isFirstFix = !layerState.userLoc;
    layerState.userLoc = { lat, lng, accuracy: safeAcc };
    applyUserAccuracy();

    const tip = safeAcc > 0 ? "You are here (±" + Math.round(accuracy) + " m)" : "You are here";
    if (!userDotMarker) {
      const el = document.createElement("div");
      el.className = "user-gps-pulse";
      userDotMarker = new window.maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(new window.maplibregl.Popup({ offset: 12 }).setText(tip))
        .addTo(map);
    } else {
      userDotMarker.setLngLat([lng, lat]);
      const p = userDotMarker.getPopup();
      if (p) p.setText(tip);
    }

    if (isFirstFix) {
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 15.8),
        pitch: is3D ? PRESETS.isometric.pitch : 0,
        duration: 900,
      });
    } else if (map.getBounds && !map.getBounds().contains([lng, lat])) {
      map.easeTo({ center: [lng, lat], duration: 500 });
    }
  }

  function recenterOnUser() {
    if (layerState.userLoc) {
      map.flyTo({
        center: [layerState.userLoc.lng, layerState.userLoc.lat],
        zoom: Math.max(map.getZoom(), 16.4),
        pitch: is3D ? PRESETS.isometric.pitch : 0,
        duration: 750,
      });
    }
  }

  function focusPoint(lat, lng) {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 17),
        pitch: is3D ? 62 : 0,
        duration: 700,
      });
    }
  }

  function clearUserLocation() {
    layerState.userLoc = null;
    if (userDotMarker) { userDotMarker.remove(); userDotMarker = null; }
    applyUserAccuracy();
  }

  function focusCity(city) {
    renderCityHubs(city);
    closeInspector();
    if (city === "bengaluru") {
      map.flyTo({
        center: [77.6405, 12.9716],
        zoom: 14.8,
        pitch: is3D ? PRESETS.isometric.pitch : 0,
        bearing: is3D ? PRESETS.isometric.bearing : 0,
        duration: 900,
      });
    } else {
      map.flyTo({
        center: [77.3900, 16.2010],
        zoom: 13.8,
        pitch: is3D ? PRESETS.isometric.pitch : 0,
        bearing: is3D ? PRESETS.isometric.bearing : 0,
        duration: 900,
      });
    }
  }

  // --- Camera Preset Dock (Top-down | Isometric | Street-level | Orbit) ---
  function syncCameraDockUI() {
    document.querySelectorAll("[data-cam-preset]").forEach((btn) => {
      const active = btn.dataset.camPreset === cameraPreset;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const orbBtn = document.getElementById("cam-btn-orbit");
    if (orbBtn) {
      orbBtn.classList.toggle("active", isOrbiting);
      orbBtn.setAttribute("aria-pressed", String(isOrbiting));
    }
  }

  function stopOrbit() {
    isOrbiting = false;
    if (orbitRaf) {
      cancelAnimationFrame(orbitRaf);
      orbitRaf = null;
    }
    syncCameraDockUI();
  }

  function startOrbit() {
    if (isOrbiting) return;
    isOrbiting = true;
    if (!is3D) {
      is3D = true;
      cameraPreset = "isometric";
      ensure3DBuildings();
      map.easeTo({ pitch: PRESETS.isometric.pitch, duration: 400 });
    }
    syncCameraDockUI();
    const tick = () => {
      if (!isOrbiting) return;
      map.easeTo({ bearing: map.getBearing() + 0.18, duration: 0, animate: false });
      orbitRaf = requestAnimationFrame(tick);
    };
    orbitRaf = requestAnimationFrame(tick);
  }

  function toggleOrbit() {
    if (isOrbiting) stopOrbit();
    else startOrbit();
  }

  function setCameraPreset(preset) {
    stopOrbit();
    cameraPreset = preset;
    if (preset === "topdown") {
      is3D = false;
      ensure3DBuildings();
      map.easeTo({ pitch: 0, bearing: 0, duration: 650 });
    } else if (preset === "street") {
      is3D = true;
      ensure3DBuildings();
      map.easeTo({
        pitch: PRESETS.street.pitch,
        zoom: Math.max(map.getZoom(), PRESETS.street.minZoom),
        duration: 750,
      });
    } else {
      cameraPreset = "isometric";
      is3D = true;
      ensure3DBuildings();
      map.easeTo({
        pitch: PRESETS.isometric.pitch,
        bearing: map.getBearing() === 0 ? PRESETS.isometric.bearing : map.getBearing(),
        duration: 650,
      });
    }
    syncCameraDockUI();
  }

  function set3DMode(enabled) {
    setCameraPreset(enabled ? "isometric" : "topdown");
  }

  function toggle3D() {
    set3DMode(!is3D);
  }

  // --- Cinematic | Clean Visual Mode ---
  function setVisualMode(mode) {
    visualMode = mode === "clean" ? "clean" : "cinematic";
    document.querySelectorAll("[data-vis-mode]").forEach((btn) => {
      const active = btn.dataset.visMode === visualMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    const stage = document.querySelector(".map-stage");
    if (stage) stage.setAttribute("data-vis-mode", visualMode);
    if (visualMode === "clean") {
      const legCard = document.getElementById("map-legend-card");
      if (legCard) legCard.hidden = true;
    }
    if (styleReady) {
      applyCinematicAtmosphere();
      ensure3DBuildings();
    }
  }

  function rotateView(deltaDeg) {
    stopOrbit();
    const step = Number.isFinite(deltaDeg) ? deltaDeg : 45;
    map.easeTo({
      bearing: map.getBearing() + step,
      pitch: is3D ? Math.max(map.getPitch(), 45) : map.getPitch(),
      duration: 450,
    });
  }

  function resetNorth() {
    stopOrbit();
    map.easeTo({ bearing: 0, duration: 450 });
  }

  function zoomIn() { map.zoomIn({ duration: 280 }); }
  function zoomOut() { map.zoomOut({ duration: 280 }); }

  function setTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    if (next === activeTheme) return;
    activeTheme = next;
    styleReady = false;
    map.setStyle(STYLES[activeTheme]);
  }

  function refreshSize() {
    setTimeout(() => map.resize(), 60);
  }

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => map.resize()).observe(mapContainer);
  }

  // --- Wire Floating HUD, Camera Dock, Legend & Inspector Buttons ---
  const bindBtn = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", fn);
  };

  document.querySelectorAll("[data-cam-preset]").forEach((btn) => {
    btn.addEventListener("click", () => setCameraPreset(btn.dataset.camPreset));
  });
  document.querySelectorAll("[data-vis-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setVisualMode(btn.dataset.visMode));
  });

  bindBtn("cam-btn-orbit", toggleOrbit);
  bindBtn("map-btn-north", resetNorth);
  bindBtn("map-btn-zoom-in", zoomIn);
  bindBtn("map-btn-zoom-out", zoomOut);
  bindBtn("insp-close-btn", closeInspector);

  bindBtn("insp-route-from", () => {
    const pt = layerState.inspectedPoint;
    if (!pt) return;
    document.dispatchEvent(new CustomEvent("saferoute:map-set-point", { detail: { role: "origin", ...pt } }));
    closeInspector();
  });
  bindBtn("insp-route-to", () => {
    const pt = layerState.inspectedPoint;
    if (!pt) return;
    document.dispatchEvent(new CustomEvent("saferoute:map-set-point", { detail: { role: "destination", ...pt } }));
    closeInspector();
  });

  bindBtn("map-legend-toggle", () => {
    const card = document.getElementById("map-legend-card");
    const btn = document.getElementById("map-legend-toggle");
    if (!card) return;
    card.hidden = !card.hidden;
    if (btn) btn.setAttribute("aria-expanded", String(!card.hidden));
  });
  bindBtn("map-legend-close", () => {
    const card = document.getElementById("map-legend-card");
    const btn = document.getElementById("map-legend-toggle");
    if (card) card.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  });

  syncCameraDockUI();
  setVisualMode("cinematic");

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
    setTheme,
    set3DMode,
    toggle3D,
    setCameraPreset,
    toggleOrbit,
    setVisualMode,
    closeInspector,
    rotateView,
    resetNorth,
    zoomIn,
    zoomOut,
    categoryLabel,
  };
})();
