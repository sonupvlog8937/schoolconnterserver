const {
  School,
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
    recentVisitors: (teacherProfile?.recentVisitors || []).slice(0, 8),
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
