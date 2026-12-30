const { z } = require('zod');
const { JOB_CATEGORIES, JOB_TYPES } = require('../constants/indiaMasterData');

function hasPasswordOrEmailInName(name, password) {
  const n = String(name || '').trim();
  if (!n) return null;
  if (n.includes('@')) return 'contains_at';
  const p = String(password || '').trim();
  if (p.length >= 6 && n.toLowerCase().includes(p.toLowerCase())) return 'matches_password';
  return null;
}

const safeUrlOptional = z
  .string()
  .trim()
  .optional()
  .refine(
    (v) => {
      if (!v) return true;
      if (v.startsWith('/')) return !v.startsWith('//');
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must start with http://, https://, or /' }
  );

const registerTeacherSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(120),
    email: z.string().trim().email('Valid email address is required'),
    mobile: z.string().trim().min(10, 'Valid 10-digit mobile number is required').max(15),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(8),
    dateOfBirth: z.string().optional(),
    gender: z.string().optional(),
    state: z.string().trim().min(2, 'State is required'),
    district: z.string().trim().optional(),
    city: z.string().trim().min(2, 'City is required'),
    completeAddress: z.string().trim().optional(),
    currentLocation: z.string().trim().optional(),
    preferredJobLocations: z.array(z.string()).optional(),
    lat: z.union([z.number(), z.string()]).optional(),
    lng: z.union([z.number(), z.string()]).optional(),
    highestQualification: z.string().trim().min(1, 'Highest qualification is required'),
    graduationDetails: z.string().trim().optional(),
    teachingQualification: z.string().trim().optional(),
    teachingExperience: z.union([z.number(), z.string()]).optional(),
    subjects: z.array(z.string()).optional(),
    classesInterestedIn: z.array(z.string()).optional(),
    languagesKnown: z.array(z.string()).optional(),
    currentEmploymentStatus: z.string().optional(),
    headline: z.string().optional(),
    referralCode: z.string().optional(),
    dpdpConsentAccepted: z.boolean().optional(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .superRefine((d, ctx) => {
    if (hasPasswordOrEmailInName(d.fullName, d.password)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fullName'],
        message: 'Full name cannot contain your password or "@"',
      });
    }
  });

const registerSchoolSchema = z.object({
  schoolName: z.string().trim().min(2, 'Official school name is required').max(180),
  email: z.string().trim().email('Valid official email is required'),
  mobile: z.string().trim().min(10, 'Valid mobile number is required').max(15),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  schoolCategory: z.string().trim().optional(),
  board: z.string().trim().min(2, 'School board is required'),
  managementType: z.string().trim().optional(),
  state: z.string().trim().min(2, 'State is required'),
  district: z.string().trim().optional(),
  city: z.string().trim().min(2, 'City is required'),
  completeAddress: z.string().trim().min(4, 'Complete school address is required'),
  pinCode: z.string().trim().optional(),
  lat: z.union([z.number(), z.string(), z.null()]).optional(),
  lng: z.union([z.number(), z.string(), z.null()]).optional(),
  website: safeUrlOptional,
  principalName: z.string().trim().optional(),
  establishmentYear: z.union([z.number(), z.string()]).optional(),
  registrationDetails: z.string().trim().optional(),
  udiseCode: z.string().trim().optional(),
  logo: safeUrlOptional,
  coverImage: safeUrlOptional,
  referralCode: z.string().optional(),
  dpdpConsentAccepted: z.boolean().optional(),
}).superRefine((d, ctx) => {
  if (hasPasswordOrEmailInName(d.schoolName, d.password)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['schoolName'],
      message: 'School name cannot contain your password or "@"',
    });
  }
  if (hasPasswordOrEmailInName(d.principalName, d.password)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['principalName'],
      message: 'Principal name cannot contain your password or "@"',
    });
  }
  const hasLat = d.lat !== undefined && d.lat !== null && String(d.lat).trim() !== '';
  const hasLng = d.lng !== undefined && d.lng !== null && String(d.lng).trim() !== '';
  if (!hasLat && !hasLng) return;
  if (!hasLat || !hasLng) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [!hasLat ? 'lat' : 'lng'],
      message: 'Please provide both Latitude and Longitude coordinates',
    });
    return;
  }
  const nLat = Number(d.lat);
  const nLng = Number(d.lng);
  if (!Number.isFinite(nLat) || nLat < -90 || nLat > 90) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lat'],
      message: 'Latitude must be between -90 and 90',
    });
  }
  if (!Number.isFinite(nLng) || nLng < -180 || nLng > 180) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lng'],
      message: 'Longitude must be between -180 and 180',
    });
  }
  if (nLat === 0 && nLng === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lat'],
      message: 'Coordinates cannot both be 0',
    });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const createJobSchema = z
  .object({
    title: z.string().trim().min(3, 'Job title is required').max(160),
    position: z.enum(JOB_CATEGORIES),
    subject: z.string().trim().min(2, 'Subject is required'),
    vacancies: z.coerce.number().int().min(1).max(500),
    requiredQualification: z.string().trim().min(2, 'Qualification is required'),
    experienceMin: z.coerce.number().min(0).default(0),
    experienceMax: z.coerce.number().min(0).default(10),
    preferredGender: z.string().optional(),
    genderJustification: z.string().optional(),
    salaryMin: z.coerce.number().min(0).default(0),
    salaryMax: z.coerce.number().min(0).default(0),
    salaryPeriod: z.enum(['monthly', 'annual']).default('monthly'),
    jobType: z.enum(JOB_TYPES).default('Full Time'),
    classesToTeach: z.array(z.string()).optional(),
    description: z.string().trim().min(15, 'Please provide a detailed job description'),
    requiredSkills: z.array(z.string()).optional(),
    screeningQuestions: z
      .array(
        z.object({
          question: z.string().trim().min(3).max(300),
          type: z.enum(['text', 'yes_no', 'number']).default('text'),
          required: z.boolean().default(true),
        })
      )
      .max(8)
      .optional(),
    interviewProcess: z.string().optional(),
    contactEmail: z.string().trim().email().optional().or(z.literal('')),
    contactPhone: z.string().optional(),
    deadline: z
      .string()
      .min(4, 'Application deadline is required')
      .refine((v) => !Number.isNaN(new Date(v).getTime()), {
        message: 'Deadline must be a valid date',
      }),
    allowReapplication: z.boolean().optional(),
    publishAsPost: z.boolean().optional(),
  })
  .refine((d) => d.experienceMax >= d.experienceMin, {
    message: 'Maximum experience must be greater than or equal to minimum experience',
    path: ['experienceMax'],
  })
  .refine((d) => d.salaryMax === 0 || d.salaryMax >= d.salaryMin, {
    message: 'Maximum salary must be greater than or equal to minimum salary',
    path: ['salaryMax'],
  });

const applyJobSchema = z.object({
  coverLetter: z.string().max(3000).optional(),
  experienceSummary: z.string().max(1500).optional(),
  qualificationSummary: z.string().max(1000).optional(),
  expectedSalary: z.coerce.number().min(0).optional(),
  resumeUrl: safeUrlOptional,
  resumeFileName: z.string().optional(),
  screeningAnswers: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(300),
        answer: z.string().max(1000).optional().default(''),
      })
    )
    .optional(),
  additionalDocuments: z
    .array(z.object({ title: z.string(), url: safeUrlOptional }))
    .optional(),
});

const createPostSchema = z.object({
  postType: z
    .enum(['text', 'image', 'multi_image', 'video', 'hiring', 'announcement', 'achievement'])
    .default('text'),
  title: z.string().max(200).optional(),
  content: z.string().trim().min(2, 'Post content cannot be empty').max(4000),
  media: z
    .array(
      z.object({
        url: safeUrlOptional,
        mediaType: z.enum(['image', 'video']).default('image'),
        publicId: z.string().optional(),
      })
    )
    .optional(),
  tags: z.array(z.string()).optional(),
  subjects: z.array(z.string()).optional(),
  jobId: z.string().optional(),
});

const commentSchema = z.object({
  content: z.string().trim().min(1, 'Comment cannot be empty').max(1500),
  parentCommentId: z.string().nullable().optional(),
});

const reportSchema = z.object({
  targetType: z.enum(['post', 'comment', 'job', 'school', 'user', 'conversation']),
  targetId: z.string().min(1),
  reason: z.enum(['spam', 'fraud_fake_job', 'harassment', 'misleading_info', 'inappropriate_content', 'duplicate', 'other']),
  description: z.string().max(1000).optional(),
});

const consentUpdateSchema = z.object({
  purposeConsents: z.object({
    recruitmentProfile: z.boolean().optional(),
    emailNotifications: z.boolean().optional(),
    jobAlerts: z.boolean().optional(),
    analytics: z.boolean().optional(),
  }),
});

const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Password is required to confirm account deletion'),
  confirmation: z.literal('DELETE', {
    errorMap: () => ({ message: 'Type DELETE to confirm permanent account deletion' }),
  }),
  reason: z.string().max(500).optional(),
});

module.exports = {
  safeUrlOptional,
  registerTeacherSchema,
  registerSchoolSchema,
  loginSchema,
  createJobSchema,
  applyJobSchema,
  createPostSchema,
  commentSchema,
  reportSchema,
  consentUpdateSchema,
  deleteAccountSchema,
};
