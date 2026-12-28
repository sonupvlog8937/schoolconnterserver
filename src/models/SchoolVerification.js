const mongoose = require('mongoose');

const schoolVerificationSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    udiseCode: { type: String, default: '' },
    registrationDetails: { type: String, default: '' },
    documents: [
      {
        title: { type: String, required: true },
        url: { type: String, required: true },
        docType: { type: String, default: 'recognition_certificate' },
      },
    ],
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'more_info_required'],
      default: 'pending',
      index: true,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    adminRemarks: { type: String, default: '' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SchoolVerification', schoolVerificationSchema);
