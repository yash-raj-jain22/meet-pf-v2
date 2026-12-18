import { asyncHandler } from '../../utils/asyncHandler.js';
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
