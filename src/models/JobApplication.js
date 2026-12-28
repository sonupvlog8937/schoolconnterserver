const mongoose = require('mongoose');
const { ALL_APPLICATION_STATUSES, APPLICATION_STATUS } = require('../constants/applicationStatus');

const jobApplicationSchema = new mongoose.Schema(
  {
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    teacherProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'TeacherProfile', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    resumeUrl: { type: String, default: '' },
    resumeFileName: { type: String, default: '' },
    coverLetter: { type: String, default: '', maxlength: 3000 },
    experienceSummary: { type: String, default: '', maxlength: 1500 },
    qualificationSummary: { type: String, default: '', maxlength: 1000 },
    expectedSalary: { type: Number, default: 0 },
    screeningAnswers: [
      {
        question: { type: String, required: true },
        answer: { type: String, default: '', maxlength: 1000 },
      },
    ],
    additionalDocuments: [{ title: String, url: String }],

    status: {
      type: String,
      enum: ALL_APPLICATION_STATUSES,
      default: APPLICATION_STATUS.APPLIED,
      index: true,
    },
    statusHistory: [
      {
        status: { type: String, enum: ALL_APPLICATION_STATUSES, required: true },
        note: { type: String, default: '' },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
    recruiterNotes: [
      {
        authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        authorName: { type: String, default: '' },
        authorRole: { type: String, default: '' },
        note: { type: String, required: true, maxlength: 1500 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    ratings: [
      {
        reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        reviewerName: { type: String, default: '' },
        reviewerRole: { type: String, default: '' },
        score: { type: Number, required: true, min: 1, max: 5 },
        comment: { type: String, default: '', maxlength: 500 },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
    averageRating: { type: Number, default: 0, min: 0, max: 5 },
    interviewDetails: {
      roundType: {
        type: String,
        enum: ['interview', 'demo_class', 'panel_interview', 'hr_round'],
        default: 'interview',
      },
      durationMinutes: { type: Number, default: 45, min: 10, max: 240 },
      demoTopic: { type: String, default: '', maxlength: 240 },
      mode: { type: String, enum: ['in_person', 'video', 'phone', ''], default: '' },
      scheduledAt: { type: Date },
      locationOrLink: { type: String, default: '' },
      interviewerName: { type: String, default: '' },
      instructions: { type: String, default: '' },
    },
    offerDetails: {
      offerReference: { type: String, default: '' },
      designation: { type: String, default: '' },
      salaryOffered: { type: Number, default: 0 },
      joiningDate: { type: Date },
      probationMonths: { type: Number, default: 6 },
      workHours: { type: String, default: '' },
      benefits: { type: String, default: '' },
      expiresAt: { type: Date },
      message: { type: String, default: '' },
      sentAt: { type: Date },
      status: { type: String, enum: ['', 'sent', 'accepted', 'declined'], default: '' },
      respondedAt: { type: Date },
      candidateNote: { type: String, default: '', maxlength: 1000 },
    },
    matchScore: { type: Number, default: 0, min: 0, max: 100 },
    matchReasons: [{ type: String }],
    attemptNumber: { type: Number, default: 1 },
  },
  { timestamps: true }
);

jobApplicationSchema.index({ jobId: 1, userId: 1, attemptNumber: 1 }, { unique: true });
jobApplicationSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
jobApplicationSchema.index({ userId: 1, updatedAt: -1 });
jobApplicationSchema.index({ schoolId: 1, jobId: 1, matchScore: -1 });

module.exports = mongoose.model('JobApplication', jobApplicationSchema);
