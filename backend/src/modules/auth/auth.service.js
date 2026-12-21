import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import QRCode from 'qrcode';
import { AVATAR_PALETTE, COOKIE_NAMES, JOB_PRIORITY, JOB_TYPE } from '../../constants/index.js';
import { env } from '../../config/env.js';
import { OAuthExchange, Session, User } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../../utils/crypto.js';
import { generateMeetingCode } from '../../utils/meetingCode.js';
import { buildOtpAuthUri, generateBase32Secret, verifyTotpCode } from '../../utils/totp.js';
import { getAuthSettings } from '../../services/authSettingsService.js';
import { buildPasswordResetEmail, buildSecurityAlertEmail } from '../../services/emailService.js';
import { renderTemplateByKey } from '../../services/email/emailTemplateService.js';
import { enqueueJob } from '../../services/jobQueueService.js';
import { getActiveRequiredVersions, recordPolicyAcceptance } from '../../services/legalService.js';
import { issueEmailOtp, verifyEmailOtp } from '../../services/otpService.js';
import { optInAuthenticatedUserNewsletter } from '../newsletter/newsletter.service.js';
import { recordSecurityEvent } from '../../services/owner/securityService.js';
import {
  signAccessToken,
  signTwoFactorPendingToken,
  verifyTwoFactorPendingToken,
} from '../../services/tokenService.js';

let googleTestVerifier = null;
let googleOAuthTestHandlers = null;

export function setGoogleSignInTestVerifier(fn) {
  if (env.isProduction) return;
  googleTestVerifier = fn;
}

export function setGoogleSignInOAuthTestHandlers(handlers) {
  if (env.isProduction) return;
  googleOAuthTestHandlers = handlers || null;
}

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
  { name, email, password, acceptedTermsVersion, acknowledgedPrivacyVersion, newsletterOptIn = false },
  meta = {}
) {
  const [userCount, authSettings] = await Promise.all([User.countDocuments(), getAuthSettings()]);
  const regAllowed = authSettings.allowRegistration ?? env.allowRegistration;
  if (userCount > 0 && !regAllowed) {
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
    hasPassword: true,
    emailVerified: false,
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

  if (newsletterOptIn === true) {
    await optInAuthenticatedUserNewsletter(user, { source: 'register' }).catch(() => {});
  }

  // Queue non-blocking welcome email (strictly separate from newsletter marketing opt-in)
  renderTemplateByKey('welcome', {
    userName: user.name,
    appName: env.appName || 'Meridian',
    dashboardUrl: env.frontendUrl,
  })
    .then((rendered) =>
      enqueueJob({
        type: JOB_TYPE.SEND_EMAIL,
        priority: JOB_PRIORITY.NORMAL,
        payload: {
          to: user.email,
          category: 'transactional',
          priority: 'normal',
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

  // Issue high-priority 6-digit email verification OTP when email verification is active
  if (authSettings.requireEmailVerification) {
    await issueEmailOtp({
      email: user.email,
      userId: user._id,
      name: user.name,
      purpose: 'register_verify',
      ipAddress: meta.ipAddress || '',
    }).catch(() => {});
  }

  const sessionData = await createAuthSession(user, meta);
  return {
    ...sessionData,
    verificationRecommended: Boolean(authSettings.requireEmailVerification),
  };
}

export async function loginUser({ email, password, newsletterOptIn = false }, meta = {}) {
  const user = await User.findOne({ email }).select('+passwordHash +twoFactor.secretEncrypted');
  if (!user || !user.isActive) {
    await recordSecurityEvent({
      eventType: 'failed_auth',
      severity: 'low',
      email,
      ipAddress: meta.ipAddress || '',
      userAgent: meta.userAgent || '',
      summary: `Failed sign-in attempt for unknown or inactive account (${email})`,
    });
    throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (user.suspendedAt) {
    throw ApiError.forbidden(
      `Your account has been suspended${user.suspensionReason ? `: ${user.suspensionReason}` : ''}.`,
      'ACCOUNT_SUSPENDED'
    );
  }
  if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
    throw ApiError.forbidden(
      'Your account is temporarily locked. Contact support or try again later.',
      'ACCOUNT_LOCKED'
    );
  }
  if (!user.passwordHash) {
    throw ApiError.unauthorized(
      'This account uses Google Sign-In or Email OTP. Sign in with Google or request a sign-in code.',
      'PASSWORD_NOT_SET'
    );
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordSecurityEvent({
      eventType: 'failed_auth',
      severity: 'medium',
      userId: user._id,
      email: user.email,
      ipAddress: meta.ipAddress || '',
      userAgent: meta.userAgent || '',
      summary: `Failed password login attempt for ${user.email}`,
    });
    throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (user.twoFactor?.enabled) {
    return {
      requiresTwoFactor: true,
      tempToken: signTwoFactorPendingToken(user._id),
    };
  }

  const authSettings = await getAuthSettings();
  if (authSettings.requireEmailVerification && !user.emailVerified) {
    const otpMeta = await issueEmailOtp({
      email: user.email,
      userId: user._id,
      name: user.name,
      purpose: 'register_verify',
      ipAddress: meta.ipAddress || '',
    }).catch(() => null);
    return {
      requiresEmailVerification: true,
      email: user.email,
      expiresAt: otpMeta?.expiresAt || null,
    };
  }

  if (newsletterOptIn === true) {
    await optInAuthenticatedUserNewsletter(user, { source: 'login' }).catch(() => {});
  }

  const sessionData = await createAuthSession(user, meta);
  return { requiresTwoFactor: false, ...sessionData };
}

export async function verifyGoogleIdTokenPayload(idToken, expectedClientId) {
  let payload;
  if (googleTestVerifier && !env.isProduction) {
    try {
      const raw = await googleTestVerifier(idToken, expectedClientId);
      payload = { iss: 'https://accounts.google.com', ...raw };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw ApiError.unauthorized('Invalid or expired Google Sign-In token', 'INVALID_GOOGLE_TOKEN');
    }
  } else {
    if (!expectedClientId) {
      throw ApiError.serviceUnavailable(
        'Google Sign-In Client ID is not configured yet.',
        'GOOGLE_SIGNIN_UNCONFIGURED'
      );
    }

    const client = new OAuth2Client(expectedClientId);
    let ticket;
    try {
      ticket = await client.verifyIdToken({
        idToken,
        audience: expectedClientId,
      });
    } catch {
      throw ApiError.unauthorized('Invalid or expired Google Sign-In token', 'INVALID_GOOGLE_TOKEN');
    }
    payload = ticket?.getPayload();
  }

  if (!payload || !payload.sub) {
    throw ApiError.unauthorized('Malformed Google ID token payload', 'INVALID_GOOGLE_TOKEN');
  }
  const validIssuer = payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
  if (!validIssuer) {
    throw ApiError.unauthorized('Untrusted Google token issuer', 'INVALID_GOOGLE_TOKEN');
  }
  if (payload.email_verified !== true || !payload.email) {
    throw ApiError.forbidden(
      'Google account email must be verified before signing in.',
      'GOOGLE_EMAIL_UNVERIFIED'
    );
  }
  return payload;
}

export async function authenticateWithGoogle(
  {
    idToken,
    expectedClientId,
    signupToken,
    acceptedTerms = false,
    acknowledgedPrivacy = false,
    acceptedTermsVersion,
    acknowledgedPrivacyVersion,
    newsletterOptIn = false,
  },
  meta = {}
) {
  const authSettings = await getAuthSettings();
  if (!authSettings.googleSignInEnabled) {
    throw ApiError.forbidden('Google Sign-In is disabled by the administrator.', 'GOOGLE_SIGNIN_DISABLED');
  }

  let googlePayload;
  if (signupToken) {
    let decoded;
    try {
      decoded = jwt.verify(String(signupToken), env.jwt.accessSecret);
    } catch {
      throw ApiError.unauthorized('Google signup session expired. Try signing in again.', 'SIGNUP_TOKEN_EXPIRED');
    }
    if (decoded?.type !== 'google_signup_consent' || !decoded.sub || !decoded.email) {
      throw ApiError.unauthorized('Invalid Google signup challenge', 'INVALID_GOOGLE_TOKEN');
    }
    googlePayload = {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name || decoded.email.split('@')[0],
      picture: decoded.picture || '',
      email_verified: true,
    };
  } else {
    if (!idToken) {
      throw ApiError.badRequest('Google ID token is required', 'MISSING_GOOGLE_TOKEN');
    }
    let audience = expectedClientId || authSettings.googleClientId;
    if (!expectedClientId) {
      try {
        audience = resolveGoogleSignInOAuthConfig(authSettings).clientId;
      } catch {
        // Keep authSettings.googleClientId when only client-side ID token is configured
      }
    }
    googlePayload = await verifyGoogleIdTokenPayload(idToken, audience);
  }

  const normalizedEmail = String(googlePayload.email).trim().toLowerCase();
  const googleSub = String(googlePayload.sub).trim();

  // 1. Existing user already linked by stable Google `sub`
  let user = await User.findOne({ 'authProviders.google.sub': googleSub });
  if (user) {
    if (!user.isActive) {
      throw ApiError.unauthorized('Account has been deactivated', 'ACCOUNT_INACTIVE');
    }
    if (!user.emailVerified) {
      user.emailVerified = true;
      user.emailVerifiedAt = user.emailVerifiedAt || new Date();
      await user.save();
    }
    if (newsletterOptIn === true) {
      await optInAuthenticatedUserNewsletter(user, { source: 'login' }).catch(() => {});
    }
    return createAuthSession(user, meta);
  }

  // 2. Existing user with matching email (NOT linked to Google yet -> NEVER blindly merge!)
  const existingByEmail = await User.findOne({ email: normalizedEmail });
  if (existingByEmail) {
    if (!existingByEmail.isActive) {
      throw ApiError.unauthorized('Account has been deactivated', 'ACCOUNT_INACTIVE');
    }
    const linkToken = jwt.sign(
      {
        type: 'google_link_challenge',
        userId: String(existingByEmail._id),
        sub: googleSub,
        email: normalizedEmail,
        picture: googlePayload.picture || '',
      },
      env.jwt.accessSecret,
      { expiresIn: '10m' }
    );
    return {
      requiresAccountLinking: true,
      linkToken,
      email: normalizedEmail,
      googleName: googlePayload.name || existingByEmail.name,
      hasPassword: Boolean(existingByEmail.hasPassword),
    };
  }

  // 3. Brand new account via Google Sign-In
  const userCount = await User.countDocuments();
  const regAllowed = authSettings.allowRegistration ?? env.allowRegistration;
  if (userCount > 0 && (!regAllowed || !authSettings.allowAutoSignupWithGoogle)) {
    throw ApiError.forbidden(
      'New registrations are restricted on this private instance.',
      'REGISTRATION_DISABLED'
    );
  }

  if (!acceptedTerms || !acknowledgedPrivacy) {
    const newSignupToken = jwt.sign(
      {
        type: 'google_signup_consent',
        sub: googleSub,
        email: normalizedEmail,
        name: googlePayload.name || normalizedEmail.split('@')[0],
        picture: googlePayload.picture || '',
      },
      env.jwt.accessSecret,
      { expiresIn: '15m' }
    );
    return {
      requiresConsent: true,
      signupToken: newSignupToken,
      email: normalizedEmail,
      name: googlePayload.name || normalizedEmail.split('@')[0],
    };
  }

  const activeVersions = await getActiveRequiredVersions();
  const termsVersion = acceptedTermsVersion || activeVersions.terms;
  const privacyVersion = acknowledgedPrivacyVersion || activeVersions.privacy;
  const personalMeetingCode = await generateUniquePersonalCode();
  const avatarColor = AVATAR_PALETTE[userCount % AVATAR_PALETTE.length];

  user = await User.create({
    name: String(googlePayload.name || normalizedEmail.split('@')[0]).slice(0, 80),
    email: normalizedEmail,
    passwordHash: '',
    hasPassword: false,
    emailVerified: true,
    emailVerifiedAt: new Date(),
    avatarUrl: googlePayload.picture || '',
    avatarColor,
    personalMeetingCode,
    role: userCount === 0 ? 'owner' : 'member',
    authProviders: {
      google: {
        sub: googleSub,
        email: normalizedEmail,
        emailVerified: true,
        picture: googlePayload.picture || '',
        linkedAt: new Date(),
      },
    },
    legalAcceptance: {
      termsVersion,
      privacyVersion,
      acceptedAt: new Date(),
    },
  });

  await recordPolicyAcceptance({
    user,
    documentSlug: 'registration_bundle',
    termsVersion,
    privacyVersion,
    recordingPolicyVersion: activeVersions.recording,
    source: 'google_signin',
    ipAddress: meta.ipAddress || '',
    userAgent: meta.userAgent || '',
  });

  if (newsletterOptIn === true) {
    await optInAuthenticatedUserNewsletter(user, { source: 'register' }).catch(() => {});
  }

  return createAuthSession(user, meta);
}

function isAllowedFrontendOrigin(candidate = '') {
  const normalized = String(candidate || '').trim().replace(/\/+$/, '');
  if (!normalized) return false;
  if (normalized === env.frontendUrl) return true;
  if (env.corsOrigins.includes(normalized)) return true;
  if (!env.isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) {
    return true;
  }
  return false;
}

function resolveAllowedFrontendOrigin(candidate = '') {
  const normalized = String(candidate || '').trim().replace(/\/+$/, '');
  return isAllowedFrontendOrigin(normalized) ? normalized : env.frontendUrl;
}

function sanitizeRelativePath(target = '/') {
  const str = String(target || '/').trim();
  if (!str.startsWith('/') || str.startsWith('//')) return '/';
  return str;
}

function resolveGoogleSignInOAuthConfig(authSettings, backendOrigin = '') {
  const configuredClientId = String(authSettings?.googleClientId || '').trim();
  const signInEnvId = String(env.googleSignIn.clientId || '').trim();
  const signInEnvSecret = String(env.googleSignIn.clientSecret || '').trim();
  const driveEnvId = String(env.googleDrive.clientId || '').trim();
  const driveEnvSecret = String(env.googleDrive.clientSecret || '').trim();

  let clientId = '';
  let clientSecret = '';

  if (configuredClientId && configuredClientId === signInEnvId && signInEnvSecret) {
    clientId = configuredClientId;
    clientSecret = signInEnvSecret;
  } else if (configuredClientId && configuredClientId === driveEnvId && driveEnvSecret) {
    clientId = configuredClientId;
    clientSecret = driveEnvSecret;
  } else if (signInEnvId && signInEnvSecret) {
    clientId = signInEnvId;
    clientSecret = signInEnvSecret;
  } else if (driveEnvId && driveEnvSecret) {
    clientId = driveEnvId;
    clientSecret = driveEnvSecret;
  } else {
    clientId = configuredClientId || signInEnvId || driveEnvId;
  }

  if (!clientId) {
    throw ApiError.serviceUnavailable(
      'Google Sign-In Client ID is not configured yet.',
      'GOOGLE_SIGNIN_UNCONFIGURED'
    );
  }

  if (!clientSecret && !googleOAuthTestHandlers?.exchangeCode) {
    throw ApiError.serviceUnavailable(
      'Google Sign-In client secret is not configured on the server.',
      'GOOGLE_SIGNIN_SECRET_MISSING'
    );
  }

  let redirectUri = '';
  if (env.googleSignIn.redirectUri) {
    redirectUri = env.googleSignIn.redirectUri;
  } else if (env.googleDrive.redirectUri && clientId === driveEnvId) {
    redirectUri = env.googleDrive.redirectUri;
  } else if (backendOrigin) {
    redirectUri = `${String(backendOrigin).replace(/\/+$/, '')}/api/v1/auth/google/callback`;
  }

  if (!redirectUri && !googleOAuthTestHandlers?.buildAuthUrl) {
    throw ApiError.serviceUnavailable(
      'Google Sign-In OAuth redirect URI is not configured.',
      'GOOGLE_SIGNIN_REDIRECT_MISSING'
    );
  }

  return { clientId, clientSecret, redirectUri };
}

export function tryParseGoogleOAuthState(state = '') {
  if (!state) return null;
  try {
    return jwt.verify(String(state), env.jwt.accessSecret);
  } catch {
    return null;
  }
}

async function createOAuthExchangeRecord({ kind, data }) {
  const rawCode = randomToken(32);
  const encryptedPayload = encryptSecret(JSON.stringify(data), env.jwt.accessSecret);
  await OAuthExchange.create({
    codeHash: sha256(rawCode),
    kind,
    encryptedPayload,
    expiresAt: new Date(Date.now() + 90 * 1000),
  });
  return rawCode;
}

export async function buildGoogleSignInAuthUrl({
  mode = 'login',
  redirect = '/',
  newsletterOptIn = false,
  acceptedTerms = false,
  acknowledgedPrivacy = false,
  frontendOrigin = '',
  backendOrigin = '',
} = {}) {
  const authSettings = await getAuthSettings();
  if (!authSettings.googleSignInEnabled) {
    throw ApiError.forbidden('Google Sign-In is disabled by the administrator.', 'GOOGLE_SIGNIN_DISABLED');
  }

  const { clientId, clientSecret, redirectUri } = resolveGoogleSignInOAuthConfig(authSettings, backendOrigin);
  const safeFrontendOrigin = resolveAllowedFrontendOrigin(frontendOrigin);
  const safeRedirect = sanitizeRelativePath(redirect);
  const safeMode = mode === 'register' ? 'register' : 'login';

  const state = jwt.sign(
    {
      type: 'google_signin_oauth_state',
      mode: safeMode,
      redirect: safeRedirect,
      newsletterOptIn: Boolean(newsletterOptIn),
      acceptedTerms: Boolean(acceptedTerms),
      acknowledgedPrivacy: Boolean(acknowledgedPrivacy),
      frontendOrigin: safeFrontendOrigin,
      redirectUri,
    },
    env.jwt.accessSecret,
    { expiresIn: '10m' }
  );

  if (googleOAuthTestHandlers?.buildAuthUrl) {
    const authUrl = await googleOAuthTestHandlers.buildAuthUrl({
      clientId,
      redirectUri,
      state,
      mode: safeMode,
    });
    return { authUrl };
  }

  const oauth2 = new OAuth2Client(clientId, clientSecret, redirectUri);
  const authUrl = oauth2.generateAuthUrl({
    access_type: 'online',
    prompt: 'select_account',
    scope: ['openid', 'email', 'profile'],
    state,
  });

  return { authUrl };
}

export async function handleGoogleSignInOAuthCallback(
  { code = '', state = '', error = '' },
  meta = {}
) {
  const statePayload = tryParseGoogleOAuthState(state);
  if (!statePayload || statePayload.type !== 'google_signin_oauth_state') {
    const fallbackUrl = new URL('/login', env.frontendUrl);
    fallbackUrl.searchParams.set('google_oauth_error', 'Google Sign-In session expired. Please try again.');
    return { redirectUrl: fallbackUrl.toString() };
  }

  const safeOrigin = resolveAllowedFrontendOrigin(statePayload.frontendOrigin);
  const returnPath = statePayload.mode === 'register' ? '/register' : '/login';
  const buildReturnUrl = (paramsObj) => {
    const target = new URL(returnPath, safeOrigin);
    if (statePayload.redirect && statePayload.redirect !== '/') {
      target.searchParams.set('redirect', sanitizeRelativePath(statePayload.redirect));
    }
    for (const [k, v] of Object.entries(paramsObj)) {
      if (v) target.searchParams.set(k, v);
    }
    return target.toString();
  };

  if (error) {
    const exchangeCode = await createOAuthExchangeRecord({
      kind: 'error',
      data: {
        statusCode: 400,
        code: 'GOOGLE_OAUTH_CANCELLED',
        message:
          error === 'access_denied'
            ? 'Google Sign-In was cancelled.'
            : `Google Sign-In failed: ${error}`,
      },
    });
    return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
  }

  if (!code) {
    const exchangeCode = await createOAuthExchangeRecord({
      kind: 'error',
      data: {
        statusCode: 400,
        code: 'MISSING_OAUTH_CODE',
        message: 'Google did not return an authorization code.',
      },
    });
    return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
  }

  try {
    const authSettings = await getAuthSettings();
    if (!authSettings.googleSignInEnabled) {
      throw ApiError.forbidden('Google Sign-In is disabled by the administrator.', 'GOOGLE_SIGNIN_DISABLED');
    }

    const { clientId, clientSecret, redirectUri } = resolveGoogleSignInOAuthConfig(authSettings);
    const effectiveRedirectUri = statePayload.redirectUri || redirectUri;

    let idToken = '';
    let userInfoPayload = null;

    if (googleOAuthTestHandlers?.exchangeCode) {
      const mocked = await googleOAuthTestHandlers.exchangeCode(code, {
        clientId,
        redirectUri: effectiveRedirectUri,
        statePayload,
      });
      idToken = mocked?.idToken || '';
      userInfoPayload = mocked?.payload || null;
    } else {
      const oauth2 = new OAuth2Client(clientId, clientSecret, effectiveRedirectUri);
      const tokenRes = await oauth2.getToken(code);
      const tokens = tokenRes?.tokens || {};
      idToken = tokens.id_token || '';
      if (!idToken && tokens.access_token) {
        oauth2.setCredentials(tokens);
        const userInfoRes = await oauth2.request({
          url: 'https://openidconnect.googleapis.com/v1/userinfo',
        });
        userInfoPayload = userInfoRes?.data || null;
      }
    }

    let result;
    if (idToken) {
      result = await authenticateWithGoogle(
        {
          idToken,
          expectedClientId: clientId,
          acceptedTerms: Boolean(statePayload.acceptedTerms),
          acknowledgedPrivacy: Boolean(statePayload.acknowledgedPrivacy),
          newsletterOptIn: Boolean(statePayload.newsletterOptIn),
        },
        meta
      );
    } else if (userInfoPayload?.sub && userInfoPayload?.email) {
      if (userInfoPayload.email_verified !== true) {
        throw ApiError.forbidden(
          'Google account email must be verified before signing in.',
          'GOOGLE_EMAIL_UNVERIFIED'
        );
      }
      const prevVerifier = googleTestVerifier;
      googleTestVerifier = async () => userInfoPayload;
      try {
        result = await authenticateWithGoogle(
          {
            idToken: 'oauth-userinfo-verified',
            acceptedTerms: Boolean(statePayload.acceptedTerms),
            acknowledgedPrivacy: Boolean(statePayload.acknowledgedPrivacy),
            newsletterOptIn: Boolean(statePayload.newsletterOptIn),
          },
          meta
        );
      } finally {
        googleTestVerifier = prevVerifier;
      }
    } else {
      throw ApiError.unauthorized('Google did not provide a valid identity token.', 'INVALID_GOOGLE_TOKEN');
    }

    if (result.requiresAccountLinking) {
      const exchangeCode = await createOAuthExchangeRecord({
        kind: 'linking',
        data: result,
      });
      return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
    }

    if (result.requiresConsent) {
      const exchangeCode = await createOAuthExchangeRecord({
        kind: 'consent',
        data: result,
      });
      return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
    }

    const exchangeCode = await createOAuthExchangeRecord({
      kind: 'session',
      data: {
        userId: String(result.user._id),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      },
    });
    return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
  } catch (err) {
    const exchangeCode = await createOAuthExchangeRecord({
      kind: 'error',
      data: {
        statusCode: err?.statusCode || 400,
        code: err?.code || 'GOOGLE_OAUTH_FAILED',
        message: err?.message || 'Google Sign-In failed. Please try again.',
      },
    });
    return { redirectUrl: buildReturnUrl({ google_oauth_code: exchangeCode }) };
  }
}

export async function consumeGoogleOAuthExchangeCode(rawCode) {
  const doc = await OAuthExchange.findOneAndDelete({
    codeHash: sha256(String(rawCode || '').trim()),
    expiresAt: { $gt: new Date() },
  });

  if (!doc) {
    throw ApiError.unauthorized(
      'Google Sign-In session expired or already used. Please try again.',
      'OAUTH_CODE_EXPIRED'
    );
  }

  let data;
  try {
    data = JSON.parse(decryptSecret(doc.encryptedPayload, env.jwt.accessSecret));
  } catch {
    throw ApiError.unauthorized('Invalid Google Sign-In exchange payload', 'INVALID_OAUTH_EXCHANGE');
  }

  if (doc.kind === 'error') {
    throw new ApiError(
      data?.statusCode || 400,
      data?.message || 'Google Sign-In failed',
      data?.code || 'GOOGLE_OAUTH_FAILED'
    );
  }

  if (doc.kind === 'linking' || doc.kind === 'consent') {
    return data;
  }

  const user = await User.findById(data.userId);
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Account not found or deactivated', 'ACCOUNT_INACTIVE');
  }

  return {
    user,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
  };
}

export async function completeGoogleAccountLink(
  { linkToken, password = '', twoFactorCode = '', otpCode = '', newsletterOptIn = false },
  meta = {}
) {
  let payload;
  try {
    payload = jwt.verify(String(linkToken || ''), env.jwt.accessSecret);
  } catch {
    throw ApiError.unauthorized('Google linking challenge expired. Start Google Sign-In again.', 'LINK_TOKEN_EXPIRED');
  }
  if (payload?.type !== 'google_link_challenge' || !payload.userId || !payload.sub) {
    throw ApiError.unauthorized('Invalid account linking challenge', 'INVALID_LINK_TOKEN');
  }

  const user = await User.findById(payload.userId).select('+passwordHash +twoFactor.secretEncrypted');
  if (!user || !user.isActive) {
    throw ApiError.unauthorized('Account not found or inactive', 'ACCOUNT_INACTIVE');
  }
  if (user.email !== payload.email) {
    throw ApiError.forbidden('Account email mismatch during linking', 'EMAIL_MISMATCH');
  }
  if (user.authProviders?.google?.sub && user.authProviders.google.sub !== payload.sub) {
    throw ApiError.conflict(
      'This account is already linked to a different Google identity.',
      'GOOGLE_SUB_CONFLICT'
    );
  }

  let verifiedControl = false;
  if (otpCode) {
    await verifyEmailOtp({ email: user.email, purpose: 'google_link', code: otpCode });
    verifiedControl = true;
  } else if (password && user.passwordHash) {
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw ApiError.unauthorized('Incorrect account password', 'INVALID_CREDENTIALS');
    if (user.twoFactor?.enabled) {
      const secret = decryptSecret(user.twoFactor.secretEncrypted);
      if (!verifyTotpCode(secret, twoFactorCode)) {
        throw ApiError.unauthorized('Valid two-factor code required to link Google Sign-In', 'INVALID_TWO_FACTOR_CODE');
      }
    }
    verifiedControl = true;
  }

  if (!verifiedControl) {
    throw ApiError.badRequest(
      'Confirm ownership of your existing account using your password or an Email OTP before linking Google Sign-In.',
      'PROOF_OF_CONTROL_REQUIRED'
    );
  }

  user.authProviders = user.authProviders || {};
  user.authProviders.google = {
    sub: payload.sub,
    email: payload.email,
    emailVerified: true,
    picture: payload.picture || '',
    linkedAt: new Date(),
  };
  user.emailVerified = true;
  user.emailVerifiedAt = user.emailVerifiedAt || new Date();
  await user.save();

  const alertEmail = buildSecurityAlertEmail({
    name: user.name,
    eventTitle: 'Google Sign-In linked to account',
    eventDetails: `Google account (${payload.email}) was explicitly linked to your Meridian login.`,
  });
  await enqueueJob({
    type: JOB_TYPE.SEND_EMAIL,
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...alertEmail },
  }).catch(() => {});

  if (newsletterOptIn === true) {
    await optInAuthenticatedUserNewsletter(user, { source: 'login' }).catch(() => {});
  }

  return createAuthSession(user, meta);
}

export async function requestOtpChallenge({ email, newEmail, purpose, actorUser = null, ipAddress = '' }) {
  const settings = await getAuthSettings();

  if (purpose === 'login_otp') {
    if (!settings.emailOtpLoginEnabled) {
      throw ApiError.forbidden('Email OTP sign-in is disabled by administrator.', 'OTP_LOGIN_DISABLED');
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail, isActive: true });
    // Prevent account enumeration: only actually dispatch if user exists, always return identical response
    if (user) {
      return issueEmailOtp({
        email: cleanEmail,
        userId: user._id,
        name: user.name,
        purpose: 'login_otp',
        ipAddress,
      });
    }
    return {
      requested: true,
      expiryMinutes: settings.otpExpiryMinutes || 10,
      cooldownSeconds: settings.otpCooldownSeconds || 60,
    };
  }

  if (purpose === 'email_change') {
    if (!actorUser) throw ApiError.unauthorized('Sign in first to change email', 'AUTH_REQUIRED');
    const cleanNew = String(newEmail || email || '').trim().toLowerCase();
    if (!cleanNew || cleanNew === actorUser.email) {
      throw ApiError.badRequest('Enter a different new email address', 'INVALID_NEW_EMAIL');
    }
    const taken = await User.exists({ email: cleanNew });
    if (taken) throw ApiError.conflict('That email address is already in use', 'EMAIL_IN_USE');
    return issueEmailOtp({
      email: cleanNew,
      userId: actorUser._id,
      name: actorUser.name,
      purpose: 'email_change',
      metadata: { pendingEmail: cleanNew, previousEmail: actorUser.email },
      ipAddress,
    });
  }

  if (purpose === 'sensitive_action') {
    if (!actorUser) throw ApiError.unauthorized('Sign in required', 'AUTH_REQUIRED');
    return issueEmailOtp({
      email: actorUser.email,
      userId: actorUser._id,
      name: actorUser.name,
      purpose: 'sensitive_action',
      ipAddress,
    });
  }

  if (purpose === 'google_link') {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail, isActive: true });
    if (user) {
      return issueEmailOtp({
        email: cleanEmail,
        userId: user._id,
        name: user.name,
        purpose: 'google_link',
        ipAddress,
      });
    }
    return {
      requested: true,
      expiryMinutes: settings.otpExpiryMinutes || 10,
      cooldownSeconds: settings.otpCooldownSeconds || 60,
    };
  }

  // register_verify
  const targetEmail = String(actorUser?.email || email || '').trim().toLowerCase();
  const user = await User.findOne({ email: targetEmail, isActive: true });
  if (user && !user.emailVerified) {
    return issueEmailOtp({
      email: targetEmail,
      userId: user._id,
      name: user.name,
      purpose: 'register_verify',
      ipAddress,
    });
  }
  return {
    requested: true,
    expiryMinutes: settings.otpExpiryMinutes || 10,
    cooldownSeconds: settings.otpCooldownSeconds || 60,
  };
}

export async function verifyOtpChallenge({ email, purpose, code, newEmail, actorUser = null }) {
  const targetEmail =
    purpose === 'email_change'
      ? String(newEmail || email || '').trim().toLowerCase()
      : String(actorUser?.email || email || '').trim().toLowerCase();

  const res = await verifyEmailOtp({ email: targetEmail, purpose, code });

  if (purpose === 'register_verify') {
    const user = await User.findOne({ email: targetEmail, isActive: true });
    if (user) {
      user.emailVerified = true;
      user.emailVerifiedAt = new Date();
      await user.save();
    }
    return { verified: true, emailVerified: true, user };
  }

  if (purpose === 'email_change') {
    if (!actorUser) throw ApiError.unauthorized('Sign in required', 'AUTH_REQUIRED');
    const pendingEmail = String(res.metadata?.pendingEmail || targetEmail).toLowerCase();
    const taken = await User.exists({ email: pendingEmail, _id: { $ne: actorUser._id } });
    if (taken) throw ApiError.conflict('Email address was claimed by another account', 'EMAIL_IN_USE');

    const prevEmail = actorUser.email;
    actorUser.email = pendingEmail;
    actorUser.emailVerified = true;
    actorUser.emailVerifiedAt = new Date();
    await actorUser.save();

    const alert = buildSecurityAlertEmail({
      name: actorUser.name,
      eventTitle: 'Account email updated',
      eventDetails: `Your Meridian email was updated from ${prevEmail} to ${pendingEmail}.`,
    });
    await enqueueJob({
      type: JOB_TYPE.SEND_EMAIL,
      priority: JOB_PRIORITY.HIGH,
      payload: { to: prevEmail, category: 'security', priority: 'high', ...alert },
    }).catch(() => {});

    return { verified: true, emailChanged: true, user: actorUser };
  }

  if (purpose === 'sensitive_action') {
    if (!actorUser) throw ApiError.unauthorized('Sign in required', 'AUTH_REQUIRED');
    const actionProofToken = jwt.sign(
      { type: 'sensitive_action_proof', sub: String(actorUser._id) },
      env.jwt.accessSecret,
      { expiresIn: '5m' }
    );
    return { verified: true, actionProofToken };
  }

  return { verified: true };
}

export async function loginWithEmailOtp({ email, code, newsletterOptIn = false }, meta = {}) {
  const settings = await getAuthSettings();
  if (!settings.emailOtpLoginEnabled) {
    throw ApiError.forbidden('Email OTP sign-in is disabled', 'OTP_LOGIN_DISABLED');
  }

  const cleanEmail = String(email || '').trim().toLowerCase();
  await verifyEmailOtp({ email: cleanEmail, purpose: 'login_otp', code });

  const user = await User.findOne({ email: cleanEmail, isActive: true }).select('+twoFactor.secretEncrypted');
  if (!user) {
    throw ApiError.unauthorized('Account not found or disabled', 'ACCOUNT_INACTIVE');
  }

  if (!user.emailVerified) {
    user.emailVerified = true;
    user.emailVerifiedAt = new Date();
    await user.save();
  }

  if (newsletterOptIn === true) {
    await optInAuthenticatedUserNewsletter(user, { source: 'login' }).catch(() => {});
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
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...alertEmail },
  }).catch(() => {});

  return { backupCodes };
}

export async function disableTwoFactor(userId, { password, code }) {
  const user = await User.findById(userId).select(
    '+passwordHash +twoFactor.secretEncrypted +twoFactor.backupCodesHash'
  );
  if (!user) throw ApiError.notFound('User not found');

  if (user.passwordHash) {
    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      throw ApiError.unauthorized('Current password is incorrect', 'INVALID_PASSWORD');
    }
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
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...alertEmail },
  }).catch(() => {});
}

export async function changeUserPassword(userId, { currentPassword, newPassword }, currentRefreshToken) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw ApiError.notFound('User not found');

  if (user.passwordHash) {
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      throw ApiError.unauthorized('Current password is incorrect', 'INVALID_PASSWORD');
    }
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.hasPassword = true;
  await user.save();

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
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...alertEmail },
  }).catch(() => {});
}

export async function requestPasswordReset(email) {
  const user = await User.findOne({ email: String(email).toLowerCase(), isActive: true }).select(
    '+passwordReset.tokenHash +passwordReset.expiresAt'
  );
  if (!user) {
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
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...emailContent },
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
  user.hasPassword = true;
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
    priority: JOB_PRIORITY.HIGH,
    payload: { to: user.email, category: 'security', priority: 'high', ...alertEmail },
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
