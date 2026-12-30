const env = require('../config/env');

const devWhatsappOutbox = [];
const MAX_OUTBOX = 200;

function normalizeIndianPhone(raw = '') {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return '';
}

async function sendWhatsappNotification({ to, title, message, link = '' }) {
  const normalized = normalizeIndianPhone(to);
  if (!normalized) {
    return { sent: false, mode: 'skipped', reason: 'Invalid WhatsApp phone number' };
  }

  const bodyText = `*${title}*\n${message}${link ? `\n${env.emailBaseUrl}${link.startsWith('/') ? link : `/${link}`}` : ''}`;
  const entry = {
    to: normalized,
    title,
    message: bodyText,
    sentAt: new Date().toISOString(),
  };

  if (env.isWhatsappLive && !env.isTest) {
    try {
      const resp = await fetch(env.whatsappApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.whatsappApiToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalized.replace('+', ''),
          type: 'text',
          text: { body: bodyText },
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.error('[WhatsApp] Delivery error:', resp.status, errText);
        return { sent: false, mode: 'whatsapp_api', error: `HTTP ${resp.status}` };
      }
      return { sent: true, mode: 'whatsapp_api' };
    } catch (err) {
      console.error('[WhatsApp] Exception:', err.message);
      return { sent: false, mode: 'whatsapp_api', error: err.message };
    }
  }

  devWhatsappOutbox.unshift(entry);
  if (devWhatsappOutbox.length > MAX_OUTBOX) devWhatsappOutbox.pop();
  if (!env.isTest) {
    console.log(`[WhatsApp][DevOutbox] To: ${normalized} | Title: ${title}`);
  }
  return { sent: true, mode: 'dev_outbox', id: `wa-dev-${Date.now()}` };
}

function getDevWhatsappOutbox() {
  return devWhatsappOutbox;
}

module.exports = {
  normalizeIndianPhone,
  sendWhatsappNotification,
  getDevWhatsappOutbox,
};
