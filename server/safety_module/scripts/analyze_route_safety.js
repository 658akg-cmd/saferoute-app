#!/usr/bin/env node
/**
 * SafeRoute - Phase 3: Route-Based Safety Data Analysis
 *
 * Splits a pedestrian route (Valhalla polyline6, GeoJSON LineString, or coordinate array)
 * into uniform segments and maps nearby Phase 2 safety infrastructure & hazard candidates
 * within the Indiranagar-Domlur, Bengaluru pilot bounding box.
 *
 * Zero external npm dependencies (pure Node.js 18+).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const PILOT_BBOX = Object.freeze({
  south: 12.95,
  west: 77.62,
  north: 12.995,
  east: 77.66,
});

const DEFAULT_CONFIG = Object.freeze({
  segmentLengthMeters: 100,
  streetBufferMeters: 50,
  emergencyBufferMeters: 250,
});

const EMERGENCY_CATEGORIES = new Set([
  'police_station',
  'hospital',
  'clinic',
  'fire_station',
  'ambulance_station',
]);

const HAZARD_CATEGORIES = new Set([
  'construction',
  'poor_surface_candidate',
  'mapped_hazard',
]);

const POSITIVE_CATEGORIES = new Set([
  'streetlight',
  'police_station',
  'hospital',
  'clinic',
  'fire_station',
  'ambulance_station',
]);

const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine distance between two [lat, lon] points in meters.
 */
function haversineMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Decode an encoded polyline string (Valhalla default precision = 6 -> 1e6).
 * Returns array of [lat, lon].
 */
function decodePolyline(encoded, precision = 6) {
  if (typeof encoded !== 'string' || encoded.length === 0) {
    throw new Error('Polyline string must be a non-empty string.');
  }
  const factor = Math.pow(10, precision);
  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += deltaLon;

    coordinates.push([lat / factor, lon / factor]);
  }

  return coordinates;
}

/**
 * Encode [lat, lon] coordinates to polyline string (default precision = 6 for Valhalla).
 */
function encodePolyline(coordinates, precision = 6) {
  const factor = Math.pow(10, precision);
  let output = '';
  let prevLat = 0;
  let prevLon = 0;

  const encodeValue = (num) => {
    let v = num < 0 ? ~(num << 1) : num << 1;
    let chunk = '';
    while (v >= 0x20) {
      chunk += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    chunk += String.fromCharCode(v + 63);
    return chunk;
  };

  for (const [lat, lon] of coordinates) {
    const intLat = Math.round(lat * factor);
    const intLon = Math.round(lon * factor);
    output += encodeValue(intLat - prevLat);
    output += encodeValue(intLon - prevLon);
    prevLat = intLat;
    prevLon = intLon;
  }

  return output;
}

/**
 * Normalize various route input formats into an array of [lat, lon].
 * Supports:
 * 1. Valhalla API response ({ trip: { legs: [{ shape: "..." }] } })
 * 2. GeoJSON FeatureCollection / Feature / LineString ([lon, lat])
 * 3. Array of [lat, lon] or { lat, lon }
 */
function parseRouteInput(routeInput, polylinePrecision = 6) {
  if (!routeInput) {
    throw new Error('Route input is empty or undefined.');
  }

  // Case 1: Valhalla response object
  if (routeInput.trip && Array.isArray(routeInput.trip.legs)) {
    const allCoords = [];
    for (const leg of routeInput.trip.legs) {
      if (typeof leg.shape === 'string') {
        const decoded = decodePolyline(leg.shape, polylinePrecision);
        for (const pt of decoded) {
          if (
            allCoords.length === 0 ||
            allCoords[allCoords.length - 1][0] !== pt[0] ||
            allCoords[allCoords.length - 1][1] !== pt[1]
          ) {
            allCoords.push(pt);
          }
        }
      }
    }
    if (allCoords.length >= 2) return allCoords;
  }

  // Case 1b: Direct { shape: "..." }
  if (typeof routeInput.shape === 'string') {
    return decodePolyline(routeInput.shape, polylinePrecision);
  }

  // Case 2: GeoJSON FeatureCollection / Feature / LineString
  if (routeInput.type === 'FeatureCollection' && Array.isArray(routeInput.features)) {
    const lineFeature = routeInput.features.find(
      (f) => f.geometry && f.geometry.type === 'LineString'
    );
    if (lineFeature) {
      return lineFeature.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
    }
  }
  if (routeInput.type === 'Feature' && routeInput.geometry?.type === 'LineString') {
    return routeInput.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  }
  if (routeInput.type === 'LineString' && Array.isArray(routeInput.coordinates)) {
    return routeInput.coordinates.map(([lon, lat]) => [lat, lon]);
  }

  // Case 3: Raw array of [lat, lon] or { lat, lon }
  if (Array.isArray(routeInput) && routeInput.length >= 2) {
    return routeInput.map((pt) => {
      if (Array.isArray(pt) && pt.length >= 2) {
        return [Number(pt[0]), Number(pt[1])];
      }
      if (pt && typeof pt.lat === 'number' && typeof pt.lon === 'number') {
        return [pt.lat, pt.lon];
      }
      if (pt && typeof pt.latitude === 'number' && typeof pt.longitude === 'number') {
        return [pt.latitude, pt.longitude];
      }
      throw new Error('Unrecognized coordinate format in route array.');
    });
  }

  throw new Error(
    'Unsupported route format. Expected Valhalla response, GeoJSON LineString, or coordinate array.'
  );
}

function isPointInBbox(lat, lon, bbox = PILOT_BBOX) {
  return (
    lat >= bbox.south &&
    lat <= bbox.north &&
    lon >= bbox.west &&
    lon <= bbox.east
  );
}

/**
 * Split a route ([lat, lon][]) into uniform segments of max `segmentLengthMeters`.
 */
function segmentRoute(coordinates, segmentLengthMeters = DEFAULT_CONFIG.segmentLengthMeters, bbox = PILOT_BBOX) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    throw new Error('Route must contain at least 2 coordinates.');
  }

  const segments = [];
  let cumulativeDistance = 0;
  let segIndex = 1;

  let currentStart = coordinates[0];
  let accumulatedInSeg = 0;
  let segPoints = [currentStart];

  for (let i = 1; i < coordinates.length; i++) {
    let prevPt = coordinates[i - 1];
    const nextPt = coordinates[i];
    let edgeDist = haversineMeters(prevPt[0], prevPt[1], nextPt[0], nextPt[1]);

    while (accumulatedInSeg + edgeDist >= segmentLengthMeters && edgeDist > 0) {
      const remainingNeeded = segmentLengthMeters - accumulatedInSeg;
      const ratio = remainingNeeded / edgeDist;
      const splitLat = prevPt[0] + ratio * (nextPt[0] - prevPt[0]);
      const splitLon = prevPt[1] + ratio * (nextPt[1] - prevPt[1]);
      const splitPt = [Number(splitLat.toFixed(6)), Number(splitLon.toFixed(6))];

      segPoints.push(splitPt);
      const segLen = accumulatedInSeg + remainingNeeded;
      cumulativeDistance += segLen;

      segments.push(buildSegmentObject(segIndex++, segPoints, segLen, cumulativeDistance, bbox));

      // Reset for next segment starting at splitPt
      prevPt = splitPt;
      segPoints = [splitPt];
      accumulatedInSeg = 0;
      edgeDist = haversineMeters(prevPt[0], prevPt[1], nextPt[0], nextPt[1]);
    }

    if (edgeDist > 0) {
      segPoints.push(nextPt);
      accumulatedInSeg += edgeDist;
    }
  }

  // Final trailing segment (if > 1m)
  if (accumulatedInSeg > 1 && segPoints.length >= 2) {
    cumulativeDistance += accumulatedInSeg;
    segments.push(
      buildSegmentObject(segIndex++, segPoints, accumulatedInSeg, cumulativeDistance, bbox)
    );
  }

  return segments;
}

function buildSegmentObject(index, points, lengthMeters, cumulativeDistanceMeters, bbox) {
  const start = points[0];
  const end = points[points.length - 1];
  const midLat = (start[0] + end[0]) / 2;
  const midLon = (start[1] + end[1]) / 2;

  return {
    segmentId: `seg_${String(index).padStart(3, '0')}`,
    index,
    start: { lat: start[0], lon: start[1] },
    end: { lat: end[0], lon: end[1] },
    midpoint: { lat: Number(midLat.toFixed(6)), lon: Number(midLon.toFixed(6)) },
    points,
    lengthMeters: Number(lengthMeters.toFixed(2)),
    cumulativeDistanceMeters: Number(cumulativeDistanceMeters.toFixed(2)),
    inPilotBbox: isPointInBbox(start[0], start[1], bbox) && isPointInBbox(end[0], end[1], bbox),
  };
}

/**
 * Shortest distance in meters from point P(pLat, pLon) to segment AB ([aLat, aLon], [bLat, bLon])
 * using local equirectangular projection (high accuracy for small pedestrian segments).
 */
function pointToSegmentDistanceMeters(pLat, pLon, aLat, aLon, bLat, bLon) {
  const refLatRad = toRadians((aLat + bLat) / 2);
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = 111412.84 * Math.cos(refLatRad);

  const ax = (aLon - pLon) * metersPerDegLon;
  const ay = (aLat - pLat) * metersPerDegLat;
  const bx = (bLon - pLon) * metersPerDegLon;
  const by = (bLat - pLat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    return Math.sqrt(ax * ax + ay * ay);
  }

  let t = -(ax * dx + ay * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));

  const closestX = ax + t * dx;
  const closestY = ay + t * dy;

  return Math.sqrt(closestX * closestX + closestY * closestY);
}

/**
 * Compute shortest distance from a feature to a polyline segment (which may have >2 vertices).
 */
function featureToPolylineSegmentDistance(featureLat, featureLon, segmentPoints) {
  let minDist = Infinity;
  for (let i = 0; i < segmentPoints.length - 1; i++) {
    const [aLat, aLon] = segmentPoints[i];
    const [bLat, bLon] = segmentPoints[i + 1];
    const d = pointToSegmentDistanceMeters(featureLat, featureLon, aLat, aLon, bLat, bLon);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Extract normalized [lat, lon] and metadata from a Phase 2 GeoJSON feature.
 */
function extractFeatureRecord(feature) {
  const props = feature.properties || {};
  const geom = feature.geometry;

  let lat = typeof props.latitude === 'number' ? props.latitude : null;
  let lon = typeof props.longitude === 'number' ? props.longitude : null;

  if ((lat === null || lon === null) && geom) {
    if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
      lon = geom.coordinates[0];
      lat = geom.coordinates[1];
    } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
      const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
      lon = mid[0];
      lat = mid[1];
    } else if (geom.type === 'Polygon' && Array.isArray(geom.coordinates?.[0]) && geom.coordinates[0].length > 0) {
      const ring = geom.coordinates[0];
      const sum = ring.reduce((acc, pt) => [acc[0] + pt[0], acc[1] + pt[1]], [0, 0]);
      lon = sum[0] / ring.length;
      lat = sum[1] / ring.length;
    }
  }

  if (typeof lat !== 'number' || typeof lon !== 'number' || Number.isNaN(lat) || Number.isNaN(lon)) {
    return null;
  }

  return {
    id: props.id || props.osm_id || `feat_${lat.toFixed(5)}_${lon.toFixed(5)}`,
    category: props.category || 'unknown',
    latitude: lat,
    longitude: lon,
    name: props.name || props['name:en'] || null,
    source: props.source || 'OpenStreetMap',
  };
}

/**
 * Run complete Phase 3 analysis.
 */
function analyzeRouteSafety(routeInput, geojsonData, options = {}) {
  const config = {
    segmentLengthMeters: options.segmentLengthMeters || DEFAULT_CONFIG.segmentLengthMeters,
    streetBufferMeters: options.streetBufferMeters || DEFAULT_CONFIG.streetBufferMeters,
    emergencyBufferMeters: options.emergencyBufferMeters || DEFAULT_CONFIG.emergencyBufferMeters,
    bbox: options.bbox || PILOT_BBOX,
    polylinePrecision: options.polylinePrecision || 6,
  };

  if (!geojsonData || !Array.isArray(geojsonData.features)) {
    throw new Error('Invalid Phase 2 GeoJSON data: missing features array.');
  }

  const routeCoords = parseRouteInput(routeInput, config.polylinePrecision);
  const segments = segmentRoute(routeCoords, config.segmentLengthMeters, config.bbox);

  // Normalize all Phase 2 features once
  const features = [];
  for (const rawFeature of geojsonData.features) {
    const rec = extractFeatureRecord(rawFeature);
    if (rec) features.push(rec);
  }

  const uniqueRouteMatches = new Map();
  const uniqueCountsByCategory = {};
  let totalSegmentHazardHits = 0;
  let totalSegmentSafetyHits = 0;

  const analyzedSegments = segments.map((seg) => {
    const safetyMatches = [];
    const hazardMatches = [];
    const categoryCounts = {};

    for (const feat of features) {
      const isEmergency = EMERGENCY_CATEGORIES.has(feat.category);
      const isHazard = HAZARD_CATEGORIES.has(feat.category);
      const bufferLimit = isEmergency ? config.emergencyBufferMeters : config.streetBufferMeters;

      const dist = featureToPolylineSegmentDistance(feat.latitude, feat.longitude, seg.points);
      if (dist <= bufferLimit) {
        const matchObj = {
          id: feat.id,
          category: feat.category,
          name: feat.name,
          distanceMeters: Number(dist.toFixed(1)),
          latitude: feat.latitude,
          longitude: feat.longitude,
        };

        categoryCounts[feat.category] = (categoryCounts[feat.category] || 0) + 1;

        if (isHazard) {
          hazardMatches.push(matchObj);
          totalSegmentHazardHits++;
        } else {
          safetyMatches.push(matchObj);
          totalSegmentSafetyHits++;
        }

        const existingUnique = uniqueRouteMatches.get(feat.id);
        if (!existingUnique || dist < existingUnique.minDistanceMeters) {
          uniqueRouteMatches.set(feat.id, {
            ...feat,
            minDistanceMeters: Number(dist.toFixed(1)),
            nearestSegmentId: seg.segmentId,
          });
        }
      }
    }

    safetyMatches.sort((a, b) => a.distanceMeters - b.distanceMeters);
    hazardMatches.sort((a, b) => a.distanceMeters - b.distanceMeters);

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
      counts: {
        totalSafetyFeatures: safetyMatches.length,
        totalHazardFeatures: hazardMatches.length,
        byCategory: categoryCounts,
      },
      safetyInfrastructure: safetyMatches,
      hazards: hazardMatches,
    };
  });

  for (const feat of uniqueRouteMatches.values()) {
    uniqueCountsByCategory[feat.category] = (uniqueCountsByCategory[feat.category] || 0) + 1;
  }

  const totalLengthMeters =
    analyzedSegments.length > 0
      ? analyzedSegments[analyzedSegments.length - 1].cumulativeDistanceMeters
      : 0;
  const inBboxSegments = analyzedSegments.filter((s) => s.inPilotBbox).length;

  const analysisResult = {
    phase: 'Phase 3: Route-Based Safety Data Analysis',
    generatedAt: new Date().toISOString(),
    config: {
      pilotBbox: config.bbox,
      segmentLengthMeters: config.segmentLengthMeters,
      streetBufferMeters: config.streetBufferMeters,
      emergencyBufferMeters: config.emergencyBufferMeters,
    },
    routeSummary: {
      totalLengthMeters: Number(totalLengthMeters.toFixed(2)),
      totalSegments: analyzedSegments.length,
      inPilotBboxSegments: inBboxSegments,
      outOfBboxSegments: analyzedSegments.length - inBboxSegments,
      uniqueMatchedFeatures: uniqueRouteMatches.size,
      uniqueCountsByCategory,
      streetlightDensityPer100m:
        totalLengthMeters > 0
          ? Number((((uniqueCountsByCategory.streetlight || 0) / totalLengthMeters) * 100).toFixed(2))
          : 0,
      segmentExposureTotals: {
        safetyHits: totalSegmentSafetyHits,
        hazardHits: totalSegmentHazardHits,
      },
    },
    segments: analyzedSegments,
  };

  const segmentsGeojson = {
    type: 'FeatureCollection',
    features: analyzedSegments.map((seg) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: seg.points.map(([lat, lon]) => [lon, lat]),
      },
      properties: {
        segmentId: seg.segmentId,
        index: seg.index,
        lengthMeters: seg.lengthMeters,
        cumulativeDistanceMeters: seg.cumulativeDistanceMeters,
        inPilotBbox: seg.inPilotBbox,
        totalSafetyFeatures: seg.counts.totalSafetyFeatures,
        totalHazardFeatures: seg.counts.totalHazardFeatures,
        byCategory: seg.counts.byCategory,
      },
    })),
  };

  return { analysisResult, segmentsGeojson };
}

/**
 * CLI Entrypoint
 */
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
  const outJsonPath = getArg(
    '--out',
    path.join('data', 'processed', 'phase3_route_analysis.json')
  );
  const outGeojsonPath = getArg(
    '--out-geojson',
    path.join('data', 'processed', 'phase3_route_segments.geojson')
  );
  const segmentLengthMeters = Number(getArg('--segment-length', DEFAULT_CONFIG.segmentLengthMeters));
  const streetBufferMeters = Number(getArg('--street-buffer', DEFAULT_CONFIG.streetBufferMeters));
  const emergencyBufferMeters = Number(
    getArg('--emergency-buffer', DEFAULT_CONFIG.emergencyBufferMeters)
  );

  if (!fs.existsSync(routePath)) {
    console.error(`Error: Route file not found at "${routePath}"`);
    process.exit(1);
  }
  if (!fs.existsSync(infraPath)) {
    console.error(`Error: Phase 2 GeoJSON file not found at "${infraPath}"`);
    process.exit(1);
  }

  const routeInput = JSON.parse(fs.readFileSync(routePath, 'utf8'));
  const geojsonData = JSON.parse(fs.readFileSync(infraPath, 'utf8'));

  const { analysisResult, segmentsGeojson } = analyzeRouteSafety(routeInput, geojsonData, {
    segmentLengthMeters,
    streetBufferMeters,
    emergencyBufferMeters,
  });

  fs.mkdirSync(path.dirname(outJsonPath), { recursive: true });
  fs.mkdirSync(path.dirname(outGeojsonPath), { recursive: true });

  fs.writeFileSync(outJsonPath, JSON.stringify(analysisResult, null, 2), 'utf8');
  fs.writeFileSync(outGeojsonPath, JSON.stringify(segmentsGeojson, null, 2), 'utf8');

  console.log('SafeRoute Phase 3 analysis complete.');
  console.log(`Route length: ${analysisResult.routeSummary.totalLengthMeters} m`);
  console.log(`Segments generated: ${analysisResult.routeSummary.totalSegments}`);
  console.log(`In pilot bbox: ${analysisResult.routeSummary.inPilotBboxSegments}/${analysisResult.routeSummary.totalSegments}`);
  console.log(`Unique matched features: ${analysisResult.routeSummary.uniqueMatchedFeatures}`);
  console.log('Unique counts by category:', JSON.stringify(analysisResult.routeSummary.uniqueCountsByCategory));
  console.log(`Saved JSON: ${outJsonPath}`);
  console.log(`Saved GeoJSON: ${outGeojsonPath}`);
}

if (require.main === module) {
  runCli();
}

module.exports = {
  PILOT_BBOX,
  DEFAULT_CONFIG,
  haversineMeters,
  decodePolyline,
  encodePolyline,
  parseRouteInput,
  segmentRoute,
  pointToSegmentDistanceMeters,
  analyzeRouteSafety,
};
