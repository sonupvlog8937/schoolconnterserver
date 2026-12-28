const router = require('express').Router();
const crypto = require('crypto');
const env = require('../config/env');
const paymentService = require('../services/payment.service');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const { paymentLimiter, couponLimiter } = require('../middlewares/rateLimit.middleware');
const { ROLES } = require('../constants/roles');
const { Payment } = require('../models');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const { recordAudit } = require('../middlewares/audit.middleware');
const { createNotification } = require('../services/notification.service');
const AppError = require('../utils/AppError');

router.post(
  '/validate-coupon',
  authenticate,
  couponLimiter,
  asyncHandler(async (req, res) => {
    const purpose =
      req.user.role === ROLES.TEACHER ? 'teacher_registration' : 'school_registration';
    const settings = await paymentService.getSettings();
    const baseAmount =
      req.user.role === ROLES.TEACHER
        ? settings.pricing.teacherRegistrationFee
        : settings.pricing.schoolRegistrationFee;
    const coupon = await paymentService.validateCouponCode(req.body.code, purpose);
    const breakdown = paymentService.calculateBreakdown({
      baseAmount,
      gstPercentage: settings.pricing.gstPercentage || 0,
      taxInclusive: settings.pricing.taxInclusive !== false,
      coupon,
    });
    return sendSuccess(res, {
      message: 'Coupon applied',
      data: { code: coupon.code, breakdown },
    });
  })
);

router.post(
  '/create-registration-order',
  authenticate,
  paymentLimiter,
  asyncHandler(async (req, res) => {
    const order = await paymentService.createRegistrationOrder({
      userId: req.user._id,
      couponCode: req.body.couponCode || '',
      buyerGstin: req.body.buyerGstin || '',
    });
    await recordAudit({
      req,
      action: 'payment_order_created',
      entityType: 'payment',
      entityId: order.paymentId,
      description: `Created order ${order.orderId} (₹${order.breakdown.totalAmount})`,
    });
    return sendSuccess(res, {
      status: 201,
      message: order.autoActivated ? 'Coupon applied and account activated!' : 'Payment order created',
      data: order,
    });
  })
);

// Unconditionally disabled in production regardless of Razorpay config
router.post(
  '/dev-sandbox-sign',
  authenticate,
  asyncHandler(async (req, res) => {
    if (env.isProd) {
      throw new AppError('Sandbox signing is strictly disabled in production', 403, 'FORBIDDEN');
    }
    const { razorpayOrderId } = req.body;
    const payment = await Payment.findOne({ razorpayOrderId, userId: req.user._id });
    if (!payment || payment.mode !== 'dev_sandbox') {
      throw new AppError('Sandbox order not found', 404, 'ORDER_NOT_FOUND');
    }
    const fakePaymentId = `pay_dev_${crypto.randomBytes(6).toString('hex')}`;
    const signature = paymentService.generateExpectedSignature(razorpayOrderId, fakePaymentId);
    return sendSuccess(res, {
      data: {
        razorpayOrderId,
        razorpayPaymentId: fakePaymentId,
        razorpaySignature: signature,
      },
    });
  })
);

router.post(
  '/verify',
  authenticate,
  paymentLimiter,
  asyncHandler(async (req, res) => {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new AppError('Missing Razorpay payment verification fields', 400, 'VALIDATION_ERROR');
    }
    const result = await paymentService.verifyAndCapturePayment({
      userId: req.user._id,
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
    });
    await recordAudit({
      req,
      action: 'payment_verified',
      entityType: 'payment',
      entityId: result.payment._id,
      description: `Verified payment ${result.payment.invoiceNumber || result.payment.receiptNumber} (₹${result.payment.totalAmount})`,
    });
    return sendSuccess(res, {
      message: 'Payment verified and account activated!',
      data: result,
    });
  })
);

// Raw body is preserved on req.rawBody by app.js
router.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'] || '';
    const result = await paymentService.handleWebhook({
      rawBody: req.rawBody,
      signature,
      payload: req.body,
      eventId,
    });
    await recordAudit({
      req,
      action: result.duplicate ? 'payment_webhook_duplicate' : 'payment_webhook_processed',
      entityType: 'webhook',
      entityId: result.eventKey || '',
      description: `Razorpay webhook ${result.event}`,
    });
    return sendSuccess(res, { message: 'Webhook processed', data: result });
  })
);

router.get(
  '/my-payments',
  authenticate,
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 20);
    const filter = { userId: req.user._id };
    const [items, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Payment.countDocuments(filter),
    ]);
    return sendSuccess(res, { data: items, meta: buildMeta(total, page, limit) });
  })
);

router.get(
  '/receipt/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id).populate('userId', 'fullName email mobile role');
    if (!payment) throw new AppError('Receipt not found', 404, 'NOT_FOUND');
    if (
      String(payment.userId._id) !== String(req.user._id) &&
      req.user.role !== ROLES.SUPER_ADMIN
    ) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }
    return sendSuccess(res, { data: payment });
  })
);

// GST-ready Tax Invoice (JSON or printable HTML)
router.get(
  '/invoice/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id).populate('userId', 'fullName email mobile role');
    if (!payment) throw new AppError('Invoice not found', 404, 'NOT_FOUND');
    if (
      String(payment.userId._id) !== String(req.user._id) &&
      req.user.role !== ROLES.SUPER_ADMIN
    ) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }
    if (req.query.format === 'html') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(paymentService.renderGstInvoiceHtml(payment));
    }
    return sendSuccess(res, {
      data: {
        invoiceNumber: payment.invoiceNumber || payment.receiptNumber,
        receiptNumber: payment.receiptNumber,
        status: payment.status,
        paidAt: payment.paidAt,
        hsnSacCode: payment.hsnSacCode,
        baseAmount: payment.baseAmount,
        discountAmount: payment.discountAmount,
        taxableAmount: payment.taxableAmount,
        gstRate: payment.gstRate,
        taxType: payment.taxType,
        cgstAmount: payment.cgstAmount,
        sgstAmount: payment.sgstAmount,
        igstAmount: payment.igstAmount,
        taxAmount: payment.taxAmount,
        totalAmount: payment.totalAmount,
        currency: payment.currency,
        buyerDetails: payment.buyerDetails,
        sellerDetails: payment.sellerDetails,
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: payment.razorpayPaymentId,
      },
    });
  })
);

router.post(
  '/:id/request-refund',
  authenticate,
  asyncHandler(async (req, res) => {
    const payment = await Payment.findOne({ _id: req.params.id, userId: req.user._id });
    if (!payment) throw new AppError('Payment not found', 404, 'NOT_FOUND');
    if (payment.status !== 'paid') throw new AppError('Only paid transactions are eligible', 400, 'NOT_REFUNDABLE');
    payment.refundStatus = 'requested';
    payment.refundReason = String(req.body.reason || 'Requested by user').slice(0, 500);
    await payment.save();
    await recordAudit({
      req,
      action: 'payment_refund_requested',
      entityType: 'payment',
      entityId: payment._id,
      description: `Refund requested for ${payment.receiptNumber}`,
    });
    return sendSuccess(res, { message: 'Refund request submitted for review', data: payment });
  })
);

router.post(
  '/:id/refund',
  authenticate,
  authorizeRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (req, res) => {
    const payment = await paymentService.processRefund({
      paymentId: req.params.id,
      reason: req.body.reason || 'Admin refund',
      amount: req.body.amount,
    });
    await recordAudit({
      req,
      action: 'payment_refunded',
      entityType: 'payment',
      entityId: payment._id,
      description: `Refunded ₹${payment.refundAmount} for ${payment.invoiceNumber || payment.receiptNumber}`,
    });
    return sendSuccess(res, { message: 'Refund processed', data: payment });
  })
);

router.patch(
  '/:id/refund-decision',
  authenticate,
  authorizeRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (req, res) => {
    const { decision, reason = '', amount = null } = req.body;
    if (!['approve', 'reject'].includes(decision)) {
      throw new AppError('Decision must be approve or reject', 400, 'INVALID_DECISION');
    }
    let payment;
    if (decision === 'approve') {
      payment = await paymentService.processRefund({
        paymentId: req.params.id,
        reason: reason || 'Refund approved by Admin',
        amount,
      });
    } else {
      payment = await Payment.findByIdAndUpdate(
        req.params.id,
        { $set: { refundStatus: 'rejected', refundReason: String(reason || 'Rejected by Admin').slice(0, 500) } },
        { new: true }
      );
      if (!payment) throw new AppError('Payment not found', 404, 'NOT_FOUND');
    }

    await createNotification({
      userId: payment.userId,
      type: 'payment_refund_update',
      title: decision === 'approve' ? 'Refund approved' : 'Refund request rejected',
      message:
        decision === 'approve'
          ? `Refund of ₹${payment.refundAmount} processed for ${payment.invoiceNumber || payment.receiptNumber}.`
          : reason || 'Your refund request could not be approved.',
      link: '/teacher/dashboard/settings',
      actorUserId: req.user._id,
      entityType: 'payment',
      entityId: payment._id,
    });

    await recordAudit({
      req,
      action: `payment_refund_${decision}d`,
      entityType: 'payment',
      entityId: payment._id,
      description: reason || decision,
    });
    return sendSuccess(res, { message: `Refund request ${decision}d`, data: payment });
  })
);

module.exports = router;
