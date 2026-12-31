'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('direct report submission with photo & anonymity + flagging + Raichur SOS', async () => {
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const repRes = await fetch(`${baseUrl}/api/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'poor_lighting',
      severity: 4,
      description: 'Broken streetlight near Gadwal Road',
      latitude: 16.19635,
      longitude: 77.44125,
      isAnonymous: true,
      photoData: tinyPng,
      presenceProof: { minDistanceMeters: 35, elapsedMinutes: 15 },
    }),
  });
  assert.equal(repRes.status, 201);
  const created = await repRes.json();
  assert.equal(created.authorDisplay, 'Anonymous');
  assert.equal(created.verificationTier, 'Photo + Self-Reported GPS (Unverified)');

  const flagRes = await fetch(`${baseUrl}/api/reports/${created.id}/flag`, { method: 'POST' });
  assert.equal(flagRes.status, 200);

  const sosRes = await fetch(`${baseUrl}/api/emergency/sos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat: 16.19635, lon: 77.44125 }),
  });
  assert.equal(sosRes.status, 200);
  const sosBody = await sosRes.json();
  assert.ok(sosBody.data.alertText.includes('maps.google.com'));
  assert.ok(sosBody.data.nearestPolice.length >= 1);
  assert.ok(sosBody.data.nearestHospitals.length >= 1);
});

test('spatio-temporal presence verification equation (4h/8h/12h)', async () => {
  const { evaluatePresenceProof } = require('../services/reportService');
  assert.equal(evaluatePresenceProof('poor_lighting', { minDistanceMeters: 40, elapsedMinutes: 20 }).verified, true);
  assert.equal(evaluatePresenceProof('waterlogging', { minDistanceMeters: 30, elapsedMinutes: 300 }).verified, false);
  assert.equal(evaluatePresenceProof('pothole', { minDistanceMeters: 50, elapsedMinutes: 360 }).verified, true);
  assert.equal(evaluatePresenceProof('pothole', { minDistanceMeters: 250, elapsedMinutes: 5 }).verified, false);
});
