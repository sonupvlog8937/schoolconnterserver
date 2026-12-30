const router = require('express').Router();
const {
  School,
  SchoolMember,
  SchoolClaim,
  SchoolVerification,
  Job,
  JobApplication,
  JobInvite,
  Post,
  Review,
  Follow,
  User,
  PrivateDocument,
} = require('../models');
const { authenticate, optionalAuth, requireActiveAccount } = require('../middlewares/auth.middleware');
const { authorizeSchoolAccess } = require('../middlewares/rbac.middleware');
const { recordAudit } = require('../middlewares/audit.middleware');
const { cacheResponse } = require('../middlewares/cache.middleware');
const { discoverSchools } = require('../services/location.service');
const { getSchoolAnalytics } = require('../services/analytics.service');
const { isValidCoordPair, toGeoPoint } = require('../utils/geo');
const cache = require('../utils/cache');
const { findCityCoords } = require('../constants/indiaMasterData');
const { ROLES, SCHOOL_MEMBER_ROLES, SCHOOL_ROLE_PERMISSIONS, ACCOUNT_STATUS } = require('../constants/roles');
const { generateRandomToken } = require('../utils/jwt');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

async function resolveVerifiedSchoolInteraction(schoolId, userId) {
  if (!schoolId || !userId) return null;
  const [app, invite, member] = await Promise.all([
    JobApplication.findOne({ schoolId, userId }).sort({ updatedAt: -1 }).select('_id interviewDetails offerDetails'),
    JobInvite.findOne({ schoolId, teacherUserId: userId }).select('_id'),
    SchoolMember.findOne({ schoolId, userId }).select('_id'),
  ]);
  if (app?.offerDetails?.status === 'accepted') {
    return { type: 'offer', refId: app._id };
  }
  if (app?.interviewDetails?.scheduledAt) {
    return { type: 'interview', refId: app._id };
  }
  if (app) {
    return { type: 'application', refId: app._id };
  }
  if (invite) {
    return { type: 'invite', refId: invite._id };
  }
  if (member) {
    return { type: 'school_member', refId: member._id };
  }
  return null;
}

// Public India-wide & geospatial school discovery
router.get(
  '/discover',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const result = await discoverSchools({
      filters: {
        q: req.query.q,
        state: req.query.state,
        district: req.query.district,
        city: req.query.city,
        board: req.query.board,
        category: req.query.category,
        verified: req.query.verified,
        unclaimed: req.query.unclaimed,
        hasVacancies: req.query.hasVacancies,
      },
      lat: req.query.lat,
      lng: req.query.lng,
      radiusKm: req.query.radiusKm,
      sort: req.query.sort || 'relevance',
      page: Math.max(1, parseInt(req.query.page, 10) || 1),
      limit: Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12)),
    });

    // Attach isFollowing flag for logged-in user
    if (req.user && result.items.length > 0) {
      const follows = await Follow.find({
        followerUserId: req.user._id,
        targetType: 'school',
        targetSchoolId: { $in: result.items.map((s) => s._id) },
      }).select('targetSchoolId');
      const set = new Set(follows.map((f) => String(f.targetSchoolId)));
      result.items = result.items.map((s) => ({ ...s, isFollowing: set.has(String(s._id)) }));
    }

    return sendSuccess(res, { data: result.items, meta: result.meta });
  })
);

router.get(
  '/trending',
  cacheResponse({ prefix: 'schools:trending', ttlSeconds: 60 }),
  asyncHandler(async (req, res) => {
    const items = await School.find({ isDeleted: false, isSuspended: false })
      .sort({ isVerified: -1, activeVacanciesCount: -1, followersCount: -1 })
      .limit(8);
    return sendSuccess(res, { data: items.map((s) => s.toPublicJSON()) });
  })
);

router.get(
  '/recent',
  asyncHandler(async (req, res) => {
    const items = await School.find({ isDeleted: false, isSuspended: false, isClaimed: true })
      .sort({ createdAt: -1 })
      .limit(6);
    return sendSuccess(res, { data: items.map((s) => s.toPublicJSON()) });
  })
);

// School dashboard analytics
router.get(
  '/dashboard',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    const analytics = await getSchoolAnalytics(req.school._id);
    const verification = await SchoolVerification.findOne({ schoolId: req.school._id }).sort({ createdAt: -1 });
    return sendSuccess(res, {
      data: {
        school: req.school,
        verification,
        ...analytics,
      },
    });
  })
);

router.get(
  '/my-school',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    const verification = await SchoolVerification.findOne({ schoolId: req.school._id }).sort({ createdAt: -1 });
    return sendSuccess(res, { data: { school: req.school, verification } });
  })
);

router.put(
  '/my-school',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageProfile'),
  asyncHandler(async (req, res) => {
    const school = await School.findById(req.school._id);
    const allowed = [
      'name', 'mobile', 'schoolCategory', 'board', 'managementType', 'classesOffered',
      'totalTeachers', 'totalStudents', 'state', 'district', 'city', 'address', 'pinCode',
      'website', 'principalName', 'establishmentYear', 'registrationDetails', 'udiseCode',
      'logo', 'coverImage', 'description', 'academicInfo', 'infrastructure', 'facilities',
      'gallery', 'verificationDocuments',
    ];
    for (const f of allowed) {
      if (req.body[f] !== undefined) school[f] = req.body[f];
    }

    if (isValidCoordPair(req.body.lng, req.body.lat)) {
      const pt = toGeoPoint(req.body.lng, req.body.lat);
      if (pt) school.location = pt;
    } else if (req.body.city || req.body.state) {
      const coords = findCityCoords(school.state, school.city);
      if (coords) school.location = toGeoPoint(coords[0], coords[1]);
    }

    await school.save();

    if ((req.body.principalName !== undefined || req.body.name !== undefined) && school.ownerUserId) {
      const nextOwnerName = (school.principalName || '').trim() || school.name;
      if (nextOwnerName) {
        await User.findByIdAndUpdate(school.ownerUserId, { fullName: nextOwnerName });
      }
    }

    // Keep all active/non-deleted school jobs & hiring posts synced with updated school location
    const locationPatch = {
      state: school.state,
      district: school.district,
      city: school.city,
    };
    if (school.location?.coordinates?.length === 2) {
      locationPatch.location = school.location;
    }
    await Promise.all([
      Job.updateMany(
        { schoolId: school._id, isDeleted: false },
        {
          $set: {
            ...locationPatch,
            addressLabel: `${school.city}, ${school.state}`,
          },
        }
      ),
      Post.updateMany(
        { schoolId: school._id, isDeleted: false },
        { $set: locationPatch }
      ),
    ]);
    cache.delByPrefix('jobs:');
    cache.delByPrefix('schools:');

    return sendSuccess(res, { message: 'School profile updated', data: school });
  })
);

// Team members / Recruiters management
router.get(
  '/team',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    if (req.school.ownerUserId) {
      const hasOwner = await SchoolMember.exists({
        schoolId: req.school._id,
        memberRole: SCHOOL_MEMBER_ROLES.OWNER,
      });
      if (!hasOwner) {
        await SchoolMember.findOneAndUpdate(
          { schoolId: req.school._id, userId: req.school.ownerUserId },
          {
            $set: {
              memberRole: SCHOOL_MEMBER_ROLES.OWNER,
              designation: 'School Owner',
              permissions: SCHOOL_ROLE_PERMISSIONS.owner,
              status: 'active',
            },
          },
          { upsert: true, new: true }
        );
      }
    }

    const members = await SchoolMember.find({ schoolId: req.school._id, status: { $ne: 'revoked' } })
      .populate('userId', 'fullName email mobile role accountStatus lastLoginAt')
      .sort({ createdAt: 1 });
    return sendSuccess(res, { data: members });
  })
);

router.post(
  '/team',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageTeam'),
  asyncHandler(async (req, res) => {
    const { fullName, email, mobile, designation, memberRole, password, permissions } = req.body;
    if (!fullName || !email) throw new AppError('Name and email are required', 400, 'VALIDATION_ERROR');

    const allowedRoles = [
      SCHOOL_MEMBER_ROLES.PRINCIPAL,
      SCHOOL_MEMBER_ROLES.HR,
      SCHOOL_MEMBER_ROLES.ADMIN,
      SCHOOL_MEMBER_ROLES.RECRUITER,
      SCHOOL_MEMBER_ROLES.HR_STAFF,
    ];
    const safeRole = allowedRoles.includes(memberRole) ? memberRole : SCHOOL_MEMBER_ROLES.HR;
    const defaultPerms = SCHOOL_ROLE_PERMISSIONS[safeRole] || SCHOOL_ROLE_PERMISSIONS.hr;

    let user = await User.findOne({ email: email.toLowerCase().trim() });
    let tempPassword = null;
    if (user) {
      // Prevent silently hijacking existing teachers, admins, or staff from other schools
      if (user.role !== ROLES.SCHOOL_RECRUITER && user.role !== ROLES.SCHOOL_ADMIN) {
        throw new AppError(
          'This email is already registered under a non-recruiter account. Please use a dedicated school staff email.',
          409,
          'USER_ROLE_CONFLICT'
        );
      }
      const otherMembership = await SchoolMember.findOne({
        userId: user._id,
        schoolId: { $ne: req.school._id },
        status: 'active',
      });
      if (otherMembership) {
        throw new AppError('This user is already an active member of another school.', 409, 'SCHOOL_MEMBER_CONFLICT');
      }
    } else {
      const tempPass = password && String(password).length >= 8 ? String(password) : `Sci@${generateRandomToken(6)}`;
      tempPassword = tempPass;
      user = await User.create({
        fullName,
        email: email.toLowerCase().trim(),
        mobile: mobile || '',
        passwordHash: await User.hashPassword(tempPass),
        role: ROLES.SCHOOL_RECRUITER,
        accountStatus: ACCOUNT_STATUS.ACTIVE,
        registrationPaid: true,
      });
    }

    const member = await SchoolMember.findOneAndUpdate(
      { schoolId: req.school._id, userId: user._id },
      {
        memberRole: safeRole,
        designation:
          designation ||
          (safeRole === SCHOOL_MEMBER_ROLES.PRINCIPAL ? 'Principal' : 'HR / Recruiter'),
        permissions: permissions ? { ...defaultPerms, ...permissions } : defaultPerms,
        status: 'active',
        invitedBy: req.user._id,
      },
      { upsert: true, new: true }
    );

    await recordAudit({
      req,
      action: 'school_team_member_added',
      entityType: 'schoolMember',
      entityId: member._id,
      description: `Added ${user.email} as ${safeRole} for ${req.school.name}`,
    });

    const populated = await SchoolMember.findById(member._id).populate(
      'userId',
      'fullName email mobile role accountStatus lastLoginAt'
    );
    return sendSuccess(res, {
      status: 201,
      message: 'Team member added',
      data: populated,
      meta: tempPassword
        ? { isNewUser: true, temporaryPassword: tempPassword }
        : { isNewUser: false },
    });
  })
);

router.patch(
  '/team/:memberId',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageTeam'),
  asyncHandler(async (req, res) => {
    const member = await SchoolMember.findOne({ _id: req.params.memberId, schoolId: req.school._id });
    if (!member) throw new AppError('Team member not found', 404, 'NOT_FOUND');
    if (member.memberRole === SCHOOL_MEMBER_ROLES.OWNER) {
      throw new AppError('Cannot modify the school owner role', 400, 'CANNOT_MODIFY_OWNER');
    }

    const allowedRoles = [
      SCHOOL_MEMBER_ROLES.PRINCIPAL,
      SCHOOL_MEMBER_ROLES.HR,
      SCHOOL_MEMBER_ROLES.ADMIN,
      SCHOOL_MEMBER_ROLES.RECRUITER,
      SCHOOL_MEMBER_ROLES.HR_STAFF,
    ];
    if (req.body.memberRole !== undefined) {
      if (!allowedRoles.includes(req.body.memberRole)) {
        throw new AppError('Invalid school team role', 400, 'INVALID_ROLE');
      }
      member.memberRole = req.body.memberRole;
      if (!req.body.permissions) {
        member.permissions = SCHOOL_ROLE_PERMISSIONS[req.body.memberRole] || member.permissions;
      }
    }
    if (req.body.designation !== undefined) {
      member.designation = String(req.body.designation).trim().slice(0, 100);
    }
    if (req.body.permissions && typeof req.body.permissions === 'object') {
      const permKeys = [
        'canManageProfile',
        'canManageJobs',
        'canManageApplicants',
        'canManagePosts',
        'canManageTeam',
        'canViewPayments',
      ];
      for (const k of permKeys) {
        if (typeof req.body.permissions[k] === 'boolean') {
          member.permissions[k] = req.body.permissions[k];
        }
      }
    }
    await member.save();

    await recordAudit({
      req,
      action: 'school_team_member_updated',
      entityType: 'schoolMember',
      entityId: member._id,
      description: `Updated team member role to ${member.memberRole}`,
    });

    const populated = await SchoolMember.findById(member._id).populate(
      'userId',
      'fullName email mobile role accountStatus lastLoginAt'
    );
    return sendSuccess(res, { message: 'Team member updated', data: populated });
  })
);

router.delete(
  '/team/:memberId',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageTeam'),
  asyncHandler(async (req, res) => {
    const member = await SchoolMember.findOne({ _id: req.params.memberId, schoolId: req.school._id });
    if (!member) throw new AppError('Team member not found', 404, 'NOT_FOUND');
    if (member.memberRole === SCHOOL_MEMBER_ROLES.OWNER) {
      throw new AppError('Cannot remove the school owner', 400, 'CANNOT_REMOVE_OWNER');
    }
    member.status = 'revoked';
    await member.save();
    await recordAudit({
      req,
      action: 'school_team_member_removed',
      entityType: 'schoolMember',
      entityId: member._id,
    });
    return sendSuccess(res, { message: 'Team member removed' });
  })
);

// Public followers list for school dashboard (privacy-safe: NEVER expose follower email)
router.get(
  '/followers',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    const follows = await Follow.find({ targetType: 'school', targetSchoolId: req.school._id })
      .populate('followerUserId', 'fullName role')
      .sort({ createdAt: -1 })
      .limit(100);
    return sendSuccess(res, { data: follows });
  })
);

// Claim an unclaimed directory school
router.post(
  '/:id/claim',
  authenticate,
  requireActiveAccount,
  asyncHandler(async (req, res) => {
    const school = await School.findById(req.params.id);
    if (!school || school.isDeleted) throw new AppError('School not found', 404, 'NOT_FOUND');
    if (school.isClaimed) throw new AppError('This school is already claimed', 409, 'ALREADY_CLAIMED');

    const { officialEmail, officialPhone, designation, message, proofDocuments } = req.body;
    if (!officialEmail || !officialPhone || !designation) {
      throw new AppError('Official email, phone, and designation are required', 400, 'VALIDATION_ERROR');
    }

    const claim = await SchoolClaim.create({
      schoolId: school._id,
      claimantUserId: req.user._id,
      officialEmail,
      officialPhone,
      designation,
      message: message || '',
      proofDocuments: proofDocuments || [],
    });

    return sendSuccess(res, {
      status: 201,
      message: 'School claim submitted. Our Admin team will review authenticity shortly.',
      data: claim,
    });
  })
);

// School Verification Documents (UDISE / Affiliation / Recognition)
router.post(
  '/verification-documents',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageProfile'),
  asyncHandler(async (req, res) => {
    const { title, docType = 'recognition', documentId, url } = req.body;
    if (!title || !String(title).trim() || !url || !String(url).trim()) {
      throw new AppError('Document title and uploaded file URL are required', 400, 'VALIDATION_ERROR');
    }
    if (documentId) {
      const privDoc = await PrivateDocument.findOne({
        _id: documentId,
        isDeleted: false,
        $or: [{ ownerUserId: req.user._id }, { schoolId: req.school._id }],
      });
      if (!privDoc) {
        throw new AppError('Referenced private document not found or unauthorized', 403, 'FORBIDDEN');
      }
    }

    const school = await School.findById(req.school._id);
    school.verificationDocuments.push({
      title: String(title).trim().slice(0, 140),
      docType: String(docType || 'recognition').trim().slice(0, 60),
      documentId: documentId || undefined,
      url: String(url).trim(),
      uploadedAt: new Date(),
    });
    if (school.verificationStatus === 'rejected' || school.verificationStatus === 'unclaimed') {
      school.verificationStatus = 'pending';
    }
    await school.save();

    await recordAudit({
      req,
      action: 'school_verification_doc_uploaded',
      entityType: 'school',
      entityId: school._id,
      description: `Uploaded verification document: ${title}`,
    });

    return sendSuccess(res, {
      status: 201,
      message: 'Verification document uploaded for Admin review!',
      data: school.verificationDocuments,
    });
  })
);

// Reviews (restricted to verified interactions only)
router.post(
  '/:id/reviews',
  authenticate,
  asyncHandler(async (req, res) => {
    const { rating, title, comment, relationship } = req.body;
    if (!rating || !comment) throw new AppError('Rating and comment are required', 400, 'VALIDATION_ERROR');

    let interaction = await resolveVerifiedSchoolInteraction(req.params.id, req.user._id);
    if (!interaction && req.user.role !== ROLES.SUPER_ADMIN) {
      throw new AppError(
        'Reviews are restricted to educators who have applied, interviewed, received an invite/offer, or worked with this school.',
        403,
        'VERIFIED_INTERACTION_REQUIRED'
      );
    }
    if (!interaction) {
      interaction = { type: 'school_member', refId: undefined };
    }

    const allowedRels = ['Current Teacher', 'Former Teacher', 'Applicant', 'Educator Visitor'];
    const safeRel = allowedRels.includes(relationship)
      ? relationship
      : interaction.type === 'school_member'
        ? 'Current Teacher'
        : 'Applicant';

    const review = await Review.findOneAndUpdate(
      { schoolId: req.params.id, userId: req.user._id },
      {
        rating: Math.min(5, Math.max(1, Number(rating))),
        title: String(title || '').slice(0, 140),
        comment: String(comment).slice(0, 1500),
        relationship: safeRel,
        verifiedInteractionType: interaction.type,
        verifiedReferenceId: interaction.refId,
        isDeleted: false,
      },
      { upsert: true, new: true }
    );

    const agg = await Review.aggregate([
      { $match: { schoolId: review.schoolId, isDeleted: false } },
      { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]);
    await School.findByIdAndUpdate(req.params.id, {
      averageRating: agg[0] ? Math.round(agg[0].avg * 10) / 10 : 0,
      reviewsCount: agg[0]?.count || 0,
    });

    return sendSuccess(res, { status: 201, message: 'Verified review submitted!', data: review });
  })
);

// Public school profile by slug
router.get(
  '/slug/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const school = await School.findOne({ slug: req.params.slug.toLowerCase(), isDeleted: false });
    if (!school) throw new AppError('School not found', 404, 'NOT_FOUND');

    school.profileViews += 1;
    await school.save();

    const [vacancies, posts, reviews, similarSchools, followDoc, interaction] = await Promise.all([
      Job.find({ schoolId: school._id, isDeleted: false, status: 'open', deadline: { $gte: new Date() } }).sort({ createdAt: -1 }),
      Post.find({ schoolId: school._id, isDeleted: false })
        .populate('schoolId', 'name slug logo isVerified city state')
        .populate('jobId', 'title slug position subject vacancies salaryMin salaryMax salaryPeriod deadline status city state')
        .sort({ createdAt: -1 })
        .limit(10),
      Review.find({ schoolId: school._id, isDeleted: false }).populate('userId', 'fullName role').sort({ createdAt: -1 }).limit(15),
      School.find({
        _id: { $ne: school._id },
        isDeleted: false,
        $or: [{ state: school.state }, { board: school.board }],
      })
        .sort({ isVerified: -1, followersCount: -1 })
        .limit(4),
      req.user
        ? Follow.exists({ followerUserId: req.user._id, targetType: 'school', targetSchoolId: school._id })
        : false,
      req.user ? resolveVerifiedSchoolInteraction(school._id, req.user._id) : null,
    ]);

    return sendSuccess(res, {
      data: {
        school: { ...school.toPublicJSON(), isFollowing: Boolean(followDoc) },
        vacancies,
        posts,
        reviews,
        similarSchools: similarSchools.map((s) => s.toPublicJSON()),
        canReview: Boolean(interaction || req.user?.role === ROLES.SUPER_ADMIN),
        verifiedInteractionType: interaction?.type || null,
      },
    });
  })
);

module.exports = router;
