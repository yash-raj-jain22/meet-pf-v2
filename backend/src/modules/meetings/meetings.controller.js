import { Meeting, MeetingParticipant } from '../../database/models/index.js';
import { verifyMeetingSessionToken } from '../../services/tokenService.js';
import { handleBeaconLeave, recordHeartbeat } from '../../services/presenceService.js';
import { respondToMeetingObserverRequest } from '../../services/supportModeService.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { normalizeMeetingCode } from '../../utils/meetingCode.js';
import * as meetingsService from './meetings.service.js';

export const createMeeting = asyncHandler(async (req, res) => {
  const meeting = await meetingsService.createMeeting(req.user, req.body);
  res.status(201).json({
    ok: true,
    data: { meeting: meetingsService.serializeMeetingFull(meeting) },
  });
});

export const lookupMeeting = asyncHandler(async (req, res) => {
  const result = await meetingsService.lookupMeetingByCode(req.params.code, req.user || null);
  res.json({ ok: true, data: result });
});

export const joinMeeting = asyncHandler(async (req, res) => {
  const result = await meetingsService.joinMeeting({
    rawCode: req.params.code,
    user: req.user || null,
    payload: req.body,
  });
  res.json({ ok: true, data: result });
});

export const refreshMeetingToken = asyncHandler(async (req, res) => {
  const data = await meetingsService.issueAdmittedLiveKitToken(req.meeting, req.participant);
  res.json({ ok: true, data });
});

export const leaveMeeting = asyncHandler(async (req, res) => {
  await meetingsService.leaveMeeting(req.meeting, req.participant);
  res.json({ ok: true, data: { left: true } });
});

export const heartbeat = asyncHandler(async (req, res) => {
  const updated = await recordHeartbeat(req.meeting, req.participant, {
    connectionQuality: req.body?.connectionQuality,
  });
  res.json({ ok: true, data: { presenceState: updated?.presenceState || 'connected' } });
});

export const beaconLeave = asyncHandler(async (req, res) => {
  let payload = {};
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      payload = JSON.parse(req.body);
    } catch {
      payload = {};
    }
  } else if (req.body && typeof req.body === 'object') {
    payload = req.body;
  }

  const code = normalizeMeetingCode(req.params.code);
  const meeting = await Meeting.findOne({ meetingCode: code });
  if (!meeting) {
    throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');
  }

  const rawToken =
    (typeof payload.meetingToken === 'string' && payload.meetingToken.trim()) ||
    req.headers['x-meeting-token'] ||
    (typeof req.query?.meetingToken === 'string' && req.query.meetingToken.trim()) ||
    null;

  let participant = null;
  if (rawToken) {
    let decoded;
    try {
      decoded = verifyMeetingSessionToken(rawToken);
    } catch {
      throw ApiError.unauthorized('Invalid meeting token', 'MEETING_TOKEN_INVALID');
    }
    if (String(decoded.meetingId) !== String(meeting._id)) {
      throw ApiError.forbidden('Meeting token mismatch', 'MEETING_MISMATCH');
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

  if (!participant) {
    throw ApiError.unauthorized('Valid meeting session or user session required', 'UNAUTHORIZED');
  }

  const allowedReasons = new Set(['tab_closed', 'page_unload', 'offline', 'explicit_leave']);
  const reason = allowedReasons.has(payload.reason) ? payload.reason : 'tab_closed';
  const result = await handleBeaconLeave(meeting, participant, {
    reason,
    socketId: typeof payload.socketId === 'string' ? payload.socketId : '',
    connectionId: typeof payload.connectionId === 'string' ? payload.connectionId : '',
  });
  res.json({ ok: true, data: result });
});

export const endMeeting = asyncHandler(async (req, res) => {
  const meeting = await meetingsService.endMeetingForAll(req.meeting, req.participant, req.user);
  res.json({ ok: true, data: { meeting } });
});

export const updateControls = asyncHandler(async (req, res) => {
  const actorIdentity = req.participant?.participantIdentity || `user:${req.user._id}`;
  const actorName = req.participant?.displayName || req.user?.name || 'Host';
  const meeting = await meetingsService.updateMeetingControls(
    req.meeting,
    actorIdentity,
    actorName,
    req.body
  );
  res.json({ ok: true, data: { meeting } });
});

export const getMeetingState = asyncHandler(async (req, res) => {
  const state = await meetingsService.getAuthoritativeMeetingState(
    req.meeting,
    req.participant,
    req.isModerator
  );
  res.json({ ok: true, data: state });
});

export const getMeetingHistory = asyncHandler(async (req, res) => {
  const meetings = await meetingsService.getUserMeetingHistory(
    req.user._id,
    String(req.query.q || ''),
    { includeArchived: req.query.includeArchived === '1' || req.query.includeArchived === 'true' }
  );
  res.json({ ok: true, data: { meetings } });
});

export const archiveMeeting = asyncHandler(async (req, res) => {
  const archived = req.body?.archived !== false;
  const result = await meetingsService.archiveMeetingForUser(
    req.params.code,
    req.user._id,
    archived
  );
  res.json({ ok: true, data: result });
});

export const deleteMeetingRecord = asyncHandler(async (req, res) => {
  const result = await meetingsService.deleteUserMeetingRecord(req.params.code, req.user._id);
  res.json({ ok: true, data: result });
});

export const getAuditEvents = asyncHandler(async (req, res) => {
  const events = await meetingsService.getMeetingAuditLog(req.meeting._id);
  res.json({ ok: true, data: { events } });
});

export const getMeetingSummary = asyncHandler(async (req, res) => {
  const data = await meetingsService.getMeetingSummaryData(req.params.code, req.user._id);
  res.json({ ok: true, data });
});

export const respondObserverRequest = asyncHandler(async (req, res) => {
  if (!req.user) {
    throw ApiError.unauthorized('Signed-in host account required to approve observer access');
  }
  const { sessionId, decision } = req.body;
  if (!['approve', 'deny'].includes(decision)) {
    throw ApiError.badRequest('decision must be approve or deny');
  }
  const session = await respondToMeetingObserverRequest({
    meetingCode: req.params.code,
    sessionId,
    decision,
    actorUser: req.user,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data: { supportSession: session } });
});

export const reportMeeting = asyncHandler(async (req, res) => {
  const result = await meetingsService.reportMeetingAbuse({
    rawCode: req.params.code,
    user: req.user || null,
    participant: req.participant || null,
    category: req.body?.category || 'abuse',
    details: req.body?.details || '',
    ipAddress: req.ip || '',
  });
  res.status(201).json({ ok: true, data: result });
});
