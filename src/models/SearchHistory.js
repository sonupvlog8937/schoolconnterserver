const mongoose = require('mongoose');

const searchHistorySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    query: { type: String, required: true, trim: true, maxlength: 200 },
    normalizedQuery: { type: String, required: true, lowercase: true, trim: true, index: true },
    category: { type: String, enum: ['all', 'schools', 'teachers', 'jobs', 'posts'], default: 'all' },
    filters: { type: mongoose.Schema.Types.Mixed, default: {} },
    resultsCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SearchHistory', searchHistorySchema);
