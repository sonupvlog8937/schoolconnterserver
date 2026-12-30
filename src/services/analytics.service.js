const {
  School,
  SchoolMember,
  TeacherProfile,
  User,
  Job,
  JobApplication,
  Payment,
  Report,
  Post,
  Follow,
  Connection,
  SavedJob,
  Notification,
} = require('../models');
const { ROLES } = require('../constants/roles');
const { isUnsafeDisplayName, pickSafeDisplayName } = require('../utils/displayName');

async function getSchoolAnalytics(schoolId) {
  const [
    school,
    totalJobs,
    activeJobs,
    statusAgg,
    recentApps,
    jobsWithApps,
  ] = await Promise.all([
    School.findById(schoolId),
    Job.countDocuments({ schoolId, isDeleted: false }),
    Job.countDocuments({ schoolId, isDeleted: false, status: 'open', deadline: { $gte: new Date() } }),
    JobApplication.aggregate([
      { $match: { schoolId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    JobApplication.find({ schoolId })
      .populate('jobId', 'title position subject')
      .populate('teacherProfileId', 'fullName slug profilePicture highestQualification teachingQualification totalExperienceYears city state')
      .sort({ createdAt: -1 })
      .limit(8),
    Job.find({ schoolId, isDeleted: false })
      .select('title position vacancies filledVacancies applicationsCount viewsCount status deadline')
      .sort({ createdAt: -1 })
      .limit(10),
  ]);

  const counts = {};
  let totalApplications = 0;
  for (const row of statusAgg) {
    counts[row._id] = row.count;
    totalApplications += row.count;
  }

  const funnel = [
    { stage: 'Applied', count: counts.applied || 0 },
    { stage: 'Viewed', count: counts.viewed || 0 },
    { stage: 'Shortlisted', count: counts.shortlisted || 0 },
    { stage: 'Interview', count: counts.interview_scheduled || 0 },
    { stage: 'Selected', count: counts.selected || 0 },
    { stage: 'Rejected', count: counts.rejected || 0 },
  ];

  return {
    stats: {
      followersCount: school?.followersCount || 0,
      profileViews: school?.profileViews || 0,
      totalJobPosts: totalJobs,
      activeVacancies: activeJobs,
      totalApplications,
      pendingApplications: (counts.applied || 0) + (counts.viewed || 0),
      shortlistedCandidates: counts.shortlisted || 0,
      interviewScheduled: counts.interview_scheduled || 0,
      selectedCandidates: counts.selected || 0,
      rejectedApplications: counts.rejected || 0,
    },
    funnel,
    jobsBreakdown: jobsWithApps,
    recentApplications: recentApps,
  };
}

async function getTeacherDashboardStats(userId, teacherProfile) {
  const [
    appliedCount,
    savedJobsCount,
    followersCount,
    followingCount,
    connectionsCount,
    unreadNotifications,
    recentApplications,
  ] = await Promise.all([
    JobApplication.countDocuments({ userId }),
    SavedJob.countDocuments({ userId }),
    Follow.countDocuments({ targetType: 'teacher', targetUserId: userId }),
    Follow.countDocuments({ followerUserId: userId }),
    Connection.countDocuments({
      $or: [{ requesterId: userId }, { recipientId: userId }],
      status: 'accepted',
    }),
    Notification.countDocuments({ userId, isRead: false }),
    JobApplication.find({ userId })
      .populate('jobId', 'title slug city state salaryMin salaryMax position')
      .populate('schoolId', 'name slug logo isVerified city state')
      .sort({ updatedAt: -1 })
      .limit(5),
  ]);

  const rawVisitors = Array.isArray(teacherProfile?.recentVisitors) ? teacherProfile.recentVisitors : [];
  const seenKeys = new Set();
  const dedupedRaw = [];
  for (const v of rawVisitors) {
    const key = v?.visitorId ? String(v.visitorId) : `${v?.visitorName || ''}|${v?.schoolName || ''}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    dedupedRaw.push(v);
  }

  const visitorIds = dedupedRaw.map((v) => v?.visitorId).filter(Boolean);
  let userById = new Map();
  let schoolByOwner = new Map();
  let memberSchoolByUser = new Map();
  let tpByUser = new Map();

  if (visitorIds.length > 0) {
    const [users, ownedSchools, memberships, teacherProfiles] = await Promise.all([
      User.find({ _id: { $in: visitorIds } }).select('fullName role').lean(),
      School.find({ ownerUserId: { $in: visitorIds }, isDeleted: false }).select('ownerUserId name principalName').lean(),
      SchoolMember.find({ userId: { $in: visitorIds }, status: 'active' }).populate('schoolId', 'name principalName').lean(),
      TeacherProfile.find({ userId: { $in: visitorIds } }).select('userId fullName').lean(),
    ]);
    userById = new Map(users.map((u) => [String(u._id), u]));
    schoolByOwner = new Map(ownedSchools.map((s) => [String(s.ownerUserId), s]));
    memberSchoolByUser = new Map(
      memberships.filter((m) => m.schoolId).map((m) => [String(m.userId), m.schoolId])
    );
    tpByUser = new Map(teacherProfiles.map((tp) => [String(tp.userId), tp]));
  }

  let needsProfileRepair = rawVisitors.length !== dedupedRaw.length;
  const userRepairOps = [];
  const sanitizedVisitors = dedupedRaw.map((v) => {
    const vid = v?.visitorId ? String(v.visitorId) : '';
    const u = vid ? userById.get(vid) : null;
    const role = u?.role || v?.visitorRole || '';
    const school = vid ? schoolByOwner.get(vid) || memberSchoolByUser.get(vid) : null;
    const tp = vid ? tpByUser.get(vid) : null;
    const schoolName = school?.name || v?.schoolName || '';

    let visitorName;
    if (role === ROLES.SCHOOL_ADMIN || role === ROLES.SCHOOL_RECRUITER) {
      visitorName = pickSafeDisplayName([school?.principalName, u?.fullName, schoolName, v?.visitorName], 'School Recruiter');
    } else if (role === ROLES.TEACHER) {
      visitorName = pickSafeDisplayName([tp?.fullName, u?.fullName, v?.visitorName], 'Educator');
    } else {
      visitorName = pickSafeDisplayName([u?.fullName, v?.visitorName], 'Visitor');
    }

    if (
      isUnsafeDisplayName(v?.visitorName) ||
      visitorName !== v?.visitorName ||
      schoolName !== (v?.schoolName || '')
    ) {
      needsProfileRepair = true;
    }

    if (u && isUnsafeDisplayName(u.fullName)) {
      const cleanAccountName = pickSafeDisplayName([tp?.fullName, school?.principalName, school?.name], '');
      if (cleanAccountName && cleanAccountName !== 'Visitor') {
        userRepairOps.push(
          User.updateOne({ _id: u._id }, { $set: { fullName: cleanAccountName } })
        );
      }
    }

    return {
      visitorId: v?.visitorId,
      visitorName,
      visitorRole: role,
      schoolName,
      visitedAt: v?.visitedAt || new Date(),
    };
  });

  if (teacherProfile?._id && (needsProfileRepair || userRepairOps.length > 0)) {
    const repairTasks = [...userRepairOps];
    if (needsProfileRepair) {
      repairTasks.push(
        TeacherProfile.updateOne(
          { _id: teacherProfile._id },
          { $set: { recentVisitors: sanitizedVisitors.slice(0, 20) } }
        )
      );
    }
    Promise.allSettled(repairTasks).catch(() => {});
  }

  return {
    stats: {
      profileViews: teacherProfile?.profileViews || 0,
      profileCompletion: teacherProfile?.profileCompletion || 0,
      followersCount,
      followingCount,
      connectionsCount,
      appliedJobsCount: appliedCount,
      savedJobsCount,
      unreadNotifications,
    },
    recentVisitors: sanitizedVisitors.slice(0, 8),
    recentApplications,
  };
}

async function getAdminOverview() {
  const [
    totalSchools,
    verifiedSchools,
    pendingSchools,
    unclaimedSchools,
    totalTeachers,
    activeTeachers,
    totalJobs,
    activeJobs,
    totalApplications,
    revenueAgg,
    failedPayments,
    refundRequests,
    reportedPosts,
    pendingReports,
    stateDistribution,
    monthlyRevenue,
  ] = await Promise.all([
    School.countDocuments({ isDeleted: false }),
    School.countDocuments({ isDeleted: false, isVerified: true }),
    School.countDocuments({ isDeleted: false, verificationStatus: 'pending', isClaimed: true }),
    School.countDocuments({ isDeleted: false, isClaimed: false }),
    TeacherProfile.countDocuments({}),
    User.countDocuments({ role: ROLES.TEACHER, accountStatus: 'active', isDeleted: false }),
    Job.countDocuments({ isDeleted: false }),
    Job.countDocuments({ isDeleted: false, status: 'open', deadline: { $gte: new Date() } }),
    JobApplication.countDocuments({}),
    Payment.aggregate([
      { $match: { status: 'paid' } },
      { $group: { _id: '$purpose', total: { $sum: '$totalAmount' }, count: { $sum: 1 } } },
    ]),
    Payment.countDocuments({ status: 'failed' }),
    Payment.countDocuments({ refundStatus: 'requested' }),
    Post.countDocuments({ isFlagged: true, isDeleted: false }),
    Report.countDocuments({ status: 'pending' }),
    School.aggregate([
      { $match: { isDeleted: false } },
      { $group: { _id: '$state', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    Payment.aggregate([
      { $match: { status: 'paid' } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          revenue: { $sum: '$totalAmount' },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 12 },
    ]),
  ]);

  let totalRevenue = 0;
  let teacherRegRevenue = 0;
  let schoolRegRevenue = 0;
  let totalPaidTransactions = 0;
  for (const r of revenueAgg) {
    totalRevenue += r.total;
    totalPaidTransactions += r.count;
    if (r._id === 'teacher_registration') teacherRegRevenue += r.total;
    if (r._id === 'school_registration') schoolRegRevenue += r.total;
  }

  return {
    stats: {
      totalSchools,
      verifiedSchools,
      pendingSchoolVerification: pendingSchools,
      unclaimedDirectorySchools: unclaimedSchools,
      totalTeachers,
      activeTeachers,
      totalHiringPosts: totalJobs,
      activeVacancies: activeJobs,
      totalApplications,
      totalRevenue,
      teacherRegRevenue,
      schoolRegRevenue,
      totalPaidTransactions,
      failedPayments,
      refundRequests,
      reportedPosts,
      pendingReports,
    },
    stateDistribution: stateDistribution.map((s) => ({ state: s._id || 'Other', count: s.count })),
    monthlyRevenue: monthlyRevenue.map((m) => ({ month: m._id, revenue: m.revenue, count: m.count })),
  };
}

module.exports = { getSchoolAnalytics, getTeacherDashboardStats, getAdminOverview };
