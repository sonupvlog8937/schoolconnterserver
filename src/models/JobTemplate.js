const mongoose = require('mongoose');

const screeningQuestionSchema = new mongoose.Schema(
  {
    question: { type: String, required: true, trim: true },
    type: { type: String, enum: ['text', 'yes_no', 'number'], default: 'yes_no' },
    required: { type: Boolean, default: true },
  },
  { _id: false }
);

const jobTemplateSchema = new mongoose.Schema(
  {
    slug: { type: String, unique: true, sparse: true, trim: true },
    isBuiltIn: { type: Boolean, default: false, index: true },
    isActive: { type: Boolean, default: true, index: true },
    sortOrder: { type: Number, default: 0 },
    name: { type: String, required: true, trim: true },
    position: { type: String, required: true, trim: true },
    subject: { type: String, required: true, trim: true },
    requiredQualification: { type: String, default: '', trim: true },
    experienceMin: { type: Number, default: 0, min: 0 },
    experienceMax: { type: Number, default: 5, min: 0 },
    salaryMin: { type: Number, default: 0, min: 0 },
    salaryMax: { type: Number, default: 0, min: 0 },
    salaryPeriod: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    jobType: { type: String, default: 'Full Time', trim: true },
    description: { type: String, default: '', trim: true },
    requiredSkills: { type: [String], default: [] },
    interviewProcess: { type: String, default: '', trim: true },
    screeningQuestions: { type: [screeningQuestionSchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model('JobTemplate', jobTemplateSchema);
