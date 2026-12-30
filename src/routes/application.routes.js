const router = require('express').Router();
const env = require('../config/env');
const { Job, JobApplication, JobInvite, TeacherProfile, School, SchoolMember } = require('../models');
const { authenticate, requireActiveAccount } = require('../middlewares/auth.middleware');
const { authorizeRoles, authorizeSchoolAccess } = require('../middlewares/rbac.middleware');
const { validate } = require('../middlewares/validate.middleware');
const { applyJobSchema } = require('../validators');
const { ROLES } = require('../constants/roles');
const { APPLICATION_STATUS, ALL_APPLICATION_STATUSES, APPLICATION_TRANSITIONS, STATUS_LABELS } = require('../constants/applicationStatus');
const { calculateMatchScore } = require('../services/matching.service');
const { createNotification } = require('../services/notification.service');
const { rowsToCsvBuffer, rowsToXlsxBuffer } = require('../utils/csvExport');
const { getRoundLabel, buildInterviewIcs, renderOfferLetterHtml } = require('../utils/calendarInvite');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

async function canAccessApplicationDocs(user, app) {
  if (!user || !app) return false;
  if (user.role === ROLES.SUPER_ADMIN) return true;
  if (String(app.userId) === String(user._id)) return true;
  if (user.role === ROLES.SCHOOL_ADMIN || user.role === ROLES.SCHOOL_RECRUITER) {
    const schoolId = app.schoolId?._id || app.schoolId;
    const isOwner = await School.exists({ _id: schoolId, ownerUserId: user._id });
    if (isOwner) return true;
    const isMember = await SchoolMember.exists({ schoolId, userId: user._id, status: 'active' });
    if (isMember) return true;
  }
  return false;
}

// Teacher applies for a vacancy
router.post(
  '/jobs/:jobId/apply',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  requireActiveAccount,
  validate(applyJobSchema),
  asyncHandler(async (req, res) => {
    const job = await Job.findOne({ _id: req.params.jobId, isDeleted: false }).populate('schoolId');
    if (!job) throw new AppError('Job vacancy not found', 404, 'NOT_FOUND');
    if (job.status !== 'open' || new Date(job.deadline) < new Date()) {
      throw new AppError('This vacancy is no longer accepting applications', 400, 'VACANCY_CLOSED');
    }

    const teacher = await TeacherProfile.findOne({ userId: req.user._id });
    if (!teacher) throw new AppError('Teacher profile not found', 404, 'PROFILE_NOT_FOUND');

    const prevApp = await JobApplication.findOne({ jobId: job._id, userId: req.user._id }).sort({
      attemptNumber: -1,
    });
    if (prevApp && !job.allowReapplication && prevApp.status !== APPLICATION_STATUS.WITHDRAWN) {
      throw new AppError('You have already applied for this vacancy', 409, 'DUPLICATE_APPLICATION');
    }

    const match = calculateMatchScore(teacher, job);
    const attemptNumber = prevApp ? prevApp.attemptNumber + 1 : 1;

    // Validate & normalize screening answers against job.screeningQuestions
    const rawAnswers = Array.isArray(req.body.screeningAnswers) ? req.body.screeningAnswers : [];
    const answerMap = new Map(
      rawAnswers.map((a) => [String(a.question || '').trim().toLowerCase(), String(a.answer ?? '').trim()])
    );
    const screeningAnswers = [];
    for (const sq of job.screeningQuestions || []) {
      const qText = String(sq.question || '').trim();
      const val = answerMap.get(qText.toLowerCase()) || '';
      if (sq.required && !val) {
        throw new AppError(
          `Please answer the required screening question: "${qText}"`,
          400,
          'SCREENING_REQUIRED'
        );
      }
      if (qText) screeningAnswers.push({ question: qText, answer: val.slice(0, 1000) });
    }

    const application = await JobApplication.create({
      jobId: job._id,
      schoolId: job.schoolId._id,
      teacherProfileId: teacher._id,
      userId: req.user._id,
      resumeUrl: req.body.resumeUrl || teacher.resume?.url || '',
      resumeFileName: req.body.resumeFileName || teacher.resume?.fileName || '',
      coverLetter: req.body.coverLetter || '',
      experienceSummary: req.body.experienceSummary || `${teacher.totalExperienceYears} years teaching experience`,
      qualificationSummary:
        req.body.qualificationSummary ||
        `${teacher.highestQualification} ${teacher.teachingQualification ? '+ ' + teacher.teachingQualification : ''}`.trim(),
      expectedSalary: req.body.expectedSalary || teacher.preferredSalaryMin || 0,
      screeningAnswers,
      additionalDocuments: req.body.additionalDocuments || [],
      status: APPLICATION_STATUS.APPLIED,
      statusHistory: [
        { status: APPLICATION_STATUS.APPLIED, note: 'Application submitted', updatedBy: req.user._id },
      ],
      matchScore: match.score,
      matchReasons: match.reasons,
      attemptNumber,
    });

    await Job.findByIdAndUpdate(job._id, { $inc: { applicationsCount: 1 } });

    // Auto-accept any pending invitation from this school for this job
    await JobInvite.updateOne(
      { jobId: job._id, teacherUserId: req.user._id, status: 'pending' },
      { $set: { status: 'accepted', respondedAt: new Date() } }
    );

    // Notify school owner & active recruiters
    const recruiters = await SchoolMember.find({
      schoolId: job.schoolId._id,
      status: 'active',
    }).select('userId');
    const notifyIds = [...new Set([String(job.schoolId.ownerUserId), ...recruiters.map((r) => String(r.userId))].filter(Boolean))];
    await Promise.allSettled(
      notifyIds.map((uid) =>
        createNotification({
          userId: uid,
          type: 'new_application',
          title: `New application for ${job.title}`,
          message: `${teacher.fullName} applied (${match.score}% match).`,
          link: `/school/dashboard/applicants?jobId=${job._id}`,
          actorUserId: req.user._id,
          entityType: 'application',
          entityId: application._id,
          emailTemplate: 'newApplicationReceived',
          emailData: {
            schoolName: job.schoolId.name,
            jobTitle: job.title,
            teacherName: teacher.fullName,
            matchScore: match.score,
            atsUrl: `${env.emailBaseUrl}/school/dashboard/applicants?jobId=${job._id}`,
          },
        })
      )
    );

    return sendSuccess(res, {
      status: 201,
      message: 'Application submitted successfully!',
      data: application,
    });
  })
);

// Teacher's own applications
router.get(
  '/my-applications',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const filter = { userId: req.user._id };
    if (req.query.status && ALL_APPLICATION_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const items = await JobApplication.find(filter)
      .populate('jobId', 'title slug position subject city state salaryMin salaryMax deadline status')
      .populate('schoolId', 'name slug logo isVerified city state ownerUserId')
      .sort({ updatedAt: -1 });
    return sendSuccess(res, { data: items });
  })
);

// Invite to Apply routes (registered BEFORE /:id/* routes)
router.post(
  '/invites',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const { teacherProfileId, jobId, message = '' } = req.body;
    if (!teacherProfileId || !jobId) {
      throw new AppError('Teacher profile and open vacancy are required', 400, 'VALIDATION_ERROR');
    }

    const [job, teacher] = await Promise.all([
      Job.findOne({ _id: jobId, schoolId: req.school._id, isDeleted: false }),
      TeacherProfile.findById(teacherProfileId),
    ]);
    if (!job) throw new AppError('Vacancy not found for your school', 404, 'NOT_FOUND');
    if (job.status !== 'open') throw new AppError('Can only invite teachers to open vacancies', 400, 'VACANCY_CLOSED');
    if (!teacher) throw new AppError('Teacher profile not found', 404, 'NOT_FOUND');

    const alreadyApplied = await JobApplication.exists({ jobId: job._id, userId: teacher.userId });
    if (alreadyApplied) {
      throw new AppError('This teacher has already applied to this vacancy', 409, 'ALREADY_APPLIED');
    }

    const existingInvite = await JobInvite.findOne({ jobId: job._id, teacherUserId: teacher.userId });
    if (existingInvite) {
      throw new AppError('An invitation has already been sent for this vacancy', 409, 'DUPLICATE_INVITE');
    }

    const invite = await JobInvite.create({
      schoolId: req.school._id,
      jobId: job._id,
      teacherProfileId: teacher._id,
      teacherUserId: teacher.userId,
      invitedByUserId: req.user._id,
      message: String(message || '').trim().slice(0, 800),
      status: 'pending',
    });

    await createNotification({
      userId: teacher.userId,
      type: 'job_invite',
      title: `${req.school.name} invited you to apply!`,
      message: `You have been invited to apply for ${job.title} in ${job.city}, ${job.state}.`,
      link: '/teacher/dashboard/applications',
      actorUserId: req.user._id,
      entityType: 'job',
      entityId: job._id,
      metadata: { inviteId: invite._id },
      emailTemplate: 'jobInvite',
      emailData: {
        teacherName: teacher.fullName,
        schoolName: req.school.name,
        jobTitle: job.title,
        location: `${job.city}, ${job.state}`,
        message: invite.message,
        jobUrl: `${env.emailBaseUrl}/jobs/${job.slug}`,
      },
    });

    return sendSuccess(res, { status: 201, message: 'Invitation sent to educator!', data: invite });
  })
);

router.get(
  '/invites/school',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const invites = await JobInvite.find({ schoolId: req.school._id })
      .populate('jobId', 'title slug subject status')
      .populate('teacherProfileId', 'fullName slug city state subjects profilePicture')
      .sort({ createdAt: -1 });
    return sendSuccess(res, { data: invites });
  })
);

router.get(
  '/invites/my',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const invites = await JobInvite.find({ teacherUserId: req.user._id })
      .populate('schoolId', 'name slug logo isVerified city state board')
      .populate(
        'jobId',
        'title slug subject position city state salaryMin salaryMax salaryPeriod deadline status screeningQuestions'
      )
      .sort({ createdAt: -1 });
    return sendSuccess(res, { data: invites });
  })
);

router.patch(
  '/invites/:inviteId/respond',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const { status } = req.body;
    if (!['accepted', 'declined'].includes(status)) {
      throw new AppError('Invalid response status', 400, 'VALIDATION_ERROR');
    }
    const invite = await JobInvite.findOne({ _id: req.params.inviteId, teacherUserId: req.user._id });
    if (!invite) throw new AppError('Invitation not found', 404, 'NOT_FOUND');
    invite.status = status;
    invite.respondedAt = new Date();
    await invite.save();
    return sendSuccess(res, { message: `Invitation ${status}`, data: invite });
  })
);

// Teacher withdraws application
router.patch(
  '/:id/withdraw',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const app = await JobApplication.findOne({ _id: req.params.id, userId: req.user._id });
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');
    if (['selected', 'rejected', 'withdrawn'].includes(app.status)) {
      throw new AppError(`Cannot withdraw an application that is already ${STATUS_LABELS[app.status]}`, 400, 'INVALID_STATUS_TRANSITION');
    }
    app.status = APPLICATION_STATUS.WITHDRAWN;
    app.statusHistory.push({
      status: APPLICATION_STATUS.WITHDRAWN,
      note: req.body.reason || 'Withdrawn by candidate',
      updatedBy: req.user._id,
    });
    await app.save();
    return sendSuccess(res, { message: 'Application withdrawn', data: app });
  })
);

// School ATS: list applicants for school (or specific job)
router.get(
  '/school',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const filter = { schoolId: req.school._id };
    if (req.query.jobId) filter.jobId = req.query.jobId;
    if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;

    const items = await JobApplication.find(filter)
      .populate('jobId', 'title position subject vacancies deadline')
      .populate(
        'teacherProfileId',
        'fullName slug teacherId profilePicture headline highestQualification teachingQualification totalExperienceYears subjects classes skills city state resume demoVideo isCredentialsVerified preferredSalaryMin preferredSalaryMax availabilityStatus visibilitySettings'
      )
      .populate('userId', 'fullName email mobile')
      .sort({ matchScore: -1, createdAt: -1 });

    // Strictly enforce candidate privacy permissions for BOTH email & mobile
    const sanitized = items.map((doc) => {
      const obj = doc.toObject();
      const vis = obj.teacherProfileId?.visibilitySettings || {};
      if (obj.userId) {
        if (vis.showMobileToSchools !== true) {
          obj.userId.mobile = 'Hidden by candidate';
        }
        if (vis.showEmailToSchools !== true) {
          obj.userId.email = 'Hidden by candidate';
        }
      }
      if (obj.teacherProfileId) {
        delete obj.teacherProfileId.visibilitySettings;
      }
      return obj;
    });

    return sendSuccess(res, { data: sanitized });
  })
);

// Export applicants as CSV or Excel
router.get(
  '/school/export',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const filter = { schoolId: req.school._id };
    if (req.query.jobId) filter.jobId = req.query.jobId;
    if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;

    const items = await JobApplication.find(filter)
      .populate('jobId', 'title position subject')
      .populate('teacherProfileId', 'fullName teacherId highestQualification teachingQualification totalExperienceYears subjects city state')
      .sort({ createdAt: -1 });

    const rows = items.map((a) => ({
      'Candidate Name': a.teacherProfileId?.fullName || '',
      'Teacher ID': a.teacherProfileId?.teacherId || '',
      'Job Title': a.jobId?.title || '',
      Subject: a.jobId?.subject || '',
      Qualification: a.qualificationSummary || a.teacherProfileId?.highestQualification || '',
      'Experience (Yrs)': a.teacherProfileId?.totalExperienceYears ?? 0,
      'Expected Salary': a.expectedSalary || 0,
      'Match Score (%)': a.matchScore || 0,
      Status: STATUS_LABELS[a.status] || a.status,
      Location: `${a.teacherProfileId?.city || ''}, ${a.teacherProfileId?.state || ''}`,
      'Applied On': new Date(a.createdAt).toISOString().slice(0, 10),
    }));

    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const buffer = format === 'xlsx' ? rowsToXlsxBuffer(rows, 'Applicants') : rowsToCsvBuffer(rows, 'Applicants');
    res.setHeader(
      'Content-Type',
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/csv; charset=utf-8'
    );
    res.setHeader('Content-Disposition', `attachment; filename="schoolconnect-applicants.${format}"`);
    return res.send(buffer);
  })
);

// Update single application status
router.patch(
  '/:id/status',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const { status, note = '' } = req.body;
    if (!ALL_APPLICATION_STATUSES.includes(status) || status === APPLICATION_STATUS.WITHDRAWN) {
      throw new AppError('Invalid status value', 400, 'INVALID_STATUS');
    }

    const app = await JobApplication.findOne({ _id: req.params.id, schoolId: req.school._id }).populate('jobId', 'title vacancies filledVacancies');
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');

    const allowedNext = APPLICATION_TRANSITIONS[app.status] || [];
    if (app.status !== status && !allowedNext.includes(status)) {
      throw new AppError(
        `Cannot transition application from ${STATUS_LABELS[app.status] || app.status} to ${STATUS_LABELS[status] || status}`,
        400,
        'INVALID_STATUS_TRANSITION'
      );
    }

    const prevStatus = app.status;
    app.status = status;
    app.statusHistory.push({ status, note, updatedBy: req.user._id });
    if (req.body.offerDetails) {
      app.offerDetails = { ...req.body.offerDetails, sentAt: new Date() };
    }
    await app.save();

    if (prevStatus !== APPLICATION_STATUS.SELECTED && status === APPLICATION_STATUS.SELECTED && app.jobId) {
      await Job.updateOne(
        { _id: app.jobId._id, filledVacancies: { $lt: app.jobId.vacancies } },
        { $inc: { filledVacancies: 1 } }
      );
    }

    const teacher = await TeacherProfile.findById(app.teacherProfileId).select('fullName');
    const typeMap = {
      viewed: 'application_viewed',
      shortlisted: 'application_shortlisted',
      selected: 'application_selected',
      rejected: 'application_rejected',
      interview_scheduled: 'interview_invitation',
    };

    await createNotification({
      userId: app.userId,
      type: typeMap[status] || 'application_viewed',
      title: `Application ${STATUS_LABELS[status] || status}`,
      message: `${req.school.name} updated your application for ${app.jobId?.title} to ${STATUS_LABELS[status] || status}.`,
      link: '/teacher/dashboard/applications',
      actorUserId: req.user._id,
      entityType: 'application',
      entityId: app._id,
      emailTemplate: 'applicationStatusUpdate',
      emailData: {
        teacherName: teacher?.fullName || 'Educator',
        schoolName: req.school.name,
        jobTitle: app.jobId?.title || 'Teaching Position',
        statusLabel: STATUS_LABELS[status] || status,
        note,
        applicationsUrl: `${env.emailBaseUrl}/teacher/dashboard/applications`,
      },
    });

    return sendSuccess(res, { message: `Status updated to ${STATUS_LABELS[status]}`, data: app });
  })
);

// Schedule interview or demo class
router.post(
  '/:id/interview',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const {
      mode,
      scheduledAt,
      locationOrLink,
      interviewerName,
      instructions,
      roundType = 'interview',
      durationMinutes = 45,
      demoTopic = '',
    } = req.body;
    if (!scheduledAt || !mode) {
      throw new AppError('Interview date/time and mode are required', 400, 'VALIDATION_ERROR');
    }
    const when = new Date(scheduledAt);
    if (Number.isNaN(when.getTime())) {
      throw new AppError('Interview date/time must be valid', 400, 'VALIDATION_ERROR');
    }

    const safeRound = ['interview', 'demo_class', 'panel_interview', 'hr_round'].includes(roundType)
      ? roundType
      : 'interview';
    const safeDuration = Math.min(240, Math.max(10, Number(durationMinutes || 45)));
    const roundLabel = getRoundLabel(safeRound);

    const app = await JobApplication.findOne({ _id: req.params.id, schoolId: req.school._id }).populate('jobId', 'title');
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');
    if (app.status === APPLICATION_STATUS.WITHDRAWN || app.status === APPLICATION_STATUS.REJECTED) {
      throw new AppError(`Cannot schedule interview for a ${STATUS_LABELS[app.status]} application`, 400, 'INVALID_STATUS_TRANSITION');
    }

    app.status = APPLICATION_STATUS.INTERVIEW_SCHEDULED;
    app.interviewDetails = {
      roundType: safeRound,
      durationMinutes: safeDuration,
      demoTopic: String(demoTopic || '').trim().slice(0, 240),
      mode,
      scheduledAt: when,
      locationOrLink: locationOrLink || '',
      interviewerName: interviewerName || '',
      instructions: instructions || '',
    };
    app.statusHistory.push({
      status: APPLICATION_STATUS.INTERVIEW_SCHEDULED,
      note: `${roundLabel} scheduled (${mode}) for ${when.toLocaleString('en-IN')}${app.interviewDetails.demoTopic ? ` — Topic: ${app.interviewDetails.demoTopic}` : ''}`,
      updatedBy: req.user._id,
    });
    await app.save();

    const teacher = await TeacherProfile.findById(app.teacherProfileId).select('fullName');
    await createNotification({
      userId: app.userId,
      type: 'interview_invitation',
      title: `${roundLabel} Invitation from ${req.school.name}`,
      message: `Scheduled for ${when.toLocaleString('en-IN')} (${mode}) for ${app.jobId?.title}.`,
      link: '/teacher/dashboard/applications',
      actorUserId: req.user._id,
      entityType: 'application',
      entityId: app._id,
      emailTemplate: 'interviewInvitation',
      emailData: {
        teacherName: teacher?.fullName || 'Educator',
        schoolName: req.school.name,
        jobTitle: app.jobId?.title || 'Teaching Position',
        roundLabel,
        demoTopic: app.interviewDetails.demoTopic,
        scheduledAt: when.toLocaleString('en-IN'),
        mode,
        locationOrLink,
        instructions,
        applicationsUrl: `${env.emailBaseUrl}/teacher/dashboard/applications`,
      },
    });

    return sendSuccess(res, { message: `${roundLabel} invitation sent!`, data: app });
  })
);

// Download RFC 5545 calendar invite (.ics) for a scheduled interview / demo class
router.get(
  '/:id/interview.ics',
  authenticate,
  asyncHandler(async (req, res) => {
    const app = await JobApplication.findById(req.params.id)
      .populate('jobId', 'title subject')
      .populate('schoolId', 'name city state board address principalName')
      .populate('teacherProfileId', 'fullName');
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');

    const allowed = await canAccessApplicationDocs(req.user, app);
    if (!allowed) throw new AppError('You do not have permission to access this calendar invite', 403, 'FORBIDDEN');
    if (!app.interviewDetails?.scheduledAt) {
      throw new AppError('No interview scheduled for this application', 404, 'NO_INTERVIEW');
    }

    const ics = buildInterviewIcs({
      application: app,
      job: app.jobId,
      school: app.schoolId,
      teacher: app.teacherProfileId,
    });
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="schoolconnect-interview.ics"');
    return res.send(ics);
  })
);

// Send Digital Offer Letter
router.post(
  '/:id/offer',
  authenticate,
  requireActiveAccount,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const {
      salaryOffered,
      joiningDate,
      designation = '',
      probationMonths = 6,
      workHours = '',
      benefits = '',
      message = '',
      expiresAt,
    } = req.body;

    const salaryNum = Number(salaryOffered || 0);
    if (!Number.isFinite(salaryNum) || salaryNum <= 0) {
      throw new AppError('Valid monthly offered salary is required', 400, 'VALIDATION_ERROR');
    }
    const joinDt = new Date(joiningDate);
    if (!joiningDate || Number.isNaN(joinDt.getTime())) {
      throw new AppError('Valid joining date is required', 400, 'VALIDATION_ERROR');
    }

    const app = await JobApplication.findOne({ _id: req.params.id, schoolId: req.school._id }).populate(
      'jobId',
      'title vacancies filledVacancies'
    );
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');
    if ([APPLICATION_STATUS.WITHDRAWN, APPLICATION_STATUS.REJECTED].includes(app.status)) {
      throw new AppError(`Cannot send offer for a ${STATUS_LABELS[app.status]} application`, 400, 'INVALID_STATUS_TRANSITION');
    }

    const prevStatus = app.status;
    const offerReference = `SCI-OFF-${Date.now().toString(36).toUpperCase()}`;
    app.offerDetails = {
      offerReference,
      designation: String(designation || app.jobId?.title || 'Teacher').trim().slice(0, 140),
      salaryOffered: salaryNum,
      joiningDate: joinDt,
      probationMonths: Math.min(24, Math.max(0, Number(probationMonths ?? 6))),
      workHours: String(workHours || '').trim().slice(0, 120),
      benefits: String(benefits || '').trim().slice(0, 500),
      expiresAt: expiresAt && !Number.isNaN(new Date(expiresAt).getTime()) ? new Date(expiresAt) : undefined,
      message: String(message || '').trim().slice(0, 1500),
      sentAt: new Date(),
      status: 'sent',
      respondedAt: undefined,
      candidateNote: '',
    };
    app.status = APPLICATION_STATUS.SELECTED;
    app.statusHistory.push({
      status: APPLICATION_STATUS.SELECTED,
      note: `Digital offer letter sent (${offerReference}) — ₹${salaryNum.toLocaleString('en-IN')}/mo`,
      updatedBy: req.user._id,
    });
    await app.save();

    if (prevStatus !== APPLICATION_STATUS.SELECTED && app.jobId) {
      await Job.updateOne(
        { _id: app.jobId._id, filledVacancies: { $lt: app.jobId.vacancies } },
        { $inc: { filledVacancies: 1 } }
      );
    }

    const teacher = await TeacherProfile.findById(app.teacherProfileId).select('fullName');
    await createNotification({
      userId: app.userId,
      type: 'offer_sent',
      title: `Offer Letter from ${req.school.name}!`,
      message: `Digital offer (${offerReference}) for ${app.offerDetails.designation} at ₹${salaryNum.toLocaleString('en-IN')}/mo.`,
      link: '/teacher/dashboard/applications',
      actorUserId: req.user._id,
      entityType: 'application',
      entityId: app._id,
      emailTemplate: 'offerLetterSent',
      emailData: {
        teacherName: teacher?.fullName || 'Educator',
        schoolName: req.school.name,
        jobTitle: app.offerDetails.designation,
        salaryOffered: salaryNum,
        joiningDate: joinDt.toLocaleDateString('en-IN'),
        offerReference,
        applicationsUrl: `${env.emailBaseUrl}/teacher/dashboard/applications`,
      },
    });

    return sendSuccess(res, { status: 201, message: 'Digital offer letter sent!', data: app });
  })
);

// View / download Offer Letter (JSON or printable HTML)
router.get(
  '/:id/offer-letter',
  authenticate,
  asyncHandler(async (req, res) => {
    const app = await JobApplication.findById(req.params.id)
      .populate('jobId', 'title subject position')
      .populate('schoolId', 'name board city state address principalName')
      .populate('teacherProfileId', 'fullName teacherId');
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');

    const allowed = await canAccessApplicationDocs(req.user, app);
    if (!allowed) throw new AppError('You do not have permission to view this offer letter', 403, 'FORBIDDEN');
    if (!app.offerDetails?.status) {
      throw new AppError('No offer letter has been issued for this application', 404, 'NO_OFFER');
    }

    if (req.query.format === 'html') {
      const html = renderOfferLetterHtml({
        application: app,
        job: app.jobId,
        school: app.schoolId,
        teacher: app.teacherProfileId,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(html);
    }

    return sendSuccess(res, {
      data: {
        offerDetails: app.offerDetails,
        job: app.jobId,
        school: app.schoolId,
        teacher: app.teacherProfileId,
      },
    });
  })
);

// Teacher accepts or declines a digital offer letter
router.patch(
  '/:id/offer/respond',
  authenticate,
  authorizeRoles(ROLES.TEACHER),
  asyncHandler(async (req, res) => {
    const { decision, note = '' } = req.body;
    if (!['accepted', 'declined'].includes(decision)) {
      throw new AppError('Decision must be "accepted" or "declined"', 400, 'VALIDATION_ERROR');
    }

    const app = await JobApplication.findOne({ _id: req.params.id, userId: req.user._id })
      .populate('jobId', 'title')
      .populate('schoolId', 'name ownerUserId');
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');
    if (app.offerDetails?.status !== 'sent') {
      throw new AppError('This offer is not awaiting a response', 400, 'OFFER_NOT_PENDING');
    }

    app.offerDetails.status = decision;
    app.offerDetails.respondedAt = new Date();
    app.offerDetails.candidateNote = String(note || '').trim().slice(0, 1000);
    app.statusHistory.push({
      status: app.status,
      note: `Candidate ${decision} offer ${app.offerDetails.offerReference || ''}${app.offerDetails.candidateNote ? `: ${app.offerDetails.candidateNote}` : ''}`,
      updatedBy: req.user._id,
    });
    await app.save();

    const members = await SchoolMember.find({ schoolId: app.schoolId._id, status: 'active' }).select('userId');
    const notifyIds = [
      ...new Set([String(app.schoolId.ownerUserId), ...members.map((m) => String(m.userId))].filter(Boolean)),
    ];
    await Promise.allSettled(
      notifyIds.map((uid) =>
        createNotification({
          userId: uid,
          type: 'offer_response',
          title: `Offer ${decision.toUpperCase()}: ${app.jobId?.title}`,
          message: `${req.user.fullName} ${decision} the offer (${app.offerDetails.offerReference || ''}).`,
          link: `/school/dashboard/applicants?jobId=${app.jobId?._id}`,
          actorUserId: req.user._id,
          entityType: 'application',
          entityId: app._id,
        })
      )
    );

    return sendSuccess(res, { message: `Offer ${decision}!`, data: app });
  })
);

// Add internal recruiter note
router.post(
  '/:id/notes',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const { note } = req.body;
    if (!note || !String(note).trim()) throw new AppError('Note text is required', 400, 'VALIDATION_ERROR');

    const app = await JobApplication.findOne({ _id: req.params.id, schoolId: req.school._id });
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');
    app.recruiterNotes.push({
      authorId: req.user._id,
      authorName: req.user.fullName,
      authorRole: req.schoolMembership?.memberRole || 'owner',
      note: String(note).trim(),
    });
    await app.save();
    return sendSuccess(res, { status: 201, message: 'Internal note added', data: app.recruiterNotes });
  })
);

// Shared team rating (1–5 stars per reviewer)
router.post(
  '/:id/rating',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const score = Number(req.body.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) {
      throw new AppError('Rating score must be an integer between 1 and 5', 400, 'VALIDATION_ERROR');
    }
    const comment = String(req.body.comment || '').trim().slice(0, 500);

    const app = await JobApplication.findOne({ _id: req.params.id, schoolId: req.school._id });
    if (!app) throw new AppError('Application not found', 404, 'NOT_FOUND');

    const existing = (app.ratings || []).find((r) => String(r.reviewerId) === String(req.user._id));
    if (existing) {
      existing.score = score;
      existing.comment = comment;
      existing.reviewerName = req.user.fullName;
      existing.reviewerRole = req.schoolMembership?.memberRole || 'owner';
      existing.updatedAt = new Date();
    } else {
      app.ratings.push({
        reviewerId: req.user._id,
        reviewerName: req.user.fullName,
        reviewerRole: req.schoolMembership?.memberRole || 'owner',
        score,
        comment,
        updatedAt: new Date(),
      });
    }

    const total = app.ratings.reduce((sum, r) => sum + Number(r.score || 0), 0);
    app.averageRating = app.ratings.length > 0 ? Math.round((total / app.ratings.length) * 10) / 10 : 0;
    await app.save();

    return sendSuccess(res, {
      message: 'Candidate rating saved',
      data: { ratings: app.ratings, averageRating: app.averageRating },
    });
  })
);

// Bulk shortlist / reject / hold
router.post(
  '/bulk-action',
  authenticate,
  authorizeSchoolAccess('canManageApplicants'),
  asyncHandler(async (req, res) => {
    const { applicationIds, status, note = '' } = req.body;
    if (!Array.isArray(applicationIds) || applicationIds.length === 0) {
      throw new AppError('Select at least one applicant', 400, 'VALIDATION_ERROR');
    }
    if (!['shortlisted', 'rejected', 'on_hold', 'viewed'].includes(status)) {
      throw new AppError('Unsupported bulk status', 400, 'INVALID_STATUS');
    }

    const apps = await JobApplication.find({
      _id: { $in: applicationIds },
      schoolId: req.school._id,
    }).populate('jobId', 'title');

    let updatedCount = 0;
    const notifications = [];
    for (const app of apps) {
      const allowedNext = APPLICATION_TRANSITIONS[app.status] || [];
      if (app.status !== status && !allowedNext.includes(status)) continue;
      app.status = status;
      app.statusHistory.push({ status, note: note || `Bulk updated to ${status}`, updatedBy: req.user._id });
      await app.save();
      updatedCount += 1;
      notifications.push(
        createNotification({
          userId: app.userId,
          type: status === 'shortlisted' ? 'application_shortlisted' : status === 'rejected' ? 'application_rejected' : 'application_viewed',
          title: `Application ${STATUS_LABELS[status] || status}`,
          message: `${req.school.name} updated your application for ${app.jobId?.title || 'Teaching Position'} to ${STATUS_LABELS[status] || status}.`,
          link: '/teacher/dashboard/applications',
          actorUserId: req.user._id,
          entityType: 'application',
          entityId: app._id,
        })
      );
    }
    await Promise.allSettled(notifications);

    return sendSuccess(res, {
      message: `Updated ${updatedCount} application(s) to ${STATUS_LABELS[status]}`,
      data: { updatedCount },
    });
  })
);

module.exports = router;
