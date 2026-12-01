'use strict';
const { sendSuccess } = require('../utils/helpers');
const { validateGeocodeQuery } = require('../utils/validation');
const geocodingService = require('../services/geocodingService');

async function search(req, res) {
  const raw = req.query.q !== undefined ? req.query.q : req.query.query;
  const query = validateGeocodeQuery(raw);
  const { results, cached } = await geocodingService.geocode(query);
  return sendSuccess(res, { query, count: results.length, best: results[0], results, cached }, 'Location found');
}

module.exports = { search };
