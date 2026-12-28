const mongoose = require('mongoose');
const { JOB_CATEGORIES, JOB_TYPES } = require('../constants/indiaMasterData');

const geoPointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false }
);

const jobSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, unique: true, lowercase: true, index: true },
    position: {
      type: String,
      enum: JOB_CATEGORIES,
      required: true,
      index: true,
    },
    subject: { type: String, required: true, trim: true, index: true },
    vacancies: { type: Number, required: true, min: 1, max: 500, default: 1 },
    filledVacancies: { type: Number, default: 0, min: 0 },
    requiredQualification: { type: String, required: true, trim: true },
    experienceMin: { type: Number, default: 0, min: 0 },
    experienceMax: { type: Number, default: 10, min: 0 },
    preferredGender: { type: String, default: '' },
    genderJustification: { type: String, default: '' },
    salaryMin: { type: Number, default: 0, min: 0 },
    salaryMax: { type: Number, default: 0, min: 0 },
    salaryPeriod: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    jobType: {
      type: String,
      enum: JOB_TYPES,
      default: 'Full Time',
      index: true,
    },
    classesToTeach: [{ type: String, trim: true }],
    description: { type: String, required: true, maxlength: 5000 },
    requiredSkills: [{ type: String, trim: true }],
    screeningQuestions: [
      {
        question: { type: String, required: true, trim: true, maxlength: 300 },
        type: { type: String, enum: ['text', 'yes_no', 'number'], default: 'text' },
        required: { type: Boolean, default: true },
      },
    ],
    interviewProcess: { type: String, default: '' },
    contactEmail: { type: String, default: '' },
    contactPhone: { type: String, default: '' },
    additionalDocuments: [{ title: String, url: String }],

    board: { type: String, trim: true, index: true },
    schoolCategory: { type: String, trim: true, index: true },
    state: { type: String, required: true, trim: true, index: true },
    district: { type: String, trim: true, index: true },
    city: { type: String, required: true, trim: true, index: true },
    addressLabel: { type: String, default: '' },
    location: { type: geoPointSchema, required: false },

    deadline: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['open', 'paused', 'closed', 'expired'],
      default: 'open',
      index: true,
    },
    allowReapplication: { type: Boolean, default: false },
    isFeatured: { type: Boolean, default: false, index: true },
    boostExpiresAt: { type: Date },
    fingerprintHash: { type: String, index: true },
    scamRiskScore: { type: Number, default: 0, min: 0, max: 100 },
    scamRiskLevel: { type: String, enum: ['low', 'medium', 'high'], default: 'low' },
    scamFlags: [{ type: String }],
    isFlagged: { type: Boolean, default: false, index: true },
    applicationsCount: { type: Number, default: 0 },
    viewsCount: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

jobSchema.virtual('remainingVacancies').get(function remainingVacancies() {
  return Math.max(0, (this.vacancies || 0) - (this.filledVacancies || 0));
});

jobSchema.set('toJSON', { virtuals: true });
jobSchema.set('toObject', { virtuals: true });

jobSchema.index({ location: '2dsphere' }, { sparse: true });
jobSchema.index({ title: 'text', subject: 'text', description: 'text', city: 'text', state: 'text', position: 'text' });
jobSchema.index({ status: 1, deadline: 1, state: 1, city: 1 });
jobSchema.index({ isDeleted: 1, status: 1, subject: 1, city: 1, createdAt: -1 });
jobSchema.index({ isDeleted: 1, isFlagged: -1, scamRiskScore: -1, createdAt: -1 });
jobSchema.index({ schoolId: 1, isDeleted: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('Job', jobSchema);
