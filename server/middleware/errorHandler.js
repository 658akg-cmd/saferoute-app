'use strict';
const { AppError } = require('../utils/helpers');

function notFound(req, res) {
  res.status(404).json({ success: false, code: 'NOT_FOUND', message: `No endpoint at ${req.method} ${req.originalUrl}` });
}

// Express recognises error handlers by their 4 parameters, so keep `next` even if unused.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message });
  }
  if (err && err.name === 'ValidationError') {
    const details = Array.isArray(err.errors) ? err.errors : [err.message];
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      error: 'Validation failed',
      details,
      message: details.join(' '),
    });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request body too large', message: 'Request body is too large.' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, code: 'MALFORMED_JSON', error: 'Malformed JSON body', message: 'Request body is not valid JSON.' });
  }

  // Unknown error: log details on the server only, send nothing sensitive to the client.
  console.error(`[error] ${req.method} ${req.originalUrl}`, err && err.stack ? err.stack : err);
  return res.status(500).json({ success: false, code: 'INTERNAL_ERROR', error: 'Internal server error', message: 'Something went wrong on the server.' });
}

module.exports = { notFound, errorHandler };
