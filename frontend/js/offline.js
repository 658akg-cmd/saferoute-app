/* offline.js: Offline route persistence, recent search history, network status, and PWA install prompt.
 * Guarantees that if a walker loses internet mid-journey, their active route, safety scores,
 * and previously searched routes remain saved and usable on the device.
 */
(function () {
  const ACTIVE_KEY = "saferoute_active_session_v1";
  const HISTORY_KEY = "saferoute_recent_routes_v1";
  const REPORTS_CACHE_KEY = "saferoute_cached_reports_v1";
  const MAX_HISTORY = 8;

  let deferredInstallPrompt = null;

  function safeRead(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeWrite(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function makeRouteKey(origin, destination) {
    if (!origin || !destination) return "";
    return (
      String(origin.name || "").toLowerCase().trim() +
      "->" +
      String(destination.name || "").toLowerCase().trim()
    );
  }

  // Strip heavy redundant fields if needed so localStorage stays compact and fast
  function compactSession(session) {
    return {
      key: makeRouteKey(session.origin, session.destination),
      savedAt: new Date().toISOString(),
      origin: session.origin,
      destination: session.destination,
      safetyMode: session.safetyMode || "night",
      safetyWeight: session.safetyWeight ?? 0.7,
      safestIndex: session.safestIndex ?? 0,
      shortestIndex: session.shortestIndex ?? 0,
      selectedIndex: session.selectedIndex ?? 0,
      comparisonSummary: session.comparisonSummary || "",
      alternatives: (session.alternatives || []).map((a) => ({
        routeNumber: a.routeNumber,
        badge: a.badge,
        isRecommended: a.isRecommended,
        isShortest: a.isShortest,
        isFastest: a.isFastest,
        hasHardConstraint: a.hasHardConstraint,
        extraMinutesVsFastest: a.extraMinutesVsFastest,
        combinedScore: a.combinedScore,
        multiObjectiveCost: a.multiObjectiveCost,
        dataCoverageLabel: a.dataCoverageLabel,
        distanceMeters: a.distanceMeters,
        durationSeconds: a.durationSeconds,
        geometry: a.geometry,
        steps: a.steps,
        safety: a.safety,
        infra: a.infra
          ? {
              ok: a.infra.ok,
              overallAssessment: a.infra.overallAssessment,
              routeAdvisories: a.infra.routeAdvisories,
              mapOverlayGeojson: a.infra.mapOverlayGeojson,
            }
          : null,
        featureCounts: a.featureCounts,
        nearestFacilities: a.nearestFacilities,
        severeSegmentAlert: a.severeSegmentAlert,
        strengths: a.strengths,
        risks: a.risks,
        whyNotRecommended: a.whyNotRecommended,
      })),
    };
  }

  function saveActiveSession(session) {
    const compact = compactSession(session);
    safeWrite(ACTIVE_KEY, compact);

    const history = getRecentRoutes().filter((item) => item.key !== compact.key);
    history.unshift(compact);
    safeWrite(HISTORY_KEY, history.slice(0, MAX_HISTORY));
    return compact;
  }

  function getActiveSession() {
    return safeRead(ACTIVE_KEY, null);
  }

  function clearActiveSession() {
    try { localStorage.removeItem(ACTIVE_KEY); } catch (_) {}
  }

  function getRecentRoutes() {
    const list = safeRead(HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function findSavedRoute(origin, destination) {
    const key = makeRouteKey(origin, destination);
    if (!key) return null;
    return getRecentRoutes().find((item) => item.key === key) || null;
  }

  function cacheReports(reports) {
    if (Array.isArray(reports)) safeWrite(REPORTS_CACHE_KEY, { savedAt: new Date().toISOString(), reports });
  }

  function getCachedReports() {
    const data = safeRead(REPORTS_CACHE_KEY, null);
    return data && Array.isArray(data.reports) ? data.reports : [];
  }

  // Register Service Worker for offline shell + tile caching
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  // Capture PWA "Install App" prompt for Android / Desktop Chrome
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.dispatchEvent(new CustomEvent("saferoute:install-available"));
  });

  async function triggerInstall() {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    return choice && choice.outcome === "accepted";
  }

  window.SafeRouteOffline = {
    isOnline: () => (typeof navigator !== "undefined" ? navigator.onLine !== false : true),
    saveActiveSession,
    getActiveSession,
    clearActiveSession,
    getRecentRoutes,
    findSavedRoute,
    cacheReports,
    getCachedReports,
    canInstall: () => Boolean(deferredInstallPrompt),
    triggerInstall,
  };
})();
