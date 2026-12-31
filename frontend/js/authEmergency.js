/* authEmergency.js: One-Tap Emergency SOS Help + On-Device Trusted Relatives (100% private in browser, zero login needed). */
(function () {
  const $ = (id) => document.getElementById(id);
  const CONTACTS_KEY = "saferoute_emergency_contacts_v1";

  function loadContacts() {
    try {
      const list = JSON.parse(localStorage.getItem(CONTACTS_KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function saveContacts(list) {
    try {
      localStorage.setItem(CONTACTS_KEY, JSON.stringify(list.slice(0, 3)));
    } catch (_) {}
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.hidden = true;
  }

  function getBestCoords() {
    if (window.SafeRouteLocation && typeof window.SafeRouteLocation.getLastFix === "function") {
      const fix = window.SafeRouteLocation.getLastFix();
      if (fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lon)) return fix;
    }
    return null;
  }

  function buildSosMessage(coords) {
    if (coords) {
      return `SOS EMERGENCY! I need help right now. My live GPS location: https://maps.google.com/?q=${coords.lat.toFixed(6)},${coords.lon.toFixed(6)} (via SafeRoute)`;
    }
    return "SOS EMERGENCY! I need help right now. Please call me immediately (via SafeRoute).";
  }

  function renderSosRelatives(coords) {
    const wrap = $("sos-relatives-list");
    if (!wrap) return;
    wrap.replaceChildren();
    const contacts = loadContacts();
    const msg = buildSosMessage(coords);

    if (!contacts.length) {
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = "No relatives saved yet. Add up to 3 phone numbers below (saved privately on this device only).";
      wrap.appendChild(p);
      return;
    }

    const allPhones = contacts.map((c) => c.phone.replace(/[^\d+]/g, "")).filter(Boolean).join(",");
    if (allPhones) {
      const smsAll = document.createElement("a");
      smsAll.className = "sos-action-btn sms";
      smsAll.href = `sms:${allPhones}?body=${encodeURIComponent(msg)}`;
      smsAll.textContent = `Send Live GPS SMS to All (${contacts.length})`;
      wrap.appendChild(smsAll);
    }

    contacts.forEach((c, idx) => {
      const cleanNum = c.phone.replace(/[^\d+]/g, "");
      const waNum = cleanNum.replace(/^\+/, "");
      const row = document.createElement("div");
      row.className = "sos-rel-row";

      const nameEl = document.createElement("div");
      nameEl.innerHTML = `<strong>${escapeHtml(c.name)}</strong> <small class="note">(${escapeHtml(c.relation || "Family")})</small>`;

      const btns = document.createElement("div");
      btns.className = "sos-rel-btns";

      const callA = document.createElement("a");
      callA.className = "sos-mini-link call";
      callA.href = `tel:${cleanNum}`;
      callA.textContent = "Call";

      const waA = document.createElement("a");
      waA.className = "sos-mini-link wa";
      waA.href = `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`;
      waA.target = "_blank";
      waA.rel = "noopener noreferrer";
      waA.textContent = "WhatsApp";

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "ghost loc-mini-btn danger-ghost";
      rmBtn.textContent = "✕";
      rmBtn.title = "Remove contact";
      rmBtn.addEventListener("click", () => {
        const next = loadContacts().filter((_, i) => i !== idx);
        saveContacts(next);
        renderSosRelatives(getBestCoords());
      });

      btns.append(callA, waA, rmBtn);
      row.append(nameEl, btns);
      wrap.appendChild(row);
    });
  }

  function renderNearestFacilities(data) {
    const wrap = $("sos-nearby-list");
    if (!wrap) return;
    wrap.replaceChildren();
    const items = [
      ...((data && data.nearestPolice) || []).map((f) => ({ ...f, badge: "Police" })),
      ...((data && data.nearestHospitals) || []).map((f) => ({ ...f, badge: "Hospital" })),
    ];
    if (!items.length) {
      wrap.textContent = "Call 112 (Police/Emergency) or 108 (Ambulance) immediately.";
      return;
    }
    items.forEach((f) => {
      const row = document.createElement("div");
      row.className = "sos-rel-row";

      const info = document.createElement("div");
      const dist = f.distanceMeters < 1000 ? `${f.distanceMeters} m` : `${(f.distanceMeters / 1000).toFixed(1)} km`;
      info.innerHTML = `<span class="rc-badge">${escapeHtml(f.badge)}</span> <strong>${escapeHtml(f.name)}</strong> <small class="note">· ${dist}</small>`;

      const goBtn = document.createElement("button");
      goBtn.type = "button";
      goBtn.className = "ghost loc-mini-btn";
      goBtn.textContent = "Route Here";
      goBtn.addEventListener("click", () => {
        closeModal("sos-modal");
        document.dispatchEvent(new CustomEvent("saferoute:route-to-emergency", { detail: f }));
      });

      row.append(info, goBtn);
      wrap.appendChild(row);
    });
  }

  async function loadSosBackend(coords) {
    try {
      const data = await window.SafeRouteAPI.triggerSos(coords ? coords.lat : null, coords ? coords.lon : null);
      renderNearestFacilities(data);
    } catch (_) {
      renderNearestFacilities(null);
    }
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const m = $("sos-modal");
      if (m && !m.hidden) closeModal("sos-modal");
    }
  });

  function openSosModal() {
    openModal("sos-modal");
    const statusEl = $("sos-gps-status");
    const coords = getBestCoords();

    if (coords) {
      if (statusEl) statusEl.textContent = `Live GPS ready: ${coords.lat.toFixed(5)}, ${coords.lon.toFixed(5)}`;
      renderSosRelatives(coords);
      loadSosBackend(coords);
      return;
    }

    if (statusEl) statusEl.textContent = "Getting your live GPS location for SOS alert...";
    renderSosRelatives(null);
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          if (statusEl) statusEl.textContent = `Live GPS locked: ${fix.lat.toFixed(5)}, ${fix.lon.toFixed(5)}`;
          if (window.SafeRouteMap && window.SafeRouteMap.showUserLocation) {
            window.SafeRouteMap.showUserLocation(fix.lat, fix.lon, pos.coords.accuracy || 0);
          }
          renderSosRelatives(fix);
          loadSosBackend(fix);
        },
        () => {
          if (statusEl) statusEl.textContent = "GPS unavailable — you can still call 112 / 100 / 108 or message relatives right now.";
          loadSosBackend(null);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
    } else {
      loadSosBackend(null);
    }
  }

  const sosContactForm = $("sos-ec-form");
  if (sosContactForm) {
    sosContactForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = ($("sos-ec-name").value || "").trim();
      const phone = ($("sos-ec-phone").value || "").trim();
      const relation = ($("sos-ec-relation").value || "Family").trim();
      if (name.length < 2 || !/^[+\d\s()-]{7,20}$/.test(phone)) return;
      const list = loadContacts();
      if (list.length >= 3) return;
      list.push({ name, phone, relation });
      saveContacts(list);
      sosContactForm.reset();
      renderSosRelatives(getBestCoords());
    });
  }

  const sosOpenBtn = $("sos-open-btn");
  if (sosOpenBtn) sosOpenBtn.addEventListener("click", openSosModal);

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".sr-modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  window.SafeRouteAuth = { openSosModal };
})();
