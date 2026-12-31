#!/usr/bin/env node
/**
 * SafeRoute - Phase 5: Safety Recommendations & Output Generation
 *
 * Consumes Phase 4 output (phase4_safety_scores.json) and optional Phase 3 output
 * (phase3_route_analysis.json) to generate:
 * 1. Actionable route-level & hotspot-specific pedestrian safety recommendations (JSON)
 * 2. Human-readable Markdown summary report (phase5_safety_report.md)
 * 3. Enriched Leaflet-ready GeoJSON with scored segments + hotspot & emergency markers
 *
 * Zero external npm dependencies (pure Node.js 18+).
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Group contiguous segments matching a predicate into zones.
 */
function groupContiguousZones(segments, predicate) {
  const zones = [];
  let current = null;

  for (const seg of segments) {
    if (predicate(seg)) {
      if (!current) {
        current = {
          startSegmentId: seg.segmentId,
          endSegmentId: seg.segmentId,
          segmentIds: [seg.segmentId],
          totalLengthMeters: seg.lengthMeters || 0,
          minScore: seg.safetyScore,
          startCoord: seg.start,
          endCoord: seg.end,
          reasons: new Set(),
        };
      } else {
        current.endSegmentId = seg.segmentId;
        current.segmentIds.push(seg.segmentId);
        current.totalLengthMeters = Number((current.totalLengthMeters + (seg.lengthMeters || 0)).toFixed(2));
        current.minScore = Math.min(current.minScore, seg.safetyScore);
        current.endCoord = seg.end;
      }

      const activeEval = seg.modes?.[seg.activeMode];
      if (activeEval && Array.isArray(activeEval.breakdown)) {
        for (const item of activeEval.breakdown) {
          if (item.delta < 0) current.reasons.add(item.factor);
        }
      }
    } else if (current) {
      zones.push({ ...current, reasons: Array.from(current.reasons) });
      current = null;
    }
  }

  if (current) {
    zones.push({ ...current, reasons: Array.from(current.reasons) });
  }

  return zones;
}

/**
 * Extract unique nearest emergency facilities along the route from Phase 3 data.
 */
function extractNearestEmergencyFacilities(phase3Data) {
  if (!phase3Data || !Array.isArray(phase3Data.segments)) return [];

  const emergencyTypes = new Set([
    'police_station',
    'hospital',
    'fire_station',
    'ambulance_station',
    'clinic',
  ]);
  const byId = new Map();

  for (const seg of phase3Data.segments) {
    const list = Array.isArray(seg.safetyInfrastructure) ? seg.safetyInfrastructure : [];
    for (const item of list) {
      if (!emergencyTypes.has(item.category)) continue;
      const prev = byId.get(item.id);
      if (!prev || item.distanceMeters < prev.distanceMeters) {
        byId.set(item.id, {
          id: item.id,
          category: item.category,
          name: item.name || `${item.category.replace(/_/g, ' ')}`,
          distanceMeters: item.distanceMeters,
          nearestSegmentId: seg.segmentId,
          latitude: item.latitude,
          longitude: item.longitude,
        });
      }
    }
  }

  // Sort by priority (police/hospital first) then distance
  const priority = {
    police_station: 1,
    hospital: 2,
    fire_station: 3,
    ambulance_station: 4,
    clinic: 5,
  };

  return Array.from(byId.values()).sort((a, b) => {
    const pa = priority[a.category] || 99;
    const pb = priority[b.category] || 99;
    if (pa !== pb) return pa - pb;
    return a.distanceMeters - b.distanceMeters;
  });
}

function buildFactorAdvice(reasons, mode) {
  const tips = [];
  if (reasons.includes('lighting') && mode === 'night') {
    tips.push('Unlit stretch at night: avoid walking alone after dark, carry a phone/torch light, and prefer well-lit main roads.');
  }
  if (reasons.includes('construction')) {
    tips.push('Active construction nearby: watch for blocked footpaths, debris, or diverted pedestrian crossings.');
  }
  if (reasons.includes('poor_surface')) {
    tips.push('Poor road/footpath surface reported: stay alert for uneven pavement and poor footing.');
  }
  if (reasons.includes('mapped_hazard')) {
    tips.push('Mapped hazard reported: exercise extra caution or cross to the safer side of the road.');
  }
  if (tips.length === 0) {
    tips.push('Low supporting safety infrastructure: stay alert and keep emergency contacts accessible.');
  }
  return tips;
}

/**
 * Generate Phase 5 recommendations, Markdown report, and enriched GeoJSON.
 */
function generateSafetyRecommendations(phase4Data, phase3Data = null) {
  if (!phase4Data || !Array.isArray(phase4Data.segments) || !phase4Data.routeSummary) {
    throw new Error('Invalid Phase 4 scoring data: missing segments or routeSummary.');
  }

  const mode = phase4Data.activeMode || 'night';
  const activeSummary = phase4Data.routeSummary[mode] || phase4Data.routeSummary.activeModeSummary;
  const nightSummary = phase4Data.routeSummary.night;
  const daySummary = phase4Data.routeSummary.day;
  const segments = phase4Data.segments;

  const highRiskZones = groupContiguousZones(segments, (s) => s.classification === 'High Risk');
  const cautionOrWorseZones = groupContiguousZones(
    segments,
    (s) => s.classification === 'High Risk' || s.classification === 'Caution Advised'
  );

  const emergencyFacilities = extractNearestEmergencyFacilities(phase3Data);
  const topEmergencyHighlights = emergencyFacilities.slice(0, 5);

  const scoreDiffDayNight = daySummary.overallScore - nightSummary.overallScore;
  const recommendAlternativeRoute =
    activeSummary.overallScore < 60 || activeSummary.hasHighRiskSegment;

  // Build route-level advisories
  const routeAdvisories = [];
  if (activeSummary.classification === 'High Risk') {
    routeAdvisories.push({
      severity: 'critical',
      title: 'High-Risk Pedestrian Route',
      message: `Overall ${mode} safety score is ${activeSummary.overallScore}/100. Strongly consider an alternative, better-lit route.`,
    });
  } else if (activeSummary.classification === 'Caution Advised') {
    routeAdvisories.push({
      severity: 'warning',
      title: 'Caution Advised Along Route',
      message: `Overall ${mode} safety score is ${activeSummary.overallScore}/100 with ${highRiskZones.length} high-risk zone(s). Stay alert on flagged stretches.`,
    });
  } else if (activeSummary.classification === 'Moderate Reported Risk') {
    routeAdvisories.push({
      severity: 'info',
      title: 'Moderately Safe Route',
      message: `Overall ${mode} safety score is ${activeSummary.overallScore}/100. Most stretches have moderate coverage, though specific segments need attention.`,
    });
  } else {
    routeAdvisories.push({
      severity: 'positive',
      title: 'Safe Pedestrian Route',
      message: `Overall ${mode} safety score is ${activeSummary.overallScore}/100 with strong lighting and emergency coverage.`,
    });
  }

  if (scoreDiffDayNight >= 5) {
    routeAdvisories.push({
      severity: mode === 'night' ? 'warning' : 'info',
      title: 'Day vs. Night Safety Gap',
      message: `Daytime score (${daySummary.overallScore}/100) is ${scoreDiffDayNight} points higher than nighttime (${nightSummary.overallScore}/100) due to unlit segments.`,
    });
  }

  if (emergencyFacilities.length > 0) {
    const nearest = emergencyFacilities[0];
    routeAdvisories.push({
      severity: 'info',
      title: 'Nearest Emergency Support',
      message: `Closest ${nearest.category.replace(/_/g, ' ')} (${nearest.name}) is ${nearest.distanceMeters}m from segment ${nearest.nearestSegmentId}.`,
    });
  }

  // Format hotspot recommendations
  const hotspotRecommendations = highRiskZones.map((zone, idx) => ({
    hotspotId: `hotspot_${idx + 1}`,
    severity: 'high',
    segmentRange:
      zone.startSegmentId === zone.endSegmentId
        ? zone.startSegmentId
        : `${zone.startSegmentId} to ${zone.endSegmentId}`,
    segmentIds: zone.segmentIds,
    lengthMeters: zone.totalLengthMeters,
    lowestScore: zone.minScore,
    startCoord: zone.startCoord,
    endCoord: zone.endCoord,
    riskFactors: zone.reasons,
    recommendations: buildFactorAdvice(zone.reasons, mode),
  }));

  const cautionZoneSummaries = cautionOrWorseZones.map((zone, idx) => ({
    zoneId: `caution_zone_${idx + 1}`,
    segmentRange:
      zone.startSegmentId === zone.endSegmentId
        ? zone.startSegmentId
        : `${zone.startSegmentId} to ${zone.endSegmentId}`,
    lengthMeters: zone.totalLengthMeters,
    lowestScore: zone.minScore,
    riskFactors: zone.reasons,
  }));

  const recommendationsResult = {
    phase: 'Phase 5: Safety Recommendations & Output Generation',
    generatedAt: new Date().toISOString(),
    pilotBbox: phase4Data.pilotBbox || null,
    activeMode: mode,
    overallAssessment: {
      totalLengthMeters: phase4Data.routeSummary.totalLengthMeters,
      totalSegments: phase4Data.routeSummary.totalSegments,
      activeScore: activeSummary.overallScore,
      activeClassification: activeSummary.classification,
      activeColor: activeSummary.color,
      nightScore: nightSummary.overallScore,
      nightClassification: nightSummary.classification,
      dayScore: daySummary.overallScore,
      dayClassification: daySummary.classification,
      recommendAlternativeRoute,
      weakestSegment: activeSummary.weakestSegment,
      safestSegment: activeSummary.safestSegment,
    },
    routeAdvisories,
    hotspotRecommendations,
    cautionZones: cautionZoneSummaries,
    nearestEmergencyFacilities: topEmergencyHighlights,
  };

  // Enriched Leaflet-ready GeoJSON (segments + hotspot markers + emergency markers)
  const mapFeatures = segments.map((seg) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: seg.points.map(([lat, lon]) => [lon, lat]),
    },
    properties: {
      featureType: 'route_segment',
      segmentId: seg.segmentId,
      safetyScore: seg.safetyScore,
      classification: seg.classification,
      color: seg.color,
      lengthMeters: seg.lengthMeters,
      nightScore: seg.modes.night.score,
      dayScore: seg.modes.day.score,
    },
  }));

  for (const hs of hotspotRecommendations) {
    mapFeatures.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [hs.startCoord.lon, hs.startCoord.lat],
      },
      properties: {
        featureType: 'risk_hotspot',
        hotspotId: hs.hotspotId,
        segmentRange: hs.segmentRange,
        lowestScore: hs.lowestScore,
        riskFactors: hs.riskFactors,
        advice: hs.recommendations[0],
      },
    });
  }

  for (const em of topEmergencyHighlights) {
    mapFeatures.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [em.longitude, em.latitude],
      },
      properties: {
        featureType: 'emergency_facility',
        id: em.id,
        category: em.category,
        name: em.name,
        distanceMeters: em.distanceMeters,
        nearestSegmentId: em.nearestSegmentId,
      },
    });
  }

  const enrichedGeojson = {
    type: 'FeatureCollection',
    features: mapFeatures,
  };

  // Human-readable Markdown report
  const mdLines = [
    '# SafeRoute - Pedestrian Safety Analysis Report',
    '',
    `- **Generated At:** ${recommendationsResult.generatedAt}`,
    `- **Active Mode:** ${mode.toUpperCase()}`,
    `- **Route Length:** ${recommendationsResult.overallAssessment.totalLengthMeters} m (${recommendationsResult.overallAssessment.totalSegments} segments)`,
    `- **Night Score:** ${nightSummary.overallScore}/100 (${nightSummary.classification})`,
    `- **Day Score:** ${daySummary.overallScore}/100 (${daySummary.classification})`,
    `- **Alternative Route Recommended:** ${recommendAlternativeRoute ? 'Yes' : 'No'}`,
    '',
    '## Key Route Advisories',
    ...routeAdvisories.map((a) => `- **[${a.severity.toUpperCase()}] ${a.title}:** ${a.message}`),
    '',
    '## High-Risk Hotspots',
  ];

  if (hotspotRecommendations.length === 0) {
    mdLines.push('- No High-Risk segments detected along this route.');
  } else {
    for (const hs of hotspotRecommendations) {
      mdLines.push(
        `- **${hs.hotspotId} (${hs.segmentRange}, ${hs.lengthMeters} m, lowest score: ${hs.lowestScore}/100):** ${hs.recommendations.join(' ')}`
      );
    }
  }

  mdLines.push('', '## Nearest Emergency Facilities');
  if (topEmergencyHighlights.length === 0) {
    mdLines.push('- No emergency facilities matched within 250m of the route.');
  } else {
    for (const em of topEmergencyHighlights) {
      mdLines.push(
        `- **${em.category.replace(/_/g, ' ')}** (${em.name}) — ${em.distanceMeters} m from ${em.nearestSegmentId}`
      );
    }
  }

  const markdownReport = mdLines.join('\n') + '\n';

  return { recommendationsResult, enrichedGeojson, markdownReport };
}

function runCli() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };

  const phase4Path = getArg('--input', path.join('data', 'processed', 'phase4_safety_scores.json'));
  const phase3Path = getArg('--phase3', path.join('data', 'processed', 'phase3_route_analysis.json'));
  const outJsonPath = getArg(
    '--out',
    path.join('data', 'processed', 'phase5_safety_recommendations.json')
  );
  const outMdPath = getArg('--out-md', path.join('data', 'processed', 'phase5_safety_report.md'));
  const outGeojsonPath = getArg(
    '--out-geojson',
    path.join('data', 'processed', 'phase5_map_summary.geojson')
  );

  if (!fs.existsSync(phase4Path)) {
    console.error(`Error: Phase 4 file not found at "${phase4Path}"`);
    process.exit(1);
  }

  const phase4Data = JSON.parse(fs.readFileSync(phase4Path, 'utf8'));
  const phase3Data = fs.existsSync(phase3Path)
    ? JSON.parse(fs.readFileSync(phase3Path, 'utf8'))
    : null;

  const { recommendationsResult, enrichedGeojson, markdownReport } = generateSafetyRecommendations(
    phase4Data,
    phase3Data
  );

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.writeFileSync(outJsonPath, JSON.stringify(recommendationsResult, null, 2), 'utf8');
  fs.writeFileSync(outMdPath, markdownReport, 'utf8');
  fs.writeFileSync(outGeojsonPath, JSON.stringify(enrichedGeojson, null, 2), 'utf8');

  console.log('SafeRoute Phase 5 recommendations complete.');
  console.log(
    `Overall (${recommendationsResult.activeMode}): ${recommendationsResult.overallAssessment.activeScore}/100 (${recommendationsResult.overallAssessment.activeClassification})`
  );
  console.log(`Recommend alternative route: ${recommendationsResult.overallAssessment.recommendAlternativeRoute}`);
  console.log(`High-risk hotspots grouped: ${recommendationsResult.hotspotRecommendations.length}`);
  console.log(`Nearest emergency highlights: ${recommendationsResult.nearestEmergencyFacilities.length}`);
  console.log(`Saved JSON: ${outJsonPath}`);
  console.log(`Saved Report: ${outMdPath}`);
  console.log(`Saved GeoJSON: ${outGeojsonPath}`);
}

if (require.main === module) {
  runCli();
}

module.exports = {
  groupContiguousZones,
  extractNearestEmergencyFacilities,
  generateSafetyRecommendations,
};
