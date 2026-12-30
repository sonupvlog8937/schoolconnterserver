const router = require('express').Router();
const { TeacherProfile, School, SchoolMember, Post, PrivateDocument, User } = require('../models');
const { pickSafeDisplayName } = require('../utils/displayName');
const { authenticate, optionalAuth, requireActiveAccount } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const { ROLES } = require('../constants/roles');
const { calculateProfileStrength } = require('../utils/profileStrength');
const { toGeoPoint, haversineDistanceKm, isValidCoordPair } = require('../utils/geo');
const { findCityCoords } = require('../constants/indiaMasterData');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { escapeRegex } = require('../services/location.service');
const { buildMultiTokenAndFilter, rankFuzzyDocuments } = require('../services/searchEngine.service');
const { getTeacherDashboardStats } = require('../services/analytics.service');
const {
  getRecommendedJobsForTeacher,
  getRecommendedSchoolsForTeacher,
  analyzeTeacherResume,
} = require('../services/matching.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

// Public / recruiter teacher directory (privacy-safe: NEVER exposes address/exact coordinates)
router.get(
  '/discover',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 12);
    const baseFilter = { 'visibilitySettings.publicProfile': { $ne: false } };
    if (req.query.state && req.query.state !== 'All India') {
      baseFilter.state = new RegExp(`^${escapeRegex(req.query.state)}$`, 'i');
    }
    if (req.query.minExperience) baseFilter.totalExperienceYears = { $gte: Number(req.query.minExperience) };
    if (req.query.openToWork === 'true') baseFilter.openToWork = true;
    if (req.query.verified === 'true') baseFilter.isCredentialsVerified = true;

    const filter = { ...baseFilter };
    if (req.query.q) {
      const qFilter = buildMultiTokenAndFilter(req.query.q, [
        'fullName', 'headline', 'subjects', 'skills', 'city', 'district', 'currentLocationText', 'preferredJobLocations', 'state', 'highestQualification', 'teachingQualification',
      ]);
      if (qFilter) filter.$and = [...(filter.$and || []), qFilter];
    }
    if (req.query.subject) filter.subjects = new RegExp(escapeRegex(req.query.subject), 'i');
    if (req.query.qualification) {
      const qrx = new RegExp(escapeRegex(req.query.qualification), 'i');
      filter.$and = [...(filter.$and || []), { $or: [{ highestQualification: qrx }, { teachingQualification: qrx }] }];
    }
    if (req.query.city) filter.city = new RegExp(escapeRegex(req.query.city), 'i');

    const sort = String(req.query.sort || 'relevance');
    const sortObj =
      sort === 'experience'
        ? { totalExperienceYears: -1, isCredentialsVerified: -1, profileCompletion: -1 }
        : sort === 'newest'
          ? { createdAt: -1 }
          : { isCredentialsVerified: -1, profileCompletion: -1, updatedAt: -1 };

    let refCoords = null;
    if (isValidCoordPair(req.query.lng, req.query.lat)) {
      refCoords = [Number(req.query.lng), Number(req.query.lat)];
    }

    const useDistanceSort = Boolean(refCoords && (sort === 'nearest' || sort === 'relevance'));

    const [docs, total] = await Promise.all([
      useDistanceSort
        ? TeacherProfile.find(filter).sort(sortObj).limit(200)
        : TeacherProfile.find(filter).sort(sortObj).skip(skip).limit(limit),
      TeacherProfile.countDocuments(filter),
    ]);

    if (total === 0 && (req.query.q || req.query.subject || req.query.city)) {
      const fuzzyQuery = [req.query.q, req.query.subject, req.query.city].filter(Boolean).join(' ').trim();
      const candidates = await TeacherProfile.find(baseFilter).sort(sortObj).limit(200);
      const ranked = rankFuzzyDocuments({
        docs: candidates,
        query: fuzzyQuery,
        minScore: 38,
        fallbackLimit: Math.min(limit, 8),
        getWeightedFields: (t) => [
          { value: t.fullName, weight: 1.5 },
          { value: t.subjects, weight: 1.45 },
          { value: t.headline, weight: 1.2 },
          { value: t.skills, weight: 1.15 },
          { value: t.city, weight: 1.35 },
          { value: t.district, weight: 1.3 },
          { value: t.currentLocationText, weight: 1.2 },
          { value: t.preferredJobLocations, weight: 1.15 },
          { value: t.state, weight: 1.0 },
          { value: [t.highestQualification, t.teachingQualification], weight: 1.0 },
        ],
      });
      const mappedFuzzy = ranked.items.map((t) => {
        const km =
          refCoords && t.location?.coordinates
            ? haversineDistanceKm(refCoords, t.location.coordinates)
            : null;
        return t.toPublicJSON(km);
      });
      if (useDistanceSort) {
        mappedFuzzy.sort((a, b) => {
          const da = a.approxDistanceKm ?? Number.POSITIVE_INFINITY;
          const db = b.approxDistanceKm ?? Number.POSITIVE_INFINITY;
          return da - db;
        });
      }
      const paged = mappedFuzzy.slice(skip, skip + limit);
      const meta = buildMeta(ranked.items.length, page, limit);
      meta.isApproximateMatch = ranked.isApproximateMatch;
      meta.didYouMean = ranked.didYouMean || '';
      return sendSuccess(res, { data: paged, meta });
    }

    let items = docs.map((t) => {
      const km =
        refCoords && t.location?.coordinates
          ? haversineDistanceKm(refCoords, t.location.coordinates)
          : null;
      return t.toPublicJSON(km);
    });

    if (useDistanceSort) {
      items.sort((a, b) => {
        const da = a.approxDistanceKm ?? Number.POSITIVE_INFINITY;
        const db = b.approxDistanceKm ?? Number.POSITIVE_INFINITY;
        return da - db;
      });
      items = items.slice(skip, skip + limit);
    }

    return sendSuccess(res, { data: items, meta: buildMeta(total, page, limit) });
  })
);

router.get(
  '/dashboard',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id }).select('+completeAddress');
    if (!profile) throw new AppError('Teacher profile not found', 404, 'NOT_FOUND');

    const [dashStats, recommendedJobs, recommendedSchools, recentHiringPosts] = await Promise.all([
      getTeacherDashboardStats(req.user._id, profile),
      getRecommendedJobsForTeacher(profile, 6),
      getRecommendedSchoolsForTeacher(profile, 6),
      Post.find({ postType: 'hiring', isDeleted: false })
        .populate('schoolId', 'name slug logo isVerified city state')
        .populate('jobId', 'title slug salaryMin salaryMax vacancies deadline')
        .sort({ createdAt: -1 })
        .limit(5),
    ]);

    return sendSuccess(res, {
      data: {
        profile: profile.toObject(),
        strength: calculateProfileStrength(profile),
        ...dashStats,
        recommendedJobs,
        recommendedSchools,
        recentHiringPosts,
      },
    });
  })
);

router.get(
  '/my-profile',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id }).select('+completeAddress');
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');
    return sendSuccess(res, {
      data: { profile, strength: calculateProfileStrength(profile) },
    });
  })
);

router.put(
  '/my-profile',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  requireActiveAccount,
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id }).select('+completeAddress');
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');

    const allowedFields = [
      'fullName', 'dateOfBirth', 'gender', 'profilePicture', 'coverImage', 'headline', 'about',
      'state', 'district', 'city', 'completeAddress', 'currentLocationText', 'preferredJobLocations',
      'highestQualification', 'graduationDetails', 'teachingQualification', 'totalExperienceYears',
      'subjects', 'classes', 'languages', 'currentEmploymentStatus', 'currentSchool', 'previousSchools',
      'education', 'experience', 'certifications', 'skills', 'achievements', 'awards',
      'portfolioUrl', 'resume', 'resumeTemplate', 'preferredSalaryMin', 'preferredSalaryMax',
      'availabilityStatus', 'openToWork', 'visibilitySettings',
    ];

    for (const f of allowedFields) {
      if (req.body[f] !== undefined) profile[f] = req.body[f];
    }

    if (req.body.demoVideo !== undefined) {
      const dv = req.body.demoVideo;
      if (!dv || !dv.url || !String(dv.url).trim()) {
        profile.demoVideo = { url: '', title: '', subject: '', durationLabel: '', uploadedAt: null };
      } else {
        const cleanedUrl = String(dv.url).trim();
        const isSafeUrl =
          cleanedUrl.startsWith('https://') ||
          cleanedUrl.startsWith('http://') ||
          cleanedUrl.startsWith('/uploads/');
        if (!isSafeUrl) {
          throw new AppError(
            'Demo video URL must start with https://, http://, or be an uploaded video.',
            400,
            'INVALID_VIDEO_URL'
          );
        }
        profile.demoVideo = {
          url: cleanedUrl,
          title: String(dv.title || '').trim().slice(0, 160),
          subject: String(dv.subject || '').trim().slice(0, 80),
          durationLabel: String(dv.durationLabel || '').trim().slice(0, 40),
          uploadedAt: dv.uploadedAt ? new Date(dv.uploadedAt) : new Date(),
        };
      }
    }

    if (req.body.lng && req.body.lat) {
      const pt = toGeoPoint(req.body.lng, req.body.lat);
      if (pt) profile.location = pt;
    } else if (req.body.city || req.body.state) {
      const coords = findCityCoords(profile.state, profile.city);
      if (coords) profile.location = toGeoPoint(coords[0], coords[1]);
    }

    const strength = calculateProfileStrength(profile);
    profile.profileCompletion = strength.score;
    await profile.save();

    if (req.body.fullName !== undefined && profile.fullName) {
      await User.findByIdAndUpdate(req.user._id, { fullName: profile.fullName });
    }

    return sendSuccess(res, {
      message: 'Profile updated successfully',
      data: { profile, strength },
    });
  })
);

router.post(
  '/resume-analysis',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');
    const analysis = analyzeTeacherResume(profile, req.body.rawText || '');
    profile.resumeAnalysis = analysis;
    await profile.save();
    return sendSuccess(res, { message: 'Resume analyzed', data: analysis });
  })
);

// Saved searches & Job Alerts
router.get(
  '/saved-searches',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id }).select('savedSearches');
    return sendSuccess(res, { data: profile?.savedSearches || [] });
  })
);

router.post(
  '/saved-searches',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    profile.savedSearches.push({ label: req.body.label || 'Saved Search', filters: req.body.filters || {} });
    await profile.save();
    return sendSuccess(res, { status: 201, message: 'Search saved', data: profile.savedSearches });
  })
);

router.delete(
  '/saved-searches/:id',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    profile.savedSearches = profile.savedSearches.filter((s) => String(s._id) !== req.params.id);
    await profile.save();
    return sendSuccess(res, { message: 'Saved search removed', data: profile.savedSearches });
  })
);

router.get(
  '/job-alerts',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id }).select('jobAlerts');
    return sendSuccess(res, { data: profile?.jobAlerts || [] });
  })
);

router.post(
  '/job-alerts',
  authenticate,
  requireActiveAccount,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    profile.jobAlerts.push({
      label: req.body.label || `${req.body.subject || 'Teaching'} Alert`,
      subject: req.body.subject || '',
      category: req.body.category || '',
      state: req.body.state || '',
      city: req.body.city || '',
      minSalary: Number(req.body.minSalary || 0),
      frequency: ['instant', 'daily', 'weekly'].includes(req.body.frequency) ? req.body.frequency : 'instant',
      isActive: true,
    });
    await profile.save();
    return sendSuccess(res, { status: 201, message: 'Job alert created', data: profile.jobAlerts });
  })
);

router.patch(
  '/job-alerts/:id',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');
    const alert = profile.jobAlerts.id(req.params.id);
    if (!alert) throw new AppError('Job alert not found', 404, 'NOT_FOUND');

    const updatable = ['label', 'subject', 'category', 'state', 'city', 'minSalary', 'frequency', 'isActive'];
    for (const f of updatable) {
      if (req.body[f] !== undefined) {
        if (f === 'frequency' && !['instant', 'daily', 'weekly'].includes(req.body[f])) {
          throw new AppError('Invalid alert frequency', 400, 'VALIDATION_ERROR');
        }
        alert[f] = f === 'minSalary' ? Number(req.body[f] || 0) : req.body[f];
      }
    }
    await profile.save();
    return sendSuccess(res, { message: 'Job alert updated', data: profile.jobAlerts });
  })
);

router.delete(
  '/job-alerts/:id',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    profile.jobAlerts = profile.jobAlerts.filter((a) => String(a._id) !== req.params.id);
    await profile.save();
    return sendSuccess(res, { message: 'Job alert deleted', data: profile.jobAlerts });
  })
);

// Teacher Verification Documents (ID, CTET, STET, B.Ed, etc.)
const VALID_DOC_TYPES = ['govt_id', 'ctet', 'stet', 'bed', 'deled', 'degree', 'experience_letter', 'other'];

router.post(
  '/verification-documents',
  authenticate,
  requireActiveAccount,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const { docType, title, documentId, url } = req.body;
    if (!VALID_DOC_TYPES.includes(docType)) {
      throw new AppError('Invalid document type', 400, 'VALIDATION_ERROR');
    }
    if (!title || !String(title).trim() || !url || !String(url).trim()) {
      throw new AppError('Document title and uploaded file URL are required', 400, 'VALIDATION_ERROR');
    }
    if (documentId) {
      const privDoc = await PrivateDocument.findOne({ _id: documentId, ownerUserId: req.user._id, isDeleted: false });
      if (!privDoc) {
        throw new AppError('Referenced private document not found or unauthorized', 403, 'FORBIDDEN');
      }
    }

    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');

    profile.verificationDocuments.push({
      docType,
      title: String(title).trim().slice(0, 140),
      documentId: documentId || undefined,
      url: String(url).trim(),
      status: 'pending',
      uploadedAt: new Date(),
    });
    if (profile.verificationStatus !== 'verified') {
      profile.verificationStatus = 'pending';
    }
    await profile.save();

    return sendSuccess(res, {
      status: 201,
      message: 'Verification document submitted for Admin review!',
      data: profile.verificationDocuments,
    });
  })
);

router.delete(
  '/verification-documents/:docSubId',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ userId: req.user._id });
    if (!profile) throw new AppError('Profile not found', 404, 'NOT_FOUND');
    const target = profile.verificationDocuments.id(req.params.docSubId);
    if (!target) throw new AppError('Document not found', 404, 'NOT_FOUND');
    if (target.status === 'verified') {
      throw new AppError('Cannot delete an already verified document', 400, 'ALREADY_VERIFIED');
    }
    target.deleteOne();
    await profile.save();
    return sendSuccess(res, { message: 'Document removed', data: profile.verificationDocuments });
  })
);

// Public teacher profile by slug (privacy-safe & respects publicProfile toggle)
router.get(
  '/slug/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const profile = await TeacherProfile.findOne({ slug: req.params.slug.toLowerCase() });
    if (!profile) throw new AppError('Teacher profile not found', 404, 'NOT_FOUND');

    const isOwner = req.user && String(req.user._id) === String(profile.userId);
    const isAdmin = req.user && req.user.role === ROLES.SUPER_ADMIN;
    if (profile.visibilitySettings?.publicProfile === false && !isOwner && !isAdmin) {
      throw new AppError('Teacher profile not found', 404, 'NOT_FOUND');
    }
    if (!isOwner) {
      profile.profileViews += 1;
      if (req.user) {
        let schoolName = '';
        let visitorName = '';
        if (req.user.role === ROLES.SCHOOL_ADMIN || req.user.role === ROLES.SCHOOL_RECRUITER) {
          let s = await School.findOne({ ownerUserId: req.user._id }).select('name principalName');
          if (!s) {
            const membership = await SchoolMember.findOne({ userId: req.user._id, status: 'active' }).populate(
              'schoolId',
              'name principalName'
            );
            s = membership?.schoolId || null;
          }
          schoolName = s?.name || '';
          visitorName = pickSafeDisplayName([s?.principalName, req.user.fullName, schoolName], 'School Recruiter');
        } else if (req.user.role === ROLES.TEACHER) {
          const viewerTp = await TeacherProfile.findOne({ userId: req.user._id }).select('fullName');
          visitorName = pickSafeDisplayName([req.user.fullName, viewerTp?.fullName], 'Educator');
        } else {
          visitorName = pickSafeDisplayName([req.user.fullName], 'Visitor');
        }
        profile.recentVisitors = (profile.recentVisitors || []).filter(
          (v) => String(v.visitorId || '') !== String(req.user._id)
        );
        profile.recentVisitors.unshift({
          visitorId: req.user._id,
          visitorName,
          visitorRole: req.user.role,
          schoolName,
          visitedAt: new Date(),
        });
        profile.recentVisitors = profile.recentVisitors.slice(0, 20);
      }
      await profile.save();
    }

    const posts = await Post.find({ authorUserId: profile.userId, isDeleted: false })
      .populate('teacherProfileId', 'fullName slug profilePicture headline isCredentialsVerified')
      .populate('jobId', 'title slug position subject vacancies salaryMin salaryMax salaryPeriod deadline status city state')
      .sort({ createdAt: -1 })
      .limit(10);

    return sendSuccess(res, {
      data: {
        profile: profile.toPublicJSON(null),
        posts,
      },
    });
  })
);

module.exports = router;
