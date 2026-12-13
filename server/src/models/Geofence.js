const mongoose = require('mongoose');

const geofenceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 500,
    },
    scope: {
      type: String,
      enum: ['org', 'team', 'targeted'],
      default: undefined,
    },
    guiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    assignedAgentIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    color: {
      type: String,
      default: '#2563eb',
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    geometry: {
      type: {
        type: String,
        enum: ['Polygon'],
        required: true,
        default: 'Polygon',
      },
      coordinates: {
        type: [[[Number]]],
        required: true,
      },
    },
  },
  {
    timestamps: true,
    collection: 'geofences',
  }
);

geofenceSchema.index({ geometry: '2dsphere' });
geofenceSchema.index({ assignedAgentIds: 1 });

module.exports = mongoose.model('Geofence', geofenceSchema);
