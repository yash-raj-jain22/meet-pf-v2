import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { COOKIE_NAMES } from '../constants/index.js';

export function signAccessToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tv: user.tokenVersion || 0,
      type: 'access',
    },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessTtl }
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.jwt.accessSecret);
}

export function signTwoFactorPendingToken(userId) {
  return jwt.sign(
    {
      sub: String(userId),
      type: '2fa_pending',
    },
    env.jwt.accessSecret,
    { expiresIn: '5m' }
  );
}

export function verifyTwoFactorPendingToken(token) {
  const payload = jwt.verify(token, env.jwt.accessSecret);
  if (payload.type !== '2fa_pending') {
    throw new Error('Invalid 2FA token type');
  }
  return payload;
}

export function signMeetingSessionToken({
  meetingId,
  meetingCode,
  participantIdentity,
  userId = null,
  guestKey = '',
  role = 'participant',
}) {
  return jwt.sign(
    {
      meetingId: String(meetingId),
      meetingCode,
      participantIdentity,
      userId: userId ? String(userId) : null,
      guestKey,
      role,
      type: 'meeting_session',
    },
    env.jwt.meetingSecret,
    { expiresIn: '12h' }
  );
}

export function verifyMeetingSessionToken(token) {
  const payload = jwt.verify(token, env.jwt.meetingSecret);
  if (payload.type !== 'meeting_session') {
    throw new Error('Invalid meeting session token');
  }
  return payload;
}

export function getAuthCookieOptions(maxAgeMs, req = null) {
  const isHttpsRequest = Boolean(
    req?.secure ||
      String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase().includes('https')
  );
  const useCrossSiteCookies = env.isProduction || isHttpsRequest;
  return {
    httpOnly: true,
    secure: useCrossSiteCookies,
    sameSite: useCrossSiteCookies ? 'none' : 'lax',
    path: '/',
    ...(env.cookieDomain ? { domain: env.cookieDomain } : {}),
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

export function setAuthCookies(res, { accessToken, refreshToken }, req = null) {
  res.cookie(COOKIE_NAMES.ACCESS_TOKEN, accessToken, getAuthCookieOptions(60 * 60 * 1000, req));
  res.cookie(
    COOKIE_NAMES.REFRESH_TOKEN,
    refreshToken,
    getAuthCookieOptions(env.jwt.refreshTtlDays * 24 * 60 * 60 * 1000, req)
  );
}

export function clearAuthCookies(res, req = null) {
  const opts = getAuthCookieOptions(undefined, req);
  res.clearCookie(COOKIE_NAMES.ACCESS_TOKEN, opts);
  res.clearCookie(COOKIE_NAMES.REFRESH_TOKEN, opts);
}
