const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      trim: true,
      default: '',
      maxlength: 30,
    },
    normalizedPhone: {
      type: String,
      default: null,
    },
    employeeCode: {
      type: String,
      trim: true,
      default: '',
      maxlength: 40,
    },
    avatarUrl: {
      type: String,
      trim: true,
      default: '',
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['admin', 'guider', 'agent'],
      required: true,
      index: true,
    },
    guiderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    fcmToken: {
      type: String,
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index(
  { normalizedPhone: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isActive: true,
      normalizedPhone: { $type: 'string' },
    },
  }
);
userSchema.index({ fcmToken: 1 }, { sparse: true });

function extractNormalizedIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return digits;
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  return null;
}

userSchema.pre('save', function syncNormalizedPhone(next) {
  if (this.isModified('phone') || this.isNew) {
    this.normalizedPhone = extractNormalizedIndianPhone(this.phone);
  }
  return next();
});

userSchema.pre('findOneAndUpdate', function syncNormalizedPhoneOnUpdate(next) {
  const update = this.getUpdate() || {};
  const setObj = update.$set || update;
  if (Object.prototype.hasOwnProperty.call(setObj, 'phone')) {
    const norm = extractNormalizedIndianPhone(setObj.phone);
    if (update.$set) {
      update.$set.normalizedPhone = norm;
    } else {
      update.normalizedPhone = norm;
    }
  }
  return next();
});

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    _id: this._id.toString(),
    name: this.name,
    email: this.email,
    phone: this.phone,
    employeeCode: this.employeeCode,
    avatarUrl: this.avatarUrl || '',
    role: this.role,
    guiderId: this.guiderId?._id
      ? this.guiderId._id.toString()
      : this.guiderId
        ? this.guiderId.toString()
        : null,
    fcmToken: Boolean(this.fcmToken),
    isActive: this.isActive,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
