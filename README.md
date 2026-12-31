# SafeRoute — Complete Desktop + Installable Mobile PWA

SafeRoute is a safety-aware pedestrian navigation app with **dual adaptive UI** (classic 2-column Desktop view on laptops + Dark Navy 4-tab Mobile App view on phones), **offline route survival**, and **PWA mobile installation**.

## Key Capabilities

- **Offline Route Survival & Saved History (`offline.js` + `sw.js`):** Every searched route (all 3–4 alternatives, geometries, safety scores, and map tiles) is automatically saved to the device. If internet drops mid-walk or the page reloads offline, your active route and up to 8 previous searches stay on screen.
- **Dual Desktop & Mobile Views:**
  - **Desktop (`> 860px`):** Classic 2-column localhost layout (left scrollable panel + full right map).
  - **Mobile (`≤ 860px`):** Dark Navy app layout with 4 bottom tabs (**Home**, **Safety**, **Report**, **Saved**), tappable hazard category tiles, and one-tap **Install App**.
- **Multi-Route Safest vs. Shortest Comparison:** Uses Valhalla alternates + parallel corridor via-points to find 3–4 distinct walking routes, scores them with `Score(R) = α·T(R) + β·S(R)`, and clearly separates **Safest Recommended** vs. **Shortest Option**.
- **Verification & Data Quality Engine:** Exponential time-decay `R(t) = e^(-λt)`, source credibility weights, duplicate clustering, conflict detection, and road-blockage hard constraints across 11 hazard categories.
- **Live Real-Time Layers:** Open-Meteo weather/waterlogging advisories, Google News RSS with NLP incident classification, Day/Night infrastructure scoring, and GeoJSON Pilot Boundary polygon.

## How to Run on Laptop & Share on Friends' Phones

### 1. Run on Laptop (Windows / VS Code)
```powershell
cd server
npm install
npm start
```
The terminal prints two links:
- **Laptop:** `http://localhost:3000`
- **Share on Phones (same Wi-Fi / mobile hotspot):** `http://<YOUR-LAN-IP>:3000`

### 2. Install as a Mobile App on Friends' Phones (PWA)
- **Same Wi-Fi / Hotspot (Instant Demo):** Open `http://<YOUR-LAN-IP>:3000` in Chrome (Android) or Safari (iPhone) → tap **Install App** (or Menu → **Add to Home Screen**). It installs with the SafeRoute icon and runs full-screen like a native app!
- **Share Anywhere on the Internet (Free Cloud Deploy):** Push this folder to GitHub and connect it to [Render](https://render.com/) (Web Service, Root Directory: `server`, Build: `npm install`, Start: `npm start`, Environment Variable: `VALHALLA_URL=https://valhalla1.openstreetmap.de`). Render gives you a free `https://...onrender.com` URL that anyone on Android or iPhone can install directly as an app.
