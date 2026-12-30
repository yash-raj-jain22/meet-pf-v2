import { TrackSource } from 'livekit-server-sdk';
import {
  MEETING_STATUS,
  PARTICIPANT_ROLE,
  PARTICIPANT_STATUS,
  PRESENCE_DEFAULTS,
  PRESENCE_STATE,
} from '../constants/index.js';
import { isLiveKitConfigured } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Meeting, MeetingParticipant, Recording } from '../database/models/index.js';
import { logMeetingAudit } from './auditService.js';
import {
  deleteLiveKitRoom,
  listLiveKitParticipants,
  syncLiveKitParticipantPermissions,
} from './livekitService.js';
import { stopActiveRecordingForMeeting } from './recordingLifecycleService.js';
import { getRawStoragePolicy } from './storage/storageConfigService.js';
import {
  emitToMeeting,
  emitToModerators,
  emitToWaitingRoom,
  getSocketIO,
  syncModeratorChannelMembership,
} from '../socket/emitter.js';

function readTimingEnv(key, fallback) {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getPresenceTimings() {
  return {
    heartbeatIntervalMs: readTimingEnv('PRESENCE_HEARTBEAT_INTERVAL_MS', PRESENCE_DEFAULTS.HEARTBEAT_INTERVAL_MS),
    staleHeartbeatMs: readTimingEnv('PRESENCE_STALE_HEARTBEAT_MS', PRESENCE_DEFAULTS.STALE_HEARTBEAT_MS),
    disconnectGraceMs: readTimingEnv('PRESENCE_DISCONNECT_GRACE_MS', PRESENCE_DEFAULTS.DISCONNECT_GRACE_MS),
    unloadGraceMs: readTimingEnv('PRESENCE_UNLOAD_GRACE_MS', PRESENCE_DEFAULTS.UNLOAD_GRACE_MS),
    hostGraceMs: readTimingEnv('PRESENCE_HOST_GRACE_MS', PRESENCE_DEFAULTS.HOST_RECONNECT_GRACE_MS),
    emptyRoomGraceMs: readTimingEnv('PRESENCE_EMPTY_ROOM_GRACE_MS', 120_000),
    sweepIntervalMs: readTimingEnv('PRESENCE_SWEEP_INTERVAL_MS', PRESENCE_DEFAULTS.SWEEP_INTERVAL_MS),
  };
}

async function resolveEmptyRoomGraceMs() {
  const envOverride = Number(process.env.PRESENCE_EMPTY_ROOM_GRACE_MS);
  if (Number.isFinite(envOverride) && envOverride > 0) return envOverride;
  const policy = await getRawStoragePolicy().catch(() => null);
  const sec = Number(policy?.emptyRoomGraceSeconds ?? 120);
  return Math.max(5, Math.min(1800, Number.isFinite(sec) ? sec : 120)) * 1000;
}

function clearEmptyRoomGrace(meeting) {
  if (!meeting) return false;
  const hadGrace = Boolean(meeting.emptyRoomGraceUntil || meeting.emptyRoomSince);
  if (hadGrace) {
    meeting.emptyRoomSince = null;
    meeting.emptyRoomGraceUntil = null;
    meeting.emptyRoomVersion = (meeting.emptyRoomVersion || 0) + 1;
  }
  return hadGrace;
}

export function isPrimaryHostParticipant(meeting, participant) {
  if (!meeting || !participant?.userId) return false;
  return String(meeting.hostId) === String(participant.userId);
}

function accumulateSessionDuration(participant, now = new Date()) {
  const anchor = participant.lastConnectedAt || participant.joinedAt;
  if (!anchor) return;
  const elapsedSec = Math.max(0, Math.round((now.getTime() - new Date(anchor).getTime()) / 1000));
  participant.totalDurationSec = (participant.totalDurationSec || 0) + elapsedSec;
  participant.lastConnectedAt = null;
}

export async function markParticipantConnecting(meeting, participant, { now = new Date() } = {}) {
  if (!participant) return participant;
  const wasConnected =
    participant.presenceState === PRESENCE_STATE.CONNECTED &&
    Array.isArray(participant.activeSocketIds) &&
    participant.activeSocketIds.length > 0;

  if (!wasConnected && participant.status === PARTICIPANT_STATUS.ADMITTED) {
    participant.presenceState = PRESENCE_STATE.JOINING;
  } else if (participant.status === PARTICIPANT_STATUS.WAITING) {
    participant.presenceState = PRESENCE_STATE.JOINING;
  }

  participant.lastHeartbeatAt = now;
  participant.lastConnectedAt = participant.lastConnectedAt || now;
  participant.disconnectedAt = null;
  participant.reconnectGraceUntil = null;
  participant.leftAt = null;
  participant.leftReason = '';
  participant.presenceVersion = (participant.presenceVersion || 0) + 1;
  await participant.save();

  clearEmptyRoomGrace(meeting);
  if (isPrimaryHostParticipant(meeting, participant) && meeting.hostReconnectGraceUntil) {
    meeting.hostDisconnectedAt = null;
    meeting.hostReconnectGraceUntil = null;
    meeting.lastActivityAt = now;
    await meeting.save();
  } else if (meeting) {
    meeting.lastActivityAt = now;
    await meeting.save();
  }

  return participant;
}

async function clearStaleScreenShareForParticipant(meeting, participant, { reason = 'disconnect' } = {}) {
  if (!meeting || !participant) return false;
  let cleared = false;

  if (participant.isScreenSharing) {
    participant.isScreenSharing = false;
    cleared = true;
  }

  if (meeting.screenSharePolicy?.activeSharerIdentity === participant.participantIdentity) {
    meeting.screenSharePolicy.activeSharerIdentity = '';
    meeting.screenSharePolicy.activeSharerConnectionId = '';
    await meeting.save();
    emitToMeeting(meeting.meetingCode, 'screenshare:stopped', {
      participantIdentity: participant.participantIdentity,
      reason,
    });
    cleared = true;
  }
  return cleared;
}

export async function registerSocketConnection(
  meeting,
  participant,
  socketOrMeta,
  { now = new Date() } = {}
) {
  if (!meeting || !participant) return null;

  const socketId = typeof socketOrMeta === 'string' ? socketOrMeta : socketOrMeta?.socketId || '';
  const connectionId =
    (typeof socketOrMeta === 'object' ? socketOrMeta?.connectionId : '') || socketId;

  const prevPresence = participant.presenceState;
  const prevStatus = participant.status;
  const hadHostGrace = Boolean(
    isPrimaryHostParticipant(meeting, participant) &&
      (meeting.hostReconnectGraceUntil || meeting.hostDisconnectedAt)
  );

  const io = getSocketIO();
  const nextConnections = (participant.activeConnections || []).filter((c) => {
    if (!c) return false;
    if (c.connectionId === connectionId) return false;
    if (c.socketId && io?.sockets?.sockets && !io.sockets.sockets.has(c.socketId)) return false;
    return true;
  });

  if (connectionId) {
    nextConnections.push({
      connectionId,
      socketId,
      joinedAt: now,
      lastSeenAt: now,
    });
  }

  const nextSockets = new Set(
    pruneDeadSockets(io, participant.activeSocketIds || []).filter((id) =>
      nextConnections.some((c) => c.socketId === id)
    )
  );
  if (socketId) nextSockets.add(socketId);

  // If the same browser tab refreshed, any previous screen-share from that tab is dead
  if (
    connectionId &&
    meeting.screenSharePolicy?.activeSharerIdentity === participant.participantIdentity &&
    (!meeting.screenSharePolicy.activeSharerConnectionId ||
      meeting.screenSharePolicy.activeSharerConnectionId === connectionId)
  ) {
    await clearStaleScreenShareForParticipant(meeting, participant, { reason: 'tab_refreshed' });
  }

  participant.activeConnections = nextConnections;
  participant.activeSocketIds = Array.from(nextSockets);
  if (participant.status === PARTICIPANT_STATUS.ADMITTED) {
    participant.presenceState = PRESENCE_STATE.CONNECTED;
    participant.lastConnectedAt = participant.lastConnectedAt || now;
  }
  participant.lastHeartbeatAt = now;
  participant.disconnectedAt = null;
  participant.reconnectGraceUntil = null;
  participant.leftAt = null;
  participant.leftReason = '';
  participant.presenceVersion = (participant.presenceVersion || 0) + 1;
  await participant.save();

  clearEmptyRoomGrace(meeting);
  if (isPrimaryHostParticipant(meeting, participant)) {
    meeting.hostDisconnectedAt = null;
    meeting.hostReconnectGraceUntil = null;
  }
  meeting.lastActivityAt = now;
  await meeting.save();

  if (participant.status === PARTICIPANT_STATUS.ADMITTED) {
    emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
    if (hadHostGrace || prevPresence === PRESENCE_STATE.RECONNECTING || prevPresence === PRESENCE_STATE.DISCONNECTED) {
      if (isPrimaryHostParticipant(meeting, participant) && hadHostGrace) {
        emitToMeeting(meeting.meetingCode, 'meeting:host_reconnected', {
          hostIdentity: participant.participantIdentity,
          hostName: participant.displayName,
        });
      }
      if (prevStatus !== PARTICIPANT_STATUS.ADMITTED) {
        emitToMeeting(meeting.meetingCode, 'participant:joined', { participant });
      }
    }
  }

  return participant;
}

export async function recordHeartbeat(meeting, participant, { connectionQuality, now = new Date() } = {}) {
  if (!meeting || !participant) return participant;
  if (
    participant.status === PARTICIPANT_STATUS.LEFT ||
    participant.status === PARTICIPANT_STATUS.REMOVED ||
    participant.status === PARTICIPANT_STATUS.BLOCKED ||
    participant.status === PARTICIPANT_STATUS.REJECTED ||
    participant.presenceState === PRESENCE_STATE.LEFT
  ) {
    return participant;
  }

  const prevPresence = participant.presenceState;
  const hadHostGrace = Boolean(
    isPrimaryHostParticipant(meeting, participant) &&
      (meeting.hostReconnectGraceUntil || meeting.hostDisconnectedAt)
  );

  participant.lastHeartbeatAt = now;
  if (
    participant.status === PARTICIPANT_STATUS.ADMITTED &&
    (prevPresence === PRESENCE_STATE.JOINING ||
      prevPresence === PRESENCE_STATE.RECONNECTING ||
      prevPresence === PRESENCE_STATE.DISCONNECTED)
  ) {
    participant.presenceState = PRESENCE_STATE.CONNECTED;
    participant.disconnectedAt = null;
    participant.reconnectGraceUntil = null;
    participant.leftAt = null;
    participant.leftReason = '';
    participant.lastConnectedAt = participant.lastConnectedAt || now;
  }

  if (connectionQuality && ['excellent', 'good', 'poor', 'lost', 'unknown'].includes(connectionQuality)) {
    participant.connectionQuality = connectionQuality;
  }
  await participant.save();

  clearEmptyRoomGrace(meeting);
  if (isPrimaryHostParticipant(meeting, participant) && hadHostGrace) {
    meeting.hostDisconnectedAt = null;
    meeting.hostReconnectGraceUntil = null;
  }
  meeting.lastActivityAt = now;
  await meeting.save();

  if (prevPresence !== participant.presenceState && participant.status === PARTICIPANT_STATUS.ADMITTED) {
    emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
    if (hadHostGrace) {
      emitToMeeting(meeting.meetingCode, 'meeting:host_reconnected', {
        hostIdentity: participant.participantIdentity,
        hostName: participant.displayName,
      });
    }
  }

  return participant;
}

function pruneDeadSockets(io, socketIds = []) {
  if (!io?.sockets?.sockets) return socketIds;
  return socketIds.filter((id) => io.sockets.sockets.has(id));
}

async function beginReconnectGrace(meeting, participant, { reason = '', unload = false, now = new Date() } = {}) {
  const timings = getPresenceTimings();
  const isHost = isPrimaryHostParticipant(meeting, participant);
  const graceMs = isHost
    ? timings.hostGraceMs
    : unload || participant.leftReason === 'tab_closed' || participant.leftReason === 'page_unload'
      ? timings.unloadGraceMs
      : timings.disconnectGraceMs;
  const deadline = new Date(now.getTime() + graceMs);

  participant.presenceState = unload ? PRESENCE_STATE.DISCONNECTED : PRESENCE_STATE.RECONNECTING;
  participant.disconnectedAt = participant.disconnectedAt || now;
  participant.reconnectGraceUntil =
    participant.reconnectGraceUntil && participant.reconnectGraceUntil < deadline
      ? participant.reconnectGraceUntil
      : deadline;
  if (reason) participant.leftReason = reason;
  participant.presenceVersion = (participant.presenceVersion || 0) + 1;
  await clearStaleScreenShareForParticipant(meeting, participant, { reason: reason || 'disconnect' });
  await participant.save();

  if (isHost) {
    meeting.hostDisconnectedAt = meeting.hostDisconnectedAt || now;
    meeting.hostReconnectGraceUntil = meeting.hostReconnectGraceUntil || deadline;
    await meeting.save();
    emitToMeeting(meeting.meetingCode, 'meeting:host_reconnecting', {
      hostIdentity: participant.participantIdentity,
      hostName: participant.displayName,
      graceUntil: meeting.hostReconnectGraceUntil,
    });
  }

  emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
  return participant;
}

export async function handleSocketDisconnected(io, socket, { now = new Date() } = {}) {
  const code = socket?.data?.meetingCode;
  const identity = socket?.data?.participantIdentity;
  const connectionId = socket?.data?.connectionId || socket?.id || '';
  if (!code || !identity) return null;

  const meeting = await Meeting.findOne({ meetingCode: code });
  if (!meeting) return null;

  const participant = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity: identity,
  });
  if (!participant) return null;

  const remaining = pruneDeadSockets(
    io,
    (participant.activeSocketIds || []).filter((id) => id !== socket.id)
  );
  participant.activeSocketIds = remaining;
  participant.activeConnections = (participant.activeConnections || []).filter(
    (c) =>
      c.socketId !== socket.id &&
      c.connectionId !== connectionId &&
      (!c.socketId || remaining.includes(c.socketId))
  );

  // If the disconnected tab owned an active screen-share, terminate screen share immediately
  // even if another tab for the same user stays open
  if (
    meeting.screenSharePolicy?.activeSharerIdentity === identity &&
    (!meeting.screenSharePolicy.activeSharerConnectionId ||
      meeting.screenSharePolicy.activeSharerConnectionId === connectionId ||
      remaining.length === 0)
  ) {
    await clearStaleScreenShareForParticipant(meeting, participant, { reason: 'sharer_disconnected' });
  }

  if (participant.status !== PARTICIPANT_STATUS.ADMITTED) {
    await participant.save();
    return participant;
  }

  if (remaining.length > 0) {
    await participant.save();
    emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
    return participant;
  }

  return beginReconnectGrace(meeting, participant, {
    reason: participant.leftReason || 'socket_disconnected',
    unload: participant.leftReason === 'tab_closed' || participant.leftReason === 'page_unload',
    now,
  });
}

export async function handleBeaconLeave(
  meeting,
  participant,
  { reason = 'tab_closed', socketId = '', connectionId = '', now = new Date() } = {}
) {
  if (!meeting || !participant) return { handled: false };

  if (participant.status === PARTICIPANT_STATUS.WAITING) {
    participant.status = PARTICIPANT_STATUS.LEFT;
    participant.presenceState = PRESENCE_STATE.LEFT;
    participant.leftAt = now;
    participant.leftReason = reason;
    participant.activeConnections = [];
    participant.activeSocketIds = [];
    await participant.save();
    emitToModerators(meeting.meetingCode, 'waiting:queue_updated', {
      waiting: await MeetingParticipant.find({
        meetingId: meeting._id,
        status: PARTICIPANT_STATUS.WAITING,
      }),
    });
    return { handled: true, leftImmediately: true };
  }

  if (participant.status !== PARTICIPANT_STATUS.ADMITTED) {
    return { handled: true, ignored: true };
  }

  if (reason === 'explicit_leave') {
    await finalizeParticipantDeparture(meeting, participant, { reason: 'left_button', now });
    return { handled: true, leftImmediately: true };
  }

  if (
    meeting.screenSharePolicy?.activeSharerIdentity === participant.participantIdentity &&
    (!connectionId ||
      !meeting.screenSharePolicy.activeSharerConnectionId ||
      meeting.screenSharePolicy.activeSharerConnectionId === connectionId)
  ) {
    await clearStaleScreenShareForParticipant(meeting, participant, { reason });
  }

  if (socketId || connectionId) {
    participant.activeSocketIds = (participant.activeSocketIds || []).filter((id) => id !== socketId);
    participant.activeConnections = (participant.activeConnections || []).filter(
      (c) => c.socketId !== socketId && c.connectionId !== connectionId
    );
  } else {
    participant.activeSocketIds = [];
    participant.activeConnections = [];
  }

  const io = getSocketIO();
  const stillOpenElsewhere = pruneDeadSockets(io, participant.activeSocketIds);
  participant.activeSocketIds = stillOpenElsewhere;
  participant.activeConnections = (participant.activeConnections || []).filter(
    (c) => !c.socketId || stillOpenElsewhere.includes(c.socketId)
  );
  if (stillOpenElsewhere.length > 0) {
    await participant.save();
    emitToMeeting(meeting.meetingCode, 'participant:updated', { participant });
    return { handled: true, multiTabStillOpen: true };
  }

  await beginReconnectGrace(meeting, participant, { reason, unload: true, now });
  return { handled: true, graceUntil: participant.reconnectGraceUntil };
}

export async function maybeFinalizeEmptyMeeting(meeting, { now = new Date() } = {}) {
  if (!meeting || meeting.status !== MEETING_STATUS.LIVE) return false;

  if (meeting.hostReconnectGraceUntil && new Date(meeting.hostReconnectGraceUntil) > now) {
    return false;
  }

  const activeCount = await MeetingParticipant.countDocuments({
    meetingId: meeting._id,
    status: { $in: [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING] },
  });
  if (activeCount > 0) {
    if (clearEmptyRoomGrace(meeting)) {
      await meeting.save();
    }
    return false;
  }

  // Enter the configured empty-room grace window rather than cutting off an active recording
  // on transient disconnects or quick refreshes; expiration is enforced by finalizeExpiredEmptyMeeting.
  const emptyGraceMs = await resolveEmptyRoomGraceMs();
  meeting.status = MEETING_STATUS.WAITING;
  meeting.screenSharePolicy.activeSharerIdentity = '';
  meeting.hostDisconnectedAt = null;
  meeting.hostReconnectGraceUntil = null;
  meeting.emptyRoomSince = meeting.emptyRoomSince || now;
  meeting.emptyRoomGraceUntil =
    meeting.emptyRoomGraceUntil || new Date(now.getTime() + emptyGraceMs);
  meeting.emptyRoomVersion = (meeting.emptyRoomVersion || 0) + 1;
  await meeting.save();

  emitToMeeting(meeting.meetingCode, 'meeting:controls_updated', {
    meeting: {
      id: meeting._id,
      meetingCode: meeting.meetingCode,
      status: meeting.status,
      recordingState: meeting.recordingState,
      screenSharePolicy: meeting.screenSharePolicy,
      emptyRoomGraceUntil: meeting.emptyRoomGraceUntil,
    },
    updatedBy: 'System',
  });
  return true;
}

export async function finalizeExpiredEmptyMeeting(meeting, { now = new Date() } = {}) {
  if (!meeting) return false;
  if (![MEETING_STATUS.WAITING, MEETING_STATUS.LIVE].includes(meeting.status)) return false;
  if (!meeting.emptyRoomGraceUntil || new Date(meeting.emptyRoomGraceUntil) > now) return false;
  if (meeting.hostReconnectGraceUntil && new Date(meeting.hostReconnectGraceUntil) > now) {
    return false;
  }

  const activeCount = await MeetingParticipant.countDocuments({
    meetingId: meeting._id,
    status: { $in: [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING] },
  });
  if (activeCount > 0) {
    clearEmptyRoomGrace(meeting);
    await meeting.save();
    return false;
  }

  // Version-guarded claim prevents ending a meeting if someone rejoined milliseconds earlier
  const claimed = await Meeting.findOneAndUpdate(
    {
      _id: meeting._id,
      status: { $in: [MEETING_STATUS.WAITING, MEETING_STATUS.LIVE] },
      emptyRoomVersion: meeting.emptyRoomVersion || 0,
      emptyRoomGraceUntil: { $ne: null, $lte: now },
    },
    {
      $set: {
        status: MEETING_STATUS.ENDING,
        endedAt: meeting.endedAt || now,
        emptyRoomSince: null,
        emptyRoomGraceUntil: null,
      },
      $inc: { emptyRoomVersion: 1 },
    },
    { new: true }
  );
  if (!claimed) return false;

  await stopActiveRecordingForMeeting(claimed, {
    reason: 'empty_room_timeout',
    actorName: 'System',
    now,
  });

  await deleteLiveKitRoom(claimed.livekitRoomName).catch(() => {});

  claimed.status = MEETING_STATUS.ENDED;
  claimed.endedAt = now;
  await claimed.save();

  emitToMeeting(claimed.meetingCode, 'meeting:ended', {
    meetingCode: claimed.meetingCode,
    endedBy: 'System (empty room timeout)',
  });
  emitToWaitingRoom(claimed.meetingCode, 'meeting:ended', {
    meetingCode: claimed.meetingCode,
    endedBy: 'System (empty room timeout)',
  });

  await logMeetingAudit({
    meetingId: claimed._id,
    actorIdentity: 'system:presence',
    actorName: 'System',
    action: 'meeting.ended',
    metadata: { reason: 'empty_room_timeout' },
  }).catch(() => {});

  return true;
}

export async function finalizeParticipantDeparture(
  meeting,
  participant,
  { reason = 'left_button', now = new Date() } = {}
) {
  if (!meeting || !participant) return null;
  if (
    participant.status === PARTICIPANT_STATUS.LEFT ||
    participant.status === PARTICIPANT_STATUS.REMOVED ||
    participant.status === PARTICIPANT_STATUS.BLOCKED
  ) {
    return participant;
  }

  accumulateSessionDuration(participant, now);

  participant.status = PARTICIPANT_STATUS.LEFT;
  participant.presenceState = PRESENCE_STATE.LEFT;
  participant.leftAt = now;
  participant.leftReason = reason;
  participant.isScreenSharing = false;
  participant.isHandRaised = false;
  participant.activeSocketIds = [];
  participant.activeConnections = [];
  participant.reconnectGraceUntil = null;
  participant.presenceVersion = (participant.presenceVersion || 0) + 1;
  await clearStaleScreenShareForParticipant(meeting, participant, { reason });
  await participant.save();

  emitToMeeting(meeting.meetingCode, 'participant:left', {
    participantIdentity: participant.participantIdentity,
    reason,
    leftAt: now.getTime(),
    presenceVersion: participant.presenceVersion,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: participant.participantIdentity,
    actorName: participant.displayName,
    action: 'participant.left',
    metadata: { reason },
  });

  if (!isPrimaryHostParticipant(meeting, participant) || !meeting.hostReconnectGraceUntil) {
    await maybeFinalizeEmptyMeeting(meeting, { now });
  }
  return participant;
}

async function resolveExpiredHostDeparture(meeting, now = new Date()) {
  if (!meeting || meeting.status !== MEETING_STATUS.LIVE) return;

  const hostParticipant = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    userId: meeting.hostId,
  });

  if (
    hostParticipant &&
    hostParticipant.status === PARTICIPANT_STATUS.ADMITTED &&
    hostParticipant.presenceState === PRESENCE_STATE.CONNECTED
  ) {
    meeting.hostDisconnectedAt = null;
    meeting.hostReconnectGraceUntil = null;
    await meeting.save();
    return;
  }

  if (hostParticipant && hostParticipant.status === PARTICIPANT_STATUS.ADMITTED) {
    await finalizeParticipantDeparture(meeting, hostParticipant, {
      reason: hostParticipant.leftReason || 'host_timeout',
      now,
    });
  }

  // Prefer transferring primary host ownership to the earliest active co-host
  const activeCohost = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    status: PARTICIPANT_STATUS.ADMITTED,
    role: PARTICIPANT_ROLE.COHOST,
    userId: { $ne: null },
  }).sort({ joinedAt: 1 });

  if (activeCohost) {
    meeting.originalHostId = meeting.originalHostId || meeting.hostId;
    meeting.hostId = activeCohost.userId;
    meeting.coHostIds = (meeting.coHostIds || []).filter(
      (id) => String(id) !== String(activeCohost.userId)
    );
    activeCohost.role = PARTICIPANT_ROLE.HOST;
    activeCohost.canSpeak = true;
    activeCohost.canShareVideo = true;
    activeCohost.canShareScreen = true;
    await activeCohost.save();

    if (hostParticipant && String(hostParticipant._id) !== String(activeCohost._id)) {
      hostParticipant.role = PARTICIPANT_ROLE.PARTICIPANT;
      await hostParticipant.save();
    }

    meeting.hostDisconnectedAt = null;
    meeting.hostReconnectGraceUntil = null;
    await meeting.save();

    await syncLiveKitParticipantPermissions({
      roomName: meeting.livekitRoomName,
      identity: activeCohost.participantIdentity,
      canSpeak: true,
      canShareVideo: true,
      canShareScreen: true,
      role: PARTICIPANT_ROLE.HOST,
    });

    await syncModeratorChannelMembership(meeting.meetingCode, {
      addIdentity: activeCohost.participantIdentity,
      removeIdentity: hostParticipant?.participantIdentity || '',
    });

    const admitted = await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.ADMITTED,
    }).sort({ joinedAt: 1 });

    emitToMeeting(meeting.meetingCode, 'meeting:host_transferred', {
      newHostIdentity: activeCohost.participantIdentity,
      previousHostIdentity: hostParticipant?.participantIdentity || '',
      reason: 'host_disconnect_timeout',
      meeting: {
        id: meeting._id,
        meetingCode: meeting.meetingCode,
        title: meeting.title,
        hostId: meeting.hostId,
        originalHostId: meeting.originalHostId,
        coHostIds: meeting.coHostIds,
        spotlightIdentity: meeting.spotlightIdentity || '',
        isLocked: meeting.isLocked,
        waitingRoomEnabled: meeting.waitingRoomEnabled,
        audioPolicy: meeting.audioPolicy,
        videoPolicy: meeting.videoPolicy,
        screenSharePolicy: meeting.screenSharePolicy,
        chatPolicy: meeting.chatPolicy,
        activitiesPolicy: meeting.activitiesPolicy,
        recordingPolicy: meeting.recordingPolicy || { mode: 'host_only' },
        recordingState: meeting.recordingState,
      },
      participants: admitted,
    });

    await logMeetingAudit({
      meetingId: meeting._id,
      actorIdentity: activeCohost.participantIdentity,
      actorName: activeCohost.displayName,
      action: 'meeting.host_transferred',
      metadata: { reason: 'host_disconnect_timeout' },
    });
    return;
  }

  meeting.hostDisconnectedAt = null;
  meeting.hostReconnectGraceUntil = null;
  await meeting.save();

  const remainingAdmitted = await MeetingParticipant.countDocuments({
    meetingId: meeting._id,
    status: PARTICIPANT_STATUS.ADMITTED,
  });

  if (remainingAdmitted > 0) {
    emitToMeeting(meeting.meetingCode, 'meeting:host_absent', {
      meetingCode: meeting.meetingCode,
    });
    emitToWaitingRoom(meeting.meetingCode, 'waiting:host_absent', {
      meetingCode: meeting.meetingCode,
    });
  } else {
    await maybeFinalizeEmptyMeeting(meeting, { now });
  }
}

export async function handleLiveKitPresenceEvent(event, { now = new Date() } = {}) {
  const roomName = event?.room?.name;
  if (!roomName) return null;

  const meeting = await Meeting.findOne({ livekitRoomName: roomName });
  if (!meeting) return null;

  const eventType = event.event;
  const identity = event.participant?.identity;

  if (eventType === 'participant_joined' && identity) {
    const p = await MeetingParticipant.findOne({
      meetingId: meeting._id,
      participantIdentity: identity,
    });
    if (!p || p.status !== PARTICIPANT_STATUS.ADMITTED || p.presenceState === PRESENCE_STATE.LEFT) {
      return null;
    }
    const eventTsMs = event?.createdAt ? Number(event.createdAt) * 1000 : 0;
    if (eventTsMs && p.leftAt && eventTsMs <= new Date(p.leftAt).getTime()) {
      return null;
    }

    const hadHostGrace = Boolean(
      isPrimaryHostParticipant(meeting, p) &&
        (meeting.hostReconnectGraceUntil || meeting.hostDisconnectedAt)
    );
    const hadEmptyGrace = clearEmptyRoomGrace(meeting);
    p.presenceState = PRESENCE_STATE.CONNECTED;
    p.lastHeartbeatAt = now;
    p.lastConnectedAt = p.lastConnectedAt || now;
    p.disconnectedAt = null;
    p.reconnectGraceUntil = null;
    p.leftAt = null;
    p.leftReason = '';
    p.presenceVersion = (p.presenceVersion || 0) + 1;
    await p.save();

    if (hadHostGrace) {
      meeting.hostDisconnectedAt = null;
      meeting.hostReconnectGraceUntil = null;
      await meeting.save();
      emitToMeeting(meeting.meetingCode, 'meeting:host_reconnected', {
        hostIdentity: p.participantIdentity,
        hostName: p.displayName,
      });
    } else if (hadEmptyGrace) {
      await meeting.save();
    }

    emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: p });
    return p;
  }

  if (eventType === 'participant_left' && identity) {
    const p = await MeetingParticipant.findOne({
      meetingId: meeting._id,
      participantIdentity: identity,
    });
    if (!p || p.status !== PARTICIPANT_STATUS.ADMITTED) return null;

    const io = getSocketIO();
    const liveSockets = pruneDeadSockets(io, p.activeSocketIds || []);
    p.activeSocketIds = liveSockets;
    p.activeConnections = (p.activeConnections || []).filter(
      (c) => !c.socketId || liveSockets.includes(c.socketId)
    );
    if (liveSockets.length > 0) {
      await clearStaleScreenShareForParticipant(meeting, p, { reason: 'livekit_disconnected' });
      await p.save();
      emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: p });
      return p;
    }

    return beginReconnectGrace(meeting, p, {
      reason: p.leftReason || 'livekit_disconnected',
      unload: p.leftReason === 'tab_closed' || p.leftReason === 'page_unload',
      now,
    });
  }

  if (eventType === 'track_unpublished' && identity) {
    const src = event.track?.source;
    const isScreen =
      src === TrackSource.SCREEN_SHARE ||
      src === 'SCREEN_SHARE' ||
      src === 'screen_share';
    if (isScreen && meeting.screenSharePolicy?.activeSharerIdentity === identity) {
      meeting.screenSharePolicy.activeSharerIdentity = '';
      meeting.screenSharePolicy.activeSharerConnectionId = '';
      await meeting.save();
      await MeetingParticipant.updateOne(
        { meetingId: meeting._id, participantIdentity: identity },
        { $set: { isScreenSharing: false } }
      );
      emitToMeeting(meeting.meetingCode, 'screenshare:stopped', {
        participantIdentity: identity,
      });
    }
    return { reconciledTrack: true };
  }

  if (eventType === 'room_finished') {
    const active = await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.ADMITTED,
    });
    const io = getSocketIO();
    for (const p of active) {
      const liveSockets = pruneDeadSockets(io, p.activeSocketIds || []);
      if (liveSockets.length === 0) {
        await finalizeParticipantDeparture(meeting, p, {
          reason: p.leftReason || 'room_finished',
          now,
        });
      }
    }
    return { finished: true };
  }

  return null;
}

let sweepInFlight = false;

export async function sweepStalePresence({ now = new Date(), checkLiveKit = true } = {}) {
  if (sweepInFlight) return { skipped: true };
  sweepInFlight = true;

  try {
    const timings = getPresenceTimings();
    const io = getSocketIO();
    const staleThreshold = new Date(now.getTime() - timings.staleHeartbeatMs);

    const liveKitPeersCache = new Map();
    const getLkPeersSet = async (meeting) => {
      if (!checkLiveKit || !isLiveKitConfigured() || !meeting?.livekitRoomName) return null;
      if (liveKitPeersCache.has(meeting.livekitRoomName)) {
        return liveKitPeersCache.get(meeting.livekitRoomName);
      }
      const list = await listLiveKitParticipants(meeting.livekitRoomName);
      const set = Array.isArray(list) ? new Set(list.map((p) => p.identity)) : null;
      liveKitPeersCache.set(meeting.livekitRoomName, set);
      return set;
    };

    // 1. Detect stale admitted participants (e.g., silent browser crash or restarted server)
    const staleCandidates = await MeetingParticipant.find({
      status: PARTICIPANT_STATUS.ADMITTED,
      presenceState: { $in: [PRESENCE_STATE.JOINING, PRESENCE_STATE.CONNECTED] },
      $or: [
        { lastHeartbeatAt: { $lte: staleThreshold } },
        { lastHeartbeatAt: null, updatedAt: { $lte: staleThreshold } },
      ],
    }).limit(100);

    let transitionedStale = 0;
    for (const p of staleCandidates) {
      const meeting = await Meeting.findById(p.meetingId);
      if (!meeting) continue;

      const liveSockets = pruneDeadSockets(io, p.activeSocketIds || []);
      if (liveSockets.length > 0) {
        p.activeSocketIds = liveSockets;
        p.lastHeartbeatAt = now;
        await p.save();
        continue;
      }

      const lkPeers = await getLkPeersSet(meeting);
      if (lkPeers && lkPeers.has(p.participantIdentity)) {
        p.lastHeartbeatAt = now;
        p.presenceState = PRESENCE_STATE.CONNECTED;
        await p.save();
        continue;
      }

      p.activeSocketIds = [];
      await beginReconnectGrace(meeting, p, { reason: 'heartbeat_timeout', unload: false, now });
      transitionedStale += 1;
    }

    // 2. Finalize participants whose reconnection grace window has expired
    const expiredGrace = await MeetingParticipant.find({
      status: PARTICIPANT_STATUS.ADMITTED,
      presenceState: { $in: [PRESENCE_STATE.RECONNECTING, PRESENCE_STATE.DISCONNECTED] },
      reconnectGraceUntil: { $ne: null, $lte: now },
    }).limit(100);

    let finalizedCount = 0;
    for (const p of expiredGrace) {
      const meeting = await Meeting.findById(p.meetingId);
      if (!meeting) continue;

      const liveSockets = pruneDeadSockets(io, p.activeSocketIds || []);
      if (liveSockets.length > 0) {
        p.activeSocketIds = liveSockets;
        p.presenceState = PRESENCE_STATE.CONNECTED;
        p.lastHeartbeatAt = now;
        p.disconnectedAt = null;
        p.reconnectGraceUntil = null;
        await p.save();
        continue;
      }

      const lkPeers = await getLkPeersSet(meeting);
      if (lkPeers && lkPeers.has(p.participantIdentity)) {
        p.presenceState = PRESENCE_STATE.CONNECTED;
        p.lastHeartbeatAt = now;
        p.disconnectedAt = null;
        p.reconnectGraceUntil = null;
        await p.save();
        emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: p });
        continue;
      }

      await finalizeParticipantDeparture(meeting, p, {
        reason: p.leftReason || 'timeout',
        now,
      });
      finalizedCount += 1;
    }

    // 3. Process expired host reconnect grace windows
    const hostExpiredMeetings = await Meeting.find({
      status: MEETING_STATUS.LIVE,
      hostReconnectGraceUntil: { $ne: null, $lte: now },
    }).limit(50);

    for (const m of hostExpiredMeetings) {
      await resolveExpiredHostDeparture(m, now);
    }

    // 4. End meetings & stop lingering Egress once the empty-room grace window expires
    const emptyGraceExpired = await Meeting.find({
      status: { $in: [MEETING_STATUS.WAITING, MEETING_STATUS.LIVE] },
      emptyRoomGraceUntil: { $ne: null, $lte: now },
    }).limit(50);

    let emptyGraceClosed = 0;
    for (const m of emptyGraceExpired) {
      const closed = await finalizeExpiredEmptyMeeting(m, { now });
      if (closed) emptyGraceClosed += 1;
    }

    return {
      transitionedStale,
      finalizedCount,
      hostExpired: hostExpiredMeetings.length,
      emptyGraceClosed,
    };
  } catch (err) {
    logger.error({ err }, 'Presence sweep error');
    return { error: err.message };
  } finally {
    sweepInFlight = false;
  }
}

let sweepTimer = null;

export function startPresenceSweeperLoop() {
  if (sweepTimer) return () => {};
  const { sweepIntervalMs } = getPresenceTimings();
  sweepTimer = setInterval(() => {
    sweepStalePresence().catch(() => {});
  }, sweepIntervalMs);
  sweepTimer.unref?.();

  return () => {
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  };
}
