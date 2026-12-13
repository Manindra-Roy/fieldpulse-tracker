const express = require('express');
const mongoose = require('mongoose');
const Geofence = require('../models/Geofence');
const User = require('../models/User');
const { authenticate, authorize } = require('../middleware/auth');
const { telemetryEngine } = require('../services/telemetryEngine');

const router = express.Router();

let turfValidators = null;
function getTurfValidators() {
  if (!turfValidators) {
    const turf = require('@turf/turf');
    turfValidators = {
      area: turf.area,
      kinks: turf.kinks,
    };
  }
  return turfValidators;
}

function normalizePolygonGeometry(geometry) {
  if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const ring = geometry.coordinates[0];
  if (!Array.isArray(ring) || ring.length < 3 || ring.length > 500) {
    return null;
  }
  const normalized = [];
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return null;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return null;
    }
    normalized.push([lng, lat]);
  }
  const first = normalized[0];
  const last = normalized[normalized.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    normalized.push([first[0], first[1]]);
  }
  if (normalized.length < 4) return null;

  const poly = {
    type: 'Polygon',
    coordinates: [normalized],
  };

  try {
    const { area, kinks: findKinks } = getTurfValidators();
    if (area(poly) <= 0) return null;
    const kinks = findKinks(poly);
    if (kinks?.features?.length > 0) return null;
  } catch {
    return null;
  }

  return poly;
}

function sanitizeHexColor(color, fallback = '#2563eb') {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return fallback;
}

const isObjectIdString = (val) => typeof val === 'string' && /^[0-9a-fA-F]{24}$/.test(val.trim());

async function filterAuthorizedAgentIds(ownerUser, assignedAgentIds) {
  if (!Array.isArray(assignedAgentIds) || assignedAgentIds.length === 0) {
    return { valid: true, ids: [] };
  }
  const uniqueIds = Array.from(
    new Set(
      assignedAgentIds
        .filter((id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id.trim()))
        .map((id) => id.trim().toLowerCase())
    )
  );
  if (uniqueIds.length === 0) {
    return { valid: true, ids: [] };
  }
  if (ownerUser.role === 'admin') {
    const validUsers = await User.find({
      _id: { $in: uniqueIds },
      role: 'agent',
      isActive: true,
    })
      .select('_id')
      .lean();
    if (validUsers.length !== uniqueIds.length) {
      return { valid: false, error: 'Geofences can only target active Field Agents' };
    }
    return { valid: true, ids: validUsers.map((u) => u._id) };
  }
  const teamAgents = await User.find({
    _id: { $in: uniqueIds },
    role: 'agent',
    guiderId: ownerUser._id,
    isActive: true,
  })
    .select('_id')
    .lean();

  if (teamAgents.length !== uniqueIds.length) {
    return { valid: false, error: 'Cannot assign inactive or out-of-team agents to a geofence' };
  }
  return { valid: true, ids: teamAgents.map((a) => a._id) };
}

function scopeGeofenceForViewer(fence, role, allowedAgentIdSet = null) {
  if (!fence || role === 'admin') return fence;
  if (role === 'agent') {
    return { ...fence, assignedAgentIds: [] };
  }
  if (role === 'guider' && allowedAgentIdSet) {
    const scopedAssigned = (fence.assignedAgentIds || []).filter((a) => {
      const id = a && typeof a === 'object' ? (a._id || a.id)?.toString() : String(a || '');
      return id && allowedAgentIdSet.has(id);
    });
    return { ...fence, assignedAgentIds: scopedAssigned };
  }
  return fence;
}

async function resolveTargetedGuiderIds(assignedList) {
  const assignedIds = (assignedList || [])
    .map((a) => (a && typeof a === 'object' ? a._id : a))
    .filter(Boolean);
  if (assignedIds.length === 0) return new Map();
  const targetUsers = await User.find({ _id: { $in: assignedIds } })
    .select('_id role guiderId')
    .lean();
  const byGuider = new Map();
  for (const u of targetUsers) {
    const gId = u.role === 'guider' ? u._id.toString() : u.guiderId ? u.guiderId.toString() : null;
    if (!gId) continue;
    if (!byGuider.has(gId)) byGuider.set(gId, new Set());
    byGuider.get(gId).add(u._id.toString());
  }
  return byGuider;
}

async function emitScopedGeofenceUpdate(
  io,
  action,
  populatedFence,
  ownerRole,
  ownerGuiderIdStr,
  previousGuiderIds = new Set()
) {
  if (!io || !populatedFence) return;
  io.to('admins').emit('guider:geofence_updated', { action, geofence: populatedFence });

  const isOrgWide =
    populatedFence.scope === 'org' ||
    (!populatedFence.scope &&
      ownerRole === 'admin' &&
      (!Array.isArray(populatedFence.assignedAgentIds) || populatedFence.assignedAgentIds.length === 0));

  if (isOrgWide) {
    io.to('all_guiders').emit('guider:geofence_updated', { action, geofence: populatedFence });
    return;
  }

  const assigned = Array.isArray(populatedFence.assignedAgentIds)
    ? populatedFence.assignedAgentIds
    : [];

  if (ownerRole !== 'admin') {
    io.to(`guider_${ownerGuiderIdStr}`).emit('guider:geofence_updated', {
      action,
      geofence: populatedFence,
    });
    if (assigned.length === 0) {
      return;
    }
  }

  const byGuider = await resolveTargetedGuiderIds(assigned);
  for (const [gId, allowedSet] of byGuider.entries()) {
    if (ownerRole !== 'admin' && gId === ownerGuiderIdStr) continue;
    io.to(`guider_${gId}`).emit('guider:geofence_updated', {
      action,
      geofence: scopeGeofenceForViewer(populatedFence, 'guider', allowedSet),
    });
  }

  for (const oldGuiderId of previousGuiderIds) {
    if (!byGuider.has(oldGuiderId) && (ownerRole === 'admin' || oldGuiderId !== ownerGuiderIdStr)) {
      io.to(`guider_${oldGuiderId}`).emit('guider:geofence_updated', {
        action: 'deleted',
        geofenceId: populatedFence._id.toString(),
      });
    }
  }
}

// GET /api/geofences
router.get('/', authenticate, authorize('admin', 'guider', 'agent'), async (req, res, next) => {
  try {
    const filter = { isActive: true };
    let guiderAllowedIds = null;
    if (req.user.role === 'guider' || req.user.role === 'agent') {
      const adminDocs = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
      const adminIds = adminDocs.map((a) => a._id);
      const orClauses = [{ assignedAgentIds: req.user._id }];
      if (adminIds.length > 0) {
        orClauses.push({ scope: 'org' });
        orClauses.push({
          scope: { $exists: false },
          guiderId: { $in: adminIds },
          assignedAgentIds: { $size: 0 },
        });
      }
      if (req.user.role === 'guider' && req.query.mine !== 'true') {
        orClauses.push({ guiderId: req.user._id });
        const teamAgents = await User.find({ role: 'agent', guiderId: req.user._id, isActive: true })
          .select('_id')
          .lean();
        guiderAllowedIds = new Set([req.user.id, ...teamAgents.map((a) => a._id.toString())]);
        if (teamAgents.length > 0) {
          orClauses.push({ assignedAgentIds: { $in: teamAgents.map((a) => a._id) } });
        }
      } else if (req.user.role === 'guider') {
        guiderAllowedIds = new Set([req.user.id]);
      } else if (req.user.role === 'agent' && req.user.guiderId) {
        orClauses.push({
          guiderId: req.user.guiderId,
          assignedAgentIds: { $size: 0 },
          scope: { $ne: 'org' },
        });
      }
      filter.$or = orClauses;
    } else if (req.query.guiderId !== undefined && req.query.guiderId !== '') {
      if (!isObjectIdString(req.query.guiderId)) {
        return res.status(400).json({ error: 'Invalid guiderId filter' });
      }
      filter.guiderId = req.query.guiderId.trim();
    }

    const rawGeofences = await Geofence.find(filter)
      .populate('guiderId', 'name email')
      .populate('assignedAgentIds', 'name email employeeCode role')
      .sort({ createdAt: -1 })
      .lean();

    const geofences = rawGeofences.map((f) =>
      scopeGeofenceForViewer(f, req.user.role, guiderAllowedIds)
    );

    return res.json({ geofences });
  } catch (err) {
    return next(err);
  }
});

// POST /api/geofences
router.post('/', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const { name, description, assignedAgentIds, color, geometry, guiderId } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Geofence name is required' });
    }
    if (description !== undefined && description !== null && typeof description !== 'string') {
      return res.status(400).json({ error: 'Description must be a string' });
    }

    const validGeometry = normalizePolygonGeometry(geometry);
    if (!validGeometry) {
      return res.status(400).json({ error: 'Valid, non-self-intersecting GeoJSON Polygon geometry is required' });
    }

    let ownerGuiderId = req.user._id;
    let ownerRole = req.user.role;
    if (req.user.role === 'admin' && guiderId) {
      if (typeof guiderId !== 'string' || !mongoose.Types.ObjectId.isValid(guiderId)) {
        return res.status(400).json({ error: 'Invalid guiderId' });
      }
      const owner = await User.findById(guiderId).select('role isActive').lean();
      if (!owner || !owner.isActive || !['admin', 'guider'].includes(owner.role)) {
        return res.status(400).json({ error: 'Geofence owner must be an active Admin or Guider' });
      }
      ownerGuiderId = owner._id;
      ownerRole = owner.role;
    }

    const agentCheck = await filterAuthorizedAgentIds(
      { _id: ownerGuiderId, role: ownerRole },
      assignedAgentIds
    );
    if (!agentCheck.valid) {
      return res.status(403).json({ error: agentCheck.error });
    }

    const scope =
      agentCheck.ids.length > 0 ? 'targeted' : ownerRole === 'admin' ? 'org' : 'team';

    const geofence = await Geofence.create({
      name: name.trim(),
      description: typeof description === 'string' ? description.trim() : '',
      guiderId: ownerGuiderId,
      scope,
      assignedAgentIds: agentCheck.ids,
      color: sanitizeHexColor(color),
      geometry: validGeometry,
      isActive: true,
    });

    await telemetryEngine.reloadGeofences();

    const populated = await Geofence.findById(geofence._id)
      .populate('guiderId', 'name email role')
      .populate('assignedAgentIds', 'name email employeeCode role')
      .lean();

    const io = req.app.get('io');
    await emitScopedGeofenceUpdate(io, 'created', populated, ownerRole, ownerGuiderId.toString());

    return res.status(201).json({ geofence: populated });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/geofences/:id
router.put('/:id', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) {
      return res.status(400).json({ error: 'Invalid geofence ID' });
    }
    const existing = await Geofence.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Geofence not found' });
    }
    if (req.user.role === 'guider' && existing.guiderId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Cannot edit geofences belonging to another guider' });
    }

    const prevTargetedMap = await resolveTargetedGuiderIds(existing.assignedAgentIds);
    const ownerDoc = await User.findById(existing.guiderId).select('role').lean();
    const ownerRole = ownerDoc?.role || 'guider';

    const { name, description, assignedAgentIds, color, geometry } = req.body || {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Geofence name cannot be empty' });
      }
      existing.name = name.trim();
    }
    if (description !== undefined && description !== null) {
      if (typeof description !== 'string') {
        return res.status(400).json({ error: 'Description must be a string' });
      }
      existing.description = description.trim();
    }
    if (Array.isArray(assignedAgentIds)) {
      const ownerForFilter =
        req.user.role === 'guider'
          ? req.user
          : { _id: existing.guiderId, role: ownerRole };
      const agentCheck = await filterAuthorizedAgentIds(ownerForFilter, assignedAgentIds);
      if (!agentCheck.valid) {
        return res.status(403).json({ error: agentCheck.error });
      }
      existing.assignedAgentIds = agentCheck.ids;
    }
    if (existing.assignedAgentIds.length > 0) {
      existing.scope = 'targeted';
    } else if (!existing.scope || existing.scope === 'targeted') {
      existing.scope = ownerRole === 'admin' ? 'org' : 'team';
    }
    if (color !== undefined && color !== null) existing.color = sanitizeHexColor(color, existing.color);
    if (geometry !== undefined) {
      const validGeometry = normalizePolygonGeometry(geometry);
      if (!validGeometry) {
        return res.status(400).json({ error: 'Invalid GeoJSON Polygon geometry' });
      }
      existing.geometry = validGeometry;
    }

    await existing.save();
    await telemetryEngine.reloadGeofences();

    const populated = await Geofence.findById(existing._id)
      .populate('guiderId', 'name email role')
      .populate('assignedAgentIds', 'name email employeeCode role')
      .lean();

    const io = req.app.get('io');
    await emitScopedGeofenceUpdate(
      io,
      'updated',
      populated,
      ownerRole,
      existing.guiderId.toString(),
      new Set(prevTargetedMap.keys())
    );

    return res.json({ geofence: populated });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/geofences/:id
router.delete('/:id', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) {
      return res.status(400).json({ error: 'Invalid geofence ID' });
    }
    const existing = await Geofence.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Geofence not found' });
    }
    if (req.user.role === 'guider' && existing.guiderId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Cannot delete geofences belonging to another guider' });
    }

    const ownerDoc = await User.findById(existing.guiderId).select('role').lean();
    await Geofence.findByIdAndDelete(req.params.id);
    await telemetryEngine.reloadGeofences();

    const io = req.app.get('io');
    if (io) {
      const eventPayload = { action: 'deleted', geofenceId: req.params.id };
      io.to('admins').emit('guider:geofence_updated', eventPayload);
      const isOrgWide =
        existing.scope === 'org' ||
        (!existing.scope && ownerDoc?.role === 'admin' && existing.assignedAgentIds.length === 0);
      if (isOrgWide) {
        io.to('all_guiders').emit('guider:geofence_updated', eventPayload);
      } else {
        io.to(`guider_${existing.guiderId.toString()}`).emit('guider:geofence_updated', eventPayload);
        const targeted = await resolveTargetedGuiderIds(existing.assignedAgentIds);
        for (const gId of targeted.keys()) {
          if (gId !== existing.guiderId.toString()) {
            io.to(`guider_${gId}`).emit('guider:geofence_updated', eventPayload);
          }
        }
      }
    }

    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
