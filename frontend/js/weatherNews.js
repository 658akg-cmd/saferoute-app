/* weatherNews.js: Live Weather (with Open-Meteo direct fallback) & Local Road News */
(function () {
  const $ = (id) => document.getElementById(id);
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


  window.SafeRouteWeatherNews = {
    renderWeather,
    loadWeather,
    renderNews,
    loadNews,
    getLastWeatherCoords: () => lastWeatherCoords,
  };
})();
