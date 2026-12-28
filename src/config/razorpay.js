const Razorpay = require('razorpay');
const env = require('./env');

const razorpayClient = env.isRazorpayLive
  ? new Razorpay({
      key_id: env.razorpayKeyId,
      key_secret: env.razorpayKeySecret,
    })
  : null;

const DEV_SANDBOX_SECRET = env.isProd ? '' : env.razorpayKeySecret || 'sci_dev_sandbox_razorpay_secret_2026';

module.exports = {
  razorpayClient,
  isRazorpayLive: env.isRazorpayLive,
  razorpayKeyId: env.isRazorpayLive ? env.razorpayKeyId : env.isProd ? '' : 'rzp_test_dev_sandbox',
  razorpayKeySecret: env.isRazorpayLive ? env.razorpayKeySecret : DEV_SANDBOX_SECRET,
  razorpayWebhookSecret: env.razorpayWebhookSecret,
};
