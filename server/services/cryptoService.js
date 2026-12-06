'use strict';
/**
 * Cryptographic security module (zero external dependencies — pure Node.js crypto):
 *  - Password hashing: scrypt (N=16384, r=8, p=1) with random 16-byte per-user salt + timingSafeEqual
 *  - PII / Emergency contacts at rest: AES-256-GCM authenticated encryption with random 12-byte IV + 16-byte auth tag
 *  - Email blind index: HMAC-SHA256 so emails are never stored in plaintext for lookups
 *  - Session tokens: HMAC-SHA256 signed HttpOnly cookies with expiry + timingSafeEqual
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_FILE = path.join(__dirname, '..', 'database', '.saferoute.key');
let cachedMasterKey = null;

function getMasterKey() {
  if (cachedMasterKey) return cachedMasterKey;
  const envSecret = process.env.SAFEROUTE_ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    cachedMasterKey = crypto.scryptSync(envSecret.trim(), 'saferoute-master-key-v1', 32);
    return cachedMasterKey;
  }
  try {
    if (fs.existsSync(KEY_FILE)) {
      const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedMasterKey = Buffer.from(hex, 'hex');
        return cachedMasterKey;
      }
    }
    const fresh = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    fs.writeFileSync(KEY_FILE, fresh.toString('hex'), { mode: 0o600 });
    cachedMasterKey = fresh;
    return cachedMasterKey;
  } catch (_) {
    cachedMasterKey = crypto.randomBytes(32);
    return cachedMasterKey;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nStr, rStr, pStr, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64, {
    N: Number(nStr) || 16384,
    r: Number(rStr) || 8,
    p: Number(pStr) || 1,
  });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function emailBlindIndex(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return crypto.createHmac('sha256', getMasterKey()).update('email:' + normalized).digest('hex');
}

function encryptJson(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptJson(payload) {
  if (typeof payload !== 'string' || !payload.startsWith('v1:')) return null;
  const parts = payload.split(':');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const enc = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
    return JSON.parse(dec.toString('utf8'));
  } catch (_) {
    return null;
  }
}

function signSessionToken(userId, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const payloadObj = { uid: userId, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getMasterKey()).update('sess:' + body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySessionToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getMasterKey()).update('sess:' + body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || !parsed.uid || !Number.isFinite(parsed.exp) || parsed.exp < Date.now()) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string') return out;
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

module.exports = {
  hashPassword,
  verifyPassword,
  emailBlindIndex,
  encryptJson,
  decryptJson,
  signSessionToken,
  verifySessionToken,
  parseCookies,
};
