'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { analyzeRouteComplete, PILOT_BBOX } = require('./safety_module_api');

function runFinalTests() {
  console.log('Running SafeRoute Final Integrated Module Test (Phases 3 -> 4 -> 5)...');

  const sampleRoutePath = path.join(__dirname, '..', 'data', 'sample_route_indiranagar_domlur.json');
  const routeInput = JSON.parse(fs.readFileSync(sampleRoutePath, 'utf8'));

  const mockInfra = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [77.64085, 12.977] },
        properties: { id: 'sl_1', category: 'streetlight', latitude: 12.977, longitude: 77.64085 },
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [77.6422, 12.971] },
        properties: {
          id: 'pol_1',
          category: 'police_station',
          name: 'Indiranagar Police Station',
          latitude: 12.971,
          longitude: 77.6422,
        },
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [77.641, 12.9695] },
        properties: { id: 'con_1', category: 'construction', latitude: 12.9695, longitude: 77.641 },
      },
    ],
  };

  const result = analyzeRouteComplete(routeInput, {
    infraData: mockInfra,
    mode: 'night',
  });

  assert.strictEqual(result.ok, true);
  assert.deepStrictEqual(result.pilotBbox, PILOT_BBOX);
  assert(result.segments.length >= 15);
  assert(typeof result.overallAssessment.activeScore === 'number');
  assert(Array.isArray(result.routeAdvisories) && result.routeAdvisories.length > 0);
  assert(result.mapOverlayGeojson && Array.isArray(result.mapOverlayGeojson.features));
  assert(result.markdownReport.includes('# SafeRoute - Pedestrian Safety Analysis Report'));

  console.log('ALL FINAL INTEGRATED MODULE TESTS PASSED!');
  console.log(
    `Score: ${result.overallAssessment.activeScore}/100 (${result.overallAssessment.activeClassification}) | Segments: ${result.segments.length}`
  );
}

runFinalTests();
