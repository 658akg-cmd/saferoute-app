/* mapStyles.js: MapLibre vector/satellite styles, category palette, hubs & geometry helpers */
(function () {
  const VECTOR_STYLES = {
    light: "https://tiles.openfreemap.org/styles/liberty",
    dark: "https://tiles.openfreemap.org/styles/dark",
  };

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
      openfreemap: {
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
    safe: "#16a34a",
    moderate: "#f97316",
    risk: "#dc2626",
    limited: "#2563eb",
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
    { name: "RIMS Hospital, Raichur", lat: 16.23004, lon: 77.35685, color: "#16a34a" },
    { name: "Sadar Bazar Police Station, Raichur", lat: 16.20250, lon: 77.35583, color: "#2563eb" },
    { name: "Navodaya Hospital", lat: 16.1835, lon: 77.3720, color: "#16a34a" },
  ];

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

  window.SafeRouteMapStyles = {
    VECTOR_STYLES,
    SATELLITE_HYBRID_STYLE,
    CATEGORY,
    categoryLabel,
    ROUTE_COLORS,
    getRouteSafetyColor,
    RAICHUR_HUBS,
    emptyFC,
    escapeHtml,
    toLngLatCoords,
    makeCirclePolygon,
  };
})();
