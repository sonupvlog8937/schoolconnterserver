const { Conversation, Message, JobApplication, SchoolMember, TeacherProfile, User } = require('../models');
const { ROLES } = require('../constants/roles');
const AppError = require('../utils/AppError');
const { createNotification } = require('./notification.service');

async function getOrCreateConversation({ senderUser, recipientUserId, schoolId = null, jobId = null, applicationId = null }) {
  if (String(senderUser._id) === String(recipientUserId)) {
    throw new AppError('Cannot start a conversation with yourself', 400, 'SELF_MESSAGE');
  }

  const recipient = await User.findById(recipientUserId);
  if (!recipient || recipient.isDeleted) {
    throw new AppError('Recipient not found', 404, 'USER_NOT_FOUND');
  }

  if (
    (recipient.blockedUsers || []).some((id) => String(id) === String(senderUser._id)) ||
    (senderUser.blockedUsers || []).some((id) => String(id) === String(recipientUserId))
  ) {
    throw new AppError('Messaging is blocked between these users', 403, 'USER_BLOCKED');
  }

  const ids = [String(senderUser._id), String(recipientUserId)].sort();
  const pairKey = `${ids[0]}:${ids[1]}`;

  let convo = await Conversation.findOne({ pairKey });
  if (convo) return convo;

  // Determine whether conversation starts active or as a message request
  let status = 'active';
  const senderIsSchool =
    senderUser.role === ROLES.SCHOOL_ADMIN || senderUser.role === ROLES.SCHOOL_RECRUITER;
  if (senderIsSchool && recipient.role === ROLES.TEACHER) {
    const member = await SchoolMember.findOne({ userId: senderUser._id, status: 'active' });
    const resolvedSchoolId = schoolId || member?.schoolId;
    const hasApplication = resolvedSchoolId
      ? await JobApplication.exists({ schoolId: resolvedSchoolId, userId: recipientUserId })
      : false;
    // Respect teacher messaging privacy preference when no application exists
    if (!hasApplication) {
      const tp = await TeacherProfile.findOne({ userId: recipientUserId }).select('visibilitySettings');
      if (tp?.visibilitySettings?.allowMessagesFromSchools === false) {
        throw new AppError(
          'This educator has disabled unsolicited direct messages from schools.',
          403,
          'MESSAGING_DISABLED_BY_TEACHER'
        );
      }
    }
    // Allow direct chat when there is a recruitment application; otherwise send as message request
    status = hasApplication ? 'active' : 'request_pending';
  }

  convo = await Conversation.create({
    participants: [senderUser._id, recipientUserId],
    initiatedBy: senderUser._id,
    schoolId: schoolId || undefined,
    jobId: jobId || undefined,
    applicationId: applicationId || undefined,
    status,
    unreadCounts: new Map([
      [String(senderUser._id), 0],
      [String(recipientUserId), 0],
    ]),
  });

  return convo;
}

async function sendMessage({ conversationId, senderUser, text = '', attachments = [], sharedResumeUrl = '', sharedResumeName = '' }, io = null) {
  const convo = await Conversation.findById(conversationId);
  if (!convo) throw new AppError('Conversation not found', 404, 'NOT_FOUND');

  if (!convo.participants.some((p) => String(p) === String(senderUser._id))) {
    throw new AppError('You are not a participant of this conversation', 403, 'FORBIDDEN');
  }
  const participantUsers = await User.find({ _id: { $in: convo.participants } }).select('blockedUsers');
  const otherUser = participantUsers.find((u) => String(u._id) !== String(senderUser._id));
  const selfUser = participantUsers.find((u) => String(u._id) === String(senderUser._id));
  if (
    (otherUser?.blockedUsers || []).some((id) => String(id) === String(senderUser._id)) ||
    (selfUser?.blockedUsers || []).some((id) => String(id) === String(otherUser?._id))
  ) {
    throw new AppError('Messaging is blocked between these users', 403, 'USER_BLOCKED');
  }
  if (convo.status === 'blocked') {
    throw new AppError('This conversation is blocked', 403, 'CONVERSATION_BLOCKED');
  }
  if (convo.status === 'declined') {
    throw new AppError('This message request was declined', 403, 'CONVERSATION_DECLINED');
  }

  const cleanText = String(text || '').trim();
  const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
  if (!cleanText && !hasAttachments && !sharedResumeUrl) {
    throw new AppError('Message cannot be empty', 400, 'EMPTY_MESSAGE');
  }

  const msg = await Message.create({
    conversationId: convo._id,
    senderId: senderUser._id,
    text: cleanText,
    attachments,
    sharedResumeUrl,
    sharedResumeName,
    readBy: [senderUser._id],
  });

  const recipientId = convo.participants.find((p) => String(p) !== String(senderUser._id));
  convo.lastMessageText = msg.text || (sharedResumeUrl ? 'Shared a resume' : 'Sent an attachment');
  convo.lastMessageAt = msg.createdAt;
  convo.lastMessageSenderId = senderUser._id;
  if (recipientId) {
    const prev = convo.unreadCounts.get(String(recipientId)) || 0;
    convo.unreadCounts.set(String(recipientId), prev + 1);
  }
  await convo.save();

  const populated = await Message.findById(msg._id).populate('senderId', 'fullName role');

  if (io) {
    let target = io.to(`conv:${convo._id}`).to(`user:${senderUser._id}`);
    if (recipientId) {
      target = target.to(`user:${recipientId}`);
    }
    target.emit('message:new', populated.toObject());
    if (recipientId) {
      io.to(`user:${recipientId}`).emit('conversation:updated', {
        conversationId: String(convo._id),
        senderId: String(senderUser._id),
        lastMessageText: convo.lastMessageText,
        lastMessageAt: convo.lastMessageAt,
        unreadCount: convo.unreadCounts.get(String(recipientId)) || 0,
      });
    }
  }

  if (recipientId) {
    await createNotification({
      userId: recipientId,
      type: 'new_message',
      title: `New message from ${senderUser.fullName}`,
      message: convo.lastMessageText.slice(0, 140),
      link: `/messages?conversation=${convo._id}`,
      actorUserId: senderUser._id,
      entityType: 'conversation',
      entityId: convo._id,
    });
  }

  return populated;
}

module.exports = { getOrCreateConversation, sendMessage };
