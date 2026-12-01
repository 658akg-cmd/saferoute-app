'use strict';
const router = require('express').Router();
const { asyncHandler } = require('../utils/helpers');
const controller = require('../controllers/routeController');

router.post('/', asyncHandler(controller.createRoute));

module.exports = router;
