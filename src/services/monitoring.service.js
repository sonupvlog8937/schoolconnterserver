const crypto = require('crypto');
const env = require('../config/env');

const MAX_ERRORS = 100;
const startedAt = new Date().toISOString();
const errorRing = [];
let totalServerErrors = 0;
let totalClientErrors = 0;

function pushError(record) {
  errorRing.unshift(record);
  if (errorRing.length > MAX_ERRORS) {
    errorRing.pop();
  }
  if (env.errorWebhookUrl && !env.isTest) {
    fetch(env.errorWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service: 'schoolconnect-india',
        env: env.nodeEnv,
        ...record,
      }),
    }).catch(() => {});
  }
}

function captureServerError({ err, req, status = 500, code = 'INTERNAL_ERROR' }) {
  totalServerErrors += 1;
  const record = {
    id: crypto.randomUUID(),
    source: 'server',
    requestId: req?.requestId || '',
    status,
    code,
    message: String(err?.message || 'Internal server error').slice(0, 400),
    path: String(req?.originalUrl || '').slice(0, 200),
    method: String(req?.method || ''),
    stackSnippet: String(err?.stack || '').split('\n').slice(0, 4).join('\n').slice(0, 600),
    timestamp: new Date().toISOString(),
  };
  pushError(record);
  return record;
}

function captureClientError({ message, stack = '', path = '', componentStack = '', req }) {
  totalClientErrors += 1;
  const record = {
    id: crypto.randomUUID(),
    source: 'client',
    requestId: req?.requestId || '',
    status: 0,
    code: 'CLIENT_RUNTIME_ERROR',
    message: String(message || 'Unhandled frontend error').slice(0, 400),
    path: String(path || '').slice(0, 200),
    method: 'BROWSER',
    stackSnippet: String(stack || componentStack || '').split('\n').slice(0, 4).join('\n').slice(0, 600),
    timestamp: new Date().toISOString(),
  };
  pushError(record);
  return record;
}

function getSystemHealthSnapshot({ dbState = 0, cacheStats = {} } = {}) {
  const dbMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const mem = process.memoryUsage();
  return {
    status: dbState === 1 ? 'healthy' : 'degraded',
    nodeVersion: process.version,
    startedAt,
    uptimeSeconds: Math.floor(process.uptime()),
    dbStatus: dbMap[dbState] || 'unknown',
    memory: {
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
    },
    cache: cacheStats,
    errors: {
      totalServerErrors,
      totalClientErrors,
      recent: errorRing.slice(0, 20),
    },
    integrations: {
      razorpay: env.isRazorpayLive ? 'live' : 'sandbox',
      resend: env.isResendLive ? 'live' : 'dev_outbox',
      cloudinary: env.isCloudinaryLive ? 'live' : 'local_dev',
      whatsapp: env.isWhatsappLive ? 'live' : 'dev_outbox',
      errorWebhook: Boolean(env.errorWebhookUrl),
    },
  };
}

module.exports = {
  captureServerError,
  captureClientError,
  getSystemHealthSnapshot,
};
