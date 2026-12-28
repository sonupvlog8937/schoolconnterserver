const mongoose = require('mongoose');

const systemSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'global', unique: true },
    platformName: { type: String, default: 'SchoolConnect India' },
    tagline: { type: String, default: "India's Dedicated School & Teacher Recruitment Network" },
    supportEmail: { type: String, default: 'support@schoolconnectindia.com' },
    pricing: {
      teacherRegistrationFee: { type: Number, default: 0 },
      schoolRegistrationFee: { type: Number, default: 0 },
      gstPercentage: { type: Number, default: 0 },
      taxInclusive: { type: Boolean, default: true },
      currency: { type: String, default: 'INR' },
      pricingTerms: {
        type: String,
        default:
          'Free registration (₹0). School verification badge is granted only after Admin authenticity review.',
      },
    },
    monetizationFlags: {
      enablePremiumSchoolPlans: { type: Boolean, default: false },
      enableFeaturedJobs: { type: Boolean, default: false },
      enableJobBoost: { type: Boolean, default: false },
      enableFeaturedSchools: { type: Boolean, default: false },
      enablePremiumTeacherProfile: { type: Boolean, default: false },
    },
    coupons: [
      {
        code: { type: String, required: true, uppercase: true, trim: true },
        discountType: { type: String, enum: ['flat', 'percent'], default: 'percent' },
        discountValue: { type: Number, required: true, min: 0 },
        applicableTo: { type: String, enum: ['all', 'teacher_registration', 'school_registration'], default: 'all' },
        maxUses: { type: Number, default: 100 },
        usedCount: { type: Number, default: 0 },
        expiresAt: { type: Date },
        isActive: { type: Boolean, default: true },
      },
    ],
    emailSettings: {
      fromName: { type: String, default: 'SchoolConnect India' },
      fromEmail: { type: String, default: 'noreply@schoolconnectindia.com' },
      enableWelcomeEmails: { type: Boolean, default: true },
      enableJobAlertEmails: { type: Boolean, default: true },
    },
    notificationSettings: {
      enableEmailDigest: { type: Boolean, default: true },
      enableDeadlineReminders: { type: Boolean, default: true },
      reminderDaysBefore: { type: Number, default: 3 },
    },
    masterDataOverrides: {
      extraBoards: [{ type: String }],
      extraCategories: [{ type: String }],
      extraSubjects: [{ type: String }],
      extraQualifications: [{ type: String }],
      extraJobCategories: [{ type: String }],
      extraStates: [{ type: String }],
    },
    seo: {
      metaTitle: { type: String, default: 'SchoolConnect India – Teaching Jobs & School Network' },
      metaDescription: {
        type: String,
        default:
          'Connect with verified CBSE, ICSE & State Board schools across India. Discover nearby teaching jobs, build your educator profile, and hire top teachers.',
      },
      keywords: { type: String, default: 'teaching jobs india, cbse school jobs, teacher recruitment, schoolconnect india' },
    },
    content: {
      termsAndConditions: {
        type: String,
        default:
          '## Terms & Conditions\n\nWelcome to SchoolConnect India. Teacher and school registration on SchoolConnect India is free (₹0). By registering, you agree to provide accurate identity and institutional information. School verification badges are granted solely after administrative authenticity verification. Misuse, fraudulent job postings, spam, or artificial engagement may result in account suspension.',
      },
      privacyPolicy: {
        type: String,
        default:
          '## Privacy Policy\n\nSchoolConnect India protects educator privacy. A teacher’s exact residential street address and precise GPS coordinates are never displayed publicly or shared in discovery listings—only city, district, state, and approximate distance in kilometres are shown. Contact details are shared only when permitted by the teacher’s visibility settings or during active job applications.',
      },
      aboutUs: {
        type: String,
        default:
          "SchoolConnect India is India's dedicated professional network and recruitment platform built exclusively for schools, teachers, and educational institutions across every state and union territory.",
      },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);
