const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    title: { type: String, default: '', maxlength: 140 },
    comment: { type: String, required: true, maxlength: 1500 },
    relationship: {
      type: String,
      enum: ['Current Teacher', 'Former Teacher', 'Applicant', 'Educator Visitor'],
      default: 'Educator Visitor',
    },
    verifiedInteractionType: {
      type: String,
      enum: ['application', 'interview', 'offer', 'invite', 'school_member'],
      default: 'application',
    },
    verifiedReferenceId: { type: mongoose.Schema.Types.ObjectId },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

reviewSchema.index({ schoolId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('Review', reviewSchema);
