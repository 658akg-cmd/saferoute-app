/* authEmergency.js: Encrypted Account Sign-In/Sign-Up, AES-256-GCM Emergency Contacts, and One-Tap SOS Help. */
(function () {
  const $ = (id) => document.getElementById(id);

  let currentUser = null;
  let lastSosData = null;

  function notifyAuthChanged() {
    const authBtn = $("auth-open-btn");
    if (authBtn) {
      if (currentUser) {
        const first = (currentUser.name || "Account").split(" ")[0];
        authBtn.textContent = first;
        authBtn.classList.add("signed-in");
      } else {
        authBtn.textContent = "Sign In";
        authBtn.classList.remove("signed-in");
      }
    }
    renderAuthModalBody();
    document.dispatchEvent(new CustomEvent("saferoute:auth-changed", { detail: { user: currentUser } }));
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.hidden = true;
  }

  // --- Auth Modal Rendering ---
  function renderAuthModalBody() {
    const loggedOutView = $("auth-logged-out");
    const loggedInView = $("auth-logged-in");
    if (!loggedOutView || !loggedInView) return;

    if (!currentUser) {
      loggedOutView.hidden = false;
      loggedInView.hidden = true;
      return;
    }

    loggedOutView.hidden = true;
    loggedInView.hidden = false;

    if ($("acc-name")) $("acc-name").textContent = currentUser.name;
    if ($("acc-email")) $("acc-email").textContent = currentUser.email;
    const trustPct = Math.round((currentUser.trustScore ?? 1) * 100);
    if ($("acc-trust")) {
      $("acc-trust").textContent = `Trust Score: ${trustPct}% · ${currentUser.reportCount || 0} reports`;
    }
    renderEmergencyContactsList();
  }

  function renderEmergencyContactsList() {
    const wrap = $("ec-list");
    if (!wrap) return;
    wrap.replaceChildren();
    const contacts = (currentUser && currentUser.emergencyContacts) || [];
    if (!contacts.length) {
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = "No emergency relatives saved yet. Add up to 3 trusted phone numbers (stored encrypted with AES-256-GCM).";
      wrap.appendChild(p);
      return;
    }
    contacts.forEach((c, idx) => {
      const row = document.createElement("div");
      row.className = "ec-item";
      const info = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `${c.name} (${c.relation || "Family"})`;
      const small = document.createElement("small");
      small.textContent = c.phone;
      info.append(strong, document.createElement("br"), small);

      const del = document.createElement("button");
      del.type = "button";
      del.className = "ghost loc-mini-btn danger-ghost";
      del.textContent = "Remove";
      del.addEventListener("click", async () => {
        const next = contacts.filter((_, i) => i !== idx);
        try {
          const data = await window.SafeRouteAPI.saveEmergencyContacts(next);
          currentUser = data.user;
          notifyAuthChanged();
          setAuthMsg("Emergency contact removed.", false);
        } catch (err) {
          setAuthMsg(err.message, true);
        }
      });
      row.append(info, del);
      wrap.appendChild(row);
    });
  }

  function setAuthMsg(text, isError) {
    const el = $("auth-msg");
    if (!el) return;
    el.textContent = text || "";
    el.style.color = isError ? "var(--error)" : "var(--teal)";
  }

  // Auth tab switching (Sign In vs Create Account)
  document.querySelectorAll("[data-auth-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.authTab;
      document.querySelectorAll("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      if ($("login-form")) $("login-form").hidden = mode !== "login";
      if ($("register-form")) $("register-form").hidden = mode !== "register";
      setAuthMsg("", false);
    });
  });

  // Login submit
  const loginForm = $("login-form");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthMsg("Signing in securely...", false);
      try {
        const data = await window.SafeRouteAPI.login({
          email: $("login-email").value.trim(),
          password: $("login-password").value,
        });
        currentUser = data.user;
        loginForm.reset();
        setAuthMsg("Signed in!", false);
        notifyAuthChanged();
        setTimeout(() => closeModal("auth-modal"), 450);
      } catch (err) {
        setAuthMsg(err.message, true);
      }
    });
  }

  // Register submit
  const regForm = $("register-form");
  if (regForm) {
    regForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      setAuthMsg("Encrypting account with scrypt & AES-256-GCM...", false);
      try {
        const data = await window.SafeRouteAPI.register({
          name: $("reg-name").value.trim(),
          email: $("reg-email").value.trim(),
          phone: $("reg-phone").value.trim(),
          password: $("reg-password").value,
        });
        currentUser = data.user;
        regForm.reset();
        setAuthMsg("Encrypted account created!", false);
        notifyAuthChanged();
      } catch (err) {
        setAuthMsg(err.message, true);
      }
    });
  }

  // Add Emergency Contact submit
  const ecForm = $("ec-form");
  if (ecForm) {
    ecForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!currentUser) return;
      const existing = Array.isArray(currentUser.emergencyContacts) ? [...currentUser.emergencyContacts] : [];
      if (existing.length >= 3) {
        setAuthMsg("You can save up to 3 emergency relatives.", true);
        return;
      }
      existing.push({
        name: $("ec-name").value.trim(),
        phone: $("ec-phone").value.trim(),
        relation: $("ec-relation").value.trim() || "Family",
      });
      setAuthMsg("Encrypting & saving contact...", false);
      try {
        const data = await window.SafeRouteAPI.saveEmergencyContacts(existing);
        currentUser = data.user;
        ecForm.reset();
        setAuthMsg("Relative saved with AES-256-GCM encryption!", false);
        notifyAuthChanged();
      } catch (err) {
        setAuthMsg(err.message, true);
      }
    });
  }

  // Logout
  const logoutBtn = $("logout-btn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      try { await window.SafeRouteAPI.logout(); } catch (_) {}
      currentUser = null;
      notifyAuthChanged();
      setAuthMsg("Signed out safely.", false);
    });
  }

  // --- One-Tap Emergency SOS Modal ---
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
    const contacts = (currentUser && currentUser.emergencyContacts) || [];
    const msg = buildSosMessage(coords);

    if (!contacts.length) {
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = currentUser
        ? "No relatives saved yet. Open your Account to add up to 3 encrypted emergency contacts."
        : "Sign in and save your relatives' phone numbers so you can alert them in 1 tap with your live GPS.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ghost";
      btn.style.marginTop = "6px";
      btn.textContent = currentUser ? "Add Relatives Now" : "Sign In to Add Relatives";
      btn.addEventListener("click", () => {
        closeModal("sos-modal");
        openModal("auth-modal");
      });
      wrap.append(p, btn);
      return;
    }

    // One-tap SMS all relatives
    const allPhones = contacts.map((c) => c.phone.replace(/[^\d+]/g, "")).filter(Boolean).join(",");
    if (allPhones) {
      const smsAll = document.createElement("a");
      smsAll.className = "sos-action-btn sms";
      smsAll.href = `sms:${allPhones}?body=${encodeURIComponent(msg)}`;
      smsAll.textContent = `Send Live GPS SMS to All (${contacts.length})`;
      wrap.appendChild(smsAll);
    }

    contacts.forEach((c) => {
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

      btns.append(callA, waA);
      row.append(nameEl, btns);
      wrap.appendChild(row);
    });
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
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

  async function openSosModal() {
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

  async function loadSosBackend(coords) {
    try {
      const data = await window.SafeRouteAPI.triggerSos(coords ? coords.lat : null, coords ? coords.lon : null);
      lastSosData = data;
      renderNearestFacilities(data);
    } catch (_) {
      renderNearestFacilities(null);
    }
  }

  // Wire header buttons & modal close buttons
  const authOpenBtn = $("auth-open-btn");
  if (authOpenBtn) authOpenBtn.addEventListener("click", () => openModal("auth-modal"));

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

  // Expose helper for reports.js & app.js
  window.SafeRouteAuth = {
    getUser: () => currentUser,
    openAuthModal: () => openModal("auth-modal"),
    openSosModal,
    getLastSos: () => lastSosData,
  };

  // Restore active encrypted session on page load
  (async function initSession() {
    try {
      const data = await window.SafeRouteAPI.getMe();
      currentUser = data && data.user ? data.user : null;
    } catch (_) {
      currentUser = null;
    }
    notifyAuthChanged();
  })();
})();
