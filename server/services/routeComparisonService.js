'use strict';
/**
 * Multi-route safety evaluation & comparison engine.
 * Combines:
 *   1. Phase 2 Infrastructure GeoJSON (hospitals, clinics, police, streetlights, construction, poor surface, hotspots, data coverage %)
 *   2. Part B SQLite Community Reports + Verification Engine (credibility S, corroboration C, freshness R(t)=e^(-lambda*t), duplicate clustering, conflicts, hard constraints)
 *   3. Multi-objective scoring: Score(R) = alpha * T_norm(R) + beta * S_norm(R) (lower cost = preferred for user's alpha/beta weights)
 *   4. Severe individual segment alerts so averages never hide a high-risk stretch
 *   5. Separate Safest vs Shortest recommendations + explicit why-not-recommended reasoning.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { withTimeout } = require('../utils/helpers');
const safetyService = require('./safetyService');
const { analyzeRouteComplete } = require('../safety_module/scripts/safety_module_api');

const INFRA_GEOJSON_PATH =
  process.env.INFRA_GEOJSON_PATH ||
  path.join(__dirname, '..', 'data', 'processed', 'all_safety_infrastructure.geojson');


let cachedNamedLandmarks = null;

function loadNamedLandmarks() {
  if (cachedNamedLandmarks !== null) return cachedNamedLandmarks;
  try {
    if (!fs.existsSync(INFRA_GEOJSON_PATH)) {
      cachedNamedLandmarks = [];
      return cachedNamedLandmarks;
    }
    const raw = JSON.parse(fs.readFileSync(INFRA_GEOJSON_PATH, 'utf8'));
    const list = [];
    (raw.features || []).forEach((f) => {
      const name = f && f.properties && typeof f.properties.name === 'string' ? f.properties.name.trim() : '';
      if (!name || !f.geometry) return;
      let lat = null;
      let lon = null;
      if (f.geometry.type === 'Point' && Array.isArray(f.geometry.coordinates)) {
        lon = f.geometry.coordinates[0];
        lat = f.geometry.coordinates[1];
      } else if (f.geometry.type === 'Polygon' && Array.isArray(f.geometry.coordinates?.[0]?.[0])) {
        lon = f.geometry.coordinates[0][0][0];
        lat = f.geometry.coordinates[0][0][1];
      }
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const cat = String(f.properties.category || '').replace(/_/g, ' ');
        list.push({ name, category: cat, lat, lon });
      }
    });
    cachedNamedLandmarks = list;
  } catch (_) {
    cachedNamedLandmarks = [];
  }
  return cachedNamedLandmarks;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestLandmark(lat, lon, maxMeters = 180) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const landmarks = loadNamedLandmarks();
  let best = null;
  let bestDist = maxMeters;
  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i];
    if (Math.abs(lm.lat - lat) > 0.0025 || Math.abs(lm.lon - lon) > 0.0025) continue;
    const d = haversineMeters(lat, lon, lm.lat, lm.lon);
    if (d < bestDist) {
      bestDist = d;
      best = { name: lm.name, category: lm.category, distanceMeters: Math.round(d) };
    }
  }
  return best;
}

function enrichRouteSteps(route) {
  const coords = (route && route.geometry && route.geometry.coordinates) || [];
  let rawSteps = Array.isArray(route && route.steps) ? route.steps : [];

  if (rawSteps.length === 0 && coords.length >= 2) {
    const first = coords[0];
    const last = coords[coords.length - 1];
    rawSteps = [
      {
        instruction: 'Start walking along the highlighted SafeRoute path',
        directionType: 'depart',
        distanceMeters: route.distanceMeters || 0,
        durationSeconds: route.durationSeconds || 0,
        lat: first[1],
        lon: first[0],
      },
      {
        instruction: 'Arrive at your destination',
        directionType: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        lat: last[1],
        lon: last[0],
      },
    ];
  }

  return rawSteps.map((s, idx) => {
    const lat = Number.isFinite(s.lat) ? s.lat : null;
    const lon = Number.isFinite(s.lon) ? s.lon : null;
    const lm = findNearestLandmark(lat, lon, 180);
    return {
      stepNumber: idx + 1,
      instruction: s.instruction || 'Continue walking',
      streetName: s.streetName || '',
      directionType: s.directionType || 'straight',
      distanceMeters: Number.isFinite(s.distanceMeters) ? s.distanceMeters : 0,
      durationSeconds: Number.isFinite(s.durationSeconds) ? s.durationSeconds : 0,
      lat,
      lon,
      landmark: lm ? `Near ${lm.name} (~${lm.distanceMeters} m)` : null,
    };
  });
}

function extractFeatureCounts(infra) {
  const byCat = (infra && infra.routeSummary && infra.routeSummary.uniqueCountsByCategory) || {};
  const policeStations = byCat.police_station || 0;
  const hospitals = byCat.hospital || 0;
  const clinics = byCat.clinic || 0;
  const streetlights = byCat.streetlight || 0;
  const cctv = byCat.cctv || 0;
  const construction = byCat.construction || 0;
  const poorSurface = byCat.poor_surface_candidate || 0;
  const otherHazards = (byCat.hazard || 0) + (byCat.road_closure || 0) + (byCat.dark_spot || 0);
  const totalHazards = construction + poorSurface + otherHazards;
  const hotspotCount = Array.isArray(infra && infra.hotspotRecommendations) ? infra.hotspotRecommendations.length : 0;

  const totalSegments = (infra && infra.routeSummary && infra.routeSummary.totalSegments) || 0;
  const inPilotSegments = (infra && infra.routeSummary && infra.routeSummary.inPilotBboxSegments) || 0;
  const coveragePct = totalSegments > 0 ? Math.round((inPilotSegments / totalSegments) * 100) : 0;

  return {
    policeStations,
    hospitals,
    clinics,
    streetlights,
    cctv,
    construction,
    poorSurface,
    totalHazards,
    hotspotCount,
    coveragePct,
  };
}

function summarizeCommunityCategories(safety) {
  const counts = (safety && (safety.countsByCategory || safety.categories)) || {};
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([cat, n]) => `${n} ${cat.replace(/_/g, ' ')}`)
    .join(', ');
}

function computeCombinedScore(infra, safety, counts) {
  const hasInfra = Boolean(infra && infra.ok && infra.overallAssessment);
  const baseScore = hasInfra ? infra.overallAssessment.activeScore : 60;

  const verification = safety && safety.verification;
  let reportPenalty = 0;
  if (verification && verification.uniqueIncidentCount > 0) {
    // Use time-decayed, credibility-weighted concern instead of raw unverified count
    reportPenalty = Math.min(28, Math.round(verification.totalConcern * 4.5));
  } else if (safety && safety.availableData) {
    reportPenalty = Math.min(25, (safety.reportCount ?? safety.totalReports ?? 0) * 5);
  }

  const hardConstraintPenalty = verification && verification.hasHardConstraint ? 25 : 0;
  const hotspotPenalty = Math.min(12, counts.hotspotCount * 3);

  const raw = Math.round(baseScore - reportPenalty - hardConstraintPenalty - hotspotPenalty);
  return Math.max(0, Math.min(100, raw));
}

function buildStrengths(infra, safety, counts, mode) {
  const strengths = [];
  const hasInfra = Boolean(infra && infra.ok && infra.overallAssessment);

  if (hasInfra) {
    const emergencyCount = counts.policeStations + counts.hospitals + counts.clinics;
    if (emergencyCount > 0) {
      const parts = [];
      if (counts.policeStations > 0) parts.push(`${counts.policeStations} police station${counts.policeStations > 1 ? 's' : ''}`);
      if (counts.hospitals > 0) parts.push(`${counts.hospitals} hospital${counts.hospitals > 1 ? 's' : ''}`);
      if (counts.clinics > 0) parts.push(`${counts.clinics} clinic${counts.clinics > 1 ? 's' : ''}`);
      strengths.push(`Emergency support nearby (250 m): ${parts.join(', ')}.`);
    }
    if (counts.streetlights > 0) {
      const density = infra.routeSummary && infra.routeSummary.streetlightDensityPer100m;
      strengths.push(
        `${counts.streetlights} streetlight${counts.streetlights > 1 ? 's' : ''} mapped` +
        (Number.isFinite(density) ? ` (${density}/100 m, ${mode} infra ${infra.overallAssessment.activeScore}/100).` : '.')
      );
    }
    if (counts.coveragePct >= 40 && counts.totalHazards === 0 && counts.hotspotCount === 0) {
      strengths.push('No construction zones, poor-surface hazards, or high-risk stretches detected within mapped coverage.');
    }
  }

  if (safety && safety.availableData) {
    const rc = safety.reportCount ?? safety.totalReports ?? 0;
    if (rc === 0) {
      strengths.push('0 community hazard reports within 100 m (note: no reports does not guarantee safety).');
    }
  }

  if (strengths.length === 0) {
    strengths.push('Walkable corridor available on OpenStreetMap pedestrian network.');
  }
  return strengths;
}

function buildRisks(infra, safety, counts, mode) {
  const risks = [];
  const hasInfra = Boolean(infra && infra.ok && infra.overallAssessment);
  const verification = safety && safety.verification;

  if (verification && verification.hasHardConstraint) {
    verification.hardConstraints.forEach((hc) => risks.push(`HARD CONSTRAINT: ${hc.message}`));
  }

  if (hasInfra) {
    if (counts.construction > 0) {
      risks.push(`${counts.construction} active construction zone${counts.construction > 1 ? 's' : ''} mapped near this route.`);
    }
    if (counts.poorSurface > 0) {
      risks.push(`${counts.poorSurface} poor road/footpath surface stretch${counts.poorSurface > 1 ? 'es' : ''} detected.`);
    }
    if (counts.coveragePct >= 40 && counts.hotspotCount > 0) {
      const weakest = infra.overallAssessment.weakestSegment;
      risks.push(
        `${counts.hotspotCount} severe segment alert${counts.hotspotCount > 1 ? 's' : ''} (${mode === 'night' ? 'low lighting / ' : ''}weakest ${weakest ? weakest.segmentId + ' = ' + weakest.score + '/100' : 'high risk'}).`
      );
    }
    if (counts.coveragePct < 40) {
      risks.push(`Not enough local street-level safety data mapped here yet (${counts.coveragePct}% coverage).`);
    } else if (counts.coveragePct < 100) {
      risks.push(`Partial infrastructure data coverage (${counts.coveragePct}% inside high-detail pilot boundary).`);
    }
  }

  if (safety && safety.availableData) {
    const rc = safety.reportCount ?? safety.totalReports ?? 0;
    if (rc > 0) {
      const catText = summarizeCommunityCategories(safety);
      const dupText = verification && verification.duplicateCount > 0
        ? ` (${verification.uniqueIncidentCount} unique after ${verification.duplicateCount} duplicate merge${verification.duplicateCount > 1 ? 's' : ''})`
        : '';
      const confText = verification && verification.conflictCount > 0 ? ' · Conflicting reports detected' : '';
      risks.push(`${rc} community report${rc > 1 ? 's' : ''}${dupText}: ${catText}${confText}.`);
    }
  }

  return risks;
}

function buildWhyNotRecommended(alt, safest, mode) {
  if (alt.isRecommended) return null;
  const reasons = [];

  if (alt.safety && alt.safety.verification && alt.safety.verification.hasHardConstraint) {
    reasons.push('active road blockage/closure hard constraint reported');
  }

  const scoreDiff = safest.combinedScore - alt.combinedScore;
  if (scoreDiff > 0) {
    reasons.push(`lower ${mode} safety score (${alt.combinedScore}/100 vs ${safest.combinedScore}/100 on Route ${safest.routeNumber})`);
  }

  const altReports = (alt.safety && alt.safety.availableData) ? (alt.safety.reportCount ?? 0) : 0;
  const bestReports = (safest.safety && safest.safety.availableData) ? (safest.safety.reportCount ?? 0) : 0;
  if (altReports > bestReports) {
    reasons.push(`${altReports - bestReports} more community hazard report${altReports - bestReports > 1 ? 's' : ''} nearby`);
  }

  if (alt.featureCounts.totalHazards > safest.featureCounts.totalHazards) {
    reasons.push(`more construction/surface hazards (${alt.featureCounts.totalHazards} vs ${safest.featureCounts.totalHazards})`);
  }

  if (alt.featureCounts.hotspotCount > safest.featureCounts.hotspotCount) {
    reasons.push(`more severe segment alerts (${alt.featureCounts.hotspotCount} vs ${safest.featureCounts.hotspotCount})`);
  }

  const altEmergency = alt.featureCounts.policeStations + alt.featureCounts.hospitals + alt.featureCounts.clinics;
  const bestEmergency = safest.featureCounts.policeStations + safest.featureCounts.hospitals + safest.featureCounts.clinics;
  if (altEmergency < bestEmergency) {
    reasons.push(`fewer nearby police/hospital/clinic facilities (${altEmergency} vs ${bestEmergency})`);
  }

  if (alt.limitedData || safest.limitedData || alt.combinedScore === null || safest.combinedScore === null) {
    return null;
  }
  if (reasons.length === 0) {
    return null;
  }

  const shortNote = alt.isShortest
    ? ` (Shortest option — ${Math.max(1, Math.round((safest.durationSeconds - alt.durationSeconds) / 60))} min faster, but lower safety)`
    : '';

  return `Why not safest: ${reasons.slice(0, 3).join(', ')}${shortNote}.`;
}

async function getSafetySafely(geometry) {
  try {
    const result = await withTimeout(safetyService.analyzeRoute(geometry), config.timeouts.safetyMs, 'safety analysis');
    if (!result || typeof result !== 'object') throw new Error('safety analysis returned an invalid result');
    return result;
  } catch (err) {
    console.error('[safety] unavailable:', err.message);
    return {
      availableData: false,
      status: 'unavailable',
      totalReports: 0,
      reportCount: 0,
      categories: {},
      countsByCategory: {},
      reports: [],
      assessment: null,
      dataLimitations:
        'Safety information could not be loaded. This does not mean the route is safe.',
    };
  }
}

function getInfraSafely(geometry, mode) {
  if (!fs.existsSync(INFRA_GEOJSON_PATH)) return null;
  try {
    return analyzeRouteComplete(geometry, {
      infraPath: INFRA_GEOJSON_PATH,
      mode: mode === 'day' ? 'day' : 'night',
    });
  } catch (err) {
    console.warn('[infra] skipped for route:', err.message);
    return null;
  }
}

/**
 * @param candidateRoutes Array of parsed Valhalla routes
 * @param mode 'night' | 'day'
 * @param safetyWeight beta in [0, 1] for Score(R) = alpha*T(R) + beta*S(R), default 0.7
 */

function buildEvidenceSummary(safety, featureCounts, isLimitedData) {
  const cov = featureCounts && Number.isFinite(featureCounts.coveragePct) ? Math.round(featureCounts.coveragePct) : 0;
  const unmapped = Math.max(0, 100 - cov);
  const reports = (safety && Array.isArray(safety.reports)) ? safety.reports : [];
  const reportCount = (safety && safety.availableData) ? (safety.reportCount ?? reports.length) : 0;

  let reportPart = '0 community reports';
  if (reportCount > 0) {
    let ageStr = '';
    const timestamps = reports
      .map((r) => (r && r.createdAt ? Date.parse(r.createdAt) : NaN))
      .filter((t) => Number.isFinite(t));
    if (timestamps.length > 0) {
      const newestMs = Math.max(...timestamps);
      const ageDays = Math.max(0, Math.round((Date.now() - newestMs) / (1000 * 60 * 60 * 24)));
      ageStr = ageDays === 0 ? ', today' : `, ${ageDays}d old`;
    }
    reportPart = `${reportCount} report${reportCount === 1 ? '' : 's'}${ageStr}, unverified`;
  }

  if (isLimitedData) {
    return `${reportPart} · ${cov}% corridor mapped · Not enough safety data`;
  }
  const lights = featureCounts ? (featureCounts.streetlights || 0) : 0;
  const blindNote = unmapped > 0 ? ` (${unmapped}% unmapped)` : '';
  return `${reportPart} · ${lights} mapped streetlight${lights === 1 ? '' : 's'} · ${cov}% mapped${blindNote}`;
}

async function compareRoutes(candidateRoutes, mode = 'night', safetyWeight = 0.7, liveContext = {}) {
  const activeMode = mode === 'day' ? 'day' : 'night';
  const beta = Number.isFinite(Number(safetyWeight)) ? Math.max(0, Math.min(1, Number(safetyWeight))) : 0.7;
  const alpha = Math.round((1 - beta) * 100) / 100;

  const evaluated = await Promise.all(
    candidateRoutes.map(async (route, idx) => {
      const safety = await getSafetySafely(route.geometry);
      const infra = getInfraSafely(route.geometry, activeMode);
      const featureCounts = extractFeatureCounts(infra);
      const hasSufficientInfra = featureCounts.coveragePct >= 40;
      let combinedScore = hasSufficientInfra ? computeCombinedScore(infra, safety, featureCounts) : null;
      const wx = liveContext && liveContext.weather;
      const weatherPenalty = wx && wx.alertLevel === 'high' ? 8 : (wx && wx.alertLevel === 'moderate' ? 4 : 0);
      if (combinedScore !== null && weatherPenalty > 0) {
        combinedScore = Math.max(0, combinedScore - weatherPenalty);
      }
      const nearestFacilities = Array.isArray(infra && infra.nearestEmergencyFacilities)
        ? infra.nearestEmergencyFacilities.slice(0, 4).map((f) => ({
            name: f.name,
            category: f.category,
            distanceMeters: Math.round(f.distanceMeters),
          }))
        : [];
      // P0 #1: NEVER show an "unlit / severe segment" alert when there is no local infra data!
      const severeSegmentAlert =
        hasSufficientInfra && infra && infra.overallAssessment && infra.overallAssessment.weakestSegment && infra.overallAssessment.weakestSegment.score < 50
          ? infra.overallAssessment.weakestSegment
          : null;

      return {
        routeNumber: idx + 1,
        ...route,
        steps: enrichRouteSteps(route),
        safety,
        infra,
        featureCounts,
        nearestFacilities,
        severeSegmentAlert,
        combinedScore,
        dataCoverageLabel:
          featureCounts.coveragePct >= 85 ? 'High' : featureCounts.coveragePct >= 40 ? 'Partial' : 'Limited',
        strengths: buildStrengths(infra, safety, featureCounts, activeMode),
        risks: [
          ...buildRisks(infra, safety, featureCounts, activeMode),
          ...(wx && weatherPenalty > 0
            ? [`Live weather alert: ${wx.headline || wx.condition} (${combinedScore !== null ? '-' + weatherPenalty + ' pts' : 'use caution'}).`]
            : []),
        ],
      };
    })
  );

  // Shortest, Fastest, and Multi-Objective Cost Score(R) = alpha*T_norm(R) + beta*S_norm(R)
  let shortestIndex = 0;
  let fastestIndex = 0;
  const minDur = Math.min(...evaluated.map((r) => r.durationSeconds));
  const maxDur = Math.max(...evaluated.map((r) => r.durationSeconds));

  evaluated.forEach((r, i) => {
    if (r.distanceMeters < evaluated[shortestIndex].distanceMeters) shortestIndex = i;
    if (r.durationSeconds < evaluated[fastestIndex].durationSeconds) fastestIndex = i;

    const tNorm = maxDur === minDur ? 0 : (r.durationSeconds - minDur) / (maxDur - minDur);
    const sNorm = r.combinedScore === null ? 0.5 : (100 - r.combinedScore) / 100;
    const hardAdd = r.safety && r.safety.verification && r.safety.verification.hasHardConstraint ? 0.5 : 0;
    r.multiObjectiveCost = Math.round((alpha * tNorm + beta * sNorm + hardAdd) * 100) / 100;
  });

  const shortestSec = evaluated[shortestIndex].durationSeconds;

  // Safest: purely by safety (no hard constraint -> highest combinedScore -> fewer reports -> fewer hazards)
  let safestIndex = 0;
  let preferredIndex = 0;
  evaluated.forEach((r, i) => {
    const best = evaluated[safestIndex];
    const rHard = Boolean(r.safety && r.safety.verification && r.safety.verification.hasHardConstraint);
    const bHard = Boolean(best.safety && best.safety.verification && best.safety.verification.hasHardConstraint);
    const rReports = (r.safety && r.safety.availableData) ? (r.safety.reportCount ?? 0) : 0;
    const bReports = (best.safety && best.safety.availableData) ? (best.safety.reportCount ?? 0) : 0;

    const rScore = r.combinedScore === null ? -1 : r.combinedScore;
    const bScore = best.combinedScore === null ? -1 : best.combinedScore;
    if (
      (!rHard && bHard) ||
      (rHard === bHard && rScore > bScore) ||
      (rHard === bHard && rScore === bScore && rReports < bReports) ||
      (rHard === bHard && rScore === bScore && rReports === bReports && r.durationSeconds < best.durationSeconds)
    ) {
      safestIndex = i;
    }

    if (r.multiObjectiveCost < evaluated[preferredIndex].multiObjectiveCost) {
      preferredIndex = i;
    }
  });

  // Fail-safe: when ALL routes lack safety data (<40% coverage), never coerce null to 0;
  // rank purely by walking time/distance and state this explicitly.
  const allInsufficientData = evaluated.every((r) => r.combinedScore === null);
  if (allInsufficientData) {
    safestIndex = shortestIndex;
    preferredIndex = shortestIndex;
  }

  const safest = evaluated[safestIndex];
  const alternatives = evaluated.map((r, i) => {
    const isRecommended = i === preferredIndex;
    const isShortest = i === shortestIndex;
    const isFastest = i === fastestIndex;
    const isPreferredBySlider = i === preferredIndex;
    const hasHardConstraint = Boolean(r.safety && r.safety.verification && r.safety.verification.hasHardConstraint);
    const extraMinutesVsShortest = Math.max(0, Math.round((r.durationSeconds - shortestSec) / 60));

    const coveragePct = r.featureCounts && Number.isFinite(r.featureCounts.coveragePct) ? Math.round(r.featureCounts.coveragePct) : 0;
    const unmappedPct = Math.max(0, 100 - coveragePct);
    const isLimitedData = r.combinedScore === null || r.dataCoverageLabel === 'Limited';
    const isPartialCoverage = !isLimitedData && coveragePct < 85;

    // Fail-safe tiering:
    // - <40% mapped -> 'limited' (blue, NO numeric score, NEVER green)
    // - 40-84% mapped (e.g. 70% mapped / 30% blind) -> NEVER awarded green 'safe'; capped at 'moderate' with blind-spot warning
    let safetyTier = 'moderate';
    if (hasHardConstraint || (!isLimitedData && (r.combinedScore < 45 || r.featureCounts.hotspotCount >= 2))) {
      safetyTier = 'risk';
    } else if (isLimitedData) {
      safetyTier = 'limited';
    } else if (r.combinedScore >= 70 && !isPartialCoverage) {
      safetyTier = 'safe';
    } else {
      safetyTier = 'moderate';
    }

    const TIER_COLORS = { safe: '#16a34a', moderate: '#f97316', risk: '#dc2626', limited: '#2563eb' };
    const routeColor = TIER_COLORS[safetyTier];

    let badge = 'Moderate Reported Risk';
    const isSafest = i === safestIndex;
    if (hasHardConstraint) badge = 'Road Blockage · High Risk';
    else if (isLimitedData) badge = isShortest ? 'Shortest · No Safety Data' : 'Route Option · No Safety Data';
    else if (safetyTier === 'risk') badge = 'Higher Reported Risk';
    else if (isPartialCoverage) badge = isRecommended ? `Fewer Reported Risks · ${unmappedPct}% Unmapped` : `Partial Data (${coveragePct}% mapped)`;
    else if (isRecommended && isSafest && isShortest) badge = 'Fewer Reported Risks & Shortest';
    else if (isRecommended && isSafest) badge = 'Fewer Reported Risks (Recommended)';
    else if (isRecommended) badge = 'Best Match (Slider Recommended)';
    else if (isSafest) badge = 'Fewer Reported Risks';
    else if (safetyTier === 'safe') badge = 'Lower Reported Risk';
    else if (isShortest) badge = 'Shortest · Moderate Risk';

    const partialCoverageWarning = isPartialCoverage
      ? `Blind-spot warning: ${unmappedPct}% of this route has no mapped safety data — do not assume unmapped stretches are safe.`
      : null;

    const risksWithBlindSpot = partialCoverageWarning
      ? [partialCoverageWarning, ...(r.risks || [])]
      : (r.risks || []);

    const safeInfra = isLimitedData && r.infra
      ? { ...r.infra, mapOverlayGeojson: null, hotspotZones: [] }
      : r.infra;
    const item = {
      ...r,
      infra: safeInfra,
      risks: risksWithBlindSpot,
      isRecommended,
      isShortest,
      isFastest,
      isPreferredBySlider,
      hasHardConstraint,
      limitedData: isLimitedData,
      unmappedPct,
      partialCoverageWarning,
      evidenceSummary: buildEvidenceSummary(r.safety, r.featureCounts, isLimitedData),
      safetyTier,
      routeColor,
      badge,
      extraMinutesVsFastest: extraMinutesVsShortest,
    };
    item.whyNotRecommended = isLimitedData
      ? null
      : buildWhyNotRecommended(item, { ...safest, isRecommended: true }, activeMode);
    return item;
  });

  const safestRoute = alternatives[safestIndex];
  const shortestRoute = alternatives[shortestIndex];
  const sameBestAndShortest = safestIndex === shortestIndex;

  const allLimited = alternatives.every((a) => a.limitedData);
  let comparisonSummary;
  if (allLimited) {
    comparisonSummary = `Not enough safety data in this area — showing ${alternatives.length} route${alternatives.length > 1 ? 's' : ''} ranked by walking time/distance only.`;
  } else if (alternatives.length === 1) {
    const scoreTxt = safestRoute.combinedScore === null ? 'Not enough safety data' : `${safestRoute.combinedScore}/100 (${100 - safestRoute.unmappedPct}% mapped)`;
    comparisonSummary = `Found 1 walkable route (Route 1 · ${activeMode} risk score ${scoreTxt}).`;
  } else if (sameBestAndShortest) {
    comparisonSummary = `Found ${alternatives.length} routes (${activeMode} mode). Route ${safestRoute.routeNumber} has both Fewer Reported Risks (${safestRoute.combinedScore}/100) and the Shortest distance (${(safestRoute.distanceMeters / 1000).toFixed(1)} km).`;
  } else {
    comparisonSummary =
      `Found ${alternatives.length} routes (${activeMode} mode · ${beta >= 0.65 ? "Lower risk priority" : beta <= 0.35 ? "Faster route priority" : "Balanced"}). ` +
      `Fewer Reported Risks: Route ${safestRoute.routeNumber} (${safestRoute.combinedScore}/100, +${safestRoute.extraMinutesVsFastest} min) · ` +
      `Shortest: Route ${shortestRoute.routeNumber} (${(shortestRoute.distanceMeters / 1000).toFixed(1)} km, ${shortestRoute.combinedScore === null ? 'Not enough safety data' : 'score ' + shortestRoute.combinedScore + '/100'}).`;
  }

  const bestAlt = alternatives[safestIndex] || alternatives[0];
  const hasLimitedData = !bestAlt || bestAlt.dataCoverageLabel === 'Limited';
  const pilot = config.pilotArea || { minLat: 16.16, maxLat: 16.26, minLon: 77.31, maxLon: 77.47 };
  const firstPt = bestAlt && bestAlt.geometry && bestAlt.geometry.coordinates && bestAlt.geometry.coordinates[0];
  const lastPt = bestAlt && bestAlt.geometry && bestAlt.geometry.coordinates && bestAlt.geometry.coordinates[bestAlt.geometry.coordinates.length - 1];
  const inZonePt = (pt) => pt && pt[1] >= pilot.minLat && pt[1] <= pilot.maxLat && pt[0] >= pilot.minLon && pt[0] <= pilot.maxLon;
  const inServiceZone = Boolean(inZonePt(firstPt) && inZonePt(lastPt));

  let safetyProtocolDisclaimer = null;
  if (hasLimitedData) {
    safetyProtocolDisclaimer =
      'Safety Protocol Notice (Limited Local Data): Detailed street-level lighting and hazard data is limited along parts of this route. ' +
      'Do NOT treat this score as guaranteed safety — prefer well-lit main roads (e.g. Gadwal Road / Station Road), travel with friends after dark, keep Live GPS & SOS ready, and submit a report after reaching safely to help other IIIT Raichur students.';
  } else if (!inServiceZone) {
    safetyProtocolDisclaimer =
      'Zone Notice: This route extends outside the IIIT Raichur & Raichur Main City student focus zone. Please exercise extra caution and verify local conditions.';
  }

  return {
    mode: activeMode,
    weights: { alpha, beta },
    inServiceZone,
    hasLimitedData,
    safetyProtocolDisclaimer,
    recommendedIndex: preferredIndex,
    preferredIndex,
    safestIndex,
    shortestIndex,
    fastestIndex,
    sameBestAndShortest,
    comparisonSummary,
    alternatives,
  };
}

module.exports = { compareRoutes, computeCombinedScore, extractFeatureCounts };
