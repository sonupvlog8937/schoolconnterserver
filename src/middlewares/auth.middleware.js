const { verifyAccessToken } = require('../utils/jwt');
const { User, SchoolMember, School } = require('../models');
const { ROLES, ACCOUNT_STATUS } = require('../constants/roles');
const AppError = require('../utils/AppError');

function extractBearer(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

async function authenticate(req, res, next) {
  try {
    const token = extractBearer(req);
    if (!token) {
      throw new AppError('Authentication required', 401, 'AUTH_REQUIRED');
    }
    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.sub);
    if (!user || user.isDeleted) {
      throw new AppError('Account not found', 401, 'USER_NOT_FOUND');
    }
    if (user.accountStatus === ACCOUNT_STATUS.SUSPENDED) {
      throw new AppError('Account suspended', 403, 'ACCOUNT_SUSPENDED');
    }
    if (user.accountStatus === ACCOUNT_STATUS.DEACTIVATED) {
      throw new AppError('Account deactivated', 403, 'ACCOUNT_DEACTIVATED');
    }
    req.user = user;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError' || err.name === 'JsonWebTokenError') {
      return next(new AppError('Invalid or expired access token', 401, 'TOKEN_EXPIRED'));
    }
    return next(err);
  }
}

async function optionalAuth(req, res, next) {
  try {
    const token = extractBearer(req);
    if (!token) return next();
    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.sub);
    if (
      user &&
      !user.isDeleted &&
      user.accountStatus !== ACCOUNT_STATUS.SUSPENDED &&
      user.accountStatus !== ACCOUNT_STATUS.DEACTIVATED
    ) {
      req.user = user;
    }
  } catch {
    // Ignore invalid optional token
  }
  return next();
}

function requireActiveAccount(req, res, next) {
  if (!req.user) return next(new AppError('Authentication required', 401, 'AUTH_REQUIRED'));
  if (req.user.role === ROLES.SUPER_ADMIN) return next();
  if (req.user.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
    return next(
      new AppError(
        'Please complete your registration payment to activate your account.',
        402,
        'PAYMENT_REQUIRED'
      )
    );
  }
  return next();
}

async function attachSchoolContext(req, res, next) {
  if (!req.user) return next();
  if (req.user.role === ROLES.SCHOOL_ADMIN || req.user.role === ROLES.SCHOOL_RECRUITER) {
    const membership = await SchoolMember.findOne({ userId: req.user._id, status: 'active' });
    if (membership) {
      req.schoolMembership = membership;
      req.school = await School.findById(membership.schoolId);
    } else if (req.user.role === ROLES.SCHOOL_ADMIN) {
      req.school = await School.findOne({ ownerUserId: req.user._id });
    }
  }
  return next();
}

module.exports = { authenticate, optionalAuth, requireActiveAccount, attachSchoolContext };
