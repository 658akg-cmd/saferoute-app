/* map3dLayers.js: 3D Extruded OpenFreeMap Buildings + AWS Terrarium DEM Terrain + Atmospheric Sky */
(function () {
  function create({ map, canMutateStyle, getMapLayerType, getActiveTheme, getIs3D }) {
    const getLayerType = () => getMapLayerType();
    const getTheme = () => getActiveTheme();
    const is3DEnabled = () => getIs3D();
  // --- 2. Real 3D Extruded Buildings on Vector (Light/Dark) AND Satellite Hybrid ---
  function ensure3DBuildings() {
    if (!canMutateStyle()) return;
    try {
      const style = map.getStyle();
      if (!style || !style.sources) return;

      const isSat = getLayerType() === "satellite";
      const isDark = getTheme() === "dark";

      // Hide any faint built-in extrusion so our crisp volumetric sr-3d-buildings layer stays consistent
      (style.layers || []).forEach((l) => {
        if (l.type === "fill-extrusion" && l.id !== "sr-3d-buildings") {
          try { map.setLayoutProperty(l.id, "visibility", "none"); } catch (_) {}
        }
      });

      if (map.getLayer("sr-3d-buildings")) {
        map.setLayoutProperty("sr-3d-buildings", "visibility", is3DEnabled() ? "visible" : "none");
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
          layout: { visibility: is3DEnabled() ? "visible" : "none" },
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


  // --- 2b. Real 3D Terrain Elevation (AWS Terrarium DEM) + Atmospheric Sky Dome ---
  function ensureTerrainAndSky() {
    if (!canMutateStyle()) return;
    try {
      const isSat = getLayerType() === "satellite";
      const isDark = getTheme() === "dark";

      // Ensure DEM source exists on Vector styles too when 3D is active
      if (is3DEnabled() && !map.getSource("sr-terrain-dem")) {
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
        if (is3DEnabled() && map.getSource("sr-terrain-dem")) {
          map.setTerrain({ source: "sr-terrain-dem", exaggeration: 1.25 });
        } else {
          map.setTerrain(null);
        }
      }

      if (typeof map.setSky === "function") {
        if (is3DEnabled()) {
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


    return { ensure3DBuildings, ensureTerrainAndSky };
  }

  window.SafeRouteMap3D = { create };
})();
