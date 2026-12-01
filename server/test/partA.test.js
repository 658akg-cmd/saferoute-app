'use strict';
// Fake upstream services so tests never touch the real internet.
process.env.NOMINATIM_URL = 'http://nominatim.test';
process.env.VALHALLA_URL = 'http://valhalla.test';
process.env.NOMINATIM_MIN_INTERVAL_MS = '0';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const app = require('../server');
const { decodePolyline } = require('../utils/helpers');
const { validateGeocodeQuery, validateRouteRequest } = require('../utils/validation');

// --- helpers to build an encoded polyline (precision 6) like Valhalla returns ---
function encodeValue(n) {
  let v = n < 0 ? ~(n << 1) : n << 1;
  let out = '';
  while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
  return out + String.fromCharCode(v + 63);
}
function encodePolyline(points, precision = 6) {
  const f = 10 ** precision;
  let pLat = 0, pLon = 0, out = '';
  for (const [lat, lon] of points) {
    const la = Math.round(lat * f), lo = Math.round(lon * f);
    out += encodeValue(la - pLat) + encodeValue(lo - pLon);
    pLat = la; pLon = lo;
  }
  return out;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let server, base;
const realFetch = global.fetch;
let nominatimCalls = 0;
let nominatimHandler = () => json([]);
let valhallaHandler = () => json({});

before(async () => {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://nominatim.test')) { nominatimCalls += 1; return nominatimHandler(u, opts); }
    if (u.startsWith('http://valhalla.test')) return valhallaHandler(u, opts);
    return realFetch(url, opts);
  };
  server = app.listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { global.fetch = realFetch; server.close(); });

const post = (path, body, raw) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw ?? JSON.stringify(body) });

// ---------- unit tests ----------
test('decodePolyline decodes the known Google example', () => {
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.deepEqual(pts, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test('validation rejects bad input', () => {
  assert.throws(() => validateGeocodeQuery(''), { code: 'EMPTY_QUERY' });
  assert.throws(() => validateGeocodeQuery('   '), { code: 'EMPTY_QUERY' });
  assert.throws(() => validateGeocodeQuery('!!!'), { code: 'INVALID_QUERY' });
  assert.throws(() => validateGeocodeQuery(['a', 'b']), { code: 'INVALID_QUERY' });
  assert.throws(() => validateRouteRequest({ origin: { lat: 95, lon: 77 }, destination: { lat: 12, lon: 77 } }), { code: 'INVALID_COORDINATES' });
  assert.throws(() => validateRouteRequest({ origin: { lat: 12, lon: 77 } }), { code: 'MISSING_FIELD' });
  assert.throws(() => validateRouteRequest({ origin: { lat: 12, lon: 77 }, destination: { lat: 12, lon: 77 } }), { code: 'SAME_LOCATION' });
});

// ---------- geocoding ----------
test('geocode: empty query -> 400', async () => {
  const res = await fetch(`${base}/api/geocode?q=`);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'EMPTY_QUERY');
});

test('geocode: valid location, then served from cache', async () => {
  nominatimCalls = 0;
  nominatimHandler = () => json([{ lat: '12.9716', lon: '77.6405', display_name: 'Indiranagar, Bengaluru, Karnataka, India', type: 'suburb', category: 'place' }]);
  const r1 = await (await fetch(`${base}/api/geocode?q=Bengaluru`)).json();
  assert.equal(r1.success, true);
  assert.equal(r1.data.best.lat, 12.9716);
  assert.equal(r1.data.best.withinPilotArea, true);
  assert.equal(r1.data.cached, false);
  const r2 = await (await fetch(`${base}/api/geocode?q=  bengaluru `)).json();
  assert.equal(r2.data.cached, true);
  assert.equal(nominatimCalls, 1);
});

test('geocode: no matching location -> 404', async () => {
  nominatimHandler = () => json([]);
  const res = await fetch(`${base}/api/geocode?q=zzzzqqqq`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'NO_RESULTS');
});

test('geocode: Nominatim failure -> 502', async () => {
  nominatimHandler = () => json({ error: 'boom' }, 500);
  const res = await fetch(`${base}/api/geocode?q=Failville`);
  assert.equal(res.status, 502);
});

test('geocode: Nominatim unreachable -> 502', async () => {
  nominatimHandler = () => { throw new TypeError('fetch failed'); };
  const res = await fetch(`${base}/api/geocode?q=Unreachable`);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, 'UPSTREAM_UNREACHABLE');
});

// ---------- routing ----------
const origin = { lat: 12.9716, lon: 77.5946 };
const destination = { lat: 12.9784, lon: 77.6408 };

test('route: invalid coordinates -> 400', async () => {
  const res = await post('/api/route', { origin: { lat: 95, lon: 77 }, destination });
  assert.equal(res.status, 400);
});

test('route: missing destination -> 400', async () => {
  const res = await post('/api/route', { origin });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'MISSING_FIELD');
});

test('route: malformed JSON -> 400', async () => {
  const res = await post('/api/route', null, '{bad json');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'MALFORMED_JSON');
});

test('route: oversized body -> 413', async () => {
  const res = await post('/api/route', { origin, destination, junk: 'x'.repeat(20000) });
  assert.equal(res.status, 413);
});

test('route: valid route returns pedestrian data, GeoJSON [lon,lat], safety fallback', async () => {
  let sentBody;
  valhallaHandler = (u, opts) => {
    sentBody = JSON.parse(opts.body);
    return json({
      trip: {
        summary: { length: 1.2, time: 900 },
        legs: [{ shape: encodePolyline([[12.9716, 77.5946], [12.975, 77.62], [12.9784, 77.6408]]), maneuvers: [{ instruction: 'Walk east.', length: 1.2, time: 900 }] }],
      },
    });
  };
  const res = await post('/api/route', { origin, destination });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(sentBody.costing, 'pedestrian');
  assert.equal(data.mode, 'pedestrian');
  assert.equal(data.distanceMeters, 1200);
  assert.equal(data.durationSeconds, 900);
  assert.equal(data.geometry.type, 'LineString');
  assert.deepEqual(data.geometry.coordinates[0], [77.5946, 12.9716]); // lon first!
  assert.ok(['no_reports', 'insufficient_data', 'reports_found', 'unavailable'].includes(data.safety.status));
  assert.equal(data.steps.length, 1);
});

test('route: no path -> 404 NO_ROUTE', async () => {
  valhallaHandler = () => json({ error_code: 442, error: 'No path could be found for input' }, 400);
  const res = await post('/api/route', { origin, destination });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'NO_ROUTE');
});

test('route: Valhalla down -> 502', async () => {
  valhallaHandler = () => { throw new TypeError('fetch failed'); };
  const res = await post('/api/route', { origin, destination });
  assert.equal(res.status, 502);
});

test('route: Valhalla garbage response -> 502, no crash', async () => {
  valhallaHandler = () => json({ hello: 'world' });
  const res = await post('/api/route', { origin, destination });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, 'INVALID_UPSTREAM_RESPONSE');
});

test('unknown endpoint -> 404 JSON', async () => {
  const res = await fetch(`${base}/api/nothing`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).success, false);
});

// ---------- geocoding enhancements ----------
test('geocode: returns name and trimmed address details, drops invalid coordinates', async () => {
  nominatimHandler = (u) => {
    assert.match(u, /addressdetails=1/);
    return json([
      { lat: '12.9784', lon: '77.6408', name: 'Indiranagar', display_name: 'Indiranagar, Bengaluru, Karnataka, India', type: 'suburb', category: 'place', address: { suburb: 'Indiranagar', state: 'Karnataka', secret: 'x' } },
      { lat: 'abc', lon: '77.6', display_name: 'Bad one' },
      { lat: '999', lon: '77.6', display_name: 'Out of range' },
    ]);
  };
  const body = await (await fetch(`${base}/api/geocode?q=Indiranagar enhanced`)).json();
  assert.equal(body.data.count, 1);
  assert.equal(body.data.best.name, 'Indiranagar');
  assert.deepEqual(body.data.best.address, { suburb: 'Indiranagar', state: 'Karnataka' });
});

test('geocode: Nominatim 429 -> 429 GEOCODER_RATE_LIMITED', async () => {
  nominatimHandler = () => json({ error: 'slow down' }, 429);
  const res = await fetch(`${base}/api/geocode?q=Ratelimited place`);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'GEOCODER_RATE_LIMITED');
});

test('geocode: identical simultaneous queries make only one Nominatim call', async () => {
  nominatimCalls = 0;
  nominatimHandler = () => json([{ lat: '12.97', lon: '77.59', display_name: 'Lalbagh, Bengaluru, India', type: 'park' }]);
  const rs = await Promise.all([1, 2, 3].map(() => fetch(`${base}/api/geocode?q=Lalbagh simultaneous`).then((r) => r.json())));
  assert.ok(rs.every((r) => r.success));
  assert.equal(nominatimCalls, 1);
});
