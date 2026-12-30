const cron = require('node-cron');
const env = require('../config/env');
const { Job, School, SavedJob } = require('../models');
const { createNotification } = require('../services/notification.service');

async function closeExpiredVacancies() {
  const now = new Date();
  const expiredJobs = await Job.find({ status: 'open', deadline: { $lt: now }, isDeleted: false }).select('_id schoolId');
  if (expiredJobs.length === 0) return 0;

  await Job.updateMany(
    { _id: { $in: expiredJobs.map((j) => j._id) } },
    { $set: { status: 'expired' } }
  );

  const affectedSchools = [...new Set(expiredJobs.map((j) => String(j.schoolId)))];
  for (const sid of affectedSchools) {
    const active = await Job.countDocuments({
      schoolId: sid,
      isDeleted: false,
      status: 'open',
      deadline: { $gte: now },
    });
    await School.findByIdAndUpdate(sid, { activeVacanciesCount: active });
  }
  return expiredJobs.length;
}

async function sendDeadlineReminders() {
  const now = new Date();
  const inThreeDays = new Date(Date.now() + 3 * 86400000);
  const closingSoon = await Job.find({
    status: 'open',
    isDeleted: false,
    deadline: { $gte: now, $lte: inThreeDays },
  }).populate('schoolId', 'name');

  for (const job of closingSoon) {
    const savers = await SavedJob.find({ jobId: job._id }).select('userId');
    for (const s of savers) {
      await createNotification({
        userId: s.userId,
        type: 'vacancy_closing_soon',
        title: `Closing soon: ${job.title}`,
        message: `${job.schoolId?.name || 'School'} deadline is ${new Date(job.deadline).toLocaleDateString('en-IN')}.`,
        link: `/jobs/${job.slug}`,
        entityType: 'job',
        entityId: job._id,
        emailTemplate: 'jobDeadlineReminder',
        emailData: {
          teacherName: 'Educator',
          jobTitle: job.title,
          schoolName: job.schoolId?.name || 'School',
          deadline: new Date(job.deadline).toLocaleDateString('en-IN'),
          jobUrl: `${env.emailBaseUrl}/jobs/${job.slug}`,
        },
      });
    }
  }
}

function startScheduler() {
  if (env.isTest) return;
  // Auto-close expired vacancies every hour
  cron.schedule('0 * * * *', () => {
    closeExpiredVacancies().catch((err) => console.error('[Scheduler] closeExpiredVacancies:', err.message));
  });
  // Daily deadline reminders at 9:00 AM IST
  cron.schedule('30 3 * * *', () => {
    sendDeadlineReminders().catch((err) => console.error('[Scheduler] sendDeadlineReminders:', err.message));
  });
}

module.exports = { startScheduler, closeExpiredVacancies, sendDeadlineReminders };
