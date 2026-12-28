const { Notification, User } = require('../models');
const { sendTemplatedEmail } = require('./email.service');
const { sendWhatsappNotification } = require('./whatsapp.service');

let socketEmitter = null;

const WHATSAPP_PRIORITY_TYPES = new Set([
  'interview_invitation',
  'offer_sent',
  'job_invite',
  'job_match',
  'school_verification_update',
  'teacher_verification_update',
]);

function registerSocketEmitter(fn) {
  socketEmitter = fn;
}

async function createNotification({
  userId,
  type,
  title,
  message,
  link = '',
  actorUserId = null,
  entityType = '',
  entityId = null,
  metadata = {},
  emailTemplate = null,
  emailData = null,
}) {
  if (!userId) return null;

  const user = await User.findById(userId)
    .select('email fullName mobile notificationPreferences +pushSubscriptions');
  if (!user) return null;

  const prefs = user.notificationPreferences || {};
  const channels = {
    inApp: prefs.inApp !== false,
    email: false,
    push: false,
    whatsapp: false,
  };

  const notification = await Notification.create({
    userId,
    type,
    title,
    message,
    link,
    actorUserId,
    entityType,
    entityId,
    metadata,
    channels,
  });

  if (socketEmitter && channels.inApp) {
    socketEmitter(String(userId), 'notification:new', notification.toObject());
  }

  let dirty = false;

  if (prefs.push === true && ((user.pushSubscriptions || []).length > 0 || socketEmitter)) {
    if (socketEmitter) {
      socketEmitter(String(userId), 'notification:push', {
        id: notification._id,
        type,
        title,
        message,
        link,
      });
    }
    notification.channels.push = true;
    dirty = true;
  }

  if (emailTemplate && prefs.email !== false && user.email) {
    const emailRes = await sendTemplatedEmail(emailTemplate, user.email, emailData || {});
    if (emailRes?.sent) {
      notification.emailSent = true;
      notification.channels.email = true;
      dirty = true;
    }
  }

  if (prefs.whatsappOptIn === true && WHATSAPP_PRIORITY_TYPES.has(type)) {
    const waTarget = prefs.whatsappNumber || user.mobile;
    const waRes = await sendWhatsappNotification({ to: waTarget, title, message, link });
    if (waRes?.sent) {
      notification.channels.whatsapp = true;
      dirty = true;
    }
  }

  if (dirty) {
    await notification.save();
  }

  return notification;
}

module.exports = { createNotification, registerSocketEmitter, WHATSAPP_PRIORITY_TYPES };
