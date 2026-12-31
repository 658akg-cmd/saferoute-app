/* routeCards.js: Quick-Pick Bar, Route Comparison Table, Route Cards & Selected Route Summary */
(function () {
  const $ = (id) => document.getElementById(id);

  function create({ state, formatDistance, formatMins, selectRoute, categoryLabel, renderDirectionsChart, updateLiveNavigation, renderSafety, renderInfraSafety }) {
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
    $("qp-shortest-sub").textContent = formatMins(shortest.durationSeconds) + " · " + (shortest.combinedScore == null ? "Not enough data" : "Score " + shortest.combinedScore + "/100");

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
      scoreSpan.textContent = tier === "limited" ? "No safety data" : ("Score: " + alt.combinedScore + "/100");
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

      if (alt.evidenceSummary) {
        const ev = document.createElement("div");
        ev.className = "rc-evidence note";
        ev.textContent = "Evidence: " + alt.evidenceSummary;
        card.appendChild(ev);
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
      if (tier === "limited") {
        scorePill.hidden = true;
      } else {
        scorePill.hidden = false;
        scorePill.textContent = alt.unmappedPct > 0
          ? "Score " + alt.combinedScore + "/100 (" + (100 - alt.unmappedPct) + "% mapped)"
          : "Score " + alt.combinedScore + "/100";
      }
      const legend = document.querySelector(".route-color-key");
      if (legend) {
        const dots = legend.querySelectorAll("span");
        dots.forEach((sp) => {
          const isLim = Boolean(sp.querySelector(".rck-dot.lim"));
          sp.hidden = tier === "limited" ? !isLim : false;
        });
      }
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



    return {
      renderQuickPicks,
      renderComparisonTable,
      renderComparisonCards,
      renderSelectedRouteDetails,
    };
  }

  window.SafeRouteRouteCards = { create };
})();
