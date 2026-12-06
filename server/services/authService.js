'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { AppError } = require('../utils/helpers');
const {
  hashPassword,
  verifyPassword,
  emailBlindIndex,
  encryptJson,
  decryptJson,
} = require('./cryptoService');

const USERS_STORE_PATH = process.env.USERS_STORE_PATH || path.join(__dirname, '..', 'database', 'users-store.json');

function loadStore() {
  try {
    if (fs.existsSync(USERS_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(USERS_STORE_PATH, 'utf8'));
      if (parsed && Array.isArray(parsed.users)) return parsed;
    }
  } catch (_) {}
  return { users: [] };
}

function saveStore(store) {
  fs.mkdirSync(path.dirname(USERS_STORE_PATH), { recursive: true });
  fs.writeFileSync(USERS_STORE_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

function sanitizeUser(record) {
  if (!record) return null;
  const profile = decryptJson(record.encryptedProfile) || {};
  return {
    id: record.id,
    name: profile.name || 'SafeRoute User',
    email: profile.email || '',
    phone: profile.phone || '',
    emergencyContacts: Array.isArray(profile.emergencyContacts) ? profile.emergencyContacts : [],
    trustScore: typeof record.trustScore === 'number' ? record.trustScore : 1.0,
    reportCount: record.reportCount || 0,
    flaggedCount: record.flaggedCount || 0,
    createdAt: record.createdAt,
    encryption: 'AES-256-GCM + scrypt',
  };
}

function registerUser({ name, email, password, phone }) {
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPhone = String(phone || '').trim();
  const rawPass = String(password || '');

  if (cleanName.length < 2 || cleanName.length > 60) {
    throw new AppError(400, 'INVALID_NAME', 'Name must be between 2 and 60 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new AppError(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  }
  if (rawPass.length < 8 || rawPass.length > 128) {
    throw new AppError(400, 'WEAK_PASSWORD', 'Password must be at least 8 characters long.');
  }
  if (cleanPhone && !/^[+\d\s()-]{7,20}$/.test(cleanPhone)) {
    throw new AppError(400, 'INVALID_PHONE', 'Please enter a valid phone number.');
  }

  const store = loadStore();
  const eHash = emailBlindIndex(cleanEmail);
  if (store.users.some((u) => u.emailHash === eHash)) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists. Please sign in.');
  }

  const record = {
    id: 'usr_' + crypto.randomBytes(10).toString('hex'),
    emailHash: eHash,
    passwordHash: hashPassword(rawPass),
    encryptedProfile: encryptJson({
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      emergencyContacts: [],
    }),
    trustScore: 1.0,
    reportCount: 0,
    flaggedCount: 0,
    sosHistory: [],
    createdAt: new Date().toISOString(),
  };

  store.users.push(record);
  saveStore(store);
  return sanitizeUser(record);
}

function authenticateUser({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPass = String(password || '');
  if (!cleanEmail || !rawPass) {
    throw new AppError(400, 'MISSING_CREDENTIALS', 'Email and password are required.');
  }
  const store = loadStore();
  const eHash = emailBlindIndex(cleanEmail);
  const record = store.users.find((u) => u.emailHash === eHash);
  if (!record || !verifyPassword(rawPass, record.passwordHash)) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
  }
  return sanitizeUser(record);
}

function getUserById(userId) {
  if (!userId) return null;
  const store = loadStore();
  const record = store.users.find((u) => u.id === userId);
  return sanitizeUser(record);
}

function updateEmergencyContacts(userId, contacts) {
  if (!Array.isArray(contacts)) {
    throw new AppError(400, 'INVALID_CONTACTS', 'Emergency contacts must be a list.');
  }
  if (contacts.length > 3) {
    throw new AppError(400, 'TOO_MANY_CONTACTS', 'You can save up to 3 emergency contacts.');
  }
  const cleaned = contacts.map((c) => {
    const name = String((c && c.name) || '').trim();
    const phone = String((c && c.phone) || '').trim();
    const relation = String((c && c.relation) || 'Family').trim().slice(0, 30);
    if (name.length < 2 || name.length > 60) {
      throw new AppError(400, 'INVALID_CONTACT', 'Each contact needs a valid name (2–60 chars).');
    }
    if (!/^[+\d\s()-]{7,20}$/.test(phone)) {
      throw new AppError(400, 'INVALID_CONTACT', `Invalid phone number for ${name}.`);
    }
    return { name, phone, relation };
  });

  const store = loadStore();
  const record = store.users.find((u) => u.id === userId);
  if (!record) throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');

  const profile = decryptJson(record.encryptedProfile) || {};
  profile.emergencyContacts = cleaned;
  record.encryptedProfile = encryptJson(profile);
  saveStore(store);
  return sanitizeUser(record);
}

function recordUserReport(userId) {
  if (!userId) return;
  const store = loadStore();
  const record = store.users.find((u) => u.id === userId);
  if (!record) return;
  record.reportCount = (record.reportCount || 0) + 1;
  saveStore(store);
}

function adjustUserTrustOnFlag(userId) {
  if (!userId) return null;
  const store = loadStore();
  const record = store.users.find((u) => u.id === userId);
  if (!record) return null;
  record.flaggedCount = (record.flaggedCount || 0) + 1;
  const current = typeof record.trustScore === 'number' ? record.trustScore : 1.0;
  record.trustScore = Math.max(0.2, Math.round((current - 0.15) * 100) / 100);
  saveStore(store);
  return record.trustScore;
}

function logUserSos(userId, lat, lon) {
  if (!userId) return;
  const store = loadStore();
  const record = store.users.find((u) => u.id === userId);
  if (!record) return;
  const entry = encryptJson({ lat, lon, at: new Date().toISOString() });
  record.sosHistory = Array.isArray(record.sosHistory) ? record.sosHistory.slice(-9) : [];
  record.sosHistory.push(entry);
  saveStore(store);
}

module.exports = {
  registerUser,
  authenticateUser,
  getUserById,
  updateEmergencyContacts,
  recordUserReport,
  adjustUserTrustOnFlag,
  logUserSos,
};
