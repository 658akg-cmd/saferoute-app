'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const { attachUser } = require('../middleware/authMiddleware');
const { logUserSos } = require('../services/authService');

const router = express.Router();

const INFRA_GEOJSON_PATH =
  process.env.INFRA_GEOJSON_PATH ||
  path.join(__dirname, '..', 'data', 'processed', 'all_safety_infrastructure.geojson');

const HELPLINES_INDIA = [
  { label: 'National Emergency (All-in-One)', number: '112', type: 'all' },
  { label: 'Police', number: '100', type: 'police' },
  { label: 'Ambulance', number: '108', type: 'ambulance' },
  { label: 'Women Helpline', number: '1091', type: 'women' },
];


const RAICHUR_EMERGENCY_FACILITIES = [
  // Verified via Wikimapia (16°12'9"N 77°21'21"E)
  { name: 'Sadar Bazar Police Station, Raichur', category: 'police_station', lat: 16.20250, lon: 77.35583, verifiedCoords: true },
  // Approximate locality coordinates — verify exact entrance on map
  { name: 'Netaji Nagar Police Station, Raichur (approx.)', category: 'police_station', lat: 16.2056, lon: 77.3502, verifiedCoords: false },
  // Verified via Wikidata Q84015099 (16°13'48.14"N, 77°21'24.66"E)
  { name: 'RIMS Hospital (Raichur Institute of Medical Sciences)', category: 'hospital', lat: 16.23004, lon: 77.35685, verifiedCoords: true },
  // Mantralayam Road, Navodaya Nagar (approximate entrance)
  { name: 'Navodaya Medical College Hospital, Raichur (approx.)', category: 'hospital', lat: 16.1835, lon: 77.3720, verifiedCoords: false },
  // P0 #3: Campus security is NOT a police station — separate category!
  { name: 'IIIT Raichur Main Gate Security (Campus Security — Not Police)', category: 'campus_security', lat: 16.19415, lon: 77.44011, verifiedCoords: true },
];

let cachedFacilities = null;

function loadEmergencyFacilities() {
  if (cachedFacilities) return cachedFacilities;
  try {
    if (!fs.existsSync(INFRA_GEOJSON_PATH)) return [];
    const raw = JSON.parse(fs.readFileSync(INFRA_GEOJSON_PATH, 'utf8'));
    const list = [...RAICHUR_EMERGENCY_FACILITIES];
    (raw.features || []).forEach((f) => {
      const cat = f && f.properties && f.properties.category;
      if (cat !== 'police_station' && cat !== 'hospital' && cat !== 'clinic') return;
      const name = (f.properties.name || '').trim();
      if (!name || !f.geometry) return;
      let lat = null;
      let lon = null;
      if (f.geometry.type === 'Point' && Array.isArray(f.geometry.coordinates)) {
        lon = f.geometry.coordinates[0];
        lat = f.geometry.coordinates[1];
      } else if (f.geometry.type === 'Polygon' && Array.isArray(f.geometry.coordinates?.[0]?.[0])) {
        lon = f.geometry.coordinates[0][0][0];
        lat = f.geometry.coordinates[0][0][1];
      }
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        list.push({ name, category: cat, lat, lon });
      }
    });
    cachedFacilities = list;
    return list;
  } catch (_) {
    return [];
  }
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestByCategory(lat, lon) {
  const list = loadEmergencyFacilities();
  const withDist = list.map((f) => ({ ...f, distanceMeters: Math.round(haversineM(lat, lon, f.lat, f.lon)) }));
  withDist.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return {
    nearestPolice: withDist.filter((f) => f.category === 'police_station').slice(0, 2),
    nearestHospitals: withDist.filter((f) => f.category === 'hospital' || f.category === 'clinic').slice(0, 2),
    nearestCampusSecurity: withDist.filter((f) => f.category === 'campus_security').slice(0, 1),
  };
}

router.get('/nearby', (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const useLat = Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : 16.19415;
  const useLon = Number.isFinite(lon) && Math.abs(lon) <= 180 ? lon : 77.44011;
  const nearest = findNearestByCategory(useLat, useLon);
  res.json({
    success: true,
    data: {
      location: { lat: useLat, lon: useLon },
      helplines: HELPLINES_INDIA,
      ...nearest,
    },
    message: 'Nearest emergency services loaded.',
  });
});

router.post('/sos', attachUser, (req, res) => {
  const lat = Number(req.body && req.body.lat);
  const lon = Number(req.body && req.body.lon);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
  if (req.user && hasCoords) {
    logUserSos(req.user.id, lat, lon);
  }
  const nearest = findNearestByCategory(hasCoords ? lat : 16.19415, hasCoords ? lon : 77.44011);
  const mapsUrl = hasCoords ? `https://maps.google.com/?q=${lat.toFixed(6)},${lon.toFixed(6)}` : '';
  const alertText = hasCoords
    ? `SOS EMERGENCY! I need help right now. My live GPS location: ${mapsUrl} (sent via SafeRoute)`
    : `SOS EMERGENCY! I need help right now. Please call me immediately (sent via SafeRoute).`;

  res.json({
    success: true,
    data: {
      alertText,
      mapsUrl,
      helplines: HELPLINES_INDIA,
      emergencyContacts: req.user ? req.user.emergencyContacts : [],
      ...nearest,
    },
    message: 'SOS alert prepared.',
  });
});

module.exports = router;
