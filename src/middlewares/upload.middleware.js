const multer = require('multer');
const path = require('path');
const AppError = require('../utils/AppError');

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/avif', 'image/gif'];
const ALLOWED_DOC_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm'];
const ALLOWED_SPREADSHEET_TYPES = [
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

function createUploader({ allowedMimes, maxBytes = 10 * 1024 * 1024, allowedExts = null }) {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (allowedExts && allowedExts.includes(ext) && allowedMimes.includes(file.mimetype)) {
        return cb(null, true);
      }
      if (!allowedExts && allowedMimes.includes(file.mimetype)) return cb(null, true);
      return cb(new AppError(`Unsupported file type: ${file.mimetype}`, 400, 'INVALID_FILE_TYPE'));
    },
  });
}

function validateMagicBytes(buffer, mimeType, originalName = '') {
  if (!buffer || buffer.length < 4) return false;
  const b0 = buffer[0];
  const b1 = buffer[1];
  const b2 = buffer[2];
  const b3 = buffer[3];

  const isJpeg = b0 === 0xff && b1 === 0xd8 && b2 === 0xff;
  const isPng = b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47;
  const isWebp =
    buffer.length >= 12 &&
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP';
  const isAvif =
    buffer.length >= 12 &&
    buffer.slice(4, 8).toString('ascii') === 'ftyp' &&
    /(avif|avis|mif1)/.test(buffer.slice(8, Math.min(buffer.length, 32)).toString('ascii'));
  const isGif =
    buffer.length >= 6 &&
    (buffer.slice(0, 6).toString('ascii') === 'GIF87a' || buffer.slice(0, 6).toString('ascii') === 'GIF89a');
  const isPdf = buffer.slice(0, 5).toString('ascii') === '%PDF-';
  const isOleDoc = b0 === 0xd0 && b1 === 0xcf && b2 === 0x11 && b3 === 0xe0; // legacy .doc / .xls
  const isZip =
    b0 === 0x50 && b1 === 0x4b && (b2 === 0x03 || b2 === 0x05 || b2 === 0x07) && (b3 === 0x04 || b3 === 0x06 || b3 === 0x08);
  const isMp4 = buffer.length >= 12 && buffer.slice(4, 8).toString('ascii') === 'ftyp';
  const isWebm = b0 === 0x1a && b1 === 0x45 && b2 === 0xdf && b3 === 0xa3;

  const ext = path.extname(originalName || '').toLowerCase();

  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return isJpeg;
  if (mimeType === 'image/png') return isPng;
  if (mimeType === 'image/webp') return isWebp;
  if (mimeType === 'image/avif') return isAvif;
  if (mimeType === 'image/gif') return isGif;
  if (mimeType === 'application/pdf') return isPdf;
  if (mimeType === 'application/msword') return isOleDoc;
  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return isZip;
  }
  if (mimeType === 'video/mp4') return isMp4;
  if (mimeType === 'video/webm') return isWebm;
  if (mimeType === 'text/csv' || mimeType === 'application/csv' || (mimeType === 'application/vnd.ms-excel' && ext === '.csv')) {
    // Reject binary content disguised as CSV (null bytes check)
    const sample = buffer.slice(0, Math.min(buffer.length, 4096));
    return !sample.includes(0x00);
  }
  if (mimeType === 'application/vnd.ms-excel') {
    return isOleDoc || !buffer.slice(0, Math.min(buffer.length, 4096)).includes(0x00);
  }

  return false;
}

function assertSafeFileBuffer(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new AppError('Empty or missing file upload', 400, 'EMPTY_FILE');
  }
  if (!validateMagicBytes(file.buffer, file.mimetype, file.originalname)) {
    throw new AppError(
      'File content does not match its declared type. Upload rejected for security.',
      400,
      'INVALID_FILE_SIGNATURE'
    );
  }
}

const uploadImage = createUploader({ allowedMimes: ALLOWED_IMAGE_TYPES, maxBytes: 5 * 1024 * 1024 });
const uploadDocument = createUploader({
  allowedMimes: [...ALLOWED_DOC_TYPES, ...ALLOWED_IMAGE_TYPES],
  maxBytes: 10 * 1024 * 1024,
});
const uploadMedia = createUploader({
  allowedMimes: [...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES],
  maxBytes: 25 * 1024 * 1024,
});
const uploadSpreadsheet = createUploader({
  allowedMimes: ALLOWED_SPREADSHEET_TYPES,
  allowedExts: ['.csv', '.xlsx', '.xls'],
  maxBytes: 15 * 1024 * 1024,
});

module.exports = {
  uploadImage,
  uploadDocument,
  uploadMedia,
  uploadSpreadsheet,
  validateMagicBytes,
  assertSafeFileBuffer,
};
