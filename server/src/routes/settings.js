const express = require('express');
const { authenticate, authorize } = require('../middleware/auth');
const { getAppSettings, updateAppSettings } = require('../services/appSettings');

const router = express.Router();

// GET /api/settings (All authenticated users: Admin, Guider, Field Agent)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const settings = await getAppSettings();
    return res.json({ settings });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/settings (Admin-only global operational settings)
router.patch('/', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const { requireVisitOutcomeForm } = req.body || {};
    if (typeof requireVisitOutcomeForm !== 'boolean') {
      return res.status(400).json({
        error: 'requireVisitOutcomeForm must be a boolean (true or false)',
      });
    }

    const settings = await updateAppSettings(
      { requireVisitOutcomeForm },
      req.user._id
    );

    const io = req.app.get('io');
    if (io) {
      io.emit('app:settings_updated', settings);
    }

    return res.json({ settings });
  } catch (err) {
    return next(err);
  }
});

// POST /api/settings/broadcast-update (Admin-only live app update prompt to connected Android agents)
router.post('/broadcast-update', authenticate, authorize('admin'), (req, res, next) => {
  try {
    const buildPayload = req.app.get('buildAppVersionPayload');
    const version = typeof buildPayload === 'function' ? buildPayload() : null;
    if (!version) {
      return res.status(503).json({ error: 'App version metadata builder unavailable' });
    }
    const io = req.app.get('io');
    if (io) {
      io.to('all_agents').emit('app:update_available', version);
    }
    return res.json({ notified: true, version });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
