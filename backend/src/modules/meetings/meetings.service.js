import bcrypt from 'bcryptjs';
import {
  ACCESS_POLICY,
  AVATAR_PALETTE,
  JOB_TYPE,
  MEETING_STATUS,
  PARTICIPANT_ROLE,
  PARTICIPANT_STATUS,
  SCREEN_SHARE_POLICY,
} from '../../constants/index.js';
import { env, isLiveKitConfigured } from '../../config/env.js';
import {
  BreakoutRoom,
  ChatMessage,
  Meeting,
  MeetingAuditEvent,
  MeetingInvitation,
  MeetingNote,
  MeetingParticipant,
  MeetingTemplate,
  Poll,
  PollResponse,
  Question,
  Recording,
  ScheduledMeeting,
  Transcript,
  User,
} from '../../database/models/index.js';
import { deleteCloudinaryAsset } from '../../services/cloudinaryService.js';
import { ApiError } from '../../utils/ApiError.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { generateMeetingCode, normalizeMeetingCode } from '../../utils/meetingCode.js';
import {
  deleteLiveKitRoom,
  ensureLiveKitRoom,
  generateLiveKitParticipantToken,
  stopLiveKitEgress,
  syncLiveKitParticipantPermissions,
} from '../../services/livekitService.js';
import { signMeetingSessionToken } from '../../services/tokenService.js';
import { logMeetingAudit } from '../../services/auditService.js';
import {
  finalizeParticipantDeparture,
  markParticipantConnecting,
} from '../../services/presenceService.js';
import { reconcileActiveRecording } from '../recordings/recordings.routes.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import {
  emitToMeeting,
  emitToModerators,
  emitToOwnerRadar,
  emitToParticipant,
  emitToWaitingRoom,
} from '../../socket/emitter.js';
import {
  getPlatformEmergencyPolicy,
  recordSecurityEvent,
} from '../../services/owner/securityService.js';

async function generateUniqueCode() {
  for (let i = 0; i < 10; i += 1) {
    const code = generateMeetingCode();
    const exists = await Meeting.exists({ meetingCode: code });
    if (!exists) return code;
  }
  return generateMeetingCode();
}

function sameId(a, b) {
  if (!a || !b) return false;
  return String(a._id || a) === String(b._id || b);
}

export function serializeMeetingPublic(meeting, hostUser = null, currentUser = null) {
  const isHost = Boolean(currentUser && sameId(meeting.hostId, currentUser._id));
  const isModerator =
    isHost ||
    Boolean(currentUser && meeting.coHostIds.some((id) => sameId(id, currentUser._id)));
  return {
    id: meeting._id,
    meetingCode: meeting.meetingCode,
    title: meeting.title,
    description: meeting.description,
    type: meeting.type,
    status: meeting.status,
    hasPasscode: meeting.hasPasscode,
    accessPolicy: meeting.accessPolicy,
    waitingRoomEnabled: meeting.waitingRoomEnabled,
    joinBeforeHost: meeting.joinBeforeHost,
    isLocked: meeting.isLocked,
    isHost,
    isModerator,
    host: hostUser
      ? { id: hostUser._id, name: hostUser.name, avatarColor: hostUser.avatarColor }
      : undefined,
    startedAt: meeting.startedAt,
    endedAt: meeting.endedAt,
    expiresAt: meeting.expiresAt,
  };
}

export function serializeMeetingFull(meeting) {
  return {
    id: meeting._id,
    meetingCode: meeting.meetingCode,
    title: meeting.title,
    description: meeting.description,
    type: meeting.type,
    status: meeting.status,
    hostId: meeting.hostId,
    originalHostId: meeting.originalHostId || meeting.hostId,
    coHostIds: meeting.coHostIds,
    spotlightIdentity: meeting.spotlightIdentity || '',
    livekitRoomName: meeting.livekitRoomName,
    hasPasscode: meeting.hasPasscode,
    accessPolicy: meeting.accessPolicy,
    waitingRoomEnabled: meeting.waitingRoomEnabled,
    joinBeforeHost: meeting.joinBeforeHost,
    isLocked: meeting.isLocked,
    audioPolicy: meeting.audioPolicy,
    videoPolicy: meeting.videoPolicy,
    screenSharePolicy: meeting.screenSharePolicy,
    chatPolicy: meeting.chatPolicy,
    activitiesPolicy: meeting.activitiesPolicy,
    recordingPolicy: meeting.recordingPolicy || { mode: 'host_only' },
    recordingState: meeting.recordingState,
    activeRecordingId: meeting.activeRecordingId,
    startedAt: meeting.startedAt,
    endedAt: meeting.endedAt,
  };
}

export async function createMeeting(user, payload = {}) {
  const emergencyPolicy = await getPlatformEmergencyPolicy();
  if (emergencyPolicy.disableMeetingCreation && user?.role !== 'owner') {
    throw ApiError.forbidden(
      'New meeting creation is temporarily paused by platform administration.',
      'MEETING_CREATION_DISABLED'
    );
  }

  const isPersonal = payload.type === 'personal';
  if (isPersonal) {
    // Reuse active personal meeting or create/reactivate personal meeting room
    const existingPersonal = await Meeting.findOne({
      meetingCode: user.personalMeetingCode,
      hostId: user._id,
    });
    if (existingPersonal && existingPersonal.status !== MEETING_STATUS.ENDED) {
      return existingPersonal;
    }
    if (existingPersonal && existingPersonal.status === MEETING_STATUS.ENDED) {
      existingPersonal.status = MEETING_STATUS.WAITING;
      existingPersonal.endedAt = null;
      existingPersonal.startedAt = null;
      existingPersonal.isLocked = false;
      await existingPersonal.save();
      await ensureLiveKitRoom(existingPersonal.livekitRoomName, {
        meetingCode: existingPersonal.meetingCode,
      });
      return existingPersonal;
    }
  }

  let templateSettings = {};
  if (payload.templateId) {
    const tpl = await MeetingTemplate.findOne({ _id: payload.templateId, userId: user._id });
    if (tpl) templateSettings = tpl.settings || {};
  }

  const meetingCode = isPersonal ? user.personalMeetingCode : await generateUniqueCode();
  const passcodeHash = payload.passcode ? await bcrypt.hash(payload.passcode, 10) : '';

  const meeting = await Meeting.create({
    meetingCode,
    title: payload.title || (isPersonal ? `${user.name}'s Personal Room` : 'Instant Meeting'),
    description: payload.description || '',
    hostId: user._id,
    originalHostId: user._id,
    type: isPersonal ? 'personal' : 'instant',
    status: MEETING_STATUS.WAITING,
    livekitRoomName: `meridian-${meetingCode}-${randomToken(3)}`,
    hasPasscode: Boolean(payload.passcode),
    passcodeHash,
    accessPolicy: payload.accessPolicy || templateSettings.accessPolicy || ACCESS_POLICY.OPEN,
    waitingRoomEnabled:
      payload.waitingRoomEnabled !== undefined
        ? Boolean(payload.waitingRoomEnabled)
        : Boolean(templateSettings.waitingRoomEnabled),
    joinBeforeHost:
      payload.joinBeforeHost !== undefined
        ? payload.joinBeforeHost
        : templateSettings.joinBeforeHost !== undefined
          ? templateSettings.joinBeforeHost
          : true,
    audioPolicy: {
      muteOnEntry:
        payload.muteOnEntry !== undefined
          ? Boolean(payload.muteOnEntry)
          : Boolean(templateSettings.muteOnEntry),
      allowSelfUnmute: true,
    },
    videoPolicy: {
      allowVideo: true,
      defaultVideoOn:
        payload.defaultVideoOn !== undefined
          ? payload.defaultVideoOn
          : templateSettings.defaultVideoOn !== undefined
            ? templateSettings.defaultVideoOn
            : true,
      defaultQuality: user.preferences?.video?.defaultQuality || 'auto',
    },
    screenSharePolicy: {
      mode:
        payload.screenShareMode ||
        templateSettings.screenShareMode ||
        SCREEN_SHARE_POLICY.EVERYONE,
    },
    chatPolicy: {
      enabled:
        payload.chatEnabled !== undefined
          ? payload.chatEnabled
          : templateSettings.chatEnabled !== undefined
            ? templateSettings.chatEnabled
            : true,
      allowPrivate:
        payload.allowPrivateChat !== undefined
          ? payload.allowPrivateChat
          : templateSettings.allowPrivateChat !== undefined
            ? templateSettings.allowPrivateChat
            : true,
      allowAttachments: true,
      announcementsOnly: false,
    },
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  await ensureLiveKitRoom(meeting.livekitRoomName, { meetingCode: meeting.meetingCode });
  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: `user:${user._id}`,
    actorName: user.name,
    action: 'meeting.created',
    metadata: { type: meeting.type },
  });

  emitToOwnerRadar('owner:radar_updated', {
    meetingCode: meeting.meetingCode,
    status: meeting.status,
  });

  return meeting;
}

export async function lookupMeetingByCode(rawCode, currentUser = null) {
  const code = normalizeMeetingCode(rawCode);
  let meeting = await Meeting.findOne({ meetingCode: code }).sort({ createdAt: -1 });

  // If this code belongs to a ScheduledMeeting whose Meeting instance hasn't been materialized yet, materialize it lazily
  if (!meeting) {
    const scheduled = await ScheduledMeeting.findOne({
      meetingCode: code,
      status: 'upcoming',
    }).select('+settings.passcodeHash');

    if (scheduled) {
      meeting = await Meeting.create({
        meetingCode: scheduled.meetingCode,
        title: scheduled.title,
        description: scheduled.description,
        hostId: scheduled.hostId,
        originalHostId: scheduled.hostId,
        type: 'scheduled',
        status: MEETING_STATUS.SCHEDULED,
        livekitRoomName: `meridian-${scheduled.meetingCode}-${randomToken(3)}`,
        scheduledMeetingId: scheduled._id,
        hasPasscode: scheduled.settings.hasPasscode,
        passcodeHash: scheduled.settings.passcodeHash || '',
        accessPolicy: scheduled.settings.accessPolicy,
        waitingRoomEnabled: scheduled.settings.waitingRoomEnabled,
        joinBeforeHost: scheduled.settings.joinBeforeHost,
        audioPolicy: {
          muteOnEntry: scheduled.settings.muteOnEntry,
          allowSelfUnmute: true,
        },
        videoPolicy: {
          allowVideo: true,
          defaultVideoOn: scheduled.settings.defaultVideoOn,
        },
        screenSharePolicy: {
          mode: scheduled.settings.screenShareMode,
        },
      });
      scheduled.activeMeetingId = meeting._id;
      await scheduled.save();
    } else {
      // Check if it's a user's personal meeting code
      const owner = await User.findOne({ personalMeetingCode: code, isActive: true });
      if (owner) {
        meeting = await createMeeting(owner, { type: 'personal' });
      }
    }
  }

  if (!meeting) {
    throw ApiError.notFound('No meeting found with that code or link', 'MEETING_NOT_FOUND');
  }

  if (meeting.expiresAt && meeting.expiresAt < new Date() && meeting.type !== 'personal') {
    throw ApiError.forbidden('This meeting link has expired', 'MEETING_EXPIRED');
  }

  if (meeting.status === MEETING_STATUS.SUSPENDED) {
    throw ApiError.forbidden('This meeting has been suspended by platform administration', 'MEETING_SUSPENDED');
  }

  const isPrivileged =
    currentUser?.role === 'owner' ||
    (currentUser && sameId(meeting.hostId, currentUser._id)) ||
    (currentUser && meeting.coHostIds.some((id) => sameId(id, currentUser._id)));
  const emergencyPolicy = await getPlatformEmergencyPolicy();
  if (!isPrivileged && (meeting.publicLinkDisabled || emergencyPolicy.disablePublicLinks)) {
    if (meeting.accessPolicy === ACCESS_POLICY.OPEN || meeting.publicLinkDisabled) {
      throw ApiError.forbidden('Public meeting link joining is currently disabled', 'PUBLIC_LINKS_DISABLED');
    }
  }

  const host = await User.findById(meeting.hostId).select('name avatarColor');
  const admittedCount = await MeetingParticipant.countDocuments({
    meetingId: meeting._id,
    status: PARTICIPANT_STATUS.ADMITTED,
  });

  return {
    meeting: serializeMeetingPublic(meeting, host, currentUser),
    admittedCount,
    livekitConfigured: isLiveKitConfigured(),
  };
}

export async function joinMeeting({ rawCode, user = null, payload = {} }) {
  const code = normalizeMeetingCode(rawCode);
  // Trigger lazy lookup if scheduled or personal
  await lookupMeetingByCode(code, user);

  const meeting = await Meeting.findOne({ meetingCode: code }).select('+passcodeHash');
  if (!meeting) throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');

  if (meeting.status === MEETING_STATUS.ENDED || meeting.status === MEETING_STATUS.CANCELLED) {
    throw ApiError.forbidden('This meeting has already ended', 'MEETING_ENDED');
  }
  if (meeting.status === MEETING_STATUS.SUSPENDED) {
    throw ApiError.forbidden('This meeting is currently suspended by platform administration', 'MEETING_SUSPENDED');
  }
  if (user && (user.suspendedAt || (user.lockedUntil && new Date(user.lockedUntil) > new Date()))) {
    throw ApiError.forbidden('Your account is currently suspended or locked', 'ACCOUNT_SUSPENDED');
  }

  if (meeting.expiresAt && meeting.expiresAt < new Date() && meeting.type !== 'personal') {
    throw ApiError.forbidden('This meeting has expired', 'MEETING_EXPIRED');
  }

  const isHost = Boolean(user && sameId(meeting.hostId, user._id));
  const isCoHost = Boolean(user && meeting.coHostIds.some((id) => sameId(id, user._id)));
  const isModerator = Boolean(isHost || isCoHost);

  if (!isModerator) {
    const emergencyPolicy = await getPlatformEmergencyPolicy();
    if (meeting.publicLinkDisabled || (emergencyPolicy.disablePublicLinks && meeting.accessPolicy === ACCESS_POLICY.OPEN)) {
      throw ApiError.forbidden('Public meeting links are disabled for this session', 'PUBLIC_LINKS_DISABLED');
    }
    if (meeting.isLocked) {
      throw ApiError.forbidden('This meeting is locked by the host', 'MEETING_LOCKED');
    }

    if (meeting.accessPolicy === ACCESS_POLICY.AUTHENTICATED_ONLY && !user) {
      throw ApiError.unauthorized(
        'This meeting requires signing in with a Meridian account',
        'AUTH_REQUIRED_FOR_MEETING'
      );
    }

    if (meeting.accessPolicy === ACCESS_POLICY.INVITE_ONLY) {
      let invited = false;
      if (user) {
        const inv = await MeetingInvitation.findOne({
          $or: [{ meetingId: meeting._id }, { scheduledMeetingId: meeting.scheduledMeetingId }],
          email: user.email,
        });
        invited = Boolean(inv);
      } else if (payload.invitationToken) {
        const inv = await MeetingInvitation.findOne({
          $or: [{ meetingId: meeting._id }, { scheduledMeetingId: meeting.scheduledMeetingId }],
          tokenHash: sha256(payload.invitationToken),
        });
        invited = Boolean(inv);
      }
      if (!invited) {
        throw ApiError.forbidden('This meeting is restricted to invited participants', 'INVITE_REQUIRED');
      }
    }

    if (meeting.hasPasscode && meeting.passcodeHash) {
      if (!payload.passcode) {
        throw ApiError.forbidden('Meeting passcode is required', 'PASSCODE_REQUIRED');
      }
      const passcodeOk = await bcrypt.compare(payload.passcode, meeting.passcodeHash);
      if (!passcodeOk) {
        throw ApiError.forbidden('Incorrect meeting passcode', 'INVALID_PASSCODE');
      }
    }
  }

  const guestKey = user ? '' : payload.guestKey || randomToken(8);
  const participantIdentity = user ? `user:${user._id}` : `guest:${guestKey}`;
  const displayName = (user ? user.name : payload.displayName || 'Guest').trim();

  // Enforce blocked participants
  if (
    (user && meeting.blockedUserIds.some((id) => String(id) === String(user._id))) ||
    (!user && guestKey && meeting.blockedGuestKeys.includes(guestKey))
  ) {
    throw ApiError.forbidden('You are blocked from rejoining this meeting', 'PARTICIPANT_BLOCKED');
  }

  let role = PARTICIPANT_ROLE.PARTICIPANT;
  if (isHost) role = PARTICIPANT_ROLE.HOST;
  else if (isCoHost) role = PARTICIPANT_ROLE.COHOST;
  else if (!user) role = PARTICIPANT_ROLE.GUEST;

  // Check joinBeforeHost and waitingRoomEnabled
  const hostHasNotStarted =
    !isModerator &&
    !meeting.joinBeforeHost &&
    meeting.status !== MEETING_STATUS.LIVE;
  const shouldWait = !isModerator && (meeting.waitingRoomEnabled || hostHasNotStarted);

  let existingParticipant = await MeetingParticipant.findOne({
    meetingId: meeting._id,
    participantIdentity,
  });

  if (existingParticipant?.status === PARTICIPANT_STATUS.BLOCKED) {
    throw ApiError.forbidden('You are blocked from rejoining this meeting', 'PARTICIPANT_BLOCKED');
  }

  const targetStatus = shouldWait
    ? existingParticipant?.status === PARTICIPANT_STATUS.ADMITTED
      ? PARTICIPANT_STATUS.ADMITTED
      : PARTICIPANT_STATUS.WAITING
    : PARTICIPANT_STATUS.ADMITTED;

  const canSpeak = isModerator || meeting.audioPolicy.allowSelfUnmute;
  const canShareVideo = isModerator || meeting.videoPolicy.allowVideo;
  const canShareScreen =
    isModerator ||
    meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.EVERYONE ||
    (meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.SELECTED &&
      meeting.screenSharePolicy.allowedSharerIdentities.includes(participantIdentity));

  if (!existingParticipant) {
    const count = await MeetingParticipant.countDocuments({ meetingId: meeting._id });
    existingParticipant = await MeetingParticipant.create({
      meetingId: meeting._id,
      participantIdentity,
      userId: user ? user._id : null,
      guestKey,
      displayName,
      avatarColor: user?.avatarColor || AVATAR_PALETTE[count % AVATAR_PALETTE.length],
      role,
      status: targetStatus,
      isMuted: Boolean(meeting.audioPolicy.muteOnEntry && !isModerator),
      isCameraOff: !meeting.videoPolicy.defaultVideoOn,
      canSpeak,
      canShareVideo,
      canShareScreen,
      joinedAt: targetStatus === PARTICIPANT_STATUS.ADMITTED ? new Date() : null,
    });
  } else {
    existingParticipant.displayName = displayName;
    existingParticipant.role = role;
    existingParticipant.status = targetStatus;
    existingParticipant.leftAt = null;
    if (isModerator) {
      existingParticipant.canSpeak = true;
      existingParticipant.canShareVideo = true;
      existingParticipant.canShareScreen = true;
    }
    if (targetStatus === PARTICIPANT_STATUS.ADMITTED && !existingParticipant.joinedAt) {
      existingParticipant.joinedAt = new Date();
    }
    await existingParticipant.save();
  }

  await markParticipantConnecting(meeting, existingParticipant);

  if (targetStatus === PARTICIPANT_STATUS.ADMITTED && meeting.status !== MEETING_STATUS.LIVE) {
    if (isModerator || meeting.joinBeforeHost) {
      meeting.status = MEETING_STATUS.LIVE;
      if (!meeting.startedAt) meeting.startedAt = new Date();
      await meeting.save();
    }
  }

  const meetingSessionToken = signMeetingSessionToken({
    meetingId: meeting._id,
    meetingCode: meeting.meetingCode,
    participantIdentity,
    userId: user ? user._id : null,
    guestKey,
    role,
  });

  if (targetStatus === PARTICIPANT_STATUS.WAITING) {
    emitToModerators(meeting.meetingCode, 'participant:waiting_added', {
      participant: existingParticipant,
    });
    return {
      status: PARTICIPANT_STATUS.WAITING,
      reason: hostHasNotStarted ? 'WAITING_FOR_HOST' : 'WAITING_ROOM',
      meeting: serializeMeetingFull(meeting),
      participant: existingParticipant,
      meetingSessionToken,
      guestKey,
      livekitUrl: '',
      livekitToken: null,
      livekitConfigured: isLiveKitConfigured(),
    };
  }

  let livekitToken = null;
  if (isLiveKitConfigured()) {
    await ensureLiveKitRoom(meeting.livekitRoomName, { meetingCode: meeting.meetingCode });
    livekitToken = await generateLiveKitParticipantToken({
      roomName: meeting.livekitRoomName,
      identity: participantIdentity,
      name: displayName,
      role,
      canSpeak: existingParticipant.canSpeak,
      canShareVideo: existingParticipant.canShareVideo,
      canShareScreen: existingParticipant.canShareScreen,
      metadata: { avatarColor: existingParticipant.avatarColor },
    });
  }

  emitToMeeting(meeting.meetingCode, 'participant:joined', {
    participant: existingParticipant,
  });

  // If host just joined while waiting room is disabled but joinBeforeHost blocked others earlier, notify waiting queue
  if (isModerator && !meeting.waitingRoomEnabled) {
    const waitingList = await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.WAITING,
    });
    if (waitingList.length) {
      await MeetingParticipant.updateMany(
        { meetingId: meeting._id, status: PARTICIPANT_STATUS.WAITING },
        {
          $set: {
            status: PARTICIPANT_STATUS.ADMITTED,
            presenceState: 'joining',
            joinedAt: new Date(),
            lastConnectedAt: new Date(),
            lastHeartbeatAt: new Date(),
          },
        }
      );
      for (const w of waitingList) {
        emitToParticipant(meeting.meetingCode, w.participantIdentity, 'participant:admitted', {
          meetingCode: meeting.meetingCode,
        });
      }
      emitToWaitingRoom(meeting.meetingCode, 'waiting:host_arrived', {
        meetingCode: meeting.meetingCode,
      });
    }
  }

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity: participantIdentity,
    actorName: displayName,
    action: 'participant.joined',
    metadata: { role },
  });

  emitToOwnerRadar('owner:radar_updated', {
    meetingCode: meeting.meetingCode,
    status: meeting.status,
  });

  return {
    status: PARTICIPANT_STATUS.ADMITTED,
    meeting: serializeMeetingFull(meeting),
    participant: existingParticipant,
    meetingSessionToken,
    guestKey,
    livekitUrl: env.livekit.url,
    livekitToken,
    livekitConfigured: isLiveKitConfigured(),
  };
}

export async function issueAdmittedLiveKitToken(meeting, participant) {
  if (meeting.status === MEETING_STATUS.SUSPENDED) {
    throw ApiError.forbidden('This meeting is currently suspended', 'MEETING_SUSPENDED');
  }
  if (participant.status !== PARTICIPANT_STATUS.ADMITTED) {
    throw ApiError.forbidden('You are still in the waiting room', 'WAITING_ROOM_PENDING');
  }
  let targetRoom = meeting.livekitRoomName;
  if (participant.activeBreakoutRoomId) {
    const bo = await BreakoutRoom.findOne({
      _id: participant.activeBreakoutRoomId,
      meetingId: meeting._id,
      status: 'open',
    });
    if (bo) targetRoom = bo.livekitRoomName;
  }

  if (!isLiveKitConfigured()) {
    return { livekitUrl: '', livekitToken: null, livekitConfigured: false, roomName: targetRoom };
  }

  await ensureLiveKitRoom(targetRoom, { meetingCode: meeting.meetingCode });
  const livekitToken = await generateLiveKitParticipantToken({
    roomName: targetRoom,
    identity: participant.participantIdentity,
    name: participant.displayName,
    role: participant.role,
    canSpeak: participant.canSpeak,
    canShareVideo: participant.canShareVideo,
    canShareScreen: participant.canShareScreen,
    metadata: { avatarColor: participant.avatarColor },
  });

  return {
    livekitUrl: env.livekit.url,
    livekitToken,
    livekitConfigured: true,
    roomName: targetRoom,
  };
}

export async function leaveMeeting(meeting, participant) {
  return finalizeParticipantDeparture(meeting, participant, { reason: 'left_button' });
}

export async function endMeetingForAll(meeting, actorParticipant, actorUser) {
  const actorIdentity = actorParticipant?.participantIdentity || `user:${actorUser._id}`;
  const actorName = actorParticipant?.displayName || actorUser?.name || 'Host';

  meeting.status = MEETING_STATUS.ENDED;
  meeting.endedAt = new Date();
  meeting.screenSharePolicy.activeSharerIdentity = '';
  await meeting.save();

  // Stop active recording if any
  if (meeting.activeRecordingId) {
    const rec = await Recording.findById(meeting.activeRecordingId);
    if (rec && rec.egressId) {
      try {
        await stopLiveKitEgress(rec.egressId);
      } catch {
        // Ignore egress stop errors when ending meeting
      }
      rec.status = 'processing';
      rec.endedAt = new Date();
      await rec.save();
    }
    meeting.recordingState = 'idle';
    meeting.activeRecordingId = null;
    await meeting.save();
  }

  // Close open breakout rooms
  const openBreakouts = await BreakoutRoom.find({ meetingId: meeting._id, status: 'open' });
  for (const bo of openBreakouts) {
    bo.status = 'closed';
    await bo.save();
    await deleteLiveKitRoom(bo.livekitRoomName);
  }

  await MeetingParticipant.updateMany(
    { meetingId: meeting._id, status: { $in: [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING] } },
    { $set: { status: PARTICIPANT_STATUS.LEFT, leftAt: new Date(), isScreenSharing: false } }
  );

  await deleteLiveKitRoom(meeting.livekitRoomName);

  // Trigger async AI summary if transcript has segments
  const transcript = await Transcript.findOne({ meetingId: meeting._id });
  if (transcript && transcript.segments.length > 0 && transcript.aiSummary.status === 'none') {
    transcript.aiSummary.status = 'queued';
    await transcript.save();
    await enqueueJob({
      type: JOB_TYPE.GENERATE_AI_SUMMARY,
      payload: { meetingId: String(meeting._id) },
      idempotencyKey: `summary:${meeting._id}`,
    });
  }

  emitToMeeting(meeting.meetingCode, 'meeting:ended', {
    meetingCode: meeting.meetingCode,
    endedBy: actorName,
  });
  emitToWaitingRoom(meeting.meetingCode, 'meeting:ended', {
    meetingCode: meeting.meetingCode,
    endedBy: actorName,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity,
    actorName,
    action: 'meeting.ended',
  });

  emitToOwnerRadar('owner:radar_updated', {
    meetingCode: meeting.meetingCode,
    status: MEETING_STATUS.ENDED,
  });

  return serializeMeetingFull(meeting);
}

export async function updateMeetingControls(meeting, actorIdentity, actorName, updates) {
  if (updates.title !== undefined) meeting.title = updates.title;
  if (updates.isLocked !== undefined) meeting.isLocked = updates.isLocked;
  if (updates.spotlightIdentity !== undefined) meeting.spotlightIdentity = updates.spotlightIdentity;
  if (updates.waitingRoomEnabled !== undefined) {
    meeting.waitingRoomEnabled = updates.waitingRoomEnabled;
  }
  if (updates.joinBeforeHost !== undefined) meeting.joinBeforeHost = updates.joinBeforeHost;
  if (updates.accessPolicy !== undefined) meeting.accessPolicy = updates.accessPolicy;

  if (updates.passcode !== undefined) {
    if (updates.passcode === null || updates.passcode === '') {
      meeting.hasPasscode = false;
      meeting.passcodeHash = '';
    } else {
      meeting.hasPasscode = true;
      meeting.passcodeHash = await bcrypt.hash(updates.passcode, 10);
    }
  }

  if (updates.audioPolicy) {
    Object.assign(meeting.audioPolicy, updates.audioPolicy);
  }
  if (updates.videoPolicy) {
    Object.assign(meeting.videoPolicy, updates.videoPolicy);
  }
  if (updates.screenSharePolicy) {
    Object.assign(meeting.screenSharePolicy, updates.screenSharePolicy);
  }
  if (updates.chatPolicy) {
    Object.assign(meeting.chatPolicy, updates.chatPolicy);
  }
  if (updates.activitiesPolicy) {
    Object.assign(meeting.activitiesPolicy, updates.activitiesPolicy);
  }
  if (updates.recordingPolicy) {
    meeting.recordingPolicy = meeting.recordingPolicy || {};
    Object.assign(meeting.recordingPolicy, updates.recordingPolicy);
  }

  await meeting.save();

  // Propagate policy-level audio/video/screen-share permissions to active non-moderator participants
  if (updates.audioPolicy || updates.videoPolicy || updates.screenSharePolicy) {
    const nonModerators = await MeetingParticipant.find({
      meetingId: meeting._id,
      status: PARTICIPANT_STATUS.ADMITTED,
      role: { $nin: [PARTICIPANT_ROLE.HOST, PARTICIPANT_ROLE.COHOST] },
    });

    for (const p of nonModerators) {
      let changed = false;
      if (updates.audioPolicy?.allowSelfUnmute !== undefined) {
        p.canSpeak =
          Boolean(meeting.audioPolicy.allowSelfUnmute) ||
          (meeting.audioPolicy.allowedSpeakerIdentities || []).includes(p.participantIdentity);
        changed = true;
      }
      if (updates.videoPolicy?.allowVideo !== undefined) {
        p.canShareVideo = Boolean(meeting.videoPolicy.allowVideo);
        changed = true;
      }
      if (updates.screenSharePolicy) {
        p.canShareScreen =
          meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.EVERYONE ||
          (meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.SELECTED &&
            (meeting.screenSharePolicy.allowedSharerIdentities || []).includes(
              p.participantIdentity
            ));
        changed = true;
      }
      if (changed) {
        await p.save();
        await syncLiveKitParticipantPermissions({
          roomName: meeting.livekitRoomName,
          identity: p.participantIdentity,
          canSpeak: p.canSpeak,
          canShareVideo: p.canShareVideo,
          canShareScreen: p.canShareScreen,
          role: p.role,
        });
      }
    }
  }

  const serialized = serializeMeetingFull(meeting);
  emitToMeeting(meeting.meetingCode, 'meeting:controls_updated', {
    meeting: serialized,
    updatedBy: actorName,
  });

  await logMeetingAudit({
    meetingId: meeting._id,
    actorIdentity,
    actorName,
    action: 'meeting.controls_updated',
    metadata: updates,
  });

  return serialized;
}

function filterVisibleRecordingsForUser(recordings = [], viewerUserId = null) {
  const viewerStr = viewerUserId ? String(viewerUserId) : '';
  return recordings
    .filter((rec) => {
      const ownerStr = String(rec.ownerId || rec.startedByUserId || '');
      if (viewerStr && ownerStr === viewerStr) return true;
      return rec.accessPolicy !== 'host_only' && Boolean(viewerStr);
    })
    .map((rec) => {
      const obj = typeof rec.toObject === 'function' ? rec.toObject() : { ...rec };
      const ownerStr = String(obj.ownerId || obj.startedByUserId || '');
      if (!viewerStr || ownerStr !== viewerStr) {
        delete obj.driveAccountEmail;
        delete obj.destinationFolderName;
        delete obj.destinationFolderId;
        delete obj.googleDriveFolderId;
        delete obj.googleDriveConnectionId;
        delete obj.driveFileId;
        delete obj.googleDriveFileId;
        delete obj.driveWebViewLink;
        delete obj.uploadError;
        delete obj.errorDetails;
      }
      return obj;
    });
}

export async function getAuthoritativeMeetingState(meeting, participant, isModerator) {
  await reconcileActiveRecording(meeting).catch(() => {});
  const [participants, waitingParticipants, messages, polls, questions, breakouts, recordings, transcript] =
    await Promise.all([
      MeetingParticipant.find({
        meetingId: meeting._id,
        status: PARTICIPANT_STATUS.ADMITTED,
      }).sort({ joinedAt: 1 }),
      isModerator
        ? MeetingParticipant.find({
            meetingId: meeting._id,
            status: PARTICIPANT_STATUS.WAITING,
          }).sort({ createdAt: 1 })
        : Promise.resolve([]),
      ChatMessage.find({
        meetingId: meeting._id,
        deletedAt: null,
        $or: [
          { scope: { $in: ['public', 'announcement'] } },
          ...(participant
            ? [
                { scope: 'private', senderIdentity: participant.participantIdentity },
                { scope: 'private', recipientIdentity: participant.participantIdentity },
              ]
            : []),
        ],
      })
        .sort({ seq: 1 })
        .limit(250),
      Poll.find({ meetingId: meeting._id }).sort({ createdAt: -1 }),
      Question.find({
        meetingId: meeting._id,
        status: isModerator ? { $ne: 'deleted' } : { $in: ['approved', 'answered'] },
      }).sort({ upvoteCount: -1, createdAt: 1 }),
      BreakoutRoom.find({ meetingId: meeting._id, status: 'open' }).sort({ createdAt: 1 }),
      Recording.find({ meetingId: meeting._id }).sort({ createdAt: -1 }).limit(10),
      Transcript.findOne({ meetingId: meeting._id }),
    ]);

  let myVotes = [];
  if (participant && polls.length) {
    myVotes = await PollResponse.find({
      meetingId: meeting._id,
      voterIdentity: participant.participantIdentity,
    });
  }
  const voteMap = new Map(myVotes.map((v) => [String(v.pollId), v.selectedOptionIds]));

  return {
    meeting: serializeMeetingFull(meeting),
    self: participant,
    isModerator,
    participants,
    waitingRoom: waitingParticipants,
    messages,
    polls: polls.map((p) => {
      const hideResults = p.showResultsMode === 'after_close' && p.status !== 'closed' && !isModerator;
      return {
        ...p.toObject(),
        options: hideResults
          ? p.options.map((o) => ({ id: o.id, label: o.label, votesCount: null }))
          : p.options,
        mySelectedOptionIds: voteMap.get(String(p._id)) || [],
      };
    }),
    questions,
    breakoutRooms: breakouts,
    whiteboard: meeting.whiteboard,
    recordings: filterVisibleRecordingsForUser(recordings, participant?.userId),
    transcriptSegments: (transcript?.segments || []).slice(-100),
  };
}

export async function purgeMeetingRecords(meeting) {
  if (meeting.status === MEETING_STATUS.LIVE) {
    await deleteLiveKitRoom(meeting.livekitRoomName).catch(() => {});
  }

  const appRecordings = await Recording.find({
    meetingId: meeting._id,
    cloudinaryPublicId: { $ne: '' },
  }).select('cloudinaryPublicId resourceType deliveryType');

  await Promise.all(
    appRecordings.map((rec) =>
      deleteCloudinaryAsset({
        publicId: rec.cloudinaryPublicId,
        resourceType: rec.resourceType || 'video',
        deliveryType: rec.deliveryType || 'authenticated',
      }).catch(() => {})
    )
  );

  await Promise.all([
    MeetingParticipant.deleteMany({ meetingId: meeting._id }),
    MeetingInvitation.deleteMany({ meetingId: meeting._id }),
    ChatMessage.deleteMany({ meetingId: meeting._id }),
    Poll.deleteMany({ meetingId: meeting._id }),
    PollResponse.deleteMany({ meetingId: meeting._id }),
    Question.deleteMany({ meetingId: meeting._id }),
    BreakoutRoom.deleteMany({ meetingId: meeting._id }),
    Transcript.deleteMany({ meetingId: meeting._id }),
    Recording.deleteMany({ meetingId: meeting._id }),
    MeetingNote.deleteMany({ meetingId: meeting._id }),
    MeetingAuditEvent.deleteMany({ meetingId: meeting._id }),
    meeting.deleteOne(),
  ]);
}

export async function archiveMeetingForUser(rawCode, userId, archived = true) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).sort({ createdAt: -1 });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const isHost = sameId(meeting.hostId, userId);
  const participated = await MeetingParticipant.exists({ meetingId: meeting._id, userId });
  if (!isHost && !participated) {
    throw ApiError.forbidden('You cannot modify this meeting record');
  }

  await Meeting.updateOne(
    { _id: meeting._id },
    archived
      ? { $addToSet: { archivedByUserIds: userId } }
      : { $pull: { archivedByUserIds: userId } }
  );

  return { archived };
}

export async function deleteUserMeetingRecord(rawCode, userId) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).sort({ createdAt: -1 });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  if (!sameId(meeting.hostId, userId)) {
    throw ApiError.forbidden('Only the meeting host can delete this meeting record');
  }
  if (meeting.status === MEETING_STATUS.LIVE) {
    throw ApiError.badRequest('End the active meeting before deleting its record');
  }

  await purgeMeetingRecords(meeting);
  return { deleted: true };
}

export async function getUserMeetingHistory(
  userId,
  search = '',
  { includeArchived = false } = {}
) {
  const participations = await MeetingParticipant.find({ userId })
    .sort({ createdAt: -1 })
    .limit(60)
    .select('meetingId');
  const joinedIds = participations.map((p) => p.meetingId);

  const query = {
    $or: [{ hostId: userId }, { _id: { $in: joinedIds } }],
    ...(includeArchived ? {} : { archivedByUserIds: { $ne: userId } }),
    ...(search
      ? {
          $and: [
            {
              $or: [
                { title: { $regex: search, $options: 'i' } },
                { meetingCode: { $regex: search, $options: 'i' } },
              ],
            },
          ],
        }
      : {}),
  };

  const meetings = await Meeting.find(query)
    .populate('hostId', 'name email avatarColor')
    .sort({ updatedAt: -1 })
    .limit(40);
  const meetingIds = meetings.map((m) => m._id);

  const [recordings, transcripts, participantCounts, userNotes] = await Promise.all([
    Recording.find({ meetingId: { $in: meetingIds } }).select('meetingId status mode durationSec'),
    Transcript.find({ meetingId: { $in: meetingIds } }).select('meetingId aiSummary.status segments'),
    MeetingParticipant.aggregate([
      { $match: { meetingId: { $in: meetingIds } } },
      { $group: { _id: '$meetingId', count: { $sum: 1 } } },
    ]),
    MeetingNote.find({ meetingId: { $in: meetingIds }, userId }).select('meetingId content'),
  ]);

  const recMap = new Map();
  for (const r of recordings) {
    const key = String(r.meetingId);
    if (!recMap.has(key)) recMap.set(key, []);
    recMap.get(key).push(r);
  }
  const transMap = new Map(transcripts.map((t) => [String(t.meetingId), t]));
  const countMap = new Map(participantCounts.map((c) => [String(c._id), c.count]));
  const noteSet = new Set(
    userNotes.filter((n) => n.content && n.content.trim().length > 0).map((n) => String(n.meetingId))
  );

  return meetings.map((m) => {
    const key = String(m._id);
    const t = transMap.get(key);
    const recList = recMap.get(key) || [];
    const computedDurationSec =
      m.startedAt && m.endedAt
        ? Math.max(0, Math.round((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 1000))
        : recList.find((r) => r.durationSec > 0)?.durationSec || 0;
    const hostDoc = m.hostId && typeof m.hostId === 'object' && m.hostId.name ? m.hostId : null;

    return {
      ...serializeMeetingFull(m),
      hostId: hostDoc?._id || m.hostId,
      hostName: hostDoc?.name || 'Host',
      host: hostDoc
        ? { id: hostDoc._id, name: hostDoc.name, avatarColor: hostDoc.avatarColor }
        : null,
      isHost: sameId(hostDoc?._id || m.hostId, userId),
      isArchived: (m.archivedByUserIds || []).some((id) => sameId(id, userId)),
      createdAt: m.createdAt,
      durationSec: computedDurationSec,
      participantCount: countMap.get(key) || 0,
      recordingsCount: recList.length,
      hasRecording: recList.length > 0,
      hasTranscript: Boolean(t && t.segments?.length > 0),
      summaryStatus: t?.aiSummary?.status || 'none',
      hasPersonalNote: noteSet.has(key),
    };
  });
}

export async function getMeetingAuditLog(meetingId) {
  return MeetingAuditEvent.find({ meetingId }).sort({ createdAt: -1 }).limit(100);
}

export async function getMeetingSummaryData(rawCode, userId) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).sort({ createdAt: -1 });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const isHost =
    String(meeting.hostId) === String(userId) ||
    meeting.coHostIds.some((id) => String(id) === String(userId));
  const participated = await MeetingParticipant.exists({ meetingId: meeting._id, userId });

  if (!isHost && !participated) {
    throw ApiError.forbidden('You do not have access to this meeting summary');
  }

  const [participants, recordings, transcript, polls, questions] = await Promise.all([
    MeetingParticipant.find({ meetingId: meeting._id }).sort({ joinedAt: 1 }),
    Recording.find({ meetingId: meeting._id }).sort({ createdAt: -1 }),
    Transcript.findOne({ meetingId: meeting._id }),
    Poll.find({ meetingId: meeting._id }).sort({ createdAt: -1 }),
    Question.find({ meetingId: meeting._id, status: { $ne: 'deleted' } }).sort({ upvoteCount: -1 }),
  ]);

  return {
    meeting: serializeMeetingFull(meeting),
    isHost,
    participants,
    recordings: filterVisibleRecordingsForUser(recordings, userId),
    transcript,
    polls,
    questions,
  };
}

export async function reportMeetingAbuse({
  rawCode,
  user = null,
  participant = null,
  category = 'abuse',
  details = '',
  ipAddress = '',
}) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code });
  if (!meeting) throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');

  meeting.reportedCount = (meeting.reportedCount || 0) + 1;
  meeting.lastReportedAt = new Date();
  await meeting.save();

  await recordSecurityEvent({
    eventType: 'abuse_report',
    severity: 'high',
    userId: user?._id || participant?.userId || null,
    email: user?.email || '',
    meetingCode: meeting.meetingCode,
    ipAddress,
    summary: `Meeting ${meeting.meetingCode} reported (${category}): ${String(details || '').slice(0, 180)}`,
    details: {
      category,
      details: String(details || '').slice(0, 500),
      reporterIdentity: participant?.participantIdentity || (user ? `user:${user._id}` : 'anonymous'),
    },
  });

  emitToOwnerRadar('owner:radar_updated', {
    meetingCode: meeting.meetingCode,
    reportedCount: meeting.reportedCount,
  });

  return { reported: true, meetingCode: meeting.meetingCode };
}
