const fs = require('fs');
const path = require('path');
const router = require('express').Router();
const { PrivateDocument, SchoolMember, School } = require('../models');
const { authenticate } = require('../middlewares/auth.middleware');
const { uploadLimiter } = require('../middlewares/rateLimit.middleware');
const {
  uploadImage,
  uploadDocument,
  uploadMedia,
  assertSafeFileBuffer,
} = require('../middlewares/upload.middleware');
const {
  uploadBuffer,
  uploadPrivateBuffer,
  getCloudinarySignedDownloadUrl,
} = require('../services/cloudinary.service');
const {
  PRIVATE_UPLOAD_DIR,
  buildSignedDownloadUrl,
  verifySignedToken,
  canUserAccessDocument,
} = require('../services/signedUrl.service');
const { recordAudit } = require('../middlewares/audit.middleware');
const { asyncHandler, sendSuccess } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');

router.post(
  '/image',
  authenticate,
  uploadLimiter,
  uploadImage.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('Please attach an image file', 400, 'NO_FILE');
    assertSafeFileBuffer(req.file);
    const folder = req.body.folder || 'images';
    const result = await uploadBuffer({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      folder,
      resourceType: 'image',
    });
    return sendSuccess(res, { status: 201, message: 'Image uploaded', data: result });
  })
);

// Private document upload (resumes, certificates, school verification docs, chat attachments)
router.post(
  '/document',
  authenticate,
  uploadLimiter,
  uploadDocument.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError('Please attach a document file', 400, 'NO_FILE');
    assertSafeFileBuffer(req.file);
    const folder = req.body.folder || 'documents';

    let schoolId = null;
    if (folder === 'verification_docs') {
      const mem = await SchoolMember.findOne({ userId: req.user._id, status: 'active' }).select('schoolId');
      schoolId = mem?.schoolId || (await School.findOne({ ownerUserId: req.user._id }).select('_id'))?._id || null;
    }

    const result = await uploadPrivateBuffer({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      folder,
      ownerUserId: req.user._id,
      schoolId,
    });

    await recordAudit({
      req,
      action: 'private_document_uploaded',
      entityType: 'privateDocument',
      entityId: result.documentId,
      description: `Uploaded private ${folder} file (${result.bytes} bytes)`,
    });

    return sendSuccess(res, { status: 201, message: 'Document uploaded securely', data: result });
  })
);

// Issue short-lived signed download URL for an authorized user
router.get(
  '/documents/:id/signed-url',
  authenticate,
  asyncHandler(async (req, res) => {
    const doc = await PrivateDocument.findById(req.params.id);
    if (!doc || doc.isDeleted) {
      throw new AppError('Document not found', 404, 'NOT_FOUND');
    }
    const allowed = await canUserAccessDocument(req.user, doc);
    if (!allowed) {
      await recordAudit({
        req,
        action: 'private_document_access_denied',
        entityType: 'privateDocument',
        entityId: doc._id,
      });
      throw new AppError('You do not have permission to access this document', 403, 'FORBIDDEN');
    }

    const signed = buildSignedDownloadUrl(doc._id, 300);
    await recordAudit({
      req,
      action: 'private_document_signed_url_issued',
      entityType: 'privateDocument',
      entityId: doc._id,
    });
    return sendSuccess(res, {
      data: {
        documentId: doc._id,
        originalName: doc.originalName,
        mimeType: doc.mimeType,
        signedUrl: signed.url,
        relativeUrl: signed.relativeUrl,
        expiresAt: signed.expiresAt,
      },
    });
  })
);

// Stream private document using a valid HMAC-signed expiring URL
router.get(
  '/private/:id',
  asyncHandler(async (req, res) => {
    const { expires, sig } = req.query;
    if (!verifySignedToken({ docId: req.params.id, expires, sig })) {
      throw new AppError('Invalid or expired download link', 403, 'INVALID_SIGNED_URL');
    }
    const doc = await PrivateDocument.findById(req.params.id);
    if (!doc || doc.isDeleted) {
      throw new AppError('Document not found', 404, 'NOT_FOUND');
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');

    if (doc.storage === 'cloudinary_authenticated') {
      const url = getCloudinarySignedDownloadUrl(doc, 120);
      return res.redirect(302, url);
    }

    const safeRel = doc.storageKey.replace(/\.\./g, '');
    const fullPath = path.resolve(PRIVATE_UPLOAD_DIR, safeRel);
    if (!fullPath.startsWith(PRIVATE_UPLOAD_DIR) || !fs.existsSync(fullPath)) {
      throw new AppError('Stored file not found', 404, 'FILE_MISSING');
    }

    const safeName = String(doc.originalName || 'document').replace(/[\r\n"\\]/g, '_');
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    return fs.createReadStream(fullPath).pipe(res);
  })
);

router.post(
  '/media',
  authenticate,
  uploadLimiter,
  uploadMedia.array('files', 6),
  asyncHandler(async (req, res) => {
    const files = req.files || [];
    if (files.length === 0) throw new AppError('Please attach at least one media file', 400, 'NO_FILE');
    files.forEach(assertSafeFileBuffer);
    const folder = req.body.folder || 'posts';
    const uploaded = await Promise.all(
      files.map((f) =>
        uploadBuffer({
          buffer: f.buffer,
          originalName: f.originalname,
          mimeType: f.mimetype,
          folder,
          resourceType: f.mimetype.startsWith('video/') ? 'video' : 'image',
        })
      )
    );
    return sendSuccess(res, { status: 201, message: 'Media uploaded', data: uploaded });
  })
);

module.exports = router;
