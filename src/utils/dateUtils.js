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
