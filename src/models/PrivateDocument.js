const mongoose = require('mongoose');

const privateDocumentSchema = new mongoose.Schema(
  {
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', index: true },
    folder: {
      type: String,
      enum: ['resumes', 'certificates', 'verification_docs', 'messages', 'documents'],
      default: 'documents',
      index: true,
    },
    storage: {
      type: String,
      enum: ['local_private', 'cloudinary_authenticated'],
      required: true,
    },
    storageKey: { type: String, required: true },
    originalName: { type: String, default: 'document' },
    mimeType: { type: String, default: 'application/octet-stream' },
    bytes: { type: Number, default: 0 },
    sha256: { type: String, default: '' },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PrivateDocument', privateDocumentSchema);
