const mongoose = require('mongoose');

const subscriptionSchema = new mongoose.Schema(
  {
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School' },
    planKey: { type: String, required: true },
    planName: { type: String, required: true },
    targetRole: { type: String, enum: ['teacher', 'school'], required: true },
    priceInr: { type: Number, required: true },
    billingCycle: { type: String, enum: ['monthly', 'quarterly', 'annual', 'one_time'], default: 'monthly' },
    features: [{ type: String }],
    status: { type: String, enum: ['active', 'expired', 'cancelled', 'pending'], default: 'pending' },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
    startsAt: { type: Date },
    endsAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Subscription', subscriptionSchema);
