'use strict';
// Tasks 4 and 5: validation, insertion and retrieval of safety reports.
// Every SQL statement uses ? placeholders (parameterized), never string concatenation.

const CATEGORIES = [
  'poor_lighting',
  'harassment',
  'theft',
  'isolated_area',
  'unsafe_traffic',
  'pothole',
  'road_damage',
  'waterlogging',
  'road_blockage',
  'construction',
  'other',
];
const MAX_DESCRIPTION = 500;
const MAX_RADIUS_KM = 50;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const EARTH_RADIUS_M = 6371008.8;

class ValidationError extends Error {
  constructor(errors) {
    super('Validation failed');
    this.name = 'ValidationError';
    this.errors = Array.isArray(errors) ? errors : [errors];
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Great-circle distance in metres between two lat/lng points (haversine). */
function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Rough lat/lng box around a point; used only to narrow the SQL query. */
function boundingBox(lat, lng, radiusM) {
  const dLat = (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
  const cos = Math.max(Math.cos((lat * Math.PI) / 180), 1e-6);
  const dLng = dLat / cos;
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/** Task 4 validation. Returns the cleaned value or throws ValidationError. */
function validateReport(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  const errors = [];
  const { category, severity, latitude, longitude } = body;
  let { description } = body;

  if (typeof category !== 'string' || !CATEGORIES.includes(category)) {
    errors.push(`category must be one of: ${CATEGORIES.join(', ')}`);
  }
  if (!Number.isInteger(severity) || severity < 1 || severity > 5) {
    errors.push('severity must be an integer from 1 to 5');
  }
  if (!isNum(latitude) || latitude < -90 || latitude > 90) {
    errors.push('latitude must be a number between -90 and 90');
  }
  if (!isNum(longitude) || longitude < -180 || longitude > 180) {
    errors.push('longitude must be a number between -180 and 180');
  }
  if (typeof description !== 'string') {
    errors.push('description is required and must be a string');
  } else {
    description = description.trim();
    if (description.length < 1 || description.length > MAX_DESCRIPTION) {
      errors.push(`description must be 1 to ${MAX_DESCRIPTION} characters`);
    }
  }
  let photoData = null;
  if (body.photoData !== undefined && body.photoData !== null && body.photoData !== '') {
    if (typeof body.photoData !== 'string' || !/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(body.photoData)) {
      errors.push('photoData must be a valid JPEG, PNG, or WebP image');
    } else if (body.photoData.length > 450 * 1024) {
      errors.push('Verification image is too large (max ~320 KB after compression)');
    } else {
      photoData = body.photoData;
    }
  }
  const isAnonymous = Boolean(body.isAnonymous);

  if (errors.length) throw new ValidationError(errors);
  return { category, severity, latitude, longitude, description, photoData, isAnonymous };
}

const rowToReport = (r) => ({
  id: r.id,
  category: r.category,
  severity: r.severity,
  description: r.description,
  latitude: r.latitude,
  longitude: r.longitude,
  createdAt: r.created_at,
  authorDisplay: r.author_display || (String(r.description || '').startsWith('DEMO:') ? 'Demo Seed' : 'Community Contributor'),
  isAnonymous: Boolean(r.is_anonymous),
  verifiedAccount: Boolean(r.author_id),
  photoData: r.photo_data || null,
  hasPhoto: Boolean(r.photo_data),
  flags: r.flags || 0,
});

function createReport(db, body, user = null) {
  const v = validateReport(body);
  const authorId = user && user.id ? user.id : null;
  const authorDisplay = user
    ? (v.isAnonymous ? 'Anonymous (Verified User)' : user.name)
    : 'Community Contributor';
  const info = db.prepare(
    `INSERT INTO SafetyReports (category, severity, description, latitude, longitude, author_id, author_display, is_anonymous, photo_data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    v.category,
    v.severity,
    v.description,
    v.latitude,
    v.longitude,
    authorId,
    authorDisplay,
    v.isAnonymous ? 1 : 0,
    v.photoData
  );
  return getReportById(db, info.lastInsertRowid);
}

function flagReport(db, reportId) {
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid report ID');
  const rawRow = db.prepare('SELECT * FROM SafetyReports WHERE id = ?').get(id);
  if (!rawRow) return null;
  db.prepare('UPDATE SafetyReports SET flags = COALESCE(flags, 0) + 1 WHERE id = ?').run(id);
  const updated = getReportById(db, id);
  return { report: updated, authorId: rawRow.author_id || null };
}

function getReportById(db, id) {
  const row = db.prepare('SELECT * FROM SafetyReports WHERE id = ?').get(id);
  return row ? rowToReport(row) : null;
}

function parseFilters(query = {}) {
  const errors = [];
  const f = {};

  if (query.category !== undefined) {
    if (!CATEGORIES.includes(query.category)) errors.push(`category must be one of: ${CATEGORIES.join(', ')}`);
    else f.category = query.category;
  }

  const hasGeo = ['lat', 'lng', 'radiusKm'].filter((k) => query[k] !== undefined);
  if (hasGeo.length > 0 && hasGeo.length < 3) {
    errors.push('lat, lng and radiusKm must be provided together');
  } else if (hasGeo.length === 3) {
    const toNum = (s) => (typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN);
    const lat = toNum(query.lat), lng = toNum(query.lng), radiusKm = toNum(query.radiusKm);
    if (!isNum(lat) || lat < -90 || lat > 90) errors.push('lat must be a number between -90 and 90');
    if (!isNum(lng) || lng < -180 || lng > 180) errors.push('lng must be a number between -180 and 180');
    if (!isNum(radiusKm) || radiusKm <= 0 || radiusKm > MAX_RADIUS_KM) {
      errors.push(`radiusKm must be a number greater than 0 and at most ${MAX_RADIUS_KM}`);
    }
    f.lat = lat; f.lng = lng; f.radiusKm = radiusKm;
  }

  if (query.limit !== undefined) {
    const n = Number(query.limit);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) errors.push(`limit must be an integer from 1 to ${MAX_LIMIT}`);
    else f.limit = n;
  }
  if (errors.length) throw new ValidationError(errors);
  return f;
}

function getReports(db, query = {}) {
  const f = parseFilters(query);
  const where = [];
  const params = [];

  if (f.category) { where.push('category = ?'); params.push(f.category); }

  let center = null;
  if (f.lat !== undefined) {
    const radiusM = f.radiusKm * 1000;
    const box = boundingBox(f.lat, f.lng, radiusM);
    where.push('latitude BETWEEN ? AND ?', 'longitude BETWEEN ? AND ?');
    params.push(box.minLat, box.maxLat, box.minLng, box.maxLng);
    center = { lat: f.lat, lng: f.lng, radiusM };
  }

  const sql = `SELECT * FROM SafetyReports ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
  let reports = db.prepare(sql).all(...params).map(rowToReport);

  if (center) {
    reports = reports
      .map((r) => ({ ...r, distanceM: Math.round(haversineMeters(center.lat, center.lng, r.latitude, r.longitude)) }))
      .filter((r) => r.distanceM <= center.radiusM)
      .sort((a, b) => a.distanceM - b.distanceM);
  }
  return reports.slice(0, f.limit || DEFAULT_LIMIT);
}

module.exports = {
  CATEGORIES, MAX_DESCRIPTION, ValidationError,
  validateReport, createReport, flagReport, getReportById, getReports, parseFilters,
  haversineMeters, boundingBox,
};
