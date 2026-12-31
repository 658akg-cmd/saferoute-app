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
    if (el) el.textContent = beta >= 0.65 ? "Lower risk priority" : beta <= 0.35 ? "Faster route" : "Balanced";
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
          ? formatDistance(best.distanceMeters) + " · " + (best.combinedScore == null ? "Not enough data" : best.combinedScore + "/100")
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
    setStatus(state.origin && state.destination ? "Ready. Press Compare Routes by Risk." : "Now choose the other place.");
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
        ? "Ready. Press Compare Routes by Risk."
        : "Start set to your current location. Now enter your destination."
    );
  });

  // --- Quick-Pick Bar, Comparison Table & Route Cards (delegated to routeCards.js) ---
  const {
    renderQuickPicks,
    renderComparisonTable,
    renderComparisonCards,
    renderSelectedRouteDetails,
  } = window.SafeRouteRouteCards.create({
    state,
    formatDistance,
    formatMins,
    selectRoute: (idx, fit) => selectRoute(idx, fit),
    categoryLabel: (c) => SafeRouteMap.categoryLabel(c),
    renderDirectionsChart: (alt) => renderDirectionsChart(alt),
    updateLiveNavigation: (lat, lon) => updateLiveNavigation(lat, lon),
    renderSafety: (s) => renderSafety(s),
    renderInfraSafety: (infra, facs) => renderInfraSafety(infra, facs),
  });

  // --- Offline Directions & Live Path Tracking (delegated to navigation.js) ---
  const { renderDirectionsChart, updateLiveNavigation } = window.SafeRouteNavigation.create({
    state,
    formatDistance,
    formatMins,
  });

  function setSearchFormCollapsed(collapsed) {
    const formEl = $("search-form");
    const barEl = $("search-collapsed-bar");
    const txtEl = $("search-collapsed-text");
    if (!formEl || !barEl) return;
    if (collapsed && state.origin && state.destination) {
      if (txtEl) txtEl.textContent = state.origin.name + " → " + state.destination.name;
      formEl.hidden = true;
      barEl.hidden = false;
    } else {
      formEl.hidden = false;
      barEl.hidden = true;
    }
  }
  // Stop GPS must stay reachable while the search form is collapsed
  const realStop = $("stop-tracking-btn");
  const barStop = $("collapsed-stop-gps");
  if (realStop && barStop) {
    const syncStop = () => { barStop.hidden = realStop.hidden; };
    new MutationObserver(syncStop).observe(realStop, { attributes: true, attributeFilter: ["hidden"] });
    barStop.addEventListener("click", () => realStop.click());
    syncStop();
  }
  const expandBtn = $("search-expand-btn");
  if (expandBtn) expandBtn.addEventListener("click", () => setSearchFormCollapsed(false));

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
    setSearchFormCollapsed(true);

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

  // --- Live Weather & News (delegated to weatherNews.js) ---
  const { loadWeather, loadNews } = window.SafeRouteWeatherNews;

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

      const initialIdx = Number.isInteger(data.recommendedIndex) ? data.recommendedIndex : state.preferredIndex;
      selectRoute(initialIdx, fitMap);

      const midLat = (o.lat + d.lat) / 2;
      const midLon = (o.lon + d.lon) / 2;
      loadWeather(midLat, midLon);
      loadNews(areaToken(state.origin.isCurrent ? state.destination.name : state.origin.name));

      setStatus("Found " + state.alternatives.length + (state.alternatives.length === 1 ? " route (saved for offline use)." : " distinct routes (Recommended route selected & saved offline)."));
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
    setSearchFormCollapsed(false);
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
          ? "Ready. Press Compare Routes by Risk."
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
    if (wb && window.SafeRouteWeatherNews.getLastWeatherCoords() && /^(Offline|Retry|Loading\.\.\.)$/i.test(wb.textContent.trim())) {
      loadWeather(window.SafeRouteWeatherNews.getLastWeatherCoords().lat, window.SafeRouteWeatherNews.getLastWeatherCoords().lon);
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
            ? "Ready. Press Compare Routes by Risk."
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
