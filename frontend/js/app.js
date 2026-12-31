/* app.js: Dual desktop/mobile controller with full Offline Route Persistence, Saved Search History,
 * Safest vs Shortest comparison, alpha/beta preference slider, live weather & NLP news, and PWA install.
 */
(function () {
  const $ = (id) => document.getElementById(id);
  const Offline = window.SafeRouteOffline;
  const DEFAULT_COORDS = { lat: 16.19415, lon: 77.44011 };
  const state = {
    origin: null,
    destination: null,
    alternatives: [],
    selectedIndex: 0,
    safestIndex: 0,
    shortestIndex: 0,
    preferredIndex: 0,
    comparisonSummary: "",
    safetyMode: "night",
    safetyWeight: 0.7,
    boundaryVisible: false,
    boundaryFeature: null,
    showingSavedOffline: false,
  };
  const KEYS = ["origin", "destination"];

  // --- Mobile Bottom Tab Switching (ignored on Desktop >860px where all panels show) ---
  function setMobileTab(tab) {
    document.body.setAttribute("data-mobile-tab", tab);
    document.querySelectorAll("[data-m-tab-btn]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mTabBtn === tab);
    });
    const layoutEl = document.querySelector("main.layout");
    if (layoutEl) layoutEl.scrollTop = 0;
    const sideEl = document.querySelector("aside.side");
    if (sideEl) sideEl.scrollTop = 0;
    window.scrollTo(0, 0);
    if ((tab === "home" || tab === "report") && window.SafeRouteMap && window.SafeRouteMap.refreshSize) {
      setTimeout(() => window.SafeRouteMap.refreshSize(), 80);
    }
  }

  document.querySelectorAll("[data-m-tab-btn]").forEach((btn) => {
    btn.addEventListener("click", () => setMobileTab(btn.dataset.mTabBtn));
  });
  document.querySelectorAll("[data-m-jump]").forEach((btn) => {
    btn.addEventListener("click", () => setMobileTab(btn.dataset.mJump));
  });

  // --- Reports Tab Sub-View Switcher (See Reports | + Add Report) ---
  function setReportView(view) {
    const next = view === "add" ? "add" : "list";
    document.body.setAttribute("data-report-view", next);
    document.querySelectorAll(".report-subtabs [data-report-view-btn]").forEach((btn) => {
      const active = btn.dataset.reportViewBtn === next;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  }
  document.querySelectorAll("[data-report-view-btn]").forEach((btn) => {
    btn.addEventListener("click", () => setReportView(btn.dataset.reportViewBtn));
  });
  setReportView("list");

  // --- Profile Quick Actions (SOS & Menu Drawer) ---
  const profSos = $("profile-sos-btn");
  if (profSos) profSos.addEventListener("click", () => { if ($("sos-open-btn")) $("sos-open-btn").click(); });
  const profMenu = $("profile-menu-btn");
  if (profMenu) profMenu.addEventListener("click", () => { if ($("drawer-open-btn")) $("drawer-open-btn").click(); });

  // --- Online / Offline Status & Banner ---
  function updateNetworkUI(customMessage) {
    const online = Offline ? Offline.isOnline() : true;
    const pill = $("net-pill");
    const banner = $("offline-banner");
    const bannerText = $("offline-banner-text");

    if (pill) {
      pill.textContent = online ? "Online" : "Offline";
      pill.className = "net-pill " + (online ? "online" : "offline");
    }
    if (banner && bannerText) {
      if (!online || state.showingSavedOffline || customMessage) {
        bannerText.textContent =
          customMessage ||
          (!online
            ? "Offline Mode — Internet lost. Your saved route and recent searches remain available."
            : "Showing saved offline route.");
        banner.hidden = false;
      } else {
        banner.hidden = true;
      }
    }
  }

  window.addEventListener("offline", () => updateNetworkUI());
  window.addEventListener("online", () => {
    state.showingSavedOffline = false;
    updateNetworkUI();
  });

  // --- PWA Install App Button (Top Header right next to Light/Dark mode; hidden permanently once installed) ---
  function hideInstallUI() {
    const btn = $("install-app-btn");
    if (btn) btn.hidden = true;
  }

  function showInstallUI() {
    const btn = $("install-app-btn");
    if (!btn) return;
    if (Offline && typeof Offline.isInstalled === "function" && Offline.isInstalled()) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
  }

  if (Offline && typeof Offline.isInstalled === "function" && Offline.isInstalled()) {
    hideInstallUI();
  } else if (Offline && Offline.canInstall()) {
    showInstallUI();
  }

  document.addEventListener("saferoute:install-available", showInstallUI);
  document.addEventListener("saferoute:app-installed", hideInstallUI);

  const installBtn = $("install-app-btn");
  if (installBtn) {
    installBtn.addEventListener("click", async () => {
      if (Offline && Offline.canInstall()) {
        const accepted = await Offline.triggerInstall();
        if (accepted) {
          hideInstallUI();
          setStatus("SafeRoute installed on your device!");
        }
      }
    });
  }

  // --- Dark / Light Theme ---
  function getTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function applyTheme(theme, persist) {
    const isDark = theme === "dark";
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    if (window.SafeRouteMap && typeof window.SafeRouteMap.setTheme === "function") {
      window.SafeRouteMap.setTheme(isDark ? "dark" : "light");
    }
    const btn = $("theme-toggle");
    if (btn) {
      btn.textContent = isDark ? "Light mode" : "Dark mode";
      btn.setAttribute("aria-pressed", String(isDark));
    }
    if (persist) {
      try { localStorage.setItem("saferoute_theme", isDark ? "dark" : "light"); } catch (_) {}
    }
  }

  const themeBtn = $("theme-toggle");
  if (themeBtn) {
    applyTheme(getTheme(), false);
    themeBtn.addEventListener("click", () => applyTheme(getTheme() === "dark" ? "light" : "dark", true));
  }
  const profThemeBtn = $("profile-theme-btn");
  if (profThemeBtn) {
    profThemeBtn.addEventListener("click", () => applyTheme(getTheme() === "dark" ? "light" : "dark", true));
  }

  // --- Pilot Boundary Polygon Toggle ---
  async function toggleBoundary() {
    state.boundaryVisible = !state.boundaryVisible;
    const btn = $("boundary-toggle");
    if (btn) {
      btn.classList.toggle("active", state.boundaryVisible);
      btn.setAttribute("aria-pressed", String(state.boundaryVisible));
    }
    if (state.boundaryVisible && !state.boundaryFeature) {
      try {
        state.boundaryFeature = await SafeRouteAPI.getPilotBoundary();
      } catch (_) {
        state.boundaryVisible = false;
        if (btn) btn.classList.remove("active");
        return;
      }
    }
    SafeRouteMap.setPilotBoundary(state.boundaryFeature, state.boundaryVisible);
  }

  if ($("boundary-toggle")) $("boundary-toggle").addEventListener("click", toggleBoundary);
  if ($("profile-boundary-btn")) $("profile-boundary-btn").addEventListener("click", toggleBoundary);

  // --- Helpers ---
  function setStatus(text, isError) {
    const el = $("status");
    el.textContent = text || "";
    el.className = isError ? "error" : "";
  }
  const shortName = (name) => name.split(",").slice(0, 2).join(",").trim();
  const areaToken = (name) => (name ? name.split(",")[0].trim() : "");
  const updateFindBtn = () => { $("find-btn").disabled = !(state.origin && state.destination); };
  const formatDistance = (m) => (m < 1000 ? m + " m" : (m / 1000).toFixed(1) + " km");
  const formatMins = (s) => Math.max(1, Math.round(s / 60)) + " min";

  function syncModeButtons() {
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      const isActive = btn.dataset.mode === state.safetyMode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
    const pill = $("compare-mode-pill");
    if (pill) pill.textContent = state.safetyMode === "day" ? "Day Mode" : "Night Mode";
  }

  function syncWeightReadout() {
    const beta = state.safetyWeight;
    const alpha = Math.round((1 - beta) * 100) / 100;
    const el = $("weight-readout");
    if (el) el.textContent = "α=" + alpha.toFixed(2) + " · β=" + beta.toFixed(2);
  }

  function detectRouteCity(saved) {
    if (saved && saved.city) return saved.city;
    const lat = Number(saved && saved.origin && saved.origin.lat);
    if (Number.isFinite(lat)) return lat >= 14.5 ? "raichur" : "bengaluru";
    return "raichur";
  }

  // --- Saved / Recent Offline Routes UI (Strictly isolated per city) ---
  function renderSavedRoutes() {
    const allList = Offline ? Offline.getRecentRoutes() : [];
    const list = allList.filter((s) => detectRouteCity(s) === activeCity);
    const panel = $("recent-routes-panel");
    const containers = [$("recent-routes-list"), $("profile-saved-list")].filter(Boolean);

    if (panel) panel.hidden = list.length === 0;

    containers.forEach((container) => {
      container.replaceChildren();
      if (list.length === 0) {
        const p = document.createElement("p");
        p.className = "note";
        p.textContent = "Search any route to save it automatically for offline use.";
        container.appendChild(p);
        return;
      }

      list.forEach((saved) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "recent-chip";

        const label = document.createElement("span");
        label.textContent = saved.origin.name + " → " + saved.destination.name;

        const best = saved.alternatives[saved.safestIndex] || saved.alternatives[0];
        const meta = document.createElement("small");
        meta.textContent = best
          ? formatDistance(best.distanceMeters) + " · " + best.combinedScore + "/100"
          : "Saved";

        btn.append(label, meta);
        btn.addEventListener("click", () => {
          restoreSession(saved, true);
          setMobileTab("home");
        });
        container.appendChild(btn);
      });
    });
  }

  function restoreSession(saved, fromUserClick) {
    if (!saved || !saved.origin || !saved.destination || !Array.isArray(saved.alternatives) || !saved.alternatives.length) {
      return false;
    }
    state.origin = saved.origin;
    state.destination = saved.destination;
    state.alternatives = saved.alternatives;
    state.safestIndex = Number.isInteger(saved.safestIndex) ? saved.safestIndex : 0;
    state.shortestIndex = Number.isInteger(saved.shortestIndex) ? saved.shortestIndex : 0;
    state.selectedIndex = Number.isInteger(saved.selectedIndex) ? saved.selectedIndex : state.safestIndex;
    state.comparisonSummary = saved.comparisonSummary || "";
    state.safetyMode = saved.safetyMode || "night";
    state.safetyWeight = saved.safetyWeight ?? 0.7;

    $("origin-input").value = state.origin.name;
    $("destination-input").value = state.destination.name;
    updateFindBtn();
    syncModeButtons();
    syncWeightReadout();

    selectRoute(state.selectedIndex, true);

    const online = Offline ? Offline.isOnline() : true;
    state.showingSavedOffline = !online;
    const when = saved.savedAt ? new Date(saved.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    if (!online) {
      updateNetworkUI("Offline Mode — Loaded saved route (" + state.origin.name + " → " + state.destination.name + ", saved " + when + ").");
      setStatus("Showing saved offline route.");
    } else if (fromUserClick) {
      updateNetworkUI();
      setStatus("Loaded saved route (" + state.alternatives.length + " options).");
    }
    return true;
  }

  async function searchPlace(key) {
    const input = $(key + "-input");
    const list = $(key + "-options");
    const query = input.value.trim();
    state[key] = null; updateFindBtn();
    list.hidden = true; list.replaceChildren();
    if (!query) return setStatus("Type a place name first.", true);
    setStatus("Searching for places...");
    try {
      const data = await SafeRouteAPI.geocode(query, activeCity);
      data.results.forEach((place) => {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = place.displayName;
        btn.addEventListener("click", () => choosePlace(key, place));
        li.appendChild(btn); list.appendChild(li);
      });
      list.hidden = false;
      setStatus("Pick the correct place from the list.");
    } catch (err) {
      setStatus(err.message + " You can still open any saved route below.", true);
    }
  }

  function choosePlace(key, place) {
    state[key] = { lat: place.lat, lon: place.lon, name: shortName(place.displayName) };
    $(key + "-input").value = state[key].name;
    $(key + "-options").hidden = true;
    updateFindBtn();
    setStatus(state.origin && state.destination ? "Ready. Press Find Safest & Shortest Routes." : "Now choose the other place.");
  }

  // Location tracking (location.js): "Use my location" sets the starting point.
  document.addEventListener("saferoute:use-as-origin", (e) => {
    const { lat, lon } = e.detail;
    state.origin = { lat, lon, name: "My current location", isCurrent: true };
    $("origin-input").value = state.origin.name;
    $("origin-options").hidden = true;
    updateFindBtn();
    loadWeather(lat, lon);
    setStatus(
      state.destination
        ? "Ready. Press Find Safest & Shortest Routes."
        : "Start set to your current location. Now enter your destination."
    );
  });

  // --- Quick-Pick Bar & Comparison Table ---
  function renderQuickPicks() {
    const wrap = $("quick-picks");
    const safest = state.alternatives[state.safestIndex];
    const shortest = state.alternatives[state.shortestIndex];
    if (!safest || !shortest || state.alternatives.length < 2) {
      wrap.hidden = true;
      return;
    }

    $("qp-safest-main").textContent = "Route " + safest.routeNumber + " · " + safest.combinedScore + "/100";
    $("qp-safest-sub").textContent = formatDistance(safest.distanceMeters) + " · " + formatMins(safest.durationSeconds);

    $("qp-shortest-main").textContent = "Route " + shortest.routeNumber + " · " + formatDistance(shortest.distanceMeters);
    $("qp-shortest-sub").textContent = formatMins(shortest.durationSeconds) + " · Score " + shortest.combinedScore + "/100";

    $("pick-safest-btn").classList.toggle("active", state.selectedIndex === state.safestIndex);
    $("pick-shortest-btn").classList.toggle("active", state.selectedIndex === state.shortestIndex);
    wrap.hidden = false;
  }

  function renderComparisonTable() {
    const wrap = $("comparison-table-wrap");
    const thead = $("comparison-table-head");
    const tbody = $("comparison-table-body");
    if (!wrap || state.alternatives.length < 2) {
      if (wrap) wrap.hidden = true;
      return;
    }

    thead.replaceChildren();
    tbody.replaceChildren();

    const headRow = document.createElement("tr");
    const th0 = document.createElement("th");
    th0.textContent = "Metric";
    headRow.appendChild(th0);
    state.alternatives.forEach((a) => {
      const th = document.createElement("th");
      th.textContent = "R" + a.routeNumber + (a.isRecommended ? " ★" : "");
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);

    const rows = [
      { label: "Distance", fn: (a) => formatDistance(a.distanceMeters) },
      { label: "ETA", fn: (a) => formatMins(a.durationSeconds) },
      { label: "Safety", fn: (a) => a.combinedScore + "/100" },
      { label: "Cost (αT+βS)", fn: (a) => a.multiObjectiveCost !== undefined ? a.multiObjectiveCost.toFixed(2) : "—" },
      { label: "Concerns", fn: (a) => String((a.featureCounts.totalHazards || 0) + ((a.safety && a.safety.availableData) ? (a.safety.reportCount || 0) : 0)) },
      { label: "Coverage", fn: (a) => (a.dataCoverageLabel || "Partial") + " (" + (a.featureCounts.coveragePct || 0) + "%)" },
    ];

    rows.forEach((row) => {
      const tr = document.createElement("tr");
      const td0 = document.createElement("td");
      td0.textContent = row.label;
      tr.appendChild(td0);
      state.alternatives.forEach((a) => {
        const td = document.createElement("td");
        td.textContent = row.fn(a);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });

    wrap.hidden = false;
  }

  function renderComparisonCards() {
    const section = $("route-comparison");
    const cardsWrap = $("route-cards");
    if (!state.alternatives.length) {
      section.hidden = true;
      return;
    }

    const n = state.alternatives.length;
    $("comparison-heading").textContent = n + (n === 1 ? " Route Found" : " Routes Found");
    $("comparison-summary").textContent = state.comparisonSummary;
    renderQuickPicks();
    renderComparisonTable();
    cardsWrap.replaceChildren();

    const allLimited = state.alternatives.every((a) => a.safetyTier === "limited" || a.limitedData || a.dataCoverageLabel === "Limited");
    const qpWrap = $("quick-picks");
    if (qpWrap && allLimited) qpWrap.hidden = true;
    if (allLimited) {
      $("comparison-summary").textContent =
        "Limited street-level safety data here — showing " + n + " available routes in blue so you can pick the one you prefer.";
    }

    function getTier(alt) {
      if (alt.hasHardConstraint || alt.safetyTier === "risk") return "risk";
      if (alt.safetyTier === "limited" || alt.limitedData || alt.dataCoverageLabel === "Limited") return "limited";
      if (alt.safetyTier === "safe") return "safe";
      if (alt.safetyTier === "moderate") return "moderate";
      const sc = Number(alt.combinedScore);
      if (!Number.isFinite(sc)) return "limited";
      if (sc >= 70) return "safe";
      if (sc >= 45) return "moderate";
      return "risk";
    }

    state.alternatives.forEach((alt, idx) => {
      const tier = getTier(alt);
      const card = document.createElement("button");
      card.type = "button";
      card.className = "route-card tier-" + tier + (idx === state.selectedIndex ? " selected" : "");
      card.setAttribute("aria-pressed", String(idx === state.selectedIndex));

      const top = document.createElement("div");
      top.className = "rc-top";
      const title = document.createElement("span");
      title.className = "rc-title";
      title.textContent = "Route " + alt.routeNumber;
      const badge = document.createElement("span");
      badge.className = "rc-badge tier-" + tier;
      badge.textContent = alt.badge;
      top.append(title, badge);

      const stats = document.createElement("div");
      stats.className = "rc-stats";
      const scoreSpan = document.createElement("span");
      scoreSpan.className = "rc-score";
      scoreSpan.textContent = tier === "limited" ? "Limited Data" : ("Safety: " + alt.combinedScore + "/100");
      const distSpan = document.createElement("span");
      distSpan.textContent = formatDistance(alt.distanceMeters);
      const timeSpan = document.createElement("span");
      timeSpan.textContent = formatMins(alt.durationSeconds) + (alt.extraMinutesVsFastest > 0 ? " (+" + alt.extraMinutesVsFastest + " min)" : "");
      stats.append(scoreSpan, distSpan, timeSpan);

      const fc = alt.featureCounts || {};
      const chips = document.createElement("div");
      chips.className = "rc-chips";
      [
        { text: "Police: " + (fc.policeStations || 0), hazard: false },
        { text: "Hospitals: " + (fc.hospitals || 0), hazard: false },
        { text: "Clinics: " + (fc.clinics || 0), hazard: false },
        { text: "Lights: " + (fc.streetlights || 0), hazard: false },
        { text: "Hazards: " + (fc.totalHazards || 0), hazard: (fc.totalHazards || 0) > 0 },
        { text: "Coverage: " + (fc.coveragePct || 0) + "%", hazard: (fc.coveragePct || 0) < 50 },
      ].forEach((c) => {
        const span = document.createElement("span");
        span.className = "rc-chip" + (c.hazard ? " hazard" : "");
        span.textContent = c.text;
        chips.appendChild(span);
      });

      card.append(top, stats, chips);

      if (Array.isArray(alt.strengths) && alt.strengths.length) {
        const ul = document.createElement("ul");
        ul.className = "rc-list pros";
        alt.strengths.slice(0, 2).forEach((s) => {
          const li = document.createElement("li");
          li.textContent = s;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      if (Array.isArray(alt.risks) && alt.risks.length) {
        const ul = document.createElement("ul");
        ul.className = "rc-list cons";
        alt.risks.slice(0, 2).forEach((r) => {
          const li = document.createElement("li");
          li.textContent = r;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      if (alt.whyNotRecommended) {
        const why = document.createElement("p");
        why.className = "rc-why-not";
        why.textContent = alt.whyNotRecommended;
        card.appendChild(why);
      }

      card.addEventListener("click", () => selectRoute(idx, false));
      cardsWrap.appendChild(card);
    });

    section.hidden = false;
  }

  function renderSelectedRouteDetails(alt) {
    const tier = (alt.hasHardConstraint || alt.safetyTier === "risk") ? "risk"
      : (alt.safetyTier === "limited" || alt.limitedData || alt.dataCoverageLabel === "Limited") ? "limited"
      : (alt.safetyTier === "safe" || Number(alt.combinedScore) >= 70) ? "safe"
      : (Number(alt.combinedScore) >= 45 ? "moderate" : "risk");
    const badgePill = $("route-badge-pill");
    if (badgePill) {
      badgePill.textContent = alt.badge;
      badgePill.className = "rc-badge tier-" + tier;
    }
    const scorePill = $("route-score-pill");
    if (scorePill) {
      scorePill.textContent = tier === "limited" ? "Blue · Limited Data" : ("Safety " + alt.combinedScore + "/100");
    }

    $("route-selected-title").textContent = "Route " + alt.routeNumber;
    $("route-names").textContent = state.origin.name + " → " + state.destination.name;
    $("route-distance").textContent = formatDistance(alt.distanceMeters);
    $("route-time").textContent = "about " + formatMins(alt.durationSeconds) + " walking";

    const alertEl = $("severe-segment-alert");
    if (alt.severeSegmentAlert) {
      alertEl.textContent =
        "Severe segment alert: " + alt.severeSegmentAlert.segmentId +
        " scored " + alt.severeSegmentAlert.score + "/100 (" + alt.severeSegmentAlert.classification +
        ") — do not rely on average score alone.";
      alertEl.hidden = false;
    } else {
      alertEl.hidden = true;
    }

    const discEl = $("safety-protocol-disclaimer");
    if (discEl) {
      const msg = state.safetyProtocolDisclaimer || (alt && alt.dataCoverageLabel === "Limited"
        ? "Limited local data along this area (shown in blue). Stick to main lit roads at night and report any hazards you spot."
        : "");
      discEl.textContent = msg;
      discEl.hidden = !msg;
    }
    $("route-info").hidden = false;
    renderDirectionsChart(alt);
    if (window.SafeRouteLocation && window.SafeRouteLocation.getLastFix()) { const fx = window.SafeRouteLocation.getLastFix(); updateLiveNavigation(fx.lat, fx.lon); }
    renderSafety(alt.safety);
    renderInfraSafety(alt.infra, alt.nearestFacilities);
  }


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

  function selectRoute(index, shouldFit) {
    if (!state.alternatives[index]) return;
    state.selectedIndex = index;
    const alt = state.alternatives[index];

    SafeRouteMap.drawAlternatives(
      state.alternatives,
      state.selectedIndex,
      state.origin,
      state.destination,
      (clickedIdx) => selectRoute(clickedIdx, false),
      shouldFit
    );

    renderComparisonCards();
    renderSelectedRouteDetails(alt);

    // Keep the user's selected route index persisted for offline survival
    if (Offline && state.origin && state.destination && state.alternatives.length) {
      Offline.saveActiveSession(state);
      renderSavedRoutes();
    }
  }

  function renderSafety(s) {
    const status = s && s.availableData !== false ? (s.status || "unavailable") : "unavailable";
    const count = s ? (s.reportCount ?? s.totalReports ?? 0) : 0;
    const titles = {
      reports_found: count + " community reports near this route",
      insufficient_data: "Not enough reports to describe this route",
      no_reports: "No community reports for this route",
      unavailable: "Safety information unavailable",
    };
    const panel = $("safety-info");
    panel.className = "state-" + (titles[status] ? status : "unavailable");
    $("safety-title").textContent = titles[status] || titles.unavailable;
    $("safety-body").textContent = (s && (s.summary || s.dataLimitations)) ||
      "Safety information could not be loaded for this route.";

    const list = $("safety-counts");
    list.replaceChildren();
    const counts = (s && (s.countsByCategory || s.categories)) || {};
    Object.entries(counts).filter(([, n]) => n > 0).forEach(([cat, n]) => {
      const li = document.createElement("li");
      li.textContent = SafeRouteMap.categoryLabel(cat) + ": " + n;
      list.appendChild(li);
    });
    $("safety-severity").textContent = s && s.severity
      ? "Average severity " + s.severity.average + " of 5, highest " + s.severity.max + "." : "";

    const v = s && s.verification;
    const verEl = $("safety-verification");
    if (verEl) {
      if (v && v.rawReportCount > 0) {
        const parts = [
          "Unique incidents: " + v.uniqueIncidentCount,
          "Duplicates merged: " + v.duplicateCount,
          "Avg freshness R(t): " + (v.avgFreshness !== null ? Math.round(v.avgFreshness * 100) + "%" : "n/a"),
        ];
        if (v.conflictCount > 0) parts.push("Conflicts flagged: " + v.conflictCount);
        verEl.textContent = "Verification engine — " + parts.join(" · ");
      } else {
        verEl.textContent = "";
      }
    }

    $("safety-note").textContent = (s && s.disclaimer) ||
      "This is not a safety rating. Having no reports does not mean a route is safe.";
    panel.hidden = false;
  }

  function renderInfraSafety(result, nearestFacilities) {
    const panel = $("infra-safety-info");
    if (!result || !result.ok || !result.overallAssessment) {
      panel.hidden = true;
      return;
    }
    const a = result.overallAssessment;
    const activeLabel = state.safetyMode === "day" ? "Day" : "Night";
    $("infra-safety-score").textContent =
      activeLabel + " Infra Score: " + a.activeScore + "/100 (" + a.activeClassification + ") — Night: " + a.nightScore + ", Day: " + a.dayScore;

    const facList = $("infra-facilities");
    facList.replaceChildren();
    (nearestFacilities || []).forEach((f) => {
      const li = document.createElement("li");
      li.textContent = f.name + " (" + f.category.replace(/_/g, " ") + ", " + f.distanceMeters + " m away)";
      facList.appendChild(li);
    });

    const list = $("infra-safety-advisories");
    list.replaceChildren();
    (result.routeAdvisories || []).slice(0, 4).forEach((adv) => {
      const li = document.createElement("li");
      li.textContent = typeof adv === "string" ? adv : (adv.message || adv.text || "");
      if (li.textContent) list.appendChild(li);
    });
    if (result.mapOverlayGeojson) {
      SafeRouteMap.renderSafetyOverlay(result.mapOverlayGeojson);
    }
    panel.hidden = false;
  }

  // --- Live Weather ---
  function renderWeather(w) {
    const panel = $("weather-info");
    if (!panel) return;
    panel.className = "drawer-card weather-panel level-" + (w.alertLevel || "normal");
    $("weather-badge").textContent = w.condition || "Live";
    $("weather-headline").textContent = w.headline || "";
    const parts = [];
    if (w.temperatureC !== null && w.temperatureC !== undefined) parts.push(w.temperatureC + "°C");
    if (w.precipitationMm !== undefined) parts.push("Rain: " + w.precipitationMm + " mm/h");
    if (w.next6hRainMm !== undefined) parts.push("Next 6h: " + w.next6hRainMm + " mm");
    if (w.windKmh !== undefined) parts.push("Wind: " + w.windKmh + " km/h");
    $("weather-metrics").textContent = parts.join(" · ");
    $("weather-advisory").textContent = w.advisory || "";
    $("weather-source").textContent = "Live data from " + (w.source || "Open-Meteo") + ".";
  }

  let lastWeatherCoords = null;

  async function fetchWeatherDirectFallback(lat, lon) {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=" +
      encodeURIComponent(lat) +
      "&longitude=" +
      encodeURIComponent(lon) +
      "&current=temperature_2m,precipitation,weather_code,wind_speed_10m&hourly=precipitation&forecast_days=1&timezone=auto";
    const resp = await fetch(url);
    if (!resp.ok) throw new Error("Direct Open-Meteo failed");
    const j = await resp.json();
    const cur = j.current || {};
    const code = Number(cur.weather_code || 0);
    const rain = Number(cur.precipitation || 0);
    const hourlyRain = (j.hourly && Array.isArray(j.hourly.precipitation)) ? j.hourly.precipitation.slice(0, 6) : [];
    const next6h = Math.round(hourlyRain.reduce((a, b) => a + Number(b || 0), 0) * 10) / 10;
    const isSevere = [65, 82, 95, 96, 99].includes(code) || rain >= 10 || next6h >= 30;
    const isRain = [51, 53, 55, 61, 63, 80, 81].includes(code) || rain >= 2 || next6h >= 10;
    const condMap = {
      0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
      45: "Fog", 48: "Dense fog", 51: "Light drizzle", 53: "Moderate drizzle",
      61: "Light rain", 63: "Moderate rain", 65: "Heavy rain",
      80: "Rain showers", 81: "Moderate showers", 82: "Heavy showers", 95: "Thunderstorm",
    };
    return {
      condition: condMap[code] || (isRain ? "Rain" : "Clear"),
      temperatureC: cur.temperature_2m !== undefined ? Math.round(Number(cur.temperature_2m) * 10) / 10 : null,
      precipitationMm: rain,
      next6hRainMm: next6h,
      windKmh: cur.wind_speed_10m !== undefined ? Math.round(Number(cur.wind_speed_10m)) : undefined,
      alertLevel: isSevere ? "high" : isRain ? "moderate" : "normal",
      headline: isSevere
        ? "Heavy Rainfall & Waterlogging Risk"
        : isRain
          ? "Rain & Slippery Roads"
          : "Normal Walking Conditions",
      advisory: isSevere
        ? "Avoid low-lying streets and underpasses due to possible waterlogging."
        : isRain
          ? "Footpaths may be slippery; allow extra walking time."
          : "No severe rain or flood alerts right now.",
      source: "Open-Meteo (Live Direct)",
    };
  }

  async function loadWeather(lat, lon) {
    lastWeatherCoords = { lat, lon };
    const badgeEl = $("weather-badge");
    if (badgeEl && (badgeEl.textContent === "Offline" || badgeEl.textContent === "Unavailable")) {
      badgeEl.textContent = "Loading...";
    }
    try {
      const data = await SafeRouteAPI.getWeather(lat, lon);
      renderWeather(data);
      return;
    } catch (_) {
      // If browser is online, fall back directly to Open-Meteo CORS API so weather NEVER falsely says "Offline"!
      if (navigator.onLine !== false) {
        try {
          const direct = await fetchWeatherDirectFallback(lat, lon);
          renderWeather(direct);
          return;
        } catch (__) {}
      }
      const panel = $("weather-info");
      if (!panel) return;
      panel.className = "drawer-card weather-panel";
      const isOnline = navigator.onLine !== false;
      $("weather-badge").textContent = isOnline ? "Retry" : "Offline";
      $("weather-headline").textContent = isOnline
        ? "Live weather temporarily busy"
        : "Live weather unavailable while offline";
      $("weather-metrics").textContent = "";
      $("weather-advisory").textContent = isOnline
        ? "Tap the Weather header or reopen menu to refresh live conditions."
        : "Your saved route remains visible. Reconnect to refresh live rain/flood alerts.";
      $("weather-source").textContent = "";
    }
  }

  // --- Live News ---
  function renderNews(data) {
    const list = $("news-list");
    const statusEl = $("news-status");
    const scopeEl = $("news-scope");
    const discEl = $("news-disclaimer");
    if (!list) return;

    list.replaceChildren();
    scopeEl.textContent = (data && data.scope) || "Bengaluru";
    discEl.textContent = (data && data.disclaimer) || "";

    const articles = (data && Array.isArray(data.articles)) ? data.articles : [];
    if (articles.length === 0) {
      statusEl.textContent = "No recent road or accident headlines found for this area.";
      statusEl.hidden = false;
      return;
    }

    statusEl.hidden = true;
    articles.forEach((item) => {
      const li = document.createElement("li");
      li.className = "news-item";

      const tags = document.createElement("div");
      tags.className = "news-tags";
      if (item.incidentCategory) {
        const t1 = document.createElement("span");
        t1.className = "news-tag cat";
        t1.textContent = item.incidentCategory;
        tags.appendChild(t1);
      }
      if (item.credibilityLabel) {
        const t2 = document.createElement("span");
        t2.className = "news-tag";
        t2.textContent = item.credibilityLabel;
        tags.appendChild(t2);
      }
      if (item.freshnessLabel) {
        const t3 = document.createElement("span");
        t3.className = "news-tag";
        t3.textContent = item.freshnessLabel;
        tags.appendChild(t3);
      }

      const a = document.createElement("a");
      a.href = item.link;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = item.title;

      const meta = document.createElement("div");
      meta.className = "news-meta";
      const when = item.publishedAt ? new Date(item.publishedAt).toLocaleDateString() : "";
      meta.textContent = [item.source, item.mentionedArea, when].filter(Boolean).join(" · ");

      li.append(tags, a, meta);
      list.appendChild(li);
    });
  }

  async function loadNews(area) {
    const statusEl = $("news-status");
    if (statusEl) {
      statusEl.textContent = "Loading recent local road headlines...";
      statusEl.hidden = false;
    }
    try {
      const data = await SafeRouteAPI.getNews(area);
      renderNews(data);
    } catch (_) {
      const list = $("news-list");
      if (list) list.replaceChildren();
      if (statusEl) {
        statusEl.textContent = "Local road news is unavailable while offline.";
        statusEl.hidden = false;
      }
    }
  }

  // --- Main Route Comparison Fetch (With Offline Fallback!) ---
  async function fetchAndCompareRoutes(fitMap) {
    if (!state.origin || !state.destination) return;
    $("find-btn").disabled = true;
    setStatus("Finding 3–4 walking corridors & evaluating safety...");

    try {
      const o = { lat: state.origin.lat, lon: state.origin.lon };
      const d = { lat: state.destination.lat, lon: state.destination.lon };
      const data = await SafeRouteAPI.getRoute(o, d, state.safetyMode, state.safetyWeight);

      state.alternatives = Array.isArray(data.alternatives) && data.alternatives.length
        ? data.alternatives
        : [{
            routeNumber: 1,
            badge: "Route 1",
            isRecommended: true,
            isShortest: true,
            isFastest: true,
            extraMinutesVsFastest: 0,
            combinedScore: 60,
            distanceMeters: data.distanceMeters,
            durationSeconds: data.durationSeconds,
            geometry: data.geometry,
            steps: data.steps,
            safety: data.safety,
            infra: null,
            featureCounts: {},
            nearestFacilities: [],
            strengths: [],
            risks: [],
            whyNotRecommended: null,
          }];
      state.safestIndex = Number.isInteger(data.safestIndex) ? data.safestIndex : 0;
      state.shortestIndex = Number.isInteger(data.shortestIndex) ? data.shortestIndex : 0;
      state.preferredIndex = Number.isInteger(data.preferredIndex) ? data.preferredIndex : state.safestIndex;
      state.comparisonSummary = data.comparisonSummary || "";
      state.safetyProtocolDisclaimer = data.safetyProtocolDisclaimer || "";
      state.showingSavedOffline = false;
      updateNetworkUI();

      selectRoute(state.safestIndex, fitMap);

      const midLat = (o.lat + d.lat) / 2;
      const midLon = (o.lon + d.lon) / 2;
      loadWeather(midLat, midLon);
      loadNews(areaToken(state.origin.isCurrent ? state.destination.name : state.origin.name));

      setStatus("Found " + state.alternatives.length + (state.alternatives.length === 1 ? " route (saved for offline use)." : " distinct routes (Safest selected & saved offline)."));
    } catch (err) {
      // CRITICAL OFFLINE SURVIVAL: Never wipe out a previously saved route when network drops!
      const saved = Offline ? Offline.findSavedRoute(state.origin, state.destination) : null;
      if (saved) {
        state.showingSavedOffline = true;
        restoreSession(saved, false);
        updateNetworkUI("Network lost — Loaded your saved offline route for " + state.origin.name + " → " + state.destination.name + ".");
        setStatus("Offline: showing saved route.", false);
      } else if (state.alternatives.length > 0) {
        // Keep current active route visible on screen!
        state.showingSavedOffline = true;
        updateNetworkUI("Network error — Keeping your current active route visible so you don't lose your way.");
        setStatus(err.message + " (Keeping active route on map.)", true);
      } else {
        setStatus(err.message, true);
      }
    } finally { updateFindBtn(); }
  }

  document.addEventListener("saferoute:reports-updated", (e) => {
    if ((e.detail && e.detail.source) === "init" || !state.alternatives.length) return;
    if (!Offline || Offline.isOnline()) fetchAndCompareRoutes(false);
  });

  function reset() {
    KEYS.forEach((k) => { state[k] = null; $(k + "-input").value = ""; $(k + "-options").hidden = true; });
    state.alternatives = [];
    state.selectedIndex = 0;
    state.showingSavedOffline = false;
    if (Offline) Offline.clearActiveSession();
    $("route-comparison").hidden = true;
    $("route-info").hidden = true;
    if ($("directions-panel")) $("directions-panel").hidden = true;
    if ($("live-nav-banner")) $("live-nav-banner").hidden = true;
    if ($("safety-protocol-disclaimer")) $("safety-protocol-disclaimer").hidden = true;
    $("safety-info").hidden = true;
    $("infra-safety-info").hidden = true;
    SafeRouteMap.clearRoute();
    updateFindBtn();
    setStatus("");
    updateNetworkUI();
    loadWeather(DEFAULT_COORDS.lat, DEFAULT_COORDS.lon);
    loadNews("Raichur");
  }

  $("pick-safest-btn").addEventListener("click", () => selectRoute(state.safestIndex, false));
  $("pick-shortest-btn").addEventListener("click", () => selectRoute(state.shortestIndex, false));

  const slider = $("safety-weight-slider");
  if (slider) {
    slider.addEventListener("input", () => {
      state.safetyWeight = Number(slider.value) / 100;
      syncWeightReadout();
    });
    slider.addEventListener("change", () => {
      if (state.alternatives.length && (!Offline || Offline.isOnline())) fetchAndCompareRoutes(false);
    });
  }

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.mode === "day" ? "day" : "night";
      if (nextMode === state.safetyMode) return;
      state.safetyMode = nextMode;
      syncModeButtons();
      if (state.alternatives.length && (!Offline || Offline.isOnline())) {
        fetchAndCompareRoutes(false);
      }
    });
  });

  KEYS.forEach((k) => {
    $(k + "-input").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchPlace(k); } });
  });
  document.querySelectorAll("[data-search]").forEach((b) => b.addEventListener("click", () => searchPlace(b.dataset.search)));
  $("search-form").addEventListener("submit", (e) => { e.preventDefault(); fetchAndCompareRoutes(true); });
  document.addEventListener("saferoute:route-to-emergency", (e) => {
    const f = e.detail;
    if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return;
    state.destination = { lat: f.lat, lon: f.lon, name: f.name || "Emergency Help" };
    $("destination-input").value = state.destination.name;
    if (!state.origin && window.SafeRouteLocation && window.SafeRouteLocation.getLastFix()) {
      const fx = window.SafeRouteLocation.getLastFix();
      state.origin = { lat: fx.lat, lon: fx.lon, name: "My current location", isCurrent: true };
      $("origin-input").value = state.origin.name;
    }
    updateFindBtn();
    setMobileTab("home");
    if (state.origin && state.destination) {
      $("search-form").dispatchEvent(new Event("submit", { cancelable: true }));
    } else {
      setStatus("Destination set to " + state.destination.name + ". Tap 'Fetch my location' to route immediately.");
    }
  });


  // 1-Tap Quick Raichur Destinations (Bus Stand, Railway Station, Main City, RIMS, IIIT Campus)
  document.querySelectorAll(".quick-dest-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const lat = Number(chip.dataset.lat);
      const lon = Number(chip.dataset.lon);
      const name = chip.dataset.qdest || chip.textContent.trim();
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      state.destination = { lat, lon, name };
      $("destination-input").value = name;
      $("destination-options").hidden = true;
      updateFindBtn();
      setStatus(
        state.origin
          ? "Ready. Press Find Safest & Shortest Routes."
          : "Destination set to " + name + ". Tap 'Fetch my location' or enter From."
      );
    });
  });

  // 1-Tap "Route from here" / "Route to here" from the 3D Building & Place Inspector
  document.addEventListener("saferoute:map-set-point", (e) => {
    const pt = e.detail;
    if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) return;
    const label = pt.name || ("Point (" + pt.lat.toFixed(4) + ", " + pt.lon.toFixed(4) + ")");
    if (pt.role === "origin") {
      state.origin = { lat: pt.lat, lon: pt.lon, name: label };
      $("origin-input").value = label;
      $("origin-options").hidden = true;
    } else {
      state.destination = { lat: pt.lat, lon: pt.lon, name: label };
      $("destination-input").value = label;
      $("destination-options").hidden = true;
      if (!state.origin && window.SafeRouteLocation && window.SafeRouteLocation.getLastFix()) {
        const fx = window.SafeRouteLocation.getLastFix();
        state.origin = { lat: fx.lat, lon: fx.lon, name: "My current location", isCurrent: true };
        $("origin-input").value = state.origin.name;
      }
    }
    updateFindBtn();
    setMobileTab("home");
    if (state.origin && state.destination) {
      $("search-form").dispatchEvent(new Event("submit", { cancelable: true }));
    } else {
      setStatus(
        pt.role === "origin"
          ? "Start set to " + label + ". Now tap any destination or building on the map."
          : "Destination set to " + label + ". Tap 'Fetch my location' or enter From."
      );
    }
  });

  $("reset-btn").addEventListener("click", reset);

  // --- Slide-Out Side Drawer & Multi-City Pilot Switcher (Raichur Beta <-> Bengaluru Pilot) ---
  const CITY_PRESETS = {
    raichur: {
      id: "raichur",
      pill: "Raichur · Beta",
      bannerHtml: "<strong>IIIT Raichur · Expansion Beta:</strong> Safety protocols active while local street data grows.",
      switchLabel: "Switch to Bengaluru",
      otherCity: "bengaluru",
      coords: { lat: 16.19635, lon: 77.44125 },
      newsArea: "Raichur",
      fromPlaceholder: "e.g. IIIT Raichur, Wadavatti",
      toPlaceholder: "e.g. Raichur Junction or Bus Stand",
      chips: [
        { label: "Bus Stand", name: "Raichur Central Bus Stand (KSRTC)", lat: 16.2048, lon: 77.3556 },
        { label: "Railway Station", name: "Raichur Junction Railway Station (RC)", lat: 16.19361, lon: 77.33944 },
        { label: "Main City", name: "Raichur Main City (Gunj Circle)", lat: 16.2078, lon: 77.3474 },
        { label: "RIMS Hospital", name: "RIMS Hospital, Raichur", lat: 16.2290, lon: 77.3620 },
        { label: "IIIT Campus", name: "IIIT Raichur Campus (Wadavatti)", lat: 16.19635, lon: 77.44125 },
      ],
    },
    bengaluru: {
      id: "bengaluru",
      pill: "Bengaluru · Pilot",
      bannerHtml: "<strong>Bengaluru · Full Pilot:</strong> 803 mapped streetlights, police, hospitals &amp; hazards active.",
      switchLabel: "Switch to IIIT Raichur",
      otherCity: "raichur",
      coords: { lat: 12.9716, lon: 77.6405 },
      newsArea: "Bengaluru",
      fromPlaceholder: "e.g. Indiranagar, Bengaluru",
      toPlaceholder: "e.g. Domlur or Koramangala",
      chips: [
        { label: "Indiranagar", name: "Indiranagar, Bengaluru", lat: 12.97329, lon: 77.64047 },
        { label: "Domlur", name: "Domlur, Bengaluru", lat: 12.96099, lon: 77.63873 },
        { label: "Koramangala", name: "Koramangala, Bengaluru", lat: 12.93524, lon: 77.62448 },
        { label: "MG Road", name: "MG Road, Bengaluru", lat: 12.97560, lon: 77.60662 },
        { label: "Ulsoor", name: "Ulsoor, Bengaluru", lat: 12.98172, lon: 77.62856 },
      ],
    },
  };

  let activeCity = "raichur";
  try {
    const savedCity = localStorage.getItem("saferoute_city");
    if (savedCity && CITY_PRESETS[savedCity]) activeCity = savedCity;
  } catch (_) {}
  window.SafeRouteCity = activeCity;

  function openDrawer() {
    const wb = $("weather-badge");
    if (wb && lastWeatherCoords && /^(Offline|Retry|Loading\.\.\.)$/i.test(wb.textContent.trim())) {
      loadWeather(lastWeatherCoords.lat, lastWeatherCoords.lon);
    }
    if ($("app-drawer")) $("app-drawer").hidden = false;
    if ($("drawer-backdrop")) $("drawer-backdrop").hidden = false;
  }
  function closeDrawer() {
    if ($("app-drawer")) $("app-drawer").hidden = true;
    if ($("drawer-backdrop")) $("drawer-backdrop").hidden = true;
  }

  if ($("drawer-open-btn")) $("drawer-open-btn").addEventListener("click", openDrawer);
  if ($("active-city-pill")) $("active-city-pill").addEventListener("click", openDrawer);
  if ($("drawer-close-btn")) $("drawer-close-btn").addEventListener("click", closeDrawer);
  if ($("drawer-backdrop")) $("drawer-backdrop").addEventListener("click", closeDrawer);
  if ($("drawer-sos-btn")) {
    $("drawer-sos-btn").addEventListener("click", () => {
      closeDrawer();
      if (window.SafeRouteAuth && window.SafeRouteAuth.openSosModal) window.SafeRouteAuth.openSosModal();
    });
  }
  if ($("auth-open-btn")) $("auth-open-btn").addEventListener("click", closeDrawer);

  function renderQuickDestChips(preset) {
    const row = document.querySelector(".quick-dest-row");
    if (!row) return;
    row.replaceChildren();
    preset.chips.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quick-dest-chip";
      btn.textContent = c.label;
      btn.addEventListener("click", () => {
        state.destination = { lat: c.lat, lon: c.lon, name: c.name };
        $("destination-input").value = c.name;
        $("destination-options").hidden = true;
        updateFindBtn();
        setStatus(
          state.origin
            ? "Ready. Press Find Safest & Shortest Routes."
            : "Destination set to " + c.name + ". Tap 'Fetch my location' or enter From."
        );
      });
      row.appendChild(btn);
    });
  }

  function clearCurrentRouteOnly() {
    state.origin = null;
    state.destination = null;
    state.alternatives = [];
    state.selectedIndex = 0;
    state.safetyProtocolDisclaimer = "";
    if ($("origin-input")) $("origin-input").value = "";
    if ($("destination-input")) $("destination-input").value = "";
    if ($("origin-options")) $("origin-options").hidden = true;
    if ($("destination-options")) $("destination-options").hidden = true;
    if ($("route-comparison")) $("route-comparison").hidden = true;
    if ($("route-info")) $("route-info").hidden = true;
    if ($("directions-panel")) $("directions-panel").hidden = true;
    if ($("live-nav-banner")) $("live-nav-banner").hidden = true;
    if ($("safety-protocol-disclaimer")) $("safety-protocol-disclaimer").hidden = true;
    if ($("safety-info")) $("safety-info").hidden = true;
    if ($("infra-safety-info")) $("infra-safety-info").hidden = true;
    updateFindBtn();
    if (SafeRouteMap && typeof SafeRouteMap.clearRoute === "function") SafeRouteMap.clearRoute();
  }

  function applyCityMode(cityId, isUserSwitch) {
    const preset = CITY_PRESETS[cityId] || CITY_PRESETS.raichur;
    activeCity = preset.id;
    window.SafeRouteCity = activeCity;
    if (isUserSwitch) {
      try { localStorage.setItem("saferoute_city", activeCity); } catch (_) {}
      clearCurrentRouteOnly();
    }

    if ($("active-city-pill")) $("active-city-pill").textContent = preset.pill;
    if ($("city-phase-text")) $("city-phase-text").innerHTML = preset.bannerHtml;
    if ($("quick-switch-city-btn")) $("quick-switch-city-btn").textContent = preset.switchLabel;
    if ($("origin-input")) $("origin-input").placeholder = preset.fromPlaceholder;
    if ($("destination-input")) $("destination-input").placeholder = preset.toPlaceholder;

    document.querySelectorAll("[data-city-switch]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.citySwitch === activeCity);
    });

    renderQuickDestChips(preset);
    renderSavedRoutes();

    if (SafeRouteMap && typeof SafeRouteMap.focusCity === "function") {
      SafeRouteMap.focusCity(activeCity);
    }

    // Notify reports.js to filter community reports strictly to this city
    document.dispatchEvent(new CustomEvent("saferoute:city-changed", { detail: { city: activeCity } }));

    // Load exact live Weather & News for the active city only
    loadWeather(preset.coords.lat, preset.coords.lon);
    loadNews(preset.newsArea);

    if (state.boundaryVisible) {
      state.pilotBoundary = null;
      SafeRouteAPI.getPilotBoundary(activeCity).then((geo) => {
        state.pilotBoundary = geo;
        SafeRouteMap.setPilotBoundary(geo, true);
      }).catch(() => {});
    }
  }

  document.querySelectorAll("[data-city-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyCityMode(btn.dataset.citySwitch, true);
      closeDrawer();
      setStatus("Switched region to " + (CITY_PRESETS[btn.dataset.citySwitch]?.pill || btn.dataset.citySwitch) + ".");
    });
  });

  if ($("quick-switch-city-btn")) {
    $("quick-switch-city-btn").addEventListener("click", () => {
      const next = (CITY_PRESETS[activeCity] || CITY_PRESETS.raichur).otherCity;
      applyCityMode(next, true);
      setStatus("Switched region to " + CITY_PRESETS[next].pill + ".");
    });
  }

  // Startup: sync UI & active city first, then safely restore last route ONLY if it belongs to activeCity
  syncModeButtons();
  syncWeightReadout();
  updateNetworkUI();
  applyCityMode(activeCity, false);

  try {
    const lastActive = Offline ? Offline.getActiveSession() : null;
    if (lastActive && detectRouteCity(lastActive) === activeCity) {
      restoreSession(lastActive, false);
    }
  } catch (err) {
    console.warn("Could not restore previous session:", err);
  }

  // Keep secondary panels collapsed on mobile so users aren't overwhelmed with info
  function syncMobileFolds() {
    const isMob = window.matchMedia && window.matchMedia("(max-width: 860px)").matches;
    document.querySelectorAll("details.mobile-fold").forEach((d) => {
      if (!isMob) d.setAttribute("open", "");
      else d.removeAttribute("open");
    });
  }
  syncMobileFolds();
})();
