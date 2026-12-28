function cleanValue(val) {
  if (typeof val === 'string') {
    // Neutralize inline script tags without corrupting legitimate punctuation
    return val.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  }
  if (Array.isArray(val)) return val.map(cleanValue);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (
        k.startsWith('$') ||
        k.includes('.') ||
        k === '__proto__' ||
        k === 'constructor' ||
        k === 'prototype'
      ) {
        continue;
      }
      out[k] = cleanValue(v);
    }
    return out;
  }
  return val;
}

function sanitizeInput(req, res, next) {
  if (req.body && typeof req.body === 'object') req.body = cleanValue(req.body);
  if (req.query && typeof req.query === 'object') req.query = cleanValue(req.query);
  if (req.params && typeof req.params === 'object') req.params = cleanValue(req.params);
  next();
}

module.exports = { sanitizeInput };
