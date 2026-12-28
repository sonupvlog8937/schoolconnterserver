const router = require('express').Router();
const { Post, Comment, Like, Share, SavedPost, Report, School, SchoolMember, Job, TeacherProfile } = require('../models');
const { authenticate, optionalAuth, requireActiveAccount } = require('../middlewares/auth.middleware');
const { validate } = require('../middlewares/validate.middleware');
const { engagementLimiter, reportLimiter } = require('../middlewares/rateLimit.middleware');
const { createPostSchema, commentSchema, reportSchema } = require('../validators');
const { getFeed, computeBaseEngagementScore } = require('../services/feedRanking.service');
const { calculateTextSpamScore, isRapidLikeSpam, isRapidCommentSpam } = require('../services/spam.service');
const { createNotification } = require('../services/notification.service');
const { ROLES } = require('../constants/roles');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

// Hybrid smart feed
router.get(
  '/feed',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const result = await getFeed({
      userId: req.user?._id || null,
      tab: req.query.tab || 'for_you',
      lat: req.query.lat ? Number(req.query.lat) : null,
      lng: req.query.lng ? Number(req.query.lng) : null,
      state: req.query.state || '',
      city: req.query.city || '',
      page: Math.max(1, parseInt(req.query.page, 10) || 1),
      limit: Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 10)),
    });
    return sendSuccess(res, { data: result.items, meta: result.meta });
  })
);

router.get(
  '/my-posts',
  authenticate,
  asyncHandler(async (req, res) => {
    const posts = await Post.find({ authorUserId: req.user._id, isDeleted: false })
      .populate('schoolId', 'name slug logo isVerified')
      .populate('teacherProfileId', 'fullName slug profilePicture headline isCredentialsVerified')
      .populate('jobId', 'title slug salaryMin salaryMax vacancies deadline')
      .sort({ createdAt: -1 });
    return sendSuccess(res, { data: posts });
  })
);

router.get(
  '/saved',
  authenticate,
  asyncHandler(async (req, res) => {
    const saved = await SavedPost.find({ userId: req.user._id })
      .populate({
        path: 'postId',
        populate: [
          { path: 'schoolId', select: 'name slug logo isVerified city state' },
          { path: 'teacherProfileId', select: 'fullName slug profilePicture headline isCredentialsVerified' },
          { path: 'authorUserId', select: 'fullName role' },
        ],
      })
      .sort({ createdAt: -1 });
    return sendSuccess(res, { data: saved.filter((s) => s.postId && !s.postId.isDeleted) });
  })
);

router.post(
  '/',
  authenticate,
  requireActiveAccount,
  validate(createPostSchema),
  asyncHandler(async (req, res) => {
    const spamScore = calculateTextSpamScore(req.body.content);
    let authorType = 'teacher';
    let schoolId = null;
    let teacherProfileId = null;
    let isAuthorVerified = false;
    let state = '';
    let district = '';
    let city = '';
    let location = undefined;

    if (req.user.role === ROLES.SCHOOL_ADMIN || req.user.role === ROLES.SCHOOL_RECRUITER) {
      const membership = await SchoolMember.findOne({ userId: req.user._id, status: 'active' });
      const school = membership
        ? await School.findById(membership.schoolId)
        : req.user.role === ROLES.SCHOOL_ADMIN
          ? await School.findOne({ ownerUserId: req.user._id })
          : null;
      if (!school || school.isDeleted) {
        throw new AppError('No active school found for this account', 404, 'SCHOOL_NOT_FOUND');
      }
      if (membership && membership.memberRole !== 'owner' && !membership.permissions?.canManagePosts) {
        throw new AppError('Missing school permission: canManagePosts', 403, 'PERMISSION_DENIED');
      }
      authorType = 'school';
      schoolId = school._id;
      isAuthorVerified = Boolean(school.isVerified);
      state = school.state || '';
      district = school.district || '';
      city = school.city || '';
      location = school.location;
    } else if (req.user.role === ROLES.SUPER_ADMIN) {
      authorType = 'admin';
      isAuthorVerified = true;
    } else {
      const tp = await TeacherProfile.findOne({ userId: req.user._id });
      teacherProfileId = tp?._id;
      isAuthorVerified = Boolean(tp?.isCredentialsVerified);
      state = tp?.state || '';
      district = tp?.district || '';
      city = tp?.city || '';
      location = tp?.location;
    }

    let validatedJobId;
    if (req.body.jobId) {
      if (!schoolId && req.user.role !== ROLES.SUPER_ADMIN) {
        throw new AppError('Only schools can attach job vacancies to posts', 403, 'FORBIDDEN');
      }
      const job = await Job.findOne({ _id: req.body.jobId, isDeleted: false });
      if (!job || (schoolId && String(job.schoolId) !== String(schoolId))) {
        throw new AppError('Referenced job does not belong to your school', 403, 'FORBIDDEN');
      }
      validatedJobId = job._id;
    }

    const post = await Post.create({
      authorUserId: req.user._id,
      authorType,
      schoolId,
      teacherProfileId,
      postType: req.body.postType,
      title: req.body.title || '',
      content: req.body.content,
      media: req.body.media || [],
      tags: req.body.tags || [],
      subjects: req.body.subjects || [],
      jobId: validatedJobId,
      state,
      district,
      city,
      location,
      isAuthorVerified,
      spamScore,
      isFlagged: spamScore >= 70,
    });

    const populated = await Post.findById(post._id)
      .populate('authorUserId', 'fullName role')
      .populate('schoolId', 'name slug logo isVerified city state')
      .populate('teacherProfileId', 'fullName slug profilePicture headline isCredentialsVerified city state')
      .populate('jobId', 'title slug salaryMin salaryMax vacancies deadline');

    return sendSuccess(res, { status: 201, message: 'Post published!', data: populated });
  })
);

router.delete(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const post = await Post.findById(req.params.id);
    if (!post || post.isDeleted) throw new AppError('Post not found', 404, 'NOT_FOUND');
    if (String(post.authorUserId) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
      throw new AppError('Forbidden', 403, 'FORBIDDEN');
    }
    post.isDeleted = true;
    await post.save();
    return sendSuccess(res, { message: 'Post deleted' });
  })
);

router.post(
  '/:id/like',
  authenticate,
  engagementLimiter,
  asyncHandler(async (req, res) => {
    const post = await Post.findById(req.params.id);
    if (!post || post.isDeleted) throw new AppError('Post not found', 404, 'NOT_FOUND');

    const existing = await Like.findOne({ userId: req.user._id, targetType: 'post', targetId: post._id });
    if (existing) {
      await existing.deleteOne();
      post.likesCount = Math.max(0, post.likesCount - 1);
      post.engagementScore = computeBaseEngagementScore(post);
      await post.save();
      return sendSuccess(res, { message: 'Unliked', data: { liked: false, likesCount: post.likesCount } });
    }

    const spam = await isRapidLikeSpam(req.user._id);
    await Like.create({ userId: req.user._id, targetType: 'post', targetId: post._id, weight: spam ? 0.1 : 1 });
    post.likesCount += 1;
    post.engagementScore = computeBaseEngagementScore(post);
    await post.save();

    if (String(post.authorUserId) !== String(req.user._id) && !spam) {
      await createNotification({
        userId: post.authorUserId,
        type: 'new_like',
        title: `${req.user.fullName} liked your post`,
        message: post.content.slice(0, 90),
        link: `/explore?post=${post._id}`,
        actorUserId: req.user._id,
        entityType: 'post',
        entityId: post._id,
      });
    }

    return sendSuccess(res, { message: 'Liked', data: { liked: true, likesCount: post.likesCount } });
  })
);

// Nested comments list
router.get(
  '/:id/comments',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const comments = await Comment.find({ postId: req.params.id, isDeleted: false })
      .populate('authorUserId', 'fullName role')
      .sort({ createdAt: 1 })
      .limit(200);

    // Structure into nested tree
    const map = new Map();
    const roots = [];
    for (const c of comments) {
      map.set(String(c._id), { ...c.toObject(), replies: [] });
    }
    for (const c of comments) {
      const node = map.get(String(c._id));
      if (c.parentCommentId && map.has(String(c.parentCommentId))) {
        map.get(String(c.parentCommentId)).replies.push(node);
      } else {
        roots.push(node);
      }
    }

    return sendSuccess(res, { data: roots });
  })
);

router.post(
  '/:id/comments',
  authenticate,
  engagementLimiter,
  validate(commentSchema),
  asyncHandler(async (req, res) => {
    const post = await Post.findById(req.params.id);
    if (!post || post.isDeleted) throw new AppError('Post not found', 404, 'NOT_FOUND');

    const isSpam = await isRapidCommentSpam(req.user._id, req.body.content);
    if (isSpam) {
      throw new AppError('Duplicate or rapid commenting detected. Please wait a moment.', 429, 'SPAM_DETECTED');
    }

    const comment = await Comment.create({
      postId: post._id,
      authorUserId: req.user._id,
      parentCommentId: req.body.parentCommentId || null,
      content: req.body.content,
    });

    if (req.body.parentCommentId) {
      await Comment.findByIdAndUpdate(req.body.parentCommentId, { $inc: { repliesCount: 1 } });
    }
    post.commentsCount += 1;
    post.engagementScore = computeBaseEngagementScore(post);
    await post.save();

    if (String(post.authorUserId) !== String(req.user._id)) {
      await createNotification({
        userId: post.authorUserId,
        type: 'new_comment',
        title: `${req.user.fullName} commented on your post`,
        message: req.body.content.slice(0, 120),
        link: `/explore?post=${post._id}`,
        actorUserId: req.user._id,
        entityType: 'post',
        entityId: post._id,
      });
    }

    const populated = await Comment.findById(comment._id).populate('authorUserId', 'fullName role');
    return sendSuccess(res, { status: 201, message: 'Comment added', data: { ...populated.toObject(), replies: [] } });
  })
);

router.post(
  '/:id/share',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const post = await Post.findById(req.params.id);
    if (!post || post.isDeleted) throw new AppError('Post not found', 404, 'NOT_FOUND');

    await Share.create({
      userId: req.user?._id,
      targetType: 'post',
      targetId: post._id,
      channel: req.body.channel || 'copy_link',
    });
    post.sharesCount += 1;
    post.engagementScore = computeBaseEngagementScore(post);
    await post.save();

    return sendSuccess(res, { message: 'Share recorded', data: { sharesCount: post.sharesCount } });
  })
);

router.post(
  '/:id/save',
  authenticate,
  asyncHandler(async (req, res) => {
    const existing = await SavedPost.findOne({ userId: req.user._id, postId: req.params.id });
    if (existing) {
      await existing.deleteOne();
      await Post.findByIdAndUpdate(req.params.id, { $inc: { savesCount: -1 } });
      return sendSuccess(res, { message: 'Removed from saved posts', data: { saved: false } });
    }
    await SavedPost.create({ userId: req.user._id, postId: req.params.id });
    await Post.findByIdAndUpdate(req.params.id, { $inc: { savesCount: 1 } });
    return sendSuccess(res, { status: 201, message: 'Post saved', data: { saved: true } });
  })
);

router.post(
  '/report',
  authenticate,
  reportLimiter,
  validate(reportSchema),
  asyncHandler(async (req, res) => {
    const dup = await Report.findOne({
      reporterUserId: req.user._id,
      targetType: req.body.targetType,
      targetId: req.body.targetId,
      status: 'pending',
    });
    if (dup) {
      throw new AppError('You have already reported this item for moderation review.', 409, 'DUPLICATE_REPORT');
    }
    const report = await Report.create({
      reporterUserId: req.user._id,
      ...req.body,
    });
    if (req.body.targetType === 'post') {
      const count = await Report.countDocuments({ targetType: 'post', targetId: req.body.targetId, status: 'pending' });
      if (count >= 3) await Post.findByIdAndUpdate(req.body.targetId, { isFlagged: true });
    }
    return sendSuccess(res, { status: 201, message: 'Report submitted for moderation review', data: report });
  })
);

module.exports = router;
