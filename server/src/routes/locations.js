const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const LocationLog = require('../models/LocationLog');
const DailySummary = require('../models/DailySummary');
const DispatchedPin = require('../models/DispatchedPin');
const { authenticate, authorize } = require('../middleware/auth');
const { telemetryEngine } = require('../services/telemetryEngine');
const { isUserOnline, getUserOnlineLastSeen } = require('../sockets/socketHandler');
const { getISTDateString, isValidCalendarDateString } = require('../utils/istDate');

const router = express.Router();

// POST /api/locations/batch
router.post('/batch', authenticate, authorize('agent', 'guider'), async (req, res, next) => {
  try {
    const points = Array.isArray(req.body?.points)
      ? req.body.points
      : Array.isArray(req.body)
        ? req.body
        : [];

    if (points.length === 0) {
      return res.status(400).json({ error: 'points array is required and cannot be empty' });
    }

    if (points.length > 500) {
      return res.status(400).json({ error: 'Maximum 500 points per batch request' });
    }

    const io = req.app.get('io');
    const result = await telemetryEngine.ingestBatch({
      agent: req.user,
      points,
      io,
    });

    return res.json({
      success: true,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/locations/live
router.get('/live', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const liveList = telemetryEngine.getLiveAgentsForUser(req.user);
    const liveMap = new Map(liveList.map((a) => [a.agentId, a]));

    // Include team members who haven't punched in today so admins/guiders see full roster
    // Admins can track both Agents and Guiders; Guiders see only their assigned Agents
    const agentFilter = { isActive: true };
    if (req.user.role === 'guider') {
      agentFilter.role = 'agent';
      agentFilter.guiderId = req.user._id;
    } else {
      if (typeof req.query.role === 'string' && ['agent', 'guider'].includes(req.query.role)) {
        agentFilter.role = req.query.role;
      } else {
        agentFilter.role = { $in: ['agent', 'guider'] };
      }
      if (req.query.guiderId !== undefined && req.query.guiderId !== '') {
        if (
          typeof req.query.guiderId !== 'string' ||
          !mongoose.Types.ObjectId.isValid(req.query.guiderId)
        ) {
          return res.status(400).json({ error: 'Invalid guiderId filter' });
        }
        agentFilter.guiderId = req.query.guiderId;
      }
    }

    const teamAgents = await User.find(agentFilter)
      .select('name email phone employeeCode avatarUrl guiderId role')
      .sort({ name: 1 })
      .lean();

    const todayIST = getISTDateString();
    const summaries = await DailySummary.find({
      date: todayIST,
      agentId: { $in: teamAgents.map((a) => a._id) },
    }).lean();
    const summaryByAgent = new Map(summaries.map((s) => [s.agentId.toString(), s]));

    const combined = teamAgents.map((agent) => {
      const id = agent._id.toString();
      const socketOnline = isUserOnline(id);
      if (liveMap.has(id)) {
        return {
          ...liveMap.get(id),
          online: socketOnline,
          avatarUrl: agent.avatarUrl || liveMap.get(id).avatarUrl || '',
          role: agent.role || liveMap.get(id).role || 'agent',
        };
      }
      const s = summaryByAgent.get(id);
      const isWebOnlineGuider = agent.role === 'guider' && socketOnline;
      const derivedStatus = isWebOnlineGuider
        ? 'online'
        : s?.punchOut?.time
          ? 'punched_out'
          : 'offline';
      const derivedLastSeen =
        (isWebOnlineGuider ? getUserOnlineLastSeen(id) : null) ||
        s?.punchOut?.time ||
        (s?.lastValidPoint?.timestamp ? new Date(s.lastValidPoint.timestamp).toISOString() : null) ||
        getUserOnlineLastSeen(id);

      return {
        agentId: id,
        role: agent.role || 'agent',
        name: agent.name,
        email: agent.email,
        phone: agent.phone || '',
        employeeCode: agent.employeeCode || '',
        avatarUrl: agent.avatarUrl || '',
        guiderId: agent.guiderId ? agent.guiderId.toString() : null,
        date: todayIST,
        lat: s?.punchOut?.lat ?? s?.lastValidPoint?.lat ?? null,
        lng: s?.punchOut?.lng ?? s?.lastValidPoint?.lng ?? null,
        accuracy: s?.lastValidPoint?.accuracy ?? null,
        speedKmh: 0,
        heading: null,
        battery: s?.lastBattery ?? null,
        liveDistanceMeters: s?.liveDistanceMeters || 0,
        liveDistanceKm: Number(((s?.liveDistanceMeters || 0) / 1000).toFixed(2)),
        roadSnappedKm: s?.roadSnappedKm ?? null,
        visitsCompleted: s?.visitsCompleted || 0,
        punchInTime: s?.punchIn?.time || null,
        punchOutTime: s?.punchOut?.time || null,
        lastSeen: derivedLastSeen,
        status: derivedStatus,
        online: socketOnline,
        geofenceBreaches: s?.geofenceBreaches || 0,
        breachedGeofenceIds: [],
        punchedIn: false,
      };
    });

    const responseBody = {
      date: todayIST,
      agents: combined,
    };
    if (req.user.role === 'admin') {
      responseBody.stats = telemetryEngine.getStats();
    }
    return res.json(responseBody);
  } catch (err) {
    return next(err);
  }
});

// GET /api/locations/playback/:agentId?date=YYYY-MM-DD
router.get(
  '/playback/:agentId',
  authenticate,
  authorize('admin', 'guider'),
  async (req, res, next) => {
    try {
      const { agentId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(agentId)) {
        return res.status(400).json({ error: 'Invalid agentId' });
      }
      if (req.query.date !== undefined && req.query.date !== '') {
        if (typeof req.query.date !== 'string' || !isValidCalendarDateString(req.query.date)) {
          return res.status(400).json({ error: 'Invalid date parameter; expected YYYY-MM-DD' });
        }
      }
      const date = isValidCalendarDateString(req.query.date)
        ? req.query.date
        : getISTDateString();

      const agent = await User.findById(agentId)
        .select('name email phone employeeCode guiderId role')
        .lean();
      if (!agent) {
        return res.status(404).json({ error: 'Agent not found' });
      }
      if (
        req.user.role === 'guider' &&
        agent._id.toString() !== req.user.id &&
        (!agent.guiderId || agent.guiderId.toString() !== req.user.id)
      ) {
        return res.status(403).json({ error: 'Agent does not belong to your team' });
      }

      const canonicalAgentId = agent._id.toString();
      // Flush buffered points for this agent so playback reflects real-time trail
      await telemetryEngine.flushAgentLocations(canonicalAgentId);

      const [points, summary, pins] = await Promise.all([
        LocationLog.find({ agentId, date })
          .select('lat lng accuracy speed heading battery recordedAt')
          .sort({ recordedAt: 1 })
          .limit(10000)
          .lean(),
        DailySummary.findOne({ agentId, date }).lean(),
        DispatchedPin.find({ agentId, date })
          .select(
            'title address lat lng status dispatchedAt arrivedAt completedAt leadName outcome photoUrl'
          )
          .sort({ createdAt: 1 })
          .lean(),
      ]);

      return res.json({
        date,
        agent: {
          id: agent._id.toString(),
          role: agent.role || 'agent',
          name: agent.name,
          phone: agent.phone || '',
          employeeCode: agent.employeeCode || '',
        },
        summary,
        points,
        pins,
      });
    } catch (err) {
      return next(err);
    }
  }
);

module.exports = router;
