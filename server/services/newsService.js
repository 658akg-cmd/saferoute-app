'use strict';
/**
 * Real-time local road, accident, and waterlogging news advisories + NLP pipeline:
 *   1. Collect headlines via public Google News RSS (zero API key, zero extra npm packages)
 *   2. Classify incident category from headline text
 *   3. Extract mentioned Bengaluru locality
 *   4. Score publisher credibility (S) and exponential freshness R(t) = e^(-lambda * t)
 */
const { AppError, TTLCache, fetchWithTimeout } = require('../utils/helpers');

const NEWS_RSS_BASE = process.env.NEWS_RSS_BASE || 'https://news.google.com/rss/search';
const NEWS_TIMEOUT_MS = Number(process.env.NEWS_TIMEOUT_MS || 8000);
const cache = new TTLCache(15 * 60 * 1000, 50);

const TRUSTED_PUBLISHERS = [
  'the hindu', 'deccan herald', 'times of india', 'indian express',
  'the new indian express', 'hindustan times', 'ndtv', 'livemint', 'mint',
  'bangalore mirror', 'citizen matters', 'moneycontrol', 'the news minute',
];

const RAICHUR_LOCALITIES = [
  'IIIT Raichur', 'Wadavatti', 'Gadwal Road', 'Yeramarus', 'Station Road',
  'Gunj', 'Azad Nagar', 'Sadar Bazar', 'Netaji Nagar', 'Mantralayam Road',
  'Hyderabad Road', 'Raichur',
];

const KNOWN_LOCALITIES = [
  ...RAICHUR_LOCALITIES,
  'Indiranagar', 'Domlur', 'Koramangala', 'Ulsoor', 'MG Road', 'HAL',
  'Whitefield', 'Marathahalli', 'Bellandur', 'HSR Layout', 'Hebbal',
  'Silk Board', 'Majestic', 'Jayanagar', 'BTM Layout', 'Yelahanka', 'Bengaluru',
];

function classifyIncident(title) {
  const t = (title || '').toLowerCase();
  if (/\b(waterlog|flood|inundat|submerg|rain|heavy downpour)\b/.test(t)) return 'Waterlogging / Flood';
  if (/\b(closure|closed|blockage|blocked|diversion|barricad)\b/.test(t)) return 'Road Closure';
  if (/\b(accident|crash|collision|hit-and-run|fatal|run over|mowed)\b/.test(t)) return 'Accident';
  if (/\b(pothole|crater|damaged road|bad road|cave-in)\b/.test(t)) return 'Pothole / Road Damage';
  if (/\b(construction|metro work|flyover work|white-topping|digging)\b/.test(t)) return 'Construction';
  if (/\b(harass|robbery|theft|snatch|assault|crime|police)\b/.test(t)) return 'Public Safety';
  return 'Traffic Advisory';
}

function extractLocality(title, defaultCity = 'Bengaluru') {
  const lower = (title || '').toLowerCase();
  for (const loc of KNOWN_LOCALITIES) {
    if (lower.includes(loc.toLowerCase())) return loc;
  }
  return defaultCity;
}

function publisherCredibility(source) {
  const s = (source || '').toLowerCase();
  const isTrusted = TRUSTED_PUBLISHERS.some((p) => s.includes(p));
  return isTrusted
    ? { score: 0.85, label: 'Trusted News' }
    : { score: 0.6, label: 'Local News' };
}

function newsFreshness(publishedAt) {
  if (!publishedAt) return { score: 0.5, label: 'Unknown age' };
  const days = Math.max(0, (Date.now() - Date.parse(publishedAt)) / (1000 * 60 * 60 * 24));
  const score = Math.round(Math.exp(-0.12 * days) * 100) / 100;
  const label = days < 2 ? 'Fresh' : days < 7 ? 'Recent' : 'Older';
  return { score, label };
}

function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]) : '';
}

function parseRssItems(xmlText, limit = 5, defaultCity = 'Bengaluru') {
  const items = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  const seen = new Set();

  while ((match = itemRegex.exec(xmlText)) !== null && items.length < limit) {
    const block = match[1];
    const rawTitle = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate');
    const source = extractTag(block, 'source');

    if (!rawTitle || !/^https?:\/\//i.test(link)) continue;

    let title = rawTitle;
    if (source && title.endsWith(' - ' + source)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }

    const dedupeKey = title.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const publishedAt = pubDate ? new Date(pubDate).toISOString() : null;
    const cred = publisherCredibility(source);
    const fresh = newsFreshness(publishedAt);

    items.push({
      title,
      link,
      source: source || 'Local News',
      publishedAt,
      incidentCategory: classifyIncident(title),
      mentionedArea: extractLocality(title, defaultCity),
      credibilityScore: cred.score,
      credibilityLabel: cred.label,
      freshnessScore: fresh.score,
      freshnessLabel: fresh.label,
    });
  }
  return items;
}

function sanitizeArea(area) {
  if (typeof area !== 'string') return '';
  return area.replace(/[^a-zA-Z0-9\s,-]/g, '').trim().slice(0, 60);
}

async function fetchRssQuery(query, defaultCity = 'Bengaluru') {
  const params = new URLSearchParams({
    q: query,
    hl: 'en-IN',
    gl: 'IN',
    ceid: 'IN:en',
  });
  const url = `${NEWS_RSS_BASE}?${params.toString()}`;
  const res = await fetchWithTimeout(
    url,
    { headers: { 'User-Agent': 'SafeRoute-College-Project/1.0', Accept: 'application/rss+xml, application/xml, text/xml' } },
    NEWS_TIMEOUT_MS,
    'the local news feed'
  );
  if (!res.ok) {
    throw new AppError(502, 'NEWS_ERROR', `The news feed returned an error (${res.status}).`);
  }
  const xml = await res.text();
  return parseRssItems(xml, 5, defaultCity);
}

function isRaichurArea(area) {
  const low = String(area || '').toLowerCase();
  return RAICHUR_LOCALITIES.some((loc) => low.includes(loc.toLowerCase())) || low.includes('iiit') || low.includes('gadwal');
}

async function getRoadSafetyNews(areaInput) {
  const area = sanitizeArea(areaInput);
  const key = (area || 'bengaluru').toLowerCase();
  const hit = cache.get(key);
  if (hit) return { ...hit, cached: true };

  let articles = [];
  let scope = 'Bengaluru';

  if (isRaichurArea(area)) {
    scope = 'Raichur';
    const raichurQuery = 'Raichur (accident OR rain OR flood OR traffic OR road OR police OR highway) when:30d';
    articles = await fetchRssQuery(raichurQuery, 'Raichur');
    if (articles.length === 0) {
      const broaderRaichur = 'Raichur Karnataka (road OR traffic OR weather OR civic OR safety) when:90d';
      articles = await fetchRssQuery(broaderRaichur, 'Raichur');
    }
  } else {
    const cityQuery = '(Bengaluru OR Bangalore) (accident OR waterlogging OR flood OR "road closure" OR pothole OR traffic) when:14d';
    if (area && !/^bengaluru$|^bangalore$/i.test(area)) {
      const areaQuery = `(Bengaluru OR Bangalore) "${area}" (accident OR waterlogging OR flood OR traffic OR road) when:30d`;
      articles = await fetchRssQuery(areaQuery);
      if (articles.length > 0) {
        scope = `${area}, Bengaluru`;
      }
    }
    if (articles.length === 0) {
      articles = await fetchRssQuery(cityQuery);
      scope = 'Bengaluru';
    }
  }

  const result = {
    scope,
    count: articles.length,
    articles,
    source: 'Google News RSS (India) + NLP Classifier',
    disclaimer: 'Headlines classified automatically from public news RSS feeds. Verify live road conditions before travelling.',
    cached: false,
  };

  cache.set(key, result);
  return result;
}

module.exports = { getRoadSafetyNews, parseRssItems, classifyIncident, extractLocality, _clearCache: () => cache.map.clear() };
