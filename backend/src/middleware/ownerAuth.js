import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { requireAuth } from './auth.js';
import {
  extractGhostToken,
  getOrCreateOwnerProfile,
  reauthenticateGhostSession,
  validateGhostToken,
} from '../services/owner/ownerAuthService.js';
import { recordSecurityEvent } from '../services/owner/securityService.js';
import { OWNER_PERMISSIONS } from '../constants/index.js';

export const requireStrictOwner = [
  requireAuth,
  asyncHandler(async (req, _res, next) => {
    if (req.user?.role !== 'owner') {
      await recordSecurityEvent({
        eventType: 'privilege_escalation_attempt',
        severity: 'critical',
        userId: req.user?._id || null,
        email: req.user?.email || '',
        ipAddress: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
        summary: `Non-owner attempted to access Owner endpoint ${req.originalUrl}`,
        details: { role: req.user?.role, adminRoleKey: req.user?.adminRoleKey },
      });
      throw ApiError.forbidden('Owner authorization required', 'OWNER_REQUIRED');
    }
    req.adminPermissions = [...OWNER_PERMISSIONS];
    next();
  }),
];

export function requireGhostControl({ permission = '', requireRecentAuth = false } = {}) {
  return [
    ...requireStrictOwner,
    asyncHandler(async (req, _res, next) => {
      const token = extractGhostToken(req);
      const ghostSession = await validateGhostToken(token, req.user._id);
      if (!ghostSession) {
        throw ApiError.unauthorized(
          'Active Owner Ghost Mode session required. Activate Ghost Mode to continue.',
          'GHOST_SESSION_REQUIRED'
        );
      }

      if (permission && !req.adminPermissions.includes(permission)) {
        throw ApiError.forbidden(`Missing owner permission: ${permission}`, 'OWNER_PERMISSION_REQUIRED');
      }

      const profile = await getOrCreateOwnerProfile(req.user);

      // Optional recent step-up auth verification for high-risk actions
      if (requireRecentAuth) {
        const inlinePassword = req.body?.reauthPassword || '';
        const inlineTotp = req.body?.reauthTotpCode || '';
        const inlineOtp = req.body?.reauthOtpCode || '';

        if (inlinePassword || inlineTotp || inlineOtp) {
          await reauthenticateGhostSession({
            user: req.user,
            ghostSession,
            password: inlinePassword,
            totpCode: inlineTotp,
            otpCode: inlineOtp,
            ipAddress: req.ip || '',
          });
        } else {
          const maxAgeMs = Math.max(5, Number(profile.requireRecentAuthMinutes || 15)) * 60_000;
          const elapsed = Date.now() - new Date(ghostSession.lastVerifiedAuthAt || 0).getTime();
          if (elapsed > maxAgeMs) {
            throw ApiError.unauthorized(
              'Recent owner authentication verification required for this operation.',
              'OWNER_REAUTH_REQUIRED'
            );
          }
        }
      }

      if (
        !ghostSession.lastActiveAt ||
        Date.now() - new Date(ghostSession.lastActiveAt).getTime() > 30_000
      ) {
        ghostSession.lastActiveAt = new Date();
        ghostSession.save().catch(() => {});
      }

      req.ghostSession = ghostSession;
      req.ownerProfile = profile;
      next();
    }),
  ];
}
