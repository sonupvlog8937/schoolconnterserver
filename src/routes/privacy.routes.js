const router = require('express').Router();
const env = require('../config/env');
const {
  User,
  TeacherProfile,
  School,
  SchoolMember,
  Job,
  JobApplication,
  SavedJob,
  Post,
  Comment,
  Payment,
  Notification,
  Message,
  PrivateDocument,
} = require('../models');
const { authenticate } = require('../middlewares/auth.middleware');
const { validate } = require('../middlewares/validate.middleware');
const { privacyLimiter } = require('../middlewares/rateLimit.middleware');
const { consentUpdateSchema, deleteAccountSchema } = require('../validators');
const { ACCOUNT_STATUS, ROLES } = require('../constants/roles');
const { clearRefreshCookie } = require('../utils/jwt');
const { recordAudit } = require('../middlewares/audit.middleware');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

// Public DPDP Act 2023 Data Fiduciary notice
router.get('/notice', (req, res) => {
  return sendSuccess(res, {
    data: {
      dataFiduciary: env.sellerLegalName,
      privacyPolicyVersion: env.privacyPolicyVersion,
      termsVersion: env.termsVersion,
      grievanceOfficer: env.dpdpGrievanceOfficer,
      grievanceEmail: env.dpdpGrievanceEmail,
      law: 'Digital Personal Data Protection Act, 2023 (India)',
      dataCategories: [
        'Account identity (name, email, mobile number)',
        'Educator profile, qualifications, experience, subjects, preferred cities',
        'Private residential address and geo coordinates (never exposed publicly)',
        'Uploaded resumes, verification certificates, and documents (stored privately behind signed URLs)',
        'Job applications, interview schedules, messages, and payment/GST invoice records',
      ],
      purposes: [
        'Connecting teachers with verified schools and processing job applications',
        'Verifying institutional authenticity and preventing recruitment fraud',
        'Processing registration payments, refunds, and statutory GST invoicing',
        'Sending requested job alerts, application updates, and interview notifications',
      ],
      retentionPolicy: {
        activeAccount: 'Retained while your account remains active.',
        deletedAccount: 'Personal profile and documents are erased/anonymized upon confirmed deletion request.',
        statutoryInvoices: 'Anonymized GST invoice & payment records are retained up to 8 years as required by Indian tax law.',
      },
      rights: [
        'Right to access and export a copy of your personal data (JSON)',
        'Right to update or withdraw granular processing consents',
        'Right to correction of profile information',
        'Right to erasure (permanent account deletion)',
        'Right to grievance redressal via the Grievance Officer',
      ],
    },
  });
});

// Get current consent settings & audit trail
router.get(
  '/consents',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('dpdpConsent notificationPreferences');
    if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');
    return sendSuccess(res, {
      data: {
        privacyPolicyVersion: user.dpdpConsent?.privacyPolicyVersion || env.privacyPolicyVersion,
        termsVersion: user.dpdpConsent?.termsVersion || env.termsVersion,
        consentedAt: user.dpdpConsent?.consentedAt || user.createdAt,
        purposeConsents: user.dpdpConsent?.purposeConsents || {
          recruitmentProfile: true,
          emailNotifications: user.notificationPreferences?.email !== false,
          jobAlerts: user.notificationPreferences?.jobAlerts !== false,
          analytics: false,
        },
        consentHistory: (user.dpdpConsent?.consentHistory || []).slice(-25),
      },
    });
  })
);

// Update or withdraw granular consents
router.put(
  '/consents',
  authenticate,
  privacyLimiter,
  validate(consentUpdateSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id);
    if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');

    const prev = user.dpdpConsent?.purposeConsents?.toObject
      ? user.dpdpConsent.purposeConsents.toObject()
      : { ...(user.dpdpConsent?.purposeConsents || {}) };
    const next = {
      recruitmentProfile: prev.recruitmentProfile !== false,
      emailNotifications: prev.emailNotifications !== false,
      jobAlerts: prev.jobAlerts !== false,
      analytics: Boolean(prev.analytics),
      ...req.body.purposeConsents,
    };

    const anyWithdrawn = Object.keys(next).some((k) => prev[k] === true && next[k] === false);
    const action = anyWithdrawn ? 'withdrawn' : 'updated';

    if (!user.dpdpConsent) user.dpdpConsent = {};
    user.dpdpConsent.privacyPolicyVersion = env.privacyPolicyVersion;
    user.dpdpConsent.termsVersion = env.termsVersion;
    user.dpdpConsent.consentedAt = new Date();
    user.dpdpConsent.ipAddress = req.ip || '';
    user.dpdpConsent.purposeConsents = next;
    if (!Array.isArray(user.dpdpConsent.consentHistory)) user.dpdpConsent.consentHistory = [];
    user.dpdpConsent.consentHistory.push({
      action,
      privacyPolicyVersion: env.privacyPolicyVersion,
      termsVersion: env.termsVersion,
      purposeConsents: next,
      ipAddress: req.ip || '',
      recordedAt: new Date(),
    });

    // Keep notification preferences synchronized with DPDP consent choices
    if (typeof req.body.purposeConsents.emailNotifications === 'boolean') {
      user.notificationPreferences.email = req.body.purposeConsents.emailNotifications;
    }
    if (typeof req.body.purposeConsents.jobAlerts === 'boolean') {
      user.notificationPreferences.jobAlerts = req.body.purposeConsents.jobAlerts;
    }

    await user.save();

    await recordAudit({
      req,
      action: 'dpdp_consent_updated',
      entityType: 'user',
      entityId: user._id,
      description: `Consent ${action}`,
      metadata: { purposeConsents: next },
    });

    return sendSuccess(res, {
      message: 'Privacy & consent preferences saved.',
      data: {
        purposeConsents: next,
        privacyPolicyVersion: user.dpdpConsent.privacyPolicyVersion,
        consentedAt: user.dpdpConsent.consentedAt,
      },
    });
  })
);

// Export all personal data as downloadable JSON (DPDP Right to Access)
router.get(
  '/export',
  authenticate,
  privacyLimiter,
  asyncHandler(async (req, res) => {
    const uid = req.user._id;
    const [
      user,
      teacherProfile,
      ownedSchools,
      memberships,
      applications,
      savedJobs,
      posts,
      comments,
      payments,
      notifications,
      messagesSent,
      privateDocuments,
    ] = await Promise.all([
      User.findById(uid),
      TeacherProfile.findOne({ userId: uid }).select('+completeAddress'),
      School.find({ ownerUserId: uid }),
      SchoolMember.find({ userId: uid }),
      JobApplication.find({ userId: uid }),
      SavedJob.find({ userId: uid }),
      Post.find({ authorUserId: uid }),
      Comment.find({ authorUserId: uid }),
      Payment.find({ userId: uid }).select('-razorpaySignature'),
      Notification.find({ userId: uid }).limit(200),
      Message.find({ senderId: uid }).limit(500),
      PrivateDocument.find({ ownerUserId: uid, isDeleted: false }).select(
        'folder originalName mimeType bytes sha256 createdAt'
      ),
    ]);

    const exportBundle = {
      exportedAt: new Date().toISOString(),
      platform: 'SchoolConnect India',
      lawReference: 'Digital Personal Data Protection Act, 2023 (India)',
      account: user?.toSafeJSON(),
      consentHistory: user?.dpdpConsent?.consentHistory || [],
      teacherProfile: teacherProfile ? teacherProfile.toObject() : null,
      ownedSchools: ownedSchools.map((s) => s.toObject()),
      schoolMemberships: memberships.map((m) => m.toObject()),
      applications: applications.map((a) => a.toObject()),
      savedJobs: savedJobs.map((s) => s.toObject()),
      posts: posts.map((p) => p.toObject()),
      comments: comments.map((c) => c.toObject()),
      payments: payments.map((p) => p.toObject()),
      notifications: notifications.map((n) => n.toObject()),
      messagesSent: messagesSent.map((m) => m.toObject()),
      privateDocuments: privateDocuments.map((d) => d.toObject()),
    };

    await recordAudit({
      req,
      action: 'dpdp_data_exported',
      entityType: 'user',
      entityId: uid,
      description: 'User exported personal data bundle (JSON)',
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="schoolconnect-data-export.json"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(JSON.stringify(exportBundle, null, 2));
  })
);

// Permanent account deletion & PII anonymization (DPDP Right to Erasure)
router.post(
  '/delete-account',
  authenticate,
  privacyLimiter,
  validate(deleteAccountSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('+passwordHash +refreshTokens');
    if (!user || user.isDeleted) {
      throw new AppError('Account not found', 404, 'NOT_FOUND');
    }

    const ok = await user.comparePassword(req.body.password);
    if (!ok) {
      throw new AppError('Incorrect password. Account deletion cancelled.', 401, 'INVALID_PASSWORD');
    }

    if (user.role === ROLES.SUPER_ADMIN) {
      throw new AppError('Super Admin accounts cannot be self-deleted via this endpoint.', 403, 'FORBIDDEN');
    }

    const uid = user._id;
    const now = new Date();
    const redactedEmail = `deleted+${uid}@redacted.local`;

    // Anonymize Teacher Profile & withdraw open applications
    const profile = await TeacherProfile.findOne({ userId: uid }).select('+completeAddress');
    if (profile) {
      profile.fullName = 'Deleted User';
      profile.headline = '';
      profile.about = '';
      profile.completeAddress = '';
      profile.currentLocationText = '';
      profile.profilePicture = '';
      profile.coverImage = '';
      profile.portfolioUrl = '';
      profile.openToWork = false;
      profile.resume = { url: '', fileName: '', publicId: '', extractedText: '' };
      profile.certifications = [];
      profile.visibilitySettings = {
        publicProfile: false,
        showEmailToSchools: false,
        showMobileToSchools: false,
        showSalaryPreference: false,
        allowMessagesFromSchools: false,
      };
      profile.jobAlerts = [];
      profile.savedSearches = [];
      await profile.save();

      await JobApplication.updateMany(
        {
          userId: uid,
          status: { $in: ['applied', 'viewed', 'shortlisted', 'interview_scheduled', 'on_hold'] },
        },
        {
          $set: { status: 'withdrawn' },
          $push: {
            statusHistory: {
              status: 'withdrawn',
              note: 'Account deleted by user under DPDP erasure request',
              updatedBy: uid,
              updatedAt: now,
            },
          },
        }
      );
    }

    // Revoke school memberships; suspend solely-owned schools & close open vacancies
    await SchoolMember.updateMany({ userId: uid }, { $set: { status: 'revoked' } });
    const ownedSchools = await School.find({ ownerUserId: uid, isDeleted: false });
    for (const school of ownedSchools) {
      school.isSuspended = true;
      await school.save();
      await Job.updateMany(
        { schoolId: school._id, status: { $in: ['open', 'paused'] } },
        { $set: { status: 'closed' } }
      );
    }

    // Soft-delete private documents metadata
    await PrivateDocument.updateMany(
      { ownerUserId: uid, isDeleted: false },
      { $set: { isDeleted: true, deletedAt: now } }
    );

    // Clear buyer PII on payments while keeping statutory GST invoice numbers & amounts
    await Payment.updateMany(
      { userId: uid },
      {
        $set: {
          'buyerDetails.mobile': '',
          'buyerDetails.email': redactedEmail,
        },
      }
    );

    // Anonymize User record and revoke all active sessions
    user.fullName = 'Deleted User';
    user.email = redactedEmail;
    user.mobile = '';
    user.refreshTokens = [];
    user.isOnline = false;
    user.isDeleted = true;
    user.deletedAt = now;
    user.accountStatus = ACCOUNT_STATUS.DEACTIVATED;
    user.suspendedReason = 'Account deleted by user (DPDP request)';
    await user.save();

    clearRefreshCookie(res);

    await recordAudit({
      req,
      action: 'dpdp_account_deleted',
      entityType: 'user',
      entityId: uid,
      description: `DPDP account deletion completed${req.body.reason ? `: ${String(req.body.reason).slice(0, 120)}` : ''}`,
    });

    return sendSuccess(res, {
      message: 'Your account has been permanently deleted and personal data anonymized.',
      data: { deletedAt: now.toISOString() },
    });
  })
);

module.exports = router;
