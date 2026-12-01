// Community Reports module with offline cache fallback + mockup-style tappable category tiles.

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
    createdAt: raw.createdAt ?? null
  };
}

function buildPayload(formValues) {
  return {
    category: formValues.category,
    severity: Number(formValues.severity),
    description: formValues.description.trim(),
    latitude: Number(formValues.lat),
    longitude: Number(formValues.lng)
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
  const pickButton = document.getElementById("report-pick-btn");
  const submitButton = document.getElementById("report-submit");
  const message = document.getElementById("report-message");
  const reportsList = document.getElementById("reports-list");
  const counter = document.getElementById("description-counter");
  const catTiles = document.querySelectorAll(".cat-tile");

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
      document.getElementById(errorIds[key]).textContent = errors[key] || "";
    });
  }

  function getFormValues() {
    return {
      category: categoryInput.value,
      description: descriptionInput.value,
      severity: severityInput.value,
      lat: latitudeInput.value,
      lng: longitudeInput.value
    };
  }

  function updateCounter() {
    counter.textContent = `${descriptionInput.value.length}/500`;
  }

  function displayReports(reports) {
    reportsList.replaceChildren();

    if (reports.length === 0) {
      reportsList.textContent = "No community reports yet.";
      return;
    }

    reports.forEach(report => {
      const card = document.createElement("article");
      card.className = "report-card";

      const heading = document.createElement("h4");
      const category = REPORT_CATEGORIES.find(item => item.value === report.category);
      heading.textContent = category ? category.label : "Other";

      const severity = document.createElement("p");
      severity.textContent = `Severity ${report.severity} of 5 · Unverified community report`;

      const description = document.createElement("p");
      description.textContent = report.description;

      const date = document.createElement("p");
      const parsedDate = report.createdAt ? new Date(report.createdAt) : null;
      date.textContent =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toLocaleString()
          : "Date unavailable";

      card.append(heading, severity, description, date);
      reportsList.appendChild(card);
    });
  }

  async function loadReports(showError = true, source = "reports") {
    try {
      const result = await window.SafeRouteAPI.getReports({ limit: 500 });
      const normalizedReports = (Array.isArray(result.reports) ? result.reports : [])
        .map(normalizeReport)
        .filter(report => report !== null);

      if (window.SafeRouteOffline) window.SafeRouteOffline.cacheReports(normalizedReports);
      displayReports(normalizedReports);

      document.dispatchEvent(
        new CustomEvent("saferoute:reports-updated", {
          detail: { reports: normalizedReports, source }
        })
      );
      return true;
    } catch (error) {
      // Offline fallback: show cached reports on map & list so markers never vanish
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
      const payload = buildPayload(values);
      await window.SafeRouteAPI.submitReport(payload);

      form.reset();
      syncCategoryTiles();
      updateCounter();
      showErrors({});
      if (window.SafeRouteMap && typeof window.SafeRouteMap.clearPickerPin === "function") {
        window.SafeRouteMap.clearPickerPin();
      }

      showMessage("Report submitted successfully!", "success");
      await loadReports(false, "reports");
    } catch (error) {
      showMessage(error.message, "error");
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = "Submit Report";
    }
  });

  updateCounter();
  loadReports(true, "init");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startReports);
} else {
  startReports();
}
