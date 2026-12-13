const express = require('express');
const mongoose = require('mongoose');
const DispatchedPin = require('../models/DispatchedPin');
const DailySummary = require('../models/DailySummary');
const User = require('../models/User');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadPhoto, verifyImageBuffer } = require('../middleware/upload');
const { uploadCheckInPhoto, destroyCloudinaryAssetByUrl } = require('../config/cloudinary');
const { sendPushToUser } = require('../services/fcmService');
const { telemetryEngine } = require('../services/telemetryEngine');
const { getAppSettings } = require('../services/appSettings');
const { getISTDateString, getYesterdayISTDateString } = require('../utils/istDate');
const { haversineMeters, isValidLatLng } = require('../utils/geo');

const router = express.Router();
const MAX_CHECKIN_DISTANCE_METERS = 100;
const isObjectIdString = (val) => typeof val === 'string' && /^[0-9a-fA-F]{24}$/.test(val);

function pushInBackground(promiseFactory) {
  Promise.resolve()
    .then(promiseFactory)
    .catch((err) => console.warn('[FCM] Background pin push error:', err?.message || err));
}

async function incrementActiveShiftVisits(agentId) {
  const todayIST = getISTDateString();
  const yesterdayIST = getYesterdayISTDateString();
  const updatedToday = await DailySummary.findOneAndUpdate(
    { agentId, date: todayIST, 'punchIn.time': { $ne: null }, 'punchOut.time': null },
    { $inc: { visitsCompleted: 1 } }
  );
  if (!updatedToday) {
    await DailySummary.findOneAndUpdate(
      { agentId, date: yesterdayIST, 'punchIn.time': { $ne: null }, 'punchOut.time': null },
      { $inc: { visitsCompleted: 1 } }
    );
  }
}

async function preValidateCheckInPin(req, res, next) {
  try {
    if (!isObjectIdString(req.params.id)) {
      return res.status(400).json({ error: 'Invalid pin ID' });
    }
    const pin = await DispatchedPin.findById(req.params.id);
    if (!pin) {
      return res.status(404).json({ error: 'Dispatched pin not found' });
    }
    if (req.user.role === 'agent' && pin.agentId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'This pin is not assigned to you' });
    }
    if (req.user.role === 'guider' && pin.agentId.toString() !== req.user.id) {
      if (pin.guiderId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Cannot check in pins from another team' });
      }
      const targetAgent = await User.findById(pin.agentId).select('guiderId').lean();
      if (!targetAgent?.guiderId || targetAgent.guiderId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Agent is no longer assigned to your team' });
      }
    }
    if (pin.status !== 'assigned') {
      return res.status(400).json({ error: `Cannot check in while pin status is '${pin.status}'` });
    }
    req.checkInPin = pin;
    return next();
  } catch (err) {
    return next(err);
  }
}

// GET /api/pins
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { status, date, agentId, mine } = req.query;
    const filter = {};

    if (agentId !== undefined && agentId !== '' && (typeof agentId !== 'string' || !mongoose.Types.ObjectId.isValid(agentId))) {
      return res.status(400).json({ error: 'Invalid agentId filter' });
    }
    if (
      req.query.guiderId !== undefined &&
      req.query.guiderId !== '' &&
      (typeof req.query.guiderId !== 'string' || !mongoose.Types.ObjectId.isValid(req.query.guiderId))
    ) {
      return res.status(400).json({ error: 'Invalid guiderId filter' });
    }

    const validAgentId =
      typeof agentId === 'string' && mongoose.Types.ObjectId.isValid(agentId) ? agentId : null;
    const validGuiderId =
      typeof req.query.guiderId === 'string' && mongoose.Types.ObjectId.isValid(req.query.guiderId)
        ? req.query.guiderId
        : null;

    if (req.user.role === 'agent') {
      filter.agentId = req.user._id;
    } else if (req.user.role === 'guider') {
      if (mine === 'true') {
        filter.agentId = req.user._id;
      } else if (validAgentId) {
        if (validAgentId === req.user.id) {
          filter.agentId = req.user._id;
        } else {
          filter.guiderId = req.user._id;
          filter.agentId = validAgentId;
        }
      } else {
        filter.$or = [{ guiderId: req.user._id }, { agentId: req.user._id }];
      }
    } else {
      if (validAgentId) filter.agentId = validAgentId;
      if (validGuiderId) filter.guiderId = validGuiderId;
    }

    if (typeof status === 'string' && status.trim()) {
      const allowedStatuses = new Set(['assigned', 'arrived', 'completed', 'cancelled']);
      const parsed = status
        .split(',')
        .map((s) => s.trim())
        .filter((s) => allowedStatuses.has(s));
      if (parsed.length > 0) {
        filter.status = { $in: parsed };
      }
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      filter.date = date;
    }

    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
    const pins = await DispatchedPin.find(filter)
      .populate('agentId', 'name phone employeeCode role')
      .populate('guiderId', 'name phone')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    return res.json({ pins });
  } catch (err) {
    return next(err);
  }
});

// POST /api/pins (Guider or Admin dispatches a pin to an agent)
router.post('/', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const { agentId, title, address, notes, priority, lat, lng } = req.body || {};
    const numLat = Number(lat);
    const numLng = Number(lng);

    if (
      typeof agentId !== 'string' ||
      !mongoose.Types.ObjectId.isValid(agentId) ||
      typeof title !== 'string' ||
      !title.trim() ||
      !isValidLatLng(numLat, numLng)
    ) {
      return res.status(400).json({ error: 'Valid agentId, title, and lat/lng are required' });
    }

    const agent = await User.findById(agentId).lean();
    if (!agent || agent.role !== 'agent' || !agent.isActive) {
      return res.status(404).json({ error: 'Target field agent not found or inactive' });
    }

    if (
      req.user.role === 'guider' &&
      (!agent.guiderId || agent.guiderId.toString() !== req.user.id)
    ) {
      return res.status(403).json({ error: 'Cannot dispatch pins to an agent outside your team' });
    }

    const todayIST = getISTDateString();
    const guiderId = agent.guiderId || req.user._id;

    const pin = await DispatchedPin.create({
      agentId: agent._id,
      guiderId,
      date: todayIST,
      title: title.trim(),
      address: typeof address === 'string' ? address.trim() : '',
      notes: typeof notes === 'string' ? notes.trim() : '',
      priority: ['low', 'normal', 'high', 'urgent'].includes(priority) ? priority : 'normal',
      lat: numLat,
      lng: numLng,
      status: 'assigned',
      dispatchedAt: new Date(),
    });

    const populatedPin = await DispatchedPin.findById(pin._id)
      .populate('agentId', 'name phone employeeCode role')
      .populate('guiderId', 'name phone')
      .lean();

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${agent._id.toString()}`).emit('agent:pin_dispatched', populatedPin);
      io.to(`guider_${guiderId.toString()}`).emit('guider:pin_updated', populatedPin);
      io.to('admins').emit('guider:pin_updated', populatedPin);
    }

    // Send high-priority FCM push alert asynchronously so slow FCM never stalls HTTP dispatch
    pushInBackground(() =>
      sendPushToUser(agent._id, {
        title: `New Field Pin: ${populatedPin.title}`.slice(0, 100),
        body: (populatedPin.address || populatedPin.notes || 'Tap to navigate and check in on arrival.').slice(0, 140),
        data: {
          type: 'PIN_DISPATCHED',
          pinId: populatedPin._id.toString(),
          lat: populatedPin.lat,
          lng: populatedPin.lng,
          title: populatedPin.title,
        },
      })
    );

    return res.status(201).json({
      pin: populatedPin,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/pins/:id/check-in (100m geo-verified Check-In with mandatory live camera photo)
router.post(
  '/:id/check-in',
  authenticate,
  preValidateCheckInPin,
  uploadPhoto.single('photo'),
  async (req, res, next) => {
    let uploadedPhotoUrl = null;
    try {
      const pin = req.checkInPin;

      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      const rawAcc =
        req.body?.accuracy !== undefined && req.body?.accuracy !== null && req.body?.accuracy !== ''
          ? Number(req.body.accuracy)
          : NaN;
      const accuracy = Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;

      if (!isValidLatLng(lat, lng)) {
        return res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required' });
      }

      const distanceMeters = Math.round(haversineMeters(lat, lng, pin.lat, pin.lng));
      if (!Number.isFinite(distanceMeters) || distanceMeters > MAX_CHECKIN_DISTANCE_METERS) {
        return res.status(400).json({
          error: `Check-in blocked: you are ${distanceMeters}m away from the pin (must be within ${MAX_CHECKIN_DISTANCE_METERS}m).`,
          distanceMeters,
          maxDistanceMeters: MAX_CHECKIN_DISTANCE_METERS,
        });
      }

      let photoUrl = pin.photoUrl;
      if (req.file && req.file.buffer && req.file.buffer.length > 0) {
        const imgCheck = verifyImageBuffer(req.file.buffer);
        if (!imgCheck.ok) {
          return res.status(400).json({ error: 'Invalid check-in photo. Upload a valid JPEG, PNG, or WebP image.' });
        }
        const uploaded = await uploadCheckInPhoto(req.file.buffer, imgCheck.mime);
        photoUrl = uploaded.url;
        uploadedPhotoUrl = uploaded.url;
      } else if (req.body?.photoBase64) {
        const cleanBase64 = String(req.body.photoBase64).replace(/^data:image\/\w+;base64,/, '').trim();
        const buf = Buffer.from(cleanBase64, 'base64');
        if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
          return res.status(400).json({ error: 'Invalid or oversized check-in photo' });
        }
        const imgCheck = verifyImageBuffer(buf);
        if (!imgCheck.ok) {
          return res.status(400).json({ error: 'Invalid check-in photo format' });
        }
        const uploaded = await uploadCheckInPhoto(buf, imgCheck.mime);
        photoUrl = uploaded.url;
        uploadedPhotoUrl = uploaded.url;
      } else {
        return res.status(400).json({ error: 'Live camera check-in photo is required' });
      }

      const { requireVisitOutcomeForm } = await getAppSettings();
      const autoCompleteVisit = !requireVisitOutcomeForm;
      const now = new Date();
      const checkInLoc = { lat, lng, accuracy, distanceMeters };

      const updateSet = autoCompleteVisit
        ? {
            status: 'completed',
            arrivedAt: now,
            completedAt: now,
            photoUrl,
            checkInLocation: checkInLoc,
            checkOutLocation: checkInLoc,
            outcome: 'Verified',
          }
        : {
            status: 'arrived',
            arrivedAt: now,
            photoUrl,
            checkInLocation: checkInLoc,
          };

      const updatedPin = await DispatchedPin.findOneAndUpdate(
        { _id: pin._id, status: 'assigned' },
        { $set: updateSet },
        { new: true }
      );

      if (!updatedPin) {
        if (uploadedPhotoUrl) {
          destroyCloudinaryAssetByUrl(uploadedPhotoUrl).catch(() => {});
        }
        return res.status(409).json({ error: 'Pin was already checked in or cancelled' });
      }

      let updatedAgentState = null;
      if (autoCompleteVisit) {
        await incrementActiveShiftVisits(updatedPin.agentId);
        updatedAgentState = telemetryEngine.incrementVisitsCompleted(
          updatedPin.agentId.toString(),
          1
        );
      }

      const populated = await DispatchedPin.findById(updatedPin._id)
        .populate('agentId', 'name phone employeeCode role')
        .populate('guiderId', 'name phone')
        .lean();

      const io = req.app.get('io');
      if (io) {
        io.to(`guider_${pin.guiderId.toString()}`).emit('guider:pin_updated', populated);
        io.to('admins').emit('guider:pin_updated', populated);
        io.to(`user_${pin.agentId.toString()}`).emit('agent:pin_updated', populated);
        if (updatedAgentState) {
          if (updatedAgentState.guiderId) {
            io.to(`guider_${updatedAgentState.guiderId}`).emit(
              'guider:agent_moved',
              updatedAgentState
            );
          }
          io.to('admins').emit('guider:agent_moved', updatedAgentState);
        }
      }

      return res.json({ pin: populated, distanceMeters, autoCompleted: autoCompleteVisit });
    } catch (err) {
      if (uploadedPhotoUrl) {
        destroyCloudinaryAssetByUrl(uploadedPhotoUrl).catch(() => {});
      }
      return next(err);
    }
  }
);

// POST /api/pins/:id/check-out (Completes visit & records lead/outcome/materials)
router.post('/:id/check-out', authenticate, async (req, res, next) => {
  try {
    if (!isObjectIdString(req.params.id)) {
      return res.status(400).json({ error: 'Invalid pin ID' });
    }
    const existingPin = await DispatchedPin.findById(req.params.id).lean();
    if (!existingPin) {
      return res.status(404).json({ error: 'Dispatched pin not found' });
    }
    if (req.user.role === 'agent' && existingPin.agentId.toString() !== req.user.id) {
      return res.status(403).json({ error: 'This pin is not assigned to you' });
    }
    if (req.user.role === 'guider' && existingPin.agentId.toString() !== req.user.id) {
      if (existingPin.guiderId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Cannot check out pins from another team' });
      }
      const targetAgent = await User.findById(existingPin.agentId).select('guiderId').lean();
      if (!targetAgent?.guiderId || targetAgent.guiderId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Agent is no longer assigned to your team' });
      }
    }
    if (existingPin.status !== 'arrived') {
      return res.status(400).json({ error: 'You must check in (arrived) before completing check-out' });
    }

    const {
      lat,
      lng,
      accuracy,
      leadName,
      leadPhone,
      category,
      outcome,
      materialsGiven,
      remarks,
    } = req.body || {};

    if (typeof leadName !== 'string' || !leadName.trim() || typeof outcome !== 'string' || !outcome.trim()) {
      return res.status(400).json({ error: 'leadName and outcome are required to complete visit' });
    }

    const numLat = Number(lat);
    const numLng = Number(lng);
    const rawAcc =
      accuracy !== undefined && accuracy !== null && accuracy !== '' ? Number(accuracy) : NaN;
    const validAcc = Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;
    const checkOutLocation = isValidLatLng(numLat, numLng)
      ? {
          lat: numLat,
          lng: numLng,
          accuracy: validAcc,
          distanceMeters: Math.round(haversineMeters(numLat, numLng, existingPin.lat, existingPin.lng)),
        }
      : existingPin.checkInLocation;

    // Atomic status transition prevents concurrent check-out retries from double-counting visitsCompleted
    const pin = await DispatchedPin.findOneAndUpdate(
      { _id: req.params.id, status: 'arrived' },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          checkOutLocation,
          leadName: leadName.trim(),
          leadPhone: typeof leadPhone === 'string' ? leadPhone.trim() : '',
          category: typeof category === 'string' ? category.trim() : '',
          outcome: outcome.trim(),
          materialsGiven: typeof materialsGiven === 'string' ? materialsGiven.trim() : '',
          remarks: typeof remarks === 'string' ? remarks.trim() : '',
        },
      },
      { new: true }
    );

    if (!pin) {
      return res.status(409).json({ error: 'Visit has already been completed or updated' });
    }

    // Increment visitsCompleted in active DailySummary (supports overnight IST shifts) and live RAM
    await incrementActiveShiftVisits(pin.agentId);
    const updatedAgentState = telemetryEngine.incrementVisitsCompleted(pin.agentId.toString(), 1);

    const populated = await DispatchedPin.findById(pin._id)
      .populate('agentId', 'name phone employeeCode role')
      .populate('guiderId', 'name phone')
      .lean();

    const io = req.app.get('io');
    if (io) {
      io.to(`guider_${pin.guiderId.toString()}`).emit('guider:pin_updated', populated);
      io.to('admins').emit('guider:pin_updated', populated);
      io.to(`user_${pin.agentId.toString()}`).emit('agent:pin_updated', populated);
      if (updatedAgentState) {
        if (updatedAgentState.guiderId) {
          io.to(`guider_${updatedAgentState.guiderId}`).emit('guider:agent_moved', updatedAgentState);
        }
        io.to('admins').emit('guider:agent_moved', updatedAgentState);
      }
    }

    return res.json({ pin: populated });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/pins/:id/cancel (Guider or Admin cancels a pin atomically)
router.patch('/:id/cancel', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid pin ID' });
    }
    const existing = await DispatchedPin.findById(req.params.id).select('agentId guiderId status').lean();
    if (!existing) {
      return res.status(404).json({ error: 'Pin not found' });
    }
    if (req.user.role === 'guider') {
      if (existing.guiderId.toString() !== req.user.id) {
        return res.status(403).json({ error: 'Cannot cancel pins from another team' });
      }
      if (existing.agentId && existing.agentId.toString() !== req.user.id) {
        const targetAgent = await User.findById(existing.agentId).select('guiderId').lean();
        if (!targetAgent?.guiderId || targetAgent.guiderId.toString() !== req.user.id) {
          return res.status(403).json({ error: 'Agent is no longer assigned to your team' });
        }
      }
    }
    if (existing.status === 'completed' || existing.status === 'cancelled') {
      return res.status(400).json({ error: `Pin is already ${existing.status}` });
    }

    const cancelUpdate = {
      status: 'cancelled',
      cancelledAt: new Date(),
    };
    if (typeof req.body?.remarks === 'string' && req.body.remarks.trim()) {
      cancelUpdate.remarks = req.body.remarks.trim();
    }

    const pin = await DispatchedPin.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ['assigned', 'arrived'] } },
      { $set: cancelUpdate },
      { new: true }
    );
    if (!pin) {
      return res.status(409).json({ error: 'Pin was already completed or cancelled' });
    }

    const populated = await DispatchedPin.findById(pin._id)
      .populate('agentId', 'name phone employeeCode role')
      .populate('guiderId', 'name phone')
      .lean();

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${pin.agentId.toString()}`).emit('agent:pin_updated', populated);
      io.to(`guider_${pin.guiderId.toString()}`).emit('guider:pin_updated', populated);
      io.to('admins').emit('guider:pin_updated', populated);
    }

    pushInBackground(() =>
      sendPushToUser(pin.agentId, {
        title: `Pin Cancelled: ${pin.title}`.slice(0, 100),
        body: (pin.remarks || 'Your guider has cancelled this pin assignment.').slice(0, 140),
        data: { type: 'PIN_CANCELLED', pinId: pin._id.toString() },
      })
    );

    return res.json({ pin: populated });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
