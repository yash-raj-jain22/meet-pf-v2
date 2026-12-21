import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  MEETING_STATUS,
  PARTICIPANT_STATUS,
} from '../../constants/index.js';
import {
  AccountRestriction,
  AdminAuditLog,
  AdminRole,
  EmergencyOperation,
  Meeting,
  MeetingAdministrativePermission,
  NewsletterSubscriber,
  OwnerGhostSession,
  Recording,
  SecurityEvent,
  SecurityInvestigation,
  Session,
  SupportAccessSession,
  SystemSetting,
  User,
} from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { env } from '../../config/env.js';
import { JOB_PRIORITY, JOB_TYPE } from '../../constants/index.js';
import { enqueueJob } from '../jobQueueService.js';
import { buildPasswordResetEmail, verifyBrevoConnection } from '../emailService.js';
import { checkLiveKitHealth, deleteLiveKitRoom, stopLiveKitEgress } from '../livekitService.js';
import { endMeetingForAll } from '../../modules/meetings/meetings.service.js';
import { getSocketIO, emitToOwnerRadar, emitToMeeting } from '../../socket/emitter.js';
import { normalizeCanonicalRole } from '../rbacService.js';
import {
  DEFAULT_EMERGENCY_POLICY,
  getPlatformEmergencyPolicy,
  invalidateEmergencyPolicyCache,
  recordSecurityEvent,
  writeOwnerAudit,
} from './securityService.js';

export async function getOwnerOverview() {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const activeThreshold = new Date(Date.now() - 15 * 60_000);

  const [
    totalUsers,
    currentlyActiveUsers,
    activeMeetings,
    meetingsCreatedToday,
    totalMeetings,
    activeSubscriptions,
    suspendedAccounts,
    lockedAccounts,
    openSecurityCases,
    unackedSecurityEvents,
    reportedMeetings,
    activeGhostSessions,
    emergencyPolicy,
    recentAuditLogs,
    livekitHealth,
    brevoHealth,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true, lastActiveAt: { $gte: activeThreshold } }),
    Meeting.countDocuments({ status: { $in: [MEETING_STATUS.LIVE, MEETING_STATUS.WAITING] } }),
    Meeting.countDocuments({ createdAt: { $gte: startOfToday } }),
    Meeting.countDocuments(),
    NewsletterSubscriber.countDocuments({ status: 'subscribed', suppressed: false }),
    User.countDocuments({ $or: [{ isActive: false }, { suspendedAt: { $ne: null } }] }),
    User.countDocuments({ lockedUntil: { $gt: new Date() } }),
    SecurityInvestigation.countDocuments({ status: { $in: ['open', 'investigating'] } }),
    SecurityEvent.countDocuments({ acknowledgedAt: null, severity: { $in: ['high', 'critical'] } }),
    Meeting.countDocuments({ reportedCount: { $gt: 0 } }),
    OwnerGhostSession.countDocuments({ status: 'active', expiresAt: { $gt: new Date() } }),
    getPlatformEmergencyPolicy({ bypassCache: true }),
    AdminAuditLog.find().sort({ createdAt: -1 }).limit(10),
    checkLiveKitHealth().catch(() => ({ ok: false, status: 'error' })),
    verifyBrevoConnection().catch(() => ({ reachable: false, status: 'error' })),
  ]);

  const io = getSocketIO();

  return {
    stats: {
      totalUsers,
      currentlyActiveUsers,
      activeMeetings,
      meetingsCreatedToday,
      totalMeetings,
      activeSubscriptions,
      suspendedAccounts,
      lockedAccounts,
      securityIncidents: openSecurityCases + unackedSecurityEvents,
      openSecurityCases,
      unackedSecurityEvents,
      reportedMeetings,
      activeGhostSessions,
    },
    systemHealth: {
      apiStatus: 'operational',
      database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      socketIO: io ? 'connected' : 'offline',
      socketClients: io?.engine?.clientsCount ?? 0,
      livekit: livekitHealth?.status || (livekitHealth?.ok ? 'connected' : 'unconfigured'),
      brevo: brevoHealth?.status || (brevoHealth?.reachable ? 'connected' : 'unconfigured'),
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      nodeVersion: process.version,
    },
    emergencyPolicy,
    recentAuditLogs,
  };
}

export async function getOwnerAnalytics({ days = 14 } = {}) {
  const numDays = Math.max(7, Math.min(90, Number(days) || 14));
  const since = new Date(Date.now() - numDays * 86400_000);

  const [meetingsByDay, usersByDay, securityBySeverity, rolesBreakdown, topModerated] =
    await Promise.all([
      Meeting.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            total: { $sum: 1 },
            ended: { $sum: { $cond: [{ $eq: ['$status', 'ended'] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      User.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            signups: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      SecurityEvent.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]),
      User.aggregate([
        {
          $group: {
            _id: {
              $cond: [{ $eq: ['$role', 'owner'] }, 'owner', { $ifNull: ['$adminRoleKey', 'user'] }],
            },
            count: { $sum: 1 },
          },
        },
      ]),
      MeetingAdministrativePermission.find()
        .sort({ actionsCount: -1, createdAt: -1 })
        .limit(8)
        .select('meetingCode interventionType reason actionsCount status createdAt'),
    ]);

  return {
    rangeDays: numDays,
    meetingsByDay,
    usersByDay,
    securityBySeverity: Object.fromEntries(securityBySeverity.map((s) => [s._id, s.count])),
    rolesBreakdown,
    topInterventions: topModerated,
  };
}

export async function listOwnerUsers({ search = '', roleFilter = 'all', status = 'all', page = 1, limit = 25 }) {
  const filter = {};
  if (search && search.trim()) {
    const clean = search.trim();
    const rx = new RegExp(clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const orClauses = [{ name: rx }, { email: rx }, { username: rx }];
    if (mongoose.isValidObjectId(clean)) {
      orClauses.push({ _id: clean });
    }
    filter.$or = orClauses;
  }
  if (roleFilter === 'owner') {
    filter.role = 'owner';
  } else if (roleFilter === 'user') {
    filter.role = 'member';
    filter.$and = [...(filter.$and || []), { $or: [{ adminRoleKey: '' }, { adminRoleKey: { $exists: false } }] }];
  } else if (roleFilter !== 'all') {
    filter.adminRoleKey = roleFilter.toLowerCase();
  }
  if (status === 'suspended') {
    filter.$and = [...(filter.$and || []), { $or: [{ isActive: false }, { suspendedAt: { $ne: null } }] }];
  } else if (status === 'locked') {
    filter.lockedUntil = { $gt: new Date() };
  } else if (status === 'active') {
    filter.isActive = true;
    filter.suspendedAt = null;
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const pageLimit = Math.max(1, Math.min(50, Number(limit) || 25));

  const [total, users, roles] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select(
        'name email username role adminRoleKey isActive emailVerified suspendedAt suspensionReason lockedUntil lockReason requireMfaReenrollment subscriptionPlan lastLoginAt lastActiveAt createdAt twoFactor.enabled'
      )
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * pageLimit)
      .limit(pageLimit),
    AdminRole.find().select('key name description isProtectedOwner'),
  ]);

  return {
    users: users.map((u) => ({
      ...u.toJSON(),
      canonicalRole: normalizeCanonicalRole(u),
    })),
    roles,
    pagination: {
      page: pageNum,
      limit: pageLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageLimit)),
    },
  };
}

export async function getOwnerAccountSupportDetail(userId) {
  const user = await User.findById(userId).select(
    'name email username role adminRoleKey isActive emailVerified emailVerifiedAt hasPassword authProviders.google.email authProviders.google.linkedAt subscriptionPlan suspendedAt suspensionReason lockedUntil lockReason requireMfaReenrollment supportNotes lastLoginAt lastActiveAt createdAt twoFactor.enabled'
  );
  if (!user) throw ApiError.notFound('User account not found');

  const [sessions, meetingsHosted, securityEvents, restrictions, supportSessions] = await Promise.all([
    Session.find({ userId: user._id, revokedAt: null, expiresAt: { $gt: new Date() } })
      .select('deviceLabel ipAddress lastUsedAt createdAt expiresAt')
      .sort({ lastUsedAt: -1 })
      .limit(20),
    Meeting.find({ $or: [{ hostId: user._id }, { originalHostId: user._id }] })
      .select('meetingCode title type status startedAt endedAt createdAt reportedCount')
      .sort({ createdAt: -1 })
      .limit(20),
    SecurityEvent.find({ $or: [{ userId: user._id }, { email: user.email }] })
      .sort({ createdAt: -1 })
      .limit(25),
    AccountRestriction.find({ userId: user._id }).sort({ createdAt: -1 }).limit(20),
    SupportAccessSession.find({ targetUserId: user._id }).sort({ createdAt: -1 }).limit(10),
  ]);

  return {
    user: {
      ...user.toJSON(),
      canonicalRole: normalizeCanonicalRole(user),
      googleLinked: Boolean(user.authProviders?.google?.email),
      googleEmail: user.authProviders?.google?.email || '',
    },
    activeSessions: sessions,
    meetingsHosted,
    securityEvents,
    restrictions,
    supportSessions,
  };
}

export async function executeOwnerAccountSupportAction({
  targetUserId,
  action,
  payload = {},
  reason = 'Owner support action',
  ownerUser,
  ghostSession,
  ipAddress = '',
}) {
  const target = await User.findById(targetUserId);
  if (!target) throw ApiError.notFound('Target user not found');

  const cleanReason = String(reason || 'Owner support action').trim().slice(0, 400);
  const prevState = {
    isActive: target.isActive,
    suspendedAt: target.suspendedAt,
    lockedUntil: target.lockedUntil,
    requireMfaReenrollment: target.requireMfaReenrollment,
  };

  if (
    String(target._id) === String(ownerUser._id) &&
    ['suspend', 'temp_lock'].includes(action)
  ) {
    throw ApiError.forbidden('Primary Owner account cannot suspend or lock itself');
  }

  let result = {};
  switch (action) {
    case 'suspend': {
      target.isActive = false;
      target.suspendedAt = new Date();
      target.suspensionReason = cleanReason;
      target.suspendedBy = ownerUser._id;
      target.tokenVersion = (target.tokenVersion || 0) + 1;
      await target.save();
      await Session.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      await AccountRestriction.create({
        userId: target._id,
        type: 'suspend',
        reason: cleanReason,
        appliedByOwnerId: ownerUser._id,
        ghostSessionId: ghostSession._id,
      });
      await recordSecurityEvent({
        eventType: 'admin_action',
        severity: 'high',
        userId: target._id,
        email: target.email,
        ipAddress,
        summary: `Account suspended by Owner: ${cleanReason}`,
      });
      result = { suspended: true };
      break;
    }

    case 'restore': {
      target.isActive = true;
      target.suspendedAt = null;
      target.suspensionReason = '';
      target.suspendedBy = null;
      target.lockedUntil = null;
      target.lockReason = '';
      await target.save();
      await AccountRestriction.updateMany(
        { userId: target._id, active: true, type: { $in: ['suspend', 'temp_lock'] } },
        { $set: { active: false, liftedAt: new Date(), liftedByOwnerId: ownerUser._id } }
      );
      result = { restored: true };
      break;
    }

    case 'temp_lock': {
      const hours = Math.max(1, Math.min(720, Number(payload.hours) || 24));
      const until = new Date(Date.now() + hours * 3600_000);
      target.lockedUntil = until;
      target.lockReason = cleanReason;
      target.tokenVersion = (target.tokenVersion || 0) + 1;
      await target.save();
      await Session.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      await AccountRestriction.create({
        userId: target._id,
        type: 'temp_lock',
        reason: cleanReason,
        expiresAt: until,
        appliedByOwnerId: ownerUser._id,
        ghostSessionId: ghostSession._id,
      });
      result = { lockedUntil: until };
      break;
    }

    case 'unlock': {
      target.lockedUntil = null;
      target.lockReason = '';
      await target.save();
      await AccountRestriction.updateMany(
        { userId: target._id, active: true, type: 'temp_lock' },
        { $set: { active: false, liftedAt: new Date(), liftedByOwnerId: ownerUser._id } }
      );
      result = { unlocked: true };
      break;
    }

    case 'revoke_sessions': {
      target.tokenVersion = (target.tokenVersion || 0) + 1;
      await target.save();
      const upd = await Session.updateMany(
        { userId: target._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      await recordSecurityEvent({
        eventType: 'session_revoked',
        severity: 'medium',
        userId: target._id,
        email: target.email,
        ipAddress,
        summary: `All active sessions revoked by Owner: ${cleanReason}`,
      });
      result = { revokedCount: upd.modifiedCount || 0 };
      break;
    }

    case 'trigger_password_reset': {
      const rawReset = randomToken(32);
      target.passwordReset = {
        tokenHash: sha256(rawReset),
        expiresAt: new Date(Date.now() + 60 * 60_000),
      };
      await target.save();
      const resetUrl = `${env.frontendUrl}/reset-password?token=${encodeURIComponent(rawReset)}`;
      const mail = buildPasswordResetEmail({ name: target.name, resetUrl });
      await enqueueJob({
        type: JOB_TYPE.SEND_EMAIL,
        priority: JOB_PRIORITY.HIGH,
        payload: { to: target.email, category: 'security', priority: 'high', ...mail },
      }).catch(() => {});
      result = { resetEmailQueued: true };
      break;
    }

    case 'require_mfa_reenrollment': {
      target.requireMfaReenrollment = true;
      target.twoFactor.enabled = false;
      target.twoFactor.secretEncrypted = '';
      target.twoFactor.pendingSecretEncrypted = '';
      target.twoFactor.backupCodesHash = [];
      target.tokenVersion = (target.tokenVersion || 0) + 1;
      await target.save();
      await Session.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      await AccountRestriction.create({
        userId: target._id,
        type: 'mfa_reenroll',
        reason: cleanReason,
        appliedByOwnerId: ownerUser._id,
        ghostSessionId: ghostSession._id,
      });
      result = { mfaResetRequired: true };
      break;
    }

    case 'add_support_note': {
      const noteText = String(payload.note || '').trim().slice(0, 1000);
      if (!noteText) throw ApiError.badRequest('Support note text is required');
      target.supportNotes.unshift({
        id: crypto.randomUUID(),
        note: noteText,
        authorId: ownerUser._id,
        authorEmail: ownerUser.email,
        createdAt: new Date(),
      });
      target.supportNotes = target.supportNotes.slice(0, 50);
      await target.save();
      result = { notesCount: target.supportNotes.length };
      break;
    }

    case 'consent_support_session': {
      // Explicit, policy-compliant consent support record without hidden impersonation
      const sup = await SupportAccessSession.create({
        supportAdminId: ownerUser._id,
        supportAdminEmail: ownerUser.email,
        supportAdminName: ownerUser.name,
        targetType: 'account',
        mode: 'observer',
        targetId: String(target._id),
        targetUserId: target._id,
        reason: cleanReason,
        permissionBasis: 'user_consent',
        status: 'approved',
        expiresAt: new Date(Date.now() + 30 * 60_000),
        actionsPerformed: [`support_session.logged:${cleanReason}`],
      });
      result = { supportSession: sup };
      break;
    }

    default:
      throw ApiError.badRequest(`Unsupported account support action: ${action}`);
  }

  await writeOwnerAudit({
    actor: ownerUser,
    sessionId: String(ghostSession._id),
    action: `owner.account.${action}`,
    targetType: 'user',
    targetId: String(target._id),
    targetLabel: target.email,
    previousState: prevState,
    newState: {
      isActive: target.isActive,
      suspendedAt: target.suspendedAt,
      lockedUntil: target.lockedUntil,
      requireMfaReenrollment: target.requireMfaReenrollment,
    },
    reason: cleanReason,
    ipAddress,
  });

  return { ok: true, action, ...result };
}

export async function getSecurityCenterData({ severity = 'all', eventType = 'all', caseStatus = 'all', limit = 50 }) {
  const evtFilter = {};
  if (severity !== 'all') evtFilter.severity = severity;
  if (eventType !== 'all') evtFilter.eventType = eventType;

  const caseFilter = {};
  if (caseStatus !== 'all') caseFilter.status = caseStatus;

  const boundedLimit = Math.max(10, Math.min(100, Number(limit) || 50));

  const [events, cases, activeSessionsCount, recentFailedAuthCount] = await Promise.all([
    SecurityEvent.find(evtFilter).sort({ createdAt: -1 }).limit(boundedLimit),
    SecurityInvestigation.find(caseFilter)
      .sort({ createdAt: -1 })
      .limit(40)
      .populate('targetUserId', 'name email')
      .populate('assignedToUserId', 'name email')
      .populate('createdByUserId', 'name email'),
    Session.countDocuments({ revokedAt: null, expiresAt: { $gt: new Date() } }),
    SecurityEvent.countDocuments({
      eventType: 'failed_auth',
      createdAt: { $gte: new Date(Date.now() - 24 * 3600_000) },
    }),
  ]);

  return {
    events,
    investigations: cases,
    metrics: {
      activeUserSessions: activeSessionsCount,
      failedAuthLast24h: recentFailedAuthCount,
      openCases: cases.filter((c) => ['open', 'investigating'].includes(c.status)).length,
      criticalUnacked: events.filter((e) => !e.acknowledgedAt && e.severity === 'critical').length,
    },
  };
}

export async function createSecurityInvestigation({
  title,
  description = '',
  severity = 'medium',
  targetUserEmail = '',
  targetMeetingCode = '',
  linkedEventIds = [],
  ownerUser,
  ghostSession,
  ipAddress = '',
}) {
  let targetUser = null;
  if (targetUserEmail) {
    targetUser = await User.findOne({ email: String(targetUserEmail).toLowerCase().trim() }).select('_id email');
  }
  const count = await SecurityInvestigation.countDocuments();
  const caseNumber = `SEC-${String(count + 1001)}`;

  const doc = await SecurityInvestigation.create({
    caseNumber,
    title: String(title || 'Security Investigation').trim(),
    description: String(description || '').trim(),
    severity,
    status: 'open',
    targetUserId: targetUser?._id || null,
    targetMeetingCode: String(targetMeetingCode || '').toLowerCase().trim(),
    assignedToUserId: ownerUser._id,
    createdByUserId: ownerUser._id,
    linkedEventIds,
  });

  await writeOwnerAudit({
    actor: ownerUser,
    sessionId: String(ghostSession._id),
    action: 'owner.security.case_created',
    targetType: 'security_case',
    targetId: doc.caseNumber,
    targetLabel: doc.title,
    newState: { status: doc.status, severity: doc.severity },
    ipAddress,
  });

  return doc;
}

export async function updateSecurityInvestigation({
  caseId,
  status,
  note = '',
  resolution = '',
  ownerUser,
  ghostSession,
  ipAddress = '',
}) {
  const doc = await SecurityInvestigation.findById(caseId);
  if (!doc) throw ApiError.notFound('Security case not found');
  const prevState = { status: doc.status, resolution: doc.resolution };

  if (status && ['open', 'investigating', 'mitigated', 'closed'].includes(status)) {
    doc.status = status;
    if (status === 'closed') doc.closedAt = new Date();
  }
  if (resolution) doc.resolution = String(resolution).trim();
  if (note && note.trim()) {
    doc.notes.unshift({
      id: crypto.randomUUID(),
      note: String(note).trim().slice(0, 1000),
      authorId: ownerUser._id,
      authorEmail: ownerUser.email,
      createdAt: new Date(),
    });
  }
  await doc.save();

  await writeOwnerAudit({
    actor: ownerUser,
    sessionId: String(ghostSession._id),
    action: 'owner.security.case_updated',
    targetType: 'security_case',
    targetId: doc.caseNumber,
    targetLabel: doc.title,
    previousState: prevState,
    newState: { status: doc.status, resolution: doc.resolution },
    reason: note || resolution,
    ipAddress,
  });

  return doc;
}

export async function executeEmergencyControl({
  operationType,
  enabled = true,
  targetId = '',
  integrationKey = '',
  featureKey = '',
  maintenanceMessage = '',
  reason,
  ownerUser,
  ghostSession,
  ipAddress = '',
}) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw ApiError.badRequest('A written reason is required for emergency platform operations', 'REASON_REQUIRED');
  }

  const prevPolicy = await getPlatformEmergencyPolicy({ bypassCache: true });
  const nextPolicy = JSON.parse(JSON.stringify(prevPolicy));
  let opResult = {};

  switch (operationType) {
    case 'disable_meeting_creation':
      nextPolicy.disableMeetingCreation = Boolean(enabled);
      break;

    case 'disable_public_links':
      nextPolicy.disablePublicLinks = Boolean(enabled);
      break;

    case 'maintenance_mode':
      nextPolicy.maintenanceMode = Boolean(enabled);
      if (maintenanceMessage) nextPolicy.maintenanceMessage = String(maintenanceMessage).trim().slice(0, 300);
      break;

    case 'disable_integrations':
      if (!integrationKey || !Object.prototype.hasOwnProperty.call(nextPolicy.disabledIntegrations, integrationKey)) {
        throw ApiError.badRequest('Valid integrationKey is required');
      }
      nextPolicy.disabledIntegrations[integrationKey] = Boolean(enabled);
      break;

    case 'feature_toggle':
      if (!featureKey || !Object.prototype.hasOwnProperty.call(nextPolicy.featureFlags, featureKey)) {
        throw ApiError.badRequest('Valid featureKey is required');
      }
      nextPolicy.featureFlags[featureKey] = Boolean(enabled);
      break;

    case 'suspend_user': {
      if (!targetId) throw ApiError.badRequest('targetId (user ID or email) required');
      const u = mongoose.isValidObjectId(targetId)
        ? await User.findById(targetId)
        : await User.findOne({ email: String(targetId).toLowerCase().trim() });
      if (!u) throw ApiError.notFound('Target user not found');
      opResult = await executeOwnerAccountSupportAction({
        targetUserId: u._id,
        action: 'suspend',
        reason: `[Emergency] ${cleanReason}`,
        ownerUser,
        ghostSession,
        ipAddress,
      });
      break;
    }

    case 'terminate_meeting': {
      if (!targetId) throw ApiError.badRequest('targetId (meetingCode) required');
      const m = await Meeting.findOne({ meetingCode: String(targetId).toLowerCase().trim() });
      if (!m) throw ApiError.notFound('Meeting not found');
      await endMeetingForAll(
        m,
        { participantIdentity: `owner_emergency:${ownerUser._id}`, displayName: `Platform Owner (${ownerUser.name})` },
        ownerUser
      );
      await deleteLiveKitRoom(m.livekitRoomName).catch(() => {});
      opResult = { terminatedMeeting: m.meetingCode };
      break;
    }

    case 'revoke_compromised_sessions': {
      // Revoke all non-owner active user sessions immediately and bump tokenVersion
      const memberRes = await User.updateMany(
        { role: { $ne: 'owner' } },
        { $inc: { tokenVersion: 1 } }
      );
      const sessRes = await Session.updateMany(
        { revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
      opResult = { usersRotated: memberRes.modifiedCount || 0, sessionsRevoked: sessRes.modifiedCount || 0 };
      break;
    }

    case 'restore_platform': {
      Object.assign(nextPolicy, JSON.parse(JSON.stringify(DEFAULT_EMERGENCY_POLICY)));
      await EmergencyOperation.updateMany(
        { active: true },
        { $set: { active: false, restoredAt: new Date(), restoredByUserId: ownerUser._id } }
      );
      break;
    }

    default:
      throw ApiError.badRequest(`Unsupported emergency operation: ${operationType}`);
  }

  nextPolicy.updatedAt = new Date().toISOString();
  nextPolicy.reason = cleanReason;

  await SystemSetting.findOneAndUpdate(
    { key: 'platform_emergency' },
    { $set: { value: nextPolicy, updatedBy: ownerUser._id } },
    { upsert: true }
  );
  invalidateEmergencyPolicyCache();

  const opDoc = await EmergencyOperation.create({
    operationType,
    reason: cleanReason,
    targetId: String(targetId || integrationKey || featureKey || 'platform'),
    previousState: prevPolicy,
    newState: nextPolicy,
    active: operationType !== 'restore_platform',
    executedByUserId: ownerUser._id,
    ghostSessionId: ghostSession._id,
  });

  await Promise.all([
    recordSecurityEvent({
      eventType: 'emergency_op',
      severity: 'critical',
      userId: ownerUser._id,
      email: ownerUser.email,
      ipAddress,
      summary: `Emergency operation executed (${operationType}): ${cleanReason}`,
      details: { targetId, enabled, ...opResult },
    }),
    writeOwnerAudit({
      actor: ownerUser,
      sessionId: String(ghostSession._id),
      action: `owner.emergency.${operationType}`,
      targetType: 'emergency',
      targetId: String(opDoc._id),
      targetLabel: operationType,
      previousState: prevPolicy,
      newState: nextPolicy,
      reason: cleanReason,
      metadata: opResult,
      ipAddress,
    }),
  ]);

  emitToOwnerRadar('owner:emergency_updated', { policy: nextPolicy, operation: opDoc });
  return { operation: opDoc, policy: nextPolicy, ...opResult };
}

export async function listOwnerAuditLogs({ action = 'all', targetType = 'all', search = '', page = 1, limit = 50 }) {
  const filter = {};
  if (action !== 'all') filter.action = new RegExp(action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (targetType !== 'all') filter.targetType = targetType;
  if (search && search.trim()) {
    const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ actorEmail: rx }, { action: rx }, { targetId: rx }, { targetLabel: rx }, { reason: rx }];
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const pageLimit = Math.max(1, Math.min(100, Number(limit) || 50));

  const [total, logs] = await Promise.all([
    AdminAuditLog.countDocuments(filter),
    AdminAuditLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((pageNum - 1) * pageLimit)
      .limit(pageLimit),
  ]);

  return {
    logs,
    pagination: {
      page: pageNum,
      limit: pageLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageLimit)),
    },
  };
}
