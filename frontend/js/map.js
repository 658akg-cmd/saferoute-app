/* map.js: Bulletproof MapLibre GL JS 3D/2D + Google Maps-style Satellite Hybrid interactive map
 * - Strictly typed MapLibre v4 expressions (guaranteed route rendering on Light, Dark & Satellite)
 * - 3D extruded buildings (isolated so basemap quirks can never block route layers)
 * - 4-layer glowing routes + clickable alternatives + 3D Start/Dest pins + safety overlay + live GPS
 */
(function () {
  const VECTOR_STYLES = {
    light: "https://tiles.openfreemap.org/styles/liberty",
    dark: "https://tiles.openfreemap.org/styles/dark",
  };

  // Free Google Maps-style Satellite Hybrid WITH real 3D OpenFreeMap Buildings (zero API key)
  const SATELLITE_HYBRID_STYLE = {
    version: 8,
    light: {
      anchor: "viewport",
      color: "#fff8eb",
      intensity: 0.48,
      position: [1.5, 195, 42],
    },
    sources: {
      "esri-imagery": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Tiles &copy; Esri &mdash; 3D Buildings &copy; OpenFreeMap / OSM",
      },
      "esri-roads": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      },
      "esri-labels": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      },
      "openfreemap": {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
      },
      "sr-terrain-dem": {
        type: "raster-dem",
        tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 15,
        encoding: "terrarium",
      },
    },
    layers: [
      { id: "esri-imagery-layer", type: "raster", source: "esri-imagery" },
      { id: "esri-roads-layer", type: "raster", source: "esri-roads", paint: { "raster-opacity": 0.9 } },
      { id: "esri-labels-layer", type: "raster", source: "esri-labels", paint: { "raster-opacity": 0.96 } },
    ],
  };

  const DEFAULT_PITCH_3D = 58;
  const DEFAULT_BEARING_3D = -18;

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

  const ROUTE_COLORS = {
    safe: "#16a34a",     // Green: Safe (sufficient data)
    moderate: "#f97316", // Orange: Moderate safety
    risk: "#dc2626",     // Red: High risk / road blockage
    limited: "#2563eb",  // Blue: Insufficient / limited data
  };

  function getRouteSafetyColor(alt) {
    if (!alt) return ROUTE_COLORS.limited;
    if (alt.hasHardConstraint || alt.safetyTier === "risk") return ROUTE_COLORS.risk;
    const isLimited =
      alt.safetyTier === "limited" ||
      alt.limitedData === true ||
      alt.dataCoverageLabel === "Limited" ||
      (alt.featureCounts && Number.isFinite(alt.featureCounts.coveragePct) && alt.featureCounts.coveragePct < 40);
    if (isLimited) return ROUTE_COLORS.limited;
    if (alt.safetyTier === "safe") return ROUTE_COLORS.safe;
    if (alt.safetyTier === "moderate") return ROUTE_COLORS.moderate;
    const score = Number(alt.combinedScore);
    if (!Number.isFinite(score)) return ROUTE_COLORS.limited;
    if (score >= 70) return ROUTE_COLORS.safe;
    if (score >= 45) return ROUTE_COLORS.moderate;
    return ROUTE_COLORS.risk;
  }

  const RAICHUR_HUBS = [
    { name: "IIIT Raichur Campus (Wadavatti)", lat: 16.19635, lon: 77.44125, color: "#14b8a6" },
    { name: "Raichur Central Bus Stand", lat: 16.2048, lon: 77.3556, color: "#0284c7" },
    { name: "Raichur Junction Railway Station", lat: 16.19361, lon: 77.33944, color: "#0284c7" },
    { name: "Raichur Main City (Gunj Circle)", lat: 16.2078, lon: 77.3474, color: "#0284c7" },
    { name: "RIMS Hospital, Raichur", lat: 16.2290, lon: 77.3620, color: "#16a34a" },
    { name: "Netaji Nagar Police Station", lat: 16.2056, lon: 77.3502, color: "#2563eb" },
    { name: "Navodaya Hospital", lat: 16.1835, lon: 77.3720, color: "#16a34a" },
  ];

  function currentDocTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  let activeTheme = currentDocTheme();
  let mapLayerType = "satellite"; // "map" | "satellite"
  let is3D = true;

  const layerState = {
    boundary: { feature: null, visible: false },
    hubsCity: "raichur",
    singleRoute: null,
    alternatives: null,
    safetyOverlay: null,
    reports: [],
    pickerCoord: null,
    userLoc: null,
  };

  let routePinMarkers = [];
  let reportMarkers = [];
  let hubMarkers = [];
  let pickerMarker = null;
  let userDotMarker = null;
  let activePopup = null;
  let pickerHandler = null;
  let altHoverPopup = null;

  function activeStyleSpec() {
    return mapLayerType === "satellite" ? SATELLITE_HYBRID_STYLE : VECTOR_STYLES[activeTheme];
  }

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
      setMapLayerType: () => {}, set3DMode: () => {}, toggle3D: () => {},
      rotateView: () => {}, resetNorth: () => {}, zoomIn: () => {}, zoomOut: () => {},
      categoryLabel,
    };
    return;
  }

  const map = new window.maplibregl.Map({
    container: "map",
    style: activeStyleSpec(),
    center: [77.3900, 16.2010],
    zoom: 13.4,
    pitch: DEFAULT_PITCH_3D,
    bearing: DEFAULT_BEARING_3D,
    maxPitch: 80,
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
      return geometry
        .map((pt) => (Array.isArray(pt) ? [Number(pt[1]), Number(pt[0])] : [Number(pt.lng), Number(pt.lat)]))
        .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
    }
    if (geometry.coordinates && Array.isArray(geometry.coordinates)) {
      return geometry.coordinates
        .map(([lon, lat]) => [Number(lon), Number(lat)])
        .filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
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

  function canMutateStyle() {
    try {
      const st = map.getStyle();
      return !!(st && st.layers);
    } catch (_) {
      return false;
    }
  }

  function upsertSource(id, data) {
    try {
      const src = map.getSource(id);
      if (src) {
        src.setData(data);
      } else {
        map.addSource(id, { type: "geojson", data });
      }
      return true;
    } catch (err) {
      console.warn("SafeRouteMap source error:", id, err);
      return false;
    }
  }

  function safeAddLayer(def, beforeId, fallbackPaint) {
    try {
      if (map.getLayer(def.id)) return true;
      if (beforeId && map.getLayer(beforeId)) {
        map.addLayer(def, beforeId);
      } else {
        map.addLayer(def);
      }
      return true;
    } catch (err) {
      if (fallbackPaint) {
        try {
          const simple = Object.assign({}, def, { paint: fallbackPaint });
          map.addLayer(simple);
          return true;
        } catch (err2) {
          console.warn("SafeRouteMap fallback layer error:", def.id, err2);
        }
      } else {
        console.warn("SafeRouteMap layer error:", def.id, err);
      }
      return false;
    }
  }

  function colorExpr(fallbackHex) {
    return ["case", ["has", "color"], ["to-color", ["get", "color"]], fallbackHex];
  }

  function findFirstSymbolLayerId() {
    try {
      const style = map.getStyle();
      if (!style || !Array.isArray(style.layers)) return undefined;
      const sym = style.layers.find((l) => l.type === "symbol" && l.layout && l.layout["text-field"]);
      return sym ? sym.id : undefined;
    } catch (_) {
      return undefined;
    }
  }

  // --- 1. Ensure All SafeRoute GeoJSON Sources & Route Layers (ALWAYS runs first & never blocked!) ---
  function ensureSafeRouteLayers() {
    if (!canMutateStyle()) return false;

    // Pilot Boundary
    upsertSource("sr-boundary", emptyFC());
    safeAddLayer({
      id: "sr-boundary-fill",
      type: "fill",
      source: "sr-boundary",
      paint: { "fill-color": "#14b8a6", "fill-opacity": 0.08 },
    });
    safeAddLayer({
      id: "sr-boundary-line",
      type: "line",
      source: "sr-boundary",
      paint: { "line-color": "#14b8a6", "line-width": 2.2, "line-dasharray": [5, 4] },
    });

    // GPS Accuracy Ring
    upsertSource("sr-gps-acc", emptyFC());
    safeAddLayer({
      id: "sr-gps-acc-fill",
      type: "fill",
      source: "sr-gps-acc",
      paint: { "fill-color": "#3b82f6", "fill-opacity": 0.14 },
    });
    safeAddLayer({
      id: "sr-gps-acc-line",
      type: "line",
      source: "sr-gps-acc",
      paint: { "line-color": "#3b82f6", "line-width": 1.4, "line-opacity": 0.6 },
    });

    // Alternative Routes (clickable dashed ribbons with dark casing)
    upsertSource("sr-alt-routes", emptyFC());
    safeAddLayer({
      id: "sr-alt-routes-casing",
      type: "line",
      source: "sr-alt-routes",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#0b192c", "line-width": 7.5, "line-opacity": 0.6 },
    });
    safeAddLayer(
      {
        id: "sr-alt-routes-line",
        type: "line",
        source: "sr-alt-routes",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": colorExpr("#f59e0b"),
          "line-width": 4.5,
          "line-opacity": 0.92,
          "line-dasharray": [2.2, 1.5],
        },
      },
      undefined,
      { "line-color": "#f59e0b", "line-width": 4.5, "line-opacity": 0.92, "line-dasharray": [2.2, 1.5] }
    );

    // Primary Selected Route (4-Layer High-Visibility Glowing 3D Ribbon)
    upsertSource("sr-active-route", emptyFC());
    safeAddLayer(
      {
        id: "sr-route-glow",
        type: "line",
        source: "sr-active-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": colorExpr("#14b8a6"),
          "line-width": ["interpolate", ["linear"], ["zoom"], 12, 14, 16, 22, 18.5, 32],
          "line-blur": 11,
          "line-opacity": 0.42,
        },
      },
      undefined,
      { "line-color": "#14b8a6", "line-width": 18, "line-blur": 10, "line-opacity": 0.4 }
    );
    safeAddLayer({
      id: "sr-route-casing",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#081426",
        "line-width": ["interpolate", ["linear"], ["zoom"], 12, 8.5, 16, 12.5, 18.5, 18],
        "line-opacity": 0.92,
      },
    });
    safeAddLayer(
      {
        id: "sr-route-core",
        type: "line",
        source: "sr-active-route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": colorExpr("#14b8a6"),
          "line-width": ["interpolate", ["linear"], ["zoom"], 12, 5.2, 16, 8, 18.5, 12],
          "line-opacity": 1,
        },
      },
      undefined,
      { "line-color": "#14b8a6", "line-width": 7, "line-opacity": 1 }
    );
    safeAddLayer({
      id: "sr-route-flow",
      type: "line",
      source: "sr-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 12, 2, 16, 2.8, 18.5, 4],
        "line-opacity": 0.85,
        "line-dasharray": [1.8, 3.2],
      },
    });

    // Infrastructure Safety Overlay
    upsertSource("sr-safety-segments", emptyFC());
    safeAddLayer({
      id: "sr-safety-seg-casing",
      type: "line",
      source: "sr-safety-segments",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": "#081426", "line-width": 9.5, "line-opacity": 0.78 },
    });
    safeAddLayer(
      {
        id: "sr-safety-seg-line",
        type: "line",
        source: "sr-safety-segments",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": colorExpr("#14b8a6"),
          "line-width": 5.6,
          "line-opacity": 0.94,
        },
      },
      undefined,
      { "line-color": "#14b8a6", "line-width": 5.6, "line-opacity": 0.94 }
    );

    upsertSource("sr-safety-points", emptyFC());
    safeAddLayer({
      id: "sr-safety-hotspots",
      type: "circle",
      source: "sr-safety-points",
      filter: ["==", ["get", "featureType"], "risk_hotspot"],
      paint: {
        "circle-radius": 8,
        "circle-color": "#dc2626",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.2,
        "circle-opacity": 0.95,
      },
    });
    safeAddLayer({
      id: "sr-safety-facilities",
      type: "circle",
      source: "sr-safety-points",
      filter: ["==", ["get", "featureType"], "emergency_facility"],
      paint: {
        "circle-radius": 7.5,
        "circle-color": "#2563eb",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.2,
        "circle-opacity": 0.95,
      },
    });
    return true;
  }

  // --- 2. Real 3D Extruded Buildings on Vector (Light/Dark) AND Satellite Hybrid ---
  function ensure3DBuildings() {
    if (!canMutateStyle()) return;
    try {
      const style = map.getStyle();
      if (!style || !style.sources) return;

      const isSat = mapLayerType === "satellite";
      const isDark = activeTheme === "dark";

      // Hide any faint built-in extrusion so our crisp volumetric sr-3d-buildings layer stays consistent
      (style.layers || []).forEach((l) => {
        if (l.type === "fill-extrusion" && l.id !== "sr-3d-buildings") {
          try { map.setLayoutProperty(l.id, "visibility", "none"); } catch (_) {}
        }
      });

      if (map.getLayer("sr-3d-buildings")) {
        map.setLayoutProperty("sr-3d-buildings", "visibility", is3D ? "visible" : "none");
        return;
      }

      const vectorSourceKey = Object.keys(style.sources).find((k) => style.sources[k].type === "vector");
      if (!vectorSourceKey) return;

      // On Satellite place 3D buildings right under esri-labels-layer (above imagery & roads); on Vector under text labels
      const beforeId = isSat
        ? (map.getLayer("esri-labels-layer") ? "esri-labels-layer" : undefined)
        : findFirstSymbolLayerId();

      // Give buildings missing OSM height a realistic 12m (3-story) default so Raichur & Bengaluru never look flat!
      const hVal = ["max", ["to-number", ["get", "render_height"], 12], 8];
      const bVal = ["to-number", ["get", "render_min_height"], 0];

      const colorStops = isSat
        ? [
            "interpolate", ["linear"], hVal,
            8, "#dfd5c5",
            20, "#c8d0d8",
            45, "#9eb5cc",
          ]
        : isDark
          ? [
              "interpolate", ["linear"], hVal,
              8, "#1b304f",
              22, "#244673",
              55, "#32649c",
            ]
          : [
              "interpolate", ["linear"], hVal,
              8, "#dfe7f0",
              22, "#c3d3e4",
              55, "#9ab6d4",
            ];

      safeAddLayer(
        {
          id: "sr-3d-buildings",
          source: vectorSourceKey,
          "source-layer": "building",
          type: "fill-extrusion",
          minzoom: 13,
          filter: ["!=", ["get", "hide_3d"], true],
          layout: { visibility: is3D ? "visible" : "none" },
          paint: {
            "fill-extrusion-color": colorStops,
            "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.2, hVal],
            "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 13, 0, 14.2, bVal],
            // Translucent architectural blend on Satellite so real satellite roof textures & shadows shine through!
            "fill-extrusion-opacity": isSat ? 0.66 : 0.86,
            "fill-extrusion-vertical-gradient": true,
          },
        },
        beforeId,
        {
          "fill-extrusion-color": isSat ? "#cfc7bc" : isDark ? "#244673" : "#c5d3e0",
          "fill-extrusion-height": 12,
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.8,
        }
      );

      // Apply warm directional lighting for crisp 3D facade shading on all styles
      try {
        map.setLight({
          anchor: "viewport",
          color: isDark && !isSat ? "#dbeafe" : "#fff8eb",
          intensity: isSat ? 0.5 : 0.45,
          position: [1.5, 195, 42],
        });
      } catch (_) {}
    } catch (err) {
      console.warn("SafeRouteMap 3D buildings skipped:", err);
    }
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
  }


  // --- 2b. Real 3D Terrain Elevation (AWS Terrarium DEM) + Atmospheric Sky Dome ---
  function ensureTerrainAndSky() {
    if (!canMutateStyle()) return;
    try {
      const isSat = mapLayerType === "satellite";
      const isDark = activeTheme === "dark";

      // Ensure DEM source exists on Vector styles too when 3D is active
      if (is3D && !map.getSource("sr-terrain-dem")) {
        try {
          map.addSource("sr-terrain-dem", {
            type: "raster-dem",
            tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
            tileSize: 256,
            maxzoom: 15,
            encoding: "terrarium",
          });
        } catch (_) {}
      }

      if (typeof map.setTerrain === "function") {
        if (is3D && map.getSource("sr-terrain-dem")) {
          map.setTerrain({ source: "sr-terrain-dem", exaggeration: 1.25 });
        } else {
          map.setTerrain(null);
        }
      }

      if (typeof map.setSky === "function") {
        if (is3D) {
          map.setSky(
            isDark && !isSat
              ? {
                  "sky-color": "#0b1930",
                  "horizon-color": "#1e3a5f",
                  "fog-color": "#132642",
                  "sky-horizon-blend": 0.55,
                  "horizon-fog-blend": 0.65,
                  "fog-ground-blend": 0.4,
                }
              : {
                  "sky-color": "#3b82f6",
                  "horizon-color": "#dbeafe",
                  "fog-color": "#e2e8f0",
                  "sky-horizon-blend": 0.55,
                  "horizon-fog-blend": 0.7,
                  "fog-ground-blend": 0.4,
                }
          );
        } else {
          map.setSky(undefined);
        }
      }
    } catch (err) {
      console.warn("SafeRouteMap terrain/sky skipped:", err);
    }
  }

  function hydrateAllLayers() {
    if (!canMutateStyle()) return;
    ensureTerrainAndSky();
    ensure3DBuildings();
    ensureSafeRouteLayers();
    applyBoundary();
    applyRoutes();
    applySafetyOverlay();
    applyUserAccuracy();
  }

  // Listen on load, style.load, AND styledata so inline Satellite styles & vector styles ALWAYS hydrate routes
  map.on("load", hydrateAllLayers);
  map.on("style.load", hydrateAllLayers);
  map.on("styledata", () => {
    if (canMutateStyle() && !map.getLayer("sr-route-core")) {
      hydrateAllLayers();
    }
  });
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

  // --- Data Appliers (auto-ensure layers exist right before updating!) ---
  function applyBoundary() {
    if (!canMutateStyle()) return;
    if (!map.getLayer("sr-boundary-line")) ensureSafeRouteLayers();
    const { feature, visible } = layerState.boundary;
    if (!visible || !feature) {
      upsertSource("sr-boundary", emptyFC());
      return;
    }
    const fc = feature.type === "FeatureCollection" ? feature : { type: "FeatureCollection", features: [feature] };
    upsertSource("sr-boundary", fc);
  }

  function applyRoutes() {
    if (!canMutateStyle()) {
      map.once("styledata", hydrateAllLayers);
      return;
    }
    if (!map.getLayer("sr-route-core")) {
      ensureSafeRouteLayers();
    }

    if (layerState.alternatives) {
      const { alternatives, selectedIndex } = layerState.alternatives;
      const altFeatures = [];
      const activeFeatures = [];

      (alternatives || []).forEach((alt, idx) => {
        const coords = toLngLatCoords(alt.geometry);
        if (coords.length < 2) return;
        const isSelected = idx === selectedIndex;
        const safetyColor = getRouteSafetyColor(alt);
        if (!isSelected) {
          const mins = Math.max(1, Math.round(alt.durationSeconds / 60));
          const km = alt.distanceMeters < 1000 ? alt.distanceMeters + " m" : (alt.distanceMeters / 1000).toFixed(1) + " km";
          const isLimited = safetyColor === ROUTE_COLORS.limited;
          altFeatures.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: coords },
            properties: {
              altIndex: idx,
              color: safetyColor,
              tooltip:
                "Route " + alt.routeNumber + " (" + alt.badge + ") · " + km + " · " + mins + " min" +
                (isLimited ? " · Limited Data" : " · Score " + alt.combinedScore + "/100") + " — Tap to select",
            },
          });
        } else {
          activeFeatures.push({
            type: "Feature",
            geometry: { type: "LineString", coordinates: coords },
            properties: { color: safetyColor },
          });
        }
      });

      upsertSource("sr-alt-routes", { type: "FeatureCollection", features: altFeatures });
      upsertSource("sr-active-route", { type: "FeatureCollection", features: activeFeatures });
      syncSimUI();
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
            properties: { color: "#14b8a6" },
          },
        ],
      });
      syncSimUI();
      return;
    }

    upsertSource("sr-alt-routes", emptyFC());
    upsertSource("sr-active-route", emptyFC());
    syncSimUI();
  }

  function applySafetyOverlay() {
    if (!canMutateStyle()) return;
    if (!map.getLayer("sr-safety-seg-line")) ensureSafeRouteLayers();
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
    if (!canMutateStyle()) return;
    if (!map.getLayer("sr-gps-acc-line")) ensureSafeRouteLayers();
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
        padding: { top: 68, bottom: 52, left: 48, right: 64 },
        pitch: is3D ? DEFAULT_PITCH_3D : 0,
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
    stopWalkSimulation(true);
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
    map.getCanvas().style.cursor = "crosshair";
    pickerHandler = (e) => {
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
        zoom: Math.max(map.getZoom(), 15.6),
        pitch: is3D ? DEFAULT_PITCH_3D : 0,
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
        zoom: Math.max(map.getZoom(), 16.2),
        pitch: is3D ? DEFAULT_PITCH_3D : 0,
        duration: 750,
      });
    }
  }

  function focusPoint(lat, lng) {
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      map.flyTo({
        center: [lng, lat],
        zoom: Math.max(map.getZoom(), 17),
        pitch: is3D ? 58 : 0,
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
    stopWalkSimulation(true);
    renderCityHubs(city);
    if (city === "bengaluru") {
      map.flyTo({
        center: [77.6405, 12.9716],
        zoom: 14.5,
        pitch: is3D ? DEFAULT_PITCH_3D : 0,
        bearing: is3D ? DEFAULT_BEARING_3D : 0,
        duration: 900,
      });
    } else {
      map.flyTo({
        center: [77.3900, 16.2010],
        zoom: 13.4,
        pitch: is3D ? DEFAULT_PITCH_3D : 0,
        bearing: is3D ? DEFAULT_BEARING_3D : 0,
        duration: 900,
      });
    }
  }


  // --- 3D Walk-Through Route Simulation (Follows Path Between 3D Buildings) ---
  const sim = {
    active: false,
    paused: false,
    follow: true,
    speed: 1, // 1x (~18 m/s brisk preview), 2x, 4x
    coords: [],
    cumDist: [],
    totalDist: 0,
    dist: 0,
    bearing: 0,
    lastTs: 0,
    rafId: null,
    marker: null,
  };

  function haversineMeters(a, b) {
    const R = 6371000;
    const dLat = ((b[1] - a[1]) * Math.PI) / 180;
    const dLon = ((b[0] - a[0]) * Math.PI) / 180;
    const lat1 = (a[1] * Math.PI) / 180;
    const lat2 = (b[1] * Math.PI) / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  function bearingDeg(a, b) {
    const lon1 = (a[0] * Math.PI) / 180;
    const lat1 = (a[1] * Math.PI) / 180;
    const lon2 = (b[0] * Math.PI) / 180;
    const lat2 = (b[1] * Math.PI) / 180;
    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function lerpAngle(curr, target, alpha) {
    let diff = ((target - curr + 540) % 360) - 180;
    return (curr + diff * alpha + 360) % 360;
  }

  function getActiveRouteCoords() {
    if (layerState.alternatives) {
      const { alternatives, selectedIndex } = layerState.alternatives;
      const sel = (alternatives || [])[selectedIndex];
      if (sel && sel.geometry) return toLngLatCoords(sel.geometry);
    }
    if (layerState.singleRoute && Array.isArray(layerState.singleRoute.coords)) {
      return layerState.singleRoute.coords;
    }
    return [];
  }

  function sampleRouteAt(distMeters) {
    const c = sim.coords;
    const cd = sim.cumDist;
    if (!c.length) return null;
    if (distMeters <= 0) {
      return { coord: c[0], bearing: c.length > 1 ? bearingDeg(c[0], c[1]) : 0 };
    }
    if (distMeters >= sim.totalDist) {
      const n = c.length;
      return { coord: c[n - 1], bearing: n > 1 ? bearingDeg(c[n - 2], c[n - 1]) : 0 };
    }
    let lo = 0;
    let hi = cd.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cd[mid] <= distMeters) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(0.001, cd[hi] - cd[lo]);
    const t = (distMeters - cd[lo]) / segLen;
    const lon = c[lo][0] + (c[hi][0] - c[lo][0]) * t;
    const lat = c[lo][1] + (c[hi][1] - c[lo][1]) * t;
    // Look ~25m ahead for natural corner turning
    const lookDist = Math.min(sim.totalDist, distMeters + 25);
    let li = hi;
    while (li < cd.length - 1 && cd[li] < lookDist) li++;
    const brg = bearingDeg([lon, lat], c[li]);
    return { coord: [lon, lat], bearing: brg };
  }

  function syncSimUI() {
    const hasRoute = getActiveRouteCoords().length >= 2;
    const btnSim = document.getElementById("map-btn-sim");
    if (btnSim) {
      btnSim.hidden = !hasRoute;
      btnSim.classList.toggle("active", sim.active);
      btnSim.textContent = sim.active ? "⏹ Stop 3D" : "▶ 3D Walk";
    }
    const bar = document.getElementById("sim-bar");
    if (bar) bar.hidden = !sim.active;
    const pctEl = document.getElementById("sim-progress");
    if (pctEl && sim.totalDist > 0) {
      const pct = Math.min(100, Math.round((sim.dist / sim.totalDist) * 100));
      pctEl.textContent = pct + "%";
    }
    const pauseBtn = document.getElementById("sim-pause");
    if (pauseBtn) pauseBtn.textContent = sim.paused ? "▶" : "⏸";
    const speedBtn = document.getElementById("sim-speed");
    if (speedBtn) speedBtn.textContent = sim.speed + "x";
    const followBtn = document.getElementById("sim-follow");
    if (followBtn) followBtn.hidden = sim.follow;
  }

  function makeWalkerEl() {
    const el = document.createElement("div");
    el.className = "sr-sim-walker";
    el.innerHTML = '<div class="sr-sim-pulse"></div><div class="sr-sim-puck">▲</div>';
    return el;
  }

  function stepWalkSimulation(ts) {
    if (!sim.active) return;
    if (!sim.lastTs) sim.lastTs = ts;
    const dt = Math.min(0.1, (ts - sim.lastTs) / 1000);
    sim.lastTs = ts;

    if (!sim.paused) {
      // Base speed scales slightly for longer routes so preview completes smoothly in ~25-45s
      const baseMps = Math.max(16, Math.min(45, sim.totalDist / 38));
      sim.dist += baseMps * sim.speed * dt;
      if (sim.dist >= sim.totalDist) {
        sim.dist = sim.totalDist;
        sim.paused = true;
      }
    }

    const pt = sampleRouteAt(sim.dist);
    if (pt) {
      sim.bearing = lerpAngle(sim.bearing, pt.bearing, Math.min(1, dt * 4.5));
      if (sim.marker) {
        sim.marker.setLngLat(pt.coord);
        const puck = sim.marker.getElement().querySelector(".sr-sim-puck");
        if (puck) {
          const relRot = sim.follow ? 0 : (sim.bearing - map.getBearing());
          puck.style.transform = "rotate(" + Math.round(relRot) + "deg)";
        }
      }
      if (sim.follow && !sim.paused) {
        map.jumpTo({
          center: pt.coord,
          bearing: sim.bearing,
          pitch: 72,
          zoom: Math.max(17.7, map.getZoom()),
        });
      }
    }

    syncSimUI();
    sim.rafId = requestAnimationFrame(stepWalkSimulation);
  }

  function startWalkSimulation() {
    const coords = getActiveRouteCoords();
    if (coords.length < 2) return;

    stopWalkSimulation(true);

    // Ensure 3D buildings are ON when starting 3D Walk
    if (!is3D) {
      is3D = true;
      syncHudUI();
      ensure3DBuildings();
    }

    const cumDist = [0];
    for (let i = 1; i < coords.length; i++) {
      cumDist.push(cumDist[i - 1] + haversineMeters(coords[i - 1], coords[i]));
    }
    const total = cumDist[cumDist.length - 1];
    if (total < 1) return;

    sim.coords = coords;
    sim.cumDist = cumDist;
    sim.totalDist = total;
    sim.dist = 0;
    sim.bearing = bearingDeg(coords[0], coords[Math.min(2, coords.length - 1)]);
    sim.active = true;
    sim.paused = false;
    sim.follow = true;
    sim.lastTs = 0;

    sim.marker = new window.maplibregl.Marker({ element: makeWalkerEl(), anchor: "center" })
      .setLngLat(coords[0])
      .addTo(map);

    syncSimUI();

    // Smooth cinematic swoop down to street-level 3D, then start walking loop
    map.flyTo({
      center: coords[0],
      zoom: 17.8,
      pitch: 72,
      bearing: sim.bearing,
      duration: 950,
    });

    setTimeout(() => {
      if (!sim.active) return;
      sim.lastTs = 0;
      sim.rafId = requestAnimationFrame(stepWalkSimulation);
    }, 980);
  }

  function stopWalkSimulation(silent) {
    if (sim.rafId) {
      cancelAnimationFrame(sim.rafId);
      sim.rafId = null;
    }
    if (sim.marker) {
      sim.marker.remove();
      sim.marker = null;
    }
    const wasActive = sim.active;
    sim.active = false;
    sim.paused = false;
    sim.follow = true;
    syncSimUI();
    if (wasActive && !silent) {
      map.easeTo({ pitch: is3D ? DEFAULT_PITCH_3D : 0, zoom: Math.min(map.getZoom(), 15.8), duration: 600 });
    }
  }

  function toggleWalkPause() {
    if (!sim.active) return;
    if (sim.dist >= sim.totalDist) {
      sim.dist = 0;
      sim.paused = false;
    } else {
      sim.paused = !sim.paused;
    }
    sim.lastTs = 0;
    syncSimUI();
  }

  function cycleWalkSpeed() {
    sim.speed = sim.speed === 1 ? 2 : sim.speed === 2 ? 4 : 1;
    syncSimUI();
  }

  function refollowWalk() {
    if (!sim.active) return;
    sim.follow = true;
    const pt = sampleRouteAt(sim.dist);
    if (pt) {
      map.easeTo({ center: pt.coord, bearing: sim.bearing, pitch: 70, zoom: 17.6, duration: 450 });
    }
    syncSimUI();
  }

  // If user manually pans/rotates during simulation, let them inspect freely without fighting the camera
  map.on("dragstart", () => {
    if (sim.active && sim.follow) {
      sim.follow = false;
      syncSimUI();
    }
  });

  // --- 3D / 2D & Map / Satellite Controls ---
  function syncHudUI() {
    const btn3d = document.getElementById("map-btn-3d");
    const btn2d = document.getElementById("map-btn-2d");
    if (btn3d) { btn3d.classList.toggle("active", is3D); btn3d.setAttribute("aria-pressed", String(is3D)); }
    if (btn2d) { btn2d.classList.toggle("active", !is3D); btn2d.setAttribute("aria-pressed", String(!is3D)); }

    const btnMap = document.getElementById("map-btn-street");
    const btnSat = document.getElementById("map-btn-sat");
    const isSat = mapLayerType === "satellite";
    if (btnMap) { btnMap.classList.toggle("active", !isSat); btnMap.setAttribute("aria-pressed", String(!isSat)); }
    if (btnSat) { btnSat.classList.toggle("active", isSat); btnSat.setAttribute("aria-pressed", String(isSat)); }
  }

  function set3DMode(enabled) {
    is3D = !!enabled;
    syncHudUI();
    ensureTerrainAndSky();
    ensure3DBuildings();
    map.easeTo({
      pitch: is3D ? DEFAULT_PITCH_3D : 0,
      bearing: is3D ? (map.getBearing() === 0 ? DEFAULT_BEARING_3D : map.getBearing()) : 0,
      duration: 600,
    });
  }

  function toggle3D() {
    set3DMode(!is3D);
  }

  function setMapLayerType(type) {
    const next = type === "satellite" ? "satellite" : "map";
    if (next === mapLayerType) return;
    mapLayerType = next;
    syncHudUI();
    map.setStyle(activeStyleSpec());
    // Ensure inline Satellite style object hydrates immediately once ready
    setTimeout(hydrateAllLayers, 150);
  }

  function rotateView(deltaDeg) {
    const step = Number.isFinite(deltaDeg) ? deltaDeg : 45;
    map.easeTo({
      bearing: map.getBearing() + step,
      pitch: is3D ? Math.max(map.getPitch(), 45) : map.getPitch(),
      duration: 450,
    });
  }

  function resetNorth() {
    map.easeTo({ bearing: 0, duration: 450 });
  }

  function zoomIn() { map.zoomIn({ duration: 280 }); }
  function zoomOut() { map.zoomOut({ duration: 280 }); }

  function setTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    if (next === activeTheme) return;
    activeTheme = next;
    if (mapLayerType === "map") {
      map.setStyle(VECTOR_STYLES[activeTheme]);
      setTimeout(hydrateAllLayers, 150);
    }
  }

  function refreshSize() {
    setTimeout(() => map.resize(), 60);
  }

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => map.resize()).observe(mapContainer);
  }

  const bindBtn = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", fn);
  };
  bindBtn("map-btn-3d", () => set3DMode(true));
  bindBtn("map-btn-2d", () => set3DMode(false));
  bindBtn("map-btn-street", () => setMapLayerType("map"));
  bindBtn("map-btn-sat", () => setMapLayerType("satellite"));
  bindBtn("map-btn-rotate", () => rotateView(45));
  bindBtn("map-btn-north", () => resetNorth());
  bindBtn("map-btn-zoom-in", () => zoomIn());
  bindBtn("map-btn-zoom-out", () => zoomOut());
  bindBtn("map-btn-sim", () => (sim.active ? stopWalkSimulation() : startWalkSimulation()));
  bindBtn("sim-pause", toggleWalkPause);
  bindBtn("sim-speed", cycleWalkSpeed);
  bindBtn("sim-follow", refollowWalk);
  bindBtn("sim-stop", () => stopWalkSimulation());
  syncHudUI();
  syncSimUI();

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
    setMapLayerType,
    set3DMode,
    toggle3D,
    rotateView,
    resetNorth,
    zoomIn,
    zoomOut,
    startWalkSimulation,
    stopWalkSimulation,
    toggleWalkPause,
    categoryLabel,
  };
})();
