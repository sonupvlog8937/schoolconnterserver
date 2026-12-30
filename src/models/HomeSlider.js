const mongoose = require('mongoose');

const homeSliderSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true, maxlength: 160, default: '' },
    subtitle: { type: String, trim: true, maxlength: 300, default: '' },
    imageUrl: { type: String, required: true, trim: true },
    imagePublicId: { type: String, default: '' },
    targetLink: { type: String, trim: true, maxlength: 500, default: '' },
    order: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

homeSliderSchema.index({ isActive: 1, order: 1, createdAt: -1 });

module.exports = mongoose.model('HomeSlider', homeSliderSchema);
