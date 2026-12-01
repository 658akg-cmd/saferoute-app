'use strict';
const config = require('../config');
const { AppError, TTLCache, createThrottle, fetchWithTimeout, readJson, isInPilotArea } = require('../utils/helpers');

const cache = new TTLCache(config.geocode.cacheTtlMs, config.geocode.cacheMax);
const schedule = createThrottle(config.geocode.minIntervalMs, config.geocode.maxQueue);

function normalizeKey(query) {
  return query.toLowerCase().replace(/\s+/g, ' ');
}

// Only these parts of Nominatim's "address" object are passed on to the frontend.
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
    // Short name: Nominatim's own "name" if present, else the first part of the full address.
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

/** `query` must already be validated. Returns { results, cached }. */
async function geocode(query) {
  const key = normalizeKey(query);
  const hit = cache.get(key);
  if (hit) return { results: hit, cached: true };

  const a = config.pilotArea;
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '5',
    addressdetails: '1',
    countrycodes: 'in',
    // viewbox = left,top,right,bottom. bounded=0 means "prefer", not "restrict".
    viewbox: `${a.minLon},${a.maxLat},${a.maxLon},${a.minLat}`,
    bounded: '0',
  });
  const url = `${config.nominatimUrl}/search?${params.toString()}`;

  // Runs inside the throttle queue. If an identical query finished while we were waiting
  // in the queue, reuse its cached answer instead of calling Nominatim again.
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
    // 403 usually means our User-Agent/usage was blocked; log it for the team, keep the client message generic.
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
}

module.exports = { geocode };
