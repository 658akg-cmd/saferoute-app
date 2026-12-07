# SafeRoute — Safety-Aware Pedestrian Navigation System (Web + Installable PWA)

**Live App:** [https://saferoute-app-yvar.onrender.com](https://saferoute-app-yvar.onrender.com)  
*(Hosted on Render's free tier — if the server has been idle for ~15 minutes, the first load may take ~30–50 seconds to wake up, then runs normally.)*

SafeRoute is a safety-aware pedestrian navigation Progressive Web App (PWA) with a **dual adaptive UI** (classic 2-column Desktop view + Dark Navy 4-tab Mobile App view with a clean **`☰` Side Drawer**), **multi-city expansion support**, **live GPS path tracking**, **offline turn-by-turn landmark directions**, and **one-tap Emergency SOS**.

---

## Multi-City Support (Expansion Model)

Switch seamlessly between regions anytime from the **`☰` Side Drawer** (with strict city-level isolation across search, saved routes, map hubs, community reports, live weather, and local news):

- **IIIT Raichur & Raichur Main City (`Expansion Beta`):** Covers IIIT Raichur Permanent Campus (Wadavatti, Gadwal Road), Raichur Central Bus Stand, Raichur Junction Railway Station, Main City (Gunj), RIMS Hospital, Navodaya Hospital, and GEC Yeramarus — with 1-tap quick destination chips and an automatic **Limited-Data Safety Protocol Disclaimer** so unmapped roads are never falsely labeled "Safest".
- **Bengaluru — Indiranagar–Domlur (`Full Pilot`):** High-detail pilot area backed by **803 pre-mapped OpenStreetMap safety infrastructure features** (streetlights, police stations, hospitals, clinics, and hazard segments).

---

## Key Capabilities

- **Single-Button Live GPS & Off-Route Alerts (`location.js` + `map.js`):** Tap **Fetch my location** to lock GPS, drop a pulsing blue dot, and automatically start live path tracking. Computes Haversine distance on every GPS update and warns **Off Route** if you drift more than **55 m** from your planned path.
- **Offline Turn-by-Turn Landmark Directions & Route Survival (`offline.js` + `sw.js`):** Every route generates a numbered directions chart enriched with nearby real landmarks (≤ 180 m). Your active route, up to **8 recent searches per city**, directions chart, and visited OpenStreetMap tiles are cached automatically so navigation survives sudden internet loss.
- **Multi-Route Safest vs. Shortest Comparison (`routeComparisonService.js`):** Uses Valhalla pedestrian routing (`alternates: 2`) + perpendicular corridor via-points (with automatic **OSRM** pedestrian failover) and ranks options using `Cost(R) = α·T_norm(R) + β·S_norm(R) + H_block`, alongside Day/Night 100 m segment scoring and **Severe Segment Alerts** (`< 50/100`).
- **Privacy-by-Design Community Reports (`reportService.js` + `verificationService.js`):**
  - **Zero-PII on Server:** No forced login wall; reporters can post with an optional name or **Anonymously**.
  - **Spatio-Temporal GPS Presence Verification:** Privately checks the user's local browser GPS breadcrumb trail using `V(d, Δt) = exp(-d² / 2σ²) · exp(-λ_c · Δt)` with category-specific windows (**4 h** fast hazards, **8 h** night/personal safety, **12 h** physical infrastructure) so users never have to stop in dark or isolated lanes to verify a report.
  - **Optional Photo Verification & Anti-Spam:** Client-side image compression + server-side **SHA-256 duplicate photo blocking**, exponential freshness decay `R(t) = e^(-λt)`, 75 m / 48 h duplicate clustering, conflict detection, and community flagging across 11 hazard categories.
- **One-Tap Emergency SOS (`authEmergency.js` + `emergencyRoutes.js`):** Always accessible from the red **SOS** header button — instant offline `tel:` calls (**112**, **100 Police**, **108 Ambulance**, **1091 Women Helpline**), up to **3 trusted relatives saved privately on-device** (1-tap Live GPS SMS & WhatsApp), and nearest Police Stations & Hospitals with **Route Here**.
- **Live Weather, Local News & Resilient Geocoding:** Real-time **Open-Meteo** rainfall/flood advisories, **Google News RSS** with NLP incident classification (Raichur & Bengaluru), and multi-tier geocoding (**Verified Local Directory → Nominatim → Photon**).

---

## Install as a Mobile App (PWA)

1. Open **[https://saferoute-app-yvar.onrender.com](https://saferoute-app-yvar.onrender.com)** in Chrome (Android) or Safari (iPhone).
2. Open the **`☰` Menu** and tap **Install SafeRoute App** (or use browser Menu / Share → **Add to Home Screen**).
3. SafeRoute installs full-screen with its app icon and automatically hides the install button once installed.

---

## Run Locally (Development & Testing)

```powershell
cd server
npm install
npm start

