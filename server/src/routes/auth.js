const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const {
  authenticate,
  authorize,
  signToken,
  invalidateAuthUserCache,
  normalizeClient,
  isRoleAllowedForClient,
  getClientAccessError,
} = require('../middleware/auth');
const { telemetryEngine } = require('../services/telemetryEngine');
const { uploadPhoto, verifyImageBuffer } = require('../middleware/upload');
const { uploadAvatarPhoto, destroyCloudinaryAssetByUrl } = require('../config/cloudinary');
const { evictSocketFromVoiceRoom } = require('../sockets/socketHandler');
const { invalidateGuiderNameCache } = require('../services/voiceRooms');
const {
  normalizeIndianPhone,
  resolveOtpTarget,
  buildPhoneMatchRegex,
  isRealOtpProviderConfigured,
  createAndSendOtp,
  verifyOtpCode,
  getActiveOtpsForAdmin,
} = require('../services/otpService');

const router = express.Router();

function validatePasswordStrength(password) {
  const str = typeof password === 'string' ? password : '';
  if (str.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (Buffer.byteLength(str, 'utf8') > 72) {
    return 'Password must be at most 72 bytes long';
  }
  return null;
}

async function disconnectUserSockets(io, userId, reason = 'Session ended') {
  if (!io || !userId) return;
  const sockets = await io.in(`user_${userId.toString()}`).fetchSockets();
  for (const s of sockets) {
    evictSocketFromVoiceRoom(io, s, reason);
    s.disconnect(true);
  }
}

async function findConflictingPhoneOwner(phone, excludeUserId) {
  const phone10 = normalizeIndianPhone(phone);
  if (!phone10) return null;
  const filter = {
    isActive: true,
    phone: buildPhoneMatchRegex(phone10),
  };
  if (excludeUserId) {
    filter._id = { $ne: excludeUserId };
  }
  return User.findOne(filter).select('_id').lean();
}

async function getPrimaryAdminContact() {
  const admin = await User.findOne({ role: 'admin', isActive: true })
    .select('name email phone avatarUrl')
    .sort({ createdAt: 1 })
    .lean();
  if (!admin) return null;
  return {
    id: admin._id.toString(),
    name: admin.name,
    email: admin.email,
    phone: admin.phone || '',
    avatarUrl: admin.avatarUrl || '',
  };
}

async function formatUserWithGuider(user) {
  const guider =
    user.guiderId && typeof user.guiderId === 'object' && user.guiderId._id
      ? {
          id: user.guiderId._id.toString(),
          name: user.guiderId.name,
          email: user.guiderId.email,
          phone: user.guiderId.phone || '',
          avatarUrl: user.guiderId.avatarUrl || '',
        }
      : null;

  // Guiders and agents can both chat directly with an admin
  const adminContact =
    user.role === 'guider' || user.role === 'agent' ? await getPrimaryAdminContact() : null;

  return {
    ...user.toSafeJSON(),
    guiderId: guider ? guider.id : user.guiderId ? user.guiderId.toString() : null,
    guider,
    adminContact,
  };
}

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password, client } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const appClient = normalizeClient(client);
    if (!appClient) {
      return res.status(400).json({
        error: 'Unsupported client. Please update the JGM ONE app or reload the dashboard.',
      });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() })
      .select('+passwordHash')
      .populate('guiderId', 'name email phone avatarUrl');

    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!isRoleAllowedForClient(user.role, appClient)) {
      return res.status(403).json({
        error: getClientAccessError(appClient),
      });
    }

    const token = signToken(user, appClient);
    return res.json({
      token,
      user: await formatUserWithGuider(user),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/otp/request (Brevo Email OTP — zero DLT — or SMS OTP; accepts work email or 10-digit phone)
router.post('/otp/request', async (req, res, next) => {
  try {
    const { identifier, email, phone, client } = req.body || {};
    const target = resolveOtpTarget({ identifier, email, phone });
    if (!target) {
      return res.status(400).json({
        error: 'Enter a valid work email or 10-digit Indian mobile number.',
      });
    }
    const appClient = normalizeClient(client);
    if (!appClient) {
      return res.status(400).json({
        error: 'Unsupported client. Please update the JGM ONE app or reload the dashboard.',
      });
    }

    const userFilter =
      target.type === 'email'
        ? { email: target.email, isActive: true }
        : { phone: buildPhoneMatchRegex(target.phone10), isActive: true };

    const user = await User.findOne(userFilter)
      .select('name email phone role isActive')
      .lean();

    if (!user) {
      return res.status(404).json({
        error:
          target.type === 'email'
            ? 'This email address is not registered. Ask your JGM Admin to add your account.'
            : 'This mobile number is not registered. Ask your JGM Admin to add your number.',
      });
    }

    if (!isRoleAllowedForClient(user.role, appClient)) {
      return res.status(403).json({
        error: getClientAccessError(appClient),
      });
    }

    if (user.role === 'admin' && !isRealOtpProviderConfigured()) {
      return res.status(403).json({
        error: 'Admin OTP login requires a configured email or SMS gateway. Sign in with email and password.',
      });
    }

    const result = await createAndSendOtp(user, target);
    if (!result.ok) {
      return res.status(result.status || 429).json({
        error: result.error,
        resendAfterSec: result.resendAfterSec,
      });
    }

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/otp/verify
router.post('/otp/verify', async (req, res, next) => {
  try {
    const { identifier, email, phone, otp, client } = req.body || {};
    const target = resolveOtpTarget({ identifier, email, phone });
    if (!target) {
      return res.status(400).json({
        error: 'Valid work email or 10-digit mobile number is required.',
      });
    }
    const appClient = normalizeClient(client);
    if (!appClient) {
      return res.status(400).json({
        error: 'Unsupported client. Please update the JGM ONE app or reload the dashboard.',
      });
    }

    const check = verifyOtpCode(target, otp);
    if (!check.ok) {
      return res.status(401).json({ error: check.error });
    }

    const user = await User.findById(check.userId).populate('guiderId', 'name email phone avatarUrl');
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Account inactive or not found.' });
    }

    if (!isRoleAllowedForClient(user.role, appClient)) {
      return res.status(403).json({
        error: getClientAccessError(appClient),
      });
    }

    const token = signToken(user, appClient);
    return res.json({
      token,
      user: await formatUserWithGuider(user),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/active-otps (Admin only — view active mobile OTPs when SMS gateway is not configured)
router.get('/active-otps', authenticate, authorize('admin'), (req, res) => {
  const enabled = process.env.NODE_ENV !== 'production' && !isRealOtpProviderConfigured();
  return res.json({ otps: enabled ? getActiveOtpsForAdmin() : [], enabled });
});

// GET /api/auth/me
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id).populate('guiderId', 'name email phone avatarUrl');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({
      user: await formatUserWithGuider(user),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/fcm-token
router.post('/fcm-token', authenticate, async (req, res, next) => {
  try {
    const { fcmToken } = req.body || {};
    if (!fcmToken || typeof fcmToken !== 'string') {
      return res.status(400).json({ error: 'Valid fcmToken string is required' });
    }

    const cleaned = fcmToken.trim();
    if (cleaned.length < 10 || cleaned.length > 512) {
      return res.status(400).json({ error: 'Valid fcmToken string is required' });
    }
    // Clear same device token from any previous account on shared phones
    await User.updateMany(
      { _id: { $ne: req.user._id }, fcmToken: cleaned },
      { $set: { fcmToken: null } }
    );
    await User.findByIdAndUpdate(req.user.id, { $set: { fcmToken: cleaned } });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout (Clears device FCM token, revokes active JWTs & disconnects sockets)
router.post('/logout', authenticate, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $set: { fcmToken: null },
      $inc: { tokenVersion: 1 },
    });
    invalidateAuthUserCache(req.user.id);
    await disconnectUserSockets(req.app.get('io'), req.user.id, 'Signed out');
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/auth/profile (Self-service name & phone update)
router.patch('/profile', authenticate, async (req, res, next) => {
  try {
    const { name, phone } = req.body || {};
    const updates = {};

    if (name !== undefined && name !== null) {
      const trimmedName = String(name).trim();
      if (!trimmedName || trimmedName.length > 120) {
        return res.status(400).json({ error: 'Name must be between 1 and 120 characters' });
      }
      updates.name = trimmedName;
    }

    if (phone !== undefined) {
      const cleanedPhone = phone === null ? '' : String(phone).trim().slice(0, 30);
      if (cleanedPhone) {
        const conflict = await findConflictingPhoneOwner(cleanedPhone, req.user._id);
        if (conflict) {
          return res.status(409).json({
            error: 'This mobile number is already registered to another active account',
          });
        }
      }
      updates.phone = cleanedPhone;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No profile fields provided to update' });
    }

    const updated = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updates },
      { new: true, runValidators: true }
    ).populate('guiderId', 'name email phone avatarUrl');

    if (!updated) {
      return res.status(404).json({ error: 'User not found' });
    }

    invalidateAuthUserCache(req.user.id);
    invalidateGuiderNameCache(req.user.id);
    telemetryEngine.syncUserUpdate(updated);

    const io = req.app.get('io');
    if (io && updates.name) {
      const sockets = await io.in(`user_${updated._id.toString()}`).fetchSockets();
      for (const s of sockets) {
        if (s.user) s.user.name = updated.name;
      }
    }
    return res.json({ user: await formatUserWithGuider(updated) });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/avatar (Upload or update own profile picture)
router.post('/avatar', authenticate, uploadPhoto.single('avatar'), async (req, res, next) => {
  let uploadedAvatarUrl = null;
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ error: 'Profile image file (avatar) is required.' });
    }

    const imgCheck = verifyImageBuffer(req.file.buffer);
    if (!imgCheck.ok) {
      return res.status(400).json({ error: 'Invalid image file. Upload a valid JPEG, PNG, or WebP photo.' });
    }

    const prevUser = await User.findById(req.user.id).select('avatarUrl').lean();
    const uploaded = await uploadAvatarPhoto(req.file.buffer, imgCheck.mime);
    uploadedAvatarUrl = uploaded.url;
    const updated = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { avatarUrl: uploaded.url } },
      { new: true }
    ).populate('guiderId', 'name email phone avatarUrl');

    if (!updated) {
      if (uploadedAvatarUrl) {
        destroyCloudinaryAssetByUrl(uploadedAvatarUrl).catch(() => {});
      }
      return res.status(404).json({ error: 'User not found' });
    }

    if (prevUser?.avatarUrl && prevUser.avatarUrl !== uploaded.url) {
      destroyCloudinaryAssetByUrl(prevUser.avatarUrl).catch(() => {});
    }

    invalidateAuthUserCache(req.user.id);
    telemetryEngine.syncUserUpdate(updated);

    const io = req.app.get('io');
    if (io) {
      const uid = updated._id.toString();
      const sockets = await io.in(`user_${uid}`).fetchSockets();
      for (const s of sockets) {
        if (s.user) s.user.avatarUrl = updated.avatarUrl || '';
      }

      if (updated.role !== 'admin') {
        const liveState = telemetryEngine.activeAgents.get(uid);
        const gId = updated.guiderId?._id
          ? updated.guiderId._id.toString()
          : updated.guiderId
            ? updated.guiderId.toString()
            : null;
        if (liveState) {
          const serialized = telemetryEngine.serializeAgentState(liveState);
          io.to('admins').emit('guider:agent_moved', serialized);
          if (gId) io.to(`guider_${gId}`).emit('guider:agent_moved', serialized);
        } else {
          const avatarPayload = { agentId: uid, avatarUrl: updated.avatarUrl || '' };
          io.to('admins').emit('guider:avatar_updated', avatarPayload);
          if (gId) io.to(`guider_${gId}`).emit('guider:avatar_updated', avatarPayload);
        }
      }
    }

    return res.json({
      avatarUrl: updated.avatarUrl || '',
      user: await formatUserWithGuider(updated),
    });
  } catch (err) {
    if (uploadedAvatarUrl) {
      destroyCloudinaryAssetByUrl(uploadedAvatarUrl).catch(() => {});
    }
    return next(err);
  }
});

// DELETE /api/auth/avatar (Remove own profile picture)
router.delete('/avatar', authenticate, async (req, res, next) => {
  try {
    const prevUser = await User.findById(req.user.id).select('avatarUrl').lean();
    const updated = await User.findByIdAndUpdate(
      req.user.id,
      { $set: { avatarUrl: '' } },
      { new: true }
    ).populate('guiderId', 'name email phone avatarUrl');

    if (!updated) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (prevUser?.avatarUrl) {
      destroyCloudinaryAssetByUrl(prevUser.avatarUrl).catch(() => {});
    }

    invalidateAuthUserCache(req.user.id);
    telemetryEngine.syncUserUpdate(updated);
    const io = req.app.get('io');
    if (io) {
      const uid = updated._id.toString();
      const sockets = await io.in(`user_${uid}`).fetchSockets();
      for (const s of sockets) {
        if (s.user) s.user.avatarUrl = '';
      }
      if (updated.role !== 'admin') {
        const liveState = telemetryEngine.activeAgents.get(uid);
        const gId = updated.guiderId?._id
          ? updated.guiderId._id.toString()
          : updated.guiderId
            ? updated.guiderId.toString()
            : null;
        if (liveState) {
          const serialized = telemetryEngine.serializeAgentState(liveState);
          io.to('admins').emit('guider:agent_moved', serialized);
          if (gId) io.to(`guider_${gId}`).emit('guider:agent_moved', serialized);
        } else {
          const avatarPayload = { agentId: uid, avatarUrl: '' };
          io.to('admins').emit('guider:avatar_updated', avatarPayload);
          if (gId) io.to(`guider_${gId}`).emit('guider:avatar_updated', avatarPayload);
        }
      }
    }

    return res.json({
      avatarUrl: '',
      user: await formatUserWithGuider(updated),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/change-password
router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }
    const pwError = validatePasswordStrength(newPassword);
    if (pwError) {
      return res.status(400).json({ error: pwError });
    }

    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!user || !user.isActive) {
      return res.status(404).json({ error: 'User not found' });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = Number(user.tokenVersion || 0) + 1;
    await user.save();
    invalidateAuthUserCache(user._id);

    // Disconnect existing sessions and issue a fresh token for the current client
    await disconnectUserSockets(req.app.get('io'), user._id, 'Password changed');
    const freshToken = signToken(user, req.user.client);

    return res.json({
      success: true,
      token: freshToken,
      message: 'Password updated successfully. Other active sessions have been signed out.',
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
