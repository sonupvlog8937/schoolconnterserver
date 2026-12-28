const mongoose = require('mongoose');

const jobInviteSchema = new mongoose.Schema(
  {
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    teacherProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'TeacherProfile', required: true },
    teacherUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    invitedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    message: { type: String, default: '', maxlength: 800 },
    status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending', index: true },
    respondedAt: { type: Date },
  },
  { timestamps: true }
);

jobInviteSchema.index({ jobId: 1, teacherUserId: 1 }, { unique: true });

module.exports = mongoose.model('JobInvite', jobInviteSchema);
