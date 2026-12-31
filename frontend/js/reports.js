// Community Reports module: requires verified sign-in to submit, supports optional photo verification,
// anonymous vs named posting, inaccuracy flagging, and offline cache fallback.

const REPORT_CATEGORIES = [
  { value: "pothole", label: "Pothole" },
  { value: "road_damage", label: "Road Damage" },
  { value: "waterlogging", label: "Waterlogging" },
  { value: "road_blockage", label: "Road Blockage / Closure" },
  { value: "construction", label: "Construction" },
  { value: "poor_lighting", label: "Poor Lighting" },
  { value: "unsafe_traffic", label: "Unsafe Traffic" },
  { value: "isolated_area", label: "Isolated Area" },
  { value: "harassment", label: "Harassment" },
  { value: "theft", label: "Theft" },
  { value: "other", label: "Other" }
];

function normalizeReport(raw) {
  const latitude = Number(raw.latitude !== undefined ? raw.latitude : raw.lat);
  const longitude = Number(raw.longitude !== undefined ? raw.longitude : raw.lng);

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 || latitude > 90 ||
    longitude < -180 || longitude > 180
  ) {
    return null;
  }

  const validCategory = REPORT_CATEGORIES.some(item => item.value === raw.category);

  return {
    id: raw.id ?? "unknown",
    category: validCategory ? raw.category : "other",
    description: String(raw.description ?? ""),
    severity: Number.isInteger(Number(raw.severity)) &&
      Number(raw.severity) >= 1 &&
      Number(raw.severity) <= 5
        ? Number(raw.severity) : 1,
    lat: latitude,
    lng: longitude,
    createdAt: raw.createdAt ?? null,
    authorDisplay: raw.authorDisplay || "Community Contributor",
    isAnonymous: Boolean(raw.isAnonymous),
    verifiedAccount: Boolean(raw.verifiedAccount),
    photoData: raw.photoData || null,
    hasPhoto: Boolean(raw.hasPhoto || raw.photoData),
    verificationTier: raw.verificationTier || (raw.hasPhoto ? 'Photo Verified' : 'Community Report'),
    presenceScore: Number(raw.presenceScore || 0),
    elapsedMinutes: Number.isFinite(raw.elapsedMinutes) ? raw.elapsedMinutes : null,
    flags: Number(raw.flags || 0)
  };
}

// Client-side image compression (max 720px JPEG) so mobile uploads stay fast & lightweight
function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) {
      return reject(new Error("Please select a valid image file (JPEG, PNG, or WebP)."));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const MAX_DIM = 720;
        let w = img.width;
        let h = img.height;
        if (w > MAX_DIM || h > MAX_DIM) {
          if (w >= h) { h = Math.round((h * MAX_DIM) / w); w = MAX_DIM; }
          else { w = Math.round((w * MAX_DIM) / h); h = MAX_DIM; }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
        if (dataUrl.length > 420 * 1024) {
          resolve(canvas.toDataURL("image/jpeg", 0.52));
        } else {
          resolve(dataUrl);
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function buildPayload(formValues, photoData, presenceProof) {
  return {
    category: formValues.category,
    severity: Number(formValues.severity),
    description: formValues.description.trim(),
    latitude: Number(formValues.lat),
    longitude: Number(formValues.lng),
    authorName: formValues.authorName || "",
    isAnonymous: Boolean(formValues.isAnonymous),
    photoData: photoData || null,
    presenceProof: presenceProof || null
  };
}

function startReports() {
  const form = document.getElementById("report-form");
  if (!form) return;

  const categoryInput = document.getElementById("report-category");
  const descriptionInput = document.getElementById("report-description");
  const severityInput = document.getElementById("report-severity");
  const latitudeInput = document.getElementById("report-lat");
  const longitudeInput = document.getElementById("report-lng");
  const anonCheckbox = document.getElementById("report-anonymous");
  const authorHint = document.getElementById("report-author-hint");
  const photoInput = document.getElementById("report-photo");
  const photoPreviewWrap = document.getElementById("report-photo-preview-wrap");
  const photoPreviewImg = document.getElementById("report-photo-preview");
  const photoClearBtn = document.getElementById("report-photo-clear");
  const authGate = document.getElementById("report-auth-gate");
  const authGateBtn = document.getElementById("report-auth-gate-btn");
  const pickButton = document.getElementById("report-pick-btn");
  const submitButton = document.getElementById("report-submit");
  const message = document.getElementById("report-message");
  const reportsList = document.getElementById("reports-list");
  const counter = document.getElementById("description-counter");
  const catTiles = document.querySelectorAll(".cat-tile");

  let compressedPhotoData = null;

  const DELETE_TOKENS_KEY = "saferoute_report_delete_tokens";
  function getDeleteTokens() {
    try { return JSON.parse(localStorage.getItem(DELETE_TOKENS_KEY) || "{}"); } catch (_) { return {}; }
  }
  function saveDeleteToken(id, token) {
    if (!id || !token) return;
    try {
      const map = getDeleteTokens();
      map[String(id)] = token;
      localStorage.setItem(DELETE_TOKENS_KEY, JSON.stringify(map));
    } catch (_) {}
  }


  function syncAuthGate() { form.hidden = false; }

  // Direct community reporting active (no auth modal)

  if (anonCheckbox) {
    anonCheckbox.addEventListener("change", syncAuthGate);
  }

  document.addEventListener("saferoute:auth-changed", () => {
    syncAuthGate();
  });

  if (photoInput) {
    photoInput.addEventListener("change", async () => {
      const file = photoInput.files && photoInput.files[0];
      if (!file) {
        compressedPhotoData = null;
        if (photoPreviewWrap) photoPreviewWrap.hidden = true;
        return;
      }
      try {
        showMessage("Compressing verification photo...", "info");
        compressedPhotoData = await compressImageFile(file);
        if (photoPreviewImg) photoPreviewImg.src = compressedPhotoData;
        if (photoPreviewWrap) photoPreviewWrap.hidden = false;
        showMessage("Verification photo ready!", "success");
      } catch (err) {
        compressedPhotoData = null;
        photoInput.value = "";
        if (photoPreviewWrap) photoPreviewWrap.hidden = true;
        showMessage(err.message, "error");
      }
    });
  }

  if (photoClearBtn) {
    photoClearBtn.addEventListener("click", () => {
      compressedPhotoData = null;
      if (photoInput) photoInput.value = "";
      if (photoPreviewWrap) photoPreviewWrap.hidden = true;
    });
  }

  function syncCategoryTiles() {
    catTiles.forEach(tile => {
      tile.classList.toggle("active", tile.dataset.cat === categoryInput.value);
    });
  }

  catTiles.forEach(tile => {
    tile.addEventListener("click", () => {
      categoryInput.value = tile.dataset.cat;
      syncCategoryTiles();
      showErrors({});
    });
  });

  categoryInput.addEventListener("change", syncCategoryTiles);

  function showMessage(text, type) {
    message.textContent = text;
    message.style.color = type === "error" ? "#dc2626" : "#0f7c86";
  }

  function showErrors(errors) {
    const errorIds = {
      category: "category-error",
      description: "description-error",
      severity: "severity-error",
      latitude: "latitude-error",
      longitude: "longitude-error"
    };
    Object.keys(errorIds).forEach(key => {
      const el = document.getElementById(errorIds[key]);
      if (el) el.textContent = errors[key] || "";
    });
  }

  function getFormValues() {
    return {
      category: categoryInput.value,
      description: descriptionInput.value,
      severity: severityInput.value,
      lat: latitudeInput.value,
      lng: longitudeInput.value,
      authorName: (document.getElementById("report-author-name")?.value || "").trim(),
      isAnonymous: anonCheckbox ? anonCheckbox.checked : false
    };
  }

  function updateCounter() {
    counter.textContent = `${descriptionInput.value.length}/500`;
  }

  function isReportInCity(r, city) {
    const lat = Number(r.lat !== undefined ? r.lat : r.latitude);
    if (!Number.isFinite(lat)) return true;
    return city === "bengaluru" ? lat < 14.5 : lat >= 14.5;
  }

  let allLoadedReports = [];

  function renderCityFilteredReports(source = "reports") {
    const city = window.SafeRouteCity || "raichur";
    const filtered = allLoadedReports.filter((r) => isReportInCity(r, city));
    displayReports(filtered);
    document.dispatchEvent(
      new CustomEvent("saferoute:reports-updated", {
        detail: { reports: filtered, source }
      })
    );
  }

  document.addEventListener("saferoute:city-changed", () => {
    renderCityFilteredReports("city-switch");
  });

  function displayReports(reports) {
    reportsList.replaceChildren();

    if (reports.length === 0) {
      reportsList.textContent = "No community reports yet.";
      return;
    }

    reports.forEach(report => {
      const card = document.createElement("article");
      card.className = "report-card";

      const topRow = document.createElement("div");
      topRow.className = "panel-header";

      const heading = document.createElement("h4");
      const category = REPORT_CATEGORIES.find(item => item.value === report.category);
      heading.textContent = category ? category.label : "Other";
      topRow.appendChild(heading);

      const tierBadge = document.createElement("span");
      const isStrong = report.verificationTier === "GPS + Photo Verified" || report.verificationTier === "Recently Passed Nearby";
      tierBadge.className = isStrong ? "rc-badge rec" : "rc-badge";
      tierBadge.textContent = report.verificationTier || "Community Report";
      topRow.appendChild(tierBadge);

      const meta = document.createElement("p");
      meta.className = "note";
      const trustLabel = "Unverified Community Report";
      meta.textContent = `Severity ${report.severity}/5 · ${report.authorDisplay} · ${trustLabel}`;

      const description = document.createElement("p");
      description.textContent = report.description;

      card.append(topRow, meta, description);

      if (report.photoData) {
        const img = document.createElement("img");
        img.src = report.photoData;
        img.alt = "Community hazard verification photo";
        img.className = "report-thumb";
        card.appendChild(img);
      }

      const footer = document.createElement("div");
      footer.className = "report-card-footer";

      const date = document.createElement("small");
      date.className = "note";
      const parsedDate = report.createdAt ? new Date(report.createdAt) : null;
      const dateStr = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toLocaleString() : "Date unavailable";
      date.textContent = report.flags > 0 ? `${dateStr} · Flagged (${report.flags})` : dateStr;

      const stillBtn = document.createElement("button");
      stillBtn.type = "button";
      stillBtn.className = "flag-btn";
      stillBtn.textContent = `Still there (${report.stillThereCount || 0})`;
      stillBtn.addEventListener("click", async () => {
        stillBtn.disabled = true;
        try {
          const r = await window.SafeRouteAPI.confirmReportStatus(report.id, "still_there");
          showMessage(r.message || "Recorded 'Still there' confirmation.", "success");
          await loadReports(false, "reports");
        } catch (err) {
          showMessage(err.message || "Could not record confirmation.", "error");
          stillBtn.disabled = false;
        }
      });

      const clearedBtn = document.createElement("button");
      clearedBtn.type = "button";
      clearedBtn.className = "flag-btn";
      clearedBtn.textContent = report.isClearedByCommunity
        ? `Cleared ✓ (${report.clearedCount || 0})`
        : `Cleared (${report.clearedCount || 0}/2)`;
      clearedBtn.addEventListener("click", async () => {
        clearedBtn.disabled = true;
        try {
          const r = await window.SafeRouteAPI.confirmReportStatus(report.id, "cleared");
          showMessage(r.message || "Recorded 'Cleared' vote.", "success");
          await loadReports(false, "reports");
        } catch (err) {
          showMessage(err.message || "Could not record confirmation.", "error");
          clearedBtn.disabled = false;
        }
      });

      footer.append(stillBtn, clearedBtn);

      const flagBtn = document.createElement("button");
      flagBtn.type = "button";
      flagBtn.className = "ghost loc-mini-btn";
      flagBtn.textContent = "Flag inaccurate";
      flagBtn.addEventListener("click", async () => {
        // Direct community flagging (no login required)
        flagBtn.disabled = true;
        try {
          await window.SafeRouteAPI.flagReport(report.id);
          flagBtn.textContent = "Flagged";
          await loadReports(false, "reports");
        } catch (err) {
          flagBtn.disabled = false;
          showMessage(err.message, "error");
        }
      });

      footer.append(date, flagBtn);
      card.appendChild(footer);
      reportsList.appendChild(card);
    });
  }

  async function loadReports(showError = true, source = "reports") {
    try {
      const result = await window.SafeRouteAPI.getReports({ limit: 500 });
      const normalizedReports = (Array.isArray(result.reports) ? result.reports : [])
        .map(normalizeReport)
        .filter(report => report !== null);

      allLoadedReports = normalizedReports;
      if (window.SafeRouteOffline) window.SafeRouteOffline.cacheReports(normalizedReports);
      renderCityFilteredReports(source);
      return true;
    } catch (error) {
      const cached = window.SafeRouteOffline ? window.SafeRouteOffline.getCachedReports() : [];
      if (cached.length > 0) {
        displayReports(cached);
        document.dispatchEvent(
          new CustomEvent("saferoute:reports-updated", {
            detail: { reports: cached, source: "init" }
          })
        );
        return true;
      }
      if (showError) {
        reportsList.textContent = "Unable to load community reports (offline).";
        showMessage(error.message, "error");
      }
      return false;
    }
  }

  descriptionInput.addEventListener("input", updateCounter);
  form.addEventListener("input", () => showErrors({}));

  const locDisplay = document.getElementById("report-location-display");
  const gpsBtn = document.getElementById("report-gps-btn");
  const placeSearchInput = document.getElementById("report-place-search");
  const placeSearchBtn = document.getElementById("report-place-search-btn");

  function setChosenLocation(lat, lng, label) {
    latitudeInput.value = Number(lat).toFixed(5);
    longitudeInput.value = Number(lng).toFixed(5);
    if (locDisplay) {
      locDisplay.textContent = "📍 " + label;
      locDisplay.classList.add("has-location");
    }
    showErrors({});
    if (window.SafeRouteMap && typeof window.SafeRouteMap.focusPoint === "function") {
      window.SafeRouteMap.focusPoint(Number(lat), Number(lng));
    }
  }

  if (gpsBtn) {
    gpsBtn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        showMessage("GPS is not supported on this browser. Use place search or tap the map.", "error");
        return;
      }
      gpsBtn.disabled = true;
      gpsBtn.textContent = "Locating...";
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          gpsBtn.disabled = false;
          gpsBtn.textContent = "📍 Use My GPS";
          const acc = Math.round(pos.coords.accuracy || 0);
          setChosenLocation(pos.coords.latitude, pos.coords.longitude, `Current GPS location (±${acc} m)`);
        },
        () => {
          gpsBtn.disabled = false;
          gpsBtn.textContent = "📍 Use My GPS";
          showMessage("Could not read GPS. Try searching a landmark or tapping on the map.", "error");
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }

  async function runPlaceSearch() {
    const q = (placeSearchInput && placeSearchInput.value || "").trim();
    if (!q) return;
    if (placeSearchBtn) { placeSearchBtn.disabled = true; placeSearchBtn.textContent = "..."; }
    try {
      const res = await fetch("/api/geocode?q=" + encodeURIComponent(q));
      const data = await res.json();
      const hit = (data && data.results && data.results[0]) || (data && data.data && data.data[0]);
      if (!hit || hit.lat == null || hit.lon == null) {
        showMessage("Place not found. Try a nearby landmark or tap on the map.", "error");
        return;
      }
      setChosenLocation(hit.lat, hit.lon, hit.name || hit.displayName || q);
    } catch (_) {
      showMessage("Place search unavailable offline. Use GPS or tap on the map.", "error");
    } finally {
      if (placeSearchBtn) { placeSearchBtn.disabled = false; placeSearchBtn.textContent = "Find"; }
    }
  }
  if (placeSearchBtn) placeSearchBtn.addEventListener("click", runPlaceSearch);
  if (placeSearchInput) {
    placeSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); runPlaceSearch(); }
    });
  }

  if (window.SafeRouteMap && typeof window.SafeRouteMap.enableLocationPicker === "function") {
    pickButton.addEventListener("click", () => {
      pickButton.textContent = "Tap anywhere on the map...";
      window.SafeRouteMap.enableLocationPicker(({ lat, lng }) => {
        setChosenLocation(lat, lng, "Pinned on map");
        pickButton.textContent = "🗺️ Tap on Map";
      });
    });
  } else {
    pickButton.hidden = true;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitButton.disabled) return;

    // Direct report submission enabled

    const values = getFormValues();
    const errors = validateReport(values);
    showErrors(errors);

    if (Object.keys(errors).length > 0) {
      showMessage("Please correct the highlighted fields.", "error");
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";
    message.textContent = "";

    try {
      const presenceProof = (window.SafeRouteLocation && typeof window.SafeRouteLocation.checkRecentPresence === "function")
        ? window.SafeRouteLocation.checkRecentPresence(Number(values.lat), Number(values.lng), values.category)
        : null;
      const payload = buildPayload(values, compressedPhotoData, presenceProof);
      await window.SafeRouteAPI.submitReport(payload);

      form.reset();
      compressedPhotoData = null;
      if (photoPreviewWrap) photoPreviewWrap.hidden = true;
      syncCategoryTiles();
      syncAuthGate();
      updateCounter();
      showErrors({});
      if (window.SafeRouteMap && typeof window.SafeRouteMap.clearPickerPin === "function") {
        window.SafeRouteMap.clearPickerPin();
      }

      if (locDisplay) { locDisplay.textContent = "No location chosen yet — use GPS, search a place, or tap the map."; locDisplay.classList.remove("has-location"); }
      showMessage("Community report submitted successfully!", "success");
      await loadReports(false, "reports");
    } catch (error) {
      showMessage(error.message, "error");

    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "Submit Report";
    }
  });

  syncAuthGate();
  updateCounter();
  loadReports(true, "init");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startReports);
} else {
  startReports();
}
