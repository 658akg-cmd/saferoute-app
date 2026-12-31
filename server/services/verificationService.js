'use strict';
/**
 * Verification & Data Quality Engine:
 *   1. Source Credibility Weight (S): official_gov > trusted_news > verified_org > community > unknown
 *   2. Exponential Time-Decay Freshness: R(t) = e^(-lambda * t_days) with category-specific decay rates
 *   3. Duplicate Detection & Corroboration (C): clusters same-category reports within 75 m & 48 h
 *      so duplicates are not double-counted, while corroboration boosts confidence
 *   4. Conflict Detection: flags contradictory open/cleared vs blocked/active reports in the same spot
 *   5. Hard Constraints: detects active recent road_blockage / road_closure reports
 */
const { haversineMeters } = require('./reportService');

const SOURCE_CREDIBILITY = {
  official_gov: 1.0,
  trusted_news: 0.85,
  verified_org: 0.8,
  community: 0.55,
  unknown: 0.3,
};

// Category-specific exponential decay rates (lambda per day) for R(t) = e^(-lambda * t)
const DECAY_LAMBDA_PER_DAY = {
  waterlogging: 0.35,   // clears quickly after rain (half-life ~2 days)
  road_blockage: 0.30,  // temporary closures (half-life ~2.3 days)
  construction: 0.05,   // lasts weeks (half-life ~14 days)
  pothole: 0.03,        // persists weeks (half-life ~23 days)
  road_damage: 0.03,
  poor_lighting: 0.025,
  unsafe_traffic: 0.02,
  isolated_area: 0.015,
  harassment: 0.015,
  theft: 0.015,
  other: 0.03,
};

const DUPLICATE_RADIUS_M = 75;
const DUPLICATE_WINDOW_HOURS = 48;

function ageInDays(isoDate, nowMs = Date.now()) {
  if (!isoDate) return 0;
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, (nowMs - ts) / (1000 * 60 * 60 * 24));
}

/** R(t) = e^(-lambda * t) */
function computeFreshness(category, createdAt, nowMs = Date.now()) {
  const lambda = DECAY_LAMBDA_PER_DAY[category] ?? 0.03;
  const days = ageInDays(createdAt, nowMs);
  const freshness = Math.exp(-lambda * days);
  return {
    ageDays: Math.round(days * 10) / 10,
    lambda,
    freshness: Math.round(freshness * 1000) / 1000,
    label: freshness >= 0.75 ? 'Fresh' : freshness >= 0.4 ? 'Aging' : 'Stale',
  };
}

function getCredibility(sourceType = 'community') {
  return SOURCE_CREDIBILITY[sourceType] ?? SOURCE_CREDIBILITY.community;
}

const CLEARED_REGEX = /\b(cleared|reopened|fixed|repaired|open now|no longer blocked|resolved)\b/i;
const NEGATED_CLEARED_REGEX = /\b(not|never|still\s+not|isn'?t|wasn'?t|haven'?t|hasn'?t|ain'?t|no|yet\s+to\s+be|not\s+yet|still\s+not\s+yet)\s+(?:been\s+|yet\s+)?(cleared|reopened|fixed|repaired|resolved|open)\b|\b(still\s+blocked|still\s+closed|still\s+broken|remains\s+blocked|remains\s+closed|unfixed|unrepaired|uncleared)\b/i;

const QUESTION_OR_RECURRENCE_REGEX = /\?|\b(is it|was it|has it|any update|broken again|blocked again|damaged again|flooded again|back again|came back|again|but\s+.*(?:broken|blocked|closed|dark|flooded|damaged|bad))\b/i;

function isClearedDescription(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (NEGATED_CLEARED_REGEX.test(s)) return false;
  if (QUESTION_OR_RECURRENCE_REGEX.test(s)) return false;
  return CLEARED_REGEX.test(s);
}

function isDemoReport(r) {
  return /^DEMO:/i.test(String((r && r.description) || '').trim());
}

/**
 * Deduplicate and verify a list of matched reports along a route.
 * Excludes DEMO seed entries and heavily flagged (>= 3) reports from real scoring.
 */
function verifyReports(reports, nowMs = Date.now()) {
  const list = (Array.isArray(reports) ? reports : []).filter(
    (r) => !isDemoReport(r) && Number(r && r.flags || 0) < 3
  );
  const clusters = [];
  let duplicateCount = 0;

  for (const r of list) {
    const lat = r.latitude !== undefined ? r.latitude : r.lat;
    const lng = r.longitude !== undefined ? r.longitude : r.lng;
    const ts = r.createdAt ? Date.parse(r.createdAt) : nowMs;
    // Fail-safe: NEVER guess cleared status from free text ("Fixed yesterday, broken again").
    // Only trust structured community Still there / Cleared confirmation votes!
    const clearedVotes = Number(r.clearedCount ?? r.cleared_count ?? 0);
    const stillVotes = Number(r.stillThereCount ?? r.still_there_count ?? 0);
    const isCleared = Boolean(r.isClearedByCommunity) || (clearedVotes >= 2 && clearedVotes > stillVotes);
    const hasVoteConflict = clearedVotes > 0 && stillVotes > 0;

    // Check if this report matches an existing cluster (same category within 75m & 48h)
    let matchedCluster = null;
    for (const c of clusters) {
      if (c.category !== r.category) continue;
      const dist = haversineMeters(c.latitude, c.longitude, lat, lng);
      const hoursApart = Math.abs(c.latestTs - ts) / (1000 * 60 * 60);
      if (dist <= DUPLICATE_RADIUS_M && hoursApart <= DUPLICATE_WINDOW_HOURS) {
        matchedCluster = c;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.members.push(r);
      matchedCluster.maxSeverity = Math.max(matchedCluster.maxSeverity, r.severity || 1);
      matchedCluster.latestTs = Math.max(matchedCluster.latestTs, ts);
      matchedCluster.latestCreatedAt = new Date(matchedCluster.latestTs).toISOString();
      if (isCleared) matchedCluster.hasCleared = true;
      else matchedCluster.hasActive = true;
      duplicateCount += 1;
    } else {
      clusters.push({
        id: r.id,
        category: r.category,
        latitude: lat,
        longitude: lng,
        maxSeverity: r.severity || 1,
        latestTs: ts,
        latestCreatedAt: r.createdAt || new Date(nowMs).toISOString(),
        sourceType: r.sourceType || 'community',
        hasCleared: isCleared,
        hasActive: !isCleared,
        hasVoteConflict,
        members: [r],
      });
    }
  }

  let conflictCount = 0;
  const hardConstraints = [];

  const verifiedIncidents = clusters.map((c) => {
    const S = getCredibility(c.sourceType);
    // Corroboration factor C: 1 report = 0.70, 2 reports = 0.85, 3+ reports = 1.0
    const C = c.members.length >= 3 ? 1.0 : c.members.length === 2 ? 0.85 : 0.7;
    const fresh = computeFreshness(c.category, c.latestCreatedAt, nowMs);
    const evidenceQuality = Math.round(S * C * fresh.freshness * 1000) / 1000;
    const concernScore = Math.round(c.maxSeverity * evidenceQuality * 100) / 100;
    const hasConflict = Boolean(c.hasVoteConflict || (c.hasCleared && c.hasActive));
    if (hasConflict) conflictCount += 1;

    const isCommunityCleared = c.members.some(
      (m) => Boolean(m.isClearedByCommunity) || (Number(m.clearedCount || m.cleared_count || 0) >= 2 && Number(m.clearedCount || m.cleared_count || 0) > Number(m.stillThereCount || m.still_there_count || 0))
    );
    // Fail-safe hard constraint: text claiming "fixed/cleared" NEVER removes a road_blockage warning; requires >=2 independent Cleared confirmations!
    if (c.category === 'road_blockage' && fresh.freshness >= 0.4 && !isCommunityCleared) {
      hardConstraints.push({
        type: 'road_blockage',
        category: c.category,
        severity: c.maxSeverity,
        freshness: fresh.freshness,
        message: `Active road blockage/closure reported within 100 m (severity ${c.maxSeverity}/5, freshness ${Math.round(fresh.freshness * 100)}%).`,
      });
    }

    return {
      id: c.id,
      category: c.category,
      reportCountInCluster: c.members.length,
      corroborated: c.members.length > 1,
      maxSeverity: c.maxSeverity,
      sourceType: c.sourceType,
      credibility: S,
      corroboration: C,
      freshness: fresh.freshness,
      freshnessLabel: fresh.label,
      ageDays: fresh.ageDays,
      evidenceQuality,
      concernScore,
      hasConflict,
    };
  });

  const totalConcern = Math.round(verifiedIncidents.reduce((s, x) => s + x.concernScore, 0) * 100) / 100;
  const avgFreshness = verifiedIncidents.length
    ? Math.round((verifiedIncidents.reduce((s, x) => s + x.freshness, 0) / verifiedIncidents.length) * 100) / 100
    : null;

  return {
    rawReportCount: list.length,
    uniqueIncidentCount: verifiedIncidents.length,
    duplicateCount,
    conflictCount,
    hardConstraints,
    hasHardConstraint: hardConstraints.length > 0,
    totalConcern,
    avgFreshness,
    incidents: verifiedIncidents,
  };
}

module.exports = {
  isClearedDescription,
  isDemoReport,
  SOURCE_CREDIBILITY,
  DECAY_LAMBDA_PER_DAY,
  computeFreshness,
  getCredibility,
  verifyReports,
};
