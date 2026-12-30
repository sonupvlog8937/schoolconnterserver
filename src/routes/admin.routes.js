const router = require('express').Router();
const mongoose = require('mongoose');
const {
  School,
  SchoolVerification,
  SchoolClaim,
  SchoolMember,
  TeacherProfile,
  User,
  Job,
  JobApplication,
  Post,
  Comment,
  Payment,
  Report,
  SystemSettings,
  MasterData,
  AuditLog,
  HomeSlider,
} = require('../models');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const { ROLES, SCHOOL_VERIFICATION_STATUS, SCHOOL_MEMBER_ROLES, ACCOUNT_STATUS } = require('../constants/roles');
const { getAdminOverview } = require('../services/analytics.service');
const { getSettings } = require('../services/payment.service');
const { getMasterDataFromDb, invalidateReferenceCache } = require('../services/referenceData.service');
const { createNotification } = require('../services/notification.service');
const { getDevOutbox } = require('../services/email.service');
const { recordAudit } = require('../middlewares/audit.middleware');
const { parsePagination, buildMeta } = require('../utils/pagination');
const cache = require('../utils/cache');
const { getSystemHealthSnapshot } = require('../services/monitoring.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const env = require('../config/env');
const AppError = require('../utils/AppError');

router.use(authenticate, authorizeRoles(ROLES.SUPER_ADMIN));

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const overview = await getAdminOverview();
    return sendSuccess(res, { data: overview });
  })
);

// School Management (paginated)
router.get(
  '/schools',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 50);
    const safeLimit = Math.min(200, limit);
    const filter = { isDeleted: false };
    if (req.query.status) filter.verificationStatus = req.query.status;
    if (req.query.q) {
      const rx = new RegExp(req.query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { city: rx }, { state: rx }, { udiseCode: rx }];
    }
    const [schools, total] = await Promise.all([
      School.find(filter)
        .populate('ownerUserId', 'fullName email mobile accountStatus registrationPaid')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      School.countDocuments(filter),
    ]);
    return sendSuccess(res, { data: schools, meta: buildMeta(total, page, safeLimit) });
  })
);

router.patch(
  '/schools/:id/verify',
  asyncHandler(async (req, res) => {
    const { decision, remarks = '' } = req.body; // approve | reject
    if (!['approve', 'reject'].includes(decision)) {
      throw new AppError('Decision must be approve or reject', 400, 'INVALID_DECISION');
    }
    const school = await School.findById(req.params.id);
    if (!school) throw new AppError('School not found', 404, 'NOT_FOUND');

    const isApproved = decision === 'approve';
    school.isVerified = isApproved;
    school.verificationStatus = isApproved
      ? SCHOOL_VERIFICATION_STATUS.VERIFIED
      : SCHOOL_VERIFICATION_STATUS.REJECTED;
    school.verifiedAt = isApproved ? new Date() : undefined;
    school.verifiedBy = req.user._id;
    school.rejectionReason = isApproved ? '' : remarks;
    await school.save();

    // Sync verification flag on school's posts
    await Post.updateMany({ schoolId: school._id }, { $set: { isAuthorVerified: isApproved } });

    await SchoolVerification.updateMany(
      { schoolId: school._id, status: 'pending' },
      {
        $set: {
          status: isApproved ? 'approved' : 'rejected',
          reviewedBy: req.user._id,
          reviewedAt: new Date(),
          adminRemarks: remarks,
        },
      }
    );

    if (school.ownerUserId) {
      await createNotification({
        userId: school.ownerUserId,
        type: 'school_verification_update',
        title: isApproved ? `${school.name} is now Verified!` : `Verification update for ${school.name}`,
        message: isApproved
          ? 'Your institution now displays the official Verified School Badge across India.'
          : remarks || 'Please update your recognition/UDISE documents and resubmit.',
        link: '/school/dashboard',
        actorUserId: req.user._id,
        entityType: 'school',
        entityId: school._id,
        emailTemplate: 'schoolVerificationUpdate',
        emailData: {
          schoolName: school.name,
          status: isApproved ? 'verified' : 'rejected',
          remarks,
          dashboardUrl: `${env.emailBaseUrl}/school/dashboard`,
        },
      });
    }

    await recordAudit({
      req,
      action: isApproved ? 'school_verified' : 'school_verification_rejected',
      entityType: 'school',
      entityId: school._id,
      description: `${decision} verification for ${school.name}`,
    });
    cache.delByPrefix('schools:');
    cache.delByPrefix('master-data:stats');

    return sendSuccess(res, {
      message: isApproved ? 'School approved and verified badge granted!' : 'School verification rejected',
      data: school,
    });
  })
);

router.patch(
  '/schools/:id/suspend',
  asyncHandler(async (req, res) => {
    const school = await School.findByIdAndUpdate(
      req.params.id,
      { $set: { isSuspended: Boolean(req.body.suspend) } },
      { new: true }
    );
    await recordAudit({
      req,
      action: req.body.suspend ? 'school_suspended' : 'school_unsuspended',
      entityType: 'school',
      entityId: req.params.id,
    });
    return sendSuccess(res, { message: school.isSuspended ? 'School suspended' : 'School restored', data: school });
  })
);

router.delete(
  '/schools/:id',
  asyncHandler(async (req, res) => {
    await School.findByIdAndUpdate(req.params.id, { $set: { isDeleted: true } });
    await recordAudit({ req, action: 'school_deleted', entityType: 'school', entityId: req.params.id });
    return sendSuccess(res, { message: 'School deleted' });
  })
);

// School Claims approval/rejection
router.patch(
  '/claims/:id/review',
  asyncHandler(async (req, res) => {
    const { decision, remarks = '' } = req.body;
    const claim = await SchoolClaim.findById(req.params.id);
    if (!claim) throw new AppError('Claim not found', 404, 'NOT_FOUND');

    claim.status = decision === 'approve' ? 'approved' : 'rejected';
    claim.adminRemarks = remarks;
    claim.reviewedBy = req.user._id;
    claim.reviewedAt = new Date();
    await claim.save();

    if (decision === 'approve') {
      const school = await School.findById(claim.schoolId);
      if (school) {
        school.ownerUserId = claim.claimantUserId;
        school.isClaimed = true;
        school.isVerified = true;
        school.verificationStatus = SCHOOL_VERIFICATION_STATUS.VERIFIED;
        school.verifiedAt = new Date();
        school.verifiedBy = req.user._id;
        await school.save();

        await SchoolMember.findOneAndUpdate(
          { schoolId: school._id, userId: claim.claimantUserId },
          {
            memberRole: SCHOOL_MEMBER_ROLES.OWNER,
            designation: claim.designation,
            status: 'active',
            permissions: {
              canManageProfile: true,
              canManageJobs: true,
              canManageApplicants: true,
              canManagePosts: true,
              canManageTeam: true,
              canViewPayments: true,
            },
          },
          { upsert: true }
        );

        // Upgrade teacher claimant role so authorizeSchoolAccess succeeds
        await User.updateOne(
          { _id: claim.claimantUserId, role: ROLES.TEACHER },
          { $set: { role: ROLES.SCHOOL_ADMIN } }
        );
      }
    }

    await recordAudit({ req, action: `school_claim_${claim.status}`, entityType: 'schoolClaim', entityId: claim._id });
    return sendSuccess(res, { message: `Claim ${claim.status}`, data: claim });
  })
);

// Teacher Management (paginated)
router.get(
  '/teachers',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 50);
    const safeLimit = Math.min(200, limit);
    const filter = {};
    if (req.query.q) {
      const rx = new RegExp(req.query.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ fullName: rx }, { teacherId: rx }, { city: rx }, { state: rx }, { subjects: rx }];
    }
    const [teachers, total] = await Promise.all([
      TeacherProfile.find(filter)
        .populate('userId', 'fullName email mobile accountStatus registrationPaid emailVerified mobileVerified')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      TeacherProfile.countDocuments(filter),
    ]);
    return sendSuccess(res, { data: teachers, meta: buildMeta(total, page, safeLimit) });
  })
);

router.patch(
  '/teachers/:id/verify',
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          isCredentialsVerified: Boolean(req.body.verified),
          verificationNotes: req.body.notes || '',
        },
      },
      { new: true }
    );
    await Post.updateMany({ teacherProfileId: profile._id }, { $set: { isAuthorVerified: Boolean(req.body.verified) } });
    await recordAudit({ req, action: 'teacher_verification_updated', entityType: 'teacher', entityId: profile._id });
    return sendSuccess(res, { message: 'Teacher verification updated', data: profile });
  })
);

const DOC_BADGE_MAP = {
  govt_id: 'ID Verified',
  ctet: 'CTET Verified',
  stet: 'STET Verified',
  bed: 'B.Ed Verified',
  deled: 'D.El.Ed Verified',
  degree: 'Degree Verified',
  experience_letter: 'Experience Verified',
};

router.patch(
  '/teachers/:id/documents/:docSubId/review',
  asyncHandler(async (req, res) => {
    const { decision, remarks = '' } = req.body;
    if (!['approve', 'reject'].includes(decision)) {
      throw new AppError('Decision must be approve or reject', 400, 'INVALID_DECISION');
    }
    const profile = await TeacherProfile.findById(req.params.id);
    if (!profile) throw new AppError('Teacher profile not found', 404, 'NOT_FOUND');

    const doc = profile.verificationDocuments.id(req.params.docSubId);
    if (!doc) throw new AppError('Verification document not found', 404, 'NOT_FOUND');

    const isApproved = decision === 'approve';
    doc.status = isApproved ? 'verified' : 'rejected';
    doc.adminRemarks = String(remarks || '').trim().slice(0, 500);
    doc.reviewedAt = new Date();

    const badgeSet = new Set();
    let hasPending = false;
    for (const d of profile.verificationDocuments || []) {
      if (d.status === 'verified' && DOC_BADGE_MAP[d.docType]) {
        badgeSet.add(DOC_BADGE_MAP[d.docType]);
      } else if (d.status === 'pending') {
        hasPending = true;
      }
    }
    profile.verifiedBadges = Array.from(badgeSet);
    profile.isCredentialsVerified = profile.verifiedBadges.length > 0;
    profile.verificationStatus = profile.isCredentialsVerified
      ? 'verified'
      : hasPending
        ? 'pending'
        : 'rejected';
    await profile.save();

    await Post.updateMany(
      { teacherProfileId: profile._id },
      { $set: { isAuthorVerified: profile.isCredentialsVerified } }
    );

    await createNotification({
      userId: profile.userId,
      type: 'teacher_verification_update',
      title: isApproved ? `Document Verified: ${doc.title}` : `Document Rejected: ${doc.title}`,
      message: isApproved
        ? `Your ${doc.title} has been verified. Badge unlocked on your educator profile!`
        : remarks || 'Please re-upload a clear copy of your document.',
      link: '/teacher/dashboard/profile?tab=2',
      actorUserId: req.user._id,
      entityType: 'teacher',
      entityId: profile._id,
    });

    await recordAudit({
      req,
      action: isApproved ? 'teacher_doc_verified' : 'teacher_doc_rejected',
      entityType: 'teacher',
      entityId: profile._id,
      description: `${decision} document ${doc.docType} (${doc.title})`,
    });

    return sendSuccess(res, {
      message: isApproved ? 'Document verified & badge awarded!' : 'Document rejected',
      data: profile,
    });
  })
);

router.patch(
  '/users/:id/suspend',
  asyncHandler(async (req, res) => {
    const suspend = Boolean(req.body.suspend);
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          accountStatus: suspend ? ACCOUNT_STATUS.SUSPENDED : ACCOUNT_STATUS.ACTIVE,
          suspendedReason: suspend ? req.body.reason || 'Suspended by Admin' : '',
        },
      },
      { new: true }
    );
    await recordAudit({ req, action: suspend ? 'user_suspended' : 'user_restored', entityType: 'user', entityId: req.params.id });
    return sendSuccess(res, { message: suspend ? 'User suspended' : 'User restored', data: user?.toSafeJSON() });
  })
);

// Jobs & Content moderation (paginated)
router.get(
  '/jobs',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 50);
    const safeLimit = Math.min(200, limit);
    const filter = { isDeleted: false };
    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .populate('schoolId', 'name slug city state isVerified ownerUserId')
        .sort({ isFlagged: -1, scamRiskScore: -1, createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      Job.countDocuments(filter),
    ]);
    return sendSuccess(res, { data: jobs, meta: buildMeta(total, page, safeLimit) });
  })
);

router.patch(
  '/jobs/:id/moderate',
  asyncHandler(async (req, res) => {
    const { action, reason = '' } = req.body;
    if (!['approve', 'pause', 'remove'].includes(action)) {
      throw new AppError('Action must be approve, pause, or remove', 400, 'INVALID_ACTION');
    }
    const job = await Job.findById(req.params.id).populate('schoolId', 'name ownerUserId');
    if (!job) throw new AppError('Job not found', 404, 'NOT_FOUND');

    if (action === 'approve') {
      job.status = 'open';
      job.isFlagged = false;
      job.scamRiskScore = 0;
      job.scamRiskLevel = 'low';
      job.scamFlags = [];
    } else if (action === 'pause') {
      job.status = 'paused';
      job.isFlagged = true;
    } else if (action === 'remove') {
      job.status = 'closed';
      job.isDeleted = true;
      job.isFlagged = true;
    }
    await job.save();

    if (job.schoolId?.ownerUserId) {
      await createNotification({
        userId: job.schoolId.ownerUserId,
        type: 'moderation_update',
        title: `Vacancy Moderation Update: ${job.title}`,
        message:
          action === 'approve'
            ? 'Your vacancy passed moderation and is now live.'
            : reason || `Your vacancy was marked as ${action} by our moderation team.`,
        link: '/school/dashboard/jobs',
        actorUserId: req.user._id,
        entityType: 'job',
        entityId: job._id,
      });
    }

    await recordAudit({
      req,
      action: `job_moderated_${action}`,
      entityType: 'job',
      entityId: job._id,
      description: reason || `Moderated job ${job.title}: ${action}`,
    });
    cache.delByPrefix('jobs:');
    cache.delByPrefix('master-data:stats');

    return sendSuccess(res, { message: `Job ${action}d successfully`, data: job });
  })
);

router.get(
  '/applications',
  asyncHandler(async (req, res) => {
    const apps = await JobApplication.find({})
      .populate('jobId', 'title position subject')
      .populate('schoolId', 'name city state')
      .populate('teacherProfileId', 'fullName teacherId')
      .sort({ createdAt: -1 })
      .limit(200);
    return sendSuccess(res, { data: apps });
  })
);

router.get(
  '/posts',
  asyncHandler(async (req, res) => {
    const posts = await Post.find({ isDeleted: false })
      .populate('authorUserId', 'fullName email role')
      .populate('schoolId', 'name slug isVerified')
      .sort({ isFlagged: -1, createdAt: -1 })
      .limit(200);
    return sendSuccess(res, { data: posts });
  })
);

router.delete(
  '/posts/:id',
  asyncHandler(async (req, res) => {
    await Post.findByIdAndUpdate(req.params.id, { $set: { isDeleted: true } });
    await recordAudit({ req, action: 'post_deleted_by_admin', entityType: 'post', entityId: req.params.id });
    return sendSuccess(res, { message: 'Post removed' });
  })
);

router.delete(
  '/comments/:id',
  asyncHandler(async (req, res) => {
    await Comment.findByIdAndUpdate(req.params.id, { $set: { isDeleted: true } });
    return sendSuccess(res, { message: 'Comment removed' });
  })
);

// Reports queue (paginated)
router.get(
  '/reports',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 50);
    const safeLimit = Math.min(200, limit);
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const [reports, total] = await Promise.all([
      Report.find(filter)
        .populate('reporterUserId', 'fullName email role')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      Report.countDocuments(filter),
    ]);
    return sendSuccess(res, { data: reports, meta: buildMeta(total, page, safeLimit) });
  })
);

router.patch(
  '/reports/:id',
  asyncHandler(async (req, res) => {
    const { status = 'resolved', actionTaken = '', moderationAction = 'none' } = req.body;
    const report = await Report.findById(req.params.id);
    if (!report) throw new AppError('Report not found', 404, 'NOT_FOUND');

    let executedAction = actionTaken;
    if (moderationAction === 'remove_job' && report.targetType === 'job') {
      await Job.findByIdAndUpdate(report.targetId, { $set: { isDeleted: true, status: 'closed', isFlagged: true } });
      executedAction = executedAction || 'Removed reported job';
    } else if (moderationAction === 'remove_post' && report.targetType === 'post') {
      await Post.findByIdAndUpdate(report.targetId, { $set: { isDeleted: true } });
      executedAction = executedAction || 'Removed reported post';
    } else if (moderationAction === 'suspend_school' && report.targetType === 'school') {
      await School.findByIdAndUpdate(report.targetId, { $set: { isSuspended: true } });
      executedAction = executedAction || 'Suspended reported school';
    } else if (moderationAction === 'suspend_user' && report.targetType === 'user') {
      await User.findByIdAndUpdate(report.targetId, {
        $set: { accountStatus: ACCOUNT_STATUS.SUSPENDED, suspendedReason: actionTaken || 'Moderation violation' },
      });
      executedAction = executedAction || 'Suspended reported user';
    }

    report.status = status;
    report.actionTaken = executedAction;
    report.reviewedBy = req.user._id;
    report.reviewedAt = new Date();
    await report.save();

    await recordAudit({
      req,
      action: 'report_reviewed',
      entityType: 'report',
      entityId: req.params.id,
      description: `Status: ${status}; Action: ${moderationAction}`,
    });
    return sendSuccess(res, { message: 'Report updated', data: report });
  })
);

// Payments & Coupons
router.get(
  '/payments',
  asyncHandler(async (req, res) => {
    const payments = await Payment.find({})
      .populate('userId', 'fullName email role')
      .populate('schoolId', 'name')
      .sort({ createdAt: -1 })
      .limit(250);
    return sendSuccess(res, { data: payments });
  })
);

router.post(
  '/coupons',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    const { code, discountType, discountValue, applicableTo, maxUses, expiresAt } = req.body;
    if (!code || !discountValue) throw new AppError('Code and discount value required', 400, 'VALIDATION_ERROR');
    settings.coupons.push({
      code: String(code).trim().toUpperCase(),
      discountType: discountType || 'percent',
      discountValue: Number(discountValue),
      applicableTo: applicableTo || 'all',
      maxUses: Number(maxUses || 100),
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      isActive: true,
    });
    await settings.save();
    return sendSuccess(res, { status: 201, message: 'Coupon created', data: settings.coupons });
  })
);

router.delete(
  '/coupons/:couponId',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    settings.coupons = settings.coupons.filter((c) => String(c._id) !== req.params.couponId);
    await settings.save();
    return sendSuccess(res, { message: 'Coupon deleted', data: settings.coupons });
  })
);

// System Settings & Master Data Overrides
router.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    return sendSuccess(res, { data: settings });
  })
);

router.put(
  '/settings',
  asyncHandler(async (req, res) => {
    const allowed = [
      'platformName', 'tagline', 'supportEmail', 'pricing', 'monetizationFlags',
      'emailSettings', 'notificationSettings', 'masterDataOverrides', 'seo', 'content',
    ];
    const updates = {};
    for (const f of allowed) {
      if (req.body[f] !== undefined) updates[f] = req.body[f];
    }
    const settings = await SystemSettings.findOneAndUpdate(
      { key: 'global' },
      { $set: updates },
      { upsert: true, new: true }
    );
    await recordAudit({ req, action: 'settings_updated', entityType: 'systemSettings', entityId: settings._id });
    cache.delByPrefix('master-data');
    return sendSuccess(res, { message: 'System settings saved', data: settings });
  })
);

router.get(
  '/master-data',
  asyncHandler(async (req, res) => {
    const md = await getMasterDataFromDb();
    return sendSuccess(res, { data: md });
  })
);

router.put(
  '/master-data',
  asyncHandler(async (req, res) => {
    const allowed = [
      'states',
      'boards',
      'schoolCategories',
      'managementTypes',
      'jobCategories',
      'subjects',
      'qualifications',
      'classes',
      'jobTypes',
      'languages',
      'facilities',
    ];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        if (key === 'states') {
          updates[key] = Array.isArray(req.body[key]) ? req.body[key] : [];
        } else {
          updates[key] = [...new Set((Array.isArray(req.body[key]) ? req.body[key] : []).map((x) => String(x || '').trim()).filter(Boolean))];
        }
      }
    }
    const md = await MasterData.findOneAndUpdate(
      { key: 'india_master' },
      { $set: updates },
      { upsert: true, new: true }
    );
    invalidateReferenceCache();
    cache.delByPrefix('master-data');
    await recordAudit({ req, action: 'master_data_updated', entityType: 'masterData', entityId: md._id });
    return sendSuccess(res, { message: 'Master data saved', data: md });
  })
);

router.get(
  '/system-health',
  asyncHandler(async (req, res) => {
    const snapshot = getSystemHealthSnapshot({
      dbState: mongoose.connection.readyState,
      cacheStats: cache.stats(),
    });
    return sendSuccess(res, { data: snapshot });
  })
);

router.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const logs = await AuditLog.find({})
      .populate('actorUserId', 'fullName email role')
      .sort({ createdAt: -1 })
      .limit(200);
    return sendSuccess(res, { data: logs });
  })
);

function validateSafeSliderLink(val) {
  let clean = String(val || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/') && !clean.startsWith('//')) return clean.slice(0, 500);
  // Auto-add https:// for bare domains like "zeedaddy.in" or "www.example.com/offers"
  const firstSlash = clean.indexOf('/');
  const beforeSlash = firstSlash === -1 ? clean : clean.slice(0, firstSlash);
  if (!beforeSlash.includes(':') && /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(clean)) {
    clean = `https://${clean}`;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return clean.slice(0, 500);
  } catch {
    // invalid URL handled below
  }
  throw new AppError(
    'Navigation link must be an internal path starting with "/" or a valid http/https URL.',
    400,
    'INVALID_LINK'
  );
}

function validateSafeImageUrl(val) {
  const clean = String(val || '').trim();
  if (!clean) {
    throw new AppError('Slider image URL is required.', 400, 'IMAGE_REQUIRED');
  }
  if ((clean.startsWith('/uploads/') || clean.startsWith('/images/')) && !clean.includes('..')) {
    return clean;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return clean;
  } catch {
    // invalid URL handled below
  }
  throw new AppError('Invalid slider image URL.', 400, 'INVALID_IMAGE_URL');
}

// Homepage Slider Management (Upload / Toggle / Reorder / Delete)
router.get(
  '/sliders',
  asyncHandler(async (req, res) => {
    const sliders = await HomeSlider.find({}).sort({ order: 1, createdAt: -1 }).limit(100);
    return sendSuccess(res, { data: sliders });
  })
);

router.post(
  '/sliders',
  asyncHandler(async (req, res) => {
    const imageUrl = validateSafeImageUrl(req.body.imageUrl);
    const targetLink = validateSafeSliderLink(req.body.targetLink);
    const title = String(req.body.title || '').trim().slice(0, 160);
    const subtitle = String(req.body.subtitle || '').trim().slice(0, 300);
    const imagePublicId = String(req.body.imagePublicId || '').trim().slice(0, 200);
    const order = Number.isFinite(Number(req.body.order)) ? Number(req.body.order) : 0;
    const isActive = req.body.isActive !== false;

    const slider = await HomeSlider.create({
      title,
      subtitle,
      imageUrl,
      imagePublicId,
      targetLink,
      order,
      isActive,
      createdBy: req.user._id,
    });

    await recordAudit({
      req,
      action: 'home_slider_created',
      entityType: 'homeSlider',
      entityId: slider._id,
      description: `Added homepage slider "${title || imageUrl}"`,
    });

    return sendSuccess(res, {
      status: 201,
      message: 'Slider banner added to homepage!',
      data: slider,
    });
  })
);

router.patch(
  '/sliders/:id',
  asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      throw new AppError('Slider not found', 404, 'NOT_FOUND');
    }
    const slider = await HomeSlider.findById(req.params.id);
    if (!slider) throw new AppError('Slider not found', 404, 'NOT_FOUND');

    if (req.body.title !== undefined) slider.title = String(req.body.title || '').trim().slice(0, 160);
    if (req.body.subtitle !== undefined) slider.subtitle = String(req.body.subtitle || '').trim().slice(0, 300);
    if (req.body.imageUrl !== undefined) slider.imageUrl = validateSafeImageUrl(req.body.imageUrl);
    if (req.body.imagePublicId !== undefined) slider.imagePublicId = String(req.body.imagePublicId || '').trim().slice(0, 200);
    if (req.body.targetLink !== undefined) slider.targetLink = validateSafeSliderLink(req.body.targetLink);
    if (req.body.order !== undefined && Number.isFinite(Number(req.body.order))) {
      slider.order = Number(req.body.order);
    }
    if (typeof req.body.isActive === 'boolean') slider.isActive = req.body.isActive;
    await slider.save();

    await recordAudit({
      req,
      action: 'home_slider_updated',
      entityType: 'homeSlider',
      entityId: slider._id,
      description: `Updated homepage slider "${slider.title || slider._id}" (active: ${slider.isActive})`,
    });

    return sendSuccess(res, {
      message: 'Slider updated!',
      data: slider,
    });
  })
);

router.delete(
  '/sliders/:id',
  asyncHandler(async (req, res) => {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      throw new AppError('Slider not found', 404, 'NOT_FOUND');
    }
    const deleted = await HomeSlider.findByIdAndDelete(req.params.id);
    if (!deleted) throw new AppError('Slider not found', 404, 'NOT_FOUND');

    await recordAudit({
      req,
      action: 'home_slider_deleted',
      entityType: 'homeSlider',
      entityId: deleted._id,
      description: `Deleted homepage slider "${deleted.title || deleted._id}"`,
    });

    return sendSuccess(res, { message: 'Slider deleted successfully' });
  })
);

router.get(
  '/dev-outbox',
  asyncHandler(async (req, res) => {
    if (env.isProd) {
      throw new AppError('Dev email outbox is disabled in production', 403, 'FORBIDDEN');
    }
    return sendSuccess(res, { data: getDevOutbox() });
  })
);

module.exports = router;
