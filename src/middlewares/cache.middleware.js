const cache = require('../utils/cache');

function cacheResponse({ prefix = 'api', ttlSeconds = 60, allowAuthenticated = false } = {}) {
  return (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (!allowAuthenticated && req.headers.authorization) return next();

    const key = `${prefix}:${req.originalUrl}`;
    const cached = cache.get(key);
    if (cached !== undefined) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('Cache-Control', `public, max-age=${ttlSeconds}`);
      return res.status(200).json(cached);
    }

    res.setHeader('X-Cache', 'MISS');
    res.setHeader('Cache-Control', `public, max-age=${ttlSeconds}`);

    const origJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode === 200 && body && body.success !== false) {
        cache.set(key, body, ttlSeconds);
      }
      return origJson(body);
    };

    return next();
  };
}

module.exports = { cacheResponse };
