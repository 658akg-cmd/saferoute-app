'use strict';
const express = require('express');
const { createReport, getReports, flagReport } = require('../services/reportService');

// Mount with: app.use('/api/reports', reportRoutes(db))
module.exports = function reportRoutes(db) {
  const router = express.Router();

  router.post('/', (req, res, next) => {
    try {
      const created = createReport(db, req.body);
      res.status(201).json(created);
    } catch (e) {
      next(e);
    }
  });

  router.post('/:id/flag', (req, res, next) => {
    try {
      const result = flagReport(db, req.params.id);
      if (!result) {
        return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Report not found.' });
      }
      return res.json({
        success: true,
        data: { report: result.report },
        message: 'Report flagged for community review.',
      });
    } catch (e) {
      return next(e);
    }
  });

  router.get('/', (req, res, next) => {
    try {
      const reports = getReports(db, req.query);
      res.json({ count: reports.length, reports });
    } catch (e) {
      next(e);
    }
  });

  return router;
};
