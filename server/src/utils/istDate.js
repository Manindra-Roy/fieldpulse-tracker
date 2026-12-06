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
 * Converts a YYYY-MM-DD IST date string into UTC start/end Date bounds.
 * IST is fixed at UTC+05:30 (no DST).
 * @param {string} dateStr
 * @returns {{ start: Date, end: Date }}
 */
function getISTDayBounds(dateStr) {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') ? dateStr : getISTDateString();
  const start = new Date(`${safe}T00:00:00.000+05:30`);
  const end = new Date(`${safe}T23:59:59.999+05:30`);
  return { start, end };
}

module.exports = {
  getISTDateString,
  formatISTDateTime,
  getISTDayBounds,
};
