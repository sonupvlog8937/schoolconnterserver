const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { ROLES, ACCOUNT_STATUS } = require('../constants/roles');

const consentHistorySchema = new mongoose.Schema(
  {
    action: { type: String, enum: ['granted', 'updated', 'withdrawn'], required: true },
    privacyPolicyVersion: { type: String, default: '' },
    termsVersion: { type: String, default: '' },
    purposeConsents: { type: mongoose.Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: '' },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    mobile: { type: String, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: Object.values(ROLES),
      required: true,
      index: true,
    },
    accountStatus: {
      type: String,
      enum: Object.values(ACCOUNT_STATUS),
      default: ACCOUNT_STATUS.PENDING_PAYMENT,
      index: true,
    },
    registrationPaid: { type: Boolean, default: false, index: true },
    registrationPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
    emailVerified: { type: Boolean, default: false },
    emailVerifyTokenHash: { type: String, select: false },
    emailVerifyExpiresAt: { type: Date, select: false },
    mobileVerified: { type: Boolean, default: false },
    mobileOtpHash: { type: String, select: false },
    mobileOtpExpiresAt: { type: Date, select: false },
    mobileOtpAttempts: { type: Number, default: 0, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    refreshTokens: {
      type: [
        {
          tokenHash: { type: String, required: true },
          createdAt: { type: Date, default: Date.now },
          expiresAt: { type: Date, required: true },
          userAgent: { type: String, default: '' },
        },
      ],
      select: false,
      default: [],
    },
    preferredLanguage: { type: String, enum: ['en', 'hi'], default: 'en' },
    notificationPreferences: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: false },
      jobAlerts: { type: Boolean, default: true },
      applications: { type: Boolean, default: true },
      social: { type: Boolean, default: true },
      messages: { type: Boolean, default: true },
      whatsappOptIn: { type: Boolean, default: false },
      whatsappNumber: { type: String, default: '', trim: true },
      whatsappOptedInAt: { type: Date },
      lastSeenAt: { type: Date, default: null },
    },
    pushSubscriptions: {
      type: [
        {
          endpoint: { type: String, required: true },
          keys: {
            p256dh: { type: String, default: '' },
            auth: { type: String, default: '' },
          },
          userAgent: { type: String, default: '' },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      select: false,
      default: [],
    },
    dpdpConsent: {
      privacyPolicyVersion: { type: String, default: '' },
      termsVersion: { type: String, default: '' },
      consentedAt: { type: Date },
      ipAddress: { type: String, default: '' },
      purposeConsents: {
        recruitmentProfile: { type: Boolean, default: true },
        emailNotifications: { type: Boolean, default: true },
        jobAlerts: { type: Boolean, default: true },
        analytics: { type: Boolean, default: false },
      },
      consentHistory: { type: [consentHistorySchema], default: [] },
    },
    referralCode: { type: String, unique: true, sparse: true, index: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    referralCount: { type: Number, default: 0 },
    blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    suspendedReason: { type: String, default: '' },
    lastLoginAt: { type: Date },
    isOnline: { type: Boolean, default: false },
    lastSeenAt: { type: Date },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = function comparePassword(plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

userSchema.statics.hashPassword = function hashPassword(plain) {
  return bcrypt.hash(plain, 12);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    _id: this._id,
    fullName: this.fullName,
    email: this.email,
    mobile: this.mobile,
    role: this.role,
    accountStatus: this.accountStatus,
    registrationPaid: this.registrationPaid,
    emailVerified: this.emailVerified,
    mobileVerified: this.mobileVerified,
    preferredLanguage: this.preferredLanguage,
    notificationPreferences: this.notificationPreferences,
    dpdpConsent: this.dpdpConsent
      ? {
          privacyPolicyVersion: this.dpdpConsent.privacyPolicyVersion,
          termsVersion: this.dpdpConsent.termsVersion,
          consentedAt: this.dpdpConsent.consentedAt,
          purposeConsents: this.dpdpConsent.purposeConsents,
        }
      : undefined,
    referralCode: this.referralCode,
    referralCount: this.referralCount,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
