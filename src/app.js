const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const env = require('./config/env');
const apiRoutes = require('./routes');
const { School, Job, TeacherProfile } = require('./models');
const { sanitizeInput } = require('./middlewares/sanitize.middleware');
const { apiLimiter, sitemapLimiter } = require('./middlewares/rateLimit.middleware');
const { requestIdMiddleware } = require('./utils/logger');
const { notFoundHandler, errorHandler } = require('./middlewares/error.middleware');
const { LOCAL_UPLOAD_DIR } = require('./services/cloudinary.service');

const app = express();

app.set('trust proxy', 1);
app.use(requestIdMiddleware);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

const allowedOrigins = env.isProd
  ? [
      env.clientUrl,
      'http://localhost:8081',
      'http://127.0.0.1:8081',
      'http://localhost:19006',
      'capacitor://localhost',
    ].filter(Boolean)
  : [
      env.clientUrl,
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://localhost:8081',
      'http://127.0.0.1:8081',
      'http://localhost:19006',
    ].filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        origin.startsWith('exp://') ||
        !env.isProd
      ) {
        return cb(null, true);
      }
      return cb(new Error('Not allowed by CORS'));
    },
    allowedHeaders: ['Content-Type', 'Authorization', 'x-client-platform', 'X-Requested-With'],
    credentials: true,
  })
);

app.use(compression());
app.use(cookieParser());
if (!env.isTest) {
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
}

// Capture raw body for Razorpay webhook HMAC verification
app.use(
  express.json({
    limit: '5mb',
    verify: (req, res, buf) => {
      if (req.originalUrl && req.originalUrl.includes('/payments/webhook')) {
        req.rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(sanitizeInput);

// Static public assets ONLY (private documents live outside LOCAL_UPLOAD_DIR in uploads_private/)
app.use(
  '/uploads',
  express.static(LOCAL_UPLOAD_DIR, {
    dotfiles: 'deny',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'SchoolConnect India API',
    version: '1.0.0',
    integrations: {
      razorpay: env.isRazorpayLive ? 'live' : 'dev_sandbox',
      resend: env.isResendLive ? 'live' : 'dev_outbox',
      cloudinary: env.isCloudinaryLive ? 'live' : 'local_dev',
      database: env.useInMemoryDb ? 'in_memory' : 'mongodb',
    },
    timestamp: new Date().toISOString(),
  });
});

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function slugifySeo(s = '') {
  return String(s || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Robots.txt for search engines
app.get('/robots.txt', (req, res) => {
  const base = (env.clientUrl || 'https://schoolconnectindia.com').replace(/\/$/, '');
  const content = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /teacher/dashboard',
    'Disallow: /school/dashboard',
    'Disallow: /messages',
    'Disallow: /notifications',
    'Disallow: /api/',
    `Sitemap: ${base}/sitemap.xml`,
  ].join('\n');
  res.header('Content-Type', 'text/plain; charset=utf-8');
  res.send(`${content}\n`);
});

// Dynamic SEO Sitemap (rate-limited + XML escaped + live city/subject SEO pages)
app.get('/sitemap.xml', sitemapLimiter, async (req, res, next) => {
  try {
    const base = (env.clientUrl || 'https://schoolconnectindia.com').replace(/\/$/, '');
    const activeJobMatch = { isDeleted: false, status: 'open', deadline: { $gte: new Date() } };
    const [schools, jobs, teachers, cityAgg, subjectAgg] = await Promise.all([
      School.find({ isDeleted: false, isSuspended: false }).select('slug updatedAt').limit(500),
      Job.find(activeJobMatch).select('slug updatedAt').limit(500),
      TeacherProfile.find({ 'visibilitySettings.publicProfile': { $ne: false } }).select('slug updatedAt').limit(500),
      Job.aggregate([
        { $match: activeJobMatch },
        { $group: { _id: '$city', count: { $sum: 1 } } },
        { $match: { _id: { $nin: [null, ''] } } },
        { $sort: { count: -1 } },
        { $limit: 50 },
      ]),
      Job.aggregate([
        { $match: activeJobMatch },
        { $group: { _id: '$subject', count: { $sum: 1 } } },
        { $match: { _id: { $nin: [null, ''] } } },
        { $sort: { count: -1 } },
        { $limit: 50 },
      ]),
    ]);

    const entries = [
      { loc: `${base}/` },
      { loc: `${base}/schools` },
      { loc: `${base}/jobs` },
      { loc: `${base}/teachers` },
      { loc: `${base}/explore` },
      { loc: `${base}/hiring` },
      ...cityAgg
        .map((c) => slugifySeo(c._id))
        .filter(Boolean)
        .map((slug) => ({ loc: `${base}/teaching-jobs/city/${slug}` })),
      ...subjectAgg
        .map((s) => slugifySeo(s._id))
        .filter(Boolean)
        .map((slug) => ({ loc: `${base}/teaching-jobs/subject/${slug}` })),
      ...schools.map((s) => ({ loc: `${base}/school/${s.slug}`, lastmod: s.updatedAt })),
      ...jobs.map((j) => ({ loc: `${base}/jobs/${j.slug}`, lastmod: j.updatedAt })),
      ...teachers.map((t) => ({ loc: `${base}/teacher/${t.slug}`, lastmod: t.updatedAt })),
    ];

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
      .map((e) => {
        const lm = e.lastmod ? `<lastmod>${new Date(e.lastmod).toISOString().slice(0, 10)}</lastmod>` : '';
        return `  <url><loc>${escapeXml(e.loc)}</loc>${lm}<changefreq>daily</changefreq></url>`;
      })
      .join('\n')}\n</urlset>`;

    res.header('Content-Type', 'application/xml');
    res.send(xml);
  } catch (err) {
    next(err);
  }
});

// API v1
app.use('/api/v1', apiLimiter, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
