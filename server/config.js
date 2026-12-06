'use strict';
require('dotenv').config();

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

module.exports = {
  port: num(process.env.PORT, 3000),
  nominatimUrl: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  valhallaUrl: process.env.VALHALLA_URL || 'http://localhost:8002',
  userAgent:
    process.env.NOMINATIM_USER_AGENT ||
    'SafeRoute-College-Project/1.0 (contact: your-email@example.com)',
  frontendOrigins: (
    process.env.FRONTEND_ORIGINS ||
    'http://localhost:5500,http://127.0.0.1:5500,http://localhost:3000'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  bodyLimit: '10kb',
  timeouts: { geocodeMs: 8000, routeMs: 15000, safetyMs: 3000 },
  geocode: {
    cacheTtlMs: 24 * 60 * 60 * 1000,
    cacheMax: 500,
    // Nominatim policy: max 1 request per second
    minIntervalMs: num(process.env.NOMINATIM_MIN_INTERVAL_MS, 1100),
    maxQueue: 10,
  },
  // Enforced IIIT Raichur Campus (Wadavatti, Gadwal Rd) & Raichur Main City service zone
  pilotArea: { minLat: 16.16, maxLat: 16.26, minLon: 77.31, maxLon: 77.47 },
  secondaryPilotArea: { minLat: 12.91, maxLat: 13.02, minLon: 77.57, maxLon: 77.69 },
};
