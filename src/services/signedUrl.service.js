const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const { SchoolMember, School, JobApplication, Conversation, Message } = require('../models');
const { ROLES } = require('../constants/roles');

const PRIVATE_UPLOAD_DIR = path.resolve(__dirname, '../../uploads_private');

const PUBLIC_FOLDERS = new Set(['images', 'avatars', 'covers', 'teacher_covers', 'school_banners', 'school_logos', 'posts', 'demo_videos', 'sliders', 'general']);
const PRIVATE_FOLDERS = new Set(['resumes', 'certificates', 'verification_docs', 'messages', 'documents']);

function createSignedToken({ docId, expiresAt }) {
  const payload = `${String(docId)}:${Number(expiresAt)}`;
  return crypto
    .createHmac('sha256', env.fileSigningSecret)
    .update(payload)
    .digest('hex');
}

function verifySignedToken({ docId, expires, sig }) {
  if (!docId || !expires || !sig) return false;
  const expiresNum = Number(expires);
  if (!Number.isFinite(expiresNum) || expiresNum < Date.now()) return false;
  const expected = createSignedToken({ docId, expiresAt: expiresNum });
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(sig), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildSignedDownloadUrl(docId, ttlSeconds = 300) {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const sig = createSignedToken({ docId, expiresAt });
  const relativeUrl = `/api/v1/uploads/private/${docId}?expires=${expiresAt}&sig=${sig}`;
  const base = (env.publicApiUrl || '').replace(/\/$/, '');
  return {
    url: base ? `${base}${relativeUrl}` : relativeUrl,
    relativeUrl,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

async function canUserAccessDocument(user, doc) {
  if (!user || !doc || doc.isDeleted) return false;
  if (user.role === ROLES.SUPER_ADMIN) return true;
  if (String(doc.ownerUserId) === String(user._id)) return true;

  // School owners/members can access their own school documents and applicant resumes/certificates
  if (user.role === ROLES.SCHOOL_ADMIN || user.role === ROLES.SCHOOL_RECRUITER) {
    const member = await SchoolMember.findOne({ userId: user._id, status: 'active' }).select('schoolId');
    let schoolId = member?.schoolId || null;
    if (!schoolId && user.role === ROLES.SCHOOL_ADMIN) {
      const owned = await School.findOne({ ownerUserId: user._id }).select('_id');
      schoolId = owned?._id || null;
    }
    if (schoolId) {
      if (doc.schoolId && String(doc.schoolId) === String(schoolId)) return true;
      if (doc.folder === 'resumes' || doc.folder === 'certificates' || doc.folder === 'documents') {
        const applied = await JobApplication.exists({ schoolId, userId: doc.ownerUserId });
        if (applied) return true;
      }
    }
  }

  // Message attachments can be accessed by conversation participants
  if (doc.folder === 'messages') {
    const docIdStr = String(doc._id);
    const msg = await Message.findOne({
      $or: [
        { 'attachments.url': { $regex: docIdStr } },
        { sharedResumeUrl: { $regex: docIdStr } },
      ],
    }).select('conversationId');
    if (msg) {
      const convo = await Conversation.findById(msg.conversationId).select('participants');
      if (convo && convo.participants.some((p) => String(p) === String(user._id))) {
        return true;
      }
    }
  }

  return false;
}

module.exports = {
  PRIVATE_UPLOAD_DIR,
  PUBLIC_FOLDERS,
  PRIVATE_FOLDERS,
  createSignedToken,
  verifySignedToken,
  buildSignedDownloadUrl,
  canUserAccessDocument,
};
