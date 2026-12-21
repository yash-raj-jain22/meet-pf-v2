import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { AVATAR_PALETTE, COOKIE_NAMES, JOB_TYPE } from '../../constants/index.js';
import { env } from '../../config/env.js';
import { Session, User } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../../utils/crypto.js';
import { generateMeetingCode } from '../../utils/meetingCode.js';
import { buildOtpAuthUri, generateBase32Secret, verifyTotpCode } from '../../utils/totp.js';
import { buildPasswordResetEmail, buildSecurityAlertEmail } from '../../services/emailService.js';
import { renderTemplateByKey } from '../../services/email/emailTemplateService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import { getActiveRequiredVersions, recordPolicyAcceptance } from '../../services/legalService.js';
import {
  signAccessToken,
  signTwoFactorPendingToken,
  verifyTwoFactorPendingToken,
} from '../../services/tokenService.js';

function parseDeviceLabel(userAgent = '') {
  const ua = String(userAgent);
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac OS')
      ? 'macOS'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : ua.includes('Linux')
            ? 'Linux'
            : 'Device';
  return `${browser} on ${os}`;
}

async function generateUniquePersonalCode() {
  for (let i = 0; i < 6; i += 1) {
    const code = generateMeetingCode();
    const exists = await User.exists({ personalMeetingCode: code });
    if (!exists) return code;
  }
  return generateMeetingCode();
}

export async function createAuthSession(user, meta = {}) {
  const refreshToken = randomToken(40);
  const expiresAt = new Date(Date.now() + env.jwt.refreshTtlDays * 24 * 60 * 60 * 1000);

  const session = await Session.create({
    userId: user._id,
    refreshTokenHash: sha256(refreshToken),
    userAgent: (meta.userAgent || '').slice(0, 400),
    ipAddress: meta.ipAddress || '',
    deviceLabel: parseDeviceLabel(meta.userAgent),
    expiresAt,
  });

  user.lastLoginAt = new Date();
  await user.save();

  const accessToken = signAccessToken(user);
  return { user, accessToken, refreshToken, sessionId: session._id };
}

export async function registerUser(
  { name, email, password, acceptedTermsVersion, acknowledgedPrivacyVersion },
  meta = {}
) {
  const userCount = await User.countDocuments();
  if (userCount > 0 && !env.allowRegistration) {
    throw ApiError.forbidden(
      'Registration is closed on this private Meridian instance.',
      'REGISTRATION_DISABLED'
    );
  }

  const existing = await User.findOne({ email });
  if (existing) {
    throw ApiError.conflict('An account with this email already exists', 'EMAIL_IN_USE');
  }

  const activeVersions = await getActiveRequiredVersions();
  const termsVersion = acceptedTermsVersion || activeVersions.terms;
  const privacyVersion = acknowledgedPrivacyVersion || activeVersions.privacy;

  const passwordHash = await bcrypt.hash(password, 12);
  const personalMeetingCode = await generateUniquePersonalCode();
  const avatarColor = AVATAR_PALETTE[userCount % AVATAR_PALETTE.length];
  const acceptedAt = new Date();

  const user = await User.create({
    name,
    email,
    passwordHash,
    personalMeetingCode,
    avatarColor,
    role: userCount === 0 ? 'owner' : 'member',
    legalAcceptance: {
      termsVersion,
      privacyVersion,
      acceptedAt,
    },
  });

  await recordPolicyAcceptance({
    user,
    documentSlug: 'registration_bundle',
    termsVersion,
    privacyVersion,
    recordingPolicyVersion: activeVersions.recording,
    source: 'register',
    ipAddress: meta.ipAddress || '',
    userAgent: meta.userAgent || '',
  });

  // Queue non-blocking welcome email (strictly separate from newsletter marketing opt-in)
  renderTemplateByKey('welcome', {
    userName: user.name,
    appName: env.appName || 'Meridian',
    dashboardUrl: env.frontendUrl,
  })
    .then((rendered) =>
      enqueueJob({
        type: JOB_TYPE.SEND_EMAIL,
        payload: {
          to: user.email,
          category: 'transactional',
          templateKey: 'welcome',
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: `welcome:${user._id}`,
        },
        idempotencyKey: `welcome_job:${user._id}`,
      })
    )
    .catch(() => {});

  return createAuthSession(user, meta);
}

export async function loginUser({ email, password }, meta = {}) {
  const user = await User.findOne({ email }).select('+passwordHash +twoFactor.secretEncrypted');
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.twoFactor?.enabled) {
    return {
      requiresTwoFactor: true,
      tempToken: signTwoFactorPendingToken(user._id),
    };
  }

  const sessionData = await createAuthSession(user, meta);
  return { requiresTwoFactor: false, ...sessionData };
}

export async function verifyTwoFactorLogin({ tempToken, code }, meta = {}) {
  let payload;
  try {
    payload = verifyTwoFactorPendingToken(tempToken);
  } catch {
    throw ApiError.unauthorized('Two-factor challenge expired. Sign in again.', 'TWO_FACTOR_EXPIRED');
  }

  const user = await User.findById(payload.sub).select(
    '+twoFactor.secretEncrypted +twoFactor.backupCodesHash'
  );
  if (!user || !user.isActive || !user.twoFactor?.enabled) {
    throw ApiError.unauthorized('Invalid two-factor authentication state', 'TWO_FACTOR_INVALID');
  }

  const secret = decryptSecret(user.twoFactor.secretEncrypted);
  let verified = verifyTotpCode(secret, code);

  if (!verified) {
    // Check single-use backup codes
    const normalized = code.trim().toUpperCase();
    const hashed = sha256(normalized);
    const idx = (user.twoFactor.backupCodesHash || []).indexOf(hashed);
    if (idx !== -1) {
      verified = true;
      user.twoFactor.backupCodesHash.splice(idx, 1);
      await user.save();
    }
  }

  if (!verified) {
    throw ApiError.unauthorized('Invalid verification code', 'INVALID_TWO_FACTOR_CODE');
  }

  return createAuthSession(user, meta);
}

export async function refreshAuthSession(refreshToken, meta = {}) {
  if (!refreshToken) {
    throw ApiError.unauthorized('Refresh token missing', 'REFRESH_MISSING');
  }

  const hash = sha256(refreshToken);
  const session = await Session.findOne({
    refreshTokenHash: hash,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!session) {
    throw ApiError.unauthorized('Session expired or revoked', 'SESSION_REVOKED');
  }

  const user = await User.findById(session.userId);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Account inactive', 'ACCOUNT_INACTIVE');
  }

  const nextRefreshToken = randomToken(40);
  session.refreshTokenHash = sha256(nextRefreshToken);
  session.lastUsedAt = new Date();
  if (meta.userAgent) session.userAgent = meta.userAgent.slice(0, 400);
  if (meta.ipAddress) session.ipAddress = meta.ipAddress;
  session.expiresAt = new Date(Date.now() + env.jwt.refreshTtlDays * 24 * 60 * 60 * 1000);
  await session.save();

  const accessToken = signAccessToken(user);
  return { user, accessToken, refreshToken: nextRefreshToken };
}

export async function logoutSession(refreshToken) {
  if (!refreshToken) return;
  await Session.findOneAndUpdate(
    { refreshTokenHash: sha256(refreshToken), revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
}

export async function listUserSessions(userId, currentRefreshToken) {
  const currentHash = currentRefreshToken ? sha256(currentRefreshToken) : null;
  const sessions = await Session.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  }).sort({ lastUsedAt: -1 });

  return sessions.map((s) => ({
    id: s._id,
    deviceLabel: s.deviceLabel,
    ipAddress: s.ipAddress,
    lastUsedAt: s.lastUsedAt,
    createdAt: s.createdAt,
    isCurrent: currentHash ? s.refreshTokenHash === currentHash : false,
  }));
}

export async function revokeUserSession(userId, sessionId) {
  const session = await Session.findOneAndUpdate(
    { _id: sessionId, userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
  if (!session) {
    throw ApiError.notFound('Session not found', 'SESSION_NOT_FOUND');
  }
  return session;
}

export async function setupTwoFactor(userId) {
  const user = await User.findById(userId).select('+twoFactor.pendingSecretEncrypted');
  if (!user) throw ApiError.notFound('User not found');
  if (user.twoFactor?.enabled) {
    throw ApiError.badRequest('Two-factor authentication is already enabled', 'TWO_FACTOR_ALREADY_ENABLED');
  }

  const secret = generateBase32Secret(20);
  user.twoFactor.pendingSecretEncrypted = encryptSecret(secret);
  await user.save();

  const otpauthUri = buildOtpAuthUri({ secret, email: user.email, issuer: env.appName });
  const qrDataUrl = await QRCode.toDataURL(otpauthUri);

  return { secret, otpauthUri, qrDataUrl };
}

export async function enableTwoFactor(userId, code) {
  const user = await User.findById(userId).select(
    '+twoFactor.pendingSecretEncrypted +twoFactor.secretEncrypted +twoFactor.backupCodesHash'
  );
  if (!user) throw ApiError.notFound('User not found');
  if (!user.twoFactor?.pendingSecretEncrypted) {
    throw ApiError.badRequest('No pending 2FA setup found. Start setup first.', 'TWO_FACTOR_SETUP_MISSING');
  }

  const secret = decryptSecret(user.twoFactor.pendingSecretEncrypted);
  if (!verifyTotpCode(secret, code)) {
    throw ApiError.badRequest('Invalid authenticator code', 'INVALID_TWO_FACTOR_CODE');
  }

  const backupCodes = Array.from({ length: 8 }, () =>
    `${randomToken(2).toUpperCase()}-${randomToken(2).toUpperCase()}`
  );

  user.twoFactor.enabled = true;
  user.twoFactor.secretEncrypted = user.twoFactor.pendingSecretEncrypted;
  user.twoFactor.pendingSecretEncrypted = '';
  user.twoFactor.backupCodesHash = backupCodes.map((c) => sha256(c));
  await user.save();

  const alertEmail = buildSecurityAlertEmail({
    name: user.name,
    eventTitle: 'Two-factor authentication enabled',
    eventDetails: 'Two-factor authentication (TOTP) was enabled on your Meridian account.',
  });
  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    payload: { to: user.email, ...alertEmail },
  }).catch(() => {});

  return { backupCodes };
}

export async function disableTwoFactor(userId, { password, code }) {
  const user = await User.findById(userId).select(
    '+passwordHash +twoFactor.secretEncrypted +twoFactor.backupCodesHash'
  );
  if (!user) throw ApiError.notFound('User not found');

  const passwordValid = await bcrypt.compare(password, user.passwordHash);
  if (!passwordValid) {
    throw ApiError.unauthorized('Current password is incorrect', 'INVALID_PASSWORD');
  }

  const secret = decryptSecret(user.twoFactor.secretEncrypted);
  if (!verifyTotpCode(secret, code)) {
    throw ApiError.badRequest('Invalid authenticator code', 'INVALID_TWO_FACTOR_CODE');
  }

  user.twoFactor.enabled = false;
  user.twoFactor.secretEncrypted = '';
  user.twoFactor.pendingSecretEncrypted = '';
  user.twoFactor.backupCodesHash = [];
  await user.save();

  const alertEmail = buildSecurityAlertEmail({
    name: user.name,
    eventTitle: 'Two-factor authentication disabled',
    eventDetails: 'Two-factor authentication was disabled on your Meridian account.',
  });
  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    payload: { to: user.email, ...alertEmail },
  }).catch(() => {});
}

export async function changeUserPassword(userId, { currentPassword, newPassword }, currentRefreshToken) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw ApiError.notFound('User not found');

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw ApiError.unauthorized('Current password is incorrect', 'INVALID_PASSWORD');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  await user.save();

  // Revoke other active sessions while keeping current one intact
  const currentHash = currentRefreshToken ? sha256(currentRefreshToken) : null;
  await Session.updateMany(
    {
      userId,
      revokedAt: null,
      ...(currentHash ? { refreshTokenHash: { $ne: currentHash } } : {}),
    },
    { $set: { revokedAt: new Date() } }
  );

  const alertEmail = buildSecurityAlertEmail({
    name: user.name,
    eventTitle: 'Account password changed',
    eventDetails: 'Your Meridian account password was updated and other active sessions were signed out.',
  });
  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    payload: { to: user.email, ...alertEmail },
  }).catch(() => {});
}

export async function requestPasswordReset(email) {
  const user = await User.findOne({ email: String(email).toLowerCase(), isActive: true }).select(
    '+passwordReset.tokenHash +passwordReset.expiresAt'
  );
  if (!user) {
    // Never reveal account existence
    return { requested: true };
  }

  const rawToken = randomToken(32);
  user.passwordReset = {
    tokenHash: sha256(rawToken),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  };
  await user.save();

  const resetUrl = `${env.frontendUrl}/reset-password?token=${rawToken}`;
  const emailContent = buildPasswordResetEmail({
    name: user.name,
    resetUrl,
    expiresMinutes: 30,
  });

  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    payload: { to: user.email, ...emailContent },
  }).catch(() => {});

  return { requested: true };
}

export async function resetPasswordWithToken({ token, newPassword }) {
  const tokenHash = sha256(token);
  const user = await User.findOne({
    'passwordReset.tokenHash': tokenHash,
    'passwordReset.expiresAt': { $gt: new Date() },
    isActive: true,
  }).select('+passwordHash +passwordReset.tokenHash +passwordReset.expiresAt');

  if (!user) {
    throw ApiError.badRequest('Password reset link is invalid or has expired', 'INVALID_RESET_TOKEN');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordReset = { tokenHash: '', expiresAt: null };
  await user.save();

  await Session.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );

  const alertEmail = buildSecurityAlertEmail({
    name: user.name,
    eventTitle: 'Password reset completed',
    eventDetails: 'Your password was reset via email recovery link and all previous sessions were revoked.',
  });
  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    payload: { to: user.email, ...alertEmail },
  }).catch(() => {});

  return { reset: true };
}

export function extractRefreshCookie(req) {
  if (req.cookies?.[COOKIE_NAMES.REFRESH_TOKEN]) {
    return req.cookies[COOKIE_NAMES.REFRESH_TOKEN];
  }
  const headerToken = req.headers?.['x-refresh-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return null;
}
