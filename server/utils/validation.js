'use strict';
const { AppError } = require('./helpers');

const MAX_QUERY_LENGTH = 200;

function validateGeocodeQuery(raw) {
  if (raw === undefined || raw === null) {
    throw new AppError(400, 'EMPTY_QUERY', 'Please provide a location to search for (parameter "q").');
  }
  if (typeof raw !== 'string') {
    throw new AppError(400, 'INVALID_QUERY', 'The search query must be a single text value.');
  }
  // remove control characters, then trim and collapse spaces
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) {
    throw new AppError(400, 'EMPTY_QUERY', 'The search query is empty.');
  }
  if (cleaned.length > MAX_QUERY_LENGTH) {
    throw new AppError(400, 'INVALID_QUERY', `The search query is too long (max ${MAX_QUERY_LENGTH} characters).`);
  }
  if (!/[\p{L}\p{N}]/u.test(cleaned)) {
    throw new AppError(400, 'INVALID_QUERY', 'The search query must contain letters or numbers.');
  }
  return cleaned;
}

function parseCoordinate(value, label, min, max) {
  let v = value;
  if (typeof v === 'string' && v.trim() !== '') v = Number(v);
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new AppError(400, 'INVALID_COORDINATES', `${label} must be a valid number.`);
  }
  if (v < min || v > max) {
    throw new AppError(400, 'INVALID_COORDINATES', `${label} must be between ${min} and ${max}.`);
  }
  return v;
}

function parsePoint(point, label) {
  if (!point || typeof point !== 'object' || Array.isArray(point)) {
    throw new AppError(400, 'MISSING_FIELD', `${label} is required and must be an object with lat and lon.`);
  }
  const rawLon = point.lon !== undefined ? point.lon : point.lng;
  if (point.lat === undefined || rawLon === undefined) {
    throw new AppError(400, 'MISSING_FIELD', `${label} needs both lat and lon.`);
  }
  return {
    lat: parseCoordinate(point.lat, `${label}.lat`, -90, 90),
    lon: parseCoordinate(rawLon, `${label}.lon`, -180, 180),
  };
}

function validateRouteRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_BODY', 'Request body must be a JSON object with origin and destination.');
  }
  const origin = parsePoint(body.origin, 'origin');
  const destination = parsePoint(body.destination, 'destination');
  if (Math.abs(origin.lat - destination.lat) < 1e-6 && Math.abs(origin.lon - destination.lon) < 1e-6) {
    throw new AppError(400, 'SAME_LOCATION', 'Origin and destination are the same place.');
  }
  return { origin, destination };
}

module.exports = { validateGeocodeQuery, parseCoordinate, parsePoint, validateRouteRequest };
