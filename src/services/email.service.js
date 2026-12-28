const { resendClient, isResendLive, fromEmail } = require('../config/resend');
const env = require('../config/env');
const templates = require('../templates/emails');

// Keeps recent emails in memory in dev/test mode for inspection
const devOutbox = [];
const MAX_OUTBOX = 200;

async function sendEmail({ to, subject, html, templateName = 'custom', metadata = {} }) {
  if (!to) return { sent: false, mode: 'skipped', reason: 'Missing recipient' };

  const entry = {
    to,
    subject,
    templateName,
    metadata,
    sentAt: new Date().toISOString(),
  };

  if (isResendLive && resendClient) {
    try {
      const result = await resendClient.emails.send({
        from: fromEmail,
        to: Array.isArray(to) ? to : [to],
        subject,
        html,
      });
      if (result?.error) {
        console.error('[Email][Resend] Delivery error:', result.error);
        return { sent: false, mode: 'resend', error: result.error };
      }
      return { sent: true, mode: 'resend', id: result?.data?.id };
    } catch (err) {
      console.error('[Email][Resend] Exception:', err.message);
      return { sent: false, mode: 'resend', error: err.message };
    }
  }

  devOutbox.unshift({ ...entry, htmlPreviewLength: html ? html.length : 0 });
  if (devOutbox.length > MAX_OUTBOX) devOutbox.pop();
  if (!env.isTest) {
    console.log(`[Email][DevOutbox] To: ${to} | Subject: ${subject}`);
  }
  return { sent: true, mode: 'dev_outbox', id: `dev-${Date.now()}` };
}

async function sendTemplatedEmail(templateName, to, data = {}) {
  const builder = templates[templateName];
  if (!builder) {
    console.warn(`[Email] Unknown template: ${templateName}`);
    return { sent: false, mode: 'skipped', reason: 'Unknown template' };
  }
  const { subject, html } = builder(data);
  return sendEmail({ to, subject, html, templateName, metadata: data });
}

function getDevOutbox() {
  return devOutbox;
}

module.exports = { sendEmail, sendTemplatedEmail, getDevOutbox };
