'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const config = require('./config');
const geocodeRoutes = require('./routes/geocodeRoutes');
const routeRoutes = require('./routes/routeRoutes');
const reportRoutes = require('./routes/reportRoutes');
const safetyRoutes = require('./routes/safetyRoutes');
const weatherRoutes = require('./routes/weatherRoutes');
const newsRoutes = require('./routes/newsRoutes');
const authRoutes = require('./routes/authRoutes');
const emergencyRoutes = require('./routes/emergencyRoutes');
const safetyService = require('./services/safetyService');
const { createSafetyRouter, PILOT_BBOX } = require('./safety_module/scripts/safety_module_api');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { openDatabase } = require('./database/db');

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

const db = openDatabase();
if (db) {
  safetyService.setDatabase(db);
}

const INFRA_GEOJSON_PATH =
  process.env.INFRA_GEOJSON_PATH ||
  path.join(__dirname, 'data', 'processed', 'all_safety_infrastructure.geojson');

const metrics = {
  startedAt: new Date().toISOString(),
  totalApiRequests: 0,
  errorResponses: 0,
  routeRequests: 0,
  avgRouteResponseMs: 0,
};

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Required behind Render / cloud reverse proxies for rate limiting

// P2 #1: Strict CORS allowlist (never allow arbitrary third-party origins; no credentials wildcard)
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://saferoute-app-yvar.onrender.com')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // same-origin / server-to-server / curl
      if (config.frontendOrigins.includes(origin) || ALLOWED_ORIGINS.includes(origin)) {
        return cb(null, true);
      }
      if (/^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ['GET', 'POST', 'DELETE'],
    credentials: false,
  })
);

app.use('/api', (req, res, next) => {
  const start = Date.now();
  metrics.totalApiRequests += 1;
  res.on('finish', () => {
    const elapsed = Date.now() - start;
    if (res.statusCode >= 500) metrics.errorResponses += 1;
    if (req.path === '/route' && req.method === 'POST') {
      metrics.routeRequests += 1;
      metrics.avgRouteResponseMs = Math.round(
        ((metrics.avgRouteResponseMs * (metrics.routeRequests - 1)) + elapsed) / metrics.routeRequests
      );
    }
  });
  next();
});

const limiterHandler = (req, res) =>
  res.status(429).json({ success: false, code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' });

const generalLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, handler: limiterHandler });
const routeLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, handler: limiterHandler });

app.use('/api', generalLimiter);

app.use('/api/safety-analysis', express.json({ limit: '2mb' }));
app.use('/api/reports', express.json({ limit: '650kb' }));
app.post('/api/safety-analysis', (req, res, next) => {
  if (!fs.existsSync(INFRA_GEOJSON_PATH)) {
    return res.status(503).json({
      ok: false,
      available: false,
      error: 'Phase 2 safety infrastructure GeoJSON is not installed yet.',
    });
  }
  return next();
});
app.use(
  '/api',
  createSafetyRouter(express, {
    infraPath: INFRA_GEOJSON_PATH,
    mode: 'night',
  })
);

app.use(express.json({ limit: config.bodyLimit }));

app.get('/api/client-config', (req, res) =>
  res.json({
    success: true,
    data: {
      cesiumIonToken: process.env.CESIUM_ION_TOKEN || '',
      googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY || '',
    },
  })
);

app.get('/api/health', (req, res) =>
  res.json({
    success: true,
    data: {
      status: 'ok',
      database: Boolean(db),
      dbEngine: db && db.isJsonFallback ? 'json-fallback' : 'sqlite',
      persistence: process.env.DATABASE_URL ? 'hosted-db' : (process.env.DATA_DIR ? 'persistent-disk' : 'ephemeral-local'),
      infrastructureGeojson: fs.existsSync(INFRA_GEOJSON_PATH),
    },
    message: 'Server is running',
  })
);

app.get('/api/pilot-boundary', (req, res) => {
  const city = String(req.query.city || 'raichur').toLowerCase();
  const isBlr = city === 'bengaluru' || city === 'bangalore';
  const b = isBlr
    ? (PILOT_BBOX || { minLat: 12.95, maxLat: 12.995, minLon: 77.62, maxLon: 77.66 })
    : (config.pilotArea || { minLat: 16.16, maxLat: 16.26, minLon: 77.31, maxLon: 77.47 });
  res.json({
    success: true,
    data: {
      type: 'Feature',
      properties: {
        name: isBlr
          ? 'Indiranagar–Domlur Full Safety Pilot Area (Bengaluru)'
          : 'IIIT Raichur (Wadavatti) & Raichur Main City Expansion Zone (Beta)',
        description: isBlr
          ? 'High-detail Bengaluru pilot with 803 mapped streetlights, hospitals, police stations, clinics, and hazards.'
          : 'Expansion Phase 1 student safety zone covering IIIT Raichur Campus, Gadwal Road, Raichur Junction, Bus Stand, RIMS Hospital, and Raichur Main City.',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [b.minLon, b.minLat],
          [b.maxLon, b.minLat],
          [b.maxLon, b.maxLat],
          [b.minLon, b.maxLat],
          [b.minLon, b.minLat],
        ]],
      },
    },
    message: 'Pilot boundary polygon',
  });
});

app.get('/api/metrics', (req, res) => {
  const reliabilityPct = metrics.totalApiRequests > 0
    ? Math.round(((metrics.totalApiRequests - metrics.errorResponses) / metrics.totalApiRequests) * 1000) / 10
    : 100;
  res.json({
    success: true,
    data: {
      ...metrics,
      apiReliabilityPct: reliabilityPct,
      databaseConnected: Boolean(db),
      infrastructureLoaded: fs.existsSync(INFRA_GEOJSON_PATH),
    },
    message: 'System metrics',
  });
});

app.use('/api/geocode', geocodeRoutes);
app.use('/api/route', routeLimiter, routeRoutes);
app.use('/api/weather', weatherRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/reports', reportRoutes(db));
app.use('/api/safety', safetyRoutes(db));
// Auth UI intentionally removed; /api/auth disabled to avoid unused surface
app.use('/api/emergency', emergencyRoutes);

app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.use(notFound);
app.use(errorHandler);

process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

if (require.main === module) {
  app.listen(config.port, '0.0.0.0', () => {
    const lan = getLanIp();
    console.log(`SafeRoute server listening on http://localhost:${config.port}`);
    if (lan) {
      console.log(`Share on phones (same Wi-Fi/hotspot): http://${lan}:${config.port}`);
    }
  });
}

module.exports = app;
