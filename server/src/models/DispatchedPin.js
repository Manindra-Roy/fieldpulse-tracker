const mongoose = require('mongoose');

const geoStampSchema = new mongoose.Schema(
  {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    accuracy: { type: Number, default: null },
    distanceMeters: { type: Number, default: null },
  },
  { _id: false }
);

const dispatchedPinSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    address: {
      type: String,
      trim: true,
      default: '',
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
    },
    lat: {
      type: Number,
      required: true,
    },
    lng: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: ['assigned', 'arrived', 'completed', 'cancelled'],
      default: 'assigned',
      index: true,
    },
    dispatchedAt: {
      type: Date,
      default: Date.now,
    },
    arrivedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    checkInLocation: {
      type: geoStampSchema,
      default: () => ({}),
    },
    checkOutLocation: {
      type: geoStampSchema,
      default: () => ({}),
    },
    photoUrl: {
      type: String,
      default: null,
    },
    leadName: {
      type: String,
      trim: true,
      default: '',
    },
    leadPhone: {
      type: String,
      trim: true,
      default: '',
    },
    category: {
      type: String,
      trim: true,
      default: '',
    },
    outcome: {
      type: String,
      trim: true,
      default: '',
    },
    materialsGiven: {
      type: String,
      trim: true,
      default: '',
    },
    remarks: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
    collection: 'dispatched_pins',
  }
);

dispatchedPinSchema.index({ agentId: 1, status: 1, createdAt: -1 });
dispatchedPinSchema.index({ guiderId: 1, date: 1, createdAt: -1 });

module.exports = mongoose.model('DispatchedPin', dispatchedPinSchema);
