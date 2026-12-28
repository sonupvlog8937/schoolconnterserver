const mongoose = require('mongoose');
const { SCHOOL_MEMBER_ROLES } = require('../constants/roles');

const schoolMemberSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    memberRole: {
      type: String,
      enum: Object.values(SCHOOL_MEMBER_ROLES),
      default: SCHOOL_MEMBER_ROLES.RECRUITER,
    },
    designation: { type: String, default: 'Recruiter / HR' },
    permissions: {
      canManageProfile: { type: Boolean, default: false },
      canManageJobs: { type: Boolean, default: true },
      canManageApplicants: { type: Boolean, default: true },
      canManagePosts: { type: Boolean, default: true },
      canManageTeam: { type: Boolean, default: false },
      canViewPayments: { type: Boolean, default: false },
    },
    status: { type: String, enum: ['active', 'invited', 'revoked'], default: 'active' },
    invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

schoolMemberSchema.index({ schoolId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('SchoolMember', schoolMemberSchema);
