const crypto = require('crypto');
const env = require('../config/env');

const REDACT_KEYS = /(password|token|authorization|cookie|secret|apikey|otp)/i;

function redact(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT_KEYS.test(k) ? '[REDACTED]' : redact(v, depth + 1);
  }
  return out;
}

function writeLog(level, message, meta = {}) {
  if (env.isTest) return;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: String(message),
    ...redact(meta),
  };
  const out = env.isProd
    ? JSON.stringify(entry)
    : `[${entry.timestamp}] ${level.toUpperCase()} ${entry.message}${Object.keys(meta).length ? ` ${JSON.stringify(redact(meta))}` : ''}`;

  if (level === 'error') console.error(out);
  else if (level === 'warn') console.warn(out);
  else console.log(out);
}

function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && incoming.trim() && incoming.length <= 64
      ? incoming.trim()
      : crypto.randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

module.exports = {
  info: (msg, meta) => writeLog('info', msg, meta),
  warn: (msg, meta) => writeLog('warn', msg, meta),
  error: (msg, meta) => writeLog('error', msg, meta),
  requestIdMiddleware,
  redact,
};
