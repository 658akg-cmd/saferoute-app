'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createReport, getReports, flagReport, confirmReportStatus, deleteReport } = require('../services/reportService');

// Track which IPs already flagged which report ID (prevents 1 person from hiding a valid report)
const ipFlagHistory = new Map();
const ipConfirmHistory = new Map(); // key: `${ip}:${reportId}` -> timestamp

const reportCreateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 100 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      code: 'REPORT_RATE_LIMITED',
      message: 'Too many reports submitted from this device. Please wait 15 minutes before posting again.',
    }),
});

const reportFlagLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      code: 'FLAG_RATE_LIMITED',
      message: 'Too many flag requests. Please slow down.',
    }),
});

module.exports = function reportRoutes(db) {
  const router = express.Router();

  router.post('/', reportCreateLimiter, (req, res, next) => {
    try {
      const created = createReport(db, req.body);
      res.status(201).json(created);
    } catch (e) {
      next(e);
    }
  });

  router.post('/:id/flag', reportFlagLimiter, (req, res, next) => {
    try {
      const ip = req.ip || 'unknown';
      const dedupKey = `${ip}:${req.params.id}`;
      if (process.env.NODE_ENV !== 'test' && ipFlagHistory.has(dedupKey)) {
        return res.status(409).json({
          success: false,
          code: 'ALREADY_FLAGGED',
          message: 'You have already flagged this report.',
        });
      }
      const result = flagReport(db, req.params.id);
      if (!result) {
        return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Report not found.' });
      }
      ipFlagHistory.set(dedupKey, Date.now());
      return res.json({
        success: true,
        data: { report: result.report },
        hidden: result.hidden,
        flagThreshold: result.flagThreshold,
        message: result.hidden
          ? 'Report hidden after reaching community flag limit.'
          : 'Report flagged for community review.',
      });
    } catch (e) {
      return next(e);
    }
  });

  // P2 #3: Allow report owner (via one-time deleteToken) or admin (ADMIN_MODERATION_KEY) to delete report + photo

  router.post('/:id/confirm', reportFlagLimiter, (req, res, next) => {
    try {
      const status = req.body && req.body.status;
      if (status !== 'still_there' && status !== 'cleared') {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'status must be "still_there" or "cleared".',
        });
      }
      const ip = req.ip || 'unknown';
      const dedupKey = `${ip}:${req.params.id}:${status}`;
      if (process.env.NODE_ENV !== 'test' && ipConfirmHistory.has(dedupKey)) {
        return res.status(409).json({
          success: false,
          code: 'ALREADY_CONFIRMED',
          message: 'You have already submitted this confirmation.',
        });
      }
      const result = confirmReportStatus(db, req.params.id, status);
      if (!result) {
        return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Report not found.' });
      }
      ipConfirmHistory.set(dedupKey, Date.now());
      return res.json({
        success: true,
        data: { report: result.report },
        isClearedByCommunity: result.isClearedByCommunity,
        clearedThreshold: result.clearedThreshold,
        message: result.isClearedByCommunity
          ? 'Marked cleared after multiple independent confirmations.'
          : status === 'cleared'
            ? `Recorded "Cleared" vote (${result.report.clearedCount}/${result.clearedThreshold} needed to clear warning).`
            : 'Recorded "Still there" confirmation.',
      });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/:id', (req, res, next) => {
    try {
      const token = String(req.headers['x-delete-token'] || (req.body && req.body.deleteToken) || '').trim();
      const adminKey = String(req.headers['x-admin-key'] || '').trim();
      const isAdmin = Boolean(process.env.ADMIN_MODERATION_KEY && adminKey && adminKey === process.env.ADMIN_MODERATION_KEY);
      const result = deleteReport(db, req.params.id, token, isAdmin);
      if (result === 'NOT_FOUND') {
        return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Report not found.' });
      }
      if (result === 'FORBIDDEN') {
        return res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Invalid delete token for this report.' });
      }
      return res.json({ success: true, message: 'Report and attached photo deleted permanently.' });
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
