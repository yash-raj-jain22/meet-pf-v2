import { PARTICIPANT_ROLE, PARTICIPANT_STATUS } from '../../constants/index.js';
import { MeetingParticipant } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { logMeetingAudit } from '../../services/auditService.js';
import {
  muteAllAudioInLiveKit,
  muteParticipantAudioInLiveKit,
  removeLiveKitParticipant,
  syncLiveKitParticipantPermissions,
} from '../../services/livekitService.js';
import {
  emitToMeeting,
  emitToModerators,
  emitToParticipant,
} from '../../socket/emitter.js';

export async function listParticipants(meetingId, isModerator) {
  const admitted = await MeetingParticipant.find({
    meetingId,
    status: PARTICIPANT_STATUS.ADMITTED,
  }).sort({ joinedAt: 1 });

  const waiting = isModerator
    ? await MeetingParticipant.find({
        meetingId,
        status: PARTICIPANT_STATUS.WAITING,
      }).sort({ createdAt: 1 })
    : [];

  return { admitted, waiting };
}

export async function admitParticipants(meeting, actor, { participantIdentity, admitAll }) {
  const filter = admitAll
    ? { meetingId: meeting._id, status: PARTICIPANT_STATUS.WAITING }
    : { meetingId: meeting._id, participantIdentity, status: PARTICIPANT_STATUS.WAITING };

  const waiting = await MeetingParticipant.find(filter);
  if (!waiting.length && !admitAll) {
    throw ApiError.notFound('Waiting participant not found');
  }

  const now = new Date();
  for (const p of waiting) {
    p.status = PARTICIPANT_STATUS.ADMITTED;
    p.presenceState = 'joining';
    p.joinedAt = p.joinedAt || now;
    p.lastConnectedAt = p.lastConnectedAt || now;
    p.lastHeartbeatAt = now;
    await p.save();

    emitToParticipant(meeting.meetingCode, p.participantIdentity, 'participant:admitted', {
      meetingCode: meeting.meetingCode,
      participant: p,
    });
    emitToMeeting(meeting.meetingCode, 'participant:joined', { participant: p });
  }

  emitToModerators(meeting.meetingCode, 'waiting:queue_updated', {
    waiting: await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.WAITING,
    }),
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: admitAll ? 'waiting_room.admit_all' : 'waiting_room.admit',
    targetIdentity: participantIdentity || '',
    metadata: { count: waiting.length },
  });

  return { admittedCount: waiting.length };
}

export async function rejectParticipant(meeting, actor, participantIdentity) {
  const p = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity,
    status: PARTICIPANT_STATUS.WAITING,
  });
  if (!p) throw ApiError.notFound('Waiting participant not found');

  p.status = PARTICIPANT_STATUS.REJECTED;
  await p.save();

  emitToParticipant(meeting.meetingCode, p.participantIdentity, 'participant:rejected', {
    meetingCode: meeting.meetingCode,
  });

  emitToModerators(meeting.meetingCode, 'waiting:queue_updated', {
    waiting: await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.WAITING,
    }),
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'waiting_room.reject',
    targetIdentity: participantIdentity,
  });
}

export async function muteParticipant(meeting, actor, targetIdentity) {
  const target = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: targetIdentity,
    status: PARTICIPANT_STATUS.ADMITTED,
  });
  if (!target) throw ApiError.notFound('Participant not found');

  target.isMuted = true;
  await target.save();

  await muteParticipantAudioInLiveKit(meeting.livekitRoomName, targetIdentity);

  emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: target });
  emitToParticipant(meeting.meetingCode, targetIdentity, 'host:muted_you', {
    by: actor.name,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'participant.muted',
    targetIdentity,
  });

  return target;
}

export async function muteAllParticipants(meeting, actor, { restrictUnmute = false } = {}) {
  const targets = await MeetingParticipant.find({
    meetingId: meeting._id,
    status: PARTICIPANT_STATUS.ADMITTED,
    participantIdentity: { $ne: actor.identity },
    role: { $nin: [PARTICIPANT_ROLE.HOST, PARTICIPANT_ROLE.COHOST] },
  });

  for (const t of targets) {
    t.isMuted = true;
    if (restrictUnmute) t.canSpeak = false;
    await t.save();
    if (restrictUnmute) {
      await syncLiveKitParticipantPermissions({
        roomName: meeting.livekitRoomName,
        identity: t.participantIdentity,
        canSpeak: false,
        canShareVideo: t.canShareVideo,
        canShareScreen: t.canShareScreen,
        role: t.role,
      });
    }
  }

  if (restrictUnmute) {
    meeting.audioPolicy.allowSelfUnmute = false;
    await meeting.save();
  }

  await muteAllAudioInLiveKit(meeting.livekitRoomName, actor.identity);

  const admitted = await MeetingParticipant.find({
    meetingId: meeting._id,
    status: PARTICIPANT_STATUS.ADMITTED,
  });
  emitToMeeting(meeting.meetingCode, 'host:mute_all', {
    by: actor.name,
    restrictUnmute,
    participants: admitted,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'meeting.mute_all',
    metadata: { restrictUnmute },
  });
}

export async function updateParticipantPermissions(meeting, actor, targetIdentity, perms) {
  const target = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: targetIdentity,
  });
  if (!target) throw ApiError.notFound('Participant not found');

  if (perms.canSpeak !== undefined) {
    target.canSpeak = perms.canSpeak;
    if (!perms.canSpeak) {
      target.isMuted = true;
      await muteParticipantAudioInLiveKit(meeting.livekitRoomName, targetIdentity);
    }
  }
  if (perms.canShareVideo !== undefined) {
    target.canShareVideo = perms.canShareVideo;
    if (!perms.canShareVideo) target.isCameraOff = true;
  }
  if (perms.canShareScreen !== undefined) {
    target.canShareScreen = perms.canShareScreen;
  }
  await target.save();

  await syncLiveKitParticipantPermissions({
    roomName: meeting.livekitRoomName,
    identity: targetIdentity,
    canSpeak: target.canSpeak,
    canShareVideo: target.canShareVideo,
    canShareScreen: target.canShareScreen,
    role: target.role,
  });

  emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: target });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'participant.permissions_updated',
    targetIdentity,
    metadata: perms,
  });

  return target;
}

export async function updateParticipantRole(meeting, actor, targetIdentity, role) {
  if (String(meeting.hostId) !== String(actor.userId || '')) {
    throw ApiError.forbidden('Only the primary host can promote or demote co-hosts', 'PRIMARY_HOST_ONLY');
  }
  const target = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: targetIdentity,
  });
  if (!target || !target.userId) {
    throw ApiError.badRequest('Only authenticated participants can be promoted to co-host');
  }
  if (String(target.userId) === String(meeting.hostId)) {
    throw ApiError.badRequest('Cannot change the primary host role directly');
  }

  target.role = role;
  if (role === PARTICIPANT_ROLE.COHOST) {
    target.canSpeak = true;
    target.canShareVideo = true;
    target.canShareScreen = true;
    if (!meeting.coHostIds.some((id) => String(id) === String(target.userId))) {
      meeting.coHostIds.push(target.userId);
    }
  } else {
    meeting.coHostIds = meeting.coHostIds.filter((id) => String(id) !== String(target.userId));
  }

  await Promise.all([target.save(), meeting.save()]);
  await syncLiveKitParticipantPermissions({
    roomName: meeting.livekitRoomName,
    identity: targetIdentity,
    canSpeak: target.canSpeak,
    canShareVideo: target.canShareVideo,
    canShareScreen: target.canShareScreen,
    role: target.role,
  });

  emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: target });
  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'participant.role_changed',
    targetIdentity,
    metadata: { role },
  });

  return target;
}

export async function transferHost(meeting, actor, targetIdentity) {
  if (String(meeting.hostId) !== String(actor.userId || '')) {
    throw ApiError.forbidden('Only the current host can transfer host ownership');
  }

  const target = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: targetIdentity,
    status: PARTICIPANT_STATUS.ADMITTED,
  });
  if (!target || !target.userId) {
    throw ApiError.badRequest('Host can only be transferred to an admitted signed-in participant');
  }

  const oldHost = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    userId: meeting.hostId,
  });

  meeting.hostId = target.userId;
  meeting.coHostIds = meeting.coHostIds.filter((id) => String(id) !== String(target.userId));
  target.role = PARTICIPANT_ROLE.HOST;
  target.canSpeak = true;
  target.canShareVideo = true;
  target.canShareScreen = true;

  if (oldHost) {
    oldHost.role = PARTICIPANT_ROLE.PARTICIPANT;
    await oldHost.save();
  }
  await Promise.all([meeting.save(), target.save()]);

  emitToMeeting(meeting.meetingCode, 'meeting:host_transferred', {
    newHostIdentity: targetIdentity,
    participants: await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.ADMITTED,
    }),
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: 'meeting.host_transferred',
    targetIdentity,
  });

  return target;
}

export async function removeParticipant(meeting, actor, targetIdentity, { blockRejoin = false } = {}) {
  const target = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: targetIdentity,
  });
  if (!target) throw ApiError.notFound('Participant not found');

  if (String(target.userId || '') === String(meeting.hostId)) {
    throw ApiError.forbidden('Cannot remove the primary host');
  }

  target.status = blockRejoin ? PARTICIPANT_STATUS.BLOCKED : PARTICIPANT_STATUS.REMOVED;
  target.leftAt = new Date();
  target.isScreenSharing = false;
  await target.save();

  if (blockRejoin) {
    if (target.userId && !meeting.blockedUserIds.some((id) => String(id) === String(target.userId))) {
      meeting.blockedUserIds.push(target.userId);
    }
    if (target.guestKey && !meeting.blockedGuestKeys.includes(target.guestKey)) {
      meeting.blockedGuestKeys.push(target.guestKey);
    }
    await meeting.save();
  }

  await removeLiveKitParticipant(meeting.livekitRoomName, targetIdentity);

  emitToParticipant(meeting.meetingCode, targetIdentity, 'participant:removed', {
    blockRejoin,
    by: actor.name,
  });
  emitToMeeting(meeting.meetingCode, 'participant:left', {
    participantIdentity: targetIdentity,
    removed: true,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: actor.identity,
    actorName: actor.name,
    action: blockRejoin ? 'participant.blocked' : 'participant.removed',
    targetIdentity,
  });
}
