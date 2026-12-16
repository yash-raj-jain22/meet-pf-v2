import crypto from 'crypto';

// Unambiguous lowercase alphabet (excludes visually ambiguous 0/o, 1/l/i)
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

function randomGroup(length) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
  }
  return out;
}

export function generateMeetingCode() {
  return `${randomGroup(3)}-${randomGroup(4)}-${randomGroup(3)}`;
}

export function normalizeMeetingCode(input) {
  if (!input) return '';
  let raw = String(input).trim();
  // Support pasting full meeting URLs like https://host/meet/abc-defg-hij or /join/abc-defg-hij
  try {
    if (raw.includes('://') || raw.includes('/')) {
      const url = raw.includes('://') ? new URL(raw) : new URL(`https://local${raw.startsWith('/') ? '' : '/'}${raw}`);
      const segments = url.pathname.split('/').filter(Boolean);
      raw = segments[segments.length - 1] || raw;
    }
  } catch {
    // Fallback to raw parsing
  }
  const clean = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.length === 10) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 7)}-${clean.slice(7, 10)}`;
  }
  return raw.toLowerCase().trim();
}

export function isValidMeetingCode(code) {
  return /^[a-z0-9]{3}-[a-z0-9]{4}-[a-z0-9]{3}$/.test(String(code || ''));
}
