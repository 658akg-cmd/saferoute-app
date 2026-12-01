'use strict';
const express = require('express');
const { analyzeRoute } = require('../services/partBSafetyService');

// Mount with: app.use('/api/safety', safetyRoutes(db))
module.exports = function safetyRoutes(db) {
  const router = express.Router();
  router.post('/analyze', (req, res, next) => {
    try { res.json(analyzeRoute(db, req.body)); } catch (e) { next(e); }
  });
  return router;
};
