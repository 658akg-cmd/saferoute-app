'use strict';
const express = require('express');
const { sendSuccess } = require('../utils/helpers');
const { getRoadSafetyNews } = require('../services/newsService');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const data = await getRoadSafetyNews(req.query.area);
    return sendSuccess(res, data, 'Local road news retrieved');
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
