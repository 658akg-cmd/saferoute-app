#!/usr/bin/env node
/**
 * SafeRoute - Unified Safety Analysis Pipeline (Phases 3 -> 4 -> 5)
 *
 * Runs Route Segmentation & Mapping (Phase 3), Safety Scoring & Classification (Phase 4),
 * and Safety Recommendations & Output Generation (Phase 5) in a single execution.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { analyzeRouteSafety } = require('./analyze_route_safety');
const { scoreRouteSafety } = require('./score_route_safety');
const { generateSafetyRecommendations } = require('./generate_safety_recommendations');

function runPipeline(routeInput, geojsonData, options = {}) {
  const { analysisResult, segmentsGeojson } = analyzeRouteSafety(routeInput, geojsonData, options);
  const { scoringResult, scoredGeojson } = scoreRouteSafety(analysisResult, options);
  const { recommendationsResult, enrichedGeojson, markdownReport } = generateSafetyRecommendations(
    scoringResult,
    analysisResult
  );

  return {
    phase3: { analysisResult, segmentsGeojson },
    phase4: { scoringResult, scoredGeojson },
    phase5: { recommendationsResult, enrichedGeojson, markdownReport },
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };

  const routePath = getArg('--route', path.join('data', 'sample_route_indiranagar_domlur.json'));
  const infraPath = getArg(
    '--infra',
    path.join('data', 'processed', 'all_safety_infrastructure.geojson')
  );
  const mode = getArg('--mode', 'night');
  const outDir = getArg('--out-dir', path.join('data', 'processed'));

  if (!fs.existsSync(routePath)) {
    console.error(`Error: Route file not found at "${routePath}"`);
    process.exit(1);
  }
  if (!fs.existsSync(infraPath)) {
    console.error(`Error: Phase 2 GeoJSON not found at "${infraPath}"`);
    process.exit(1);
  }

  const routeInput = JSON.parse(fs.readFileSync(routePath, 'utf8'));
  const geojsonData = JSON.parse(fs.readFileSync(infraPath, 'utf8'));

  const result = runPipeline(routeInput, geojsonData, { mode });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'phase3_route_analysis.json'),
    JSON.stringify(result.phase3.analysisResult, null, 2)
  );
  fs.writeFileSync(
    path.join(outDir, 'phase3_route_segments.geojson'),
    JSON.stringify(result.phase3.segmentsGeojson, null, 2)
  );
  fs.writeFileSync(
    path.join(outDir, 'phase4_safety_scores.json'),
    JSON.stringify(result.phase4.scoringResult, null, 2)
  );
  fs.writeFileSync(
    path.join(outDir, 'phase4_scored_segments.geojson'),
    JSON.stringify(result.phase4.scoredGeojson, null, 2)
  );
  fs.writeFileSync(
    path.join(outDir, 'phase5_safety_recommendations.json'),
    JSON.stringify(result.phase5.recommendationsResult, null, 2)
  );
  fs.writeFileSync(
    path.join(outDir, 'phase5_safety_report.md'),
    result.phase5.markdownReport
  );
  fs.writeFileSync(
    path.join(outDir, 'phase5_map_summary.geojson'),
    JSON.stringify(result.phase5.enrichedGeojson, null, 2)
  );

  console.log('SafeRoute Unified Pipeline (Phases 3 -> 4 -> 5) complete.');
  console.log(
    `Score (${mode}): ${result.phase5.recommendationsResult.overallAssessment.activeScore}/100 (${result.phase5.recommendationsResult.overallAssessment.activeClassification})`
  );
  console.log(
    `Hotspots: ${result.phase5.recommendationsResult.hotspotRecommendations.length} | Nearest emergency facilities: ${result.phase5.recommendationsResult.nearestEmergencyFacilities.length}`
  );
}

if (require.main === module) {
  runCli();
}

module.exports = { runPipeline };
