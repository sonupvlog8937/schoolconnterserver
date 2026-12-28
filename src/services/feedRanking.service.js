const { Post, Follow, Like, SavedPost, TeacherProfile } = require('../models');
const { haversineDistanceKm, formatApproxDistance } = require('../utils/geo');
const { buildMeta } = require('../utils/pagination');

function computeBaseEngagementScore(post) {
  const likes = Number(post.likesCount || 0);
  const comments = Number(post.commentsCount || 0);
  const shares = Number(post.sharesCount || 0);
  const saves = Number(post.savesCount || 0);
  // Meaningful interactions (comments, shares, saves) outweigh raw likes
  const quality = likes * 1 + comments * 3.5 + shares * 4.5 + saves * 3;
  return Math.round(quality * 10) / 10;
}

/**
 * Hybrid smart feed ranking algorithm implementing Section 6C:
 * Multi-tier India-wide proximity + qualification/subject relevance + engagement quality + recency + verification.
 */
function scorePostForUser({ post, teacher, followedSchoolIds, followedUserIds, viewerCoords }) {
  let score = 0;

  // 1. Recency decay (up to 35 pts)
  const ageHours = Math.max(0, (Date.now() - new Date(post.createdAt).getTime()) / 3600000);
  score += 35 * Math.exp(-ageHours / 96);

  // 2. Engagement quality & anti-spam dampening (up to 25 pts)
  const eng = computeBaseEngagementScore(post);
  score += Math.min(25, Math.log1p(eng) * 6);
  if (post.spamScore > 30) score -= 25;

  // 3. School/Author verification boost (12 pts)
  if (post.isAuthorVerified) score += 12;

  // 4. Following boost (18 pts)
  if (post.schoolId && followedSchoolIds.has(String(post.schoolId._id || post.schoolId))) {
    score += 18;
  } else if (followedUserIds.has(String(post.authorUserId?._id || post.authorUserId))) {
    score += 12;
  }

  // 5. Location-based tiered relevance (never excludes other Indian states!)
  let distanceKm = null;
  const refCoords = viewerCoords || teacher?.location?.coordinates || null;
  if (refCoords && post.location?.coordinates) {
    distanceKm = haversineDistanceKm(refCoords, post.location.coordinates);
  }
  if (distanceKm !== null) {
    if (distanceKm <= 25) score += 28; // Same city/nearby
    else if (distanceKm <= 100) score += 20; // Nearby district
    else if (distanceKm <= 350) score += 12; // Same region/state
    else score += 5; // All India discoverable
  } else if (teacher?.city && post.city && teacher.city.toLowerCase() === post.city.toLowerCase()) {
    score += 24;
  } else if (
    teacher?.district &&
    post.district &&
    teacher.district.toLowerCase() === post.district.toLowerCase()
  ) {
    score += 18;
  } else if (teacher?.state && post.state && teacher.state.toLowerCase() === post.state.toLowerCase()) {
    score += 12;
  } else if (
    teacher?.preferredJobLocations?.some((loc) =>
      String(post.city || '').toLowerCase().includes(loc.toLowerCase()) ||
      String(post.state || '').toLowerCase().includes(loc.toLowerCase())
    )
  ) {
    score += 15;
  }

  // 6. Subject / hiring relevance (up to 18 pts)
  if (post.postType === 'hiring') score += 8;
  if (teacher?.subjects?.length && post.subjects?.length) {
    const tSet = new Set(teacher.subjects.map((s) => s.toLowerCase()));
    const matches = post.subjects.filter((s) => tSet.has(s.toLowerCase()));
    if (matches.length > 0) score += 10 + Math.min(8, matches.length * 4);
  }

  return { score: Math.round(score * 10) / 10, distanceKm };
}

async function getFeed({ userId = null, tab = 'for_you', lat = null, lng = null, state = '', city = '', page = 1, limit = 12 }) {
  let teacher = null;
  let followedSchoolIds = new Set();
  let followedUserIds = new Set();

  if (userId) {
    const [tDoc, follows] = await Promise.all([
      TeacherProfile.findOne({ userId }),
      Follow.find({ followerUserId: userId }),
    ]);
    teacher = tDoc;
    for (const f of follows) {
      if (f.targetType === 'school' && f.targetSchoolId) followedSchoolIds.add(String(f.targetSchoolId));
      if (f.targetType === 'teacher' && f.targetUserId) followedUserIds.add(String(f.targetUserId));
    }
  }

  const filter = { isDeleted: false, isFlagged: false };
  if (tab === 'hiring') filter.postType = 'hiring';
  if (tab === 'following' && userId) {
    const ors = [];
    if (followedSchoolIds.size > 0) ors.push({ schoolId: { $in: [...followedSchoolIds] } });
    if (followedUserIds.size > 0) ors.push({ authorUserId: { $in: [...followedUserIds] } });
    if (ors.length === 0) {
      return { items: [], meta: buildMeta(0, page, limit) };
    }
    filter.$or = ors;
  }
  if (state && state !== 'All India') filter.state = new RegExp(`^${state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
  if (city) filter.city = new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

  const candidates = await Post.find(filter)
    .populate('authorUserId', 'fullName role')
    .populate('schoolId', 'name slug logo board isVerified city state followersCount')
    .populate('teacherProfileId', 'fullName slug profilePicture headline isCredentialsVerified city state')
    .populate('jobId', 'title slug position subject vacancies salaryMin salaryMax deadline status city state')
    .sort({ createdAt: -1 })
    .limit(150);

  const viewerCoords =
    lng !== null && lat !== null && Number.isFinite(Number(lng)) && Number.isFinite(Number(lat))
      ? [Number(lng), Number(lat)]
      : null;

  const ranked = candidates.map((post) => {
    const { score, distanceKm } = scorePostForUser({
      post,
      teacher,
      followedSchoolIds,
      followedUserIds,
      viewerCoords,
    });
    return { post, score, distanceKm };
  });

  if (tab === 'latest') {
    ranked.sort((a, b) => new Date(b.post.createdAt) - new Date(a.post.createdAt));
  } else if (tab === 'nearby') {
    ranked.sort((a, b) => {
      const da = a.distanceKm !== null ? a.distanceKm : 99999;
      const db = b.distanceKm !== null ? b.distanceKm : 99999;
      if (da !== db) return da - db;
      return b.score - a.score;
    });
  } else {
    ranked.sort((a, b) => b.score - a.score);
  }

  const total = ranked.length;
  const skip = (page - 1) * limit;
  const slice = ranked.slice(skip, skip + limit);

  let likedSet = new Set();
  let savedSet = new Set();
  if (userId && slice.length > 0) {
    const ids = slice.map((x) => x.post._id);
    const [likes, saves] = await Promise.all([
      Like.find({ userId, targetType: 'post', targetId: { $in: ids } }).select('targetId'),
      SavedPost.find({ userId, postId: { $in: ids } }).select('postId'),
    ]);
    likedSet = new Set(likes.map((l) => String(l.targetId)));
    savedSet = new Set(saves.map((s) => String(s.postId)));
  }

  const items = slice.map(({ post, score, distanceKm }) => {
    const obj = post.toObject();
    return {
      ...obj,
      rankingScore: score,
      distanceKm,
      distanceLabel: formatApproxDistance(distanceKm),
      isLiked: likedSet.has(String(post._id)),
      isSaved: savedSet.has(String(post._id)),
      isFollowingAuthor:
        (post.schoolId && followedSchoolIds.has(String(post.schoolId._id || post.schoolId))) ||
        followedUserIds.has(String(post.authorUserId?._id || post.authorUserId)),
    };
  });

  return { items, meta: buildMeta(total, page, limit) };
}

module.exports = { getFeed, computeBaseEngagementScore };
