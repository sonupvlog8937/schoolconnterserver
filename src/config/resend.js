const { Resend } = require('resend');
const env = require('./env');

const resendClient = env.isResendLive ? new Resend(env.resendApiKey) : null;

module.exports = {
  resendClient,
  isResendLive: env.isResendLive,
  fromEmail: env.resendFromEmail,
};
