const mongoose = require('mongoose');

const adminSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    department: { type: String, default: 'Platform Operations' },
    title: { type: String, default: 'Super Admin' },
    permissions: {
      canVerifySchools: { type: Boolean, default: true },
      canVerifyTeachers: { type: Boolean, default: true },
      canModerateContent: { type: Boolean, default: true },
      canManagePayments: { type: Boolean, default: true },
      canManageMasterData: { type: Boolean, default: true },
      canManageSettings: { type: Boolean, default: true },
      canImportDirectory: { type: Boolean, default: true },
    },
    lastActiveAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Admin', adminSchema);
