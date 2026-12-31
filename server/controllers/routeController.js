'use strict';
const { sendSuccess, isInPilotArea } = require('../utils/helpers');
const { validateRouteRequest } = require('../utils/validation');
const routingService = require('../services/routingService');
const { compareRoutes } = require('../services/routeComparisonService');
const { getPedestrianWeather } = require('../services/weatherService');


const MAX_WALKING_STRAIGHT_KM = 15;

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinD = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(sinD), Math.sqrt(1 - sinD));
}

async function createRoute(req, res) {
  const { origin, destination } = validateRouteRequest(req.body);
    const straightKm = haversineKm(origin, destination);
    if (straightKm > MAX_WALKING_STRAIGHT_KM) {
      return res.status(400).json({
        success: false,
        code: 'TOO_FAR_FOR_WALKING',
        error: `Too far for walking (${Math.round(straightKm)} km straight-line). SafeRoute supports pedestrian routes up to ${MAX_WALKING_STRAIGHT_KM} km.`,
        message: `Too far for walking (${Math.round(straightKm)} km straight-line). SafeRoute supports pedestrian routes up to ${MAX_WALKING_STRAIGHT_KM} km.`,
      });
    }
  const mode = req.body && req.body.mode === 'day' ? 'day' : 'night';
  const safetyWeight = req.body && req.body.safetyWeight !== undefined ? Number(req.body.safetyWeight) : 0.7;

  const routingResult = await routingService.getPedestrianRoute(origin, destination);
  const candidateRoutes = Array.isArray(routingResult.routes) && routingResult.routes.length
    ? routingResult.routes
    : [routingResult];

  // P1 #5: Fetch live weather non-blockingly (max 1.8s) so active rain/flood alerts factor into route safety
  let liveWeather = null;
  if (process.env.NODE_ENV !== 'test') {
    try {
      const midLat = (origin.lat + destination.lat) / 2;
      const midLon = (origin.lon + destination.lon) / 2;
      liveWeather = await Promise.race([
        getPedestrianWeather(midLat, midLon),
        new Promise((resolve) => setTimeout(() => resolve(null), 1800)),
      ]);
    } catch (_) {
      liveWeather = null;
    }
  }
  const comparison = await compareRoutes(candidateRoutes, mode, safetyWeight, { weather: liveWeather });
  const primary = comparison.alternatives[0];

  return sendSuccess(
    res,
    {
      origin: { ...origin, withinPilotArea: isInPilotArea(origin.lat, origin.lon) },
      destination: { ...destination, withinPilotArea: isInPilotArea(destination.lat, destination.lon) },
      mode: primary.mode,
      scoringMode: comparison.mode,
      weights: comparison.weights,
      distanceMeters: primary.distanceMeters,
      durationSeconds: primary.durationSeconds,
      geometry: primary.geometry,
      steps: primary.steps,
      safety: primary.safety,
      recommendedIndex: comparison.recommendedIndex,
      preferredIndex: comparison.preferredIndex,
      safestIndex: comparison.safestIndex,
      shortestIndex: comparison.shortestIndex,
      fastestIndex: comparison.fastestIndex,
      sameBestAndShortest: comparison.sameBestAndShortest,
      comparisonSummary: comparison.comparisonSummary,
      alternatives: comparison.alternatives,
    },
    'Route generated'
  );
}

module.exports = { createRoute };
