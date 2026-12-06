const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema(
  {
    roomId: {
      type: String,
      required: true,
      index: true,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: ['text', 'voice'],
      default: 'text',
    },
    text: {
      type: String,
      default: '',
      trim: true,
      maxlength: 2000,
    },
    audioUrl: {
      type: String,
      default: null,
    },
    audioDurationSec: {
      type: Number,
      default: 0,
    },
    audioMimeType: {
      type: String,
      default: null,
    },
    isBroadcast: {
      type: Boolean,
      default: false,
    },
    pinId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DispatchedPin',
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    versionKey: false,
    collection: 'messages',
  }
);

// 90-day TTL index (7,776,000 seconds) per AGENTS.md Rule 3
messageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7776000 });
messageSchema.index({ roomId: 1, createdAt: -1 });
messageSchema.index({ senderId: 1, createdAt: -1 });
messageSchema.index({ recipientId: 1, createdAt: -1 });
messageSchema.index({ recipientId: 1, readAt: 1 });

module.exports = mongoose.model('Message', messageSchema);
