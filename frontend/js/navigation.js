/* navigation.js: Offline Turn-by-Turn Directions Chart & Live GPS Path Tracking */
(function () {
  const $ = (id) => document.getElementById(id);

  function create({ state, formatDistance, formatMins }) {
  // --- Offline Turn-by-Turn Directions Chart & Google Maps-Style Live Path Tracking ---
  function haversineM(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function dirArrowSymbol(type) {
    if (type === "right") return "↱";
    if (type === "left") return "↰";
    if (type === "uturn") return "↩";
    if (type === "arrive") return "★";
    if (type === "depart") return "▶";
    return "↑";
  }

  function renderDirectionsChart(alt) {
    const panel = $("directions-panel");
    const list = $("directions-list");
    if (!panel || !list) return;
    list.replaceChildren();

    const steps = alt && Array.isArray(alt.steps) ? alt.steps : [];
    if (!steps.length) {
      panel.hidden = true;
      return;
    }

    steps.forEach((step, idx) => {
      const li = document.createElement("li");
      li.className = "dir-step";
      li.dataset.stepIndex = String(idx);

      const arrow = document.createElement("span");
      arrow.className = "dir-arrow";
      arrow.textContent = dirArrowSymbol(step.directionType);

      const body = document.createElement("div");
      body.className = "dir-body";

      const instr = document.createElement("div");
      instr.className = "dir-instr";
      instr.textContent = (idx + 1) + ". " + (step.instruction || "Continue walking");

      const meta = document.createElement("div");
      meta.className = "dir-meta";
      const distTxt = step.distanceMeters > 0 ? formatDistance(step.distanceMeters) : "";
      const timeTxt = step.durationSeconds > 0 ? formatMins(step.durationSeconds) : "";
      meta.textContent = [distTxt, timeTxt].filter(Boolean).join(" · ") || "Destination";

      body.append(instr, meta);

      if (step.landmark) {
        const lm = document.createElement("span");
        lm.className = "dir-landmark";
        lm.textContent = "Landmark: " + step.landmark;
        body.appendChild(lm);
      }

      li.append(arrow, body);
      if (Number.isFinite(step.lat) && Number.isFinite(step.lon)) {
        li.title = "Tap to focus this turn on map";
        li.addEventListener("click", () => {
          if (SafeRouteMap && typeof SafeRouteMap.focusPoint === "function") {
            SafeRouteMap.focusPoint(step.lat, step.lon);
          }
        });
      }
      list.appendChild(li);
    });

    panel.hidden = false;
  }

  function updateLiveNavigation(userLat, userLon) {
    const banner = $("live-nav-banner");
    const stateEl = $("live-nav-state");
    const remEl = $("live-nav-remaining");
    const instrEl = $("live-nav-instruction");
    const lmEl = $("live-nav-landmark");
    if (!banner || !state.alternatives.length) return;

    const alt = state.alternatives[state.selectedIndex];
    if (!alt || !alt.geometry || !Array.isArray(alt.geometry.coordinates)) {
      banner.hidden = true;
      return;
    }

    // Check distance to nearest point on the planned walking path
    let minRouteDist = Infinity;
    alt.geometry.coordinates.forEach(([lon, lat]) => {
      const d = haversineM(userLat, userLon, lat, lon);
      if (d < minRouteDist) minRouteDist = d;
    });

    const isOffRoute = minRouteDist > 55;
    banner.classList.toggle("off-route", isOffRoute);
    if (stateEl) {
      stateEl.textContent = isOffRoute
        ? "Off Route (" + Math.round(minRouteDist) + " m away)"
        : "On Route";
    }

    // Distance to final destination
    if (state.destination && remEl) {
      const destDist = haversineM(userLat, userLon, state.destination.lat, state.destination.lon);
      remEl.textContent = destDist < 25 ? "Arrived!" : formatDistance(Math.round(destDist)) + " left";
    }

    // Find closest upcoming step & highlight it in the Offline Directions Chart
    const steps = Array.isArray(alt.steps) ? alt.steps : [];
    let activeIdx = 0;
    let bestStepDist = Infinity;
    steps.forEach((s, i) => {
      if (Number.isFinite(s.lat) && Number.isFinite(s.lon)) {
        const d = haversineM(userLat, userLon, s.lat, s.lon);
        if (d < bestStepDist) {
          bestStepDist = d;
          activeIdx = i;
        }
      }
    });

    // If very close (<20m) to a step and there's a next step, preview the next turn
    if (bestStepDist < 20 && activeIdx + 1 < steps.length) {
      activeIdx += 1;
    }

    const activeStep = steps[activeIdx];
    if (activeStep && instrEl) {
      instrEl.textContent = dirArrowSymbol(activeStep.directionType) + " " + activeStep.instruction;
      if (lmEl) {
        lmEl.textContent = activeStep.landmark
          ? "Landmark: " + activeStep.landmark
          : (isOffRoute ? "Follow your blue dot back to the highlighted SafeRoute path." : "");
      }
    }

    document.querySelectorAll(".dir-step").forEach((el) => {
      el.classList.toggle("active-step", Number(el.dataset.stepIndex) === activeIdx);
    });

    banner.hidden = false;
  }

  const startWalkBtn = $("start-walk-btn");
  if (startWalkBtn) {
    startWalkBtn.addEventListener("click", () => {
      document.dispatchEvent(new CustomEvent("saferoute:start-live-tracking"));
    });
  }

  document.addEventListener("saferoute:location-update", (e) => {
    if (e.detail && Number.isFinite(e.detail.lat) && Number.isFinite(e.detail.lon)) {
      updateLiveNavigation(e.detail.lat, e.detail.lon);
    }
  });

  document.addEventListener("saferoute:tracking-stopped", () => {
    const banner = $("live-nav-banner");
    if (banner) banner.hidden = true;
    document.querySelectorAll(".dir-step.active-step").forEach((el) => el.classList.remove("active-step"));
  });


    return { renderDirectionsChart, updateLiveNavigation };
  }

  window.SafeRouteNavigation = { create };
})();
