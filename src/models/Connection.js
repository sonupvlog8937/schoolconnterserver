const mongoose = require('mongoose');

const connectionSchema = new mongoose.Schema(
  {
    requesterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pairKey: { type: String, required: true, unique: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected'],
      default: 'pending',
      index: true,
    },
    message: { type: String, default: '', maxlength: 300 },
    acceptedAt: { type: Date },
  },
  { timestamps: true }
);

connectionSchema.pre('validate', function buildPairKey(next) {
  if (this.requesterId && this.recipientId) {
    const ids = [String(this.requesterId), String(this.recipientId)].sort();
    this.pairKey = `${ids[0]}:${ids[1]}`;
  }
  next();
});

module.exports = mongoose.model('Connection', connectionSchema);
