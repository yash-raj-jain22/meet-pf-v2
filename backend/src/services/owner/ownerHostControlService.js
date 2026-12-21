import bcrypt from 'bcryptjs';
import {
  ACCESS_POLICY,
  MEETING_STATUS,
  PARTICIPANT_ROLE,
  PARTICIPANT_STATUS,
  SCREEN_SHARE_POLICY,
} from '../../constants/index.js';
import {
  ChatMessage,
  Meeting,
  MeetingAdministrativePermission,
  MeetingAuditEvent,
  MeetingParticipant,
  Recording,
  User,
} from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { normalizeMeetingCode } from '../../utils/meetingCode.js';
import { logMeetingAudit } from '../auditService.js';
import {
  deleteLiveKitRoom,
  muteParticipantAudioInLiveKit,
  stopLiveKitEgress,
  syncLiveKitParticipantPermissions,
} from '../livekitService.js';
import * as participantsService from '../../modules/participants/participants.service.js';
import * as meetingsService from '../../modules/meetings/meetings.service.js';
import {
  emitToMeeting,
  emitToModerators,
  emitToOwnerRadar,
  emitToParticipant,
  emitToWaitingRoom,
} from '../../socket/emitter.js';
import { writeOwnerAudit } from './securityService.js';

function ownerActor(ownerUser) {
  return {
    identity: `owner_admin:${String(ownerUser._id)}`,
    name: `Platform Owner (${ownerUser.name})`,
    userId: ownerUser._id,
  };
}

function summarizeConnectionQuality(participants = []) {
  const counts = { excellent: 0, good: 0, poor: 0, lost: 0, unknown: 0 };
  for (const p of participants) {
    const q = counts[p.connectionQuality] !== undefined ? p.connectionQuality : 'unknown';
    counts[q] += 1;
  }
  return counts;
}

async function ensureInterventionRecord({
  meeting,
  ownerUser,
  ghostSession,
  reason = 'Authorized owner host-control access',
  interventionType = 'host_control_access',
}) {
  let active = await MeetingAdministrativePermission.findOne({
    meetingId: meeting._id,
    ownerUserId: ownerUser._id,
    status: 'active',
  });
  if (!active) {
    active = await MeetingAdministrativePermission.create({
      meetingId: meeting._id,
      meetingCode: meeting.meetingCode,
      ownerUserId: ownerUser._id,
      ghostSessionId: ghostSession._id,
      originalHostId: meeting.originalHostId || meeting.hostId,
      currentHostId: meeting.hostId,
      interventionType,
      reason,
      status: 'active',
      actionsCount: 0,
    });
  }
  return active;
}

export async function listRadarMeetings({
  search = '',
  status = 'active',
  recording = 'all',
  sortBy = 'createdAt',
  sortDir = 'desc',
  page = 1,
  limit = 20,
}) {
  const filter = {};
  if (status === 'active') {
    filter.status = { $in: [MEETING_STATUS.LIVE, MEETING_STATUS.WAITING, MEETING_STATUS.SUSPENDED] };
  } else if (status !== 'all') {
    filter.status = status;
  }
  if (recording === 'recording') {
    filter.recordingState = { $in: ['starting', 'recording', 'paused'] };
  }
  if (search && search.trim()) {
    const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matchingHosts = await User.find({ $or: [{ name: rx }, { email: rx }] }).select('_id');
    const hostIds = matchingHosts.map((u) => u._id);
    filter.$or = [{ meetingCode: rx }, { title: rx }, ...(hostIds.length ? [{ hostId: { $in: hostIds } }] : [])];
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const pageLimit = Math.max(1, Math.min(50, Number(limit) || 20));
  const dir = sortDir === 'asc' ? 1 : -1;
  const sortField = ['createdAt', 'startedAt', 'updatedAt', 'title', 'reportedCount'].includes(sortBy)
    ? sortBy
    : 'createdAt';

  const [total, meetings] = await Promise.all([
    Meeting.countDocuments(filter),
    Meeting.find(filter)
      .sort({ [sortField]: dir })
      .skip((pageNum - 1) * pageLimit)
      .limit(pageLimit)
      .populate('hostId', 'name email avatarColor')
      .populate('originalHostId', 'name email'),
  ]);

  const meetingIds = meetings.map((m) => m._id);
  const participants = meetingIds.length
    ? await MeetingParticipant.find({
        meetingId: { $in: meetingIds },
        status: { $in: [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING] },
      }).select('meetingId status presenceState connectionQuality isMuted isCameraOff isScreenSharing canSpeak canShareVideo canShareScreen canChat')
    : [];

  const byMeeting = new Map();
  for (const p of participants) {
    const key = String(p.meetingId);
    if (!byMeeting.has(key)) byMeeting.set(key, []);
    byMeeting.get(key).push(p);
  }

  const now = Date.now();
  const items = meetings.map((m) => {
    const list = byMeeting.get(String(m._id)) || [];
    const admitted = list.filter((p) => p.status === PARTICIPANT_STATUS.ADMITTED);
    const waiting = list.filter((p) => p.status === PARTICIPANT_STATUS.WAITING);
    const startMs = m.startedAt ? new Date(m.startedAt).getTime() : new Date(m.createdAt).getTime();
    const endMs = m.endedAt ? new Date(m.endedAt).getTime() : now;
    const durationSec = Math.max(0, Math.floor((endMs - startMs) / 1000));

    const restrictions = [];
    if (m.isLocked) restrictions.push('locked');
    if (m.waitingRoomEnabled) restrictions.push('waiting_room');
    if (m.publicLinkDisabled) restrictions.push('public_link_disabled');
    if (m.audioPolicy?.allowSelfUnmute === false) restrictions.push('audio_locked');
    if (m.videoPolicy?.allowVideo === false) restrictions.push('video_disabled');
    if (m.chatPolicy?.enabled === false) restrictions.push('chat_disabled');
    if (m.screenSharePolicy?.mode === 'host_only') restrictions.push('screen_share_host_only');

    return {
      id: String(m._id),
      meetingCode: m.meetingCode,
      title: m.title,
      type: m.type,
      status: m.status,
      hostName: m.hostId?.name || 'Host',
      hostEmail: m.hostId?.email || '',
      hostUserId: m.hostId?._id ? String(m.hostId._id) : '',
      originalHostName: m.originalHostId?.name || m.hostId?.name || 'Host',
      originalHostId: m.originalHostId?._id ? String(m.originalHostId._id) : String(m.hostId?._id || ''),
      participantCount: admitted.length,
      waitingCount: waiting.length,
      durationSec,
      createdAt: m.createdAt,
      startedAt: m.startedAt,
      endedAt: m.endedAt,
      recordingState: m.recordingState,
      isScreenSharing: Boolean(m.screenSharePolicy?.activeSharerIdentity) || admitted.some((p) => p.isScreenSharing),
      activeSharerIdentity: m.screenSharePolicy?.activeSharerIdentity || '',
      securityStatus: {
        isLocked: m.isLocked,
        waitingRoomEnabled: m.waitingRoomEnabled,
        accessPolicy: m.accessPolicy,
        hasPasscode: m.hasPasscode,
        publicLinkDisabled: Boolean(m.publicLinkDisabled),
      },
      connectionQuality: summarizeConnectionQuality(admitted),
      activeModerationRestrictions: restrictions,
      reportedCount: m.reportedCount || 0,
    };
  });

  return {
    meetings: items,
    pagination: {
      page: pageNum,
      limit: pageLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageLimit)),
    },
  };
}

export async function getOwnerMeetingControlDetail(rawCode) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code })
    .populate('hostId', 'name email avatarColor')
    .populate('originalHostId', 'name email');
  if (!meeting) throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');

  const [participants, recordings, interventions, recentAudit, chatCount] = await Promise.all([
    MeetingParticipant.find({ meetingId: meeting._id })
      .sort({ status: 1, joinedAt: 1, createdAt: 1 })
      .limit(200),
    Recording.find({ meetingId: meeting._id })
      .select('title mode status destination uploadStatus startedAt endedAt durationSec sizeBytes accessPolicy ownerId createdAt')
      .sort({ createdAt: -1 })
      .limit(15),
    MeetingAdministrativePermission.find({ meetingId: meeting._id })
      .sort({ createdAt: -1 })
      .limit(10),
    MeetingAuditEvent.find({ meetingId: meeting._id })
      .sort({ createdAt: -1 })
      .limit(25),
    ChatMessage.countDocuments({ meetingId: meeting._id, deletedAt: null }),
  ]);

  const activeIntervention = interventions.find((i) => i.status === 'active') || null;
  // Privacy-compliant boundary: chat moderation messages only surfaced while active intervention exists
  const moderationMessages = activeIntervention
    ? await ChatMessage.find({ meetingId: meeting._id, deletedAt: null, scope: { $ne: 'private' } })
        .select('seq senderIdentity senderName scope content createdAt')
        .sort({ seq: -1 })
        .limit(40)
    : [];

  return {
    meeting: {
      ...meetingsService.serializeMeetingFull(meeting),
      originalHostId: meeting.originalHostId?._id
        ? String(meeting.originalHostId._id)
        : String(meeting.hostId?._id || meeting.hostId),
      originalHostName: meeting.originalHostId?.name || meeting.hostId?.name || 'Original Host',
      currentHostName: meeting.hostId?.name || 'Host',
      currentHostEmail: meeting.hostId?.email || '',
      publicLinkDisabled: Boolean(meeting.publicLinkDisabled),
      suspendedAt: meeting.suspendedAt,
      suspendedReason: meeting.suspendedReason,
      reportedCount: meeting.reportedCount || 0,
      createdAt: meeting.createdAt,
    },
    participants,
    recordings,
    chatCount,
    moderationMessages,
    activeIntervention,
    interventions,
    recentAudit,
  };
}

export async function executeOwnerHostAction({
  rawCode,
  action,
  payload = {},
  reason = 'Owner host control action',
  ownerUser,
  ghostSession,
  ipAddress = '',
}) {
  const code = normalizeMeetingCode(rawCode);
  const meeting = await Meeting.findOne({ meetingCode: code }).select('+passcodeHash');
  if (!meeting) throw ApiError.notFound('Meeting not found', 'MEETING_NOT_FOUND');

  const actor = ownerActor(ownerUser);
  const cleanReason = String(reason || 'Owner host control action').trim().slice(0, 400);
  const prevState = {
    status: meeting.status,
    hostId: String(meeting.hostId),
    originalHostId: String(meeting.originalHostId || meeting.hostId),
    isLocked: meeting.isLocked,
    waitingRoomEnabled: meeting.waitingRoomEnabled,
    accessPolicy: meeting.accessPolicy,
    publicLinkDisabled: Boolean(meeting.publicLinkDisabled),
    audioPolicy: meeting.audioPolicy,
    videoPolicy: meeting.videoPolicy,
    screenSharePolicy: meeting.screenSharePolicy,
    chatPolicy: meeting.chatPolicy,
    recordingPolicy: meeting.recordingPolicy,
    recordingState: meeting.recordingState,
  };

  let targetType = 'meeting';
  let targetId = meeting.meetingCode;
  let resultData = {};

  switch (action) {
    // ── A. PARTICIPANTS ─────────────────────────────────────────────
    case 'admit_participant':
      resultData = await participantsService.admitParticipants(meeting, actor, {
        participantIdentity: payload.targetIdentity,
      });
      break;

    case 'admit_all':
      resultData = await participantsService.admitParticipants(meeting, actor, { admitAll: true });
      break;

    case 'reject_participant':
      await participantsService.rejectParticipant(meeting, actor, payload.targetIdentity);
      resultData = { rejected: true };
      break;

    case 'remove_participant':
      targetType = 'participant';
      targetId = payload.targetIdentity;
      await participantsService.removeParticipant(meeting, actor, payload.targetIdentity, {
        blockRejoin: false,
      });
      resultData = { removed: true };
      break;

    case 'block_participant':
      targetType = 'participant';
      targetId = payload.targetIdentity;
      await participantsService.removeParticipant(meeting, actor, payload.targetIdentity, {
        blockRejoin: true,
      });
      resultData = { blocked: true };
      break;

    case 'restore_participant_access': {
      const target = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        participantIdentity: payload.targetIdentity,
      });
      if (!target) throw ApiError.notFound('Participant not found');
      if (target.userId) {
        meeting.blockedUserIds = meeting.blockedUserIds.filter((id) => String(id) !== String(target.userId));
      }
      if (target.guestKey) {
        meeting.blockedGuestKeys = meeting.blockedGuestKeys.filter((k) => k !== target.guestKey);
      }
      target.status = PARTICIPANT_STATUS.LEFT;
      target.canSpeak = meeting.audioPolicy.allowSelfUnmute !== false;
      target.canShareVideo = meeting.videoPolicy.allowVideo !== false;
      target.canShareScreen = meeting.screenSharePolicy.mode === SCREEN_SHARE_POLICY.EVERYONE;
      target.canChat = true;
      target.restrictedByOwner = false;
      target.restrictionReason = '';
      await Promise.all([meeting.save(), target.save()]);
      resultData = { participant: target, restored: true };
      break;
    }

    case 'set_participant_permissions': {
      targetType = 'participant';
      targetId = payload.targetIdentity;
      const target = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        participantIdentity: payload.targetIdentity,
      });
      if (!target) throw ApiError.notFound('Participant not found');
      if (payload.canSpeak !== undefined) {
        target.canSpeak = Boolean(payload.canSpeak);
        if (!target.canSpeak) {
          target.isMuted = true;
          await muteParticipantAudioInLiveKit(meeting.livekitRoomName, target.participantIdentity);
        }
      }
      if (payload.canShareVideo !== undefined) {
        target.canShareVideo = Boolean(payload.canShareVideo);
        if (!target.canShareVideo) target.isCameraOff = true;
      }
      if (payload.canShareScreen !== undefined) {
        target.canShareScreen = Boolean(payload.canShareScreen);
        if (!target.canShareScreen && target.isScreenSharing) {
          target.isScreenSharing = false;
          if (meeting.screenSharePolicy?.activeSharerIdentity === target.participantIdentity) {
            meeting.screenSharePolicy.activeSharerIdentity = '';
            await meeting.save();
          }
        }
      }
      if (payload.canChat !== undefined) {
        target.canChat = Boolean(payload.canChat);
      }
      target.restrictedByOwner = Boolean(
        !target.canSpeak || !target.canShareVideo || !target.canChat
      );
      target.restrictionReason = target.restrictedByOwner ? cleanReason : '';
      await target.save();
      await syncLiveKitParticipantPermissions({
        roomName: meeting.livekitRoomName,
        identity: target.participantIdentity,
        canSpeak: target.canSpeak,
        canShareVideo: target.canShareVideo,
        canShareScreen: target.canShareScreen,
        role: target.role,
      });
      emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: target });
      resultData = { participant: target };
      break;
    }

    // ── B. AUDIO CONTROLS ───────────────────────────────────────────
    case 'mute_participant':
      targetType = 'participant';
      targetId = payload.targetIdentity;
      resultData = {
        participant: await participantsService.muteParticipant(meeting, actor, payload.targetIdentity),
      };
      break;

    case 'mute_all':
      await participantsService.muteAllParticipants(meeting, actor, {
        restrictUnmute: Boolean(payload.restrictUnmute),
      });
      resultData = { mutedAll: true, restrictUnmute: Boolean(payload.restrictUnmute) };
      break;

    case 'request_participant_unmute': {
      targetType = 'participant';
      targetId = payload.targetIdentity;
      const target = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        participantIdentity: payload.targetIdentity,
        status: PARTICIPANT_STATUS.ADMITTED,
      });
      if (!target) throw ApiError.notFound('Participant not found');
      if (!target.canSpeak) {
        target.canSpeak = true;
        await target.save();
        await syncLiveKitParticipantPermissions({
          roomName: meeting.livekitRoomName,
          identity: target.participantIdentity,
          canSpeak: true,
          canShareVideo: target.canShareVideo,
          canShareScreen: target.canShareScreen,
          role: target.role,
        });
        emitToMeeting(meeting.meetingCode, 'participant:updated', { participant: target });
      }
      emitToParticipant(meeting.meetingCode, payload.targetIdentity, 'host:unmute_requested', {
        by: actor.name,
        reason: cleanReason,
      });
      resultData = { unmuteRequested: true };
      break;
    }

    case 'update_audio_policy':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          audioPolicy: payload.audioPolicy || payload,
        }),
      };
      break;

    // ── C. VIDEO CONTROLS ───────────────────────────────────────────
    case 'disable_participant_video':
    case 'restore_participant_video': {
      const allow = action === 'restore_participant_video';
      targetType = 'participant';
      targetId = payload.targetIdentity;
      const target = await participantsService.updateParticipantPermissions(
        meeting,
        actor,
        payload.targetIdentity,
        { canShareVideo: allow }
      );
      if (!allow) {
        emitToParticipant(meeting.meetingCode, payload.targetIdentity, 'host:video_disabled_you', {
          by: actor.name,
        });
      }
      resultData = { participant: target };
      break;
    }

    case 'update_video_policy':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          videoPolicy: payload.videoPolicy || payload,
        }),
      };
      break;

    // ── D. SCREEN SHARING CONTROLS ──────────────────────────────────
    case 'stop_active_screen_share': {
      const activeIdentity = meeting.screenSharePolicy?.activeSharerIdentity || payload.targetIdentity || '';
      if (activeIdentity) {
        await MeetingParticipant.updateOne(
          { meetingId: meeting._id, participantIdentity: activeIdentity },
          { $set: { isScreenSharing: false } }
        );
        emitToParticipant(meeting.meetingCode, activeIdentity, 'host:stop_screenshare', {
          by: actor.name,
        });
      } else {
        await MeetingParticipant.updateMany(
          { meetingId: meeting._id, isScreenSharing: true },
          { $set: { isScreenSharing: false } }
        );
      }
      meeting.screenSharePolicy.activeSharerIdentity = '';
      meeting.screenSharePolicy.activeSharerConnectionId = '';
      await meeting.save();
      const serialized = meetingsService.serializeMeetingFull(meeting);
      emitToMeeting(meeting.meetingCode, 'meeting:controls_updated', {
        meeting: serialized,
        updatedBy: actor.name,
      });
      resultData = { stoppedSharerIdentity: activeIdentity, meeting: serialized };
      break;
    }

    case 'update_screen_share_policy':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          screenSharePolicy: payload.screenSharePolicy || payload,
        }),
      };
      break;

    // ── E. CHAT CONTROLS ────────────────────────────────────────────
    case 'update_chat_policy':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          chatPolicy: payload.chatPolicy || payload,
        }),
      };
      break;

    case 'delete_chat_message': {
      const msg = await ChatMessage.findOne({ _id: payload.messageId, meetingId: meeting._id });
      if (!msg) throw ApiError.notFound('Chat message not found');
      msg.deletedAt = new Date();
      msg.deletedByIdentity = actor.identity;
      msg.deletedByName = actor.name;
      msg.deletionReason = cleanReason;
      await msg.save();
      emitToMeeting(meeting.meetingCode, 'chat:message_deleted', {
        messageId: String(msg._id),
        seq: msg.seq,
        by: actor.name,
      });
      resultData = { deletedMessageId: String(msg._id) };
      break;
    }

    // ── F. MEETING SECURITY CONTROLS ────────────────────────────────
    case 'lock_meeting':
    case 'unlock_meeting':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          isLocked: action === 'lock_meeting',
        }),
      };
      break;

    case 'disable_public_link':
    case 'enable_public_link':
      meeting.publicLinkDisabled = action === 'disable_public_link';
      if (meeting.publicLinkDisabled && meeting.accessPolicy === ACCESS_POLICY.OPEN) {
        meeting.accessPolicy = ACCESS_POLICY.INVITE_ONLY;
      }
      await meeting.save();
      emitToMeeting(meeting.meetingCode, 'meeting:controls_updated', {
        meeting: meetingsService.serializeMeetingFull(meeting),
        updatedBy: actor.name,
      });
      resultData = { publicLinkDisabled: meeting.publicLinkDisabled };
      break;

    case 'update_security_controls':
      if (payload.publicLinkDisabled !== undefined) {
        meeting.publicLinkDisabled = Boolean(payload.publicLinkDisabled);
      }
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          ...(payload.isLocked !== undefined ? { isLocked: Boolean(payload.isLocked) } : {}),
          ...(payload.waitingRoomEnabled !== undefined
            ? { waitingRoomEnabled: Boolean(payload.waitingRoomEnabled) }
            : {}),
          ...(payload.joinBeforeHost !== undefined ? { joinBeforeHost: Boolean(payload.joinBeforeHost) } : {}),
          ...(payload.accessPolicy !== undefined ? { accessPolicy: payload.accessPolicy } : {}),
          ...(payload.passcode !== undefined ? { passcode: payload.passcode } : {}),
        }),
      };
      break;

    // ── G. MEETING LIFECYCLE CONTROLS ───────────────────────────────
    case 'start_intervention': {
      const rec = await ensureInterventionRecord({
        meeting,
        ownerUser,
        ghostSession,
        reason: cleanReason,
        interventionType: payload.interventionType || 'security_intervention',
      });
      resultData = { intervention: rec };
      break;
    }

    case 'end_intervention': {
      await MeetingAdministrativePermission.updateMany(
        { meetingId: meeting._id, ownerUserId: ownerUser._id, status: 'active' },
        { $set: { status: 'ended', endedAt: new Date() } }
      );
      resultData = { ended: true };
      break;
    }

    case 'suspend_meeting': {
      meeting.status = MEETING_STATUS.SUSPENDED;
      meeting.suspendedAt = new Date();
      meeting.suspendedReason = cleanReason;
      meeting.suspendedByOwnerId = ownerUser._id;
      await meeting.save();
      if (meeting.activeRecordingId) {
        const rec = await Recording.findById(meeting.activeRecordingId);
        if (rec?.egressId) await stopLiveKitEgress(rec.egressId).catch(() => {});
      }
      await deleteLiveKitRoom(meeting.livekitRoomName).catch(() => {});
      emitToMeeting(meeting.meetingCode, 'meeting:suspended', {
        meetingCode: meeting.meetingCode,
        reason: cleanReason,
        by: actor.name,
      });
      emitToWaitingRoom(meeting.meetingCode, 'meeting:suspended', {
        meetingCode: meeting.meetingCode,
        reason: cleanReason,
      });
      resultData = { suspended: true, status: meeting.status };
      break;
    }

    case 'resume_meeting': {
      if (meeting.status !== MEETING_STATUS.SUSPENDED) {
        throw ApiError.badRequest('Meeting is not currently suspended');
      }
      meeting.status = MEETING_STATUS.WAITING;
      meeting.suspendedAt = null;
      meeting.suspendedReason = '';
      await meeting.save();
      emitToMeeting(meeting.meetingCode, 'meeting:resumed', {
        meetingCode: meeting.meetingCode,
        by: actor.name,
      });
      resultData = { resumed: true, status: meeting.status };
      break;
    }

    case 'terminate_meeting':
    case 'end_meeting': {
      const ended = await meetingsService.endMeetingForAll(
        meeting,
        { participantIdentity: actor.identity, displayName: actor.name },
        ownerUser
      );
      await MeetingAdministrativePermission.updateMany(
        { meetingId: meeting._id, status: 'active' },
        { $set: { status: 'ended', endedAt: new Date() } }
      );
      resultData = { meeting: ended, terminated: true };
      break;
    }

    case 'transfer_host': {
      const target = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        participantIdentity: payload.targetIdentity,
      });
      if (!target || !target.userId) {
        throw ApiError.badRequest('Target must be a signed-in participant with an account');
      }
      if (!meeting.originalHostId) {
        meeting.originalHostId = meeting.hostId;
      }
      const oldHost = await MeetingParticipant.findOne({ meetingId: meeting._id, userId: meeting.hostId });
      meeting.hostId = target.userId;
      meeting.coHostIds = meeting.coHostIds.filter((id) => String(id) !== String(target.userId));
      target.role = PARTICIPANT_ROLE.HOST;
      target.canSpeak = true;
      target.canShareVideo = true;
      target.canShareScreen = true;
      if (oldHost && String(oldHost._id) !== String(target._id)) {
        oldHost.role = PARTICIPANT_ROLE.PARTICIPANT;
        await oldHost.save();
      }
      await Promise.all([meeting.save(), target.save()]);
      emitToMeeting(meeting.meetingCode, 'meeting:host_transferred', {
        newHostIdentity: target.participantIdentity,
        participants: await MeetingParticipant.find({
          meetingId: meeting._id,
          status: PARTICIPANT_STATUS.ADMITTED,
        }),
      });
      resultData = {
        newHostId: String(meeting.hostId),
        originalHostId: String(meeting.originalHostId),
        targetParticipant: target,
      };
      break;
    }

    // ── H. RECORDING CONTROLS ───────────────────────────────────────
    case 'stop_recording': {
      const recs = await Recording.find({
        meetingId: meeting._id,
        status: { $in: ['recording', 'in_progress', 'starting', 'paused'] },
      });
      for (const rec of recs) {
        if (rec.egressId) await stopLiveKitEgress(rec.egressId).catch(() => {});
        rec.status = 'processing';
        rec.endedAt = new Date();
        await rec.save();
      }
      meeting.recordingState = 'idle';
      meeting.activeRecordingId = null;
      await meeting.save();
      emitToMeeting(meeting.meetingCode, 'recording:status_changed', {
        recordingState: 'idle',
        stoppedBy: actor.name,
      });
      resultData = { stoppedCount: recs.length };
      break;
    }

    case 'update_recording_policy':
      resultData = {
        meeting: await meetingsService.updateMeetingControls(meeting, actor.identity, actor.name, {
          recordingPolicy: payload.recordingPolicy || payload,
        }),
      };
      break;

    // ── I. FULL HOST CONFIGURATION ──────────────────────────────────
    case 'update_host_config': {
      if (payload.publicLinkDisabled !== undefined) {
        meeting.publicLinkDisabled = Boolean(payload.publicLinkDisabled);
      }
      resultData = {
        meeting: await meetingsService.updateMeetingControls(
          meeting,
          actor.identity,
          actor.name,
          payload
        ),
      };
      break;
    }

    default:
      throw ApiError.badRequest(`Unsupported Owner Host Control action: ${action}`, 'INVALID_ACTION');
  }

  const intervention = await ensureInterventionRecord({
    meeting,
    ownerUser,
    ghostSession,
    reason: cleanReason,
  });
  intervention.actionsCount = (intervention.actionsCount || 0) + 1;
  intervention.lastActionAt = new Date();
  await intervention.save();

  const updatedMeeting = await Meeting.findById(meeting._id);
  const nextState = updatedMeeting
    ? {
        status: updatedMeeting.status,
        hostId: String(updatedMeeting.hostId),
        originalHostId: String(updatedMeeting.originalHostId || updatedMeeting.hostId),
        isLocked: updatedMeeting.isLocked,
        waitingRoomEnabled: updatedMeeting.waitingRoomEnabled,
        accessPolicy: updatedMeeting.accessPolicy,
        publicLinkDisabled: Boolean(updatedMeeting.publicLinkDisabled),
        audioPolicy: updatedMeeting.audioPolicy,
        videoPolicy: updatedMeeting.videoPolicy,
        screenSharePolicy: updatedMeeting.screenSharePolicy,
        chatPolicy: updatedMeeting.chatPolicy,
        recordingPolicy: updatedMeeting.recordingPolicy,
        recordingState: updatedMeeting.recordingState,
      }
    : null;

  await Promise.all([
    logMeetingAudit({
      meetingId: meeting._id,
      actorIdentity: actor.identity,
      actorName: actor.name,
      action: `owner_host_control.${action}`,
      targetIdentity: payload?.targetIdentity || '',
      metadata: { reason: cleanReason, ghostSessionId: String(ghostSession._id) },
    }),
    writeOwnerAudit({
      actor: ownerUser,
      sessionId: String(ghostSession._id),
      action: `owner.host_control.${action}`,
      targetType,
      targetId,
      targetLabel: meeting.title,
      previousState: prevState,
      newState: nextState,
      reason: cleanReason,
      metadata: { meetingCode: meeting.meetingCode, payload },
      ipAddress,
    }),
  ]);

  emitToOwnerRadar('owner:radar_updated', {
    meetingCode: meeting.meetingCode,
    action,
    status: updatedMeeting?.status || meeting.status,
  });

  return { ok: true, action, ...resultData };
}
