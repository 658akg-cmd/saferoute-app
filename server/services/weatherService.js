'use strict';
/**
 * Real-time pedestrian weather & flood/heavy-rainfall advisory service.
 * Uses the free, keyless Open-Meteo Forecast API (https://open-meteo.com/).
 */
const { AppError, TTLCache, fetchWithTimeout, readJson } = require('../utils/helpers');

const OPEN_METEO_URL = process.env.OPEN_METEO_URL || 'https://api.open-meteo.com/v1/forecast';
const WEATHER_TIMEOUT_MS = Number(process.env.WEATHER_TIMEOUT_MS || 12000);
const cache = new TTLCache(10 * 60 * 1000, 100); // 10-minute cache

const WMO_DESCRIPTIONS = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Dense fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Light rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Light snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  80: 'Light rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Severe thunderstorm with hail',
};

const SEVERE_RAIN_CODES = new Set([65, 82, 95, 96, 99]);
const MODERATE_RAIN_CODES = new Set([51, 53, 55, 61, 63, 80, 81]);
const FOG_CODES = new Set([45, 48]);

function assessPedestrianWeather({ weatherCode, precipitationMm, next6hRainMm, windKmh, temperatureC }) {
  if (SEVERE_RAIN_CODES.has(weatherCode) || precipitationMm >= 10 || next6hRainMm >= 30) {
    const isStorm = weatherCode >= 95;
    return {
      alertLevel: 'high',
      headline: isStorm ? 'Thunderstorm & Flood / Waterlogging Risk' : 'Heavy Rainfall & Waterlogging Risk',
      advisory:
        'Heavy rain or storm activity detected. Low-lying streets and underpasses may experience waterlogging or flooding; avoid flooded footpaths and allow extra travel time.',
    };
  }
  if (MODERATE_RAIN_CODES.has(weatherCode) || precipitationMm >= 2 || next6hRainMm >= 10) {
    return {
      alertLevel: 'moderate',
      headline: 'Rain & Slippery Roads',
      advisory:
        'Active or expected rainfall along this area. Footpaths may be slippery, visibility is reduced for drivers, and minor puddles may form.',
    };
  }
  if (FOG_CODES.has(weatherCode)) {
    return {
      alertLevel: 'caution',
      headline: 'Low Visibility / Fog',
      advisory:
        'Foggy conditions reduce visibility for oncoming traffic. Stick to well-marked footpaths and wear visible clothing.',
    };
  }
  if (windKmh >= 40) {
    return {
      alertLevel: 'caution',
      headline: 'Strong Wind Advisory',
      advisory:
        'High wind gusts detected. Watch for loose branches, signage, or construction debris along the route.',
    };
  }
  if (temperatureC >= 36) {
    return {
      alertLevel: 'caution',
      headline: 'High Heat Advisory',
      advisory:
        'High ambient temperature. Carry water, prefer shaded stretches, and take breaks on longer walks.',
    };
  }
  return {
    alertLevel: 'normal',
    headline: 'No Active Weather Hazard',
    advisory:
      'Current weather readings show no heavy rainfall, flooding, or storm warnings for this area.',
  };
}

async function getWeather(lat, lon) {
  const latNum = Number(lat);
  const lonNum = Number(lon);
  if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90 || !Number.isFinite(lonNum) || lonNum < -180 || lonNum > 180) {
    throw new AppError(400, 'INVALID_COORDINATES', 'Valid lat (-90..90) and lon (-180..180) query parameters are required.');
  }

  const key = `${latNum.toFixed(2)},${lonNum.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit) return { ...hit, cached: true };

  const params = new URLSearchParams({
    latitude: latNum.toFixed(4),
    longitude: lonNum.toFixed(4),
    current: 'temperature_2m,relative_humidity_2m,precipitation,rain,showers,weather_code,wind_speed_10m',
    hourly: 'precipitation,precipitation_probability',
    forecast_hours: '6',
    timezone: 'auto',
  });

  const url = `${OPEN_METEO_URL}?${params.toString()}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, WEATHER_TIMEOUT_MS, 'the weather service');
  if (!res.ok) {
    throw new AppError(502, 'WEATHER_ERROR', `The weather service returned an error (${res.status}).`);
  }

  const body = await readJson(res, 'the weather service');
  const cur = body && body.current;
  if (!cur || typeof cur !== 'object') {
    throw new AppError(502, 'INVALID_UPSTREAM_RESPONSE', 'The weather service returned an unexpected response.');
  }

  const hourlyPrecip = Array.isArray(body.hourly && body.hourly.precipitation) ? body.hourly.precipitation : [];
  const hourlyProb = Array.isArray(body.hourly && body.hourly.precipitation_probability) ? body.hourly.precipitation_probability : [];

  const temperatureC = Number.isFinite(cur.temperature_2m) ? Math.round(cur.temperature_2m * 10) / 10 : null;
  const humidityPct = Number.isFinite(cur.relative_humidity_2m) ? Math.round(cur.relative_humidity_2m) : null;
  const windKmh = Number.isFinite(cur.wind_speed_10m) ? Math.round(cur.wind_speed_10m * 10) / 10 : 0;
  const precipitationMm = Number.isFinite(cur.precipitation) ? Math.round(cur.precipitation * 10) / 10 : 0;
  const next6hRainMm = Math.round(hourlyPrecip.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) * 10) / 10;
  const maxRainProbPct = hourlyProb.length ? Math.max(...hourlyProb.filter(Number.isFinite), 0) : null;
  const weatherCode = Number.isInteger(cur.weather_code) ? cur.weather_code : 0;
  const condition = WMO_DESCRIPTIONS[weatherCode] || 'Variable conditions';

  const assessment = assessPedestrianWeather({
    weatherCode,
    precipitationMm,
    next6hRainMm,
    windKmh,
    temperatureC: temperatureC ?? 25,
  });

  const result = {
    lat: Number(latNum.toFixed(4)),
    lon: Number(lonNum.toFixed(4)),
    temperatureC,
    humidityPct,
    windKmh,
    precipitationMm,
    next6hRainMm,
    maxRainProbPct,
    weatherCode,
    condition,
    ...assessment,
    observedAt: cur.time || new Date().toISOString(),
    source: 'Open-Meteo',
    cached: false,
  };

  cache.set(key, result);
  return result;
}

module.exports = { getWeather, assessPedestrianWeather, _clearCache: () => cache.map.clear() };
