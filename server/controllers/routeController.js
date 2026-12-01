'use strict';
const { sendSuccess, isInPilotArea } = require('../utils/helpers');
const { validateRouteRequest } = require('../utils/validation');
const routingService = require('../services/routingService');
const { compareRoutes } = require('../services/routeComparisonService');

async function createRoute(req, res) {
  const { origin, destination } = validateRouteRequest(req.body);
  const mode = req.body && req.body.mode === 'day' ? 'day' : 'night';
  const safetyWeight = req.body && req.body.safetyWeight !== undefined ? Number(req.body.safetyWeight) : 0.7;

  const routingResult = await routingService.getPedestrianRoute(origin, destination);
  const candidateRoutes = Array.isArray(routingResult.routes) && routingResult.routes.length
    ? routingResult.routes
    : [routingResult];

  const comparison = await compareRoutes(candidateRoutes, mode, safetyWeight);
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
