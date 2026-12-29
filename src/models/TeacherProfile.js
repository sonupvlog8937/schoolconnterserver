const mongoose = require('mongoose');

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

const experienceSchema = new mongoose.Schema(
  {
    schoolName: { type: String, required: true, trim: true },
    roleTitle: { type: String, required: true, trim: true },
    subject: { type: String, trim: true },
    classesTaught: { type: String, trim: true },
    city: { type: String, trim: true },
    state: { type: String, trim: true },
    startDate: { type: String },
    endDate: { type: String },
    isCurrent: { type: Boolean, default: false },
    description: { type: String, maxlength: 1000 },
  },
  { _id: true }
);

const educationSchema = new mongoose.Schema(
  {
    degree: { type: String, required: true, trim: true },
    institution: { type: String, required: true, trim: true },
    specialization: { type: String, trim: true },
    yearOfPassing: { type: String, trim: true },
    percentageOrGrade: { type: String, trim: true },
  },
  { _id: true }
);

const certificationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    issuer: { type: String, trim: true },
    year: { type: String, trim: true },
    credentialId: { type: String, trim: true },
    documentUrl: { type: String, trim: true },
  },
  { _id: true }
);

const teacherProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    teacherId: { type: String, unique: true, sparse: true, index: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    fullName: { type: String, required: true, trim: true },
    dateOfBirth: { type: Date },
    gender: { type: String, enum: ['Male', 'Female', 'Non-binary', 'Prefer not to say', ''], default: '' },

    profilePicture: { type: String, default: '' },
    coverImage: { type: String, default: '' },
    headline: { type: String, default: '', maxlength: 180 },
    about: { type: String, default: '', maxlength: 2500 },

    state: { type: String, trim: true, index: true },
    district: { type: String, trim: true, index: true },
    city: { type: String, trim: true, index: true },
    // PRIVATE: Never exposed publicly or to schools in discovery APIs
    completeAddress: { type: String, default: '', select: false },
    currentLocationText: { type: String, default: '' },
    preferredJobLocations: [{ type: String, trim: true }],
    // PRIVATE: Used server-side only for $geoNear / Haversine approximate distance
    location: { type: geoPointSchema, required: false },

    highestQualification: { type: String, trim: true, index: true },
    graduationDetails: { type: String, trim: true, default: '' },
    teachingQualification: { type: String, trim: true, index: true },
    totalExperienceYears: { type: Number, default: 0, min: 0, max: 60, index: true },
    subjects: [{ type: String, trim: true, index: true }],
    classes: [{ type: String, trim: true }],
    languages: [{ type: String, trim: true }],
    currentEmploymentStatus: {
      type: String,
      enum: ['Currently Teaching', 'Open to Opportunities', 'Actively Looking', 'Fresher', 'On Career Break', ''],
      default: 'Actively Looking',
    },
    currentSchool: { type: String, default: '' },
    previousSchools: [{ type: String, trim: true }],

    education: [educationSchema],
    experience: [experienceSchema],
    certifications: [certificationSchema],
    skills: [{ type: String, trim: true }],
    achievements: [{ type: String, trim: true }],
    awards: [{ type: String, trim: true }],
    portfolioUrl: { type: String, default: '' },
    demoVideo: {
      url: { type: String, default: '' },
      title: { type: String, default: '', maxlength: 160 },
      subject: { type: String, default: '', maxlength: 80 },
      durationLabel: { type: String, default: '', maxlength: 40 },
      uploadedAt: { type: Date },
    },
    resumeTemplate: {
      type: String,
      enum: ['classic', 'modern', 'executive', 'minimal'],
      default: 'classic',
    },
    resume: {
      url: { type: String, default: '' },
      fileName: { type: String, default: '' },
      publicId: { type: String, default: '' },
      uploadedAt: { type: Date },
      extractedText: { type: String, default: '' },
    },
    resumeAnalysis: {
      score: { type: Number, default: 0 },
      strengths: [String],
      suggestions: [String],
      detectedSubjects: [String],
      analyzedAt: Date,
    },

    preferredSalaryMin: { type: Number, default: 0 },
    preferredSalaryMax: { type: Number, default: 0 },
    availabilityStatus: {
      type: String,
      enum: ['Immediate', 'Within 15 Days', 'Within 30 Days', 'Next Academic Session', 'Not Looking'],
      default: 'Immediate',
    },
    openToWork: { type: Boolean, default: true, index: true },
    isCredentialsVerified: { type: Boolean, default: false, index: true },
    verificationStatus: {
      type: String,
      enum: ['unverified', 'pending', 'verified', 'rejected'],
      default: 'unverified',
      index: true,
    },
    verifiedBadges: [{ type: String }],
    verificationDocuments: [
      {
        docType: {
          type: String,
          enum: ['govt_id', 'ctet', 'stet', 'bed', 'deled', 'degree', 'experience_letter', 'other'],
          required: true,
        },
        title: { type: String, required: true, trim: true, maxlength: 140 },
        documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrivateDocument' },
        url: { type: String, required: true },
        status: { type: String, enum: ['pending', 'verified', 'rejected'], default: 'pending' },
        adminRemarks: { type: String, default: '' },
        uploadedAt: { type: Date, default: Date.now },
        reviewedAt: { type: Date },
      },
    ],
    verificationNotes: { type: String, default: '' },

    visibilitySettings: {
      publicProfile: { type: Boolean, default: true },
      showEmailToSchools: { type: Boolean, default: false },
      showMobileToSchools: { type: Boolean, default: false },
      showSalaryPreference: { type: Boolean, default: true },
      allowMessagesFromSchools: { type: Boolean, default: true },
    },

    savedSearches: [
      {
        label: { type: String, required: true },
        filters: { type: mongoose.Schema.Types.Mixed, default: {} },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    jobAlerts: [
      {
        label: { type: String, required: true },
        subject: { type: String, default: '' },
        category: { type: String, default: '' },
        state: { type: String, default: '' },
        city: { type: String, default: '' },
        minSalary: { type: Number, default: 0 },
        frequency: { type: String, enum: ['instant', 'daily', 'weekly'], default: 'instant' },
        isActive: { type: Boolean, default: true },
        createdAt: { type: Date, default: Date.now },
      },
    ],

    profileCompletion: { type: Number, default: 0, min: 0, max: 100 },
    profileViews: { type: Number, default: 0 },
    recentVisitors: [
      {
        visitorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        visitorName: { type: String, default: '' },
        visitorRole: { type: String, default: '' },
        schoolName: { type: String, default: '' },
        visitedAt: { type: Date, default: Date.now },
      },
    ],
    followersCount: { type: Number, default: 0 },
    followingCount: { type: Number, default: 0 },
    connectionsCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

teacherProfileSchema.index({ location: '2dsphere' }, { sparse: true });
teacherProfileSchema.index({ fullName: 'text', headline: 'text', subjects: 'text', skills: 'text', city: 'text', state: 'text' });
teacherProfileSchema.index({ 'visibilitySettings.publicProfile': 1, isCredentialsVerified: -1, profileCompletion: -1 });
teacherProfileSchema.index({ state: 1, city: 1, openToWork: 1 });

teacherProfileSchema.methods.toPublicJSON = function toPublicJSON(distanceKm = null) {
  return {
    _id: this._id,
    userId: this.userId,
    teacherId: this.teacherId,
    slug: this.slug,
    fullName: this.fullName,
    gender: this.gender,
    profilePicture: this.profilePicture,
    coverImage: this.coverImage,
    headline: this.headline,
    about: this.about,
    // Privacy-safe location only: never completeAddress or raw coordinates
    state: this.state,
    district: this.district,
    city: this.city,
    approxDistanceKm: distanceKm,
    preferredJobLocations: this.preferredJobLocations,
    highestQualification: this.highestQualification,
    graduationDetails: this.graduationDetails,
    teachingQualification: this.teachingQualification,
    totalExperienceYears: this.totalExperienceYears,
    subjects: this.subjects,
    classes: this.classes,
    languages: this.languages,
    currentEmploymentStatus: this.currentEmploymentStatus,
    currentSchool: this.currentSchool,
    previousSchools: this.previousSchools,
    education: this.education,
    experience: this.experience,
    // Strip private document URLs and credential IDs from public profile
    certifications: (this.certifications || []).map((c) => ({
      _id: c._id,
      title: c.title,
      issuer: c.issuer,
      year: c.year,
    })),
    skills: this.skills,
    achievements: this.achievements,
    awards: this.awards,
    portfolioUrl: this.portfolioUrl,
    demoVideo: this.demoVideo?.url
      ? {
          url: this.demoVideo.url,
          title: this.demoVideo.title || '',
          subject: this.demoVideo.subject || '',
          durationLabel: this.demoVideo.durationLabel || '',
          uploadedAt: this.demoVideo.uploadedAt || null,
        }
      : null,
    preferredSalaryMin: this.visibilitySettings?.showSalaryPreference ? this.preferredSalaryMin : undefined,
    preferredSalaryMax: this.visibilitySettings?.showSalaryPreference ? this.preferredSalaryMax : undefined,
    availabilityStatus: this.availabilityStatus,
    openToWork: this.openToWork,
    isCredentialsVerified: this.isCredentialsVerified,
    verificationStatus: this.verificationStatus || 'unverified',
    verifiedBadges: this.verifiedBadges || [],
    profileCompletion: this.profileCompletion,
    profileViews: this.profileViews,
    followersCount: this.followersCount,
    followingCount: this.followingCount,
    connectionsCount: this.connectionsCount,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('TeacherProfile', teacherProfileSchema);
