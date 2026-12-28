const mongoose = require('mongoose');

const shareSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    targetType: { type: String, enum: ['post', 'job', 'school', 'teacher'], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    channel: {
      type: String,
      enum: ['copy_link', 'whatsapp', 'linkedin', 'x', 'facebook', 'internal'],
      default: 'copy_link',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Share', shareSchema);
