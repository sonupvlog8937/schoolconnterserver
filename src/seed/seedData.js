const env = require('../config/env');
const {
  User,
  Admin,
  SystemSettings,
  TeacherProfile,
  School,
  SchoolMember,
  SchoolVerification,
  Job,
  JobApplication,
  Post,
  Comment,
  Like,
  Follow,
  Connection,
  Conversation,
  Message,
  Payment,
  Notification,
} = require('../models');
const { ROLES, SCHOOL_MEMBER_ROLES, ACCOUNT_STATUS, SCHOOL_VERIFICATION_STATUS } = require('../constants/roles');
const { buildJobFingerprint } = require('../services/spam.service');
const { calculateProfileStrength } = require('../utils/profileStrength');
const { generateReceiptNumber, generateReferralCode } = require('../utils/teacherId');
const { ensureReferenceData } = require('../services/referenceData.service');

async function seedDatabase({ silent = false } = {}) {
  if (env.isProd) {
    throw new Error('Refusing to run demo seedData in production environment');
  }
  await ensureReferenceData();
  const existingAdmin = await User.findOne({ email: env.adminEmail.toLowerCase() });
  if (existingAdmin && (await School.countDocuments()) > 0) {
    if (!silent) console.log('[Seed] Database already seeded. Skipping.');
    return { skipped: true };
  }

  // 1. System Settings
  await SystemSettings.findOneAndUpdate(
    { key: 'global' },
    {
      $setOnInsert: {
        key: 'global',
        pricing: {
          teacherRegistrationFee: 0,
          schoolRegistrationFee: 0,
          gstPercentage: 0,
          taxInclusive: true,
          currency: 'INR',
          pricingTerms:
            'Free registration (₹0). School verification badge is granted only after Admin authenticity review.',
        },
        coupons: [
          {
            code: 'WELCOME50',
            discountType: 'percent',
            discountValue: 50,
            applicableTo: 'all',
            maxUses: 500,
            isActive: true,
          },
          {
            code: 'SCHOOLFREE',
            discountType: 'flat',
            discountValue: 99,
            applicableTo: 'school_registration',
            maxUses: 50,
            isActive: true,
          },
        ],
      },
    },
    { upsert: true, new: true }
  );

  // 2. Super Admin
  const adminPasswordHash = await User.hashPassword(env.adminPassword);
  const adminUser =
    existingAdmin ||
    (await User.create({
      fullName: env.adminName,
      email: env.adminEmail.toLowerCase(),
      mobile: '9999999999',
      passwordHash: adminPasswordHash,
      role: ROLES.SUPER_ADMIN,
      accountStatus: ACCOUNT_STATUS.ACTIVE,
      registrationPaid: true,
      emailVerified: true,
      mobileVerified: true,
      referralCode: 'SCIADMIN',
    }));

  await Admin.findOneAndUpdate(
    { userId: adminUser._id },
    { userId: adminUser._id, title: 'Super Admin', department: 'Platform Operations' },
    { upsert: true }
  );

  // 3. Seed Schools across India (Verified, Pending, and Unclaimed UDISE directory entry)
  const schoolsSeed = [
    {
      email: 'hr@abcpublicschoolpatna.edu.in',
      principalName: 'Dr. Rameshwar Prasad',
      name: 'ABC Public School, Patna',
      slug: 'abc-public-school-patna',
      board: 'CBSE',
      schoolCategory: 'Senior Secondary School (1-12)',
      managementType: 'Private Unaided',
      state: 'Bihar',
      district: 'Patna',
      city: 'Patna',
      address: 'Boring Road Crossing, Patna, Bihar 800001',
      pinCode: '800001',
      coords: [85.1145, 25.611],
      website: 'https://abcpublicschoolpatna.edu.in',
      establishmentYear: 2004,
      udiseCode: '10280100101',
      totalTeachers: 68,
      totalStudents: 1450,
      isClaimed: true,
      isVerified: true,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.VERIFIED,
      isFeatured: true,
      description:
        'ABC Public School Patna is a premier CBSE Senior Secondary institution known for academic excellence, robotics labs, Olympiad coaching, and holistic student development across Bihar.',
      facilities: ['Smart Classrooms', 'Science Laboratories', 'Computer & Robotics Lab', 'Library', 'Sports Ground', 'Transport / School Bus', 'CCTV & Security'],
      classesOffered: ['Playgroup / Nursery', 'LKG / UKG', 'Class 1-5 (Primary)', 'Class 6-8 (Middle)', 'Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=ABC&backgroundColor=0a66c2',
    },
    {
      email: 'careers@stxaviersgaya.edu.in',
      principalName: 'Sister Mary Joseph',
      name: "St. Xavier's Academy, Gaya",
      slug: 'st-xaviers-academy-gaya',
      board: 'ICSE',
      schoolCategory: 'Senior Secondary School (1-12)',
      managementType: 'Minority Institution',
      state: 'Bihar',
      district: 'Gaya',
      city: 'Gaya',
      address: 'Station Road, Civil Lines, Gaya, Bihar 823001',
      pinCode: '823001',
      coords: [85.0002, 24.7914],
      website: 'https://stxaviersgaya.edu.in',
      establishmentYear: 1998,
      udiseCode: '10340200215',
      totalTeachers: 52,
      totalStudents: 1120,
      isClaimed: true,
      isVerified: true,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.VERIFIED,
      description:
        'A leading ICSE school in South Bihar focused on values-based education, English fluency, and STEM innovation.',
      facilities: ['Smart Classrooms', 'Library', 'Science Laboratories', 'Indoor Auditorium', 'Art & Music Studio'],
      classesOffered: ['Class 1-5 (Primary)', 'Class 6-8 (Middle)', 'Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=SXG&backgroundColor=059669',
    },
    {
      email: 'recruitment@dpsindiranagar.edu.in',
      principalName: 'Ananya Deshmukh',
      name: 'Delhi Public World School, Bengaluru',
      slug: 'delhi-public-world-school-bengaluru',
      board: 'CBSE',
      schoolCategory: 'International School',
      managementType: 'Trust / Society Run',
      state: 'Karnataka',
      district: 'Bengaluru Urban',
      city: 'Bengaluru',
      address: '100 Feet Road, Indiranagar, Bengaluru, Karnataka 560038',
      pinCode: '560038',
      coords: [77.6412, 12.9784],
      website: 'https://dpwsbengaluru.edu.in',
      establishmentYear: 2012,
      udiseCode: '29200100991',
      totalTeachers: 94,
      totalStudents: 1900,
      isClaimed: true,
      isVerified: true,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.VERIFIED,
      isFeatured: true,
      description:
        'An innovation-first CBSE & IB-pathway institution in Bengaluru empowering educators with modern digital classrooms and global pedagogy.',
      facilities: ['Smart Classrooms', 'Computer & Robotics Lab', 'Wi-Fi Campus', 'Sports Ground', 'Indoor Auditorium', 'Cafeteria'],
      classesOffered: ['Playgroup / Nursery', 'Class 1-5 (Primary)', 'Class 6-8 (Middle)', 'Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=DPB&backgroundColor=7c3aed',
    },
    {
      email: 'jobs@sunrisejaipur.edu.in',
      principalName: 'Vikram Singh Rathore',
      name: 'Sunrise Heritage School, Jaipur',
      slug: 'sunrise-heritage-school-jaipur',
      board: 'CBSE',
      schoolCategory: 'Residential / Boarding School',
      managementType: 'Private Unaided',
      state: 'Rajasthan',
      district: 'Jaipur',
      city: 'Jaipur',
      address: 'Vaishali Nagar, Jaipur, Rajasthan 302021',
      pinCode: '302021',
      coords: [75.7418, 26.9124],
      website: 'https://sunrisejaipur.edu.in',
      establishmentYear: 2010,
      udiseCode: '08120100442',
      totalTeachers: 46,
      totalStudents: 920,
      isClaimed: true,
      isVerified: true,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.VERIFIED,
      description:
        'Combining Rajasthani heritage with modern CBSE academics, residential mentorship, and national-level sports programs.',
      facilities: ['Hostel / Boarding', 'Sports Ground', 'Smart Classrooms', 'Science Laboratories', 'Medical Room'],
      classesOffered: ['Class 1-5 (Primary)', 'Class 6-8 (Middle)', 'Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=SHJ&backgroundColor=d97706',
    },
    {
      email: 'hr@brightfuturejehanabad.edu.in',
      principalName: 'Manoj Kumar Verma',
      name: 'Bright Future Public School, Jehanabad',
      slug: 'bright-future-public-school-jehanabad',
      board: 'CBSE',
      schoolCategory: 'Secondary School (1-10)',
      managementType: 'Private Unaided',
      state: 'Bihar',
      district: 'Jehanabad',
      city: 'Jehanabad',
      address: 'Court Area, Jehanabad, Bihar 804408',
      pinCode: '804408',
      coords: [84.9879, 25.2121],
      establishmentYear: 2018,
      udiseCode: '10370100088',
      totalTeachers: 24,
      totalStudents: 480,
      isClaimed: true,
      isVerified: false,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.PENDING,
      description:
        'Growing CBSE-pattern secondary school in Jehanabad seeking passionate educators for primary and secondary wings.',
      facilities: ['Smart Classrooms', 'Library', 'Transport / School Bus'],
      classesOffered: ['Playgroup / Nursery', 'Class 1-5 (Primary)', 'Class 6-8 (Middle)', 'Class 9-10 (Secondary)'],
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=BFJ&backgroundColor=0891b2',
    },
    {
      email: null,
      name: 'Kendriya Model High School, Mumbai (Directory)',
      slug: 'kendriya-model-high-school-mumbai',
      board: 'Maharashtra State Board',
      schoolCategory: 'Secondary School (1-10)',
      managementType: 'Private Aided',
      state: 'Maharashtra',
      district: 'Mumbai Suburban',
      city: 'Mumbai',
      address: 'Andheri West, Mumbai, Maharashtra 400053',
      pinCode: '400053',
      coords: [72.8347, 19.1197],
      udiseCode: '27220100511',
      isClaimed: false,
      isVerified: false,
      verificationStatus: SCHOOL_VERIFICATION_STATUS.UNCLAIMED,
      description: 'Imported school directory listing awaiting official claim and verification by the school administration.',
      logo: 'https://api.dicebear.com/7.x/initials/svg?seed=KMH&backgroundColor=64748b',
    },
  ];

  const schoolPassHash = await User.hashPassword('School@123');
  const createdSchools = [];

  for (const s of schoolsSeed) {
    let ownerUser = null;
    if (s.email) {
      ownerUser = await User.create({
        fullName: s.principalName,
        email: s.email,
        mobile: '9876543210',
        passwordHash: schoolPassHash,
        role: ROLES.SCHOOL_ADMIN,
        accountStatus: ACCOUNT_STATUS.ACTIVE,
        registrationPaid: true,
        emailVerified: true,
        referralCode: generateReferralCode(s.name),
      });
    }

    const school = await School.create({
      ownerUserId: ownerUser?._id,
      name: s.name,
      slug: s.slug,
      email: s.email || undefined,
      mobile: '9876543210',
      schoolCategory: s.schoolCategory,
      board: s.board,
      managementType: s.managementType,
      state: s.state,
      district: s.district,
      city: s.city,
      address: s.address,
      pinCode: s.pinCode,
      location: { type: 'Point', coordinates: s.coords },
      website: s.website || '',
      principalName: s.principalName || '',
      establishmentYear: s.establishmentYear,
      udiseCode: s.udiseCode,
      totalTeachers: s.totalTeachers || 0,
      totalStudents: s.totalStudents || 0,
      logo: s.logo,
      description: s.description,
      facilities: s.facilities || [],
      classesOffered: s.classesOffered || [],
      isClaimed: s.isClaimed,
      isVerified: s.isVerified,
      verificationStatus: s.verificationStatus,
      verifiedAt: s.isVerified ? new Date() : undefined,
      verifiedBy: s.isVerified ? adminUser._id : undefined,
      isFeatured: Boolean(s.isFeatured),
      provenance: {
        source: s.isClaimed ? 'direct_registration' : 'udise_directory_seed',
      },
    });

    if (ownerUser) {
      await SchoolMember.create({
        schoolId: school._id,
        userId: ownerUser._id,
        memberRole: SCHOOL_MEMBER_ROLES.OWNER,
        designation: 'Principal / Owner',
        status: 'active',
        permissions: {
          canManageProfile: true,
          canManageJobs: true,
          canManageApplicants: true,
          canManagePosts: true,
          canManageTeam: true,
          canViewPayments: true,
        },
      });

      const payment = await Payment.create({
        userId: ownerUser._id,
        schoolId: school._id,
        purpose: 'school_registration',
        baseAmount: 99,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 99,
        amountPaise: 9900,
        razorpayOrderId: `order_seed_school_${school.slug.slice(0, 12)}`,
        razorpayPaymentId: `pay_seed_school_${school.slug.slice(0, 12)}`,
        receiptNumber: generateReceiptNumber(),
        mode: 'dev_sandbox',
        status: 'paid',
        paidAt: new Date(),
      });
      ownerUser.registrationPaymentId = payment._id;
      await ownerUser.save();

      await SchoolVerification.create({
        schoolId: school._id,
        submittedBy: ownerUser._id,
        udiseCode: school.udiseCode,
        status: school.isVerified ? 'approved' : 'pending',
        reviewedBy: school.isVerified ? adminUser._id : undefined,
        reviewedAt: school.isVerified ? new Date() : undefined,
      });
    }

    createdSchools.push(school);
  }

  // 4. Seed Teachers across India
  const teachersSeed = [
    {
      fullName: 'Sonu Kumar',
      slug: 'sonu-kumar',
      teacherId: 'SCI-T-2026-00001',
      email: 'sonu.kumar@example.com',
      mobile: '9801000001',
      headline: 'Senior Mathematics Teacher (TGT/PGT) | M.Sc. Math + B.Ed | CTET Qualified',
      about: 'Passionate Mathematics educator with 4+ years of experience preparing CBSE Classes 9–12 students for board exams and Olympiads using visual problem-solving.',
      state: 'Bihar',
      district: 'Patna',
      city: 'Patna',
      coords: [85.1376, 25.5941],
      highestQualification: 'M.Sc.',
      graduationDetails: 'B.Sc. Mathematics (Hons), Patna University',
      teachingQualification: 'B.Ed',
      totalExperienceYears: 4,
      subjects: ['Mathematics', 'Physics'],
      classes: ['Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      languages: ['English', 'Hindi'],
      skills: ['CBSE Curriculum', 'Board Exam Mentoring', 'Smart Board Teaching', 'Olympiad Coaching'],
      certifications: [{ title: 'CTET Paper II Qualified', issuer: 'CBSE', year: '2022' }],
      achievements: ['98% average board score for Class 10 Mathematics batch (2025)'],
      preferredSalaryMin: 22000,
      preferredSalaryMax: 35000,
      isCredentialsVerified: true,
      currentSchool: 'Nalanda Public Academy, Patna',
      preferredJobLocations: ['Patna', 'Gaya', 'New Delhi', 'Bengaluru'],
    },
    {
      fullName: 'Priya Sharma',
      slug: 'priya-sharma',
      teacherId: 'SCI-T-2026-00002',
      email: 'priya.sharma@example.com',
      mobile: '9801000002',
      headline: 'English Literature & Communication Educator | M.A. English + B.Ed',
      about: 'Dedicated English educator specializing in interactive reading workshops, debate coaching, and ICSE/CBSE literature.',
      state: 'Bihar',
      district: 'Gaya',
      city: 'Gaya',
      coords: [85.01, 24.80],
      highestQualification: 'M.A.',
      teachingQualification: 'B.Ed',
      totalExperienceYears: 6,
      subjects: ['English', 'Social Science'],
      classes: ['Class 6-8 (Middle)', 'Class 9-10 (Secondary)'],
      languages: ['English', 'Hindi'],
      skills: ['Creative Writing', 'Debate & Elocution', 'ICSE Assessment'],
      certifications: [{ title: 'STET Bihar Qualified', issuer: 'BSEB', year: '2023' }],
      preferredSalaryMin: 20000,
      preferredSalaryMax: 32000,
      isCredentialsVerified: true,
      preferredJobLocations: ['Gaya', 'Patna'],
    },
    {
      fullName: 'Arjun Nair',
      slug: 'arjun-nair',
      teacherId: 'SCI-T-2026-00003',
      email: 'arjun.nair@example.com',
      mobile: '9801000003',
      headline: 'Computer Science & Python Educator | MCA + B.Ed | Robotics Mentor',
      about: 'Empowering senior secondary students with Python, SQL, AI fundamentals, and robotics labs.',
      state: 'Karnataka',
      district: 'Bengaluru Urban',
      city: 'Bengaluru',
      coords: [77.5946, 12.9716],
      highestQualification: 'MCA / M.Tech',
      teachingQualification: 'B.Ed',
      totalExperienceYears: 5,
      subjects: ['Computer Science', 'Informatics Practices'],
      classes: ['Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      languages: ['English', 'Malayalam', 'Hindi'],
      skills: ['Python', 'SQL', 'Robotics Lab', 'LMS Administration'],
      preferredSalaryMin: 40000,
      preferredSalaryMax: 60000,
      isCredentialsVerified: true,
      preferredJobLocations: ['Bengaluru', 'Kochi', 'Hyderabad'],
    },
    {
      fullName: 'Neha Verma',
      slug: 'neha-verma',
      teacherId: 'SCI-T-2026-00004',
      email: 'neha.verma@example.com',
      mobile: '9801000004',
      headline: 'Primary & Nursery Educator (PRT) | D.El.Ed + Montessori Trained',
      about: 'Warm, patient early-years educator skilled in phonics, activity-based learning, and child psychology.',
      state: 'Rajasthan',
      district: 'Jaipur',
      city: 'Jaipur',
      coords: [75.7873, 26.9124],
      highestQualification: 'B.A.',
      teachingQualification: 'D.El.Ed / BTC',
      totalExperienceYears: 3,
      subjects: ['All Subjects (PRT / Nursery)', 'English', 'Environmental Studies (EVS)'],
      classes: ['Playgroup / Nursery', 'LKG / UKG', 'Class 1-5 (Primary)'],
      languages: ['Hindi', 'English'],
      skills: ['Phonics', 'Activity-Based Learning', 'Classroom Management'],
      preferredSalaryMin: 15000,
      preferredSalaryMax: 24000,
      isCredentialsVerified: false,
      preferredJobLocations: ['Jaipur', 'Kota'],
    },
    {
      fullName: 'Dr. Kavita Iyer',
      slug: 'dr-kavita-iyer',
      teacherId: 'SCI-T-2026-00005',
      email: 'kavita.iyer@example.com',
      mobile: '9801000005',
      headline: 'Academic Coordinator & PGT Physics | Ph.D. Physics + M.Ed',
      about: 'Academic leader with 12+ years transforming school science labs and mentoring teachers under NEP 2020.',
      state: 'Delhi',
      district: 'New Delhi',
      city: 'New Delhi',
      coords: [77.209, 28.6139],
      highestQualification: 'Ph.D.',
      teachingQualification: 'M.Ed',
      totalExperienceYears: 12,
      subjects: ['Physics', 'Science'],
      classes: ['Class 11-12 (Senior Secondary)'],
      languages: ['English', 'Hindi', 'Tamil'],
      skills: ['NEP 2020 Curriculum', 'Teacher Training', 'JEE/NEET Foundation'],
      preferredSalaryMin: 55000,
      preferredSalaryMax: 85000,
      isCredentialsVerified: true,
      preferredJobLocations: ['New Delhi', 'Gurugram', 'Noida', 'Bengaluru'],
    },
  ];

  const teacherPassHash = await User.hashPassword('Teacher@123');
  const createdTeachers = [];

  for (const t of teachersSeed) {
    const user = await User.create({
      fullName: t.fullName,
      email: t.email,
      mobile: t.mobile,
      passwordHash: teacherPassHash,
      role: ROLES.TEACHER,
      accountStatus: ACCOUNT_STATUS.ACTIVE,
      registrationPaid: true,
      emailVerified: true,
      mobileVerified: true,
      referralCode: generateReferralCode(t.fullName),
    });

    const profileData = {
      userId: user._id,
      teacherId: t.teacherId,
      slug: t.slug,
      fullName: t.fullName,
      profilePicture: `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(t.fullName)}&backgroundColor=0a66c2`,
      headline: t.headline,
      about: t.about,
      state: t.state,
      district: t.district,
      city: t.city,
      completeAddress: 'Private residential address (never exposed publicly)',
      currentLocationText: `${t.city}, ${t.state}`,
      preferredJobLocations: t.preferredJobLocations,
      location: { type: 'Point', coordinates: t.coords },
      highestQualification: t.highestQualification,
      graduationDetails: t.graduationDetails || '',
      teachingQualification: t.teachingQualification,
      totalExperienceYears: t.totalExperienceYears,
      subjects: t.subjects,
      classes: t.classes,
      languages: t.languages,
      skills: t.skills,
      certifications: t.certifications || [],
      achievements: t.achievements || [],
      currentSchool: t.currentSchool || '',
      preferredSalaryMin: t.preferredSalaryMin,
      preferredSalaryMax: t.preferredSalaryMax,
      availabilityStatus: 'Immediate',
      openToWork: true,
      isCredentialsVerified: t.isCredentialsVerified,
      profileViews: Math.floor(40 + Math.random() * 180),
      resume: {
        url: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
        fileName: `${t.slug}-resume.pdf`,
        uploadedAt: new Date(),
      },
    };
    profileData.profileCompletion = calculateProfileStrength(profileData).score;
    const profile = await TeacherProfile.create(profileData);

    const payment = await Payment.create({
      userId: user._id,
      purpose: 'teacher_registration',
      baseAmount: 9,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 9,
      amountPaise: 900,
      razorpayOrderId: `order_seed_t_${t.slug}`,
      razorpayPaymentId: `pay_seed_t_${t.slug}`,
      receiptNumber: generateReceiptNumber(),
      mode: 'dev_sandbox',
      status: 'paid',
      paidAt: new Date(),
    });
    user.registrationPaymentId = payment._id;
    await user.save();

    createdTeachers.push({ user, profile });
  }

  // 5. Seed Hiring Vacancies (Jobs)
  const [abcPatna, stXaviersGaya, dpsBengaluru, sunriseJaipur, brightJehanabad] = createdSchools;
  const futureDays = (d) => new Date(Date.now() + d * 86400000);

  const jobsSeed = [
    {
      school: abcPatna,
      title: 'Mathematics Teacher (TGT)',
      slug: 'abc-public-school-patna-mathematics-teacher-tgt',
      position: 'TGT Teacher',
      subject: 'Mathematics',
      vacancies: 5,
      requiredQualification: 'B.Sc / M.Sc + B.Ed',
      experienceMin: 1,
      experienceMax: 5,
      salaryMin: 18000,
      salaryMax: 30000,
      jobType: 'Full Time',
      classesToTeach: ['Class 6-8 (Middle)', 'Class 9-10 (Secondary)'],
      description: 'We are looking for energetic Mathematics teachers to teach CBSE Classes 6 to 10 with strong conceptual clarity and board-exam preparation expertise.',
      requiredSkills: ['CBSE Curriculum', 'Problem Solving', 'Smart Classroom'],
      interviewProcess: 'Demo Class (20 min) + Principal Interview',
      deadline: futureDays(45),
      isFeatured: true,
    },
    {
      school: abcPatna,
      title: 'PGT Physics Teacher',
      slug: 'abc-public-school-patna-pgt-physics-teacher',
      position: 'PGT Teacher',
      subject: 'Physics',
      vacancies: 2,
      requiredQualification: 'M.Sc Physics + B.Ed',
      experienceMin: 3,
      experienceMax: 10,
      salaryMin: 32000,
      salaryMax: 48000,
      jobType: 'Permanent',
      classesToTeach: ['Class 11-12 (Senior Secondary)'],
      description: 'Teach Class 11 & 12 Physics including practical lab supervision and JEE foundation mentoring.',
      requiredSkills: ['Lab Management', 'Board Preparation', 'JEE Foundation'],
      deadline: futureDays(30),
    },
    {
      school: stXaviersGaya,
      title: 'English Literature Teacher',
      slug: 'st-xaviers-academy-gaya-english-literature-teacher',
      position: 'Subject Teacher',
      subject: 'English',
      vacancies: 3,
      requiredQualification: 'B.A / M.A English + B.Ed',
      experienceMin: 2,
      experienceMax: 7,
      salaryMin: 20000,
      salaryMax: 32000,
      jobType: 'Full Time',
      classesToTeach: ['Class 6-8 (Middle)', 'Class 9-10 (Secondary)'],
      description: 'ICSE school in Gaya seeking passionate English teachers fluent in spoken English and literary analysis.',
      requiredSkills: ['Spoken English', 'ICSE Curriculum', 'Debate Coaching'],
      deadline: futureDays(35),
    },
    {
      school: dpsBengaluru,
      title: 'Computer Science & Robotics Educator',
      slug: 'dpws-bengaluru-computer-science-robotics-educator',
      position: 'Computer Teacher',
      subject: 'Computer Science',
      vacancies: 2,
      requiredQualification: 'MCA / B.Tech / M.Sc CS + B.Ed preferred',
      experienceMin: 2,
      experienceMax: 8,
      salaryMin: 42000,
      salaryMax: 65000,
      jobType: 'Full Time',
      classesToTeach: ['Class 9-10 (Secondary)', 'Class 11-12 (Senior Secondary)'],
      description: 'Lead our Python, SQL, and Robotics Innovation Lab for high school students in Bengaluru.',
      requiredSkills: ['Python', 'SQL', 'Robotics', 'AI Basics'],
      deadline: futureDays(40),
      isFeatured: true,
    },
    {
      school: sunriseJaipur,
      title: 'Primary & Nursery Teacher (PRT)',
      slug: 'sunrise-heritage-school-jaipur-primary-nursery-teacher',
      position: 'PRT Teacher',
      subject: 'All Subjects (PRT / Nursery)',
      vacancies: 4,
      requiredQualification: 'Graduation + D.El.Ed / NTT / B.Ed',
      experienceMin: 0,
      experienceMax: 5,
      salaryMin: 16000,
      salaryMax: 25000,
      jobType: 'Full Time',
      classesToTeach: ['Playgroup / Nursery', 'LKG / UKG', 'Class 1-5 (Primary)'],
      description: 'Join our joyful primary wing in Jaipur. Freshers with strong phonics and activity-based teaching skills are welcome.',
      requiredSkills: ['Phonics', 'Child Psychology', 'Art & Craft'],
      deadline: futureDays(25),
    },
    {
      school: brightJehanabad,
      title: 'Science & Mathematics Teacher',
      slug: 'bright-future-jehanabad-science-mathematics-teacher',
      position: 'TGT Teacher',
      subject: 'Science',
      vacancies: 2,
      requiredQualification: 'B.Sc + B.Ed / D.El.Ed',
      experienceMin: 0,
      experienceMax: 4,
      salaryMin: 12000,
      salaryMax: 20000,
      jobType: 'Full Time',
      classesToTeach: ['Class 6-8 (Middle)'],
      description: 'Seeking enthusiastic Science & Math teachers from Jehanabad and nearby districts.',
      requiredSkills: ['Lesson Planning', 'Hindi & English Medium'],
      deadline: futureDays(20),
    },
  ];

  const createdJobs = [];
  for (const j of jobsSeed) {
    const job = await Job.create({
      schoolId: j.school._id,
      postedBy: j.school.ownerUserId,
      title: j.title,
      slug: j.slug,
      position: j.position,
      subject: j.subject,
      vacancies: j.vacancies,
      requiredQualification: j.requiredQualification,
      experienceMin: j.experienceMin,
      experienceMax: j.experienceMax,
      salaryMin: j.salaryMin,
      salaryMax: j.salaryMax,
      salaryPeriod: 'monthly',
      jobType: j.jobType,
      classesToTeach: j.classesToTeach,
      description: j.description,
      requiredSkills: j.requiredSkills,
      interviewProcess: j.interviewProcess || 'Shortlisting + Demo Class + Interview',
      board: j.school.board,
      schoolCategory: j.school.schoolCategory,
      state: j.school.state,
      district: j.school.district,
      city: j.school.city,
      addressLabel: `${j.school.city}, ${j.school.state}`,
      location: j.school.location,
      deadline: j.deadline,
      status: 'open',
      isFeatured: Boolean(j.isFeatured),
      fingerprintHash: buildJobFingerprint({
        schoolId: j.school._id,
        title: j.title,
        subject: j.subject,
        city: j.school.city,
      }),
    });
    createdJobs.push(job);
    await School.findByIdAndUpdate(j.school._id, {
      $inc: { activeVacanciesCount: 1, totalJobsPosted: 1 },
    });
  }

  // 6. Seed Sample Applications across ATS pipeline
  const [sonu, priya, arjun] = createdTeachers;
  const app1 = await JobApplication.create({
    jobId: createdJobs[0]._id,
    schoolId: abcPatna._id,
    teacherProfileId: sonu.profile._id,
    userId: sonu.user._id,
    resumeUrl: sonu.profile.resume.url,
    resumeFileName: sonu.profile.resume.fileName,
    coverLetter: 'I have 4 years of CBSE Class 9–10 Mathematics teaching experience in Patna and would love to contribute to ABC Public School.',
    experienceSummary: '4 years CBSE Mathematics',
    qualificationSummary: 'M.Sc Mathematics + B.Ed + CTET Qualified',
    expectedSalary: 26000,
    status: 'shortlisted',
    statusHistory: [
      { status: 'applied', note: 'Submitted application', updatedBy: sonu.user._id },
      { status: 'viewed', note: 'Reviewed by HR', updatedBy: abcPatna.ownerUserId },
      { status: 'shortlisted', note: 'Strong board exam track record', updatedBy: abcPatna.ownerUserId },
    ],
    matchScore: 95,
    matchReasons: ['Strong subject match (Mathematics)', 'Qualification matches requirement', 'Very close to your location'],
  });
  await Job.findByIdAndUpdate(createdJobs[0]._id, { $inc: { applicationsCount: 1 } });

  await JobApplication.create({
    jobId: createdJobs[2]._id,
    schoolId: stXaviersGaya._id,
    teacherProfileId: priya.profile._id,
    userId: priya.user._id,
    resumeUrl: priya.profile.resume.url,
    coverLetter: 'Passionate ICSE English educator based in Gaya with 6 years of experience.',
    expectedSalary: 25000,
    status: 'interview_scheduled',
    interviewDetails: {
      mode: 'in_person',
      scheduledAt: futureDays(3),
      locationOrLink: 'Principal Office, Civil Lines Campus, Gaya',
      interviewerName: 'Sister Mary Joseph',
      instructions: 'Please bring original B.Ed certificates and prepare a 15-minute poetry demo class.',
    },
    matchScore: 92,
    statusHistory: [
      { status: 'applied', note: 'Submitted application', updatedBy: priya.user._id },
      { status: 'interview_scheduled', note: 'Demo class scheduled', updatedBy: stXaviersGaya.ownerUserId },
    ],
  });
  await Job.findByIdAndUpdate(createdJobs[2]._id, { $inc: { applicationsCount: 1 } });

  await JobApplication.create({
    jobId: createdJobs[3]._id,
    schoolId: dpsBengaluru._id,
    teacherProfileId: arjun.profile._id,
    userId: arjun.user._id,
    resumeUrl: arjun.profile.resume.url,
    coverLetter: 'Experienced Computer Science & Robotics Lab educator in Bengaluru.',
    expectedSalary: 52000,
    status: 'applied',
    matchScore: 96,
    statusHistory: [{ status: 'applied', note: 'Submitted application', updatedBy: arjun.user._id }],
  });
  await Job.findByIdAndUpdate(createdJobs[3]._id, { $inc: { applicationsCount: 1 } });

  // 7. Seed Social Feed Posts (Hiring, Achievement, Announcement, Educator Discussion)
  const post1 = await Post.create({
    authorUserId: abcPatna.ownerUserId,
    authorType: 'school',
    schoolId: abcPatna._id,
    postType: 'hiring',
    title: 'ABC Public School, Patna is Hiring Mathematics Teachers!',
    content:
      'ABC Public School is Hiring!\n\nPosition: Mathematics Teacher (TGT)\nVacancies: 5\nQualification: B.Sc / M.Sc + B.Ed\nExperience: 1–5 Years\nSalary: ₹18,000–₹30,000 / month\nLocation: Boring Road, Patna, Bihar\n\nApply directly on SchoolConnect India. Demo classes start next week!',
    subjects: ['Mathematics'],
    tags: ['hiring', 'mathematics', 'patna', 'cbse'],
    jobId: createdJobs[0]._id,
    state: 'Bihar',
    district: 'Patna',
    city: 'Patna',
    location: abcPatna.location,
    isAuthorVerified: true,
    likesCount: 18,
    commentsCount: 2,
    sharesCount: 5,
    engagementScore: 47.5,
  });

  const post2 = await Post.create({
    authorUserId: sonu.user._id,
    authorType: 'teacher',
    teacherProfileId: sonu.profile._id,
    postType: 'achievement',
    title: '98% Board Average in Class 10 Mathematics!',
    content:
      'Thrilled to share that our Class 10 batch achieved a 98% average in Mathematics with 14 students scoring 100/100! Visual concept mapping and weekly doubt clinics made all the difference. Happy to share my lesson plan template with fellow educators.',
    subjects: ['Mathematics'],
    tags: ['cbse', 'mathematics', 'teachingtips', 'achievement'],
    state: 'Bihar',
    district: 'Patna',
    city: 'Patna',
    location: sonu.profile.location,
    isAuthorVerified: true,
    likesCount: 24,
    commentsCount: 1,
    sharesCount: 4,
    engagementScore: 45.5,
  });

  await Post.create({
    authorUserId: dpsBengaluru.ownerUserId,
    authorType: 'school',
    schoolId: dpsBengaluru._id,
    postType: 'hiring',
    title: 'Hiring Computer Science & Robotics Educator – Bengaluru',
    content:
      'We are expanding our Innovation & AI Lab! Seeking an inspiring Computer Science educator fluent in Python, SQL, and hands-on robotics mentoring. Salary ₹42,000–₹65,000/month. Educators from across India are welcome to apply.',
    subjects: ['Computer Science'],
    tags: ['hiring', 'bengaluru', 'computerscience', 'robotics'],
    jobId: createdJobs[3]._id,
    state: 'Karnataka',
    district: 'Bengaluru Urban',
    city: 'Bengaluru',
    location: dpsBengaluru.location,
    isAuthorVerified: true,
    likesCount: 31,
    commentsCount: 0,
    sharesCount: 9,
    engagementScore: 71.5,
  });

  await Post.create({
    authorUserId: stXaviersGaya.ownerUserId,
    authorType: 'school',
    schoolId: stXaviersGaya._id,
    postType: 'announcement',
    title: 'Annual Science & Literature Exhibition 2027',
    content:
      "St. Xavier's Academy Gaya successfully hosted 450+ student projects celebrating science, literature, and sustainability. Proud of our dedicated teaching faculty!",
    subjects: ['Science', 'English'],
    tags: ['gaya', 'icse', 'exhibition'],
    state: 'Bihar',
    district: 'Gaya',
    city: 'Gaya',
    location: stXaviersGaya.location,
    isAuthorVerified: true,
    likesCount: 15,
    commentsCount: 0,
    sharesCount: 2,
    engagementScore: 24,
  });

  // Nested comments on post1
  const c1 = await Comment.create({
    postId: post1._id,
    authorUserId: priya.user._id,
    content: 'Great opportunity for Mathematics educators in Bihar! Sharing with my network.',
  });
  await Comment.create({
    postId: post1._id,
    authorUserId: abcPatna.ownerUserId,
    parentCommentId: c1._id,
    content: 'Thank you Priya! We also have upcoming openings in English next quarter.',
  });
  await Comment.create({
    postId: post2._id,
    authorUserId: arjun.user._id,
    content: 'Congratulations Sonu! Concept mapping works wonders in programming classes too.',
  });
  await Like.create({ userId: sonu.user._id, targetType: 'post', targetId: post1._id });

  // 8. Seed Follows & Connections
  await Follow.create({ followerUserId: sonu.user._id, targetType: 'school', targetSchoolId: abcPatna._id });
  await School.findByIdAndUpdate(abcPatna._id, { $inc: { followersCount: 1 } });
  await Follow.create({ followerUserId: priya.user._id, targetType: 'school', targetSchoolId: stXaviersGaya._id });
  await School.findByIdAndUpdate(stXaviersGaya._id, { $inc: { followersCount: 1 } });

  await Connection.create({
    requesterId: sonu.user._id,
    recipientId: priya.user._id,
    status: 'accepted',
    acceptedAt: new Date(),
  });
  await TeacherProfile.updateMany(
    { _id: { $in: [sonu.profile._id, priya.profile._id] } },
    { $inc: { connectionsCount: 1 } }
  );

  // 9. Seed Conversation & Messages
  const convo = await Conversation.create({
    participants: [sonu.user._id, abcPatna.ownerUserId],
    initiatedBy: abcPatna.ownerUserId,
    schoolId: abcPatna._id,
    jobId: createdJobs[0]._id,
    applicationId: app1._id,
    status: 'active',
    lastMessageText: 'Your profile is shortlisted! Would you be available for a demo class this Friday?',
    lastMessageAt: new Date(),
    lastMessageSenderId: abcPatna.ownerUserId,
    unreadCounts: new Map([[String(sonu.user._id), 1]]),
  });
  await Message.create({
    conversationId: convo._id,
    senderId: abcPatna.ownerUserId,
    text: 'Hello Sonu, thank you for applying for Mathematics Teacher (TGT) at ABC Public School Patna. Your profile is shortlisted! Would you be available for a demo class this Friday?',
    readBy: [abcPatna.ownerUserId],
  });

  // 10. Seed Notifications
  await Notification.create([
    {
      userId: sonu.user._id,
      type: 'application_shortlisted',
      title: 'Application Shortlisted!',
      message: 'ABC Public School, Patna shortlisted your application for Mathematics Teacher (TGT).',
      link: '/teacher/dashboard/applications',
      actorUserId: abcPatna.ownerUserId,
    },
    {
      userId: abcPatna.ownerUserId,
      type: 'new_application',
      title: 'New Application Received',
      message: 'Sonu Kumar applied for Mathematics Teacher (TGT) (95% match).',
      link: `/school/dashboard/applicants?jobId=${createdJobs[0]._id}`,
      actorUserId: sonu.user._id,
    },
  ]);

  if (!silent) {
    console.log('[Seed] SchoolConnect India seeded successfully!');
    console.log('  Super Admin : admin@schoolconnectindia.com / Admin@12345');
    console.log('  Teacher     : sonu.kumar@example.com / Teacher@123');
    console.log('  School      : hr@abcpublicschoolpatna.edu.in / School@123');
  }
  return { skipped: false };
}

if (require.main === module) {
  const { connectDB, disconnectDB } = require('../config/db');
  connectDB()
    .then(() => seedDatabase())
    .then(() => disconnectDB())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { seedDatabase };
