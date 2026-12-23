export function getDetectedTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export const COMMON_TIMEZONES = [
  getDetectedTimeZone(),
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);

export function formatUtcInZoneForInput(utcDate, timeZone = 'UTC') {
  const d = new Date(utcDate);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = {};
    for (const p of dtf.formatToParts(d)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const hh = parts.hour === '24' ? '00' : parts.hour;
    return `${parts.year}-${parts.month}-${parts.day}T${hh}:${parts.minute}`;
  } catch {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
      d.getHours()
    )}:${pad(d.getMinutes())}`;
  }
}

export function formatDateTimeInZone(dateInput, timeZone = 'UTC', opts = {}) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat([], {
      dateStyle: opts.dateStyle || 'medium',
      timeStyle: opts.timeStyle || 'short',
      timeZone: timeZone || undefined,
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatReminderTimingLabel(minutes) {
  const m = Number(minutes || 0);
  if (m <= 0) return 'Disabled';
  if (m < 60) return `${m} min before`;
  if (m % 1440 === 0) {
    const d = m / 1440;
    return `${d} day${d === 1 ? '' : 's'} before`;
  }
  if (m % 60 === 0) {
    const h = m / 60;
    return `${h} hour${h === 1 ? '' : 's'} before`;
  }
  return `${m} min before`;
}
