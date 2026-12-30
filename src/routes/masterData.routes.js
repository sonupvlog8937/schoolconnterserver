const router = require('express').Router();
const { getSettings } = require('../services/payment.service');
const { getMasterDataFromDb } = require('../services/referenceData.service');
const { School, TeacherProfile, Job } = require('../models');
const { cacheResponse } = require('../middlewares/cache.middleware');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');

const uniq = (arr) => [...new Set((arr || []).filter(Boolean))];

router.get(
  '/',
  cacheResponse({ prefix: 'master-data', ttlSeconds: 300, allowAuthenticated: true }),
  asyncHandler(async (req, res) => {
    const [settings, md] = await Promise.all([getSettings(), getMasterDataFromDb()]);
    const o = settings.masterDataOverrides || {};
    return sendSuccess(res, {
      data: {
        platformName: settings.platformName,
        tagline: settings.tagline,
        supportEmail:
          !settings.supportEmail ||
          ['support@schoolconnectindia.com', 'support@teacherbazaar.com'].includes(
            String(settings.supportEmail).trim().toLowerCase()
          )
            ? 'support@teacherbazaar.in'
            : settings.supportEmail,
        states: md?.states || [],
        extraStates: o.extraStates || [],
        boards: uniq([...(md?.boards || []), ...(o.extraBoards || [])]),
        schoolCategories: uniq([...(md?.schoolCategories || []), ...(o.extraCategories || [])]),
        managementTypes: md?.managementTypes || [],
        jobCategories: uniq([...(md?.jobCategories || []), ...(o.extraJobCategories || [])]),
        subjects: uniq([...(md?.subjects || []), ...(o.extraSubjects || [])]),
        qualifications: uniq([...(md?.qualifications || []), ...(o.extraQualifications || [])]),
        classes: md?.classes || [],
        jobTypes: md?.jobTypes || [],
        languages: md?.languages || [],
        facilities: md?.facilities || [],
        pricing: settings.pricing,
        monetizationFlags: settings.monetizationFlags,
        seo: settings.seo,
        content: settings.content,
      },
    });
  })
);

router.get(
  '/stats',
  cacheResponse({ prefix: 'master-data:stats', ttlSeconds: 60, allowAuthenticated: true }),
  asyncHandler(async (req, res) => {
    const [schools, verifiedSchools, teachers, openJobs, distinctStates] = await Promise.all([
      School.countDocuments({ isDeleted: false }),
      School.countDocuments({ isDeleted: false, isVerified: true }),
      TeacherProfile.countDocuments({}),
      Job.countDocuments({ isDeleted: false, status: 'open', deadline: { $gte: new Date() } }),
      School.distinct('state', { isDeleted: false }),
    ]);
    return sendSuccess(res, {
      data: {
        schools,
        verifiedSchools,
        teachers,
        openJobs,
        statesCovered: (distinctStates || []).filter(Boolean).length,
      },
    });
  })
);

module.exports = router;
