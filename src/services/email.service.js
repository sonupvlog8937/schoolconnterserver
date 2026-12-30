const { resendClient, isResendLive, fromEmail } = require('../config/resend');
const env = require('../config/env');
const templates = require('../templates/emails');

// Keeps recent emails in memory in dev/test mode for inspection
const devOutbox = [];
const MAX_OUTBOX = 200;

const LOCAL_OR_LEGACY_ORIGIN_RE =
  /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$|^https?:\/\/(?:www\.)?schoolconnectindia\.com(?:\/.*)?$/i;

function getEmailBaseUrl() {
  return (env.emailBaseUrl || 'https://teacherbazaar.in').replace(/\/+$/, '');
}

function normalizeEmailUrl(rawUrl, fallbackPath = '/') {
  const base = getEmailBaseUrl();
  if (!rawUrl || typeof rawUrl !== 'string') return `${base}${fallbackPath}`;
  const trimmed = rawUrl.trim();
  if (!trimmed) return `${base}${fallbackPath}`;
  if (trimmed.startsWith('/')) return `${base}${trimmed}`;
  if (LOCAL_OR_LEGACY_ORIGIN_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${base}${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return `${base}${fallbackPath}`;
    }
  }
  return trimmed;
}

function rewriteLocalhostHrefs(html) {
  if (typeof html !== 'string' || !html) return html;
  const base = getEmailBaseUrl();
  return html.replace(
    /href=(["'])(https?:\/\/(?:(?:localhost|127\.0\.0\.1)(?::\d+)?|(?:www\.)?schoolconnectindia\.com)([^"']*))\1/gi,
    (_match, quote, _fullUrl, rest) => `href=${quote}${base}${rest || ''}${quote}`
  );
}

async function sendEmail({ to, subject, html, templateName = 'custom', metadata = {} }) {
  if (!to) return { sent: false, mode: 'skipped', reason: 'Missing recipient' };

  const safeHtml = rewriteLocalhostHrefs(html);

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
        html: safeHtml,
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

  devOutbox.unshift({ ...entry, htmlPreviewLength: safeHtml ? safeHtml.length : 0 });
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
  const normalizedData = { ...data };
  for (const key of Object.keys(normalizedData)) {
    if (
      typeof normalizedData[key] === 'string' &&
      (/Url$/i.test(key) || key === 'url' || key === 'link')
    ) {
      normalizedData[key] = normalizeEmailUrl(normalizedData[key]);
    }
  }
  const { subject, html } = builder(normalizedData);
  return sendEmail({ to, subject, html, templateName, metadata: normalizedData });
}

function getDevOutbox() {
  return devOutbox;
}

module.exports = { sendEmail, sendTemplatedEmail, getDevOutbox, normalizeEmailUrl };
