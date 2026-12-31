'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const { computeFreshness, verifyReports, isClearedDescription } = require('../services/verificationService');
const { classifyIncident, extractLocality } = require('../services/newsService');
const app = require('../server');

let server, base;
before(async () => {
  server = app.listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('verification: exponential time decay R(t)=e^(-lambda*t) decays waterlogging faster than theft', () => {
  const now = Date.parse('2026-12-02T00:00:00Z');
  const fiveDaysAgo = '2026-11-27T00:00:00Z';
  const water = computeFreshness('waterlogging', fiveDaysAgo, now);
  const theft = computeFreshness('theft', fiveDaysAgo, now);
  assert.ok(water.freshness < 0.25, 'waterlogging should decay quickly');
  assert.ok(theft.freshness > 0.85, 'theft should decay slowly');
});

test('verification: merges duplicates within 75m & 48h, detects conflicts & road_blockage hard constraint', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const res = verifyReports([
    { id: 1, category: 'pothole', severity: 3, description: 'Deep pothole near signal', latitude: 12.9716, longitude: 77.6405, createdAt: '2026-12-02T10:00:00Z' },
    { id: 2, category: 'pothole', severity: 4, description: 'Same pothole reported again', latitude: 12.9717, longitude: 77.6406, createdAt: '2026-12-02T11:00:00Z' },
    { id: 3, category: 'road_blockage', severity: 5, description: 'Road completely closed for metro work', latitude: 12.9680, longitude: 77.6400, createdAt: '2026-12-02T09:00:00Z' },
    { id: 4, category: 'waterlogging', severity: 3, description: 'Waterlogging near underpass', latitude: 12.9650, longitude: 77.6390, createdAt: '2026-12-02T08:00:00Z' },
    { id: 5, category: 'waterlogging', severity: 1, description: 'Waterlogging status update', latitude: 12.9651, longitude: 77.6391, createdAt: '2026-12-02T11:30:00Z', clearedCount: 2, stillThereCount: 1 },
  ], now);

  assert.equal(res.rawReportCount, 5);
  assert.equal(res.uniqueIncidentCount, 3);
  assert.equal(res.duplicateCount, 2);
  assert.equal(res.conflictCount, 1);
  assert.equal(res.hasHardConstraint, true);
  assert.equal(res.hardConstraints[0].type, 'road_blockage');
});

test('news NLP: classifies incident categories and extracts Bengaluru locality', () => {
  assert.equal(classifyIncident('Heavy rain causes waterlogging in Indiranagar'), 'Waterlogging / Flood');
  assert.equal(extractLocality('Heavy rain causes waterlogging in Indiranagar'), 'Indiranagar');
  assert.equal(classifyIncident('Fatal accident reported near Domlur flyover'), 'Accident');
  assert.equal(extractLocality('Fatal accident reported near Domlur flyover'), 'Domlur');
  assert.equal(classifyIncident('Road closure announced for metro construction'), 'Road Closure');
});

test('endpoints: /api/pilot-boundary returns GeoJSON Polygon and /api/metrics returns telemetry', async () => {
  const bRes = await (await fetch(`${base}/api/pilot-boundary`)).json();
  assert.equal(bRes.success, true);
  assert.equal(bRes.data.geometry.type, 'Polygon');

  const mRes = await (await fetch(`${base}/api/metrics`)).json();
  assert.equal(mRes.success, true);
  assert.ok(mRes.data.apiReliabilityPct >= 0 && mRes.data.apiReliabilityPct <= 100);
});

test('verification: isClearedDescription rejects questions, negations, and recurrences (E3/E4)', () => {
  assert.equal(isClearedDescription('Fixed yesterday, broken again'), false);
  assert.equal(isClearedDescription('Is it fixed?'), false);
  assert.equal(isClearedDescription('Road not cleared yet'), false);
  assert.equal(isClearedDescription('Still blocked'), false);
});
