function formatIcsUtc(date) {
  return new Date(date)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value = '') {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

export function buildMeetingIcs({
  uid,
  title,
  description = '',
  startTime,
  endTime,
  joinUrl,
  organizerEmail = '',
  organizerName = 'Meridian Host',
  status = 'CONFIRMED',
}) {
  const start = new Date(startTime);
  const end = endTime ? new Date(endTime) : new Date(start.getTime() + 60 * 60 * 1000);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meridian//Private Video Meetings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(uid || `${Date.now()}@meridian`)}`,
    `DTSTAMP:${formatIcsUtc(new Date())}`,
    `DTSTART:${formatIcsUtc(start)}`,
    `DTEND:${formatIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(
      [description, joinUrl ? `Join Meridian Meeting: ${joinUrl}` : ''].filter(Boolean).join('\n\n')
    )}`,
    ...(joinUrl ? [`LOCATION:${escapeIcsText(joinUrl)}`, `URL:${joinUrl}`] : []),
    ...(organizerEmail
      ? [`ORGANIZER;CN=${escapeIcsText(organizerName)}:mailto:${organizerEmail}`]
      : []),
    `STATUS:${status}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.join('\r\n');
}
