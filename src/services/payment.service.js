const crypto = require('crypto');
const {
  razorpayClient,
  isRazorpayLive,
  razorpayKeyId,
  razorpayKeySecret,
  razorpayWebhookSecret,
} = require('../config/razorpay');
const env = require('../config/env');
const {
  Payment,
  User,
  TeacherProfile,
  School,
  SchoolVerification,
  SystemSettings,
  Counter,
  WebhookEvent,
} = require('../models');
const { ACCOUNT_STATUS, ROLES, SCHOOL_VERIFICATION_STATUS } = require('../constants/roles');
const { PAYMENT_PURPOSE, PRICING_DEFAULTS } = require('../constants/pricing');
const { generateTeacherId, generateReceiptNumber, generateInvoiceNumber } = require('../utils/teacherId');
const AppError = require('../utils/AppError');
const { sendTemplatedEmail } = require('./email.service');
const { createNotification } = require('./notification.service');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function getSettings() {
  let settings = await SystemSettings.findOne({ key: 'global' });
  if (!settings) {
    settings = await SystemSettings.create({
      key: 'global',
      pricing: {
        teacherRegistrationFee: env.teacherRegistrationFee ?? PRICING_DEFAULTS.teacherRegistrationFee,
        schoolRegistrationFee: env.schoolRegistrationFee ?? PRICING_DEFAULTS.schoolRegistrationFee,
        gstPercentage: env.gstPercentage ?? PRICING_DEFAULTS.gstPercentage,
        taxInclusive: true,
        currency: 'INR',
        pricingTerms: PRICING_DEFAULTS.termsSummary,
      },
    });
  }
  return settings;
}

function calculateBreakdown({ baseAmount, gstPercentage = 0, taxInclusive = true, coupon = null }) {
  let discountAmount = 0;
  if (coupon && coupon.isActive) {
    const expired = coupon.expiresAt && new Date(coupon.expiresAt) < new Date();
    const maxed = coupon.maxUses && coupon.usedCount >= coupon.maxUses;
    if (!expired && !maxed) {
      if (coupon.discountType === 'percent') {
        discountAmount = Math.round(((baseAmount * coupon.discountValue) / 100) * 100) / 100;
      } else {
        discountAmount = Math.min(baseAmount, Number(coupon.discountValue || 0));
      }
    }
  }
  const discounted = Math.max(0, baseAmount - discountAmount);
  let taxAmount = 0;
  let totalAmount = discounted;
  if (gstPercentage > 0) {
    if (taxInclusive) {
      taxAmount = Math.round((discounted - discounted / (1 + gstPercentage / 100)) * 100) / 100;
      totalAmount = discounted;
    } else {
      taxAmount = Math.round(((discounted * gstPercentage) / 100) * 100) / 100;
      totalAmount = Math.round((discounted + taxAmount) * 100) / 100;
    }
  }
  return {
    baseAmount,
    discountAmount,
    taxAmount,
    totalAmount,
    amountPaise: Math.round(totalAmount * 100),
    gstPercentage,
    taxInclusive,
  };
}

function buildGstInvoiceFields({ breakdown, buyerState = '', buyerDetails = {} }) {
  const sellerState = (env.sellerState || 'Bihar').trim();
  const norm = (s) => String(s || '').trim().toLowerCase();
  const taxableAmount = Math.max(
    0,
    Math.round((Number(breakdown.totalAmount || 0) - Number(breakdown.taxAmount || 0)) * 100) / 100
  );
  const taxAmount = Number(breakdown.taxAmount || 0);
  const gstRate = Number(breakdown.gstPercentage || 0);

  let taxType = 'exempt';
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (taxAmount > 0 && gstRate > 0) {
    if (buyerState && norm(buyerState) === norm(sellerState)) {
      taxType = 'intra_state';
      cgstAmount = Math.round((taxAmount / 2) * 100) / 100;
      sgstAmount = Math.round((taxAmount - cgstAmount) * 100) / 100;
    } else {
      taxType = 'inter_state';
      igstAmount = taxAmount;
    }
  }

  return {
    hsnSacCode: env.sellerSacCode || '998599',
    taxableAmount,
    gstRate,
    cgstAmount,
    sgstAmount,
    igstAmount,
    taxType,
    buyerDetails: {
      name: buyerDetails.name || '',
      email: buyerDetails.email || '',
      mobile: buyerDetails.mobile || '',
      state: buyerState || '',
      gstin: String(buyerDetails.gstin || '').trim().toUpperCase(),
    },
    sellerDetails: {
      legalName: env.sellerLegalName,
      gstin: env.sellerGstin,
      state: sellerState,
      stateCode: env.sellerStateCode,
      address: env.sellerAddress,
      sacCode: env.sellerSacCode || '998599',
    },
  };
}

async function nextInvoiceNumber() {
  const now = new Date();
  const fyKey = now.getMonth() >= 3 ? `${now.getFullYear()}-${now.getFullYear() + 1}` : `${now.getFullYear() - 1}-${now.getFullYear()}`;
  const seq = await Counter.nextSeq(`gst_invoice_${fyKey}`);
  return generateInvoiceNumber(seq, now);
}

async function validateCouponCode(code, purpose) {
  if (!code) return null;
  const settings = await getSettings();
  const normalized = String(code).trim().toUpperCase();
  const coupon = (settings.coupons || []).find(
    (c) =>
      c.code === normalized &&
      c.isActive &&
      (c.applicableTo === 'all' || c.applicableTo === purpose)
  );
  if (!coupon) throw new AppError('Invalid or expired coupon code', 400, 'INVALID_COUPON');
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    throw new AppError('This coupon has expired', 400, 'COUPON_EXPIRED');
  }
  if (coupon.maxUses && coupon.usedCount >= coupon.maxUses) {
    throw new AppError('Coupon usage limit reached', 400, 'COUPON_EXHAUSTED');
  }
  return coupon;
}

async function allocateUniqueTeacherId() {
  const year = new Date().getFullYear();
  const counterKey = `teacher_id_${year}`;
  const existingCount = await TeacherProfile.countDocuments({ teacherId: { $ne: null } });

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const seq = await Counter.nextSeq(counterKey);
    const candidate = generateTeacherId(Math.max(seq, existingCount + 1 + attempt));
    const taken = await TeacherProfile.exists({ teacherId: candidate });
    if (!taken) return candidate;
  }
  return generateTeacherId();
}

async function createRegistrationOrder({ userId, couponCode = '', buyerGstin = '' }) {
  const user = await User.findById(userId);
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');

  if (user.registrationPaid && user.accountStatus === ACCOUNT_STATUS.ACTIVE) {
    throw new AppError('Registration fee is already paid for this account', 409, 'ALREADY_PAID');
  }

  const purpose =
    user.role === ROLES.TEACHER
      ? PAYMENT_PURPOSE.TEACHER_REGISTRATION
      : PAYMENT_PURPOSE.SCHOOL_REGISTRATION;

  const settings = await getSettings();
  const baseAmount =
    user.role === ROLES.TEACHER
      ? settings.pricing.teacherRegistrationFee
      : settings.pricing.schoolRegistrationFee;

  const coupon = couponCode ? await validateCouponCode(couponCode, purpose) : null;
  const breakdown = calculateBreakdown({
    baseAmount,
    gstPercentage: settings.pricing.gstPercentage || 0,
    taxInclusive: settings.pricing.taxInclusive !== false,
    coupon,
  });

  const receiptNumber = generateReceiptNumber();
  const school =
    user.role === ROLES.SCHOOL_ADMIN
      ? await School.findOne({ ownerUserId: user._id })
      : null;
  const teacherProfile =
    user.role === ROLES.TEACHER
      ? await TeacherProfile.findOne({ userId: user._id }).select('state city')
      : null;

  const buyerState = school?.state || teacherProfile?.state || '';
  const gstFields = buildGstInvoiceFields({
    breakdown,
    buyerState,
    buyerDetails: {
      name: school?.name || user.fullName,
      email: user.email,
      mobile: user.mobile || '',
      gstin: buyerGstin,
    },
  });

  // Handle 100%-off coupon directly without relying on dev_sandbox in live production
  if (breakdown.amountPaise === 0) {
    const orderId = `order_free_${crypto.randomBytes(6).toString('hex')}`;
    const invoiceNumber = await nextInvoiceNumber();
    const payment = await Payment.create({
      userId: user._id,
      schoolId: school?._id,
      purpose,
      baseAmount: breakdown.baseAmount,
      discountAmount: breakdown.discountAmount,
      taxAmount: 0,
      totalAmount: 0,
      amountPaise: 0,
      currency: 'INR',
      couponCode: coupon?.code || '',
      razorpayOrderId: orderId,
      razorpayPaymentId: `free_coupon_${crypto.randomBytes(5).toString('hex')}`,
      receiptNumber,
      invoiceNumber,
      ...gstFields,
      mode: isRazorpayLive ? 'live' : 'dev_sandbox',
      status: 'paid',
      paidAt: new Date(),
      metadata: {
        terms: settings.pricing.pricingTerms,
        gstPercentage: breakdown.gstPercentage,
        freeCouponActivation: true,
      },
    });
    const activation = await activateAccountAfterPayment(payment);
    return {
      paymentId: payment._id,
      orderId,
      receiptNumber,
      invoiceNumber,
      autoActivated: true,
      mode: payment.mode,
      purpose,
      currency: 'INR',
      breakdown,
      teacherId: activation?.teacherId || null,
      user: activation?.user?.toSafeJSON() || null,
      school: activation?.school || null,
      terms: settings.pricing.pricingTerms,
    };
  }

  if (env.isProd && (!isRazorpayLive || !razorpayClient)) {
    throw new AppError('Payment gateway is not configured in production', 503, 'GATEWAY_UNAVAILABLE');
  }

  let razorpayOrderId;
  let mode = 'dev_sandbox';

  if (isRazorpayLive && razorpayClient) {
    const order = await razorpayClient.orders.create({
      amount: breakdown.amountPaise,
      currency: 'INR',
      receipt: receiptNumber,
      notes: {
        userId: String(user._id),
        role: user.role,
        purpose,
      },
    });
    razorpayOrderId = order.id;
    mode = 'live';
  } else {
    razorpayOrderId = `order_dev_${crypto.randomBytes(6).toString('hex')}`;
    mode = 'dev_sandbox';
  }

  const payment = await Payment.create({
    userId: user._id,
    schoolId: school?._id,
    purpose,
    baseAmount: breakdown.baseAmount,
    discountAmount: breakdown.discountAmount,
    taxAmount: breakdown.taxAmount,
    totalAmount: breakdown.totalAmount,
    amountPaise: breakdown.amountPaise,
    currency: 'INR',
    couponCode: coupon?.code || '',
    razorpayOrderId,
    receiptNumber,
    ...gstFields,
    mode,
    status: 'created',
    metadata: {
      terms: settings.pricing.pricingTerms,
      gstPercentage: breakdown.gstPercentage,
    },
  });

  return {
    paymentId: payment._id,
    orderId: razorpayOrderId,
    receiptNumber,
    keyId: razorpayKeyId,
    mode,
    purpose,
    currency: 'INR',
    breakdown,
    prefill: {
      name: user.fullName,
      email: user.email,
      contact: user.mobile || '',
    },
    terms: settings.pricing.pricingTerms,
  };
}

function generateExpectedSignature(orderId, paymentId) {
  if (!razorpayKeySecret) {
    throw new AppError('Razorpay secret not configured', 500, 'GATEWAY_MISCONFIGURED');
  }
  return crypto
    .createHmac('sha256', razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

function verifySignatureSafe(orderId, paymentId, providedSignature) {
  if (!razorpayKeySecret) return false;
  const expected = generateExpectedSignature(orderId, paymentId);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(providedSignature || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function activateAccountAfterPayment(payment) {
  const user = await User.findById(payment.userId);
  if (!user) return null;

  user.registrationPaid = true;
  user.registrationPaymentId = payment._id;
  if (user.accountStatus === ACCOUNT_STATUS.PENDING_PAYMENT) {
    user.accountStatus = ACCOUNT_STATUS.ACTIVE;
  }
  await user.save();

  if (payment.couponCode) {
    // Atomic coupon increment respecting maxUses if configured
    await SystemSettings.updateOne(
      {
        key: 'global',
        coupons: {
          $elemMatch: {
            code: payment.couponCode,
            $or: [
              { maxUses: { $exists: false } },
              { maxUses: null },
              { maxUses: 0 },
              { $expr: { $lt: ['$usedCount', '$maxUses'] } },
            ],
          },
        },
      },
      { $inc: { 'coupons.$.usedCount': 1 } }
    );
  }

  let teacherId = null;
  let school = null;

  if (user.role === ROLES.TEACHER) {
    const profile = await TeacherProfile.findOne({ userId: user._id });
    if (profile && !profile.teacherId) {
      profile.teacherId = await allocateUniqueTeacherId();
      await profile.save();
    }
    teacherId = profile?.teacherId || null;

    await sendTemplatedEmail('teacherWelcome', user.email, {
      name: user.fullName,
      teacherId: teacherId || 'SCI-PENDING',
      dashboardUrl: `${env.emailBaseUrl}/teacher/dashboard`,
    });
  } else if (user.role === ROLES.SCHOOL_ADMIN) {
    school = await School.findOne({ ownerUserId: user._id });
    if (school) {
      // IMPORTANT: Payment does NOT automatically verify a school!
      school.isClaimed = true;
      if (school.verificationStatus !== SCHOOL_VERIFICATION_STATUS.VERIFIED) {
        school.verificationStatus = SCHOOL_VERIFICATION_STATUS.PENDING;
        school.isVerified = false;
      }
      await school.save();

      const existingReq = await SchoolVerification.findOne({
        schoolId: school._id,
        status: 'pending',
      });
      if (!existingReq) {
        await SchoolVerification.create({
          schoolId: school._id,
          submittedBy: user._id,
          udiseCode: school.udiseCode || '',
          registrationDetails: school.registrationDetails || '',
          documents: (school.verificationDocuments || []).map((d) => ({
            title: d.title,
            url: d.url,
          })),
          status: 'pending',
        });
      }

      await sendTemplatedEmail('schoolWelcome', user.email, {
        schoolName: school.name,
        dashboardUrl: `${env.emailBaseUrl}/school/dashboard`,
      });
    }
  }

  await createNotification({
    userId: user._id,
    type: 'payment_confirmed',
    title: 'Registration payment confirmed',
    message: `Invoice ${payment.invoiceNumber || payment.receiptNumber} for ₹${payment.totalAmount} is confirmed. Your account is now active.`,
    link: user.role === ROLES.TEACHER ? '/teacher/dashboard' : '/school/dashboard/payments',
    entityType: 'payment',
    entityId: payment._id,
    emailTemplate: 'paymentConfirmation',
    emailData: {
      name: user.fullName,
      receiptNumber: payment.invoiceNumber || payment.receiptNumber,
      amount: payment.totalAmount,
      purposeLabel:
        payment.purpose === PAYMENT_PURPOSE.TEACHER_REGISTRATION
          ? 'Teacher One-Time Registration'
          : 'School One-Time Registration',
      orderId: payment.razorpayOrderId,
      dashboardUrl: `${env.emailBaseUrl}${user.role === ROLES.TEACHER ? '/teacher/dashboard' : '/school/dashboard/payments'}`,
    },
  });

  return { user, teacherId, school };
}

async function verifyAndCapturePayment({
  userId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  const existing = await Payment.findOne({ razorpayOrderId });
  if (!existing) throw new AppError('Payment order not found', 404, 'ORDER_NOT_FOUND');

  if (userId && String(existing.userId) !== String(userId)) {
    throw new AppError('Order does not belong to this user', 403, 'FORBIDDEN');
  }

  if (['paid', 'refunded', 'partial_refund'].includes(existing.status)) {
    throw new AppError('This payment has already been verified and captured', 409, 'DUPLICATE_PAYMENT');
  }

  const valid = verifySignatureSafe(razorpayOrderId, razorpayPaymentId, razorpaySignature);
  if (!valid) {
    await Payment.updateOne(
      { _id: existing._id, status: 'created' },
      { $set: { status: 'failed', failureReason: 'Invalid Razorpay payment signature' } }
    );
    throw new AppError('Payment signature verification failed', 400, 'INVALID_SIGNATURE');
  }

  const invoiceNumber = existing.invoiceNumber || (await nextInvoiceNumber());

  // Atomic capture transition prevents verify/webhook double activation
  const payment = await Payment.findOneAndUpdate(
    { _id: existing._id, status: { $nin: ['paid', 'refunded', 'partial_refund'] } },
    {
      $set: {
        razorpayPaymentId,
        razorpaySignature,
        status: 'paid',
        paidAt: new Date(),
        invoiceNumber,
      },
    },
    { new: true }
  );

  if (!payment) {
    throw new AppError('This payment has already been verified and captured', 409, 'DUPLICATE_PAYMENT');
  }

  const activation = await activateAccountAfterPayment(payment);

  return {
    payment,
    teacherId: activation?.teacherId || null,
    user: activation?.user?.toSafeJSON() || null,
    school: activation?.school || null,
  };
}

async function handleWebhook({ rawBody, signature, payload, eventId = '' }) {
  if (!razorpayWebhookSecret) {
    throw new AppError('Webhook secret is not configured', 500, 'WEBHOOK_MISCONFIGURED');
  }
  if (!signature) {
    throw new AppError('Missing webhook signature', 400, 'INVALID_WEBHOOK_SIGNATURE');
  }

  const bodyStr = rawBody || JSON.stringify(payload);
  const expected = crypto
    .createHmac('sha256', razorpayWebhookSecret)
    .update(bodyStr)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new AppError('Invalid webhook signature', 400, 'INVALID_WEBHOOK_SIGNATURE');
  }

  const event = payload?.event || 'unknown';
  const paymentEntity = payload?.payload?.payment?.entity;
  const refundEntity = payload?.payload?.refund?.entity;
  const entityId = refundEntity?.id || paymentEntity?.id || paymentEntity?.order_id || 'none';
  const eventKey = String(eventId || `${event}:${entityId}`).trim();
  const payloadHash = crypto.createHash('sha256').update(bodyStr).digest('hex');

  let webhookDoc;
  try {
    webhookDoc = await WebhookEvent.create({
      eventKey,
      provider: 'razorpay',
      event,
      payloadHash,
      status: 'processing',
    });
  } catch (err) {
    if (err.code === 11000) {
      return { received: true, duplicate: true, event, eventKey };
    }
    throw err;
  }

  try {
    if (event === 'payment.captured' && paymentEntity?.order_id) {
      const existing = await Payment.findOne({ razorpayOrderId: paymentEntity.order_id });
      if (existing && !['paid', 'refunded', 'partial_refund'].includes(existing.status)) {
        const invoiceNumber = existing.invoiceNumber || (await nextInvoiceNumber());
        const captured = await Payment.findOneAndUpdate(
          { _id: existing._id, status: { $nin: ['paid', 'refunded', 'partial_refund'] } },
          {
            $set: {
              status: 'paid',
              razorpayPaymentId: paymentEntity.id || existing.razorpayPaymentId,
              paidAt: new Date(),
              invoiceNumber,
            },
            $addToSet: { webhookEventIds: eventKey },
          },
          { new: true }
        );
        if (captured) {
          await activateAccountAfterPayment(captured);
        }
      }
    } else if (event === 'payment.failed' && paymentEntity?.order_id) {
      await Payment.updateOne(
        { razorpayOrderId: paymentEntity.order_id, status: 'created' },
        {
          $set: { failureReason: paymentEntity.error_description || 'Payment failed', status: 'failed' },
          $addToSet: { webhookEventIds: eventKey },
        }
      );
    } else if (event === 'refund.processed' && refundEntity) {
      const rPaymentId = refundEntity.payment_id;
      const refundAmount = Number(refundEntity.amount || 0) / 100;
      const existing = await Payment.findOne({ razorpayPaymentId: rPaymentId });
      if (existing) {
        const finalAmt = refundAmount > 0 ? refundAmount : existing.totalAmount;
        const isPartial = finalAmt < existing.totalAmount;
        await Payment.updateOne(
          { _id: existing._id },
          {
            $set: {
              refundStatus: 'processed',
              refundId: refundEntity.id || existing.refundId,
              refundAmount: finalAmt,
              refundedAt: new Date(),
              status: isPartial ? 'partial_refund' : 'refunded',
            },
            $addToSet: { webhookEventIds: eventKey },
          }
        );
      }
    } else if (event === 'refund.failed' && refundEntity?.payment_id) {
      await Payment.updateOne(
        { razorpayPaymentId: refundEntity.payment_id },
        {
          $set: { refundStatus: 'rejected', refundReason: refundEntity.status || 'Refund failed at gateway' },
          $addToSet: { webhookEventIds: eventKey },
        }
      );
    }

    webhookDoc.status = 'processed';
    webhookDoc.processedAt = new Date();
    await webhookDoc.save();
  } catch (err) {
    webhookDoc.status = 'failed';
    await webhookDoc.save();
    throw err;
  }

  return { received: true, duplicate: false, event, eventKey };
}

async function processRefund({ paymentId, reason = '', amount = null }) {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new AppError('Payment not found', 404, 'NOT_FOUND');
  if (payment.status !== 'paid') {
    throw new AppError('Only paid transactions can be refunded', 400, 'NOT_REFUNDABLE');
  }

  const refundAmt = amount ? Math.min(payment.totalAmount, Number(amount)) : payment.totalAmount;
  if (refundAmt <= 0) {
    throw new AppError('Refund amount must be greater than zero', 400, 'VALIDATION_ERROR');
  }

  let refundId = `rfnd_dev_${crypto.randomBytes(5).toString('hex')}`;

  if (payment.mode === 'live' && isRazorpayLive && razorpayClient && payment.razorpayPaymentId && !payment.razorpayPaymentId.startsWith('free_coupon_')) {
    const r = await razorpayClient.payments.refund(payment.razorpayPaymentId, {
      amount: Math.round(refundAmt * 100),
      notes: { reason },
    });
    refundId = r.id;
  }

  payment.refundStatus = 'processed';
  payment.refundId = refundId;
  payment.refundAmount = refundAmt;
  payment.refundReason = reason;
  payment.refundedAt = new Date();
  payment.status = refundAmt < payment.totalAmount ? 'partial_refund' : 'refunded';
  await payment.save();

  return payment;
}

function renderGstInvoiceHtml(payment) {
  const seller = payment.sellerDetails || {};
  const buyer = payment.buyerDetails || {};
  const invNo = payment.invoiceNumber || payment.receiptNumber;
  const paidDate = payment.paidAt
    ? new Date(payment.paidAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date(payment.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const purposeLabel =
    payment.purpose === PAYMENT_PURPOSE.TEACHER_REGISTRATION
      ? 'Teacher One-Time Registration Fee'
      : 'School One-Time Registration Fee';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Tax Invoice ${escapeHtml(invNo)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f4f6f9; color: #0f172a; margin: 0; padding: 24px; }
    .invoice { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0a66c2; padding-bottom: 16px; margin-bottom: 24px; }
    h1 { margin: 0; color: #0a66c2; font-size: 22px; }
    .meta { text-align: right; font-size: 13px; color: #475569; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 24px; font-size: 13px; }
    .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; }
    .num { text-align: right; }
    .total { font-weight: 800; font-size: 15px; background: #ebf4fd; }
    .footer { margin-top: 24px; font-size: 12px; color: #64748b; display: flex; justify-content: space-between; align-items: center; }
    @media print { body { background: #fff; padding: 0; } .invoice { border: none; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="invoice">
    <div class="header">
      <div>
        <h1>${escapeHtml(seller.legalName || 'SchoolConnect India')}</h1>
        <div style="font-size:12px;color:#475569;margin-top:4px;">${escapeHtml(seller.address || 'India')}</div>
        ${seller.gstin ? `<div style="font-size:12px;margin-top:2px;"><strong>GSTIN:</strong> ${escapeHtml(seller.gstin)}</div>` : ''}
      </div>
      <div class="meta">
        <div style="font-weight:800;font-size:15px;color:#0f172a;">TAX INVOICE</div>
        <div><strong>Invoice No:</strong> ${escapeHtml(invNo)}</div>
        <div><strong>Receipt No:</strong> ${escapeHtml(payment.receiptNumber)}</div>
        <div><strong>Date:</strong> ${escapeHtml(paidDate)}</div>
        <div><strong>Status:</strong> ${escapeHtml(String(payment.status || '').toUpperCase())}</div>
      </div>
    </div>

    <div class="grid">
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">Billed To</div>
        <div><strong>${escapeHtml(buyer.name || 'Customer')}</strong></div>
        <div>${escapeHtml(buyer.email || '')}</div>
        ${buyer.state ? `<div>Place of Supply: ${escapeHtml(buyer.state)}</div>` : ''}
        ${buyer.gstin ? `<div>GSTIN: ${escapeHtml(buyer.gstin)}</div>` : ''}
      </div>
      <div class="box">
        <div style="font-weight:700;margin-bottom:4px;">Payment Details</div>
        <div><strong>Order ID:</strong> ${escapeHtml(payment.razorpayOrderId || '—')}</div>
        <div><strong>Payment ID:</strong> ${escapeHtml(payment.razorpayPaymentId || '—')}</div>
        <div><strong>SAC Code:</strong> ${escapeHtml(payment.hsnSacCode || '998599')}</div>
        <div><strong>Tax Type:</strong> ${escapeHtml(String(payment.taxType || 'exempt').toUpperCase())}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>SAC</th>
          <th class="num">Amount (INR)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeHtml(purposeLabel)}</td>
          <td>${escapeHtml(payment.hsnSacCode || '998599')}</td>
          <td class="num">₹${Number(payment.baseAmount || 0).toFixed(2)}</td>
        </tr>
        ${
          payment.discountAmount > 0
            ? `<tr><td>Discount (${escapeHtml(payment.couponCode || 'COUPON')})</td><td>—</td><td class="num">-₹${Number(payment.discountAmount).toFixed(2)}</td></tr>`
            : ''
        }
        <tr>
          <td>Taxable Value</td>
          <td>—</td>
          <td class="num">₹${Number(payment.taxableAmount || payment.totalAmount || 0).toFixed(2)}</td>
        </tr>
        ${
          payment.cgstAmount > 0
            ? `<tr><td>CGST (${(Number(payment.gstRate || 0) / 2).toFixed(1)}%)</td><td>—</td><td class="num">₹${Number(payment.cgstAmount).toFixed(2)}</td></tr>
               <tr><td>SGST (${(Number(payment.gstRate || 0) / 2).toFixed(1)}%)</td><td>—</td><td class="num">₹${Number(payment.sgstAmount).toFixed(2)}</td></tr>`
            : ''
        }
        ${
          payment.igstAmount > 0
            ? `<tr><td>IGST (${Number(payment.gstRate || 0).toFixed(1)}%)</td><td>—</td><td class="num">₹${Number(payment.igstAmount).toFixed(2)}</td></tr>`
            : ''
        }
        <tr class="total">
          <td colspan="2">Total Paid (INR)</td>
          <td class="num">₹${Number(payment.totalAmount || 0).toFixed(2)}</td>
        </tr>
      </tbody>
    </table>

    <div class="footer">
      <div>This is a computer-generated invoice and does not require a physical signature.</div>
      <button class="no-print" onclick="window.print()" style="background:#0a66c2;color:#fff;border:none;border-radius:6px;padding:8px 14px;cursor:pointer;font-weight:600;">Print / Save PDF</button>
    </div>
  </div>
</body>
</html>`;
}

module.exports = {
  getSettings,
  allocateUniqueTeacherId,
  calculateBreakdown,
  buildGstInvoiceFields,
  validateCouponCode,
  createRegistrationOrder,
  generateExpectedSignature,
  verifyAndCapturePayment,
  handleWebhook,
  processRefund,
  renderGstInvoiceHtml,
};
