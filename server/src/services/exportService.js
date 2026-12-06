const XLSX = require('xlsx');
const DailySummary = require('../models/DailySummary');
const DispatchedPin = require('../models/DispatchedPin');
const { formatISTDateTime, getISTDateString } = require('../utils/istDate');
const { telemetryEngine } = require('./telemetryEngine');

const MAX_EXPORT_RANGE_DAYS = 90;

function safeCellString(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (str.length > 32000) {
    str = `${str.slice(0, 31997)}...`;
  }
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return str;
}

function safePhotoCell(url) {
  if (!url) return '';
  const str = String(url);
  if (str.startsWith('data:')) return '[Inline check-in photo]';
  return safeCellString(str);
}

/**
 * Generates an .xlsx or .csv buffer containing Daily Summaries and Completed Visits.
 */
async function buildReportBuffer({ format = 'xlsx', startDate, endDate, guiderId }) {
  const todayIST = getISTDateString();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(startDate || '') ? startDate : todayIST;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(endDate || '') ? endDate : fromDate;

  if (fromDate > toDate) {
    const err = new Error('startDate cannot be after endDate');
    err.statusCode = 400;
    throw err;
  }

  const rangeDays =
    Math.round((new Date(`${toDate}T00:00:00Z`) - new Date(`${fromDate}T00:00:00Z`)) / 86400000) + 1;
  if (rangeDays > MAX_EXPORT_RANGE_DAYS) {
    const err = new Error(`Export range cannot exceed ${MAX_EXPORT_RANGE_DAYS} days`);
    err.statusCode = 400;
    throw err;
  }

  const summaryFilter = {
    date: { $gte: fromDate, $lte: toDate },
  };
  const pinFilter = {
    date: { $gte: fromDate, $lte: toDate },
  };

  if (guiderId) {
    summaryFilter.guiderId = guiderId;
    pinFilter.guiderId = guiderId;
  }

  const summaryQuery = DailySummary.find(summaryFilter)
    .populate('agentId', 'name email phone employeeCode role')
    .populate('guiderId', 'name email')
    .sort({ date: -1, 'punchIn.time': -1 })
    .lean();

  const pinQuery =
    format === 'csv'
      ? Promise.resolve([])
      : DispatchedPin.find(pinFilter)
          .populate('agentId', 'name email phone employeeCode role')
          .populate('guiderId', 'name')
          .sort({ date: -1, createdAt: -1 })
          .lean();

  const [summaries, pins] = await Promise.all([summaryQuery, pinQuery]);

  const summaryRows = summaries.map((s) => {
    const agId = s.agentId?._id ? s.agentId._id.toString() : String(s.agentId);
    const ram =
      s.date === todayIST && !s.punchOut?.time ? telemetryEngine.activeAgents.get(agId) : null;
    const liveDistanceMeters = Math.max(
      s.liveDistanceMeters || 0,
      Math.round(ram?.liveDistanceMeters || 0)
    );
    const liveKm = Number((liveDistanceMeters / 1000).toFixed(2));
    const finalKm = s.roadSnappedKm !== null && s.roadSnappedKm !== undefined ? s.roadSnappedKm : liveKm;
    return {
      Date_IST: s.date,
      Role: safeCellString(s.agentId?.role || 'agent'),
      Employee_Code: safeCellString(s.agentId?.employeeCode),
      Agent_Name: safeCellString(s.agentId?.name || 'Unknown'),
      Agent_Phone: safeCellString(s.agentId?.phone),
      Guider_Name: safeCellString(s.guiderId?.name),
      Punch_In_IST: formatISTDateTime(s.punchIn?.time),
      Punch_Out_IST: formatISTDateTime(s.punchOut?.time),
      Live_Distance_KM: liveKm,
      Road_Snapped_KM: s.roadSnappedKm ?? '',
      Final_Billable_KM: finalKm,
      Mileage_Source: s.mileageSource || 'live',
      Visits_Completed: Math.max(s.visitsCompleted || 0, ram?.visitsCompleted || 0),
      Geofence_Breaches: Math.max(s.geofenceBreaches || 0, ram?.geofenceBreaches || 0),
      Last_Battery_Pct: ram?.battery ?? s.lastBattery ?? '',
    };
  });

  const visitRows = pins.map((p) => ({
    Date_IST: p.date,
    Agent_Name: safeCellString(p.agentId?.name || 'Unknown'),
    Guider_Name: safeCellString(p.guiderId?.name),
    Pin_Title: safeCellString(p.title),
    Address: safeCellString(p.address),
    Status: p.status,
    Priority: p.priority,
    Dispatched_IST: formatISTDateTime(p.dispatchedAt),
    Arrived_IST: formatISTDateTime(p.arrivedAt),
    Completed_IST: formatISTDateTime(p.completedAt),
    CheckIn_Dist_Meters: p.checkInLocation?.distanceMeters ?? '',
    Lead_Name: safeCellString(p.leadName),
    Lead_Phone: safeCellString(p.leadPhone),
    Category: safeCellString(p.category),
    Outcome: safeCellString(p.outcome),
    Materials_Given: safeCellString(p.materialsGiven),
    Remarks: safeCellString(p.remarks),
    Photo_URL: safePhotoCell(p.photoUrl),
  }));

  const workbook = XLSX.utils.book_new();
  const summarySheet = XLSX.utils.json_to_sheet(
    summaryRows.length > 0 ? summaryRows : [{ Notice: 'No daily summaries in selected date range' }]
  );
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Daily_Summaries');

  if (format === 'csv') {
    const csvString = XLSX.utils.sheet_to_csv(summarySheet);
    return {
      buffer: Buffer.from(csvString, 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `JGM_FieldForce_${fromDate}_to_${toDate}.csv`,
    };
  }

  const visitsSheet = XLSX.utils.json_to_sheet(
    visitRows.length > 0 ? visitRows : [{ Notice: 'No visits in selected date range' }]
  );
  XLSX.utils.book_append_sheet(workbook, visitsSheet, 'Field_Visits');

  const xlsxBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  return {
    buffer: xlsxBuffer,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `JGM_FieldForce_${fromDate}_to_${toDate}.xlsx`,
  };
}

module.exports = { buildReportBuffer };
