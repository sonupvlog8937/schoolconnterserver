const APPLICATION_STATUS = Object.freeze({
  APPLIED: 'applied',
  VIEWED: 'viewed',
  SHORTLISTED: 'shortlisted',
  INTERVIEW_SCHEDULED: 'interview_scheduled',
  SELECTED: 'selected',
  REJECTED: 'rejected',
  ON_HOLD: 'on_hold',
  WITHDRAWN: 'withdrawn',
});

const ALL_APPLICATION_STATUSES = Object.values(APPLICATION_STATUS);

const APPLICATION_TRANSITIONS = Object.freeze({
  applied: ['viewed', 'shortlisted', 'interview_scheduled', 'on_hold', 'rejected', 'withdrawn'],
  viewed: ['shortlisted', 'interview_scheduled', 'on_hold', 'rejected', 'withdrawn'],
  shortlisted: ['interview_scheduled', 'selected', 'on_hold', 'rejected', 'withdrawn'],
  interview_scheduled: ['selected', 'on_hold', 'rejected', 'withdrawn'],
  on_hold: ['viewed', 'shortlisted', 'interview_scheduled', 'selected', 'rejected', 'withdrawn'],
  selected: ['rejected', 'withdrawn'],
  rejected: ['shortlisted', 'on_hold'],
  withdrawn: [],
});

const STATUS_LABELS = Object.freeze({
  applied: 'Applied',
  viewed: 'Viewed',
  shortlisted: 'Shortlisted',
  interview_scheduled: 'Interview Scheduled',
  selected: 'Selected',
  rejected: 'Rejected',
  on_hold: 'On Hold',
  withdrawn: 'Withdrawn',
});

module.exports = {
  APPLICATION_STATUS,
  ALL_APPLICATION_STATUSES,
  APPLICATION_TRANSITIONS,
  STATUS_LABELS,
};
