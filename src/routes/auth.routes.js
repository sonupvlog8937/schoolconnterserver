const router = require('express').Router();
const authService = require('../services/auth.service');
const { authenticate, optionalAuth } = require('../middlewares/auth.middleware');
const { validate } = require('../middlewares/validate.middleware');
const { authLimiter } = require('../middlewares/rateLimit.middleware');
const { registerTeacherSchema, registerSchoolSchema, loginSchema } = require('../validators');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const { setRefreshCookie, clearRefreshCookie } = require('../utils/jwt');
const { recordAudit } = require('../middlewares/audit.middleware');
const { User } = require('../models');
const AppError = require('../utils/AppError');

router.post(
  '/register/teacher',
  authLimiter,
  validate(registerTeacherSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.registerTeacher(req.body, req.ip || '');
    const tokens = await authService.issueAuthTokens(
      await User.findById(result.user._id),
      req.headers['user-agent']
    );
    setRefreshCookie(res, tokens.refreshToken);
    await recordAudit({
      req: { ...req, user: result.user },
      action: 'teacher_registered',
      entityType: 'user',
      entityId: result.user._id,
    });
    const isMobile = req.headers['x-client-platform'] === 'mobile';
    return sendSuccess(res, {
      status: 201,
      message:
        result.user.accountStatus === 'active'
          ? 'Teacher account created and activated for free!'
          : 'Teacher account created. Please complete registration payment to activate.',
      data: {
        ...result,
        accessToken: tokens.accessToken,
        ...(isMobile ? { refreshToken: tokens.refreshToken } : {}),
      },
    });
  })
);

router.post(
  '/register/school',
  authLimiter,
  validate(registerSchoolSchema),
  asyncHandler(async (req, res) => {
    const result = await authService.registerSchool(req.body, req.ip || '');
    const tokens = await authService.issueAuthTokens(
      await User.findById(result.user._id),
      req.headers['user-agent']
    );
    setRefreshCookie(res, tokens.refreshToken);
    await recordAudit({
      req: { ...req, user: result.user },
      action: 'school_registered',
      entityType: 'school',
      entityId: result.school._id,
    });
    const isMobile = req.headers['x-client-platform'] === 'mobile';
    return sendSuccess(res, {
      status: 201,
      message:
        result.user.accountStatus === 'active'
          ? 'School account created for free and submitted for Admin verification.'
          : 'School account created. Complete registration payment to activate your portal and submit for Admin verification.',
      data: {
        ...result,
        accessToken: tokens.accessToken,
        ...(isMobile ? { refreshToken: tokens.refreshToken } : {}),
      },
    });
  })
);

router.post(
  '/login',
  authLimiter,
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    try {
      const result = await authService.login({
        email: req.body.email,
        password: req.body.password,
        userAgent: req.headers['user-agent'],
      });
      setRefreshCookie(res, result.refreshToken);
      await recordAudit({
        req: { ...req, user: result.user },
        action: 'login_success',
        entityType: 'user',
        entityId: result.user._id,
      });
      const isMobile = req.headers['x-client-platform'] === 'mobile';
      return sendSuccess(res, {
        message: 'Login successful',
        data: {
          accessToken: result.accessToken,
          ...(isMobile ? { refreshToken: result.refreshToken } : {}),
          user: result.user,
          teacherProfile: result.teacherProfile,
          school: result.school,
          membership: result.membership,
        },
      });
    } catch (err) {
      await recordAudit({
        req,
        action: 'login_failed',
        entityType: 'auth',
        description: `Failed login for ${String(req.body.email || '').toLowerCase()}`,
      });
      throw err;
    }
  })
);

router.post(
  '/refresh',
  authLimiter,
  asyncHandler(async (req, res) => {
    const incoming = req.cookies?.sci_refresh || req.body?.refreshToken;
    const result = await authService.refreshAccessToken(incoming, req.headers['user-agent']);
    setRefreshCookie(res, result.refreshToken);
    const isMobile = req.headers['x-client-platform'] === 'mobile';
    return sendSuccess(res, {
      message: 'Token refreshed',
      data: {
        accessToken: result.accessToken,
        ...(isMobile ? { refreshToken: result.refreshToken } : {}),
        user: result.user,
      },
    });
  })
);

router.post(
  '/logout',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const incoming = req.cookies?.sci_refresh || req.body?.refreshToken;
    await authService.logout(req.user?._id || null, incoming);
    clearRefreshCookie(res);
    if (req.user) {
      await recordAudit({
        req,
        action: 'logout',
        entityType: 'user',
        entityId: req.user._id,
      });
    }
    return sendSuccess(res, { message: 'Logged out successfully' });
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const context = await authService.getUserContext(req.user._id);
    return sendSuccess(res, { data: context });
  })
);

router.put(
  '/preferences',
  authenticate,
  asyncHandler(async (req, res) => {
    const updates = {};
    if (req.body.preferredLanguage && ['en', 'hi'].includes(req.body.preferredLanguage)) {
      updates.preferredLanguage = req.body.preferredLanguage;
    }
    if (req.body.notificationPreferences && typeof req.body.notificationPreferences === 'object') {
      const np = req.body.notificationPreferences;
      const safeNp = {};
      ['inApp', 'email', 'jobAlerts', 'applications', 'social', 'messages'].forEach((k) => {
        if (typeof np[k] === 'boolean') safeNp[`notificationPreferences.${k}`] = np[k];
      });
      Object.assign(updates, safeNp);
    }
    const user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true });
    return sendSuccess(res, { message: 'Preferences updated', data: user.toSafeJSON() });
  })
);

router.put(
  '/change-password',
  authenticate,
  authLimiter,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 8) {
      throw new AppError('Current password and a new password (min 8 chars) are required', 400, 'VALIDATION_ERROR');
    }
    const user = await User.findById(req.user._id).select('+passwordHash +refreshTokens');
    const ok = await user.comparePassword(currentPassword);
    if (!ok) throw new AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
    user.passwordHash = await User.hashPassword(newPassword);
    // Revoke all active refresh tokens on password change
    user.refreshTokens = [];
    await user.save();
    clearRefreshCookie(res);
    await recordAudit({ req, action: 'password_changed', entityType: 'user', entityId: user._id });
    return sendSuccess(res, { message: 'Password updated successfully. Please sign in again on other devices.' });
  })
);

router.post(
  '/verify-email',
  authLimiter,
  asyncHandler(async (req, res) => {
    const token = req.body.token || req.query.token;
    if (!token) throw new AppError('Verification token required', 400, 'MISSING_TOKEN');
    const user = await authService.verifyEmail(token);
    return sendSuccess(res, { message: 'Email verified successfully', data: user });
  })
);

router.post(
  '/mobile-otp/send',
  authenticate,
  authLimiter,
  asyncHandler(async (req, res) => {
    const result = await authService.sendMobileOtp(req.user._id);
    return sendSuccess(res, { message: 'OTP sent to your registered mobile number', data: result });
  })
);

router.post(
  '/mobile-otp/verify',
  authenticate,
  authLimiter,
  asyncHandler(async (req, res) => {
    const user = await authService.verifyMobileOtp(req.user._id, req.body.otp);
    return sendSuccess(res, { message: 'Mobile number verified successfully', data: user });
  })
);

router.post(
  '/forgot-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    if (!req.body.email) throw new AppError('Email is required', 400, 'MISSING_EMAIL');
    const result = await authService.forgotPassword(req.body.email);
    return sendSuccess(res, {
      message: 'If that email exists, a password reset link has been sent.',
      data: result,
    });
  })
);

router.post(
  '/reset-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token, newPassword } = req.body;
    if (!token || !newPassword || newPassword.length < 8) {
      throw new AppError('Valid token and new password (min 8 chars) are required', 400, 'VALIDATION_ERROR');
    }
    await authService.resetPassword(token, newPassword);
    await recordAudit({ req, action: 'password_reset', entityType: 'auth' });
    return sendSuccess(res, { message: 'Password reset successful. Please log in.' });
  })
);

module.exports = router;
