const test = require('node:test');
const assert = require('node:assert');
const { openDatabase } = require('../database/db');
const R = require('../services/reportService');
const safety = require('../services/safetyService');

test('community "cleared" votes reach route analysis and lift a road blockage', async () => {
  const db = openDatabase(':memory:');
  safety.setDatabase(db);
  const rep = R.createReport(db, { category: 'road_blockage', severity: 4, description: 'blocked', latitude: 1.0, longitude: 1.0005 });
  const line = { coordinates: [[1.0, 1.0], [1.001, 1.0]] };
  assert.strictEqual((await safety.analyzeRoute(line)).verification.hasHardConstraint, true);
  for (let i = 0; i < 3; i++) R.confirmReportStatus(db, rep.id, 'cleared');
  assert.strictEqual((await safety.analyzeRoute(line)).verification.hasHardConstraint, false);
});
