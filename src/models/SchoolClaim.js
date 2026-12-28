const mongoose = require('mongoose');

const schoolClaimSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    claimantUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    officialEmail: { type: String, required: true, lowercase: true, trim: true },
    officialPhone: { type: String, required: true, trim: true },
    designation: { type: String, required: true, trim: true },
    message: { type: String, default: '', maxlength: 1500 },
    proofDocuments: [
      {
        title: String,
        url: String,
      },
    ],
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    adminRemarks: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SchoolClaim', schoolClaimSchema);
