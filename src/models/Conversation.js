const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema(
  {
    participants: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }],
    pairKey: { type: String, required: true, unique: true },
    initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School' },
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
    applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobApplication' },
    status: {
      type: String,
      enum: ['active', 'request_pending', 'declined', 'blocked'],
      default: 'active',
      index: true,
    },
    blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    lastMessageText: { type: String, default: '' },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    lastMessageSenderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    unreadCounts: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

conversationSchema.pre('validate', function buildPairKey(next) {
  if (Array.isArray(this.participants) && this.participants.length === 2) {
    const ids = this.participants.map(String).sort();
    this.pairKey = `${ids[0]}:${ids[1]}`;
  }
  next();
});

module.exports = mongoose.model('Conversation', conversationSchema);
