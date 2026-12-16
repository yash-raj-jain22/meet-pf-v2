import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { authRateLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import * as authController from './auth.controller.js';
import {
  changePasswordSchema,
  disableTwoFactorSchema,
  loginSchema,
  registerSchema,
  twoFactorCodeSchema,
  verifyTwoFactorLoginSchema,
} from './auth.validator.js';

const router = Router();

router.get('/status', authController.getAuthStatus);
router.post('/register', authRateLimiter, validate(registerSchema), authController.register);
router.post('/login', authRateLimiter, validate(loginSchema), authController.login);
router.post(
  '/2fa/verify-login',
  authRateLimiter,
  validate(verifyTwoFactorLoginSchema),
  authController.verifyTwoFactorLogin
);
router.post('/refresh', authController.refresh);
router.post('/logout', authController.logout);

router.get('/me', requireAuth, authController.me);
router.get('/sessions', requireAuth, authController.getSessions);
router.delete('/sessions/:sessionId', requireAuth, authController.revokeSession);
router.post('/2fa/setup', requireAuth, authController.setupTwoFactor);
router.post('/2fa/enable', requireAuth, validate(twoFactorCodeSchema), authController.enableTwoFactor);
router.post('/2fa/disable', requireAuth, validate(disableTwoFactorSchema), authController.disableTwoFactor);
router.patch('/password', requireAuth, validate(changePasswordSchema), authController.changePassword);

export default router;
