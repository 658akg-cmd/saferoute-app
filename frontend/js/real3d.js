/* real3d.js: Real Photorealistic 3D Route Simulation (CesiumJS + Google Photorealistic 3D Tiles)
 * - Lazy-loads CesiumJS only when the user taps "Real 3D" so normal map load stays fast
 * - Supports free Cesium ion token (Asset 2275207 = Google Photorealistic 3D Tiles, no credit card)
 *   OR direct Google Maps Platform API key (from Render env var /api/client-config or localStorage)
 * - Clamps the active SafeRoute path onto real 3D photogrammetry streets & glides camera smoothly
 */
(function () {
  const CESIUM_VERSION = "1.119";
  const CESIUM_JS_URL = `https://cesium.com/downloads/cesiumjs/releases/${CESIUM_VERSION}/Build/Cesium/Cesium.js`;
  const CESIUM_CSS_URL = `https://cesium.com/downloads/cesiumjs/releases/${CESIUM_VERSION}/Build/Cesium/Widgets/widgets.css`;
  const STORAGE_KEY_ION = "saferoute_cesium_ion_token";
  const STORAGE_KEY_GMAPS = "saferoute_google_3d_key";

  let cesiumLoadPromise = null;
  let serverConfigCache = null;
  let viewer = null;
  let rafId = null;

  const state = {
    open: false,
    paused: false,
    follow: true,
    viewMode: "street", // "street" | "drone"
    speed: 1,
    coords: [],
    cumDist: [],
    totalDist: 0,
    dist: 0,
    headingRad: 0,
    lastTs: 0,
    walkerEntity: null,
    routeColor: "#14b8a6",
  };

  function loadCesiumAssets() {
    if (window.Cesium) return Promise.resolve(window.Cesium);
    if (cesiumLoadPromise) return cesiumLoadPromise;

    cesiumLoadPromise = new Promise((resolve, reject) => {
      if (!document.getElementById("cesium-widgets-css")) {
        const link = document.createElement("link");
        link.id = "cesium-widgets-css";
        link.rel = "stylesheet";
        link.href = CESIUM_CSS_URL;
        document.head.appendChild(link);
      }
      const script = document.createElement("script");
      script.src = CESIUM_JS_URL;
      script.async = true;
      script.onload = () => {
        if (window.Cesium) resolve(window.Cesium);
        else reject(new Error("CesiumJS loaded but global Cesium object missing."));
      };
      script.onerror = () => {
        cesiumLoadPromise = null;
        reject(new Error("Could not load CesiumJS CDN. Check internet connection."));
      };
      document.head.appendChild(script);
    });
    return cesiumLoadPromise;
  }

  async function fetchServerConfig() {
    if (serverConfigCache) return serverConfigCache;
    try {
      const res = await fetch("/api/client-config");
      if (res.ok) {
        const json = await res.json();
        serverConfigCache = (json && json.data) || {};
        return serverConfigCache;
      }
    } catch (_) {}
    serverConfigCache = {};
    return serverConfigCache;
  }

  async function resolveCredentials() {
    const srv = await fetchServerConfig();
    const googleMapsApiKey = (srv.googleMapsApiKey || localStorage.getItem(STORAGE_KEY_GMAPS) || "").trim();
    const cesiumIonToken = (srv.cesiumIonToken || localStorage.getItem(STORAGE_KEY_ION) || "").trim();
    return { googleMapsApiKey, cesiumIonToken };
  }

  function haversineMeters(a, b) {
    const R = 6371000;
    const dLat = ((b[1] - a[1]) * Math.PI) / 180;
    const dLon = ((b[0] - a[0]) * Math.PI) / 180;
    const lat1 = (a[1] * Math.PI) / 180;
    const lat2 = (b[1] * Math.PI) / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  function bearingRad(a, b) {
    const lon1 = (a[0] * Math.PI) / 180;
    const lat1 = (a[1] * Math.PI) / 180;
    const lon2 = (b[0] * Math.PI) / 180;
    const lat2 = (b[1] * Math.PI) / 180;
    const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
    return (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2);
  }

  function lerpAngleRad(curr, target, alpha) {
    let diff = target - curr;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return (curr + diff * alpha + Math.PI * 2) % (Math.PI * 2);
  }

  function sampleRouteAt(distMeters) {
    const c = state.coords;
    const cd = state.cumDist;
    if (!c.length) return null;
    if (distMeters <= 0) {
      return { coord: c[0], heading: c.length > 1 ? bearingRad(c[0], c[1]) : 0 };
    }
    if (distMeters >= state.totalDist) {
      const n = c.length;
      return { coord: c[n - 1], heading: n > 1 ? bearingRad(c[n - 2], c[n - 1]) : 0 };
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
    // Look 30m ahead for natural corner turning
    const lookDist = Math.min(state.totalDist, distMeters + 30);
    let li = hi;
    while (li < cd.length - 1 && cd[li] < lookDist) li++;
    return { coord: [lon, lat], heading: bearingRad([lon, lat], c[li]) };
  }

  function setStatus(msg) {
    const el = document.getElementById("real3d-status");
    if (el) el.textContent = msg || "";
  }

  function syncControls() {
    const pctEl = document.getElementById("real3d-progress");
    if (pctEl && state.totalDist > 0) {
      pctEl.textContent = Math.min(100, Math.round((state.dist / state.totalDist) * 100)) + "%";
    }
    const pauseBtn = document.getElementById("real3d-pause");
    if (pauseBtn) pauseBtn.textContent = state.paused ? "▶ Play" : "⏸ Pause";
    const speedBtn = document.getElementById("real3d-speed");
    if (speedBtn) speedBtn.textContent = state.speed + "x";
    const modeBtn = document.getElementById("real3d-viewmode");
    if (modeBtn) modeBtn.textContent = state.viewMode === "street" ? "Street View" : "Drone View";
    const followBtn = document.getElementById("real3d-follow");
    if (followBtn) followBtn.classList.toggle("active", state.follow);
  }

  function destroyViewer() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (viewer && !viewer.isDestroyed()) {
      try {
        viewer.destroy();
      } catch (_) {}
    }
    viewer = null;
    state.walkerEntity = null;
  }

  function closeModal() {
    state.open = false;
    destroyViewer();
    const modal = document.getElementById("real3d-modal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("real3d-open");
  }

  function showSetupCard(show, errorMsg) {
    const setup = document.getElementById("real3d-setup");
    const controls = document.getElementById("real3d-controls");
    const errEl = document.getElementById("real3d-setup-error");
    if (setup) setup.hidden = !show;
    if (controls) controls.hidden = show;
    if (errEl) {
      errEl.textContent = errorMsg || "";
      errEl.hidden = !errorMsg;
    }
  }

  function stepSimulation(ts) {
    if (!state.open || !viewer || viewer.isDestroyed()) return;
    if (!state.lastTs) state.lastTs = ts;
    const dt = Math.min(0.1, (ts - state.lastTs) / 1000);
    state.lastTs = ts;

    if (!state.paused) {
      const baseMps = Math.max(14, Math.min(38, state.totalDist / 42));
      state.dist += baseMps * state.speed * dt;
      if (state.dist >= state.totalDist) {
        state.dist = state.totalDist;
        state.paused = true;
      }
    }

    const pt = sampleRouteAt(state.dist);
    if (pt) {
      const Cesium = window.Cesium;
      state.headingRad = lerpAngleRad(state.headingRad, pt.heading, Math.min(1, dt * 4));
      const carto = Cesium.Cartographic.fromDegrees(pt.coord[0], pt.coord[1]);
      let groundH = 0;
      try {
        const sampled = viewer.scene.sampleHeight(carto);
        if (Number.isFinite(sampled)) groundH = sampled;
      } catch (_) {}

      const targetPos = Cesium.Cartesian3.fromDegrees(pt.coord[0], pt.coord[1], groundH + 2.5);
      if (state.walkerEntity) {
        state.walkerEntity.position = targetPos;
      }

      if (state.follow) {
        const range = state.viewMode === "street" ? 42 : 145;
        const pitch = state.viewMode === "street" ? Cesium.Math.toRadians(-18) : Cesium.Math.toRadians(-34);
        viewer.camera.lookAt(
          targetPos,
          new Cesium.HeadingPitchRange(state.headingRad, pitch, range)
        );
      }
    }

    syncControls();
    rafId = requestAnimationFrame(stepSimulation);
  }

  async function launchPhotorealisticViewer(snapshot, creds) {
    showSetupCard(false);
    setStatus("Loading Real 3D World Engine...");

    const Cesium = await loadCesiumAssets();
    destroyViewer();

    const container = document.getElementById("real3d-canvas");
    if (!container) return;
    container.innerHTML = "";

    if (creds.cesiumIonToken) {
      Cesium.Ion.defaultAccessToken = creds.cesiumIonToken;
    }
    if (creds.googleMapsApiKey) {
      Cesium.GoogleMaps.defaultApiKey = creds.googleMapsApiKey;
    }

    viewer = new Cesium.Viewer(container, {
      globe: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      baseLayerPicker: false,
      navigationHelpButton: false,
      animation: false,
      timeline: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      skyAtmosphere: new Cesium.SkyAtmosphere(),
      requestRenderMode: false,
    });

    viewer.scene.highDynamicRange = false;

    setStatus("Streaming Google Photorealistic 3D Tiles...");
    let tileset = null;
    try {
      if (creds.googleMapsApiKey) {
        tileset = await Cesium.createGooglePhotorealistic3DTileset();
      } else if (creds.cesiumIonToken) {
        tileset = await Cesium.Cesium3DTileset.fromIonAssetId(2275207);
      }
      if (tileset) {
        viewer.scene.primitives.add(tileset);
      }
    } catch (err) {
      console.warn("Photorealistic 3D Tiles error:", err);
      destroyViewer();
      showSetupCard(
        true,
        "Token accepted failed (" + (err && err.message ? err.message : "401/403") + "). Make sure your Cesium ion token is valid and 'Google Photorealistic 3D Tiles' is added in Cesium ion Asset Depot."
      );
      return;
    }

    // Prepare route geometry
    const coords = snapshot.coords || [];
    const cumDist = [0];
    for (let i = 1; i < coords.length; i++) {
      cumDist.push(cumDist[i - 1] + haversineMeters(coords[i - 1], coords[i]));
    }
    state.coords = coords;
    state.cumDist = cumDist;
    state.totalDist = cumDist[cumDist.length - 1] || 1;
    state.dist = 0;
    state.paused = false;
    state.follow = true;
    state.lastTs = 0;
    state.routeColor = snapshot.color || "#14b8a6";
    state.headingRad = coords.length > 1 ? bearingRad(coords[0], coords[Math.min(2, coords.length - 1)]) : 0;

    // Plot glowing route clamped directly onto the real 3D photogrammetry streets!
    const flatDegrees = [];
    coords.forEach(([lon, lat]) => flatDegrees.push(lon, lat));
    const routeCssColor = Cesium.Color.fromCssColorString(state.routeColor);

    viewer.entities.add({
      polyline: {
        positions: Cesium.Cartesian3.fromDegreesArray(flatDegrees),
        width: 10,
        clampToGround: true,
        classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.25,
          color: routeCssColor,
        }),
      },
    });

    // Start (A) & Destination (B) markers clamped on 3D mesh
    const startPt = coords[0];
    const endPt = coords[coords.length - 1];
    viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(startPt[0], startPt[1], 12),
      point: {
        pixelSize: 16,
        color: Cesium.Color.fromCssColorString("#16a34a"),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 3,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: "START",
        font: "bold 12px sans-serif",
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(0, -20),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
    viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(endPt[0], endPt[1], 12),
      point: {
        pixelSize: 16,
        color: Cesium.Color.fromCssColorString("#dc2626"),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 3,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: "DESTINATION",
        font: "bold 12px sans-serif",
        fillColor: Cesium.Color.WHITE,
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(0, -20),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // Animated 3D walker beacon
    state.walkerEntity = viewer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(startPt[0], startPt[1], 5),
      point: {
        pixelSize: 18,
        color: Cesium.Color.fromCssColorString("#06b6d4"),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 3.5,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // Release camera lock automatically when user grabs the 3D globe to orbit freely
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    const releaseFollow = () => {
      if (state.follow) {
        state.follow = false;
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
        syncControls();
      }
    };
    handler.setInputAction(releaseFollow, Cesium.ScreenSpaceEventType.LEFT_DOWN);
    handler.setInputAction(releaseFollow, Cesium.ScreenSpaceEventType.RIGHT_DOWN);

    // Position camera at route start & begin smooth 3D walk-through
    const initPos = Cesium.Cartesian3.fromDegrees(startPt[0], startPt[1], 25);
    viewer.camera.lookAt(
      initPos,
      new Cesium.HeadingPitchRange(state.headingRad, Cesium.Math.toRadians(-20), 65)
    );

    setStatus("Real Google Photorealistic 3D Active");
    syncControls();
    rafId = requestAnimationFrame(stepSimulation);
  }

  async function openReal3D() {
    const snapshot = window.SafeRouteMap && typeof window.SafeRouteMap.getActiveRouteSnapshot === "function"
      ? window.SafeRouteMap.getActiveRouteSnapshot()
      : null;
    if (!snapshot || !snapshot.coords || snapshot.coords.length < 2) {
      alert("Search a route first to launch Real 3D Simulation.");
      return;
    }

    if (window.SafeRouteMap && typeof window.SafeRouteMap.stopWalkSimulation === "function") {
      window.SafeRouteMap.stopWalkSimulation(true);
    }

    const modal = document.getElementById("real3d-modal");
    if (!modal) return;
    modal.hidden = false;
    state.open = true;
    document.body.classList.add("real3d-open");

    const titleEl = document.getElementById("real3d-route-title");
    if (titleEl) {
      titleEl.textContent = snapshot.badge ? `Real 3D · ${snapshot.badge}` : "Real 3D Walk Simulation";
    }

    const creds = await resolveCredentials();
    if (!creds.cesiumIonToken && !creds.googleMapsApiKey) {
      showSetupCard(true, "");
      setStatus("1-time free token required");
      return;
    }

    await launchPhotorealisticViewer(snapshot, creds);
  }

  function bindEvents() {
    const on = (id, ev, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener(ev, fn);
    };

    on("map-btn-real3d", "click", openReal3D);
    on("real3d-close", "click", closeModal);
    on("real3d-pause", "click", () => {
      if (state.dist >= state.totalDist) {
        state.dist = 0;
        state.paused = false;
      } else {
        state.paused = !state.paused;
      }
      state.lastTs = 0;
      syncControls();
    });
    on("real3d-speed", "click", () => {
      state.speed = state.speed === 1 ? 2 : state.speed === 2 ? 4 : 1;
      syncControls();
    });
    on("real3d-viewmode", "click", () => {
      state.viewMode = state.viewMode === "street" ? "drone" : "street";
      syncControls();
    });
    on("real3d-follow", "click", () => {
      state.follow = !state.follow;
      if (!state.follow && viewer && !viewer.isDestroyed()) {
        viewer.camera.lookAtTransform(window.Cesium.Matrix4.IDENTITY);
      }
      syncControls();
    });
    on("real3d-change-key", "click", () => {
      destroyViewer();
      showSetupCard(true, "");
    });

    const form = document.getElementById("real3d-token-form");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = document.getElementById("real3d-token-input");
        const val = (input && input.value || "").trim();
        if (!val) return;
        // Auto-detect Google API key (starts with AIza) vs Cesium ion JWT token
        if (val.startsWith("AIza")) {
          localStorage.setItem(STORAGE_KEY_GMAPS, val);
          localStorage.removeItem(STORAGE_KEY_ION);
        } else {
          localStorage.setItem(STORAGE_KEY_ION, val);
          localStorage.removeItem(STORAGE_KEY_GMAPS);
        }
        const snapshot = window.SafeRouteMap && window.SafeRouteMap.getActiveRouteSnapshot();
        const creds = await resolveCredentials();
        if (snapshot && snapshot.coords && snapshot.coords.length >= 2) {
          await launchPhotorealisticViewer(snapshot, creds);
        }
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindEvents);
  } else {
    bindEvents();
  }

  window.SafeRouteReal3D = { open: openReal3D, close: closeModal };
})();
