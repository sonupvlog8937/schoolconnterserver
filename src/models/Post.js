const mongoose = require('mongoose');

const geoPointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  { _id: false }
);

const postSchema = new mongoose.Schema(
  {
    authorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    authorType: { type: String, enum: ['teacher', 'school', 'admin'], required: true },
    schoolId: { type: mongoose.Schema.Types.ObjectId, ref: 'School', index: true },
    teacherProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'TeacherProfile' },
    postType: {
      type: String,
      enum: ['text', 'image', 'multi_image', 'video', 'hiring', 'announcement', 'achievement'],
      default: 'text',
      index: true,
    },
    title: { type: String, default: '', maxlength: 200 },
    content: { type: String, required: true, maxlength: 4000 },
    media: [
      {
        url: { type: String, required: true },
        mediaType: { type: String, enum: ['image', 'video'], default: 'image' },
        publicId: { type: String, default: '' },
      },
    ],
    tags: [{ type: String, trim: true, lowercase: true, index: true }],
    subjects: [{ type: String, trim: true, index: true }],
    jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },

    state: { type: String, trim: true, index: true },
    district: { type: String, trim: true, index: true },
    city: { type: String, trim: true, index: true },
    location: { type: geoPointSchema, required: false },

    isAuthorVerified: { type: Boolean, default: false, index: true },
    likesCount: { type: Number, default: 0 },
    commentsCount: { type: Number, default: 0 },
    sharesCount: { type: Number, default: 0 },
    savesCount: { type: Number, default: 0 },
    viewsCount: { type: Number, default: 0 },
    engagementScore: { type: Number, default: 0, index: true },
    spamScore: { type: Number, default: 0 },
    isFlagged: { type: Boolean, default: false, index: true },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

postSchema.index({ location: '2dsphere' }, { sparse: true });
postSchema.index({ content: 'text', title: 'text', tags: 'text', subjects: 'text', city: 'text', state: 'text' });
postSchema.index({ isDeleted: 1, postType: 1, createdAt: -1 });

module.exports = mongoose.model('Post', postSchema);
