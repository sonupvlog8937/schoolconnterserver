const router = require('express').Router();
const { HomeSlider } = require('../models');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');

// Public endpoint returning active homepage slider banners in display order
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const sliders = await HomeSlider.find({ isActive: true })
      .sort({ order: 1, createdAt: -1 })
      .limit(20)
      .select('title subtitle imageUrl targetLink order isActive createdAt');
    return sendSuccess(res, { data: sliders });
  })
);

module.exports = router;
