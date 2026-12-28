const router = require('express').Router();
const env = require('../config/env');
const { Follow, Connection, School, TeacherProfile, Share, User } = require('../models');
const { authenticate, optionalAuth } = require('../middlewares/auth.middleware');
const { createNotification } = require('../services/notification.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

async function isBlockedEitherWay(userIdA, userIdB) {
  const users = await User.find({ _id: { $in: [userIdA, userIdB] } }).select('blockedUsers').lean();
  const a = users.find((u) => String(u._id) === String(userIdA));
  const b = users.find((u) => String(u._id) === String(userIdB));
  return Boolean(
    (a?.blockedUsers || []).some((id) => String(id) === String(userIdB)) ||
    (b?.blockedUsers || []).some((id) => String(id) === String(userIdA))
  );
}

// Follow / unfollow a school
router.post(
  '/follow/school/:schoolId',
  authenticate,
  asyncHandler(async (req, res) => {
    const school = await School.findById(req.params.schoolId);
    if (!school || school.isDeleted) throw new AppError('School not found', 404, 'NOT_FOUND');

    const existing = await Follow.findOne({
      followerUserId: req.user._id,
      targetType: 'school',
      targetSchoolId: school._id,
    });
    if (existing) {
      await existing.deleteOne();
      school.followersCount = Math.max(0, school.followersCount - 1);
      await school.save();
      return sendSuccess(res, { message: 'Unfollowed school', data: { following: false, followersCount: school.followersCount } });
    }

    await Follow.create({
      followerUserId: req.user._id,
      targetType: 'school',
      targetSchoolId: school._id,
    });
    school.followersCount += 1;
    await school.save();

    if (school.ownerUserId) {
      await createNotification({
        userId: school.ownerUserId,
        type: 'new_school_follower',
        title: `New follower for ${school.name}`,
        message: `${req.user.fullName} started following ${school.name}.`,
        link: '/school/dashboard/followers',
        actorUserId: req.user._id,
        entityType: 'school',
        entityId: school._id,
      });
    }

    return sendSuccess(res, {
      status: 201,
      message: `Following ${school.name}`,
      data: { following: true, followersCount: school.followersCount },
    });
  })
);

// Follow / unfollow a teacher
router.post(
  '/follow/teacher/:userId',
  authenticate,
  asyncHandler(async (req, res) => {
    if (String(req.params.userId) === String(req.user._id)) {
      throw new AppError('Cannot follow yourself', 400, 'SELF_FOLLOW');
    }
    if (await isBlockedEitherWay(req.user._id, req.params.userId)) {
      throw new AppError('Interaction is blocked between these users', 403, 'USER_BLOCKED');
    }
    const existing = await Follow.findOne({
      followerUserId: req.user._id,
      targetType: 'teacher',
      targetUserId: req.params.userId,
    });
    const targetProfile = await TeacherProfile.findOne({ userId: req.params.userId });

    if (existing) {
      await existing.deleteOne();
      if (targetProfile) {
        targetProfile.followersCount = Math.max(0, targetProfile.followersCount - 1);
        await targetProfile.save();
      }
      return sendSuccess(res, { message: 'Unfollowed', data: { following: false } });
    }

    await Follow.create({
      followerUserId: req.user._id,
      targetType: 'teacher',
      targetUserId: req.params.userId,
    });
    if (targetProfile) {
      targetProfile.followersCount += 1;
      await targetProfile.save();
    }

    await createNotification({
      userId: req.params.userId,
      type: 'new_teacher_follower',
      title: `${req.user.fullName} started following you`,
      message: 'View their profile to connect back.',
      link: '/teacher/dashboard/following',
      actorUserId: req.user._id,
    });

    return sendSuccess(res, { status: 201, message: 'Following educator', data: { following: true } });
  })
);

// My following list
router.get(
  '/following',
  authenticate,
  asyncHandler(async (req, res) => {
    const follows = await Follow.find({ followerUserId: req.user._id })
      .populate('targetSchoolId', 'name slug logo board isVerified city state followersCount activeVacanciesCount')
      .populate('targetUserId', 'fullName role')
      .sort({ createdAt: -1 });

    const teacherUserIds = follows.filter((f) => f.targetType === 'teacher' && f.targetUserId).map((f) => f.targetUserId._id);
    const profiles = await TeacherProfile.find({ userId: { $in: teacherUserIds } }).select(
      'userId fullName slug profilePicture headline city state isCredentialsVerified'
    );
    const profileMap = new Map(profiles.map((p) => [String(p.userId), p]));

    return sendSuccess(res, {
      data: {
        schools: follows.filter((f) => f.targetType === 'school' && f.targetSchoolId).map((f) => f.targetSchoolId),
        teachers: follows
          .filter((f) => f.targetType === 'teacher' && f.targetUserId)
          .map((f) => profileMap.get(String(f.targetUserId._id)) || f.targetUserId),
      },
    });
  })
);

// Follow suggestions
router.get(
  '/suggestions',
  authenticate,
  asyncHandler(async (req, res) => {
    const existingFollows = await Follow.find({ followerUserId: req.user._id });
    const followedSchools = existingFollows.filter((f) => f.targetSchoolId).map((f) => f.targetSchoolId);
    const followedUsers = existingFollows.filter((f) => f.targetUserId).map((f) => f.targetUserId);

    const [schools, teachers] = await Promise.all([
      School.find({
        _id: { $nin: followedSchools },
        isDeleted: false,
        isSuspended: false,
      })
        .sort({ isVerified: -1, activeVacanciesCount: -1, followersCount: -1 })
        .limit(5),
      TeacherProfile.find({
        userId: { $nin: [req.user._id, ...followedUsers] },
        'visibilitySettings.publicProfile': { $ne: false },
      })
        .select('userId fullName slug profilePicture headline city state isCredentialsVerified subjects')
        .sort({ isCredentialsVerified: -1, profileCompletion: -1 })
        .limit(5),
    ]);

    return sendSuccess(res, { data: { schools: schools.map((s) => s.toPublicJSON()), teachers } });
  })
);

// Connections (LinkedIn-style)
router.get(
  '/connections',
  authenticate,
  asyncHandler(async (req, res) => {
    const all = await Connection.find({
      $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }],
    })
      .populate('requesterId', 'fullName role')
      .populate('recipientId', 'fullName role')
      .sort({ updatedAt: -1 });

    const userIds = [
      ...new Set(
        all.flatMap((c) => [String(c.requesterId?._id), String(c.recipientId?._id)]).filter(Boolean)
      ),
    ];
    const profiles = await TeacherProfile.find({ userId: { $in: userIds } }).select(
      'userId fullName slug profilePicture headline city state subjects isCredentialsVerified'
    );
    const pMap = new Map(profiles.map((p) => [String(p.userId), p]));

    const enrich = (c) => {
      const other =
        String(c.requesterId?._id) === String(req.user._id) ? c.recipientId : c.requesterId;
      return {
        _id: c._id,
        status: c.status,
        message: c.message,
        direction: String(c.requesterId?._id) === String(req.user._id) ? 'outgoing' : 'incoming',
        peer: other,
        peerProfile: pMap.get(String(other?._id)) || null,
        acceptedAt: c.acceptedAt,
        createdAt: c.createdAt,
      };
    };

    const enriched = all.map(enrich);
    return sendSuccess(res, {
      data: {
        accepted: enriched.filter((c) => c.status === 'accepted'),
        incoming: enriched.filter((c) => c.status === 'pending' && c.direction === 'incoming'),
        outgoing: enriched.filter((c) => c.status === 'pending' && c.direction === 'outgoing'),
      },
    });
  })
);

router.post(
  '/connections/request',
  authenticate,
  asyncHandler(async (req, res) => {
    const { recipientId, message = '' } = req.body;
    if (!recipientId || String(recipientId) === String(req.user._id)) {
      throw new AppError('Valid recipient required', 400, 'VALIDATION_ERROR');
    }
    if (await isBlockedEitherWay(req.user._id, recipientId)) {
      throw new AppError('Connection request blocked between these users', 403, 'USER_BLOCKED');
    }
    const ids = [String(req.user._id), String(recipientId)].sort();
    const pairKey = `${ids[0]}:${ids[1]}`;
    const existing = await Connection.findOne({ pairKey });
    if (existing) {
      return sendSuccess(res, { message: `Connection is already ${existing.status}`, data: existing });
    }
    const conn = await Connection.create({
      requesterId: req.user._id,
      recipientId,
      message,
      status: 'pending',
    });
    await createNotification({
      userId: recipientId,
      type: 'new_connection_request',
      title: `${req.user.fullName} sent a connection request`,
      message: message || 'Connect on SchoolConnect India',
      link: '/teacher/dashboard/connections',
      actorUserId: req.user._id,
    });
    return sendSuccess(res, { status: 201, message: 'Connection request sent', data: conn });
  })
);

router.patch(
  '/connections/:id/respond',
  authenticate,
  asyncHandler(async (req, res) => {
    const { action } = req.body;
    if (!['accept', 'reject'].includes(action)) throw new AppError('Invalid action', 400, 'VALIDATION_ERROR');
    const conn = await Connection.findOne({ _id: req.params.id, recipientId: req.user._id });
    if (!conn) throw new AppError('Connection request not found', 404, 'NOT_FOUND');

    conn.status = action === 'accept' ? 'accepted' : 'rejected';
    if (action === 'accept') {
      conn.acceptedAt = new Date();
      await Promise.all([
        TeacherProfile.updateOne({ userId: conn.requesterId }, { $inc: { connectionsCount: 1 } }),
        TeacherProfile.updateOne({ userId: conn.recipientId }, { $inc: { connectionsCount: 1 } }),
      ]);
      await createNotification({
        userId: conn.requesterId,
        type: 'connection_accepted',
        title: `${req.user.fullName} accepted your connection request`,
        message: 'You are now connected on SchoolConnect India.',
        link: '/teacher/dashboard/connections',
        actorUserId: req.user._id,
      });
    }
    await conn.save();
    return sendSuccess(res, { message: `Connection ${conn.status}`, data: conn });
  })
);

// Block / Unblock Users
router.get(
  '/blocked',
  authenticate,
  asyncHandler(async (req, res) => {
    const me = await User.findById(req.user._id)
      .select('blockedUsers')
      .populate('blockedUsers', 'fullName role');
    return sendSuccess(res, { data: me?.blockedUsers || [] });
  })
);

router.post(
  '/block/:userId',
  authenticate,
  asyncHandler(async (req, res) => {
    const targetId = req.params.userId;
    if (String(targetId) === String(req.user._id)) {
      throw new AppError('Cannot block yourself', 400, 'SELF_BLOCK');
    }
    const target = await User.findById(targetId).select('_id');
    if (!target) throw new AppError('User not found', 404, 'NOT_FOUND');

    const me = await User.findByIdAndUpdate(
      req.user._id,
      { $addToSet: { blockedUsers: target._id } },
      { new: true }
    )
      .select('blockedUsers')
      .populate('blockedUsers', 'fullName role');

    // Clean up mutual follows & connections
    await Promise.all([
      Follow.deleteMany({
        $or: [
          { followerUserId: req.user._id, targetUserId: target._id },
          { followerUserId: target._id, targetUserId: req.user._id },
        ],
      }),
      Connection.deleteMany({
        $or: [
          { requesterId: req.user._id, recipientId: target._id },
          { requesterId: target._id, recipientId: req.user._id },
        ],
      }),
    ]);

    return sendSuccess(res, { message: 'User blocked', data: me?.blockedUsers || [] });
  })
);

router.delete(
  '/block/:userId',
  authenticate,
  asyncHandler(async (req, res) => {
    const me = await User.findByIdAndUpdate(
      req.user._id,
      { $pull: { blockedUsers: req.params.userId } },
      { new: true }
    )
      .select('blockedUsers')
      .populate('blockedUsers', 'fullName role');
    return sendSuccess(res, { message: 'User unblocked', data: me?.blockedUsers || [] });
  })
);

// Referrals overview (privacy-safe: never exposes referred users' emails/mobiles)
router.get(
  '/referrals',
  authenticate,
  asyncHandler(async (req, res) => {
    const me = await User.findById(req.user._id).select('referralCode referralCount');
    const referred = await User.find({ referredBy: req.user._id, isDeleted: { $ne: true } })
      .select('fullName role accountStatus createdAt')
      .sort({ createdAt: -1 })
      .limit(50);
    const code = me?.referralCode || '';
    const referralUrl = code ? `${env.clientUrl}/register?ref=${encodeURIComponent(code)}` : '';
    return sendSuccess(res, {
      data: {
        referralCode: code,
        referralUrl,
        totalReferrals: me?.referralCount || referred.length,
        referrals: referred,
      },
    });
  })
);

router.post(
  '/share',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { targetType, targetId, channel = 'copy_link' } = req.body;
    const allowedTargets = ['school', 'teacher', 'job', 'post'];
    if (!allowedTargets.includes(targetType) || !targetId) {
      throw new AppError('Valid targetType and targetId are required', 400, 'VALIDATION_ERROR');
    }
    await Share.create({
      userId: req.user?._id,
      targetType,
      targetId,
      channel: String(channel).slice(0, 40),
    });
    return sendSuccess(res, { status: 201, message: 'Shared' });
  })
);

module.exports = router;
