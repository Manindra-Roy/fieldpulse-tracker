const mongoose = require('mongoose');

const locationLogSchema = new mongoose.Schema(
  {
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    guiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    lat: {
      type: Number,
      required: true,
    },
    lng: {
      type: Number,
      required: true,
    },
    accuracy: {
      type: Number,
      default: null,
    },
    speed: {
      type: Number,
      default: 0, // m/s or km/h normalized to km/h on ingest
    },
    heading: {
      type: Number,
      default: null,
    },
    battery: {
      type: Number,
      default: null,
    },
    recordedAt: {
      type: Date,
      required: true,
    },
  },
  {
    versionKey: false,
    collection: 'location_logs',
  }
);

// 60-day TTL index (5,184,000 seconds) per AGENTS.md Rule 3
locationLogSchema.index({ recordedAt: 1 }, { expireAfterSeconds: 5184000 });
// Fast route playback & OSRM shift query
locationLogSchema.index({ agentId: 1, date: 1, recordedAt: 1 });

module.exports = mongoose.model('LocationLog', locationLogSchema);
