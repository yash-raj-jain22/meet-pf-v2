import { env, isLiveKitConfigured } from '../config/env.js';
import { MEETING_STATUS, PARTICIPANT_ROLE, PARTICIPANT_STATUS, PRESENCE_STATE } from '../constants/index.js';
import {
  AdminAuditLog,
  Meeting,
  MeetingAuditEvent,
  MeetingParticipant,
  Recording,
  SupportAccessSession,
  User,
} from '../database/models/index.js';
import { emitToMeeting, emitToUser } from '../socket/emitter.js';
import { ApiError } from '../utils/ApiError.js';
import { generateLiveKitParticipantToken } from './livekitService.js';
import { createNotification } from './notificationService.js';
import { signMeetingSessionToken } from './tokenService.js';

const DEFAULT_OBSERVER_MINUTES = 30;

async function writeSupportAudit({
  actor,
  action,
  targetType,
  targetId,
  targetLabel,
  metadata = {},
  ipAddress = '',
}) {
  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action,
    targetType,
    targetId: String(targetId),
    targetLabel,
    metadata,
    ipAddress,
  });
}

export async function requestMeetingObserverAccess({
  meetingCode,
  reason,
  actor,
  durationMinutes = DEFAULT_OBSERVER_MINUTES,
  ipAddress = '',
}) {
  const meeting = await Meeting.findOne({ meetingCode: String(meetingCode).toLowerCase() });
  if (!meeting) throw ApiError.notFound('Meeting not found');
  if (meeting.status === MEETING_STATUS.ENDED || meeting.status === MEETING_STATUS.CANCELLED) {
    throw ApiError.badRequest('Support observer mode is only available for active or waiting meetings');
  }

  const mins = Math.max(5, Math.min(120, Number(durationMinutes) || DEFAULT_OBSERVER_MINUTES));
  const session = await SupportAccessSession.create({
    supportAdminId: actor._id,
    supportAdminEmail: actor.email,
    supportAdminName: actor.name,
    targetType: 'meeting',
    targetId: meeting.meetingCode,
    targetUserId: meeting.hostId,
    reason,
    permissionBasis: 'host_consent',
    status: 'requested',
    expiresAt: new Date(Date.now() + mins * 60_000),
    actionsPerformed: ['observer.requested'],
  });

  emitToMeeting(meeting.meetingCode, 'support:observer_requested', {
    supportSession: {
      id: String(session._id),
      adminName: actor.name,
      adminEmail: actor.email,
      reason: session.reason,
      expiresAt: session.expiresAt,
      meetingCode: meeting.meetingCode,
    },
  });

  emitToUser(meeting.hostId, 'support:observer_requested', {
    meetingCode: meeting.meetingCode,
    sessionId: String(session._id),
    adminName: actor.name,
    reason: session.reason,
  });

  await createNotification({
    userId: meeting.hostId,
    type: 'security_alert',
    title: 'Support Observer Access Requested',
    body: `${actor.name} requested transparent Observer Mode access to meeting ${meeting.meetingCode}: "${reason}"`,
    link: `/meet/${meeting.meetingCode}`,
    dedupeKey: `support-req:${session._id}`,
  }).catch(() => {});

  await writeSupportAudit({
    actor,
    action: 'support.meeting_observer_requested',
    targetType: 'meeting',
    targetId: meeting.meetingCode,
    targetLabel: meeting.title,
    metadata: { sessionId: String(session._id), reason },
    ipAddress,
  });

  return session;
}

export async function respondToMeetingObserverRequest({
  meetingCode,
  sessionId,
  decision,
  actorUser,
  ipAddress = '',
}) {
  const meeting = await Meeting.findOne({ meetingCode: String(meetingCode).toLowerCase() });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const isHost =
    String(meeting.hostId) === String(actorUser._id) ||
    meeting.coHostIds.some((id) => String(id) === String(actorUser._id));
  if (!isHost) {
    throw ApiError.forbidden('Only meeting hosts or co-hosts may approve or deny observer access');
  }

  const session = await SupportAccessSession.findOne({
    _id: sessionId,
    targetType: 'meeting',
    targetId: meeting.meetingCode,
  });
  if (!session) throw ApiError.notFound('Support observer request not found');

  if (!['requested', 'approved', 'active'].includes(session.status)) {
    throw ApiError.badRequest('This support session is no longer active');
  }

  if (decision === 'approve') {
    session.status = 'approved';
    session.approvedByUserId = actorUser._id;
    session.approvedAt = new Date();
    session.actionsPerformed.push(`approved_by:${actorUser.email}`);
  } else {
    session.status = 'denied';
    session.endedAt = new Date();
    session.actionsPerformed.push(`denied_by:${actorUser.email}`);
  }
  await session.save();

  emitToUser(session.supportAdminId, 'support:observer_decision', {
    sessionId: String(session._id),
    meetingCode: meeting.meetingCode,
    decision,
  });
  emitToMeeting(meeting.meetingCode, 'support:observer_updated', {
    sessionId: String(session._id),
    status: session.status,
  });

  await MeetingAuditEvent.create({
    meetingId: meeting._id,
    actorIdentity: String(actorUser._id),
    actorName: actorUser.name,
    action: `support_observer_${decision}`,
    targetIdentity: session.supportAdminEmail,
    metadata: { sessionId: String(session._id) },
  }).catch(() => {});

  const adminActor = await User.findById(session.supportAdminId);
  if (adminActor) {
    await writeSupportAudit({
      actor: adminActor,
      action: `support.meeting_observer_${decision}`,
      targetType: 'meeting',
      targetId: meeting.meetingCode,
      targetLabel: meeting.title,
      metadata: { responder: actorUser.email, sessionId: String(session._id) },
      ipAddress,
    });
  }

  return session;
}

export async function joinMeetingAsObserver({ sessionId, actor, ipAddress = '' }) {
  const session = await SupportAccessSession.findOne({
    _id: sessionId,
    supportAdminId: actor._id,
    targetType: 'meeting',
  });
  if (!session) throw ApiError.notFound('Support access session not found');
  if (!['approved', 'active'].includes(session.status)) {
    throw ApiError.forbidden(
      'Host consent is required before entering Meeting Observer Mode',
      'OBSERVER_CONSENT_REQUIRED'
    );
  }
  if (session.expiresAt < new Date()) {
    session.status = 'expired';
    session.endedAt = new Date();
    await session.save();
    throw ApiError.forbidden('Support observer session has expired', 'OBSERVER_EXPIRED');
  }

  const meeting = await Meeting.findOne({ meetingCode: session.targetId });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const identity = `observer_${String(actor._id)}_${String(session._id).slice(-6)}`;
  const displayName = `Support Observer (${actor.name})`;

  const participant = await MeetingParticipant.findOneAndUpdate(
    { meetingId: meeting._id, participantIdentity: identity },
    {
      $set: {
        userId: actor._id,
        displayName,
        avatarUrl: actor.avatarUrl || '',
        avatarColor: actor.avatarColor || '#475569',
        role: PARTICIPANT_ROLE.OBSERVER,
        isObserver: true,
        observerAdminName: actor.name,
        status: PARTICIPANT_STATUS.ADMITTED,
        presenceState: PRESENCE_STATE.JOINING,
        isMuted: true,
        isCameraOff: true,
        isScreenSharing: false,
        canSpeak: false,
        canShareVideo: false,
        canShareScreen: false,
        canChat: false,
        joinedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  session.status = 'active';
  if (!session.startedAt) session.startedAt = new Date();
  session.actionsPerformed.push('observer.joined');
  await session.save();

  const meetingSessionToken = signMeetingSessionToken({
    meetingId: meeting._id,
    participantIdentity: participant.participantIdentity,
    role: PARTICIPANT_ROLE.OBSERVER,
    userId: actor._id,
  });

  const livekitToken = isLiveKitConfigured()
    ? await generateLiveKitParticipantToken({
        roomName: meeting.livekitRoomName,
        identity: participant.participantIdentity,
        name: displayName,
        role: PARTICIPANT_ROLE.OBSERVER,
        canSpeak: false,
        canShareVideo: false,
        canShareScreen: false,
        canPublishData: false,
        metadata: {
          role: PARTICIPANT_ROLE.OBSERVER,
          isObserver: true,
          adminName: actor.name,
        },
      })
    : null;

  emitToMeeting(meeting.meetingCode, 'participant:joined', {
    participant: participant.toObject(),
  });
  emitToMeeting(meeting.meetingCode, 'support:observer_joined', {
    sessionId: String(session._id),
    observerName: actor.name,
    observerEmail: actor.email,
    expiresAt: session.expiresAt,
  });

  await writeSupportAudit({
    actor,
    action: 'support.meeting_observer_joined',
    targetType: 'meeting',
    targetId: meeting.meetingCode,
    targetLabel: meeting.title,
    metadata: { sessionId: String(session._id), readOnlyPublishDisabled: true },
    ipAddress,
  });

  return {
    session,
    meeting,
    participant,
    meetingSessionToken,
    livekitToken,
    livekitUrl: env.livekit.url,
    livekitConfigured: isLiveKitConfigured(),
  };
}

export async function endSupportSession({ sessionId, actor, ipAddress = '' }) {
  const session = await SupportAccessSession.findById(sessionId);
  if (!session) throw ApiError.notFound('Support session not found');

  const isSupportActor = String(session.supportAdminId) === String(actor._id);
  const isTargetUser = session.targetUserId && String(session.targetUserId) === String(actor._id);
  const isOwner = actor.role === 'owner';
  if (!isSupportActor && !isTargetUser && !isOwner) {
    throw ApiError.forbidden('Not authorized to terminate this support session');
  }

  session.status = isTargetUser && !isSupportActor ? 'revoked' : 'ended';
  session.endedAt = new Date();
  session.actionsPerformed.push(`closed_by:${actor.email}`);
  await session.save();

  if (session.targetType === 'meeting') {
    const meeting = await Meeting.findOne({ meetingCode: session.targetId });
    if (meeting) {
      await MeetingParticipant.updateMany(
        {
          meetingId: meeting._id,
          userId: session.supportAdminId,
          isObserver: true,
        },
        {
          $set: {
            status: PARTICIPANT_STATUS.LEFT,
            presenceState: PRESENCE_STATE.LEFT,
            leftAt: new Date(),
          },
        }
      );
      emitToMeeting(meeting.meetingCode, 'support:observer_ended', {
        sessionId: String(session._id),
      });
    }
  }

  await writeSupportAudit({
    actor,
    action: 'support.session_closed',
    targetType: session.targetType === 'recording' ? 'recording' : session.targetType === 'meeting' ? 'meeting' : 'user',
    targetId: session.targetId,
    targetLabel: session.supportAdminEmail,
    metadata: { sessionId: String(session._id), finalStatus: session.status },
    ipAddress,
  });

  return session;
}

export async function grantRecordingSupportConsent({
  recordingId,
  supportAdminEmail = '',
  reason = 'Owner granted troubleshooting playback consent',
  durationMinutes = 30,
  ownerUser,
  ipAddress = '',
}) {
  const rec = await Recording.findById(recordingId);
  if (!rec) throw ApiError.notFound('Recording not found');
  const recOwnerId = rec.ownerId || rec.startedByUserId;
  if (String(recOwnerId) !== String(ownerUser._id)) {
    throw ApiError.forbidden('Only the recording owner may grant support playback consent');
  }

  let supportAdmin = null;
  if (supportAdminEmail) {
    supportAdmin = await User.findOne({ email: supportAdminEmail.toLowerCase().trim() });
  }
  if (!supportAdmin) {
    supportAdmin = await User.findOne({ role: 'owner', isActive: true });
  }
  if (!supportAdmin) throw ApiError.notFound('Support administrator account not found');

  const session = await SupportAccessSession.create({
    supportAdminId: supportAdmin._id,
    supportAdminEmail: supportAdmin.email,
    supportAdminName: supportAdmin.name,
    targetType: 'recording',
    targetId: String(rec._id),
    targetUserId: ownerUser._id,
    reason,
    permissionBasis: 'owner_consent',
    status: 'approved',
    approvedByUserId: ownerUser._id,
    approvedAt: new Date(),
    expiresAt: new Date(Date.now() + Math.max(5, Math.min(240, Number(durationMinutes) || 30)) * 60_000),
    actionsPerformed: [`recording_consent_granted_by:${ownerUser.email}`],
  });

  await writeSupportAudit({
    actor: ownerUser,
    action: 'support.recording_consent_granted',
    targetType: 'recording',
    targetId: String(rec._id),
    targetLabel: rec.title || rec.fileName,
    metadata: { sessionId: String(session._id), supportAdminEmail: supportAdmin.email },
    ipAddress,
  });

  return session;
}

export async function assertRecordingSupportAuthorization(rec, adminUser) {
  const session = await SupportAccessSession.findOne({
    supportAdminId: adminUser._id,
    targetType: 'recording',
    targetId: String(rec._id),
    status: { $in: ['approved', 'active'] },
    expiresAt: { $gt: new Date() },
  });
  if (!session) {
    throw ApiError.forbidden(
      'Explicit time-limited owner consent via Support Access is required to view or download a private recording.',
      'SUPPORT_CONSENT_REQUIRED'
    );
  }
  session.status = 'active';
  if (!session.startedAt) session.startedAt = new Date();
  session.actionsPerformed.push(`playback_accessed_at:${new Date().toISOString()}`);
  await session.save();
  return session;
}

export async function listSupportSessions({ limit = 40 } = {}) {
  return SupportAccessSession.find().sort({ createdAt: -1 }).limit(limit);
}
