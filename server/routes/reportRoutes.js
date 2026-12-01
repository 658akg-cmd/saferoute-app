'use strict';
const express = require('express');
const { createReport, getReports } = require('../services/reportService');

// Mount with: app.use('/api/reports', reportRoutes(db))
module.exports = function reportRoutes(db) {
  const router = express.Router();
  router.post('/', (req, res, next) => {
    try { res.status(201).json(createReport(db, req.body)); } catch (e) { next(e); }
  });
  router.get('/', (req, res, next) => {
    try {
      const reports = getReports(db, req.query);
      res.json({ count: reports.length, reports });
    } catch (e) { next(e); }
  });
  return router;
};
