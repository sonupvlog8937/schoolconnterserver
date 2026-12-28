const crypto = require('crypto');
const { Job, Like, Comment } = require('../models');

function buildJobFingerprint({ schoolId, title, subject, city }) {
  const raw = [schoolId, title, subject, city]
    .map((v) => String(v || '').toLowerCase().trim().replace(/\s+/g, ' '))
    .join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function checkDuplicateJob({ schoolId, title, subject, city, excludeJobId = null }) {
  const fingerprintHash = buildJobFingerprint({ schoolId, title, subject, city });
  const filter = {
    fingerprintHash,
    status: { $in: ['open', 'paused'] },
    isDeleted: false,
  };
  if (excludeJobId) filter._id = { $ne: excludeJobId };
  const existing = await Job.findOne(filter).select('_id title slug status createdAt');
  return { isDuplicate: Boolean(existing), fingerprintHash, existing };
}

function calculateTextSpamScore(text = '') {
  let score = 0;
  const s = String(text);
  const links = (s.match(/https?:\/\//gi) || []).length;
  if (links > 3) score += 35;
  if (/(buy now|free money|guaranteed job|pay fee to get job|whatsapp immediately)/i.test(s)) {
    score += 40;
  }
  const capsRatio = s.length > 20 ? (s.replace(/[^A-Z]/g, '').length / s.length) : 0;
  if (capsRatio > 0.7) score += 20;
  if (/(.)\1{6,}/.test(s)) score += 15;
  return Math.min(100, score);
}

/**
 * Deterministic scam job detector scoring job postings (0–100) for advance-fee fraud,
 * off-platform high-pressure lures, suspicious shorteners, and unrealistic pay bounds.
 */
function evaluateJobScamRisk(jobData = {}) {
  const text = [
    jobData.title,
    jobData.description,
    jobData.interviewProcess,
    jobData.requiredQualification,
  ]
    .filter(Boolean)
    .join(' ');
  const lower = text.toLowerCase();

  let riskScore = 0;
  const flags = [];

  // Advance-fee / payment-for-job keywords
  const paymentHits = [];
  const paymentPatterns = [
    ['registration fee', /registration\s+fee/i],
    ['security deposit', /security\s+deposit/i],
    ['processing fee', /processing\s+fee/i],
    ['pay to join', /pay\s+to\s+join/i],
    ['deposit money', /deposit\s+money/i],
    ['UPI payment request', /\b(upi|paytm|gpay|phonepe|bank\s+transfer)\b/i],
    ['100% job guarantee', /(100%\s*job\s*guarantee|guaranteed\s+placement)/i],
  ];
  for (const [label, rx] of paymentPatterns) {
    if (rx.test(lower)) paymentHits.push(label);
  }
  if (paymentHits.length > 0) {
    riskScore += Math.min(75, paymentHits.length * 45);
    flags.push(`Advance-fee / payment demand (${paymentHits.slice(0, 3).join(', ')})`);
  }

  // Off-platform high-pressure lures
  if (/(whatsapp\s+only|telegram\s+only|join\s+whatsapp\s+group|dm\s+for\s+salary|urgent\s+cash)/i.test(lower)) {
    riskScore += 30;
    flags.push('Off-platform high-pressure contact lure');
  }

  // Suspicious shortener links
  if (/(bit\.ly\/|tinyurl\.com\/|t\.me\/)/i.test(lower)) {
    riskScore += 25;
    flags.push('Contains shortened or Telegram redirect link');
  }

  // Unrealistic salary bounds
  const factor = jobData.salaryPeriod === 'annual' ? 1 / 12 : 1;
  const salMin = Number(jobData.salaryMin || 0) * factor;
  const salMax = Number(jobData.salaryMax || 0) * factor;
  if (
    (salMax > 400000 && jobData.position !== 'Principal') ||
    (salMin > 0 && salMax > salMin * 6)
  ) {
    riskScore += 25;
    flags.push('Unrealistic salary range');
  }

  // Generic spam text heuristics
  if (calculateTextSpamScore(text) >= 40) {
    riskScore += 20;
    flags.push('Spam-like wording or excessive links/caps');
  }

  const finalScore = Math.min(100, riskScore);
  const riskLevel = finalScore >= 70 ? 'high' : finalScore >= 35 ? 'medium' : 'low';
  return { riskScore: finalScore, riskLevel, flags };
}

async function isRapidLikeSpam(userId) {
  const oneMinAgo = new Date(Date.now() - 60 * 1000);
  const count = await Like.countDocuments({ userId, createdAt: { $gte: oneMinAgo } });
  return count >= 30;
}

async function isRapidCommentSpam(userId, content) {
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
  const [recentCount, duplicate] = await Promise.all([
    Comment.countDocuments({ authorUserId: userId, createdAt: { $gte: fiveMinAgo } }),
    Comment.exists({ authorUserId: userId, content: content.trim(), createdAt: { $gte: fiveMinAgo } }),
  ]);
  return recentCount >= 12 || Boolean(duplicate);
}

module.exports = {
  buildJobFingerprint,
  checkDuplicateJob,
  calculateTextSpamScore,
  evaluateJobScamRisk,
  isRapidLikeSpam,
  isRapidCommentSpam,
};
