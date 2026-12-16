import { asyncHandler } from '../../utils/asyncHandler.js';
import * as participantsService from './participants.service.js';

function getActor(req) {
  return {
    identity: req.participant?.participantIdentity || `user:${req.user._id}`,
    name: req.participant?.displayName || req.user?.name || 'Host',
    userId: req.user?._id || req.participant?.userId,
  };
}

export const list = asyncHandler(async (req, res) => {
  const data = await participantsService.listParticipants(req.meeting._id, req.isModerator);
  res.json({ ok: true, data });
});

export const admit = asyncHandler(async (req, res) => {
  const data = await participantsService.admitParticipants(req.meeting, getActor(req), req.body);
  res.json({ ok: true, data });
});

export const reject = asyncHandler(async (req, res) => {
  await participantsService.rejectParticipant(
    req.meeting,
    getActor(req),
    req.body.participantIdentity
  );
  res.json({ ok: true, data: { rejected: true } });
});

export const muteOne = asyncHandler(async (req, res) => {
  const participant = await participantsService.muteParticipant(
    req.meeting,
    getActor(req),
    req.params.identity
  );
  res.json({ ok: true, data: { participant } });
});

export const muteAll = asyncHandler(async (req, res) => {
  await participantsService.muteAllParticipants(req.meeting, getActor(req), req.body);
  res.json({ ok: true, data: { mutedAll: true } });
});

export const updatePermissions = asyncHandler(async (req, res) => {
  const participant = await participantsService.updateParticipantPermissions(
    req.meeting,
    getActor(req),
    req.params.identity,
    req.body
  );
  res.json({ ok: true, data: { participant } });
});

export const updateRole = asyncHandler(async (req, res) => {
  const participant = await participantsService.updateParticipantRole(
    req.meeting,
    getActor(req),
    req.params.identity,
    req.body.role
  );
  res.json({ ok: true, data: { participant } });
});

export const transferHost = asyncHandler(async (req, res) => {
  const participant = await participantsService.transferHost(
    req.meeting,
    getActor(req),
    req.body.targetIdentity
  );
  res.json({ ok: true, data: { participant } });
});

export const removeOne = asyncHandler(async (req, res) => {
  await participantsService.removeParticipant(
    req.meeting,
    getActor(req),
    req.params.identity,
    req.body
  );
  res.json({ ok: true, data: { removed: true } });
});
