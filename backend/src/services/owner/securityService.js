import mongoose from 'mongoose';
import { AdminAuditLog, SecurityEvent, SystemSetting, User } from '../../database/models/index.js';
import { emitToOwnerRadar } from '../../socket/emitter.js';
import { env } from '../../config/env.js';
import { COOKIE_NAMES } from '../../constants/index.js';
import { verifyAccessToken } from '../tokenService.js';

export const DEFAULT_EMERGENCY_POLICY = {
  maintenanceMode: false,
  maintenanceMessage:
    'Meridian is temporarily in platform maintenance mode initiated by the administrator.',
  disableMeetingCreation: false,
  disablePublicLinks: false,
  disableRegistration: false,
  disabledIntegrations: {
    googleDrive: false,
    onedrive: false,
    dropbox: false,
    brevo: false,
    groq: false,
    gemini: false,
    cloudinary: false,
  },
  featureFlags: {
    chatEnabled: true,
    recordingEnabled: true,
    screenShareEnabled: true,
  },
  updatedAt: null,
  reason: '',
};

let cachedPolicy = null;
let cachedAt = 0;

export function invalidateEmergencyPolicyCache() {
  cachedPolicy = null;
  cachedAt = 0;
}

export async function getPlatformEmergencyPolicy({ bypassCache = false } = {}) {
  if (!bypassCache && cachedPolicy && Date.now() - cachedAt < 3000) {
    return cachedPolicy;
  }
  if (mongoose.connection.readyState !== 1) {
    return { ...DEFAULT_EMERGENCY_POLICY };
  }
  const doc = await SystemSetting.findOne({ key: 'platform_emergency' });
  const raw = doc?.value || {};
  const merged = {
    ...DEFAULT_EMERGENCY_POLICY,
    ...raw,
    disabledIntegrations: {
      ...DEFAULT_EMERGENCY_POLICY.disabledIntegrations,
      ...(raw.disabledIntegrations || {}),
    },
    featureFlags: {
      ...DEFAULT_EMERGENCY_POLICY.featureFlags,
      ...(raw.featureFlags || {}),
    },
  };
  cachedPolicy = merged;
  cachedAt = Date.now();
  return merged;
}

export async function writeOwnerAudit({
  actor,
  sessionId = '',
  action,
  targetType,
  targetId = '',
  targetLabel = '',
  previousState = null,
  newState = null,
  reason = '',
  result = 'success',
  metadata = {},
  ipAddress = '',
}) {
  if (!actor?._id) return null;
  const entry = await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email || 'owner@meridian.local',
    actorName: actor.name || 'Owner',
    sessionId: sessionId ? String(sessionId) : '',
    action,
    targetType,
    targetId: String(targetId || ''),
    targetLabel: String(targetLabel || ''),
    previousState,
    newState,
    reason: String(reason || ''),
    result,
    metadata,
    ipAddress: String(ipAddress || ''),
  });
  emitToOwnerRadar?.('owner:audit_event', { audit: entry });
  return entry;
}

export async function recordSecurityEvent({
  eventType,
  severity = 'medium',
  userId = null,
  email = '',
  meetingCode = '',
  ipAddress = '',
  userAgent = '',
  summary,
  details = {},
}) {
  if (mongoose.connection.readyState !== 1) return null;
  try {
    const evt = await SecurityEvent.create({
      eventType,
      severity,
      userId,
      email: String(email || '').toLowerCase().trim(),
      meetingCode: String(meetingCode || '').toLowerCase().trim(),
      ipAddress: String(ipAddress || ''),
      userAgent: String(userAgent || '').slice(0, 400),
      summary: String(summary || eventType).slice(0, 400),
      details,
    });
    emitToOwnerRadar?.('owner:security_event', { event: evt });
    return evt;
  } catch {
    return null;
  }
}

export function maintenanceModeGuard(req, res, next) {
  const url = String(req.originalUrl || req.url || '');
  const exemptPrefixes = [
    '/api/v1/health',
    '/api/v1/owner',
    '/api/v1/auth/login',
    '/api/v1/auth/google',
    '/api/v1/auth/otp',
    '/api/v1/auth/session',
    '/api/v1/auth/me',
    '/api/v1/auth/refresh',
    '/api/v1/auth/logout',
    '/api/v1/auth/status',
    '/api/v1/auth/2fa',
    '/api/v1/webhooks',
  ];
  if (exemptPrefixes.some((p) => url.startsWith(p))) {
    return next();
  }

  getPlatformEmergencyPolicy()
    .then(async (policy) => {
      if (!policy.maintenanceMode) return next();
      try {
        const authHdr = req.headers?.authorization;
        const bearer = authHdr && authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
        const rawTok = bearer || req.cookies?.[COOKIE_NAMES.ACCESS_TOKEN] || '';
        if (rawTok) {
          const decoded = verifyAccessToken(rawTok);
          if (decoded?.sub) {
            const u = await User.findById(decoded.sub).select('role isActive');
            if (u && u.isActive && u.role === 'owner') return next();
          }
        }
      } catch {
        // invalid token treated as non-owner during maintenance
      }
      return res.status(503).json({
        ok: false,
        error: {
          code: 'MAINTENANCE_MODE',
          message: policy.maintenanceMessage || DEFAULT_EMERGENCY_POLICY.maintenanceMessage,
        },
      });
    })
    .catch(() => next());
}

export function clearGhostCookie(res) {
  res.clearCookie('meridian_ghost', {
    httpOnly: true,
    sameSite: env.isProduction ? 'none' : 'lax',
    secure: env.isProduction,
    path: '/api/v1/owner',
  });
}
