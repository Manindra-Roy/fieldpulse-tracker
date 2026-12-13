const express = require('express');
const mongoose = require('mongoose');
const { authenticate, authorize } = require('../middleware/auth');
const { buildReportBuffer } = require('../services/exportService');

const router = express.Router();

// GET /api/reports/export?format=xlsx|csv&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
router.get('/export', authenticate, authorize('admin', 'guider'), async (req, res, next) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : typeof req.query.date === 'string' ? req.query.date : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : startDate;
    if (req.user.role !== 'guider' && req.query.guiderId !== undefined && req.query.guiderId !== '') {
      if (typeof req.query.guiderId !== 'string' || !mongoose.Types.ObjectId.isValid(req.query.guiderId)) {
        return res.status(400).json({ error: 'Invalid guiderId filter' });
      }
    }
    const rawGuiderId =
      typeof req.query.guiderId === 'string' && mongoose.Types.ObjectId.isValid(req.query.guiderId)
        ? req.query.guiderId
        : null;
    const guiderId = req.user.role === 'guider' ? req.user._id : rawGuiderId;

    const report = await buildReportBuffer({
      format,
      startDate,
      endDate,
      guiderId,
    });

    res.setHeader('Content-Type', report.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
    return res.send(report.buffer);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
