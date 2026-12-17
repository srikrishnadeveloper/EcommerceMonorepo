// Owner-local calendar dates for analytics bucketing. The owner operates in
// IST (UTC+5:30): grouping sales/signups by UTC day puts the first 5.5 hours
// of every morning into the previous day's bucket, silently miscounting every
// trend chart the owner reads. MongoDB aggregations use the timezone-aware
// form of $dateToString; in-JS key generation uses the fixed-offset shift.
//
// Fixed +330 is correct for IST year-round (India has no DST). If the owner
// ever relocates, change it in one place.
const OWNER_TZ = 'Asia/Kolkata';
const OWNER_OFFSET_MINUTES = 330;

// Calendar date (YYYY-MM-DD) of an instant in the owner's timezone.
function ownerLocalDateString(input) {
  const ms = input instanceof Date ? input.getTime() : new Date(input).getTime();
  return new Date(ms + OWNER_OFFSET_MINUTES * 60000).toISOString().split('T')[0];
}

// The owner-local calendar date N days before the given instant.
function ownerLocalDaysAgo(now, days) {
  return ownerLocalDateString(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));
}

// UTC instant range [start, end) covering one owner-local calendar day
// (YYYY-MM-DD). IST midnight is 18:30 UTC the previous day.
function ownerLocalDayRangeUtc(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  if (!y || !m || !d) return null;
  const startMs = Date.UTC(y, m - 1, d) - OWNER_OFFSET_MINUTES * 60000;
  return { start: new Date(startMs), end: new Date(startMs + 24 * 60 * 60 * 1000) };
}

module.exports = { OWNER_TZ, OWNER_OFFSET_MINUTES, ownerLocalDateString, ownerLocalDaysAgo, ownerLocalDayRangeUtc };
