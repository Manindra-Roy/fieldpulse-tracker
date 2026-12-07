const IST_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const IST_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/**
 * Returns YYYY-MM-DD strictly in Asia/Kolkata timezone (IST).
 * @param {Date|number|string} [input]
 * @returns {string}
 */
function getISTDateString(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return IST_DATE_FORMATTER.format(new Date());
  }
  return IST_DATE_FORMATTER.format(date);
}

/**
 * Formats timestamp in IST for reports/logs.
 * @param {Date|number|string} input
 * @returns {string}
 */
function formatISTDateTime(input) {
  if (!input) return '';
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return IST_DATETIME_FORMATTER.format(date);
}

/**
 * Validates that a YYYY-MM-DD string is an actual calendar date (rejects 2026-99-99, 2026-02-30, etc.).
 * @param {string} dateStr
 * @returns {boolean}
 */
function isValidCalendarDateString(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr;
}

/**
 * Returns yesterday's YYYY-MM-DD strictly in Asia/Kolkata timezone (IST).
 * @param {Date|number|string} [input]
 * @returns {string}
 */
function getYesterdayISTDateString(input = new Date()) {
  const base = input instanceof Date ? input.getTime() : new Date(input).getTime();
  const safeMs = Number.isFinite(base) ? base : Date.now();
  return getISTDateString(safeMs - 24 * 60 * 60 * 1000);
}

/**
 * Converts a YYYY-MM-DD IST date string into UTC start/end Date bounds.
 * IST is fixed at UTC+05:30 (no DST).
 * @param {string} dateStr
 * @returns {{ start: Date, end: Date }}
 */
function getISTDayBounds(dateStr) {
  const safe = isValidCalendarDateString(dateStr) ? dateStr : getISTDateString();
  const start = new Date(`${safe}T00:00:00.000+05:30`);
  const end = new Date(`${safe}T23:59:59.999+05:30`);
  return { start, end };
}

module.exports = {
  getISTDateString,
  getYesterdayISTDateString,
  isValidCalendarDateString,
  formatISTDateTime,
  getISTDayBounds,
};
