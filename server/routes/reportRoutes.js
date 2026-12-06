'use strict';
const express = require('express');
const { createReport, getReports, flagReport } = require('../services/reportService');
const { attachUser, requireAuth } = require('../middleware/authMiddleware');
const { recordUserReport, adjustUserTrustOnFlag } = require('../services/authService');

// Mount with: app.use('/api/reports', reportRoutes(db))
module.exports = function reportRoutes(db) {
  const router = express.Router();

  // Submitting a community report requires a verified signed-in account
  router.post('/', attachUser, requireAuth, (req, res, next) => {
    try {
      const created = createReport(db, req.body, req.user);
      recordUserReport(req.user.id);
      res.status(201).json(created);
    } catch (e) {
      next(e);
    }
  });

  // Signed-in users can flag an inaccurate report (lowers author's internal trust score)
  router.post('/:id/flag', attachUser, requireAuth, (req, res, next) => {
    try {
      const result = flagReport(db, req.params.id);
      if (!result) {
        return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Report not found.' });
      }
      if (result.authorId) {
        adjustUserTrustOnFlag(result.authorId);
      }
      return res.json({
        success: true,
        data: { report: result.report },
        message: 'Report flagged for review. Contributor trust score updated.',
      });
    } catch (e) {
      return next(e);
    }
  });

  // Reading community reports stays open to everyone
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
