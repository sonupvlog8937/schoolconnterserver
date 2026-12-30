const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cloudinary, isCloudinaryLive } = require('../config/cloudinary');
const env = require('../config/env');
const { PrivateDocument } = require('../models');
const {
  PRIVATE_UPLOAD_DIR,
  PUBLIC_FOLDERS,
  PRIVATE_FOLDERS,
  buildSignedDownloadUrl,
} = require('./signedUrl.service');
const AppError = require('../utils/AppError');

const LOCAL_UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

function sanitizeFolder(folder, allowedSet, fallback) {
  const raw = String(folder || fallback || '').trim().toLowerCase();
  if (!raw || !allowedSet.has(raw)) {
    throw new AppError(`Invalid upload folder: ${raw}`, 400, 'INVALID_FOLDER');
  }
  return raw;
}

function ensureDir(baseDir, subFolder = '') {
  const full = path.join(baseDir, subFolder);
  fs.mkdirSync(full, { recursive: true });
  return full;
}

const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

async function uploadBuffer({ buffer, originalName, mimeType, folder = 'general', resourceType = 'auto' }) {
  if (!buffer || !buffer.length) {
    throw new AppError('No file buffer provided', 400, 'EMPTY_FILE');
  }
  const safeFolder = sanitizeFolder(folder, PUBLIC_FOLDERS, 'general');

  if (isCloudinaryLive && !env.isTest) {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${env.cloudinaryFolder}/${safeFolder}`,
          resource_type: resourceType,
          use_filename: false,
          unique_filename: true,
          ...(resourceType === 'image' ? { quality: 'auto', fetch_format: 'auto' } : {}),
        },
        (error, result) => {
          if (error) {
            return reject(new AppError(`Cloud upload failed: ${error.message}`, 500, 'UPLOAD_FAILED'));
          }
          return resolve({
            url: result.secure_url,
            publicId: result.public_id,
            resourceType: result.resource_type,
            format: result.format,
            bytes: result.bytes,
            originalName: originalName || result.original_filename,
            storage: 'cloudinary',
          });
        }
      );
      stream.end(buffer);
    });
  }

  // Safe local fallback for development public media
  const full = ensureDir(LOCAL_UPLOAD_DIR, safeFolder);
  const ext = MIME_EXT[mimeType] || '.bin';
  const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  const targetPath = path.join(full, fileName);
  await fs.promises.writeFile(targetPath, buffer);
  const relPath = `/uploads/${safeFolder}/${fileName}`.replace(/\\/g, '/');

  return {
    url: `${env.publicApiUrl}${relPath}`,
    relativeUrl: relPath,
    publicId: `local:${safeFolder}/${fileName}`,
    resourceType: mimeType?.startsWith('video/') ? 'video' : mimeType?.startsWith('image/') ? 'image' : 'raw',
    format: ext.replace('.', ''),
    bytes: buffer.length,
    originalName: originalName || fileName,
    storage: 'local_dev',
  };
}

async function uploadPrivateBuffer({
  buffer,
  originalName,
  mimeType,
  folder = 'documents',
  ownerUserId,
  schoolId = null,
}) {
  if (!buffer || !buffer.length) {
    throw new AppError('No file buffer provided', 400, 'EMPTY_FILE');
  }
  const safeFolder = sanitizeFolder(folder, PRIVATE_FOLDERS, 'documents');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = MIME_EXT[mimeType] || '.bin';

  let storage = 'local_private';
  let storageKey = '';

  if (isCloudinaryLive && !env.isTest) {
    const cloudResult = await new Promise((resolve, reject) => {
      const resourceType = mimeType?.startsWith('image/') ? 'image' : 'raw';
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${env.cloudinaryFolder}/private/${safeFolder}`,
          resource_type: resourceType,
          type: 'authenticated',
          use_filename: false,
          unique_filename: true,
        },
        (error, result) => {
          if (error) {
            return reject(new AppError(`Private cloud upload failed: ${error.message}`, 500, 'UPLOAD_FAILED'));
          }
          return resolve(result);
        }
      );
      stream.end(buffer);
    });
    storage = 'cloudinary_authenticated';
    storageKey = cloudResult.public_id;
  } else {
    const full = ensureDir(PRIVATE_UPLOAD_DIR, safeFolder);
    const fileName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    const targetPath = path.join(full, fileName);
    await fs.promises.writeFile(targetPath, buffer);
    storageKey = `${safeFolder}/${fileName}`;
  }

  const doc = await PrivateDocument.create({
    ownerUserId,
    schoolId: schoolId || undefined,
    folder: safeFolder,
    storage,
    storageKey,
    originalName: path.basename(String(originalName || `document${ext}`)),
    mimeType,
    bytes: buffer.length,
    sha256,
  });

  const signed = buildSignedDownloadUrl(doc._id, 300);

  return {
    documentId: doc._id,
    url: signed.url,
    relativeUrl: signed.relativeUrl,
    signedExpiresAt: signed.expiresAt,
    publicId: `private:${doc._id}`,
    format: ext.replace('.', ''),
    bytes: buffer.length,
    originalName: doc.originalName,
    mimeType,
    isPrivate: true,
    storage,
  };
}

function getCloudinarySignedDownloadUrl(doc, ttlSeconds = 300) {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const resourceType = doc.mimeType?.startsWith('image/') ? 'image' : 'raw';
  const ext = MIME_EXT[doc.mimeType] || '';
  return cloudinary.utils.private_download_url(doc.storageKey, ext.replace('.', ''), {
    resource_type: resourceType,
    type: 'authenticated',
    expires_at: expiresAt,
    attachment: true,
  });
}

async function deleteAsset(publicId) {
  if (!publicId) return false;
  try {
    if (publicId.startsWith('private:')) {
      const id = publicId.slice('private:'.length);
      const doc = await PrivateDocument.findById(id);
      if (doc) {
        doc.isDeleted = true;
        doc.deletedAt = new Date();
        await doc.save();
        if (doc.storage === 'local_private') {
          const full = path.join(PRIVATE_UPLOAD_DIR, doc.storageKey.replace(/\.\./g, ''));
          if (fs.existsSync(full)) await fs.promises.unlink(full);
        } else if (isCloudinaryLive) {
          await cloudinary.uploader.destroy(doc.storageKey, { type: 'authenticated' });
        }
      }
      return true;
    }
    if (publicId.startsWith('local:')) {
      const rel = publicId.slice('local:'.length).replace(/\.\./g, '');
      const full = path.join(LOCAL_UPLOAD_DIR, rel);
      if (fs.existsSync(full)) await fs.promises.unlink(full);
      return true;
    }
    if (isCloudinaryLive && !env.isTest) {
      await cloudinary.uploader.destroy(publicId);
      return true;
    }
  } catch (err) {
    console.warn('[Upload] Failed to delete asset:', err.message);
  }
  return false;
}

module.exports = {
  uploadBuffer,
  uploadPrivateBuffer,
  getCloudinarySignedDownloadUrl,
  deleteAsset,
  LOCAL_UPLOAD_DIR,
};
