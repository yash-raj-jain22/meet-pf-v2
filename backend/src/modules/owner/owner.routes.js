import { Router } from 'express';
import { requireGhostControl, requireStrictOwner } from '../../middleware/ownerAuth.js';
import { adminRateLimiter } from '../../middleware/rateLimit.js';
import * as ctrl from './owner.controller.js';

const router = Router();
router.use(adminRateLimiter);

// Owner Ghost Mode authentication & session status
router.get('/status', ...requireStrictOwner, ctrl.getStatus);
router.post('/ghost/activate', ...requireStrictOwner, ctrl.activateGhost);
router.post('/ghost/reauth', ...requireGhostControl(), ctrl.reauthGhost);
router.post('/ghost/deactivate', ...requireGhostControl(), ctrl.deactivateGhost);
router.get('/sessions', ...requireStrictOwner, ctrl.listGhostSessions);
router.delete(
  '/sessions/:id',
  ...requireGhostControl({ requireRecentAuth: true }),
  ctrl.revokeGhostSession
);

// Overview, Analytics & System Health
router.get(
  '/overview',
  ...requireGhostControl({ permission: 'owner.dashboard.view' }),
  ctrl.getOverview
);
router.get(
  '/analytics',
  ...requireGhostControl({ permission: 'owner.dashboard.view' }),
  ctrl.getAnalytics
);

// Live Meeting Radar & Full Host Control Access
router.get(
  '/radar/meetings',
  ...requireGhostControl({ permission: 'owner.meetings.view' }),
  ctrl.getRadarMeetings
);
router.get(
  '/meetings/:code',
  ...requireGhostControl({ permission: 'owner.meetings.view' }),
  ctrl.getMeetingControl
);
router.post(
  '/meetings/:code/actions',
  ...requireGhostControl({ permission: 'owner.meetings.manage' }),
  ctrl.runMeetingHostAction
);

// User Management & Account Support Center
router.get(
  '/users',
  ...requireGhostControl({ permission: 'owner.users.view' }),
  ctrl.listUsers
);
router.get(
  '/users/:id/support',
  ...requireGhostControl({ permission: 'owner.users.view' }),
  ctrl.getAccountSupport
);
router.post(
  '/users/:id/actions',
  ...requireGhostControl({ permission: 'owner.users.suspend' }),
  ctrl.runAccountSupportAction
);

// Security Center
router.get(
  '/security',
  ...requireGhostControl({ permission: 'owner.security.investigate' }),
  ctrl.getSecurityCenter
);
router.post(
  '/security/events/:id/acknowledge',
  ...requireGhostControl({ permission: 'owner.security.investigate' }),
  ctrl.acknowledgeEvent
);
router.post(
  '/security/cases',
  ...requireGhostControl({ permission: 'owner.security.investigate' }),
  ctrl.createSecurityCase
);
router.patch(
  '/security/cases/:id',
  ...requireGhostControl({ permission: 'owner.security.investigate' }),
  ctrl.updateSecurityCase
);

// Emergency Controls (requires recent step-up auth verification)
router.get(
  '/emergency',
  ...requireGhostControl({ permission: 'owner.emergency.execute' }),
  ctrl.getEmergencyStatus
);
router.post(
  '/emergency/execute',
  ...requireGhostControl({ permission: 'owner.emergency.execute', requireRecentAuth: true }),
  ctrl.triggerEmergencyControl
);

// Append-Only Audit Logs
router.get(
  '/audit-logs',
  ...requireGhostControl({ permission: 'owner.audit.view' }),
  ctrl.getAuditLogs
);

// Owner System Settings
router.get(
  '/settings',
  ...requireGhostControl({ permission: 'owner.dashboard.view' }),
  ctrl.getOwnerSettings
);
router.patch(
  '/settings',
  ...requireGhostControl({ permission: 'owner.dashboard.view', requireRecentAuth: true }),
  ctrl.updateOwnerSettings
);

export default router;
