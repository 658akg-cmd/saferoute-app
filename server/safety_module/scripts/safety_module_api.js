/**
 * SafeRoute - Safety Analysis Module (Final Integrated API)
 *
 * Provides a cached, zero-dependency programmatic API and an optional Express Router
 * combining Phase 3 (Route Segmentation & Spatial Mapping), Phase 4 (Safety Scoring),
 * and Phase 5 (Recommendations & Leaflet GeoJSON Output).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { PILOT_BBOX, analyzeRouteSafety } = require('./analyze_route_safety');
const { scoreRouteSafety } = require('./score_route_safety');
const { generateSafetyRecommendations } = require('./generate_safety_recommendations');

let cachedInfraPath = null;
let cachedInfraData = null;

/**
 * Load and cache Phase 2 GeoJSON safety infrastructure data in memory.
 */
function loadSafetyInfrastructure(infraPath) {
  const resolved = path.resolve(infraPath);
  if (cachedInfraData && cachedInfraPath === resolved) {
    return cachedInfraData;
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(`Phase 2 safety infrastructure GeoJSON not found at: ${resolved}`);
  }
  cachedInfraData = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  cachedInfraPath = resolved;
  return cachedInfraData;
}

/**
 * Run the complete Phase 3 -> 4 -> 5 analysis on any route input
 * (Valhalla response, GeoJSON LineString, or coordinate array).
 */
function analyzeRouteComplete(routeInput, options = {}) {
  const infraPath =
    options.infraPath ||
    path.join(process.cwd(), 'data', 'processed', 'all_safety_infrastructure.geojson');
  const geojsonData = options.infraData || loadSafetyInfrastructure(infraPath);

  const analysisOptions = {
    mode: options.mode === 'day' ? 'day' : 'night',
    segmentLengthMeters: options.segmentLengthMeters || 100,
    streetBufferMeters: options.streetBufferMeters || 50,
    emergencyBufferMeters: options.emergencyBufferMeters || 250,
    bbox: options.bbox || PILOT_BBOX,
  };

  const { analysisResult } = analyzeRouteSafety(routeInput, geojsonData, analysisOptions);
  const { scoringResult } = scoreRouteSafety(analysisResult, analysisOptions);
  const { recommendationsResult, enrichedGeojson, markdownReport } = generateSafetyRecommendations(
    scoringResult,
    analysisResult
  );

  return {
    ok: true,
    pilotBbox: PILOT_BBOX,
    overallAssessment: recommendationsResult.overallAssessment,
    routeAdvisories: recommendationsResult.routeAdvisories,
    hotspotRecommendations: recommendationsResult.hotspotRecommendations,
    cautionZones: recommendationsResult.cautionZones,
    nearestEmergencyFacilities: recommendationsResult.nearestEmergencyFacilities,
    routeSummary: analysisResult.routeSummary,
    segments: scoringResult.segments,
    mapOverlayGeojson: enrichedGeojson,
    markdownReport,
  };
}

/**
 * Create an Express Router to plug directly into SafeRoute's existing backend (server.js).
 * Mount with: app.use('/api', createSafetyRouter(express));
 */
function createSafetyRouter(express, defaultOptions = {}) {
  if (!express || typeof express.Router !== 'function') {
    throw new Error('Pass the express module to createSafetyRouter(express).');
  }

  const router = express.Router();

  router.get('/safety-analysis/health', (_req, res) => {
    res.json({
      ok: true,
      module: 'SafeRoute Safety Analysis Module (Phases 1-5)',
      pilotBbox: PILOT_BBOX,
    });
  });

  router.post('/safety-analysis', (req, res) => {
    try {
      const { route, mode, segmentLengthMeters, streetBufferMeters, emergencyBufferMeters } =
        req.body || {};

      if (!route) {
        return res.status(400).json({
          ok: false,
          error: 'Missing "route" in request body (Valhalla response, GeoJSON LineString, or coordinates).',
        });
      }

      const result = analyzeRouteComplete(route, {
        ...defaultOptions,
        mode: mode || defaultOptions.mode || 'night',
        segmentLengthMeters: segmentLengthMeters || defaultOptions.segmentLengthMeters,
        streetBufferMeters: streetBufferMeters || defaultOptions.streetBufferMeters,
        emergencyBufferMeters: emergencyBufferMeters || defaultOptions.emergencyBufferMeters,
      });

      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err.message || 'Failed to analyze route safety.',
      });
    }
  });

  return router;
}

module.exports = {
  PILOT_BBOX,
  loadSafetyInfrastructure,
  analyzeRouteComplete,
  createSafetyRouter,
};
