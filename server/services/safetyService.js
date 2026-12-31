'use strict';
/**
 * Adapter bridging Part A's routeController contract with Part B's SQLite safety analysis
 * AND the Verification & Data Quality Engine (credibility, R(t)=e^(-lambda*t), duplicates, conflicts, hard constraints).
 */
const { analyzeRoute: analyzeRoutePartB, distanceToRouteMeters } = require('./partBSafetyService');
const { boundingBox } = require('./reportService');
const { verifyReports } = require('./verificationService');

let activeDb = null;

function setDatabase(db) {
  activeDb = db;
}

function fetchMatchedReports(db, route, bufferMeters = 100) {
  const lats = route.map((p) => p.lat);
  const lngs = route.map((p) => p.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const midLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  const pad = boundingBox(midLat, midLng, bufferMeters);
  const padLat = pad.maxLat - midLat;
  const padLng = pad.maxLng - midLng;

  const rows = db.prepare(
    `SELECT id, category, severity, description, latitude, longitude, created_at, flags, still_there_count, cleared_count
     FROM SafetyReports
     WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?`
  ).all(
    Math.min(...lats) - padLat, Math.max(...lats) + padLat,
    Math.min(...lngs) - padLng, Math.max(...lngs) + padLng
  );

  return rows
    .filter((r) => !/^DEMO:/i.test(String(r.description || '').trim()) && Number(r.flags || 0) < 3)
    .filter((r) => distanceToRouteMeters({ lat: r.latitude, lng: r.longitude }, route) <= bufferMeters)
    .map((r) => ({
      id: r.id,
      category: r.category,
      severity: r.severity,
      description: r.description,
      latitude: r.latitude,
      longitude: r.longitude,
      createdAt: r.created_at,
      stillThereCount: r.still_there_count || 0,
      clearedCount: r.cleared_count || 0,
    }));
}

async function analyzeRoute(geometry) {
  if (!activeDb || !geometry || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
    return {
      availableData: false,
      status: 'unavailable',
      totalReports: 0,
      reportCount: 0,
      categories: {},
      countsByCategory: {},
      severity: null,
      reports: [],
      verification: verifyReports([]),
      assessment: null,
      summary: 'Safety information could not be loaded. Having no data does not mean this route is safe.',
      dataLimitations:
        'Safety information could not be loaded. Having no data does not mean this route is safe.',
    };
  }

  const route = geometry.coordinates.map(([lon, lat]) => ({ lat, lng: lon }));
  const result = analyzeRoutePartB(activeDb, { route });
  const matchedReports = fetchMatchedReports(activeDb, route, result.bufferMeters || 100);
  const verification = verifyReports(matchedReports);

  return {
    availableData: true,
    status: result.status,
    totalReports: result.reportCount,
    reportCount: result.reportCount,
    categories: result.countsByCategory,
    countsByCategory: result.countsByCategory,
    severity: result.severity,
    bufferMeters: result.bufferMeters,
    routeLengthMeters: result.routeLengthMeters,
    minimumReportsForSummary: result.minimumReportsForSummary,
    reports: matchedReports,
    verification,
    assessment: result.summary,
    summary: result.summary,
    disclaimer: result.disclaimer,
    dataLimitations: result.disclaimer,
  };
}

module.exports = { analyzeRoute, setDatabase };
