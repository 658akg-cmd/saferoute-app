'use strict';
// Task 6: match reports to a route and summarise them honestly.
// This module never labels a route "safe". It reports what was found and,
// when there is too little data, says so explicitly.

const { CATEGORIES, ValidationError, boundingBox, haversineMeters } = require('./reportService');

const MIN_REPORTS_FOR_SUMMARY = 3;
const DEFAULT_BUFFER_M = 100;
const MIN_BUFFER_M = 10;
const MAX_BUFFER_M = 1000;
const MAX_ROUTE_POINTS = 5000;
const EARTH_RADIUS_M = 6371008.8;

const DISCLAIMER =
  'This is a summary of user-submitted reports only. It is not a safety rating ' +
  'and does not guarantee anything about this route.';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Route geometry format: an array of { lat, lng } points, at least 2. */
function validateRoute(route) {
  if (!Array.isArray(route)) throw new ValidationError('route must be an array of { lat, lng } points');
  if (route.length < 2) throw new ValidationError('route needs at least 2 points');
  if (route.length > MAX_ROUTE_POINTS) throw new ValidationError(`route may have at most ${MAX_ROUTE_POINTS} points`);
  route.forEach((p, i) => {
    const ok = p && typeof p === 'object' &&
      isNum(p.lat) && p.lat >= -90 && p.lat <= 90 &&
      isNum(p.lng) && p.lng >= -180 && p.lng <= 180;
    if (!ok) throw new ValidationError(`route point ${i} must be { lat: -90..90, lng: -180..180 }`);
  });
  return route.map((p) => ({ lat: p.lat, lng: p.lng }));
}

function validateBuffer(bufferMeters) {
  if (bufferMeters === undefined) return DEFAULT_BUFFER_M;
  if (!isNum(bufferMeters) || bufferMeters < MIN_BUFFER_M || bufferMeters > MAX_BUFFER_M) {
    throw new ValidationError(`bufferMeters must be a number from ${MIN_BUFFER_M} to ${MAX_BUFFER_M}`);
  }
  return bufferMeters;
}

/** Shortest distance in metres from point p to the segment a-b (local flat projection). */
function distanceToSegmentMeters(p, a, b) {
  const rad = Math.PI / 180;
  const cosLat = Math.cos(p.lat * rad);
  const toXY = (q) => ({
    x: (q.lng - p.lng) * rad * EARTH_RADIUS_M * cosLat,
    y: (q.lat - p.lat) * rad * EARTH_RADIUS_M,
  });
  const A = toXY(a), B = toXY(b); // p is the origin
  const dx = B.x - A.x, dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : -(A.x * dx + A.y * dy) / len2; // projection of origin onto AB
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(A.x + t * dx, A.y + t * dy);
}

function distanceToRouteMeters(p, route) {
  let best = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    best = Math.min(best, distanceToSegmentMeters(p, route[i], route[i + 1]));
  }
  return best;
}

function routeLengthMeters(route) {
  let total = 0;
  for (let i = 0; i < route.length - 1; i++) {
    total += haversineMeters(route[i].lat, route[i].lng, route[i + 1].lat, route[i + 1].lng);
  }
  return Math.round(total);
}

const label = (c) => c.replace(/_/g, ' ');

function buildSummary(status, count, buffer, counts) {
  const found = CATEGORIES.filter((c) => counts[c] > 0).map((c) => `${counts[c]} ${label(c)}`).join(', ');
  if (status === 'no_reports') {
    return `No reports were found within ${buffer} m of this route. That may mean nothing has ` +
      'happened here, or only that nobody has reported anything, so no conclusion can be drawn.';
  }
  if (status === 'insufficient_data') {
    return `Insufficient data: only ${count} report${count === 1 ? '' : 's'} within ${buffer} m of this route ` +
      `(at least ${MIN_REPORTS_FOR_SUMMARY} are needed before describing a pattern). Reported so far: ${found}.`;
  }
  return `${count} reports within ${buffer} m of this route: ${found}. ` +
    'Reports reflect only what people chose to submit, so the true picture may differ.';
}

/**
 * Analyse a route. Throws ValidationError for bad geometry or buffer.
 * @param db        better-sqlite3 database
 * @param input     { route: [{lat,lng},...], bufferMeters?: number }
 */
function analyzeRoute(db, input) {
  if (input === null || typeof input !== 'object') throw new ValidationError('Request body must be a JSON object');
  const route = validateRoute(input.route);
  const bufferMeters = validateBuffer(input.bufferMeters);

  // 1. Narrow with a parameterized bounding-box query around the whole route.
  const lats = route.map((p) => p.lat), lngs = route.map((p) => p.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const midLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  const pad = boundingBox(midLat, midLng, bufferMeters);
  const padLat = pad.maxLat - midLat;
  const padLng = pad.maxLng - midLng;
  const rows = db.prepare(
    `SELECT id, category, severity, latitude, longitude FROM SafetyReports
     WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?`
  ).all(Math.min(...lats) - padLat, Math.max(...lats) + padLat,
        Math.min(...lngs) - padLng, Math.max(...lngs) + padLng);

  // 2. Exact match: keep reports within bufferMeters of the route line.
  const matched = rows.filter((r) => !/^DEMO:/i.test(String(r.description || '').trim()) && Number(r.flags || 0) < 3)
    .filter((r) => distanceToRouteMeters({ lat: r.latitude, lng: r.longitude }, route) <= bufferMeters);

  // 3. Count by category (every category is listed, including zeros).
  const countsByCategory = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  matched.forEach((r) => { countsByCategory[r.category] += 1; });

  const reportCount = matched.length;
  const status = reportCount === 0 ? 'no_reports'
    : reportCount < MIN_REPORTS_FOR_SUMMARY ? 'insufficient_data'
    : 'reports_found';

  const severity = reportCount === 0 ? null : {
    average: Math.round((matched.reduce((s, r) => s + r.severity, 0) / reportCount) * 10) / 10,
    max: Math.max(...matched.map((r) => r.severity)),
  };

  return {
    status,
    reportCount,
    countsByCategory,
    severity,
    bufferMeters,
    routeLengthMeters: routeLengthMeters(route),
    minimumReportsForSummary: MIN_REPORTS_FOR_SUMMARY,
    summary: buildSummary(status, reportCount, bufferMeters, countsByCategory),
    disclaimer: DISCLAIMER,
  };
}

module.exports = {
  analyzeRoute, validateRoute, distanceToSegmentMeters, distanceToRouteMeters,
  MIN_REPORTS_FOR_SUMMARY, DISCLAIMER,
};
