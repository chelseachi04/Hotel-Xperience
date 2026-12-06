/**
 * Parses a YYYY-MM-DD string into numeric { year, month, day } without timezone drift.
 */
export function parseISODateParts(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Returns the current date (YYYY-MM-DD) in the hotel's local timezone (Abraka / Nigeria: UTC+1).
 */
export function getHotelLocalDate(timeZone = 'Africa/Lagos') {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return formatLocalDate(new Date());
  }
}

/**
 * Adds `days` calendar days to a YYYY-MM-DD string in UTC to avoid local DST/timezone shifts.
 */
export function addDaysToDateStr(dateStr, days = 1) {
  const parts = parseISODateParts(dateStr);
  if (!parts) return getRelativeDateStr(days);
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Calculates whole nights between two YYYY-MM-DD strings without timezone drift.
 */
export function calculateNightsBetween(checkInStr, checkOutStr) {
  const start = parseISODateParts(checkInStr);
  const end = parseISODateParts(checkOutStr);
  if (!start || !end) return 0;
  const startUtc = Date.UTC(start.year, start.month - 1, start.day);
  const endUtc = Date.UTC(end.year, end.month - 1, end.day);
  const diffDays = Math.round((endUtc - startUtc) / (1000 * 60 * 60 * 24));
  return diffDays > 0 ? diffDays : 0;
}

/**
 * Formats a Date object as YYYY-MM-DD in local time.
 */
export function formatLocalDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns local YYYY-MM-DD offset by `days` from today.
 */
export function getRelativeDateStr(days = 0) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return formatLocalDate(d);
}

/**
 * Returns YYYY-MM-DD for the day after `dateStr`.
 */
export function getNextDayStr(dateStr) {
  if (!dateStr) return getRelativeDateStr(1);
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
  dt.setDate(dt.getDate() + 1);
  return formatLocalDate(dt);
}

/**
 * Returns sensible non-expired default check-in/check-out dates.
 */
export function getDefaultStayDates(startOffsetDays = 1, nights = 2) {
  return {
    checkIn: getRelativeDateStr(startOffsetDays),
    checkOut: getRelativeDateStr(startOffsetDays + nights),
  };
}
