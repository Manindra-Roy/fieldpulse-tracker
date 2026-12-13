const DailySummary = require('../models/DailySummary');
const DispatchedPin = require('../models/DispatchedPin');
const {
  formatISTDateTime,
  getISTDateString,
  getYesterdayISTDateString,
  isValidCalendarDateString,
} = require('../utils/istDate');
const { telemetryEngine } = require('./telemetryEngine');

const MAX_EXPORT_RANGE_DAYS = 90;
const MAX_XLSX_SUMMARY_ROWS = 5000;
const MAX_XLSX_PIN_ROWS = 10000;
const MAX_CSV_SUMMARY_ROWS = 20000;

let cachedXlsx = null;
function getXlsx() {
  if (!cachedXlsx) {
    cachedXlsx = require('xlsx');
  }
  return cachedXlsx;
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function rowsToCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

function safeCellString(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (str.length > 32000) {
    str = `${str.slice(0, 31997)}...`;
  }
  if (/^[\s\r\n]*[=+\-@]/.test(str)) {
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
  const yesterdayIST = getYesterdayISTDateString();
  if (startDate !== undefined && startDate !== '' && !isValidCalendarDateString(startDate)) {
    const err = new Error('Invalid startDate; expected a valid YYYY-MM-DD calendar date');
    err.statusCode = 400;
    throw err;
  }
  if (endDate !== undefined && endDate !== '' && !isValidCalendarDateString(endDate)) {
    const err = new Error('Invalid endDate; expected a valid YYYY-MM-DD calendar date');
    err.statusCode = 400;
    throw err;
  }

  const fromDate = isValidCalendarDateString(startDate) ? startDate : todayIST;
  const toDate = isValidCalendarDateString(endDate) ? endDate : fromDate;

  if (fromDate > toDate) {
    const err = new Error('startDate cannot be after endDate');
    err.statusCode = 400;
    throw err;
  }

  const rangeDays =
    Math.round((new Date(`${toDate}T00:00:00Z`) - new Date(`${fromDate}T00:00:00Z`)) / 86400000) + 1;
  if (!Number.isFinite(rangeDays) || rangeDays < 1 || rangeDays > MAX_EXPORT_RANGE_DAYS) {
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

  const summaryLimit = format === 'csv' ? MAX_CSV_SUMMARY_ROWS : MAX_XLSX_SUMMARY_ROWS;
  const summaryQuery = DailySummary.find(summaryFilter)
    .populate('agentId', 'name email phone employeeCode role')
    .populate('guiderId', 'name email')
    .sort({ date: -1, 'punchIn.time': -1 })
    .limit(summaryLimit)
    .lean();

  const pinQuery =
    format === 'csv'
      ? Promise.resolve([])
      : DispatchedPin.find(pinFilter)
          .populate('agentId', 'name email phone employeeCode role')
          .populate('guiderId', 'name')
          .sort({ date: -1, createdAt: -1 })
          .limit(MAX_XLSX_PIN_ROWS)
          .lean();

  const [summaries, pins] = await Promise.all([summaryQuery, pinQuery]);

  const summaryRows = summaries.map((s) => {
    const agId = s.agentId?._id ? s.agentId._id.toString() : String(s.agentId);
    const activeRam =
      !s.punchOut?.time && (s.date === todayIST || s.date === yesterdayIST)
        ? telemetryEngine.activeAgents.get(agId)
        : null;
    const ram = activeRam && activeRam.date === s.date ? activeRam : null;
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

  if (summaries.length >= summaryLimit) {
    summaryRows.push({
      Date_IST: `TRUNCATED at ${summaryLimit} rows — narrow date range to export all records`,
    });
  }
  if (pins.length >= MAX_XLSX_PIN_ROWS) {
    visitRows.push({
      Date_IST: `TRUNCATED at ${MAX_XLSX_PIN_ROWS} rows — narrow date range to export all visits`,
    });
  }

  const summarySheetRows =
    summaryRows.length > 0 ? summaryRows : [{ Notice: 'No daily summaries in selected date range' }];

  if (format === 'csv') {
    const csvString = rowsToCsv(summarySheetRows);
    return {
      buffer: Buffer.from(csvString, 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `JGM_ONE_${fromDate}_to_${toDate}.csv`,
    };
  }

  const XLSX = getXlsx();
  const workbook = XLSX.utils.book_new();
  const summarySheet = XLSX.utils.json_to_sheet(summarySheetRows);
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Daily_Summaries');

  const visitsSheet = XLSX.utils.json_to_sheet(
    visitRows.length > 0 ? visitRows : [{ Notice: 'No visits in selected date range' }]
  );
  XLSX.utils.book_append_sheet(workbook, visitsSheet, 'Field_Visits');

  const xlsxBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  return {
    buffer: xlsxBuffer,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `JGM_ONE_${fromDate}_to_${toDate}.xlsx`,
  };
}

module.exports = { buildReportBuffer, rowsToCsv, safeCellString };
