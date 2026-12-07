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
    const areaMod = require('@turf/area');
    const kinksMod = require('@turf/kinks');
    turfValidators = {
      area: areaMod.area || areaMod.default,
      kinks: kinksMod.kinks || kinksMod.default,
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

async function filterAuthorizedAgentIds(reqUser, assignedAgentIds) {
  if (!Array.isArray(assignedAgentIds) || assignedAgentIds.length === 0) {
    return { valid: true, ids: [] };
  }
  const uniqueIds = Array.from(new Set(assignedAgentIds.map((id) => String(id).trim()).filter(Boolean)));
  if (reqUser.role === 'admin') {
    const validUsers = await User.find({
      _id: { $in: uniqueIds },
      role: { $in: ['agent', 'guider'] },
      isActive: true,
    })
      .select('_id')
      .lean();
    return { valid: true, ids: validUsers.map((u) => u._id) };
  }
  const teamAgents = await User.find({
    _id: { $in: uniqueIds },
    role: 'agent',
    guiderId: reqUser._id,
  })
    .select('_id')
    .lean();

  if (teamAgents.length !== uniqueIds.length) {
    return { valid: false, error: 'Cannot assign agents outside your team to a geofence' };
  }
  return { valid: true, ids: teamAgents.map((a) => a._id) };
}

// GET /api/geofences
router.get('/', authenticate, authorize('admin', 'guider', 'agent'), async (req, res, next) => {
  try {
    const filter = { isActive: true };
    if (req.user.role === 'guider' || req.user.role === 'agent') {
      const adminDocs = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
      const adminIds = adminDocs.map((a) => a._id);
      const orClauses = [{ assignedAgentIds: req.user._id }];
      if (adminIds.length > 0) {
        orClauses.push({ guiderId: { $in: adminIds }, assignedAgentIds: { $size: 0 } });
      }
      if (req.user.role === 'guider' && req.query.mine !== 'true') {
        orClauses.push({ guiderId: req.user._id });
        const teamAgents = await User.find({ role: 'agent', guiderId: req.user._id, isActive: true })
          .select('_id')
          .lean();
        if (teamAgents.length > 0) {
          orClauses.push({ assignedAgentIds: { $in: teamAgents.map((a) => a._id) } });
        }
      } else if (req.user.role === 'agent' && req.user.guiderId) {
        orClauses.push({ guiderId: req.user.guiderId, assignedAgentIds: { $size: 0 } });
      }
      filter.$or = orClauses;
    } else if (
      typeof req.query.guiderId === 'string' &&
      mongoose.Types.ObjectId.isValid(req.query.guiderId)
    ) {
      filter.guiderId = req.query.guiderId;
    }

    const geofences = await Geofence.find(filter)
      .populate('guiderId', 'name email')
      .populate('assignedAgentIds', 'name email employeeCode role')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ geofences });
  } catch (err) {
    return next(err);
  }
});

// POST /api/geofences
router.post('/', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const { name, description, assignedAgentIds, color, geometry, guiderId } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Geofence name is required' });
    }

    const validGeometry = normalizePolygonGeometry(geometry);
    if (!validGeometry) {
      return res.status(400).json({ error: 'Valid, non-self-intersecting GeoJSON Polygon geometry is required' });
    }

    const agentCheck = await filterAuthorizedAgentIds(req.user, assignedAgentIds);
    if (!agentCheck.valid) {
      return res.status(403).json({ error: agentCheck.error });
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

    const geofence = await Geofence.create({
      name: String(name).trim(),
      description: description ? String(description).trim() : '',
      guiderId: ownerGuiderId,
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
    if (io) {
      const eventPayload = { action: 'created', geofence: populated };
      io.to('admins').emit('guider:geofence_updated', eventPayload);
      if (ownerRole === 'admin') {
        io.to('all_guiders').emit('guider:geofence_updated', eventPayload);
      } else {
        io.to(`guider_${ownerGuiderId.toString()}`).emit('guider:geofence_updated', eventPayload);
      }
    }

    return res.status(201).json({ geofence: populated });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/geofences/:id
router.put('/:id', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const existing = await Geofence.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Geofence not found' });
    }
    if (req.user.role === 'guider' && existing.guiderId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'Cannot edit geofences belonging to another guider' });
    }

    const { name, description, assignedAgentIds, color, geometry } = req.body || {};
    if (name !== undefined && name !== null && String(name).trim()) {
      existing.name = String(name).trim();
    }
    if (description !== undefined && description !== null) {
      existing.description = String(description).trim();
    }
    if (Array.isArray(assignedAgentIds)) {
      const agentCheck = await filterAuthorizedAgentIds(req.user, assignedAgentIds);
      if (!agentCheck.valid) {
        return res.status(403).json({ error: agentCheck.error });
      }
      existing.assignedAgentIds = agentCheck.ids;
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
    if (io) {
      const eventPayload = { action: 'updated', geofence: populated };
      io.to('admins').emit('guider:geofence_updated', eventPayload);
      if (populated?.guiderId?.role === 'admin') {
        io.to('all_guiders').emit('guider:geofence_updated', eventPayload);
      } else {
        io.to(`guider_${existing.guiderId.toString()}`).emit('guider:geofence_updated', eventPayload);
      }
    }

    return res.json({ geofence: populated });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/geofences/:id
router.delete('/:id', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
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
      if (ownerDoc?.role === 'admin') {
        io.to('all_guiders').emit('guider:geofence_updated', eventPayload);
      } else {
        io.to(`guider_${existing.guiderId.toString()}`).emit('guider:geofence_updated', eventPayload);
      }
    }

    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
