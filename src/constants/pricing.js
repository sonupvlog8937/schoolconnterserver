const PRICING_DEFAULTS = Object.freeze({
  teacherRegistrationFee: 0,
  schoolRegistrationFee: 0,
  currency: 'INR',
  gstPercentage: 0,
  taxInclusive: true,
  termsSummary:
    'Teacher and school registration on SchoolConnect India is 100% free (₹0). School verification badges are granted only after Admin authenticity checks.',
});

const PAYMENT_PURPOSE = Object.freeze({
  TEACHER_REGISTRATION: 'teacher_registration',
  SCHOOL_REGISTRATION: 'school_registration',
  SUBSCRIPTION: 'subscription',
  JOB_BOOST: 'job_boost',
  FEATURED_SCHOOL: 'featured_school',
});

module.exports = {
  PRICING_DEFAULTS,
  PAYMENT_PURPOSE,
};
