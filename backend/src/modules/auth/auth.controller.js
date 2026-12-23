import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { COOKIE_NAMES } from '../../constants/index.js';
import { getAuthSettings } from '../../services/authSettingsService.js';
import { clearAuthCookies, setAuthCookies } from '../../services/tokenService.js';
import { attachResolvedPermissions } from '../../services/rbacService.js';
import { User } from '../../database/models/index.js';
import * as authService from './auth.service.js';

function getReqMeta(req) {
  return {
    userAgent: req.headers['user-agent'] || '',
    ipAddress: req.ip || req.socket?.remoteAddress || '',
  };
}

export const getAuthStatus = asyncHandler(async (_req, res) => {
  const [hasUsersDoc, authSettings] = await Promise.all([User.exists({}), getAuthSettings()]);
  const hasUsers = Boolean(hasUsersDoc);
  res.json({
    ok: true,
    data: {
      hasUsers,
      allowRegistration: !hasUsers || authSettings.allowRegistration,
      googleSignInEnabled: Boolean(authSettings.googleSignInEnabled && authSettings.googleClientId),
      googleClientId: authSettings.googleSignInEnabled ? authSettings.googleClientId : '',
      emailOtpLoginEnabled: Boolean(authSettings.emailOtpLoginEnabled),
      requireEmailVerification: Boolean(authSettings.requireEmailVerification),
    },
  });
});

export const register = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken, verificationRecommended } = await authService.registerUser(
    req.body,
    getReqMeta(req)
  );
  setAuthCookies(res, { accessToken, refreshToken }, req);
  res.status(201).json({
    ok: true,
    data: {
      user: await attachResolvedPermissions(user),
      accessToken,
      refreshToken,
      verificationRecommended: Boolean(verificationRecommended),
    },
  });
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.loginUser(req.body, getReqMeta(req));
  if (result.requiresTwoFactor) {
    return res.json({
      ok: true,
      data: { requiresTwoFactor: true, tempToken: result.tempToken },
    });
  }
  if (result.requiresEmailVerification) {
    return res.json({
      ok: true,
      data: {
        requiresEmailVerification: true,
        email: result.email,
        expiresAt: result.expiresAt,
      },
    });
  }
  setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken }, req);
  return res.json({
    ok: true,
    data: {
      requiresTwoFactor: false,
      user: await attachResolvedPermissions(result.user),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
  });
});

export const googleSignIn = asyncHandler(async (req, res) => {
  const result = await authService.authenticateWithGoogle(req.body, getReqMeta(req));
  if (result.requiresAccountLinking) {
    return res.json({ ok: true, data: result });
  }
  if (result.requiresConsent) {
    return res.json({ ok: true, data: result });
  }
  setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken }, req);
  return res.json({
    ok: true,
    data: {
      user: await attachResolvedPermissions(result.user),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
  });
});

export const googleLink = asyncHandler(async (req, res) => {
  const result = await authService.completeGoogleAccountLink(req.body, getReqMeta(req));
  setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken }, req);
  res.json({
    ok: true,
    data: {
      user: await attachResolvedPermissions(result.user),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
  });
});

function getRequestOrigins(req) {
  const headerOrigin = String(req.headers.origin || '').trim();
  const host = req.get('x-forwarded-host') || req.get('host') || '';
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const backendOrigin = host ? `${proto}://${host}` : '';
  return { frontendOrigin: headerOrigin, backendOrigin };
}

export const getGoogleOAuthUrl = asyncHandler(async (req, res) => {
  const origins = getRequestOrigins(req);
  const data = await authService.buildGoogleSignInAuthUrl({
    ...req.body,
    ...origins,
  });
  res.json({ ok: true, data });
});

export const googleOAuthCallback = asyncHandler(async (req, res) => {
  const { code = '', state = '', error = '' } = req.query;
  const { redirectUrl } = await authService.handleGoogleSignInOAuthCallback(
    {
      code: String(code),
      state: String(state),
      error: String(error),
    },
    getReqMeta(req)
  );
  return res.redirect(redirectUrl);
});

export const exchangeGoogleOAuthCode = asyncHandler(async (req, res) => {
  const result = await authService.consumeGoogleOAuthExchangeCode(req.body.code);
  if (result.requiresAccountLinking || result.requiresConsent) {
    return res.json({ ok: true, data: result });
  }
  setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken }, req);
  return res.json({
    ok: true,
    data: {
      user: await attachResolvedPermissions(result.user),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
  });
});

export const requestOtp = asyncHandler(async (req, res) => {
  const result = await authService.requestOtpChallenge({
    email: req.body.email,
    newEmail: req.body.newEmail,
    purpose: req.body.purpose,
    actorUser: req.user || null,
    ipAddress: req.ip || '',
  });
  res.json({ ok: true, data: { requested: true, ...result } });
});

export const verifyOtp = asyncHandler(async (req, res) => {
  const result = await authService.verifyOtpChallenge({
    email: req.body.email,
    newEmail: req.body.newEmail,
    purpose: req.body.purpose,
    code: req.body.code,
    actorUser: req.user || null,
  });
  res.json({
    ok: true,
    data: {
      verified: result.verified,
      emailVerified: Boolean(result.emailVerified),
      emailChanged: Boolean(result.emailChanged),
      actionProofToken: result.actionProofToken || undefined,
      user: result.user ? await attachResolvedPermissions(result.user) : undefined,
    },
  });
});

export const loginWithOtp = asyncHandler(async (req, res) => {
  const result = await authService.loginWithEmailOtp(req.body, getReqMeta(req));
  if (result.requiresTwoFactor) {
    return res.json({
      ok: true,
      data: { requiresTwoFactor: true, tempToken: result.tempToken },
    });
  }
  setAuthCookies(res, { accessToken: result.accessToken, refreshToken: result.refreshToken }, req);
  return res.json({
    ok: true,
    data: {
      requiresTwoFactor: false,
      user: await attachResolvedPermissions(result.user),
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    },
  });
});

export const verifyTwoFactorLogin = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.verifyTwoFactorLogin(
    req.body,
    getReqMeta(req)
  );
  setAuthCookies(res, { accessToken, refreshToken }, req);
  res.json({
    ok: true,
    data: { user: await attachResolvedPermissions(user), accessToken, refreshToken },
  });
});

export const refresh = asyncHandler(async (req, res) => {
  const token = authService.extractRefreshCookie(req);
  const { user, accessToken, refreshToken } = await authService.refreshAuthSession(
    token,
    getReqMeta(req)
  );
  setAuthCookies(res, { accessToken, refreshToken }, req);
  res.json({
    ok: true,
    data: { user: await attachResolvedPermissions(user), accessToken, refreshToken },
  });
});

export const logout = asyncHandler(async (req, res) => {
  const token = authService.extractRefreshCookie(req);
  await authService.logoutSession(token);
  clearAuthCookies(res, req);
  res.json({ ok: true, data: { loggedOut: true } });
});

export const me = asyncHandler(async (req, res) => {
  res.json({ ok: true, data: { user: await attachResolvedPermissions(req.user) } });
});

export const session = asyncHandler(async (req, res) => {
  if (
    !req.user &&
    (req.headers['x-auth-expected'] === '1' || req.cookies?.[COOKIE_NAMES.REFRESH_TOKEN])
  ) {
    throw ApiError.unauthorized('Your session has expired', 'TOKEN_EXPIRED');
  }
  res.json({
    ok: true,
    data: {
      authenticated: Boolean(req.user),
      user: req.user ? await attachResolvedPermissions(req.user) : null,
    },
  });
});

export const getSessions = asyncHandler(async (req, res) => {
  const sessions = await authService.listUserSessions(
    req.user._id,
    authService.extractRefreshCookie(req)
  );
  res.json({ ok: true, data: { sessions } });
});

export const revokeSession = asyncHandler(async (req, res) => {
  await authService.revokeUserSession(req.user._id, req.params.sessionId);
  res.json({ ok: true, data: { revoked: true } });
});

export const setupTwoFactor = asyncHandler(async (req, res) => {
  const data = await authService.setupTwoFactor(req.user._id);
  res.json({ ok: true, data });
});

export const enableTwoFactor = asyncHandler(async (req, res) => {
  const data = await authService.enableTwoFactor(req.user._id, req.body.code);
  res.json({ ok: true, data });
});

export const disableTwoFactor = asyncHandler(async (req, res) => {
  await authService.disableTwoFactor(req.user._id, req.body);
  res.json({ ok: true, data: { disabled: true } });
});

export const changePassword = asyncHandler(async (req, res) => {
  await authService.changeUserPassword(
    req.user._id,
    req.body,
    authService.extractRefreshCookie(req)
  );
  res.json({ ok: true, data: { changed: true } });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const data = await authService.requestPasswordReset(req.body.email);
  res.json({ ok: true, data });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const data = await authService.resetPasswordWithToken(req.body);
  res.json({ ok: true, data });
});
