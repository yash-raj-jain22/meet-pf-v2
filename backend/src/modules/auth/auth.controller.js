import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { COOKIE_NAMES } from '../../constants/index.js';
import { clearAuthCookies, setAuthCookies } from '../../services/tokenService.js';
import { attachResolvedPermissions } from '../../services/rbacService.js';
import { env } from '../../config/env.js';
import { User } from '../../database/models/index.js';
import * as authService from './auth.service.js';

function getReqMeta(req) {
  return {
    userAgent: req.headers['user-agent'] || '',
    ipAddress: req.ip || req.socket?.remoteAddress || '',
  };
}

export const getAuthStatus = asyncHandler(async (_req, res) => {
  const userCount = await User.countDocuments();
  res.json({
    ok: true,
    data: {
      hasUsers: userCount > 0,
      allowRegistration: userCount === 0 || env.allowRegistration,
    },
  });
});

export const register = asyncHandler(async (req, res) => {
  const { user, accessToken, refreshToken } = await authService.registerUser(
    req.body,
    getReqMeta(req)
  );
  setAuthCookies(res, { accessToken, refreshToken }, req);
  res
    .status(201)
    .json({ ok: true, data: { user: await attachResolvedPermissions(user), accessToken, refreshToken } });
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.loginUser(req.body, getReqMeta(req));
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
