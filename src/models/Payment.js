const mongoose = require('mongoose');
const { PAYMENT_PURPOSE } = require('../constants/pricing');

const paymentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School' },
    purpose: { type: String, enum: Object.values(PAYMENT_PURPOSE), required: true, index: true },
    baseAmount: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    amountPaise: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    couponCode: { type: String, default: '' },

    // GST-ready tax invoice snapshot
    invoiceNumber: { type: String, sparse: true, unique: true, index: true },
    hsnSacCode: { type: String, default: '998599' },
    taxableAmount: { type: Number, default: 0, min: 0 },
    gstRate: { type: Number, default: 0, min: 0 },
    cgstAmount: { type: Number, default: 0, min: 0 },
    sgstAmount: { type: Number, default: 0, min: 0 },
    igstAmount: { type: Number, default: 0, min: 0 },
    taxType: { type: String, enum: ['intra_state', 'inter_state', 'exempt'], default: 'exempt' },
    buyerDetails: {
      name: { type: String, default: '' },
      email: { type: String, default: '' },
      mobile: { type: String, default: '' },
      state: { type: String, default: '' },
      gstin: { type: String, default: '' },
    },
    sellerDetails: {
      legalName: { type: String, default: '' },
      gstin: { type: String, default: '' },
      state: { type: String, default: '' },
      stateCode: { type: String, default: '' },
      address: { type: String, default: '' },
      sacCode: { type: String, default: '998599' },
    },

    razorpayOrderId: { type: String, required: true, unique: true, index: true },
    razorpayPaymentId: { type: String, sparse: true, index: true },
    razorpaySignature: { type: String, default: '' },
    receiptNumber: { type: String, required: true, unique: true },
    mode: { type: String, enum: ['live', 'dev_sandbox'], default: 'dev_sandbox' },
    webhookEventIds: [{ type: String }],

    status: {
      type: String,
      enum: ['created', 'paid', 'failed', 'refunded', 'partial_refund'],
      default: 'created',
      index: true,
    },
    failureReason: { type: String, default: '' },
    paidAt: { type: Date },
    refundStatus: { type: String, enum: ['none', 'requested', 'processed', 'rejected'], default: 'none' },
    refundId: { type: String, default: '' },
    refundAmount: { type: Number, default: 0 },
    refundReason: { type: String, default: '' },
    refundedAt: { type: Date },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Payment', paymentSchema);
