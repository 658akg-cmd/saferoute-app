'use strict';
process.env.NOMINATIM_URL = 'http://nominatim.test';
process.env.VALHALLA_URL = 'http://valhalla.test';
process.env.NOMINATIM_MIN_INTERVAL_MS = '0';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const app = require('../server');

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

const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let server, base;
const realFetch = global.fetch;

before(async () => {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://valhalla.test')) {
      const reqBody = JSON.parse(opts.body);
      if (reqBody.locations.length === 2) {
        return jsonRes({
          trip: {
            summary: { length: 1.7, time: 1200 },
            legs: [{ shape: encodePolyline([[12.9784, 77.6408], [12.9700, 77.6380], [12.9610, 77.6387]]), maneuvers: [] }],
          },
        });
      }
      const via = reqBody.locations[1];
      return jsonRes({
        trip: {
          summary: { length: 2.1, time: 1500 },
          legs: [{ shape: encodePolyline([[12.9784, 77.6408], [via.lat, via.lon], [12.9610, 77.6387]]), maneuvers: [] }],
        },
      });
    }
    return realFetch(url, opts);
  };
  server = app.listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { global.fetch = realFetch; server.close(); });

test('corridor fallback finds 3 distinct routes and separates Safest vs Shortest', async () => {
  const res = await fetch(`${base}/api/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 12.9784, lon: 77.6408 },
      destination: { lat: 12.9610, lon: 77.6387 },
      mode: 'night',
    }),
  });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.alternatives.length, 3);
  assert.ok(Number.isInteger(data.safestIndex));
  assert.ok(Number.isInteger(data.shortestIndex));
  assert.equal(data.shortestIndex, 0);
  assert.equal(data.recommendedIndex, data.preferredIndex);
  assert.equal(data.alternatives[data.recommendedIndex].isRecommended, true);
  assert.equal(data.alternatives[data.shortestIndex].isShortest, true);
  assert.match(data.comparisonSummary, /Found 3 routes/);
});
