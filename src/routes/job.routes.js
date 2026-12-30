const mongoose = require('mongoose');
const router = require('express').Router();
const env = require('../config/env');
const { Job, JobTemplate, School, Post, SavedJob, Follow, TeacherProfile, JobApplication, User, Report } = require('../models');
const { ensureReferenceData } = require('../services/referenceData.service');
const { authenticate, optionalAuth, requireActiveAccount } = require('../middlewares/auth.middleware');
const { authorizeSchoolAccess } = require('../middlewares/rbac.middleware');
const { validate } = require('../middlewares/validate.middleware');
const { createJobSchema } = require('../validators');
const { discoverJobs, escapeRegex } = require('../services/location.service');
const { checkDuplicateJob, buildJobFingerprint, evaluateJobScamRisk } = require('../services/spam.service');
const { calculateMatchScore, getRecommendedJobsForTeacher } = require('../services/matching.service');
const { createNotification } = require('../services/notification.service');
const { cacheResponse } = require('../middlewares/cache.middleware');
const cache = require('../utils/cache');
const { generateUniqueSlug } = require('../utils/slugify');
const { toGeoPoint } = require('../utils/geo');
const { findCityCoords } = require('../constants/indiaMasterData');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

function toMonthly(val, period = 'monthly') {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return period === 'annual' ? Math.round(n / 12) : Math.round(n);
}

const ALERT_SUBJECT_ALIAS = {
  math: 'mathematics',
  maths: 'mathematics',
  phy: 'physics',
  chem: 'chemistry',
  bio: 'biology',
  eng: 'english',
  sci: 'science',
  cs: 'computer science',
  sst: 'social science',
  eco: 'economics',
  acc: 'accountancy',
};

function matchesJobAlert(alert, job) {
  if (!alert || alert.isActive === false) return false;
  const norm = (s = '') => String(s).toLowerCase().trim();
  const canon = (s = '') => ALERT_SUBJECT_ALIAS[norm(s)] || norm(s);

  if (alert.subject) {
    const sub = norm(alert.subject);
    const subCanon = canon(alert.subject);
    const jobSub = norm(job.subject);
    const jobSubCanon = canon(job.subject);
    const jobTitle = norm(job.title);
    const matched =
      jobSub.includes(sub) ||
      jobSubCanon.includes(subCanon) ||
      subCanon.includes(jobSubCanon) ||
      jobTitle.includes(sub) ||
      jobTitle.includes(subCanon);
    if (!matched) return false;
  }
  if (alert.category) {
    const cat = norm(alert.category);
    if (!norm(job.position).includes(cat)) return false;
  }
  if (alert.state && norm(alert.state) !== 'all india') {
    if (norm(job.state) !== norm(alert.state)) return false;
  }
  if (alert.city) {
    if (!norm(job.city).includes(norm(alert.city))) return false;
  }
  const minSal = Number(alert.minSalary || 0);
  if (minSal > 0) {
    const jobSal = toMonthly(job.salaryMax || job.salaryMin || 0, job.salaryPeriod);
    if (jobSal > 0 && jobSal < minSal) return false;
    if (jobSal === 0) return false;
  }
  return true;
}

function slugifySegment(s = '') {
  return String(s || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function invalidateJobCaches() {
  cache.delByPrefix('jobs:');
  cache.delByPrefix('master-data:stats');
}

async function syncSchoolVacancyCount(schoolId) {
  invalidateJobCaches();
  const [active, total] = await Promise.all([
    Job.countDocuments({ schoolId, isDeleted: false, status: 'open', deadline: { $gte: new Date() } }),
    Job.countDocuments({ schoolId, isDeleted: false }),
  ]);
  await School.findByIdAndUpdate(schoolId, {
    activeVacanciesCount: active,
    totalJobsPosted: total,
  });
}

// List / discover jobs with all filters & geospatial distance
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const result = await discoverJobs({
      filters: {
        q: req.query.q,
        position: req.query.position,
        subject: req.query.subject,
        classLevel: req.query.classLevel,
        verified: req.query.verified,
        qualification: req.query.qualification,
        jobType: req.query.jobType,
        board: req.query.board,
        schoolCategory: req.query.schoolCategory,
        state: req.query.state,
        district: req.query.district,
        city: req.query.city,
        minSalary: req.query.minSalary,
        maxSalary: req.query.maxSalary,
        maxExperience: req.query.maxExperience,
        postedWithinDays: req.query.postedWithinDays,
      },
      lat: req.query.lat,
      lng: req.query.lng,
      radiusKm: req.query.radiusKm,
      sort: req.query.sort || 'relevance',
      page: Math.max(1, parseInt(req.query.page, 10) || 1),
      limit: Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12)),
    });

    if (req.user && result.items.length > 0) {
      const ids = result.items.map((j) => j._id);
      const [saved, applied, teacher] = await Promise.all([
        SavedJob.find({ userId: req.user._id, jobId: { $in: ids } }).select('jobId'),
        JobApplication.find({ userId: req.user._id, jobId: { $in: ids } }).select('jobId status'),
        TeacherProfile.findOne({ userId: req.user._id }),
      ]);
      const savedSet = new Set(saved.map((s) => String(s.jobId)));
      const appMap = new Map(applied.map((a) => [String(a.jobId), a.status]));
      result.items = result.items.map((j) => {
        const match = teacher ? calculateMatchScore(teacher, j) : null;
        return {
          ...j,
          isSaved: savedSet.has(String(j._id)),
          applicationStatus: appMap.get(String(j._id)) || null,
          matchScore: match ? match.score : null,
          matchReasons: match ? match.reasons : [],
          matchMissingSkills: match ? match.missingSkills : [],
        };
      });
    }

    return sendSuccess(res, { data: result.items, meta: result.meta });
  })
);

router.get(
  '/trending',
  cacheResponse({ prefix: 'jobs:trending', ttlSeconds: 60 }),
  asyncHandler(async (req, res) => {
    const rawItems = await Job.find({ isDeleted: false, status: 'open', deadline: { $gte: new Date() } })
      .populate({
        path: 'schoolId',
        match: { isDeleted: false, isSuspended: false },
        select: 'name slug logo isVerified board city state schoolCategory',
      })
      .sort({ isFeatured: -1, applicationsCount: -1, viewsCount: -1 })
      .limit(16);
    const items = rawItems.filter((j) => j.schoolId).slice(0, 8);
    return sendSuccess(res, { data: items });
  })
);

router.get(
  '/recommended',
  authenticate,
  asyncHandler(async (req, res) => {
    const teacher = await TeacherProfile.findOne({ userId: req.user._id });
    const items = await getRecommendedJobsForTeacher(teacher, 10);
    return sendSuccess(res, { data: items });
  })
);

router.get(
  '/saved',
  authenticate,
  asyncHandler(async (req, res) => {
    const saved = await SavedJob.find({ userId: req.user._id })
      .populate({
        path: 'jobId',
        populate: { path: 'schoolId', select: 'name slug logo isVerified board city state' },
      })
      .sort({ createdAt: -1 });
    const active = saved.filter((s) => s.jobId && !s.jobId.isDeleted);
    const jobIds = active.map((s) => s.jobId._id);
    const [teacher, applied] = await Promise.all([
      TeacherProfile.findOne({ userId: req.user._id }),
      jobIds.length > 0
        ? JobApplication.find({ userId: req.user._id, jobId: { $in: jobIds } }).select('jobId status')
        : [],
    ]);
    const appMap = new Map(applied.map((a) => [String(a.jobId), a.status]));
    const enriched = active.map((s) => {
      const obj = s.toObject();
      const jobObj = obj.jobId;
      const match = teacher ? calculateMatchScore(teacher, jobObj) : null;
      obj.jobId = {
        ...jobObj,
        isSaved: true,
        applicationStatus: appMap.get(String(jobObj._id)) || null,
        matchScore: match ? match.score : null,
        matchReasons: match ? match.reasons : [],
        matchMissingSkills: match ? match.missingSkills : [],
      };
      return obj;
    });
    return sendSuccess(res, { data: enriched });
  })
);

// Real-data salary insights aggregated strictly from active/historical DB vacancies
router.get(
  '/salary-insights',
  cacheResponse({ prefix: 'jobs:insights', ttlSeconds: 120, allowAuthenticated: true }),
  asyncHandler(async (req, res) => {
    const { subject = '', state = '', board = '', position = '' } = req.query;
    const filter = {
      isDeleted: false,
      $or: [{ salaryMin: { $gt: 0 } }, { salaryMax: { $gt: 0 } }],
    };
    if (subject && String(subject).trim()) {
      filter.subject = new RegExp(escapeRegex(String(subject).trim()), 'i');
    }
    if (board && String(board).trim()) {
      filter.board = new RegExp(escapeRegex(String(board).trim()), 'i');
    }
    if (position && String(position).trim()) {
      filter.position = new RegExp(escapeRegex(String(position).trim()), 'i');
    }
    if (state && String(state).trim() && String(state).trim().toLowerCase() !== 'all india') {
      filter.state = new RegExp(`^${escapeRegex(String(state).trim())}$`, 'i');
    }

    const jobs = await Job.find(filter)
      .select('salaryMin salaryMax salaryPeriod board position subject state')
      .limit(2000)
      .lean();

    const rows = jobs
      .map((j) => {
        const mn = toMonthly(j.salaryMin, j.salaryPeriod);
        const mx = toMonthly(j.salaryMax, j.salaryPeriod);
        const minVal = mn > 0 ? mn : mx;
        const maxVal = mx > 0 ? mx : mn;
        if (!minVal && !maxVal) return null;
        return {
          minVal,
          maxVal: Math.max(minVal, maxVal),
          midVal: (minVal + Math.max(minVal, maxVal)) / 2,
          board: j.board || 'Unspecified',
          position: j.position || 'Unspecified',
        };
      })
      .filter(Boolean);

    if (rows.length === 0) {
      return sendSuccess(res, {
        data: {
          sampleSize: 0,
          filters: { subject, state, board, position },
          minMonthly: null,
          maxMonthly: null,
          avgMinMonthly: null,
          avgMaxMonthly: null,
          medianMonthly: null,
          byBoard: [],
          byPosition: [],
        },
      });
    }

    const mids = rows.map((r) => r.midVal).sort((a, b) => a - b);
    const midIdx = Math.floor(mids.length / 2);
    const medianMonthly = Math.round(
      mids.length % 2 === 1 ? mids[midIdx] : (mids[midIdx - 1] + mids[midIdx]) / 2
    );
    const minMonthly = Math.min(...rows.map((r) => r.minVal));
    const maxMonthly = Math.max(...rows.map((r) => r.maxVal));
    const avgMinMonthly = Math.round(rows.reduce((s, r) => s + r.minVal, 0) / rows.length);
    const avgMaxMonthly = Math.round(rows.reduce((s, r) => s + r.maxVal, 0) / rows.length);

    const groupBy = (key) => {
      const map = new Map();
      for (const r of rows) {
        const label = r[key];
        const entry = map.get(label) || { label, count: 0, sumMin: 0, sumMax: 0 };
        entry.count += 1;
        entry.sumMin += r.minVal;
        entry.sumMax += r.maxVal;
        map.set(label, entry);
      }
      return Array.from(map.values())
        .map((e) => ({
          label: e.label,
          count: e.count,
          avgMin: Math.round(e.sumMin / e.count),
          avgMax: Math.round(e.sumMax / e.count),
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);
    };

    return sendSuccess(res, {
      data: {
        sampleSize: rows.length,
        filters: { subject, state, board, position },
        minMonthly,
        maxMonthly,
        avgMinMonthly,
        avgMaxMonthly,
        medianMonthly,
        byBoard: groupBy('board'),
        byPosition: groupBy('position'),
      },
    });
  })
);

// Live SEO directory & quick searches aggregated strictly from real open vacancies
router.get(
  '/seo-directory',
  cacheResponse({ prefix: 'jobs:seo', ttlSeconds: 180, allowAuthenticated: true }),
  asyncHandler(async (req, res) => {
    const activeMatch = { isDeleted: false, status: 'open', deadline: { $gte: new Date() } };
    const [cityRows, subjectRows, comboRows, quickRows] = await Promise.all([
      Job.aggregate([
        { $match: activeMatch },
        { $group: { _id: '$city', count: { $sum: 1 } } },
        { $match: { _id: { $nin: [null, ''] } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 30 },
      ]),
      Job.aggregate([
        { $match: activeMatch },
        { $group: { _id: '$subject', count: { $sum: 1 } } },
        { $match: { _id: { $nin: [null, ''] } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 30 },
      ]),
      Job.aggregate([
        { $match: activeMatch },
        { $group: { _id: { subject: '$subject', city: '$city' }, count: { $sum: 1 } } },
        { $match: { '_id.subject': { $nin: [null, ''] }, '_id.city': { $nin: [null, ''] } } },
        { $sort: { count: -1 } },
        { $limit: 40 },
      ]),
      Job.aggregate([
        { $match: activeMatch },
        { $group: { _id: { board: '$board', subject: '$subject' }, count: { $sum: 1 } } },
        { $match: { '_id.subject': { $nin: [null, ''] } } },
        { $sort: { count: -1 } },
        { $limit: 6 },
      ]),
    ]);

    return sendSuccess(res, {
      data: {
        cities: cityRows.map((c) => ({ name: c._id, slug: slugifySegment(c._id), count: c.count })),
        subjects: subjectRows.map((s) => ({ name: s._id, slug: slugifySegment(s._id), count: s.count })),
        combinations: comboRows.map((x) => ({
          subject: x._id.subject,
          subjectSlug: slugifySegment(x._id.subject),
          city: x._id.city,
          citySlug: slugifySegment(x._id.city),
          count: x.count,
        })),
        quickSearches: quickRows.map((q) => {
          const board = q._id.board || '';
          const subject = q._id.subject || '';
          return {
            label: board ? `${board} ${subject}` : subject,
            count: q.count,
            params: {
              ...(board ? { board } : {}),
              ...(subject ? { subject } : {}),
            },
          };
        }),
      },
    });
  })
);

router.get(
  '/templates',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    let builtIn = await JobTemplate.find({ isBuiltIn: true, isActive: true }).sort({ sortOrder: 1 }).lean();
    if (builtIn.length === 0) {
      await ensureReferenceData();
      builtIn = await JobTemplate.find({ isBuiltIn: true, isActive: true }).sort({ sortOrder: 1 }).lean();
    }
    const school = await School.findById(req.school._id).select('jobTemplates');
    return sendSuccess(res, {
      data: {
        builtIn,
        custom: school?.jobTemplates || [],
      },
    });
  })
);

router.post(
  '/templates',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) throw new AppError('Template name is required', 400, 'VALIDATION_ERROR');
    const school = await School.findById(req.school._id);
    if ((school.jobTemplates || []).length >= 30) {
      throw new AppError('Maximum 30 custom job templates allowed per school.', 400, 'TEMPLATE_LIMIT');
    }
    school.jobTemplates.push({
      name: name.slice(0, 120),
      position: req.body.position || 'TGT Teacher',
      subject: req.body.subject || '',
      requiredQualification: req.body.requiredQualification || '',
      experienceMin: Number(req.body.experienceMin || 0),
      experienceMax: Number(req.body.experienceMax || 5),
      salaryMin: Number(req.body.salaryMin || 0),
      salaryMax: Number(req.body.salaryMax || 0),
      salaryPeriod: req.body.salaryPeriod === 'annual' ? 'annual' : 'monthly',
      jobType: req.body.jobType || 'Full Time',
      description: String(req.body.description || '').slice(0, 5000),
      requiredSkills: Array.isArray(req.body.requiredSkills) ? req.body.requiredSkills.slice(0, 20) : [],
      interviewProcess: req.body.interviewProcess || '',
      screeningQuestions: Array.isArray(req.body.screeningQuestions)
        ? req.body.screeningQuestions
            .filter((q) => q?.question && String(q.question).trim())
            .slice(0, 8)
            .map((q) => ({
              question: String(q.question).trim().slice(0, 300),
              type: ['text', 'yes_no', 'number'].includes(q.type) ? q.type : 'text',
              required: q.required !== false,
            }))
        : [],
    });
    await school.save();
    return sendSuccess(res, { status: 201, message: 'Job template saved', data: school.jobTemplates });
  })
);

router.delete(
  '/templates/:templateId',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const school = await School.findById(req.school._id);
    school.jobTemplates = (school.jobTemplates || []).filter(
      (tpl) => String(tpl._id) !== req.params.templateId
    );
    await school.save();
    return sendSuccess(res, { message: 'Template deleted', data: school.jobTemplates });
  })
);

router.get(
  '/my-school',
  authenticate,
  authorizeSchoolAccess(),
  asyncHandler(async (req, res) => {
    const jobs = await Job.find({ schoolId: req.school._id, isDeleted: false }).sort({ createdAt: -1 });
    return sendSuccess(res, { data: jobs });
  })
);

router.post(
  '/',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  validate(createJobSchema),
  asyncHandler(async (req, res) => {
    const school = req.school;
    const data = req.body;

    // Duplicate job detection
    const dup = await checkDuplicateJob({
      schoolId: school._id,
      title: data.title,
      subject: data.subject,
      city: school.city,
    });
    if (dup.isDuplicate) {
      throw new AppError(
        `An active vacancy with the same title and subject already exists ("${dup.existing.title}"). Edit or duplicate it intentionally.`,
        409,
        'DUPLICATE_JOB'
      );
    }

    // Automated scam job risk scoring
    const scam = evaluateJobScamRisk(data);
    const heldForReview = scam.riskScore >= 70;

    const fallbackCoords = findCityCoords(school.state, school.city);
    const jobLocation =
      Array.isArray(school.location?.coordinates) && school.location.coordinates.length === 2
        ? school.location
        : fallbackCoords
          ? toGeoPoint(fallbackCoords[0], fallbackCoords[1])
          : undefined;

    const slug = await generateUniqueSlug(Job, `${school.name}-${data.title}`);
    const job = await Job.create({
      ...data,
      schoolId: school._id,
      postedBy: req.user._id,
      slug,
      board: school.board,
      schoolCategory: school.schoolCategory,
      state: school.state,
      district: school.district,
      city: school.city,
      addressLabel: `${school.city}, ${school.state}`,
      location: jobLocation,
      deadline: new Date(data.deadline),
      status: heldForReview ? 'paused' : 'open',
      scamRiskScore: scam.riskScore,
      scamRiskLevel: scam.riskLevel,
      scamFlags: scam.flags,
      isFlagged: scam.riskScore >= 35,
      fingerprintHash: dup.fingerprintHash,
    });

    await syncSchoolVacancyCount(school._id);

    if (heldForReview) {
      await Report.create({
        reporterUserId: req.user._id,
        targetType: 'job',
        targetId: job._id,
        reason: 'fraud_fake_job',
        description: `Auto-flagged by Scam Detector (Risk ${scam.riskScore}/100): ${scam.flags.join('; ')}`,
        status: 'pending',
      });
      return sendSuccess(res, {
        status: 201,
        message: 'Vacancy saved but paused for safety review due to flagged keywords.',
        data: job,
      });
    }

    // Optionally publish as a hiring post in the social feed
    if (data.publishAsPost !== false) {
      await Post.create({
        authorUserId: req.user._id,
        authorType: 'school',
        schoolId: school._id,
        postType: 'hiring',
        title: `${school.name} is Hiring: ${job.title}`,
        content: `Position: ${job.position} (${job.subject})\nVacancies: ${job.vacancies}\nQualification: ${job.requiredQualification}\nExperience: ${job.experienceMin}–${job.experienceMax} Years\nSalary: ₹${job.salaryMin.toLocaleString('en-IN')}–₹${job.salaryMax.toLocaleString('en-IN')}/${job.salaryPeriod}\nLocation: ${job.city}, ${job.state}\nLast Date: ${new Date(job.deadline).toLocaleDateString('en-IN')}\n\nApplications Open!`,
        subjects: [job.subject],
        tags: ['hiring', job.subject.toLowerCase(), school.city.toLowerCase()],
        jobId: job._id,
        state: school.state,
        district: school.district,
        city: school.city,
        location: jobLocation,
        isAuthorVerified: school.isVerified,
      });
    }

    // Notify school followers about new hiring post
    const followers = await Follow.find({ targetType: 'school', targetSchoolId: school._id }).select('followerUserId').limit(200);
    await Promise.allSettled(
      followers.map((f) =>
        createNotification({
          userId: f.followerUserId,
          type: 'followed_school_hiring',
          title: `${school.name} is hiring!`,
          message: `New vacancy: ${job.title} (${job.vacancies} positions) in ${job.city}, ${job.state}.`,
          link: `/jobs/${job.slug}`,
          actorUserId: req.user._id,
          entityType: 'job',
          entityId: job._id,
        })
      )
    );

    // Live Job Alert Matcher: notify educators whose active job alerts match this vacancy
    const alertCandidates = await TeacherProfile.find({ 'jobAlerts.isActive': true })
      .select('userId fullName jobAlerts')
      .limit(500)
      .lean();
    const matchedAlerts = [];
    const seenAlertUsers = new Set();
    for (const tp of alertCandidates) {
      const uid = String(tp.userId);
      if (uid === String(req.user._id) || seenAlertUsers.has(uid)) continue;
      const matchingAlert = (tp.jobAlerts || []).find((a) => matchesJobAlert(a, job));
      if (matchingAlert) {
        seenAlertUsers.add(uid);
        matchedAlerts.push({ userId: uid, fullName: tp.fullName, alert: matchingAlert });
      }
    }
    if (matchedAlerts.length > 0) {
      const users = await User.find({ _id: { $in: matchedAlerts.map((m) => m.userId) } })
        .select('accountStatus notificationPreferences dpdpConsent')
        .lean();
      const userMap = new Map(users.map((u) => [String(u._id), u]));
      await Promise.allSettled(
        matchedAlerts
          .filter((m) => {
            const u = userMap.get(m.userId);
            if (!u || u.accountStatus === 'deleted') return false;
            if (u.notificationPreferences?.jobAlerts === false) return false;
            if (u.dpdpConsent?.purposeConsents?.jobAlerts === false) return false;
            return true;
          })
          .map((m) =>
            createNotification({
              userId: m.userId,
              type: 'job_match',
              title: `Job Alert Match: ${job.title}`,
              message: `${school.name} posted a matching vacancy in ${job.city}, ${job.state} (${m.alert.label}).`,
              link: `/jobs/${job.slug}`,
              actorUserId: req.user._id,
              entityType: 'job',
              entityId: job._id,
              metadata: { alertId: m.alert._id, alertLabel: m.alert.label },
              emailTemplate: m.alert.frequency === 'instant' ? 'jobRecommendation' : null,
              emailData:
                m.alert.frequency === 'instant'
                  ? {
                      teacherName: m.fullName || 'Educator',
                      jobTitle: job.title,
                      schoolName: school.name,
                      location: `${job.city}, ${job.state}`,
                      jobUrl: `${env.emailBaseUrl}/jobs/${job.slug}`,
                    }
                  : null,
            })
          )
      );
    }

    return sendSuccess(res, { status: 201, message: 'Hiring vacancy published!', data: job });
  })
);

router.put(
  '/:id',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const job = await Job.findOne({ _id: req.params.id, schoolId: req.school._id, isDeleted: false });
    if (!job) throw new AppError('Job not found', 404, 'NOT_FOUND');

    const allowed = [
      'title', 'position', 'subject', 'vacancies', 'filledVacancies', 'requiredQualification',
      'experienceMin', 'experienceMax', 'preferredGender', 'genderJustification',
      'salaryMin', 'salaryMax', 'salaryPeriod', 'jobType', 'classesToTeach', 'description',
      'requiredSkills', 'screeningQuestions', 'interviewProcess', 'contactEmail', 'contactPhone', 'deadline',
      'allowReapplication', 'status',
    ];
    for (const f of allowed) {
      if (req.body[f] !== undefined) {
        job[f] = f === 'deadline' ? new Date(req.body[f]) : req.body[f];
      }
    }
    job.fingerprintHash = buildJobFingerprint({
      schoolId: req.school._id,
      title: job.title,
      subject: job.subject,
      city: job.city,
    });
    await job.save();
    await syncSchoolVacancyCount(req.school._id);

    return sendSuccess(res, { message: 'Vacancy updated', data: job });
  })
);

router.patch(
  '/:id/status',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const { status } = req.body;
    if (!['open', 'paused', 'closed'].includes(status)) {
      throw new AppError('Invalid job status', 400, 'INVALID_STATUS');
    }
    const job = await Job.findOneAndUpdate(
      { _id: req.params.id, schoolId: req.school._id, isDeleted: false },
      { $set: { status } },
      { new: true }
    );
    if (!job) throw new AppError('Job not found', 404, 'NOT_FOUND');
    await syncSchoolVacancyCount(req.school._id);
    return sendSuccess(res, { message: `Vacancy marked as ${status}`, data: job });
  })
);

router.post(
  '/:id/duplicate',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const original = await Job.findOne({ _id: req.params.id, schoolId: req.school._id, isDeleted: false });
    if (!original) throw new AppError('Job not found', 404, 'NOT_FOUND');

    const title = `${original.title} (Copy)`;
    const slug = await generateUniqueSlug(Job, `${req.school.name}-${title}`);
    const copy = await Job.create({
      ...original.toObject(),
      _id: undefined,
      title,
      slug,
      status: 'open',
      applicationsCount: 0,
      viewsCount: 0,
      filledVacancies: 0,
      screeningQuestions: (original.screeningQuestions || []).map((q) => ({
        question: q.question,
        type: q.type,
        required: q.required,
      })),
      deadline: new Date(Date.now() + 30 * 86400000),
      fingerprintHash: buildJobFingerprint({
        schoolId: req.school._id,
        title,
        subject: original.subject,
        city: original.city,
      }),
      createdAt: undefined,
      updatedAt: undefined,
    });
    await syncSchoolVacancyCount(req.school._id);
    return sendSuccess(res, { status: 201, message: 'Vacancy duplicated', data: copy });
  })
);

router.delete(
  '/:id',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageJobs'),
  asyncHandler(async (req, res) => {
    const job = await Job.findOneAndUpdate(
      { _id: req.params.id, schoolId: req.school._id },
      { $set: { isDeleted: true, status: 'closed' } },
      { new: true }
    );
    if (!job) throw new AppError('Job not found', 404, 'NOT_FOUND');
    await syncSchoolVacancyCount(req.school._id);
    return sendSuccess(res, { message: 'Vacancy deleted' });
  })
);

router.post(
  '/:id/save',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await SavedJob.findOne({ userId: req.user._id, jobId: req.params.id });
    if (existing) {
      await existing.deleteOne();
      return sendSuccess(res, { message: 'Removed from saved jobs', data: { saved: false } });
    }
    await SavedJob.create({ userId: req.user._id, jobId: req.params.id });
    return sendSuccess(res, { status: 201, message: 'Job saved', data: { saved: true } });
  })
);

router.get(
  '/slug/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const rawSlug = String(req.params.slug || '').trim();
    const populateSelect =
      'name slug logo coverImage board schoolCategory isVerified followersCount city state address website totalTeachers activeVacanciesCount';
    let job = await Job.findOne({ slug: rawSlug.toLowerCase(), isDeleted: false }).populate(
      'schoolId',
      populateSelect
    );
    if (!job && mongoose.isValidObjectId(rawSlug)) {
      job = await Job.findOne({ _id: rawSlug, isDeleted: false }).populate(
        'schoolId',
        populateSelect
      );
    }
    if (!job) throw new AppError('Vacancy not found', 404, 'NOT_FOUND');

    job.viewsCount += 1;
    await job.save();

    const similarJobs = await Job.find({
      _id: { $ne: job._id },
      isDeleted: false,
      status: 'open',
      $or: [{ subject: job.subject }, { position: job.position }, { state: job.state }],
    })
      .populate('schoolId', 'name slug logo isVerified city state')
      .limit(4);

    let isSaved = false;
    let application = null;
    let match = null;
    if (req.user) {
      const [sDoc, aDoc, teacher] = await Promise.all([
        SavedJob.exists({ userId: req.user._id, jobId: job._id }),
        JobApplication.findOne({ userId: req.user._id, jobId: job._id }).sort({ attemptNumber: -1 }),
        TeacherProfile.findOne({ userId: req.user._id }),
      ]);
      isSaved = Boolean(sDoc);
      application = aDoc;
      if (teacher) match = calculateMatchScore(teacher, job);
    }

    return sendSuccess(res, {
      data: { job, similarJobs, isSaved, application, match },
    });
  })
);

module.exports = router;
