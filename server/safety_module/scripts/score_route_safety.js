#!/usr/bin/env node
/**
 * SafeRoute - Phase 4: Safety Scoring & Classification
 *
 * Consumes Phase 3 output (phase3_route_analysis.json) and computes transparent,
 * explainable 0-100 safety scores and classification tiers for every route segment
 * and the overall route (for both Night and Day pedestrian modes).
 *
 * Zero external npm dependencies (pure Node.js 18+).
 */

'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Heuristic / literature-informed scoring priors (CPTED, UN-Habitat Safer Cities,
 * Welsh & Farrington 2008 lighting meta-analysis, IRC:103-2012 pedestrian guidelines).
 * NOTE: Weights are capped heuristic priors — not empirically fitted to police FIR data.
 * Full justification, caps, and calibration plan: docs/SCORING_METHODOLOGY.md
 */
const DEFAULT_SCORING_CONFIG = Object.freeze({
  baseScore: 50,
  mode: 'night', // 'night' | 'day'
  streetBufferMeters: 50,
  emergencyBufferMeters: 250,
  weights: {
    streetlightNightPerUnit: 10,
    streetlightNightCap: 25,
    unlitNightPenalty: -15,
    streetlightDayPerUnit: 3,
    streetlightDayCap: 8,
    policeBase: 12,
    policeCap: 15,
    majorEmergencyBase: 8, // hospital, fire_station, ambulance_station
    majorEmergencyCap: 12,
    clinicPerUnit: 4,
    clinicCap: 10,
    mappedHazardPerUnit: -20,
    mappedHazardCap: -35,
    constructionPerUnit: -15,
    constructionCap: -30,
    poorSurfacePerUnit: -10,
    poorSurfaceCap: -20,
  },
});

const CLASSIFICATION_TIERS = Object.freeze([
  { min: 80, label: 'Lower Reported Risk', color: '#16a34a', level: 'low_risk' },
  { min: 60, label: 'Moderate Reported Risk', color: '#eab308', level: 'moderate_risk' },
  { min: 40, label: 'Caution Advised', color: '#f97316', level: 'elevated_risk' },
  { min: 0, label: 'High Risk', color: '#dc2626', level: 'high_risk' },
]);

function classifyScore(score) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  for (const tier of CLASSIFICATION_TIERS) {
    if (clamped >= tier.min) {
      return {
        label: tier.label,
        color: tier.color,
        level: tier.level,
      };
    }
  }
  return CLASSIFICATION_TIERS[CLASSIFICATION_TIERS.length - 1];
}

/**
 * Spatial decay multiplier:
 * 1.0 if within inner 50% of buffer radius, linearly decaying to 0.75 at buffer edge.
 */
function distanceDecayMultiplier(distanceMeters, maxBufferMeters) {
  if (typeof distanceMeters !== 'number' || maxBufferMeters <= 0) return 1.0;
  const ratio = Math.max(0, Math.min(1, distanceMeters / maxBufferMeters));
  if (ratio <= 0.5) return 1.0;
  return 1.0 - (ratio - 0.5) * 0.5;
}

/**
 * Score a single Phase 3 segment for a given mode ('night' | 'day').
 */
function scoreSegment(segment, mode = 'night', config = DEFAULT_SCORING_CONFIG) {
  const w = config.weights;
  const safetyList = Array.isArray(segment.safetyInfrastructure) ? segment.safetyInfrastructure : [];
  const hazardList = Array.isArray(segment.hazards) ? segment.hazards : [];

  const streetlights = safetyList.filter((f) => f.category === 'streetlight');
  const policeStations = safetyList.filter((f) => f.category === 'police_station');
  const majorEmergency = safetyList.filter((f) =>
    ['hospital', 'fire_station', 'ambulance_station'].includes(f.category)
  );
  const clinics = safetyList.filter((f) => f.category === 'clinic');

  const mappedHazards = hazardList.filter((f) => f.category === 'mapped_hazard');
  const constructions = hazardList.filter((f) => f.category === 'construction');
  const poorSurfaces = hazardList.filter((f) => f.category === 'poor_surface_candidate');

  const breakdown = [];
  let score = config.baseScore;

  // 1. Lighting factor
  if (mode === 'night') {
    if (streetlights.length === 0) {
      score += w.unlitNightPenalty;
      breakdown.push({
        factor: 'lighting',
        delta: w.unlitNightPenalty,
        reason: 'No streetlights detected within 50m (nighttime visibility risk)',
      });
    } else {
      const rawLight = streetlights.reduce(
        (sum, f) =>
          sum + w.streetlightNightPerUnit * distanceDecayMultiplier(f.distanceMeters, config.streetBufferMeters),
        0
      );
      const lightDelta = Number(Math.min(w.streetlightNightCap, rawLight).toFixed(2));
      score += lightDelta;
      breakdown.push({
        factor: 'lighting',
        delta: lightDelta,
        reason: `${streetlights.length} streetlight(s) within ${config.streetBufferMeters}m`,
      });
    }
  } else {
    if (streetlights.length > 0) {
      const rawLight = streetlights.length * w.streetlightDayPerUnit;
      const lightDelta = Number(Math.min(w.streetlightDayCap, rawLight).toFixed(2));
      score += lightDelta;
      breakdown.push({
        factor: 'lighting',
        delta: lightDelta,
        reason: `${streetlights.length} streetlight(s) (daytime urban corridor indicator)`,
      });
    }
  }

  // 2. Police presence
  if (policeStations.length > 0) {
    const nearest = policeStations[0];
    const decay = distanceDecayMultiplier(nearest.distanceMeters, config.emergencyBufferMeters);
    const rawPolice = w.policeBase * decay + Math.max(0, policeStations.length - 1) * 3;
    const policeDelta = Number(Math.min(w.policeCap, rawPolice).toFixed(2));
    score += policeDelta;
    breakdown.push({
      factor: 'police_presence',
      delta: policeDelta,
      reason: `${policeStations.length} police station(s) within ${config.emergencyBufferMeters}m (nearest: ${nearest.distanceMeters}m)`,
    });
  }

  // 3. Major emergency services (hospital, fire_station, ambulance_station)
  if (majorEmergency.length > 0) {
    const nearest = majorEmergency[0];
    const decay = distanceDecayMultiplier(nearest.distanceMeters, config.emergencyBufferMeters);
    const rawEmerg = w.majorEmergencyBase * decay + Math.max(0, majorEmergency.length - 1) * 2;
    const emergDelta = Number(Math.min(w.majorEmergencyCap, rawEmerg).toFixed(2));
    score += emergDelta;
    breakdown.push({
      factor: 'major_emergency_access',
      delta: emergDelta,
      reason: `${majorEmergency.length} major emergency facility(ies) within ${config.emergencyBufferMeters}m (nearest: ${nearest.distanceMeters}m)`,
    });
  }

  // 4. Clinics (pedestrian activity & basic medical access)
  if (clinics.length > 0) {
    const rawClinic = clinics.length * w.clinicPerUnit;
    const clinicDelta = Number(Math.min(w.clinicCap, rawClinic).toFixed(2));
    score += clinicDelta;
    breakdown.push({
      factor: 'clinic_access',
      delta: clinicDelta,
      reason: `${clinics.length} clinic(s) within ${config.emergencyBufferMeters}m`,
    });
  }

  // 5. Hazards: mapped hazards, construction, poor surface
  if (mappedHazards.length > 0) {
    const rawHaz = mappedHazards.reduce(
      (sum, f) =>
        sum + w.mappedHazardPerUnit * distanceDecayMultiplier(f.distanceMeters, config.streetBufferMeters),
      0
    );
    const hazDelta = Number(Math.max(w.mappedHazardCap, rawHaz).toFixed(2));
    score += hazDelta;
    breakdown.push({
      factor: 'mapped_hazard',
      delta: hazDelta,
      reason: `${mappedHazards.length} mapped hazard(s) within ${config.streetBufferMeters}m`,
    });
  }

  if (constructions.length > 0) {
    const rawCon = constructions.reduce(
      (sum, f) =>
        sum + w.constructionPerUnit * distanceDecayMultiplier(f.distanceMeters, config.streetBufferMeters),
      0
    );
    const conDelta = Number(Math.max(w.constructionCap, rawCon).toFixed(2));
    score += conDelta;
    breakdown.push({
      factor: 'construction',
      delta: conDelta,
      reason: `${constructions.length} active construction zone(s) within ${config.streetBufferMeters}m`,
    });
  }

  if (poorSurfaces.length > 0) {
    const rawSurf = poorSurfaces.reduce(
      (sum, f) =>
        sum + w.poorSurfacePerUnit * distanceDecayMultiplier(f.distanceMeters, config.streetBufferMeters),
      0
    );
    const surfDelta = Number(Math.max(w.poorSurfaceCap, rawSurf).toFixed(2));
    score += surfDelta;
    breakdown.push({
      factor: 'poor_surface',
      delta: surfDelta,
      reason: `${poorSurfaces.length} poor surface candidate(s) within ${config.streetBufferMeters}m`,
    });
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const classification = classifyScore(finalScore);

  return {
    score: finalScore,
    rawScore: Number(score.toFixed(2)),
    classification: classification.label,
    color: classification.color,
    riskLevel: classification.level,
    breakdown,
  };
}

/**
 * Aggregate segment scores into a length-weighted route summary for a given mode.
 */
function summarizeRouteMode(scoredSegments, modeKey) {
  let weightedSum = 0;
  let totalLength = 0;
  let minSeg = null;
  let maxSeg = null;

  const tierDistribution = {
    'Lower Reported Risk': { segments: 0, meters: 0 },
    'Moderate Reported Risk': { segments: 0, meters: 0 },
    'Caution Advised': { segments: 0, meters: 0 },
    'High Risk': { segments: 0, meters: 0 },
  };

  for (const seg of scoredSegments) {
    const evalObj = seg.modes[modeKey];
    const len = seg.lengthMeters || 0;
    weightedSum += evalObj.score * len;
    totalLength += len;

    if (!minSeg || evalObj.score < minSeg.score) {
      minSeg = { segmentId: seg.segmentId, score: evalObj.score, classification: evalObj.classification };
    }
    if (!maxSeg || evalObj.score > maxSeg.score) {
      maxSeg = { segmentId: seg.segmentId, score: evalObj.score, classification: evalObj.classification };
    }

    tierDistribution[evalObj.classification].segments += 1;
    tierDistribution[evalObj.classification].meters = Number(
      (tierDistribution[evalObj.classification].meters + len).toFixed(2)
    );
  }

  const overallScore = totalLength > 0 ? Math.round(weightedSum / totalLength) : 0;
  const overallClass = classifyScore(overallScore);

  return {
    mode: modeKey,
    overallScore,
    classification: overallClass.label,
    color: overallClass.color,
    riskLevel: overallClass.level,
    weakestSegment: minSeg,
    safestSegment: maxSeg,
    hasHighRiskSegment: tierDistribution['High Risk'].segments > 0,
    tierDistribution,
  };
}

/**
 * Run complete Phase 4 Safety Scoring & Classification on Phase 3 analysis JSON.
 */
function scoreRouteSafety(phase3Data, options = {}) {
  if (!phase3Data || !Array.isArray(phase3Data.segments)) {
    throw new Error('Invalid Phase 3 analysis data: missing segments array.');
  }

  const config = {
    ...DEFAULT_SCORING_CONFIG,
    mode: options.mode === 'day' ? 'day' : 'night',
    streetBufferMeters:
      phase3Data.config?.streetBufferMeters || DEFAULT_SCORING_CONFIG.streetBufferMeters,
    emergencyBufferMeters:
      phase3Data.config?.emergencyBufferMeters || DEFAULT_SCORING_CONFIG.emergencyBufferMeters,
  };

  const scoredSegments = phase3Data.segments.map((seg) => {
    const nightEval = scoreSegment(seg, 'night', config);
    const dayEval = scoreSegment(seg, 'day', config);
    const activeEval = config.mode === 'day' ? dayEval : nightEval;

    return {
      segmentId: seg.segmentId,
      index: seg.index,
      start: seg.start,
      end: seg.end,
      midpoint: seg.midpoint,
      points: seg.points,
      lengthMeters: seg.lengthMeters,
      cumulativeDistanceMeters: seg.cumulativeDistanceMeters,
      inPilotBbox: seg.inPilotBbox,
      counts: seg.counts,
      activeMode: config.mode,
      safetyScore: activeEval.score,
      classification: activeEval.classification,
      color: activeEval.color,
      riskLevel: activeEval.riskLevel,
      modes: {
        night: nightEval,
        day: dayEval,
      },
    };
  });

  const nightSummary = summarizeRouteMode(scoredSegments, 'night');
  const daySummary = summarizeRouteMode(scoredSegments, 'day');
  const activeSummary = config.mode === 'day' ? daySummary : nightSummary;

  const scoringResult = {
    phase: 'Phase 4: Safety Scoring & Classification',
    generatedAt: new Date().toISOString(),
    activeMode: config.mode,
    pilotBbox: phase3Data.config?.pilotBbox || null,
    scoringModel: {
      scale: '0-100',
      baseScore: config.baseScore,
      tiers: CLASSIFICATION_TIERS,
      weights: config.weights,
    },
    routeSummary: {
      totalLengthMeters: phase3Data.routeSummary?.totalLengthMeters || 0,
      totalSegments: scoredSegments.length,
      activeModeSummary: activeSummary,
      night: nightSummary,
      day: daySummary,
    },
    segments: scoredSegments,
  };

  const scoredGeojson = {
    type: 'FeatureCollection',
    features: scoredSegments.map((seg) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: seg.points.map(([lat, lon]) => [lon, lat]),
      },
      properties: {
        segmentId: seg.segmentId,
        index: seg.index,
        lengthMeters: seg.lengthMeters,
        inPilotBbox: seg.inPilotBbox,
        activeMode: seg.activeMode,
        safetyScore: seg.safetyScore,
        classification: seg.classification,
        color: seg.color,
        riskLevel: seg.riskLevel,
        nightScore: seg.modes.night.score,
        nightClassification: seg.modes.night.classification,
        dayScore: seg.modes.day.score,
        dayClassification: seg.modes.day.classification,
        totalSafetyFeatures: seg.counts?.totalSafetyFeatures || 0,
        totalHazardFeatures: seg.counts?.totalHazardFeatures || 0,
      },
    })),
  };

  return { scoringResult, scoredGeojson };
}

function runCli() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };

  const inPath = getArg('--input', path.join('data', 'processed', 'phase3_route_analysis.json'));
  const outJsonPath = getArg('--out', path.join('data', 'processed', 'phase4_safety_scores.json'));
  const outGeojsonPath = getArg(
    '--out-geojson',
    path.join('data', 'processed', 'phase4_scored_segments.geojson')
  );
  const mode = getArg('--mode', 'night');

  if (!fs.existsSync(inPath)) {
    console.error(`Error: Phase 3 file not found at "${inPath}"`);
    process.exit(1);
  }

  const phase3Data = JSON.parse(fs.readFileSync(inPath, 'utf8'));
  const { scoringResult, scoredGeojson } = scoreRouteSafety(phase3Data, { mode });

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.mkdirSync(path.dirname(outGeojsonPath), { recursive: true });

  fs.writeFileSync(outJsonPath, JSON.stringify(scoringResult, null, 2), 'utf8');
  fs.writeFileSync(outGeojsonPath, JSON.stringify(scoredGeojson, null, 2), 'utf8');

  const n = scoringResult.routeSummary.night;
  const d = scoringResult.routeSummary.day;

  console.log('SafeRoute Phase 4 scoring complete.');
  console.log(`Active mode: ${scoringResult.activeMode}`);
  console.log(`Night Route Score: ${n.overallScore}/100 (${n.classification}) | Weakest: ${n.weakestSegment.segmentId} (${n.weakestSegment.score})`);
  console.log(`Day Route Score:   ${d.overallScore}/100 (${d.classification}) | Weakest: ${d.weakestSegment.segmentId} (${d.weakestSegment.score})`);
  console.log('Night Tier Distribution:', JSON.stringify(n.tierDistribution));
  console.log(`Saved JSON: ${outJsonPath}`);
  console.log(`Saved GeoJSON: ${outGeojsonPath}`);
}

if (require.main === module) {
  runCli();
}

module.exports = {
  DEFAULT_SCORING_CONFIG,
  CLASSIFICATION_TIERS,
  classifyScore,
  scoreSegment,
  scoreRouteSafety,
};
