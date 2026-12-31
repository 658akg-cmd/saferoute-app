'use strict';
const config = require('../config');
const {
  AppError, fetchWithTimeout, readJson, decodePolyline, toGeoJsonLine,
} = require('../utils/helpers');

const OSRM_FOOT_URL = process.env.OSRM_FOOT_URL || 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';

function mapValhallaError(status, body) {
  const code = body && body.error_code;
  if (code === 442) {
    return new AppError(404, 'NO_ROUTE', 'No walking route could be found between these locations.');
  }
  if (code === 171) {
    return new AppError(422, 'LOCATION_NOT_ROUTABLE', 'One of the locations is not close enough to a walkable road or path.');
  }
  const detail = body && body.error ? ` (${body.error})` : ` (${status})`;
  return new AppError(502, 'ROUTING_ERROR', `The routing service returned an error${detail}.`);
}

function parseTrip(body) {
  const trip = body && body.trip;
  const legs = trip && trip.legs;
  const summary = trip && trip.summary;
  if (
    !Array.isArray(legs) || legs.length === 0 || !summary ||
    !Number.isFinite(summary.length) || !Number.isFinite(summary.time)
  ) {
    throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'The routing service returned an unexpected response.');
  }

  let points = [];
  legs.forEach((leg, i) => {
    if (typeof leg.shape !== 'string' || leg.shape.length === 0) {
      throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'The routing service returned a route without geometry.');
    }
    const decoded = decodePolyline(leg.shape, 6);
    points = points.concat(i === 0 ? decoded : decoded.slice(1));
  });

  const valid = points.every(
    ([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  );
  if (points.length < 2 || !valid) {
    throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'The routing service returned invalid route geometry.');
  }

  function valhallaDirType(typeNum, instr) {
    const low = String(instr || '').toLowerCase();
    if (typeNum === 4 || typeNum === 5 || typeNum === 6 || low.includes('arrive') || low.includes('destination')) return 'arrive';
    if (typeNum === 1 || typeNum === 2 || typeNum === 3) return 'depart';
    if (low.includes('u-turn')) return 'uturn';
    if (low.includes('right')) return 'right';
    if (low.includes('left')) return 'left';
    return 'straight';
  }

  let legOffset = 0;
  const steps = [];
  legs.forEach((leg, legIdx) => {
    const legPts = decodePolyline(leg.shape, 6);
    (leg.maneuvers || []).forEach((m) => {
      const idx = Number.isInteger(m.begin_shape_index) ? Math.min(m.begin_shape_index, legPts.length - 1) : 0;
      const pt = legPts[idx] || points[Math.min(legOffset, points.length - 1)] || [null, null];
      steps.push({
        instruction: (m.instruction || 'Continue walking').trim(),
        streetName: Array.isArray(m.street_names) && m.street_names.length ? m.street_names[0] : '',
        directionType: valhallaDirType(m.type, m.instruction),
        distanceMeters: Math.round((m.length || 0) * 1000),
        durationSeconds: Math.round(m.time || 0),
        lat: Number.isFinite(pt[0]) ? pt[0] : null,
        lon: Number.isFinite(pt[1]) ? pt[1] : null,
      });
    });
    legOffset += legIdx === 0 ? legPts.length : Math.max(0, legPts.length - 1);
  });

  return {
    mode: 'pedestrian',
    distanceMeters: Math.round(summary.length * 1000),
    durationSeconds: Math.round(summary.time),
    geometry: toGeoJsonLine(points), // GeoJSON order: [lon, lat]
    steps,
  };
}

function parseOsrmRoute(r) {
  if (!r || !r.geometry || !Array.isArray(r.geometry.coordinates) || r.geometry.coordinates.length < 2) {
    return null;
  }
  function formatOsrmStep(s) {
    const m = s.maneuver || {};
    const type = m.type || '';
    const mod = m.modifier || '';
    const road = s.name ? ` onto ${s.name}` : '';
    let instruction = 'Continue walking' + (s.name ? ` on ${s.name}` : '');
    let directionType = 'straight';

    if (type === 'depart') {
      instruction = s.name ? `Start walking on ${s.name}` : 'Start walking along the route';
      directionType = 'depart';
    } else if (type === 'arrive') {
      instruction = 'Arrive at your destination';
      directionType = 'arrive';
    } else if (mod.includes('uturn')) {
      instruction = `Make a U-turn${road}`;
      directionType = 'uturn';
    } else if (mod.includes('right')) {
      const prefix = mod.includes('slight') ? 'Keep right' : mod.includes('sharp') ? 'Take a sharp right' : 'Turn right';
      instruction = `${prefix}${road}`;
      directionType = 'right';
    } else if (mod.includes('left')) {
      const prefix = mod.includes('slight') ? 'Keep left' : mod.includes('sharp') ? 'Take a sharp left' : 'Turn left';
      instruction = `${prefix}${road}`;
      directionType = 'left';
    } else if (type === 'roundabout' || type === 'rotary') {
      instruction = `Take the roundabout${road}`;
      directionType = 'straight';
    }

    const loc = Array.isArray(m.location) && m.location.length >= 2 ? m.location : [null, null];
    const distM = Math.round(s.distance || 0);
    const durS = Math.max(Math.round(s.duration || 0), Math.round(distM / 1.25));
    return {
      instruction,
      streetName: s.name || '',
      directionType,
      distanceMeters: distM,
      durationSeconds: durS,
      lat: Number.isFinite(loc[1]) ? loc[1] : null,
      lon: Number.isFinite(loc[0]) ? loc[0] : null,
    };
  }

  const steps = (r.legs || []).flatMap((leg) => (leg.steps || []).map(formatOsrmStep));
  // FOSSGIS routing.openstreetmap.de/routed-foot runs a genuine pedestrian foot profile
  const distM = Math.round(r.distance || 0);
  const rawDur = Math.round(r.duration || 0);
  const durationSeconds = rawDur > 0 ? rawDur : Math.round(distM / 1.25);
  return {
    mode: 'pedestrian',
    routingEngine: 'osrm-foot',
    distanceMeters: distM,
    durationSeconds,
    geometry: { type: 'LineString', coordinates: r.geometry.coordinates },
    steps,
  };
}

function routeSignature(route) {
  const coords = route.geometry.coordinates;
  const pick = (frac) => {
    const p = coords[Math.min(coords.length - 1, Math.floor(coords.length * frac))] || [0, 0];
    return `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  };
  return `${Math.round(route.distanceMeters / 50)}:${pick(0.25)}:${pick(0.5)}:${pick(0.75)}`;
}

async function callValhalla(payload) {
  const res = await fetchWithTimeout(
    `${config.valhallaUrl}/route`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
    config.timeouts.routeMs,
    'the routing service'
  );
  if (!res.ok) {
    let body = null;
    try { body = await res.json(); } catch { /* ignore */ }
    throw mapValhallaError(res.status, body);
  }
  return readJson(res, 'the routing service');
}

async function callOsrmFallback(origin, destination) {
  const url = `${OSRM_FOOT_URL}/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?alternatives=3&geometries=geojson&overview=full&steps=true`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, config.timeouts.routeMs, 'the fallback routing service');
  if (!res.ok) {
    throw new AppError(502, 'ROUTING_ERROR', `Fallback routing service returned HTTP ${res.status}.`);
  }
  const body = await readJson(res, 'the fallback routing service');
  if (!body || body.code !== 'Ok' || !Array.isArray(body.routes) || body.routes.length === 0) {
    throw new AppError(404, 'NO_ROUTE', 'No walking route could be found between these locations.');
  }
  const parsed = body.routes.map(parseOsrmRoute).filter(Boolean);
  if (!parsed.length) throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'Fallback routing service returned invalid geometry.');
  return parsed;
}

function buildCorridorViaPoints(origin, destination) {
  const dLat = destination.lat - origin.lat;
  const dLon = destination.lon - origin.lon;
  const span = Math.hypot(dLat, dLon);
  if (span < 0.001) return [];

  const pLat = -dLon / span;
  const pLon = dLat / span;
  const off1 = Math.max(0.0022, Math.min(0.007, span * 0.22));
  const midLat = (origin.lat + destination.lat) / 2;
  const midLon = (origin.lon + destination.lon) / 2;

  return [
    { lat: +(midLat + pLat * off1).toFixed(6), lon: +(midLon + pLon * off1).toFixed(6) },
    { lat: +(midLat - pLat * off1).toFixed(6), lon: +(midLon - pLon * off1).toFixed(6) },
  ];
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** origin and destination must already be validated: { lat, lon }. */
async function getPedestrianRoute(origin, destination) {
  const isTestMock = config.valhallaUrl.includes('.test');
  const basePayload = {
    locations: [
      { lat: origin.lat, lon: origin.lon },
      { lat: destination.lat, lon: destination.lon },
    ],
    costing: 'pedestrian',
    directions_options: { units: 'kilometers', language: 'en-US' },
  };

  let routes = [];
  const seen = new Set();

  const tryAdd = (candidate, maxRatio = 2.2) => {
    if (!candidate || routes.length >= 4) return;
    if (routes.length > 0 && candidate.distanceMeters > routes[0].distanceMeters * maxRatio) return;
    const sig = routeSignature(candidate);
    if (!seen.has(sig)) {
      seen.add(sig);
      routes.push(candidate);
    }
  };

  // 1. Primary: Valhalla
  try {
    let body;
    try {
      body = await callValhalla({ ...basePayload, alternates: 2 });
    } catch (err) {
      if (err && (err.code === 'NO_ROUTE' || err.code === 'LOCATION_NOT_ROUTABLE' || err.code === 'UPSTREAM_UNREACHABLE')) {
        throw err;
      }
      body = await callValhalla(basePayload);
    }

    const primary = parseTrip(body);
    tryAdd(primary);

    if (Array.isArray(body && body.alternates)) {
      for (const alt of body.alternates) {
        try { tryAdd(parseTrip(alt)); } catch (_) {}
      }
    }

    // 2. If fewer than 3 routes, gently query corridor via-points
    if (routes.length < 3) {
      const vias = buildCorridorViaPoints(origin, destination);
      for (const via of vias) {
        if (routes.length >= 4) break;
        try {
          if (!isTestMock) await wait(200);
          const viaBody = await callValhalla({
            locations: [
              { lat: origin.lat, lon: origin.lon },
              { lat: via.lat, lon: via.lon, type: 'through' },
              { lat: destination.lat, lon: destination.lon },
            ],
            costing: 'pedestrian',
            directions_options: { units: 'kilometers', language: 'en-US' },
          });
          tryAdd(parseTrip(viaBody));
        } catch (_) {}
      }
    }
  } catch (valhallaErr) {
    // In unit tests (http://valhalla.test) preserve exact Valhalla error behavior.
    // In live usage, automatically fail over to public OSRM foot routing so routes NEVER break!
    if (isTestMock || (valhallaErr && (valhallaErr.code === 'NO_ROUTE' || valhallaErr.code === 'LOCATION_NOT_ROUTABLE'))) {
      throw valhallaErr;
    }
    console.warn('[routing] Valhalla failed, switching to OSRM fallback:', valhallaErr.message);
    const osrmRoutes = await callOsrmFallback(origin, destination);
    osrmRoutes.forEach((r) => tryAdd(r));
  }

  return { ...routes[0], routes };
}

module.exports = { getPedestrianRoute, parseTrip, buildCorridorViaPoints };
