import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import {
  activateGhostMode,
  deactivateGhostMode,
  getOrCreateOwnerProfile,
  getOwnerAuthStatus,
  listOwnerGhostSessions,
  reauthenticateGhostSession,
  revokeOwnerGhostSession,
  setGhostCookie,
} from '../../services/owner/ownerAuthService.js';
import {
  executeOwnerHostAction,
  getOwnerMeetingControlDetail,
  listRadarMeetings,
} from '../../services/owner/ownerHostControlService.js';
import {
  createSecurityInvestigation,
  executeEmergencyControl,
  executeOwnerAccountSupportAction,
  getOwnerAccountSupportDetail,
  getOwnerAnalytics,
  getOwnerOverview,
  getSecurityCenterData,
  listOwnerAuditLogs,
  listOwnerUsers,
  updateSecurityInvestigation,
} from '../../services/owner/ownerAdminService.js';
import {
  clearGhostCookie,
  getPlatformEmergencyPolicy,
  writeOwnerAudit,
} from '../../services/owner/securityService.js';
import { SecurityEvent } from '../../database/models/index.js';

export const getStatus = asyncHandler(async (req, res) => {
  const data = await getOwnerAuthStatus(req);
  res.json({ ok: true, data });
});

export const activateGhost = asyncHandler(async (req, res) => {
  const { password = '', totpCode = '', otpCode = '', reason = '' } = req.body || {};
  const { session, ghostToken, profile } = await activateGhostMode({
    user: req.user,
    password,
    totpCode,
    otpCode,
    reason,
    ipAddress: req.ip || '',
    userAgent: req.headers['user-agent'] || '',
  });
  setGhostCookie(res, ghostToken, session.expiresAt);
  res.status(201).json({
    ok: true,
    data: {
      ghostToken,
      session: {
        id: String(session._id),
        activatedAt: session.activatedAt,
        expiresAt: session.expiresAt,
        lastVerifiedAuthAt: session.lastVerifiedAuthAt,
        mfaVerified: session.mfaVerified,
        reason: session.reason,
      },
      profile,
    },
  });
});

export const reauthGhost = asyncHandler(async (req, res) => {
  const { password = '', totpCode = '', otpCode = '' } = req.body || {};
  const data = await reauthenticateGhostSession({
    user: req.user,
    ghostSession: req.ghostSession,
    password,
    totpCode,
    otpCode,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const deactivateGhost = asyncHandler(async (req, res) => {
  const data = await deactivateGhostMode({
    user: req.user,
    ghostSession: req.ghostSession,
    reason: req.body?.reason || 'Manual deactivation',
    ipAddress: req.ip || '',
  });
  clearGhostCookie(res);
  res.json({ ok: true, data });
});

export const listGhostSessions = asyncHandler(async (req, res) => {
  const sessions = await listOwnerGhostSessions(req.user._id);
  res.json({ ok: true, data: { sessions } });
});

export const revokeGhostSession = asyncHandler(async (req, res) => {
  const session = await revokeOwnerGhostSession({
    ownerUser: req.user,
    sessionId: req.params.id,
    reason: req.body?.reason || 'Session revoked from Owner Control Center',
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data: { session } });
});

export const getOverview = asyncHandler(async (_req, res) => {
  const data = await getOwnerOverview();
  res.json({ ok: true, data });
});

export const getAnalytics = asyncHandler(async (req, res) => {
  const data = await getOwnerAnalytics({ days: req.query.days });
  res.json({ ok: true, data });
});

export const getRadarMeetings = asyncHandler(async (req, res) => {
  const data = await listRadarMeetings({
    search: req.query.search || '',
    status: req.query.status || 'active',
    recording: req.query.recording || 'all',
    sortBy: req.query.sortBy || 'createdAt',
    sortDir: req.query.sortDir || 'desc',
    page: req.query.page || 1,
    limit: req.query.limit || 20,
  });
  res.json({ ok: true, data });
});

export const getMeetingControl = asyncHandler(async (req, res) => {
  const data = await getOwnerMeetingControlDetail(req.params.code);
  await writeOwnerAudit({
    actor: req.user,
    sessionId: String(req.ghostSession._id),
    action: 'owner.meeting.inspected',
    targetType: 'meeting',
    targetId: req.params.code,
    targetLabel: data.meeting?.title || req.params.code,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const runMeetingHostAction = asyncHandler(async (req, res) => {
  const { action, payload = {}, reason = '' } = req.body || {};
  if (!action) throw ApiError.badRequest('action is required');
  const data = await executeOwnerHostAction({
    rawCode: req.params.code,
    action,
    payload,
    reason,
    ownerUser: req.user,
    ghostSession: req.ghostSession,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const listUsers = asyncHandler(async (req, res) => {
  const data = await listOwnerUsers({
    search: req.query.search || '',
    roleFilter: req.query.role || 'all',
    status: req.query.status || 'all',
    page: req.query.page || 1,
    limit: req.query.limit || 25,
  });
  res.json({ ok: true, data });
});

export const getAccountSupport = asyncHandler(async (req, res) => {
  const data = await getOwnerAccountSupportDetail(req.params.id);
  await writeOwnerAudit({
    actor: req.user,
    sessionId: String(req.ghostSession._id),
    action: 'owner.account.inspected',
    targetType: 'user',
    targetId: req.params.id,
    targetLabel: data.user?.email || '',
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const runAccountSupportAction = asyncHandler(async (req, res) => {
  const { action, payload = {}, reason = '' } = req.body || {};
  if (!action) throw ApiError.badRequest('action is required');
  const data = await executeOwnerAccountSupportAction({
    targetUserId: req.params.id,
    action,
    payload,
    reason,
    ownerUser: req.user,
    ghostSession: req.ghostSession,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const getSecurityCenter = asyncHandler(async (req, res) => {
  const data = await getSecurityCenterData({
    severity: req.query.severity || 'all',
    eventType: req.query.eventType || 'all',
    caseStatus: req.query.caseStatus || 'all',
    limit: req.query.limit || 50,
  });
  res.json({ ok: true, data });
});

export const acknowledgeEvent = asyncHandler(async (req, res) => {
  const evt = await SecurityEvent.findByIdAndUpdate(
    req.params.id,
    { $set: { acknowledgedAt: new Date(), acknowledgedByUserId: req.user._id } },
    { new: true }
  );
  if (!evt) throw ApiError.notFound('Security event not found');
  await writeOwnerAudit({
    actor: req.user,
    sessionId: String(req.ghostSession._id),
    action: 'owner.security.event_acknowledged',
    targetType: 'security_case',
    targetId: String(evt._id),
    targetLabel: evt.summary,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data: { event: evt } });
});

export const createSecurityCase = asyncHandler(async (req, res) => {
  const doc = await createSecurityInvestigation({
    ...(req.body || {}),
    ownerUser: req.user,
    ghostSession: req.ghostSession,
    ipAddress: req.ip || '',
  });
  res.status(201).json({ ok: true, data: { investigation: doc } });
});

export const updateSecurityCase = asyncHandler(async (req, res) => {
  const doc = await updateSecurityInvestigation({
    caseId: req.params.id,
    ...(req.body || {}),
    ownerUser: req.user,
    ghostSession: req.ghostSession,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data: { investigation: doc } });
});

export const getEmergencyStatus = asyncHandler(async (_req, res) => {
  const policy = await getPlatformEmergencyPolicy({ bypassCache: true });
  res.json({ ok: true, data: { policy } });
});

export const triggerEmergencyControl = asyncHandler(async (req, res) => {
  const data = await executeEmergencyControl({
    ...(req.body || {}),
    ownerUser: req.user,
    ghostSession: req.ghostSession,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data });
});

export const getAuditLogs = asyncHandler(async (req, res) => {
  const data = await listOwnerAuditLogs({
    action: req.query.action || 'all',
    targetType: req.query.targetType || 'all',
    search: req.query.search || '',
    page: req.query.page || 1,
    limit: req.query.limit || 50,
  });
  res.json({ ok: true, data });
});

export const getOwnerSettings = asyncHandler(async (req, res) => {
  const [profile, emergencyPolicy] = await Promise.all([
    getOrCreateOwnerProfile(req.user),
    getPlatformEmergencyPolicy({ bypassCache: true }),
  ]);
  res.json({ ok: true, data: { profile, emergencyPolicy } });
});

export const updateOwnerSettings = asyncHandler(async (req, res) => {
  const profile = await getOrCreateOwnerProfile(req.user);
  const prevState = profile.toObject();
  const body = req.body || {};

  if (typeof body.displayAlias === 'string' && body.displayAlias.trim()) {
    profile.displayAlias = body.displayAlias.trim().slice(0, 80);
  }
  if (['standard', 'strict'].includes(body.securityLevel)) {
    profile.securityLevel = body.securityLevel;
  }
  if (body.requireRecentAuthMinutes !== undefined) {
    profile.requireRecentAuthMinutes = Math.max(5, Math.min(120, Number(body.requireRecentAuthMinutes) || 15));
  }
  if (typeof body.requireMfaForGhostActivation === 'boolean') {
    profile.requireMfaForGhostActivation = body.requireMfaForGhostActivation;
  }
  if (typeof body.requireMfaForEmergencyActions === 'boolean') {
    profile.requireMfaForEmergencyActions = body.requireMfaForEmergencyActions;
  }
  if (body.ghostSessionMaxMinutes !== undefined) {
    profile.ghostSessionMaxMinutes = Math.max(15, Math.min(480, Number(body.ghostSessionMaxMinutes) || 240));
  }
  await profile.save();

  await writeOwnerAudit({
    actor: req.user,
    sessionId: String(req.ghostSession._id),
    action: 'owner.settings.updated',
    targetType: 'system',
    targetId: String(profile._id),
    targetLabel: 'Owner Security Profile',
    previousState: {
      securityLevel: prevState.securityLevel,
      requireRecentAuthMinutes: prevState.requireRecentAuthMinutes,
    },
    newState: {
      securityLevel: profile.securityLevel,
      requireRecentAuthMinutes: profile.requireRecentAuthMinutes,
    },
    ipAddress: req.ip || '',
  });

  res.json({ ok: true, data: { profile } });
});
