const mongoose = require('mongoose');

const citySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    lat: { type: Number },
    lng: { type: Number },
  },
  { _id: false }
);

const districtSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    cities: { type: [citySchema], default: [] },
  },
  { _id: false }
);

const stateSchema = new mongoose.Schema(
  {
    state: { type: String, required: true, trim: true },
    code: { type: String, trim: true },
    districts: { type: [districtSchema], default: [] },
  },
  { _id: false }
);

const masterDataSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'india_master', unique: true },
    states: { type: [stateSchema], default: [] },
    boards: { type: [String], default: [] },
    schoolCategories: { type: [String], default: [] },
    managementTypes: { type: [String], default: [] },
    jobCategories: { type: [String], default: [] },
    subjects: { type: [String], default: [] },
    qualifications: { type: [String], default: [] },
    classes: { type: [String], default: [] },
    jobTypes: { type: [String], default: [] },
    languages: { type: [String], default: [] },
    facilities: { type: [String], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model('MasterData', masterDataSchema);
