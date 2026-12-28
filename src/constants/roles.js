const ROLES = Object.freeze({
  TEACHER: 'teacher',
  SCHOOL_ADMIN: 'school_admin',
  SCHOOL_RECRUITER: 'school_recruiter',
  SUPER_ADMIN: 'super_admin',
});

const SCHOOL_MEMBER_ROLES = Object.freeze({
  OWNER: 'owner',
  PRINCIPAL: 'principal',
  HR: 'hr',
  ADMIN: 'admin',
  RECRUITER: 'recruiter',
  HR_STAFF: 'hr_staff',
});

const SCHOOL_ROLE_PERMISSIONS = Object.freeze({
  owner: {
    canManageProfile: true,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: true,
    canViewPayments: true,
  },
  principal: {
    canManageProfile: true,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: false,
    canViewPayments: true,
  },
  admin: {
    canManageProfile: true,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: true,
    canViewPayments: true,
  },
  hr: {
    canManageProfile: false,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: false,
    canViewPayments: false,
  },
  hr_staff: {
    canManageProfile: false,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: false,
    canViewPayments: false,
  },
  recruiter: {
    canManageProfile: false,
    canManageJobs: true,
    canManageApplicants: true,
    canManagePosts: true,
    canManageTeam: false,
    canViewPayments: false,
  },
});

const ACCOUNT_STATUS = Object.freeze({
  PENDING_PAYMENT: 'pending_payment',
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  DEACTIVATED: 'deactivated',
});

const SCHOOL_VERIFICATION_STATUS = Object.freeze({
  UNCLAIMED: 'unclaimed',
  PENDING: 'pending',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

module.exports = {
  ROLES,
  SCHOOL_MEMBER_ROLES,
  SCHOOL_ROLE_PERMISSIONS,
  ACCOUNT_STATUS,
  SCHOOL_VERIFICATION_STATUS,
};
