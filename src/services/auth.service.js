const env = require('../config/env');
const { User, TeacherProfile, School, SchoolMember, SchoolVerification } = require('../models');
const { ROLES, SCHOOL_MEMBER_ROLES, ACCOUNT_STATUS, SCHOOL_VERIFICATION_STATUS } = require('../constants/roles');
const { findCityCoords } = require('../constants/indiaMasterData');
const { isValidCoordPair, toGeoPoint } = require('../utils/geo');
const { generateUniqueSlug } = require('../utils/slugify');
const { generateReferralCode } = require('../utils/teacherId');
const { calculateProfileStrength } = require('../utils/profileStrength');
const { isUnsafeDisplayName, pickSafeDisplayName } = require('../utils/displayName');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  generateRandomToken,
  generateOtp,
} = require('../utils/jwt');
const AppError = require('../utils/AppError');
const { sendTemplatedEmail } = require('./email.service');
const { getSettings, allocateUniqueTeacherId } = require('./payment.service');

async function issueAuthTokens(user, userAgent = '') {
  const payload = { sub: String(user._id), role: user.role, email: user.email };
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  const tokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const existing = await User.findById(user._id).select('+refreshTokens');
  if (existing) {
    existing.refreshTokens = (existing.refreshTokens || [])
      .filter((t) => t.expiresAt > new Date())
      .slice(-4);
    existing.refreshTokens.push({ tokenHash, expiresAt, userAgent: String(userAgent).slice(0, 120) });
    existing.lastLoginAt = new Date();
    await existing.save();
  }

  return { accessToken, refreshToken };
}

async function resolveReferral(referralCode) {
  if (!referralCode) return null;
  const referrer = await User.findOne({ referralCode: String(referralCode).trim().toUpperCase() });
  if (referrer) {
    referrer.referralCount += 1;
    await referrer.save();
    return referrer._id;
  }
  return null;
}

async function registerTeacher(data, ipAddress = '') {
  const email = data.email.toLowerCase().trim();
  const exists = await User.findOne({ email });
  if (exists) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const passwordHash = await User.hashPassword(data.password);
  const verifyToken = generateRandomToken(20);
  const mobileOtp = generateOtp();
  const referredBy = await resolveReferral(data.referralCode);
  const initialConsents = {
    recruitmentProfile: true,
    emailNotifications: true,
    jobAlerts: true,
    analytics: false,
  };

  const settings = await getSettings();
  const isFree = Number(settings?.pricing?.teacherRegistrationFee ?? 0) <= 0;

  const user = await User.create({
    fullName: data.fullName,
    email,
    mobile: data.mobile,
    passwordHash,
    role: ROLES.TEACHER,
    accountStatus: isFree ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.PENDING_PAYMENT,
    registrationPaid: isFree,
    emailVerifyTokenHash: hashToken(verifyToken),
    emailVerifyExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    mobileOtpHash: hashToken(mobileOtp),
    mobileOtpExpiresAt: new Date(Date.now() + 15 * 60 * 1000),
    mobileOtpAttempts: 0,
    referralCode: generateReferralCode(data.fullName),
    referredBy,
    dpdpConsent: {
      privacyPolicyVersion: env.privacyPolicyVersion,
      termsVersion: env.termsVersion,
      consentedAt: new Date(),
      ipAddress,
      purposeConsents: initialConsents,
      consentHistory: [
        {
          action: 'granted',
          privacyPolicyVersion: env.privacyPolicyVersion,
          termsVersion: env.termsVersion,
          purposeConsents: initialConsents,
          ipAddress,
          recordedAt: new Date(),
        },
      ],
    },
  });

  const slug = await generateUniqueSlug(TeacherProfile, data.fullName);
  const coords = isValidCoordPair(data.lng, data.lat)
    ? [Number(data.lng), Number(data.lat)]
    : findCityCoords(data.state, data.city);
  const location = coords ? toGeoPoint(coords[0], coords[1]) : undefined;

  const teacherId = isFree ? await allocateUniqueTeacherId() : undefined;
  const profileData = {
    userId: user._id,
    teacherId,
    slug,
    fullName: data.fullName,
    dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined,
    gender: data.gender || '',
    state: data.state,
    district: data.district || '',
    city: data.city,
    completeAddress: data.completeAddress || '',
    currentLocationText: data.currentLocation || `${data.city}, ${data.state}`,
    preferredJobLocations: data.preferredJobLocations || [data.city],
    location,
    highestQualification: data.highestQualification || '',
    graduationDetails: data.graduationDetails || '',
    teachingQualification: data.teachingQualification || '',
    totalExperienceYears: Number(data.teachingExperience || 0),
    subjects: data.subjects || [],
    classes: data.classesInterestedIn || [],
    languages: data.languagesKnown || ['English', 'Hindi'],
    currentEmploymentStatus: data.currentEmploymentStatus || 'Actively Looking',
    headline: data.headline || `${(data.subjects || [])[0] || 'Educator'} | ${data.teachingQualification || data.highestQualification || 'Teacher'} in ${data.city}`,
  };

  profileData.profileCompletion = calculateProfileStrength(profileData).score;
  const profile = await TeacherProfile.create(profileData);

  await sendTemplatedEmail('emailVerification', user.email, {
    name: user.fullName,
    verifyUrl: `${env.emailBaseUrl}/verify-email?token=${verifyToken}`,
  });
  if (isFree) {
    await sendTemplatedEmail('teacherWelcome', user.email, {
      name: user.fullName,
      teacherId,
      dashboardUrl: `${env.emailBaseUrl}/teacher/dashboard`,
    });
  }

  return {
    user: user.toSafeJSON(),
    teacherProfile: profile.toPublicJSON(),
    teacherId: teacherId || null,
    devHints: env.isProd ? undefined : { emailVerifyToken: verifyToken, mobileOtp },
  };
}

async function registerSchool(data, ipAddress = '') {
  const email = data.email.toLowerCase().trim();
  const exists = await User.findOne({ email });
  if (exists) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  // Duplicate school detection (by UDISE or normalized name + city + state)
  if (data.udiseCode) {
    const dupUdise = await School.findOne({ udiseCode: data.udiseCode.trim() });
    if (dupUdise && dupUdise.isClaimed) {
      throw new AppError(
        `A school with UDISE code ${data.udiseCode} is already registered. Please use Claim School if this is your institution.`,
        409,
        'DUPLICATE_SCHOOL'
      );
    }
  }
  const normalizedName = data.schoolName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const dupName = await School.findOne({
    normalizedName,
    city: new RegExp(`^${data.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    state: new RegExp(`^${data.state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    isClaimed: true,
    isDeleted: false,
  });
  if (dupName) {
    throw new AppError(
      'A school with this name is already registered in this city. Contact support or submit a claim.',
      409,
      'DUPLICATE_SCHOOL'
    );
  }

  const passwordHash = await User.hashPassword(data.password);
  const verifyToken = generateRandomToken(20);
  const referredBy = await resolveReferral(data.referralCode);

  const initialConsents = {
    recruitmentProfile: true,
    emailNotifications: true,
    jobAlerts: false,
    analytics: false,
  };
  const settings = await getSettings();
  const isFree = Number(settings?.pricing?.schoolRegistrationFee ?? 0) <= 0;

  const user = await User.create({
    fullName: data.principalName || data.schoolName,
    email,
    mobile: data.mobile,
    passwordHash,
    role: ROLES.SCHOOL_ADMIN,
    accountStatus: isFree ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.PENDING_PAYMENT,
    registrationPaid: isFree,
    emailVerifyTokenHash: hashToken(verifyToken),
    emailVerifyExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    referralCode: generateReferralCode(data.schoolName),
    referredBy,
    dpdpConsent: {
      privacyPolicyVersion: env.privacyPolicyVersion,
      termsVersion: env.termsVersion,
      consentedAt: new Date(),
      ipAddress,
      purposeConsents: initialConsents,
      consentHistory: [
        {
          action: 'granted',
          privacyPolicyVersion: env.privacyPolicyVersion,
          termsVersion: env.termsVersion,
          purposeConsents: initialConsents,
          ipAddress,
          recordedAt: new Date(),
        },
      ],
    },
  });

  const slug = await generateUniqueSlug(School, data.schoolName);
  const coords = isValidCoordPair(data.lng, data.lat)
    ? [Number(data.lng), Number(data.lat)]
    : findCityCoords(data.state, data.city);
  const location = coords ? toGeoPoint(coords[0], coords[1]) : undefined;

  const school = await School.create({
    ownerUserId: user._id,
    name: data.schoolName,
    slug,
    email,
    mobile: data.mobile,
    schoolCategory: data.schoolCategory || '',
    board: data.board || 'CBSE',
    managementType: data.managementType || 'Private Unaided',
    state: data.state,
    district: data.district || '',
    city: data.city,
    address: data.completeAddress || '',
    pinCode: data.pinCode || '',
    location,
    website: data.website || '',
    principalName: data.principalName || '',
    establishmentYear: data.establishmentYear ? Number(data.establishmentYear) : undefined,
    registrationDetails: data.registrationDetails || '',
    udiseCode: data.udiseCode ? data.udiseCode.trim() : undefined,
    logo: data.logo || '',
    coverImage: data.coverImage || '',
    isClaimed: true,
    isVerified: false,
    verificationStatus: SCHOOL_VERIFICATION_STATUS.PENDING,
    provenance: { source: 'direct_registration' },
  });

  await SchoolMember.create({
    schoolId: school._id,
    userId: user._id,
    memberRole: SCHOOL_MEMBER_ROLES.OWNER,
    designation: 'Principal / School Owner',
    permissions: {
      canManageProfile: true,
      canManageJobs: true,
      canManageApplicants: true,
      canManagePosts: true,
      canManageTeam: true,
      canViewPayments: true,
    },
    status: 'active',
  });

  await SchoolVerification.create({
    schoolId: school._id,
    submittedBy: user._id,
    udiseCode: school.udiseCode || '',
    registrationDetails: school.registrationDetails || '',
    status: 'pending',
  });

  await sendTemplatedEmail('emailVerification', user.email, {
    name: school.name,
    verifyUrl: `${env.emailBaseUrl}/verify-email?token=${verifyToken}`,
  });
  if (isFree) {
    await sendTemplatedEmail('schoolWelcome', user.email, {
      schoolName: school.name,
      dashboardUrl: `${env.emailBaseUrl}/school/dashboard`,
    });
  }

  return {
    user: user.toSafeJSON(),
    school,
    devHints: env.isProd ? undefined : { emailVerifyToken: verifyToken },
  };
}

async function login({ email, password, userAgent = '' }) {
  const user = await User.findOne({ email: email.toLowerCase().trim(), isDeleted: false }).select('+passwordHash');
  if (!user) throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');

  const ok = await user.comparePassword(password);
  if (!ok) throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');

  if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    throw new AppError(
      `Your account has been suspended. ${user.suspendedReason || 'Contact support.'}`,
      403,
      'ACCOUNT_SUSPENDED'
    );
  }
  if (user.accountStatus === ACCOUNT_STATUS.DEACTIVATED) {
    throw new AppError('This account has been deactivated or deleted.', 403, 'ACCOUNT_DEACTIVATED');
  }

  const tokens = await issueAuthTokens(user, userAgent);
  const context = await getUserContext(user._id);
  return { ...tokens, ...context };
}

async function refreshAccessToken(refreshToken, userAgent = '') {
  if (!refreshToken) throw new AppError('Refresh token missing', 401, 'NO_REFRESH_TOKEN');
  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  const user = await User.findById(decoded.sub).select('+refreshTokens');
  if (!user || user.isDeleted) throw new AppError('User not found', 401, 'USER_NOT_FOUND');
  if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
    throw new AppError('Account suspended', 403, 'ACCOUNT_SUSPENDED');
  }
  if (user.accountStatus === ACCOUNT_STATUS.DEACTIVATED) {
    throw new AppError('Account deactivated', 403, 'ACCOUNT_DEACTIVATED');
  }

  const incomingHash = hashToken(refreshToken);
  const foundIdx = (user.refreshTokens || []).findIndex(
    (t) => t.tokenHash === incomingHash && t.expiresAt > new Date()
  );
  if (foundIdx === -1) {
    throw new AppError('Refresh token revoked or expired', 401, 'REFRESH_REVOKED');
  }

  // Rotate token
  user.refreshTokens.splice(foundIdx, 1);
  await user.save();

  const tokens = await issueAuthTokens(user, userAgent);
  return { ...tokens, user: user.toSafeJSON() };
}

async function logout(userId, refreshToken) {
  if (userId) {
    const user = await User.findById(userId).select('+refreshTokens');
    if (!user) return;
    if (refreshToken) {
      const incomingHash = hashToken(refreshToken);
      user.refreshTokens = (user.refreshTokens || []).filter((t) => t.tokenHash !== incomingHash);
    } else {
      user.refreshTokens = [];
    }
    await user.save();
    return;
  }
  if (refreshToken) {
    const incomingHash = hashToken(refreshToken);
    await User.updateOne(
      { 'refreshTokens.tokenHash': incomingHash },
      { $pull: { refreshTokens: { tokenHash: incomingHash } } }
    );
  }
}

async function verifyEmail(token) {
  const tokenHash = hashToken(token);
  const user = await User.findOne({
    emailVerifyTokenHash: tokenHash,
    emailVerifyExpiresAt: { $gt: new Date() },
  }).select('+emailVerifyTokenHash +emailVerifyExpiresAt');
  if (!user) throw new AppError('Invalid or expired verification link', 400, 'INVALID_TOKEN');

  user.emailVerified = true;
  user.emailVerifyTokenHash = undefined;
  user.emailVerifyExpiresAt = undefined;
  await user.save();
  return user.toSafeJSON();
}

async function sendMobileOtp(userId) {
  const user = await User.findById(userId).select('+mobileOtpHash +mobileOtpExpiresAt +mobileOtpAttempts');
  if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');
  const otp = generateOtp();
  user.mobileOtpHash = hashToken(otp);
  user.mobileOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
  user.mobileOtpAttempts = 0;
  await user.save();
  return { sent: true, devOtp: env.isProd ? undefined : otp };
}

async function verifyMobileOtp(userId, otp) {
  const user = await User.findById(userId).select('+mobileOtpHash +mobileOtpExpiresAt +mobileOtpAttempts');
  if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');
  if (!user.mobileOtpHash || user.mobileOtpExpiresAt < new Date()) {
    throw new AppError('OTP expired. Request a new one.', 400, 'OTP_EXPIRED');
  }
  if ((user.mobileOtpAttempts || 0) >= 5) {
    user.mobileOtpHash = undefined;
    user.mobileOtpExpiresAt = undefined;
    user.mobileOtpAttempts = 0;
    await user.save();
    throw new AppError('Too many failed OTP attempts. Please request a new OTP.', 429, 'OTP_LOCKED');
  }
  if (user.mobileOtpHash !== hashToken(String(otp).trim())) {
    user.mobileOtpAttempts = (user.mobileOtpAttempts || 0) + 1;
    await user.save();
    throw new AppError('Invalid OTP code', 400, 'INVALID_OTP');
  }
  user.mobileVerified = true;
  user.mobileOtpHash = undefined;
  user.mobileOtpExpiresAt = undefined;
  user.mobileOtpAttempts = 0;
  await user.save();
  return user.toSafeJSON();
}

async function forgotPassword(email) {
  const user = await User.findOne({ email: email.toLowerCase().trim(), isDeleted: false });
  if (!user) return { sent: true }; // Prevent email enumeration
  const token = generateRandomToken(24);
  user.passwordResetTokenHash = hashToken(token);
  user.passwordResetExpiresAt = new Date(Date.now() + 3600 * 1000);
  await user.save();

  await sendTemplatedEmail('passwordReset', user.email, {
    name: user.fullName,
    resetUrl: `${env.emailBaseUrl}/reset-password?token=${token}`,
  });

  return { sent: true, devResetToken: env.isProd ? undefined : token };
}

async function resetPassword(token, newPassword) {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+passwordResetTokenHash +passwordResetExpiresAt +refreshTokens');
  if (!user) throw new AppError('Invalid or expired password reset link', 400, 'INVALID_TOKEN');

  user.passwordHash = await User.hashPassword(newPassword);
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  user.refreshTokens = [];
  await user.save();
  return { reset: true };
}

async function getUserContext(userId) {
  const user = await User.findById(userId);
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');

  let teacherProfile = null;
  let school = null;
  let membership = null;

  if (user.role === ROLES.TEACHER) {
    teacherProfile = await TeacherProfile.findOne({ userId: user._id }).select('+completeAddress');
  } else if (user.role === ROLES.SCHOOL_ADMIN || user.role === ROLES.SCHOOL_RECRUITER) {
    membership = await SchoolMember.findOne({ userId: user._id, status: 'active' });
    if (membership) {
      school = await School.findById(membership.schoolId);
    } else if (user.role === ROLES.SCHOOL_ADMIN) {
      school = await School.findOne({ ownerUserId: user._id });
    }
  }

  if (isUnsafeDisplayName(user.fullName)) {
    const cleanName = pickSafeDisplayName([teacherProfile?.fullName, school?.principalName, school?.name], '');
    if (cleanName) {
      user.fullName = cleanName;
      await user.save();
    }
  }

  return {
    user: user.toSafeJSON(),
    teacherProfile,
    school,
    membership,
  };
}

module.exports = {
  registerTeacher,
  registerSchool,
  login,
  refreshAccessToken,
  logout,
  verifyEmail,
  sendMobileOtp,
  verifyMobileOtp,
  forgotPassword,
  resetPassword,
  getUserContext,
  issueAuthTokens,
};
