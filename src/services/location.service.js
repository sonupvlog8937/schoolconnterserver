const { School, Job } = require('../models');
const { isValidCoordPair, haversineDistanceKm, formatApproxDistance } = require('../utils/geo');
const { buildMeta } = require('../utils/pagination');
const {
  escapeRegex,
  buildMultiTokenAndFilter,
  rankFuzzyDocuments,
} = require('./searchEngine.service');

function attachDistance(doc, refCoords) {
  const obj = doc.toPublicJSON ? doc.toPublicJSON() : doc.toObject ? doc.toObject() : { ...doc };
  delete obj.verificationDocuments;
  delete obj.provenance;
  delete obj.rejectionReason;
  delete obj.verifiedBy;
  let km = obj.distanceKm;
  if (km === undefined && refCoords && obj.location?.coordinates) {
    km = haversineDistanceKm(refCoords, obj.location.coordinates);
  } else if (km !== undefined && km !== null) {
    km = Math.round(Number(km) * 10) / 10;
  }
  obj.distanceKm = km ?? null;
  obj.distanceLabel = formatApproxDistance(obj.distanceKm);
  return obj;
}

const getSchoolSearchFields = (s) => [
  { value: s.name, weight: 1.5 },
  { value: s.city, weight: 1.35 },
  { value: s.district, weight: 1.3 },
  { value: s.address, weight: 1.1 },
  { value: s.state, weight: 1.0 },
  { value: s.board, weight: 1.2 },
  { value: s.udiseCode, weight: 1.2 },
];

const getJobSearchFields = (j) => [
  { value: j.title, weight: 1.5 },
  { value: j.subject, weight: 1.45 },
  { value: j.position, weight: 1.25 },
  { value: j.board, weight: 1.15 },
  { value: j.city, weight: 1.35 },
  { value: j.district, weight: 1.3 },
  { value: j.addressLabel, weight: 1.1 },
  { value: j.state, weight: 1.0 },
  { value: j.requiredQualification, weight: 0.9 },
  { value: j.requiredSkills, weight: 1.0 },
  { value: j.description, weight: 0.6 },
];

async function discoverSchools({ filters = {}, lat, lng, radiusKm, sort = 'relevance', page = 1, limit = 12 }) {
  const baseMatch = { isDeleted: false, isSuspended: false };
  if (filters.state && filters.state !== 'All India') {
    baseMatch.state = new RegExp(`^${escapeRegex(filters.state)}$`, 'i');
  }
  if (filters.board) baseMatch.board = new RegExp(`^${escapeRegex(filters.board)}$`, 'i');
  if (filters.category) baseMatch.schoolCategory = new RegExp(escapeRegex(filters.category), 'i');
  if (filters.verified === 'true' || filters.verified === true) baseMatch.isVerified = true;
  if (filters.unclaimed === 'true') baseMatch.isClaimed = false;
  if (filters.hasVacancies === 'true') baseMatch.activeVacanciesCount = { $gt: 0 };

  const match = { ...baseMatch };
  if (filters.district) match.district = new RegExp(escapeRegex(filters.district), 'i');
  if (filters.city) match.city = new RegExp(escapeRegex(filters.city), 'i');
  if (filters.q) {
    const qFilter = buildMultiTokenAndFilter(filters.q, ['name', 'city', 'district', 'address', 'state', 'board', 'schoolCategory', 'udiseCode']);
    if (qFilter) match.$and = [...(match.$and || []), qFilter];
  }

  const hasGeo = isValidCoordPair(lng, lat);
  const refCoords = hasGeo ? [Number(lng), Number(lat)] : null;
  const maxDistMeters = radiusKm && Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : null;
  const skip = (page - 1) * limit;

  if (hasGeo) {
    const pipeline = [
      {
        $geoNear: {
          near: { type: 'Point', coordinates: refCoords },
          distanceField: 'distanceMeters',
          spherical: true,
          query: match,
          ...(maxDistMeters ? { maxDistance: maxDistMeters } : {}),
        },
      },
      { $addFields: { distanceKm: { $divide: ['$distanceMeters', 1000] } } },
    ];

    if (sort === 'followers') pipeline.push({ $sort: { followersCount: -1, distanceKm: 1 } });
    else if (sort === 'vacancies') pipeline.push({ $sort: { activeVacanciesCount: -1, distanceKm: 1 } });
    else if (sort === 'newest') pipeline.push({ $sort: { createdAt: -1 } });
    else pipeline.push({ $sort: { distanceKm: 1, isFeatured: -1, isVerified: -1 } });

    pipeline.push({
      $facet: {
        items: [{ $skip: skip }, { $limit: limit }],
        totalArr: [{ $count: 'count' }],
      },
    });

    const [result] = await School.aggregate(pipeline);
    const total = result?.totalArr?.[0]?.count || 0;
    const items = (result?.items || []).map((s) => attachDistance(s, refCoords));
    return { items, meta: buildMeta(total, page, limit) };
  }

  let sortObj = { isFeatured: -1, isVerified: -1, activeVacanciesCount: -1, followersCount: -1 };
  if (sort === 'followers') sortObj = { followersCount: -1 };
  else if (sort === 'vacancies') sortObj = { activeVacanciesCount: -1 };
  else if (sort === 'newest') sortObj = { createdAt: -1 };
  else if (sort === 'name') sortObj = { name: 1 };

  const [items, total] = await Promise.all([
    School.find(match).sort(sortObj).skip(skip).limit(limit),
    School.countDocuments(match),
  ]);

  if (total === 0 && (filters.q || filters.city)) {
    const fuzzyQuery = [filters.q, filters.city].filter(Boolean).join(' ').trim();
    const candidates = await School.find(baseMatch).sort(sortObj).limit(200);
    const ranked = rankFuzzyDocuments({
      docs: candidates,
      query: fuzzyQuery,
      getWeightedFields: getSchoolSearchFields,
      minScore: 38,
      fallbackLimit: Math.min(limit, 8),
    });
    const paged = ranked.items.slice(skip, skip + limit).map((s) => attachDistance(s, null));
    const meta = buildMeta(ranked.items.length, page, limit);
    meta.isApproximateMatch = ranked.isApproximateMatch;
    meta.didYouMean = ranked.didYouMean || '';
    return { items: paged, meta };
  }

  return { items: items.map((s) => attachDistance(s, null)), meta: buildMeta(total, page, limit) };
}

async function discoverJobs({ filters = {}, lat, lng, radiusKm, sort = 'relevance', page = 1, limit = 12 }) {
  const baseMatch = { isDeleted: false, status: 'open', deadline: { $gte: new Date() } };

  if (filters.includeAllStatuses) {
    delete baseMatch.status;
    delete baseMatch.deadline;
  }
  if (filters.schoolId) baseMatch.schoolId = filters.schoolId;
  if (filters.jobType) baseMatch.jobType = new RegExp(`^${escapeRegex(filters.jobType)}$`, 'i');
  if (filters.board) baseMatch.board = new RegExp(`^${escapeRegex(filters.board)}$`, 'i');
  if (filters.schoolCategory) baseMatch.schoolCategory = new RegExp(escapeRegex(filters.schoolCategory), 'i');
  if (filters.state && filters.state !== 'All India') {
    baseMatch.state = new RegExp(`^${escapeRegex(filters.state)}$`, 'i');
  }
  if (!filters.schoolId) {
    if (filters.verified === 'true' || filters.verified === true) {
      const verifiedSchoolIds = await School.find({
        isDeleted: false,
        isSuspended: false,
        isVerified: true,
      }).distinct('_id');
      baseMatch.schoolId = { $in: verifiedSchoolIds };
    } else {
      const blockedSchoolIds = await School.find({
        $or: [{ isDeleted: true }, { isSuspended: true }],
      }).distinct('_id');
      if (blockedSchoolIds.length > 0) {
        baseMatch.schoolId = { $nin: blockedSchoolIds };
      }
    }
  }
  if (filters.minSalary) baseMatch.salaryMax = { $gte: Number(filters.minSalary) };
  if (filters.maxSalary) baseMatch.salaryMin = { $lte: Number(filters.maxSalary) };
  if (filters.maxExperience !== undefined && filters.maxExperience !== '') {
    baseMatch.experienceMin = { $lte: Number(filters.maxExperience) };
  }
  if (filters.postedWithinDays) {
    const since = new Date(Date.now() - Number(filters.postedWithinDays) * 86400000);
    baseMatch.createdAt = { $gte: since };
  }

  const match = { ...baseMatch };
  if (filters.position) match.position = new RegExp(`^${escapeRegex(filters.position)}$`, 'i');
  if (filters.subject) match.subject = new RegExp(escapeRegex(filters.subject), 'i');
  if (filters.classLevel) match.classesToTeach = new RegExp(escapeRegex(filters.classLevel), 'i');
  if (filters.qualification) match.requiredQualification = new RegExp(escapeRegex(filters.qualification), 'i');
  if (filters.district) match.district = new RegExp(escapeRegex(filters.district), 'i');
  if (filters.city) match.city = new RegExp(escapeRegex(filters.city), 'i');
  if (filters.q) {
    const qFilter = buildMultiTokenAndFilter(filters.q, [
      'title',
      'subject',
      'position',
      'board',
      'city',
      'district',
      'addressLabel',
      'state',
      'requiredQualification',
      'requiredSkills',
      'description',
    ]);
    if (qFilter) match.$and = [...(match.$and || []), qFilter];
  }

  const hasGeo = isValidCoordPair(lng, lat);
  const refCoords = hasGeo ? [Number(lng), Number(lat)] : null;
  const maxDistMeters = radiusKm && Number(radiusKm) > 0 ? Number(radiusKm) * 1000 : null;
  const skip = (page - 1) * limit;

  let items = [];
  let total = 0;

  if (hasGeo) {
    const pipeline = [
      {
        $geoNear: {
          near: { type: 'Point', coordinates: refCoords },
          distanceField: 'distanceMeters',
          spherical: true,
          query: match,
          ...(maxDistMeters ? { maxDistance: maxDistMeters } : {}),
        },
      },
      { $addFields: { distanceKm: { $divide: ['$distanceMeters', 1000] } } },
    ];

    if (sort === 'newest') pipeline.push({ $sort: { createdAt: -1 } });
    else if (sort === 'salary') pipeline.push({ $sort: { salaryMax: -1 } });
    else if (sort === 'deadline') pipeline.push({ $sort: { deadline: 1 } });
    else if (sort === 'applicants') pipeline.push({ $sort: { applicationsCount: -1, distanceKm: 1 } });
    else pipeline.push({ $sort: { distanceKm: 1, isFeatured: -1, createdAt: -1 } });

    pipeline.push({
      $facet: {
        items: [{ $skip: skip }, { $limit: limit }],
        totalArr: [{ $count: 'count' }],
      },
    });

    const [result] = await Job.aggregate(pipeline);
    total = result?.totalArr?.[0]?.count || 0;
    const rawItems = result?.items || [];
    const populated = await Job.populate(rawItems, {
      path: 'schoolId',
      select: 'name slug logo board schoolCategory isVerified followersCount city state address',
    });
    items = populated.map((j) => attachDistance(j, refCoords));
    return { items, meta: buildMeta(total, page, limit) };
  }

  let sortObj = { isFeatured: -1, createdAt: -1 };
  if (sort === 'salary') sortObj = { salaryMax: -1, createdAt: -1 };
  else if (sort === 'deadline') sortObj = { deadline: 1 };
  else if (sort === 'applicants') sortObj = { applicationsCount: -1 };

  const [docs, count] = await Promise.all([
    Job.find(match)
      .populate('schoolId', 'name slug logo board schoolCategory isVerified followersCount city state address')
      .sort(sortObj)
      .skip(skip)
      .limit(limit),
    Job.countDocuments(match),
  ]);
  total = count;
  items = docs.map((j) => attachDistance(j, null));

  if (total === 0 && (filters.q || filters.subject || filters.city)) {
    const fuzzyQuery = [filters.q, filters.subject, filters.city].filter(Boolean).join(' ').trim();
    const candidates = await Job.find(baseMatch)
      .populate('schoolId', 'name slug logo board schoolCategory isVerified followersCount city state address')
      .sort(sortObj)
      .limit(200);
    const ranked = rankFuzzyDocuments({
      docs: candidates,
      query: fuzzyQuery,
      getWeightedFields: getJobSearchFields,
      minScore: 38,
      fallbackLimit: Math.min(limit, 8),
    });
    const paged = ranked.items.slice(skip, skip + limit).map((j) => attachDistance(j, null));
    const meta = buildMeta(ranked.items.length, page, limit);
    meta.isApproximateMatch = ranked.isApproximateMatch;
    meta.didYouMean = ranked.didYouMean || '';
    return { items: paged, meta };
  }

  return { items, meta: buildMeta(total, page, limit) };
}

module.exports = { discoverSchools, discoverJobs, escapeRegex, attachDistance };
