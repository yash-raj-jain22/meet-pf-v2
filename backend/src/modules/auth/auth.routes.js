import { Router } from 'express';
import { optionalAuth, requireAuth } from '../../middleware/auth.js';
import { authRateLimiter, emailOtpRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as authController from './auth.controller.js';
import {
  changePasswordSchema,
  disableTwoFactorSchema,
  forgotPasswordSchema,
  googleLinkSchema,
  googleOAuthExchangeSchema,
  googleOAuthUrlSchema,
  googleSignInSchema,
  loginSchema,
  otpLoginSchema,
  otpRequestSchema,
  otpVerifySchema,
  registerSchema,
  resetPasswordSchema,
  twoFactorCodeSchema,
  verifyTwoFactorLoginSchema,
} from './auth.validator.js';

const router = Router();

router.get('/status', authController.getAuthStatus);
router.post('/register', authRateLimiter, validate(registerSchema), authController.register);
router.post('/login', authRateLimiter, validate(loginSchema), authController.login);
router.post('/google', authRateLimiter, validate(googleSignInSchema), authController.googleSignIn);
router.post('/google/url', authRateLimiter, validate(googleOAuthUrlSchema), authController.getGoogleOAuthUrl);
router.get('/google/callback', authController.googleOAuthCallback);
router.post('/google/exchange', authRateLimiter, validate(googleOAuthExchangeSchema), authController.exchangeGoogleOAuthCode);
router.post('/google/link', authRateLimiter, validate(googleLinkSchema), authController.googleLink);
router.post(
  '/otp/request',
  optionalAuth,
  authRateLimiter,
  emailOtpRateLimiter,
  validate(otpRequestSchema),
  authController.requestOtp
);
router.post(
  '/otp/verify',
  optionalAuth,
  authRateLimiter,
  emailOtpRateLimiter,
  validate(otpVerifySchema),
  authController.verifyOtp
);
router.post(
  '/otp/login',
  authRateLimiter,
  emailOtpRateLimiter,
  validate(otpLoginSchema),
  authController.loginWithOtp
);
router.post(
  '/2fa/verify-login',
  authRateLimiter,
  validate(verifyTwoFactorLoginSchema),
  authController.verifyTwoFactorLogin
);
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);
router.post('/forgot-password', authRateLimiter, validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', authRateLimiter, validate(resetPasswordSchema), authController.resetPassword);

router.get('/session', optionalAuth, authController.session);
router.get('/me', requireAuth, authController.me);
router.get('/sessions', requireAuth, authController.getSessions);
router.delete('/sessions/:sessionId', requireAuth, authController.revokeSession);
router.post('/2fa/setup', requireAuth, authController.setupTwoFactor);
router.post('/2fa/enable', requireAuth, validate(twoFactorCodeSchema), authController.enableTwoFactor);
router.post('/2fa/disable', requireAuth, validate(disableTwoFactorSchema), authController.disableTwoFactor);
router.patch('/password', requireAuth, validate(changePasswordSchema), authController.changePassword);

export default router;
