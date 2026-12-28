const router = require('express').Router();
const { School, SchoolClaim } = require('../models');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorizeRoles } = require('../middlewares/rbac.middleware');
const { uploadSpreadsheet, assertSafeFileBuffer } = require('../middlewares/upload.middleware');
const { uploadLimiter } = require('../middlewares/rateLimit.middleware');
const { ROLES } = require('../constants/roles');
const { importSchoolsFromBuffer } = require('../services/directory.service');
const { rowsToCsvBuffer } = require('../utils/csvExport');
const { recordAudit } = require('../middlewares/audit.middleware');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

// Download CSV import template
router.get('/template', (req, res) => {
  const sample = [
    {
      'School Name': 'Sample Public School',
      'UDISE Code': '10280100199',
      'School Category': 'Senior Secondary School (1-12)',
      Board: 'CBSE',
      State: 'Bihar',
      District: 'Patna',
      City: 'Patna',
      'PIN Code': '800001',
      Address: 'Bailey Road, Patna',
      Latitude: 25.6093,
      Longitude: 85.1235,
      'Official Contact': '0612-2220000',
      Website: 'https://samplepublicschool.edu.in',
    },
  ];
  const buffer = rowsToCsvBuffer(sample, 'SchoolsTemplate');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="schoolconnect-directory-template.csv"');
  return res.send(buffer);
});

// Admin bulk CSV/Excel import
router.post(
  '/import',
  authenticate,
  authorizeRoles(ROLES.SUPER_ADMIN),
  uploadLimiter,
  uploadSpreadsheet.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('Please upload a CSV or Excel file', 400, 'NO_FILE');
    assertSafeFileBuffer(req.file);
    const summary = await importSchoolsFromBuffer({
      buffer: req.file.buffer,
      importedByUserId: req.user._id,
      sourceLabel: req.body.sourceLabel || 'admin_csv_import',
    });
    await recordAudit({
      req,
      action: 'directory_bulk_import',
      entityType: 'school',
      description: `Imported ${summary.imported} schools, updated ${summary.updated}, skipped ${summary.skippedDuplicates}`,
      metadata: summary,
    });
    return sendSuccess(res, {
      status: 201,
      message: `Import complete: ${summary.imported} added as unclaimed listings, ${summary.updated} updated, ${summary.skippedDuplicates} duplicates skipped.`,
      data: summary,
    });
  })
);

// Public directory browse (unclaimed & claimed, privacy-safe)
router.get(
  '/schools',
  asyncHandler(async (req, res) => {
    const filter = { isDeleted: false, isSuspended: false };
    if (req.query.state && req.query.state !== 'All India') filter.state = req.query.state;
    if (req.query.claimed === 'false') filter.isClaimed = false;
    if (req.query.claimed === 'true') filter.isClaimed = true;
    const items = await School.find(filter).sort({ createdAt: -1 }).limit(100);
    return sendSuccess(res, { data: items.map((s) => s.toPublicJSON()) });
  })
);

router.get(
  '/claims',
  authenticate,
  authorizeRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (req, res) => {
    const claims = await SchoolClaim.find({})
      .populate('schoolId', 'name slug city state udiseCode isClaimed isVerified')
      .populate('claimantUserId', 'fullName email mobile role')
      .sort({ createdAt: -1 });
    return sendSuccess(res, { data: claims });
  })
);

module.exports = router;
