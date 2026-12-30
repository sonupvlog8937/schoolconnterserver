const router = require('express').Router();
const { Conversation, Message, User, TeacherProfile, School } = require('../models');
const { authenticate, requireActiveAccount } = require('../middlewares/auth.middleware');
const { messageLimiter } = require('../middlewares/rateLimit.middleware');
const { getOrCreateConversation, sendMessage } = require('../services/message.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

router.get(
  '/conversations',
  authenticate,
  asyncHandler(async (req, res) => {
    const convos = await Conversation.find({ participants: req.user._id })
      .populate('participants', 'fullName role isOnline lastSeenAt')
      .populate('schoolId', 'name slug logo isVerified')
      .populate('jobId', 'title slug')
      .sort({ lastMessageAt: -1 });

    const peerIds = convos
      .map((c) => c.participants.find((p) => String(p._id) !== String(req.user._id))?._id)
      .filter(Boolean);
    const [profiles, schools] = await Promise.all([
      TeacherProfile.find({ userId: { $in: peerIds } }).select('userId slug profilePicture headline'),
      School.find({ ownerUserId: { $in: peerIds } }).select('ownerUserId name slug logo isVerified'),
    ]);
    const pMap = new Map(profiles.map((p) => [String(p.userId), p]));
    const sMap = new Map(schools.map((s) => [String(s.ownerUserId), s]));

    const items = convos.map((c) => {
      const peer = c.participants.find((p) => String(p._id) !== String(req.user._id));
      const unread = c.unreadCounts?.get?.(String(req.user._id)) || 0;
      return {
        ...c.toObject(),
        unreadCount: unread,
        peer,
        peerTeacherProfile: peer ? pMap.get(String(peer._id)) || null : null,
        peerSchool: peer ? sMap.get(String(peer._id)) || null : null,
        isIncomingRequest:
          c.status === 'request_pending' && String(c.initiatedBy) !== String(req.user._id),
      };
    });

    return sendSuccess(res, { data: items });
  })
);

router.get(
  '/unread-count',
  authenticate,
  asyncHandler(async (req, res) => {
    const convos = await Conversation.find({ participants: req.user._id }).select('unreadCounts');
    const uid = String(req.user._id);
    let unreadMessagesCount = 0;
    for (const c of convos) {
      unreadMessagesCount += c.unreadCounts?.get?.(uid) || 0;
    }
    return sendSuccess(res, { data: { unreadMessagesCount } });
  })
);

router.post(
  '/conversations',
  authenticate,
  requireActiveAccount,
  asyncHandler(async (req, res) => {
    const { recipientUserId, schoolId, jobId, applicationId } = req.body;
    if (!recipientUserId) throw new AppError('recipientUserId is required', 400, 'VALIDATION_ERROR');
    const convo = await getOrCreateConversation({
      senderUser: req.user,
      recipientUserId,
      schoolId,
      jobId,
      applicationId,
    });
    const io = req.app.get('io');
    if (io) {
      io.to(`user:${recipientUserId}`).emit('conversation:created', {
        conversationId: String(convo._id),
      });
    }
    return sendSuccess(res, { status: 201, data: convo });
  })
);

router.patch(
  '/conversations/:id/respond',
  authenticate,
  asyncHandler(async (req, res) => {
    const { action } = req.body; // accept | decline | block | unblock
    const convo = await Conversation.findById(req.params.id);
    if (!convo) throw new AppError('Conversation not found', 404, 'NOT_FOUND');
    if (!convo.participants.some((p) => String(p) === String(req.user._id))) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }

    if (action === 'accept' || action === 'decline') {
      if (convo.status !== 'request_pending') {
        throw new AppError('This conversation is not a pending request', 400, 'INVALID_ACTION');
      }
      // Only the recipient can accept or decline a pending message request
      if (String(convo.initiatedBy) === String(req.user._id)) {
        throw new AppError('Only the recipient can accept or decline a message request', 403, 'FORBIDDEN');
      }
      convo.status = action === 'accept' ? 'active' : 'declined';
    } else if (action === 'block') {
      convo.status = 'blocked';
      convo.blockedBy = req.user._id;
      const otherId = convo.participants.find((p) => String(p) !== String(req.user._id));
      await User.findByIdAndUpdate(req.user._id, { $addToSet: { blockedUsers: otherId } });
    } else if (action === 'unblock') {
      if (convo.status !== 'blocked') {
        throw new AppError('Conversation is not blocked', 400, 'INVALID_ACTION');
      }
      // Only the user who blocked the conversation can unblock it
      if (String(convo.blockedBy) !== String(req.user._id)) {
        throw new AppError('Only the user who blocked this conversation can unblock it', 403, 'FORBIDDEN');
      }
      convo.status = 'active';
      convo.blockedBy = undefined;
      const otherId = convo.participants.find((p) => String(p) !== String(req.user._id));
      await User.findByIdAndUpdate(req.user._id, { $pull: { blockedUsers: otherId } });
    } else {
      throw new AppError('Invalid action', 400, 'INVALID_ACTION');
    }

    await convo.save();
    const io = req.app.get('io');
    if (io) {
      const payload = {
        conversationId: String(convo._id),
        status: convo.status,
        blockedBy: convo.blockedBy ? String(convo.blockedBy) : null,
      };
      for (const p of convo.participants) {
        io.to(`user:${p}`).emit('conversation:status', payload);
      }
    }
    return sendSuccess(res, { message: `Conversation ${convo.status}`, data: convo });
  })
);

router.get(
  '/conversations/:id/messages',
  authenticate,
  asyncHandler(async (req, res) => {
    const convo = await Conversation.findById(req.params.id);
    if (!convo) throw new AppError('Conversation not found', 404, 'NOT_FOUND');
    if (!convo.participants.some((p) => String(p) === String(req.user._id))) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }

    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const filter = { conversationId: convo._id, isDeleted: false };
    if (req.query.before) {
      const beforeDate = new Date(req.query.before);
      if (!Number.isNaN(beforeDate.getTime())) {
        filter.createdAt = { $lt: beforeDate };
      }
    }

    // Fetch newest messages first, then reverse for chronological display
    const messagesDesc = await Message.find(filter)
      .populate('senderId', 'fullName role')
      .sort({ createdAt: -1 })
      .limit(limit);
    const messages = messagesDesc.reverse();

    // Mark messages as read
    const readRes = await Message.updateMany(
      { conversationId: convo._id, senderId: { $ne: req.user._id }, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id } }
    );
    convo.unreadCounts.set(String(req.user._id), 0);
    await convo.save();

    if ((readRes?.modifiedCount || 0) > 0) {
      const io = req.app.get('io');
      if (io) {
        const otherId = convo.participants.find((p) => String(p) !== String(req.user._id));
        let target = io.to(`conv:${convo._id}`);
        if (otherId) target = target.to(`user:${otherId}`);
        target.emit('message:read:ack', {
          conversationId: String(convo._id),
          readerId: String(req.user._id),
          readAt: new Date().toISOString(),
        });
      }
    }

    return sendSuccess(res, { data: messages });
  })
);

router.post(
  '/conversations/:id/messages',
  authenticate,
  requireActiveAccount,
  messageLimiter,
  asyncHandler(async (req, res) => {
    const io = req.app.get('io');
    const msg = await sendMessage(
      {
        conversationId: req.params.id,
        senderUser: req.user,
        text: req.body.text || '',
        attachments: req.body.attachments || [],
        sharedResumeUrl: req.body.sharedResumeUrl || '',
        sharedResumeName: req.body.sharedResumeName || '',
      },
      io
    );
    return sendSuccess(res, { status: 201, data: msg });
  })
);

module.exports = router;
