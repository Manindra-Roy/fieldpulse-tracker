const express = require('express');
const mongoose = require('mongoose');
const DailySummary = require('../models/DailySummary');
const LocationLog = require('../models/LocationLog');
const DispatchedPin = require('../models/DispatchedPin');
const { authenticate, authorize } = require('../middleware/auth');
const { getISTDateString, getYesterdayISTDateString, isValidCalendarDateString } = require('../utils/istDate');
const { isValidLatLng } = require('../utils/geo');
const { telemetryEngine } = require('../services/telemetryEngine');
const { computeRoadSnappedKm } = require('../services/osrmService');

const router = express.Router();
const attendanceInFlight = new Set();

function parseOptionalNonNegativeNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function findActiveShiftSummary(agentId, todayIST) {
  const todaySummary = await DailySummary.findOne({ agentId, date: todayIST });
  if (todaySummary) {
    return { summary: todaySummary, shiftDate: todayIST };
  }
  const yesterdayIST = getYesterdayISTDateString();
  const overnight = await DailySummary.findOne({
    agentId,
    date: yesterdayIST,
    'punchIn.time': { $ne: null },
    'punchOut.time': null,
  });
  if (overnight) {
    return { summary: overnight, shiftDate: yesterdayIST };
  }
  return { summary: null, shiftDate: todayIST };
}

// POST /api/attendance/punch-in
router.post('/punch-in', authenticate, authorize('agent', 'guider'), async (req, res, next) => {
  const lockKey = req.user.id;
  if (attendanceInFlight.has(lockKey)) {
    return res.status(409).json({ error: 'Another attendance action is already being processed. Please wait.' });
  }
  attendanceInFlight.add(lockKey);

  try {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const accuracy = parseOptionalNonNegativeNumber(req.body?.accuracy);
    const battery = parseOptionalNonNegativeNumber(req.body?.battery);
    const address = req.body?.address ? String(req.body.address).trim() : '';

    if (!isValidLatLng(lat, lng)) {
      return res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required for Punch-In' });
    }

    const todayIST = getISTDateString();
    const now = new Date();
    const nowMs = now.getTime();

    let { summary } = await findActiveShiftSummary(req.user._id, todayIST);

    if (summary && summary.punchIn?.time && !summary.punchOut?.time) {
      // Already punched in — return existing live RAM state without clobbering unflushed telemetry
      const existingRam = telemetryEngine.activeAgents.get(req.user.id);
      const agentState =
        existingRam && existingRam.date === summary.date
          ? telemetryEngine.serializeAgentState(existingRam)
          : telemetryEngine.registerPunchIn(req.user, summary);
      return res.json({
        alreadyPunchedIn: true,
        summary,
        agentState,
      });
    }

    if (summary && summary.punchOut?.time) {
      return res.status(409).json({
        error: 'Shift already completed for today (IST). Contact your Guider if a re-open is required.',
      });
    }

    const isAccuratePunchIn = accuracy !== null && accuracy <= 35;

    try {
      summary = await DailySummary.findOneAndUpdate(
        { agentId: req.user._id, date: todayIST },
        {
          $setOnInsert: {
            agentId: req.user._id,
            guiderId: req.user.guiderId || null,
            date: todayIST,
            liveDistanceMeters: 0,
            visitsCompleted: 0,
          },
          $set: {
            punchIn: { time: now, lat, lng, accuracy, address },
            lastValidPoint: isAccuratePunchIn
              ? { lat, lng, timestamp: nowMs, accuracy }
              : { lat: null, lng: null, timestamp: nowMs, accuracy: null },
            lastBattery: battery !== null ? Math.max(0, Math.min(100, Math.round(battery))) : null,
          },
        },
        { upsert: true, new: true }
      );
    } catch (upsertErr) {
      if (upsertErr.code === 11000) {
        const existing = await DailySummary.findOne({ agentId: req.user._id, date: todayIST });
        if (existing && existing.punchIn?.time && !existing.punchOut?.time) {
          const agentState = telemetryEngine.registerPunchIn(req.user, existing);
          return res.json({ alreadyPunchedIn: true, summary: existing, agentState });
        }
      }
      throw upsertErr;
    }

    // Record initial LocationLog point (omit null fields to minimize Atlas storage)
    const punchInLog = {
      agentId: req.user._id,
      date: todayIST,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      speed: 0,
      recordedAt: now,
    };
    if (accuracy !== null) punchInLog.accuracy = Number(accuracy.toFixed(1));
    if (battery !== null) punchInLog.battery = Math.max(0, Math.min(100, Math.round(battery)));
    await LocationLog.create(punchInLog);

    const agentState = telemetryEngine.registerPunchIn(req.user, summary);
    const io = req.app.get('io');
    if (io) {
      if (req.user.guiderId) {
        io.to(`guider_${req.user.guiderId}`).emit('guider:agent_punched_in', agentState);
        io.to(`guider_${req.user.guiderId}`).emit('guider:agent_moved', agentState);
      }
      io.to('admins').emit('guider:agent_punched_in', agentState);
      io.to('admins').emit('guider:agent_moved', agentState);
    }

    return res.status(201).json({
      summary,
      agentState,
    });
  } catch (err) {
    return next(err);
  } finally {
    attendanceInFlight.delete(lockKey);
  }
});

// POST /api/attendance/punch-out
router.post('/punch-out', authenticate, authorize('agent', 'guider'), async (req, res, next) => {
  const lockKey = req.user.id;
  if (attendanceInFlight.has(lockKey)) {
    return res.status(409).json({ error: 'Another attendance action is already being processed. Please wait.' });
  }
  attendanceInFlight.add(lockKey);
  let lockedInRam = false;

  try {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const accuracy = parseOptionalNonNegativeNumber(req.body?.accuracy);
    const battery = parseOptionalNonNegativeNumber(req.body?.battery);
    const address = req.body?.address ? String(req.body.address).trim() : '';

    if (!isValidLatLng(lat, lng)) {
      return res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required for Punch-Out' });
    }

    const todayIST = getISTDateString();
    let shiftDate = todayIST;
    let summary = await DailySummary.findOne({ agentId: req.user._id, date: todayIST });

    // Support closing an unclosed overnight shift that began yesterday IST
    if (!summary || !summary.punchIn?.time) {
      const yesterdayIST = getISTDateString(Date.now() - 24 * 60 * 60 * 1000);
      const overnight = await DailySummary.findOne({
        agentId: req.user._id,
        date: yesterdayIST,
        'punchIn.time': { $ne: null },
        'punchOut.time': null,
      });
      if (overnight) {
        summary = overnight;
        shiftDate = yesterdayIST;
      }
    }

    if (!summary || !summary.punchIn?.time) {
      return res.status(400).json({ error: 'No active Punch-In found for today (IST)' });
    }
    if (summary.punchOut?.time) {
      return res.json({ alreadyPunchedOut: true, summary });
    }

    const now = new Date();

    // Freeze RAM intake before flushing/OSRM so late GPS batches cannot re-hydrate or mutate distance
    const ramState = telemetryEngine.beginPunchOut(req.user.id);
    lockedInRam = true;

    // Flush any pending buffered GPS points for this agent before OSRM road-snapping
    await telemetryEngine.flushAgentLocations(req.user.id);

    // Record final punch-out GPS point (omit null fields to minimize Atlas storage)
    const punchOutLog = {
      agentId: req.user._id,
      date: shiftDate,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      speed: 0,
      recordedAt: now,
    };
    if (accuracy !== null) punchOutLog.accuracy = Number(accuracy.toFixed(1));
    if (battery !== null) punchOutLog.battery = Math.max(0, Math.min(100, Math.round(battery)));
    await LocationLog.create(punchOutLog);

    const liveDistanceMeters = Math.max(
      summary.liveDistanceMeters || 0,
      Math.round(ramState?.liveDistanceMeters || 0)
    );

    // Fetch shift coordinates for OSRM road-snapped mileage
    const shiftPoints = await LocationLog.find({
      agentId: req.user._id,
      date: { $in: shiftDate === todayIST ? [todayIST] : [shiftDate, todayIST] },
      recordedAt: { $gte: summary.punchIn.time },
    })
      .select('lat lng accuracy recordedAt')
      .sort({ recordedAt: 1 })
      .limit(10000)
      .lean();

    const osrmResult = await computeRoadSnappedKm(shiftPoints, liveDistanceMeters);

    summary.punchOut = { time: now, lat, lng, accuracy, address };
    summary.liveDistanceMeters = liveDistanceMeters;
    summary.roadSnappedKm = osrmResult.roadSnappedKm;
    summary.mileageSource = osrmResult.mileageSource;
    if (battery !== null) {
      summary.lastBattery = Math.max(0, Math.min(100, Math.round(battery)));
    }
    if (ramState?.lastValidPoint?.timestamp) {
      summary.lastValidPoint = ramState.lastValidPoint;
    }
    if (ramState?.geofenceBreaches) {
      summary.geofenceBreaches = ramState.geofenceBreaches;
    }

    await summary.save();

    // Unregister from RAM only AFTER MongoDB persistence succeeds
    telemetryEngine.unregisterPunchOut(req.user.id, shiftDate);
    lockedInRam = false;

    const io = req.app.get('io');
    if (io) {
      const payload = {
        agentId: req.user.id,
        role: req.user.role || 'agent',
        name: req.user.name,
        guiderId: req.user.guiderId,
        date: shiftDate,
        punchOutTime: now.toISOString(),
        liveDistanceMeters,
        roadSnappedKm: osrmResult.roadSnappedKm,
        mileageSource: osrmResult.mileageSource,
        visitsCompleted: summary.visitsCompleted,
      };
      if (req.user.guiderId) {
        io.to(`guider_${req.user.guiderId}`).emit('guider:agent_punched_out', payload);
      }
      io.to('admins').emit('guider:agent_punched_out', payload);
    }

    return res.json({
      summary,
      osrm: osrmResult,
    });
  } catch (err) {
    if (lockedInRam) {
      telemetryEngine.cancelPunchOut(req.user.id);
    }
    return next(err);
  } finally {
    attendanceInFlight.delete(lockKey);
  }
});

// GET /api/attendance/today (also recognizes an unclosed overnight shift from yesterday IST)
router.get('/today', authenticate, async (req, res, next) => {
  try {
    const todayIST = getISTDateString();
    const yesterdayIST = getYesterdayISTDateString();
    const [todaySummary, overnightSummary, pinStats] = await Promise.all([
      DailySummary.findOne({ agentId: req.user._id, date: todayIST }).lean(),
      DailySummary.findOne({
        agentId: req.user._id,
        date: yesterdayIST,
        'punchIn.time': { $ne: null },
        'punchOut.time': null,
      }).lean(),
      DispatchedPin.aggregate([
        { $match: { agentId: req.user._id, date: todayIST } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);
    const summary = todaySummary || overnightSummary || null;

    const ramState = telemetryEngine.activeAgents.get(req.user.id);
    const liveDistanceMeters = Math.max(
      summary?.liveDistanceMeters || 0,
      Math.round(ramState?.liveDistanceMeters || 0)
    );

    const counts = { assigned: 0, arrived: 0, completed: 0, cancelled: 0 };
    for (const row of pinStats) {
      if (row._id in counts) counts[row._id] = row.count;
    }

    return res.json({
      date: todayIST,
      punchedIn: Boolean(summary?.punchIn?.time && !summary?.punchOut?.time),
      completedShift: Boolean(summary?.punchOut?.time),
      summary: summary ? { ...summary, liveDistanceMeters } : null,
      pinCounts: counts,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/attendance/summaries
router.get('/summaries', authenticate, async (req, res, next) => {
  try {
    const todayIST = getISTDateString();
    const yesterdayIST = getYesterdayISTDateString();
    if (req.query.date !== undefined && req.query.date !== '') {
      if (typeof req.query.date !== 'string' || !isValidCalendarDateString(req.query.date)) {
        return res.status(400).json({ error: 'Invalid date parameter; expected YYYY-MM-DD' });
      }
    }
    const date = isValidCalendarDateString(req.query.date) ? req.query.date : todayIST;
    const filter = { date };

    if (req.user.role === 'guider') {
      filter.guiderId = req.user._id;
    } else if (req.user.role === 'agent') {
      filter.agentId = req.user._id;
    } else if (req.query.guiderId !== undefined && req.query.guiderId !== '') {
      if (typeof req.query.guiderId !== 'string' || !mongoose.Types.ObjectId.isValid(req.query.guiderId)) {
        return res.status(400).json({ error: 'Invalid guiderId filter' });
      }
      filter.guiderId = req.query.guiderId;
    }

    const summaries = await DailySummary.find(filter)
      .populate('agentId', 'name email phone employeeCode role')
      .populate('guiderId', 'name email')
      .sort({ 'punchIn.time': -1 })
      .lean();

    // Merge live RAM telemetry for active shifts (today or active overnight shift from yesterday)
    const merged = summaries.map((s) => {
      if ((date !== todayIST && date !== yesterdayIST) || s.punchOut?.time) return s;
      const agId = s.agentId?._id ? s.agentId._id.toString() : String(s.agentId);
      const ram = telemetryEngine.activeAgents.get(agId);
      if (!ram || ram.date !== date) return s;
      return {
        ...s,
        liveDistanceMeters: Math.max(s.liveDistanceMeters || 0, Math.round(ram.liveDistanceMeters || 0)),
        lastBattery: ram.battery ?? s.lastBattery,
        geofenceBreaches: Math.max(s.geofenceBreaches || 0, ram.geofenceBreaches || 0),
        visitsCompleted: Math.max(s.visitsCompleted || 0, ram.visitsCompleted || 0),
      };
    });

    return res.json({ date, summaries: merged });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
