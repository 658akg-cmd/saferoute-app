'use strict';
const config = require('../config');

/** An error we raise on purpose, with an HTTP status and a machine-readable code. */
class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

/** Express 4 does not catch rejected promises by itself. This wrapper forwards them to the error handler. */
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

function sendSuccess(res, data, message = 'Request completed successfully', status = 200) {
  return res.status(status).json({ success: true, data, message });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Small in-memory cache with expiry and a size cap (oldest entry is dropped first). */
class TTLCache {
  constructor(ttlMs, maxEntries) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.map = new Map();
  }
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt < Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key, value) {
    if (this.map.size >= this.maxEntries) {
      this.map.delete(this.map.keys().next().value);
    }
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

/**
 * Runs tasks one at a time with a minimum gap between them.
 * Used so we never send Nominatim more than ~1 request per second.
 */
function createThrottle(minIntervalMs, maxQueue = 10) {
  let chain = Promise.resolve();
  let nextAllowedAt = 0;
  let pending = 0;
  return function schedule(task) {
    if (pending >= maxQueue) {
      return Promise.reject(
        new AppError(429, 'TOO_MANY_REQUESTS', 'Too many lookups in progress. Please try again in a moment.')
      );
    }
    pending += 1;
    const run = chain.then(async () => {
      const wait = Math.max(0, nextAllowedAt - Date.now());
      if (wait > 0) await sleep(wait);
      nextAllowedAt = Date.now() + minIntervalMs;
      return task();
    });
    chain = run.catch(() => {});
    return run.finally(() => {
      pending -= 1;
    });
  };
}

/** fetch with a hard timeout. Converts network problems into clean AppErrors. */
async function fetchWithTimeout(url, options, timeoutMs, serviceName) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new AppError(504, 'UPSTREAM_TIMEOUT', `${serviceName} took too long to respond.`);
    }
    throw new AppError(502, 'UPSTREAM_UNREACHABLE', `Could not reach ${serviceName}.`);
  }
}

async function readJson(res, serviceName) {
  try {
    return await res.json();
  } catch {
    throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', `${serviceName} returned an unreadable response.`);
  }
}

/** Rejects if the promise does not settle within ms. */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Decodes an encoded polyline (Google format). Valhalla uses precision 6.
 * Returns an array of [lat, lon] pairs.
 */
function decodePolyline(str, precision = 6) {
  const factor = 10 ** precision;
  const coords = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < str.length) {
    for (let axis = 0; axis < 2; axis += 1) {
      let result = 0;
      let shift = 0;
      let byte;
      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lon += delta;
    }
    coords.push([lat / factor, lon / factor]);
  }
  return coords;
}

/** GeoJSON wants [longitude, latitude]. Our decoded points are [lat, lon], so we swap here. */
function toGeoJsonLine(latLonPoints) {
  return { type: 'LineString', coordinates: latLonPoints.map(([lat, lon]) => [lon, lat]) };
}

function isInPilotArea(lat, lon) {
  const boxes = [config.pilotArea, config.secondaryPilotArea].filter(Boolean);
  return boxes.some((b) => lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon);
}

module.exports = {
  AppError,
  asyncHandler,
  sendSuccess,
  TTLCache,
  createThrottle,
  fetchWithTimeout,
  readJson,
  withTimeout,
  decodePolyline,
  toGeoJsonLine,
  isInPilotArea,
};
