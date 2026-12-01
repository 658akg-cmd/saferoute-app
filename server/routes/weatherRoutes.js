'use strict';
const express = require('express');
const { sendSuccess } = require('../utils/helpers');
const { getWeather } = require('../services/weatherService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const data = await getWeather(req.query.lat, req.query.lon);
    return sendSuccess(res, data, 'Weather report retrieved');
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
