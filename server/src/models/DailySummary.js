const mongoose = require('mongoose');

const punchSchema = new mongoose.Schema(
  {
    time: { type: Date, default: null },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    address: { type: String, default: '' },
  },
  { _id: false }
);

const lastValidPointSchema = new mongoose.Schema(
  {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    timestamp: { type: Number, default: 0 }, // epoch ms
    accuracy: { type: Number, default: null },
  },
  { _id: false }
);

const dailySummarySchema = new mongoose.Schema(
  {
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    guiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    // Strictly YYYY-MM-DD in Asia/Kolkata (IST)
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      index: true,
    },
    punchIn: {
      type: punchSchema,
      default: () => ({}),
    },
    punchOut: {
      type: punchSchema,
      default: () => ({}),
    },
    liveDistanceMeters: {
      type: Number,
      default: 0,
      min: 0,
    },
    roadSnappedKm: {
      type: Number,
      default: null,
      min: 0,
    },
    mileageSource: {
      type: String,
      enum: ['live', 'osrm', 'haversine_fallback'],
      default: 'live',
    },
    visitsCompleted: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastValidPoint: {
      type: lastValidPointSchema,
      default: () => ({}),
    },
    lastBattery: {
      type: Number,
      default: null,
    },
    lastSpeedKmh: {
      type: Number,
      default: 0,
    },
    geofenceBreaches: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    collection: 'daily_summaries',
  }
);

// Unique per agent per IST date
dailySummarySchema.index({ agentId: 1, date: 1 }, { unique: true });
dailySummarySchema.index({ date: 1, guiderId: 1 });

module.exports = mongoose.model('DailySummary', dailySummarySchema);
