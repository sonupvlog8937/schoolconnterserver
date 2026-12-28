const router = require('express').Router();
const { captureClientError } = require('../services/monitoring.service');
const logger = require('../utils/logger');

// Lightweight, PII-free frontend error telemetry receiver
router.post('/client-error', (req, res) => {
  const { message, stack, path, componentStack } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ success: false, message: 'Error message is required' });
  }
  const record = captureClientError({
    message: String(message).slice(0, 400),
    stack: String(stack || '').slice(0, 800),
    path: String(path || '').slice(0, 200),
    componentStack: String(componentStack || '').slice(0, 600),
    req,
  });
  logger.warn('Client runtime error reported', {
    requestId: req.requestId,
    errorId: record.id,
    path: record.path,
    message: record.message,
  });
  return res.status(202).json({ success: true, data: { errorId: record.id } });
});

module.exports = router;
