const mongoose = require('mongoose');

const followSchema = new mongoose.Schema(
  {
    followerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetType: { type: String, enum: ['school', 'teacher'], required: true },
    targetSchoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', default: null, index: true },
    targetUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  },
  { timestamps: true }
);

followSchema.index(
  { followerUserId: 1, targetSchoolId: 1 },
  { unique: true, partialFilterExpression: { targetType: 'school' } }
);
followSchema.index(
  { followerUserId: 1, targetUserId: 1 },
  { unique: true, partialFilterExpression: { targetType: 'teacher' } }
);

module.exports = mongoose.model('Follow', followSchema);
