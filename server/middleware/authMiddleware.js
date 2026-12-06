'use strict';
const { parseCookies, verifySessionToken } = require('../services/cryptoService');
const { getUserById } = require('../services/authService');

const SESSION_COOKIE = 'sr_session';

function getSessionUser(req) {
  const cookies = parseCookies(req.headers && req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload || !payload.uid) return null;
  return getUserById(payload.uid);
}

function attachUser(req, res, next) {
  req.user = getSessionUser(req);
  next();
}

function requireAuth(req, res, next) {
  const user = req.user || getSessionUser(req);
  if (!user) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      message: 'Please sign in to your SafeRoute account to perform this action.',
    });
  }
  req.user = user;
  return next();
}

function setSessionCookie(res, req, token) {
  const isHttps = req.secure || (req.headers['x-forwarded-proto'] || '').includes('https');
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=604800',
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

module.exports = {
  SESSION_COOKIE,
  attachUser,
  requireAuth,
  setSessionCookie,
  clearSessionCookie,
};
