/* mapSimulation.js: 3D Walk-Through Route Simulation controller for MapLibre GL JS */
(function () {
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

  function makeWalkerEl() {
    const el = document.createElement("div");
    el.className = "sr-sim-walker";
    el.innerHTML = '<div class="sr-sim-pulse"></div><div class="sr-sim-puck">▲</div>';
    return el;
  }

  function create({ map, getActiveRouteCoords, ensure3DEnabled, getDefaultPitch }) {
    const sim = {
      active: false,
      paused: false,
      follow: true,
      speed: 1,
      coords: [],
      cumDist: [],
      totalDist: 0,
      dist: 0,
      bearing: 0,
      lastTs: 0,
      rafId: null,
      marker: null,
    };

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
      const btnReal3d = document.getElementById("map-btn-real3d");
      if (btnReal3d) btnReal3d.hidden = !hasRoute;
      const bar = document.getElementById("sim-bar");
      if (bar) bar.hidden = !sim.active;
      const pctEl = document.getElementById("sim-progress");
      if (pctEl && sim.totalDist > 0) {
        pctEl.textContent = Math.min(100, Math.round((sim.dist / sim.totalDist) * 100)) + "%";
      }
      const pauseBtn = document.getElementById("sim-pause");
      if (pauseBtn) pauseBtn.textContent = sim.paused ? "▶" : "⏸";
      const speedBtn = document.getElementById("sim-speed");
      if (speedBtn) speedBtn.textContent = sim.speed + "x";
      const followBtn = document.getElementById("sim-follow");
      if (followBtn) followBtn.hidden = sim.follow;
    }

    function stepWalkSimulation(ts) {
      if (!sim.active) return;
      if (!sim.lastTs) sim.lastTs = ts;
      const dt = Math.min(0.1, (ts - sim.lastTs) / 1000);
      sim.lastTs = ts;

      if (!sim.paused) {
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
      if (typeof ensure3DEnabled === "function") ensure3DEnabled();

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
        const pitch = typeof getDefaultPitch === "function" ? getDefaultPitch() : 58;
        map.easeTo({ pitch, zoom: Math.min(map.getZoom(), 15.8), duration: 600 });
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

    map.on("dragstart", () => {
      if (sim.active && sim.follow) {
        sim.follow = false;
        syncSimUI();
      }
    });

    return {
      sim,
      syncSimUI,
      startWalkSimulation,
      stopWalkSimulation,
      toggleWalkPause,
      cycleWalkSpeed,
      refollowWalk,
    };
  }

  window.SafeRouteWalkSim = { create };
})();
