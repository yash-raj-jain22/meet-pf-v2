export function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz, fallback = 'UTC') {
  const candidate = String(tz || '').trim();
  if (candidate && isValidTimeZone(candidate)) return candidate;
  return isValidTimeZone(fallback) ? fallback : 'UTC';
}

function getZonedParts(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Converts a wall-clock date string ("YYYY-MM-DDTHH:mm" or "YYYY-MM-DD HH:mm[:ss]")
 * interpreted in the given IANA timeZone into an exact UTC Date, respecting DST.
 * If the string already ends with Z or an explicit UTC offset (+/-HH:mm), parses directly.
 */
export function zonedWallTimeToUtcDate(wallTimeStr, timeZone = 'UTC') {
  const raw = String(wallTimeStr || '').trim();
  if (!raw) throw new Error('Invalid date/time value');

  if (/Z$|[+-]\d{2}:?\d{2}$/i.test(raw)) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) throw new Error('Invalid ISO date/time');
    return d;
  }

  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) throw new Error('Invalid date/time format');
    return d;
  }

  const tz = normalizeTimeZone(timeZone, 'UTC');
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] || 0);

  const targetUtcAsIfLocal = Date.UTC(year, month - 1, day, hour, minute, second);

  // Two-pass iterative offset solver accurately handles DST transitions
  let guess = targetUtcAsIfLocal;
  for (let i = 0; i < 3; i += 1) {
    const parts = getZonedParts(new Date(guess), tz);
    const renderedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const diff = targetUtcAsIfLocal - renderedAsUtc;
    guess += diff;
    if (diff === 0) break;
  }

  return new Date(guess);
}

export function formatDateTimeInZone(dateInput, timeZone = 'UTC', opts = {}) {
  const tz = normalizeTimeZone(timeZone, 'UTC');
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return 'Scheduled time';
  try {
    return new Intl.DateTimeFormat('en-US', {
      dateStyle: opts.dateStyle || 'medium',
      timeStyle: opts.timeStyle || 'short',
      timeZone: tz,
    }).format(d);
  } catch {
    return d.toUTCString();
  }
}

export function formatReminderOffsetLabel(minutes) {
  const m = Number(minutes || 0);
  if (m <= 0) return 'at start time';
  if (m < 60) return `in ${m} minute${m === 1 ? '' : 's'}`;
  if (m % 1440 === 0) {
    const days = m / 1440;
    return `in ${days} day${days === 1 ? '' : 's'}`;
  }
  if (m % 60 === 0) {
    const hrs = m / 60;
    return `in ${hrs} hour${hrs === 1 ? '' : 's'}`;
  }
  return `in ${m} minutes`;
}
