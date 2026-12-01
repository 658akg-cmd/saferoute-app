'use strict';
process.env.OPEN_METEO_URL = 'http://weather.test/forecast';
process.env.NEWS_RSS_BASE = 'http://news.test/rss';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const app = require('../server');
const { _clearCache: clearWeatherCache } = require('../services/weatherService');
const { _clearCache: clearNewsCache } = require('../services/newsService');

const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const xmlRes = (xml, status = 200) =>
  new Response(xml, { status, headers: { 'Content-Type': 'application/xml' } });

let server, base;
const realFetch = global.fetch;
let weatherCalls = 0;
let weatherHandler = () => jsonRes({});
let newsCalls = 0;
let newsHandler = () => xmlRes('<rss><channel></channel></rss>');

before(async () => {
  global.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('http://weather.test')) { weatherCalls += 1; return weatherHandler(u, opts); }
    if (u.startsWith('http://news.test')) { newsCalls += 1; return newsHandler(u, opts); }
    return realFetch(url, opts);
  };
  server = app.listen(0);
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { global.fetch = realFetch; server.close(); });

test('weather: rejects invalid coordinates -> 400', async () => {
  const res = await fetch(`${base}/api/weather?lat=999&lon=77.6`);
  assert.equal(res.status, 400);
});

test('weather: detects heavy rainfall / flood risk and caches result', async () => {
  clearWeatherCache();
  weatherCalls = 0;
  weatherHandler = () => jsonRes({
    current: {
      time: '2026-12-01T14:00',
      temperature_2m: 24.3,
      relative_humidity_2m: 92,
      precipitation: 16.5,
      weather_code: 65,
      wind_speed_10m: 22.1,
    },
    hourly: {
      precipitation: [16.5, 12.0, 8.0, 2.0, 0, 0],
      precipitation_probability: [95, 90, 80, 50, 20, 10],
    },
  });

  const r1 = await (await fetch(`${base}/api/weather?lat=12.9716&lon=77.6405`)).json();
  assert.equal(r1.success, true);
  assert.equal(r1.data.alertLevel, 'high');
  assert.match(r1.data.headline, /Heavy Rainfall|Waterlogging/i);
  assert.equal(r1.data.cached, false);

  const r2 = await (await fetch(`${base}/api/weather?lat=12.9716&lon=77.6405`)).json();
  assert.equal(r2.data.cached, true);
  assert.equal(weatherCalls, 1);
});

test('weather: upstream failure -> 502', async () => {
  clearWeatherCache();
  weatherHandler = () => jsonRes({ error: 'down' }, 503);
  const res = await fetch(`${base}/api/weather?lat=12.91&lon=77.61`);
  assert.equal(res.status, 502);
});

test('news: parses RSS items, strips duplicate publisher suffix, and caches', async () => {
  clearNewsCache();
  newsCalls = 0;
  newsHandler = () => xmlRes(`<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Waterlogging reported near Indiranagar 100 Feet Road - Deccan Herald</title>
        <link>https://example.com/news/1</link>
        <pubDate>Tue, 01 Dec 2026 06:00:00 GMT</pubDate>
        <source url="https://www.deccanherald.com">Deccan Herald</source>
      </item>
      <item>
        <title>Pedestrian crossing upgrade planned in Domlur - The Hindu</title>
        <link>https://example.com/news/2</link>
        <pubDate>Mon, 30 Nov 2026 10:00:00 GMT</pubDate>
        <source url="https://www.thehindu.com">The Hindu</source>
      </item>
    </channel></rss>`);

  const r1 = await (await fetch(`${base}/api/news?area=Indiranagar`)).json();
  assert.equal(r1.success, true);
  assert.equal(r1.data.count, 2);
  assert.equal(r1.data.articles[0].title, 'Waterlogging reported near Indiranagar 100 Feet Road');
  assert.equal(r1.data.articles[0].source, 'Deccan Herald');
  assert.equal(r1.data.cached, false);

  const r2 = await (await fetch(`${base}/api/news?area=Indiranagar`)).json();
  assert.equal(r2.data.cached, true);
  assert.equal(newsCalls, 1);
});

test('news: upstream failure -> 502', async () => {
  clearNewsCache();
  newsHandler = () => { throw new TypeError('network down'); };
  const res = await fetch(`${base}/api/news?area=Domlur`);
  assert.equal(res.status, 502);
});
