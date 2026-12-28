const mongoose = require('mongoose');

const webhookEventSchema = new mongoose.Schema(
  {
    eventKey: { type: String, required: true, unique: true, index: true },
    provider: { type: String, default: 'razorpay', index: true },
    event: { type: String, required: true },
    payloadHash: { type: String, default: '' },
    status: {
      type: String,
      enum: ['processing', 'processed', 'ignored', 'failed'],
      default: 'processing',
    },
    processedAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('WebhookEvent', webhookEventSchema);
