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

  function syncAuthGate() {
    const user = window.SafeRouteAuth ? window.SafeRouteAuth.getUser() : null;
    if (authGate) authGate.hidden = Boolean(user);
    form.hidden = !user;
    if (user && authorHint) {
      authorHint.textContent = anonCheckbox && anonCheckbox.checked
        ? "Publicly shown as: Anonymous (Verified User) — your identity stays encrypted on the server."
        : `Publicly shown as: ${user.name} (Verified Account)`;
    }
  }

  if (authGateBtn) {
    authGateBtn.addEventListener("click", () => {
      if (window.SafeRouteAuth) window.SafeRouteAuth.openAuthModal();
    });
  }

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
      const trustLabel = report.verifiedAccount ? "Verified Account" : "Community Report";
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

      const flagBtn = document.createElement("button");
      flagBtn.type = "button";
      flagBtn.className = "ghost loc-mini-btn";
      flagBtn.textContent = "Flag inaccurate";
      flagBtn.addEventListener("click", async () => {
        const user = window.SafeRouteAuth ? window.SafeRouteAuth.getUser() : null;
        if (!user) {
          if (window.SafeRouteAuth) window.SafeRouteAuth.openAuthModal();
          return;
        }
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

  if (window.SafeRouteMap && typeof window.SafeRouteMap.enableLocationPicker === "function") {
    pickButton.addEventListener("click", () => {
      pickButton.textContent = "Tap anywhere on the map...";
      window.SafeRouteMap.enableLocationPicker(({ lat, lng }) => {
        latitudeInput.value = String(lat);
        longitudeInput.value = String(lng);
        pickButton.textContent = "Pick location on map";
        showErrors({});
      });
    });
  } else {
    pickButton.hidden = true;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitButton.disabled) return;

    const user = window.SafeRouteAuth ? window.SafeRouteAuth.getUser() : null;
    if (!user) {
      showMessage("Please sign in to submit a verified report.", "error");
      if (window.SafeRouteAuth) window.SafeRouteAuth.openAuthModal();
      return;
    }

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

      showMessage("Verified report submitted successfully!", "success");
      await loadReports(false, "reports");
    } catch (error) {
      showMessage(error.message, "error");
      if (error.status === 401 && window.SafeRouteAuth) {
        window.SafeRouteAuth.openAuthModal();
      }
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
