import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env, isLiveKitConfigured } from '../config/env.js';
import { MEETING_STATUS, PARTICIPANT_ROLE, PARTICIPANT_STATUS, PRESENCE_STATE } from '../constants/index.js';
import {
  AdminAuditLog,
  EmailLog,
  Meeting,
  MeetingAuditEvent,
  MeetingParticipant,
  Recording,
  Session,
  SupportAccessSession,
  SystemSetting,
  User,
  UserGoogleDriveConnection,
  UserStorageConnection,
} from '../database/models/index.js';
import { emitToMeeting, emitToUser } from '../socket/emitter.js';
import { ApiError } from '../utils/ApiError.js';
import { generateLiveKitParticipantToken, stopLiveKitEgress } from './livekitService.js';
import { createNotification } from './notificationService.js';
import { verifyEmailOtp } from './otpService.js';
import { signMeetingSessionToken } from './tokenService.js';
import { decryptSecret } from '../utils/crypto.js';
import { verifyTotpCode } from '../utils/totp.js';
import {
  muteParticipant,
  removeParticipant,
} from '../modules/participants/participants.service.js';
import {
  endMeetingForAll,
  updateMeetingControls,
} from '../modules/meetings/meetings.service.js';

const DEFAULT_OBSERVER_MINUTES = 30;
const POLICY_SETTING_KEY = 'support_policy';

export const DEFAULT_SUPPORT_POLICY = {
  emergencyInterventionEnabled: true,
  requireMfaOrReauth: true,
  notifyParticipantsVisible: true,
  allowStopRecording: true,
  allowEndMeeting: true,
  maxDurationMinutes: 30,
};

export async function getSupportPolicy() {
  if (mongoose.connection.readyState !== 1) return { ...DEFAULT_SUPPORT_POLICY };
  const doc = await SystemSetting.findOne({ key: POLICY_SETTING_KEY });
  return { ...DEFAULT_SUPPORT_POLICY, ...(doc?.value || {}) };
}

export async function updateSupportPolicy(patch = {}, actorUser = null, ipAddress = '') {
  const curr = await getSupportPolicy();
  const next = {
    emergencyInterventionEnabled:
      typeof patch.emergencyInterventionEnabled === 'boolean'
        ? patch.emergencyInterventionEnabled
        : curr.emergencyInterventionEnabled,
    requireMfaOrReauth:
      typeof patch.requireMfaOrReauth === 'boolean' ? patch.requireMfaOrReauth : curr.requireMfaOrReauth,
    notifyParticipantsVisible:
      typeof patch.notifyParticipantsVisible === 'boolean'
        ? patch.notifyParticipantsVisible
        : curr.notifyParticipantsVisible,
    allowStopRecording:
      typeof patch.allowStopRecording === 'boolean' ? patch.allowStopRecording : curr.allowStopRecording,
    allowEndMeeting:
      typeof patch.allowEndMeeting === 'boolean' ? patch.allowEndMeeting : curr.allowEndMeeting,
    maxDurationMinutes:
      patch.maxDurationMinutes !== undefined
        ? Math.max(5, Math.min(120, Number(patch.maxDurationMinutes) || 30))
        : curr.maxDurationMinutes,
  };

  await SystemSetting.findOneAndUpdate(
    { key: POLICY_SETTING_KEY },
    { $set: { value: next, updatedBy: actorUser?._id || null } },
    { upsert: true, new: true }
  );

  if (actorUser) {
    await writeSupportAudit({
      actor: actorUser,
      action: 'support.policy_updated',
      targetType: 'system',
      targetId: POLICY_SETTING_KEY,
      targetLabel: 'Break-Glass Intervention Policy',
      metadata: next,
      ipAddress,
    });
  }
  return next;
}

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

async function assertRecentStepUpAuth(actor, { password = '', totpCode = '', otpCode = '' }) {
  const userDoc = await User.findById(actor._id).select('+passwordHash +twoFactor.secretEncrypted');
  if (!userDoc || !userDoc.isActive) {
    throw ApiError.unauthorized('Administrator account inactive', 'ACCOUNT_INACTIVE');
  }

  if (userDoc.twoFactor?.enabled) {
    if (!totpCode) {
      throw ApiError.unauthorized(
        'Multi-factor authenticator (TOTP) code required for Emergency Intervention Mode.',
        'MFA_REAUTH_REQUIRED'
      );
    }
    const secret = decryptSecret(userDoc.twoFactor.secretEncrypted);
    if (!verifyTotpCode(secret, totpCode)) {
      throw ApiError.unauthorized('Invalid TOTP verification code', 'INVALID_TWO_FACTOR_CODE');
    }
    return new Date();
  }

  if (otpCode) {
    await verifyEmailOtp({ email: userDoc.email, purpose: 'sensitive_action', code: otpCode });
    return new Date();
  }

  if (password && userDoc.passwordHash) {
    const valid = await bcrypt.compare(password, userDoc.passwordHash);
    if (!valid) {
      throw ApiError.unauthorized('Incorrect password during re-authentication', 'INVALID_PASSWORD');
    }
    return new Date();
  }

  throw ApiError.unauthorized(
    'Password confirmation or Email OTP re-authentication is required to start Emergency Intervention Mode.',
    'REAUTH_REQUIRED'
  );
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
    mode: 'observer',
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

/**
 * Break-Glass Admin Emergency Intervention Mode:
 * - Requires privileged `admin_intervention` permission
 * - Requires step-up MFA / recent password / Email OTP confirmation
 * - Enters visibly identified as Administrator (never covert, never impersonating host)
 * - Records all moderation actions & expires cleanly
 */
export async function startAdminIntervention({
  meetingCode,
  reason,
  durationMinutes = 15,
  password = '',
  totpCode = '',
  otpCode = '',
  actor,
  ipAddress = '',
}) {
  const policy = await getSupportPolicy();
  if (!policy.emergencyInterventionEnabled) {
    throw ApiError.forbidden(
      'Break-glass Admin Emergency Intervention is disabled by platform policy.',
      'INTERVENTION_DISABLED'
    );
  }
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 8) {
    throw ApiError.badRequest(
      'Provide a written intervention reason (at least 8 characters).',
      'REASON_REQUIRED'
    );
  }

  let verifiedAt = null;
  if (policy.requireMfaOrReauth) {
    verifiedAt = await assertRecentStepUpAuth(actor, { password, totpCode, otpCode });
  }

  const meeting = await Meeting.findOne({ meetingCode: String(meetingCode).toLowerCase() });
  if (!meeting) throw ApiError.notFound('Meeting not found');
  if (meeting.status === MEETING_STATUS.ENDED || meeting.status === MEETING_STATUS.CANCELLED) {
    throw ApiError.badRequest('Emergency intervention applies only to live or waiting meetings');
  }

  const mins = Math.max(5, Math.min(policy.maxDurationMinutes || 30, Number(durationMinutes) || 15));
  const now = new Date();
  const session = await SupportAccessSession.create({
    supportAdminId: actor._id,
    supportAdminEmail: actor.email,
    supportAdminName: actor.name,
    targetType: 'meeting',
    mode: 'emergency_intervention',
    targetId: meeting.meetingCode,
    targetUserId: meeting.hostId,
    reason: cleanReason,
    permissionBasis: 'emergency_policy',
    verifiedAuthAt: verifiedAt || now,
    status: 'active',
    startedAt: now,
    expiresAt: new Date(now.getTime() + mins * 60_000),
    actionsPerformed: [`intervention.started:${cleanReason}`],
  });

  // Add visible Administrator participant badge (cannot silently publish or spoof host)
  const identity = `admin_intervention_${String(actor._id)}_${String(session._id).slice(-6)}`;
  const displayName = `Administrator (${actor.name})`;
  await MeetingParticipant.findOneAndUpdate(
    { meetingId: meeting._id, participantIdentity: identity },
    {
      $set: {
        userId: actor._id,
        displayName,
        avatarUrl: actor.avatarUrl || '',
        avatarColor: '#DC2626',
        role: PARTICIPANT_ROLE.OBSERVER,
        isObserver: true,
        observerAdminName: actor.name,
        status: PARTICIPANT_STATUS.ADMITTED,
        presenceState: PRESENCE_STATE.CONNECTED,
        isMuted: true,
        isCameraOff: true,
        isScreenSharing: false,
        canSpeak: false,
        canShareVideo: false,
        canShareScreen: false,
        canChat: false,
        joinedAt: now,
      },
    },
    { upsert: true, new: true }
  );

  if (policy.notifyParticipantsVisible !== false) {
    emitToMeeting(meeting.meetingCode, 'support:observer_joined', {
      sessionId: String(session._id),
      mode: 'emergency_intervention',
      observerName: displayName,
      observerEmail: actor.email,
      reason: cleanReason,
      expiresAt: session.expiresAt,
    });
    emitToUser(meeting.hostId, 'support:intervention_started', {
      meetingCode: meeting.meetingCode,
      sessionId: String(session._id),
      adminName: actor.name,
      reason: cleanReason,
      expiresAt: session.expiresAt,
    });
    await createNotification({
      userId: meeting.hostId,
      type: 'security_alert',
      title: 'Administrator Emergency Intervention Active',
      body: `Administrator ${actor.name} opened audited support intervention on ${meeting.meetingCode}: "${cleanReason}"`,
      link: `/meet/${meeting.meetingCode}`,
      dedupeKey: `intervention:${session._id}`,
    }).catch(() => {});
  }

  await MeetingAuditEvent.create({
    meetingId: meeting._id,
    actorIdentity: identity,
    actorName: displayName,
    action: 'admin_intervention.started',
    metadata: { sessionId: String(session._id), reason: cleanReason, expiresAt: session.expiresAt },
  }).catch(() => {});

  await writeSupportAudit({
    actor,
    action: 'support.intervention_started',
    targetType: 'meeting',
    targetId: meeting.meetingCode,
    targetLabel: meeting.title,
    metadata: { sessionId: String(session._id), reason: cleanReason, durationMinutes: mins },
    ipAddress,
  });

  return session;
}

async function loadActiveInterventionSession(sessionId, actor) {
  const session = await SupportAccessSession.findOne({
    _id: sessionId,
    supportAdminId: actor._id,
    mode: 'emergency_intervention',
  });
  if (!session) throw ApiError.notFound('Intervention session not found');
  if (session.status !== 'active') {
    throw ApiError.forbidden('Intervention session has already ended or expired', 'INTERVENTION_INACTIVE');
  }
  if (session.expiresAt < new Date()) {
    session.status = 'expired';
    session.endedAt = new Date();
    await session.save();
    throw ApiError.forbidden(
      'Emergency intervention access expired automatically. Start a new audited intervention to continue.',
      'INTERVENTION_EXPIRED'
    );
  }
  return session;
}

export async function getInterventionMeetingDiagnostics({ sessionId, actor }) {
  const session = await loadActiveInterventionSession(sessionId, actor);
  const meeting = await Meeting.findOne({ meetingCode: session.targetId });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const [participants, activeRecordings, auditEvents] = await Promise.all([
    MeetingParticipant.find({
      meetingId: meeting._id,
      status: { $in: [PARTICIPANT_STATUS.ADMITTED, PARTICIPANT_STATUS.WAITING] },
    }).sort({ joinedAt: 1 }),
    Recording.find({
      meetingId: meeting._id,
      status: { $in: ['recording', 'in_progress', 'starting', 'paused'] },
    }).select('title mode status destination startedAt'),
    MeetingAuditEvent.find({ meetingId: meeting._id }).sort({ createdAt: -1 }).limit(25),
  ]);

  return {
    session,
    meeting: {
      meetingCode: meeting.meetingCode,
      title: meeting.title,
      status: meeting.status,
      isLocked: meeting.isLocked,
      waitingRoomEnabled: meeting.waitingRoomEnabled,
      recordingState: meeting.recordingState,
      screenSharePolicy: meeting.screenSharePolicy,
      audioPolicy: meeting.audioPolicy,
    },
    participants: participants.map((p) => ({
      identity: p.participantIdentity,
      displayName: p.displayName,
      role: p.role,
      status: p.status,
      presenceState: p.presenceState,
      isMuted: p.isMuted,
      isCameraOff: p.isCameraOff,
      isScreenSharing: p.isScreenSharing,
      canSpeak: p.canSpeak,
      canShareScreen: p.canShareScreen,
      connectionQuality: p.connectionQuality,
      lastHeartbeatAt: p.lastHeartbeatAt,
    })),
    activeRecordings,
    auditEvents,
  };
}

export async function performInterventionAction({
  sessionId,
  action,
  targetIdentity = '',
  reason = '',
  actor,
  ipAddress = '',
}) {
  const [session, policy] = await Promise.all([
    loadActiveInterventionSession(sessionId, actor),
    getSupportPolicy(),
  ]);
  const meeting = await Meeting.findOne({ meetingCode: session.targetId });
  if (!meeting) throw ApiError.notFound('Meeting not found');

  const adminActorIdentity = `admin_intervention_${String(actor._id)}`;
  const adminActorLabel = `Administrator (${actor.name})`;
  const actorObj = { identity: adminActorIdentity, name: adminActorLabel, userId: actor._id };

  let detail = {};
  switch (action) {
    case 'mute_participant':
      if (!targetIdentity) throw ApiError.badRequest('targetIdentity is required');
      await muteParticipant(meeting, actorObj, targetIdentity);
      detail = { targetIdentity };
      break;

    case 'remove_participant':
      if (!targetIdentity) throw ApiError.badRequest('targetIdentity is required');
      await removeParticipant(meeting, actorObj, targetIdentity, { blockRejoin: true });
      detail = { targetIdentity, blockRejoin: true };
      break;

    case 'lock_meeting':
      await updateMeetingControls(meeting, adminActorIdentity, adminActorLabel, { isLocked: true });
      detail = { isLocked: true };
      break;

    case 'unlock_meeting':
      await updateMeetingControls(meeting, adminActorIdentity, adminActorLabel, { isLocked: false });
      detail = { isLocked: false };
      break;

    case 'disable_screen_share':
      await updateMeetingControls(meeting, adminActorIdentity, adminActorLabel, {
        screenSharePolicy: { mode: 'host_only', activeSharerIdentity: '' },
      });
      await MeetingParticipant.updateMany(
        { meetingId: meeting._id, isScreenSharing: true },
        { $set: { isScreenSharing: false } }
      );
      detail = { screenShareMode: 'host_only' };
      break;

    case 'stop_recording': {
      if (!policy.allowStopRecording) {
        throw ApiError.forbidden('Stopping recordings via intervention is disabled by platform policy');
      }
      const activeRecs = await Recording.find({
        meetingId: meeting._id,
        status: { $in: ['recording', 'in_progress', 'starting', 'paused'] },
      });
      for (const rec of activeRecs) {
        if (rec.egressId) {
          await stopLiveKitEgress(rec.egressId).catch(() => {});
        }
        rec.status = 'processing';
        rec.endedAt = new Date();
        await rec.save();
      }
      meeting.recordingState = 'idle';
      meeting.activeRecordingId = null;
      await meeting.save();
      emitToMeeting(meeting.meetingCode, 'recording:stopped', { by: adminActorLabel });
      detail = { stoppedRecordings: activeRecs.length };
      break;
    }

    case 'end_meeting':
      if (!policy.allowEndMeeting) {
        throw ApiError.forbidden('Ending meetings via intervention is disabled by platform policy');
      }
      await endMeetingForAll(
        meeting,
        { participantIdentity: adminActorIdentity, displayName: adminActorLabel },
        actor
      );
      session.status = 'ended';
      session.endedAt = new Date();
      detail = { endedMeeting: meeting.meetingCode };
      break;

    default:
      throw ApiError.badRequest(`Unsupported intervention action: ${action}`);
  }

  session.actionsPerformed.push(`${action}:${targetIdentity || meeting.meetingCode}`);
  await session.save();

  await MeetingAuditEvent.create({
    meetingId: meeting._id,
    actorIdentity: adminActorIdentity,
    actorName: adminActorLabel,
    action: `admin_intervention.${action}`,
    targetIdentity,
    metadata: { sessionId: String(session._id), reason, ...detail },
  }).catch(() => {});

  await writeSupportAudit({
    actor,
    action: `support.intervention_${action}`,
    targetType: 'meeting',
    targetId: meeting.meetingCode,
    targetLabel: meeting.title,
    metadata: { sessionId: String(session._id), reason, ...detail },
    ipAddress,
  });

  return { ok: true, action, detail, session };
}

export async function getAdminAccountSupportProfile(targetUserId) {
  const user = await User.findById(targetUserId).select(
    'name email role adminRoleKey isActive emailVerified emailVerifiedAt hasPassword authProviders.google.email authProviders.google.linkedAt lastLoginAt lastActiveAt createdAt updatedAt'
  );
  if (!user) throw ApiError.notFound('User account not found');

  const [sessions, recentMeetings, recordings, driveConn, cloudConns, recentEmailErrors] =
    await Promise.all([
      Session.find({ userId: user._id, revokedAt: null, expiresAt: { $gt: new Date() } })
        .select('deviceLabel ipAddress lastUsedAt createdAt expiresAt')
        .sort({ lastUsedAt: -1 })
        .limit(20),
      Meeting.find({ hostId: user._id })
        .select('meetingCode title type status startedAt endedAt createdAt')
        .sort({ createdAt: -1 })
        .limit(15),
      Recording.find({ $or: [{ ownerId: user._id }, { startedByUserId: user._id }] })
        .select('title destination status uploadStatus uploadError errorDetails durationSec sizeBytes createdAt')
        .sort({ createdAt: -1 })
        .limit(20),
      UserGoogleDriveConnection.findOne({ userId: user._id }).select(
        'connectionStatus selectedFolderName lastError lastValidatedAt connectedAt'
      ),
      UserStorageConnection.find({ userId: user._id }).select(
        'provider connectionStatus accountEmail selectedFolderName lastError updatedAt'
      ),
      EmailLog.find({ to: user.email, status: { $in: ['failed', 'bounced', 'ambiguous'] } })
        .select('subject category provider status errorMessage createdAt')
        .sort({ createdAt: -1 })
        .limit(10),
    ]);

  return {
    account: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      adminRoleKey: user.adminRoleKey || '',
      isActive: Boolean(user.isActive),
      emailVerified: Boolean(user.emailVerified),
      emailVerifiedAt: user.emailVerifiedAt,
      hasPassword: Boolean(user.hasPassword),
      googleSignInLinked: Boolean(user.authProviders?.google?.email),
      googleSignInEmail: user.authProviders?.google?.email || '',
      lastLoginAt: user.lastLoginAt,
      lastActiveAt: user.lastActiveAt,
      createdAt: user.createdAt,
    },
    activeSessions: sessions,
    recentHostedMeetings: recentMeetings,
    recordingOperationalStatus: recordings,
    storageConnections: {
      googleDrive: driveConn || { connectionStatus: 'disconnected' },
      additionalProviders: cloudConns || [],
    },
    recentEmailFailures: recentEmailErrors,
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
