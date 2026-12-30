const router = require('express').Router();
const { School, TeacherProfile, Job, Post, SearchHistory, SavedJob, JobApplication } = require('../models');
const { optionalAuth, authenticate } = require('../middlewares/auth.middleware');
const { calculateMatchScore } = require('../services/matching.service');
const {
  escapeRegex,
  buildMultiTokenAndFilter,
  scoreDocument,
  rankFuzzyDocuments,
  generateRelatedSuggestions,
  normalizeText,
} = require('../services/searchEngine.service');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');

const getSchoolFields = (s) => [
  { value: s.name, weight: 1.5 },
  { value: s.city, weight: 1.35 },
  { value: s.district, weight: 1.3 },
  { value: s.state, weight: 1.0 },
  { value: s.address, weight: 1.1 },
  { value: s.pinCode, weight: 1.0 },
  { value: s.board, weight: 1.2 },
  { value: s.schoolCategory, weight: 0.9 },
  { value: s.udiseCode, weight: 1.2 },
];

const getTeacherFields = (t) => [
  { value: t.fullName, weight: 1.5 },
  { value: t.subjects, weight: 1.45 },
  { value: t.headline, weight: 1.2 },
  { value: t.skills, weight: 1.15 },
  { value: t.city, weight: 1.35 },
  { value: t.district, weight: 1.3 },
  { value: t.state, weight: 1.0 },
  { value: t.currentLocationText, weight: 1.2 },
  { value: t.preferredJobLocations, weight: 1.15 },
  { value: [t.highestQualification, t.teachingQualification], weight: 1.0 },
];

const getJobFields = (j) => [
  { value: j.title, weight: 1.5 },
  { value: j.subject, weight: 1.45 },
  { value: j.position, weight: 1.25 },
  { value: j.board, weight: 1.15 },
  { value: j.city, weight: 1.35 },
  { value: j.district, weight: 1.3 },
  { value: j.state, weight: 1.0 },
  { value: j.addressLabel, weight: 1.1 },
  { value: j.requiredQualification, weight: 0.9 },
  { value: j.requiredSkills, weight: 1.0 },
  { value: j.description, weight: 0.6 },
];

const getPostFields = (p) => [
  { value: p.title, weight: 1.4 },
  { value: p.tags, weight: 1.2 },
  { value: p.subjects, weight: 1.3 },
  { value: p.city, weight: 1.15 },
  { value: p.content, weight: 0.85 },
];

function rankDocsBySynergy(docs, q, getFields, limit) {
  if (!q || !docs.length) return docs.slice(0, limit);
  return docs
    .map((doc) => ({ doc, ...scoreDocument(q, getFields(doc)) }))
    .sort((a, b) => b.rawScore - a.rawScore)
    .slice(0, limit)
    .map((x) => x.doc);
}

// Unified global search: multi-term Subject + Location synergy + fuzzy related fallback + rich filters
router.get(
  '/',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const category = req.query.category || 'all';
    const limit = Math.min(25, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const sort = String(req.query.sort || 'relevance');

    const filters = {
      subject: String(req.query.subject || '').trim(),
      state: String(req.query.state || '').trim(),
      city: String(req.query.city || '').trim(),
      board: String(req.query.board || '').trim(),
      position: String(req.query.position || '').trim(),
      jobType: String(req.query.jobType || '').trim(),
      minSalary: req.query.minSalary ? Number(req.query.minSalary) : 0,
      minExperience: req.query.minExperience !== undefined && req.query.minExperience !== '' ? Number(req.query.minExperience) : null,
      verified: req.query.verified === 'true',
    };

    const hasFilters = Boolean(
      filters.subject ||
        (filters.state && filters.state !== 'All India') ||
        filters.city ||
        filters.board ||
        filters.position ||
        filters.jobType ||
        filters.minSalary > 0 ||
        (filters.minExperience !== null && filters.minExperience > 0) ||
        filters.verified
    );

    if (!q && !hasFilters) {
      return sendSuccess(res, {
        data: {
          query: '',
          isApproximateMatch: false,
          didYouMean: '',
          relatedSuggestions: [],
          appliedFilters: filters,
          schools: [],
          teachers: [],
          jobs: [],
          posts: [],
        },
      });
    }

    const wantSchools = category === 'all' || category === 'schools';
    const wantTeachers = category === 'all' || category === 'teachers';
    const wantJobs = category === 'all' || category === 'jobs';
    const wantPosts = category === 'all' || category === 'posts';

    const stateActive = filters.state && filters.state !== 'All India';
    const stateRx = stateActive ? new RegExp(`^${escapeRegex(filters.state)}$`, 'i') : null;
    const cityRx = filters.city ? new RegExp(escapeRegex(filters.city), 'i') : null;
    const subjectRx = filters.subject ? new RegExp(escapeRegex(filters.subject), 'i') : null;
    const boardRx = filters.board ? new RegExp(`^${escapeRegex(filters.board)}$`, 'i') : null;
    const posRx = filters.position ? new RegExp(`^${escapeRegex(filters.position)}$`, 'i') : null;
    const jobTypeRx = filters.jobType ? new RegExp(`^${escapeRegex(filters.jobType)}$`, 'i') : null;

    // Base structural filter per collection (preserved even during fuzzy fallback)
    const schoolBase = { isDeleted: false, isSuspended: false };
    if (stateRx) schoolBase.state = stateRx;
    if (boardRx) schoolBase.board = boardRx;
    if (filters.verified) schoolBase.isVerified = true;

    const teacherBase = { 'visibilitySettings.publicProfile': { $ne: false } };
    if (stateRx) teacherBase.state = stateRx;
    if (subjectRx) teacherBase.subjects = subjectRx;
    if (filters.verified) teacherBase.isCredentialsVerified = true;
    if (filters.minExperience !== null && Number.isFinite(filters.minExperience)) {
      teacherBase.totalExperienceYears = { $gte: filters.minExperience };
    }

    const jobBase = { isDeleted: false, status: 'open', deadline: { $gte: new Date() } };
    if (stateRx) jobBase.state = stateRx;
    if (boardRx) jobBase.board = boardRx;
    if (subjectRx) jobBase.subject = subjectRx;
    if (posRx) jobBase.position = posRx;
    if (jobTypeRx) jobBase.jobType = jobTypeRx;
    if (filters.minSalary > 0) {
      jobBase.$or = [
        { salaryPeriod: { $ne: 'annual' }, salaryMax: { $gte: filters.minSalary } },
        { salaryPeriod: { $ne: 'annual' }, salaryMax: { $in: [0, null] }, salaryMin: { $gte: filters.minSalary } },
        { salaryPeriod: 'annual', salaryMax: { $gte: filters.minSalary * 12 } },
        { salaryPeriod: 'annual', salaryMax: { $in: [0, null] }, salaryMin: { $gte: filters.minSalary * 12 } },
      ];
    }
    if (filters.minExperience !== null && Number.isFinite(filters.minExperience)) {
      jobBase.experienceMax = { $gte: filters.minExperience };
    }
    if (filters.verified) {
      const verifiedIds = await School.find({ isDeleted: false, isSuspended: false, isVerified: true }).distinct('_id');
      jobBase.schoolId = { $in: verifiedIds };
    }

    const postBase = { isDeleted: false, isFlagged: false };
    if (subjectRx) postBase.subjects = subjectRx;

    // Add city/town/district & text query $and clauses
    const buildFilter = (base, cityFields, qFields) => {
      const andClauses = [];
      if (cityRx) andClauses.push({ $or: cityFields.map((f) => ({ [f]: cityRx })) });
      if (q) {
        const qClause = buildMultiTokenAndFilter(q, qFields);
        if (qClause) andClauses.push(qClause);
      }
      return andClauses.length ? { ...base, $and: andClauses } : { ...base };
    };

    const schoolFilter = buildFilter(
      schoolBase,
      ['city', 'district', 'address', 'state'],
      ['name', 'city', 'district', 'state', 'address', 'pinCode', 'board', 'schoolCategory', 'udiseCode']
    );
    const teacherFilter = buildFilter(
      teacherBase,
      ['city', 'district', 'currentLocationText', 'preferredJobLocations', 'state'],
      ['fullName', 'subjects', 'headline', 'city', 'district', 'state', 'currentLocationText', 'preferredJobLocations', 'skills', 'highestQualification', 'teachingQualification']
    );
    const jobFilter = buildFilter(
      jobBase,
      ['city', 'district', 'addressLabel', 'state'],
      ['title', 'subject', 'position', 'board', 'city', 'district', 'state', 'addressLabel', 'requiredQualification', 'requiredSkills', 'description']
    );
    const postFilter = buildFilter(
      postBase,
      ['city'],
      ['title', 'content', 'tags', 'subjects', 'city']
    );

    const jobSort = sort === 'salary' ? { salaryMax: -1, createdAt: -1 } : sort === 'newest' ? { createdAt: -1 } : { isFeatured: -1, createdAt: -1 };
    const teacherSort = sort === 'experience' ? { totalExperienceYears: -1, profileCompletion: -1 } : sort === 'newest' ? { createdAt: -1 } : { isCredentialsVerified: -1, profileCompletion: -1 };
    const schoolSort = sort === 'newest' ? { createdAt: -1 } : { isVerified: -1, followersCount: -1 };

    const fetchLimit = q && sort === 'relevance' ? Math.min(50, limit * 3) : limit;

    let [schools, teachers, jobs, posts] = await Promise.all([
      wantSchools
        ? School.find(schoolFilter).sort(schoolSort).limit(fetchLimit)
        : [],
      wantTeachers
        ? TeacherProfile.find(teacherFilter)
            .select('userId fullName slug profilePicture headline subjects city district state highestQualification teachingQualification totalExperienceYears isCredentialsVerified openToWork preferredJobLocations currentLocationText skills')
            .sort(teacherSort)
            .limit(fetchLimit)
        : [],
      wantJobs
        ? Job.find(jobFilter)
            .populate('schoolId', 'name slug logo isVerified city state')
            .sort(jobSort)
            .limit(fetchLimit)
        : [],
      wantPosts
        ? Post.find(postFilter)
            .populate('schoolId', 'name slug logo isVerified')
            .populate('teacherProfileId', 'fullName slug profilePicture headline')
            .populate('jobId', 'title slug position subject vacancies salaryMin salaryMax salaryPeriod deadline status city state')
            .sort({ engagementScore: -1, createdAt: -1 })
            .limit(fetchLimit)
        : [],
    ]);

    // Synergy ranking on Stage 1 when q is provided so "Subject + Location" hits rise to #1
    if (q && sort === 'relevance') {
      schools = rankDocsBySynergy(schools, q, getSchoolFields, limit);
      teachers = rankDocsBySynergy(teachers, q, getTeacherFields, limit);
      jobs = rankDocsBySynergy(jobs, q, getJobFields, limit);
      posts = rankDocsBySynergy(posts, q, getPostFields, limit);
    }

    let isApproximateMatch = false;
    let didYouMean = '';
    let bestDidScore = 0;

    // Stage 2: Per-category fuzzy fallback so a typo in ONE category (e.g. Teacher/Job) still matches even if another hit in Stage 1
    const stage1Total = schools.length + teachers.length + jobs.length + posts.length;
    const needSchoolsFuzzy = wantSchools && schools.length === 0;
    const needTeachersFuzzy = wantTeachers && teachers.length === 0;
    const needJobsFuzzy = wantJobs && jobs.length === 0;
    const needPostsFuzzy = wantPosts && posts.length === 0;
    const allowUnmatched = stage1Total === 0;

    if ((q || filters.city) && (needSchoolsFuzzy || needTeachersFuzzy || needJobsFuzzy || needPostsFuzzy)) {
      const fuzzyQuery = [q, filters.city].filter(Boolean).join(' ').trim();
      const [sPool, tPool, jPool, pPool] = await Promise.all([
        needSchoolsFuzzy ? School.find(schoolBase).sort(schoolSort).limit(120) : [],
        needTeachersFuzzy
          ? TeacherProfile.find(teacherBase)
              .select('userId fullName slug profilePicture headline subjects city district state highestQualification teachingQualification totalExperienceYears isCredentialsVerified openToWork preferredJobLocations currentLocationText skills')
              .sort(teacherSort)
              .limit(120)
          : [],
        needJobsFuzzy
          ? Job.find(jobBase)
              .populate('schoolId', 'name slug logo isVerified city state')
              .sort(jobSort)
              .limit(120)
          : [],
        needPostsFuzzy
          ? Post.find(postBase)
              .populate('schoolId', 'name slug logo isVerified')
              .populate('teacherProfileId', 'fullName slug profilePicture headline')
              .populate('jobId', 'title slug position subject vacancies salaryMin salaryMax salaryPeriod deadline status city state')
              .sort({ engagementScore: -1, createdAt: -1 })
              .limit(80)
          : [],
      ]);

      const rs = needSchoolsFuzzy
        ? rankFuzzyDocuments({ docs: sPool, query: fuzzyQuery, getWeightedFields: getSchoolFields, minScore: 38, fallbackLimit: 4, allowUnmatchedFallback: allowUnmatched })
        : { items: [], bestScore: 0, didYouMean: '', matchedAllTokens: false };
      const rt = needTeachersFuzzy
        ? rankFuzzyDocuments({ docs: tPool, query: fuzzyQuery, getWeightedFields: getTeacherFields, minScore: 38, fallbackLimit: 4, allowUnmatchedFallback: allowUnmatched })
        : { items: [], bestScore: 0, didYouMean: '', matchedAllTokens: false };
      const rj = needJobsFuzzy
        ? rankFuzzyDocuments({ docs: jPool, query: fuzzyQuery, getWeightedFields: getJobFields, minScore: 38, fallbackLimit: 4, allowUnmatchedFallback: allowUnmatched })
        : { items: [], bestScore: 0, didYouMean: '', matchedAllTokens: false };
      const rp = needPostsFuzzy
        ? rankFuzzyDocuments({ docs: pPool, query: fuzzyQuery, getWeightedFields: getPostFields, minScore: 38, fallbackLimit: 3, allowUnmatchedFallback: allowUnmatched })
        : { items: [], bestScore: 0, didYouMean: '', matchedAllTokens: false };

      if (needSchoolsFuzzy && rs.items.length > 0) schools = rs.items.slice(0, limit);
      if (needTeachersFuzzy && rt.items.length > 0) teachers = rt.items.slice(0, limit);
      if (needJobsFuzzy && rj.items.length > 0) jobs = rj.items.slice(0, limit);
      if (needPostsFuzzy && rp.items.length > 0) posts = rp.items.slice(0, limit);

      const usedFuzzy =
        (needSchoolsFuzzy && schools.length > 0) ||
        (needTeachersFuzzy && teachers.length > 0) ||
        (needJobsFuzzy && jobs.length > 0) ||
        (needPostsFuzzy && posts.length > 0);
      if (usedFuzzy) {
        isApproximateMatch = true;
        for (const r of [rj, rs, rt, rp]) {
          if (r.didYouMean && (r.bestScore || 0) > bestDidScore) {
            bestDidScore = r.bestScore || 0;
            didYouMean = r.didYouMean;
          }
        }
      }
    }

    const relatedSuggestions = generateRelatedSuggestions({
      query: q || [filters.subject, filters.city, filters.board].filter(Boolean).join(' '),
      schools,
      teachers,
      jobs,
      limit: 6,
    });

    const totalCount = schools.length + teachers.length + jobs.length + posts.length;
    if (q) {
      await SearchHistory.create({
        userId: req.user?._id || undefined,
        query: q,
        normalizedQuery: normalizeText(q) || q.toLowerCase(),
        category,
        resultsCount: totalCount,
      }).catch(() => {});
    }

    // Enrich jobs with live match score, saved flag & application status for authenticated teachers
    let enrichedJobs = jobs;
    if (req.user && jobs.length > 0) {
      const jobIds = jobs.map((j) => j._id);
      const [savedDocs, appliedDocs, teacherDoc] = await Promise.all([
        SavedJob.find({ userId: req.user._id, jobId: { $in: jobIds } }).select('jobId'),
        JobApplication.find({ userId: req.user._id, jobId: { $in: jobIds } }).select('jobId status'),
        TeacherProfile.findOne({ userId: req.user._id }),
      ]);
      const savedSet = new Set(savedDocs.map((s) => String(s.jobId)));
      const appMap = new Map(appliedDocs.map((a) => [String(a.jobId), a.status]));
      enrichedJobs = jobs.map((j) => {
        const plain = j.toObject ? j.toObject() : j;
        const match = teacherDoc ? calculateMatchScore(teacherDoc, plain) : null;
        return {
          ...plain,
          isSaved: savedSet.has(String(plain._id)),
          applicationStatus: appMap.get(String(plain._id)) || null,
          matchScore: match ? match.score : null,
          matchReasons: match ? match.reasons : [],
          matchMissingSkills: match ? match.missingSkills : [],
        };
      });
    }

    return sendSuccess(res, {
      data: {
        query: q,
        isApproximateMatch,
        didYouMean,
        relatedSuggestions,
        appliedFilters: filters,
        schools: schools.map((s) => (s.toPublicJSON ? s.toPublicJSON() : s)),
        teachers: teachers.map((t) => (t.toPublicJSON ? t.toPublicJSON() : t)),
        jobs: enrichedJobs,
        posts,
      },
    });
  })
);

router.get(
  '/suggestions',
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 1) return sendSuccess(res, { data: [] });

    const schoolClause = buildMultiTokenAndFilter(q, ['name', 'city', 'district', 'address', 'board']);
    const jobClause = buildMultiTokenAndFilter(q, ['title', 'subject', 'position', 'city', 'district', 'board']);
    const teacherClause = buildMultiTokenAndFilter(q, ['fullName', 'subjects', 'city', 'district', 'currentLocationText', 'preferredJobLocations', 'skills']);

    let [schools, jobs, teachers] = await Promise.all([
      School.find({ isDeleted: false, isSuspended: false, ...(schoolClause || {}) })
        .select('name slug city district state board address isVerified')
        .limit(12),
      Job.find({ isDeleted: false, status: 'open', deadline: { $gte: new Date() }, ...(jobClause || {}) })
        .select('title slug subject position board city district state addressLabel')
        .limit(12),
      TeacherProfile.find({ 'visibilitySettings.publicProfile': { $ne: false }, ...(teacherClause || {}) })
        .select('fullName slug subjects city district state currentLocationText preferredJobLocations headline skills')
        .limit(12),
    ]);

    schools = rankDocsBySynergy(schools, q, getSchoolFields, 4);
    jobs = rankDocsBySynergy(jobs, q, getJobFields, 4);
    teachers = rankDocsBySynergy(teachers, q, getTeacherFields, 3);

    const suggestions = [
      ...schools.map((s) => ({ type: 'school', label: s.name, sublabel: `${s.city}, ${s.state}`, href: `/school/${s.slug}` })),
      ...jobs.map((j) => ({ type: 'job', label: j.title, sublabel: `${j.subject} · ${j.city}`, href: `/jobs/${j.slug}` })),
      ...teachers.map((t) => ({ type: 'teacher', label: t.fullName, sublabel: `${t.city}, ${t.state}`, href: `/teacher/${t.slug}` })),
    ];

    if (suggestions.length < 3) {
      const seen = new Set(suggestions.map((s) => `${s.type}:${s.href}`));
      const [sPool, jPool, tPool] = await Promise.all([
        School.find({ isDeleted: false, isSuspended: false }).select('name slug city district state board address').limit(80),
        Job.find({ isDeleted: false, status: 'open', deadline: { $gte: new Date() } })
          .select('title slug subject position board city district state addressLabel requiredSkills')
          .limit(80),
        TeacherProfile.find({ 'visibilitySettings.publicProfile': { $ne: false } })
          .select('fullName slug subjects city district state currentLocationText preferredJobLocations headline skills')
          .limit(80),
      ]);

      const rj = rankFuzzyDocuments({ docs: jPool, query: q, getWeightedFields: getJobFields, minScore: 38, fallbackLimit: 2 });
      const rs = rankFuzzyDocuments({ docs: sPool, query: q, getWeightedFields: getSchoolFields, minScore: 38, fallbackLimit: 2 });
      const rt = rankFuzzyDocuments({ docs: tPool, query: q, getWeightedFields: getTeacherFields, minScore: 38, fallbackLimit: 2 });

      const didYouMean = rj.didYouMean || rs.didYouMean || rt.didYouMean || '';
      if (didYouMean && normalizeText(didYouMean) !== normalizeText(q)) {
        suggestions.unshift({
          type: 'did_you_mean',
          label: didYouMean,
          sublabel: 'Related search suggestion',
          href: `/search?q=${encodeURIComponent(didYouMean)}`,
          isRelated: true,
        });
      }

      for (const s of rs.items) {
        const href = `/school/${s.slug}`;
        if (!seen.has(`school:${href}`)) {
          seen.add(`school:${href}`);
          suggestions.push({ type: 'school', label: s.name, sublabel: `${s.city}, ${s.state} · Related`, href, isRelated: true });
        }
      }
      for (const j of rj.items) {
        const href = `/jobs/${j.slug}`;
        if (!seen.has(`job:${href}`)) {
          seen.add(`job:${href}`);
          suggestions.push({ type: 'job', label: j.title, sublabel: `${j.subject} · ${j.city} · Related`, href, isRelated: true });
        }
      }
      for (const t of rt.items) {
        const href = `/teacher/${t.slug}`;
        if (!seen.has(`teacher:${href}`)) {
          seen.add(`teacher:${href}`);
          suggestions.push({ type: 'teacher', label: t.fullName, sublabel: `${t.city}, ${t.state} · Related`, href, isRelated: true });
        }
      }

      schools = rs.items;
      jobs = rj.items;
      teachers = rt.items;
    }

    const relatedQueries = generateRelatedSuggestions({ query: q, schools, teachers, jobs, limit: 3 });
    for (const rq of relatedQueries) {
      suggestions.push({
        type: 'related_query',
        label: rq.label,
        sublabel: 'Related search',
        href: `/search?q=${encodeURIComponent(rq.query)}`,
      });
    }

    return sendSuccess(res, { data: suggestions.slice(0, 12) });
  })
);

router.get(
  '/recent',
  authenticate,
  asyncHandler(async (req, res) => {
    const items = await SearchHistory.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(8)
      .select('query category createdAt');
    return sendSuccess(res, { data: items });
  })
);

router.get(
  '/trending',
  asyncHandler(async (req, res) => {
    const agg = await SearchHistory.aggregate([
      { $match: { resultsCount: { $gt: 0 } } },
      { $group: { _id: '$normalizedQuery', query: { $first: '$query' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]);
    if (agg.length > 0) {
      return sendSuccess(res, { data: agg.map((a) => a.query) });
    }
    const liveJobs = await Job.aggregate([
      { $match: { isDeleted: false, status: 'open', deadline: { $gte: new Date() } } },
      { $group: { _id: { subject: '$subject', city: '$city' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 6 },
    ]);
    return sendSuccess(res, {
      data: liveJobs
        .map((j) => [j._id.subject, j._id.city].filter(Boolean).join(' '))
        .filter(Boolean),
    });
  })
);

module.exports = router;
