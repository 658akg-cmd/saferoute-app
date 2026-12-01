/*
 * seed-demo.js: adds 4 clearly-labelled DEMO reports along the Indiranagar -> Domlur route.
 * Needs: SafeRoute unified server running on http://localhost:3000.
 * Run once:  node seed-demo.js     (safe to run again: skips if DEMO reports already exist)
 * These are NOT real community reports. Say so in the presentation.
 */
const BASE = process.env.SAFEROUTE_URL || "http://localhost:3000";

const ORIGIN = { lat: 12.9733, lon: 77.6405 };      // Indiranagar
const DESTINATION = { lat: 12.961, lon: 77.6387 };  // Domlur

const DEMOS = [
  { at: 0.2, category: "poor_lighting", severity: 3, description: "DEMO: Street lights not working on this stretch." },
  { at: 0.4, category: "unsafe_traffic", severity: 4, description: "DEMO: Fast traffic and no clear crossing." },
  { at: 0.6, category: "poor_lighting", severity: 2, description: "DEMO: Dim lighting after sunset." },
  { at: 0.8, category: "isolated_area", severity: 3, description: "DEMO: Quiet lane with few people at night." },
];

async function main() {
  const existingRes = await fetch(BASE + "/api/reports?limit=500");
  const existing = await existingRes.json();
  if (!existingRes.ok) throw new Error(existing.message || existing.error || "Could not read reports");
  if (Array.isArray(existing.reports) && existing.reports.some((r) => r.description.startsWith("DEMO:"))) {
    console.log("DEMO reports already exist, nothing added.");
    return;
  }

  const routeRes = await fetch(BASE + "/api/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin: ORIGIN, destination: DESTINATION }),
  });
  const routeJson = await routeRes.json();
  if (!routeJson.success) throw new Error("Route failed: " + routeJson.message);
  const coords = routeJson.data.geometry.coordinates; // GeoJSON: [lon, lat]

  for (const d of DEMOS) {
    const [lon, lat] = coords[Math.floor(coords.length * d.at)];
    const res = await fetch(BASE + "/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: d.category, severity: d.severity, description: d.description,
        latitude: Number((lat + 0.00008).toFixed(6)), longitude: Number(lon.toFixed(6)),
      }),
    });
    console.log(res.status, d.category, await res.text());
  }
}

main().catch((e) => { console.error("Seed failed:", e.message); process.exit(1); });
