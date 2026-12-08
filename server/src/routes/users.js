const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
const DailySummary = require('../models/DailySummary');
const { authenticate, authorize, invalidateAuthUserCache } = require('../middleware/auth');
const { telemetryEngine } = require('../services/telemetryEngine');
const { getISTDateString, getYesterdayISTDateString } = require('../utils/istDate');
const { evictSocketFromVoiceRoom } = require('../sockets/socketHandler');
const { invalidateGuiderNameCache } = require('../services/voiceRooms');
const { normalizeIndianPhone, buildPhoneMatchRegex } = require('../services/otpService');

const router = express.Router();

const VALID_ROLES = new Set(['admin', 'guider', 'agent']);

function validatePasswordStrength(password) {
  const str = typeof password === 'string' ? password : '';
  if (str.length < 8) return 'Password must be at least 8 characters long';
  if (Buffer.byteLength(str, 'utf8') > 72) return 'Password must be at most 72 bytes long';
  return null;
}

async function hasConflictingPhone(phone, excludeUserId = null) {
  const phone10 = normalizeIndianPhone(phone);
  if (!phone10) return false;
  const filter = { isActive: true, phone: buildPhoneMatchRegex(phone10) };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  const existing = await User.findOne(filter).select('_id').lean();
  return Boolean(existing);
}

async function syncUserSocketRooms(io, user, previousGuiderId, { forceDisconnect = false, previousRole = null } = {}) {
  if (!io || !user) return;
  const userId = user._id.toString();
  const sockets = await io.in(`user_${userId}`).fetchSockets();
  for (const s of sockets) {
    const nextGuiderId = user.guiderId ? user.guiderId.toString() : null;
    const teamOrRoleChanged =
      (previousGuiderId !== undefined && previousGuiderId !== nextGuiderId) ||
      (previousRole && previousRole !== user.role);

    if (!user.isActive || forceDisconnect) {
      evictSocketFromVoiceRoom(
        io,
        s,
        !user.isActive ? 'Your account has been deactivated.' : 'Your session was reset by an administrator.'
      );
      s.disconnect(true);
      continue;
    }

    if (teamOrRoleChanged) {
      evictSocketFromVoiceRoom(io, s, 'Your team assignment or role changed.');
    }

    if (previousGuiderId && previousGuiderId !== nextGuiderId) {
      s.leave(`team_${previousGuiderId}`);
    }

    s.leave('admins');
    s.leave('all_guiders');
    s.leave(`guider_${userId}`);
    s.leave('all_agents');
    s.leave(`agent_${userId}`);

    if (user.role === 'admin') {
      s.join('admins');
    } else if (user.role === 'guider') {
      s.join('all_guiders');
      s.join(`guider_${userId}`);
    } else if (user.role === 'agent') {
      s.join('all_agents');
      s.join(`agent_${userId}`);
      if (nextGuiderId) {
        s.join(`team_${nextGuiderId}`);
      }
    }

    if (s.user) {
      s.user.name = user.name;
      s.user.role = user.role;
      s.user.guiderId = nextGuiderId;
    }
  }
}

async function unassignOrphanedAgents(io, deactivatedGuiderId) {
  const orphans = await User.find({ role: 'agent', guiderId: deactivatedGuiderId })
    .select('_id name role isActive')
    .lean();
  if (orphans.length === 0) return;

  await User.updateMany(
    { role: 'agent', guiderId: deactivatedGuiderId },
    { $set: { guiderId: null } }
  );
  await DailySummary.updateMany(
    { agentId: { $in: orphans.map((o) => o._id) }, date: getISTDateString(), 'punchOut.time': null },
    { $set: { guiderId: null } }
  );
  for (const ag of orphans) {
    const updatedStub = { ...ag, guiderId: null };
    invalidateAuthUserCache(ag._id);
    telemetryEngine.syncUserUpdate(updatedStub);
    await syncUserSocketRooms(io, updatedStub, deactivatedGuiderId.toString());
  }
}

// GET /api/users
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { role, includeInactive } = req.query;
    const filter = {};

    if (includeInactive !== 'true') {
      filter.isActive = true;
    }

    const roleFilter =
      typeof role === 'string' && VALID_ROLES.has(role) ? role : null;

    if (req.user.role === 'admin') {
      if (roleFilter) filter.role = roleFilter;
    } else if (req.user.role === 'guider') {
      filter.$or = [{ _id: req.user._id }, { guiderId: req.user._id }];
      if (roleFilter) filter.role = roleFilter;
    } else {
      const ids = [req.user._id];
      if (req.user.guiderId) ids.push(req.user.guiderId);
      filter._id = { $in: ids };
    }

    const users = await User.find(filter)
      .populate('guiderId', 'name email phone')
      .sort({ role: 1, name: 1 })
      .lean();

    const formatted = users.map((u) => ({
      id: u._id.toString(),
      _id: u._id.toString(),
      name: u.name,
      email: u.email,
      phone: u.phone || '',
      employeeCode: u.employeeCode || '',
      avatarUrl: u.avatarUrl || '',
      role: u.role,
      guiderId: u.guiderId?._id ? u.guiderId._id.toString() : u.guiderId ? u.guiderId.toString() : null,
      guiderName: u.guiderId?.name || null,
      hasFcmToken: Boolean(u.fcmToken),
      isActive: u.isActive,
      createdAt: u.createdAt,
    }));

    return res.json({ users: formatted });
  } catch (err) {
    return next(err);
  }
});

// POST /api/users (Admin only)
router.post('/', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const { name, email, password, phone, employeeCode, role, guiderId } = req.body || {};
    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'name, email, password, and role are required' });
    }
    if (!['admin', 'guider', 'agent'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    const pwErr = validatePasswordStrength(String(password));
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const existing = await User.findOne({ email: normalizedEmail }).lean();
    if (existing) {
      return res.status(409).json({ error: 'Email already exists' });
    }

    const cleanedPhone = phone ? String(phone).trim() : '';
    if (cleanedPhone && (await hasConflictingPhone(cleanedPhone))) {
      return res.status(409).json({
        error: 'This mobile number is already registered to another active account',
      });
    }

    let resolvedGuiderId = null;
    if (role === 'agent' && guiderId) {
      if (!mongoose.Types.ObjectId.isValid(guiderId)) {
        return res.status(400).json({ error: 'Invalid guiderId' });
      }
      const guider = await User.findById(guiderId).select('role isActive').lean();
      if (!guider || guider.role !== 'guider' || !guider.isActive) {
        return res.status(400).json({ error: 'Selected guider must be an active Guider account' });
      }
      resolvedGuiderId = guiderId;
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const created = await User.create({
      name: String(name).trim(),
      email: normalizedEmail,
      passwordHash,
      phone: phone ? String(phone).trim() : '',
      employeeCode: employeeCode ? String(employeeCode).trim() : '',
      role,
      guiderId: resolvedGuiderId,
      isActive: true,
    });

    return res.status(201).json({ user: created.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/users/:id (Admin only)
router.patch('/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }

    const existing = await User.findById(req.params.id).lean();
    if (!existing) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { name, phone, employeeCode, role, guiderId, isActive, password } = req.body || {};

    if (existing._id.toString() === req.user.id) {
      if (isActive === false) {
        return res.status(400).json({ error: 'Cannot deactivate your own admin account' });
      }
      if (role !== undefined && role !== 'admin') {
        return res.status(400).json({ error: 'Cannot change your own admin role' });
      }
    }

    const updates = {};
    if (name !== undefined && name !== null) {
      const trimmed = String(name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Name cannot be empty' });
      updates.name = trimmed;
    }
    if (phone !== undefined) {
      const cleanedPhone = phone === null ? '' : String(phone).trim();
      const willBeActive = isActive !== undefined ? Boolean(isActive) : existing.isActive;
      if (willBeActive && cleanedPhone && (await hasConflictingPhone(cleanedPhone, existing._id))) {
        return res.status(409).json({
          error: 'This mobile number is already registered to another active account',
        });
      }
      updates.phone = cleanedPhone;
    } else if (isActive === true && !existing.isActive && existing.phone) {
      if (await hasConflictingPhone(existing.phone, existing._id)) {
        return res.status(409).json({
          error: 'Cannot reactivate: mobile number is already assigned to another active account',
        });
      }
    }
    if (employeeCode !== undefined) {
      updates.employeeCode = employeeCode === null ? '' : String(employeeCode).trim();
    }

    const effectiveRole = role !== undefined ? role : existing.role;
    if (role !== undefined) {
      if (!['admin', 'guider', 'agent'].includes(role)) {
        return res.status(400).json({ error: 'Invalid role' });
      }
      updates.role = role;
    }

    if (effectiveRole !== 'agent') {
      updates.guiderId = null;
    } else if (guiderId !== undefined) {
      if (guiderId) {
        if (typeof guiderId !== 'string' || !/^[0-9a-fA-F]{24}$/.test(guiderId)) {
          return res.status(400).json({ error: 'Invalid guiderId' });
        }
        if (guiderId.toLowerCase() === existing._id.toString()) {
          return res.status(400).json({ error: 'A user cannot be assigned as their own guider' });
        }
        const guider = await User.findById(guiderId).select('role isActive').lean();
        if (!guider || guider.role !== 'guider' || !guider.isActive) {
          return res.status(400).json({ error: 'Selected guider must be an active Guider account' });
        }
        updates.guiderId = guiderId;
      } else {
        updates.guiderId = null;
      }
    }

    let shouldRevokeSessions = false;
    if (isActive !== undefined) {
      updates.isActive = Boolean(isActive);
      if (!updates.isActive) {
        updates.fcmToken = null;
        shouldRevokeSessions = true;
      }
    }
    if (role !== undefined && role !== existing.role) {
      shouldRevokeSessions = true;
    }
    if (password !== undefined && password !== null && String(password).length > 0) {
      const pwErr = validatePasswordStrength(String(password));
      if (pwErr) {
        return res.status(400).json({ error: pwErr });
      }
      updates.passwordHash = await bcrypt.hash(String(password), 10);
      shouldRevokeSessions = true;
    }

    const updateDoc = shouldRevokeSessions
      ? { $set: updates, $inc: { tokenVersion: 1 } }
      : { $set: updates };

    const updated = await User.findByIdAndUpdate(
      req.params.id,
      updateDoc,
      { new: true, runValidators: true }
    );

    const io = req.app.get('io');
    const prevGuiderId = existing.guiderId ? existing.guiderId.toString() : null;
    const nextGuiderId = updated.guiderId ? updated.guiderId.toString() : null;

    if (prevGuiderId !== nextGuiderId) {
      await DailySummary.updateMany(
        {
          agentId: updated._id,
          date: { $in: [getISTDateString(), getYesterdayISTDateString()] },
          'punchOut.time': null,
        },
        { $set: { guiderId: updated.guiderId || null } }
      );
    }

    if (existing.role === 'guider' && (updated.role !== 'guider' || !updated.isActive)) {
      await unassignOrphanedAgents(io, updated._id);
    }

    invalidateAuthUserCache(updated._id);
    invalidateGuiderNameCache(updated._id);
    telemetryEngine.syncUserUpdate(updated);
    await syncUserSocketRooms(io, updated, prevGuiderId, {
      forceDisconnect: shouldRevokeSessions,
      previousRole: existing.role,
    });

    return res.json({ user: updated.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/users/:id (Admin only)
router.delete('/:id', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    if (typeof req.params.id !== 'string' || !/^[0-9a-fA-F]{24}$/.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid user ID' });
    }
    if (req.params.id.toLowerCase() === req.user.id) {
      return res.status(400).json({ error: 'Cannot delete your own admin account' });
    }

    const deleted = await User.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive: false, fcmToken: null }, $inc: { tokenVersion: 1 } },
      { new: true }
    );
    if (!deleted) {
      return res.status(404).json({ error: 'User not found' });
    }

    const io = req.app.get('io');
    if (deleted.role === 'guider') {
      await unassignOrphanedAgents(io, deleted._id);
    }

    invalidateAuthUserCache(deleted._id);
    invalidateGuiderNameCache(deleted._id);
    telemetryEngine.syncUserUpdate(deleted);
    await syncUserSocketRooms(
      io,
      deleted,
      deleted.guiderId ? deleted.guiderId.toString() : null
    );

    return res.json({ success: true, user: deleted.toSafeJSON() });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
