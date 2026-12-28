const rateLimit = require('express-rate-limit');
const env = require('../config/env');

const skipInTest = () => env.isTest;

function makeLimiter({ windowMs, max, message, code }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: skipInTest,
    message: { success: false, message, code },
  });
}

const apiLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: 'Too many requests. Please try again later.',
  code: 'RATE_LIMITED',
});

const authLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many auth attempts. Please wait a few minutes.',
  code: 'AUTH_RATE_LIMITED',
});

const paymentLimiter = makeLimiter({
  windowMs: 10 * 60 * 1000,
  max: 40,
  message: 'Too many payment requests. Please wait.',
  code: 'PAYMENT_RATE_LIMITED',
});

const couponLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many coupon attempts. Please try again later.',
  code: 'COUPON_RATE_LIMITED',
});

const uploadLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many file uploads. Please wait a few minutes.',
  code: 'UPLOAD_RATE_LIMITED',
});

const reportLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many report submissions. Please wait.',
  code: 'REPORT_RATE_LIMITED',
});

const messageLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: 120,
  message: 'You are sending messages too fast. Please slow down.',
  code: 'MESSAGE_RATE_LIMITED',
});

const privacyLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: 'Too many privacy requests. Please try again later.',
  code: 'PRIVACY_RATE_LIMITED',
});

const sitemapLimiter = makeLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many sitemap requests.',
  code: 'SITEMAP_RATE_LIMITED',
});

const engagementLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'You are interacting too fast. Please slow down.',
  code: 'ENGAGEMENT_LIMITED',
});

module.exports = {
  apiLimiter,
  authLimiter,
  paymentLimiter,
  couponLimiter,
  uploadLimiter,
  reportLimiter,
  messageLimiter,
  privacyLimiter,
  sitemapLimiter,
  engagementLimiter,
};
