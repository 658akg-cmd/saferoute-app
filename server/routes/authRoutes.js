'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  registerUser,
  authenticateUser,
  updateEmergencyContacts,
} = require('../services/authService');
const { signSessionToken } = require('../services/cryptoService');
const {
  attachUser,
  requireAuth,
  setSessionCookie,
  clearSessionCookie,
} = require('../middleware/authMiddleware');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      code: 'AUTH_RATE_LIMITED',
      message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
    }),
});

router.post('/register', authLimiter, (req, res, next) => {
  try {
    const user = registerUser(req.body || {});
    const token = signSessionToken(user.id);
    setSessionCookie(res, req, token);
    res.status(201).json({ success: true, data: { user }, message: 'Encrypted SafeRoute account created.' });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, (req, res, next) => {
  try {
    const user = authenticateUser(req.body || {});
    const token = signSessionToken(user.id);
    setSessionCookie(res, req, token);
    res.json({ success: true, data: { user }, message: 'Signed in securely.' });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ success: true, data: { signedOut: true }, message: 'Signed out.' });
});

router.get('/me', attachUser, (req, res) => {
  res.json({
    success: true,
    data: { authenticated: Boolean(req.user), user: req.user || null },
    message: req.user ? 'Active encrypted session' : 'Not signed in',
  });
});

router.post('/emergency-contacts', attachUser, requireAuth, (req, res, next) => {
  try {
    const contacts = req.body && req.body.contacts;
    const user = updateEmergencyContacts(req.user.id, contacts);
    res.json({
      success: true,
      data: { user },
      message: 'Emergency contacts encrypted (AES-256-GCM) and saved.',
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
