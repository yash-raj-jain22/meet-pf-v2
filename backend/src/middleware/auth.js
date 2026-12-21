import { COOKIE_NAMES, PARTICIPANT_STATUS } from '../constants/index.js';
import { User, Meeting, MeetingParticipant } from '../database/models/index.js';
import { verifyAccessToken, verifyMeetingSessionToken } from '../services/tokenService.js';
import { resolveUserPermissions } from '../services/rbacService.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { normalizeMeetingCode } from '../utils/meetingCode.js';

function extractAccessToken(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  if (req.cookies?.[COOKIE_NAMES.ACCESS_TOKEN]) {
    return req.cookies[COOKIE_NAMES.ACCESS_TOKEN];
  }
  return null;
}

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = extractAccessToken(req);
  if (!token) {
    throw ApiError.unauthorized('Please sign in to continue', 'AUTH_REQUIRED');
  }
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    throw ApiError.unauthorized('Your session has expired', 'TOKEN_EXPIRED');
  }
  if (payload.type !== 'access' || !payload.sub) {
    throw ApiError.unauthorized('Invalid access token', 'INVALID_TOKEN');
  }

  const user = await User.findById(payload.sub);
  if (!user) {
    throw ApiError.unauthorized('Account not found or disabled', 'ACCOUNT_INACTIVE');
  }
  if (user.suspendedAt) {
    throw ApiError.forbidden('Account has been suspended by platform administration', 'ACCOUNT_SUSPENDED');
  }
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
    throw ApiError.forbidden('Account is temporarily locked', 'ACCOUNT_LOCKED');
  }
  if (!user.isActive) {
    throw ApiError.unauthorized('Account not found or disabled', 'ACCOUNT_INACTIVE');
  }
  if ((user.tokenVersion || 0) !== (payload.tv || 0)) {
    throw ApiError.unauthorized('Session has been revoked. Please sign in again.', 'SESSION_REVOKED');
  }
  if (!user.lastActiveAt || Date.now() - new Date(user.lastActiveAt).getTime() > 60_000) {
    User.updateOne({ _id: user._id }, { $set: { lastActiveAt: new Date() } }).catch(() => {});
  }
  req.user = user;
  req.adminPermissions = await resolveUserPermissions(user);
  next();
});

export const requireOwner = [
  requireAuth,
  (req, _res, next) => {
    if (req.user?.role !== 'owner') {
      return next(ApiError.forbidden('Owner authorization required', 'OWNER_REQUIRED'));
    }
    return next();
  },
];

export function requirePermission(permission) {
  return [
    requireAuth,
    (req, _res, next) => {
      if (req.user?.role === 'owner') return next();
      const perms = req.adminPermissions || [];
      if (!perms.includes(permission)) {
        return next(
          ApiError.forbidden(
            `Administrator permission "${permission}" required`,
            req.user?.adminRoleKey ? 'ADMIN_PERMISSION_REQUIRED' : 'OWNER_REQUIRED'
          )
        );
      }
      return next();
    },
  ];
}

export function requireAnyPermission(permissions = []) {
  return [
    requireAuth,
    (req, _res, next) => {
      if (req.user?.role === 'owner') return next();
      const perms = req.adminPermissions || [];
      if (!permissions.some((p) => perms.includes(p))) {
        return next(
          ApiError.forbidden(
            'Administrator permission required',
            req.user?.adminRoleKey ? 'ADMIN_PERMISSION_REQUIRED' : 'OWNER_REQUIRED'
          )
        );
      }
      return next();
    },
  ];
}

export const optionalAuth = asyncHandler(async (req, _res, next) => {
  const token = extractAccessToken(req);
  const authExpected = req.headers['x-auth-expected'] === '1';

  if (!token) {
    if (authExpected && req.cookies?.[COOKIE_NAMES.REFRESH_TOKEN]) {
      throw ApiError.unauthorized('Your session has expired', 'TOKEN_EXPIRED');
    }
    return next();
  }

  try {
    const payload = verifyAccessToken(token);
    if (payload.type === 'access' && payload.sub) {
      const user = await User.findById(payload.sub);
      if (user && user.isActive && (user.tokenVersion || 0) === (payload.tv || 0)) {
        req.user = user;
      }
    }
  } catch {
    // If frontend expects an authenticated session (e.g., host joining their meeting),
    // surface 401 so Axios refreshes the expired access token instead of demoting host to guest.
    if (authExpected) {
      throw ApiError.unauthorized('Your session has expired', 'TOKEN_EXPIRED');
    }
  }
  next();
});

export function extractMeetingToken(req) {
  const headerToken = req.headers['x-meeting-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  if (typeof req.query?.meetingToken === 'string' && req.query.meetingToken.trim()) {
    return req.query.meetingToken.trim();
  }
  return null;
}

export function requireMeetingAccess({ allowWaiting = false, hostOnly = false } = {}) {
  return asyncHandler(async (req, _res, next) => {
    const code = normalizeMeetingCode(req.params.code || req.body?.meetingCode);
    const meeting = await Meeting.findOne({ meetingCode: code });
    if (!meeting) {
      throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');
    }

    const meetingToken = extractMeetingToken(req);
    let participant = null;

    if (meetingToken) {
      let decoded;
      try {
        decoded = verifyMeetingSessionToken(meetingToken);
      } catch {
        throw ApiError.unauthorized('Meeting session expired. Please rejoin.', 'MEETING_TOKEN_INVALID');
      }
      if (String(decoded.meetingId) !== String(meeting._id)) {
        throw ApiError.forbidden('Meeting token does not match this meeting', 'MEETING_MISMATCH');
      }
      participant = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        participantIdentity: decoded.participantIdentity,
      });
    } else if (req.user) {
      participant = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        userId: req.user._id,
      }).sort({ updatedAt: -1 });
    }

    const isHostUser =
      req.user &&
      (String(meeting.hostId) === String(req.user._id) ||
        meeting.coHostIds.some((id) => String(id) === String(req.user._id)));

    if (!participant && !isHostUser) {
      throw ApiError.unauthorized('You are not an active participant in this meeting', 'NOT_IN_MEETING');
    }

    if (participant) {
      const allowedStatuses = allowWaiting
        ? [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING]
        : [PARTICIPANT_STATUS.ADMITTED];
      if (!allowedStatuses.includes(participant.status) && !isHostUser) {
        throw ApiError.forbidden(
          `Participant status "${participant.status}" cannot perform this action`,
          'PARTICIPANT_NOT_ADMITTED'
        );
      }
    }

    const isModerator =
      isHostUser ||
      (participant && (participant.role === 'host' || participant.role === 'cohost'));

    if (hostOnly && !isModerator) {
      throw ApiError.forbidden('Host or co-host permissions required', 'HOST_REQUIRED');
    }

    req.meeting = meeting;
    req.participant = participant;
    req.isModerator = Boolean(isModerator);
    next();
  });
}
