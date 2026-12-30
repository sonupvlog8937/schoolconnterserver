const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';

const DEV_PLACEHOLDERS = new Set([
  'sci_fallback_access_secret_change_in_prod_2026',
  'sci_fallback_refresh_secret_change_in_prod_2026',
  'sci_dev_webhook_secret_2026',
  'dev_webhook_secret_schoolconnect_india',
  'sci_dev_sandbox_razorpay_secret_2026',
  'sci_dev_file_signing_secret_change_in_prod_2026',
  'change_me_access_secret_min_32_chars_schoolconnect_india',
  'change_me_refresh_secret_min_32_chars_schoolconnect_india',
  'Admin@12345',
]);

function isWeakOrPlaceholder(value, minLen = 32) {
  if (!value || typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed.length < minLen) return true;
  if (DEV_PLACEHOLDERS.has(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (lower.includes('change_me') || lower.includes('sci_fallback') || lower.includes('dev_webhook')) {
    return true;
  }
  return false;
}

function validateProductionEnv(sourceEnv = process.env) {
  if (sourceEnv.NODE_ENV !== 'production') {
    return { valid: true, errors: [] };
  }

  const errors = [];

  if (sourceEnv.USE_IN_MEMORY_DB === 'true') {
    errors.push('USE_IN_MEMORY_DB must be false/unset in production.');
  }
  if (sourceEnv.SEED_ON_BOOT === 'true') {
    errors.push('SEED_ON_BOOT must be false/unset in production.');
  }
  if (!sourceEnv.MONGODB_URI || !String(sourceEnv.MONGODB_URI).trim()) {
    errors.push('MONGODB_URI is required in production.');
  }
  if (!sourceEnv.RAZORPAY_KEY_ID || !String(sourceEnv.RAZORPAY_KEY_ID).trim()) {
    errors.push('RAZORPAY_KEY_ID is required in production.');
  }
  if (!sourceEnv.RAZORPAY_KEY_SECRET || !String(sourceEnv.RAZORPAY_KEY_SECRET).trim()) {
    errors.push('RAZORPAY_KEY_SECRET is required in production.');
  }
  if (isWeakOrPlaceholder(sourceEnv.RAZORPAY_WEBHOOK_SECRET, 16)) {
    errors.push('RAZORPAY_WEBHOOK_SECRET must be a strong non-default secret (min 16 chars) in production.');
  }
  if (isWeakOrPlaceholder(sourceEnv.JWT_ACCESS_SECRET, 32)) {
    errors.push('JWT_ACCESS_SECRET must be a strong non-default secret (min 32 chars) in production.');
  }
  if (isWeakOrPlaceholder(sourceEnv.JWT_REFRESH_SECRET, 32)) {
    errors.push('JWT_REFRESH_SECRET must be a strong non-default secret (min 32 chars) in production.');
  }
  if (isWeakOrPlaceholder(sourceEnv.FILE_SIGNING_SECRET, 32)) {
    errors.push('FILE_SIGNING_SECRET must be a strong non-default secret (min 32 chars) in production.');
  }
  if (sourceEnv.ADMIN_PASSWORD) {
    if (sourceEnv.ADMIN_PASSWORD === 'Admin@12345' || String(sourceEnv.ADMIN_PASSWORD).length < 12) {
      errors.push('ADMIN_PASSWORD must not be the default Admin@12345 and must be at least 12 characters in production.');
    }
  }
  if (
    sourceEnv.ADMIN_EMAIL === 'admin@schoolconnectindia.com' &&
    sourceEnv.ADMIN_PASSWORD === 'Admin@12345'
  ) {
    errors.push('Default admin credentials (admin@schoolconnectindia.com / Admin@12345) are forbidden in production.');
  }
  if (sourceEnv.CLIENT_URL && /localhost|127\.0\.0\.1/i.test(sourceEnv.CLIENT_URL)) {
    errors.push('CLIENT_URL must not point to localhost in production.');
  }
  if (!sourceEnv.CLIENT_URL || !String(sourceEnv.CLIENT_URL).trim()) {
    errors.push('CLIENT_URL is required in production.');
  }

  if (errors.length > 0) {
    throw new Error(`Production environment validation failed:\n - ${errors.join('\n - ')}`);
  }

  return { valid: true, errors: [] };
}

function parseNonNegativeNumber(value, fallback = 0) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function resolveEmailBaseUrl(sourceEnv = process.env) {
  const explicit = sourceEnv.EMAIL_BASE_URL || sourceEnv.PUBLIC_SITE_URL;
  if (explicit && String(explicit).trim()) {
    return String(explicit).trim().replace(/\/+$/, '');
  }
  const client = sourceEnv.CLIENT_URL ? String(sourceEnv.CLIENT_URL).trim() : '';
  if (client && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(client)) {
    return client.replace(/\/+$/, '');
  }
  return 'https://teacherbazaar.in';
}

const env = {
  nodeEnv: NODE_ENV,
  isProd,
  isTest: NODE_ENV === 'test',
  port: Number(process.env.PORT || 5000),
  clientUrl: process.env.CLIENT_URL || (isProd ? '' : 'http://localhost:5173'),
  emailBaseUrl: resolveEmailBaseUrl(process.env),
  publicApiUrl: process.env.PUBLIC_API_URL || (isProd ? '' : `http://localhost:${process.env.PORT || 5000}`),
  cookieSecure: process.env.COOKIE_SECURE === 'true' || isProd,

  mongoUri: process.env.MONGODB_URI || (isProd ? '' : 'mongodb://127.0.0.1:27017/schoolconnect_india'),
  useInMemoryDb: process.env.USE_IN_MEMORY_DB === 'true' || NODE_ENV === 'test',
  seedOnBoot: process.env.SEED_ON_BOOT === 'true',

  jwtAccessSecret:
    process.env.JWT_ACCESS_SECRET || (isProd ? '' : 'sci_fallback_access_secret_change_in_prod_2026'),
  jwtRefreshSecret:
    process.env.JWT_REFRESH_SECRET || (isProd ? '' : 'sci_fallback_refresh_secret_change_in_prod_2026'),
  fileSigningSecret:
    process.env.FILE_SIGNING_SECRET || (isProd ? '' : 'sci_dev_file_signing_secret_change_in_prod_2026'),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',

  razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
  razorpayWebhookSecret:
    process.env.RAZORPAY_WEBHOOK_SECRET || (isProd ? '' : 'sci_dev_webhook_secret_2026'),

  resendApiKey: process.env.RESEND_API_KEY || '',
  resendFromEmail:
    process.env.RESEND_FROM_EMAIL || 'TeacherBazaar <noreply@teacherbazaar.in>',

  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY || '',
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET || '',
  cloudinaryFolder: process.env.CLOUDINARY_FOLDER || 'schoolconnect_india',

  whatsappApiUrl: process.env.WHATSAPP_API_URL || '',
  whatsappApiToken: process.env.WHATSAPP_API_TOKEN || '',
  errorWebhookUrl: process.env.ERROR_WEBHOOK_URL || '',

  openaiApiKey: process.env.OPENAI_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',

  adminName: process.env.ADMIN_NAME || (isProd ? '' : 'Platform Super Admin'),
  adminEmail: process.env.ADMIN_EMAIL || (isProd ? '' : 'admin@schoolconnectindia.com'),
  adminPassword: process.env.ADMIN_PASSWORD || (isProd ? '' : 'Admin@12345'),

  teacherRegistrationFee: parseNonNegativeNumber(process.env.TEACHER_REGISTRATION_FEE, 0),
  schoolRegistrationFee: parseNonNegativeNumber(process.env.SCHOOL_REGISTRATION_FEE, 0),
  gstPercentage: parseNonNegativeNumber(process.env.GST_PERCENTAGE, 0),

  sellerLegalName: process.env.SELLER_LEGAL_NAME || 'SchoolConnect India Technologies Pvt. Ltd.',
  sellerGstin: process.env.SELLER_GSTIN || '',
  sellerState: process.env.SELLER_STATE || 'Bihar',
  sellerStateCode: process.env.SELLER_STATE_CODE || '10',
  sellerAddress: process.env.SELLER_ADDRESS || 'Patna, Bihar, India',
  sellerSacCode: process.env.SELLER_SAC_CODE || '998599',

  dpdpGrievanceOfficer:
    process.env.DPDP_GRIEVANCE_OFFICER || 'Data Protection & Grievance Officer, TeacherBazaar',
  dpdpGrievanceEmail: process.env.DPDP_GRIEVANCE_EMAIL || 'support@teacherbazaar.in',
  privacyPolicyVersion: process.env.PRIVACY_POLICY_VERSION || '2026-01',
  termsVersion: process.env.TERMS_VERSION || '2026-01',
};

env.isRazorpayLive = Boolean(env.razorpayKeyId && env.razorpayKeySecret);
env.isResendLive = Boolean(env.resendApiKey);
env.isCloudinaryLive = Boolean(
  env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret
);
env.isWhatsappLive = Boolean(env.whatsappApiUrl && env.whatsappApiToken);
env.validateProductionEnv = validateProductionEnv;

module.exports = env;
