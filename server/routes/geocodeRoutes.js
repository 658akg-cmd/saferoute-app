'use strict';
const router = require('express').Router();
const { asyncHandler } = require('../utils/helpers');
const controller = require('../controllers/geocodeController');

router.get('/', asyncHandler(controller.search));

module.exports = router;
