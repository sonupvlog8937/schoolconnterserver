const mongoose = require('mongoose');

const NOTIFICATION_TYPES = [
  'job_match',
  'nearby_school_hiring',
  'new_application',
  'application_viewed',
  'application_shortlisted',
  'interview_invitation',
  'application_selected',
  'application_rejected',
  'new_school_follower',
  'new_teacher_follower',
  'new_connection_request',
  'connection_accepted',
  'new_comment',
  'new_like',
  'new_message',
  'followed_school_hiring',
  'vacancy_closing_soon',
  'school_verification_update',
  'teacher_verification_update',
  'moderation_update',
  'payment_confirmed',
  'job_invite',
  'offer_sent',
  'offer_response',
  'system',
];

const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true, index: true },
    title: { type: String, required: true, maxlength: 180 },
    message: { type: String, required: true, maxlength: 600 },
    link: { type: String, default: '' },
    actorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    entityType: { type: String, default: '' },
    entityId: { type: mongoose.Schema.Types.ObjectId },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date },
    emailSent: { type: Boolean, default: false },
    channels: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: false },
      push: { type: Boolean, default: false },
      whatsapp: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
module.exports.NOTIFICATION_TYPES = NOTIFICATION_TYPES;
