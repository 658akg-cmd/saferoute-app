/*
 * api.js: the only place the frontend talks to the backend.
 * Works automatically on localhost:3000, LAN IPs, Render HTTPS, and Live Server :5500.
 */
(function () {
  const isHttp = window.location && /^https?:$/.test(window.location.protocol);
  const isLiveServer = isHttp && window.location.port === "5500";
  const DEFAULT_BASE = isHttp && !isLiveServer ? window.location.origin : "http://localhost:3000";

  const API_BASE = window.SAFEROUTE_API_BASE || DEFAULT_BASE;
  const REPORTS_BASE = window.SAFEROUTE_REPORTS_BASE || DEFAULT_BASE;
  const TIMEOUT_MS = 25000;
  const MAX_ROUTE_POINTS = 200;

  class ApiError extends Error {
    constructor(message, status, code) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.code = code || null;
    }
  }

  function messageFromResponse(status, data) {
    if (data && typeof data.message === "string" && data.message.trim()) return data.message;
    if (data && Array.isArray(data.details) && data.details.length) return data.details.join(" ");
    if (data && typeof data.error === "string" && data.error.trim()) return data.error;
    if (status >= 500) return "The server ran into a problem. Please try again in a moment.";
    if (status === 404) return "The requested information was not found.";
    return "Something went wrong. Please try again.";
  }

  async function request(path, { method = "GET", params, body, base } = {}) {
    const url = new URL((base || API_BASE) + path);
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      let data = null;
      try { data = await res.json(); } catch (_) { /* non-JSON body */ }

      if (!res.ok) throw new ApiError(messageFromResponse(res.status, data), res.status, data && data.code);

      if (data && data.success === true && "data" in data) return data.data;
      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err.name === "AbortError") throw new ApiError("The routing request timed out. Please try again.", 0);
      throw new ApiError("Cannot reach the SafeRoute server. Please check your connection.", 0);
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeReport(r) {
    return {
      id: r.id, category: r.category, description: r.description, severity: r.severity,
      lat: r.lat !== undefined ? r.lat : r.latitude,
      lng: r.lng !== undefined ? r.lng : r.longitude,
      createdAt: r.createdAt,
    };
  }

  function toRoutePoints(geometry, maxPoints = MAX_ROUTE_POINTS) {
    const pts = geometry.coordinates.map(([lon, lat]) => ({ lat: +lat.toFixed(5), lng: +lon.toFixed(5) }));
    if (pts.length <= maxPoints) return pts;
    const k = Math.PI / 180 * 6371008.8, c = Math.cos(pts[0].lat * Math.PI / 180);
    const xy = pts.map((p) => ({ x: p.lng * k * c, y: p.lat * k }));
    const dist = (p, a, b) => {
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    for (let eps = 2; eps < 5000; eps *= 2) {
      const keep = new Array(pts.length).fill(false);
      keep[0] = keep[pts.length - 1] = true;
      const stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [i, j] = stack.pop();
        let best = -1, far = 0;
        for (let m = i + 1; m < j; m++) { const d = dist(xy[m], xy[i], xy[j]); if (d > far) { far = d; best = m; } }
        if (far > eps && best > 0) { keep[best] = true; stack.push([i, best], [best, j]); }
      }
      const out = pts.filter((_, i) => keep[i]);
      if (out.length <= maxPoints) return out;
    }
    return [pts[0], pts[pts.length - 1]];
  }

  window.SafeRouteAPI = {
    ApiError,
    geocode: (query, city) => request("/api/geocode", { params: city ? { q: query, city } : { q: query } }),
    getRoute: (origin, destination, mode = "night", safetyWeight = 0.7) =>
      request("/api/route", { method: "POST", body: { origin, destination, mode, safetyWeight } }),
    getReports: (filters) => request("/api/reports", { params: filters, base: REPORTS_BASE }),
    submitReport: (payload) => request("/api/reports", { method: "POST", body: payload, base: REPORTS_BASE }),
    analyzeRoute: (routePoints, bufferMeters) =>
      request("/api/safety/analyze", { method: "POST", body: { route: routePoints, bufferMeters }, base: REPORTS_BASE }),
    analyzeInfrastructure: (geometry, mode = "night") =>
      request("/api/safety-analysis", { method: "POST", body: { route: geometry, mode } }),
    getWeather: (lat, lon) => request("/api/weather", { params: { lat, lon } }),
    getNews: (area) => request("/api/news", { params: area ? { area } : undefined }),
    getPilotBoundary: (city) => request("/api/pilot-boundary", { params: city ? { city } : undefined }),
    getMetrics: () => request("/api/metrics"),
    register: (payload) => request("/api/auth/register", { method: "POST", body: payload }),
    login: (payload) => request("/api/auth/login", { method: "POST", body: payload }),
    logout: () => request("/api/auth/logout", { method: "POST" }),
    getMe: () => request("/api/auth/me"),
    saveEmergencyContacts: (contacts) => request("/api/auth/emergency-contacts", { method: "POST", body: { contacts } }),
    flagReport: (id) => request(`/api/reports/${id}/flag`, { method: "POST", base: REPORTS_BASE }),
    getNearbyEmergency: (lat, lon) => request("/api/emergency/nearby", { params: { lat, lon } }),
    triggerSos: (lat, lon) => request("/api/emergency/sos", { method: "POST", body: { lat, lon } }),
    normalizeReport,
    toRoutePoints,
    toLeafletLatLngs: (geometry) => geometry.coordinates.map(([lon, lat]) => [lat, lon]),
  };
})();
