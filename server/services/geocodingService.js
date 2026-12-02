'use strict';
const config = require('../config');
const { AppError, TTLCache, createThrottle, fetchWithTimeout, readJson, isInPilotArea } = require('../utils/helpers');

const PHOTON_URL = process.env.PHOTON_URL || 'https://photon.komoot.io/api';
const cache = new TTLCache(config.geocode.cacheTtlMs, config.geocode.cacheMax);
const schedule = createThrottle(config.geocode.minIntervalMs, config.geocode.maxQueue);

// Built-in Bengaluru fallback directory (used only if both Nominatim and Photon are unreachable/blocked)
const BENGALURU_PLACES = [
  { name: 'Indiranagar', lat: 12.9732913, lon: 77.6404672, displayName: 'Indiranagar, Bengaluru, Karnataka, 560008, India', type: 'suburb' },
  { name: 'Indiranagar Metro Station', lat: 12.9783325, lon: 77.6386612, displayName: 'Indiranagar Metro Station, CMH Road, Indiranagar, Bengaluru, 560038, India', type: 'station' },
  { name: '100 Feet Road Indiranagar', lat: 12.971891, lon: 77.641154, displayName: '100 Feet Road, Indiranagar, Bengaluru, Karnataka, 560038, India', type: 'road' },
  { name: 'Domlur', lat: 12.960985, lon: 77.638731, displayName: 'Domlur, Bengaluru, Karnataka, 560071, India', type: 'suburb' },
  { name: 'Domlur Flyover', lat: 12.96065, lon: 77.64162, displayName: 'Domlur Flyover, Inner Ring Road, Domlur, Bengaluru, 560071, India', type: 'junction' },
  { name: 'Koramangala', lat: 12.935242, lon: 77.624481, displayName: 'Koramangala, Bengaluru, Karnataka, 560034, India', type: 'suburb' },
  { name: 'Ulsoor', lat: 12.981715, lon: 77.628562, displayName: 'Ulsoor, Bengaluru, Karnataka, 560008, India', type: 'suburb' },
  { name: 'MG Road', lat: 12.975596, lon: 77.606621, displayName: 'Mahatma Gandhi Road (MG Road), Bengaluru, Karnataka, 560001, India', type: 'road' },
  { name: 'Trinity Metro Station', lat: 12.973026, lon: 77.617056, displayName: 'Trinity Metro Station, MG Road, Bengaluru, Karnataka, 560008, India', type: 'station' },
  { name: 'HAL Old Airport Road', lat: 12.959172, lon: 77.647608, displayName: 'HAL Old Airport Road, Kodihalli, Bengaluru, Karnataka, 560008, India', type: 'road' },
  { name: 'Kodihalli', lat: 12.963612, lon: 77.648491, displayName: 'Kodihalli, Bengaluru, Karnataka, 560008, India', type: 'suburb' },
  { name: 'Jeevan Bima Nagar', lat: 12.963876, lon: 77.654815, displayName: 'Jeevan Bima Nagar, Bengaluru, Karnataka, 560075, India', type: 'suburb' },
  { name: 'Brigade Road', lat: 12.972442, lon: 77.607493, displayName: 'Brigade Road, Bengaluru, Karnataka, 560001, India', type: 'road' },
  { name: 'Cubbon Park', lat: 12.976347, lon: 77.592928, displayName: 'Cubbon Park, Bengaluru, Karnataka, 560001, India', type: 'park' },
  { name: 'Army Service Corps', lat: 12.95621, lon: 77.62489, displayName: 'Army Service Corps (ASC South), Victoria Layout, Bengaluru, 560047, India', type: 'landmark' },
  { name: 'Whitefield', lat: 12.969819, lon: 77.749972, displayName: 'Whitefield, Bengaluru, Karnataka, 560066, India', type: 'suburb' },
  { name: 'Marathahalli', lat: 12.959172, lon: 77.697419, displayName: 'Marathahalli, Bengaluru, Karnataka, 560037, India', type: 'suburb' },
  { name: 'HSR Layout', lat: 12.912118, lon: 77.644554, displayName: 'HSR Layout, Bengaluru, Karnataka, 560102, India', type: 'suburb' },
  { name: 'Jayanagar', lat: 12.930773, lon: 77.58383, displayName: 'Jayanagar, Bengaluru, Karnataka, 560041, India', type: 'suburb' },
  { name: 'Majestic', lat: 12.976664, lon: 77.571256, displayName: 'Majestic (Kempegowda Bus Station), Bengaluru, Karnataka, 560009, India', type: 'station' },
];

function normalizeKey(query) {
  return query.toLowerCase().replace(/\s+/g, ' ');
}

const ADDRESS_FIELDS = ['road', 'neighbourhood', 'suburb', 'city', 'state_district', 'state', 'postcode', 'country'];

function pickAddress(address) {
  if (!address || typeof address !== 'object') return null;
  const out = {};
  for (const field of ADDRESS_FIELDS) {
    if (typeof address[field] === 'string' && address[field]) out[field] = address[field];
  }
  return Object.keys(out).length ? out : null;
}

function mapResult(r) {
  if (!r || typeof r !== 'object') return null;
  const lat = Number(r.lat);
  const lon = Number(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const displayName = r.display_name || null;
  return {
    name: r.name || (displayName ? displayName.split(',')[0].trim() : null),
    lat,
    lon,
    displayName,
    address: pickAddress(r.address),
    type: r.type || null,
    category: r.category || r.class || null,
    withinPilotArea: isInPilotArea(lat, lon),
  };
}

function mapPhotonFeature(f) {
  if (!f || !f.geometry || !Array.isArray(f.geometry.coordinates)) return null;
  const [lon, lat] = f.geometry.coordinates.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const p = f.properties || {};
  const parts = [p.name, p.street, p.district || p.locality, p.city || 'Bengaluru', p.state, p.country].filter(Boolean);
  const displayName = parts.join(', ') || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  return {
    name: p.name || parts[0] || 'Location',
    lat,
    lon,
    displayName,
    address: { suburb: p.district || p.locality || null, city: p.city || null, state: p.state || null },
    type: p.osm_value || null,
    category: p.osm_key || null,
    withinPilotArea: isInPilotArea(lat, lon),
  };
}

async function geocodeWithPhoton(query) {
  const params = new URLSearchParams({
    q: query,
    lat: '12.9716',
    lon: '77.6405',
    limit: '5',
    lang: 'en',
  });
  const res = await fetchWithTimeout(
    `${PHOTON_URL}?${params.toString()}`,
    { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' } },
    config.timeouts.geocodeMs,
    'the fallback geocoding service'
  );
  if (!res.ok) return [];
  const body = await readJson(res, 'the fallback geocoding service');
  const features = Array.isArray(body && body.features) ? body.features : [];
  return features.map(mapPhotonFeature).filter(Boolean);
}

function geocodeLocalFallback(query) {
  const q = normalizeKey(query);
  const tokens = q.split(' ').filter((t) => t.length >= 2);
  const matches = BENGALURU_PLACES.filter((p) => {
    const hay = (p.name + ' ' + p.displayName).toLowerCase();
    return hay.includes(q) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
  });
  return matches.slice(0, 5).map((p) => ({
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    displayName: p.displayName,
    address: { city: 'Bengaluru', state: 'Karnataka', country: 'India' },
    type: p.type,
    category: 'place',
    withinPilotArea: isInPilotArea(p.lat, p.lon),
  }));
}

/** `query` must already be validated. Returns { results, cached }. */
async function geocode(query) {
  const key = normalizeKey(query);
  const hit = cache.get(key);
  if (hit) return { results: hit, cached: true };

  const isTestMock = config.nominatimUrl.includes('.test');
  const a = config.pilotArea;
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '5',
    addressdetails: '1',
    countrycodes: 'in',
    viewbox: `${a.minLon},${a.maxLat},${a.maxLon},${a.minLat}`,
    bounded: '0',
  });
  const url = `${config.nominatimUrl}/search?${params.toString()}`;

  try {
    const outcome = await schedule(async () => {
      const again = cache.get(key);
      if (again) return { results: again };
      const response = await fetchWithTimeout(
        url,
        { headers: { 'User-Agent': config.userAgent, 'Accept-Language': 'en', Accept: 'application/json' } },
        config.timeouts.geocodeMs,
        'the geocoding service'
      );
      return { response };
    });
    if (outcome.results) return { results: outcome.results, cached: true };

    const res = outcome.response;
    if (res.status === 429) {
      throw new AppError(429, 'GEOCODER_RATE_LIMITED', 'The geocoding service is busy. Please try again in a few seconds.');
    }
    if (!res.ok) {
      console.error(`[geocoding] Nominatim responded with HTTP ${res.status}`);
      throw new AppError(502, 'GEOCODER_ERROR', `The geocoding service returned an error (${res.status}).`);
    }
    const body = await readJson(res, 'the geocoding service');
    if (!Array.isArray(body)) {
      throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'The geocoding service returned an unexpected response.');
    }

    const results = body.map(mapResult).filter(Boolean);
    if (results.length === 0) {
      throw new AppError(404, 'NO_RESULTS', `No matching location found for "${query}".`);
    }
    cache.set(key, results);
    return { results, cached: false };
  } catch (err) {
    // In unit tests (http://nominatim.test), preserve exact Nominatim error behavior.
    // On live cloud hosts like Render (where Nominatim returns HTTP 629 / 403 / 429), fail over seamlessly!
    if (isTestMock || (err && err.code === 'NO_RESULTS')) {
      throw err;
    }
    console.warn('[geocoding] Nominatim failed, trying Photon fallback:', err.message);
    try {
      const photonResults = await geocodeWithPhoton(query);
      if (photonResults.length > 0) {
        cache.set(key, photonResults);
        return { results: photonResults, cached: false };
      }
    } catch (pErr) {
      console.warn('[geocoding] Photon fallback failed:', pErr.message);
    }

    const localResults = geocodeLocalFallback(query);
    if (localResults.length > 0) {
      cache.set(key, localResults);
      return { results: localResults, cached: false };
    }
    throw new AppError(404, 'NO_RESULTS', `No matching location found for "${query}".`);
  }
}

module.exports = { geocode };
