'use strict';
const crypto = require('crypto');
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

// Spatio-Temporal Presence Verification Model:
//   V_presence(d, dt) = exp(-d^2 / (2 * sigma^2)) * exp(-lambda_c * dt_hours)
//   sigma = 100 m (hard spatial gate d <= 180 m)
//   Max window T_max(c) derived from category decay rate lambda_c:
//     - Fast-changing hazards (waterlogging, unsafe_traffic, road_blockage): lambda=0.25/h -> max 4 h
//     - Night/personal safety (harassment, theft, isolated_area, poor_lighting): lambda=0.12/h -> max 8 h
//     - Slow physical infrastructure (pothole, road_damage, construction, other): lambda=0.058/h -> max 12 h
const PRESENCE_CONFIG = {
  waterlogging: { lambdaPerHour: 0.25, maxHours: 4 },
  unsafe_traffic: { lambdaPerHour: 0.25, maxHours: 4 },
  road_blockage: { lambdaPerHour: 0.25, maxHours: 4 },
  harassment: { lambdaPerHour: 0.12, maxHours: 8 },
  theft: { lambdaPerHour: 0.12, maxHours: 8 },
  isolated_area: { lambdaPerHour: 0.12, maxHours: 8 },
  poor_lighting: { lambdaPerHour: 0.12, maxHours: 8 },
  pothole: { lambdaPerHour: 0.058, maxHours: 12 },
  road_damage: { lambdaPerHour: 0.058, maxHours: 12 },
  construction: { lambdaPerHour: 0.058, maxHours: 12 },
  other: { lambdaPerHour: 0.058, maxHours: 12 },
};

const FLAG_HIDE_THRESHOLD = 3;
const CLEAR_CONFIRM_THRESHOLD = 2; // Fail-safe: require >=2 independent confirmations to mark cleared

function isDemoReport(r) {
  return /^DEMO:/i.test(String((r && r.description) || '').trim());
}

/**
 * Evaluates spatio-temporal proximity.
 * P0 #5 Honesty: Client-submitted browser GPS cannot be cryptographically attested without
 * signed hardware telemetry. If raw gpsLat/gpsLng are supplied, server recomputes distance
 * itself (never trusting client minDistanceMeters) and marks clientReported: true.
 */
function evaluatePresenceProof(category, proof, reportLat = null, reportLng = null) {
  const cfg = PRESENCE_CONFIG[category] || PRESENCE_CONFIG.other;
  if (!proof || typeof proof !== 'object') {
    return { verified: false, clientReported: false, presenceScore: 0, elapsedMinutes: null, maxHours: cfg.maxHours };
  }
  let distM = Number(proof.minDistanceMeters);
  if (Number.isFinite(Number(proof.gpsLat)) && Number.isFinite(Number(proof.gpsLng)) && Number.isFinite(reportLat) && Number.isFinite(reportLng)) {
    distM = haversineMeters(Number(proof.gpsLat), Number(proof.gpsLng), reportLat, reportLng);
  }
  const elapsedMin = Number(proof.elapsedMinutes);
  if (!Number.isFinite(distM) || distM < 0 || !Number.isFinite(elapsedMin) || elapsedMin < 0) {
    return { verified: false, clientReported: false, presenceScore: 0, elapsedMinutes: null, maxHours: cfg.maxHours };
  }
  const elapsedHours = elapsedMin / 60;
  if (distM > 180 || elapsedHours > cfg.maxHours) {
    return { verified: false, clientReported: false, presenceScore: 0, elapsedMinutes: Math.round(elapsedMin), maxHours: cfg.maxHours };
  }
  const sigma = 100;
  const spatialFactor = Math.exp(-(distM * distM) / (2 * sigma * sigma));
  const temporalFactor = Math.exp(-cfg.lambdaPerHour * elapsedHours);
  const score = Math.round(spatialFactor * temporalFactor * 100) / 100;
  return {
    verified: score >= 0.15,
    clientReported: true,
    presenceScore: score,
    elapsedMinutes: Math.round(elapsedMin),
    maxHours: cfg.maxHours,
  };
}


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
  verificationTier: r.verification_tier || (r.photo_data ? 'Photo Attached (Unverified)' : (r.author_id ? 'Signed-in Account' : 'Unverified Community Report')),
  presenceScore: typeof r.presence_score === 'number' ? r.presence_score : 0,
  elapsedMinutes: Number.isFinite(r.elapsed_minutes) ? r.elapsed_minutes : null,
  flags: r.flags || 0,
  stillThereCount: r.still_there_count || 0,
  clearedCount: r.cleared_count || 0,
  isClearedByCommunity: (r.cleared_count || 0) >= CLEAR_CONFIRM_THRESHOLD && (r.cleared_count || 0) > (r.still_there_count || 0),
});

function createReport(db, body, user = null) {
  const v = validateReport(body);
  let photoHash = null;
  if (v.photoData) {
    photoHash = crypto.createHash('sha256').update(v.photoData).digest('hex');
    const existing = db.prepare('SELECT id, latitude, longitude FROM SafetyReports WHERE photo_hash = ?').get(photoHash);
    if (existing && haversineMeters(existing.latitude, existing.longitude, v.latitude, v.longitude) > 100) {
      throw new ValidationError('This exact photo was already uploaded for a different location. Please upload an original photo of this spot.');
    }
  }

  const presence = evaluatePresenceProof(v.category, body.presenceProof, v.latitude, v.longitude);
  const hasAuthUser = Boolean(user && user.id);
  let verificationTier = hasAuthUser ? 'Signed-in Account' : 'Unverified Community Report';
  if (presence.verified && v.photoData) {
    verificationTier = 'Photo + Self-Reported GPS (Unverified)';
  } else if (presence.verified) {
    verificationTier = 'Self-Reported Nearby (Unverified)';
  } else if (v.photoData) {
    verificationTier = 'Photo Attached (Unverified)';
  }

  const rawName = typeof body.authorName === 'string' ? body.authorName.trim().slice(0, 50) : '';
  const authorId = user && user.id ? user.id : null;
  const authorDisplay = v.isAnonymous
    ? 'Anonymous'
    : (rawName || (user && user.name) || 'Community Contributor');
  const deleteToken = crypto.randomBytes(18).toString('hex');
  const deleteTokenHash = crypto.createHash('sha256').update(deleteToken).digest('hex');
  const info = db.prepare(
    `INSERT INTO SafetyReports (category, severity, description, latitude, longitude, author_id, author_display, is_anonymous, photo_data, photo_hash, verification_tier, presence_score, elapsed_minutes, delete_token_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    v.category,
    v.severity,
    v.description,
    v.latitude,
    v.longitude,
    authorId,
    authorDisplay,
    v.isAnonymous ? 1 : 0,
    v.photoData,
    photoHash,
    verificationTier,
    presence.presenceScore,
    presence.elapsedMinutes,
    deleteTokenHash
  );
  const created = getReportById(db, info.lastInsertRowid);
  return { ...created, deleteToken };
}


function deleteReport(db, reportId, token = '', isAdmin = false) {
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid report ID');
  const rawRow = db.prepare('SELECT * FROM SafetyReports WHERE id = ?').get(id);
  if (!rawRow) return 'NOT_FOUND';
  if (!isAdmin) {
    if (!token || !rawRow.delete_token_hash) return 'FORBIDDEN';
    const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
    if (hash !== rawRow.delete_token_hash) return 'FORBIDDEN';
  }
  db.prepare('DELETE FROM SafetyReports WHERE id = ?').run(id);
  return 'DELETED';
}


function confirmReportStatus(db, reportId, status) {
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid report ID');
  if (status !== 'still_there' && status !== 'cleared') {
    throw new ValidationError('status must be "still_there" or "cleared"');
  }
  const rawRow = db.prepare('SELECT * FROM SafetyReports WHERE id = ?').get(id);
  if (!rawRow) return null;
  if (status === 'still_there') {
    db.prepare('UPDATE SafetyReports SET still_there_count = COALESCE(still_there_count, 0) + 1 WHERE id = ?').run(id);
  } else {
    db.prepare('UPDATE SafetyReports SET cleared_count = COALESCE(cleared_count, 0) + 1 WHERE id = ?').run(id);
  }
  const updated = getReportById(db, id);
  return {
    report: updated,
    clearedThreshold: CLEAR_CONFIRM_THRESHOLD,
    isClearedByCommunity: Boolean(updated && updated.isClearedByCommunity),
  };
}

function flagReport(db, reportId) {
  const id = Number(reportId);
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid report ID');
  const rawRow = db.prepare('SELECT * FROM SafetyReports WHERE id = ?').get(id);
  if (!rawRow) return null;
  db.prepare('UPDATE SafetyReports SET flags = COALESCE(flags, 0) + 1 WHERE id = ?').run(id);
  const updated = getReportById(db, id);
  return {
    report: updated,
    authorId: rawRow.author_id || null,
    hidden: Boolean(updated && updated.flags >= FLAG_HIDE_THRESHOLD),
    flagThreshold: FLAG_HIDE_THRESHOLD,
  };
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
  let reports = db.prepare(sql).all(...params).map(rowToReport).filter((r) => (r.flags || 0) < FLAG_HIDE_THRESHOLD);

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
  validateReport, createReport, flagReport, confirmReportStatus, CLEAR_CONFIRM_THRESHOLD, deleteReport, getReportById, evaluatePresenceProof, PRESENCE_CONFIG, FLAG_HIDE_THRESHOLD, isDemoReport, getReports, parseFilters,
  haversineMeters, boundingBox,
};
