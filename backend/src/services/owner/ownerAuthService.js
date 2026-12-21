import bcrypt from 'bcryptjs';
import { COOKIE_NAMES, OWNER_PERMISSIONS } from '../../constants/index.js';
import { env } from '../../config/env.js';
import { OwnerGhostSession, OwnerProfile, User } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, randomToken, sha256 } from '../../utils/crypto.js';
import { verifyTotpCode } from '../../utils/totp.js';
import { verifyEmailOtp } from '../otpService.js';
import { normalizeCanonicalRole } from '../rbacService.js';
import { recordSecurityEvent, writeOwnerAudit } from './securityService.js';

export function extractGhostToken(req) {
  const headerToken = req.headers['x-owner-ghost-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  if (req.cookies?.[COOKIE_NAMES.GHOST_TOKEN]) {
    return req.cookies[COOKIE_NAMES.GHOST_TOKEN];
  }
  return '';
}

export async function getOrCreateOwnerProfile(ownerUser) {
  if (!ownerUser || ownerUser.role !== 'owner') {
    throw ApiError.forbidden('Owner role required', 'OWNER_REQUIRED');
  }
  return OwnerProfile.findOneAndUpdate(
    { userId: ownerUser._id },
    {
      $setOnInsert: {
        userId: ownerUser._id,
        displayAlias: ownerUser.name || 'Platform Owner',
        securityLevel: 'strict',
        requireRecentAuthMinutes: 15,
        requireMfaForGhostActivation: true,
        requireMfaForEmergencyActions: true,
        ghostSessionMaxMinutes: 240,
      },
    },
    { upsert: true, new: true }
  );
}

async function verifyOwnerCredentialsStepUp(userId, { password = '', totpCode = '', otpCode = '', requireMfa = false }) {
  const ownerDoc = await User.findById(userId).select('+passwordHash +twoFactor.secretEncrypted');
  if (!ownerDoc || !ownerDoc.isActive || ownerDoc.role !== 'owner') {
    throw ApiError.forbidden('Owner authorization required', 'OWNER_REQUIRED');
  }

  let factorVerified = false;
  let mfaVerified = false;

  if (otpCode) {
    await verifyEmailOtp({ email: ownerDoc.email, purpose: 'sensitive_action', code: String(otpCode).trim() });
    factorVerified = true;
    mfaVerified = true;
  } else if (password && ownerDoc.passwordHash) {
    const validPw = await bcrypt.compare(String(password), ownerDoc.passwordHash);
    if (!validPw) {
      throw ApiError.unauthorized('Invalid owner password confirmation', 'INVALID_CREDENTIALS');
    }
    factorVerified = true;
  }

  if (ownerDoc.twoFactor?.enabled) {
    if (totpCode) {
      const secret = decryptSecret(ownerDoc.twoFactor.secretEncrypted);
      if (!verifyTotpCode(secret, String(totpCode).trim())) {
        throw ApiError.unauthorized('Invalid 2FA authenticator code', 'INVALID_TWO_FACTOR_CODE');
      }
      mfaVerified = true;
    } else if (requireMfa && !otpCode) {
      throw ApiError.unauthorized(
        'Two-factor authentication code is required for Owner Ghost Mode',
        'MFA_REQUIRED'
      );
    }
  }

  if (!factorVerified) {
    throw ApiError.unauthorized(
      'Confirm your owner password (or Email OTP) to verify this session',
      'OWNER_REAUTH_REQUIRED'
    );
  }

  return { ownerDoc, mfaVerified };
}

export async function activateGhostMode({
  user,
  password = '',
  totpCode = '',
  otpCode = '',
  reason = 'Platform oversight and operations',
  ipAddress = '',
  userAgent = '',
}) {
  if (!user || user.role !== 'owner') {
    await recordSecurityEvent({
      eventType: 'privilege_escalation_attempt',
      severity: 'critical',
      userId: user?._id || null,
      email: user?.email || '',
      ipAddress,
      userAgent,
      summary: 'Non-owner attempted to activate Owner Ghost Mode',
    });
    throw ApiError.forbidden('Only the designated Platform Owner can activate Ghost Mode', 'OWNER_REQUIRED');
  }

  const profile = await getOrCreateOwnerProfile(user);
  if (profile.status === 'locked') {
    throw ApiError.forbidden('Owner profile is locked', 'OWNER_PROFILE_LOCKED');
  }

  const { mfaVerified } = await verifyOwnerCredentialsStepUp(user._id, {
    password,
    totpCode,
    otpCode,
    requireMfa: Boolean(profile.requireMfaForGhostActivation && user.twoFactor?.enabled),
  });

  const now = new Date();
  const maxMins = Math.max(15, Math.min(480, Number(profile.ghostSessionMaxMinutes || 240)));
  const rawToken = `gh_${randomToken(32)}`;
  const session = await OwnerGhostSession.create({
    ownerUserId: user._id,
    tokenHash: sha256(rawToken),
    reason: String(reason || 'Platform oversight').trim().slice(0, 300),
    ipAddress,
    userAgent: String(userAgent || '').slice(0, 400),
    status: 'active',
    mfaVerified,
    activatedAt: now,
    lastActiveAt: now,
    lastVerifiedAuthAt: now,
    expiresAt: new Date(now.getTime() + maxMins * 60_000),
  });

  profile.lastGhostActivatedAt = now;
  profile.lastReauthAt = now;
  await profile.save();

  await writeOwnerAudit({
    actor: user,
    sessionId: String(session._id),
    action: 'owner.ghost_activated',
    targetType: 'ghost_session',
    targetId: String(session._id),
    targetLabel: user.email,
    newState: { status: 'active', expiresAt: session.expiresAt, mfaVerified },
    reason: session.reason,
    ipAddress,
  });

  return { session, ghostToken: rawToken, profile };
}

export async function reauthenticateGhostSession({
  user,
  ghostSession,
  password = '',
  totpCode = '',
  otpCode = '',
  ipAddress = '',
}) {
  if (!ghostSession || ghostSession.status !== 'active') {
    throw ApiError.unauthorized('Active Ghost Mode session required', 'GHOST_SESSION_REQUIRED');
  }
  const profile = await getOrCreateOwnerProfile(user);
  const { mfaVerified } = await verifyOwnerCredentialsStepUp(user._id, {
    password,
    totpCode,
    otpCode,
    requireMfa: Boolean(user.twoFactor?.enabled),
  });

  const now = new Date();
  ghostSession.lastVerifiedAuthAt = now;
  ghostSession.lastActiveAt = now;
  if (mfaVerified) ghostSession.mfaVerified = true;
  await ghostSession.save();

  profile.lastReauthAt = now;
  await profile.save();

  await writeOwnerAudit({
    actor: user,
    sessionId: String(ghostSession._id),
    action: 'owner.ghost_reauthenticated',
    targetType: 'ghost_session',
    targetId: String(ghostSession._id),
    targetLabel: user.email,
    newState: { lastVerifiedAuthAt: now },
    ipAddress,
  });

  return { verifiedAt: now, session: ghostSession };
}

export async function deactivateGhostMode({ user, ghostSession, reason = 'Manual deactivation', ipAddress = '' }) {
  if (!ghostSession) return { deactivated: true };
  ghostSession.status = 'ended';
  ghostSession.endedAt = new Date();
  ghostSession.endedReason = String(reason || 'Manual deactivation');
  await ghostSession.save();

  await writeOwnerAudit({
    actor: user,
    sessionId: String(ghostSession._id),
    action: 'owner.ghost_deactivated',
    targetType: 'ghost_session',
    targetId: String(ghostSession._id),
    targetLabel: user.email,
    previousState: { status: 'active' },
    newState: { status: 'ended' },
    reason: ghostSession.endedReason,
    ipAddress,
  });

  return { deactivated: true };
}

export async function validateGhostToken(rawToken, ownerUserId = null) {
  if (!rawToken) return null;
  const session = await OwnerGhostSession.findOne({ tokenHash: sha256(rawToken) });
  if (!session) return null;
  if (ownerUserId && String(session.ownerUserId) !== String(ownerUserId)) {
    return null;
  }
  if (session.status !== 'active') return null;
  if (session.expiresAt <= new Date()) {
    session.status = 'expired';
    session.endedAt = new Date();
    session.endedReason = 'Session expired';
    await session.save();
    return null;
  }
  return session;
}

export async function listOwnerGhostSessions(ownerUserId) {
  return OwnerGhostSession.find({ ownerUserId })
    .select('-tokenHash')
    .sort({ activatedAt: -1 })
    .limit(40);
}

export async function revokeOwnerGhostSession({ ownerUser, sessionId, reason = 'Revoked by owner', ipAddress = '' }) {
  const session = await OwnerGhostSession.findOne({ _id: sessionId, ownerUserId: ownerUser._id });
  if (!session) throw ApiError.notFound('Owner Ghost session not found');
  const prevStatus = session.status;
  session.status = 'revoked';
  session.endedAt = new Date();
  session.endedReason = String(reason || 'Revoked by owner');
  session.revokedByUserId = ownerUser._id;
  await session.save();

  await writeOwnerAudit({
    actor: ownerUser,
    sessionId: String(session._id),
    action: 'owner.session_revoked',
    targetType: 'ghost_session',
    targetId: String(session._id),
    targetLabel: ownerUser.email,
    previousState: { status: prevStatus },
    newState: { status: 'revoked' },
    reason,
    ipAddress,
  });

  return session;
}

export function setGhostCookie(res, rawToken, expiresAt) {
  res.cookie(COOKIE_NAMES.GHOST_TOKEN, rawToken, {
    httpOnly: true,
    sameSite: env.isProduction ? 'none' : 'lax',
    secure: env.isProduction,
    path: '/api/v1/owner',
    expires: expiresAt,
  });
}

export async function getOwnerAuthStatus(req) {
  const user = req.user;
  if (!user || user.role !== 'owner') {
    return { isOwner: false, ghostActive: false };
  }
  const [profile, activeSession] = await Promise.all([
    getOrCreateOwnerProfile(user),
    validateGhostToken(extractGhostToken(req), user._id),
  ]);

  const recentMinutes = Number(profile.requireRecentAuthMinutes || 15);
  const recentlyVerified = Boolean(
    activeSession &&
      Date.now() - new Date(activeSession.lastVerifiedAuthAt).getTime() <= recentMinutes * 60_000
  );

  return {
    isOwner: true,
    canonicalRole: normalizeCanonicalRole(user),
    permissions: OWNER_PERMISSIONS,
    profile: {
      id: profile._id,
      displayAlias: profile.displayAlias,
      securityLevel: profile.securityLevel,
      requireRecentAuthMinutes: profile.requireRecentAuthMinutes,
      requireMfaForGhostActivation: profile.requireMfaForGhostActivation,
      requireMfaForEmergencyActions: profile.requireMfaForEmergencyActions,
      ghostSessionMaxMinutes: profile.ghostSessionMaxMinutes,
      lastGhostActivatedAt: profile.lastGhostActivatedAt,
      status: profile.status,
    },
    ghostActive: Boolean(activeSession),
    recentlyVerified,
    mfaEnabled: Boolean(user.twoFactor?.enabled),
    session: activeSession
      ? {
          id: String(activeSession._id),
          activatedAt: activeSession.activatedAt,
          lastActiveAt: activeSession.lastActiveAt,
          lastVerifiedAuthAt: activeSession.lastVerifiedAuthAt,
          expiresAt: activeSession.expiresAt,
          mfaVerified: activeSession.mfaVerified,
          reason: activeSession.reason,
        }
      : null,
  };
}
