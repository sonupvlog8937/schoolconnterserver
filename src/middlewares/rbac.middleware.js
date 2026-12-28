const AppError = require('../utils/AppError');
const { SchoolMember, School } = require('../models');
const { ROLES } = require('../constants/roles');

function authorizeRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return next(new AppError('Authentication required', 401, 'AUTH_REQUIRED'));
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError('You do not have permission to perform this action', 403, 'FORBIDDEN'));
    }
    return next();
  };
}

function authorizeSchoolAccess(requiredPermission = null) {
  return async (req, res, next) => {
    try {
      if (!req.user) return next(new AppError('Authentication required', 401, 'AUTH_REQUIRED'));

      if (req.user.role === ROLES.SUPER_ADMIN) {
        const targetSchoolId = req.params.schoolId || req.query.schoolId || req.body?.schoolId;
        if (!targetSchoolId) {
          return next(new AppError('schoolId is required when accessing school-scoped endpoints as admin', 400, 'SCHOOL_ID_REQUIRED'));
        }
        const school = await School.findById(targetSchoolId);
        if (!school || school.isDeleted) {
          return next(new AppError('School not found', 404, 'SCHOOL_NOT_FOUND'));
        }
        req.school = school;
        return next();
      }

      if (req.user.role !== ROLES.SCHOOL_ADMIN && req.user.role !== ROLES.SCHOOL_RECRUITER) {
        return next(new AppError('School recruiter access required', 403, 'FORBIDDEN'));
      }

      const membership = await SchoolMember.findOne({ userId: req.user._id, status: 'active' });
      let school = membership ? await School.findById(membership.schoolId) : null;

      if (!school && req.user.role === ROLES.SCHOOL_ADMIN) {
        school = await School.findOne({ ownerUserId: req.user._id });
      }
      if (!school || school.isDeleted) {
        return next(new AppError('No active school associated with this account', 404, 'SCHOOL_NOT_FOUND'));
      }

      if (
        requiredPermission &&
        membership &&
        membership.memberRole !== 'owner' &&
        !membership.permissions?.[requiredPermission]
      ) {
        return next(
          new AppError(`Missing school permission: ${requiredPermission}`, 403, 'PERMISSION_DENIED')
        );
      }

      const targetSchoolId = req.params.schoolId || req.body?.schoolId;
      if (targetSchoolId && String(targetSchoolId) !== String(school._id)) {
        return next(new AppError('You can only access your own school resources', 403, 'SCHOOL_SCOPE_DENIED'));
      }

      req.school = school;
      req.schoolMembership = membership;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { authorizeRoles, authorizeSchoolAccess };
