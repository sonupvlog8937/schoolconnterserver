const mongoose = require('mongoose');
const { SCHOOL_VERIFICATION_STATUS } = require('../constants/roles');

const geoPointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite),
        message: 'Invalid GeoJSON coordinates',
      },
    },
  },
  { _id: false }
);

const schoolSchema = new mongoose.Schema(
  {
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    normalizedName: { type: String, trim: true, lowercase: true, index: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    mobile: { type: String, trim: true },
    schoolCategory: { type: String, trim: true, index: true },
    board: { type: String, trim: true, index: true },
    managementType: { type: String, trim: true },
    classesOffered: [{ type: String, trim: true }],
    totalTeachers: { type: Number, default: 0, min: 0 },
    totalStudents: { type: Number, default: 0, min: 0 },

    state: { type: String, required: true, trim: true, index: true },
    district: { type: String, trim: true, index: true },
    city: { type: String, required: true, trim: true, index: true },
    address: { type: String, default: '' },
    pinCode: { type: String, trim: true },
    location: { type: geoPointSchema, required: false },

    website: { type: String, default: '' },
    principalName: { type: String, default: '' },
    establishmentYear: { type: Number },
    registrationDetails: { type: String, default: '' },
    udiseCode: { type: String, trim: true, sparse: true, unique: true },

    logo: { type: String, default: '' },
    coverImage: { type: String, default: '' },
    description: { type: String, default: '', maxlength: 3000 },
    academicInfo: { type: String, default: '', maxlength: 1500 },
    infrastructure: [{ type: String, trim: true }],
    facilities: [{ type: String, trim: true }],
    gallery: [
      {
        url: { type: String, required: true },
        caption: { type: String, default: '' },
        publicId: { type: String, default: '' },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    verificationDocuments: [
      {
        title: { type: String, required: true },
        docType: { type: String, default: 'recognition' },
        documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrivateDocument' },
        url: { type: String, required: true },
        publicId: { type: String, default: '' },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    jobTemplates: [
      {
        name: { type: String, required: true, trim: true, maxlength: 120 },
        position: { type: String, default: 'TGT Teacher' },
        subject: { type: String, default: '' },
        requiredQualification: { type: String, default: '' },
        experienceMin: { type: Number, default: 0 },
        experienceMax: { type: Number, default: 5 },
        salaryMin: { type: Number, default: 0 },
        salaryMax: { type: Number, default: 0 },
        salaryPeriod: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
        jobType: { type: String, default: 'Full Time' },
        description: { type: String, default: '' },
        requiredSkills: [{ type: String }],
        interviewProcess: { type: String, default: '' },
        screeningQuestions: [
          {
            question: { type: String, required: true, trim: true, maxlength: 300 },
            type: { type: String, enum: ['text', 'yes_no', 'number'], default: 'text' },
            required: { type: Boolean, default: true },
          },
        ],
        createdAt: { type: Date, default: Date.now },
      },
    ],

    isClaimed: { type: Boolean, default: false, index: true },
    isVerified: { type: Boolean, default: false, index: true },
    verificationStatus: {
      type: String,
      enum: Object.values(SCHOOL_VERIFICATION_STATUS),
      default: SCHOOL_VERIFICATION_STATUS.PENDING,
      index: true,
    },
    verifiedAt: { type: Date },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    rejectionReason: { type: String, default: '' },
    isFeatured: { type: Boolean, default: false, index: true },
    isSuspended: { type: Boolean, default: false, index: true },

    provenance: {
      source: { type: String, default: 'direct_registration' },
      importedAt: { type: Date },
      importedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      lastUpdatedSource: { type: String, default: '' },
      notes: { type: String, default: '' },
    },

    followersCount: { type: Number, default: 0 },
    profileViews: { type: Number, default: 0 },
    activeVacanciesCount: { type: Number, default: 0 },
    totalJobsPosted: { type: Number, default: 0 },
    averageRating: { type: Number, default: 0 },
    reviewsCount: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

schoolSchema.pre('save', function setNormalizedName(next) {
  if (this.name) {
    this.normalizedName = this.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  if (this.udiseCode === '' || this.udiseCode === null) {
    this.udiseCode = undefined;
  }
  next();
});

schoolSchema.methods.toPublicJSON = function toPublicJSON() {
  const obj = this.toObject ? this.toObject() : { ...this };
  delete obj.verificationDocuments;
  delete obj.jobTemplates;
  delete obj.provenance;
  delete obj.rejectionReason;
  delete obj.verifiedBy;
  return obj;
};

schoolSchema.index({ location: '2dsphere' }, { sparse: true });
schoolSchema.index({ normalizedName: 1, city: 1, state: 1 });
schoolSchema.index({ name: 'text', description: 'text', board: 'text', city: 'text', district: 'text', state: 'text' });
schoolSchema.index({ isDeleted: 1, isSuspended: 1, isVerified: -1, activeVacanciesCount: -1 });
schoolSchema.index({ verificationStatus: 1, createdAt: -1 });

module.exports = mongoose.model('School', schoolSchema);
