const router = require('express').Router();
const { Notification, User } = require('../models');
const { authenticate } = require('../middlewares/auth.middleware');
const { parsePagination, buildMeta } = require('../utils/pagination');
const { normalizeIndianPhone } = require('../services/whatsapp.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

async function getUnseenCount(userId) {
  const user = await User.findById(userId).select('notificationPreferences.lastSeenAt').lean();
  const lastSeenAt = user?.notificationPreferences?.lastSeenAt || null;
  const filter = { userId, isRead: false };
  if (lastSeenAt) filter.createdAt = { $gt: lastSeenAt };
  return Notification.countDocuments(filter);
}

router.get(
  '/',
  authenticate,
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, 20);
    const filter = { userId: req.user._id };
    if (req.query.unreadOnly === 'true') filter.isRead = false;

    const [items, total, unreadCount, unseenCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Notification.countDocuments(filter),
      Notification.countDocuments({ userId: req.user._id, isRead: false }),
      getUnseenCount(req.user._id),
    ]);

    return sendSuccess(res, {
      data: { items, unreadCount, unseenCount },
      meta: buildMeta(total, page, limit),
    });
  })
);

router.get(
  '/unread-count',
  authenticate,
  asyncHandler(async (req, res) => {
    const [unseenCount, totalUnreadCount] = await Promise.all([
      getUnseenCount(req.user._id),
      Notification.countDocuments({ userId: req.user._id, isRead: false }),
    ]);
    return sendSuccess(res, { data: { unreadCount: unseenCount, totalUnreadCount } });
  })
);

router.patch(
  '/mark-seen',
  authenticate,
  asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(req.user._id, {
      $set: { 'notificationPreferences.lastSeenAt': new Date() },
    });
    return sendSuccess(res, { data: { unreadCount: 0 } });
  })
);

router.patch(
  '/mark-all-read',
  authenticate,
  asyncHandler(async (req, res) => {
    await Promise.all([
      Notification.updateMany(
        { userId: req.user._id, isRead: false },
        { $set: { isRead: true, readAt: new Date() } }
      ),
      User.findByIdAndUpdate(req.user._id, {
        $set: { 'notificationPreferences.lastSeenAt': new Date() },
      }),
    ]);
    return sendSuccess(res, { message: 'All notifications marked as read' });
  })
);

router.get(
  '/preferences',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('notificationPreferences mobile +pushSubscriptions');
    return sendSuccess(res, {
      data: {
        preferences: user?.notificationPreferences || {},
        mobile: user?.mobile || '',
        pushSubscriptionsCount: (user?.pushSubscriptions || []).length,
      },
    });
  })
);

router.put(
  '/preferences',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('notificationPreferences mobile');
    if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');

    const boolKeys = ['inApp', 'email', 'push', 'jobAlerts', 'applications', 'social', 'messages', 'whatsappOptIn'];
    for (const k of boolKeys) {
      if (typeof req.body[k] === 'boolean') {
        user.notificationPreferences[k] = req.body[k];
      }
    }

    if (req.body.whatsappNumber !== undefined) {
      const cleaned = String(req.body.whatsappNumber || '').trim();
      if (cleaned && !normalizeIndianPhone(cleaned)) {
        throw new AppError('Enter a valid 10–15 digit WhatsApp number', 400, 'INVALID_PHONE');
      }
      user.notificationPreferences.whatsappNumber = cleaned;
    }

    if (req.body.whatsappOptIn === true) {
      const targetPhone = user.notificationPreferences.whatsappNumber || user.mobile;
      if (!normalizeIndianPhone(targetPhone)) {
        throw new AppError('Please provide a valid WhatsApp mobile number to opt in.', 400, 'INVALID_PHONE');
      }
      user.notificationPreferences.whatsappOptedInAt = new Date();
    }

    await user.save();
    return sendSuccess(res, {
      message: 'Notification preferences saved',
      data: user.notificationPreferences,
    });
  })
);

router.post(
  '/push-subscription',
  authenticate,
  asyncHandler(async (req, res) => {
    const { endpoint, keys = {} } = req.body;
    if (!endpoint || !String(endpoint).trim()) {
      throw new AppError('Push subscription endpoint is required', 400, 'VALIDATION_ERROR');
    }
    const user = await User.findById(req.user._id).select('notificationPreferences +pushSubscriptions');
    if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');

    const cleanEndpoint = String(endpoint).trim();
    const existing = (user.pushSubscriptions || []).find((s) => s.endpoint === cleanEndpoint);
    if (existing) {
      existing.keys = {
        p256dh: String(keys.p256dh || ''),
        auth: String(keys.auth || ''),
      };
    } else {
      user.pushSubscriptions.push({
        endpoint: cleanEndpoint,
        keys: {
          p256dh: String(keys.p256dh || ''),
          auth: String(keys.auth || ''),
        },
        userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
      });
    }
    user.notificationPreferences.push = true;
    await user.save();
    return sendSuccess(res, {
      status: 201,
      message: 'Browser push alerts enabled',
      data: { pushSubscriptionsCount: user.pushSubscriptions.length },
    });
  })
);

router.delete(
  '/push-subscription',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user._id).select('notificationPreferences +pushSubscriptions');
    if (!user) throw new AppError('User not found', 404, 'NOT_FOUND');

    if (req.body?.endpoint) {
      user.pushSubscriptions = (user.pushSubscriptions || []).filter(
        (s) => s.endpoint !== String(req.body.endpoint).trim()
      );
    } else {
      user.pushSubscriptions = [];
    }
    if (user.pushSubscriptions.length === 0) {
      user.notificationPreferences.push = false;
    }
    await user.save();
    return sendSuccess(res, {
      message: 'Browser push subscription removed',
      data: { pushSubscriptionsCount: user.pushSubscriptions.length },
    });
  })
);

router.patch(
  '/:id/read',
  authenticate,
  asyncHandler(async (req, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    );
    return sendSuccess(res, { data: n });
  })
);

module.exports = router;
