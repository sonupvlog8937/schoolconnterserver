const env = require('../config/env');
const logger = require('../utils/logger');
const { captureServerError } = require('../services/monitoring.service');
const { sendError } = require('../utils/apiResponse');

function notFoundHandler(req, res) {
  return sendError(res, {
    status: 404,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND',
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let status = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let code = err.code || 'INTERNAL_ERROR';
  let details = err.details || null;

  if (err.code === 11000) {
    status = 409;
    code = 'DUPLICATE_KEY';
    const fields = Object.keys(err.keyPattern || {});
    message = `Duplicate value for field: ${fields.join(', ') || 'record'}`;
  } else if (err.name === 'ValidationError') {
    status = 400;
    code = 'VALIDATION_ERROR';
    details = Object.values(err.errors || {}).map((e) => ({ path: e.path, message: e.message }));
    message = details[0]?.message || 'Database validation failed';
  } else if (err.name === 'CastError') {
    status = 400;
    code = 'INVALID_ID';
    message = `Invalid identifier for ${err.path}`;
  } else if (err.code === 'LIMIT_FILE_SIZE') {
    status = 400;
    code = 'FILE_TOO_LARGE';
    message = 'Uploaded file exceeds the allowed size limit';
  }

  if (status >= 500) {
    captureServerError({ err, req, status, code });
    if (!env.isTest) {
      logger.error('Unhandled server error', {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        status,
        code,
        error: err.message,
      });
    }
  }

  return sendError(res, { status, message, code, details });
}

module.exports = { notFoundHandler, errorHandler };
